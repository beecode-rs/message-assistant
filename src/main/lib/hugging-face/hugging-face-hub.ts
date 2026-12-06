import { z } from 'zod'

import { HuggingFacePublicRepositoryNotFoundError } from '#src/main/lib/hugging-face/hugging-face-public-repository-not-found-error'
import { constant } from '#src/main/util/constants'

export type HuggingFaceFileDownload = {
  body: ReadableStream<Uint8Array> | null
  statusCode: number
}

export type HuggingFaceRepoInfo = {
  fileEntries: { path: string; sizeBytes: number }[]
  revision: string
}

type HuggingFaceTreeEntry = { path?: string; size?: number; type?: string }

export class HuggingFaceHub {
  protected readonly _repoInfoSchema = z.object({ sha: z.string().min(1) })

  protected readonly _treeSchema: z.ZodType<HuggingFaceTreeEntry[]> = z.array(
    z.object({ path: z.string().optional(), size: z.number().optional(), type: z.string().optional() }),
  )

  async fetchRepoInfo(params: { repoId: string }): Promise<HuggingFaceRepoInfo> {
    const { repoId } = params
    const repoInfo = await this._fetchJson({ repoId, schema: this._repoInfoSchema, url: this._repoInfoUrl({ repoId }) })
    const treeEntries = await this._fetchJson({
      repoId,
      schema: this._treeSchema,
      url: this._repoTreeUrl({ repoId, revision: repoInfo.sha }),
    })

    return { fileEntries: this._toFileEntries({ treeEntries }), revision: repoInfo.sha }
  }

  async openFileDownload(params: {
    filePath: string
    repoId: string
    revision: string
    signal?: AbortSignal
    startByte: number
  }): Promise<HuggingFaceFileDownload> {
    const { filePath, repoId, revision, signal, startByte } = params
    const response = await this._fetch({
      headers: this._requestHeaders({ rangeStartByte: startByte }),
      notFoundMessage: `The file "${filePath}" was not found in the Hugging Face repository "${repoId}".`,
      repoId,
      signal,
      url: this._resolveFileUrl({ filePath, repoId, revision }),
    })

    return { body: response.body, statusCode: response.status }
  }

  protected async _assertResponseIsAccessible(params: {
    notFoundMessage: string
    repoId: string
    response: Response
  }): Promise<void> {
    const { notFoundMessage, repoId, response } = params
    if (!response.ok) {
      await response.body?.cancel().catch(() => {
        return undefined
      })
    }

    switch (response.status) {
      case 401:
      case 403: {
        throw new HuggingFacePublicRepositoryNotFoundError({ repoId })
      }
      case 404: {
        throw new Error(notFoundMessage)
      }
      default: {
        if (!response.ok) {
          throw new Error(`The Hugging Face request for "${repoId}" failed with status ${String(response.status)}.`)
        }
      }
    }
  }

  protected async _fetch(params: {
    headers?: Headers
    notFoundMessage: string
    repoId: string
    signal?: AbortSignal
    url: string
  }): Promise<Response> {
    const response = await this._fetchResponse(params)
    await this._assertResponseIsAccessible({ ...params, response })

    return response
  }

  protected async _fetchJson<Schema extends z.ZodType>(params: {
    repoId: string
    schema: Schema
    url: string
  }): Promise<z.infer<Schema>> {
    const { repoId, schema, url } = params
    const response = await this._fetch({
      headers: this._requestHeaders({ isJsonAccepted: true }),
      notFoundMessage: `No public Hugging Face repository named "${repoId}".`,
      repoId,
      signal: AbortSignal.timeout(constant().macNativeLlm.huggingFaceRequestTimeoutMs),
      url,
    })
    const parsed = schema.safeParse(await this._readJson({ repoId, response }))
    if (!parsed.success) {
      throw new Error(this._unexpectedResponseMessage({ repoId }))
    }

    return parsed.data
  }

  protected async _fetchResponse(params: { headers?: Headers; signal?: AbortSignal; url: string }): Promise<Response> {
    const { headers, signal, url } = params
    try {
      return await fetch(url, { headers, redirect: 'follow', signal })
    } catch (error) {
      if (this._isTimeoutError({ error })) {
        throw new Error(this._timeoutMessage())
      }
      if (signal?.aborted === true) {
        throw error
      }

      throw new Error('Could not reach Hugging Face. Check your internet connection and try again.')
    }
  }

  protected _isTimeoutError(params: { error: unknown }): boolean {
    const { error } = params

    return error instanceof Error && error.name === 'TimeoutError'
  }

  protected _readJson(params: { repoId: string; response: Response }): Promise<unknown> {
    const { repoId, response } = params

    return response.json().catch(() => {
      throw new Error(this._unexpectedResponseMessage({ repoId }))
    })
  }

  protected _repoInfoUrl(params: { repoId: string }): string {
    const { repoId } = params

    return `${constant().macNativeLlm.huggingFaceApiBaseUrl}/${repoId}`
  }

  protected _repoTreeUrl(params: { repoId: string; revision: string }): string {
    const { repoId, revision } = params

    return `${constant().macNativeLlm.huggingFaceApiBaseUrl}/${repoId}/tree/${revision}`
  }

  protected _requestHeaders(params: { isJsonAccepted?: boolean; rangeStartByte?: number } = {}): Headers {
    const { isJsonAccepted, rangeStartByte } = params
    const headers = new Headers()
    headers.set('user-agent', `${constant().projectName}/${constant().projectVersion}`)
    if (isJsonAccepted) {
      headers.set('accept', 'application/json')
    }
    if (rangeStartByte !== undefined && rangeStartByte > 0) {
      headers.set('range', `bytes=${String(rangeStartByte)}-`)
    }

    return headers
  }

  protected _resolveFileUrl(params: { filePath: string; repoId: string; revision: string }): string {
    const { filePath, repoId, revision } = params

    return `${constant().macNativeLlm.huggingFaceResolveBaseUrl}/${repoId}/resolve/${revision}/${encodeURIComponent(filePath)}`
  }

  protected _timeoutMessage(): string {
    const timeoutSeconds = Math.round(constant().macNativeLlm.huggingFaceRequestTimeoutMs / 1000)

    return `Hugging Face did not respond within ${String(timeoutSeconds)} seconds. Check your internet connection and try again.`
  }

  protected _toFileEntries(params: { treeEntries: HuggingFaceTreeEntry[] }): HuggingFaceRepoInfo['fileEntries'] {
    const { treeEntries } = params

    return treeEntries.reduce<HuggingFaceRepoInfo['fileEntries']>((fileEntries, entry) => {
      const { path, size, type } = entry
      if (type !== 'file' || path === undefined || size === undefined) {
        return fileEntries
      }

      return [...fileEntries, { path, sizeBytes: size }]
    }, [])
  }

  protected _unexpectedResponseMessage(params: { repoId: string }): string {
    const { repoId } = params

    return `Hugging Face returned an unexpected response for "${repoId}".`
  }
}

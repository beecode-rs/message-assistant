// Supplements: no hugging-face-hub.contract.yaml exists on purpose. HuggingFaceHub imports
// `#src/main/util/constants`, which reads `app.isPackaged` from `electron` while the module loads,
// and the contract runner imports its subject through Node's native loader, which cannot resolve the
// extensionless `#src/*` runtime imports. Covered here against a stubbed global fetch: the two
// repository calls (the revision document and its file tree, parsed into file entries) and the
// download call (the resolve URL of one file at a pinned revision, the Range header sent only when
// resuming from a non-zero byte, the response handed back as it is), plus every failure the hub
// turns into a message of its own: 401 and 403 as a public-repository-not-found error on both calls,
// 404, any other status, a malformed or non-JSON body, a dropped connection, a server that does not
// answer in time, and a download the caller cancelled. The body of a failed response is cancelled
// before the failure is reported, so its socket does not linger.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import packageJson from '#packageJson' with { type: 'json' }
import { HuggingFaceHub } from '#src/main/lib/hugging-face/hugging-face-hub'
import { HuggingFacePublicRepositoryNotFoundError } from '#src/main/lib/hugging-face/hugging-face-public-repository-not-found-error'

vi.mock('electron', () => ({
  app: {
    getAppPath: (): string => '/tmp/message-assistant-test',
    getPath: (): string => '/tmp/message-assistant-test',
    isPackaged: false,
  },
}))

const fetchMock = vi.fn<typeof fetch>()

const filePath = 'model.gguf'

const publicNotFoundMessage =
  'No public Hugging Face repository named "owner/repo" was found. Check the spelling. Private and ' +
  'gated repositories need a login and are not supported.'

const repoId = 'owner/repo'

const repositoryNotFoundMessage = 'No public Hugging Face repository named "owner/repo".'

const revision = 'rev-1'

const unreachableMessage = 'Could not reach Hugging Face. Check your internet connection and try again.'

const userAgent = `${packageJson.name}/${packageJson.version}`

const emptyResponse = (status: number): Response => {
  return new Response(null, { status })
}

const failureOf = async (promise: Promise<unknown>): Promise<unknown> => {
  return await promise.catch((error: unknown) => {
    return error
  })
}

const jsonResponse = (body: unknown, status = 200): Response => {
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status,
  })
}

const requestAt = (index: number): { headers: Headers; init: RequestInit | undefined; url: string } => {
  const [url, init] = fetchMock.mock.calls[index] ?? []

  return { headers: new Headers(init?.headers), init, url: String(url) }
}

const timeoutError = (): Error => {
  const error = new Error('The operation was aborted due to timeout')
  error.name = 'TimeoutError'

  return error
}

const failWhenAborted = (signal: AbortSignal | undefined): Promise<Response> => {
  return new Promise<Response>((_resolve, reject) => {
    signal?.addEventListener('abort', () => {
      reject(signal.reason)
    })
  })
}

const tree = [
  { path: 'README.md', size: 10, type: 'file' },
  { path: 'model.gguf', size: 7000000, type: 'file' },
  { oid: 'abc', path: 'sub', type: 'directory' },
  { path: 'no-size.gguf', type: 'file' },
  { path: 'sub/nested.gguf', size: 3, type: 'file' },
  { size: 5, type: 'file' },
]

const urlsOf = (): string[] => {
  return fetchMock.mock.calls.map(([url]) => {
    return String(url)
  })
}

describe('HuggingFaceHub.fetchRepoInfo', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reads the revision and the file tree of a repository and keeps every entry that is a file with a path and a size', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ sha: revision, siblings: [] }))
      .mockResolvedValueOnce(jsonResponse(tree))

    await expect(new HuggingFaceHub().fetchRepoInfo({ repoId })).resolves.toEqual({
      fileEntries: [
        { path: 'README.md', sizeBytes: 10 },
        { path: 'model.gguf', sizeBytes: 7000000 },
        { path: 'sub/nested.gguf', sizeBytes: 3 },
      ],
      revision,
    })
    expect(urlsOf()).toEqual([
      `https://huggingface.co/api/models/${repoId}`,
      `https://huggingface.co/api/models/${repoId}/tree/${revision}`,
    ])

    const [revisionRequest, treeRequest] = [requestAt(0), requestAt(1)]
    expect(revisionRequest.headers.get('accept')).toBe('application/json')
    expect(revisionRequest.headers.get('user-agent')).toBe(userAgent)
    expect(revisionRequest.init?.redirect).toBe('follow')
    expect(revisionRequest.init?.signal).toBeInstanceOf(AbortSignal)
    expect(treeRequest.headers.get('accept')).toBe('application/json')
    expect(treeRequest.headers.get('range')).toBeNull()
  })

  it.each([401, 403])('reports HTTP %i as a public repository that was not found', async (status) => {
    fetchMock.mockResolvedValueOnce(emptyResponse(status))

    const error = await failureOf(new HuggingFaceHub().fetchRepoInfo({ repoId }))

    expect(error).toBeInstanceOf(HuggingFacePublicRepositoryNotFoundError)
    expect(error).toMatchObject({ message: publicNotFoundMessage })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reports a repository that does not exist', async () => {
    fetchMock.mockResolvedValueOnce(emptyResponse(404))

    await expect(new HuggingFaceHub().fetchRepoInfo({ repoId })).rejects.toThrow(repositoryNotFoundMessage)
  })

  it('reports any other unsuccessful status', async () => {
    fetchMock.mockResolvedValueOnce(emptyResponse(503))

    await expect(new HuggingFaceHub().fetchRepoInfo({ repoId })).rejects.toThrow(
      `The Hugging Face request for "${repoId}" failed with status 503.`,
    )
  })

  it.each([
    { label: 'a revision document without a revision', raw: '{}' },
    { label: 'a revision document that is not an object', raw: '[]' },
    { label: 'a revision document that is not JSON', raw: 'not json' },
  ])('reports $label as an unexpected response', async ({ raw }) => {
    fetchMock.mockResolvedValueOnce(new Response(raw, { headers: { 'content-type': 'application/json' } }))

    await expect(new HuggingFaceHub().fetchRepoInfo({ repoId })).rejects.toThrow(
      `Hugging Face returned an unexpected response for "${repoId}".`,
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reports a file tree that is not the expected shape as an unexpected response', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ sha: revision })).mockResolvedValueOnce(jsonResponse(['model.gguf']))

    await expect(new HuggingFaceHub().fetchRepoInfo({ repoId })).rejects.toThrow(
      `Hugging Face returned an unexpected response for "${repoId}".`,
    )
  })

  it('reports a dropped connection as unreachable', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'))

    await expect(new HuggingFaceHub().fetchRepoInfo({ repoId })).rejects.toThrow(unreachableMessage)
  })

  it('reports a server that does not answer in time', async () => {
    fetchMock.mockRejectedValue(timeoutError())

    await expect(new HuggingFaceHub().fetchRepoInfo({ repoId })).rejects.toThrow(
      'Hugging Face did not respond within 30 seconds. Check your internet connection and try again.',
    )
  })
})

describe('HuggingFaceHub.openFileDownload', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('opens a file at the pinned revision and hands the response back as it is', async () => {
    const response = new Response('weights', { status: 200 })
    fetchMock.mockResolvedValueOnce(response)

    const download = await new HuggingFaceHub().openFileDownload({ filePath, repoId, revision, startByte: 0 })

    expect(download.body).toBe(response.body)
    expect(download.statusCode).toBe(200)
    await expect(new Response(download.body).text()).resolves.toBe('weights')

    const request = requestAt(0)
    expect(request.url).toBe(`https://huggingface.co/${repoId}/resolve/${revision}/${filePath}`)
    expect(request.headers.get('accept')).toBeNull()
    expect(request.headers.get('range')).toBeNull()
    expect(request.headers.get('user-agent')).toBe(userAgent)
    expect(request.init?.redirect).toBe('follow')
    expect(request.init?.signal).toBeUndefined()
  })

  it('encodes the file path into the download URL', async () => {
    fetchMock.mockResolvedValueOnce(new Response('weights'))

    await new HuggingFaceHub().openFileDownload({ filePath: 'sub dir/model.gguf', repoId, revision, startByte: 0 })

    expect(requestAt(0).url).toBe(`https://huggingface.co/${repoId}/resolve/${revision}/sub%20dir%2Fmodel.gguf`)
  })

  it.each([
    { range: null, startByte: 0 },
    { range: 'bytes=1-', startByte: 1 },
    { range: 'bytes=1048576-', startByte: 1048576 },
  ])('sends the Range header "$range" when resuming from byte $startByte', async ({ range, startByte }) => {
    fetchMock.mockResolvedValue(new Response('weights'))

    await new HuggingFaceHub().openFileDownload({ filePath, repoId, revision, startByte })

    expect(requestAt(0).headers.get('range')).toBe(range)
  })

  it('hands the cancel signal of the caller to the request', async () => {
    const controller = new AbortController()
    fetchMock.mockResolvedValue(new Response('weights'))

    await new HuggingFaceHub().openFileDownload({ filePath, repoId, revision, signal: controller.signal, startByte: 0 })

    expect(requestAt(0).init?.signal).toBe(controller.signal)
  })

  it.each([401, 403])('reports HTTP %i as a public repository that was not found', async (status) => {
    fetchMock.mockResolvedValueOnce(emptyResponse(status))

    const error = await failureOf(new HuggingFaceHub().openFileDownload({ filePath, repoId, revision, startByte: 0 }))

    expect(error).toBeInstanceOf(HuggingFacePublicRepositoryNotFoundError)
    expect(error).toMatchObject({ message: publicNotFoundMessage })
  })

  it('reports a file that the repository does not hold', async () => {
    fetchMock.mockResolvedValueOnce(emptyResponse(404))

    await expect(new HuggingFaceHub().openFileDownload({ filePath, repoId, revision, startByte: 0 })).rejects.toThrow(
      `The file "${filePath}" was not found in the Hugging Face repository "${repoId}".`,
    )
  })

  it('reports any other unsuccessful status', async () => {
    fetchMock.mockResolvedValueOnce(emptyResponse(503))

    await expect(new HuggingFaceHub().openFileDownload({ filePath, repoId, revision, startByte: 0 })).rejects.toThrow(
      `The Hugging Face request for "${repoId}" failed with status 503.`,
    )
  })

  it('reports a dropped connection as unreachable', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'))

    await expect(new HuggingFaceHub().openFileDownload({ filePath, repoId, revision, startByte: 0 })).rejects.toThrow(
      unreachableMessage,
    )
  })

  it('hands a cancelled download back as the abort itself, not as a network failure', async () => {
    const controller = new AbortController()
    fetchMock.mockImplementation((_url, init) => {
      return failWhenAborted(init?.signal ?? undefined)
    })

    const pending = new HuggingFaceHub().openFileDownload({
      filePath,
      repoId,
      revision,
      signal: controller.signal,
      startByte: 0,
    })
    controller.abort()

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('HuggingFaceHub unsuccessful responses', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('cancels the body of a failed repository response before it reports the failure', async () => {
    const response = jsonResponse({ error: 'Invalid username or password.' }, 401)
    const cancel = vi.spyOn(response.body!, 'cancel')
    fetchMock.mockResolvedValueOnce(response)

    const error = await failureOf(new HuggingFaceHub().fetchRepoInfo({ repoId }))

    expect(error).toBeInstanceOf(HuggingFacePublicRepositoryNotFoundError)
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('cancels the body of a failed download response before it reports the failure', async () => {
    const response = new Response('gone', { status: 404 })
    const cancel = vi.spyOn(response.body!, 'cancel')
    fetchMock.mockResolvedValueOnce(response)

    await expect(new HuggingFaceHub().openFileDownload({ filePath, repoId, revision, startByte: 0 })).rejects.toThrow(
      `The file "${filePath}" was not found in the Hugging Face repository "${repoId}".`,
    )
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('reports the failure even when the body of a failed response cannot be cancelled', async () => {
    const response = new Response('unavailable', { status: 503 })
    vi.spyOn(response.body!, 'cancel').mockRejectedValue(new TypeError('the stream is already closed'))
    fetchMock.mockResolvedValueOnce(response)

    await expect(new HuggingFaceHub().fetchRepoInfo({ repoId })).rejects.toThrow(
      `The Hugging Face request for "${repoId}" failed with status 503.`,
    )
  })
})

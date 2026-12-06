import { LlmHttp } from '#src/main/lib/llm/llm-http'
import type { LlmProviderAdapter } from '#src/main/lib/llm/llm-provider'
import { constant } from '#src/main/util/constants'
import { Z_AI_DEFAULT_BASE_URL } from '#src/shared/llm/llm-defaults'
import type { LlmModel } from '#src/shared/types'

interface ZaiModelListResponse {
  data: { id: string }[]
}

interface ZaiChatCompletionResponse {
  choices: { finish_reason?: string; message: { content: string | null } }[]
}

type GlmVersion = { major: number; minor: number }

type ZaiThinkingParams = {
  reasoning_effort?: 'low'
  thinking?: { type: 'enabled' | 'disabled' }
}

export class ZaiProvider implements LlmProviderAdapter {
  protected readonly _apiKey: string

  protected readonly _baseUrl: string

  protected readonly _glmVersionRegex = /^glm-(\d+)(?:\.(\d+))?/

  protected readonly _http = new LlmHttp()

  protected readonly _isThinkingEnabled: boolean

  protected readonly _providerName: string

  constructor(params: { apiKey: string; baseUrl: string; isThinkingEnabled?: boolean; providerName: string }) {
    const { apiKey, baseUrl, isThinkingEnabled, providerName } = params
    this._apiKey = apiKey
    this._baseUrl = baseUrl
    this._isThinkingEnabled = isThinkingEnabled ?? false
    this._providerName = providerName
  }

  async listModels(): Promise<LlmModel[]> {
    this._assertApiKeyIsSet()

    const response = await this._http.getJson<ZaiModelListResponse>({
      headers: this._requestHeaders(),
      serviceLabel: this._serviceLabel(),
      timeoutMs: constant().llm.listTimeoutMs,
      unreachableMessage: this._unreachableMessage(),
      url: `${this._resolveBaseUrl()}/models`,
    })

    return response.data.map((model) => {
      return { id: model.id, name: model.id }
    })
  }

  async complete(params: {
    model: string
    signal: AbortSignal
    system: string
    timeoutMs: number
    user: string
  }): Promise<string> {
    const { model, signal, system, timeoutMs, user } = params
    this._assertApiKeyIsSet()

    const response = await this._http.postJson<ZaiChatCompletionResponse>({
      body: {
        messages: [
          { content: system, role: 'system' },
          { content: user, role: 'user' },
        ],
        model,
        ...this._resolveThinkingParams({ model }),
        stream: false,
      },
      headers: this._requestHeaders(),
      serviceLabel: this._serviceLabel(),
      signal,
      timeoutMs,
      unreachableMessage: this._unreachableMessage(),
      url: `${this._resolveBaseUrl()}/chat/completions`,
    })

    return this._resolveAnswer({ response })
  }

  protected _assertApiKeyIsSet(): void {
    if (this._apiKey === '') {
      throw new Error(`Missing Z.ai API key for provider "${this._providerName}". Open Settings → General → Providers.`)
    }
  }

  protected _resolveAnswer(params: { response: ZaiChatCompletionResponse }): string {
    const { response } = params
    const choice = response.choices.at(0)
    if (choice === undefined) {
      throw new Error(`${this._serviceLabel()} returned no answer.`)
    }
    this._assertAnswerIsComplete({ finishReason: choice.finish_reason })

    return choice.message.content ?? ''
  }

  protected _assertAnswerIsComplete(params: { finishReason: string | undefined }): void {
    const { finishReason } = params

    switch (finishReason) {
      case undefined:
      case 'stop': {
        return
      }
      case 'length': {
        throw new Error('The model response was cut short (token limit). Try checking a shorter selection.')
      }
      default: {
        throw new Error(
          `The model stopped before completing its answer (reason: ${finishReason}). Try again or pick another model.`,
        )
      }
    }
  }

  protected _requestHeaders(): Headers {
    const headers = new Headers()

    headers.append('authorization', `Bearer ${this._apiKey}`)

    return headers
  }

  protected _parseGlmVersion(params: { model: string }): GlmVersion | undefined {
    const { model } = params
    const match = this._glmVersionRegex.exec(model.toLowerCase())
    if (match === null) {
      return undefined
    }
    const groups: (string | undefined)[] = match

    return { major: Number(groups[1] ?? 0), minor: Number(groups[2] ?? 0) }
  }

  protected _isGlmVersionBelow(params: { min: GlmVersion; version: GlmVersion }): boolean {
    const { min, version } = params
    if (version.major !== min.major) {
      return version.major < min.major
    }

    return version.minor < min.minor
  }

  protected _resolveThinkingParams(params: { model: string }): ZaiThinkingParams {
    const { model } = params
    if (this._isThinkingEnabled) {
      return {}
    }
    const version = this._parseGlmVersion({ model })
    if (version === undefined || this._isGlmVersionBelow({ min: constant().llm.zai.thinkingMinGlmVersion, version })) {
      return {}
    }
    const isThinkingForced = !this._isGlmVersionBelow({
      min: constant().llm.zai.forcedThinkingMinGlmVersion,
      version,
    })
    if (isThinkingForced) {
      return { ['reasoning_effort']: 'low', thinking: { type: 'enabled' } }
    }

    return { thinking: { type: 'disabled' } }
  }

  protected _resolveBaseUrl(): string {
    if (this._baseUrl !== '') {
      return this._baseUrl
    }

    return Z_AI_DEFAULT_BASE_URL
  }

  protected _serviceLabel(): string {
    return `Z.ai provider "${this._providerName}" at ${this._resolveBaseUrl()}`
  }

  protected _unreachableMessage(): string {
    return `Could not reach ${this._serviceLabel()}.`
  }
}

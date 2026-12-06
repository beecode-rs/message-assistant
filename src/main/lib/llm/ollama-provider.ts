import { LlmHttp } from '#src/main/lib/llm/llm-http'
import type { LlmProviderAdapter } from '#src/main/lib/llm/llm-provider'
import { constant } from '#src/main/util/constants'
import { OLLAMA_DEFAULT_BASE_URL } from '#src/shared/llm/llm-defaults'
import type { LlmModel } from '#src/shared/types'

interface OllamaTagsResponse {
  models: { name: string }[]
}

interface OllamaChatResponse {
  done_reason?: string
  message: { content: string }
}

type OllamaThinkingParam = { think?: false }

export class OllamaProvider implements LlmProviderAdapter {
  protected readonly _baseUrl: string

  protected readonly _contextTokens: number

  protected readonly _http = new LlmHttp()

  protected readonly _isThinkingEnabled: boolean

  protected readonly _providerName: string

  constructor(params: { baseUrl: string; contextTokens: number; isThinkingEnabled?: boolean; providerName: string }) {
    const { baseUrl, contextTokens, isThinkingEnabled, providerName } = params
    this._baseUrl = baseUrl
    this._contextTokens = contextTokens
    this._isThinkingEnabled = isThinkingEnabled ?? false
    this._providerName = providerName
  }

  async listModels(): Promise<LlmModel[]> {
    const response = await this._http.getJson<OllamaTagsResponse>({
      serviceLabel: this._serviceLabel(),
      timeoutMs: constant().llm.listTimeoutMs,
      unreachableMessage: this._unreachableMessage(),
      url: `${this._resolveBaseUrl()}/api/tags`,
    })

    return response.models.map((model) => {
      return { id: model.name, name: model.name }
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

    const response = await this._http.postJson<OllamaChatResponse>({
      body: {
        messages: [
          { content: system, role: 'system' },
          { content: user, role: 'user' },
        ],
        model,
        // Ollama silently caps output at its default num_predict (128 tokens), which truncates
        // long JSON responses mid-string. -1 removes the cap; the grammar service caps the
        // input length and the HTTP timeout bounds runaway generation.
        options: { ['num_ctx']: this._contextTokens, ['num_predict']: -1 },
        stream: false,
        ...this._resolveThinkingParam(),
      },
      serviceLabel: this._serviceLabel(),
      signal,
      timeoutMs,
      unreachableMessage: this._unreachableMessage(),
      url: `${this._resolveBaseUrl()}/api/chat`,
    })
    if (response.done_reason === 'length') {
      throw new Error('The model response was cut short (token limit). Try checking a shorter selection.')
    }

    return response.message.content
  }

  protected _resolveBaseUrl(): string {
    if (this._baseUrl !== '') {
      return this._baseUrl
    }

    return OLLAMA_DEFAULT_BASE_URL
  }

  protected _resolveThinkingParam(): OllamaThinkingParam {
    if (this._isThinkingEnabled) {
      return {}
    }

    return { think: false }
  }

  protected _serviceLabel(): string {
    return `Ollama provider "${this._providerName}" at ${this._resolveBaseUrl()}`
  }

  protected _unreachableMessage(): string {
    return `Could not reach ${this._serviceLabel()}. Is the local server running?`
  }
}

import { typeUtil } from '@beecode/msh-util/type-util'

import { AnthropicProvider } from '#src/main/lib/llm/anthropic-provider'
import type { LlmProviderAdapter } from '#src/main/lib/llm/llm-provider'
import { LocalProvider } from '#src/main/lib/llm/local-provider'
import { OllamaProvider } from '#src/main/lib/llm/ollama-provider'
import { ZaiProvider } from '#src/main/lib/llm/zai-provider'
import { LocalPlatformUtil } from '#src/main/util/local-platform-util'
import { LlmProviderKind } from '#src/shared/types'

export class LlmProviderRegistry {
  create(params: {
    apiKey: string
    baseUrl: string
    contextTokens: number
    idleUnloadSeconds: number
    isThinkingEnabled: boolean
    kind: LlmProviderKind
    providerName: string
  }): LlmProviderAdapter {
    const { apiKey, baseUrl, contextTokens, idleUnloadSeconds, isThinkingEnabled, kind, providerName } = params
    const normalizedBaseUrl = this._normalizedBaseUrl({ rawBaseUrl: baseUrl })

    switch (kind) {
      case LlmProviderKind.ANTHROPIC: {
        return new AnthropicProvider({
          apiKey,
          baseUrl: this._withoutVersionSuffix({ baseUrl: normalizedBaseUrl }),
          providerName,
        })
      }
      case LlmProviderKind.LOCAL: {
        const unsupportedReason = new LocalPlatformUtil().unsupportedReason()
        if (unsupportedReason !== null) {
          throw new Error(unsupportedReason)
        }

        return new LocalProvider({ contextTokens, idleUnloadSeconds, isThinkingEnabled, providerName })
      }
      case LlmProviderKind.OLLAMA: {
        return new OllamaProvider({ baseUrl: normalizedBaseUrl, contextTokens, isThinkingEnabled, providerName })
      }
      case LlmProviderKind.Z_AI: {
        return new ZaiProvider({ apiKey, baseUrl: normalizedBaseUrl, isThinkingEnabled, providerName })
      }
      default: {
        throw typeUtil.exhaustiveError('LlmProviderRegistry.create', kind)
      }
    }
  }

  protected _normalizedBaseUrl(params: { rawBaseUrl: string }): string {
    const { rawBaseUrl } = params

    return rawBaseUrl.trim().replace(/\/+$/, '')
  }

  protected _withoutVersionSuffix(params: { baseUrl: string }): string {
    const { baseUrl } = params
    if (baseUrl.endsWith('/v1')) {
      return baseUrl.slice(0, -'/v1'.length)
    }

    return baseUrl
  }
}

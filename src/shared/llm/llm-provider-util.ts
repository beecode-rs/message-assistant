import { typeUtil } from '@beecode/msh-util/type-util'

import {
  ANTHROPIC_DEFAULT_BASE_URL,
  OLLAMA_CONTEXT_TOKENS_DEFAULT,
  OLLAMA_CONTEXT_TOKENS_MAX,
  OLLAMA_CONTEXT_TOKENS_MIN,
  OLLAMA_DEFAULT_BASE_URL,
  Z_AI_CODING_PLAN_BASE_URL,
  Z_AI_DEFAULT_BASE_URL,
} from '#src/shared/llm/llm-defaults'
import {
  type LlmAllowedModel,
  type LlmModelReferenceParts,
  LlmProviderEndpoint,
  type LlmProviderEndpointOption,
  LlmProviderKind,
  type LlmProviderSettings,
} from '#src/shared/types'

export class LlmProviderUtil {
  protected readonly _modelReferenceSeparator = '/'

  protected readonly _numberSuffixRegex = / \d+$/

  buildModelReference(params: { modelId: string; providerName: string }): string {
    const { modelId, providerName } = params

    return `${providerName}${this._modelReferenceSeparator}${modelId}`
  }

  parseModelReference(params: { modelReference: string }): LlmModelReferenceParts | undefined {
    const { modelReference } = params
    const separatorIndex = modelReference.indexOf(this._modelReferenceSeparator)
    if (separatorIndex <= 0 || separatorIndex === modelReference.length - 1) {
      return undefined
    }

    return {
      modelId: modelReference.slice(separatorIndex + 1),
      providerName: modelReference.slice(0, separatorIndex),
    }
  }

  listAllowedModelReferences(params: { providers: LlmProviderSettings[] }): string[] {
    const { providers } = params

    return providers.flatMap((provider) => {
      return provider.allowedModels.map((modelId) => {
        return this.buildModelReference({ modelId, providerName: provider.name })
      })
    })
  }

  findAllowedModel(params: { modelReference: string; providers: LlmProviderSettings[] }): LlmAllowedModel | undefined {
    const { modelReference, providers } = params
    const reference = this.parseModelReference({ modelReference })
    if (reference === undefined) {
      return undefined
    }
    const provider = this.findProviderByName({ providerName: reference.providerName, providers })
    if (!provider?.allowedModels.includes(reference.modelId)) {
      return undefined
    }

    return { modelId: reference.modelId, provider }
  }

  isModelReferenceAllowed(params: { modelReference: string; providers: LlmProviderSettings[] }): boolean {
    return this.findAllowedModel(params) !== undefined
  }

  resolveEffectiveModelReference(params: { defaultModelReference: string; requestedModelReference: string }): string {
    const { defaultModelReference, requestedModelReference } = params
    if (requestedModelReference !== '') {
      return requestedModelReference
    }

    return defaultModelReference
  }

  findProviderById(params: { providerId: string; providers: LlmProviderSettings[] }): LlmProviderSettings | undefined {
    const { providerId, providers } = params

    return providers.find((provider) => {
      return provider.id === providerId
    })
  }

  findProviderByName(params: {
    providerName: string
    providers: LlmProviderSettings[]
  }): LlmProviderSettings | undefined {
    const { providerName, providers } = params

    return providers.find((provider) => {
      return provider.name === providerName
    })
  }

  listProviderKinds(): LlmProviderKind[] {
    return [LlmProviderKind.ANTHROPIC, LlmProviderKind.OLLAMA, LlmProviderKind.Z_AI]
  }

  getProviderKindLabel(params: { kind: LlmProviderKind }): string {
    const { kind } = params

    switch (kind) {
      case LlmProviderKind.ANTHROPIC: {
        return 'Anthropic'
      }
      case LlmProviderKind.OLLAMA: {
        return 'Ollama'
      }
      case LlmProviderKind.Z_AI: {
        return 'Z.ai'
      }
      default: {
        throw typeUtil.exhaustiveError('LlmProviderUtil.getProviderKindLabel', kind)
      }
    }
  }

  getDefaultBaseUrl(params: { kind: LlmProviderKind }): string {
    const { kind } = params

    switch (kind) {
      case LlmProviderKind.ANTHROPIC: {
        return ANTHROPIC_DEFAULT_BASE_URL
      }
      case LlmProviderKind.OLLAMA: {
        return OLLAMA_DEFAULT_BASE_URL
      }
      case LlmProviderKind.Z_AI: {
        return Z_AI_DEFAULT_BASE_URL
      }
      default: {
        throw typeUtil.exhaustiveError('LlmProviderUtil.getDefaultBaseUrl', kind)
      }
    }
  }

  listEndpoints(params: { kind: LlmProviderKind }): LlmProviderEndpointOption[] {
    const { kind } = params
    const defaultBaseUrl = this.getDefaultBaseUrl({ kind })

    switch (kind) {
      case LlmProviderKind.ANTHROPIC:
      case LlmProviderKind.OLLAMA: {
        return [{ baseUrl: defaultBaseUrl, endpoint: LlmProviderEndpoint.DEFAULT, label: 'Default' }]
      }
      case LlmProviderKind.Z_AI: {
        return [
          { baseUrl: defaultBaseUrl, endpoint: LlmProviderEndpoint.DEFAULT, label: 'Standard API' },
          { baseUrl: Z_AI_CODING_PLAN_BASE_URL, endpoint: LlmProviderEndpoint.CODING_PLAN, label: 'Coding Plan' },
        ]
      }
      default: {
        throw typeUtil.exhaustiveError('LlmProviderUtil.listEndpoints', kind)
      }
    }
  }

  getEndpointBaseUrl(params: { endpoint: LlmProviderEndpoint; kind: LlmProviderKind }): string {
    const { endpoint, kind } = params
    const endpoints = this.listEndpoints({ kind })
    const matchingEndpoint = endpoints.find((endpointOption) => {
      return endpointOption.endpoint === endpoint
    })

    return matchingEndpoint?.baseUrl ?? ''
  }

  findEndpoint(params: { baseUrl: string; kind: LlmProviderKind }): LlmProviderEndpoint {
    const { baseUrl, kind } = params
    if (baseUrl === '') {
      return LlmProviderEndpoint.DEFAULT
    }
    const endpoints = this.listEndpoints({ kind })
    const matchingEndpoint = endpoints.find((endpointOption) => {
      return endpointOption.baseUrl === baseUrl
    })

    return matchingEndpoint?.endpoint ?? LlmProviderEndpoint.CUSTOM
  }

  hasApiKey(params: { kind: LlmProviderKind }): boolean {
    const { kind } = params

    switch (kind) {
      case LlmProviderKind.ANTHROPIC:
      case LlmProviderKind.Z_AI: {
        return true
      }
      case LlmProviderKind.OLLAMA: {
        return false
      }
      default: {
        throw typeUtil.exhaustiveError('LlmProviderUtil.hasApiKey', kind)
      }
    }
  }

  hasContextTokens(params: { kind: LlmProviderKind }): boolean {
    const { kind } = params

    switch (kind) {
      case LlmProviderKind.ANTHROPIC:
      case LlmProviderKind.Z_AI: {
        return false
      }
      case LlmProviderKind.OLLAMA: {
        return true
      }
      default: {
        throw typeUtil.exhaustiveError('LlmProviderUtil.hasContextTokens', kind)
      }
    }
  }

  resolveContextTokens(params: { provider: LlmProviderSettings }): number {
    const { provider } = params

    return provider.ollama?.contextTokens ?? OLLAMA_CONTEXT_TOKENS_DEFAULT
  }

  clampContextTokens(params: { tokens: number }): number {
    const { tokens } = params
    if (tokens < OLLAMA_CONTEXT_TOKENS_MIN) {
      return OLLAMA_CONTEXT_TOKENS_MIN
    }
    if (tokens > OLLAMA_CONTEXT_TOKENS_MAX) {
      return OLLAMA_CONTEXT_TOKENS_MAX
    }

    return tokens
  }

  isContextTokensValid(params: { tokens: number }): boolean {
    const { tokens } = params

    return Number.isInteger(tokens) && tokens >= OLLAMA_CONTEXT_TOKENS_MIN && tokens <= OLLAMA_CONTEXT_TOKENS_MAX
  }

  isProviderNameValid(params: { name: string }): boolean {
    const { name } = params
    const trimmedName = name.trim()
    if (trimmedName === '') {
      return false
    }

    return !trimmedName.includes(this._modelReferenceSeparator)
  }

  sanitizeProviderName(params: { kind: LlmProviderKind; name: string }): string {
    const { kind, name } = params
    const sanitizedName = name.replaceAll(this._modelReferenceSeparator, '-').trim()
    if (sanitizedName === '') {
      return this.getProviderKindLabel({ kind })
    }

    return sanitizedName
  }

  isProviderNameTaken(params: { name: string; providers: LlmProviderSettings[] }): boolean {
    const { name, providers } = params

    return providers.some((provider) => {
      return provider.name === name
    })
  }

  suggestUniqueProviderName(params: { baseName: string; providers: LlmProviderSettings[] }): string {
    const { baseName, providers } = params
    if (!this.isProviderNameTaken({ name: baseName, providers })) {
      return baseName
    }
    const stemName = baseName.replace(this._numberSuffixRegex, '')
    const numberedNames = Array.from({ length: providers.length + 1 }, (_item, index) => {
      return `${stemName} ${String(index + 2)}`
    })
    const availableName = numberedNames.find((candidateName) => {
      return !this.isProviderNameTaken({ name: candidateName, providers })
    })

    return availableName ?? baseName
  }
}

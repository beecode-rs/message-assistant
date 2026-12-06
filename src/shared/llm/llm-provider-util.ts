import { typeUtil } from '@beecode/msh-util/type-util'

import {
  ANTHROPIC_DEFAULT_BASE_URL,
  CONTEXT_TOKENS_DEFAULT,
  CONTEXT_TOKENS_MAX,
  CONTEXT_TOKENS_MIN,
  MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT,
  MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX,
  MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN,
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

  listProviderKinds(params: { isMacNativeSupported?: boolean } = {}): LlmProviderKind[] {
    const { isMacNativeSupported } = params
    if (isMacNativeSupported) {
      return [LlmProviderKind.ANTHROPIC, LlmProviderKind.MAC_NATIVE, LlmProviderKind.OLLAMA, LlmProviderKind.Z_AI]
    }

    return [LlmProviderKind.ANTHROPIC, LlmProviderKind.OLLAMA, LlmProviderKind.Z_AI]
  }

  getProviderKindLabel(params: { kind: LlmProviderKind }): string {
    const { kind } = params

    switch (kind) {
      case LlmProviderKind.ANTHROPIC: {
        return 'Anthropic'
      }
      case LlmProviderKind.MAC_NATIVE: {
        return 'Mac native'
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

  getThinkingDescription(params: { kind: LlmProviderKind }): string {
    const { kind } = params

    switch (kind) {
      case LlmProviderKind.ANTHROPIC: {
        return 'Anthropic answers without thinking; this app never asks it to think.'
      }
      case LlmProviderKind.MAC_NATIVE: {
        return 'Off tells the local engine to skip the thinking of the model, which is faster. On lets the model think. The model is reloaded when this changes.'
      }
      case LlmProviderKind.OLLAMA: {
        return 'Off asks the model to answer without thinking first, which is faster. On leaves it to the default of the model.'
      }
      case LlmProviderKind.Z_AI: {
        return 'Off asks the model to answer without thinking first, which is faster. GLM-5.3 and newer always think, so they get the lightest reasoning instead. On leaves it to the default of the model.'
      }
      default: {
        throw typeUtil.exhaustiveError('LlmProviderUtil.getThinkingDescription', kind)
      }
    }
  }

  getDefaultBaseUrl(params: { kind: LlmProviderKind }): string {
    const { kind } = params

    switch (kind) {
      case LlmProviderKind.ANTHROPIC: {
        return ANTHROPIC_DEFAULT_BASE_URL
      }
      case LlmProviderKind.MAC_NATIVE: {
        return ''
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
      case LlmProviderKind.MAC_NATIVE:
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
      case LlmProviderKind.MAC_NATIVE:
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
      case LlmProviderKind.MAC_NATIVE:
      case LlmProviderKind.OLLAMA: {
        return true
      }
      default: {
        throw typeUtil.exhaustiveError('LlmProviderUtil.hasContextTokens', kind)
      }
    }
  }

  hasIdleUnloadSeconds(params: { kind: LlmProviderKind }): boolean {
    const { kind } = params

    switch (kind) {
      case LlmProviderKind.ANTHROPIC:
      case LlmProviderKind.OLLAMA:
      case LlmProviderKind.Z_AI: {
        return false
      }
      case LlmProviderKind.MAC_NATIVE: {
        return true
      }
      default: {
        throw typeUtil.exhaustiveError('LlmProviderUtil.hasIdleUnloadSeconds', kind)
      }
    }
  }

  hasThinking(params: { kind: LlmProviderKind }): boolean {
    const { kind } = params

    switch (kind) {
      case LlmProviderKind.ANTHROPIC: {
        return false
      }
      case LlmProviderKind.MAC_NATIVE:
      case LlmProviderKind.OLLAMA:
      case LlmProviderKind.Z_AI: {
        return true
      }
      default: {
        throw typeUtil.exhaustiveError('LlmProviderUtil.hasThinking', kind)
      }
    }
  }

  resolveIdleUnloadSeconds(params: { provider: LlmProviderSettings }): number {
    const { provider } = params

    return provider.macNative?.idleUnloadSeconds ?? MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT
  }

  clampIdleUnloadSeconds(params: { seconds: number }): number {
    const { seconds } = params
    if (seconds < MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN) {
      return MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN
    }
    if (seconds > MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX) {
      return MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX
    }

    return seconds
  }

  isIdleUnloadSecondsValid(params: { seconds: number }): boolean {
    const { seconds } = params

    return (
      Number.isInteger(seconds) &&
      seconds >= MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN &&
      seconds <= MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX
    )
  }

  withIdleUnloadSeconds(params: { idleUnloadSeconds: number; provider: LlmProviderSettings }): LlmProviderSettings {
    const { idleUnloadSeconds, provider } = params
    if (!this.hasIdleUnloadSeconds({ kind: provider.kind })) {
      return provider
    }

    return {
      ...provider,
      macNative: { contextTokens: this.resolveContextTokens({ provider }), idleUnloadSeconds },
    }
  }

  isThinkingEnabled(params: { provider: LlmProviderSettings }): boolean {
    const { provider } = params

    return provider.isThinkingEnabled ?? false
  }

  resolveContextTokens(params: { provider: LlmProviderSettings }): number {
    const { provider } = params

    switch (provider.kind) {
      case LlmProviderKind.ANTHROPIC:
      case LlmProviderKind.Z_AI: {
        return CONTEXT_TOKENS_DEFAULT
      }
      case LlmProviderKind.MAC_NATIVE: {
        return provider.macNative?.contextTokens ?? CONTEXT_TOKENS_DEFAULT
      }
      case LlmProviderKind.OLLAMA: {
        return provider.ollama?.contextTokens ?? CONTEXT_TOKENS_DEFAULT
      }
      default: {
        throw typeUtil.exhaustiveError('LlmProviderUtil.resolveContextTokens', provider.kind)
      }
    }
  }

  clampContextTokens(params: { tokens: number }): number {
    const { tokens } = params
    if (tokens < CONTEXT_TOKENS_MIN) {
      return CONTEXT_TOKENS_MIN
    }
    if (tokens > CONTEXT_TOKENS_MAX) {
      return CONTEXT_TOKENS_MAX
    }

    return tokens
  }

  isContextTokensValid(params: { tokens: number }): boolean {
    const { tokens } = params

    return Number.isInteger(tokens) && tokens >= CONTEXT_TOKENS_MIN && tokens <= CONTEXT_TOKENS_MAX
  }

  withContextTokens(params: { contextTokens: number; provider: LlmProviderSettings }): LlmProviderSettings {
    const { contextTokens, provider } = params

    switch (provider.kind) {
      case LlmProviderKind.ANTHROPIC:
      case LlmProviderKind.Z_AI: {
        return provider
      }
      case LlmProviderKind.MAC_NATIVE: {
        return {
          ...provider,
          macNative: { contextTokens, idleUnloadSeconds: this.resolveIdleUnloadSeconds({ provider }) },
        }
      }
      case LlmProviderKind.OLLAMA: {
        return { ...provider, ollama: { contextTokens } }
      }
      default: {
        throw typeUtil.exhaustiveError('LlmProviderUtil.withContextTokens', provider.kind)
      }
    }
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

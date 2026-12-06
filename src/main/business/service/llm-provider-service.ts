import { settingsDalSingleton } from '#src/main/dal/settings-dal'
import type { LlmProviderAdapter } from '#src/main/lib/llm/llm-provider'
import { LlmProviderRegistry } from '#src/main/lib/llm/llm-provider-registry'
import { LlmProviderUtil } from '#src/shared/llm/llm-provider-util'
import type { LlmModel, LlmProviderSettings } from '#src/shared/types'

type LlmResolvedModel = {
  adapter: LlmProviderAdapter
  modelId: string
}

export class LlmProviderService {
  protected readonly _llmProviderUtil = new LlmProviderUtil()

  protected readonly _registry = new LlmProviderRegistry()

  async listModels(params: { providerId: string }): Promise<LlmModel[]> {
    const { providerId } = params
    const settings = settingsDalSingleton().get()
    const provider = this._llmProviderUtil.findProviderById({ providerId, providers: settings.llmProviders })
    if (provider === undefined) {
      throw new Error('The provider no longer exists. Reopen Settings → General → Providers.')
    }

    return await this._createAdapter({ provider }).listModels()
  }

  resolveModel(params: { modelReference: string }): LlmResolvedModel {
    const { modelReference } = params
    const settings = settingsDalSingleton().get()
    const allowedModel = this._llmProviderUtil.findAllowedModel({
      modelReference,
      providers: settings.llmProviders,
    })
    if (allowedModel === undefined) {
      throw new Error(`Model "${modelReference}" is not allowed. Allow it under Settings → General → Providers.`)
    }

    return { adapter: this._createAdapter({ provider: allowedModel.provider }), modelId: allowedModel.modelId }
  }

  protected _createAdapter(params: { provider: LlmProviderSettings }): LlmProviderAdapter {
    const { provider } = params

    return this._registry.create({
      apiKey: provider.apiKey,
      baseUrl: provider.baseUrl,
      contextTokens: this._llmProviderUtil.resolveContextTokens({ provider }),
      idleUnloadSeconds: this._llmProviderUtil.resolveIdleUnloadSeconds({ provider }),
      isThinkingEnabled: this._llmProviderUtil.isThinkingEnabled({ provider }),
      kind: provider.kind,
      providerName: provider.name,
    })
  }
}

import { localEngineServiceSingleton } from '#src/main/business/service/local-engine-service'
import { LocalModelDal } from '#src/main/dal/local-model-dal'
import type { LlmProviderAdapter } from '#src/main/lib/llm/llm-provider'
import type { LlmModel } from '#src/shared/types'

export class LocalProvider implements LlmProviderAdapter {
  protected readonly _contextTokens: number

  protected readonly _dal = new LocalModelDal()

  protected readonly _idleUnloadSeconds: number

  protected readonly _isThinkingEnabled: boolean

  constructor(params: {
    contextTokens: number
    idleUnloadSeconds: number
    isThinkingEnabled?: boolean
    providerName: string
  }) {
    const { contextTokens, idleUnloadSeconds, isThinkingEnabled } = params
    this._contextTokens = contextTokens
    this._idleUnloadSeconds = idleUnloadSeconds
    this._isThinkingEnabled = isThinkingEnabled ?? false
  }

  listModels(): Promise<LlmModel[]> {
    const models = this._dal.listModelIds().map((modelId) => {
      return { id: modelId, name: modelId }
    })

    return Promise.resolve(models)
  }

  async complete(params: {
    model: string
    signal: AbortSignal
    system: string
    timeoutMs: number
    user: string
  }): Promise<string> {
    const { model, signal, system, timeoutMs, user } = params

    return await localEngineServiceSingleton().complete({
      contextTokens: this._contextTokens,
      idleUnloadSeconds: this._idleUnloadSeconds,
      isThinkingEnabled: this._isThinkingEnabled,
      modelId: model,
      signal,
      system,
      timeoutMs,
      user,
    })
  }
}

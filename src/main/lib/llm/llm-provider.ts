import type { LlmModel } from '#src/shared/types'

export interface LlmProviderAdapter {
  complete(params: {
    model: string
    signal: AbortSignal
    system: string
    timeoutMs: number
    user: string
  }): Promise<string>
  listModels(): Promise<LlmModel[]>
}

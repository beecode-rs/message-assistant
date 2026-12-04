import type { LlmModel } from '#src/shared/types'

const cachedModelsByCacheKey = new Map<string, LlmModel[]>()

export const llmModelCache = {
  list(params: { cacheKey: string }): LlmModel[] | undefined {
    const { cacheKey } = params

    return cachedModelsByCacheKey.get(cacheKey)
  },

  save(params: { cacheKey: string; models: LlmModel[] }): void {
    const { cacheKey, models } = params
    cachedModelsByCacheKey.set(cacheKey, models)
  },
}

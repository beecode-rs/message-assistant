import { create } from 'zustand'

import { api } from '#src/renderer/src/api'
import {
  type AppCapabilities,
  type LocalCatalogModel,
  type LocalEngineStatus,
  type LocalModel,
  type LocalModelDownloadOption,
  type LocalModelDownloadProgress,
  type LocalModelRepo,
} from '#src/shared/types'

interface LocalModelStore {
  capabilities: AppCapabilities | null
  downloads: LocalModelDownloadProgress[]
  engineStatus: LocalEngineStatus | null
  models: LocalModel[] | null
  cancelDownload: (params: { modelId: string }) => Promise<void>
  downloadCatalogModel: (params: { model: LocalCatalogModel; providerId: string }) => Promise<void>
  downloadRepoModel: (params: {
    option: Pick<LocalModelDownloadOption, 'modelId' | 'weightPath'>
    providerId: string
    repoId: string
  }) => Promise<void>
  inspectRepo: (params: { input: string }) => Promise<LocalModelRepo>
  load: () => Promise<void>
  removeModel: (params: { modelId: string }) => Promise<void>
  replaceDownloadProgress: (progress: LocalModelDownloadProgress) => void
  replaceEngineStatus: (status: LocalEngineStatus) => void
  replaceModels: (models: LocalModel[]) => void
}

type LoadTracker = {
  isEngineStatusReplaced: boolean
  isModelsReplaced: boolean
  liveModelIds: Set<string>
  removedModelIds: Set<string>
}

const unsubscribeFunctions: (() => void)[] = []

const loadTrackers = new Set<LoadTracker>()

const mergeDownloadProgress = (params: {
  downloads: LocalModelDownloadProgress[]
  progress: LocalModelDownloadProgress
}): LocalModelDownloadProgress[] => {
  const { downloads, progress } = params
  const otherDownloads = downloads.filter((download) => {
    return download.modelId !== progress.modelId
  })
  if (progress.state === 'done') {
    return otherDownloads
  }

  return [...otherDownloads, progress]
}

const mergeDownloadSnapshot = (params: {
  downloads: LocalModelDownloadProgress[]
  liveModelIds: Set<string>
  snapshot: LocalModelDownloadProgress[]
}): LocalModelDownloadProgress[] => {
  const { downloads, liveModelIds, snapshot } = params

  return snapshot
    .filter((progress) => {
      return !liveModelIds.has(progress.modelId)
    })
    .reduce((mergedDownloads, progress) => {
      return mergeDownloadProgress({ downloads: mergedDownloads, progress })
    }, downloads)
}

const startDownload = async (params: {
  modelId: string
  providerId: string
  repoId: string
  weightPath: string
}): Promise<void> => {
  const isStarted = await api.downloadLocalModel(params)
  if (!isStarted) {
    throw new Error('The download could not be started.')
  }
}

const toSettledValue = <Value>(params: { fallback: Value; result: PromiseSettledResult<Value> }): Value => {
  const { fallback, result } = params
  if (result.status === 'rejected') {
    return fallback
  }

  return result.value
}

const withoutModel = (params: { modelId: string; models: LocalModel[] | null }): LocalModel[] | null => {
  const { modelId, models } = params
  if (models === null) {
    return null
  }

  return models.filter((model) => {
    return model.id !== modelId
  })
}

const toLoadedEngineStatus = (params: {
  current: LocalEngineStatus | null
  result: PromiseSettledResult<LocalEngineStatus>
  tracker: LoadTracker
}): LocalEngineStatus | null => {
  const { current, result, tracker } = params
  if (tracker.isEngineStatusReplaced) {
    return current
  }

  return toSettledValue({ fallback: current, result })
}

const toLoadedModels = (params: {
  current: LocalModel[] | null
  result: PromiseSettledResult<LocalModel[]>
  tracker: LoadTracker
}): LocalModel[] | null => {
  const { current, result, tracker } = params
  if (tracker.isModelsReplaced) {
    return current
  }

  return [...tracker.removedModelIds].reduce<LocalModel[] | null>(
    (models, modelId) => {
      return withoutModel({ modelId, models })
    },
    toSettledValue({ fallback: current, result }),
  )
}

export const useLocalModelStore = create<LocalModelStore>((set, get) => ({
  cancelDownload: async (params) => {
    await api.cancelLocalModelDownload({ modelId: params.modelId })
  },
  capabilities: null,
  downloadCatalogModel: async (params) => {
    const { model, providerId } = params

    await startDownload({ modelId: model.id, providerId, repoId: model.repoId, weightPath: model.weightPath })
  },
  downloadRepoModel: async (params) => {
    const { option, providerId, repoId } = params

    await startDownload({ modelId: option.modelId, providerId, repoId, weightPath: option.weightPath })
  },
  downloads: [],
  engineStatus: null,
  inspectRepo: (params) => {
    return api.inspectLocalModelRepo({ input: params.input })
  },
  load: async () => {
    if (unsubscribeFunctions.length === 0) {
      unsubscribeFunctions.push(
        api.onLocalModelsChanged(get().replaceModels),
        api.onLocalModelDownloadChanged(get().replaceDownloadProgress),
        api.onLocalEngineStatusChanged(get().replaceEngineStatus),
      )
    }
    const tracker: LoadTracker = {
      isEngineStatusReplaced: false,
      isModelsReplaced: false,
      liveModelIds: new Set(),
      removedModelIds: new Set(),
    }
    loadTrackers.add(tracker)
    const [capabilitiesResult, engineStatusResult, modelsResult, downloadsResult] = await Promise.allSettled([
      api.getAppCapabilities(),
      api.getLocalEngineStatus(),
      api.listLocalModels(),
      api.listLocalModelDownloads(),
    ])
    loadTrackers.delete(tracker)
    set((state) => {
      return {
        capabilities: toSettledValue({ fallback: state.capabilities, result: capabilitiesResult }),
        downloads: mergeDownloadSnapshot({
          downloads: state.downloads,
          liveModelIds: tracker.liveModelIds,
          snapshot: toSettledValue({ fallback: [], result: downloadsResult }),
        }),
        engineStatus: toLoadedEngineStatus({ current: state.engineStatus, result: engineStatusResult, tracker }),
        models: toLoadedModels({ current: state.models, result: modelsResult, tracker }),
      }
    })
  },
  models: null,
  removeModel: async (params) => {
    const isRemoved = await api.removeLocalModel({ modelId: params.modelId })
    if (!isRemoved) {
      throw new Error('The model could not be removed.')
    }
    loadTrackers.forEach((tracker) => {
      tracker.removedModelIds.add(params.modelId)
    })
    set((state) => {
      return { models: withoutModel({ modelId: params.modelId, models: state.models }) }
    })
  },
  replaceDownloadProgress: (progress) => {
    loadTrackers.forEach((tracker) => {
      tracker.liveModelIds.add(progress.modelId)
    })
    set((state) => {
      return { downloads: mergeDownloadProgress({ downloads: state.downloads, progress }) }
    })
  },
  replaceEngineStatus: (status) => {
    loadTrackers.forEach((tracker) => {
      tracker.isEngineStatusReplaced = true
    })
    set({ engineStatus: status })
  },
  replaceModels: (models) => {
    loadTrackers.forEach((tracker) => {
      tracker.isModelsReplaced = true
    })
    set({ models })
  },
}))

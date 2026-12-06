import { create } from 'zustand'

import { api } from '#src/renderer/src/api'
import {
  type AppCapabilities,
  type MacNativeCatalogModel,
  type MacNativeEngineStatus,
  type MacNativeModel,
  type MacNativeModelDownloadOption,
  type MacNativeModelDownloadProgress,
  type MacNativeModelRepo,
} from '#src/shared/types'

interface MacNativeModelStore {
  capabilities: AppCapabilities | null
  downloads: MacNativeModelDownloadProgress[]
  engineStatus: MacNativeEngineStatus | null
  models: MacNativeModel[] | null
  cancelDownload: (params: { modelId: string }) => Promise<void>
  downloadCatalogModel: (params: { model: MacNativeCatalogModel }) => Promise<void>
  downloadRepoModel: (params: { option: MacNativeModelDownloadOption; repoId: string }) => Promise<void>
  inspectRepo: (params: { input: string }) => Promise<MacNativeModelRepo>
  load: () => Promise<void>
  removeModel: (params: { modelId: string }) => Promise<void>
  replaceDownloadProgress: (progress: MacNativeModelDownloadProgress) => void
  replaceEngineStatus: (status: MacNativeEngineStatus) => void
  replaceModels: (models: MacNativeModel[]) => void
}

const unsubscribeFunctions: (() => void)[] = []

const mergeDownloadProgress = (params: {
  downloads: MacNativeModelDownloadProgress[]
  progress: MacNativeModelDownloadProgress
}): MacNativeModelDownloadProgress[] => {
  const { downloads, progress } = params
  const otherDownloads = downloads.filter((download) => {
    return download.modelId !== progress.modelId
  })
  if (progress.state === 'done') {
    return otherDownloads
  }

  return [...otherDownloads, progress]
}

const startDownload = async (params: { modelId: string; repoId: string; weightPath: string }): Promise<void> => {
  const isStarted = await api.downloadMacNativeModel(params)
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

const withoutModel = (params: { modelId: string; models: MacNativeModel[] | null }): MacNativeModel[] | null => {
  const { modelId, models } = params
  if (models === null) {
    return null
  }

  return models.filter((model) => {
    return model.id !== modelId
  })
}

export const useMacNativeModelStore = create<MacNativeModelStore>((set, get) => ({
  cancelDownload: async (params) => {
    await api.cancelMacNativeModelDownload({ modelId: params.modelId })
  },
  capabilities: null,
  downloadCatalogModel: async (params) => {
    const { model } = params

    await startDownload({ modelId: model.id, repoId: model.repoId, weightPath: model.weightPath })
  },
  downloadRepoModel: async (params) => {
    const { option, repoId } = params

    await startDownload({ modelId: option.modelId, repoId, weightPath: option.weightPath })
  },
  downloads: [],
  engineStatus: null,
  inspectRepo: (params) => {
    return api.inspectMacNativeModelRepo({ input: params.input })
  },
  load: async () => {
    if (unsubscribeFunctions.length === 0) {
      unsubscribeFunctions.push(
        api.onMacNativeModelsChanged(get().replaceModels),
        api.onMacNativeModelDownloadChanged(get().replaceDownloadProgress),
        api.onMacNativeEngineStatusChanged(get().replaceEngineStatus),
      )
    }
    const [capabilitiesResult, engineStatusResult, modelsResult] = await Promise.allSettled([
      api.getAppCapabilities(),
      api.getMacNativeEngineStatus(),
      api.listMacNativeModels(),
    ])
    set((state) => {
      return {
        capabilities: toSettledValue({ fallback: state.capabilities, result: capabilitiesResult }),
        engineStatus: toSettledValue({ fallback: state.engineStatus, result: engineStatusResult }),
        models: toSettledValue({ fallback: state.models, result: modelsResult }),
      }
    })
  },
  models: null,
  removeModel: async (params) => {
    const isRemoved = await api.removeMacNativeModel({ modelId: params.modelId })
    if (!isRemoved) {
      throw new Error('The model could not be removed.')
    }
    set((state) => {
      return { models: withoutModel({ modelId: params.modelId, models: state.models }) }
    })
  },
  replaceDownloadProgress: (progress) => {
    set((state) => {
      return { downloads: mergeDownloadProgress({ downloads: state.downloads, progress }) }
    })
  },
  replaceEngineStatus: (status) => {
    set({ engineStatus: status })
  },
  replaceModels: (models) => {
    set({ models })
  },
}))

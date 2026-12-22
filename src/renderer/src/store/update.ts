import { create } from 'zustand'

import { api } from '#src/renderer/src/api'
import {
  type UpdateDownloadProgress,
  type UpdateDownloadResult,
  type UpdateDownloadStatus,
  type UpdateStatus,
} from '#src/shared/types'

export type UpdateFlowState = 'downloaded' | 'downloading' | 'idle' | 'installing' | 'restart-required'

interface UpdateStore {
  downloadError: string | null
  downloadPercent: number | null
  downloadResult: UpdateDownloadResult | null
  downloadState: UpdateFlowState
  status: UpdateStatus | null
  check: () => Promise<void>
  download: () => Promise<void>
  init: () => void
  load: () => Promise<void>
  replace: (status: UpdateStatus) => void
  replaceDownloadProgress: (progress: UpdateDownloadProgress) => void
  restart: () => void
}

let unsubscribeFromChanges: (() => void) | null = null

let unsubscribeFromDownloadChanges: (() => void) | null = null

let downloadChangeCount = 0

let statusChangeCount = 0

const toDownloadPercent = (progress: UpdateDownloadProgress): number | null => {
  if (progress.totalBytes <= 0) {
    return null
  }

  return Math.floor((progress.receivedBytes / progress.totalBytes) * 100)
}

const toFlowState = (state: UpdateDownloadStatus): UpdateFlowState => {
  switch (state) {
    case 'completed': {
      return 'downloaded'
    }
    case 'downloading': {
      return 'downloading'
    }
    case 'installing': {
      return 'installing'
    }
    case 'restart-required': {
      return 'restart-required'
    }
    default: {
      return 'idle'
    }
  }
}

const toDownloadOutcomeSlice = (params: {
  downloadError: string | null
  progress: UpdateDownloadProgress
}): Partial<Pick<UpdateStore, 'downloadError' | 'downloadResult'>> => {
  const { downloadError, progress } = params
  const filePath = progress.filePath ?? null
  switch (progress.state) {
    case 'completed': {
      return { downloadResult: { filePath, outcome: 'installer-opened' } }
    }
    case 'error': {
      return { downloadError: downloadError ?? progress.errorMessage ?? 'The download failed.' }
    }
    case 'restart-required': {
      return { downloadResult: { filePath, outcome: 'restart-required' } }
    }
    default: {
      return {}
    }
  }
}

export const useUpdateStore = create<UpdateStore>((set, get) => ({
  check: async () => {
    const status = await api.checkForUpdate()
    set({ status })
  },
  download: async () => {
    downloadChangeCount += 1
    set({ downloadError: null, downloadPercent: null, downloadResult: null, downloadState: 'downloading' })
    try {
      const result = await api.downloadUpdate()
      set({ downloadResult: result })
    } catch (err) {
      set({ downloadError: String(err), downloadState: 'idle' })
    }
  },
  downloadError: null,

  downloadPercent: null,
  downloadResult: null,

  downloadState: 'idle',
  init: () => {
    if (unsubscribeFromChanges !== null) {
      return
    }
    unsubscribeFromChanges = api.onUpdateChanged(get().replace)
    unsubscribeFromDownloadChanges = api.onDownloadChanged(get().replaceDownloadProgress)
    void get().load()
  },

  load: async () => {
    const statusChangeCountAtStart = statusChangeCount
    const downloadChangeCountAtStart = downloadChangeCount
    const [statusResult, progressResult] = await Promise.allSettled([
      api.getUpdateStatus(),
      api.getUpdateDownloadProgress(),
    ])
    if (statusResult.status === 'fulfilled' && statusChangeCount === statusChangeCountAtStart) {
      set({ status: statusResult.value })
    }
    if (progressResult.status === 'fulfilled' && downloadChangeCount === downloadChangeCountAtStart) {
      get().replaceDownloadProgress(progressResult.value)
    }
  },
  replace: (status) => {
    statusChangeCount += 1
    set({ status })
  },
  replaceDownloadProgress: (progress) => {
    downloadChangeCount += 1
    set((state) => {
      return {
        downloadPercent: toDownloadPercent(progress),
        downloadState: toFlowState(progress.state),
        ...toDownloadOutcomeSlice({ downloadError: state.downloadError, progress }),
      }
    })
  },
  restart: () => {
    api.restartUpdate().catch(() => {
      return undefined
    })
  },
  status: null,
}))

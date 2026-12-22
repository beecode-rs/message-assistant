// Supplements: no local-model.contract.yaml exists on purpose.
// Covers: the Local model store the provider settings rely on. load() takes the capabilities,
// the engine status and the models from three main process calls and keeps the previous value of a
// call that fails; the three event subscriptions are registered once and each one updates its own
// slice; a download entry is kept through queued, downloading, verifying, error and cancelled and
// dropped when it reports done; every action calls the matching api member with the right
// arguments, rejects when the main process reports that nothing was done, and hands an error of the
// main process to its caller as it arrived, IPC prefix included (the components strip that prefix
// when they show it, see the component tests). This is a Vitest fallback because contract yaml
// cannot express it: the store imports `#src/renderer/src/api`, which reads `window.api` (absent
// outside Electron), so the module must be mocked with vi.mock.
// The store keeps its event subscriptions in a module-level array, so every test loads a fresh copy
// of the module through vi.resetModules.
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { useLocalModelStore } from '#src/renderer/src/store/local-model'
import { LOCAL_MODEL_CATALOG } from '#src/shared/llm/local-model-catalog'
import type {
  AppCapabilities,
  LocalEngineStatus,
  LocalModel,
  LocalModelDownloadOption,
  LocalModelDownloadProgress,
  LocalModelDownloadState,
  LocalModelRepo,
} from '#src/shared/types'

type LoadedSlices = {
  capabilities: AppCapabilities | null
  engineStatus: LocalEngineStatus | null
  models: LocalModel[] | null
}

type LocalModelStoreHook = typeof useLocalModelStore

const apiMock = vi.hoisted(() => {
  const downloadListeners: unknown[] = []
  const engineStatusListeners: unknown[] = []
  const modelListeners: unknown[] = []
  const unsubscribe = vi.fn()

  return {
    cancelLocalModelDownload: vi.fn(),
    downloadListeners,
    downloadLocalModel: vi.fn(),
    engineStatusListeners,
    getAppCapabilities: vi.fn(),
    getLocalEngineStatus: vi.fn(),
    inspectLocalModelRepo: vi.fn(),
    listLocalModelDownloads: vi.fn(),
    listLocalModels: vi.fn(),
    modelListeners,
    onLocalEngineStatusChanged: vi.fn((cb: unknown) => {
      engineStatusListeners.push(cb)

      return unsubscribe
    }),
    onLocalModelDownloadChanged: vi.fn((cb: unknown) => {
      downloadListeners.push(cb)

      return unsubscribe
    }),
    onLocalModelsChanged: vi.fn((cb: unknown) => {
      modelListeners.push(cb)

      return unsubscribe
    }),
    removeLocalModel: vi.fn(),
    unsubscribe,
  }
})

vi.mock('#src/renderer/src/api', () => ({
  api: {
    cancelLocalModelDownload: apiMock.cancelLocalModelDownload,
    downloadLocalModel: apiMock.downloadLocalModel,
    getAppCapabilities: apiMock.getAppCapabilities,
    getLocalEngineStatus: apiMock.getLocalEngineStatus,
    inspectLocalModelRepo: apiMock.inspectLocalModelRepo,
    listLocalModelDownloads: apiMock.listLocalModelDownloads,
    listLocalModels: apiMock.listLocalModels,
    onLocalEngineStatusChanged: apiMock.onLocalEngineStatusChanged,
    onLocalModelDownloadChanged: apiMock.onLocalModelDownloadChanged,
    onLocalModelsChanged: apiMock.onLocalModelsChanged,
    removeLocalModel: apiMock.removeLocalModel,
  },
}))

const catalogModel = LOCAL_MODEL_CATALOG[0]

const supportedCapabilities: AppCapabilities = { isLocalLlmSupported: true, localLlmUnsupportedReason: null }

const idleEngineStatus: LocalEngineStatus = { isActive: false, modelId: null }

const gemmaOnDisk: LocalModel = {
  id: catalogModel.id,
  repoId: catalogModel.repoId,
  sizeBytes: catalogModel.sizeBytes,
  title: catalogModel.title,
}

const customModel: LocalModel = { id: 'qwen2.5-7b-instruct', repoId: 'owner/repo', sizeBytes: 1, title: 'custom' }

const downloadOption: LocalModelDownloadOption = {
  modelId: 'qwen2.5-7b-instruct',
  sizeBytes: 4670482121,
  title: 'qwen2.5-7b-instruct-q4_k_m.gguf',
  weightPath: 'qwen2.5-7b-instruct-q4_k_m.gguf',
}

const repo: LocalModelRepo = { options: [downloadOption], repoId: 'owner/repo' }

const progress = (overrides: Partial<LocalModelDownloadProgress> = {}): LocalModelDownloadProgress => {
  return {
    errorMessage: null,
    modelId: catalogModel.id,
    receivedBytes: 0,
    repoId: catalogModel.repoId,
    state: 'queued',
    totalBytes: 0,
    weightPath: catalogModel.weightPath,
    ...overrides,
  }
}

const loadFreshStore = async (): Promise<LocalModelStoreHook> => {
  vi.resetModules()
  const storeModule = await import('#src/renderer/src/store/local-model')

  return storeModule.useLocalModelStore
}

beforeEach(() => {
  Object.values(apiMock).forEach((member) => {
    if (vi.isMockFunction(member)) {
      member.mockReset()
    }
  })
  apiMock.downloadListeners.length = 0
  apiMock.engineStatusListeners.length = 0
  apiMock.modelListeners.length = 0
  apiMock.downloadLocalModel.mockResolvedValue(true)
  apiMock.getAppCapabilities.mockResolvedValue(supportedCapabilities)
  apiMock.getLocalEngineStatus.mockResolvedValue(idleEngineStatus)
  apiMock.inspectLocalModelRepo.mockResolvedValue(repo)
  apiMock.listLocalModelDownloads.mockResolvedValue([])
  apiMock.listLocalModels.mockResolvedValue([gemmaOnDisk])
  apiMock.removeLocalModel.mockResolvedValue(true)
})

describe('LocalModelStore.load', () => {
  it('starts with nothing loaded', async () => {
    const store = await loadFreshStore()

    expect(store.getState()).toMatchObject({ capabilities: null, downloads: [], engineStatus: null, models: null })
    expect(apiMock.onLocalModelsChanged).not.toHaveBeenCalled()
    expect(apiMock.onLocalModelDownloadChanged).not.toHaveBeenCalled()
    expect(apiMock.onLocalEngineStatusChanged).not.toHaveBeenCalled()
  })

  it('takes the capabilities, the engine status and the models from the main process', async () => {
    const store = await loadFreshStore()

    await store.getState().load()

    const state = store.getState()
    expect(state.capabilities).toEqual(supportedCapabilities)
    expect(state.engineStatus).toEqual(idleEngineStatus)
    expect(state.models).toEqual([gemmaOnDisk])
    expect(state.downloads).toEqual([])
    expect(apiMock.getAppCapabilities).toHaveBeenCalledTimes(1)
    expect(apiMock.getLocalEngineStatus).toHaveBeenCalledTimes(1)
    expect(apiMock.listLocalModels).toHaveBeenCalledTimes(1)
  })

  it.each([
    { apiMember: 'getAppCapabilities', slice: 'capabilities' },
    { apiMember: 'getLocalEngineStatus', slice: 'engineStatus' },
    { apiMember: 'listLocalModels', slice: 'models' },
  ] as const)('keeps the previous $slice while the other slices move on when $apiMember fails', async (testCase) => {
    const store = await loadFreshStore()
    const previousSlices: LoadedSlices = {
      capabilities: supportedCapabilities,
      engineStatus: idleEngineStatus,
      models: [gemmaOnDisk],
    }
    const nextSlices: LoadedSlices = {
      capabilities: { isLocalLlmSupported: false, localLlmUnsupportedReason: 'Needs Apple silicon' },
      engineStatus: { isActive: true, modelId: catalogModel.id },
      models: [customModel],
    }
    await store.getState().load()
    apiMock.getAppCapabilities.mockResolvedValue(nextSlices.capabilities)
    apiMock.getLocalEngineStatus.mockResolvedValue(nextSlices.engineStatus)
    apiMock.listLocalModels.mockResolvedValue(nextSlices.models)
    apiMock[testCase.apiMember].mockRejectedValueOnce(new Error('main process is gone'))

    await store.getState().load()

    expect(store.getState()).toMatchObject({ ...nextSlices, [testCase.slice]: previousSlices[testCase.slice] })
  })

  it('leaves a slice at its initial empty value when its very first load fails', async () => {
    const store = await loadFreshStore()
    apiMock.getAppCapabilities.mockRejectedValue(new Error('main process is gone'))

    await store.getState().load()

    const state = store.getState()
    expect(state.capabilities).toBeNull()
    expect(state.engineStatus).toEqual(idleEngineStatus)
    expect(state.models).toEqual([gemmaOnDisk])
  })

  it('subscribes to the three main process events once, however often it loads', async () => {
    const store = await loadFreshStore()

    await store.getState().load()
    await store.getState().load()

    expect(apiMock.onLocalModelsChanged).toHaveBeenCalledTimes(1)
    expect(apiMock.onLocalModelDownloadChanged).toHaveBeenCalledTimes(1)
    expect(apiMock.onLocalEngineStatusChanged).toHaveBeenCalledTimes(1)
    expect(apiMock.unsubscribe).not.toHaveBeenCalled()
  })
})

describe('LocalModelStore.load download snapshot', () => {
  const resumed = progress({ receivedBytes: 40, state: 'downloading', totalBytes: 100 })
  const queued = progress({ modelId: customModel.id })

  const loadWhileSnapshotIsPending = async (params: {
    events: LocalModelDownloadProgress[]
  }): Promise<LocalModelStoreHook> => {
    const { events } = params
    const store = await loadFreshStore()
    const resolvers: ((downloads: LocalModelDownloadProgress[]) => void)[] = []
    apiMock.listLocalModelDownloads.mockReturnValue(
      new Promise((resolve) => {
        resolvers.push(resolve)
      }),
    )
    const loading = store.getState().load()
    const onDownloadChanged = apiMock.downloadListeners[0] as (download: LocalModelDownloadProgress) => void
    events.forEach((event) => {
      onDownloadChanged(event)
    })
    resolvers[0]?.([resumed, queued])
    await loading

    return store
  }

  it('restores the downloads the main process is still working on', async () => {
    const store = await loadFreshStore()
    apiMock.listLocalModelDownloads.mockResolvedValue([resumed, queued])

    await store.getState().load()

    expect(store.getState().downloads).toEqual([resumed, queued])
  })

  it('keeps a live event that arrived while the snapshot was in flight over the snapshot entry', async () => {
    const live = progress({ receivedBytes: 70, state: 'downloading', totalBytes: 100 })

    const store = await loadWhileSnapshotIsPending({ events: [live] })

    expect(store.getState().downloads).toEqual([live, queued])
  })

  it('does not bring back a download that reported done while the snapshot was in flight', async () => {
    const store = await loadWhileSnapshotIsPending({ events: [progress({ state: 'done' })] })

    expect(store.getState().downloads).toEqual([queued])
  })

  it('leaves the tracked downloads as they are when the snapshot fails', async () => {
    const store = await loadFreshStore()
    store.getState().replaceDownloadProgress(resumed)
    apiMock.listLocalModelDownloads.mockRejectedValue(new Error('main process is gone'))

    await store.getState().load()

    expect(store.getState().downloads).toEqual([resumed])
    expect(store.getState().models).toEqual([gemmaOnDisk])
  })
})

describe('LocalModelStore.load against newer changes', () => {
  const loadWhileModelsArePending = async (params: {
    change: (store: LocalModelStoreHook) => Promise<void>
  }): Promise<LocalModelStoreHook> => {
    const { change } = params
    const store = await loadFreshStore()
    const resolvers: ((models: LocalModel[]) => void)[] = []
    apiMock.listLocalModels.mockReturnValue(
      new Promise((resolve) => {
        resolvers.push(resolve)
      }),
    )
    const loading = store.getState().load()
    await change(store)
    resolvers[0]?.([gemmaOnDisk, customModel])
    await loading

    return store
  }

  it('keeps live models and a live engine status that arrived while the load was in flight', async () => {
    const liveStatus: LocalEngineStatus = { isActive: true, modelId: customModel.id }

    const store = await loadWhileModelsArePending({
      change: async (hook) => {
        hook.getState().replaceModels([customModel])
        hook.getState().replaceEngineStatus(liveStatus)
      },
    })

    expect(store.getState()).toMatchObject({ engineStatus: liveStatus, models: [customModel] })
  })

  it('does not bring back a model removed while the load was in flight', async () => {
    const store = await loadWhileModelsArePending({
      change: async (hook) => {
        await hook.getState().removeModel({ modelId: gemmaOnDisk.id })
      },
    })

    expect(store.getState().models).toEqual([customModel])
  })
})

describe('LocalModelStore event subscriptions', () => {
  let store: LocalModelStoreHook

  beforeEach(async () => {
    store = await loadFreshStore()
    await store.getState().load()
  })

  it('replaces the models when the main process reports a change, and leaves the other slices alone', () => {
    const onModelsChanged = apiMock.modelListeners[0] as (models: LocalModel[]) => void

    onModelsChanged([customModel])

    expect(store.getState()).toMatchObject({
      capabilities: supportedCapabilities,
      downloads: [],
      engineStatus: idleEngineStatus,
      models: [customModel],
    })
  })

  it('replaces the engine status when the main process reports a change, and leaves the other slices alone', () => {
    const onEngineStatusChanged = apiMock.engineStatusListeners[0] as (status: LocalEngineStatus) => void

    onEngineStatusChanged({ isActive: true, modelId: catalogModel.id })

    expect(store.getState()).toMatchObject({
      capabilities: supportedCapabilities,
      downloads: [],
      engineStatus: { isActive: true, modelId: catalogModel.id },
      models: [gemmaOnDisk],
    })
  })

  it('tracks the download the main process reports, and leaves the other slices alone', () => {
    const onDownloadChanged = apiMock.downloadListeners[0] as (download: LocalModelDownloadProgress) => void

    onDownloadChanged(progress({ receivedBytes: 10, state: 'downloading', totalBytes: 100 }))
    onDownloadChanged(progress({ receivedBytes: 100, state: 'downloading', totalBytes: 100 }))

    expect(store.getState()).toMatchObject({
      capabilities: supportedCapabilities,
      downloads: [progress({ receivedBytes: 100, state: 'downloading', totalBytes: 100 })],
      engineStatus: idleEngineStatus,
      models: [gemmaOnDisk],
    })
  })
})

describe('LocalModelStore download progress', () => {
  let store: LocalModelStoreHook

  beforeEach(async () => {
    store = await loadFreshStore()
  })

  it.each<LocalModelDownloadState>(['queued', 'downloading', 'verifying', 'error', 'cancelled'])(
    'keeps a download that reports %s',
    (state) => {
      const reported = progress({ errorMessage: state === 'error' ? 'Disk full' : null, state })

      store.getState().replaceDownloadProgress(reported)

      expect(store.getState().downloads).toEqual([reported])
    },
  )

  it('drops a download once it reports done', () => {
    store.getState().replaceDownloadProgress(progress())

    store.getState().replaceDownloadProgress(progress({ receivedBytes: 100, state: 'done', totalBytes: 100 }))

    expect(store.getState().downloads).toEqual([])
  })

  it('keeps the other downloads when one of them reports done', () => {
    store.getState().replaceDownloadProgress(progress())
    store.getState().replaceDownloadProgress(progress({ modelId: customModel.id, state: 'downloading' }))

    store.getState().replaceDownloadProgress(progress({ state: 'done' }))

    expect(store.getState().downloads).toEqual([progress({ modelId: customModel.id, state: 'downloading' })])
  })

  it('updates a download it already tracks instead of adding a second entry', () => {
    store.getState().replaceDownloadProgress(progress({ errorMessage: 'Disk full', state: 'error' }))
    store.getState().replaceDownloadProgress(progress())

    expect(store.getState().downloads).toEqual([progress()])
  })
})

describe('LocalModelStore.downloadCatalogModel', () => {
  let store: LocalModelStoreHook

  beforeEach(async () => {
    store = await loadFreshStore()
  })

  it('passes the id, the repository and the weight path of the catalog entry, and nothing else', async () => {
    await store.getState().downloadCatalogModel({ model: catalogModel, providerId: 'p1' })

    expect(apiMock.downloadLocalModel).toHaveBeenCalledTimes(1)
    expect(apiMock.downloadLocalModel).toHaveBeenCalledWith({
      modelId: catalogModel.id,
      providerId: 'p1',
      repoId: catalogModel.repoId,
      weightPath: catalogModel.weightPath,
    })
    expect(store.getState().downloads).toEqual([])
  })

  it('rejects when the main process does not start the download', async () => {
    apiMock.downloadLocalModel.mockResolvedValue(false)

    await expect(store.getState().downloadCatalogModel({ model: catalogModel, providerId: 'p1' })).rejects.toThrow(
      'The download could not be started.',
    )
  })

  it('rejects with the error of the main process as it arrived', async () => {
    const mainProcessError = new Error("Error invoking remote method 'local:download': Error: Disk full")
    apiMock.downloadLocalModel.mockRejectedValueOnce(mainProcessError)

    await expect(store.getState().downloadCatalogModel({ model: catalogModel, providerId: 'p1' })).rejects.toBe(
      mainProcessError,
    )
  })
})

describe('LocalModelStore.downloadRepoModel', () => {
  let store: LocalModelStoreHook

  beforeEach(async () => {
    store = await loadFreshStore()
  })

  it('passes the model id and the weight path of the option together with the repository', async () => {
    await store.getState().downloadRepoModel({ option: downloadOption, providerId: 'p1', repoId: repo.repoId })

    expect(apiMock.downloadLocalModel).toHaveBeenCalledTimes(1)
    expect(apiMock.downloadLocalModel).toHaveBeenCalledWith({
      modelId: downloadOption.modelId,
      providerId: 'p1',
      repoId: repo.repoId,
      weightPath: downloadOption.weightPath,
    })
  })

  it('rejects when the main process does not start the download', async () => {
    apiMock.downloadLocalModel.mockResolvedValue(false)

    await expect(
      store.getState().downloadRepoModel({ option: downloadOption, providerId: 'p1', repoId: repo.repoId }),
    ).rejects.toThrow('The download could not be started.')
  })

  it('rejects with the error of the main process as it arrived', async () => {
    const mainProcessError = new Error("Error invoking remote method 'local:download': Error: Disk full")
    apiMock.downloadLocalModel.mockRejectedValueOnce(mainProcessError)

    await expect(
      store.getState().downloadRepoModel({ option: downloadOption, providerId: 'p1', repoId: repo.repoId }),
    ).rejects.toBe(mainProcessError)
  })
})

describe('LocalModelStore.cancelDownload', () => {
  let store: LocalModelStoreHook

  beforeEach(async () => {
    store = await loadFreshStore()
  })

  it('asks the main process to cancel the download of the model', async () => {
    await store.getState().cancelDownload({ modelId: customModel.id })

    expect(apiMock.cancelLocalModelDownload).toHaveBeenCalledTimes(1)
    expect(apiMock.cancelLocalModelDownload).toHaveBeenCalledWith({ modelId: customModel.id })
  })

  it('leaves the tracked downloads to the main process, which reports the cancellation as an event', async () => {
    store.getState().replaceDownloadProgress(progress({ state: 'downloading' }))

    await store.getState().cancelDownload({ modelId: catalogModel.id })

    expect(store.getState().downloads).toEqual([progress({ state: 'downloading' })])
  })

  it('rejects with the error of the main process as it arrived', async () => {
    const mainProcessError = new Error("Error invoking remote method 'local:cancelDownload': Error: Engine busy")
    apiMock.cancelLocalModelDownload.mockRejectedValueOnce(mainProcessError)

    await expect(store.getState().cancelDownload({ modelId: catalogModel.id })).rejects.toBe(mainProcessError)
  })
})

describe('LocalModelStore.removeModel', () => {
  let store: LocalModelStoreHook

  beforeEach(async () => {
    store = await loadFreshStore()
  })

  it('asks the main process to remove the model and drops it from the list', async () => {
    apiMock.listLocalModels.mockResolvedValue([gemmaOnDisk, customModel])
    await store.getState().load()

    await store.getState().removeModel({ modelId: gemmaOnDisk.id })

    expect(apiMock.removeLocalModel).toHaveBeenCalledTimes(1)
    expect(apiMock.removeLocalModel).toHaveBeenCalledWith({ modelId: gemmaOnDisk.id })
    expect(store.getState().models).toEqual([customModel])
  })

  it('rejects and keeps the list when the main process does not remove the model', async () => {
    await store.getState().load()
    apiMock.removeLocalModel.mockResolvedValue(false)

    await expect(store.getState().removeModel({ modelId: gemmaOnDisk.id })).rejects.toThrow(
      'The model could not be removed.',
    )
    expect(store.getState().models).toEqual([gemmaOnDisk])
  })

  it('keeps the model list unloaded when none was loaded yet', async () => {
    await store.getState().removeModel({ modelId: gemmaOnDisk.id })

    expect(store.getState().models).toBeNull()
  })

  it('rejects with the error of the main process as it arrived', async () => {
    const mainProcessError = new Error("Error invoking remote method 'local:remove': Error: File is busy")
    apiMock.removeLocalModel.mockRejectedValueOnce(mainProcessError)

    await expect(store.getState().removeModel({ modelId: gemmaOnDisk.id })).rejects.toBe(mainProcessError)
  })
})

describe('LocalModelStore.inspectRepo', () => {
  it('asks the main process to inspect the input and returns what it found', async () => {
    const store = await loadFreshStore()

    const foundRepo = await store.getState().inspectRepo({ input: ' https://huggingface.co/owner/repo ' })

    expect(foundRepo).toBe(repo)
    expect(apiMock.inspectLocalModelRepo).toHaveBeenCalledTimes(1)
    expect(apiMock.inspectLocalModelRepo).toHaveBeenCalledWith({ input: ' https://huggingface.co/owner/repo ' })
  })

  it('rejects with the error of the main process as it arrived', async () => {
    const store = await loadFreshStore()
    const mainProcessError = new Error("Error invoking remote method 'local:inspectRepo': Error: Rate limited")
    apiMock.inspectLocalModelRepo.mockRejectedValueOnce(mainProcessError)

    await expect(store.getState().inspectRepo({ input: 'owner/repo' })).rejects.toBe(mainProcessError)
  })
})

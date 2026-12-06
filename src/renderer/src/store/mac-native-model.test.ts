// Supplements: no mac-native-model.contract.yaml exists on purpose.
// Covers: the Mac native model store the provider settings rely on. load() takes the capabilities,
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

import type { useMacNativeModelStore } from '#src/renderer/src/store/mac-native-model'
import { MAC_NATIVE_MODEL_CATALOG } from '#src/shared/llm/mac-native-model-catalog'
import type {
  AppCapabilities,
  MacNativeEngineStatus,
  MacNativeModel,
  MacNativeModelDownloadOption,
  MacNativeModelDownloadProgress,
  MacNativeModelDownloadState,
  MacNativeModelRepo,
} from '#src/shared/types'

type LoadedSlices = {
  capabilities: AppCapabilities | null
  engineStatus: MacNativeEngineStatus | null
  models: MacNativeModel[] | null
}

type MacNativeModelStoreHook = typeof useMacNativeModelStore

const apiMock = vi.hoisted(() => {
  const downloadListeners: unknown[] = []
  const engineStatusListeners: unknown[] = []
  const modelListeners: unknown[] = []
  const unsubscribe = vi.fn()

  return {
    cancelMacNativeModelDownload: vi.fn(),
    downloadListeners,
    downloadMacNativeModel: vi.fn(),
    engineStatusListeners,
    getAppCapabilities: vi.fn(),
    getMacNativeEngineStatus: vi.fn(),
    inspectMacNativeModelRepo: vi.fn(),
    listMacNativeModels: vi.fn(),
    modelListeners,
    onMacNativeEngineStatusChanged: vi.fn((cb: unknown) => {
      engineStatusListeners.push(cb)

      return unsubscribe
    }),
    onMacNativeModelDownloadChanged: vi.fn((cb: unknown) => {
      downloadListeners.push(cb)

      return unsubscribe
    }),
    onMacNativeModelsChanged: vi.fn((cb: unknown) => {
      modelListeners.push(cb)

      return unsubscribe
    }),
    removeMacNativeModel: vi.fn(),
    unsubscribe,
  }
})

vi.mock('#src/renderer/src/api', () => ({
  api: {
    cancelMacNativeModelDownload: apiMock.cancelMacNativeModelDownload,
    downloadMacNativeModel: apiMock.downloadMacNativeModel,
    getAppCapabilities: apiMock.getAppCapabilities,
    getMacNativeEngineStatus: apiMock.getMacNativeEngineStatus,
    inspectMacNativeModelRepo: apiMock.inspectMacNativeModelRepo,
    listMacNativeModels: apiMock.listMacNativeModels,
    onMacNativeEngineStatusChanged: apiMock.onMacNativeEngineStatusChanged,
    onMacNativeModelDownloadChanged: apiMock.onMacNativeModelDownloadChanged,
    onMacNativeModelsChanged: apiMock.onMacNativeModelsChanged,
    removeMacNativeModel: apiMock.removeMacNativeModel,
  },
}))

const catalogModel = MAC_NATIVE_MODEL_CATALOG[0]

const supportedCapabilities: AppCapabilities = { isMacNativeLlmSupported: true, macNativeLlmUnsupportedReason: null }

const idleEngineStatus: MacNativeEngineStatus = { isActive: false, modelId: null }

const gemmaOnDisk: MacNativeModel = {
  id: catalogModel.id,
  repoId: catalogModel.repoId,
  sizeBytes: catalogModel.sizeBytes,
  title: catalogModel.title,
}

const customModel: MacNativeModel = { id: 'qwen2.5-7b-instruct', repoId: 'owner/repo', sizeBytes: 1, title: 'custom' }

const downloadOption: MacNativeModelDownloadOption = {
  modelId: 'qwen2.5-7b-instruct',
  sizeBytes: 4670482121,
  title: 'qwen2.5-7b-instruct-q4_k_m.gguf',
  weightPath: 'qwen2.5-7b-instruct-q4_k_m.gguf',
}

const repo: MacNativeModelRepo = { options: [downloadOption], repoId: 'owner/repo' }

const progress = (overrides: Partial<MacNativeModelDownloadProgress> = {}): MacNativeModelDownloadProgress => {
  return {
    errorMessage: null,
    modelId: catalogModel.id,
    receivedBytes: 0,
    state: 'queued',
    totalBytes: 0,
    ...overrides,
  }
}

const loadFreshStore = async (): Promise<MacNativeModelStoreHook> => {
  vi.resetModules()
  const storeModule = await import('#src/renderer/src/store/mac-native-model')

  return storeModule.useMacNativeModelStore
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
  apiMock.downloadMacNativeModel.mockResolvedValue(true)
  apiMock.getAppCapabilities.mockResolvedValue(supportedCapabilities)
  apiMock.getMacNativeEngineStatus.mockResolvedValue(idleEngineStatus)
  apiMock.inspectMacNativeModelRepo.mockResolvedValue(repo)
  apiMock.listMacNativeModels.mockResolvedValue([gemmaOnDisk])
  apiMock.removeMacNativeModel.mockResolvedValue(true)
})

describe('MacNativeModelStore.load', () => {
  it('starts with nothing loaded', async () => {
    const store = await loadFreshStore()

    expect(store.getState()).toMatchObject({ capabilities: null, downloads: [], engineStatus: null, models: null })
    expect(apiMock.onMacNativeModelsChanged).not.toHaveBeenCalled()
    expect(apiMock.onMacNativeModelDownloadChanged).not.toHaveBeenCalled()
    expect(apiMock.onMacNativeEngineStatusChanged).not.toHaveBeenCalled()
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
    expect(apiMock.getMacNativeEngineStatus).toHaveBeenCalledTimes(1)
    expect(apiMock.listMacNativeModels).toHaveBeenCalledTimes(1)
  })

  it.each([
    { apiMember: 'getAppCapabilities', slice: 'capabilities' },
    { apiMember: 'getMacNativeEngineStatus', slice: 'engineStatus' },
    { apiMember: 'listMacNativeModels', slice: 'models' },
  ] as const)('keeps the previous $slice while the other slices move on when $apiMember fails', async (testCase) => {
    const store = await loadFreshStore()
    const previousSlices: LoadedSlices = {
      capabilities: supportedCapabilities,
      engineStatus: idleEngineStatus,
      models: [gemmaOnDisk],
    }
    const nextSlices: LoadedSlices = {
      capabilities: { isMacNativeLlmSupported: false, macNativeLlmUnsupportedReason: 'Needs Apple silicon' },
      engineStatus: { isActive: true, modelId: catalogModel.id },
      models: [customModel],
    }
    await store.getState().load()
    apiMock.getAppCapabilities.mockResolvedValue(nextSlices.capabilities)
    apiMock.getMacNativeEngineStatus.mockResolvedValue(nextSlices.engineStatus)
    apiMock.listMacNativeModels.mockResolvedValue(nextSlices.models)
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

    expect(apiMock.onMacNativeModelsChanged).toHaveBeenCalledTimes(1)
    expect(apiMock.onMacNativeModelDownloadChanged).toHaveBeenCalledTimes(1)
    expect(apiMock.onMacNativeEngineStatusChanged).toHaveBeenCalledTimes(1)
    expect(apiMock.unsubscribe).not.toHaveBeenCalled()
  })
})

describe('MacNativeModelStore event subscriptions', () => {
  let store: MacNativeModelStoreHook

  beforeEach(async () => {
    store = await loadFreshStore()
    await store.getState().load()
  })

  it('replaces the models when the main process reports a change, and leaves the other slices alone', () => {
    const onModelsChanged = apiMock.modelListeners[0] as (models: MacNativeModel[]) => void

    onModelsChanged([customModel])

    expect(store.getState()).toMatchObject({
      capabilities: supportedCapabilities,
      downloads: [],
      engineStatus: idleEngineStatus,
      models: [customModel],
    })
  })

  it('replaces the engine status when the main process reports a change, and leaves the other slices alone', () => {
    const onEngineStatusChanged = apiMock.engineStatusListeners[0] as (status: MacNativeEngineStatus) => void

    onEngineStatusChanged({ isActive: true, modelId: catalogModel.id })

    expect(store.getState()).toMatchObject({
      capabilities: supportedCapabilities,
      downloads: [],
      engineStatus: { isActive: true, modelId: catalogModel.id },
      models: [gemmaOnDisk],
    })
  })

  it('tracks the download the main process reports, and leaves the other slices alone', () => {
    const onDownloadChanged = apiMock.downloadListeners[0] as (download: MacNativeModelDownloadProgress) => void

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

describe('MacNativeModelStore download progress', () => {
  let store: MacNativeModelStoreHook

  beforeEach(async () => {
    store = await loadFreshStore()
  })

  it.each<MacNativeModelDownloadState>(['queued', 'downloading', 'verifying', 'error', 'cancelled'])(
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

describe('MacNativeModelStore.downloadCatalogModel', () => {
  let store: MacNativeModelStoreHook

  beforeEach(async () => {
    store = await loadFreshStore()
  })

  it('passes the id, the repository and the weight path of the catalog entry, and nothing else', async () => {
    await store.getState().downloadCatalogModel({ model: catalogModel })

    expect(apiMock.downloadMacNativeModel).toHaveBeenCalledTimes(1)
    expect(apiMock.downloadMacNativeModel).toHaveBeenCalledWith({
      modelId: catalogModel.id,
      repoId: catalogModel.repoId,
      weightPath: catalogModel.weightPath,
    })
    expect(store.getState().downloads).toEqual([])
  })

  it('rejects when the main process does not start the download', async () => {
    apiMock.downloadMacNativeModel.mockResolvedValue(false)

    await expect(store.getState().downloadCatalogModel({ model: catalogModel })).rejects.toThrow(
      'The download could not be started.',
    )
  })

  it('rejects with the error of the main process as it arrived', async () => {
    const mainProcessError = new Error("Error invoking remote method 'macNative:download': Error: Disk full")
    apiMock.downloadMacNativeModel.mockRejectedValueOnce(mainProcessError)

    await expect(store.getState().downloadCatalogModel({ model: catalogModel })).rejects.toBe(mainProcessError)
  })
})

describe('MacNativeModelStore.downloadRepoModel', () => {
  let store: MacNativeModelStoreHook

  beforeEach(async () => {
    store = await loadFreshStore()
  })

  it('passes the model id and the weight path of the option together with the repository', async () => {
    await store.getState().downloadRepoModel({ option: downloadOption, repoId: repo.repoId })

    expect(apiMock.downloadMacNativeModel).toHaveBeenCalledTimes(1)
    expect(apiMock.downloadMacNativeModel).toHaveBeenCalledWith({
      modelId: downloadOption.modelId,
      repoId: repo.repoId,
      weightPath: downloadOption.weightPath,
    })
  })

  it('rejects when the main process does not start the download', async () => {
    apiMock.downloadMacNativeModel.mockResolvedValue(false)

    await expect(store.getState().downloadRepoModel({ option: downloadOption, repoId: repo.repoId })).rejects.toThrow(
      'The download could not be started.',
    )
  })

  it('rejects with the error of the main process as it arrived', async () => {
    const mainProcessError = new Error("Error invoking remote method 'macNative:download': Error: Disk full")
    apiMock.downloadMacNativeModel.mockRejectedValueOnce(mainProcessError)

    await expect(store.getState().downloadRepoModel({ option: downloadOption, repoId: repo.repoId })).rejects.toBe(
      mainProcessError,
    )
  })
})

describe('MacNativeModelStore.cancelDownload', () => {
  let store: MacNativeModelStoreHook

  beforeEach(async () => {
    store = await loadFreshStore()
  })

  it('asks the main process to cancel the download of the model', async () => {
    await store.getState().cancelDownload({ modelId: customModel.id })

    expect(apiMock.cancelMacNativeModelDownload).toHaveBeenCalledTimes(1)
    expect(apiMock.cancelMacNativeModelDownload).toHaveBeenCalledWith({ modelId: customModel.id })
  })

  it('leaves the tracked downloads to the main process, which reports the cancellation as an event', async () => {
    store.getState().replaceDownloadProgress(progress({ state: 'downloading' }))

    await store.getState().cancelDownload({ modelId: catalogModel.id })

    expect(store.getState().downloads).toEqual([progress({ state: 'downloading' })])
  })

  it('rejects with the error of the main process as it arrived', async () => {
    const mainProcessError = new Error("Error invoking remote method 'macNative:cancelDownload': Error: Engine busy")
    apiMock.cancelMacNativeModelDownload.mockRejectedValueOnce(mainProcessError)

    await expect(store.getState().cancelDownload({ modelId: catalogModel.id })).rejects.toBe(mainProcessError)
  })
})

describe('MacNativeModelStore.removeModel', () => {
  let store: MacNativeModelStoreHook

  beforeEach(async () => {
    store = await loadFreshStore()
  })

  it('asks the main process to remove the model and drops it from the list', async () => {
    apiMock.listMacNativeModels.mockResolvedValue([gemmaOnDisk, customModel])
    await store.getState().load()

    await store.getState().removeModel({ modelId: gemmaOnDisk.id })

    expect(apiMock.removeMacNativeModel).toHaveBeenCalledTimes(1)
    expect(apiMock.removeMacNativeModel).toHaveBeenCalledWith({ modelId: gemmaOnDisk.id })
    expect(store.getState().models).toEqual([customModel])
  })

  it('rejects and keeps the list when the main process does not remove the model', async () => {
    await store.getState().load()
    apiMock.removeMacNativeModel.mockResolvedValue(false)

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
    const mainProcessError = new Error("Error invoking remote method 'macNative:remove': Error: File is busy")
    apiMock.removeMacNativeModel.mockRejectedValueOnce(mainProcessError)

    await expect(store.getState().removeModel({ modelId: gemmaOnDisk.id })).rejects.toBe(mainProcessError)
  })
})

describe('MacNativeModelStore.inspectRepo', () => {
  it('asks the main process to inspect the input and returns what it found', async () => {
    const store = await loadFreshStore()

    const foundRepo = await store.getState().inspectRepo({ input: ' https://huggingface.co/owner/repo ' })

    expect(foundRepo).toBe(repo)
    expect(apiMock.inspectMacNativeModelRepo).toHaveBeenCalledTimes(1)
    expect(apiMock.inspectMacNativeModelRepo).toHaveBeenCalledWith({ input: ' https://huggingface.co/owner/repo ' })
  })

  it('rejects with the error of the main process as it arrived', async () => {
    const store = await loadFreshStore()
    const mainProcessError = new Error("Error invoking remote method 'macNative:inspectRepo': Error: Rate limited")
    apiMock.inspectMacNativeModelRepo.mockRejectedValueOnce(mainProcessError)

    await expect(store.getState().inspectRepo({ input: 'owner/repo' })).rejects.toBe(mainProcessError)
  })
})

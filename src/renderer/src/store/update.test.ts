// Supplements: no update.contract.yaml exists on purpose. Covers: the Update store restoring the
// download state when the settings window is recreated, the outcome and the error a live progress
// event carries for a window that did not start the download, and a live event winning over the
// snapshot that is still in flight. This is a Vitest fallback because contract yaml cannot express
// it: the store imports `#src/renderer/src/api`, which reads `window.api` (absent outside
// Electron), so the module must be mocked with vi.mock. The store keeps its subscriptions and its
// event counters at module level, so every test loads a fresh copy through vi.resetModules.
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { useUpdateStore } from '#src/renderer/src/store/update'
import type { UpdateDownloadProgress, UpdateStatus } from '#src/shared/types'

const apiMock = vi.hoisted(() => ({
  downloadUpdate: vi.fn(),
  getUpdateDownloadProgress: vi.fn(),
  getUpdateStatus: vi.fn(),
  onDownloadChanged: vi.fn(),
  onUpdateChanged: vi.fn(),
}))

vi.mock('#src/renderer/src/api', () => ({ api: apiMock }))

const updateAvailable: UpdateStatus = {
  asset: null,
  currentVersion: '1.0.0',
  error: null,
  latestVersion: '1.1.0',
  releaseUrl: '',
  state: 'updateAvailable',
}

const progress = (overrides: Partial<UpdateDownloadProgress> = {}): UpdateDownloadProgress => {
  return { receivedBytes: 0, state: 'idle', totalBytes: 0, ...overrides }
}

const loadFreshStore = async (): Promise<typeof useUpdateStore> => {
  vi.resetModules()
  const storeModule = await import('#src/renderer/src/store/update')

  return storeModule.useUpdateStore
}

beforeEach(() => {
  Object.values(apiMock).forEach((member) => {
    member.mockReset()
  })
  apiMock.getUpdateStatus.mockResolvedValue(updateAvailable)
  apiMock.getUpdateDownloadProgress.mockResolvedValue(progress())
})

describe('UpdateStore.load', () => {
  it.each([
    { downloadPercent: 40, downloadState: 'downloading', state: 'downloading' },
    { downloadPercent: 40, downloadState: 'installing', state: 'installing' },
  ] as const)('restores a download that is $state', async (testCase) => {
    apiMock.getUpdateDownloadProgress.mockResolvedValue(
      progress({ receivedBytes: 40, state: testCase.state, totalBytes: 100 }),
    )
    const store = await loadFreshStore()

    await store.getState().load()

    expect(store.getState()).toMatchObject({
      downloadError: null,
      downloadPercent: testCase.downloadPercent,
      downloadResult: null,
      downloadState: testCase.downloadState,
      status: updateAvailable,
    })
  })

  it.each([
    { downloadState: 'downloaded', outcome: 'installer-opened', state: 'completed' },
    { downloadState: 'restart-required', outcome: 'restart-required', state: 'restart-required' },
  ] as const)('restores the result of a download that is $state', async (testCase) => {
    apiMock.getUpdateDownloadProgress.mockResolvedValue(progress({ filePath: '/tmp/app.dmg', state: testCase.state }))
    const store = await loadFreshStore()

    await store.getState().load()

    expect(store.getState()).toMatchObject({
      downloadResult: { filePath: '/tmp/app.dmg', outcome: testCase.outcome },
      downloadState: testCase.downloadState,
    })
  })

  it('restores the error of a failed download', async () => {
    apiMock.getUpdateDownloadProgress.mockResolvedValue(progress({ errorMessage: 'Disk full', state: 'error' }))
    const store = await loadFreshStore()

    await store.getState().load()

    expect(store.getState()).toMatchObject({ downloadError: 'Disk full', downloadState: 'idle' })
  })

  it('restores the status when the download progress cannot be read', async () => {
    apiMock.getUpdateDownloadProgress.mockRejectedValue(new Error('No handler registered'))
    const store = await loadFreshStore()

    await store.getState().load()

    expect(store.getState()).toMatchObject({ downloadState: 'idle', status: updateAvailable })
  })

  it('keeps a live event that arrived while the snapshot was in flight', async () => {
    const resolvers: ((snapshot: UpdateDownloadProgress) => void)[] = []
    apiMock.getUpdateDownloadProgress.mockReturnValue(
      new Promise((resolve) => {
        resolvers.push(resolve)
      }),
    )
    const store = await loadFreshStore()
    const loading = store.getState().load()

    store.getState().replaceDownloadProgress(progress({ filePath: '/tmp/app.dmg', state: 'completed' }))
    store.getState().replace({ ...updateAvailable, state: 'checking' })
    resolvers[0]?.(progress({ receivedBytes: 90, state: 'downloading', totalBytes: 100 }))
    await loading

    expect(store.getState()).toMatchObject({ downloadState: 'downloaded', status: { state: 'checking' } })
  })
})

describe('UpdateStore download error', () => {
  it('shows the error of a live event in a window that did not start the download', async () => {
    const store = await loadFreshStore()

    store.getState().replaceDownloadProgress(progress({ errorMessage: 'Disk full', state: 'error' }))

    expect(store.getState()).toMatchObject({ downloadError: 'Disk full', downloadState: 'idle' })
  })

  it('keeps the message of the rejected download over the event that follows it', async () => {
    apiMock.downloadUpdate.mockRejectedValue(new Error('Request refused'))
    const store = await loadFreshStore()

    await store.getState().download()
    store.getState().replaceDownloadProgress(progress({ errorMessage: 'Disk full', state: 'error' }))

    expect(store.getState().downloadError).toBe('Error: Request refused')
  })

  it('takes the message of the rejection when the event arrives first', async () => {
    const store = await loadFreshStore()
    apiMock.downloadUpdate.mockImplementation(async () => {
      store.getState().replaceDownloadProgress(progress({ errorMessage: 'Disk full', state: 'error' }))
      throw new Error('Disk full')
    })

    await store.getState().download()

    expect(store.getState().downloadError).toBe('Error: Disk full')
  })
})

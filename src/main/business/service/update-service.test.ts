// Supplements: no update-service.contract.yaml exists on purpose. UpdateService imports `electron`
// and streams a download into a real file, which contract yaml cannot express. `electron`, `fetch`,
// the constants and the logger are mocked; the stream pipeline and the file system are real. The
// clock (progress throttle and stall check) runs on fake timers.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { UpdateService } from '#src/main/business/service/update-service'
import type { UpdateDownloadProgress } from '#src/shared/types'

const mocks = vi.hoisted(() => {
  return {
    downloadsPath: '',
    fetch: vi.fn<(url: string, init?: { signal?: AbortSignal }) => Promise<Response>>(),
    openPath: vi.fn(),
  }
})

vi.mock('electron', () => ({
  app: {
    getPath: (): string => mocks.downloadsPath,
    isPackaged: true,
  },
  shell: {
    openExternal: vi.fn(),
    openPath: (filePath: string): Promise<string> => mocks.openPath(filePath),
  },
}))

vi.mock('#src/main/util/constants', () => ({
  constant: () => ({
    projectName: 'message-assistant',
    projectVersion: '1.0.0',
    update: {
      checkTimeoutMs: 10000,
      downloadIdleTimeoutMs: 30000,
      downloadProgressIntervalMs: 500,
      downloadStallCheckIntervalMs: 5000,
      latestReleaseApiUrl: 'https://example.test/latest',
    },
  }),
}))

vi.mock('#src/main/util/logger', () => ({
  logger: () => ({ debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}))

const ASSET_URL = 'https://example.test/asset'

const IDLE_TIMEOUT_MS = 30000

const PROGRESS_INTERVAL_MS = 500

const SLEEP_MESSAGE = 'The update download was interrupted because the computer went to sleep. Try again.'

const STALL_MESSAGE = 'The update download stopped because no data arrived for 30 seconds. Try again.'

const release = {
  assets: ['.dmg', '.exe', '.deb', '.AppImage'].map((extension) => {
    return { browser_download_url: ASSET_URL, name: `app${extension}`, size: 8 }
  }),
  tag_name: 'v2.0.0',
}

// the body of the latest asset request, fed by hand from each test
let body: ReadableStreamDefaultController<Uint8Array>

const answerWithOpenBody = (): Response => {
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      body = controller
    },
  })

  return new Response(stream, { headers: { 'content-length': '8' } })
}

const flushAsyncWork = (): Promise<void> => {
  return new Promise<void>((resolve) => {
    setImmediate(resolve)
  })
}

// the real clock is used for the deadline, so that this also works while timers run on the fake clock
const waitFor = async (condition: () => boolean): Promise<void> => {
  const deadlineAt = performance.now() + 3000
  while (!condition()) {
    if (performance.now() > deadlineAt) {
      throw new Error('Timed out waiting for a condition')
    }
    await flushAsyncWork()
  }
}

const startDownload = async (service: UpdateService): Promise<{ outcome: Promise<unknown> }> => {
  const outcome = service.downloadLatest().catch((error: unknown) => {
    return error
  })
  await waitFor(() => {
    const { state, totalBytes } = service.getDownloadStatus()

    return state === 'downloading' && totalBytes === 8
  })

  return { outcome }
}

const sendChunk = async (service: UpdateService, text: string): Promise<void> => {
  const expectedBytes = service.getDownloadStatus().receivedBytes + text.length
  body.enqueue(Buffer.from(text))
  await waitFor(() => {
    return service.getDownloadStatus().receivedBytes === expectedBytes
  })
}

const recordProgress = (service: UpdateService): UpdateDownloadProgress[] => {
  const emissions: UpdateDownloadProgress[] = []
  service.onDownloadChange((progress) => {
    emissions.push(progress)
  })

  return emissions
}

const downloadedFiles = (): string[] => {
  return fs.readdirSync(mocks.downloadsPath)
}

beforeEach(() => {
  mocks.downloadsPath = fs.mkdtempSync(path.join(os.tmpdir(), 'message-assistant-update-service-'))
  mocks.openPath.mockResolvedValue('')
  mocks.fetch.mockImplementation((url) => {
    return Promise.resolve(url === ASSET_URL ? answerWithOpenBody() : new Response(JSON.stringify(release)))
  })
  vi.stubGlobal('fetch', mocks.fetch)
  // the AppImage and deb install paths are not under test
  vi.stubEnv('APPIMAGE', undefined)
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  vi.useFakeTimers({ toFake: ['clearInterval', 'Date', 'setInterval'] })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  fs.rmSync(mocks.downloadsPath, { force: true, recursive: true })
})

describe('UpdateService download progress', () => {
  it('keeps the status exact while notifying at most once per interval', async () => {
    const service = new UpdateService()
    const emissions = recordProgress(service)
    const { outcome } = await startDownload(service)
    const emittedBeforeChunks = emissions.length

    await sendChunk(service, 'ab')
    await sendChunk(service, 'cd')
    expect(emissions).toHaveLength(emittedBeforeChunks)
    expect(service.getDownloadStatus().receivedBytes).toBe(4)

    await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL_MS)
    await sendChunk(service, 'ef')
    await sendChunk(service, 'gh')
    expect(emissions).toHaveLength(emittedBeforeChunks + 1)
    expect(emissions.at(-1)?.receivedBytes).toBe(6)

    body.close()
    await outcome
    expect(emissions.at(-1)).toMatchObject({ receivedBytes: 8, state: 'completed' })
  })

  it('clears the stall check once the transfer succeeds', async () => {
    const service = new UpdateService()
    const { outcome } = await startDownload(service)
    expect(vi.getTimerCount()).toBe(1)

    await sendChunk(service, 'abcdefgh')
    body.close()

    await expect(outcome).resolves.toMatchObject({ outcome: 'installer-opened' })
    expect(vi.getTimerCount()).toBe(0)
    expect(downloadedFiles()).toEqual(['app.dmg'])
  })
})

describe('UpdateService stall detection', () => {
  it('aborts with the stall reason once no data arrives for the idle timeout', async () => {
    const service = new UpdateService()
    const { outcome } = await startDownload(service)

    await vi.advanceTimersByTimeAsync(IDLE_TIMEOUT_MS - 5000)
    await sendChunk(service, 'ab')
    await vi.advanceTimersByTimeAsync(IDLE_TIMEOUT_MS - 5000)
    expect(service.getDownloadStatus().state).toBe('downloading')

    await vi.advanceTimersByTimeAsync(5000)

    await expect(outcome).resolves.toMatchObject({ message: STALL_MESSAGE })
    expect(service.getDownloadStatus()).toMatchObject({ errorMessage: STALL_MESSAGE, state: 'error' })
    expect(vi.getTimerCount()).toBe(0)
    expect(downloadedFiles()).toEqual([])
  })

  it('aborts a request that never answers', async () => {
    mocks.fetch.mockImplementation((url, init) => {
      if (url !== ASSET_URL) {
        return Promise.resolve(new Response(JSON.stringify(release)))
      }

      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('This operation was aborted', 'AbortError'))
        })
      })
    })
    const service = new UpdateService()
    const outcome = service.downloadLatest().catch((error: unknown) => {
      return error
    })
    await waitFor(() => {
      return vi.getTimerCount() === 1
    })

    await vi.advanceTimersByTimeAsync(IDLE_TIMEOUT_MS)

    await expect(outcome).resolves.toMatchObject({ message: STALL_MESSAGE })
  })
})

describe('UpdateService.abortDownload', () => {
  it('fails a running transfer with the sleep reason', async () => {
    const service = new UpdateService()
    const emissions = recordProgress(service)
    const { outcome } = await startDownload(service)
    await sendChunk(service, 'ab')

    service.abortDownload()

    await expect(outcome).resolves.toMatchObject({ message: SLEEP_MESSAGE })
    expect(service.getDownloadStatus()).toMatchObject({
      errorMessage: SLEEP_MESSAGE,
      receivedBytes: 2,
      state: 'error',
    })
    expect(
      emissions.filter((progress) => {
        return progress.state === 'error'
      }),
    ).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
    expect(downloadedFiles()).toEqual([])
  })

  it('does nothing when idle', () => {
    const service = new UpdateService()
    const emissions = recordProgress(service)

    service.abortDownload()

    expect(emissions).toEqual([])
    expect(service.getDownloadStatus().state).toBe('idle')
  })

  it('leaves a running install alone', async () => {
    let finishInstall: (value: string) => void = () => {}
    mocks.openPath.mockImplementation(() => {
      return new Promise<string>((resolve) => {
        finishInstall = resolve
      })
    })
    const service = new UpdateService()
    const { outcome } = await startDownload(service)
    body.close()
    await waitFor(() => {
      return mocks.openPath.mock.calls.length === 1
    })

    service.abortDownload()
    finishInstall('')

    await expect(outcome).resolves.toMatchObject({ outcome: 'installer-opened' })
    expect(service.getDownloadStatus().state).toBe('completed')
  })

  it('allows a retry after an abort', async () => {
    const service = new UpdateService()
    const first = await startDownload(service)
    service.abortDownload()
    await first.outcome

    const second = await startDownload(service)
    await sendChunk(service, 'abcdefgh')
    body.close()

    await expect(second.outcome).resolves.toMatchObject({ outcome: 'installer-opened' })
    expect(service.getDownloadStatus()).toMatchObject({ receivedBytes: 8, state: 'completed' })
  })
})

describe('UpdateService.downloadLatest before the transfer', () => {
  const answerReleaseWith = (latest: object): void => {
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify(latest)))
  }

  const assetRequests = (): unknown[] => {
    return mocks.fetch.mock.calls.filter(([url]) => {
      return url === ASSET_URL
    })
  }

  it('rejects a second call made during the release lookup as busy', async () => {
    const service = new UpdateService()
    const first = service.downloadLatest()
    expect(service.getDownloadStatus()).toEqual({ receivedBytes: 0, state: 'downloading', totalBytes: 0 })

    await expect(service.downloadLatest()).rejects.toThrow('Update download already in progress')
    await waitFor(() => {
      return service.getDownloadStatus().totalBytes === 8
    })
    body.close()

    await expect(first).resolves.toMatchObject({ outcome: 'installer-opened' })
    expect(assetRequests()).toHaveLength(1)
  })

  it('ends in error when the release lookup fails and allows a retry', async () => {
    mocks.fetch.mockRejectedValueOnce(new Error('offline'))
    const service = new UpdateService()

    await expect(service.downloadLatest()).rejects.toThrow('offline')
    expect(service.getDownloadStatus()).toMatchObject({ errorMessage: 'offline', state: 'error' })

    const retry = await startDownload(service)
    expect(service.getDownloadStatus().errorMessage).toBeUndefined()
    body.close()

    await expect(retry.outcome).resolves.toMatchObject({ outcome: 'installer-opened' })
  })

  it('ends in error when there is no update', async () => {
    answerReleaseWith({ ...release, tag_name: 'v1.0.0' })
    const service = new UpdateService()

    await expect(service.downloadLatest()).rejects.toThrow('No update available')
    expect(service.getDownloadStatus()).toMatchObject({ state: 'error' })
  })

  it('ends in error when resolving the download target fails', async () => {
    const { downloadsPath } = mocks
    mocks.downloadsPath = undefined as unknown as string
    const service = new UpdateService()

    await expect(service.downloadLatest()).rejects.toThrow()
    expect(service.getDownloadStatus()).toMatchObject({ state: 'error' })
    mocks.downloadsPath = downloadsPath
  })

  it('returns to idle after opening the release page', async () => {
    answerReleaseWith({ ...release, assets: [] })
    const service = new UpdateService()

    await expect(service.downloadLatest()).resolves.toEqual({ filePath: null, outcome: 'release-page' })
    expect(service.getDownloadStatus()).toEqual({ receivedBytes: 0, state: 'idle', totalBytes: 0 })
  })
})

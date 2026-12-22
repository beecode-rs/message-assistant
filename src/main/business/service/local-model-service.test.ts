// Supplements: no local-model-service.contract.yaml exists on purpose. LocalModelService
// imports `electron` transitively and drives the download through real streams and files, which
// contract yaml cannot express. Covered here with the boundaries mocked and everything in between
// real: the Hugging Face hub, the engine service singleton, the settings DAL, the platform check
// and the logger are mocked, while the model DAL runs against the real file system in a throwaway
// user data folder and the downloaded bytes really flow through the staging pipeline (`.part`
// file, revision marker, rename, move). The job clock (the stall check) runs on fake timers.
// Covered: model titles for catalog, custom and manifest-less models, pruning of allowed models
// that are no longer on disk, repository inspection (bare id, file link, downloaded files, no GGUF),
// the download job through queued, downloading, verifying and done, resume from a `.part` file and
// restart when the revision marker differs, the failure paths (network, stalled stream, broken
// stream, incomplete file, failed verification, verification the app stopped), the manifest flag
// that keeps a model out of the list until the engine proved it loads (and the verification-only
// job that finishes one), cancelling queued and running jobs, removing a model, pausing and
// resuming the downloads around a system sleep, and the snapshot of the downloads.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LocalEngineStoppedError } from '#src/main/business/service/local-engine-stopped-error'
import { LocalModelService } from '#src/main/business/service/local-model-service'
import { LocalModelDal, type LocalModelManifest, type LocalStagingMarker } from '#src/main/dal/local-model-dal'
import type { HuggingFaceRepoInfo } from '#src/main/lib/hugging-face/hugging-face-hub'
import { HuggingFacePublicRepositoryNotFoundError } from '#src/main/lib/hugging-face/hugging-face-public-repository-not-found-error'
import {
  type LlmProviderSettings,
  LlmProviderKind,
  type LocalModel,
  type LocalModelDownloadProgress,
  type Settings,
} from '#src/shared/types'

const mocks = vi.hoisted(() => {
  return {
    engineIsModelInUse: vi.fn(),
    engineStop: vi.fn(),
    engineVerifyModel: vi.fn(),
    fetchRepoInfo: vi.fn(),
    logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
    openFileDownload: vi.fn(),
    settings: {} as Settings,
    settingsUpdate: vi.fn<(params: { patch: Partial<Settings> }) => Settings>(),
    unsupportedReason: null as string | null,
    userDataPath: '',
  }
})

vi.mock('electron', () => ({
  app: {
    getAppPath: (): string => mocks.userDataPath,
    getPath: (): string => mocks.userDataPath,
    isPackaged: false,
  },
}))

vi.mock('#src/main/business/service/local-engine-service', () => ({
  localEngineServiceSingleton: () => ({
    isModelInUse: (params: { modelId: string }): boolean => mocks.engineIsModelInUse(params),
    stop: (): Promise<void> => mocks.engineStop(),
    verifyModel: (params: { modelId: string }): Promise<void> => mocks.engineVerifyModel(params),
  }),
}))

vi.mock('#src/main/dal/settings-dal', () => ({
  settingsDalSingleton: () => ({
    get: (): Settings => mocks.settings,
    update: (params: { patch: Partial<Settings> }): Settings => mocks.settingsUpdate(params),
  }),
}))

vi.mock('#src/main/lib/hugging-face/hugging-face-hub', () => ({
  HuggingFaceHub: class {
    fetchRepoInfo(params: { repoId: string }): Promise<unknown> {
      return mocks.fetchRepoInfo(params)
    }

    openFileDownload(params: unknown): Promise<unknown> {
      return mocks.openFileDownload(params)
    }
  },
}))

vi.mock('#src/main/util/logger', () => ({
  logger: () => mocks.logger,
}))

vi.mock('#src/main/util/local-platform-util', () => ({
  LocalPlatformUtil: class {
    isSupported(): boolean {
      return mocks.unsupportedReason === null
    }

    unsupportedReason(): string | null {
      return mocks.unsupportedReason
    }
  },
}))

const dal = new LocalModelDal()

const FULL_WEIGHTS = Buffer.from('abcdefgh')

const IDLE_TIMEOUT_MS = 30000

const MODEL_ID = 'alpha-model'

const REPO_ID = 'owner/alpha'

const REVISION = 'rev-1'

const SECOND_MODEL_ID = 'beta-model'

const SECOND_REPO_ID = 'owner/beta'

const WEIGHT_PATH = 'model.gguf'

const PROVIDER_ID = 'p-native'

const SOURCE = { repoId: REPO_ID, weightPath: WEIGHT_PATH }

const SECOND_SOURCE = { repoId: SECOND_REPO_ID, weightPath: WEIGHT_PATH }

const appleSiliconReason = 'Local models run only on Macs with Apple Silicon.'

const terminalStates = ['cancelled', 'done', 'error']

type Recorder = { downloads: LocalModelDownloadProgress[]; modelsChanges: LocalModel[][] }

const baseSettings: Settings = {
  askLlmModel: '',
  askPrompt: '',
  askResponseTimeoutMs: 30000,
  askShortcut: 'CommandOrControl+Shift+A',
  grammarLlmModel: '',
  grammarPromptEn: '',
  grammarPromptSr: '',
  grammarResponseTimeoutMs: 30000,
  grammarShortcut: 'CommandOrControl+Shift+G',
  llmProviders: [],
  schemaVersion: 6,
  shouldCloseToTray: false,
  shouldFixSerbianDiacritics: true,
  shouldLaunchAtLogin: false,
  shouldShowResponseTime: false,
  shouldStartHidden: true,
  theme: 'system',
}

const localProvider = (overrides: Partial<LlmProviderSettings> = {}): LlmProviderSettings => {
  return {
    apiKey: '',
    allowedModels: [],
    baseUrl: '',
    id: 'p-native',
    kind: LlmProviderKind.LOCAL,
    local: { contextTokens: 8192, idleUnloadSeconds: 60 },
    name: 'Local',
    ...overrides,
  }
}

const ollamaProvider = (overrides: Partial<LlmProviderSettings> = {}): LlmProviderSettings => {
  return {
    apiKey: '',
    allowedModels: ['llama3.1:latest'],
    baseUrl: '',
    id: 'p-local',
    kind: LlmProviderKind.OLLAMA,
    name: 'Local',
    ollama: { contextTokens: 8192 },
    ...overrides,
  }
}

const settingsWith = (llmProviders: LlmProviderSettings[]): Settings => {
  return { ...baseSettings, llmProviders }
}

const modelRootPath = (): string => path.join(mocks.userDataPath, 'model')

const modelPath = (modelId: string): string => path.join(modelRootPath(), modelId)

const partPath = (modelId: string): string => path.join(modelRootPath(), '.staging', modelId, `${WEIGHT_PATH}.part`)

const stagingPath = (modelId: string): string => path.join(modelRootPath(), '.staging', modelId)

const write = (relativePath: string, content: string | Buffer = ''): string => {
  const filePath = path.join(mocks.userDataPath, relativePath)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content)

  return filePath
}

// what the service reports as the size of a model: every file in its folder
const folderSizeOf = async (modelId: string): Promise<number> => {
  return await dal.listFileSizeBytes({ dirPath: modelPath(modelId) })
}

const installedWeights = (modelId: string): Buffer => {
  return fs.readFileSync(path.join(modelPath(modelId), WEIGHT_PATH))
}

const defaultRepoInfo = (): HuggingFaceRepoInfo => {
  return { fileEntries: [{ path: WEIGHT_PATH, sizeBytes: FULL_WEIGHTS.byteLength }], revision: REVISION }
}

const repoInfoOf = (paths: string[]): HuggingFaceRepoInfo => {
  return {
    fileEntries: paths.map((filePath, index) => {
      return { path: filePath, sizeBytes: (index + 1) * 10 }
    }),
    revision: REVISION,
  }
}

const installModel = (params: {
  content?: string | Buffer
  manifest?: LocalModelManifest
  modelId: string
  weightFileName?: string
}): void => {
  write(path.join('model', params.modelId, params.weightFileName ?? WEIGHT_PATH), params.content ?? 'GG')
  if (params.manifest !== undefined) {
    write(path.join('model', params.modelId, 'model.json'), JSON.stringify(params.manifest))
  }
}

// what an interrupted download leaves in the staging folder
const seedStaging = (params: {
  marker?: LocalStagingMarker
  modelId: string
  part?: Buffer
  stagedFile?: Buffer
}): void => {
  const folder = path.join('model', '.staging', params.modelId)
  if (params.marker !== undefined) {
    write(path.join(folder, 'revision.json'), JSON.stringify(params.marker))
  }
  if (params.part !== undefined) {
    write(path.join(folder, `${WEIGHT_PATH}.part`), params.part)
  }
  if (params.stagedFile !== undefined) {
    write(path.join(folder, WEIGHT_PATH), params.stagedFile)
  }
}

// a download body: the given chunks, then an error, or nothing more at all when it is endless;
// without either the body ends once the chunks are consumed
const streamOf = (params: { chunks: Buffer[]; error?: Error; isEndless?: boolean }): ReadableStream<Uint8Array> => {
  const source = new Readable({
    read: () => {
      const chunk = params.chunks.shift()
      if (chunk !== undefined) {
        source.push(chunk)
      } else if (params.error !== undefined) {
        source.destroy(params.error)
      } else if (!params.isEndless) {
        source.push(null)
      }
    },
  })

  return Readable.toWeb(source)
}

// the hub as a well-behaved server: the rest of the file from the byte it is asked for
const answerWithWeights = (): void => {
  mocks.openFileDownload.mockImplementation(({ startByte }: { startByte: number }) => {
    return Promise.resolve({
      body: streamOf({ chunks: [FULL_WEIGHTS.subarray(startByte)] }),
      statusCode: startByte > 0 ? 206 : 200,
    })
  })
}

const recordEvents = (service: LocalModelService): Recorder => {
  const recorder: Recorder = { downloads: [], modelsChanges: [] }
  service.events.on('downloadChange', (progress: LocalModelDownloadProgress) => {
    recorder.downloads.push(progress)
  })
  service.events.on('modelsChange', (models: LocalModel[]) => {
    recorder.modelsChanges.push(models)
  })

  return recorder
}

const progressesOf = (recorder: Recorder, modelId: string): LocalModelDownloadProgress[] => {
  return recorder.downloads.filter((progress) => {
    return progress.modelId === modelId
  })
}

const lastProgressOf = (recorder: Recorder, modelId: string): LocalModelDownloadProgress | undefined => {
  return progressesOf(recorder, modelId).at(-1)
}

const statesOf = (recorder: Recorder, modelId: string): string[] => {
  return progressesOf(recorder, modelId).map((progress) => {
    return progress.state
  })
}

const distinctStatesOf = (recorder: Recorder, modelId: string): string[] => {
  return statesOf(recorder, modelId).filter((state, index, states) => {
    return state !== states[index - 1]
  })
}

const flushAsyncWork = (): Promise<void> => {
  return new Promise<void>((resolve) => {
    setImmediate(resolve)
  })
}

// the real clock is used for the deadline, so that this also works while timers run on the fake clock
const waitFor = async (params: { condition: () => boolean; label: string }): Promise<void> => {
  const deadlineAt = performance.now() + 3000
  while (!params.condition()) {
    if (performance.now() > deadlineAt) {
      throw new Error(`Timed out waiting for ${params.label}`)
    }
    await flushAsyncWork()
  }
}

const waitForDownloadEnd = (recorder: Recorder, modelId: string, expectedCount = 1): Promise<void> => {
  return waitFor({
    condition: () => {
      return (
        progressesOf(recorder, modelId).filter((progress) => {
          return terminalStates.includes(progress.state)
        }).length >= expectedCount
      )
    },
    label: `download ${String(expectedCount)} of "${modelId}" to end`,
  })
}

// starts a download and waits until it reports a final state
const downloadModel = async (params: {
  expectedCount?: number
  modelId?: string
  recorder: Recorder
  repoId?: string
  service: LocalModelService
  weightPath?: string
}): Promise<LocalModelDownloadProgress> => {
  const modelId = params.modelId ?? MODEL_ID
  void params.service.download({
    modelId,
    providerId: PROVIDER_ID,
    repoId: params.repoId ?? REPO_ID,
    weightPath: params.weightPath ?? WEIGHT_PATH,
  })
  await waitForDownloadEnd(params.recorder, modelId, params.expectedCount)

  const lastProgress = lastProgressOf(params.recorder, modelId)
  if (lastProgress === undefined) {
    throw new Error(`No progress was reported for the download of "${modelId}"`)
  }

  return lastProgress
}

// every test starts from an empty user data folder, a supported platform, an idle engine and a hub
// that serves one 8-byte model file and answers a resume with the rest of it
beforeEach(() => {
  mocks.engineIsModelInUse.mockReturnValue(false)
  mocks.engineStop.mockResolvedValue(undefined)
  mocks.engineVerifyModel.mockResolvedValue(undefined)
  mocks.fetchRepoInfo.mockResolvedValue(defaultRepoInfo())
  mocks.settings = settingsWith([localProvider({ allowedModels: [MODEL_ID] })])
  mocks.settingsUpdate.mockImplementation(({ patch }) => {
    mocks.settings = { ...mocks.settings, ...patch }

    return mocks.settings
  })
  mocks.unsupportedReason = null
  mocks.userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'message-assistant-local-model-service-'))
  answerWithWeights()
  vi.useFakeTimers({ toFake: ['clearInterval', 'clearTimeout', 'Date', 'setInterval', 'setTimeout'] })
})

afterEach(() => {
  vi.useRealTimers()
  fs.rmSync(mocks.userDataPath, { force: true, recursive: true })
})

describe('LocalModelService.listModels', () => {
  it('finds no models on a fresh installation', async () => {
    expect(await new LocalModelService().listModels()).toEqual([])
  })

  it('gives a model from the catalog its catalog title, with or without a manifest', async () => {
    installModel({ content: 'GG', modelId: 'gemma-4-e4b_q4_0-it' })
    installModel({
      content: 'GGGG',
      manifest: { repoId: 'google/repo', weightPath: 'x.gguf' },
      modelId: 'gemma-4-12b-it-qat-q4_0',
    })

    expect(await new LocalModelService().listModels()).toEqual([
      {
        id: 'gemma-4-12b-it-qat-q4_0',
        repoId: 'google/repo',
        sizeBytes: await folderSizeOf('gemma-4-12b-it-qat-q4_0'),
        title: 'Gemma 4 12B (QAT 4-bit)',
      },
      { id: 'gemma-4-e4b_q4_0-it', repoId: '', sizeBytes: 2, title: 'Gemma 4 E4B (QAT 4-bit)' },
    ])
  })

  it('titles a custom model by the file name in its manifest and reports its repository and folder size', async () => {
    installModel({
      content: 'GGGG',
      manifest: { repoId: 'owner/repo', weightPath: 'sub/My Model.Q4_K_M.gguf' },
      modelId: 'my-model.q4_k_m',
    })

    expect(await new LocalModelService().listModels()).toEqual([
      {
        id: 'my-model.q4_k_m',
        repoId: 'owner/repo',
        sizeBytes: await folderSizeOf('my-model.q4_k_m'),
        title: 'My Model.Q4_K_M',
      },
    ])
  })

  it('falls back to the model id for a model without a usable manifest', async () => {
    write(path.join('model', 'no-manifest', WEIGHT_PATH), 'GG')
    write(path.join('model', 'broken', WEIGHT_PATH), 'GG')
    write(path.join('model', 'broken', 'model.json'), '{ not json')
    installModel({ manifest: { other: 'thing' } as unknown as LocalModelManifest, modelId: 'wrong-shape' })

    expect(await new LocalModelService().listModels()).toEqual([
      { id: 'broken', repoId: '', sizeBytes: await folderSizeOf('broken'), title: 'broken' },
      { id: 'no-manifest', repoId: '', sizeBytes: 2, title: 'no-manifest' },
      { id: 'wrong-shape', repoId: '', sizeBytes: await folderSizeOf('wrong-shape'), title: 'wrong-shape' },
    ])
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      'The manifest of the local model "broken" could not be read.',
      expect.anything(),
    )
  })

  it('leaves out a downloaded model whose verification never finished', async () => {
    installModel({ manifest: { isVerified: false, repoId: 'owner/repo', weightPath: WEIGHT_PATH }, modelId: 'pending' })
    installModel({ modelId: 'ready' })

    expect(await new LocalModelService().listModels()).toEqual([
      { id: 'ready', repoId: '', sizeBytes: 2, title: 'ready' },
    ])
  })

  it('treats a manifest that is null or of another wrong kind as no manifest', async () => {
    write(path.join('model', 'is-null', WEIGHT_PATH), 'GG')
    write(path.join('model', 'is-null', 'model.json'), 'null')
    write(path.join('model', 'is-list', WEIGHT_PATH), 'GG')
    write(path.join('model', 'is-list', 'model.json'), '[]')
    write(path.join('model', 'is-text', WEIGHT_PATH), 'GG')
    write(path.join('model', 'is-text', 'model.json'), '"text"')

    expect(await new LocalModelService().listModels()).toEqual([
      { id: 'is-list', repoId: '', sizeBytes: await folderSizeOf('is-list'), title: 'is-list' },
      { id: 'is-null', repoId: '', sizeBytes: await folderSizeOf('is-null'), title: 'is-null' },
      { id: 'is-text', repoId: '', sizeBytes: await folderSizeOf('is-text'), title: 'is-text' },
    ])
  })
})

describe('LocalModelService.pruneMissingAllowedModels', () => {
  it('drops the allowed models of Local providers that are no longer on disk and saves the change once', async () => {
    installModel({ modelId: 'alpha' })
    installModel({ modelId: 'beta' })
    const untouched = localProvider({ allowedModels: ['alpha', 'beta'], id: 'p-keep' })
    const pruned = localProvider({ allowedModels: ['alpha', 'ghost', 'beta', 'gone'], id: 'p-prune' })
    mocks.settings = settingsWith([untouched, pruned])

    await new LocalModelService().pruneMissingAllowedModels()

    expect(mocks.settingsUpdate).toHaveBeenCalledTimes(1)
    expect(mocks.settingsUpdate).toHaveBeenCalledWith({
      patch: { llmProviders: [untouched, { ...pruned, allowedModels: ['alpha', 'beta'] }] },
    })
    expect(mocks.settings.llmProviders[0]).toBe(untouched)
    expect(mocks.settings.llmProviders[1]?.allowedModels).toEqual(['alpha', 'beta'])
  })

  it('leaves providers of other kinds alone, whatever models they allow', async () => {
    const local = ollamaProvider({ allowedModels: ['llama3.1:latest', 'not-on-disk'] })
    mocks.settings = settingsWith([local])

    await new LocalModelService().pruneMissingAllowedModels()

    expect(mocks.settingsUpdate).not.toHaveBeenCalled()
  })

  it('does not save when every allowed model is still on disk', async () => {
    installModel({ modelId: 'alpha' })
    mocks.settings = settingsWith([localProvider({ allowedModels: ['alpha'] })])

    await new LocalModelService().pruneMissingAllowedModels()

    expect(mocks.settingsUpdate).not.toHaveBeenCalled()
  })

  it('drops an allowed id that is not a valid model id instead of failing', async () => {
    installModel({ modelId: 'alpha' })
    const provider = localProvider({ allowedModels: ['alpha', '..', 'a/b'] })
    mocks.settings = settingsWith([provider])

    await expect(new LocalModelService().pruneMissingAllowedModels()).resolves.toBeUndefined()

    expect(mocks.settingsUpdate).toHaveBeenCalledTimes(1)
    expect(mocks.settingsUpdate).toHaveBeenCalledWith({
      patch: { llmProviders: [{ ...provider, allowedModels: ['alpha'] }] },
    })
  })

  it('drops an allowed model whose verification never finished, like one that is gone', async () => {
    installModel({ manifest: { isVerified: false, repoId: 'owner/repo', weightPath: WEIGHT_PATH }, modelId: 'pending' })
    installModel({ modelId: 'alpha' })
    const provider = localProvider({ allowedModels: ['alpha', 'pending'] })
    mocks.settings = settingsWith([provider])

    await new LocalModelService().pruneMissingAllowedModels()

    expect(mocks.settingsUpdate).toHaveBeenCalledTimes(1)
    expect(mocks.settingsUpdate).toHaveBeenCalledWith({
      patch: { llmProviders: [{ ...provider, allowedModels: ['alpha'] }] },
    })
  })

  it('prunes before listing when asked', async () => {
    installModel({ modelId: 'alpha' })
    mocks.settings = settingsWith([localProvider({ allowedModels: ['alpha', 'gone'] })])

    expect(await new LocalModelService().pruneAndListModels()).toEqual([
      { id: 'alpha', repoId: '', sizeBytes: 2, title: 'alpha' },
    ])
    expect(mocks.settings.llmProviders[0]?.allowedModels).toEqual(['alpha'])
  })
})

describe('LocalModelService.inspectRepo', () => {
  const answerWithTree = (): void => {
    mocks.fetchRepoInfo.mockResolvedValue(
      repoInfoOf(['README.md', 'mmproj-model.gguf', 'model.gguf', 'MODEL.GGUF', 'qwen.Q4_K_M.gguf', 'sub/nested.gguf']),
    )
  }

  const qwenOption = {
    modelId: 'qwen.q4_k_m',
    sizeBytes: 50,
    title: 'qwen.Q4_K_M.gguf',
    weightPath: 'qwen.Q4_K_M.gguf',
  }

  it('offers the root-level GGUF files of a repository given as a bare id, once per model id', async () => {
    answerWithTree()

    expect(await new LocalModelService().inspectRepo({ input: '  owner/repo  ' })).toEqual({
      options: [{ modelId: 'model', sizeBytes: 30, title: 'model.gguf', weightPath: 'model.gguf' }, qwenOption],
      repoId: 'owner/repo',
    })
    expect(mocks.fetchRepoInfo).toHaveBeenCalledWith({ repoId: 'owner/repo' })
  })

  it('offers only the linked file for a link to a single file', async () => {
    answerWithTree()

    expect(
      await new LocalModelService().inspectRepo({
        input: 'https://huggingface.co/owner/repo/blob/main/qwen.Q4_K_M.gguf?download=true',
      }),
    ).toEqual({
      options: [qwenOption],
      repoId: 'owner/repo',
    })
  })

  it('leaves the vision projector out, wherever "mmproj" appears in its name', async () => {
    mocks.fetchRepoInfo.mockResolvedValue(
      repoInfoOf(['gemma-4-E4B_q4_0-it.gguf', 'gemma-4-E4B-it-mmproj.gguf', 'mmproj-model-f16.gguf', 'README.md']),
    )

    expect(await new LocalModelService().inspectRepo({ input: 'owner/repo' })).toEqual({
      options: [
        {
          modelId: 'gemma-4-e4b_q4_0-it',
          sizeBytes: 10,
          title: 'gemma-4-E4B_q4_0-it.gguf',
          weightPath: 'gemma-4-E4B_q4_0-it.gguf',
        },
      ],
      repoId: 'owner/repo',
    })
  })

  it('reports a link that points at the vision projector as a repository without a GGUF model', async () => {
    mocks.fetchRepoInfo.mockResolvedValue(repoInfoOf(['gemma-4-E4B_q4_0-it.gguf', 'gemma-4-E4B-it-mmproj.gguf']))

    await expect(
      new LocalModelService().inspectRepo({
        input: 'https://huggingface.co/owner/repo/blob/main/gemma-4-E4B-it-mmproj.gguf',
      }),
    ).rejects.toThrow('The Hugging Face repository "owner/repo" holds no GGUF model.')
  })

  it('offers a downloaded model again while its verification is still pending', async () => {
    answerWithTree()
    installModel({
      manifest: { isVerified: false, repoId: 'owner/repo', weightPath: 'qwen.Q4_K_M.gguf' },
      modelId: 'qwen.q4_k_m',
    })

    expect(await new LocalModelService().inspectRepo({ input: 'owner/repo' })).toEqual({
      options: [{ modelId: 'model', sizeBytes: 30, title: 'model.gguf', weightPath: 'model.gguf' }, qwenOption],
      repoId: 'owner/repo',
    })
  })

  it('hides the options that are already downloaded', async () => {
    answerWithTree()
    installModel({ modelId: 'qwen.q4_k_m' })

    expect(await new LocalModelService().inspectRepo({ input: 'owner/repo' })).toEqual({
      options: [{ modelId: 'model', sizeBytes: 30, title: 'model.gguf', weightPath: 'model.gguf' }],
      repoId: 'owner/repo',
    })
  })

  it('reports a repository whose every GGUF model is downloaded', async () => {
    answerWithTree()
    installModel({ modelId: 'model' })
    installModel({ modelId: 'qwen.q4_k_m' })

    await expect(new LocalModelService().inspectRepo({ input: 'owner/repo' })).rejects.toThrow(
      'Every GGUF model in "owner/repo" is already downloaded: "model", "qwen.q4_k_m".',
    )
  })

  it('reports a repository without a GGUF model at its root', async () => {
    mocks.fetchRepoInfo.mockResolvedValue(repoInfoOf(['README.md', 'mmproj-model.gguf', 'sub/nested.gguf']))

    await expect(new LocalModelService().inspectRepo({ input: 'owner/repo' })).rejects.toThrow(
      'The Hugging Face repository "owner/repo" holds no GGUF model.',
    )
  })

  it('reports a repository whose GGUF file names give no usable model id', async () => {
    mocks.fetchRepoInfo.mockResolvedValue(repoInfoOf(['ÄÖÜ.gguf']))

    await expect(new LocalModelService().inspectRepo({ input: 'owner/repo' })).rejects.toThrow(
      'The Hugging Face repository "owner/repo" holds no GGUF model with a usable file name.',
    )
  })

  it.each(['', '   ', 'nonsense', 'https://example.com/owner/repo', 'owner/repo/extra'])(
    'rejects the input "%s", which names no repository, without asking the hub',
    async (input) => {
      await expect(new LocalModelService().inspectRepo({ input })).rejects.toThrow(
        'Enter a Hugging Face repository link such as "https://huggingface.co/owner/repo" or "owner/repo".',
      )
      expect(mocks.fetchRepoInfo).not.toHaveBeenCalled()
    },
  )

  it('hands a failure of the hub through', async () => {
    mocks.fetchRepoInfo.mockRejectedValue(new Error('No public Hugging Face repository named "owner/repo".'))

    await expect(new LocalModelService().inspectRepo({ input: 'owner/repo' })).rejects.toThrow(
      'No public Hugging Face repository named "owner/repo".',
    )
  })
})

describe('LocalModelService.download', () => {
  it('runs a download from queued over downloading and verifying to done, then reports the new model list', async () => {
    // what the engine finds on disk while it verifies: the model, marked as not verified yet
    let manifestWhileVerifying: unknown
    mocks.engineVerifyModel.mockImplementation(() => {
      manifestWhileVerifying = JSON.parse(fs.readFileSync(path.join(modelPath(MODEL_ID), 'model.json'), 'utf8'))

      return Promise.resolve()
    })
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    await expect(
      service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH }),
    ).resolves.toBe(true)
    await waitForDownloadEnd(recorder, MODEL_ID)

    expect(distinctStatesOf(recorder, MODEL_ID)).toEqual(['queued', 'downloading', 'verifying', 'done'])
    expect(lastProgressOf(recorder, MODEL_ID)).toEqual({
      errorMessage: null,
      modelId: MODEL_ID,
      ...SOURCE,
      receivedBytes: 8,
      totalBytes: 8,
      state: 'done',
    })
    expect(recorder.modelsChanges).toEqual([
      [{ id: MODEL_ID, repoId: REPO_ID, sizeBytes: await folderSizeOf(MODEL_ID), title: 'model' }],
    ])

    expect(mocks.fetchRepoInfo).toHaveBeenCalledWith({ repoId: REPO_ID })
    expect(mocks.openFileDownload).toHaveBeenCalledWith({
      filePath: WEIGHT_PATH,
      repoId: REPO_ID,
      revision: REVISION,
      signal: expect.any(AbortSignal),
      startByte: 0,
    })
    expect(mocks.engineVerifyModel).toHaveBeenCalledTimes(1)
    expect(manifestWhileVerifying).toEqual({ isVerified: false, repoId: REPO_ID, weightPath: WEIGHT_PATH })
    expect(installedWeights(MODEL_ID)).toEqual(FULL_WEIGHTS)
    expect(JSON.parse(fs.readFileSync(path.join(modelPath(MODEL_ID), 'model.json'), 'utf8'))).toEqual({
      isVerified: true,
      repoId: REPO_ID,
      weightPath: WEIGHT_PATH,
    })
    expect(fs.existsSync(stagingPath(MODEL_ID))).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('verifies a downloaded model whose verification never finished, without downloading it again', async () => {
    installModel({
      content: FULL_WEIGHTS,
      manifest: { isVerified: false, repoId: REPO_ID, weightPath: WEIGHT_PATH },
      modelId: MODEL_ID,
    })
    // the job reports the size of the folder as it finds it, before the manifest is rewritten
    const reportedSizeBytes = await folderSizeOf(MODEL_ID)
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    await expect(
      service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH }),
    ).resolves.toBe(true)
    await waitForDownloadEnd(recorder, MODEL_ID)

    expect(distinctStatesOf(recorder, MODEL_ID)).toEqual(['queued', 'verifying', 'done'])
    expect(lastProgressOf(recorder, MODEL_ID)).toEqual({
      errorMessage: null,
      modelId: MODEL_ID,
      ...SOURCE,
      receivedBytes: reportedSizeBytes,
      state: 'done',
      totalBytes: reportedSizeBytes,
    })
    expect(mocks.fetchRepoInfo).not.toHaveBeenCalled()
    expect(mocks.openFileDownload).not.toHaveBeenCalled()
    expect(mocks.engineVerifyModel).toHaveBeenCalledTimes(1)
    expect(installedWeights(MODEL_ID)).toEqual(FULL_WEIGHTS)
    expect(JSON.parse(fs.readFileSync(path.join(modelPath(MODEL_ID), 'model.json'), 'utf8'))).toEqual({
      isVerified: true,
      repoId: REPO_ID,
      weightPath: WEIGHT_PATH,
    })
    expect(recorder.modelsChanges).toEqual([
      [{ id: MODEL_ID, repoId: REPO_ID, sizeBytes: await folderSizeOf(MODEL_ID), title: 'model' }],
    ])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('deletes a downloaded model whose verification fails when it is tried again', async () => {
    installModel({
      manifest: { isVerified: false, repoId: REPO_ID, weightPath: WEIGHT_PATH },
      modelId: MODEL_ID,
    })
    mocks.engineVerifyModel.mockRejectedValue(new Error('llama-server exited with code 1'))
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(progress).toMatchObject({
      errorMessage: 'The engine could not load this model: llama-server exited with code 1',
      modelId: MODEL_ID,
      ...SOURCE,
      state: 'error',
    })
    expect(mocks.openFileDownload).not.toHaveBeenCalled()
    expect(fs.existsSync(modelPath(MODEL_ID))).toBe(false)
  })

  it('refuses a download that is not allowed, before anything is queued', () => {
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    expect(() =>
      service.download({ modelId: 'UPPER', providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH }),
    ).toThrow('"UPPER" is not a valid model id, so it cannot be downloaded.')

    installModel({ modelId: 'alpha' })
    expect(() =>
      service.download({ modelId: 'alpha', providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH }),
    ).toThrow('"alpha" is already downloaded.')

    mocks.unsupportedReason = appleSiliconReason
    expect(() =>
      service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH }),
    ).toThrow(appleSiliconReason)

    expect(recorder.downloads).toEqual([])
    expect(mocks.fetchRepoInfo).not.toHaveBeenCalled()
  })

  it('refuses a second download of a model that is already downloading', async () => {
    let release = (): void => {}
    mocks.fetchRepoInfo.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => {
            resolve(defaultRepoInfo())
          }
        }),
    )
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    void service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH })
    expect(() =>
      service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH }),
    ).toThrow(`"${MODEL_ID}" is already queued or downloading.`)

    release()
    await waitForDownloadEnd(recorder, MODEL_ID)
    expect(lastProgressOf(recorder, MODEL_ID)?.state).toBe('done')
  })

  it('queues a second model behind a running download instead of downloading both at once', async () => {
    let release = (): void => {}
    mocks.fetchRepoInfo.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => {
            resolve(defaultRepoInfo())
          }
        }),
    )
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    void service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH })
    void service.download({
      modelId: SECOND_MODEL_ID,
      providerId: PROVIDER_ID,
      repoId: SECOND_REPO_ID,
      weightPath: WEIGHT_PATH,
    })
    expect(statesOf(recorder, SECOND_MODEL_ID)).toEqual(['queued'])
    expect(mocks.fetchRepoInfo).toHaveBeenCalledTimes(1)

    release()
    await waitForDownloadEnd(recorder, MODEL_ID)
    await waitForDownloadEnd(recorder, SECOND_MODEL_ID)

    expect(
      mocks.fetchRepoInfo.mock.calls.map(([params]) => {
        return params.repoId
      }),
    ).toEqual([REPO_ID, SECOND_REPO_ID])
    expect(lastProgressOf(recorder, MODEL_ID)?.state).toBe('done')
    expect(lastProgressOf(recorder, SECOND_MODEL_ID)?.state).toBe('done')
    expect(installedWeights(SECOND_MODEL_ID)).toEqual(FULL_WEIGHTS)
  })

  it('resumes an interrupted download from the bytes the partial file already holds, leaving stale staging files behind', async () => {
    seedStaging({ marker: { repoId: REPO_ID, revision: REVISION }, modelId: MODEL_ID, part: Buffer.from('abcd') })
    write(path.join('model', '.staging', MODEL_ID, 'an-older-name.gguf.part'), 'stale')
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(mocks.openFileDownload).toHaveBeenCalledWith(expect.objectContaining({ revision: REVISION, startByte: 4 }))
    expect(progressesOf(recorder, MODEL_ID)).toContainEqual({
      errorMessage: null,
      modelId: MODEL_ID,
      ...SOURCE,
      receivedBytes: 4,
      totalBytes: 8,
      state: 'downloading',
    })
    expect(progress.state).toBe('done')
    expect(installedWeights(MODEL_ID)).toEqual(FULL_WEIGHTS)
    expect(fs.readdirSync(modelPath(MODEL_ID)).sort()).toEqual([WEIGHT_PATH, 'model.json'])
    expect(fs.existsSync(stagingPath(MODEL_ID))).toBe(false)
  })

  it('starts over when the server ignores the Range header', async () => {
    seedStaging({ marker: { repoId: REPO_ID, revision: REVISION }, modelId: MODEL_ID, part: Buffer.from('abcd') })
    mocks.openFileDownload.mockImplementation(() => {
      return Promise.resolve({ body: streamOf({ chunks: [FULL_WEIGHTS] }), statusCode: 200 })
    })
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(progress.state).toBe('done')
    expect(installedWeights(MODEL_ID)).toEqual(FULL_WEIGHTS)
  })

  it('starts over when the staging folder belongs to another revision of the repository', async () => {
    seedStaging({
      marker: { repoId: REPO_ID, revision: 'an-older-revision' },
      modelId: MODEL_ID,
      part: Buffer.from('abcd'),
    })
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(mocks.openFileDownload).toHaveBeenCalledWith(expect.objectContaining({ startByte: 0 }))
    expect(progress.state).toBe('done')
    expect(installedWeights(MODEL_ID)).toEqual(FULL_WEIGHTS)
  })

  it('starts over when the staging marker cannot be read', async () => {
    write(path.join('model', '.staging', MODEL_ID, 'revision.json'), '{ not json')
    seedStaging({ modelId: MODEL_ID, part: Buffer.from('abcd') })
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(mocks.openFileDownload).toHaveBeenCalledWith(expect.objectContaining({ startByte: 0 }))
    expect(progress.state).toBe('done')
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      `The staging marker of the local model "${MODEL_ID}" could not be read.`,
      expect.anything(),
    )
  })

  it('starts over when the partial file is larger than the model file', async () => {
    seedStaging({ marker: { repoId: REPO_ID, revision: REVISION }, modelId: MODEL_ID, part: Buffer.from('abcdefghi') })
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(mocks.openFileDownload).toHaveBeenCalledWith(expect.objectContaining({ startByte: 0 }))
    expect(progress.state).toBe('done')
    expect(installedWeights(MODEL_ID)).toEqual(FULL_WEIGHTS)
  })

  it('does not download again when the staged file is already complete', async () => {
    seedStaging({ marker: { repoId: REPO_ID, revision: REVISION }, modelId: MODEL_ID, stagedFile: FULL_WEIGHTS })
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(mocks.openFileDownload).not.toHaveBeenCalled()
    expect(progress.state).toBe('done')
    expect(installedWeights(MODEL_ID)).toEqual(FULL_WEIGHTS)
  })

  it('discards a staged file of the wrong size together with its partial file', async () => {
    seedStaging({
      marker: { repoId: REPO_ID, revision: REVISION },
      modelId: MODEL_ID,
      part: Buffer.from('ab'),
      stagedFile: Buffer.from('abc'),
    })
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(mocks.openFileDownload).toHaveBeenCalledWith(expect.objectContaining({ startByte: 0 }))
    expect(progress.state).toBe('done')
    expect(installedWeights(MODEL_ID)).toEqual(FULL_WEIGHTS)
  })

  it('keeps what was staged and reports the failure when the connection drops', async () => {
    seedStaging({ marker: { repoId: REPO_ID, revision: REVISION }, modelId: MODEL_ID, part: Buffer.from('abcd') })
    mocks.openFileDownload.mockRejectedValue(
      new Error('Could not reach Hugging Face. Check your internet connection and try again.'),
    )
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(progress).toEqual({
      errorMessage: 'Could not reach Hugging Face. Check your internet connection and try again.',
      modelId: MODEL_ID,
      ...SOURCE,
      receivedBytes: 4,
      totalBytes: 8,
      state: 'error',
    })
    expect(fs.readFileSync(partPath(MODEL_ID), 'utf8')).toBe('abcd')
    expect(fs.existsSync(path.join(stagingPath(MODEL_ID), 'revision.json'))).toBe(true)
    expect(fs.existsSync(modelPath(MODEL_ID))).toBe(false)
    expect(recorder.modelsChanges).toEqual([])
    expect(mocks.engineVerifyModel).not.toHaveBeenCalled()
  })

  it('keeps what a broken stream wrote to the disk, so that the next attempt resumes from it', async () => {
    const partFile = partPath(MODEL_ID)
    let hasSentBytes = false
    // the connection breaks once the bytes it sent have reached the disk
    const source = new Readable({
      read: () => {
        if (!hasSentBytes) {
          hasSentBytes = true
          source.push(FULL_WEIGHTS.subarray(0, 4))

          return
        }
        const breakWhenWritten = (): void => {
          if (fs.existsSync(partFile) && fs.statSync(partFile).size === 4) {
            source.destroy(new Error('connection reset'))
          } else {
            setImmediate(breakWhenWritten)
          }
        }
        breakWhenWritten()
      },
    })
    mocks.openFileDownload.mockImplementationOnce(() => {
      return Promise.resolve({ body: Readable.toWeb(source), statusCode: 200 })
    })
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const failed = await downloadModel({ recorder, service })

    expect(failed.state).toBe('error')
    expect(failed.errorMessage).toBeTypeOf('string')
    expect(fs.readFileSync(partFile, 'utf8')).toBe('abcd')
    expect(fs.existsSync(path.join(stagingPath(MODEL_ID), 'revision.json'))).toBe(true)
    expect(fs.existsSync(modelPath(MODEL_ID))).toBe(false)

    const retried = await downloadModel({ expectedCount: 2, recorder, service })

    expect(mocks.openFileDownload).toHaveBeenLastCalledWith(expect.objectContaining({ startByte: 4 }))
    expect(retried.state).toBe('done')
    expect(installedWeights(MODEL_ID)).toEqual(FULL_WEIGHTS)
  })

  it('reports a download that ended early and keeps the partial file for a retry', async () => {
    mocks.openFileDownload.mockImplementationOnce(() => {
      return Promise.resolve({ body: streamOf({ chunks: [Buffer.from('abc')] }), statusCode: 200 })
    })
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(progress).toEqual({
      errorMessage: `The download of "${WEIGHT_PATH}" is incomplete: 3 of 8 bytes were saved. Try again to resume it.`,
      modelId: MODEL_ID,
      ...SOURCE,
      receivedBytes: 3,
      totalBytes: 8,
      state: 'error',
    })
    expect(fs.readFileSync(partPath(MODEL_ID), 'utf8')).toBe('abc')
    expect(fs.existsSync(path.join(stagingPath(MODEL_ID), 'revision.json'))).toBe(true)
    expect(fs.existsSync(path.join(stagingPath(MODEL_ID), 'model.json'))).toBe(false)
  })

  it('stops a download that receives no more data once the idle timeout passes, and keeps its partial file', async () => {
    mocks.openFileDownload.mockImplementationOnce(() => {
      return Promise.resolve({
        body: streamOf({ chunks: [Buffer.from('abcd')], isEndless: true }),
        statusCode: 200,
      })
    })
    const service = new LocalModelService()
    const recorder = recordEvents(service)
    void service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH })

    // the stall check of the job is running and the first bytes have reached the disk
    await waitFor({ condition: () => vi.getTimerCount() === 1, label: 'the download to start receiving' })
    await waitFor({
      condition: () => {
        return fs.existsSync(partPath(MODEL_ID)) && fs.statSync(partPath(MODEL_ID)).size === 4
      },
      label: 'the first bytes to be written',
    })

    await vi.advanceTimersByTimeAsync(IDLE_TIMEOUT_MS)
    await waitForDownloadEnd(recorder, MODEL_ID)

    expect(lastProgressOf(recorder, MODEL_ID)).toEqual({
      errorMessage: 'The download stopped because no data arrived for 30 seconds. Try again to resume it.',
      modelId: MODEL_ID,
      ...SOURCE,
      receivedBytes: 4,
      totalBytes: 8,
      state: 'error',
    })
    expect(fs.readFileSync(partPath(MODEL_ID), 'utf8')).toBe('abcd')
    expect(fs.existsSync(path.join(stagingPath(MODEL_ID), 'revision.json'))).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('deletes the model and reports the engine message when the model does not load', async () => {
    mocks.engineVerifyModel.mockRejectedValue(new Error('llama-server exited with code 1'))
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(progress).toEqual({
      errorMessage: 'The engine could not load this model: llama-server exited with code 1',
      modelId: MODEL_ID,
      ...SOURCE,
      receivedBytes: 8,
      totalBytes: 8,
      state: 'error',
    })
    expect(fs.existsSync(modelPath(MODEL_ID))).toBe(false)
    expect(fs.existsSync(stagingPath(MODEL_ID))).toBe(false)
    expect(recorder.modelsChanges).toEqual([])
  })

  it('keeps the model and reports cancelled when the app stopped the engine while it verified the model', async () => {
    mocks.engineVerifyModel.mockRejectedValue(new LocalEngineStoppedError())
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(distinctStatesOf(recorder, MODEL_ID)).toEqual(['queued', 'downloading', 'verifying', 'cancelled'])
    expect(progress).toEqual({
      errorMessage: null,
      modelId: MODEL_ID,
      ...SOURCE,
      receivedBytes: 8,
      state: 'cancelled',
      totalBytes: 8,
    })
    expect(installedWeights(MODEL_ID)).toEqual(FULL_WEIGHTS)
    expect(JSON.parse(fs.readFileSync(path.join(modelPath(MODEL_ID), 'model.json'), 'utf8'))).toEqual({
      isVerified: false,
      repoId: REPO_ID,
      weightPath: WEIGHT_PATH,
    })
    expect(fs.existsSync(stagingPath(MODEL_ID))).toBe(false)
    expect(recorder.modelsChanges).toEqual([])
    expect(await service.listModels()).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('removes the staging folder when the repository is no longer public', async () => {
    seedStaging({ marker: { repoId: REPO_ID, revision: REVISION }, modelId: MODEL_ID, part: Buffer.from('abcd') })
    mocks.fetchRepoInfo.mockRejectedValue(new HuggingFacePublicRepositoryNotFoundError({ repoId: REPO_ID }))
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(progress.state).toBe('error')
    expect(progress.errorMessage).toBe(
      'No public Hugging Face repository named "owner/alpha" was found. Check the spelling. Private and gated repositories need a login and are not supported.',
    )
    expect(fs.existsSync(stagingPath(MODEL_ID))).toBe(false)
  })

  it('reports a weight file that the repository no longer holds', async () => {
    mocks.fetchRepoInfo.mockResolvedValue(repoInfoOf(['other.gguf']))
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(progress).toEqual({
      errorMessage: `"${WEIGHT_PATH}" is no longer in the Hugging Face repository "${REPO_ID}".`,
      modelId: MODEL_ID,
      ...SOURCE,
      receivedBytes: 0,
      totalBytes: 0,
      state: 'error',
    })
  })

  it('reports a download that returns no content', async () => {
    mocks.openFileDownload.mockResolvedValue({ body: null, statusCode: 200 })
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(progress.errorMessage).toBe(`Hugging Face returned no content for "${WEIGHT_PATH}".`)
    expect(progress.state).toBe('error')
  })

  it('reports a download that answers with a status the pipeline cannot use', async () => {
    mocks.openFileDownload.mockResolvedValue({ body: streamOf({ chunks: [FULL_WEIGHTS] }), statusCode: 204 })
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    const progress = await downloadModel({ recorder, service })

    expect(progress.errorMessage).toBe('Hugging Face answered the download request with an unexpected status 204.')
    expect(progress.state).toBe('error')
    expect(fs.existsSync(modelPath(MODEL_ID))).toBe(false)
  })

  it('cancels a queued download before it starts', async () => {
    let release = (): void => {}
    mocks.fetchRepoInfo.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => {
            resolve(defaultRepoInfo())
          }
        }),
    )
    const service = new LocalModelService()
    const recorder = recordEvents(service)
    void service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH })
    void service.download({
      modelId: SECOND_MODEL_ID,
      providerId: PROVIDER_ID,
      repoId: SECOND_REPO_ID,
      weightPath: WEIGHT_PATH,
    })

    await expect(service.cancelDownload({ modelId: SECOND_MODEL_ID })).resolves.toBe(true)

    expect(lastProgressOf(recorder, SECOND_MODEL_ID)).toEqual({
      errorMessage: null,
      modelId: SECOND_MODEL_ID,
      ...SECOND_SOURCE,
      receivedBytes: 0,
      state: 'cancelled',
      totalBytes: 0,
    })

    release()
    await waitForDownloadEnd(recorder, MODEL_ID)

    expect(
      mocks.fetchRepoInfo.mock.calls.map(([params]) => {
        return params.repoId
      }),
    ).toEqual([REPO_ID])
    expect(fs.existsSync(stagingPath(SECOND_MODEL_ID))).toBe(false)
    expect(lastProgressOf(recorder, MODEL_ID)?.state).toBe('done')

    // the cancelled model can be queued again
    expect(
      await downloadModel({ expectedCount: 2, modelId: SECOND_MODEL_ID, recorder, repoId: SECOND_REPO_ID, service }),
    ).toMatchObject({ state: 'done' })
  })

  it('cancels a running download, removes what it staged and lets the model be downloaded again', async () => {
    mocks.openFileDownload.mockImplementation(() => {
      return Promise.resolve({
        body: streamOf({ chunks: [Buffer.from('abcd')], isEndless: true }),
        statusCode: 200,
      })
    })
    const service = new LocalModelService()
    const recorder = recordEvents(service)
    void service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH })
    await waitFor({ condition: () => vi.getTimerCount() === 1, label: 'the download to start receiving' })

    await expect(service.cancelDownload({ modelId: MODEL_ID })).resolves.toBe(true)
    await waitForDownloadEnd(recorder, MODEL_ID)

    expect(lastProgressOf(recorder, MODEL_ID)).toMatchObject({
      errorMessage: null,
      modelId: MODEL_ID,
      ...SOURCE,
      state: 'cancelled',
    })
    expect(fs.existsSync(stagingPath(MODEL_ID))).toBe(false)
    expect(fs.existsSync(modelPath(MODEL_ID))).toBe(false)
    expect(vi.getTimerCount()).toBe(0)

    answerWithWeights()
    expect(await downloadModel({ expectedCount: 2, recorder, service })).toMatchObject({ state: 'done' })
    expect(installedWeights(MODEL_ID)).toEqual(FULL_WEIGHTS)
  })

  it('answers false when no download of that model exists', async () => {
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    expect(await service.cancelDownload({ modelId: 'ghost' })).toBe(false)
    expect(await downloadModel({ recorder, service })).toMatchObject({ state: 'done' })
    expect(await service.cancelDownload({ modelId: MODEL_ID })).toBe(false)
  })
})

describe('LocalModelService.removeModel', () => {
  it('stops the engine, deletes the folder, removes the model from every provider that allowed it and reports the change', async () => {
    installModel({ content: 'GG', modelId: 'alpha' })
    installModel({ content: 'GGG', modelId: 'beta' })
    // true while the model is loading or loaded
    mocks.engineIsModelInUse.mockReturnValue(true)
    mocks.settings = settingsWith([
      localProvider({ allowedModels: ['alpha', 'beta'] }),
      ollamaProvider({ allowedModels: ['alpha', 'llama3.1:latest'] }),
    ])
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    await expect(service.removeModel({ modelId: 'alpha' })).resolves.toBe(true)

    expect(mocks.engineIsModelInUse).toHaveBeenCalledWith({ modelId: 'alpha' })
    expect(mocks.engineStop).toHaveBeenCalledTimes(1)
    expect(fs.existsSync(modelPath('alpha'))).toBe(false)
    expect(fs.existsSync(modelPath('beta'))).toBe(true)
    expect(
      mocks.settings.llmProviders.map((provider) => {
        return provider.allowedModels
      }),
    ).toEqual([['beta'], ['llama3.1:latest']])
    expect(recorder.modelsChanges).toEqual([[{ id: 'beta', repoId: '', sizeBytes: 3, title: 'beta' }]])
  })

  it('leaves the engine alone when the model is neither loading nor loaded', async () => {
    installModel({ modelId: 'alpha' })

    await expect(new LocalModelService().removeModel({ modelId: 'alpha' })).resolves.toBe(true)
    expect(mocks.engineStop).not.toHaveBeenCalled()
    expect(fs.existsSync(modelPath('alpha'))).toBe(false)
  })

  it('deletes a downloaded model whose verification never finished', async () => {
    installModel({ manifest: { isVerified: false, repoId: 'owner/repo', weightPath: WEIGHT_PATH }, modelId: 'alpha' })

    await expect(new LocalModelService().removeModel({ modelId: 'alpha' })).resolves.toBe(true)
    expect(fs.existsSync(modelPath('alpha'))).toBe(false)
  })

  it('answers false for a model that is not on disk or whose id is invalid, changing nothing', async () => {
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    expect(await service.removeModel({ modelId: 'ghost' })).toBe(false)
    expect(await service.removeModel({ modelId: '..' })).toBe(false)
    expect(mocks.engineStop).not.toHaveBeenCalled()
    expect(mocks.settingsUpdate).not.toHaveBeenCalled()
    expect(recorder.modelsChanges).toEqual([])
  })

  it('cancels a running download of the model first', async () => {
    mocks.openFileDownload.mockImplementation(() => {
      return Promise.resolve({
        body: streamOf({ chunks: [Buffer.from('abcd')], isEndless: true }),
        statusCode: 200,
      })
    })
    const service = new LocalModelService()
    const recorder = recordEvents(service)
    void service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH })
    await waitFor({ condition: () => vi.getTimerCount() === 1, label: 'the download to start receiving' })

    // the model was never installed, so there is nothing to remove, but its download is stopped
    expect(await service.removeModel({ modelId: MODEL_ID })).toBe(false)
    await waitForDownloadEnd(recorder, MODEL_ID)

    expect(lastProgressOf(recorder, MODEL_ID)?.state).toBe('cancelled')
    expect(fs.existsSync(stagingPath(MODEL_ID))).toBe(false)
    expect(fs.existsSync(modelPath(MODEL_ID))).toBe(false)
  })
})

// the first answer sends the given bytes and then nothing more, later answers serve the rest
const answerWithStalledStart = (): void => {
  mocks.openFileDownload.mockImplementationOnce(() => {
    return Promise.resolve({ body: streamOf({ chunks: [Buffer.from('abcd')], isEndless: true }), statusCode: 200 })
  })
}

const waitForPartBytes = (modelId: string, sizeBytes: number): Promise<void> => {
  return waitFor({
    condition: () => {
      return fs.existsSync(partPath(modelId)) && fs.statSync(partPath(modelId)).size === sizeBytes
    },
    label: `${String(sizeBytes)} bytes of "${modelId}" to be written`,
  })
}

const waitForState = (recorder: Recorder, modelId: string, state: string): Promise<void> => {
  return waitFor({
    condition: () => lastProgressOf(recorder, modelId)?.state === state,
    label: `"${modelId}" to be ${state}`,
  })
}

// starts a download that has received half of the file and waits for more
const startStalledDownload = async (): Promise<{ recorder: Recorder; service: LocalModelService }> => {
  answerWithStalledStart()
  const service = new LocalModelService()
  const recorder = recordEvents(service)
  void service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH })
  await waitForPartBytes(MODEL_ID, 4)

  return { recorder, service }
}

const queuedHalfway: LocalModelDownloadProgress = {
  errorMessage: null,
  modelId: MODEL_ID,
  ...SOURCE,
  receivedBytes: 4,
  state: 'queued',
  totalBytes: 8,
}

describe('LocalModelService stall check', () => {
  it('keeps a download that receives a chunk within every idle timeout', async () => {
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined
    mocks.openFileDownload.mockResolvedValue({
      body: new ReadableStream<Uint8Array>({
        start: (streamController) => {
          controller = streamController
        },
      }),
      statusCode: 200,
    })
    const service = new LocalModelService()
    const recorder = recordEvents(service)
    void service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH })
    await waitFor({ condition: () => vi.getTimerCount() === 1, label: 'the download to start receiving' })

    for (const [index, byte] of [...FULL_WEIGHTS].entries()) {
      await vi.advanceTimersByTimeAsync(IDLE_TIMEOUT_MS - 1000)
      controller?.enqueue(Uint8Array.of(byte))
      await waitForPartBytes(MODEL_ID, index + 1)
    }
    controller?.close()
    await waitForDownloadEnd(recorder, MODEL_ID)

    expect(lastProgressOf(recorder, MODEL_ID)?.state).toBe('done')
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('LocalModelService.pauseDownloads and resumeDownloads', () => {
  it('requeues a running download without an error and resumes it from the partial file', async () => {
    const { recorder, service } = await startStalledDownload()

    service.pauseDownloads()
    service.pauseDownloads()
    await waitForState(recorder, MODEL_ID, 'queued')

    expect(lastProgressOf(recorder, MODEL_ID)).toEqual(queuedHalfway)
    expect(fs.readFileSync(partPath(MODEL_ID), 'utf8')).toBe('abcd')
    expect(vi.getTimerCount()).toBe(0)

    service.resumeDownloads()
    service.resumeDownloads()
    await waitForDownloadEnd(recorder, MODEL_ID)

    expect(mocks.openFileDownload).toHaveBeenCalledTimes(2)
    expect(mocks.openFileDownload).toHaveBeenLastCalledWith(expect.objectContaining({ startByte: 4 }))
    expect(distinctStatesOf(recorder, MODEL_ID)).toEqual([
      'queued',
      'downloading',
      'queued',
      'downloading',
      'verifying',
      'done',
    ])
    expect(installedWeights(MODEL_ID)).toEqual(FULL_WEIGHTS)
  })

  it('runs the job exactly once when resumed before the paused transfer has unwound', async () => {
    const { recorder, service } = await startStalledDownload()

    service.pauseDownloads()
    service.resumeDownloads()
    await waitForDownloadEnd(recorder, MODEL_ID)

    expect(mocks.openFileDownload).toHaveBeenCalledTimes(2)
    expect(mocks.engineVerifyModel).toHaveBeenCalledTimes(1)
    expect(lastProgressOf(recorder, MODEL_ID)?.state).toBe('done')
    expect(installedWeights(MODEL_ID)).toEqual(FULL_WEIGHTS)
  })

  it('pauses while the repository info is still being fetched, without waiting for the answer', async () => {
    mocks.fetchRepoInfo.mockImplementationOnce(() => new Promise(() => {}))
    const service = new LocalModelService()
    const recorder = recordEvents(service)
    void service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH })

    service.pauseDownloads()
    await waitFor({ condition: () => statesOf(recorder, MODEL_ID).at(-1) === 'queued', label: 'the pause' })
    expect(mocks.openFileDownload).not.toHaveBeenCalled()

    service.resumeDownloads()
    await waitForDownloadEnd(recorder, MODEL_ID)

    expect(mocks.fetchRepoInfo).toHaveBeenCalledTimes(2)
    expect(lastProgressOf(recorder, MODEL_ID)?.state).toBe('done')
  })

  it('leaves a model that is being verified alone', async () => {
    let finishVerifying = (): void => {}
    mocks.engineVerifyModel.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishVerifying = resolve
        }),
    )
    const service = new LocalModelService()
    const recorder = recordEvents(service)
    void service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH })
    await waitForState(recorder, MODEL_ID, 'verifying')

    service.pauseDownloads()
    finishVerifying()
    await waitForDownloadEnd(recorder, MODEL_ID)

    expect(distinctStatesOf(recorder, MODEL_ID)).toEqual(['queued', 'downloading', 'verifying', 'done'])
  })

  it('does not start a queued job while paused', async () => {
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    service.pauseDownloads()
    await service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, repoId: REPO_ID, weightPath: WEIGHT_PATH })
    await flushAsyncWork()

    expect(statesOf(recorder, MODEL_ID)).toEqual(['queued'])
    expect(mocks.fetchRepoInfo).not.toHaveBeenCalled()

    service.resumeDownloads()
    await waitForDownloadEnd(recorder, MODEL_ID)
    expect(lastProgressOf(recorder, MODEL_ID)?.state).toBe('done')
  })

  it.each(['cancelDownload', 'removeModel'] as const)('removes what a paused job staged on %s', async (method) => {
    const { recorder, service } = await startStalledDownload()
    service.pauseDownloads()
    await waitForState(recorder, MODEL_ID, 'queued')

    await service[method]({ modelId: MODEL_ID })

    expect(lastProgressOf(recorder, MODEL_ID)?.state).toBe('cancelled')
    expect(fs.existsSync(stagingPath(MODEL_ID))).toBe(false)
    service.resumeDownloads()
    await flushAsyncWork()
    expect(mocks.openFileDownload).toHaveBeenCalledTimes(1)
  })

  it('cancels a job whose pause has not unwound yet', async () => {
    const { recorder, service } = await startStalledDownload()

    service.pauseDownloads()
    await service.cancelDownload({ modelId: MODEL_ID })
    await waitForDownloadEnd(recorder, MODEL_ID)

    expect(lastProgressOf(recorder, MODEL_ID)?.state).toBe('cancelled')
    expect(fs.existsSync(stagingPath(MODEL_ID))).toBe(false)
  })
})

describe('LocalModelService.listDownloads', () => {
  it('holds the running and queued jobs with their current bytes, also while paused', async () => {
    const { recorder, service } = await startStalledDownload()
    await service.download({
      modelId: SECOND_MODEL_ID,
      providerId: PROVIDER_ID,
      repoId: SECOND_REPO_ID,
      weightPath: WEIGHT_PATH,
    })
    const second = {
      errorMessage: null,
      modelId: SECOND_MODEL_ID,
      ...SECOND_SOURCE,
      receivedBytes: 0,
      state: 'queued',
      totalBytes: 0,
    }

    expect(service.listDownloads()).toEqual([{ ...queuedHalfway, state: 'downloading' }, second])

    service.pauseDownloads()
    await waitForState(recorder, MODEL_ID, 'queued')

    expect(service.listDownloads()).toEqual([queuedHalfway, second])
  })

  it('keeps the latest error or cancellation until the model is downloaded', async () => {
    mocks.openFileDownload.mockRejectedValueOnce(new Error('offline'))
    const service = new LocalModelService()
    const recorder = recordEvents(service)

    await downloadModel({ recorder, service })
    expect(service.listDownloads()).toEqual([lastProgressOf(recorder, MODEL_ID)])

    await downloadModel({ expectedCount: 2, recorder, service })
    expect(service.listDownloads()).toEqual([])
  })
})

// a download whose verification is held until the test settles it
const startHeldVerification = async (): Promise<{
  fail: (error: Error) => void
  recorder: Recorder
  service: LocalModelService
  succeed: () => void
}> => {
  const held = { fail: (_error: Error): void => {}, succeed: (): void => {} }
  mocks.engineVerifyModel.mockImplementationOnce(
    () =>
      new Promise<void>((resolve, reject) => {
        held.succeed = resolve
        held.fail = reject
      }),
  )
  const service = new LocalModelService()
  const recorder = recordEvents(service)
  void service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, ...SOURCE })
  await waitForState(recorder, MODEL_ID, 'verifying')

  return {
    fail: (error) => {
      held.fail(error)
    },
    recorder,
    service,
    succeed: () => {
      held.succeed()
    },
  }
}

describe('LocalModelService paused during verification', () => {
  it.each([new Error('the engine did not become ready'), new LocalEngineStoppedError()])(
    'keeps the model when verification then fails with %s, and verifies again on resume',
    async (error) => {
      const { fail, recorder, service } = await startHeldVerification()

      service.pauseDownloads()
      fail(error)
      await waitForState(recorder, MODEL_ID, 'queued')

      expect(installedWeights(MODEL_ID)).toEqual(FULL_WEIGHTS)
      expect(mocks.engineVerifyModel).toHaveBeenCalledTimes(1)

      service.resumeDownloads()
      await waitForDownloadEnd(recorder, MODEL_ID)

      expect(distinctStatesOf(recorder, MODEL_ID).slice(-3)).toEqual(['queued', 'verifying', 'done'])
      expect(mocks.openFileDownload).toHaveBeenCalledTimes(1)
      expect(mocks.engineVerifyModel).toHaveBeenCalledTimes(2)
    },
  )

  it('verifies again at once when already resumed, and removes a model that fails a second time', async () => {
    const { fail, recorder, service } = await startHeldVerification()
    mocks.engineVerifyModel.mockRejectedValueOnce(new Error('bad model'))

    service.pauseDownloads()
    service.resumeDownloads()
    fail(new Error('the engine did not become ready'))
    await waitForDownloadEnd(recorder, MODEL_ID)

    expect(lastProgressOf(recorder, MODEL_ID)).toMatchObject({
      errorMessage: 'The engine could not load this model: bad model',
      state: 'error',
    })
    expect(fs.existsSync(modelPath(MODEL_ID))).toBe(false)
  })

  it('lets a user cancel win over the pause', async () => {
    const { fail, recorder, service } = await startHeldVerification()

    service.pauseDownloads()
    await service.cancelDownload({ modelId: MODEL_ID })
    fail(new Error('the engine did not become ready'))
    await waitForDownloadEnd(recorder, MODEL_ID)

    expect(lastProgressOf(recorder, MODEL_ID)?.state).toBe('cancelled')
    expect(fs.existsSync(modelPath(MODEL_ID))).toBe(false)
  })
})

describe('LocalModelService cancel of a paused job whose files cannot be removed', () => {
  it('keeps the model id reserved until the removal settles, then reports cancelled and logs the failure', async () => {
    const { recorder, service } = await startStalledDownload()
    service.pauseDownloads()
    await waitForState(recorder, MODEL_ID, 'queued')
    let rejectRemoval = (_error: Error): void => {}
    const removal = vi.spyOn(LocalModelDal.prototype, 'removeDir').mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectRemoval = reject
        }),
    )

    const cancelled = service.cancelDownload({ modelId: MODEL_ID })
    service.resumeDownloads()

    expect(() => service.download({ modelId: MODEL_ID, providerId: PROVIDER_ID, ...SOURCE })).toThrow(
      'already queued or downloading',
    )
    rejectRemoval(new Error('busy'))

    await expect(cancelled).resolves.toBe(true)
    expect(lastProgressOf(recorder, MODEL_ID)?.state).toBe('cancelled')
    expect(mocks.openFileDownload).toHaveBeenCalledTimes(1)
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      `The files of the cancelled download of "${MODEL_ID}" could not be removed.`,
      expect.anything(),
    )
    removal.mockRestore()
    expect(await downloadModel({ expectedCount: 2, recorder, service })).toMatchObject({ state: 'done' })
  })
})

describe('LocalModelService auto-allow of a downloaded model', () => {
  const allowedModelsOf = (): string[][] => {
    return mocks.settings.llmProviders.map((provider) => provider.allowedModels)
  }

  it('allows the model for the requesting provider only, before it reports done and the new list', async () => {
    mocks.settings = settingsWith([localProvider(), localProvider({ id: 'p-other' })])
    const service = new LocalModelService()
    const recorder = recordEvents(service)
    const seenAllowed: string[][][] = []
    service.events.on('downloadChange', (progress: LocalModelDownloadProgress) => {
      if (progress.state === 'done') {
        seenAllowed.push(allowedModelsOf())
      }
    })
    service.events.on('modelsChange', () => {
      seenAllowed.push(allowedModelsOf())
    })

    await downloadModel({ recorder, service })

    expect(seenAllowed).toEqual([
      [[MODEL_ID], []],
      [[MODEL_ID], []],
    ])
  })

  it('keeps the provider of a job that was paused', async () => {
    mocks.settings = settingsWith([localProvider()])
    const { recorder, service } = await startStalledDownload()

    service.pauseDownloads()
    service.resumeDownloads()
    await waitForDownloadEnd(recorder, MODEL_ID)

    expect(allowedModelsOf()).toEqual([[MODEL_ID]])
  })

  it.each([
    ['that already lists it', localProvider({ allowedModels: [MODEL_ID] })],
    ['that is not a Local one', ollamaProvider({ id: PROVIDER_ID })],
    ['that is gone', localProvider({ id: 'p-other' })],
  ])('saves nothing for a provider %s', async (_label, provider) => {
    mocks.settings = settingsWith([provider])
    const service = new LocalModelService()

    await downloadModel({ recorder: recordEvents(service), service })

    expect(mocks.settingsUpdate).not.toHaveBeenCalled()
  })
})

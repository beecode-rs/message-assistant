import { singletonPattern } from '@beecode/msh-util/singleton/pattern'
import { EventEmitter } from 'node:events'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import { localEngineServiceSingleton } from '#src/main/business/service/local-engine-service'
import { LocalEngineStoppedError } from '#src/main/business/service/local-engine-stopped-error'
import { LocalModelDal, type LocalModelManifest, type LocalStagingMarker } from '#src/main/dal/local-model-dal'
import { settingsDalSingleton } from '#src/main/dal/settings-dal'
import {
  type HuggingFaceFileDownload,
  HuggingFaceHub,
  type HuggingFaceRepoInfo,
} from '#src/main/lib/hugging-face/hugging-face-hub'
import { HuggingFacePublicRepositoryNotFoundError } from '#src/main/lib/hugging-face/hugging-face-public-repository-not-found-error'
import { constant } from '#src/main/util/constants'
import { LocalPlatformUtil } from '#src/main/util/local-platform-util'
import { logger } from '#src/main/util/logger'
import { HuggingFaceRepoUtil } from '#src/shared/llm/hugging-face-repo-util'
import { LOCAL_MODEL_CATALOG } from '#src/shared/llm/local-model-catalog'
import {
  LlmProviderKind,
  type LlmProviderSettings,
  type LocalModel,
  type LocalModelDownloadOption,
  type LocalModelDownloadProgress,
  type LocalModelDownloadState,
  type LocalModelRepo,
} from '#src/shared/types'

type LocalDownloadJob = {
  abortController: AbortController
  isCancelRequested: boolean
  isPausedWhileVerifying: boolean
  isPauseRequested: boolean
  isRequeued: boolean
  lastChunkAt: number
  modelId: string
  providerId: string
  receivedBytes: number
  repoId: string
  stallError: Error | null
  totalBytes: number
  weightPath: string
}

type LocalResumePlan = { expectedSizeBytes: number; isFinished: boolean; startByte: number }

type LocalStagingFilePaths = { filePath: string; partFilePath: string; stagingPath: string }

export class LocalModelService {
  readonly events: EventEmitter

  protected _activeJob: LocalDownloadJob | null = null

  protected readonly _dal = new LocalModelDal()

  protected readonly _hub = new HuggingFaceHub()

  protected _isPaused = false

  protected _lastProgressEmittedAt = 0

  protected readonly _platformUtil = new LocalPlatformUtil()

  protected readonly _progressByModelId = new Map<string, LocalModelDownloadProgress>()

  protected _queuedJobs: LocalDownloadJob[] = []

  protected readonly _removingModelIds = new Set<string>()

  protected readonly _repoUtil = new HuggingFaceRepoUtil()

  protected _stallCheckTimer: NodeJS.Timeout | null = null

  constructor() {
    this.events = new EventEmitter()
    this.events.setMaxListeners(50)
  }

  async cancelDownload(params: { modelId: string }): Promise<boolean> {
    const { modelId } = params
    const queuedJob = this._queuedJobs.find((job) => {
      return job.modelId === modelId
    })
    if (queuedJob !== undefined) {
      this._dequeueJob({ modelId })
      if (queuedJob.isRequeued) {
        this._removingModelIds.add(modelId)
        await this._removeCancelledJobFiles({ modelId })
        this._removingModelIds.delete(modelId)
      }
      const { repoId, weightPath } = queuedJob
      this._emitDownloadChange({
        errorMessage: null,
        modelId,
        receivedBytes: 0,
        repoId,
        state: 'cancelled',
        totalBytes: 0,
        weightPath,
      })

      return true
    }
    const activeJob = this._activeJob
    if (activeJob?.modelId !== modelId) {
      return false
    }
    activeJob.isCancelRequested = true
    activeJob.abortController.abort()

    return true
  }

  download(params: { modelId: string; providerId: string; repoId: string; weightPath: string }): Promise<boolean> {
    const { modelId, providerId, repoId, weightPath } = params
    this._assertDownloadIsAllowed({ modelId })
    this._queuedJobs = [...this._queuedJobs, this._createJob({ modelId, providerId, repoId, weightPath })]
    this._emitDownloadChange({
      errorMessage: null,
      modelId,
      receivedBytes: 0,
      repoId,
      state: 'queued',
      totalBytes: 0,
      weightPath,
    })
    void this._runNextJob()

    return Promise.resolve(true)
  }

  async inspectRepo(params: { input: string }): Promise<LocalModelRepo> {
    const { input } = params
    const parsedInput = this._repoUtil.parseInput({ input })
    if (parsedInput === undefined) {
      throw new Error(
        'Enter a Hugging Face repository link such as "https://huggingface.co/owner/repo" or "owner/repo".',
      )
    }
    const repoId = parsedInput.repoId
    const repoInfo = await this._hub.fetchRepoInfo({ repoId })
    const repoOptions = this._listRepoOptions({ filePath: parsedInput.filePath, repoInfo })
    const options = repoOptions.filter((option) => {
      return this._isOptionDownloadable({ option })
    })
    if (options.length === 0) {
      throw this._resolveNoOptionError({ repoId, repoOptions })
    }

    return { options, repoId }
  }

  listDownloads(): LocalModelDownloadProgress[] {
    const activeJob = this._activeJob

    return [...this._progressByModelId.values()].map((progress) => {
      if (progress.modelId !== activeJob?.modelId) {
        return { ...progress }
      }
      const { receivedBytes, totalBytes } = activeJob

      return { ...progress, receivedBytes, totalBytes }
    })
  }

  async listModels(): Promise<LocalModel[]> {
    const modelIds = this._dal.listModelIds()

    return await Promise.all(
      modelIds.map((modelId) => {
        return this._toModel({ modelId })
      }),
    )
  }

  pauseDownloads(): void {
    this._isPaused = true
    const job = this._activeJob
    if (job === null) {
      return
    }
    // the engine keeps loading, but sleeping can run it past its deadline, so a failure is not final
    if (this._progressByModelId.get(job.modelId)?.state === 'verifying') {
      job.isPausedWhileVerifying = true

      return
    }
    job.isPauseRequested = true
    job.abortController.abort()
  }

  async pruneAndListModels(): Promise<LocalModel[]> {
    await this.pruneMissingAllowedModels()

    return await this.listModels()
  }

  pruneMissingAllowedModels(): Promise<void> {
    const previousProviders = settingsDalSingleton().get().llmProviders
    const llmProviders = previousProviders.map((provider) => {
      return this._withoutMissingAllowedModels({ provider })
    })
    this._saveLlmProvidersIfChanged({ llmProviders, previousProviders })

    return Promise.resolve()
  }

  async removeModel(params: { modelId: string }): Promise<boolean> {
    const { modelId } = params
    await this.cancelDownload({ modelId })
    const isInUse = localEngineServiceSingleton().isModelInUse({ modelId })
    if (isInUse) {
      await localEngineServiceSingleton().stop()
    }
    if (!this._dal.isValidModelId({ modelId })) {
      return false
    }
    const modelFilePath = this._dal.resolveModelFilePath({ modelId })
    if (modelFilePath === null) {
      return false
    }
    await this._dal.removeDir({ dirPath: this._dal.resolveModelPath({ modelId }) })
    this._removeAllowedModelFromSettings({ modelId })
    this.events.emit('modelsChange', await this.listModels())

    return true
  }

  resumeDownloads(): void {
    this._isPaused = false
    void this._runNextJob()
  }

  protected _abortStalledJob(): void {
    const job = this._activeJob
    if (job === null || job.abortController.signal.aborted) {
      return
    }
    const { downloadIdleTimeoutMs } = constant().localLlm
    if (Date.now() - job.lastChunkAt < downloadIdleTimeoutMs) {
      return
    }
    const idleSeconds = Math.round(downloadIdleTimeoutMs / 1000)
    job.stallError = new Error(
      `The download stopped because no data arrived for ${String(idleSeconds)} seconds. Try again to resume it.`,
    )
    this._clearStallCheck()
    job.abortController.abort(job.stallError)
  }

  protected _allowDownloadedModel(params: { modelId: string; providerId: string }): void {
    const { modelId, providerId } = params
    const previousProviders = settingsDalSingleton().get().llmProviders
    const llmProviders = previousProviders.map((provider) => {
      if (provider.id !== providerId) {
        return provider
      }

      return this._withAllowedModel({ modelId, provider })
    })
    this._saveLlmProvidersIfChanged({ llmProviders, previousProviders })
  }

  protected _assertDownloadIsAllowed(params: { modelId: string }): void {
    const { modelId } = params
    const unsupportedReason = this._platformUtil.unsupportedReason()
    if (unsupportedReason !== null) {
      throw new Error(unsupportedReason)
    }
    if (!this._dal.isValidModelId({ modelId })) {
      throw new Error(`"${modelId}" is not a valid model id, so it cannot be downloaded.`)
    }
    if (this._dal.isModelInstalled({ modelId })) {
      throw new Error(`"${modelId}" is already downloaded.`)
    }
    const job = this._findJob({ modelId })
    if (job !== undefined || this._removingModelIds.has(modelId)) {
      throw new Error(`"${modelId}" is already queued or downloading.`)
    }
  }

  protected _clearStallCheck(): void {
    if (this._stallCheckTimer !== null) {
      clearInterval(this._stallCheckTimer)
      this._stallCheckTimer = null
    }
  }

  protected _createJob(params: {
    modelId: string
    providerId: string
    repoId: string
    weightPath: string
  }): LocalDownloadJob {
    const { modelId, providerId, repoId, weightPath } = params

    return {
      abortController: new AbortController(),
      isCancelRequested: false,
      isPausedWhileVerifying: false,
      isPauseRequested: false,
      isRequeued: false,
      lastChunkAt: 0,
      modelId,
      providerId,
      receivedBytes: 0,
      repoId,
      stallError: null,
      totalBytes: 0,
      weightPath,
    }
  }

  protected _createProgressStream(params: { modelId: string }): Transform {
    const { modelId } = params

    return new Transform({
      transform: (chunk: Buffer, _encoding, callback) => {
        this._recordReceivedBytes({ byteLength: chunk.byteLength, modelId })
        callback(null, chunk)
      },
    })
  }

  protected _dequeueJob(params: { modelId: string }): void {
    const { modelId } = params
    this._queuedJobs = this._queuedJobs.filter((job) => {
      return job.modelId !== modelId
    })
  }

  protected async _downloadJobModel(params: { job: LocalDownloadJob }): Promise<void> {
    const { job } = params
    const repoInfo = await this._fetchJobRepoInfo({ job })
    const expectedSizeBytes = this._resolveWeightSizeBytes({ repoId: job.repoId, repoInfo, weightPath: job.weightPath })
    const resumePlan = await this._prepareStaging({
      expectedSizeBytes,
      marker: { repoId: job.repoId, revision: repoInfo.revision },
      modelId: job.modelId,
      weightPath: job.weightPath,
    })
    if (!resumePlan.isFinished) {
      await this._transferWeight({ job, repoInfo, resumePlan })
    }
    job.abortController.signal.throwIfAborted()
    await this._dal.writeStagingManifest({
      manifest: { isVerified: false, repoId: job.repoId, weightPath: job.weightPath },
      modelId: job.modelId,
    })
    await this._dal.removeFileIfExists({ filePath: this._dal.resolveStagingMarkerPath({ modelId: job.modelId }) })
    await this._dal.moveStagingToModel({ modelId: job.modelId })
  }

  protected _emitActiveJobProgress(params: { errorMessage?: string; state: LocalModelDownloadState }): void {
    const { errorMessage, state } = params
    const job = this._activeJob
    if (job === null) {
      return
    }
    this._lastProgressEmittedAt = Date.now()
    this._emitDownloadChange({
      errorMessage: errorMessage ?? null,
      modelId: job.modelId,
      receivedBytes: job.receivedBytes,
      repoId: job.repoId,
      state,
      totalBytes: job.totalBytes,
      weightPath: job.weightPath,
    })
  }

  protected _emitDownloadChange(progress: LocalModelDownloadProgress): void {
    if (progress.state === 'done') {
      this._progressByModelId.delete(progress.modelId)
    } else {
      this._progressByModelId.set(progress.modelId, progress)
    }
    this.events.emit('downloadChange', progress)
  }

  protected _errorMessage(error: unknown): string {
    if (error instanceof Error) {
      return error.message
    }

    return String(error)
  }

  // the hub takes no signal for this request, so an abort must not wait for its answer
  protected async _fetchJobRepoInfo(params: { job: LocalDownloadJob }): Promise<HuggingFaceRepoInfo> {
    const { job } = params
    const { signal } = job.abortController
    signal.throwIfAborted()
    const aborted = new Promise<never>((_resolve, reject) => {
      signal.addEventListener(
        'abort',
        () => {
          reject(new Error(`The download of "${job.modelId}" was interrupted.`))
        },
        { once: true },
      )
    })

    return await Promise.race([this._hub.fetchRepoInfo({ repoId: job.repoId }), aborted])
  }

  protected _findJob(params: { modelId: string }): LocalDownloadJob | undefined {
    const { modelId } = params
    const activeJob = this._activeJob
    if (activeJob?.modelId === modelId) {
      return activeJob
    }

    return this._queuedJobs.find((job) => {
      return job.modelId === modelId
    })
  }

  protected async _handleJobFailure(params: { error: unknown; job: LocalDownloadJob }): Promise<void> {
    const { error, job } = params
    const { modelId } = job
    if (job.isCancelRequested) {
      await this._removeCancelledJobFiles({ modelId })
      this._emitActiveJobProgress({ state: 'cancelled' })

      return
    }
    if (job.isPauseRequested) {
      this._requeuePausedJob({ job })

      return
    }
    if (error instanceof HuggingFacePublicRepositoryNotFoundError) {
      await this._dal.removeStagingDir({ modelId })
    }
    const failure = job.stallError ?? error
    this._emitActiveJobProgress({ errorMessage: this._errorMessage(failure), state: 'error' })
  }

  protected async _installJobModel(params: { job: LocalDownloadJob }): Promise<void> {
    const { job } = params
    const isUnverified = this._dal.isModelUnverified({ modelId: job.modelId })
    if (isUnverified) {
      await this._setProgressToInstalledSize({ modelId: job.modelId })
    } else {
      this._emitActiveJobProgress({ state: 'downloading' })
      await this._downloadJobModel({ job })
    }
    job.abortController.signal.throwIfAborted()
    await this._verifyInstalledModel({ job })
  }

  protected _isListedWeightPath(params: { filePath: string | null; weightPath: string }): boolean {
    const { filePath, weightPath } = params
    const isWeightPath = this._repoUtil.listGgufWeightPaths({ paths: [weightPath] }).length === 1
    if (!isWeightPath) {
      return false
    }

    return filePath === null || filePath === weightPath
  }

  protected _isOptionDownloadable(params: { option: LocalModelDownloadOption }): boolean {
    const { option } = params
    if (!this._dal.isValidModelId({ modelId: option.modelId })) {
      return false
    }

    return !this._dal.isModelInstalled({ modelId: option.modelId })
  }

  protected async _isStagingPinnedTo(params: { marker: LocalStagingMarker; modelId: string }): Promise<boolean> {
    const { marker, modelId } = params
    const stagedMarker = await this._dal.readStagingMarker({ modelId }).catch((error: unknown) => {
      logger().warn(`The staging marker of the local model "${modelId}" could not be read.`, error)

      return undefined
    })
    if (stagedMarker?.repoId !== marker.repoId) {
      return false
    }

    return stagedMarker.revision === marker.revision
  }

  protected _listRepoOptions(params: {
    filePath: string | null
    repoInfo: HuggingFaceRepoInfo
  }): LocalModelDownloadOption[] {
    const { filePath, repoInfo } = params
    const options = repoInfo.fileEntries
      .filter((fileEntry) => {
        return this._isListedWeightPath({ filePath, weightPath: fileEntry.path })
      })
      .map((fileEntry) => {
        const { path, sizeBytes } = fileEntry

        return {
          modelId: this._repoUtil.buildModelId({ name: this._repoUtil.resolveFileStem({ filePath: path }) }),
          sizeBytes,
          title: path,
          weightPath: path,
        }
      })

    return options.filter((option, index) => {
      return options.findIndex((candidate) => candidate.modelId === option.modelId) === index
    })
  }

  protected async _pinStagingToMarker(params: { marker: LocalStagingMarker; modelId: string }): Promise<void> {
    const { marker, modelId } = params
    const isPinned = await this._isStagingPinnedTo({ marker, modelId })
    if (!isPinned) {
      await this._dal.removeStagingDir({ modelId })
    }
    await this._dal.writeStagingMarker({ marker, modelId })
  }

  protected async _prepareAppend(params: { partFilePath: string; statusCode: number }): Promise<void> {
    const { partFilePath, statusCode } = params

    switch (statusCode) {
      case 200: {
        await this._dal.removeFileIfExists({ filePath: partFilePath })
        this._setActiveJobProgress({ receivedBytes: 0 })

        return
      }
      case 206: {
        return
      }
      default: {
        throw new Error(`Hugging Face answered the download request with an unexpected status ${String(statusCode)}.`)
      }
    }
  }

  protected async _prepareStaging(params: {
    expectedSizeBytes: number
    marker: LocalStagingMarker
    modelId: string
    weightPath: string
  }): Promise<LocalResumePlan> {
    const { expectedSizeBytes, marker, modelId, weightPath } = params
    const { filePath, partFilePath, stagingPath } = this._resolveStagingFilePaths({ modelId, weightPath })
    await this._pinStagingToMarker({ marker, modelId })
    await this._removeStaleStagingFiles({
      filePathsToKeep: [filePath, partFilePath, this._dal.resolveStagingMarkerPath({ modelId })],
      modelId,
      stagingPath,
    })
    const { isFinished, startByte } = await this._resolveResumePlan({ expectedSizeBytes, filePath, partFilePath })
    this._setActiveJobProgress({ receivedBytes: startByte, totalBytes: expectedSizeBytes })
    this._emitActiveJobProgress({ state: 'downloading' })

    return { expectedSizeBytes, isFinished, startByte }
  }

  protected _recordReceivedBytes(params: { byteLength: number; modelId: string }): void {
    const { byteLength, modelId } = params
    const job = this._activeJob
    if (job?.modelId !== modelId) {
      return
    }
    job.lastChunkAt = Date.now()
    job.receivedBytes += byteLength
    const elapsedMs = job.lastChunkAt - this._lastProgressEmittedAt
    if (elapsedMs >= constant().localLlm.downloadProgressIntervalMs) {
      this._emitActiveJobProgress({ state: 'downloading' })
    }
  }

  protected async _readManifestIfExists(params: { modelId: string }): Promise<LocalModelManifest | undefined> {
    const { modelId } = params
    const parsedManifest: unknown = await this._dal.readManifest({ modelId }).catch((error: unknown) => {
      logger().warn(`The manifest of the local model "${modelId}" could not be read.`, error)

      return undefined
    })
    if (typeof parsedManifest !== 'object' || parsedManifest === null || Array.isArray(parsedManifest)) {
      return undefined
    }
    if (!('repoId' in parsedManifest) || !('weightPath' in parsedManifest)) {
      return undefined
    }
    const { repoId, weightPath } = parsedManifest
    if (typeof repoId !== 'string' || typeof weightPath !== 'string') {
      return undefined
    }

    return { repoId, weightPath }
  }

  protected _removeAllowedModelFromSettings(params: { modelId: string }): void {
    const { modelId } = params
    const previousProviders = settingsDalSingleton().get().llmProviders
    const llmProviders = previousProviders.map((provider) => {
      return this._withoutAllowedModel({ modelId, provider })
    })
    this._saveLlmProvidersIfChanged({ llmProviders, previousProviders })
  }

  // never rejects: the cancellation has to be reported even when its files stay behind
  protected async _removeCancelledJobFiles(params: { modelId: string }): Promise<void> {
    const { modelId } = params
    try {
      await this._dal.removeDir({ dirPath: this._dal.resolveModelPath({ modelId }) })
      await this._dal.removeStagingDir({ modelId })
    } catch (error) {
      logger().warn(`The files of the cancelled download of "${modelId}" could not be removed.`, error)
    }
  }

  protected async _removeStaleStagingFiles(params: {
    filePathsToKeep: string[]
    modelId: string
    stagingPath: string
  }): Promise<void> {
    const { filePathsToKeep, modelId, stagingPath } = params
    const stagedFilePaths = await this._dal.listFilePaths({ dirPath: stagingPath })
    const staleFilePaths = stagedFilePaths
      .map((fileName) => {
        return this._dal.resolveStagingFilePath({ fileName, modelId })
      })
      .filter((filePath) => {
        return !filePathsToKeep.includes(filePath)
      })

    await Promise.all(
      staleFilePaths.map((filePath) => {
        return this._dal.removeFileIfExists({ filePath })
      }),
    )
  }

  // the job leaves the active slot before the event, so a listener already sees it as queued
  protected _requeuePausedJob(params: { job: LocalDownloadJob }): void {
    const { job } = params
    const { modelId, providerId, receivedBytes, repoId, totalBytes, weightPath } = job
    const requeuedJob = {
      ...this._createJob({ modelId, providerId, repoId, weightPath }),
      isRequeued: true,
      receivedBytes,
      totalBytes,
    }
    this._activeJob = null
    this._queuedJobs = [requeuedJob, ...this._queuedJobs]
    this._emitDownloadChange({
      errorMessage: null,
      modelId,
      receivedBytes,
      repoId,
      state: 'queued',
      totalBytes,
      weightPath,
    })
  }

  protected _resolveModelTitle(params: { manifest: LocalModelManifest | undefined; modelId: string }): string {
    const { manifest, modelId } = params
    const catalogModel = LOCAL_MODEL_CATALOG.find((candidate) => {
      return candidate.id === modelId
    })
    if (catalogModel !== undefined) {
      return catalogModel.title
    }
    if (manifest !== undefined) {
      return this._repoUtil.resolveFileStem({ filePath: manifest.weightPath })
    }

    return modelId
  }

  protected _resolveNoOptionError(params: { repoId: string; repoOptions: LocalModelDownloadOption[] }): Error {
    const { repoId, repoOptions } = params
    if (repoOptions.length === 0) {
      return new Error(`The Hugging Face repository "${repoId}" holds no GGUF model.`)
    }
    const usableModelIds = repoOptions
      .filter((option) => {
        return this._dal.isValidModelId({ modelId: option.modelId })
      })
      .map((option) => {
        return `"${option.modelId}"`
      })
    if (usableModelIds.length === 0) {
      return new Error(`The Hugging Face repository "${repoId}" holds no GGUF model with a usable file name.`)
    }

    return new Error(`Every GGUF model in "${repoId}" is already downloaded: ${usableModelIds.join(', ')}.`)
  }

  protected async _resolveResumePlan(params: {
    expectedSizeBytes: number
    filePath: string
    partFilePath: string
  }): Promise<LocalResumePlan> {
    const { expectedSizeBytes, filePath, partFilePath } = params
    const fileSizeBytes = await this._dal.readFileSizeBytes({ filePath })
    if (fileSizeBytes !== null) {
      return await this._resumeFromStagedFile({ expectedSizeBytes, filePath, fileSizeBytes, partFilePath })
    }
    const partSizeBytes = await this._dal.readFileSizeBytes({ filePath: partFilePath })
    if (partSizeBytes === null || partSizeBytes > expectedSizeBytes) {
      await this._dal.removeFileIfExists({ filePath: partFilePath })

      return { expectedSizeBytes, isFinished: false, startByte: 0 }
    }
    if (partSizeBytes === expectedSizeBytes) {
      await this._dal.renameFile({ fromPath: partFilePath, toPath: filePath })

      return { expectedSizeBytes, isFinished: true, startByte: expectedSizeBytes }
    }

    return { expectedSizeBytes, isFinished: false, startByte: partSizeBytes }
  }

  protected _resolveStagingFilePaths(params: { modelId: string; weightPath: string }): LocalStagingFilePaths {
    const { modelId, weightPath } = params
    const stagingPath = this._dal.resolveStagingPath({ modelId })
    const filePath = this._dal.resolveStagingFilePath({ fileName: weightPath, modelId })

    return { filePath, partFilePath: this._dal.resolvePartFilePath({ filePath }), stagingPath }
  }

  protected _resolveWeightSizeBytes(params: {
    repoId: string
    repoInfo: HuggingFaceRepoInfo
    weightPath: string
  }): number {
    const { repoId, repoInfo, weightPath } = params
    const fileEntry = repoInfo.fileEntries.find((candidate) => {
      return candidate.path === weightPath
    })
    if (fileEntry === undefined) {
      throw new Error(`"${weightPath}" is no longer in the Hugging Face repository "${repoId}".`)
    }

    return fileEntry.sizeBytes
  }

  protected async _resumeFromStagedFile(params: {
    expectedSizeBytes: number
    filePath: string
    fileSizeBytes: number
    partFilePath: string
  }): Promise<LocalResumePlan> {
    const { expectedSizeBytes, filePath, fileSizeBytes, partFilePath } = params
    if (fileSizeBytes === expectedSizeBytes) {
      return { expectedSizeBytes, isFinished: true, startByte: expectedSizeBytes }
    }
    await this._dal.removeFileIfExists({ filePath })
    await this._dal.removeFileIfExists({ filePath: partFilePath })

    return { expectedSizeBytes, isFinished: false, startByte: 0 }
  }

  protected async _runJob(params: { job: LocalDownloadJob }): Promise<void> {
    const { job } = params
    this._activeJob = job
    try {
      await this._installJobModel({ job })
    } catch (error) {
      await this._handleJobFailure({ error, job })
    } finally {
      this._clearStallCheck()
      if (this._activeJob === job) {
        this._activeJob = null
      }
    }
  }

  protected async _runNextJob(): Promise<void> {
    const job = this._queuedJobs.at(0)
    if (job === undefined || this._activeJob !== null || this._isPaused) {
      return
    }
    this._queuedJobs = this._queuedJobs.slice(1)
    try {
      await this._runJob({ job })
    } catch (error) {
      logger().error(`The download of the local model "${job.modelId}" failed unexpectedly.`, error)
    }
    void this._runNextJob()
  }

  protected _saveLlmProvidersIfChanged(params: {
    llmProviders: LlmProviderSettings[]
    previousProviders: LlmProviderSettings[]
  }): void {
    const { llmProviders, previousProviders } = params
    const hasChanged = llmProviders.some((provider, index) => {
      return provider !== previousProviders[index]
    })
    if (hasChanged) {
      settingsDalSingleton().update({ patch: { llmProviders } })
    }
  }

  protected _setActiveJobProgress(params: { receivedBytes: number; totalBytes?: number }): void {
    const { receivedBytes, totalBytes } = params
    const job = this._activeJob
    if (job === null) {
      return
    }
    job.receivedBytes = receivedBytes
    job.totalBytes = totalBytes ?? job.totalBytes
  }

  protected async _setProgressToInstalledSize(params: { modelId: string }): Promise<void> {
    const { modelId } = params
    const sizeBytes = await this._dal.listFileSizeBytes({ dirPath: this._dal.resolveModelPath({ modelId }) })

    this._setActiveJobProgress({ receivedBytes: sizeBytes, totalBytes: sizeBytes })
  }

  protected _startStallCheck(): void {
    const job = this._activeJob
    if (job === null) {
      return
    }
    this._clearStallCheck()
    job.lastChunkAt = Date.now()
    this._stallCheckTimer = setInterval(() => {
      this._abortStalledJob()
    }, constant().localLlm.downloadStallCheckIntervalMs)
    this._stallCheckTimer.unref()
  }

  protected async _toModel(params: { modelId: string }): Promise<LocalModel> {
    const { modelId } = params
    const manifest = await this._readManifestIfExists({ modelId })
    const sizeBytes = await this._dal.listFileSizeBytes({ dirPath: this._dal.resolveModelPath({ modelId }) })

    return {
      id: modelId,
      repoId: manifest?.repoId ?? '',
      sizeBytes,
      title: this._resolveModelTitle({ manifest, modelId }),
    }
  }

  protected async _transferWeight(params: {
    job: LocalDownloadJob
    repoInfo: HuggingFaceRepoInfo
    resumePlan: LocalResumePlan
  }): Promise<void> {
    const { job, repoInfo, resumePlan } = params
    const { modelId, weightPath } = job
    const { filePath, partFilePath } = this._resolveStagingFilePaths({ modelId, weightPath })
    job.abortController.signal.throwIfAborted()
    const download = await this._hub.openFileDownload({
      filePath: weightPath,
      repoId: job.repoId,
      revision: repoInfo.revision,
      signal: job.abortController.signal,
      startByte: resumePlan.startByte,
    })
    await this._writeDownload({ download, job, partFilePath })
    const partSizeBytes = await this._dal.readFileSizeBytes({ filePath: partFilePath })
    if (partSizeBytes !== resumePlan.expectedSizeBytes) {
      throw new Error(
        `The download of "${weightPath}" is incomplete: ${String(partSizeBytes ?? 0)} of ${String(resumePlan.expectedSizeBytes)} bytes were saved. Try again to resume it.`,
      )
    }
    await this._dal.renameFile({ fromPath: partFilePath, toPath: filePath })
    this._emitActiveJobProgress({ state: 'downloading' })
  }

  protected async _verifyInstalledModel(params: { job: LocalDownloadJob }): Promise<void> {
    const { job } = params
    const { modelId } = job
    this._emitActiveJobProgress({ state: 'verifying' })
    try {
      await localEngineServiceSingleton().verifyModel({ modelId })
    } catch (error) {
      if (job.isPausedWhileVerifying && !job.isCancelRequested) {
        this._requeuePausedJob({ job })

        return
      }
      if (error instanceof LocalEngineStoppedError) {
        this._emitActiveJobProgress({ state: 'cancelled' })

        return
      }
      await this._dal.removeDir({ dirPath: this._dal.resolveModelPath({ modelId }) })
      throw new Error(`The engine could not load this model: ${this._errorMessage(error)}`)
    }
    await this._dal.markModelVerified({ modelId })
    const models = await this.listModels()
    job.abortController.signal.throwIfAborted()
    this._allowDownloadedModel({ modelId, providerId: job.providerId })
    this._emitActiveJobProgress({ state: 'done' })
    this.events.emit('modelsChange', models)
  }

  protected _withAllowedModel(params: { modelId: string; provider: LlmProviderSettings }): LlmProviderSettings {
    const { modelId, provider } = params
    if (provider.kind !== LlmProviderKind.LOCAL || provider.allowedModels.includes(modelId)) {
      return provider
    }

    return { ...provider, allowedModels: [...provider.allowedModels, modelId] }
  }

  protected _withoutAllowedModel(params: { modelId: string; provider: LlmProviderSettings }): LlmProviderSettings {
    const { modelId, provider } = params
    if (!provider.allowedModels.includes(modelId)) {
      return provider
    }
    const allowedModels = provider.allowedModels.filter((allowedModelId) => {
      return allowedModelId !== modelId
    })

    return { ...provider, allowedModels }
  }

  protected _withoutMissingAllowedModels(params: { provider: LlmProviderSettings }): LlmProviderSettings {
    const { provider } = params
    if (provider.kind !== LlmProviderKind.LOCAL) {
      return provider
    }
    const allowedModels = provider.allowedModels.filter((modelId) => {
      return this._dal.isModelInstalled({ modelId })
    })
    if (allowedModels.length === provider.allowedModels.length) {
      return provider
    }

    return { ...provider, allowedModels }
  }

  protected async _writeDownload(params: {
    download: HuggingFaceFileDownload
    job: LocalDownloadJob
    partFilePath: string
  }): Promise<void> {
    const { download, job, partFilePath } = params
    if (download.body === null) {
      throw new Error(`Hugging Face returned no content for "${job.weightPath}".`)
    }
    await this._prepareAppend({ partFilePath, statusCode: download.statusCode })
    this._startStallCheck()
    try {
      await pipeline(
        Readable.fromWeb(download.body),
        this._createProgressStream({ modelId: job.modelId }),
        this._dal.createAppendStream({ filePath: partFilePath }),
        { signal: job.abortController.signal },
      )
    } finally {
      this._clearStallCheck()
    }
    this._emitActiveJobProgress({ state: 'downloading' })
  }
}

export const localModelServiceSingleton = singletonPattern(() => new LocalModelService())

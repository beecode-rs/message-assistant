import { singletonPattern } from '@beecode/msh-util/singleton/pattern'
import { EventEmitter } from 'node:events'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import { macNativeEngineServiceSingleton } from '#src/main/business/service/mac-native-engine-service'
import { MacNativeEngineStoppedError } from '#src/main/business/service/mac-native-engine-stopped-error'
import {
  MacNativeModelDal,
  type MacNativeModelManifest,
  type MacNativeStagingMarker,
} from '#src/main/dal/mac-native-model-dal'
import { settingsDalSingleton } from '#src/main/dal/settings-dal'
import {
  type HuggingFaceFileDownload,
  HuggingFaceHub,
  type HuggingFaceRepoInfo,
} from '#src/main/lib/hugging-face/hugging-face-hub'
import { HuggingFacePublicRepositoryNotFoundError } from '#src/main/lib/hugging-face/hugging-face-public-repository-not-found-error'
import { constant } from '#src/main/util/constants'
import { logger } from '#src/main/util/logger'
import { MacNativePlatformUtil } from '#src/main/util/mac-native-platform-util'
import { HuggingFaceRepoUtil } from '#src/shared/llm/hugging-face-repo-util'
import { MAC_NATIVE_MODEL_CATALOG } from '#src/shared/llm/mac-native-model-catalog'
import {
  LlmProviderKind,
  type LlmProviderSettings,
  type MacNativeModel,
  type MacNativeModelDownloadOption,
  type MacNativeModelDownloadProgress,
  type MacNativeModelDownloadState,
  type MacNativeModelRepo,
} from '#src/shared/types'

type MacNativeDownloadJob = {
  abortController: AbortController
  isCancelRequested: boolean
  modelId: string
  receivedBytes: number
  repoId: string
  stallError: Error | null
  totalBytes: number
  weightPath: string
}

type MacNativeResumePlan = { expectedSizeBytes: number; isFinished: boolean; startByte: number }

type MacNativeStagingFilePaths = { filePath: string; partFilePath: string; stagingPath: string }

export class MacNativeModelService {
  readonly events: EventEmitter

  protected _activeJob: MacNativeDownloadJob | null = null

  protected readonly _dal = new MacNativeModelDal()

  protected readonly _hub = new HuggingFaceHub()

  protected _idleTimer: NodeJS.Timeout | null = null

  protected _lastProgressEmittedAt = 0

  protected readonly _platformUtil = new MacNativePlatformUtil()

  protected _queuedJobs: MacNativeDownloadJob[] = []

  protected readonly _repoUtil = new HuggingFaceRepoUtil()

  constructor() {
    this.events = new EventEmitter()
    this.events.setMaxListeners(50)
  }

  cancelDownload(params: { modelId: string }): Promise<boolean> {
    const { modelId } = params
    const isQueued = this._queuedJobs.some((job) => {
      return job.modelId === modelId
    })
    if (isQueued) {
      this._dequeueJob({ modelId })
      this._emitDownloadChange({ errorMessage: null, modelId, receivedBytes: 0, state: 'cancelled', totalBytes: 0 })

      return Promise.resolve(true)
    }
    const activeJob = this._activeJob
    if (activeJob?.modelId !== modelId) {
      return Promise.resolve(false)
    }
    this._activeJob = { ...activeJob, isCancelRequested: true }
    activeJob.abortController.abort()

    return Promise.resolve(true)
  }

  download(params: { modelId: string; repoId: string; weightPath: string }): Promise<boolean> {
    const { modelId, repoId, weightPath } = params
    this._assertDownloadIsAllowed({ modelId })
    this._queuedJobs = [...this._queuedJobs, this._createJob({ modelId, repoId, weightPath })]
    this._emitDownloadChange({ errorMessage: null, modelId, receivedBytes: 0, state: 'queued', totalBytes: 0 })
    void this._runNextJob()

    return Promise.resolve(true)
  }

  async inspectRepo(params: { input: string }): Promise<MacNativeModelRepo> {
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

  async listModels(): Promise<MacNativeModel[]> {
    const modelIds = this._dal.listModelIds()

    return await Promise.all(
      modelIds.map((modelId) => {
        return this._toModel({ modelId })
      }),
    )
  }

  async pruneAndListModels(): Promise<MacNativeModel[]> {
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
    const isInUse = macNativeEngineServiceSingleton().isModelInUse({ modelId })
    if (isInUse) {
      await macNativeEngineServiceSingleton().stop()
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

  protected _abortStalledJob(params: { modelId: string }): void {
    const { modelId } = params
    this._idleTimer = null
    const job = this._activeJob
    if (job?.modelId !== modelId) {
      return
    }
    const idleSeconds = Math.round(constant().macNativeLlm.downloadIdleTimeoutMs / 1000)
    const stallError = new Error(
      `The download stopped because no data arrived for ${String(idleSeconds)} seconds. Try again to resume it.`,
    )
    this._activeJob = { ...job, stallError }
    job.abortController.abort(stallError)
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
    if (job !== undefined) {
      throw new Error(`"${modelId}" is already queued or downloading.`)
    }
  }

  protected _assertJobIsNotCancelled(params: { modelId: string }): void {
    const { modelId } = params
    const job = this._activeJob
    if (job === null) {
      return
    }
    if (job.isCancelRequested) {
      throw new Error(`The download of "${modelId}" was cancelled.`)
    }
  }

  protected _armIdleTimer(params: { modelId: string }): void {
    const { modelId } = params
    this._clearIdleTimer()
    this._idleTimer = setTimeout(() => {
      this._abortStalledJob({ modelId })
    }, constant().macNativeLlm.downloadIdleTimeoutMs)
    this._idleTimer.unref()
  }

  protected _clearIdleTimer(): void {
    if (this._idleTimer !== null) {
      clearTimeout(this._idleTimer)
      this._idleTimer = null
    }
  }

  protected _createJob(params: { modelId: string; repoId: string; weightPath: string }): MacNativeDownloadJob {
    const { modelId, repoId, weightPath } = params

    return {
      abortController: new AbortController(),
      isCancelRequested: false,
      modelId,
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

  protected async _downloadJobModel(params: { job: MacNativeDownloadJob }): Promise<void> {
    const { job } = params
    const repoInfo = await this._hub.fetchRepoInfo({ repoId: job.repoId })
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
    this._assertJobIsNotCancelled({ modelId: job.modelId })
    await this._dal.writeStagingManifest({
      manifest: { isVerified: false, repoId: job.repoId, weightPath: job.weightPath },
      modelId: job.modelId,
    })
    await this._dal.removeFileIfExists({ filePath: this._dal.resolveStagingMarkerPath({ modelId: job.modelId }) })
    await this._dal.moveStagingToModel({ modelId: job.modelId })
  }

  protected _emitActiveJobProgress(params: { errorMessage?: string; state: MacNativeModelDownloadState }): void {
    const { errorMessage, state } = params
    const job = this._activeJob
    if (job === null) {
      return
    }
    this._lastProgressEmittedAt = Date.now()
    this.events.emit('downloadChange', {
      errorMessage: errorMessage ?? null,
      modelId: job.modelId,
      receivedBytes: job.receivedBytes,
      state,
      totalBytes: job.totalBytes,
    })
  }

  protected _emitDownloadChange(progress: MacNativeModelDownloadProgress): void {
    this.events.emit('downloadChange', progress)
  }

  protected _errorMessage(error: unknown): string {
    if (error instanceof Error) {
      return error.message
    }

    return String(error)
  }

  protected _findJob(params: { modelId: string }): MacNativeDownloadJob | undefined {
    const { modelId } = params
    const activeJob = this._activeJob
    if (activeJob?.modelId === modelId) {
      return activeJob
    }

    return this._queuedJobs.find((job) => {
      return job.modelId === modelId
    })
  }

  protected async _handleJobFailure(params: { error: unknown; modelId: string }): Promise<void> {
    const { error, modelId } = params
    const job = this._activeJob
    const isCancelRequested = job?.isCancelRequested ?? false
    if (isCancelRequested) {
      await this._dal.removeDir({ dirPath: this._dal.resolveModelPath({ modelId }) })
      await this._dal.removeStagingDir({ modelId })
      this._emitActiveJobProgress({ state: 'cancelled' })

      return
    }
    if (error instanceof HuggingFacePublicRepositoryNotFoundError) {
      await this._dal.removeStagingDir({ modelId })
    }
    const failure = job?.stallError ?? error
    this._emitActiveJobProgress({ errorMessage: this._errorMessage(failure), state: 'error' })
  }

  protected async _installJobModel(params: { job: MacNativeDownloadJob }): Promise<void> {
    const { job } = params
    const isUnverified = this._dal.isModelUnverified({ modelId: job.modelId })
    if (isUnverified) {
      await this._setProgressToInstalledSize({ modelId: job.modelId })
    } else {
      this._emitActiveJobProgress({ state: 'downloading' })
      await this._downloadJobModel({ job })
    }
    await this._verifyInstalledModel({ modelId: job.modelId })
  }

  protected _isListedWeightPath(params: { filePath: string | null; weightPath: string }): boolean {
    const { filePath, weightPath } = params
    const isWeightPath = this._repoUtil.listGgufWeightPaths({ paths: [weightPath] }).length === 1
    if (!isWeightPath) {
      return false
    }

    return filePath === null || filePath === weightPath
  }

  protected _isOptionDownloadable(params: { option: MacNativeModelDownloadOption }): boolean {
    const { option } = params
    if (!this._dal.isValidModelId({ modelId: option.modelId })) {
      return false
    }

    return !this._dal.isModelInstalled({ modelId: option.modelId })
  }

  protected async _isStagingPinnedTo(params: { marker: MacNativeStagingMarker; modelId: string }): Promise<boolean> {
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
  }): MacNativeModelDownloadOption[] {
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

  protected async _pinStagingToMarker(params: { marker: MacNativeStagingMarker; modelId: string }): Promise<void> {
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
    marker: MacNativeStagingMarker
    modelId: string
    weightPath: string
  }): Promise<MacNativeResumePlan> {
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
    this._armIdleTimer({ modelId })
    this._activeJob = { ...job, receivedBytes: job.receivedBytes + byteLength }
    const elapsedMs = Date.now() - this._lastProgressEmittedAt
    if (elapsedMs >= constant().macNativeLlm.downloadProgressIntervalMs) {
      this._emitActiveJobProgress({ state: 'downloading' })
    }
  }

  protected async _readManifestIfExists(params: { modelId: string }): Promise<MacNativeModelManifest | undefined> {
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

  protected _resolveModelTitle(params: { manifest: MacNativeModelManifest | undefined; modelId: string }): string {
    const { manifest, modelId } = params
    const catalogModel = MAC_NATIVE_MODEL_CATALOG.find((candidate) => {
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

  protected _resolveNoOptionError(params: { repoId: string; repoOptions: MacNativeModelDownloadOption[] }): Error {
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
  }): Promise<MacNativeResumePlan> {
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

  protected _resolveStagingFilePaths(params: { modelId: string; weightPath: string }): MacNativeStagingFilePaths {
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
  }): Promise<MacNativeResumePlan> {
    const { expectedSizeBytes, filePath, fileSizeBytes, partFilePath } = params
    if (fileSizeBytes === expectedSizeBytes) {
      return { expectedSizeBytes, isFinished: true, startByte: expectedSizeBytes }
    }
    await this._dal.removeFileIfExists({ filePath })
    await this._dal.removeFileIfExists({ filePath: partFilePath })

    return { expectedSizeBytes, isFinished: false, startByte: 0 }
  }

  protected async _runJob(params: { job: MacNativeDownloadJob }): Promise<void> {
    const { job } = params
    this._activeJob = job
    try {
      await this._installJobModel({ job })
    } catch (error) {
      await this._handleJobFailure({ error, modelId: job.modelId })
    } finally {
      this._clearIdleTimer()
      this._activeJob = null
    }
  }

  protected async _runNextJob(): Promise<void> {
    const job = this._queuedJobs.at(0)
    if (job === undefined || this._activeJob !== null) {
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
    this._activeJob = { ...job, receivedBytes, totalBytes: totalBytes ?? job.totalBytes }
  }

  protected async _setProgressToInstalledSize(params: { modelId: string }): Promise<void> {
    const { modelId } = params
    const sizeBytes = await this._dal.listFileSizeBytes({ dirPath: this._dal.resolveModelPath({ modelId }) })

    this._setActiveJobProgress({ receivedBytes: sizeBytes, totalBytes: sizeBytes })
  }

  protected async _toModel(params: { modelId: string }): Promise<MacNativeModel> {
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
    job: MacNativeDownloadJob
    repoInfo: HuggingFaceRepoInfo
    resumePlan: MacNativeResumePlan
  }): Promise<void> {
    const { job, repoInfo, resumePlan } = params
    const { modelId, weightPath } = job
    const { filePath, partFilePath } = this._resolveStagingFilePaths({ modelId, weightPath })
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

  protected async _verifyInstalledModel(params: { modelId: string }): Promise<void> {
    const { modelId } = params
    this._emitActiveJobProgress({ state: 'verifying' })
    try {
      await macNativeEngineServiceSingleton().verifyModel({ modelId })
    } catch (error) {
      if (error instanceof MacNativeEngineStoppedError) {
        this._emitActiveJobProgress({ state: 'cancelled' })

        return
      }
      await this._dal.removeDir({ dirPath: this._dal.resolveModelPath({ modelId }) })
      throw new Error(`The engine could not load this model: ${this._errorMessage(error)}`)
    }
    await this._dal.markModelVerified({ modelId })
    const models = await this.listModels()
    this._assertJobIsNotCancelled({ modelId })
    this._emitActiveJobProgress({ state: 'done' })
    this.events.emit('modelsChange', models)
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
    if (provider.kind !== LlmProviderKind.MAC_NATIVE) {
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
    job: MacNativeDownloadJob
    partFilePath: string
  }): Promise<void> {
    const { download, job, partFilePath } = params
    if (download.body === null) {
      throw new Error(`Hugging Face returned no content for "${job.weightPath}".`)
    }
    await this._prepareAppend({ partFilePath, statusCode: download.statusCode })
    this._armIdleTimer({ modelId: job.modelId })
    try {
      await pipeline(
        Readable.fromWeb(download.body),
        this._createProgressStream({ modelId: job.modelId }),
        this._dal.createAppendStream({ filePath: partFilePath }),
        { signal: job.abortController.signal },
      )
    } finally {
      this._clearIdleTimer()
    }
    this._emitActiveJobProgress({ state: 'downloading' })
  }
}

export const macNativeModelServiceSingleton = singletonPattern(() => new MacNativeModelService())

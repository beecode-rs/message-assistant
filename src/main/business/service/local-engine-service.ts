import { singletonPattern } from '@beecode/msh-util/singleton/pattern'
import { EventEmitter } from 'node:events'

import { LocalEngineStoppedError } from '#src/main/business/service/local-engine-stopped-error'
import { LocalModelDal } from '#src/main/dal/local-model-dal'
import { LlamaCppPortUtil } from '#src/main/lib/llama-cpp/llama-cpp-port-util'
import { LlamaCppServer } from '#src/main/lib/llama-cpp/llama-cpp-server'
import { LlmHttp } from '#src/main/lib/llm/llm-http'
import { constant } from '#src/main/util/constants'
import { logger } from '#src/main/util/logger'
import { CONTEXT_TOKENS_DEFAULT } from '#src/shared/llm/llm-defaults'
import type { LocalEngineStatus } from '#src/shared/types'

interface LlamaCppChatCompletionResponse {
  choices: { finish_reason?: string; message: { content: string | null } }[]
}

type LocalEngineSession = {
  contextTokens: number
  isThinkingEnabled: boolean
  modelId: string
  server: LlamaCppServer
}

export class LocalEngineService {
  readonly events: EventEmitter

  protected _activeRequestCount = 0

  protected _appliedStopGeneration = 0

  protected readonly _dal = new LocalModelDal()

  protected _idleStartedAt = 0

  protected _idleUnloadSeconds = 0

  protected _idleUnloadTimer: NodeJS.Timeout | null = null

  protected _inFlightRequestCount = 0

  protected _isOnBattery = false

  protected _loadedModelId: string | null = null

  protected _lockTail: Promise<void> = Promise.resolve()

  protected _noInFlightRequestWaiters: (() => void)[] = []

  protected readonly _portUtil = new LlamaCppPortUtil()

  protected _session: LocalEngineSession | null = null

  protected _stopGeneration = 0

  protected _verificationCount = 0

  protected readonly _http = new LlmHttp()

  constructor() {
    this.events = new EventEmitter()
    this.events.setMaxListeners(50)
  }

  async complete(params: {
    contextTokens: number
    idleUnloadSeconds: number
    isThinkingEnabled: boolean
    modelId: string
    signal: AbortSignal
    system: string
    timeoutMs: number
    user: string
  }): Promise<string> {
    const { contextTokens, idleUnloadSeconds, isThinkingEnabled, modelId, signal, system, timeoutMs, user } = params
    this._assertModelIsOnDisk({ modelId })
    this._beginRequest()
    try {
      return await this._requestWithModel({
        contextTokens,
        isThinkingEnabled,
        modelId,
        signal,
        system,
        timeoutMs,
        user,
      })
    } finally {
      this._endRequest({ idleUnloadSeconds })
    }
  }

  getStatus(): LocalEngineStatus {
    return { isActive: this._loadedModelId !== null, modelId: this._loadedModelId }
  }

  isModelLoaded(params: { modelId: string }): boolean {
    const { modelId } = params

    return this._loadedModelId === modelId
  }

  isModelInUse(params: { modelId: string }): boolean {
    const { modelId } = params

    return this._session?.modelId === modelId
  }

  setOnBattery(params: { isOnBattery: boolean }): void {
    const { isOnBattery } = params
    if (this._isOnBattery === isOnBattery) {
      return
    }
    this._isOnBattery = isOnBattery
    if (this._idleUnloadTimer === null) {
      return
    }
    this._clearIdleUnloadTimer()
    this._armIdleUnloadTimer()
  }

  async stopIfIdle(): Promise<void> {
    if (this._hasPendingWork() || this._session === null) {
      return
    }
    await this.stop()
  }

  async stop(): Promise<void> {
    this._clearIdleUnloadTimer()
    const stopGeneration = this._stopGeneration + 1
    this._stopGeneration = stopGeneration
    await this._withLock({ operation: () => this._applyStop({ stopGeneration }) })
  }

  async verifyModel(params: { modelId: string }): Promise<void> {
    const { modelId } = params
    this._assertModelIsOnDisk({ modelId })
    this._beginVerification()
    try {
      await this._verifyWhenNoRequestIsInFlight({ modelId })
    } finally {
      this._verificationCount -= 1
    }
  }

  protected _abortError(params: { signal: AbortSignal }): Error {
    const { signal } = params
    if (signal.reason instanceof Error) {
      return signal.reason
    }

    return new Error('The request was cancelled.')
  }

  protected async _applyStop(params: { stopGeneration: number }): Promise<void> {
    const { stopGeneration } = params
    this._appliedStopGeneration = stopGeneration
    await this._stopServer()
  }

  protected _armIdleUnloadTimer(): void {
    const idleMs = Date.now() - this._idleStartedAt
    const delayMs = Math.max(this._resolveIdleUnloadSeconds() * 1000 - idleMs, 0)
    this._idleUnloadTimer = setTimeout(() => {
      this._idleUnloadTimer = null
      void this.stop()
    }, delayMs)
    this._idleUnloadTimer.unref()
  }

  protected _assertAnswerIsComplete(params: { finishReason: string | undefined }): void {
    const { finishReason } = params

    switch (finishReason) {
      case 'stop': {
        return
      }
      case 'length': {
        throw new Error('The model response was cut short (token limit). Try checking a shorter selection.')
      }
      default: {
        throw new Error(
          `The model stopped before completing its answer (reason: ${String(finishReason)}). Try again or pick another model.`,
        )
      }
    }
  }

  protected _assertModelIsOnDisk(params: { modelId: string }): void {
    const { modelId } = params
    if (!this._dal.hasModel({ modelId })) {
      throw new Error(
        `Local model "${modelId}" is not on this computer. Download it again under Settings → General → Providers.`,
      )
    }
  }

  protected async _beginInFlightRequest(params: {
    contextTokens: number
    isThinkingEnabled: boolean
    modelId: string
    signal: AbortSignal
  }): Promise<LocalEngineSession | null> {
    const { contextTokens, isThinkingEnabled, modelId, signal } = params
    if (signal.aborted) {
      throw this._abortError({ signal })
    }
    if (this._isEngineRestartBlocked({ contextTokens, isThinkingEnabled, modelId })) {
      return null
    }
    const isLoadCancelled = (): boolean => {
      return this._isStopPending()
    }
    const session = await this._ensureServerIsLoaded({
      contextTokens,
      isLoadCancelled,
      isThinkingEnabled,
      modelId,
    })
    this._inFlightRequestCount += 1

    return session
  }

  protected _beginRequest(): void {
    this._clearIdleUnloadTimer()
    this._activeRequestCount += 1
  }

  protected _beginVerification(): void {
    this._verificationCount += 1
    this._clearIdleUnloadTimer()
  }

  protected _clearIdleUnloadTimer(): void {
    if (this._idleUnloadTimer !== null) {
      clearTimeout(this._idleUnloadTimer)
      this._idleUnloadTimer = null
    }
  }

  protected _clearSession(): void {
    this._session = null
    this._setLoadedModel({ modelId: null })
  }

  protected _createServer(): LlamaCppServer {
    return new LlamaCppServer({
      onUnexpectedExit: (exitCode) => {
        this._handleUnexpectedExit({ exitCode })
      },
    })
  }

  protected _endInFlightRequest(): void {
    this._inFlightRequestCount -= 1
    if (this._inFlightRequestCount > 0) {
      return
    }
    const waiters = this._noInFlightRequestWaiters
    this._noInFlightRequestWaiters = []
    waiters.forEach((waiter) => {
      waiter()
    })
  }

  protected _endRequest(params: { idleUnloadSeconds: number }): void {
    const { idleUnloadSeconds } = params
    this._activeRequestCount -= 1
    if (this._hasPendingWork() || this._session === null) {
      return
    }
    this._idleStartedAt = Date.now()
    this._idleUnloadSeconds = idleUnloadSeconds
    this._armIdleUnloadTimer()
  }

  protected async _ensureServerIsLoaded(params: {
    contextTokens: number
    isLoadCancelled?: () => boolean
    isThinkingEnabled: boolean
    modelId: string
  }): Promise<LocalEngineSession> {
    const { contextTokens, isLoadCancelled, isThinkingEnabled, modelId } = params
    const session = this._session
    if (session !== null && this._isSessionMatching({ contextTokens, isThinkingEnabled, modelId, session })) {
      return session
    }

    return await this._loadModel({ contextTokens, isLoadCancelled, isThinkingEnabled, modelId })
  }

  protected _handleUnexpectedExit(params: { exitCode: number | null }): void {
    const { exitCode } = params
    logger().warn(`The local LLM engine stopped unexpectedly (exit code ${String(exitCode)}).`)
    this._clearSession()
  }

  protected _hasPendingWork(): boolean {
    return this._activeRequestCount > 0 || this._verificationCount > 0
  }

  protected _hasRequestTimedOut(params: { signal: AbortSignal; startedAt: number; timeoutMs: number }): boolean {
    const { signal, startedAt, timeoutMs } = params
    if (signal.aborted) {
      return false
    }

    return Date.now() - startedAt >= timeoutMs
  }

  protected _isEngineRestartBlocked(params: {
    contextTokens: number
    isThinkingEnabled: boolean
    modelId: string
  }): boolean {
    const { contextTokens, isThinkingEnabled, modelId } = params
    const session = this._session

    return (
      session !== null &&
      !this._isSessionMatching({ contextTokens, isThinkingEnabled, modelId, session }) &&
      this._inFlightRequestCount > 0
    )
  }

  protected _isSessionMatching(params: {
    contextTokens: number
    isThinkingEnabled: boolean
    modelId: string
    session: LocalEngineSession
  }): boolean {
    const { contextTokens, isThinkingEnabled, modelId, session } = params

    return (
      session.modelId === modelId &&
      session.isThinkingEnabled === isThinkingEnabled &&
      session.contextTokens === contextTokens
    )
  }

  protected _isThinkingOfLoadedModel(params: { modelId: string }): boolean {
    const { modelId } = params
    const session = this._session

    return session !== null && session.modelId === modelId && session.isThinkingEnabled
  }

  protected _contextTokensOfLoadedModel(params: { modelId: string }): number {
    const { modelId } = params
    const session = this._session
    if (session?.modelId !== modelId) {
      return CONTEXT_TOKENS_DEFAULT
    }

    return session.contextTokens
  }

  protected _isStopPending(): boolean {
    return this._appliedStopGeneration !== this._stopGeneration
  }

  protected async _loadModel(params: {
    contextTokens: number
    isLoadCancelled?: () => boolean
    isThinkingEnabled: boolean
    modelId: string
  }): Promise<LocalEngineSession> {
    const { contextTokens, isLoadCancelled, isThinkingEnabled, modelId } = params
    await this._stopServer()
    const session: LocalEngineSession = { contextTokens, isThinkingEnabled, modelId, server: this._createServer() }
    this._session = session
    try {
      await this._startServer({ contextTokens, isLoadCancelled, isThinkingEnabled, modelId, server: session.server })
    } catch (error) {
      await this._stopServer()

      throw error
    }
    if (this._session === session) {
      this._setLoadedModel({ modelId })
    }

    return session
  }

  protected async _postCompletion(params: {
    session: LocalEngineSession
    signal: AbortSignal
    system: string
    timeoutMs: number
    user: string
  }): Promise<LlamaCppChatCompletionResponse> {
    const { session, signal, system, timeoutMs, user } = params
    const startedAt = Date.now()
    try {
      return await this._http.postJson<LlamaCppChatCompletionResponse>({
        body: {
          messages: [
            { content: system, role: 'system' },
            { content: user, role: 'user' },
          ],
          stream: false,
          temperature: constant().localLlm.requestTemperature,
        },
        headers: session.server.getAuthHeaders(),
        serviceLabel: this._serviceLabel({ session }),
        signal,
        timeoutMs,
        unreachableMessage: this._unreachableMessage({ session }),
        url: `${session.server.getBaseUrl()}/v1/chat/completions`,
      })
    } catch (error) {
      await this._stopUnusedServerAfterTimeout({ session, signal, startedAt, timeoutMs })

      throw error
    }
  }

  protected _raceWithAbort(params: { promise: Promise<void>; signal: AbortSignal }): Promise<void> {
    const { promise, signal } = params
    if (signal.aborted) {
      return Promise.reject(this._abortError({ signal }))
    }

    return new Promise<void>((resolve, reject) => {
      const removeAbortListener = (): void => {
        signal.removeEventListener('abort', onAbort)
      }
      const onAbort = (): void => {
        removeAbortListener()
        reject(this._abortError({ signal }))
      }
      signal.addEventListener('abort', onAbort)
      void promise.then(
        () => {
          removeAbortListener()
          resolve()
        },
        (error: unknown) => {
          removeAbortListener()
          reject(this._toError({ error }))
        },
      )
    })
  }

  protected async _requestInFlight(params: {
    session: LocalEngineSession
    signal: AbortSignal
    system: string
    timeoutMs: number
    user: string
  }): Promise<string> {
    const { session, signal, system, timeoutMs, user } = params
    try {
      const response = await this._postCompletion({ session, signal, system, timeoutMs, user })

      return this._resolveAnswer({ response })
    } finally {
      this._endInFlightRequest()
    }
  }

  protected async _requestWithModel(params: {
    contextTokens: number
    isThinkingEnabled: boolean
    modelId: string
    signal: AbortSignal
    system: string
    timeoutMs: number
    user: string
  }): Promise<string> {
    const { contextTokens, isThinkingEnabled, modelId, signal, system, timeoutMs, user } = params
    await this._waitForEngineTurn({ contextTokens, isThinkingEnabled, modelId, signal })
    const session = await this._withLock({
      operation: () => this._beginInFlightRequest({ contextTokens, isThinkingEnabled, modelId, signal }),
    })
    if (session === null) {
      return await this._requestWithModel({
        contextTokens,
        isThinkingEnabled,
        modelId,
        signal,
        system,
        timeoutMs,
        user,
      })
    }

    return await this._requestInFlight({ session, signal, system, timeoutMs, user })
  }

  protected _resolveIdleUnloadSeconds(): number {
    if (!this._isOnBattery) {
      return this._idleUnloadSeconds
    }

    return Math.min(this._idleUnloadSeconds, constant().localLlm.idleUnloadOnBatteryMaxSeconds)
  }

  protected _resolveAnswer(params: { response: LlamaCppChatCompletionResponse }): string {
    const { response } = params
    const choice = response.choices.at(0)
    if (choice === undefined) {
      throw new Error('The local model returned no answer.')
    }
    this._assertAnswerIsComplete({ finishReason: choice.finish_reason })

    return choice.message.content ?? ''
  }

  protected _serviceLabel(params: { session: LocalEngineSession }): string {
    const { session } = params

    return `Local model "${session.modelId}" at ${session.server.getBaseUrl()}`
  }

  protected _setLoadedModel(params: { modelId: string | null }): void {
    const { modelId } = params
    if (this._loadedModelId === modelId) {
      return
    }
    this._loadedModelId = modelId
    this.events.emit('status', { isActive: modelId !== null, modelId })
  }

  protected async _startServer(params: {
    contextTokens: number
    isLoadCancelled?: () => boolean
    isThinkingEnabled: boolean
    modelId: string
    server: LlamaCppServer
  }): Promise<void> {
    const { contextTokens, isLoadCancelled, isThinkingEnabled, modelId, server } = params
    const modelFilePath = this._dal.resolveModelFilePath({ modelId })
    if (modelFilePath === null) {
      throw new Error(
        `Local model "${modelId}" has no model file (.gguf) on this computer. Download it again under Settings → General → Providers.`,
      )
    }
    const port = await this._portUtil.resolveFreePort()
    await server.start({ contextTokens, isLoadCancelled, isThinkingEnabled, modelFilePath, port })
  }

  protected async _stopServer(): Promise<void> {
    const session = this._session
    this._clearSession()
    if (session !== null) {
      await session.server.stop()
    }
  }

  protected async _stopSession(params: { session: LocalEngineSession }): Promise<void> {
    const { session } = params
    if (this._session !== session) {
      return
    }
    await this._stopServer()
  }

  protected async _stopUnusedServerAfterTimeout(params: {
    session: LocalEngineSession
    signal: AbortSignal
    startedAt: number
    timeoutMs: number
  }): Promise<void> {
    const { session, signal, startedAt, timeoutMs } = params
    const isAnotherRequestInFlight = this._inFlightRequestCount > 1
    if (isAnotherRequestInFlight || !this._hasRequestTimedOut({ signal, startedAt, timeoutMs })) {
      return
    }
    await this._withLock({ operation: () => this._stopSession({ session }) })
  }

  protected _toError(params: { error: unknown }): Error {
    const { error } = params
    if (error instanceof Error) {
      return error
    }

    return new Error(String(error))
  }

  protected _unreachableMessage(params: { session: LocalEngineSession }): string {
    const { session } = params

    return `Could not reach the local model "${session.modelId}".`
  }

  protected _verificationError(params: { error: unknown }): Error {
    const { error } = params
    if (this._isStopPending()) {
      return new LocalEngineStoppedError()
    }

    return this._toError({ error })
  }

  protected async _verifyIfNoRequestIsInFlight(params: { modelId: string }): Promise<boolean> {
    const { modelId } = params
    if (this._inFlightRequestCount > 0) {
      return false
    }
    const isLoadCancelled = (): boolean => {
      return this._isStopPending()
    }
    try {
      await this._ensureServerIsLoaded({
        contextTokens: this._contextTokensOfLoadedModel({ modelId }),
        isLoadCancelled,
        isThinkingEnabled: this._isThinkingOfLoadedModel({ modelId }),
        modelId,
      })
    } catch (error) {
      throw this._verificationError({ error })
    } finally {
      await this._stopServer()
    }

    return true
  }

  protected async _verifyWhenNoRequestIsInFlight(params: { modelId: string }): Promise<void> {
    const { modelId } = params
    await this._waitForNoInFlightRequest()
    const isVerified = await this._withLock({ operation: () => this._verifyIfNoRequestIsInFlight({ modelId }) })
    if (isVerified) {
      return
    }
    await this._verifyWhenNoRequestIsInFlight({ modelId })
  }

  protected async _waitForEngineTurn(params: {
    contextTokens: number
    isThinkingEnabled: boolean
    modelId: string
    signal: AbortSignal
  }): Promise<void> {
    const { contextTokens, isThinkingEnabled, modelId, signal } = params
    if (signal.aborted) {
      throw this._abortError({ signal })
    }
    if (!this._isEngineRestartBlocked({ contextTokens, isThinkingEnabled, modelId })) {
      return
    }
    await this._raceWithAbort({ promise: this._waitForNoInFlightRequest(), signal })
    await this._waitForEngineTurn({ contextTokens, isThinkingEnabled, modelId, signal })
  }

  protected _waitForNoInFlightRequest(): Promise<void> {
    if (this._inFlightRequestCount === 0) {
      return Promise.resolve()
    }

    return new Promise((resolve) => {
      this._noInFlightRequestWaiters = [...this._noInFlightRequestWaiters, resolve]
    })
  }

  protected _withLock<Result>(params: { operation: () => Promise<Result> }): Promise<Result> {
    const { operation } = params
    const result = this._lockTail.then(operation)
    this._lockTail = result.then(
      () => {
        return undefined
      },
      () => {
        return undefined
      },
    )

    return result
  }
}

export const localEngineServiceSingleton = singletonPattern(() => new LocalEngineService())

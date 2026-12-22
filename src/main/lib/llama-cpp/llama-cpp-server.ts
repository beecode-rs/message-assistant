import { LogLevel } from '@beecode/msh-logger'
import { type ChildProcess, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

import { LlamaCppPidFile } from '#src/main/lib/llama-cpp/llama-cpp-pid-file'
import { LlamaCppServerFile } from '#src/main/lib/llama-cpp/llama-cpp-server-file'
import { constant } from '#src/main/util/constants'
import { logger } from '#src/main/util/logger'

type RunningServer = {
  apiKey: string
  childProcess: ChildProcess
  error: Error | null
  exitCode: number | null
  isGone: Promise<void>
  isLoadCancelled: () => boolean
  isStopRequested: boolean
  pid: number | null
  port: number
}

export class LlamaCppServer {
  protected readonly _neverCancelled = (): boolean => {
    return false
  }

  protected readonly _onUnexpectedExit: (exitCode: number | null) => void

  protected _running: RunningServer | null = null

  protected readonly _pidFile = new LlamaCppPidFile()

  protected readonly _serverFile = new LlamaCppServerFile()

  constructor(params: { onUnexpectedExit: (exitCode: number | null) => void }) {
    const { onUnexpectedExit } = params
    this._onUnexpectedExit = onUnexpectedExit
  }

  async start(params: {
    contextTokens: number
    isLoadCancelled?: () => boolean
    isThinkingEnabled: boolean
    modelFilePath: string
    port: number
  }): Promise<void> {
    const { contextTokens, isLoadCancelled, isThinkingEnabled, modelFilePath, port } = params
    const isCancelled = isLoadCancelled ?? this._neverCancelled
    await this.stop()
    this._throwIfCancelled({ isCancelled })
    const running = this._spawn({ contextTokens, isCancelled, isThinkingEnabled, modelFilePath, port })
    try {
      await this._waitUntilReady({ running })
    } catch (error) {
      await this.stop()

      throw error
    }
  }

  async stop(): Promise<void> {
    const running = this._running
    if (running === null) {
      return
    }
    running.isStopRequested = true
    running.childProcess.kill('SIGTERM')
    const hasExitedAfterTerm = await this._hasExitedWithin({ running })
    if (!hasExitedAfterTerm) {
      running.childProcess.kill('SIGKILL')
      const hasExitedAfterKill = await this._hasExitedWithin({ running })
      if (!hasExitedAfterKill) {
        logger().warn('llama-server did not exit after SIGKILL')
      }
    }
    this._forgetProcess({ childProcess: running.childProcess })
  }

  isActive(): boolean {
    return this._running !== null
  }

  getAuthHeaders(): Headers {
    const running = this._running
    if (running === null) {
      throw new Error('llama-server is not running.')
    }

    return new Headers({ authorization: `Bearer ${running.apiKey}` })
  }

  getBaseUrl(): string {
    const running = this._running
    if (running === null) {
      throw new Error('llama-server is not running.')
    }

    return this._baseUrl({ port: running.port })
  }

  protected _assertIsStillLoading(params: { running: RunningServer }): void {
    const { running } = params
    if (running.error !== null) {
      throw running.error
    }
    if (this._running !== running) {
      throw new Error(
        `llama-server stopped with exit code ${String(running.exitCode)} before the model finished loading.`,
      )
    }
  }

  protected _baseUrl(params: { port: number }): string {
    const { port } = params

    return `http://${constant().localLlm.host}:${String(port)}`
  }

  protected _endError(params: { error: Error | null; hasNeverStarted: boolean }): Error | null {
    const { error, hasNeverStarted } = params
    if (hasNeverStarted && error !== null) {
      return this._spawnFailureError({ error })
    }

    return error
  }

  protected _forgetPid(params: { running: RunningServer }): void {
    const { running } = params
    if (running.pid !== null) {
      this._pidFile.forget({ pid: running.pid })
    }
  }

  protected _forgetProcess(params: { childProcess: ChildProcess }): void {
    const { childProcess } = params
    if (this._running?.childProcess === childProcess) {
      this._running = null
    }
  }

  protected _forwardOutput(params: { apiKey: string; childProcess: ChildProcess }): void {
    const { apiKey, childProcess } = params
    childProcess.stdout?.on('data', this._logChunk({ apiKey, streamName: 'stdout' }))
    childProcess.stderr?.on('data', this._logChunk({ apiKey, streamName: 'stderr' }))
  }

  protected _hasExitedWithin(params: { running: RunningServer }): Promise<boolean> {
    const { running } = params

    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        resolve(false)
      }, constant().localLlm.engineStopTimeoutMs)
      void running.isGone.then(() => {
        clearTimeout(timeout)
        resolve(true)
      })
    })
  }

  protected async _hasOkHealthStatus(params: { port: number }): Promise<boolean> {
    const { port } = params
    try {
      const response = await fetch(`${this._baseUrl({ port })}/health`, {
        signal: AbortSignal.timeout(constant().localLlm.healthRequestTimeoutMs),
      })

      return response.status === 200
    } catch {
      return false
    }
  }

  protected _isDebugLogEnabled(): boolean {
    const debugLogLevels: LogLevel[] = [LogLevel.DEBUG, LogLevel.TRACE]

    return debugLogLevels.includes(constant().logger.defaultLogLevel)
  }

  protected _logChunk(params: { apiKey: string; streamName: string }): (chunk: Buffer) => void {
    const { apiKey, streamName } = params

    return (chunk: Buffer) => {
      if (!this._isDebugLogEnabled()) {
        return
      }
      const text = this._redact({ apiKey, text: chunk.toString('utf8') })
      logger().debug(`llama-server ${streamName}: ${text.trimEnd()}`)
    }
  }

  protected async _pollHealth(params: { deadlineAt: number; running: RunningServer }): Promise<void> {
    const { deadlineAt, running } = params
    this._assertIsStillLoading({ running })
    this._throwIfCancelled({ isCancelled: running.isLoadCancelled })
    if (Date.now() >= deadlineAt) {
      const readyTimeoutSeconds = Math.round(constant().localLlm.engineReadyTimeoutMs / 1000)

      throw new Error(`The local model did not finish loading within ${String(readyTimeoutSeconds)} seconds.`)
    }
    if (await this._hasOkHealthStatus({ port: running.port })) {
      return
    }
    await delay(constant().localLlm.healthPollIntervalMs)

    return this._pollHealth({ deadlineAt, running })
  }

  protected _recordEnd(params: { childProcess: ChildProcess; error: Error | null; exitCode: number | null }): void {
    const { childProcess, error, exitCode } = params
    const running = this._running
    if (running?.childProcess !== childProcess) {
      return
    }
    const hasNeverStarted = running.pid === null
    running.error = this._endError({ error, hasNeverStarted })
    running.exitCode = exitCode
    this._running = null
    this._forgetPid({ running })
    if (running.isStopRequested || hasNeverStarted) {
      return
    }
    this._onUnexpectedExit(exitCode)
  }

  protected _redact(params: { apiKey: string; text: string }): string {
    const { apiKey, text } = params

    return text.replaceAll(apiKey, '[redacted]')
  }

  protected _resolveReasoningBudget(params: { isThinkingEnabled: boolean }): number {
    const { isThinkingEnabled } = params
    const reasoningBudget = constant().localLlm.engineReasoningBudget
    if (isThinkingEnabled) {
      return reasoningBudget.unlimited
    }

    return reasoningBudget.disabled
  }

  protected _serverArgs(params: {
    apiKey: string
    contextTokens: number
    isThinkingEnabled: boolean
    modelFilePath: string
    port: number
  }): string[] {
    const { apiKey, contextTokens, isThinkingEnabled, modelFilePath, port } = params

    return [
      '--model',
      modelFilePath,
      '--host',
      constant().localLlm.host,
      '--port',
      String(port),
      '--ctx-size',
      String(contextTokens),
      '--n-gpu-layers',
      '99',
      '--jinja',
      '--reasoning-budget',
      String(this._resolveReasoningBudget({ isThinkingEnabled })),
      '--api-key',
      apiKey,
      '--no-slots',
      '--no-webui',
      '--cors-origins',
      this._baseUrl({ port }),
    ]
  }

  protected _spawn(params: {
    contextTokens: number
    isCancelled: () => boolean
    isThinkingEnabled: boolean
    modelFilePath: string
    port: number
  }): RunningServer {
    const { contextTokens, isCancelled, isThinkingEnabled, modelFilePath, port } = params
    const apiKey = randomBytes(32).toString('hex')
    const childProcess = spawn(
      this._serverFile.resolveInstalledPath(),
      this._serverArgs({ apiKey, contextTokens, isThinkingEnabled, modelFilePath, port }),
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      },
    )
    const pid = childProcess.pid ?? null
    if (pid !== null) {
      this._pidFile.record({ pid })
    }
    const running: RunningServer = {
      apiKey,
      childProcess,
      error: null,
      exitCode: null,
      isGone: this._trackProcess({ childProcess }),
      isLoadCancelled: isCancelled,
      isStopRequested: false,
      pid,
      port,
    }
    this._running = running
    this._forwardOutput({ apiKey, childProcess })

    return running
  }

  protected _spawnFailureError(params: { error: Error }): Error {
    const { error } = params
    const { code } = error as NodeJS.ErrnoException

    return new Error(`The local LLM engine (llama-server) could not be started (${code ?? 'unknown error'}).`)
  }

  protected _throwIfCancelled(params: { isCancelled: () => boolean }): void {
    const { isCancelled } = params
    if (isCancelled()) {
      throw new Error('The local LLM engine was stopped before the model finished loading.')
    }
  }

  protected _trackProcess(params: { childProcess: ChildProcess }): Promise<void> {
    const { childProcess } = params

    return new Promise((resolve) => {
      childProcess.once('error', (error) => {
        this._recordEnd({ childProcess, error, exitCode: null })
        resolve()
      })
      childProcess.once('exit', (exitCode) => {
        this._recordEnd({ childProcess, error: null, exitCode })
        resolve()
      })
    })
  }

  protected async _waitUntilReady(params: { running: RunningServer }): Promise<void> {
    const { running } = params
    await this._pollHealth({
      deadlineAt: Date.now() + constant().localLlm.engineReadyTimeoutMs,
      running,
    })
  }
}

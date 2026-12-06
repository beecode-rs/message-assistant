import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

import { LlamaCppServerFile } from '#src/main/lib/llama-cpp/llama-cpp-server-file'
import { constant } from '#src/main/util/constants'
import { logger } from '#src/main/util/logger'
import { pathUtil } from '#src/main/util/path-util'

type TrackedServer = { pid: number; serverFilePath: string }

export class LlamaCppPidFile {
  protected readonly _serverFile = new LlamaCppServerFile()

  forget(params: { pid: number }): void {
    const { pid } = params
    try {
      this._removeIfTracks({ pid })
    } catch (error) {
      logger().warn('The llama-server pid file could not be removed.', error)
    }
  }

  record(params: { pid: number }): void {
    const { pid } = params
    try {
      const trackedServer: TrackedServer = { pid, serverFilePath: this._serverFile.resolvePath() }
      fs.writeFileSync(this._pidFilePath(), JSON.stringify(trackedServer), 'utf8')
    } catch (error) {
      logger().warn('The llama-server pid file could not be written.', error)
    }
  }

  async terminateStaleServer(): Promise<void> {
    try {
      await this._terminateStaleServer()
    } catch (error) {
      logger().warn('The llama-server process left behind by an earlier run could not be stopped.', error)
    }
  }

  protected _isOwnServerRunning(params: { trackedServer: TrackedServer }): boolean {
    const { trackedServer } = params
    const command = this._listCommand({ pid: trackedServer.pid })

    return command !== null && this._isServerCommand({ command, serverFilePath: trackedServer.serverFilePath })
  }

  protected _isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  }

  protected _isServerCommand(params: { command: string; serverFilePath: string }): boolean {
    const { command, serverFilePath } = params

    return command === serverFilePath || command.startsWith(`${serverFilePath} `)
  }

  protected _isTrackedServer(value: unknown): value is TrackedServer {
    if (!this._isRecord(value) || typeof value.pid !== 'number' || typeof value.serverFilePath !== 'string') {
      return false
    }

    return Number.isInteger(value.pid) && value.pid > 0 && value.serverFilePath !== ''
  }

  protected _listCommand(params: { pid: number }): string | null {
    const { pid } = params
    try {
      return execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).trim()
    } catch {
      return null
    }
  }

  protected _parseJson(params: { text: string }): unknown {
    const { text } = params
    try {
      return JSON.parse(text) as unknown
    } catch {
      return null
    }
  }

  protected _parsePid(params: { rawPid: string }): number | null {
    const { rawPid } = params
    const pid = Number.parseInt(rawPid.trim(), 10)
    if (Number.isInteger(pid) && pid > 0) {
      return pid
    }

    return null
  }

  protected _parseTrackedServer(params: { rawValue: string }): TrackedServer | null {
    const { rawValue } = params
    const trimmedValue = rawValue.trim()
    const legacyPid = this._parsePid({ rawPid: trimmedValue })
    if (legacyPid !== null) {
      return { pid: legacyPid, serverFilePath: this._serverFile.resolvePath() }
    }
    const parsedValue = this._parseJson({ text: trimmedValue })
    if (!this._isTrackedServer(parsedValue)) {
      return null
    }

    return parsedValue
  }

  protected _pidFilePath(): string {
    return pathUtil.userDataFile(constant().localLlm.serverPidFileName)
  }

  protected _readTrackedServer(): TrackedServer | null {
    const pidFilePath = this._pidFilePath()
    if (!fs.existsSync(pidFilePath)) {
      return null
    }

    return this._parseTrackedServer({ rawValue: fs.readFileSync(pidFilePath, 'utf8') })
  }

  protected _removeIfTracks(params: { pid: number }): void {
    const { pid } = params
    if (this._readTrackedServer()?.pid !== pid) {
      return
    }
    fs.rmSync(this._pidFilePath(), { force: true })
  }

  protected _terminate(params: { pid: number; signal: NodeJS.Signals }): void {
    const { pid, signal } = params
    try {
      process.kill(pid, signal)
    } catch {
      return undefined
    }

    return undefined
  }

  protected async _terminateAndWait(params: { trackedServer: TrackedServer }): Promise<boolean> {
    const { trackedServer } = params
    const { staleServerExitTimeoutMs } = constant().localLlm
    logger().warn(`Stopping a llama-server process left behind by an earlier run (pid ${String(trackedServer.pid)}).`)
    this._terminate({ pid: trackedServer.pid, signal: 'SIGTERM' })
    await this._waitForExit({ deadlineAt: Date.now() + staleServerExitTimeoutMs, trackedServer })
    if (!this._isOwnServerRunning({ trackedServer })) {
      return true
    }
    logger().warn(
      `The llama-server process left behind by an earlier run (pid ${String(trackedServer.pid)}) did not stop when asked and is forced to quit.`,
    )
    this._terminate({ pid: trackedServer.pid, signal: 'SIGKILL' })
    await this._waitForExit({ deadlineAt: Date.now() + staleServerExitTimeoutMs, trackedServer })

    return !this._isOwnServerRunning({ trackedServer })
  }

  protected async _terminateStaleServer(): Promise<void> {
    const trackedServer = this._readTrackedServer()
    if (trackedServer !== null && this._isOwnServerRunning({ trackedServer })) {
      const hasExited = await this._terminateAndWait({ trackedServer })
      if (!hasExited) {
        logger().warn(
          `The llama-server process left behind by an earlier run (pid ${String(trackedServer.pid)}) survived being forced to quit and is left alone.`,
        )

        return
      }
    }
    fs.rmSync(this._pidFilePath(), { force: true })
  }

  protected async _waitForExit(params: { deadlineAt: number; trackedServer: TrackedServer }): Promise<void> {
    const { deadlineAt, trackedServer } = params
    if (!this._isOwnServerRunning({ trackedServer }) || Date.now() >= deadlineAt) {
      return
    }
    await delay(constant().localLlm.healthPollIntervalMs)

    return this._waitForExit({ deadlineAt, trackedServer })
  }
}

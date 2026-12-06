import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

import { LlamaCppServerFile } from '#src/main/lib/llama-cpp/llama-cpp-server-file'
import { constant } from '#src/main/util/constants'
import { logger } from '#src/main/util/logger'
import { pathUtil } from '#src/main/util/path-util'

export class LlamaCppPidFile {
  protected readonly _serverFile = new LlamaCppServerFile()

  forget(params: { pid: number }): void {
    const { pid } = params
    try {
      this._removeIfRecords({ pid })
    } catch (error) {
      logger().warn('The llama-server pid file could not be removed.', error)
    }
  }

  record(params: { pid: number }): void {
    const { pid } = params
    try {
      fs.writeFileSync(this._pidFilePath(), String(pid), 'utf8')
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

  protected _isOwnServerRunning(params: { pid: number }): boolean {
    const { pid } = params
    const command = this._listCommand({ pid })

    return command !== null && this._isServerCommand({ command })
  }

  protected _isServerCommand(params: { command: string }): boolean {
    const { command } = params
    const serverFilePath = this._serverFile.resolvePath()

    return command === serverFilePath || command.startsWith(`${serverFilePath} `)
  }

  protected _listCommand(params: { pid: number }): string | null {
    const { pid } = params
    try {
      return execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).trim()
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

  protected _pidFilePath(): string {
    return pathUtil.userDataFile(constant().macNativeLlm.serverPidFileName)
  }

  protected _readServerPid(): number | null {
    const pidFilePath = this._pidFilePath()
    if (!fs.existsSync(pidFilePath)) {
      return null
    }

    return this._parsePid({ rawPid: fs.readFileSync(pidFilePath, 'utf8') })
  }

  protected _removeIfRecords(params: { pid: number }): void {
    const { pid } = params
    if (this._readServerPid() !== pid) {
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

  protected async _terminateAndWait(params: { pid: number }): Promise<boolean> {
    const { pid } = params
    const { staleServerExitTimeoutMs } = constant().macNativeLlm
    logger().warn(`Stopping a llama-server process left behind by an earlier run (pid ${String(pid)}).`)
    this._terminate({ pid, signal: 'SIGTERM' })
    await this._waitForExit({ deadlineAt: Date.now() + staleServerExitTimeoutMs, pid })
    if (!this._isOwnServerRunning({ pid })) {
      return true
    }
    logger().warn(
      `The llama-server process left behind by an earlier run (pid ${String(pid)}) did not stop when asked and is forced to quit.`,
    )
    this._terminate({ pid, signal: 'SIGKILL' })
    await this._waitForExit({ deadlineAt: Date.now() + staleServerExitTimeoutMs, pid })

    return !this._isOwnServerRunning({ pid })
  }

  protected async _terminateStaleServer(): Promise<void> {
    const serverPid = this._readServerPid()
    if (serverPid !== null && this._isOwnServerRunning({ pid: serverPid })) {
      const hasExited = await this._terminateAndWait({ pid: serverPid })
      if (!hasExited) {
        logger().warn(
          `The llama-server process left behind by an earlier run (pid ${String(serverPid)}) survived being forced to quit and is left alone.`,
        )

        return
      }
    }
    fs.rmSync(this._pidFilePath(), { force: true })
  }

  protected async _waitForExit(params: { deadlineAt: number; pid: number }): Promise<void> {
    const { deadlineAt, pid } = params
    if (!this._isOwnServerRunning({ pid }) || Date.now() >= deadlineAt) {
      return
    }
    await delay(constant().macNativeLlm.healthPollIntervalMs)

    return this._waitForExit({ deadlineAt, pid })
  }
}

// Supplements: no llama-cpp-pid-file.contract.yaml exists on purpose. LlamaCppPidFile imports
// `#src/main/util/constants` and `#src/main/util/path-util`, which read `app` from `electron`
// while the module loads, and the contract runner imports its subject through Node's native loader,
// which cannot resolve the extensionless `#src/*` runtime imports. Covered here against the real
// file system in a throwaway user data folder, with `ps`, `process.kill` and the clock mocked so
// that no real process is touched: recording the pid next to the path of the engine executable and
// forgetting it, the pid files of earlier versions that hold a bare pid, and the start-up cleanup
// of an engine left behind by an earlier run (nothing to do without a pid file, garbage and dead
// pids discarded, a process that is not our engine left alone, our engine terminated and waited
// for, also under the folder an AppImage mounted the app in on an earlier run, forced to quit when
// it ignores the request and forgotten once it is gone, an engine that survives even that left
// alone with its pid file kept, and a broken pid file never blocking the caller).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LlamaCppPidFile } from '#src/main/lib/llama-cpp/llama-cpp-pid-file'

const mocks = vi.hoisted(() => {
  return {
    execFileSync: vi.fn(),
    logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
    serverFilePath: '',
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

vi.mock('node:child_process', () => ({
  execFileSync: (...params: unknown[]) => mocks.execFileSync(...params),
}))

// the fake clock does not reach node:timers/promises, so the wait is routed through the faked global timer
vi.mock('node:timers/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:timers/promises')>()

  return {
    ...actual,
    setTimeout: (delayMs: number): Promise<void> => {
      return new Promise<void>((resolve) => {
        setTimeout(resolve, delayMs)
      })
    },
  }
})

vi.mock('#src/main/lib/llama-cpp/llama-cpp-server-file', () => ({
  LlamaCppServerFile: class {
    resolvePath(): string {
      return mocks.serverFilePath
    }
  },
}))

vi.mock('#src/main/util/logger', () => ({
  logger: () => mocks.logger,
}))

const HEALTH_POLL_MS = 250

const SERVER_FILE_PATH = '/opt/message-assistant/llama-cpp/llama-server'

const STALE_SERVER_EXIT_TIMEOUT_MS = 3000

// an AppImage mounts the app under a new folder on every start, so the engine of an earlier run sits here
const EARLIER_APPIMAGE_SERVER_FILE_PATH = '/tmp/.mount_MessageA1b2C3/resources/llama-cpp/llama-server'

// a deb package installs the app under a folder whose name contains a space
const DEB_INSTALL_SERVER_FILE_PATH = '/opt/Message Assistant/resources/llama-cpp/llama-server'

const pidFilePath = (): string => path.join(mocks.userDataPath, 'llama-server.pid')

// what a pid file of an earlier version holds: the pid on its own, which then refers to the engine of this run
const recordPid = (rawPid: string): void => {
  fs.writeFileSync(pidFilePath(), rawPid)
}

const recordTrackedServer = (trackedServer: unknown): void => {
  fs.writeFileSync(pidFilePath(), JSON.stringify(trackedServer), 'utf8')
}

// what `ps -p <pid> -o command=` answers: the command line of the process, or nothing when it is gone
const reportCommand = (getCommand: () => string | null): void => {
  mocks.execFileSync.mockImplementation(() => {
    const command = getCommand()
    if (command === null) {
      throw new Error('ps exited with status 1')
    }

    return `  ${command}  \n`
  })
}

// advances the fake clock step by step until the promise settles, and reports the time that took
const advanceUntilSettled = async (params: {
  maxMs: number
  pending: Promise<unknown>
  stepMs: number
}): Promise<number> => {
  let elapsedMs = 0
  while (elapsedMs < params.maxMs) {
    const isSettled = await Promise.race([
      params.pending.then(
        () => {
          return true
        },
        () => {
          return true
        },
      ),
      vi.advanceTimersByTimeAsync(params.stepMs).then(() => {
        return false
      }),
    ])
    elapsedMs += params.stepMs
    if (isSettled) {
      return elapsedMs
    }
  }
  throw new Error(`The operation did not settle within ${String(params.maxMs)} ms`)
}

describe('LlamaCppPidFile.record', () => {
  beforeEach(() => {
    mocks.userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'message-assistant-llama-cpp-pid-'))
    mocks.serverFilePath = SERVER_FILE_PATH
    reportCommand(() => null)
    vi.spyOn(process, 'kill').mockImplementation(() => true)
    vi.useFakeTimers({ toFake: ['Date', 'clearTimeout', 'setTimeout'] })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    fs.rmSync(mocks.userDataPath, { force: true, recursive: true })
  })

  it('writes the process id of the engine next to the path of its executable, to the pid file in the user data folder', () => {
    new LlamaCppPidFile().record({ pid: 4242 })

    expect(fs.readFileSync(pidFilePath(), 'utf8')).toBe(JSON.stringify({ pid: 4242, serverFilePath: SERVER_FILE_PATH }))
    expect(mocks.logger.warn).not.toHaveBeenCalled()
  })

  it('logs, instead of failing, when the pid file cannot be written', () => {
    fs.mkdirSync(pidFilePath())

    expect(() => new LlamaCppPidFile().record({ pid: 4242 })).not.toThrow()
    expect(mocks.logger.warn).toHaveBeenCalledWith('The llama-server pid file could not be written.', expect.anything())
  })
})

describe('LlamaCppPidFile.forget', () => {
  beforeEach(() => {
    mocks.userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'message-assistant-llama-cpp-pid-'))
    mocks.serverFilePath = SERVER_FILE_PATH
    reportCommand(() => null)
    vi.spyOn(process, 'kill').mockImplementation(() => true)
    vi.useFakeTimers({ toFake: ['Date', 'clearTimeout', 'setTimeout'] })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    fs.rmSync(mocks.userDataPath, { force: true, recursive: true })
  })

  it('removes the pid file when it holds the given process id', () => {
    recordPid('4242')

    new LlamaCppPidFile().forget({ pid: 4242 })

    expect(fs.existsSync(pidFilePath())).toBe(false)
  })

  it('removes the pid file of the engine it recorded with the path of its executable', () => {
    recordTrackedServer({ pid: 4242, serverFilePath: EARLIER_APPIMAGE_SERVER_FILE_PATH })

    new LlamaCppPidFile().forget({ pid: 4242 })

    expect(fs.existsSync(pidFilePath())).toBe(false)
  })

  it('keeps a pid file it cannot make sense of, such as one cut short by a crash, without failing', () => {
    fs.writeFileSync(pidFilePath(), '{"pid":4242,"serverFil')

    expect(() => new LlamaCppPidFile().forget({ pid: 4242 })).not.toThrow()
    expect(fs.readFileSync(pidFilePath(), 'utf8')).toBe('{"pid":4242,"serverFil')
  })

  it('keeps a pid file that holds another process id', () => {
    recordPid('7777')

    new LlamaCppPidFile().forget({ pid: 4242 })

    expect(fs.readFileSync(pidFilePath(), 'utf8')).toBe('7777')
  })

  it('does nothing when there is no pid file', () => {
    expect(() => new LlamaCppPidFile().forget({ pid: 4242 })).not.toThrow()
    expect(fs.existsSync(pidFilePath())).toBe(false)
    expect(mocks.logger.warn).not.toHaveBeenCalled()
  })

  it('logs, instead of failing, when the pid file cannot be read or removed', () => {
    fs.mkdirSync(pidFilePath())

    expect(() => new LlamaCppPidFile().forget({ pid: 4242 })).not.toThrow()
    expect(mocks.logger.warn).toHaveBeenCalledWith('The llama-server pid file could not be removed.', expect.anything())
  })
})

describe('LlamaCppPidFile.terminateStaleServer', () => {
  beforeEach(() => {
    mocks.userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'message-assistant-llama-cpp-pid-'))
    mocks.serverFilePath = SERVER_FILE_PATH
    reportCommand(() => null)
    vi.spyOn(process, 'kill').mockImplementation(() => true)
    vi.useFakeTimers({ toFake: ['Date', 'clearTimeout', 'setTimeout'] })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    fs.rmSync(mocks.userDataPath, { force: true, recursive: true })
  })

  it('does nothing when no pid file exists', async () => {
    await new LlamaCppPidFile().terminateStaleServer()

    expect(mocks.execFileSync).not.toHaveBeenCalled()
    expect(process.kill).not.toHaveBeenCalled()
    expect(mocks.logger.warn).not.toHaveBeenCalled()
  })

  it.each([
    '',
    'abc',
    '0',
    '-5',
    '  ',
    '{',
    '{"pid":4242}',
    '{"pid":"4242","serverFilePath":"/opt/message-assistant/llama-cpp/llama-server"}',
    '{"pid":4242.5,"serverFilePath":"/opt/message-assistant/llama-cpp/llama-server"}',
    '{"pid":0,"serverFilePath":"/opt/message-assistant/llama-cpp/llama-server"}',
    '{"pid":-5,"serverFilePath":"/opt/message-assistant/llama-cpp/llama-server"}',
    '{"pid":4242,"serverFilePath":""}',
  ])('discards a pid file that holds "%s" without looking for a process', async (rawValue) => {
    fs.writeFileSync(pidFilePath(), rawValue)

    await new LlamaCppPidFile().terminateStaleServer()

    expect(mocks.execFileSync).not.toHaveBeenCalled()
    expect(process.kill).not.toHaveBeenCalled()
    expect(fs.existsSync(pidFilePath())).toBe(false)
  })

  it('discards the pid file when the recorded process is gone', async () => {
    recordPid('4242')

    await new LlamaCppPidFile().terminateStaleServer()

    expect(mocks.execFileSync).toHaveBeenCalledWith('ps', ['-p', '4242', '-o', 'command='], {
      encoding: 'utf8',
    })
    expect(process.kill).not.toHaveBeenCalled()
    expect(fs.existsSync(pidFilePath())).toBe(false)
  })

  it.each([
    {
      command: '/usr/local/bin/llama-server --model /models/alpha.gguf',
      name: 'an engine installed elsewhere',
      trackedServer: { pid: 4242, serverFilePath: SERVER_FILE_PATH },
    },
    {
      command: `${SERVER_FILE_PATH}-backup --model /models/alpha.gguf`,
      name: 'a program whose name merely starts like the engine',
      trackedServer: { pid: 4242, serverFilePath: SERVER_FILE_PATH },
    },
    {
      command: `tail -f ${SERVER_FILE_PATH}`,
      name: 'a program that merely mentions the engine',
      trackedServer: { pid: 4242, serverFilePath: SERVER_FILE_PATH },
    },
    {
      command: `/usr/bin/env tail -f ${SERVER_FILE_PATH}`,
      name: 'a program that merely ends with the engine as its last argument',
      trackedServer: { pid: 4242, serverFilePath: SERVER_FILE_PATH },
    },
    {
      command: `${SERVER_FILE_PATH} --model /models/alpha.gguf`,
      name: 'the engine under the path of this run, while the pid file tracks it under an earlier one',
      trackedServer: { pid: 4242, serverFilePath: EARLIER_APPIMAGE_SERVER_FILE_PATH },
    },
  ])('leaves $name alone and only discards the pid file', async ({ command, trackedServer }) => {
    recordTrackedServer(trackedServer)
    reportCommand(() => command)

    await new LlamaCppPidFile().terminateStaleServer()

    expect(process.kill).not.toHaveBeenCalled()
    expect(fs.existsSync(pidFilePath())).toBe(false)
  })

  it.each([
    {
      command: SERVER_FILE_PATH,
      name: 'without arguments',
      record: (): void => {
        recordTrackedServer({ pid: 4242, serverFilePath: SERVER_FILE_PATH })
      },
    },
    {
      command: `${SERVER_FILE_PATH} --model /models/alpha.gguf --port 8080`,
      name: 'with arguments',
      record: (): void => {
        recordPid('4242\n')
      },
    },
    {
      command: `${EARLIER_APPIMAGE_SERVER_FILE_PATH} --model /models/alpha.gguf`,
      name: 'under the folder an AppImage mounted the app in on an earlier run',
      record: (): void => {
        recordTrackedServer({ pid: 4242, serverFilePath: EARLIER_APPIMAGE_SERVER_FILE_PATH })
      },
    },
    {
      command: `${DEB_INSTALL_SERVER_FILE_PATH} --model /models/alpha.gguf`,
      name: 'from an install path that contains a space',
      record: (): void => {
        recordTrackedServer({ pid: 4242, serverFilePath: DEB_INSTALL_SERVER_FILE_PATH })
      },
    },
  ])('terminates our engine ($name), waits for it to exit and forgets it', async ({ command, record }) => {
    let isRunning = true
    reportCommand(() => {
      return isRunning ? command : null
    })
    record()
    const pending = new LlamaCppPidFile().terminateStaleServer()

    // SIGTERM goes out at once, and the pid file stays until the engine is really gone
    expect(process.kill).toHaveBeenCalledTimes(1)
    expect(process.kill).toHaveBeenCalledWith(4242, 'SIGTERM')
    expect(fs.existsSync(pidFilePath())).toBe(true)

    isRunning = false
    await vi.advanceTimersByTimeAsync(HEALTH_POLL_MS)
    await pending

    expect(process.kill).toHaveBeenCalledTimes(1)
    expect(fs.existsSync(pidFilePath())).toBe(false)
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      'Stopping a llama-server process left behind by an earlier run (pid 4242).',
    )
  })

  it('forces our engine to quit when it ignores the request to stop, and forgets it once it is gone', async () => {
    const command = `${SERVER_FILE_PATH} --model /models/alpha.gguf`
    let isRunning = true
    reportCommand(() => {
      return isRunning ? command : null
    })
    // the engine ignores SIGTERM and only gives up on SIGKILL
    vi.mocked(process.kill).mockImplementation((_pid, signal) => {
      if (signal === 'SIGKILL') {
        isRunning = false
      }

      return true
    })
    recordPid('4242')

    const pending = new LlamaCppPidFile().terminateStaleServer()
    const elapsedMs = await advanceUntilSettled({
      maxMs: STALE_SERVER_EXIT_TIMEOUT_MS * 3,
      pending,
      stepMs: HEALTH_POLL_MS,
    })

    expect(elapsedMs).toBeGreaterThanOrEqual(STALE_SERVER_EXIT_TIMEOUT_MS)
    expect(process.kill).toHaveBeenCalledTimes(2)
    expect(process.kill).toHaveBeenCalledWith(4242, 'SIGTERM')
    expect(process.kill).toHaveBeenCalledWith(4242, 'SIGKILL')
    expect(fs.existsSync(pidFilePath())).toBe(false)
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      'The llama-server process left behind by an earlier run (pid 4242) did not stop when asked and is forced to quit.',
    )
  })

  it('gives up on an engine that survives being forced to quit, keeping its pid file for the next start', async () => {
    reportCommand(() => {
      return `${SERVER_FILE_PATH} --model /models/alpha.gguf`
    })
    recordPid('4242')
    const pending = new LlamaCppPidFile().terminateStaleServer()

    const elapsedMs = await advanceUntilSettled({
      maxMs: STALE_SERVER_EXIT_TIMEOUT_MS * 6,
      pending,
      stepMs: HEALTH_POLL_MS,
    })

    expect(elapsedMs).toBeGreaterThanOrEqual(STALE_SERVER_EXIT_TIMEOUT_MS * 2)
    expect(process.kill).toHaveBeenCalledTimes(2)
    expect(process.kill).toHaveBeenCalledWith(4242, 'SIGTERM')
    expect(process.kill).toHaveBeenCalledWith(4242, 'SIGKILL')
    expect(fs.existsSync(pidFilePath())).toBe(true)
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      'The llama-server process left behind by an earlier run (pid 4242) survived being forced to quit and is left alone.',
    )
  })

  it('never lets a broken pid file block the caller', async () => {
    fs.mkdirSync(pidFilePath())

    await new LlamaCppPidFile().terminateStaleServer()

    expect(process.kill).not.toHaveBeenCalled()
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      'The llama-server process left behind by an earlier run could not be stopped.',
      expect.anything(),
    )
  })
})

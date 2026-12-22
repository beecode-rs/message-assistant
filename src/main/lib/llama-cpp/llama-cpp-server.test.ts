// Supplements: no llama-cpp-server.contract.yaml exists on purpose. LlamaCppServer imports
// `#src/main/util/constants`, which reads `app.isPackaged` from `electron` while the module loads,
// and the contract runner imports its subject through Node's native loader, which cannot resolve the
// extensionless `#src/*` runtime imports. Covered here with nothing real spawned: `spawn` hands
// back a fake child process, the engine path, the pid file, the logger and the clock are mocked,
// and `/health` answers from a stubbed global fetch. The engine answers 503 on `/health` while a
// model loads and 200 once it is ready, so that is what the readiness polling is driven with: the
// spawn arguments (model, host, port, the context length and engine settings, then the hardening
// options with a fresh API key for every run; the reasoning budget ends the thinking of the model
// at once, and is
// unlimited once thinking is switched on), the Authorization header handed out for the engine's routes while the
// health probe goes without, the output drained but not decoded while debug logging is off, the key never reaching the log, readiness polling that takes only HTTP
// 200 for an answer, the early-exit and cancellation rejections, a spawn failure reported as a clear
// error rather than an unexpected exit, the ready timeout, `stop()` with its SIGTERM-to-SIGKILL
// escalation, and the report of an engine that dies on its own.
import { LogLevel } from '@beecode/msh-logger'
import { type ChildProcess, type spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { LlamaCppServer } from '#src/main/lib/llama-cpp/llama-cpp-server'

type FakeChild = EventEmitter & {
  kill: Mock<(signal?: NodeJS.Signals | number) => boolean>
  stderr: PassThrough
  stdout: PassThrough
}

type HealthAnswer = number | 'down'

const mocks = vi.hoisted(() => {
  return {
    logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
    logLevel: '',
    pidFileForget: vi.fn(),
    pidFileRecord: vi.fn(),
    resolveInstalledPath: vi.fn<() => string>(),
    spawn: vi.fn<typeof spawn>(),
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

vi.mock('#src/main/util/constants', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#src/main/util/constants')>()

  return {
    ...actual,
    constant: () => {
      return { ...actual.constant(), logger: { defaultLogLevel: mocks.logLevel } }
    },
  }
})

vi.mock('node:child_process', () => ({
  spawn: (...params: unknown[]) => mocks.spawn(...(params as Parameters<typeof spawn>)),
}))

// the fake clock does not reach node:timers/promises, so the health polling wait is routed through the faked global timer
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

vi.mock('#src/main/lib/llama-cpp/llama-cpp-pid-file', () => ({
  LlamaCppPidFile: class {
    forget(params: { pid: number }): void {
      mocks.pidFileForget(params)
    }

    record(params: { pid: number }): void {
      mocks.pidFileRecord(params)
    }
  },
}))

vi.mock('#src/main/lib/llama-cpp/llama-cpp-server-file', () => ({
  LlamaCppServerFile: class {
    resolveInstalledPath(): string {
      return mocks.resolveInstalledPath()
    }
  },
}))

vi.mock('#src/main/util/logger', () => ({
  logger: () => mocks.logger,
}))

const fetchMock = vi.fn<typeof fetch>()

const API_KEY_PATTERN = /^[0-9a-f]{64}$/

const ENGINE_STOP_TIMEOUT_MS = 5000

const HEALTH_POLL_MS = 250

const MODEL_FILE_PATH = '/Users/me/Library/Application Support/message-assistant-local/model/alpha/model.gguf'

const PORT = 8080

const READY_TIMEOUT_MS = 180000

const SERVER_FILE_PATH = '/opt/message-assistant/llama-cpp/llama-server'

const engineBaseUrl = `http://127.0.0.1:${String(PORT)}`

// the API key is fresh for every run, so its value is matched by shape
const expectedSpawnCall = (
  params: { contextTokens?: string; reasoningBudget?: string } = {},
): Parameters<typeof spawn> => {
  return [
    SERVER_FILE_PATH,
    [
      '--model',
      MODEL_FILE_PATH,
      '--host',
      '127.0.0.1',
      '--port',
      '8080',
      '--ctx-size',
      params.contextTokens ?? '8192',
      '--n-gpu-layers',
      '99',
      '--jinja',
      '--reasoning-budget',
      params.reasoningBudget ?? '0',
      '--api-key',
      expect.stringMatching(API_KEY_PATTERN) as unknown as string,
      '--no-slots',
      '--no-webui',
      '--cors-origins',
      engineBaseUrl,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  ]
}

// a child process that reports an exit the moment it is asked to terminate; a spawn failure has no pid
const fakeChildWithPid = (pid: number | undefined): ChildProcess => {
  const child = new EventEmitter() as unknown as FakeChild
  Object.assign(child, { pid, stderr: new PassThrough(), stdout: new PassThrough() })
  child.kill = vi.fn((signal?: NodeJS.Signals | number): boolean => {
    child.emit('exit', signal === 'SIGKILL' ? null : 0, signal)

    return true
  })

  return child as unknown as ChildProcess
}

const fakeChild = (): ChildProcess => {
  return fakeChildWithPid(4242)
}

const fakeChildWithoutPid = (): ChildProcess => {
  return fakeChildWithPid(undefined)
}

const lastChild = (): FakeChild => {
  return mocks.spawn.mock.results.at(-1)?.value as unknown as FakeChild
}

// the API key of the latest spawn
const spawnedApiKey = (): string => {
  const args = mocks.spawn.mock.calls.at(-1)?.[1] as string[]

  return args[args.indexOf('--api-key') + 1] as string
}

// "down" is a connection that is not up yet; a number is the HTTP status /health answers
const answerHealthWith = (...answers: HealthAnswer[]): void => {
  answers.forEach((answer) => {
    if (answer === 'down') {
      fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    } else {
      fetchMock.mockResolvedValueOnce(new Response(null, { status: answer }))
    }
  })
}

const start = (
  server: LlamaCppServer,
  params: { contextTokens?: number; isLoadCancelled?: () => boolean; isThinkingEnabled?: boolean } = {},
): Promise<void> => {
  return server.start({
    contextTokens: params.contextTokens ?? 8192,
    isLoadCancelled: params.isLoadCancelled,
    isThinkingEnabled: params.isThinkingEnabled ?? false,
    modelFilePath: MODEL_FILE_PATH,
    port: PORT,
  })
}

const flushAsyncWork = (): Promise<void> => {
  return new Promise<void>((resolve) => {
    setImmediate(resolve)
  })
}

// the real clock is used for the deadline, since the Date of the test runs on the fake clock
const waitFor = async (params: { condition: () => boolean; label: string }): Promise<void> => {
  const deadlineAt = performance.now() + 5000
  while (!params.condition()) {
    if (performance.now() > deadlineAt) {
      throw new Error(`Timed out waiting for ${params.label}`)
    }
    await flushAsyncWork()
  }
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

describe('LlamaCppServer.start', () => {
  beforeEach(() => {
    mocks.resolveInstalledPath.mockReturnValue(SERVER_FILE_PATH)
    mocks.spawn.mockImplementation(fakeChild)
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers({ toFake: ['Date', 'clearTimeout', 'setTimeout'] })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('spawns the engine with the model file, the host, the port, the engine settings and the hardening options, and records its pid', async () => {
    answerHealthWith(200)
    const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })

    await start(server)

    expect(mocks.spawn).toHaveBeenCalledWith(...expectedSpawnCall())
    expect(mocks.pidFileRecord).toHaveBeenCalledWith({ pid: 4242 })
    expect(mocks.pidFileForget).not.toHaveBeenCalled()
    expect(server.isActive()).toBe(true)
    expect(server.getBaseUrl()).toBe(engineBaseUrl)
    expect(spawnedApiKey()).toMatch(API_KEY_PATTERN)
    expect(server.getAuthHeaders().get('authorization')).toBe(`Bearer ${spawnedApiKey()}`)
  })

  it('spawns the engine with an unlimited reasoning budget once thinking is on, so the model may think', async () => {
    answerHealthWith(200)
    const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })

    await start(server, { isThinkingEnabled: true })

    expect(mocks.spawn).toHaveBeenCalledWith(...expectedSpawnCall({ reasoningBudget: '-1' }))
  })

  it('spawns the engine with the context length it is started with', async () => {
    answerHealthWith(200)
    const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })

    await start(server, { contextTokens: 4096 })

    expect(mocks.spawn).toHaveBeenCalledWith(...expectedSpawnCall({ contextTokens: '4096' }))
  })

  it('hands out the engine key as a bearer header only while the engine runs, with a fresh key for every run', async () => {
    answerHealthWith(200, 200)
    const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })
    expect(() => server.getAuthHeaders()).toThrow('llama-server is not running.')

    await start(server)
    const firstApiKey = spawnedApiKey()
    await start(server)

    expect(spawnedApiKey()).toMatch(API_KEY_PATTERN)
    expect(spawnedApiKey()).not.toBe(firstApiKey)
    expect(server.getAuthHeaders().get('authorization')).toBe(`Bearer ${spawnedApiKey()}`)
  })

  it('polls /health until the engine answers 200, taking a connection that is not up yet for not ready', async () => {
    answerHealthWith('down', 503, 503, 200)
    const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })

    const pending = start(server)
    const elapsedMs = await advanceUntilSettled({ maxMs: HEALTH_POLL_MS * 20, pending, stepMs: HEALTH_POLL_MS })

    expect(elapsedMs).toBe(HEALTH_POLL_MS * 3)
    expect(
      fetchMock.mock.calls.map(([url]) => {
        return String(url)
      }),
    ).toEqual(Array.from({ length: 4 }, () => `${engineBaseUrl}/health`))
    // the health probe is the one request that goes out without the engine key
    expect(
      fetchMock.mock.calls.map(([, init]) => {
        return new Headers(init?.headers).has('authorization')
      }),
    ).toEqual([false, false, false, false])
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
    expect(mocks.pidFileForget).not.toHaveBeenCalled()
  })

  it.each([201, 204, 301, 404])(
    'does not take HTTP %i for ready and keeps polling until the engine answers 200',
    async (status) => {
      answerHealthWith(status, 200)
      const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })

      const pending = start(server)
      await advanceUntilSettled({ maxMs: HEALTH_POLL_MS * 20, pending, stepMs: HEALTH_POLL_MS })

      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(server.isActive()).toBe(true)
    },
  )

  it('rejects when the engine exits before the model is loaded, and forgets it', async () => {
    answerHealthWith(503)
    const onUnexpectedExit = vi.fn()
    const server = new LlamaCppServer({ onUnexpectedExit })

    const pending = start(server)
    await waitFor({ condition: () => fetchMock.mock.calls.length === 1, label: 'the first health check' })
    lastChild().emit('exit', 1, null)
    await advanceUntilSettled({ maxMs: HEALTH_POLL_MS * 20, pending, stepMs: HEALTH_POLL_MS })

    await expect(pending).rejects.toThrow('llama-server stopped with exit code 1 before the model finished loading.')
    expect(mocks.pidFileForget).toHaveBeenCalledWith({ pid: 4242 })
    expect(server.isActive()).toBe(false)
    expect(onUnexpectedExit).toHaveBeenCalledWith(1)
  })

  it.each([
    { code: 'EACCES', expected: 'EACCES' },
    { code: undefined, expected: 'unknown error' },
  ])(
    'rejects with a clear error ($expected), and does not report an unexpected exit, when the engine cannot be started',
    async ({ code, expected }) => {
      answerHealthWith('down')
      const onUnexpectedExit = vi.fn()
      const server = new LlamaCppServer({ onUnexpectedExit })
      // a spawn failure hands back a child without a pid
      mocks.spawn.mockImplementation(fakeChildWithoutPid)

      const pending = start(server)
      await waitFor({ condition: () => fetchMock.mock.calls.length === 1, label: 'the first health check' })
      lastChild().emit('error', Object.assign(new Error(`spawn ${SERVER_FILE_PATH} ${String(code)}`), { code }))
      await advanceUntilSettled({ maxMs: HEALTH_POLL_MS * 20, pending, stepMs: HEALTH_POLL_MS })

      await expect(pending).rejects.toThrow(`The local LLM engine (llama-server) could not be started (${expected}).`)
      expect(server.isActive()).toBe(false)
      expect(onUnexpectedExit).not.toHaveBeenCalled()
      expect(mocks.pidFileRecord).not.toHaveBeenCalled()
    },
  )

  it('gives up when the model is not loaded within the ready timeout, and stops the engine', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 503 }))
    const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })

    const pending = start(server)
    await advanceUntilSettled({ maxMs: READY_TIMEOUT_MS * 2, pending, stepMs: READY_TIMEOUT_MS })

    await expect(pending).rejects.toThrow(
      `The local model did not finish loading within ${String(READY_TIMEOUT_MS / 1000)} seconds.`,
    )
    expect(lastChild().kill).toHaveBeenCalledWith('SIGTERM')
    expect(mocks.pidFileForget).toHaveBeenCalledWith({ pid: 4242 })
    expect(server.isActive()).toBe(false)
  })

  it('does not spawn the engine when the load was cancelled beforehand', async () => {
    const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })

    await expect(start(server, { isLoadCancelled: () => true })).rejects.toThrow(
      'The local LLM engine was stopped before the model finished loading.',
    )
    expect(mocks.spawn).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('stops the engine when the load is cancelled while the engine is still starting', async () => {
    answerHealthWith(503)
    let isCancelled = false
    const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })

    const pending = start(server, {
      isLoadCancelled: () => {
        return isCancelled
      },
    })
    await waitFor({ condition: () => fetchMock.mock.calls.length === 1, label: 'the first health check' })
    isCancelled = true
    await advanceUntilSettled({ maxMs: HEALTH_POLL_MS * 20, pending, stepMs: HEALTH_POLL_MS })

    await expect(pending).rejects.toThrow('The local LLM engine was stopped before the model finished loading.')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(lastChild().kill).toHaveBeenCalledWith('SIGTERM')
    expect(mocks.pidFileForget).toHaveBeenCalledWith({ pid: 4242 })
    expect(server.isActive()).toBe(false)
  })

  it('rejects, without spawning anything, when the engine binary is missing', async () => {
    mocks.resolveInstalledPath.mockImplementation(() => {
      throw new Error(
        'The local LLM engine (llama-server) is not installed. Run "pnpm install" in the project folder to download it.',
      )
    })
    const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })

    await expect(start(server)).rejects.toThrow(
      'The local LLM engine (llama-server) is not installed. Run "pnpm install" in the project folder to download it.',
    )
    expect(mocks.spawn).not.toHaveBeenCalled()
  })

  it('stops a running engine before starting another one', async () => {
    answerHealthWith(200, 200)
    const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })
    await start(server)
    const firstChild = lastChild()

    await start(server)

    expect(mocks.spawn).toHaveBeenCalledTimes(2)
    expect(firstChild.kill).toHaveBeenCalledWith('SIGTERM')
    expect(mocks.pidFileForget).toHaveBeenCalledTimes(1)
    expect(server.getBaseUrl()).toBe(engineBaseUrl)
  })

  it('drains the output of the engine without decoding it while debug logging is off', async () => {
    mocks.logLevel = LogLevel.INFO
    answerHealthWith(200)
    const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })
    await start(server)
    const chunk = Buffer.from('loading model\n')
    const decode = vi.spyOn(chunk, 'toString')

    lastChild().stdout.emit('data', chunk)
    lastChild().stderr.emit('data', chunk)

    expect(lastChild().stdout.listenerCount('data')).toBe(1)
    expect(lastChild().stderr.listenerCount('data')).toBe(1)
    expect(decode).not.toHaveBeenCalled()
    expect(mocks.logger.debug).not.toHaveBeenCalled()
  })

  it('forwards the output of the engine to the debug log', async () => {
    mocks.logLevel = LogLevel.DEBUG
    answerHealthWith(200)
    const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })
    await start(server)

    lastChild().stdout.emit('data', Buffer.from('loading model\n'))
    lastChild().stderr.emit('data', Buffer.from('warning: something\n'))

    expect(mocks.logger.debug).toHaveBeenCalledWith('llama-server stdout: loading model')
    expect(mocks.logger.debug).toHaveBeenCalledWith('llama-server stderr: warning: something')
  })

  it('never logs the engine key, and redacts it from the output of the engine', async () => {
    mocks.logLevel = LogLevel.DEBUG
    answerHealthWith(200)
    const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })
    await start(server)
    const apiKey = spawnedApiKey()
    mocks.logger.debug.mockClear()

    lastChild().stdout.emit('data', Buffer.from(`api_key = ${apiKey}\n`))
    lastChild().stderr.emit('data', Buffer.from(`Authorization: Bearer ${apiKey}\n`))

    expect(mocks.logger.debug).toHaveBeenCalledWith('llama-server stdout: api_key = [redacted]')
    expect(mocks.logger.debug).toHaveBeenCalledWith('llama-server stderr: Authorization: Bearer [redacted]')
    expect(
      JSON.stringify(
        Object.values(mocks.logger).map((logFn) => {
          return logFn.mock.calls
        }),
      ),
    ).not.toContain(apiKey)
  })
})

describe('LlamaCppServer.stop', () => {
  beforeEach(() => {
    mocks.resolveInstalledPath.mockReturnValue(SERVER_FILE_PATH)
    mocks.spawn.mockImplementation(fakeChild)
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers({ toFake: ['Date', 'clearTimeout', 'setTimeout'] })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('does nothing while no engine is running', async () => {
    const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })

    await server.stop()

    expect(mocks.spawn).not.toHaveBeenCalled()
    expect(mocks.pidFileForget).not.toHaveBeenCalled()
  })

  it('terminates the engine and forgets its pid, without reporting an unexpected exit', async () => {
    answerHealthWith(200)
    const onUnexpectedExit = vi.fn()
    const server = new LlamaCppServer({ onUnexpectedExit })
    await start(server)

    await server.stop()

    expect(lastChild().kill).toHaveBeenCalledTimes(1)
    expect(lastChild().kill).toHaveBeenCalledWith('SIGTERM')
    expect(mocks.pidFileForget).toHaveBeenCalledWith({ pid: 4242 })
    expect(onUnexpectedExit).not.toHaveBeenCalled()
    expect(server.isActive()).toBe(false)
    expect(() => server.getBaseUrl()).toThrow('llama-server is not running.')
  })

  it('escalates to SIGKILL when the engine ignores SIGTERM, without reporting an unexpected exit', async () => {
    answerHealthWith(200)
    const onUnexpectedExit = vi.fn()
    const server = new LlamaCppServer({ onUnexpectedExit })
    await start(server)
    const child = lastChild()
    child.kill.mockImplementation((signal?: NodeJS.Signals | number) => {
      if (signal === 'SIGKILL') {
        child.emit('exit', null, signal)
      }

      return true
    })

    const pending = server.stop()
    const elapsedMs = await advanceUntilSettled({
      maxMs: ENGINE_STOP_TIMEOUT_MS * 3,
      pending,
      stepMs: ENGINE_STOP_TIMEOUT_MS,
    })

    expect(elapsedMs).toBe(ENGINE_STOP_TIMEOUT_MS)
    expect(child.kill.mock.calls).toEqual([['SIGTERM'], ['SIGKILL']])
    expect(mocks.pidFileForget).toHaveBeenCalledWith({ pid: 4242 })
    expect(onUnexpectedExit).not.toHaveBeenCalled()
    expect(mocks.logger.warn).not.toHaveBeenCalledWith('llama-server did not exit after SIGKILL')
  })

  it('lets go of an engine that survives SIGKILL, with a warning', async () => {
    answerHealthWith(200)
    const server = new LlamaCppServer({ onUnexpectedExit: vi.fn() })
    await start(server)
    const child = lastChild()
    child.kill.mockImplementation(() => true)

    const pending = server.stop()
    const elapsedMs = await advanceUntilSettled({
      maxMs: ENGINE_STOP_TIMEOUT_MS * 3,
      pending,
      stepMs: ENGINE_STOP_TIMEOUT_MS,
    })

    expect(elapsedMs).toBe(ENGINE_STOP_TIMEOUT_MS * 2)
    expect(child.kill.mock.calls).toEqual([['SIGTERM'], ['SIGKILL']])
    expect(mocks.logger.warn).toHaveBeenCalledWith('llama-server did not exit after SIGKILL')
    expect(server.isActive()).toBe(false)
  })
})

describe('LlamaCppServer unexpected exit', () => {
  beforeEach(() => {
    mocks.resolveInstalledPath.mockReturnValue(SERVER_FILE_PATH)
    mocks.spawn.mockImplementation(fakeChild)
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers({ toFake: ['Date', 'clearTimeout', 'setTimeout'] })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('reports an engine that dies on its own, forgets it and stops tracking it', async () => {
    answerHealthWith(200)
    const onUnexpectedExit = vi.fn()
    const server = new LlamaCppServer({ onUnexpectedExit })
    await start(server)

    lastChild().emit('exit', 2, null)

    expect(onUnexpectedExit).toHaveBeenCalledTimes(1)
    expect(onUnexpectedExit).toHaveBeenCalledWith(2)
    expect(mocks.pidFileForget).toHaveBeenCalledWith({ pid: 4242 })
    expect(server.isActive()).toBe(false)
    expect(() => server.getBaseUrl()).toThrow('llama-server is not running.')
  })
})

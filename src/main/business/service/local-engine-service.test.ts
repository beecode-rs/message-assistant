// Supplements: no local-engine-service.contract.yaml exists on purpose. LocalEngineService
// imports `electron` transitively and serializes its engine switches through promises and timers,
// which contract yaml cannot order. Covered here with the boundaries mocked: LlamaCppServer (a fake
// per instance, holding the `start` and `stop` calls and the unexpected-exit callback it is built
// with, and refusing to start a cancelled load the way the real engine does), the port lookup, the
// HTTP client, the logger and the clock, while the model DAL runs against the real file system in a
// throwaway user data folder. The engine answers HTTP 503 on /health while a model loads and 200
// once it is ready, and chat completions carry `choices[0].finish_reason` and
// `choices[0].message.content`, which is what the fake HTTP client answers with. Covered: loading on
// first use and reusing the warm engine, switching to another model (only once a request in flight
// on the current one has finished), restarting the engine when the thinking switch or the context
// length changes for the same model (likewise only once a request in flight has finished, and not at
// all while they stay the same), the request sent to the engine with the engine key, answers the
// model did not finish, a cancelled request that never stops the engine (also not while another
// request is in flight on it or queued behind its load), a timeout that stops the engine only while
// nothing else is in flight, status events, an engine that dies on its own, idle unload (after the
// configured seconds, only while nothing is in flight, restarted by a new request, capped on battery and re-armed when
// the power source changes), `stopIfIdle()` (only without an active request or verification), the lock that
// serializes loads, `stop()` (idempotent, cancelling a request-driven load and a verification load,
// never cancelling a request that only gets its turn once the stop is over), and `verifyModel`
// (stopping the engine afterwards, failing with the stopped error when it is cancelled, keeping the
// engine's own error when the model does not load, waiting for a request in flight, being waited for
// by a request, and never failing the request it waits with).
import { getEventListeners } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { LocalEngineStoppedError } from '#src/main/business/service/local-engine-stopped-error'
import { LocalEngineService } from '#src/main/business/service/local-engine-service'
import { CONTEXT_TOKENS_DEFAULT } from '#src/shared/llm/llm-defaults'
import type { LocalEngineStatus } from '#src/shared/types'

type FakeServer = {
  getAuthHeaders: () => Headers
  onUnexpectedExit: (exitCode: number | null) => void
  start: Mock<
    (params: {
      contextTokens: number
      isLoadCancelled?: () => boolean
      isThinkingEnabled: boolean
      modelFilePath: string
      port: number
    }) => Promise<void>
  >
  stop: Mock<() => Promise<void>>
}

type StartParams = Parameters<FakeServer['start']>[0]

const mocks = vi.hoisted(() => {
  return {
    authorization: 'Bearer test-engine-key',
    logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
    port: 8080,
    postJson: vi.fn<(params: { headers: Headers; signal: AbortSignal; timeoutMs: number }) => Promise<unknown>>(),
    resolveFreePort: vi.fn<() => Promise<number>>(),
    servers: [] as FakeServer[],
    serverStart: vi.fn<(params: StartParams) => Promise<void>>(),
    serverStop: vi.fn<() => Promise<void>>(),
    stoppedBeforeLoad: 'The local LLM engine was stopped before the model finished loading.',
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

vi.mock('#src/main/lib/llama-cpp/llama-cpp-port-util', () => ({
  LlamaCppPortUtil: class {
    resolveFreePort(): Promise<number> {
      return mocks.resolveFreePort()
    }
  },
}))

vi.mock('#src/main/lib/llama-cpp/llama-cpp-server', () => ({
  LlamaCppServer: class {
    readonly onUnexpectedExit: FakeServer['onUnexpectedExit']

    readonly start: FakeServer['start']

    readonly stop: FakeServer['stop']

    constructor(params: { onUnexpectedExit: FakeServer['onUnexpectedExit'] }) {
      this.onUnexpectedExit = params.onUnexpectedExit
      // like the real engine, a load that is cancelled before it began never starts
      this.start = vi.fn((startParams: StartParams): Promise<void> => {
        if (startParams.isLoadCancelled?.() === true) {
          return Promise.reject(new Error(mocks.stoppedBeforeLoad))
        }

        return mocks.serverStart(startParams)
      })
      this.stop = vi.fn(() => mocks.serverStop())
      mocks.servers.push(this)
    }

    getAuthHeaders(): Headers {
      return new Headers({ authorization: mocks.authorization })
    }

    getBaseUrl(): string {
      return `http://127.0.0.1:${String(mocks.port)}`
    }
  },
}))

vi.mock('#src/main/lib/llm/llm-http', () => ({
  LlmHttp: class {
    postJson(params: { headers: Headers; signal: AbortSignal; timeoutMs: number }): Promise<unknown> {
      return mocks.postJson(params)
    }
  },
}))

vi.mock('#src/main/util/logger', () => ({
  logger: () => mocks.logger,
}))

const PORT = 8080

const idleStatus = { isActive: false, modelId: null }

const baseUrl = (): string => {
  return `http://127.0.0.1:${String(PORT)}`
}

// what the engine answers once it finished generating
const completion = (params: { content?: string | null; finishReason?: string }): unknown => {
  return {
    choices: [
      {
        finish_reason: params.finishReason,
        index: 0,
        message: { content: params.content, role: 'assistant' },
      },
    ],
    created: 0,
    id: 'chatcmpl-local',
    model: 'local',
    object: 'chat.completion',
  }
}

const answer = (content = 'An answer.'): unknown => {
  return completion({ content, finishReason: 'stop' })
}

const installModel = (modelId: string): string => {
  const modelFilePath = path.join(mocks.userDataPath, 'model', modelId, 'model.gguf')
  fs.mkdirSync(path.dirname(modelFilePath), { recursive: true })
  fs.writeFileSync(modelFilePath, 'GG')

  return modelFilePath
}

const request = (
  params: {
    contextTokens?: number
    idleUnloadSeconds?: number
    isThinkingEnabled?: boolean
    modelId?: string
    signal?: AbortSignal
    timeoutMs?: number
  } = {},
): Parameters<LocalEngineService['complete']>[0] => {
  return {
    contextTokens: params.contextTokens ?? CONTEXT_TOKENS_DEFAULT,
    idleUnloadSeconds: params.idleUnloadSeconds ?? 30,
    isThinkingEnabled: params.isThinkingEnabled ?? false,
    modelId: params.modelId ?? 'alpha',
    signal: params.signal ?? new AbortController().signal,
    system: 'SYSTEM PROMPT',
    timeoutMs: params.timeoutMs ?? 45000,
    user: 'SELECTED TEXT',
  }
}

const recordStatus = (service: LocalEngineService): LocalEngineStatus[] => {
  const statuses: LocalEngineStatus[] = []
  service.events.on('status', (status: LocalEngineStatus) => {
    statuses.push(status)
  })

  return statuses
}

const flushAsyncWork = (): Promise<void> => {
  return new Promise<void>((resolve) => {
    setImmediate(resolve)
  })
}

// the real clock is used for the deadline, since the Date of the test runs on the fake clock
const waitFor = async (params: { condition: () => boolean; label: string }): Promise<void> => {
  const deadlineAt = performance.now() + 3000
  while (!params.condition()) {
    if (performance.now() > deadlineAt) {
      throw new Error(`Timed out waiting for ${params.label}`)
    }
    await flushAsyncWork()
  }
}

// the engine takes its time loading; the test releases the loads when it decides to
const holdServerStart = (): { rejectAll: (error: Error) => void; releaseAll: () => void } => {
  const rejections: Array<(error: Error) => void> = []
  const releases: Array<() => void> = []
  mocks.serverStart.mockImplementation(
    () =>
      new Promise<void>((resolve, reject) => {
        releases.push(resolve)
        rejections.push(reject)
      }),
  )

  return {
    rejectAll: (error) => {
      rejections.splice(0).forEach((reject) => {
        reject(error)
      })
    },
    releaseAll: () => {
      releases.splice(0).forEach((release) => {
        release()
      })
    },
  }
}

// the engine does not answer until the test releases the request
const holdPostJson = (): { release: (value: unknown) => void; signals: AbortSignal[] } => {
  const release = vi.fn<(value: unknown) => void>()
  const held = { release, signals: [] as AbortSignal[] }
  mocks.postJson.mockImplementation((params) => {
    held.signals.push(params.signal)

    return new Promise((resolve) => {
      release.mockImplementation((value) => {
        resolve(value)
      })
    })
  })

  return held
}

// the HTTP client as it behaves when cancelled: the request fails the moment its signal aborts
const abortablePostJson = (): void => {
  mocks.postJson.mockImplementation((params) => {
    return new Promise((_resolve, reject) => {
      params.signal.addEventListener('abort', () => {
        reject(params.signal.reason)
      })
      if (params.signal.aborted) {
        reject(params.signal.reason)
      }
    })
  })
}

// every request waits until the test releases it, and fails the moment its own signal aborts;
// a request that arrives already cancelled fails at once and is not held
const holdEachPostJson = (): Array<(value: unknown) => void> => {
  const releases: Array<(value: unknown) => void> = []
  mocks.postJson.mockImplementation((params) => {
    return new Promise((resolve, reject) => {
      const fail = (): void => {
        reject(params.signal.reason)
      }
      if (params.signal.aborted) {
        fail()

        return
      }
      params.signal.addEventListener('abort', fail)
      releases.push(resolve)
    })
  })

  return releases
}

beforeEach(() => {
  mocks.port = PORT
  mocks.resolveFreePort.mockResolvedValue(PORT)
  mocks.serverStart.mockResolvedValue(undefined)
  mocks.serverStop.mockResolvedValue(undefined)
  mocks.postJson.mockResolvedValue(answer())
  mocks.servers.length = 0
  mocks.userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'message-assistant-local-engine-'))
  vi.useFakeTimers({ toFake: ['Date', 'clearTimeout', 'setTimeout'] })
})

afterEach(() => {
  vi.useRealTimers()
  fs.rmSync(mocks.userDataPath, { force: true, recursive: true })
})

describe('LocalEngineService.complete', () => {
  it('loads the model on first use, on a free port, and posts the prompt to the engine with the engine key', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    const statuses = recordStatus(service)

    await expect(service.complete(request())).resolves.toBe('An answer.')

    expect(mocks.resolveFreePort).toHaveBeenCalledTimes(1)
    expect(mocks.serverStart).toHaveBeenCalledWith({
      contextTokens: CONTEXT_TOKENS_DEFAULT,
      isLoadCancelled: expect.any(Function),
      isThinkingEnabled: false,
      modelFilePath: installModel('alpha'),
      port: PORT,
    })
    expect(mocks.postJson).toHaveBeenCalledWith({
      body: {
        messages: [
          { content: 'SYSTEM PROMPT', role: 'system' },
          { content: 'SELECTED TEXT', role: 'user' },
        ],
        stream: false,
        temperature: 0,
      },
      headers: expect.any(Headers),
      serviceLabel: `Local model "alpha" at ${baseUrl()}`,
      signal: expect.any(AbortSignal),
      timeoutMs: 45000,
      unreachableMessage: 'Could not reach the local model "alpha".',
      url: `${baseUrl()}/v1/chat/completions`,
    })
    expect(new Headers(mocks.postJson.mock.calls[0]?.[0].headers).get('authorization')).toBe(mocks.authorization)
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'alpha' })
    expect(service.isModelLoaded({ modelId: 'alpha' })).toBe(true)
    expect(service.isModelLoaded({ modelId: 'beta' })).toBe(false)
    expect(statuses).toEqual([{ isActive: true, modelId: 'alpha' }])
    expect(mocks.serverStop).not.toHaveBeenCalled()
  })

  it('returns an empty string when the engine answers with empty content', async () => {
    installModel('alpha')
    mocks.postJson.mockResolvedValue(completion({ content: null, finishReason: 'stop' }))

    await expect(new LocalEngineService().complete(request())).resolves.toBe('')
  })

  it('reuses the warm engine for the next request instead of loading it again', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    const statuses = recordStatus(service)
    await service.complete(request())

    await expect(service.complete(request())).resolves.toBe('An answer.')

    expect(mocks.servers).toHaveLength(1)
    expect(mocks.serverStart).toHaveBeenCalledTimes(1)
    expect(mocks.serverStop).not.toHaveBeenCalled()
    expect(mocks.postJson).toHaveBeenCalledTimes(2)
    expect(statuses).toEqual([{ isActive: true, modelId: 'alpha' }])
  })

  it('stops the previous engine when another model is requested', async () => {
    installModel('alpha')
    installModel('beta')
    const service = new LocalEngineService()
    const statuses = recordStatus(service)
    await service.complete(request({ modelId: 'alpha' }))

    await expect(service.complete(request({ modelId: 'beta' }))).resolves.toBe('An answer.')

    expect(mocks.serverStart.mock.calls.map(([params]) => params.modelFilePath)).toEqual([
      installModel('alpha'),
      installModel('beta'),
    ])
    expect(mocks.servers[0]?.stop).toHaveBeenCalledTimes(1)
    expect(mocks.servers[1]?.stop).not.toHaveBeenCalled()
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'beta' })
    expect(statuses).toEqual([{ isActive: true, modelId: 'alpha' }, idleStatus, { isActive: true, modelId: 'beta' }])
  })

  it('lets a request in flight finish before it switches to another model, and neither fails', async () => {
    installModel('alpha')
    installModel('beta')
    const service = new LocalEngineService()
    const held = holdPostJson()

    const onAlpha = service.complete(request({ modelId: 'alpha' }))
    await waitFor({ condition: () => held.signals.length === 1, label: 'the first request to reach the engine' })
    let isBetaDone = false
    const onBeta = service.complete(request({ modelId: 'beta' })).then((content) => {
      isBetaDone = true

      return content
    })
    await flushAsyncWork()
    expect(isBetaDone).toBe(false)
    expect(mocks.serverStart).toHaveBeenCalledTimes(1)
    expect(mocks.servers[0]?.stop).not.toHaveBeenCalled()

    held.release(answer('From alpha.'))
    await expect(onAlpha).resolves.toBe('From alpha.')
    await waitFor({ condition: () => held.signals.length === 2, label: 'the second request to reach the engine' })
    held.release(answer('From beta.'))
    await expect(onBeta).resolves.toBe('From beta.')

    expect(mocks.serverStart.mock.calls.map(([params]) => params.modelFilePath)).toEqual([
      installModel('alpha'),
      installModel('beta'),
    ])
    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'beta' })
  })

  it('restarts the warm engine when the thinking switch changes for the same model', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    await service.complete(request())

    await expect(service.complete(request({ isThinkingEnabled: true }))).resolves.toBe('An answer.')

    expect(mocks.serverStart.mock.calls.map(([params]) => params.isThinkingEnabled)).toEqual([false, true])
    expect(mocks.servers[0]?.stop).toHaveBeenCalledTimes(1)
    expect(mocks.servers[1]?.stop).not.toHaveBeenCalled()
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'alpha' })
  })

  it('reuses the warm engine while the thinking switch stays the same', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    await service.complete(request({ isThinkingEnabled: true }))

    await expect(service.complete(request({ isThinkingEnabled: true }))).resolves.toBe('An answer.')

    expect(mocks.servers).toHaveLength(1)
    expect(mocks.serverStart).toHaveBeenCalledTimes(1)
    expect(mocks.serverStop).not.toHaveBeenCalled()
  })

  it('lets a request in flight finish before it restarts the engine for a changed thinking switch, and neither fails', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    const held = holdPostJson()

    const onThinkingOff = service.complete(request())
    await waitFor({ condition: () => held.signals.length === 1, label: 'the first request to reach the engine' })
    const onThinkingOnStates: boolean[] = []
    const onThinkingOn = service.complete(request({ isThinkingEnabled: true })).then((content) => {
      onThinkingOnStates.push(true)

      return content
    })
    await flushAsyncWork()
    expect(onThinkingOnStates).toEqual([])
    expect(mocks.serverStart).toHaveBeenCalledTimes(1)
    expect(mocks.servers[0]?.stop).not.toHaveBeenCalled()

    held.release(answer('Without thinking.'))
    await expect(onThinkingOff).resolves.toBe('Without thinking.')
    await waitFor({ condition: () => held.signals.length === 2, label: 'the second request to reach the engine' })
    held.release(answer('With thinking.'))
    await expect(onThinkingOn).resolves.toBe('With thinking.')

    expect(mocks.serverStart.mock.calls.map(([params]) => params.isThinkingEnabled)).toEqual([false, true])
    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
  })

  it('starts the engine with the context length of the request, and restarts it when that changes', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    await service.complete(request({ contextTokens: 4096 }))

    await expect(service.complete(request({ contextTokens: 32768 }))).resolves.toBe('An answer.')

    expect(mocks.serverStart.mock.calls.map(([params]) => params.contextTokens)).toEqual([4096, 32768])
    expect(mocks.servers[0]?.stop).toHaveBeenCalledTimes(1)
    expect(mocks.servers[1]?.stop).not.toHaveBeenCalled()
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'alpha' })
  })

  it('reuses the warm engine while the context length stays the same', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    await service.complete(request({ contextTokens: 32768 }))

    await expect(service.complete(request({ contextTokens: 32768 }))).resolves.toBe('An answer.')

    expect(mocks.servers).toHaveLength(1)
    expect(mocks.serverStart).toHaveBeenCalledTimes(1)
    expect(mocks.serverStop).not.toHaveBeenCalled()
  })

  it('lets a request in flight finish before it restarts the engine for a changed context length, and neither fails', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    const held = holdPostJson()

    const onSmallContext = service.complete(request({ contextTokens: 4096 }))
    await waitFor({ condition: () => held.signals.length === 1, label: 'the first request to reach the engine' })
    const onLargeContextStates: boolean[] = []
    const onLargeContext = service.complete(request({ contextTokens: 32768 })).then((content) => {
      onLargeContextStates.push(true)

      return content
    })
    await flushAsyncWork()
    expect(onLargeContextStates).toEqual([])
    expect(mocks.serverStart).toHaveBeenCalledTimes(1)
    expect(mocks.servers[0]?.stop).not.toHaveBeenCalled()

    held.release(answer('Small context.'))
    await expect(onSmallContext).resolves.toBe('Small context.')
    await waitFor({ condition: () => held.signals.length === 2, label: 'the second request to reach the engine' })
    held.release(answer('Large context.'))
    await expect(onLargeContext).resolves.toBe('Large context.')

    expect(mocks.serverStart.mock.calls.map(([params]) => params.contextTokens)).toEqual([4096, 32768])
    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
  })

  it('rejects a waiting request when its own signal aborts, and leaves the request in flight alone', async () => {
    installModel('alpha')
    installModel('beta')
    const service = new LocalEngineService()
    const held = holdPostJson()
    const controller = new AbortController()

    const onAlpha = service.complete(request({ modelId: 'alpha' }))
    await waitFor({ condition: () => held.signals.length === 1, label: 'the first request to reach the engine' })
    const onBeta = service.complete(request({ modelId: 'beta', signal: controller.signal }))
    await flushAsyncWork()
    controller.abort()
    await expect(onBeta).rejects.toThrow()
    expect(mocks.serverStart).toHaveBeenCalledTimes(1)
    expect(mocks.servers[0]?.stop).not.toHaveBeenCalled()

    held.release(answer('From alpha.'))
    await expect(onAlpha).resolves.toBe('From alpha.')
    expect(mocks.serverStop).not.toHaveBeenCalled()
  })

  it('does not make a request wait when its model is the one already in flight', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    const releases: Array<(value: unknown) => void> = []
    mocks.postJson.mockImplementation(() => {
      return new Promise((resolve) => {
        releases.push(resolve)
      })
    })

    const first = service.complete(request())
    const second = service.complete(request())
    await waitFor({ condition: () => releases.length === 2, label: 'both requests to reach the engine' })

    releases.splice(0).forEach((release) => {
      release(answer('Same model.'))
    })
    await expect(first).resolves.toBe('Same model.')
    await expect(second).resolves.toBe('Same model.')

    expect(mocks.serverStart).toHaveBeenCalledTimes(1)
    expect(mocks.serverStop).not.toHaveBeenCalled()
  })

  it('forgets the abort listener of a waiting request once that request gets its turn', async () => {
    installModel('alpha')
    installModel('beta')
    const service = new LocalEngineService()
    const controller = new AbortController()
    // this HTTP client holds every request without listening to any signal, so the only abort
    // listener on the signal of the waiting request is the one the service adds
    const releases: Array<(value: unknown) => void> = []
    mocks.postJson.mockImplementation(() => {
      return new Promise((resolve) => {
        releases.push(resolve)
      })
    })

    const onAlpha = service.complete(request({ modelId: 'alpha' }))
    await waitFor({ condition: () => releases.length === 1, label: 'the request on alpha to reach the engine' })
    const onBeta = service.complete(request({ modelId: 'beta', signal: controller.signal }))
    await flushAsyncWork()
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(1)

    releases[0]?.(answer('From alpha.'))
    await expect(onAlpha).resolves.toBe('From alpha.')
    await waitFor({ condition: () => releases.length === 2, label: 'the request on beta to reach the engine' })

    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
    releases[1]?.(answer('From beta.'))
    await expect(onBeta).resolves.toBe('From beta.')
  })

  it.each([
    { name: 'an Error', reason: new Error('The window closed.'), expected: 'The window closed.' },
    { name: 'a plain value', reason: 'the window closed', expected: 'The request was cancelled.' },
  ])(
    'rejects a waiting request with an Error when it is aborted with $name as the reason',
    async ({ reason, expected }) => {
      installModel('alpha')
      installModel('beta')
      const service = new LocalEngineService()
      const held = holdPostJson()
      const controller = new AbortController()

      const onAlpha = service.complete(request({ modelId: 'alpha' }))
      await waitFor({ condition: () => held.signals.length === 1, label: 'the first request to reach the engine' })
      const onBeta = service.complete(request({ modelId: 'beta', signal: controller.signal }))
      await flushAsyncWork()
      controller.abort(reason)

      await expect(onBeta).rejects.toThrow(expected)
      expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)

      held.release(answer('From alpha.'))
      await expect(onAlpha).resolves.toBe('From alpha.')
      expect(mocks.serverStop).not.toHaveBeenCalled()
    },
  )

  it.each([
    {
      finishReason: 'length',
      message: 'The model response was cut short (token limit). Try checking a shorter selection.',
      name: 'cut short by the token limit',
    },
    {
      finishReason: 'sensitive',
      message: 'The model stopped before completing its answer (reason: sensitive). Try again or pick another model.',
      name: 'abandoned with another stop reason',
    },
    {
      finishReason: undefined,
      message: 'The model stopped before completing its answer (reason: undefined). Try again or pick another model.',
      name: 'without a stop reason',
    },
  ])('rejects an answer the model $name, and keeps the engine warm', async ({ finishReason, message }) => {
    installModel('alpha')
    mocks.postJson.mockResolvedValue(completion({ content: '{"correctedText":"Hel', finishReason }))
    const service = new LocalEngineService()

    await expect(service.complete(request())).rejects.toThrow(message)

    expect(mocks.serverStop).not.toHaveBeenCalled()
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'alpha' })
  })

  it('rejects an answer that carries no choice at all', async () => {
    installModel('alpha')
    mocks.postJson.mockResolvedValue({ choices: [] })

    await expect(new LocalEngineService().complete(request())).rejects.toThrow('The local model returned no answer.')
  })

  it('rejects, before touching the engine, a model that is not on this computer', async () => {
    const service = new LocalEngineService()

    await expect(service.complete(request())).rejects.toThrow(
      'Local model "alpha" is not on this computer. Download it again under Settings → General → Providers.',
    )
    await expect(service.verifyModel({ modelId: 'alpha' })).rejects.toThrow(
      'Local model "alpha" is not on this computer. Download it again under Settings → General → Providers.',
    )
    expect(mocks.serverStart).not.toHaveBeenCalled()
  })

  it('rejects a request that was cancelled before it started, without loading anything', async () => {
    installModel('alpha')
    const controller = new AbortController()
    controller.abort()

    const pending = new LocalEngineService().complete(request({ signal: controller.signal }))

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(mocks.serverStart).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops the half-started engine and leaves nothing loaded when the model does not load', async () => {
    installModel('alpha')
    mocks.serverStart.mockRejectedValue(new Error('The local model did not finish loading within 180 seconds.'))
    const service = new LocalEngineService()
    const statuses = recordStatus(service)

    await expect(service.complete(request())).rejects.toThrow(
      'The local model did not finish loading within 180 seconds.',
    )

    expect(mocks.servers[0]?.stop).toHaveBeenCalledTimes(1)
    expect(service.getStatus()).toEqual(idleStatus)
    expect(statuses).toEqual([])
  })

  it('keeps the engine when the caller cancels a request: only that request fails', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    const statuses = recordStatus(service)
    const controller = new AbortController()
    abortablePostJson()

    const pending = service.complete(request({ signal: controller.signal }))
    await waitFor({ condition: () => mocks.postJson.mock.calls.length === 1, label: 'the request to reach the engine' })
    controller.abort()

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(mocks.servers[0]?.stop).not.toHaveBeenCalled()
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'alpha' })
    expect(statuses).toEqual([{ isActive: true, modelId: 'alpha' }])
  })

  it('keeps the engine another request is using when a request is cancelled', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    const releases = holdEachPostJson()
    const controller = new AbortController()

    const cancelled = service.complete(request({ signal: controller.signal }))
    const kept = service.complete(request())
    await waitFor({ condition: () => releases.length === 2, label: 'both requests to reach the engine' })
    controller.abort()
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })

    expect(mocks.servers[0]?.stop).not.toHaveBeenCalled()
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'alpha' })

    releases[1]?.(answer('Still served.'))
    await expect(kept).resolves.toBe('Still served.')
    expect(mocks.serverStop).not.toHaveBeenCalled()
  })

  it('hands the engine to the request queued behind a cancelled load, instead of stopping it', async () => {
    installModel('alpha')
    const held = holdServerStart()
    const service = new LocalEngineService()
    const releases = holdEachPostJson()
    const controller = new AbortController()

    const cancelled = service.complete(request({ signal: controller.signal }))
    await waitFor({ condition: () => mocks.serverStart.mock.calls.length === 1, label: 'the load to begin' })
    const queued = service.complete(request())
    await flushAsyncWork()
    expect(mocks.serverStart).toHaveBeenCalledTimes(1)
    controller.abort()
    held.releaseAll()

    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
    await waitFor({ condition: () => releases.length === 1, label: 'the queued request to reach the engine' })
    releases[0]?.(answer('Served by the engine the cancelled request loaded.'))
    await expect(queued).resolves.toBe('Served by the engine the cancelled request loaded.')

    expect(mocks.serverStart).toHaveBeenCalledTimes(1)
    expect(mocks.servers[0]?.stop).not.toHaveBeenCalled()
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'alpha' })
  })

  it('stops the engine when a request runs into its timeout', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    const statuses = recordStatus(service)
    // the HTTP client gives up once the timeout of the request has passed
    mocks.postJson.mockImplementation(({ timeoutMs }) => {
      return new Promise((_resolve, reject) => {
        setTimeout(() => {
          reject(
            new Error(
              `Local model "alpha" at ${baseUrl()} did not respond within ${String(Math.round(timeoutMs / 1000))} seconds.`,
            ),
          )
        }, timeoutMs)
      })
    })

    const pending = service.complete(request({ timeoutMs: 45000 }))
    await waitFor({ condition: () => mocks.postJson.mock.calls.length === 1, label: 'the request to reach the engine' })
    const rejection = expect(pending).rejects.toThrow(
      `Local model "alpha" at ${baseUrl()} did not respond within 45 seconds.`,
    )

    await vi.advanceTimersByTimeAsync(45000)
    await rejection

    expect(mocks.servers[0]?.stop).toHaveBeenCalledTimes(1)
    expect(service.getStatus()).toEqual(idleStatus)
    expect(statuses).toEqual([{ isActive: true, modelId: 'alpha' }, idleStatus])
  })

  it('keeps the engine another request is using when a request runs into its timeout', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    const releases: Array<() => void> = []
    let callCount = 0
    mocks.postJson.mockImplementation(({ timeoutMs }) => {
      callCount += 1
      const callIndex = callCount

      return new Promise((resolve, reject) => {
        if (callIndex === 1) {
          // the first request gives up once its timeout has passed
          setTimeout(() => {
            reject(
              new Error(
                `Local model "alpha" at ${baseUrl()} did not respond within ${String(Math.round(timeoutMs / 1000))} seconds.`,
              ),
            )
          }, timeoutMs)
        } else {
          releases.push(() => {
            resolve(answer('Still served.'))
          })
        }
      })
    })

    const timingOut = service.complete(request({ timeoutMs: 1000 }))
    await waitFor({ condition: () => callCount === 1, label: 'the first request to reach the engine' })
    const kept = service.complete(request())
    await waitFor({ condition: () => callCount === 2, label: 'the second request to reach the engine' })
    const rejection = expect(timingOut).rejects.toThrow(
      `Local model "alpha" at ${baseUrl()} did not respond within 1 seconds.`,
    )

    await vi.advanceTimersByTimeAsync(1000)
    await rejection

    expect(mocks.servers[0]?.stop).not.toHaveBeenCalled()
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'alpha' })

    releases[0]?.()
    await expect(kept).resolves.toBe('Still served.')
    expect(mocks.serverStop).not.toHaveBeenCalled()
  })

  it('forgets an engine that dies on its own, reports idle and loads a fresh one on the next request', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    const statuses = recordStatus(service)
    await service.complete(request())

    mocks.servers[0]?.onUnexpectedExit(2)

    expect(service.getStatus()).toEqual(idleStatus)
    expect(statuses).toEqual([{ isActive: true, modelId: 'alpha' }, idleStatus])
    expect(mocks.logger.warn).toHaveBeenCalledWith('The local LLM engine stopped unexpectedly (exit code 2).')

    await expect(service.complete(request())).resolves.toBe('An answer.')

    expect(mocks.servers).toHaveLength(2)
    expect(mocks.serverStart).toHaveBeenCalledTimes(2)
    expect(statuses.at(-1)).toEqual({ isActive: true, modelId: 'alpha' })
  })

  it('lets two requests for the same model share one load', async () => {
    installModel('alpha')
    const held = holdServerStart()
    const service = new LocalEngineService()

    const first = service.complete(request())
    const second = service.complete(request())
    await waitFor({ condition: () => mocks.serverStart.mock.calls.length === 1, label: 'the load to begin' })
    await flushAsyncWork()
    expect(mocks.serverStart).toHaveBeenCalledTimes(1)

    held.releaseAll()

    await expect(first).resolves.toBe('An answer.')
    await expect(second).resolves.toBe('An answer.')
    expect(mocks.servers).toHaveLength(1)
    expect(mocks.postJson).toHaveBeenCalledTimes(2)
  })

  it('loads one model at a time: a request for another model waits until the first model has loaded', async () => {
    installModel('alpha')
    installModel('beta')
    const held = holdServerStart()
    const service = new LocalEngineService()

    const onAlpha = service.complete(request({ modelId: 'alpha' }))
    const onBeta = service.complete(request({ modelId: 'beta' }))
    await waitFor({ condition: () => mocks.serverStart.mock.calls.length === 1, label: 'the first load to begin' })
    await flushAsyncWork()
    expect(mocks.serverStart).toHaveBeenCalledTimes(1)

    held.releaseAll()
    await waitFor({ condition: () => mocks.serverStart.mock.calls.length === 2, label: 'the second load to begin' })

    expect(mocks.serverStart.mock.calls.map(([params]) => params.modelFilePath)).toEqual([
      installModel('alpha'),
      installModel('beta'),
    ])
    expect(mocks.servers[0]?.stop).toHaveBeenCalledTimes(1)
    expect(mocks.servers[1]?.stop).not.toHaveBeenCalled()

    held.releaseAll()
    await expect(onAlpha).resolves.toBe('An answer.')
    await expect(onBeta).resolves.toBe('An answer.')
  })
})

describe('LocalEngineService idle unload', () => {
  it('unloads the engine once the configured idle time has passed', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    const statuses = recordStatus(service)
    await service.complete(request({ idleUnloadSeconds: 30 }))

    await vi.advanceTimersByTimeAsync(29999)
    expect(mocks.serverStop).not.toHaveBeenCalled()
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'alpha' })

    await vi.advanceTimersByTimeAsync(1)
    await flushAsyncWork()

    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
    expect(service.getStatus()).toEqual(idleStatus)
    expect(statuses).toEqual([{ isActive: true, modelId: 'alpha' }, idleStatus])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('goes by the idle time of the latest request', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    await service.complete(request({ idleUnloadSeconds: 300 }))
    await service.complete(request({ idleUnloadSeconds: 20 }))

    await vi.advanceTimersByTimeAsync(20000)
    await flushAsyncWork()

    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
  })

  it('restarts the idle clock when another request comes in before it runs out', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    await service.complete(request({ idleUnloadSeconds: 30 }))
    await vi.advanceTimersByTimeAsync(20000)
    await service.complete(request({ idleUnloadSeconds: 30 }))

    // 30 seconds since the first request ended, but only 10 since the second one did
    await vi.advanceTimersByTimeAsync(10000)
    expect(mocks.serverStop).not.toHaveBeenCalled()
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'alpha' })

    await vi.advanceTimersByTimeAsync(19999)
    expect(mocks.serverStop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await flushAsyncWork()
    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
  })

  it('holds the unload back while a request is in flight, and starts the clock anew once it ends', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    await service.complete(request({ idleUnloadSeconds: 30 }))
    await vi.advanceTimersByTimeAsync(20000)
    const held = holdPostJson()

    const second = service.complete(request({ idleUnloadSeconds: 30 }))
    await waitFor({ condition: () => held.signals.length === 1, label: 'the second request to reach the engine' })
    await vi.advanceTimersByTimeAsync(60000)

    expect(mocks.serverStop).not.toHaveBeenCalled()
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'alpha' })

    held.release(answer('Second answer.'))
    await expect(second).resolves.toBe('Second answer.')

    await vi.advanceTimersByTimeAsync(29999)
    expect(mocks.serverStop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await flushAsyncWork()
    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
  })
})

describe('LocalEngineService idle unload on battery', () => {
  const expectUnloadAfter = async (delayMs: number): Promise<void> => {
    await vi.advanceTimersByTimeAsync(delayMs - 1)
    expect(mocks.serverStop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await flushAsyncWork()
    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
  }

  it.each([
    { expectedMs: 30000, idleUnloadSeconds: 300 },
    { expectedMs: 20000, idleUnloadSeconds: 20 },
  ])(
    'unloads after $expectedMs ms on battery when $idleUnloadSeconds seconds are configured',
    async ({ expectedMs, idleUnloadSeconds }) => {
      installModel('alpha')
      const service = new LocalEngineService()
      service.setOnBattery({ isOnBattery: true })
      await service.complete(request({ idleUnloadSeconds }))

      await expectUnloadAfter(expectedMs)
    },
  )

  it('shortens an armed timer on battery, counting from when the engine became idle', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    await service.complete(request({ idleUnloadSeconds: 300 }))
    await vi.advanceTimersByTimeAsync(10000)

    service.setOnBattery({ isOnBattery: true })

    await expectUnloadAfter(20000)
  })

  it('unloads at once when the engine has already been idle longer than the battery cap', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    await service.complete(request({ idleUnloadSeconds: 300 }))
    await vi.advanceTimersByTimeAsync(100000)

    service.setOnBattery({ isOnBattery: true })
    await vi.advanceTimersByTimeAsync(0)
    await flushAsyncWork()

    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
  })

  it('goes back to the configured time on AC, counting from when the engine became idle', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    service.setOnBattery({ isOnBattery: true })
    await service.complete(request({ idleUnloadSeconds: 300 }))
    await vi.advanceTimersByTimeAsync(10000)

    service.setOnBattery({ isOnBattery: false })

    await expectUnloadAfter(290000)
  })

  it('leaves the armed timer alone when the power source is reported unchanged', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    await service.complete(request({ idleUnloadSeconds: 30 }))
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')

    service.setOnBattery({ isOnBattery: false })

    expect(setTimeoutSpy).not.toHaveBeenCalled()
    setTimeoutSpy.mockRestore()
    await expectUnloadAfter(30000)
  })

  it('arms no timer when the power source changes while nothing is loaded', () => {
    const service = new LocalEngineService()

    service.setOnBattery({ isOnBattery: true })

    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('LocalEngineService.stopIfIdle', () => {
  it('unloads an idle engine and clears its idle timer', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    await service.complete(request())

    await service.stopIfIdle()

    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
    expect(service.getStatus()).toEqual(idleStatus)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('leaves the engine to a request that is still loading it', async () => {
    installModel('alpha')
    const held = holdServerStart()
    const service = new LocalEngineService()

    const pending = service.complete(request())
    await waitFor({ condition: () => mocks.serverStart.mock.calls.length === 1, label: 'the load to begin' })
    const isLoadCancelled = mocks.serverStart.mock.calls[0]?.[0].isLoadCancelled as () => boolean
    await service.stopIfIdle()

    expect(isLoadCancelled()).toBe(false)
    held.releaseAll()
    await expect(pending).resolves.toBe('An answer.')
    expect(mocks.serverStop).not.toHaveBeenCalled()
  })

  it('does not cancel a running verification', async () => {
    installModel('alpha')
    const held = holdServerStart()
    const service = new LocalEngineService()

    const verifying = service.verifyModel({ modelId: 'alpha' })
    await waitFor({
      condition: () => mocks.serverStart.mock.calls.length === 1,
      label: 'the verification load to begin',
    })
    const isLoadCancelled = mocks.serverStart.mock.calls[0]?.[0].isLoadCancelled as () => boolean
    await service.stopIfIdle()

    expect(isLoadCancelled()).toBe(false)
    expect(mocks.serverStop).not.toHaveBeenCalled()
    held.releaseAll()
    await expect(verifying).resolves.toBeUndefined()
  })

  it('does nothing while nothing is loaded', async () => {
    const service = new LocalEngineService()
    const stop = vi.spyOn(service, 'stop')

    await service.stopIfIdle()

    expect(stop).not.toHaveBeenCalled()
    expect(mocks.serverStop).not.toHaveBeenCalled()
  })
})

describe('LocalEngineService.stop', () => {
  it('unloads a loaded engine, and repeating the stop changes nothing', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    const statuses = recordStatus(service)
    await service.complete(request())

    await service.stop()
    await service.stop()

    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
    expect(service.getStatus()).toEqual(idleStatus)
    expect(statuses).toEqual([{ isActive: true, modelId: 'alpha' }, idleStatus])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels the load of a request in progress, which then fails and leaves nothing loaded', async () => {
    installModel('alpha')
    const held = holdServerStart()
    const service = new LocalEngineService()
    const statuses = recordStatus(service)

    const pending = service.complete(request())
    await waitFor({ condition: () => mocks.serverStart.mock.calls.length === 1, label: 'the load to begin' })
    const isLoadCancelled = mocks.serverStart.mock.calls[0]?.[0].isLoadCancelled as () => boolean
    expect(isLoadCancelled()).toBe(false)

    const stopping = service.stop()
    expect(isLoadCancelled()).toBe(true)

    // the engine honours the cancellation and reports that it was stopped
    held.rejectAll(new Error('The local LLM engine was stopped before the model finished loading.'))
    await expect(pending).rejects.toThrow('The local LLM engine was stopped before the model finished loading.')
    await stopping

    expect(mocks.servers[0]?.stop).toHaveBeenCalledTimes(1)
    expect(service.getStatus()).toEqual(idleStatus)
    expect(statuses).toEqual([])
  })

  it('lets a request that comes in after a stop load the engine again', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    await service.complete(request())
    await service.stop()

    await expect(service.complete(request())).resolves.toBe('An answer.')

    expect(mocks.servers).toHaveLength(2)
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'alpha' })
  })

  it('cancels a verification load: stop() returns at once and the verification fails with the stopped error', async () => {
    installModel('alpha')
    const held = holdServerStart()
    const service = new LocalEngineService()
    const statuses = recordStatus(service)

    const verifying = service.verifyModel({ modelId: 'alpha' })
    await waitFor({
      condition: () => mocks.serverStart.mock.calls.length === 1,
      label: 'the verification load to begin',
    })
    const isLoadCancelled = mocks.serverStart.mock.calls[0]?.[0].isLoadCancelled as () => boolean
    expect(isLoadCancelled()).toBe(false)

    const stopping = service.stop()
    expect(isLoadCancelled()).toBe(true)

    // the engine honours the cancellation and reports that it was stopped
    held.rejectAll(new Error(mocks.stoppedBeforeLoad))
    await expect(verifying).rejects.toMatchObject({
      message: 'The local LLM engine was stopped.',
      name: 'LocalEngineStoppedError',
    })
    await stopping

    expect(mocks.serverStart).toHaveBeenCalledTimes(1)
    expect(mocks.servers[0]?.stop).toHaveBeenCalledTimes(1)
    expect(service.getStatus()).toEqual(idleStatus)
    expect(statuses).toEqual([])
  })

  it('does not let a request that queued ahead of a stop start a load once its turn comes', async () => {
    installModel('alpha')
    const held = holdServerStart()
    const service = new LocalEngineService()

    const verifying = service.verifyModel({ modelId: 'alpha' })
    await waitFor({
      condition: () => mocks.serverStart.mock.calls.length === 1,
      label: 'the verification load to begin',
    })
    const completing = service.complete(request())
    await flushAsyncWork()
    const stopping = service.stop()

    held.rejectAll(new Error(mocks.stoppedBeforeLoad))
    await expect(verifying).rejects.toMatchObject({ name: 'LocalEngineStoppedError' })
    await expect(completing).rejects.toThrow(mocks.stoppedBeforeLoad)
    await stopping

    expect(mocks.serverStart).toHaveBeenCalledTimes(1)
    expect(mocks.postJson).not.toHaveBeenCalled()
    expect(service.getStatus()).toEqual(idleStatus)
  })

  it('lets a request that waited for a request in flight load its model once the stop is over', async () => {
    installModel('alpha')
    installModel('beta')
    const service = new LocalEngineService()
    const releases = holdEachPostJson()

    const onAlpha = service.complete(request({ modelId: 'alpha' }))
    await waitFor({ condition: () => releases.length === 1, label: 'the request on alpha to reach the engine' })
    const onBeta = service.complete(request({ modelId: 'beta' }))
    await flushAsyncWork()
    expect(mocks.serverStart).toHaveBeenCalledTimes(1)

    await service.stop()
    expect(mocks.servers[0]?.stop).toHaveBeenCalledTimes(1)

    releases[0]?.(answer('From alpha.'))
    await expect(onAlpha).resolves.toBe('From alpha.')
    await waitFor({ condition: () => releases.length === 2, label: 'the request on beta to reach the engine' })
    releases[1]?.(answer('From beta.'))
    await expect(onBeta).resolves.toBe('From beta.')

    expect(mocks.serverStart.mock.calls.map(([params]) => params.modelFilePath)).toEqual([
      installModel('alpha'),
      installModel('beta'),
    ])
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'beta' })
  })
})

describe('LocalEngineService.verifyModel', () => {
  it('loads a model to verify it, posts nothing to it and stops the engine afterwards', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    const statuses = recordStatus(service)

    await expect(service.verifyModel({ modelId: 'alpha' })).resolves.toBeUndefined()

    expect(mocks.serverStart).toHaveBeenCalledWith({
      contextTokens: CONTEXT_TOKENS_DEFAULT,
      isLoadCancelled: expect.any(Function),
      isThinkingEnabled: false,
      modelFilePath: installModel('alpha'),
      port: PORT,
    })
    expect(mocks.postJson).not.toHaveBeenCalled()
    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
    expect(service.getStatus()).toEqual(idleStatus)
    expect(statuses).toEqual([{ isActive: true, modelId: 'alpha' }, idleStatus])
  })

  it('verifies on the warm engine without loading it again, then stops it', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    await service.complete(request({ idleUnloadSeconds: 300 }))
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'alpha' })

    await service.verifyModel({ modelId: 'alpha' })

    expect(mocks.serverStart).toHaveBeenCalledTimes(1)
    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
    expect(service.getStatus()).toEqual(idleStatus)
  })

  it('verifies on the warm engine that runs with thinking on, without loading it again, then stops it', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    await service.complete(request({ idleUnloadSeconds: 300, isThinkingEnabled: true }))

    await service.verifyModel({ modelId: 'alpha' })

    expect(mocks.serverStart.mock.calls.map(([params]) => params.isThinkingEnabled)).toEqual([true])
    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
    expect(service.getStatus()).toEqual(idleStatus)
  })

  it('verifies with the context length of the warm engine, without loading it again, then stops it', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    await service.complete(request({ contextTokens: 32768, idleUnloadSeconds: 300 }))

    await service.verifyModel({ modelId: 'alpha' })

    expect(mocks.serverStart.mock.calls.map(([params]) => params.contextTokens)).toEqual([32768])
    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
    expect(service.getStatus()).toEqual(idleStatus)
  })

  it('waits for a request in flight instead of interrupting it, and neither fails', async () => {
    installModel('alpha')
    const service = new LocalEngineService()
    const statuses = recordStatus(service)
    const held = holdPostJson()

    const completing = service.complete(request())
    await waitFor({ condition: () => held.signals.length === 1, label: 'the request to reach the engine' })
    let isVerified = false
    const verifying = service.verifyModel({ modelId: 'alpha' }).then(() => {
      isVerified = true
    })
    await flushAsyncWork()
    expect(isVerified).toBe(false)
    expect(mocks.serverStop).not.toHaveBeenCalled()

    held.release(answer())
    await expect(completing).resolves.toBe('An answer.')
    await verifying

    expect(isVerified).toBe(true)
    expect(mocks.serverStart).toHaveBeenCalledTimes(1)
    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
    expect(statuses).toEqual([{ isActive: true, modelId: 'alpha' }, idleStatus])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('verifies another model only once the request in flight has finished', async () => {
    installModel('alpha')
    installModel('beta')
    const service = new LocalEngineService()
    const held = holdPostJson()

    const completing = service.complete(request({ modelId: 'alpha' }))
    await waitFor({ condition: () => held.signals.length === 1, label: 'the request to reach the engine' })
    const verifying = service.verifyModel({ modelId: 'beta' })
    await flushAsyncWork()
    expect(mocks.serverStart).toHaveBeenCalledTimes(1)
    expect(mocks.servers[0]?.stop).not.toHaveBeenCalled()

    held.release(answer())
    await expect(completing).resolves.toBe('An answer.')
    await verifying

    expect(mocks.serverStart.mock.calls.map(([params]) => params.modelFilePath)).toEqual([
      installModel('alpha'),
      installModel('beta'),
    ])
    expect(mocks.serverStop).toHaveBeenCalledTimes(2)
  })

  it('makes a request wait for a running verification, and neither fails', async () => {
    installModel('alpha')
    const held = holdServerStart()
    const service = new LocalEngineService()

    const verifying = service.verifyModel({ modelId: 'alpha' })
    await waitFor({
      condition: () => mocks.serverStart.mock.calls.length === 1,
      label: 'the verification load to begin',
    })
    const completing = service.complete(request())
    await flushAsyncWork()

    expect(mocks.postJson).not.toHaveBeenCalled()
    expect(mocks.serverStart).toHaveBeenCalledTimes(1)

    held.releaseAll()
    await verifying
    await waitFor({ condition: () => mocks.serverStart.mock.calls.length === 2, label: 'the request load to begin' })
    held.releaseAll()

    await expect(completing).resolves.toBe('An answer.')

    // only the verification stopped an engine; the engine of the request stays warm
    expect(mocks.serverStop).toHaveBeenCalledTimes(1)
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'alpha' })
  })

  it('does not let a failed verification fail the request waiting behind it', async () => {
    installModel('alpha')
    const held = holdServerStart()
    const service = new LocalEngineService()

    const verifying = service.verifyModel({ modelId: 'alpha' })
    await waitFor({
      condition: () => mocks.serverStart.mock.calls.length === 1,
      label: 'the verification load to begin',
    })
    const completing = service.complete(request())

    held.rejectAll(new Error('The local model did not finish loading within 180 seconds.'))
    await expect(verifying).rejects.toThrow('The local model did not finish loading within 180 seconds.')
    await waitFor({ condition: () => mocks.serverStart.mock.calls.length === 2, label: 'the request load to begin' })
    held.releaseAll()

    await expect(completing).resolves.toBe('An answer.')
    expect(service.getStatus()).toEqual({ isActive: true, modelId: 'alpha' })
  })

  it('is not cut short by the idle timer of an earlier request', async () => {
    installModel('alpha')
    installModel('beta')
    const service = new LocalEngineService()
    await service.complete(request({ idleUnloadSeconds: 30 }))
    const held = holdServerStart()

    const verifying = service.verifyModel({ modelId: 'beta' })
    await waitFor({
      condition: () => mocks.serverStart.mock.calls.length === 2,
      label: 'the verification load to begin',
    })
    await vi.advanceTimersByTimeAsync(60000)

    // the engine of the earlier request was stopped for the switch, nothing more
    expect(mocks.serverStop).toHaveBeenCalledTimes(1)

    held.releaseAll()
    await verifying
    expect(mocks.serverStop).toHaveBeenCalledTimes(2)
  })
})

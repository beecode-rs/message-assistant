// Supplements: no llm-http.contract.yaml exists on purpose (same reasoning as
// zai-provider.test.ts): LlmHttp imports `#src/main/util/constants`, which reads `app.isPackaged`
// from `electron` while the module loads, and the contract runner imports its subject through
// Node's native loader, which cannot resolve the extensionless `#src/*` runtime imports this module
// relies on. Cancelling is also a race between an abort and a late response, which contract yaml
// cannot order. Covered here, against a stubbed global fetch that fails the way the real one does
// when its signal aborts: the cancel signal reaches the outgoing request, an aborted request
// surfaces as the abort itself rather than as an unreachable provider or an invalid response, the
// timeout still applies when nothing is cancelled, and so do the unreachable and invalid-response
// reports. One case needs a live socket, so it runs against the real fetch and a throwaway local
// HTTP server instead: a cancelled request drops the connection, which is how a model server
// learns that it should stop generating.
import { once } from 'node:events'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LlmHttp } from '#src/main/lib/llm/llm-http'

vi.mock('electron', () => ({
  app: {
    getAppPath: vi.fn((): string => '/tmp/message-assistant-test'),
    getPath: vi.fn((): string => '/tmp/message-assistant-test'),
    isPackaged: false,
  },
}))

const fetchMock = vi.fn<typeof fetch>()

const sentSignals: (AbortSignal | undefined)[] = []

const failWhenAborted = (signal: AbortSignal | undefined): Promise<never> => {
  return new Promise<never>((_resolve, reject) => {
    if (signal?.aborted === true) {
      reject(signal.reason)

      return
    }
    signal?.addEventListener('abort', () => {
      reject(signal.reason)
    })
  })
}

const hangUntilAborted = (): typeof fetch => {
  return (_url, init) => {
    const signal = init?.signal ?? undefined
    sentSignals.push(signal)

    return failWhenAborted(signal)
  }
}

const post = (params: { signal?: AbortSignal; timeoutMs?: number; url?: string } = {}): Promise<unknown> => {
  return new LlmHttp().postJson({
    body: { example: true },
    serviceLabel: 'Test provider',
    signal: params.signal,
    timeoutMs: params.timeoutMs ?? 60000,
    unreachableMessage: 'Could not reach the test provider.',
    url: params.url ?? 'https://llm.test/chat',
  })
}

const nextMacrotask = (): Promise<void> => {
  return new Promise<void>((resolve) => {
    setImmediate(resolve)
  })
}

describe('LlmHttp cancellation', () => {
  beforeEach(() => {
    sentSignals.length = 0
    fetchMock.mockReset()
    fetchMock.mockImplementation(hangUntilAborted())
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('hands the cancel signal of the caller to the outgoing request and surfaces the abort as such', async () => {
    const controller = new AbortController()
    const pending = post({ signal: controller.signal })
    const [outgoingSignal] = sentSignals
    expect(outgoingSignal?.aborted).toBe(false)

    controller.abort()

    expect(outgoingSignal?.aborted).toBe(true)
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('surfaces an abort that lands while the response body is read, not as an invalid response', async () => {
    fetchMock.mockImplementation((_url, init) => {
      const signal = init?.signal ?? undefined

      return Promise.resolve({ json: () => failWhenAborted(signal), ok: true } as unknown as Response)
    })
    const controller = new AbortController()
    const pending = post({ signal: controller.signal })
    await nextMacrotask()

    controller.abort()

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('still times out when nothing is cancelled', async () => {
    await expect(post({ timeoutMs: 20 })).rejects.toThrow('Test provider did not respond within')
    expect(sentSignals[0]?.aborted).toBe(true)
  })

  it('still reports a malformed response as invalid when nothing is cancelled', async () => {
    fetchMock.mockResolvedValue(new Response('not json', { status: 200 }))

    await expect(post()).rejects.toThrow('Test provider returned an invalid response.')
  })

  it('still reports a dropped connection as unreachable when nothing is cancelled', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'))

    await expect(post()).rejects.toThrow('Could not reach the test provider.')
  })

  it('drops the connection to the server when cancelled, so the server sees the client go away', async () => {
    vi.unstubAllGlobals()
    const hooks: { onRequest: (req: IncomingMessage) => void } = { onRequest: () => {} }
    const disconnected = new Promise<void>((resolve) => {
      hooks.onRequest = (req) => {
        req.socket.on('close', () => {
          resolve()
        })
      }
    })
    const server = createServer((req) => {
      hooks.onRequest(req)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const port = (server.address() as AddressInfo).port
    const controller = new AbortController()
    const pending = post({ signal: controller.signal, url: `http://127.0.0.1:${String(port)}/chat` })
    await once(server, 'request')

    controller.abort()

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await disconnected
    server.closeAllConnections()
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve()
      })
    })
  })
})

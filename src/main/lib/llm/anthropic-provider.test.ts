// Supplements: no anthropic-provider.contract.yaml exists on purpose (same reasoning as
// zai-provider.test.ts): AnthropicProvider imports `#src/main/util/constants`, which reads
// `app.isPackaged` from `electron` while the module loads, and the contract runner imports its
// subject through Node's native loader, which cannot resolve the extensionless `#src/*` runtime
// imports this module relies on. Covered here, against a stubbed global fetch, only the behaviour
// the other provider tests pin for their adapters as well: the cancel signal of a completion call
// reaches the outgoing request, so an aborted call stops on the server side.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AnthropicProvider } from '#src/main/lib/llm/anthropic-provider'

vi.mock('electron', () => ({
  app: {
    getAppPath: vi.fn((): string => '/tmp/message-assistant-test'),
    getPath: vi.fn((): string => '/tmp/message-assistant-test'),
    isPackaged: false,
  },
}))

const fetchMock = vi.fn<typeof fetch>()

const outgoingSignals: (AbortSignal | undefined)[] = []

beforeEach(() => {
  outgoingSignals.length = 0
  fetchMock.mockReset()
  fetchMock.mockImplementation((_url, init) => {
    const signal = init?.signal ?? undefined
    outgoingSignals.push(signal)

    return new Promise<Response>(() => {})
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('AnthropicProvider cancellation', () => {
  it('hands the cancel signal to the outgoing request, so the server stops generating', () => {
    const controller = new AbortController()
    const provider = new AnthropicProvider({
      apiKey: 'test-key',
      baseUrl: 'https://api.anthropic.com',
      providerName: 'Cloud',
    })

    void provider.complete({
      model: 'claude-sonnet-4-5',
      signal: controller.signal,
      system: 'SYSTEM PROMPT',
      timeoutMs: 30000,
      user: 'SELECTED TEXT',
    })
    controller.abort()

    expect(outgoingSignals[0]?.aborted).toBe(true)
  })
})

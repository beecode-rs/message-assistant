// Supplements: no zai-provider.contract.yaml exists on purpose (same reasoning as
// llm-provider-util.test.ts and settings-dal.test.ts): ZaiProvider imports `#src/main/util/constants`,
// which reads `app.isPackaged` from `electron` while the module loads, and the contract runner imports
// its subject through Node's native loader, which cannot resolve the extensionless `#src/*` runtime
// imports this module relies on. Covered here, against a stubbed global fetch: the two HTTP calls the
// adapter makes (authenticated GET {base URL}/models mapped to a model list, and a non-streaming POST
// {base URL}/chat/completions carrying the system and user messages that returns only the answer and
// not the reasoning), the thinking switch off (nothing for a model that is not a GLM of version 4.5
// or later, a disabled switch for the GLM models that can skip thinking, and enabled thinking at the
// lowest effort for the GLM-5.3 and later models that always think) and on (nothing sent, so the
// default of the model applies), the provider default base URL, the missing-key guard, and answers
// the model did not finish (token limit, any other stop reason, no choice at all).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ZaiProvider } from '#src/main/lib/llm/zai-provider'

vi.mock('electron', () => ({
  app: {
    getAppPath: vi.fn((): string => '/tmp/message-assistant-test'),
    getPath: vi.fn((): string => '/tmp/message-assistant-test'),
    isPackaged: false,
  },
}))

const fetchMock = vi.fn<typeof fetch>()

const provider = (params: { apiKey?: string; baseUrl?: string; isThinkingEnabled?: boolean } = {}): ZaiProvider => {
  return new ZaiProvider({
    apiKey: params.apiKey ?? 'test-key',
    baseUrl: params.baseUrl ?? 'https://api.z.ai/api/coding/paas/v4',
    isThinkingEnabled: params.isThinkingEnabled,
    providerName: 'GLM',
  })
}

const jsonResponse = (body: unknown): Response => {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status: 200 })
}

// finishReason undefined leaves the key out of the JSON, the way a response without a stop reason arrives
const completionResponse = (params: { finishReason?: string; message: Record<string, unknown> }): unknown => {
  return {
    choices: [
      { finish_reason: params.finishReason, index: 0, message: { content: '', role: 'assistant', ...params.message } },
    ],
    created: 1786636800,
    id: 'chatcmpl-test',
    model: 'glm-5.4',
    object: 'chat.completion',
  }
}

const complete = (zaiProvider: ZaiProvider, params: { model?: string } = {}): Promise<string> => {
  return zaiProvider.complete({
    model: params.model ?? 'glm-5.4',
    signal: new AbortController().signal,
    system: 'SYSTEM PROMPT',
    timeoutMs: 30000,
    user: 'SELECTED TEXT',
  })
}

const parseBody = (body: unknown): unknown => {
  if (typeof body !== 'string') {
    return undefined
  }

  return JSON.parse(body) as unknown
}

const sentRequest = (): { body: unknown; headers: Headers; method: string | undefined; url: string } => {
  const [url, init] = fetchMock.mock.calls[0]

  return {
    body: parseBody(init?.body),
    headers: new Headers(init?.headers),
    method: init?.method,
    url: String(url),
  }
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ZaiProvider.complete', () => {
  it('posts a non-streaming chat completion with the bearer key and returns the answer, not the reasoning', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        completionResponse({
          finishReason: 'stop',
          message: { content: '{"correctedText":"Hello there."}', reasoning_content: 'The text has one issue.' },
        }),
      ),
    )

    const answer = await complete(provider())

    expect(answer).toBe('{"correctedText":"Hello there."}')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const request = sentRequest()
    expect(request.url).toBe('https://api.z.ai/api/coding/paas/v4/chat/completions')
    expect(request.method).toBe('POST')
    expect(request.headers.get('authorization')).toBe('Bearer test-key')
    expect(request.headers.get('content-type')).toBe('application/json')
    expect(request.body).toEqual({
      messages: [
        { content: 'SYSTEM PROMPT', role: 'system' },
        { content: 'SELECTED TEXT', role: 'user' },
      ],
      model: 'glm-5.4',
      reasoning_effort: 'low',
      stream: false,
      thinking: { type: 'enabled' },
    })
  })

  it('falls back to the provider default base URL when none is set', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(completionResponse({ finishReason: 'stop', message: { content: 'An answer.' } })),
    )

    const answer = await complete(provider({ baseUrl: '' }))

    expect(answer).toBe('An answer.')
    expect(sentRequest().url).toBe('https://api.z.ai/api/paas/v4/chat/completions')
  })

  it('refuses to call without an API key, before any request leaves the machine', async () => {
    await expect(complete(provider({ apiKey: '' }))).rejects.toThrow(
      'Missing Z.ai API key for provider "GLM". Open Settings → General → Providers.',
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports an answer that the token limit cut short instead of returning the fragment', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(completionResponse({ finishReason: 'length', message: { content: '{"correctedText":"Hel' } })),
    )

    await expect(complete(provider())).rejects.toThrow(
      'The model response was cut short (token limit). Try checking a shorter selection.',
    )
  })

  it.each(['sensitive', 'model_context_window_exceeded', 'network_error'])(
    'reports an answer the model abandoned with the stop reason "%s"',
    async (finishReason) => {
      fetchMock.mockResolvedValue(jsonResponse(completionResponse({ finishReason, message: { content: '' } })))

      await expect(complete(provider())).rejects.toThrow(
        `The model stopped before completing its answer (reason: ${finishReason}). Try again or pick another model.`,
      )
    },
  )

  it('accepts an answer that arrives without a stop reason', async () => {
    fetchMock.mockResolvedValue(jsonResponse(completionResponse({ message: { content: 'An answer.' } })))

    await expect(complete(provider())).resolves.toBe('An answer.')
  })

  it('reports a response that carries no choice at all', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ choices: [] }))

    await expect(complete(provider())).rejects.toThrow(
      'Z.ai provider "GLM" at https://api.z.ai/api/coding/paas/v4 returned no answer.',
    )
  })
})

describe('ZaiProvider thinking switch', () => {
  it.each([
    { expectedThinkingParams: {}, label: 'nothing, being older than GLM-4.5', model: 'glm-4-flash' },
    { expectedThinkingParams: {}, label: 'nothing, not being a GLM model', model: 'qwen3-32b' },
    {
      expectedThinkingParams: { thinking: { type: 'disabled' } },
      label: 'a disabled thinking switch',
      model: 'glm-4.5',
    },
    {
      expectedThinkingParams: { thinking: { type: 'disabled' } },
      label: 'a disabled thinking switch',
      model: 'glm-4.6',
    },
    { expectedThinkingParams: { thinking: { type: 'disabled' } }, label: 'a disabled thinking switch', model: 'glm-5' },
    {
      expectedThinkingParams: { thinking: { type: 'disabled' } },
      label: 'a disabled thinking switch',
      model: 'glm-5.1v',
    },
    {
      expectedThinkingParams: { thinking: { type: 'disabled' } },
      label: 'a disabled thinking switch',
      model: 'GLM-5.2',
    },
    {
      expectedThinkingParams: { reasoning_effort: 'low', thinking: { type: 'enabled' } },
      label: 'enabled thinking at the lowest effort, since it always thinks',
      model: 'glm-5.3',
    },
    {
      expectedThinkingParams: { reasoning_effort: 'low', thinking: { type: 'enabled' } },
      label: 'enabled thinking at the lowest effort, since it always thinks',
      model: 'glm-5.3-flash',
    },
    {
      expectedThinkingParams: { reasoning_effort: 'low', thinking: { type: 'enabled' } },
      label: 'enabled thinking at the lowest effort, since it always thinks',
      model: 'glm-5.4',
    },
  ])('with thinking off, sends $model $label', async ({ expectedThinkingParams, model }) => {
    fetchMock.mockResolvedValue(
      jsonResponse(completionResponse({ finishReason: 'stop', message: { content: 'An answer.' } })),
    )

    await expect(complete(provider(), { model })).resolves.toBe('An answer.')

    expect(sentRequest().body).toEqual({
      messages: [
        { content: 'SYSTEM PROMPT', role: 'system' },
        { content: 'SELECTED TEXT', role: 'user' },
      ],
      model,
      ...expectedThinkingParams,
      stream: false,
    })
  })

  it.each(['glm-4.6', 'glm-5.4'])(
    'with thinking on, sends %s nothing about thinking, so the default of the model applies',
    async (model) => {
      fetchMock.mockResolvedValue(
        jsonResponse(completionResponse({ finishReason: 'stop', message: { content: 'An answer.' } })),
      )

      await expect(complete(provider({ isThinkingEnabled: true }), { model })).resolves.toBe('An answer.')

      expect(sentRequest().body).not.toHaveProperty('thinking')
      expect(sentRequest().body).not.toHaveProperty('reasoning_effort')
    },
  )
})

describe('ZaiProvider.listModels', () => {
  it('fetches the model list with the bearer key and lists every id as a model', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: [
          { created: 1786636800, id: 'glm-5.3', object: 'model', owned_by: 'z-ai' },
          { created: 1786636800, id: 'glm-5.3-flash', object: 'model', owned_by: 'z-ai' },
          { created: 1781625600, id: 'glm-5.2', object: 'model', owned_by: 'z-ai' },
        ],
        object: 'list',
      }),
    )

    const models = await provider().listModels()

    expect(models).toEqual([
      { id: 'glm-5.3', name: 'glm-5.3' },
      { id: 'glm-5.3-flash', name: 'glm-5.3-flash' },
      { id: 'glm-5.2', name: 'glm-5.2' },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const request = sentRequest()
    expect(request.url).toBe('https://api.z.ai/api/coding/paas/v4/models')
    expect(request.method).toBe('GET')
    expect(request.headers.get('authorization')).toBe('Bearer test-key')
    expect(request.body).toBeUndefined()
  })

  it('returns an empty list when the account lists no models', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [], object: 'list' }))

    await expect(provider().listModels()).resolves.toEqual([])
  })

  it('refuses to call without an API key, before any request leaves the machine', async () => {
    await expect(provider({ apiKey: '' }).listModels()).rejects.toThrow(
      'Missing Z.ai API key for provider "GLM". Open Settings → General → Providers.',
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('ZaiProvider cancellation', () => {
  it('hands the cancel signal to the outgoing request, so the server stops generating', () => {
    const outgoingSignals: (AbortSignal | undefined)[] = []
    fetchMock.mockImplementation((_url, init) => {
      const signal = init?.signal ?? undefined
      outgoingSignals.push(signal)

      return new Promise<Response>(() => {})
    })
    const controller = new AbortController()

    void provider().complete({
      model: 'glm-5.4',
      signal: controller.signal,
      system: 'SYSTEM PROMPT',
      timeoutMs: 30000,
      user: 'SELECTED TEXT',
    })
    controller.abort()

    expect(outgoingSignals[0]?.aborted).toBe(true)
  })
})

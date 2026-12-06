// Supplements: no ollama-provider.contract.yaml exists on purpose (same reasoning as
// zai-provider.test.ts): OllamaProvider imports `#src/main/util/constants`, which reads
// `app.isPackaged` from `electron` while the module loads, and the contract runner imports its
// subject through Node's native loader, which cannot resolve the extensionless `#src/*` runtime
// imports this module relies on. Covered here, against a stubbed global fetch: the two HTTP calls
// the adapter makes (GET {base URL}/api/tags mapped to a model list, and a non-streaming POST
// {base URL}/api/chat carrying the system and user messages, the context length the provider was
// built with as num_ctx, no output cap, and thinking switched off, or left to the model once it is
// switched on), the provider default base URL, and an answer the context limit cut short.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { OllamaProvider } from '#src/main/lib/llm/ollama-provider'
import { CONTEXT_TOKENS_DEFAULT } from '#src/shared/llm/llm-defaults'

vi.mock('electron', () => ({
  app: {
    getAppPath: vi.fn((): string => '/tmp/message-assistant-test'),
    getPath: vi.fn((): string => '/tmp/message-assistant-test'),
    isPackaged: false,
  },
}))

const fetchMock = vi.fn<typeof fetch>()

const provider = (
  params: { baseUrl?: string; contextTokens?: number; isThinkingEnabled?: boolean } = {},
): OllamaProvider => {
  return new OllamaProvider({
    baseUrl: params.baseUrl ?? 'http://ai-box.lan:11434',
    contextTokens: params.contextTokens ?? CONTEXT_TOKENS_DEFAULT,
    isThinkingEnabled: params.isThinkingEnabled,
    providerName: 'Local',
  })
}

const jsonResponse = (body: unknown): Response => {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status: 200 })
}

const chatResponse = (params: { content: string; doneReason?: string }): unknown => {
  return {
    created_at: '2026-11-26T20:00:00.000000Z',
    done: true,
    done_reason: params.doneReason,
    eval_count: 28,
    eval_duration: 4233271000,
    load_duration: 6338219291,
    message: { content: params.content, role: 'assistant' },
    model: 'qwen3:8b',
    prompt_eval_count: 26,
    prompt_eval_duration: 130079000,
    total_duration: 10706818083,
  }
}

const complete = (ollamaProvider: OllamaProvider): Promise<string> => {
  return ollamaProvider.complete({
    model: 'qwen3:8b',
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

const sentRequest = (): { body: unknown; method: string | undefined; url: string } => {
  const [url, init] = fetchMock.mock.calls[0]

  return {
    body: parseBody(init?.body),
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

describe('OllamaProvider.complete', () => {
  it('posts a non-streaming chat request with the context length, no output cap and thinking off, and returns the answer', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(chatResponse({ content: '{"correctedText":"Hello there."}', doneReason: 'stop' })),
    )

    const answer = await complete(provider())

    expect(answer).toBe('{"correctedText":"Hello there."}')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const request = sentRequest()
    expect(request.url).toBe('http://ai-box.lan:11434/api/chat')
    expect(request.method).toBe('POST')
    expect(request.body).toEqual({
      messages: [
        { content: 'SYSTEM PROMPT', role: 'system' },
        { content: 'SELECTED TEXT', role: 'user' },
      ],
      model: 'qwen3:8b',
      options: { num_ctx: CONTEXT_TOKENS_DEFAULT, num_predict: -1 },
      stream: false,
      think: false,
    })
  })

  it('sends the context length the provider was built with', async () => {
    fetchMock.mockResolvedValue(jsonResponse(chatResponse({ content: 'An answer.', doneReason: 'stop' })))

    await complete(provider({ contextTokens: 4096 }))

    expect(sentRequest().body).toMatchObject({ options: { num_ctx: 4096, num_predict: -1 } })
  })

  it('leaves thinking to the model when the provider was built with thinking on', async () => {
    fetchMock.mockResolvedValue(jsonResponse(chatResponse({ content: 'An answer.', doneReason: 'stop' })))

    await complete(provider({ isThinkingEnabled: true }))

    expect(sentRequest().body).toMatchObject({ model: 'qwen3:8b', stream: false })
    expect(sentRequest().body).not.toHaveProperty('think')
  })

  it('falls back to the provider default base URL when none is set', async () => {
    fetchMock.mockResolvedValue(jsonResponse(chatResponse({ content: 'An answer.', doneReason: 'stop' })))

    await complete(provider({ baseUrl: '' }))

    expect(sentRequest().url).toBe('http://localhost:11434/api/chat')
  })

  it('reports an answer that the context limit cut short instead of returning the fragment', async () => {
    fetchMock.mockResolvedValue(jsonResponse(chatResponse({ content: '{"correctedText":"Hel', doneReason: 'length' })))

    await expect(complete(provider())).rejects.toThrow(
      'The model response was cut short (token limit). Try checking a shorter selection.',
    )
  })

  it('accepts an answer that arrives without a stop reason', async () => {
    fetchMock.mockResolvedValue(jsonResponse(chatResponse({ content: 'An answer.' })))

    await expect(complete(provider())).resolves.toBe('An answer.')
  })
})

describe('OllamaProvider.listModels', () => {
  it('fetches the model list and lists every model name as a model', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        models: [
          { model: 'qwen3:8b', name: 'qwen3:8b', size: 4950335056 },
          { model: 'gpt-oss:20b', name: 'gpt-oss:20b', size: 15052050636 },
        ],
      }),
    )

    const models = await provider().listModels()

    expect(models).toEqual([
      { id: 'qwen3:8b', name: 'qwen3:8b' },
      { id: 'gpt-oss:20b', name: 'gpt-oss:20b' },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const request = sentRequest()
    expect(request.url).toBe('http://ai-box.lan:11434/api/tags')
    expect(request.method).toBe('GET')
    expect(request.body).toBeUndefined()
  })

  it('returns an empty list when the server has no models', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ models: [] }))

    await expect(provider().listModels()).resolves.toEqual([])
  })
})

describe('OllamaProvider cancellation', () => {
  it('hands the cancel signal to the outgoing request, so the server stops generating', () => {
    const outgoingSignals: (AbortSignal | undefined)[] = []
    fetchMock.mockImplementation((_url, init) => {
      const signal = init?.signal ?? undefined
      outgoingSignals.push(signal)

      return new Promise<Response>(() => {})
    })
    const controller = new AbortController()

    void provider().complete({
      model: 'qwen3:8b',
      signal: controller.signal,
      system: 'SYSTEM PROMPT',
      timeoutMs: 30000,
      user: 'SELECTED TEXT',
    })
    controller.abort()

    expect(outgoingSignals[0]?.aborted).toBe(true)
  })
})

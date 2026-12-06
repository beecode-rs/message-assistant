// Supplements: no llm-provider-registry.contract.yaml exists on purpose. LlmProviderRegistry reads
// `electron` transitively through the adapters it builds, and the contract runner imports its
// subject through Node's native loader, which cannot resolve the extensionless `#src/*` runtime
// imports. Covered here with the platform check and the engine service singleton mocked: the Local
// case refuses to build a provider on an unsupported platform and names the reason, builds one on a
// supported computer and hands it the context length and the idle unload time, hands the thinking
// switch to every adapter that has one (read back from the request each adapter posts, against a
// stubbed global fetch), and the other provider kinds still get their adapters.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AnthropicProvider } from '#src/main/lib/llm/anthropic-provider'
import { LlmProviderRegistry } from '#src/main/lib/llm/llm-provider-registry'
import { LocalProvider } from '#src/main/lib/llm/local-provider'
import { OllamaProvider } from '#src/main/lib/llm/ollama-provider'
import { ZaiProvider } from '#src/main/lib/llm/zai-provider'
import { LlmProviderKind } from '#src/shared/types'

const mocks = vi.hoisted(() => {
  return {
    engineComplete: vi.fn<(params: Record<string, unknown>) => Promise<string>>(),
    unsupportedReason: null as string | null,
  }
})

vi.mock('electron', () => ({
  app: {
    getAppPath: (): string => '/tmp/message-assistant-test',
    getPath: (): string => '/tmp/message-assistant-test',
    isPackaged: false,
  },
}))

vi.mock('#src/main/business/service/local-engine-service', () => ({
  localEngineServiceSingleton: () => ({
    complete: (params: Record<string, unknown>) => mocks.engineComplete(params),
  }),
}))

vi.mock('#src/main/util/local-platform-util', () => ({
  LocalPlatformUtil: class {
    isSupported(): boolean {
      return mocks.unsupportedReason === null
    }

    unsupportedReason(): string | null {
      return mocks.unsupportedReason
    }
  },
}))

const fetchMock = vi.fn<typeof fetch>()

const jsonResponse = (body: unknown): Response => {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status: 200 })
}

// a response body can be read only once, so every call gets a response of its own
const answerEveryCallWith = (body: unknown): void => {
  fetchMock.mockImplementation(() => {
    return Promise.resolve(jsonResponse(body))
  })
}

const lastSentBody = (): Record<string, unknown> => {
  return JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body)) as Record<string, unknown>
}

const completeParams = (): Parameters<OllamaProvider['complete']>[0] => {
  return {
    model: 'model',
    signal: new AbortController().signal,
    system: 'SYSTEM PROMPT',
    timeoutMs: 45000,
    user: 'SELECTED TEXT',
  }
}

const create = (
  kind: LlmProviderKind,
  overrides: {
    apiKey?: string
    contextTokens?: number
    idleUnloadSeconds?: number
    isThinkingEnabled?: boolean
  } = {},
): unknown => {
  return new LlmProviderRegistry().create({
    apiKey: overrides.apiKey ?? '',
    baseUrl: '',
    contextTokens: overrides.contextTokens ?? 8192,
    idleUnloadSeconds: overrides.idleUnloadSeconds ?? 120,
    isThinkingEnabled: overrides.isThinkingEnabled ?? false,
    kind,
    providerName: 'Local',
  })
}

describe('LlmProviderRegistry.create', () => {
  beforeEach(() => {
    mocks.unsupportedReason = null
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([
    { name: 'Windows', reason: 'Local models run only on macOS and Linux.' },
    { name: 'an Intel Mac', reason: 'Local models run only on Macs with Apple Silicon.' },
    { name: 'Linux on ARM', reason: 'Local models run only on Linux computers with an x64 processor.' },
  ])('refuses to build a Local provider on $name, naming the reason', ({ reason }) => {
    mocks.unsupportedReason = reason

    expect(() => create(LlmProviderKind.LOCAL)).toThrow(reason)
    expect(mocks.engineComplete).not.toHaveBeenCalled()
  })

  it('builds a Local provider on a supported Mac and hands it the context length and the idle unload time', async () => {
    const provider = create(LlmProviderKind.LOCAL, {
      contextTokens: 4096,
      idleUnloadSeconds: 120,
    }) as LocalProvider
    expect(provider).toBeInstanceOf(LocalProvider)

    mocks.engineComplete.mockResolvedValue('An answer.')
    const controller = new AbortController()
    const answer = await provider.complete({
      model: 'alpha',
      signal: controller.signal,
      system: 'SYSTEM PROMPT',
      timeoutMs: 45000,
      user: 'SELECTED TEXT',
    })

    expect(answer).toBe('An answer.')
    expect(mocks.engineComplete).toHaveBeenCalledWith({
      contextTokens: 4096,
      idleUnloadSeconds: 120,
      isThinkingEnabled: false,
      modelId: 'alpha',
      signal: controller.signal,
      system: 'SYSTEM PROMPT',
      timeoutMs: 45000,
      user: 'SELECTED TEXT',
    })
  })

  it('hands the thinking switch to the Local provider', async () => {
    const provider = create(LlmProviderKind.LOCAL, { isThinkingEnabled: true }) as LocalProvider

    mocks.engineComplete.mockResolvedValue('An answer.')
    await provider.complete({
      model: 'alpha',
      signal: new AbortController().signal,
      system: 'SYSTEM PROMPT',
      timeoutMs: 45000,
      user: 'SELECTED TEXT',
    })

    expect(mocks.engineComplete).toHaveBeenCalledWith(expect.objectContaining({ isThinkingEnabled: true }))
  })

  it('hands the thinking switch to the Ollama adapter: off asks for no thinking, on leaves it to the model', async () => {
    answerEveryCallWith({ done_reason: 'stop', message: { content: 'An answer.' } })
    const ollamaParams = { ...completeParams(), model: 'qwen3:8b' }

    await (create(LlmProviderKind.OLLAMA) as OllamaProvider).complete(ollamaParams)
    expect(lastSentBody()).toMatchObject({ think: false })

    await (create(LlmProviderKind.OLLAMA, { isThinkingEnabled: true }) as OllamaProvider).complete(ollamaParams)
    expect(lastSentBody()).not.toHaveProperty('think')
  })

  it('hands the thinking switch to the Z.ai adapter: off asks the model to skip thinking, on leaves it to the model', async () => {
    answerEveryCallWith({ choices: [{ finish_reason: 'stop', message: { content: 'An answer.' } }] })
    const zaiParams = { ...completeParams(), model: 'glm-4.6' }

    await (create(LlmProviderKind.Z_AI, { apiKey: 'test-key' }) as ZaiProvider).complete(zaiParams)
    expect(lastSentBody()).toMatchObject({ thinking: { type: 'disabled' } })

    await (create(LlmProviderKind.Z_AI, { apiKey: 'test-key', isThinkingEnabled: true }) as ZaiProvider).complete(
      zaiParams,
    )
    expect(lastSentBody()).not.toHaveProperty('thinking')
  })

  it('still builds the adapters of the other provider kinds', () => {
    expect(create(LlmProviderKind.OLLAMA)).toBeInstanceOf(OllamaProvider)
    expect(create(LlmProviderKind.ANTHROPIC)).toBeInstanceOf(AnthropicProvider)
    expect(create(LlmProviderKind.Z_AI)).toBeInstanceOf(ZaiProvider)
  })
})

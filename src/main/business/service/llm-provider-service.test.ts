// Supplements: no llm-provider-service.contract.yaml exists on purpose (same reasoning as
// grammar-service.test.ts): LlmProviderService reads the settings DAL, which transitively
// imports `electron`. Covered here: model listing for a configured provider (adapter built from
// that provider's connection, the context length and the idle unload seconds included, unknown
// provider id rejected, and for a Mac native provider the context length and the idle unload time
// it stores, with the default when it stores none), and model resolution for a run (only allowed
// models resolve, to
// the adapter of the named provider and the raw model id behind the "provider/model" reference,
// including slash-bearing model ids and the same model id allowed on two providers, with the thinking
// switch the provider stores, off when it stores none).
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT, CONTEXT_TOKENS_DEFAULT } from '#src/shared/llm/llm-defaults'
import { type LlmModel, LlmProviderKind, type LlmProviderSettings, type Settings } from '#src/shared/types'

const mocks = vi.hoisted(() => {
  return {
    createAdapter: vi.fn(),
    listModels: vi.fn((): Promise<LlmModel[]> => Promise.resolve([])),
    settings: {
      askLlmModel: '',
      grammarLlmModel: '',
      llmProviders: [],
    } as Partial<Settings> as Settings,
  }
})

vi.mock('electron', () => ({
  app: {
    getAppPath: vi.fn((): string => '/tmp/message-assistant-test'),
    getPath: vi.fn((): string => '/tmp/message-assistant-test'),
    isPackaged: false,
  },
}))

vi.mock('#src/main/dal/settings-dal', () => ({
  settingsDalSingleton: (): { get: () => Settings } => ({
    get: (): Settings => mocks.settings,
  }),
}))

vi.mock('#src/main/lib/llm/llm-provider-registry', () => ({
  LlmProviderRegistry: class {
    create(params: unknown): { listModels: () => Promise<LlmModel[]> } {
      mocks.createAdapter(params)

      return { listModels: mocks.listModels }
    }
  },
}))

const { LlmProviderService } = await import('#src/main/business/service/llm-provider-service')

const provider = (overrides: Partial<LlmProviderSettings> = {}): LlmProviderSettings => {
  return {
    apiKey: '',
    allowedModels: ['llama3.1:latest', 'meta-llama/Llama-3.1-8B'],
    baseUrl: 'http://ai-box.lan:11434',
    id: 'p-local',
    kind: LlmProviderKind.OLLAMA,
    name: 'Local',
    ...overrides,
  }
}

const cloudProvider = (): LlmProviderSettings => {
  return provider({
    apiKey: 'sk-test-key',
    allowedModels: ['claude-sonnet-4-5', 'llama3.1:latest'],
    baseUrl: '',
    id: 'p-cloud',
    kind: LlmProviderKind.ANTHROPIC,
    name: 'Cloud',
  })
}

const macNativeProvider = (overrides: Partial<LlmProviderSettings> = {}): LlmProviderSettings => {
  return {
    apiKey: '',
    allowedModels: ['gemma-4-e4b_q4_0-it'],
    baseUrl: '',
    id: 'p-native',
    kind: LlmProviderKind.MAC_NATIVE,
    macNative: { contextTokens: CONTEXT_TOKENS_DEFAULT, idleUnloadSeconds: 120 },
    name: 'On this Mac',
    ...overrides,
  }
}

describe('LlmProviderService.listModels', () => {
  beforeEach(() => {
    mocks.createAdapter.mockClear()
    mocks.settings.llmProviders = [provider(), cloudProvider()]
  })

  it('lists the models of the provider with the given id, through an adapter built from its connection', async () => {
    const models: LlmModel[] = [{ id: 'llama3.1:latest', name: 'llama3.1:latest' }]
    mocks.listModels.mockResolvedValue(models)

    const listed = await new LlmProviderService().listModels({ providerId: 'p-cloud' })

    expect(listed).toBe(models)
    expect(mocks.createAdapter).toHaveBeenCalledWith({
      apiKey: 'sk-test-key',
      baseUrl: '',
      contextTokens: CONTEXT_TOKENS_DEFAULT,
      idleUnloadSeconds: MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT,
      isThinkingEnabled: false,
      kind: LlmProviderKind.ANTHROPIC,
      providerName: 'Cloud',
    })
  })

  it('rejects an id that no provider has', async () => {
    await expect(new LlmProviderService().listModels({ providerId: 'missing' })).rejects.toThrow(
      'The provider no longer exists. Reopen Settings → General → Providers.',
    )
    expect(mocks.createAdapter).not.toHaveBeenCalled()
  })

  it('hands a Mac native provider its stored idle unload time', async () => {
    mocks.settings.llmProviders = [macNativeProvider()]
    const models: LlmModel[] = [{ id: 'gemma-4-e4b_q4_0-it', name: 'gemma-4-e4b_q4_0-it' }]
    mocks.listModels.mockResolvedValue(models)

    const listed = await new LlmProviderService().listModels({ providerId: 'p-native' })

    expect(listed).toBe(models)
    expect(mocks.createAdapter).toHaveBeenCalledWith({
      apiKey: '',
      baseUrl: '',
      contextTokens: CONTEXT_TOKENS_DEFAULT,
      idleUnloadSeconds: 120,
      isThinkingEnabled: false,
      kind: LlmProviderKind.MAC_NATIVE,
      providerName: 'On this Mac',
    })
  })

  it('hands a Mac native provider its stored context length, next to its idle unload time', async () => {
    mocks.settings.llmProviders = [macNativeProvider({ macNative: { contextTokens: 4096, idleUnloadSeconds: 120 } })]

    await new LlmProviderService().listModels({ providerId: 'p-native' })

    expect(mocks.createAdapter).toHaveBeenCalledWith(
      expect.objectContaining({ contextTokens: 4096, idleUnloadSeconds: 120 }),
    )
  })

  it('falls back to the default context length and idle unload time for a Mac native provider that stores none', async () => {
    mocks.settings.llmProviders = [macNativeProvider({ macNative: undefined })]

    await new LlmProviderService().listModels({ providerId: 'p-native' })

    expect(mocks.createAdapter).toHaveBeenCalledWith(
      expect.objectContaining({
        contextTokens: CONTEXT_TOKENS_DEFAULT,
        idleUnloadSeconds: MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT,
      }),
    )
  })
})

describe('LlmProviderService.resolveModel', () => {
  beforeEach(() => {
    mocks.createAdapter.mockClear()
    mocks.settings.llmProviders = [provider(), cloudProvider()]
  })

  it('resolves an allowed model to the adapter of its provider and the raw model id', () => {
    const resolved = new LlmProviderService().resolveModel({ modelReference: 'Cloud/claude-sonnet-4-5' })

    expect(resolved.modelId).toBe('claude-sonnet-4-5')
    expect(resolved.adapter.listModels).toBe(mocks.listModels)
    expect(mocks.createAdapter).toHaveBeenCalledWith({
      apiKey: 'sk-test-key',
      baseUrl: '',
      contextTokens: CONTEXT_TOKENS_DEFAULT,
      idleUnloadSeconds: MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT,
      isThinkingEnabled: false,
      kind: LlmProviderKind.ANTHROPIC,
      providerName: 'Cloud',
    })
  })

  it('keeps the slashes of a slash-bearing model id behind the first separator', () => {
    const resolved = new LlmProviderService().resolveModel({ modelReference: 'Local/meta-llama/Llama-3.1-8B' })

    expect(resolved.modelId).toBe('meta-llama/Llama-3.1-8B')
    expect(mocks.createAdapter).toHaveBeenCalledWith({
      apiKey: '',
      baseUrl: 'http://ai-box.lan:11434',
      contextTokens: CONTEXT_TOKENS_DEFAULT,
      idleUnloadSeconds: MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT,
      isThinkingEnabled: false,
      kind: LlmProviderKind.OLLAMA,
      providerName: 'Local',
    })
  })

  it('hands the Ollama context length of the provider to the adapter', () => {
    mocks.settings.llmProviders = [provider({ ollama: { contextTokens: 4096 } })]

    new LlmProviderService().resolveModel({ modelReference: 'Local/llama3.1:latest' })

    expect(mocks.createAdapter).toHaveBeenCalledWith({
      apiKey: '',
      baseUrl: 'http://ai-box.lan:11434',
      contextTokens: 4096,
      idleUnloadSeconds: MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT,
      isThinkingEnabled: false,
      kind: LlmProviderKind.OLLAMA,
      providerName: 'Local',
    })
  })

  it('hands a Mac native provider its stored idle unload time', () => {
    mocks.settings.llmProviders = [macNativeProvider()]

    const resolved = new LlmProviderService().resolveModel({ modelReference: 'On this Mac/gemma-4-e4b_q4_0-it' })

    expect(resolved.modelId).toBe('gemma-4-e4b_q4_0-it')
    expect(mocks.createAdapter).toHaveBeenCalledWith({
      apiKey: '',
      baseUrl: '',
      contextTokens: CONTEXT_TOKENS_DEFAULT,
      idleUnloadSeconds: 120,
      isThinkingEnabled: false,
      kind: LlmProviderKind.MAC_NATIVE,
      providerName: 'On this Mac',
    })
  })

  it('hands a provider its thinking switch, off unless it stores otherwise', () => {
    mocks.settings.llmProviders = [provider()]

    new LlmProviderService().resolveModel({ modelReference: 'Local/llama3.1:latest' })

    expect(mocks.createAdapter).toHaveBeenLastCalledWith(expect.objectContaining({ isThinkingEnabled: false }))

    mocks.settings.llmProviders = [provider({ isThinkingEnabled: true })]

    new LlmProviderService().resolveModel({ modelReference: 'Local/llama3.1:latest' })

    expect(mocks.createAdapter).toHaveBeenLastCalledWith(expect.objectContaining({ isThinkingEnabled: true }))
  })

  it('tells two providers apart when both allow the same model id', () => {
    new LlmProviderService().resolveModel({ modelReference: 'Local/llama3.1:latest' })
    new LlmProviderService().resolveModel({ modelReference: 'Cloud/llama3.1:latest' })

    expect(mocks.createAdapter).toHaveBeenNthCalledWith(1, expect.objectContaining({ providerName: 'Local' }))
    expect(mocks.createAdapter).toHaveBeenNthCalledWith(2, expect.objectContaining({ providerName: 'Cloud' }))
  })

  it('rejects a model that its provider did not allow', () => {
    expect(() => {
      new LlmProviderService().resolveModel({ modelReference: 'Local/qwen2.5:7b' })
    }).toThrow('Model "Local/qwen2.5:7b" is not allowed. Allow it under Settings → General → Providers.')
    expect(mocks.createAdapter).not.toHaveBeenCalled()
  })

  it('rejects an unknown provider, a bare model id, and an empty reference', () => {
    const service = new LlmProviderService()

    expect(() => {
      service.resolveModel({ modelReference: 'Other/llama3.1:latest' })
    }).toThrow('is not allowed')
    expect(() => {
      service.resolveModel({ modelReference: 'llama3.1:latest' })
    }).toThrow('Model "llama3.1:latest" is not allowed')
    expect(() => {
      service.resolveModel({ modelReference: '' })
    }).toThrow('Model "" is not allowed')
    expect(mocks.createAdapter).not.toHaveBeenCalled()
  })
})

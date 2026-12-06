// Supplements: no llm-provider-util.contract.yaml exists on purpose.
// Covers: the "providerName/modelId" model reference (build, parse, allowed listing and
// allow-list check), effective model resolution (requested model over the default), provider
// lookup by id and by name, provider kinds (labels, default base URLs, named endpoints, API key
// use, the context length that Ollama and Mac native have: presence, where it is stored, resolved
// value and bounds, and the thinking switch: which kinds have one and its resolved value), the
// Mac native kind (its idle time and its context length: presence, resolved value, bounds, and the
// setters that keep the value already stored next to it), and the provider name rules (valid
// characters, uniqueness, numbered suggestions). This is a Vitest fallback because contract yaml
// cannot load this module: the contract runner imports its subject through Node's native loader,
// which cannot resolve the extensionless `#src/*` runtime imports this module relies on
// (`#src/shared/types` for the LlmProviderKind enum, `#src/shared/llm/llm-defaults`).
import { describe, expect, it } from 'vitest'

import {
  CONTEXT_TOKENS_DEFAULT,
  CONTEXT_TOKENS_MAX,
  CONTEXT_TOKENS_MIN,
  MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT,
  MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX,
  MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN,
} from '#src/shared/llm/llm-defaults'
import { LlmProviderUtil } from '#src/shared/llm/llm-provider-util'
import { type LlmProviderSettings, LlmProviderEndpoint, LlmProviderKind } from '#src/shared/types'

const provider = (overrides: Partial<LlmProviderSettings> = {}): LlmProviderSettings => {
  return {
    apiKey: '',
    allowedModels: [],
    baseUrl: '',
    id: 'p1',
    kind: LlmProviderKind.OLLAMA,
    name: 'Local',
    ...overrides,
  }
}

describe('LlmProviderUtil model reference', () => {
  it('builds the app-wide model name as provider name, slash, model id', () => {
    const reference = new LlmProviderUtil().buildModelReference({ modelId: 'llama3.1:latest', providerName: 'Local' })

    expect(reference).toBe('Local/llama3.1:latest')
  })

  it('keeps slashes inside a model id, because only the first slash separates', () => {
    const util = new LlmProviderUtil()
    const reference = util.buildModelReference({ modelId: 'meta-llama/Llama-3.1-8B', providerName: 'Cloud' })

    expect(reference).toBe('Cloud/meta-llama/Llama-3.1-8B')
    expect(util.parseModelReference({ modelReference: reference })).toEqual({
      modelId: 'meta-llama/Llama-3.1-8B',
      providerName: 'Cloud',
    })
  })

  it('parses a reference into its provider name and model id', () => {
    const parts = new LlmProviderUtil().parseModelReference({ modelReference: 'Local/llama3.1:latest' })

    expect(parts).toEqual({ modelId: 'llama3.1:latest', providerName: 'Local' })
  })

  it('returns undefined for an empty, separator-less, or half-empty reference', () => {
    const util = new LlmProviderUtil()

    expect(util.parseModelReference({ modelReference: '' })).toBeUndefined()
    expect(util.parseModelReference({ modelReference: 'llama3.1:latest' })).toBeUndefined()
    expect(util.parseModelReference({ modelReference: '/llama3.1:latest' })).toBeUndefined()
    expect(util.parseModelReference({ modelReference: 'Local/' })).toBeUndefined()
  })

  it('lists the allowed models of every provider as references, in order', () => {
    const references = new LlmProviderUtil().listAllowedModelReferences({
      providers: [
        provider({ allowedModels: ['llama3.1:latest', 'qwen2.5:7b'] }),
        provider({ allowedModels: [], id: 'p2', kind: LlmProviderKind.ANTHROPIC, name: 'Empty' }),
        provider({ allowedModels: ['claude-sonnet-4-5'], id: 'p3', kind: LlmProviderKind.ANTHROPIC, name: 'Cloud' }),
      ],
    })

    expect(references).toEqual(['Local/llama3.1:latest', 'Local/qwen2.5:7b', 'Cloud/claude-sonnet-4-5'])
  })

  it('lists nothing when there are no providers', () => {
    const references = new LlmProviderUtil().listAllowedModelReferences({ providers: [] })

    expect(references).toEqual([])
  })

  it('allows only models on the allow list of the named provider', () => {
    const providers = [provider({ allowedModels: ['llama3.1:latest'] })]
    const util = new LlmProviderUtil()

    expect(util.isModelReferenceAllowed({ modelReference: 'Local/llama3.1:latest', providers })).toBe(true)
    expect(util.isModelReferenceAllowed({ modelReference: 'Local/qwen2.5:7b', providers })).toBe(false)
    expect(util.isModelReferenceAllowed({ modelReference: 'Other/llama3.1:latest', providers })).toBe(false)
    expect(util.isModelReferenceAllowed({ modelReference: 'llama3.1:latest', providers })).toBe(false)
    expect(util.isModelReferenceAllowed({ modelReference: 'Local/llama3.1:latest', providers: [] })).toBe(false)
  })

  it('uses the requested model when given and falls back to the default otherwise', () => {
    const util = new LlmProviderUtil()

    expect(
      util.resolveEffectiveModelReference({
        defaultModelReference: 'Local/llama3.1:latest',
        requestedModelReference: 'Cloud/claude-sonnet-4-5',
      }),
    ).toBe('Cloud/claude-sonnet-4-5')
    expect(
      util.resolveEffectiveModelReference({
        defaultModelReference: 'Local/llama3.1:latest',
        requestedModelReference: '',
      }),
    ).toBe('Local/llama3.1:latest')
    expect(util.resolveEffectiveModelReference({ defaultModelReference: '', requestedModelReference: '' })).toBe('')
  })
})

describe('LlmProviderUtil provider lookup', () => {
  it('finds a provider by its id', () => {
    const cloud = provider({ id: 'p2', kind: LlmProviderKind.ANTHROPIC, name: 'Cloud' })
    const found = new LlmProviderUtil().findProviderById({ providerId: 'p2', providers: [provider(), cloud] })

    expect(found).toBe(cloud)
  })

  it('returns undefined for an unknown id', () => {
    const found = new LlmProviderUtil().findProviderById({ providerId: 'missing', providers: [provider()] })

    expect(found).toBeUndefined()
  })

  it('finds a provider by its exact name', () => {
    const local = provider()
    const util = new LlmProviderUtil()

    expect(util.findProviderByName({ providerName: 'Local', providers: [local] })).toBe(local)
    expect(util.findProviderByName({ providerName: 'local', providers: [local] })).toBeUndefined()
  })
})

describe('LlmProviderUtil provider kind', () => {
  it('lists the supported kinds', () => {
    expect(new LlmProviderUtil().listProviderKinds()).toEqual([
      LlmProviderKind.ANTHROPIC,
      LlmProviderKind.OLLAMA,
      LlmProviderKind.Z_AI,
    ])
  })

  it('labels each kind and knows its default base URL', () => {
    const util = new LlmProviderUtil()

    expect(util.getProviderKindLabel({ kind: LlmProviderKind.ANTHROPIC })).toBe('Anthropic')
    expect(util.getProviderKindLabel({ kind: LlmProviderKind.OLLAMA })).toBe('Ollama')
    expect(util.getProviderKindLabel({ kind: LlmProviderKind.Z_AI })).toBe('Z.ai')
    expect(util.getDefaultBaseUrl({ kind: LlmProviderKind.ANTHROPIC })).toBe('https://api.anthropic.com')
    expect(util.getDefaultBaseUrl({ kind: LlmProviderKind.OLLAMA })).toBe('http://localhost:11434')
    expect(util.getDefaultBaseUrl({ kind: LlmProviderKind.Z_AI })).toBe('https://api.z.ai/api/paas/v4')
  })

  it('tells the cloud kinds that need an API key apart from the local one', () => {
    const util = new LlmProviderUtil()

    expect(util.hasApiKey({ kind: LlmProviderKind.ANTHROPIC })).toBe(true)
    expect(util.hasApiKey({ kind: LlmProviderKind.Z_AI })).toBe(true)
    expect(util.hasApiKey({ kind: LlmProviderKind.OLLAMA })).toBe(false)
  })

  it('offers a context length to the local kinds only, Ollama and Mac native', () => {
    const util = new LlmProviderUtil()

    expect(util.hasContextTokens({ kind: LlmProviderKind.MAC_NATIVE })).toBe(true)
    expect(util.hasContextTokens({ kind: LlmProviderKind.OLLAMA })).toBe(true)
    expect(util.hasContextTokens({ kind: LlmProviderKind.ANTHROPIC })).toBe(false)
    expect(util.hasContextTokens({ kind: LlmProviderKind.Z_AI })).toBe(false)
  })

  it('resolves the stored context length of an Ollama provider, and the default when it has none', () => {
    const util = new LlmProviderUtil()

    expect(util.resolveContextTokens({ provider: provider() })).toBe(CONTEXT_TOKENS_DEFAULT)
    expect(util.resolveContextTokens({ provider: provider({ ollama: { contextTokens: 4096 } }) })).toBe(4096)
  })

  it('resolves the default context length for a kind that has none, whatever is stored next to it', () => {
    const util = new LlmProviderUtil()
    const cloud = provider({ kind: LlmProviderKind.Z_AI, ollama: { contextTokens: 4096 } })

    expect(util.resolveContextTokens({ provider: cloud })).toBe(CONTEXT_TOKENS_DEFAULT)
  })

  it('clamps a context length into the allowed range and passes one inside it unchanged', () => {
    const util = new LlmProviderUtil()

    expect(util.clampContextTokens({ tokens: -5 })).toBe(CONTEXT_TOKENS_MIN)
    expect(util.clampContextTokens({ tokens: CONTEXT_TOKENS_MIN })).toBe(CONTEXT_TOKENS_MIN)
    expect(util.clampContextTokens({ tokens: 4096 })).toBe(4096)
    expect(util.clampContextTokens({ tokens: CONTEXT_TOKENS_MAX })).toBe(CONTEXT_TOKENS_MAX)
    expect(util.clampContextTokens({ tokens: CONTEXT_TOKENS_MAX + 1 })).toBe(CONTEXT_TOKENS_MAX)
  })

  it('accepts a whole number of context tokens inside the allowed range only', () => {
    const util = new LlmProviderUtil()

    expect(util.isContextTokensValid({ tokens: CONTEXT_TOKENS_MIN })).toBe(true)
    expect(util.isContextTokensValid({ tokens: 4096 })).toBe(true)
    expect(util.isContextTokensValid({ tokens: CONTEXT_TOKENS_MAX })).toBe(true)
    expect(util.isContextTokensValid({ tokens: 0 })).toBe(false)
    expect(util.isContextTokensValid({ tokens: CONTEXT_TOKENS_MIN - 1 })).toBe(false)
    expect(util.isContextTokensValid({ tokens: CONTEXT_TOKENS_MAX + 1 })).toBe(false)
    expect(util.isContextTokensValid({ tokens: 4096.5 })).toBe(false)
    expect(util.isContextTokensValid({ tokens: Number.NaN })).toBe(false)
  })

  it('stores a context length where the kind of the provider keeps it, next to what is already there', () => {
    const util = new LlmProviderUtil()
    const macNative = provider({
      kind: LlmProviderKind.MAC_NATIVE,
      macNative: { contextTokens: CONTEXT_TOKENS_DEFAULT, idleUnloadSeconds: 300 },
      name: 'This Mac',
    })

    expect(util.withContextTokens({ contextTokens: 4096, provider: provider() })).toEqual(
      provider({ ollama: { contextTokens: 4096 } }),
    )
    expect(util.withContextTokens({ contextTokens: 4096, provider: macNative })).toEqual({
      ...macNative,
      macNative: { contextTokens: 4096, idleUnloadSeconds: 300 },
    })
    expect(util.withIdleUnloadSeconds({ idleUnloadSeconds: 120, provider: macNative })).toEqual({
      ...macNative,
      macNative: { contextTokens: CONTEXT_TOKENS_DEFAULT, idleUnloadSeconds: 120 },
    })
  })

  it('fills the default of the other setting into a Mac native provider that has none yet', () => {
    const util = new LlmProviderUtil()
    const macNative = provider({ kind: LlmProviderKind.MAC_NATIVE, name: 'This Mac' })

    expect(util.withContextTokens({ contextTokens: 4096, provider: macNative })).toEqual({
      ...macNative,
      macNative: { contextTokens: 4096, idleUnloadSeconds: MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT },
    })
    expect(util.withIdleUnloadSeconds({ idleUnloadSeconds: 120, provider: macNative })).toEqual({
      ...macNative,
      macNative: { contextTokens: CONTEXT_TOKENS_DEFAULT, idleUnloadSeconds: 120 },
    })
  })

  it('leaves a provider of a kind that has no such setting alone', () => {
    const util = new LlmProviderUtil()
    const cloud = provider({ kind: LlmProviderKind.Z_AI, name: 'Cloud' })

    expect(util.withContextTokens({ contextTokens: 4096, provider: cloud })).toBe(cloud)
    expect(util.withIdleUnloadSeconds({ idleUnloadSeconds: 300, provider: cloud })).toBe(cloud)
  })
})

describe('LlmProviderUtil provider endpoint', () => {
  it('lists the named endpoints of a kind, its default first', () => {
    const util = new LlmProviderUtil()

    expect(util.listEndpoints({ kind: LlmProviderKind.Z_AI })).toEqual([
      { baseUrl: 'https://api.z.ai/api/paas/v4', endpoint: LlmProviderEndpoint.DEFAULT, label: 'Standard API' },
      {
        baseUrl: 'https://api.z.ai/api/coding/paas/v4',
        endpoint: LlmProviderEndpoint.CODING_PLAN,
        label: 'Coding Plan',
      },
    ])
    expect(util.listEndpoints({ kind: LlmProviderKind.ANTHROPIC })).toEqual([
      { baseUrl: 'https://api.anthropic.com', endpoint: LlmProviderEndpoint.DEFAULT, label: 'Default' },
    ])
    expect(util.listEndpoints({ kind: LlmProviderKind.OLLAMA })).toEqual([
      { baseUrl: 'http://localhost:11434', endpoint: LlmProviderEndpoint.DEFAULT, label: 'Default' },
    ])
  })

  it('knows the base URL of each named endpoint, and none for a custom one or one the kind lacks', () => {
    const util = new LlmProviderUtil()

    expect(util.getEndpointBaseUrl({ endpoint: LlmProviderEndpoint.DEFAULT, kind: LlmProviderKind.Z_AI })).toBe(
      'https://api.z.ai/api/paas/v4',
    )
    expect(util.getEndpointBaseUrl({ endpoint: LlmProviderEndpoint.CODING_PLAN, kind: LlmProviderKind.Z_AI })).toBe(
      'https://api.z.ai/api/coding/paas/v4',
    )
    expect(util.getEndpointBaseUrl({ endpoint: LlmProviderEndpoint.CUSTOM, kind: LlmProviderKind.Z_AI })).toBe('')
    expect(util.getEndpointBaseUrl({ endpoint: LlmProviderEndpoint.CODING_PLAN, kind: LlmProviderKind.OLLAMA })).toBe(
      '',
    )
  })

  it('names the endpoint a stored base URL points at', () => {
    const util = new LlmProviderUtil()

    expect(util.findEndpoint({ baseUrl: '', kind: LlmProviderKind.Z_AI })).toBe(LlmProviderEndpoint.DEFAULT)
    expect(util.findEndpoint({ baseUrl: 'https://api.z.ai/api/paas/v4', kind: LlmProviderKind.Z_AI })).toBe(
      LlmProviderEndpoint.DEFAULT,
    )
    expect(util.findEndpoint({ baseUrl: 'https://api.z.ai/api/coding/paas/v4', kind: LlmProviderKind.Z_AI })).toBe(
      LlmProviderEndpoint.CODING_PLAN,
    )
    expect(util.findEndpoint({ baseUrl: 'https://open.bigmodel.cn/api/paas/v4', kind: LlmProviderKind.Z_AI })).toBe(
      LlmProviderEndpoint.CUSTOM,
    )
    expect(util.findEndpoint({ baseUrl: 'http://ai-box.lan:11434', kind: LlmProviderKind.OLLAMA })).toBe(
      LlmProviderEndpoint.CUSTOM,
    )
    expect(util.findEndpoint({ baseUrl: 'https://api.z.ai/api/coding/paas/v4', kind: LlmProviderKind.OLLAMA })).toBe(
      LlmProviderEndpoint.CUSTOM,
    )
  })
})

describe('LlmProviderUtil provider name', () => {
  it('accepts a non-empty name without a slash, ignoring surrounding whitespace', () => {
    const util = new LlmProviderUtil()

    expect(util.isProviderNameValid({ name: 'Local' })).toBe(true)
    expect(util.isProviderNameValid({ name: '  Local  ' })).toBe(true)
  })

  it('rejects empty names and names containing the model reference separator', () => {
    const util = new LlmProviderUtil()

    expect(util.isProviderNameValid({ name: '' })).toBe(false)
    expect(util.isProviderNameValid({ name: '   ' })).toBe(false)
    expect(util.isProviderNameValid({ name: 'a/b' })).toBe(false)
  })

  it('sanitizes a stored name into a valid one: trimmed, separators replaced, kind label as fallback', () => {
    const util = new LlmProviderUtil()

    expect(util.sanitizeProviderName({ kind: LlmProviderKind.OLLAMA, name: '  Local  ' })).toBe('Local')
    expect(util.sanitizeProviderName({ kind: LlmProviderKind.OLLAMA, name: 'Local/Ollama' })).toBe('Local-Ollama')
    expect(util.sanitizeProviderName({ kind: LlmProviderKind.ANTHROPIC, name: '   ' })).toBe('Anthropic')
    expect(util.sanitizeProviderName({ kind: LlmProviderKind.Z_AI, name: '   ' })).toBe('Z.ai')
  })

  it('reports whether a name is already in use', () => {
    const util = new LlmProviderUtil()
    const providers = [provider()]

    expect(util.isProviderNameTaken({ name: 'Local', providers })).toBe(true)
    expect(util.isProviderNameTaken({ name: 'Cloud', providers })).toBe(false)
    expect(util.isProviderNameTaken({ name: 'Local', providers: [] })).toBe(false)
  })

  it('suggests the base name itself while it is free', () => {
    const util = new LlmProviderUtil()

    expect(util.suggestUniqueProviderName({ baseName: 'Ollama', providers: [] })).toBe('Ollama')
    expect(util.suggestUniqueProviderName({ baseName: 'Ollama', providers: [provider()] })).toBe('Ollama')
  })

  it('suggests the first free numbered variant once the base name is taken', () => {
    const util = new LlmProviderUtil()

    expect(util.suggestUniqueProviderName({ baseName: 'Ollama', providers: [provider({ name: 'Ollama' })] })).toBe(
      'Ollama 2',
    )
    expect(
      util.suggestUniqueProviderName({
        baseName: 'Ollama',
        providers: [provider({ name: 'Ollama' }), provider({ id: 'p2', name: 'Ollama 2' })],
      }),
    ).toBe('Ollama 3')
    expect(
      util.suggestUniqueProviderName({
        baseName: 'Ollama',
        providers: [provider({ name: 'Ollama' }), provider({ id: 'p2', name: 'Ollama 3' })],
      }),
    ).toBe('Ollama 2')
  })

  it('continues the numbering of a base name that already ends with a number', () => {
    const util = new LlmProviderUtil()

    expect(util.suggestUniqueProviderName({ baseName: 'Ollama 2', providers: [provider({ name: 'Ollama 2' })] })).toBe(
      'Ollama 3',
    )
    expect(
      util.suggestUniqueProviderName({
        baseName: 'Ollama 2',
        providers: [provider({ name: 'Ollama' }), provider({ id: 'p2', name: 'Ollama 2' })],
      }),
    ).toBe('Ollama 3')
  })
})

describe('LlmProviderUtil Mac native kind', () => {
  const macNativeProvider = (overrides: Partial<LlmProviderSettings> = {}): LlmProviderSettings => {
    return provider({ kind: LlmProviderKind.MAC_NATIVE, name: 'This Mac', ...overrides })
  }

  it('lists the Mac native kind only while the Mac supports it, between Anthropic and Ollama', () => {
    const util = new LlmProviderUtil()

    expect(util.listProviderKinds({ isMacNativeSupported: false })).toEqual([
      LlmProviderKind.ANTHROPIC,
      LlmProviderKind.OLLAMA,
      LlmProviderKind.Z_AI,
    ])
    expect(util.listProviderKinds({ isMacNativeSupported: true })).toEqual([
      LlmProviderKind.ANTHROPIC,
      LlmProviderKind.MAC_NATIVE,
      LlmProviderKind.OLLAMA,
      LlmProviderKind.Z_AI,
    ])
  })

  it('names the Mac native kind and gives it no base URL and no API key', () => {
    const util = new LlmProviderUtil()

    expect(util.getProviderKindLabel({ kind: LlmProviderKind.MAC_NATIVE })).toBe('Mac native')
    expect(util.getDefaultBaseUrl({ kind: LlmProviderKind.MAC_NATIVE })).toBe('')
    expect(util.hasApiKey({ kind: LlmProviderKind.MAC_NATIVE })).toBe(false)
  })

  it('resolves the stored context length of a Mac native provider, and the default for one that has none', () => {
    const util = new LlmProviderUtil()

    expect(util.resolveContextTokens({ provider: macNativeProvider() })).toBe(CONTEXT_TOKENS_DEFAULT)
    expect(
      util.resolveContextTokens({
        provider: macNativeProvider({ macNative: { contextTokens: 4096, idleUnloadSeconds: 300 } }),
      }),
    ).toBe(4096)
  })

  it('offers the idle unload seconds to the Mac native kind only', () => {
    const util = new LlmProviderUtil()

    expect(util.hasIdleUnloadSeconds({ kind: LlmProviderKind.MAC_NATIVE })).toBe(true)
    expect(util.hasIdleUnloadSeconds({ kind: LlmProviderKind.ANTHROPIC })).toBe(false)
    expect(util.hasIdleUnloadSeconds({ kind: LlmProviderKind.OLLAMA })).toBe(false)
    expect(util.hasIdleUnloadSeconds({ kind: LlmProviderKind.Z_AI })).toBe(false)
  })

  it('resolves the stored idle unload seconds, and the default for a provider that has none', () => {
    const util = new LlmProviderUtil()

    expect(util.resolveIdleUnloadSeconds({ provider: macNativeProvider() })).toBe(
      MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT,
    )
    expect(
      util.resolveIdleUnloadSeconds({
        provider: macNativeProvider({ macNative: { contextTokens: CONTEXT_TOKENS_DEFAULT, idleUnloadSeconds: 300 } }),
      }),
    ).toBe(300)
  })

  it('clamps idle unload seconds into the allowed range and passes one inside it unchanged', () => {
    const util = new LlmProviderUtil()

    expect(util.clampIdleUnloadSeconds({ seconds: 0 })).toBe(MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN)
    expect(util.clampIdleUnloadSeconds({ seconds: MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN - 1 })).toBe(
      MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN,
    )
    expect(util.clampIdleUnloadSeconds({ seconds: MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN })).toBe(
      MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN,
    )
    expect(util.clampIdleUnloadSeconds({ seconds: 300 })).toBe(300)
    expect(util.clampIdleUnloadSeconds({ seconds: MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX })).toBe(
      MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX,
    )
    expect(util.clampIdleUnloadSeconds({ seconds: MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX + 1 })).toBe(
      MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX,
    )
  })

  it('accepts a whole number of idle unload seconds inside the allowed range only', () => {
    const util = new LlmProviderUtil()

    expect(util.isIdleUnloadSecondsValid({ seconds: MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN })).toBe(true)
    expect(util.isIdleUnloadSecondsValid({ seconds: 300 })).toBe(true)
    expect(util.isIdleUnloadSecondsValid({ seconds: MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX })).toBe(true)
    expect(util.isIdleUnloadSecondsValid({ seconds: 0 })).toBe(false)
    expect(util.isIdleUnloadSecondsValid({ seconds: MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN - 1 })).toBe(false)
    expect(util.isIdleUnloadSecondsValid({ seconds: MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX + 1 })).toBe(false)
    expect(util.isIdleUnloadSecondsValid({ seconds: 300.5 })).toBe(false)
    expect(util.isIdleUnloadSecondsValid({ seconds: Number.NaN })).toBe(false)
  })
})

describe('LlmProviderUtil provider thinking', () => {
  it('offers the thinking switch to every kind but Anthropic, which never thinks for this app', () => {
    const util = new LlmProviderUtil()

    expect(util.hasThinking({ kind: LlmProviderKind.ANTHROPIC })).toBe(false)
    expect(util.hasThinking({ kind: LlmProviderKind.MAC_NATIVE })).toBe(true)
    expect(util.hasThinking({ kind: LlmProviderKind.OLLAMA })).toBe(true)
    expect(util.hasThinking({ kind: LlmProviderKind.Z_AI })).toBe(true)
  })

  it('resolves the thinking switch, off for a provider that has none', () => {
    const util = new LlmProviderUtil()

    expect(util.isThinkingEnabled({ provider: provider() })).toBe(false)
    expect(util.isThinkingEnabled({ provider: provider({ isThinkingEnabled: true }) })).toBe(true)
  })

  it('describes the switch for every kind, warning that the GLM models from 5.3 always think', () => {
    const util = new LlmProviderUtil()
    const descriptions = Object.values(LlmProviderKind).map((kind) => {
      return util.getThinkingDescription({ kind })
    })
    const hasEveryKindADescription = descriptions.every((description) => {
      return description.length > 0
    })

    expect(hasEveryKindADescription).toBe(true)
    expect(util.getThinkingDescription({ kind: LlmProviderKind.Z_AI })).toContain('GLM-5.3 and newer always think')
    expect(util.getThinkingDescription({ kind: LlmProviderKind.MAC_NATIVE })).toContain('The model is reloaded')
  })
})

// Supplements: no *.contract.yaml exists for this module on purpose.
// Covers: SettingsDal settings building for the multi-provider shape (schema v6): new-shape
// defaults fill-in, migration of a legacy single-connection settings file (v5 connection keys,
// and v4-era raw model ids) into one named provider whose models stay allowed, migration of a
// provider stored under the former kind, options field and default name of the Local kind,
// dropping of legacy keys and of default models that point at nothing allowed, normalization of
// stored providers (unusable entries dropped, missing fields filled, ids and names made unique,
// allow lists cleaned, the context length of Ollama and Local providers and the Local idle
// unload time defaulted when missing or unusable, clamped into range and dropped for other kinds,
// and the thinking switch stored only for a kind that has one and only while it is on),
// default models kept only while they are on an allow list, default models following a
// provider rename, and the response time switch, which is off unless it is stored as on. This
// is a Vitest fallback because contract yaml cannot express
// it: settings-dal transitively imports `electron` (`#src/main/util/constants` reads
// `app.isPackaged` during module evaluation), and contract mocks intercept unit calls, not
// module-load property reads on an npm package. `vi.mock('electron')` is hoisted above the
// imports by Vitest, keeping this test Node-runnable. The protected `_buildSettings` and
// `_migrateLegacySettings` are exposed through a test subclass; they are pure given their
// params, so no file system access happens. The file round trip runs the real `init()` and
// `update()` against a temporary settings file, with the file path injected through a subclass.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import { SettingsDal } from '#src/main/dal/settings-dal'
import {
  CONTEXT_TOKENS_DEFAULT,
  CONTEXT_TOKENS_MAX,
  CONTEXT_TOKENS_MIN,
  LLM_RESPONSE_TIMEOUT_DEFAULT_MS,
  LLM_RESPONSE_TIMEOUT_MAX_MS,
  LLM_RESPONSE_TIMEOUT_MIN_MS,
  LOCAL_IDLE_UNLOAD_SECONDS_DEFAULT,
  LOCAL_IDLE_UNLOAD_SECONDS_MAX,
  LOCAL_IDLE_UNLOAD_SECONDS_MIN,
} from '#src/shared/llm/llm-defaults'
import { type LlmProviderSettings, LlmProviderKind, type Settings } from '#src/shared/types'

vi.mock('electron', () => ({
  app: {
    getAppPath: vi.fn((): string => '/tmp/message-assistant-test'),
    getPath: vi.fn((): string => '/tmp/message-assistant-test'),
    isPackaged: false,
  },
}))

const ollamaProvider = (overrides: Partial<LlmProviderSettings> = {}): LlmProviderSettings => {
  return {
    apiKey: '',
    allowedModels: ['llama3.1:latest'],
    baseUrl: '',
    id: 'p-ollama',
    kind: LlmProviderKind.OLLAMA,
    name: 'Local',
    ollama: { contextTokens: CONTEXT_TOKENS_DEFAULT },
    ...overrides,
  }
}

const anthropicProvider = (overrides: Partial<LlmProviderSettings> = {}): LlmProviderSettings => {
  return {
    apiKey: 'sk-test-key',
    allowedModels: ['claude-sonnet-4-5'],
    baseUrl: '',
    id: 'p-anthropic',
    kind: LlmProviderKind.ANTHROPIC,
    name: 'Cloud',
    ...overrides,
  }
}

const zaiProvider = (overrides: Partial<LlmProviderSettings> = {}): LlmProviderSettings => {
  return {
    apiKey: 'zai-test-key',
    allowedModels: ['glm-5.4'],
    baseUrl: '',
    id: 'p-zai',
    kind: LlmProviderKind.Z_AI,
    name: 'Z.ai',
    ...overrides,
  }
}

const localProvider = (overrides: Partial<LlmProviderSettings> = {}): LlmProviderSettings => {
  return {
    apiKey: '',
    allowedModels: [],
    baseUrl: '',
    id: 'p-native',
    kind: LlmProviderKind.LOCAL,
    local: { contextTokens: CONTEXT_TOKENS_DEFAULT, idleUnloadSeconds: LOCAL_IDLE_UNLOAD_SECONDS_DEFAULT },
    name: 'Local',
    ...overrides,
  }
}

const twoProviderSettings = (overrides: Partial<Settings> = {}): Settings => {
  return {
    ...defaultSettings,
    askLlmModel: 'Local/llama3.1:latest',
    grammarLlmModel: 'Cloud/claude-sonnet-4-5',
    llmProviders: [ollamaProvider(), anthropicProvider()],
    ...overrides,
  }
}

const defaultSettings: Settings = {
  askLlmModel: '',
  askPrompt: '',
  askResponseTimeoutMs: LLM_RESPONSE_TIMEOUT_DEFAULT_MS,
  askShortcut: 'CommandOrControl+Shift+A',
  grammarLlmModel: '',
  grammarPromptEn: '',
  grammarPromptSr: '',
  grammarResponseTimeoutMs: LLM_RESPONSE_TIMEOUT_DEFAULT_MS,
  grammarShortcut: 'CommandOrControl+Shift+G',
  llmProviders: [ollamaProvider({ allowedModels: [], id: 'default', name: 'Ollama' })],
  schemaVersion: 6,
  shouldCloseToTray: false,
  shouldFixSerbianDiacritics: true,
  shouldLaunchAtLogin: false,
  shouldShowResponseTime: false,
  shouldStartHidden: true,
  theme: 'system',
}

// A settings.json from before providers had names (one shared connection): the connection keys
// are llmProvider/llmBaseUrl/llmApiKey and the function models are bare model ids.
const legacyConnectionParsed: Partial<Settings> & Record<string, unknown> = {
  askLlmModel: 'llama3.1',
  askPrompt: 'Answer like a support agent.',
  askResponseTimeoutMs: 120000,
  askShortcut: 'Alt+A',
  grammarLlmModel: 'claude-sonnet-4-5',
  grammarPromptEn: 'EN override prompt',
  grammarPromptSr: 'SR override prompt',
  grammarResponseTimeoutMs: 45000,
  grammarShortcut: 'Alt+G',
  llmApiKey: 'sk-test-key',
  llmBaseUrl: 'http://localhost:11434',
  llmProvider: LlmProviderKind.ANTHROPIC,
  schemaVersion: 5,
  shouldCloseToTray: true,
  shouldFixSerbianDiacritics: false,
  shouldLaunchAtLogin: true,
  shouldStartHidden: false,
  theme: 'light',
}

// A legacy settings.json (schemaVersion 4, from the app this project was built
// from): TTS-era keys that no longer exist in the Settings shape and no llm* connection keys
// yet. Unknown keys are dropped; same-named keys survive.
const legacyParsed: Partial<Settings> & Record<string, unknown> = {
  autoShortcut: 'CommandOrControl+Shift+R',
  fallbackLang: 'en',
  grammarLlmModel: 'llama3',
  grammarPromptEn: 'EN legacy prompt',
  grammarShortcut: 'Alt+G',
  historyLimit: 10,
  maxChars: 1234,
  rate: 1.5,
  schemaVersion: 4,
  shouldBleepWhileLoadingModel: false,
  shouldCleanText: true,
  shouldCloseToTray: true,
  shouldStartHidden: false,
  stopShortcut: 'CommandOrControl+Shift+Q',
  theme: 'dark',
}

// A settings.json written while the Local provider was still the "Mac native" provider: the kind,
// the options field and the default provider name carry the old names.
const legacyLocalProvider = {
  allowedModels: ['gemma-4-12b-it-qat-q4_0', 'gemma-4-e4b_q4_0-it'],
  apiKey: '',
  baseUrl: '',
  id: 'p-native',
  kind: 'MAC_NATIVE',
  macNative: { contextTokens: 4096, idleUnloadSeconds: 120 },
  name: 'Mac native',
}

const legacyLocalProviderParsed: Record<string, unknown> = {
  askLlmModel: 'Mac native/gemma-4-e4b_q4_0-it',
  grammarLlmModel: 'Mac native/gemma-4-12b-it-qat-q4_0',
  llmProviders: [anthropicProvider(), legacyLocalProvider],
}

const migratedLocalProvider = (overrides: Partial<LlmProviderSettings> = {}): LlmProviderSettings => {
  return localProvider({
    allowedModels: ['gemma-4-12b-it-qat-q4_0', 'gemma-4-e4b_q4_0-it'],
    local: { contextTokens: 4096, idleUnloadSeconds: 120 },
    ...overrides,
  })
}

class TestSettingsDal extends SettingsDal {
  buildSettingsForTest(params: { defaults: Settings; parsed: Partial<Settings> }): Settings {
    return this._buildSettings(params)
  }

  migrateLegacySettingsForTest(params: { stored: unknown }): Partial<Settings> {
    return this._migrateLegacySettings({
      stored: params.stored as Partial<Settings> & Record<string, unknown>,
    })
  }

  loadForTest(params: { defaults: Settings; stored: unknown }): Settings {
    return this._buildSettings({
      defaults: params.defaults,
      parsed: this._migrateLegacySettings({
        stored: params.stored as Partial<Settings> & Record<string, unknown>,
      }),
    })
  }
}

describe('SettingsDal default model references', () => {
  it('keeps default models that point at an allowed model of the named provider', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: {
        askLlmModel: 'Local/llama3.1:latest',
        grammarLlmModel: 'Cloud/claude-sonnet-4-5',
        llmProviders: [ollamaProvider(), anthropicProvider()],
      },
    })

    expect(built.grammarLlmModel).toBe('Cloud/claude-sonnet-4-5')
    expect(built.askLlmModel).toBe('Local/llama3.1:latest')
  })

  it('clears a default model that is not on any allow list', () => {
    const cases: Partial<Settings>[] = [
      { askLlmModel: 'Local/qwen2.5:7b', llmProviders: [ollamaProvider()] },
      { askLlmModel: 'Gone/llama3.1:latest', llmProviders: [ollamaProvider()] },
      { askLlmModel: 'llama3.1:latest', llmProviders: [ollamaProvider()] },
      { askLlmModel: 'Local/', llmProviders: [ollamaProvider()] },
      { askLlmModel: 'Local/llama3.1:latest', llmProviders: [] },
    ]
    const results = cases.map((parsed) => {
      return new TestSettingsDal().buildSettingsForTest({ defaults: defaultSettings, parsed }).askLlmModel
    })

    expect(results).toEqual(['', '', '', '', ''])
  })

  it('clears a default model when its model is removed from the allow list or its provider removed', () => {
    const dal = new TestSettingsDal()
    const withoutModel = dal.buildSettingsForTest({
      defaults: twoProviderSettings(),
      parsed: { llmProviders: [ollamaProvider({ allowedModels: [] }), anthropicProvider()] },
    })
    const withoutOllama = dal.buildSettingsForTest({
      defaults: twoProviderSettings(),
      parsed: { llmProviders: [anthropicProvider()] },
    })
    const withoutAnthropic = dal.buildSettingsForTest({
      defaults: twoProviderSettings(),
      parsed: { llmProviders: [ollamaProvider()] },
    })

    expect(withoutModel.askLlmModel).toBe('')
    expect(withoutModel.grammarLlmModel).toBe('Cloud/claude-sonnet-4-5')
    expect(withoutOllama.askLlmModel).toBe('')
    expect(withoutOllama.grammarLlmModel).toBe('Cloud/claude-sonnet-4-5')
    expect(withoutAnthropic.askLlmModel).toBe('Local/llama3.1:latest')
    expect(withoutAnthropic.grammarLlmModel).toBe('')
  })

  it('moves default models along when a provider is renamed', () => {
    const current = twoProviderSettings()
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: current,
      parsed: {
        llmProviders: [ollamaProvider({ name: 'Laptop' }), anthropicProvider({ name: 'Work Claude' })],
      },
    })

    expect(built.askLlmModel).toBe('Laptop/llama3.1:latest')
    expect(built.grammarLlmModel).toBe('Work Claude/claude-sonnet-4-5')
  })

  it('follows the provider identity when two providers swap names', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: twoProviderSettings(),
      parsed: {
        llmProviders: [ollamaProvider({ name: 'Cloud' }), anthropicProvider({ name: 'Local' })],
      },
    })

    expect(built.askLlmModel).toBe('Cloud/llama3.1:latest')
    expect(built.grammarLlmModel).toBe('Local/claude-sonnet-4-5')
  })
})

describe('SettingsDal stored provider normalization', () => {
  it('drops entries that are not usable and keeps the valid ones in order', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: {
        llmProviders: [
          null,
          'Ollama',
          { apiKey: 'sk', id: 'p-x', kind: 'GEMINI', name: 'Gemini' },
          anthropicProvider(),
          ollamaProvider(),
        ] as unknown as LlmProviderSettings[],
      },
    })

    expect(
      built.llmProviders.map((provider) => {
        return provider.id
      }),
    ).toEqual(['p-anthropic', 'p-ollama'])
  })

  it('fills missing connection fields and gives a provider without a name its kind label', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: {
        llmProviders: [{ id: 'p-x', kind: LlmProviderKind.ANTHROPIC }] as LlmProviderSettings[],
      },
    })

    expect(built.llmProviders).toEqual([
      { apiKey: '', allowedModels: [], baseUrl: '', id: 'p-x', kind: LlmProviderKind.ANTHROPIC, name: 'Anthropic' },
    ])
  })

  it('keeps a stored Z.ai provider with its key, base URL and allowed models', () => {
    const stored = zaiProvider({ baseUrl: 'https://api.z.ai/api/coding/paas/v4' })
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: { grammarLlmModel: 'Z.ai/glm-5.4', llmProviders: [stored] },
    })

    expect(built.llmProviders).toEqual([stored])
    expect(built.grammarLlmModel).toBe('Z.ai/glm-5.4')
  })

  it('gives providers without an id, or with a repeated id, a fresh unique id', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: {
        llmProviders: [
          ollamaProvider({ id: '' }),
          ollamaProvider({ id: '' }),
          anthropicProvider(),
          anthropicProvider(),
        ],
      },
    })
    const ids = built.llmProviders.map((provider) => {
      return provider.id
    })

    expect(ids.slice(2)).toEqual(['p-anthropic', expect.stringMatching(/^[0-9a-f-]{36}$/)])
    expect(
      ids.slice(0, 2).every((id) => {
        return id !== ''
      }),
    ).toBe(true)
    expect(new Set(ids).size).toBe(4)
  })

  it('numbers later duplicates so every provider keeps a unique name', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: {
        llmProviders: [
          ollamaProvider({ name: ' Ollama ' }),
          anthropicProvider({ name: 'Ollama' }),
          anthropicProvider({ id: 'p-3', name: 'Ollama 2' }),
          anthropicProvider({ id: 'p-4', name: 'Ollama 3' }),
          anthropicProvider({ id: 'p-5', name: 'Ollama' }),
        ],
      },
    })

    expect(
      built.llmProviders.map((provider) => {
        return provider.name
      }),
    ).toEqual(['Ollama', 'Ollama 2', 'Ollama 3', 'Ollama 4', 'Ollama 5'])
  })

  it('replaces the separator in a stored name so model references stay unambiguous', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: { llmProviders: [ollamaProvider({ name: 'a/b' })] },
    })

    expect(built.llmProviders[0]?.name).toBe('a-b')
  })

  it('trims, drops empty entries of, and dedupes an allow list', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: {
        llmProviders: [
          ollamaProvider({ allowedModels: [' llama3 ', '', 'llama3', 42, 'qwen2.5:7b', null] as string[] }),
          anthropicProvider({ allowedModels: 'not-a-list' as unknown as string[] }),
        ],
      },
    })

    expect(
      built.llmProviders.map((provider) => {
        return provider.allowedModels
      }),
    ).toEqual([['llama3', 'qwen2.5:7b'], []])
  })

  it('fills the default context length into an Ollama provider that has none', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: { llmProviders: [ollamaProvider({ ollama: undefined })] },
    })

    expect(built.llmProviders).toStrictEqual([ollamaProvider()])
  })

  it('keeps the stored context length of an Ollama provider', () => {
    const stored = ollamaProvider({ ollama: { contextTokens: 4096 } })
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: { llmProviders: [stored] },
    })

    expect(built.llmProviders).toStrictEqual([stored])
  })

  it('clamps a stored context length into the allowed range and floors a fraction', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: {
        llmProviders: [
          ollamaProvider({ id: 'p-low', ollama: { contextTokens: 8 } }),
          ollamaProvider({ id: 'p-negative', ollama: { contextTokens: -5 } }),
          ollamaProvider({ id: 'p-high', ollama: { contextTokens: 99999999999 } }),
          ollamaProvider({ id: 'p-fraction', ollama: { contextTokens: 4096.7 } }),
        ],
      },
    })
    const contextTokens = built.llmProviders.map((provider) => {
      return provider.ollama?.contextTokens
    })

    expect(contextTokens).toEqual([CONTEXT_TOKENS_MIN, CONTEXT_TOKENS_MIN, CONTEXT_TOKENS_MAX, 4096])
  })

  it('re-defaults a context length that is not a usable number', () => {
    const storedValues: unknown[] = ['4096', Number.NaN, undefined, null]
    const providers = [
      ...storedValues.map((storedValue, index) => {
        return { id: `p-${String(index)}`, kind: LlmProviderKind.OLLAMA, ollama: { contextTokens: storedValue } }
      }),
      { id: 'p-empty', kind: LlmProviderKind.OLLAMA, ollama: {} },
      { id: 'p-text', kind: LlmProviderKind.OLLAMA, ollama: 'large' },
      { id: 'p-null', kind: LlmProviderKind.OLLAMA, ollama: null },
    ]
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: { llmProviders: providers } as unknown as Partial<Settings>,
    })
    const contextTokens = built.llmProviders.map((provider) => {
      return provider.ollama?.contextTokens
    })

    expect(contextTokens).toEqual(providers.map(() => CONTEXT_TOKENS_DEFAULT))
  })

  it('drops stored Ollama options from a provider of another kind', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: { llmProviders: [anthropicProvider({ ollama: { contextTokens: 4096 } })] },
    })

    expect(built.llmProviders).toStrictEqual([anthropicProvider()])
  })
})

// what a Local provider ends up with under `local` when it stores the given value there
const buildLocalOptions = (stored: unknown): LlmProviderSettings['local'] | undefined => {
  const built = new TestSettingsDal().buildSettingsForTest({
    defaults: defaultSettings,
    parsed: {
      llmProviders: [
        {
          apiKey: '',
          allowedModels: [],
          baseUrl: '',
          id: 'p-native',
          kind: LlmProviderKind.LOCAL,
          local: stored,
        } as unknown as LlmProviderSettings,
      ],
    },
  })

  return built.llmProviders[0]?.local
}

describe('SettingsDal Local idle unload seconds', () => {
  const buildWithIdleUnloadSeconds = (storedValues: unknown[]): (number | undefined)[] => {
    return storedValues.map((stored) => {
      return buildLocalOptions(stored)?.idleUnloadSeconds
    })
  }

  it('fills the default idle unload time into a Local provider that stores none, or nothing usable', () => {
    const storedValues: unknown[] = [
      undefined,
      null,
      'soon',
      {},
      { idleUnloadSeconds: '60' },
      { idleUnloadSeconds: null },
      { idleUnloadSeconds: Number.NaN },
      { idleUnloadSeconds: Number.POSITIVE_INFINITY },
    ]

    expect(buildWithIdleUnloadSeconds(storedValues)).toEqual(
      storedValues.map(() => {
        return LOCAL_IDLE_UNLOAD_SECONDS_DEFAULT
      }),
    )
  })

  it('keeps a stored idle unload time that lies inside the allowed range, both bounds included', () => {
    const storedValues = [LOCAL_IDLE_UNLOAD_SECONDS_MIN, 120, LOCAL_IDLE_UNLOAD_SECONDS_MAX]

    expect(
      buildWithIdleUnloadSeconds([
        { idleUnloadSeconds: LOCAL_IDLE_UNLOAD_SECONDS_MIN },
        { idleUnloadSeconds: 120 },
        { idleUnloadSeconds: LOCAL_IDLE_UNLOAD_SECONDS_MAX },
      ]),
    ).toEqual(storedValues)
  })

  it('clamps a stored idle unload time into the allowed range and floors a fraction', () => {
    const built = buildWithIdleUnloadSeconds([
      { idleUnloadSeconds: 1 },
      { idleUnloadSeconds: -30 },
      { idleUnloadSeconds: 9.9 },
      { idleUnloadSeconds: 30.7 },
      { idleUnloadSeconds: 7200 },
      { idleUnloadSeconds: 9999999 },
    ])

    expect(built).toEqual([
      LOCAL_IDLE_UNLOAD_SECONDS_MIN,
      LOCAL_IDLE_UNLOAD_SECONDS_MIN,
      LOCAL_IDLE_UNLOAD_SECONDS_MIN,
      30,
      LOCAL_IDLE_UNLOAD_SECONDS_MAX,
      LOCAL_IDLE_UNLOAD_SECONDS_MAX,
    ])
  })

  it('keeps a stored Local provider whole', () => {
    const stored = localProvider({
      allowedModels: ['alpha', 'beta'],
      local: { contextTokens: 4096, idleUnloadSeconds: 120 },
    })

    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: { llmProviders: [stored] },
    })

    expect(built.llmProviders).toStrictEqual([stored])
  })

  it('gives a Local provider without a name its kind label, next to the defaulted idle unload time', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: {
        llmProviders: [{ id: 'p-native', kind: LlmProviderKind.LOCAL } as LlmProviderSettings],
      },
    })

    expect(built.llmProviders).toStrictEqual([localProvider()])
  })

  it('keeps the idle unload time on Local providers only', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: {
        llmProviders: [
          anthropicProvider({ local: { contextTokens: 4096, idleUnloadSeconds: 120 } }),
          ollamaProvider({ local: { contextTokens: 4096, idleUnloadSeconds: 120 } }),
          zaiProvider({ local: { contextTokens: 4096, idleUnloadSeconds: 120 } }),
        ],
      },
    })

    expect(built.llmProviders).toStrictEqual([anthropicProvider(), ollamaProvider(), zaiProvider()])
  })

  it('drops stored Ollama options from a Local provider', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: { llmProviders: [localProvider({ ollama: { contextTokens: 4096 } })] },
    })

    expect(built.llmProviders).toStrictEqual([localProvider()])
  })
})

describe('SettingsDal Local context length', () => {
  const buildWithContextTokens = (storedValues: unknown[]): (number | undefined)[] => {
    return storedValues.map((stored) => {
      return buildLocalOptions(stored)?.contextTokens
    })
  }

  it('fills the default context length into a Local provider that stores none, or nothing usable', () => {
    const storedValues: unknown[] = [
      undefined,
      null,
      'soon',
      {},
      { contextTokens: '4096' },
      { contextTokens: null },
      { contextTokens: Number.NaN },
      { contextTokens: Number.POSITIVE_INFINITY },
    ]

    expect(buildWithContextTokens(storedValues)).toEqual(
      storedValues.map(() => {
        return CONTEXT_TOKENS_DEFAULT
      }),
    )
  })

  it('keeps a stored context length that lies inside the allowed range, both bounds included', () => {
    const storedValues = [CONTEXT_TOKENS_MIN, 4096, CONTEXT_TOKENS_MAX]
    const options = storedValues.map((contextTokens) => {
      return { contextTokens }
    })

    expect(buildWithContextTokens(options)).toEqual(storedValues)
  })

  it('clamps a stored context length into the allowed range and floors a fraction', () => {
    const built = buildWithContextTokens([
      { contextTokens: 8 },
      { contextTokens: -5 },
      { contextTokens: 4096.7 },
      { contextTokens: 7200 },
      { contextTokens: 9999999 },
    ])

    expect(built).toEqual([CONTEXT_TOKENS_MIN, CONTEXT_TOKENS_MIN, 4096, 7200, CONTEXT_TOKENS_MAX])
  })

  it('keeps the context length next to the idle unload time, and the other way round', () => {
    expect(buildLocalOptions({ contextTokens: 4096, idleUnloadSeconds: 120 })).toEqual({
      contextTokens: 4096,
      idleUnloadSeconds: 120,
    })
  })

  it('drops a stored Local context length from providers of other kinds, which keep their own', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: {
        llmProviders: [
          anthropicProvider({ local: { contextTokens: 4096, idleUnloadSeconds: 120 } }),
          ollamaProvider({
            local: { contextTokens: 4096, idleUnloadSeconds: 120 },
            ollama: { contextTokens: 2048 },
          }),
        ],
      },
    })

    expect(built.llmProviders).toStrictEqual([anthropicProvider(), ollamaProvider({ ollama: { contextTokens: 2048 } })])
  })
})

describe('SettingsDal provider thinking', () => {
  it('keeps a thinking switch that is on, on the kinds that have one', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: {
        llmProviders: [
          ollamaProvider({ isThinkingEnabled: true }),
          zaiProvider({ isThinkingEnabled: true }),
          localProvider({ isThinkingEnabled: true }),
        ],
      },
    })

    expect(built.llmProviders).toStrictEqual([
      ollamaProvider({ isThinkingEnabled: true }),
      zaiProvider({ isThinkingEnabled: true }),
      localProvider({ isThinkingEnabled: true, name: 'Local 2' }),
    ])
  })

  it('stores no thinking switch for a provider that has it off, or something other than on', () => {
    const storedValues: unknown[] = [undefined, null, false, 'true', 1, {}, []]
    const builtProviders = storedValues.map((storedValue) => {
      const built = new TestSettingsDal().buildSettingsForTest({
        defaults: defaultSettings,
        parsed: {
          llmProviders: [zaiProvider({ isThinkingEnabled: storedValue } as unknown as Partial<LlmProviderSettings>)],
        },
      })

      return built.llmProviders[0]
    })

    expect(builtProviders).toStrictEqual(
      storedValues.map(() => {
        return zaiProvider()
      }),
    )
  })

  it('drops a stored thinking switch from Anthropic, which never thinks for this app', () => {
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: { llmProviders: [anthropicProvider({ isThinkingEnabled: true })] },
    })

    expect(built.llmProviders).toStrictEqual([anthropicProvider()])
  })
})

describe('SettingsDal legacy file migration', () => {
  it('turns the legacy shared connection into one provider named after its kind', () => {
    const migrated = new TestSettingsDal().migrateLegacySettingsForTest({ stored: legacyConnectionParsed })

    expect(migrated.llmProviders).toEqual([
      {
        apiKey: 'sk-test-key',
        allowedModels: ['claude-sonnet-4-5', 'llama3.1'],
        baseUrl: 'http://localhost:11434',
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        kind: LlmProviderKind.ANTHROPIC,
        name: 'Anthropic',
      },
    ])
    expect(migrated.grammarLlmModel).toBe('Anthropic/claude-sonnet-4-5')
    expect(migrated.askLlmModel).toBe('Anthropic/llama3.1')
    expect('llmProvider' in migrated).toBe(true)
  })

  it('loads a legacy shared-connection file with its models still selected and still allowed', () => {
    const built = new TestSettingsDal().loadForTest({ defaults: defaultSettings, stored: legacyConnectionParsed })

    expect(built.schemaVersion).toBe(6)
    expect(built.llmProviders).toEqual([
      {
        apiKey: 'sk-test-key',
        allowedModels: ['claude-sonnet-4-5', 'llama3.1'],
        baseUrl: 'http://localhost:11434',
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        kind: LlmProviderKind.ANTHROPIC,
        name: 'Anthropic',
      },
    ])
    expect(built.grammarLlmModel).toBe('Anthropic/claude-sonnet-4-5')
    expect(built.askLlmModel).toBe('Anthropic/llama3.1')
    expect(built.askPrompt).toBe('Answer like a support agent.')
    expect(built.askResponseTimeoutMs).toBe(120000)
    expect(built.askShortcut).toBe('Alt+A')
    expect(built.grammarPromptEn).toBe('EN override prompt')
    expect(built.grammarPromptSr).toBe('SR override prompt')
    expect(built.grammarResponseTimeoutMs).toBe(45000)
    expect(built.grammarShortcut).toBe('Alt+G')
    expect(built.shouldFixSerbianDiacritics).toBe(false)
    expect(built.shouldLaunchAtLogin).toBe(true)
    expect(built.theme).toBe('light')
    expect(Object.keys(built)).not.toContain('llmApiKey')
    expect(Object.keys(built)).not.toContain('llmBaseUrl')
    expect(Object.keys(built)).not.toContain('llmProvider')
  })

  it('defaults to Ollama when the legacy file has no usable provider kind', () => {
    const migrated = new TestSettingsDal().migrateLegacySettingsForTest({
      stored: { ...legacyConnectionParsed, llmApiKey: 42, llmBaseUrl: null, llmProvider: 'GEMINI' },
    })
    const [provider] = migrated.llmProviders ?? []

    expect(provider).toMatchObject({ apiKey: '', baseUrl: '', kind: LlmProviderKind.OLLAMA, name: 'Ollama' })
    expect(migrated.grammarLlmModel).toBe('Ollama/claude-sonnet-4-5')
  })

  it('keeps a LAN Ollama URL and both function models of a legacy Ollama file', () => {
    const built = new TestSettingsDal().loadForTest({
      defaults: defaultSettings,
      stored: {
        ...legacyConnectionParsed,
        askLlmModel: 'gpt-oss:120b',
        grammarLlmModel: 'gpt-oss:20b',
        llmApiKey: '',
        llmBaseUrl: 'http://ai-box.lan:11434',
        llmProvider: LlmProviderKind.OLLAMA,
      },
    })

    expect(built.llmProviders).toEqual([
      {
        apiKey: '',
        allowedModels: ['gpt-oss:20b', 'gpt-oss:120b'],
        baseUrl: 'http://ai-box.lan:11434',
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        kind: LlmProviderKind.OLLAMA,
        name: 'Ollama',
        ollama: { contextTokens: CONTEXT_TOKENS_DEFAULT },
      },
    ])
    expect(built.grammarLlmModel).toBe('Ollama/gpt-oss:20b')
    expect(built.askLlmModel).toBe('Ollama/gpt-oss:120b')
    expect(built.askResponseTimeoutMs).toBe(120000)
    expect(built.shouldLaunchAtLogin).toBe(true)
  })

  it('adopts a bare legacy model id into the default provider when the file has no connection keys', () => {
    const built = new TestSettingsDal().loadForTest({ defaults: defaultSettings, stored: legacyParsed })

    // the old TTS-era keys are gone and same-named keys survive the merge
    expect(Object.keys(built)).not.toContain('autoShortcut')
    expect(Object.keys(built)).not.toContain('rate')
    expect(built.grammarShortcut).toBe('Alt+G')
    expect(built.grammarPromptEn).toBe('EN legacy prompt')
    expect(built.shouldCloseToTray).toBe(true)
    expect(built.shouldStartHidden).toBe(false)
    expect(built.theme).toBe('dark')
    expect(built.schemaVersion).toBe(6)

    // the bare model id becomes an allowed model of the default provider
    expect(built.llmProviders).toEqual([
      {
        apiKey: '',
        allowedModels: ['llama3'],
        baseUrl: '',
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        kind: LlmProviderKind.OLLAMA,
        name: 'Ollama',
        ollama: { contextTokens: CONTEXT_TOKENS_DEFAULT },
      },
    ])
    expect(built.grammarLlmModel).toBe('Ollama/llama3')
    expect(built.askLlmModel).toBe('')
  })

  it('leaves a file that already has no providers empty instead of re-adding one', () => {
    const built = new TestSettingsDal().loadForTest({ defaults: defaultSettings, stored: { llmProviders: [] } })

    expect(built.llmProviders).toEqual([])
  })

  it('re-defaults a file that is not a settings object', () => {
    const results = [null, 42, 'oops', []].map((stored) => {
      return new TestSettingsDal().loadForTest({ defaults: defaultSettings, stored })
    })

    expect(results).toEqual([defaultSettings, defaultSettings, defaultSettings, defaultSettings])
  })
})

describe('SettingsDal Local provider rename migration', () => {
  it('moves a provider of the former kind over with its options, its default name and its default models', () => {
    const built = new TestSettingsDal().loadForTest({ defaults: defaultSettings, stored: legacyLocalProviderParsed })

    expect(built.llmProviders).toStrictEqual([anthropicProvider(), migratedLocalProvider()])
    expect(Object.keys(built.llmProviders[1])).not.toContain('macNative')
    expect(built.grammarLlmModel).toBe('Local/gemma-4-12b-it-qat-q4_0')
    expect(built.askLlmModel).toBe('Local/gemma-4-e4b_q4_0-it')
  })

  it('leaves the stored settings alone once no provider has the former kind', () => {
    const stored = { ...legacyLocalProviderParsed, llmProviders: [anthropicProvider(), localProvider()] }
    const migrated = new TestSettingsDal().migrateLegacySettingsForTest({ stored })

    expect(migrated).toStrictEqual(stored)
  })

  it('takes a numbered name, and moves the default models to it, while another provider is already named Local', () => {
    const built = new TestSettingsDal().loadForTest({
      defaults: defaultSettings,
      stored: { ...legacyLocalProviderParsed, llmProviders: [ollamaProvider(), legacyLocalProvider] },
    })

    expect(built.llmProviders).toStrictEqual([ollamaProvider(), migratedLocalProvider({ name: 'Local 2' })])
    expect(built.grammarLlmModel).toBe('Local 2/gemma-4-12b-it-qat-q4_0')
    expect(built.askLlmModel).toBe('Local 2/gemma-4-e4b_q4_0-it')
  })

  it('takes a numbered name while a provider of the former kind already carries the new name', () => {
    const built = new TestSettingsDal().loadForTest({
      defaults: defaultSettings,
      stored: {
        ...legacyLocalProviderParsed,
        llmProviders: [{ ...legacyLocalProvider, id: 'p-native-2', name: 'Local' }, legacyLocalProvider],
      },
    })

    expect(built.llmProviders).toStrictEqual([
      migratedLocalProvider({ id: 'p-native-2', name: 'Local' }),
      migratedLocalProvider({ name: 'Local 2' }),
    ])
    expect(built.grammarLlmModel).toBe('Local 2/gemma-4-12b-it-qat-q4_0')
    expect(built.askLlmModel).toBe('Local 2/gemma-4-e4b_q4_0-it')
  })

  it('moves a provider that carries a numbered former default name too, with its default models', () => {
    const built = new TestSettingsDal().loadForTest({
      defaults: defaultSettings,
      stored: {
        ...legacyLocalProviderParsed,
        grammarLlmModel: 'Mac native 2/gemma-4-e4b_q4_0-it',
        llmProviders: [legacyLocalProvider, { ...legacyLocalProvider, id: 'p-native-2', name: 'Mac native 2' }],
      },
    })

    expect(built.llmProviders).toStrictEqual([
      migratedLocalProvider(),
      migratedLocalProvider({ id: 'p-native-2', name: 'Local 2' }),
    ])
    expect(built.grammarLlmModel).toBe('Local 2/gemma-4-e4b_q4_0-it')
    expect(built.askLlmModel).toBe('Local/gemma-4-e4b_q4_0-it')
  })

  it('numbers every provider of the former kind behind a provider that is already named Local', () => {
    const built = new TestSettingsDal().loadForTest({
      defaults: defaultSettings,
      stored: {
        ...legacyLocalProviderParsed,
        llmProviders: [
          ollamaProvider(),
          legacyLocalProvider,
          { ...legacyLocalProvider, id: 'p-native-2', name: 'Mac native 2' },
        ],
      },
    })

    expect(built.llmProviders).toStrictEqual([
      ollamaProvider(),
      migratedLocalProvider({ name: 'Local 2' }),
      migratedLocalProvider({ id: 'p-native-2', name: 'Local 3' }),
    ])
    expect(built.grammarLlmModel).toBe('Local 2/gemma-4-12b-it-qat-q4_0')
  })

  it('keeps a name that only starts like a former default name', () => {
    const built = new TestSettingsDal().loadForTest({
      defaults: defaultSettings,
      stored: {
        ...legacyLocalProviderParsed,
        grammarLlmModel: 'Mac native lab/gemma-4-12b-it-qat-q4_0',
        llmProviders: [{ ...legacyLocalProvider, name: 'Mac native lab' }],
      },
    })

    expect(built.llmProviders).toStrictEqual([migratedLocalProvider({ name: 'Mac native lab' })])
    expect(built.grammarLlmModel).toBe('Mac native lab/gemma-4-12b-it-qat-q4_0')
  })

  it('keeps a name the user chose, with the default models that point at it', () => {
    const built = new TestSettingsDal().loadForTest({
      defaults: defaultSettings,
      stored: {
        ...legacyLocalProviderParsed,
        grammarLlmModel: 'My Mac/gemma-4-12b-it-qat-q4_0',
        llmProviders: [anthropicProvider(), { ...legacyLocalProvider, name: 'My Mac' }],
      },
    })

    expect(built.llmProviders).toStrictEqual([anthropicProvider(), migratedLocalProvider({ name: 'My Mac' })])
    expect(built.grammarLlmModel).toBe('My Mac/gemma-4-12b-it-qat-q4_0')
    expect(built.askLlmModel).toBe('')
  })

  it('leaves the default models of another provider alone, also while that provider carries the former name', () => {
    const built = new TestSettingsDal().loadForTest({
      defaults: defaultSettings,
      stored: {
        ...legacyLocalProviderParsed,
        askLlmModel: 'Mac native/llama3.1:latest',
        grammarLlmModel: 'Mac native/llama3.1:latest',
        llmProviders: [ollamaProvider({ name: 'Mac native' }), { ...legacyLocalProvider, name: 'My Mac' }],
      },
    })

    expect(built.llmProviders).toStrictEqual([
      ollamaProvider({ name: 'Mac native' }),
      migratedLocalProvider({ name: 'My Mac' }),
    ])
    expect(built.askLlmModel).toBe('Mac native/llama3.1:latest')
    expect(built.grammarLlmModel).toBe('Mac native/llama3.1:latest')
  })

  it('keeps options that are already stored under the new field', () => {
    const built = new TestSettingsDal().loadForTest({
      defaults: defaultSettings,
      stored: {
        ...legacyLocalProviderParsed,
        llmProviders: [{ ...legacyLocalProvider, local: { contextTokens: 2048, idleUnloadSeconds: 30 } }],
      },
    })

    expect(built.llmProviders).toStrictEqual([
      migratedLocalProvider({ local: { contextTokens: 2048, idleUnloadSeconds: 30 } }),
    ])
  })

  it('falls back to the default options for a provider of the former kind that stores nothing usable', () => {
    const storedOptions: unknown[] = ['garbage', undefined, null, { contextTokens: 'many', idleUnloadSeconds: 'soon' }]
    const builtProviders = storedOptions.map((storedMacNative) => {
      const built = new TestSettingsDal().loadForTest({
        defaults: defaultSettings,
        stored: {
          ...legacyLocalProviderParsed,
          llmProviders: [{ ...legacyLocalProvider, macNative: storedMacNative }],
        },
      })

      return built.llmProviders[0]
    })
    const expectedProvider = localProvider({ allowedModels: legacyLocalProvider.allowedModels })

    expect(builtProviders).toStrictEqual([expectedProvider, expectedProvider, expectedProvider, expectedProvider])
  })

  it('survives unusable entries next to the provider of the former kind', () => {
    const built = new TestSettingsDal().loadForTest({
      defaults: defaultSettings,
      stored: { ...legacyLocalProviderParsed, llmProviders: [null, 'junk', legacyLocalProvider] },
    })

    expect(built.llmProviders).toStrictEqual([migratedLocalProvider()])
    expect(built.grammarLlmModel).toBe('Local/gemma-4-12b-it-qat-q4_0')
  })

  it('keeps loading a file whose default models are null, the way it did before the rename', () => {
    const built = new TestSettingsDal().loadForTest({
      defaults: defaultSettings,
      stored: {
        ...legacyLocalProviderParsed,
        askLlmModel: null,
        askPrompt: 'Answer like a support agent.',
        grammarLlmModel: null,
      },
    })

    expect(built.llmProviders).toStrictEqual([anthropicProvider(), migratedLocalProvider()])
    expect(built.askLlmModel).toBe('')
    expect(built.grammarLlmModel).toBe('')
    expect(built.askPrompt).toBe('Answer like a support agent.')
  })
})

describe('SettingsDal other settings', () => {
  it('fills the defaults when the persisted settings are empty', () => {
    const built = new TestSettingsDal().buildSettingsForTest({ defaults: defaultSettings, parsed: {} })

    expect(built).toEqual(defaultSettings)
  })

  it('keeps the current providers when a patch does not touch them', () => {
    const current = twoProviderSettings()
    const built = new TestSettingsDal().buildSettingsForTest({ defaults: current, parsed: { theme: 'dark' } })

    expect(built.llmProviders).toBe(current.llmProviders)
    expect(built.grammarLlmModel).toBe('Cloud/claude-sonnet-4-5')
    expect(built.theme).toBe('dark')
  })

  it('falls back to the current providers when a patch carries a malformed provider list', () => {
    const current = twoProviderSettings()
    const built = new TestSettingsDal().buildSettingsForTest({
      defaults: current,
      parsed: { llmProviders: 'not-a-list' as unknown as LlmProviderSettings[] },
    })

    expect(built.llmProviders).toBe(current.llmProviders)
  })

  it('clamps persisted response timeouts into the allowed range', () => {
    const parsed: Partial<Settings> = {
      askResponseTimeoutMs: 5,
      grammarResponseTimeoutMs: 999999999,
    }
    const built = new TestSettingsDal().buildSettingsForTest({ defaults: defaultSettings, parsed })

    expect(built.askResponseTimeoutMs).toBe(LLM_RESPONSE_TIMEOUT_MIN_MS)
    expect(built.grammarResponseTimeoutMs).toBe(LLM_RESPONSE_TIMEOUT_MAX_MS)
  })

  it('re-defaults response timeouts that are not finite numbers', () => {
    const parsed: Partial<Settings> = {
      askResponseTimeoutMs: Number.NaN,
      grammarResponseTimeoutMs: 'soon' as unknown as number,
    }
    const built = new TestSettingsDal().buildSettingsForTest({ defaults: defaultSettings, parsed })

    expect(built.askResponseTimeoutMs).toBe(LLM_RESPONSE_TIMEOUT_DEFAULT_MS)
    expect(built.grammarResponseTimeoutMs).toBe(LLM_RESPONSE_TIMEOUT_DEFAULT_MS)
  })

  it('keeps the response time switch off unless it is stored as on', () => {
    const fromDefaults = new TestSettingsDal().buildSettingsForTest({ defaults: defaultSettings, parsed: {} })
    const switchedOn = new TestSettingsDal().buildSettingsForTest({
      defaults: defaultSettings,
      parsed: { shouldShowResponseTime: true },
    })
    const switchedOff = new TestSettingsDal().buildSettingsForTest({
      defaults: switchedOn,
      parsed: { shouldShowResponseTime: false },
    })

    expect(fromDefaults.shouldShowResponseTime).toBe(false)
    expect(switchedOn.shouldShowResponseTime).toBe(true)
    expect(switchedOff.shouldShowResponseTime).toBe(false)
  })
})

describe('SettingsDal file round trip', () => {
  it('migrates a legacy file on init, persists the new shape, and keeps defaults consistent across updates', () => {
    const directoryPath = fs.mkdtempSync(path.join(os.tmpdir(), 'message-assistant-settings-'))
    const filePath = path.join(directoryPath, 'settings.json')
    fs.writeFileSync(filePath, JSON.stringify(legacyConnectionParsed), 'utf8')
    const changes: Settings[] = []
    const dal = new TempFileSettingsDal(filePath)
    const unsubscribe = dal.onChange(() => {
      changes.push(dal.get())
    })

    const loaded = dal.init()
    const persistedAfterInit = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>
    const [onlyProvider] = loaded.llmProviders
    if (onlyProvider === undefined) {
      throw new Error('expected the migrated provider')
    }
    const updated = dal.update({ patch: { llmProviders: [{ ...onlyProvider, name: 'Renamed' }] } })
    const persistedAfterUpdate = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown
    unsubscribe()
    fs.rmSync(directoryPath, { force: true, recursive: true })

    expect(loaded.grammarLlmModel).toBe('Anthropic/claude-sonnet-4-5')
    expect(loaded.askLlmModel).toBe('Anthropic/llama3.1')
    expect(loaded.llmProviders[0]).toMatchObject({ baseUrl: 'http://localhost:11434', name: 'Anthropic' })
    expect(persistedAfterInit).toEqual(loaded)
    expect(updated.grammarLlmModel).toBe('Renamed/claude-sonnet-4-5')
    expect(updated.askLlmModel).toBe('Renamed/llama3.1')
    expect(persistedAfterUpdate).toEqual(updated)
    expect(changes).toEqual([updated])
  })

  it('moves a provider of the former Local kind over on init and persists the new shape', () => {
    const directoryPath = fs.mkdtempSync(path.join(os.tmpdir(), 'message-assistant-settings-'))
    const filePath = path.join(directoryPath, 'settings.json')
    fs.writeFileSync(filePath, JSON.stringify(legacyLocalProviderParsed), 'utf8')

    const dal = new TempFileSettingsDal(filePath)
    const loaded = dal.init()
    const reloaded = dal.init()
    const persistedAfterInit = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown
    fs.rmSync(directoryPath, { force: true, recursive: true })

    expect(loaded.llmProviders).toStrictEqual([anthropicProvider(), migratedLocalProvider()])
    expect(loaded.grammarLlmModel).toBe('Local/gemma-4-12b-it-qat-q4_0')
    expect(reloaded).toStrictEqual(loaded)
    expect(persistedAfterInit).toEqual(loaded)
    expect(JSON.stringify(persistedAfterInit)).not.toContain('MAC_NATIVE')
    expect(JSON.stringify(persistedAfterInit)).not.toContain('macNative')
  })

  it('starts from the defaults and persists them when the file does not exist yet', () => {
    const directoryPath = fs.mkdtempSync(path.join(os.tmpdir(), 'message-assistant-settings-'))
    const filePath = path.join(directoryPath, 'settings.json')

    const loaded = new TempFileSettingsDal(filePath).init()
    const persisted = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown
    fs.rmSync(directoryPath, { force: true, recursive: true })

    expect(loaded).toEqual(defaultSettings)
    expect(persisted).toEqual(loaded)
  })
})

class TempFileSettingsDal extends SettingsDal {
  protected readonly _filePath: string

  constructor(filePath: string) {
    super()
    this._filePath = filePath
  }

  protected _settingsFilePath(): string {
    return this._filePath
  }
}

import { singletonPattern } from '@beecode/msh-util/singleton/pattern'
import { typeUtil } from '@beecode/msh-util/type-util'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'

import { constant } from '#src/main/util/constants'
import { logger } from '#src/main/util/logger'
import { pathUtil } from '#src/main/util/path-util'
import {
  CONTEXT_TOKENS_DEFAULT,
  LLM_RESPONSE_TIMEOUT_MAX_MS,
  LLM_RESPONSE_TIMEOUT_MIN_MS,
  LOCAL_IDLE_UNLOAD_SECONDS_DEFAULT,
} from '#src/shared/llm/llm-defaults'
import { LlmProviderUtil } from '#src/shared/llm/llm-provider-util'
import { LlmProviderKind, type LlmProviderSettings, type Settings } from '#src/shared/types'

type StoredLlmProvider = Record<string, unknown> & { kind: LlmProviderKind }

type StoredSettings = Partial<Settings> & Record<string, unknown>

export class SettingsDal {
  readonly defaults: Settings

  protected _cache: Settings = structuredClone(constant().settings.defaultSettings)

  protected readonly _listeners = new Set<() => void>()

  protected readonly _llmProviderUtil = new LlmProviderUtil()

  protected readonly _numberSuffixRegex = /^ \d+$/

  constructor() {
    this.defaults = constant().settings.defaultSettings
  }

  init(): Settings {
    try {
      const raw = fs.readFileSync(this._settingsFilePath(), 'utf8')
      this._cache = this._buildSettings({
        defaults: constant().settings.defaultSettings,
        parsed: this._migrateLegacySettings({ stored: this._parseStoredSettings({ raw }) }),
      })
    } catch {
      this._cache = structuredClone(constant().settings.defaultSettings)
    }
    this._persistSettingsToDisk()

    return this._cache
  }

  get(): Settings {
    return this._cache
  }

  update(params: { patch: Partial<Settings> }): Settings {
    this._cache = this._buildSettings({ defaults: this._cache, parsed: params.patch })
    this._persistSettingsToDisk()
    this._listeners.forEach((cb) => {
      cb()
    })

    return this._cache
  }

  onChange(cb: () => void): () => void {
    this._listeners.add(cb)

    return () => {
      this._listeners.delete(cb)
    }
  }

  protected _settingsFilePath(): string {
    return pathUtil.userDataFile('settings.json')
  }

  protected _parseStoredSettings(params: { raw: string }): StoredSettings {
    const { raw } = params

    return JSON.parse(raw) as StoredSettings
  }

  protected _migrateLegacySettings(params: { stored: StoredSettings }): Partial<Settings> {
    const { stored } = params
    if (!this._isRecord(stored)) {
      return {}
    }
    if (!Array.isArray(stored.llmProviders)) {
      return this._migrateLegacyLlmConnection({ stored })
    }

    return this._migrateRenamedLocalProvider({ providers: stored.llmProviders, stored })
  }

  protected _migrateRenamedLocalProvider(params: {
    providers: LlmProviderSettings[]
    stored: StoredSettings
  }): Partial<Settings> {
    const { providers, stored } = params
    const hasFormerLocalProvider = providers.some((provider) => {
      return this._isFormerLocalProvider(provider)
    })
    if (!hasFormerLocalProvider) {
      return stored
    }
    const renamedProviderNames = this._resolveRenamedLocalProviderNames({ providers })

    return {
      ...stored,
      askLlmModel: this._migrateRenamedLocalModelReference({
        modelReference: stored.askLlmModel,
        renamedProviderNames,
      }),
      grammarLlmModel: this._migrateRenamedLocalModelReference({
        modelReference: stored.grammarLlmModel,
        renamedProviderNames,
      }),
      llmProviders: providers.map((provider) => {
        return this._migrateRenamedLocalProviderRecord({ provider, renamedProviderNames }) as LlmProviderSettings
      }),
    }
  }

  protected _isFormerDefaultLocalProvider(value: unknown): value is Record<string, unknown> {
    return (
      this._isFormerLocalProvider(value) &&
      this._replaceFormerDefaultProviderName({ name: this._coerceString({ value: value.name }) }) !== undefined
    )
  }

  protected _isFormerLocalProvider(value: unknown): value is Record<string, unknown> {
    return this._isRecord(value) && value.kind === constant().settings.legacyLocalProvider.kind
  }

  protected _resolveRenamedLocalProviderNames(params: { providers: LlmProviderSettings[] }): Map<string, string> {
    const { providers } = params
    const keptProviders = providers.filter((provider) => {
      return this._isRecord(provider) && !this._isFormerDefaultLocalProvider(provider)
    })

    return providers.reduce((renamedProviderNames, provider) => {
      if (!this._isFormerDefaultLocalProvider(provider)) {
        return renamedProviderNames
      }
      const formerName = this._coerceString({ value: provider.name })
      const baseName = this._replaceFormerDefaultProviderName({ name: formerName })
      if (baseName === undefined) {
        return renamedProviderNames
      }
      const renamedProviders = Array.from(renamedProviderNames, ([, providerName]) => {
        return { name: providerName } as LlmProviderSettings
      })
      const providerName = this._llmProviderUtil.suggestUniqueProviderName({
        baseName,
        providers: [...keptProviders, ...renamedProviders],
      })

      return new Map(renamedProviderNames).set(formerName, providerName)
    }, new Map<string, string>())
  }

  protected _replaceFormerDefaultProviderName(params: { name: string }): string | undefined {
    const { name } = params
    const { name: formerName } = constant().settings.legacyLocalProvider
    const providerKindLabel = this._llmProviderUtil.getProviderKindLabel({ kind: LlmProviderKind.LOCAL })
    if (name === formerName) {
      return providerKindLabel
    }
    const numberSuffix = name.slice(formerName.length)
    if (!name.startsWith(formerName) || !this._numberSuffixRegex.test(numberSuffix)) {
      return undefined
    }

    return `${providerKindLabel}${numberSuffix}`
  }

  protected _migrateRenamedLocalModelReference(params: {
    modelReference: string | undefined
    renamedProviderNames: Map<string, string>
  }): string | undefined {
    const { modelReference, renamedProviderNames } = params
    if (typeof modelReference !== 'string') {
      return modelReference
    }
    const reference = this._llmProviderUtil.parseModelReference({ modelReference })
    if (reference === undefined) {
      return modelReference
    }
    const renamedProviderName = renamedProviderNames.get(reference.providerName)
    if (renamedProviderName === undefined) {
      return modelReference
    }

    return this._llmProviderUtil.buildModelReference({ modelId: reference.modelId, providerName: renamedProviderName })
  }

  protected _migrateRenamedLocalProviderRecord(params: {
    provider: unknown
    renamedProviderNames: Map<string, string>
  }): unknown {
    const { provider, renamedProviderNames } = params
    if (!this._isFormerLocalProvider(provider)) {
      return provider
    }
    const { [constant().settings.legacyLocalProvider.optionsKey]: legacyOptions, ...rest } = provider
    const renamedProviderName = renamedProviderNames.get(this._coerceString({ value: rest.name }))

    return {
      ...rest,
      kind: LlmProviderKind.LOCAL,
      local: this._migratedLocalOptions({ legacyOptions, provider: rest }),
      name: this._migratedLocalProviderName({ provider: rest, renamedProviderName }),
    }
  }

  protected _migratedLocalOptions(params: { legacyOptions: unknown; provider: Record<string, unknown> }): unknown {
    const { legacyOptions, provider } = params
    if (this._isRecord(provider.local)) {
      return provider.local
    }

    return legacyOptions
  }

  protected _migratedLocalProviderName(params: {
    provider: Record<string, unknown>
    renamedProviderName: string | undefined
  }): unknown {
    const { provider, renamedProviderName } = params
    if (renamedProviderName === undefined) {
      return provider.name
    }

    return renamedProviderName
  }

  protected _migrateLegacyLlmConnection(params: { stored: StoredSettings }): Partial<Settings> {
    const { stored } = params
    const kind = this._resolveLegacyProviderKind({ legacyKind: stored.llmProvider })
    const providerName = this._llmProviderUtil.getProviderKindLabel({ kind })
    const legacyModelIds = [stored.grammarLlmModel, stored.askLlmModel].filter((legacyModel): legacyModel is string => {
      return typeof legacyModel === 'string' && legacyModel !== ''
    })

    return {
      ...stored,
      askLlmModel: this._buildLegacyModelReference({ legacyModel: stored.askLlmModel, providerName }),
      grammarLlmModel: this._buildLegacyModelReference({ legacyModel: stored.grammarLlmModel, providerName }),
      llmProviders: [
        {
          allowedModels: [...new Set(legacyModelIds)],
          apiKey: this._coerceString({ value: stored.llmApiKey }),
          baseUrl: this._coerceString({ value: stored.llmBaseUrl }),
          id: randomUUID(),
          kind,
          name: providerName,
        },
      ],
    }
  }

  protected _buildLegacyModelReference(params: { legacyModel: unknown; providerName: string }): string {
    const { legacyModel, providerName } = params
    if (typeof legacyModel !== 'string' || legacyModel === '') {
      return ''
    }

    return this._llmProviderUtil.buildModelReference({ modelId: legacyModel, providerName })
  }

  protected _resolveLegacyProviderKind(params: { legacyKind: unknown }): LlmProviderKind {
    const { legacyKind } = params
    if (this._isLlmProviderKind(legacyKind)) {
      return legacyKind
    }

    return LlmProviderKind.OLLAMA
  }

  protected _buildSettings(params: { defaults: Settings; parsed: Partial<Settings> }): Settings {
    const { defaults, parsed } = params
    const llmProviders = this._buildLlmProviders({ defaults, parsed })
    const modelReferences = this._renameModelReferences({
      askLlmModel: parsed.askLlmModel ?? defaults.askLlmModel,
      grammarLlmModel: parsed.grammarLlmModel ?? defaults.grammarLlmModel,
      previousProviders: defaults.llmProviders,
      providers: llmProviders,
    })

    return {
      askLlmModel: this._resolveDefaultModelReference({
        modelReference: modelReferences.askLlmModel,
        providers: llmProviders,
      }),
      askPrompt: parsed.askPrompt ?? defaults.askPrompt,
      askResponseTimeoutMs: this._resolveResponseTimeoutMs({
        defaultMs: defaults.askResponseTimeoutMs,
        parsedMs: parsed.askResponseTimeoutMs,
      }),
      askShortcut: parsed.askShortcut ?? defaults.askShortcut,
      grammarLlmModel: this._resolveDefaultModelReference({
        modelReference: modelReferences.grammarLlmModel,
        providers: llmProviders,
      }),
      grammarPromptEn: parsed.grammarPromptEn ?? defaults.grammarPromptEn,
      grammarPromptSr: parsed.grammarPromptSr ?? defaults.grammarPromptSr,
      grammarResponseTimeoutMs: this._resolveResponseTimeoutMs({
        defaultMs: defaults.grammarResponseTimeoutMs,
        parsedMs: parsed.grammarResponseTimeoutMs,
      }),
      grammarShortcut: parsed.grammarShortcut ?? defaults.grammarShortcut,
      llmProviders,
      schemaVersion: constant().settings.currentSchemaVersion,
      shouldCloseToTray: parsed.shouldCloseToTray ?? defaults.shouldCloseToTray,
      shouldFixSerbianDiacritics: parsed.shouldFixSerbianDiacritics ?? defaults.shouldFixSerbianDiacritics,
      shouldLaunchAtLogin: parsed.shouldLaunchAtLogin ?? defaults.shouldLaunchAtLogin,
      shouldShowResponseTime: parsed.shouldShowResponseTime ?? defaults.shouldShowResponseTime,
      shouldStartHidden: parsed.shouldStartHidden ?? defaults.shouldStartHidden,
      theme: parsed.theme ?? defaults.theme,
    }
  }

  protected _buildLlmProviders(params: { defaults: Settings; parsed: Partial<Settings> }): LlmProviderSettings[] {
    const { defaults, parsed } = params
    const storedProviders = parsed.llmProviders
    if (!Array.isArray(storedProviders)) {
      return defaults.llmProviders
    }

    return storedProviders.reduce<LlmProviderSettings[]>((providers, storedProvider) => {
      if (!this._isStoredLlmProvider(storedProvider)) {
        return providers
      }

      return [...providers, this._normalizeLlmProvider({ provider: storedProvider, providers })]
    }, [])
  }

  protected _isStoredLlmProvider(value: unknown): value is StoredLlmProvider {
    if (!this._isRecord(value)) {
      return false
    }

    return this._isLlmProviderKind(value.kind)
  }

  protected _isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  }

  protected _isLlmProviderKind(value: unknown): value is LlmProviderKind {
    return (
      value === LlmProviderKind.ANTHROPIC ||
      value === LlmProviderKind.LOCAL ||
      value === LlmProviderKind.OLLAMA ||
      value === LlmProviderKind.Z_AI
    )
  }

  protected _normalizeLlmProvider(params: {
    provider: StoredLlmProvider
    providers: LlmProviderSettings[]
  }): LlmProviderSettings {
    const { provider, providers } = params
    const baseName = this._llmProviderUtil.sanitizeProviderName({
      kind: provider.kind,
      name: this._coerceString({ value: provider.name }),
    })

    const normalizedProvider: LlmProviderSettings = {
      allowedModels: this._uniqueStrings({ values: provider.allowedModels }),
      apiKey: this._coerceString({ value: provider.apiKey }),
      baseUrl: this._coerceString({ value: provider.baseUrl }),
      id: this._resolveUniqueProviderId({ providerId: this._coerceString({ value: provider.id }), providers }),
      kind: provider.kind,
      name: this._llmProviderUtil.suggestUniqueProviderName({ baseName, providers }),
    }

    return this._withIdleUnloadSeconds({
      normalizedProvider: this._withContextTokens({
        normalizedProvider: this._withThinking({ normalizedProvider, provider }),
        provider,
      }),
      provider,
    })
  }

  protected _withThinking(params: {
    normalizedProvider: LlmProviderSettings
    provider: StoredLlmProvider
  }): LlmProviderSettings {
    const { normalizedProvider, provider } = params
    if (!this._llmProviderUtil.hasThinking({ kind: provider.kind }) || provider.isThinkingEnabled !== true) {
      return normalizedProvider
    }

    return { ...normalizedProvider, isThinkingEnabled: true }
  }

  protected _withContextTokens(params: {
    normalizedProvider: LlmProviderSettings
    provider: StoredLlmProvider
  }): LlmProviderSettings {
    const { normalizedProvider, provider } = params
    if (!this._llmProviderUtil.hasContextTokens({ kind: provider.kind })) {
      return normalizedProvider
    }

    return this._llmProviderUtil.withContextTokens({
      contextTokens: this._resolveContextTokens({ provider }),
      provider: normalizedProvider,
    })
  }

  protected _withIdleUnloadSeconds(params: {
    normalizedProvider: LlmProviderSettings
    provider: StoredLlmProvider
  }): LlmProviderSettings {
    const { normalizedProvider, provider } = params
    if (!this._llmProviderUtil.hasIdleUnloadSeconds({ kind: provider.kind })) {
      return normalizedProvider
    }

    return this._llmProviderUtil.withIdleUnloadSeconds({
      idleUnloadSeconds: this._resolveIdleUnloadSeconds({ provider }),
      provider: normalizedProvider,
    })
  }

  protected _resolveIdleUnloadSeconds(params: { provider: StoredLlmProvider }): number {
    const { provider } = params
    const storedLocal = provider.local
    if (!this._isRecord(storedLocal) || typeof storedLocal.idleUnloadSeconds !== 'number') {
      return LOCAL_IDLE_UNLOAD_SECONDS_DEFAULT
    }
    const storedSeconds = storedLocal.idleUnloadSeconds
    if (!Number.isFinite(storedSeconds)) {
      return LOCAL_IDLE_UNLOAD_SECONDS_DEFAULT
    }

    return this._llmProviderUtil.clampIdleUnloadSeconds({ seconds: Math.floor(storedSeconds) })
  }

  protected _resolveContextTokens(params: { provider: StoredLlmProvider }): number {
    const { provider } = params
    const storedOptions = this._storedOptionsOfKind({ provider })
    if (!this._isRecord(storedOptions) || typeof storedOptions.contextTokens !== 'number') {
      return CONTEXT_TOKENS_DEFAULT
    }
    const storedTokens = storedOptions.contextTokens
    if (!Number.isFinite(storedTokens)) {
      return CONTEXT_TOKENS_DEFAULT
    }

    return this._llmProviderUtil.clampContextTokens({ tokens: Math.floor(storedTokens) })
  }

  protected _storedOptionsOfKind(params: { provider: StoredLlmProvider }): unknown {
    const { provider } = params

    switch (provider.kind) {
      case LlmProviderKind.ANTHROPIC:
      case LlmProviderKind.Z_AI: {
        return undefined
      }
      case LlmProviderKind.LOCAL: {
        return provider.local
      }
      case LlmProviderKind.OLLAMA: {
        return provider.ollama
      }
      default: {
        throw typeUtil.exhaustiveError('SettingsDal._storedOptionsOfKind', provider.kind)
      }
    }
  }

  protected _resolveUniqueProviderId(params: { providerId: string; providers: LlmProviderSettings[] }): string {
    const { providerId, providers } = params
    if (providerId !== '' && this._llmProviderUtil.findProviderById({ providerId, providers }) === undefined) {
      return providerId
    }

    return randomUUID()
  }

  protected _coerceString(params: { value: unknown }): string {
    const { value } = params
    if (typeof value === 'string') {
      return value
    }

    return ''
  }

  protected _uniqueStrings(params: { values: unknown }): string[] {
    const { values } = params
    if (!Array.isArray(values)) {
      return []
    }

    return values.reduce<string[]>((uniqueValues, value) => {
      const stringValue = this._coerceString({ value }).trim()
      if (stringValue === '' || uniqueValues.includes(stringValue)) {
        return uniqueValues
      }

      return [...uniqueValues, stringValue]
    }, [])
  }

  protected _renameModelReferences(params: {
    askLlmModel: string
    grammarLlmModel: string
    previousProviders: LlmProviderSettings[]
    providers: LlmProviderSettings[]
  }): { askLlmModel: string; grammarLlmModel: string } {
    const { askLlmModel, grammarLlmModel, previousProviders, providers } = params

    return {
      askLlmModel: this._renameModelReference({ modelReference: askLlmModel, previousProviders, providers }),
      grammarLlmModel: this._renameModelReference({ modelReference: grammarLlmModel, previousProviders, providers }),
    }
  }

  protected _renameModelReference(params: {
    modelReference: string
    previousProviders: LlmProviderSettings[]
    providers: LlmProviderSettings[]
  }): string {
    const { modelReference, previousProviders, providers } = params
    const reference = this._llmProviderUtil.parseModelReference({ modelReference })
    if (reference === undefined) {
      return modelReference
    }
    const previousProvider = this._llmProviderUtil.findProviderByName({
      providerName: reference.providerName,
      providers: previousProviders,
    })
    if (previousProvider === undefined) {
      return modelReference
    }
    const provider = this._llmProviderUtil.findProviderById({ providerId: previousProvider.id, providers })
    if (provider === undefined || provider.name === previousProvider.name) {
      return modelReference
    }

    return this._llmProviderUtil.buildModelReference({ modelId: reference.modelId, providerName: provider.name })
  }

  protected _resolveDefaultModelReference(params: {
    modelReference: string
    providers: LlmProviderSettings[]
  }): string {
    const { modelReference, providers } = params
    if (this._llmProviderUtil.isModelReferenceAllowed({ modelReference, providers })) {
      return modelReference
    }

    return ''
  }

  protected _resolveResponseTimeoutMs(params: { defaultMs: number; parsedMs: number | undefined }): number {
    const { parsedMs } = params
    if (typeof parsedMs !== 'number' || !Number.isFinite(parsedMs)) {
      return params.defaultMs
    }
    if (parsedMs < LLM_RESPONSE_TIMEOUT_MIN_MS) {
      return LLM_RESPONSE_TIMEOUT_MIN_MS
    }
    if (parsedMs > LLM_RESPONSE_TIMEOUT_MAX_MS) {
      return LLM_RESPONSE_TIMEOUT_MAX_MS
    }

    return parsedMs
  }

  protected _persistSettingsToDisk(): void {
    try {
      fs.writeFileSync(this._settingsFilePath(), JSON.stringify(this._cache, null, 2), 'utf8')
    } catch (err) {
      logger().error('Failed to save settings:', err)
    }
  }
}

export const settingsDalSingleton = singletonPattern(() => new SettingsDal())

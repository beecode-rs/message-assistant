// Supplements: no provider-card-mac-native.contract.yaml exists on purpose: ProviderCard is a React
// component, which contract yaml cannot render, and its general rows are already covered by
// provider-card.test.ts. Covered here, through server rendering with ReactSsrHarness, is what
// changes for the Mac native kind: the connection rows give way to the context length row, the
// idle unload row, the engine status line, the thinking switch and the model manager, the values
// handed to those parts and the changes reported back on the provider, the explanation shown
// while the Mac cannot run the engine, and where the kind shows up in the type list.
// `#src/renderer/src/api` is mocked because provider-model-list, which the card imports, reads
// `window.api`, absent outside Electron. The store module is mocked because a zustand store hands
// a server render its initial state only.
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { reactSsrHarnessSingleton } from '#src/renderer/src/component/settings/__tests__/react-ssr-harness'
import {
  type RenderedElement,
  renderedTreeUtil,
} from '#src/renderer/src/component/settings/__tests__/rendered-tree-util'
import { ContextTokensInput } from '#src/renderer/src/component/settings/context-tokens-input'
import { MacNativeEngineStatusLine } from '#src/renderer/src/component/settings/mac-native-engine-status-line'
import { MacNativeIdleUnloadInput } from '#src/renderer/src/component/settings/mac-native-idle-unload-input'
import { MacNativeModelManager } from '#src/renderer/src/component/settings/mac-native-model-manager'
import { ProviderCard } from '#src/renderer/src/component/settings/provider-card'
import { ProviderModelList } from '#src/renderer/src/component/settings/provider-model-list'
import { ThinkingToggle } from '#src/renderer/src/component/settings/thinking-toggle'
import { Select } from '#src/renderer/src/component/ui/select'
import { CONTEXT_TOKENS_DEFAULT, MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT } from '#src/shared/llm/llm-defaults'
import { type AppCapabilities, LlmProviderKind, type LlmProviderSettings } from '#src/shared/types'

vi.mock('#src/renderer/src/api', () => ({ api: {} }))

const capabilitiesHolder = vi.hoisted(() => ({ current: null as AppCapabilities | null }))

vi.mock('#src/renderer/src/store/mac-native-model', () => ({
  useMacNativeModelStore: (selector: (state: unknown) => unknown) => {
    return selector({ capabilities: capabilitiesHolder.current, downloads: [], engineStatus: null, models: null })
  },
}))

type RenderedView = { html: string; tree: ReactNode }

type KindOption = { label: string; value: LlmProviderKind }

type ThinkingToggleProps = {
  isEnabled: boolean
  kind: LlmProviderKind
  onChangeEnabled: (isEnabled: boolean) => void
}

const onChangeMock = vi.fn()

const supported: AppCapabilities = { isMacNativeLlmSupported: true, macNativeLlmUnsupportedReason: null }

const unsupported: AppCapabilities = {
  isMacNativeLlmSupported: false,
  macNativeLlmUnsupportedReason: 'Needs Apple silicon',
}

const provider = (overrides: Partial<LlmProviderSettings> = {}): LlmProviderSettings => {
  return {
    allowedModels: [],
    apiKey: '',
    baseUrl: '',
    id: 'p1',
    kind: LlmProviderKind.MAC_NATIVE,
    name: 'This Mac',
    ...overrides,
  }
}

const renderCard = (cardProvider: LlmProviderSettings, capabilities: AppCapabilities | null = null): RenderedView => {
  capabilitiesHolder.current = capabilities

  return reactSsrHarnessSingleton().render({
    component: ProviderCard,
    props: { onChange: onChangeMock, onRemove: vi.fn(), provider: cardProvider, providers: [cardProvider] },
  })
}

const listElements = (node: ReactNode): RenderedElement[] => {
  return renderedTreeUtil.listElements({ node })
}

const hasElement = (view: RenderedView, type: unknown): boolean => {
  return listElements(view.tree).some((element) => {
    return element.type === type
  })
}

const getKindLabels = (view: RenderedView): string[] => {
  const kindSelect = listElements(view.tree).find((element) => {
    return element.type === Select && element.props.ariaLabel === 'Provider type'
  }) as RenderedElement<{ options: KindOption[] }> | undefined
  if (kindSelect === undefined) {
    throw new Error('No provider type list was rendered')
  }

  return kindSelect.props.options.map((option) => {
    return option.label
  })
}

const getIdleInput = (
  view: RenderedView,
): RenderedElement<{ onChangeSeconds: (seconds: number) => void; valueSeconds: number }> => {
  return renderedTreeUtil.getRequiredElement<{ onChangeSeconds: (seconds: number) => void; valueSeconds: number }>({
    node: view.tree,
    type: MacNativeIdleUnloadInput,
  })
}

type ContextTokensInputProps = { onChangeTokens: (tokens: number) => void; valueTokens: number }

const getContextTokensInput = (view: RenderedView): RenderedElement<ContextTokensInputProps> => {
  return renderedTreeUtil.getRequiredElement<ContextTokensInputProps>({ node: view.tree, type: ContextTokensInput })
}

const getThinkingToggle = (view: RenderedView): RenderedElement<ThinkingToggleProps> => {
  return renderedTreeUtil.getRequiredElement<ThinkingToggleProps>({ node: view.tree, type: ThinkingToggle })
}

describe('ProviderCard Mac native kind', () => {
  it('gives a Mac native provider no connection rows, but the context length row, the idle unload row, the engine status line and the model manager', () => {
    const view = renderCard(provider())

    expect(view.html).not.toContain('API URL')
    expect(view.html).not.toContain('API key')
    expect(view.html).toContain('aria-label="Provider context length"')
    expect(view.html).toContain('Unload after idle')
    expect(hasElement(view, ContextTokensInput)).toBe(true)
    expect(hasElement(view, MacNativeIdleUnloadInput)).toBe(true)
    expect(hasElement(view, MacNativeEngineStatusLine)).toBe(true)
    expect(hasElement(view, MacNativeModelManager)).toBe(true)
    expect(hasElement(view, ProviderModelList)).toBe(false)
  })

  it('hands the context input the stored tokens, or the default, and reports a change back, idle time kept', () => {
    const storedProvider = provider({ macNative: { contextTokens: 4096, idleUnloadSeconds: 300 } })

    expect(getContextTokensInput(renderCard(storedProvider)).props.valueTokens).toBe(4096)
    expect(getContextTokensInput(renderCard(provider())).props.valueTokens).toBe(CONTEXT_TOKENS_DEFAULT)

    getContextTokensInput(renderCard(storedProvider)).props.onChangeTokens(8192)

    expect(onChangeMock).toHaveBeenLastCalledWith({
      ...storedProvider,
      macNative: { contextTokens: 8192, idleUnloadSeconds: 300 },
    })
  })

  it('hands the idle input the stored seconds, or the default, and reports a change back, context length kept', () => {
    const storedProvider = provider({ macNative: { contextTokens: 4096, idleUnloadSeconds: 300 } })

    expect(getIdleInput(renderCard(storedProvider)).props.valueSeconds).toBe(300)
    expect(getIdleInput(renderCard(provider())).props.valueSeconds).toBe(MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT)

    getIdleInput(renderCard(provider())).props.onChangeSeconds(120)

    expect(onChangeMock).toHaveBeenLastCalledWith({
      ...provider(),
      macNative: { contextTokens: CONTEXT_TOKENS_DEFAULT, idleUnloadSeconds: 120 },
    })

    getIdleInput(renderCard(storedProvider)).props.onChangeSeconds(120)

    expect(onChangeMock).toHaveBeenLastCalledWith({
      ...storedProvider,
      macNative: { contextTokens: 4096, idleUnloadSeconds: 120 },
    })
  })

  it('offers the thinking switch for the kind of the provider, with its stored state, and reports a change back on the provider', () => {
    expect(getThinkingToggle(renderCard(provider())).props.isEnabled).toBe(false)

    const thinkingOnProvider = provider({ isThinkingEnabled: true })
    const thinkingToggle = getThinkingToggle(renderCard(thinkingOnProvider))

    expect(thinkingToggle.props.isEnabled).toBe(true)
    expect(thinkingToggle.props.kind).toBe(LlmProviderKind.MAC_NATIVE)

    thinkingToggle.props.onChangeEnabled(false)

    expect(onChangeMock).toHaveBeenLastCalledWith({ ...thinkingOnProvider, isThinkingEnabled: false })
  })

  it('hands the model manager the allow list and reports a change back on the provider', () => {
    const allowedProvider = provider({ allowedModels: ['gemma-4-12b-it-qat-q4_0'] })
    const manager = renderedTreeUtil.getRequiredElement<{
      allowedModels: string[]
      onChange: (allowedModels: string[]) => void
      providerName: string
    }>({ node: renderCard(allowedProvider).tree, type: MacNativeModelManager })

    expect(manager.props).toMatchObject({ allowedModels: ['gemma-4-12b-it-qat-q4_0'], providerName: 'This Mac' })

    manager.props.onChange(['gemma-4-e4b_q4_0-it'])

    expect(onChangeMock).toHaveBeenLastCalledWith({ ...allowedProvider, allowedModels: ['gemma-4-e4b_q4_0-it'] })
  })

  it('explains why the Mac cannot run the engine, once the capabilities say so', () => {
    expect(renderCard(provider(), unsupported).html).toContain('Needs Apple silicon')
    expect(renderCard(provider(), supported).html).not.toContain('Needs Apple silicon')
    expect(renderCard(provider(), null).html).not.toContain('Needs Apple silicon')
  })

  it('keeps Mac native in the type list of a Mac native provider, even while the Mac cannot run it', () => {
    expect(getKindLabels(renderCard(provider(), unsupported))).toContain('Mac native')
    expect(getKindLabels(renderCard(provider(), null))).toContain('Mac native')
  })

  it('offers Mac native in the type list of another provider only while the Mac can run it', () => {
    const ollama = provider({
      baseUrl: 'http://localhost:11434',
      kind: LlmProviderKind.OLLAMA,
      name: 'Local',
      ollama: { contextTokens: 4096 },
    })

    expect(getKindLabels(renderCard(ollama, null))).not.toContain('Mac native')
    expect(getKindLabels(renderCard(ollama, unsupported))).not.toContain('Mac native')
    expect(getKindLabels(renderCard(ollama, supported))).toContain('Mac native')
  })

  it('lists the kinds in order, with Mac native between Anthropic and Ollama while it is supported', () => {
    const ollama = provider({
      baseUrl: 'http://localhost:11434',
      kind: LlmProviderKind.OLLAMA,
      name: 'Local',
      ollama: { contextTokens: 4096 },
    })

    expect(getKindLabels(renderCard(ollama, supported))).toEqual(['Anthropic', 'Mac native', 'Ollama', 'Z.ai'])
    expect(getKindLabels(renderCard(ollama, null))).toEqual(['Anthropic', 'Ollama', 'Z.ai'])
  })
})

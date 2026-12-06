// Supplements: no general-tab-provider.contract.yaml exists on purpose: GeneralTabProvider is a
// React component, which contract yaml cannot render. Covered here through server rendering with
// ReactSsrHarness, which captures the element tree the component returns so a test can read the
// Add provider buttons off it and call them and the callbacks of the provider cards. Both store
// modules are mocked because a zustand store hands a server render its initial state only, and
// `#src/renderer/src/api` because provider-model-list, imported by the provider card, reads
// `window.api`, absent outside Electron. Covered: nothing before the settings arrive, the empty
// hint, the Add provider buttons sitting above the provider cards, one Add provider button per
// supported kind with Local only while the computer can run it, what adding a provider saves (a
// connection of that kind with a free name), and how a change or a removal reported by a card
// reaches the settings store.
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { reactSsrHarnessSingleton } from '#src/renderer/src/component/settings/__tests__/react-ssr-harness'
import {
  type RenderedElement,
  renderedTreeUtil,
} from '#src/renderer/src/component/settings/__tests__/rendered-tree-util'
import { GeneralTabProvider } from '#src/renderer/src/component/settings/general-tab-provider'
import { ProviderCard } from '#src/renderer/src/component/settings/provider-card'
import { type AppCapabilities, LlmProviderKind, type LlmProviderSettings, type Settings } from '#src/shared/types'

vi.mock('#src/renderer/src/api', () => ({ api: {} }))

const storeMock = vi.hoisted(() => ({
  capabilities: null as AppCapabilities | null,
  settings: null as Settings | null,
  update: vi.fn(),
}))

vi.mock('#src/renderer/src/store/local-model', () => ({
  useLocalModelStore: (selector: (state: unknown) => unknown) => {
    return selector({ capabilities: storeMock.capabilities })
  },
}))

vi.mock('#src/renderer/src/store/settings', () => ({
  useSettingsStore: (selector: (state: unknown) => unknown) => {
    return selector({ settings: storeMock.settings, update: storeMock.update })
  },
}))

type RenderedView = { html: string; tree: ReactNode }

type CardProps = {
  onChange: (provider: LlmProviderSettings) => void
  onRemove: () => void
  provider: LlmProviderSettings
  providers: LlmProviderSettings[]
}

const supported: AppCapabilities = { isLocalLlmSupported: true, localLlmUnsupportedReason: null }

const provider = (overrides: Partial<LlmProviderSettings> = {}): LlmProviderSettings => {
  return {
    allowedModels: [],
    apiKey: '',
    baseUrl: '',
    id: 'p1',
    kind: LlmProviderKind.OLLAMA,
    name: 'Local',
    ...overrides,
  }
}

const toSettings = (llmProviders: LlmProviderSettings[]): Settings => {
  return {
    askLlmModel: '',
    askPrompt: '',
    askResponseTimeoutMs: 30000,
    askShortcut: '',
    grammarLlmModel: '',
    grammarPromptEn: '',
    grammarPromptSr: '',
    grammarResponseTimeoutMs: 30000,
    grammarShortcut: '',
    llmProviders,
    schemaVersion: 1,
    shouldCloseToTray: true,
    shouldFixSerbianDiacritics: true,
    shouldLaunchAtLogin: false,
    shouldShowResponseTime: false,
    shouldStartHidden: false,
    theme: 'system',
  }
}

const renderTab = (): RenderedView => {
  return reactSsrHarnessSingleton().render({ component: GeneralTabProvider, props: {} })
}

const listElements = (node: ReactNode): RenderedElement[] => {
  return renderedTreeUtil.listElements({ node })
}

const getAddButtonLabels = (view: RenderedView): string[] => {
  return listElements(view.tree)
    .filter((element) => {
      return element.type === 'button'
    })
    .map((element) => {
      const children = element.props.children as unknown[]

      return String(children[1])
    })
}

const clickAddButton = (view: RenderedView, label: string): void => {
  const button = listElements(view.tree).find((element) => {
    const children = element.props.children as unknown[]

    return element.type === 'button' && children[1] === label
  })
  if (button === undefined) {
    throw new Error(`No "${label}" button was rendered`)
  }

  ;(button.props.onClick as () => void)()
}

const listButtonAndCardMarkers = (view: RenderedView): string[] => {
  return listElements(view.tree)
    .filter((element) => {
      return element.type === 'button' || element.type === ProviderCard
    })
    .map((element) => {
      if (element.type === ProviderCard) {
        return 'card'
      }

      return 'button'
    })
}

const getCard = (view: RenderedView, providerId: string): RenderedElement<CardProps> => {
  const card = listElements(view.tree).find((element) => {
    return (
      element.type === ProviderCard && (element.props.provider as LlmProviderSettings | undefined)?.id === providerId
    )
  })
  if (card === undefined) {
    throw new Error(`No card was rendered for the provider "${providerId}"`)
  }

  return card as RenderedElement<CardProps>
}

beforeEach(() => {
  reactSsrHarnessSingleton().reset()
  storeMock.update.mockReset()
  storeMock.capabilities = null
  storeMock.settings = null
})

describe('GeneralTabProvider', () => {
  it('renders nothing before the settings arrive', () => {
    expect(renderTab().html).toBe('')
    expect(getAddButtonLabels(renderTab())).toEqual([])
  })

  it('says so when there are no providers yet', () => {
    storeMock.settings = toSettings([])

    expect(renderTab().html).toContain('No providers yet. Add one above.')
    expect(getAddButtonLabels(renderTab())).toEqual(['Anthropic', 'Ollama', 'Z.ai'])
  })

  it('shows a card for every provider and one Add provider button per supported kind', () => {
    storeMock.settings = toSettings([provider(), provider({ id: 'p2', kind: LlmProviderKind.Z_AI, name: 'Cloud' })])

    const view = renderTab()

    expect(view.html).toContain('Local')
    expect(view.html).toContain('Cloud')
    expect(listElements(view.tree).filter((element) => element.type === ProviderCard).length).toBe(2)
    expect(getAddButtonLabels(view)).toEqual(['Anthropic', 'Ollama', 'Z.ai'])
  })

  it('lists the Add provider buttons above the provider cards', () => {
    storeMock.settings = toSettings([provider(), provider({ id: 'p2', kind: LlmProviderKind.Z_AI, name: 'Cloud' })])

    expect(listButtonAndCardMarkers(renderTab())).toEqual(['button', 'button', 'button', 'card', 'card'])
  })

  it('offers Local in between only while the computer can run it', () => {
    storeMock.settings = toSettings([])

    storeMock.capabilities = supported
    expect(getAddButtonLabels(renderTab())).toEqual(['Anthropic', 'Local', 'Ollama', 'Z.ai'])

    storeMock.capabilities = { isLocalLlmSupported: false, localLlmUnsupportedReason: 'Needs Apple silicon' }
    expect(getAddButtonLabels(renderTab())).toEqual(['Anthropic', 'Ollama', 'Z.ai'])
  })

  it('saves a new provider of the clicked kind, named after the kind and with no connection yet', () => {
    const existing = provider()
    storeMock.settings = toSettings([existing])

    clickAddButton(renderTab(), 'Z.ai')

    expect(storeMock.update).toHaveBeenCalledTimes(1)
    expect(storeMock.update).toHaveBeenCalledWith({
      llmProviders: [
        existing,
        {
          allowedModels: [],
          apiKey: '',
          baseUrl: '',
          id: expect.any(String),
          kind: LlmProviderKind.Z_AI,
          name: 'Z.ai',
        },
      ],
    })
  })

  it('numbers a new provider whose name is already taken', () => {
    const existing = provider({ name: 'Ollama' })
    storeMock.settings = toSettings([existing])

    clickAddButton(renderTab(), 'Ollama')

    expect(storeMock.update).toHaveBeenCalledWith({
      llmProviders: [
        existing,
        {
          allowedModels: [],
          apiKey: '',
          baseUrl: '',
          id: expect.any(String),
          kind: LlmProviderKind.OLLAMA,
          name: 'Ollama 2',
        },
      ],
    })
  })

  it('saves a new Local provider named after its kind', () => {
    storeMock.settings = toSettings([])
    storeMock.capabilities = supported

    clickAddButton(renderTab(), 'Local')

    expect(storeMock.update).toHaveBeenCalledWith({
      llmProviders: [
        {
          allowedModels: [],
          apiKey: '',
          baseUrl: '',
          id: expect.any(String),
          kind: LlmProviderKind.LOCAL,
          name: 'Local',
        },
      ],
    })
  })

  it('saves the changed provider a card reports, in its place', () => {
    const first = provider()
    const second = provider({ id: 'p2', kind: LlmProviderKind.Z_AI, name: 'Cloud' })
    storeMock.settings = toSettings([first, second])
    const renamed = { ...first, allowedModels: ['llama3.1:latest'], name: 'Local Ollama' }

    getCard(renderTab(), 'p1').props.onChange(renamed)

    expect(storeMock.update).toHaveBeenCalledWith({ llmProviders: [renamed, second] })
  })

  it('drops the provider a card asks to remove', () => {
    const first = provider()
    const second = provider({ id: 'p2', kind: LlmProviderKind.Z_AI, name: 'Cloud' })
    storeMock.settings = toSettings([first, second])

    getCard(renderTab(), 'p1').props.onRemove()

    expect(storeMock.update).toHaveBeenCalledWith({ llmProviders: [second] })
  })
})

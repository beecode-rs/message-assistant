// Supplements: no provider-card.contract.yaml exists on purpose: ProviderCard is a React
// component, which contract yaml cannot render. Covered here through server rendering with
// ReactSsrHarness, since the repository has no DOM test environment and clicks cannot be simulated
// (the endpoint lookups the click handlers rely on are covered in llm-provider-util.test.ts): the
// API URL row of a Z.ai provider offers Standard API, Coding Plan and Custom and shows the URL
// field only for Custom, the stored base URL decides which option is selected, and a kind with a
// single endpoint keeps the plain URL field; the context length row is offered to the local
// kinds, Ollama and Mac native, showing the stored value or the default; the thinking row is
// offered to every kind but Anthropic, shows the stored switch and reports a change back on the
// provider; the rows stay hidden until the toggle in the card header is clicked and hide again on
// the next click, its
// chevron pointing right while collapsed and down once expanded, while the name, the type and the
// remove button stay reachable and a rejected name still reports its error. The React module is
// mocked because the harness keeps a component's state alive between renders, which is what lets a
// test click that toggle and render again. `#src/renderer/src/api` is mocked because it reads
// `window.api`, which is absent outside Electron.
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { reactSsrHarnessSingleton } from '#src/renderer/src/component/settings/__tests__/react-ssr-harness'
import {
  type RenderedElement,
  renderedTreeUtil,
} from '#src/renderer/src/component/settings/__tests__/rendered-tree-util'
import { ProviderCard } from '#src/renderer/src/component/settings/provider-card'
import { ThinkingToggle } from '#src/renderer/src/component/settings/thinking-toggle'
import { ExpandChevron } from '#src/renderer/src/component/ui/expand-chevron'
import { CONTEXT_TOKENS_DEFAULT, CONTEXT_TOKENS_MAX, CONTEXT_TOKENS_MIN } from '#src/shared/llm/llm-defaults'
import { type LlmProviderSettings, LlmProviderKind } from '#src/shared/types'

vi.mock('react', async (importOriginal) => {
  const { reactSsrHarnessSingleton } = await import('#src/renderer/src/component/settings/__tests__/react-ssr-harness')

  return reactSsrHarnessSingleton().toTrackedReact({ importOriginal })
})

vi.mock('#src/renderer/src/api', () => ({ api: {} }))

type RenderedView = { html: string; tree: ReactNode }

type BodyProps = { hidden: boolean; id: string }

type ChevronProps = { isExpanded: boolean }

type NameInputProps = {
  'aria-invalid': boolean
  onBlur: () => void
  onChange: (event: { target: { value: string } }) => void
}

type OnChange = (provider: LlmProviderSettings) => void

type ToggleProps = { 'aria-controls': string; 'aria-expanded': boolean; 'aria-label': string; onClick: () => void }

type ThinkingToggleProps = {
  isEnabled: boolean
  kind: LlmProviderKind
  onChangeEnabled: (isEnabled: boolean) => void
}

const provider = (overrides: Partial<LlmProviderSettings> = {}): LlmProviderSettings => {
  return {
    apiKey: 'test-key',
    allowedModels: [],
    baseUrl: '',
    id: 'p1',
    kind: LlmProviderKind.Z_AI,
    name: 'Z.ai',
    ...overrides,
  }
}

const renderView = (cardProvider: LlmProviderSettings, onChange: OnChange = (): void => {}): RenderedView => {
  return reactSsrHarnessSingleton().render({
    component: ProviderCard,
    props: {
      onChange,
      onRemove: (): void => {},
      provider: cardProvider,
      providers: [cardProvider],
    },
  })
}

const renderCard = (cardProvider: LlmProviderSettings): string => {
  return renderView(cardProvider).html
}

const getThinkingToggle = (view: RenderedView): RenderedElement<ThinkingToggleProps> => {
  return renderedTreeUtil.getRequiredElement<ThinkingToggleProps>({ node: view.tree, type: ThinkingToggle })
}

const listElements = (node: ReactNode): RenderedElement[] => {
  return renderedTreeUtil.listElements({ node })
}

const getToggle = (view: RenderedView): RenderedElement<ToggleProps> => {
  const toggle = listElements(view.tree).find((element) => {
    return element.type === 'button' && element.props['aria-expanded'] !== undefined
  })
  if (toggle === undefined) {
    throw new Error('No expand toggle was rendered')
  }

  return toggle as RenderedElement<ToggleProps>
}

const getBody = (view: RenderedView): RenderedElement<BodyProps> => {
  const body = listElements(view.tree).find((element) => {
    return element.props.id === getToggle(view).props['aria-controls']
  })
  if (body === undefined) {
    throw new Error('No body was rendered for the expand toggle')
  }

  return body as RenderedElement<BodyProps>
}

const getNameInput = (view: RenderedView): RenderedElement<NameInputProps> => {
  const nameInput = listElements(view.tree).find((element) => {
    return element.type === 'input' && element.props['aria-label'] === 'Provider name'
  })
  if (nameInput === undefined) {
    throw new Error('No provider name input was rendered')
  }

  return nameInput as RenderedElement<NameInputProps>
}

const getNameError = (view: RenderedView): unknown => {
  const nameError = listElements(view.tree).find((element) => {
    return element.type === 'p' && String(element.props.className).includes('text-red-500')
  })

  return nameError?.props.children
}

const getChevron = (view: RenderedView): RenderedElement<ChevronProps> => {
  return renderedTreeUtil.getRequiredElement<ChevronProps>({ node: getToggle(view), type: ExpandChevron })
}

beforeEach(() => {
  reactSsrHarnessSingleton().reset()
})

describe('ProviderCard API URL row', () => {
  it('offers Standard API, Coding Plan and Custom to a Z.ai provider, Standard API chosen while the URL is empty', () => {
    const html = renderCard(provider())

    expect(html).toContain('aria-label="Provider API URL type"')
    expect(html).toContain('<option value="DEFAULT" selected="">Standard API</option>')
    expect(html).toContain('<option value="CODING_PLAN">Coding Plan</option>')
    expect(html).toContain('<option value="CUSTOM">Custom</option>')
    expect(html).not.toContain('aria-label="Provider API URL"')
    expect(html).toContain('For standard API keys (pay-as-you-go or a usage bundle).')
  })

  it('selects Coding Plan when the stored base URL is the Coding Plan endpoint', () => {
    const html = renderCard(provider({ baseUrl: 'https://api.z.ai/api/coding/paas/v4' }))

    expect(html).toContain('<option value="CODING_PLAN" selected="">Coding Plan</option>')
    expect(html).not.toContain('aria-label="Provider API URL"')
    expect(html).toContain('For GLM Coding Plan keys, so calls use the plan quota.')
  })

  it('selects Custom and shows the URL field when the stored base URL is neither endpoint', () => {
    const html = renderCard(provider({ baseUrl: 'https://open.bigmodel.cn/api/paas/v4' }))

    expect(html).toContain('<option value="CUSTOM" selected="">Custom</option>')
    expect(html).toContain('aria-label="Provider API URL"')
    expect(html).toContain('value="https://open.bigmodel.cn/api/paas/v4"')
    expect(html).toContain('Enter the full base URL, or leave empty to use the default one.')
  })

  it('keeps the plain URL field, without a choice, for a kind with a single endpoint', () => {
    const ollama = provider({ baseUrl: 'http://ai-box.lan:11434', kind: LlmProviderKind.OLLAMA, name: 'Local' })

    expect(renderCard(ollama)).not.toContain('aria-label="Provider API URL type"')
    expect(renderCard(ollama)).toContain('value="http://ai-box.lan:11434"')
    expect(renderCard(ollama)).toContain('Leave empty to use the provider default.')
  })
})

describe('ProviderCard context length row', () => {
  it('offers the context length to an Ollama provider, bounded, and shows its stored value', () => {
    const html = renderCard(provider({ kind: LlmProviderKind.OLLAMA, name: 'Local', ollama: { contextTokens: 4096 } }))

    expect(html).toContain('Context length')
    expect(html).toContain('aria-label="Provider context length"')
    expect(html).toContain(`min="${String(CONTEXT_TOKENS_MIN)}"`)
    expect(html).toContain(`max="${String(CONTEXT_TOKENS_MAX)}"`)
    expect(html).toContain('value="4096"')
  })

  it('shows the default context length to an Ollama provider that has none stored', () => {
    const html = renderCard(provider({ kind: LlmProviderKind.OLLAMA, name: 'Local', ollama: undefined }))

    expect(html).toContain(`value="${String(CONTEXT_TOKENS_DEFAULT)}"`)
  })

  it('offers no context length to the cloud kinds, even with a stale value stored', () => {
    const html = renderCard(provider({ ollama: { contextTokens: 4096 } }))

    expect(html).not.toContain('Context length')
    expect(html).not.toContain('value="4096"')
  })
})

describe('ProviderCard thinking row', () => {
  it('offers the thinking switch to a Z.ai provider, off unless the provider has it on', () => {
    expect(renderCard(provider())).toContain('Thinking')
    expect(renderCard(provider())).toContain('aria-label="Provider thinking"')
    expect(renderCard(provider())).toContain('aria-checked="false"')
    expect(renderCard(provider({ isThinkingEnabled: true }))).toContain('aria-checked="true"')
    expect(getThinkingToggle(renderView(provider())).props.kind).toBe(LlmProviderKind.Z_AI)
  })

  it('offers the thinking switch to an Ollama provider as well', () => {
    const ollama = provider({ kind: LlmProviderKind.OLLAMA, name: 'Local' })

    expect(renderCard(ollama)).toContain('aria-label="Provider thinking"')
    expect(getThinkingToggle(renderView(ollama)).props.kind).toBe(LlmProviderKind.OLLAMA)
  })

  it('offers no thinking switch to an Anthropic provider, even with a stale value stored', () => {
    const anthropic = provider({ isThinkingEnabled: true, kind: LlmProviderKind.ANTHROPIC, name: 'Cloud' })

    expect(renderCard(anthropic)).not.toContain('aria-label="Provider thinking"')
    expect(
      listElements(renderView(anthropic).tree).some((element) => {
        return element.type === ThinkingToggle
      }),
    ).toBe(false)
  })

  it('reports a switched thinking switch back on the provider', () => {
    const onChangeMock = vi.fn<OnChange>()

    getThinkingToggle(renderView(provider(), onChangeMock)).props.onChangeEnabled(true)

    expect(onChangeMock).toHaveBeenCalledTimes(1)
    expect(onChangeMock).toHaveBeenCalledWith({ ...provider(), isThinkingEnabled: true })
  })
})

describe('ProviderCard collapse', () => {
  it('hides the rows by default, behind a toggle that offers to expand the provider', () => {
    const view = renderView(provider())

    expect(getBody(view).props.hidden).toBe(true)
    expect(view.html).toContain(' hidden=""')
    expect(getToggle(view).props['aria-expanded']).toBe(false)
    expect(getToggle(view).props['aria-label']).toBe('Expand provider Z.ai')
    expect(getChevron(view).props.isExpanded).toBe(false)
    expect(view.html).toContain('aria-label="Provider name"')
    expect(view.html).toContain('aria-label="Provider type"')
    expect(view.html).toContain('aria-label="Remove provider Z.ai"')
  })

  it('shows the rows once the toggle is clicked, and hides them again on the next click', () => {
    getToggle(renderView(provider())).props.onClick()

    const expandedView = renderView(provider())
    expect(getBody(expandedView).props.hidden).toBe(false)
    expect(expandedView.html).not.toContain(' hidden=""')
    expect(getToggle(expandedView).props['aria-expanded']).toBe(true)
    expect(getToggle(expandedView).props['aria-label']).toBe('Collapse provider Z.ai')
    expect(getChevron(expandedView).props.isExpanded).toBe(true)

    getToggle(expandedView).props.onClick()

    const collapsedView = renderView(provider())
    expect(getBody(collapsedView).props.hidden).toBe(true)
    expect(getChevron(collapsedView).props.isExpanded).toBe(false)
  })

  it('points the toggle at the rows it shows and hides', () => {
    const view = renderView(provider())

    expect(getToggle(view).props['aria-controls']).toBe('p1-body')
    expect(getBody(view).props.id).toBe('p1-body')
  })

  it('keeps reporting a rejected name while the provider stays collapsed', () => {
    getNameInput(renderView(provider())).props.onChange({ target: { value: 'a/b' } })

    getNameInput(renderView(provider())).props.onBlur()

    const view = renderView(provider())
    expect(getNameInput(view).props['aria-invalid']).toBe(true)
    expect(getNameError(view)).toBe('The name cannot be empty or contain "/". It was not saved.')
    expect(getBody(view).props.hidden).toBe(true)
  })
})

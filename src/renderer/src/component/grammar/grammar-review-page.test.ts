// Supplements: no grammar-review-page.contract.yaml exists on purpose: GrammarReviewPage is a
// React component, which contract yaml cannot render. Covered here, through server rendering with
// ReactSsrHarness, are the explanation toggle of an issue, the one place outside a provider
// card that expands something: an issue starts with its explanation hidden and the chevron
// pointing right, and a click shows the explanation and turns the chevron down, the direction
// every expander in the app follows. The harness keeps the state and the effects alive between
// renders, which is what lets a test click that toggle and render again. Both store modules are
// mocked because a zustand store hands a server render its initial state only, `window` because
// the page reads the diff mode from local storage while rendering and listens for Escape on mount,
// `#src/renderer/src/api` because the page subscribes to it on mount, and DiffText because the diff
// it renders has nothing to do with the toggle. The response time in the header is covered as
// well: it follows the model name of a finished check only while the setting that shows it is on.
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { GrammarReviewPage } from '#src/renderer/src/component/grammar/grammar-review-page'
import { reactSsrHarnessSingleton } from '#src/renderer/src/component/settings/__tests__/react-ssr-harness'
import {
  type RenderedElement,
  renderedTreeUtil,
} from '#src/renderer/src/component/settings/__tests__/rendered-tree-util'
import { ExpandChevron } from '#src/renderer/src/component/ui/expand-chevron'
import { type GrammarCheckResult, GrammarCheckState, type GrammarCheckStatus, type Settings } from '#src/shared/types'

vi.mock('react', async (importOriginal) => {
  const { reactSsrHarnessSingleton } = await import('#src/renderer/src/component/settings/__tests__/react-ssr-harness')

  return reactSsrHarnessSingleton().toTrackedReact({ importOriginal })
})

vi.mock('#src/renderer/src/api', () => ({
  api: {
    onSettingsChanged: () => {
      return () => {}
    },
  },
}))

vi.mock('#src/renderer/src/component/ui/diff-text', () => ({ DiffText: (): null => null }))

const grammarStoreMock = vi.hoisted(() => ({
  cancel: vi.fn(),
  init: vi.fn(),
  recheck: vi.fn(),
  result: null as GrammarCheckResult | null,
  setIssueIgnored: vi.fn(),
  status: undefined as GrammarCheckStatus | undefined,
}))

const settingsStoreMock = vi.hoisted(() => ({
  load: vi.fn(),
  replaceSettings: vi.fn(),
  settings: null as Settings | null,
}))

vi.mock('#src/renderer/src/store/grammar', () => ({
  useGrammarStore: (selector: (state: unknown) => unknown) => {
    return selector(grammarStoreMock)
  },
}))

vi.mock('#src/renderer/src/store/settings', () => ({
  useSettingsStore: (selector: (state: unknown) => unknown) => {
    return selector(settingsStoreMock)
  },
}))

type RenderedView = { html: string; tree: ReactNode }

type ChevronProps = { isExpanded: boolean }

type ExplanationToggleProps = { 'aria-label': string; onClick: () => void }

const EXPLANATION = 'EXPLANATION MARKER: the noun needs the accusative case.'

const result: GrammarCheckResult = {
  correctedText: 'Vidim dobra svet.',
  generationDurationMs: 3400,
  issues: [
    {
      explanation: EXPLANATION,
      isIgnored: false,
      location: 6,
      original: 'dobar',
      suggestion: 'dobra',
    },
  ],
  langCode: 'sr',
  model: 'Local/llama3.1:latest',
}

const windowMock = {
  addEventListener: vi.fn(),
  close: vi.fn(),
  localStorage: {
    getItem: (): string | null => {
      return null
    },
  },
  removeEventListener: vi.fn(),
}

const renderPage = (): RenderedView => {
  return reactSsrHarnessSingleton().render({ component: GrammarReviewPage, props: {} })
}

const getExplanationToggle = (view: RenderedView): RenderedElement<ExplanationToggleProps> => {
  const toggle = renderedTreeUtil.listElements({ node: view.tree }).find((element) => {
    return element.type === 'button' && String(element.props['aria-label']).endsWith('explanation')
  })
  if (toggle === undefined) {
    throw new Error('No explanation toggle was rendered')
  }

  return toggle as RenderedElement<ExplanationToggleProps>
}

const getChevron = (view: RenderedView): RenderedElement<ChevronProps> => {
  return renderedTreeUtil.getRequiredElement<ChevronProps>({
    node: getExplanationToggle(view),
    type: ExpandChevron,
  })
}

beforeEach(() => {
  reactSsrHarnessSingleton().reset()
  grammarStoreMock.status = { state: GrammarCheckState.DONE, result }
  vi.stubGlobal('window', windowMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('GrammarReviewPage issue explanation toggle', () => {
  it('starts an issue with its explanation hidden and the chevron pointing right', () => {
    const view = renderPage()

    expect(view.html).not.toContain(EXPLANATION)
    expect(getExplanationToggle(view).props['aria-label']).toBe('Show explanation')
    expect(getChevron(view).props.isExpanded).toBe(false)
    expect(view.html).toContain('-rotate-90')
  })

  it('shows the explanation and turns the chevron down on a click, then hides both on the next', () => {
    getExplanationToggle(renderPage()).props.onClick()

    const expandedView = renderPage()
    expect(expandedView.html).toContain(EXPLANATION)
    expect(getExplanationToggle(expandedView).props['aria-label']).toBe('Hide explanation')
    expect(getChevron(expandedView).props.isExpanded).toBe(true)
    expect(expandedView.html).not.toContain('-rotate-90')

    getExplanationToggle(expandedView).props.onClick()

    const collapsedView = renderPage()
    expect(collapsedView.html).not.toContain(EXPLANATION)
    expect(getChevron(collapsedView).props.isExpanded).toBe(false)
  })
})

const toSettings = (overrides: Partial<Settings>): Settings => {
  return {
    askLlmModel: '',
    askPrompt: '',
    askResponseTimeoutMs: 30000,
    askShortcut: '',
    grammarLlmModel: 'Local/llama3.1:latest',
    grammarPromptEn: '',
    grammarPromptSr: '',
    grammarResponseTimeoutMs: 30000,
    grammarShortcut: '',
    llmProviders: [],
    schemaVersion: 6,
    shouldCloseToTray: false,
    shouldFixSerbianDiacritics: true,
    shouldLaunchAtLogin: false,
    shouldShowResponseTime: false,
    shouldStartHidden: false,
    theme: 'system',
    ...overrides,
  }
}

const renderHeader = (): string => {
  return renderPage().html.replaceAll('<!-- -->', '')
}

describe('GrammarReviewPage response time', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { documentElement: { classList: { toggle: (): void => {} } } })
    vi.stubGlobal('window', {
      ...windowMock,
      matchMedia: () => {
        return { addEventListener: (): void => {}, matches: false, removeEventListener: (): void => {} }
      },
    })
  })

  afterEach(() => {
    settingsStoreMock.settings = null
  })

  it('keeps the response time out of the header while the setting is off', () => {
    settingsStoreMock.settings = toSettings({ shouldShowResponseTime: false })

    const header = renderHeader()

    expect(header).toContain('Local/llama3.1:latest')
    expect(header).not.toContain('3.4 s')
    expect(header).not.toContain('Time the model took')
  })

  it('keeps the response time out of the header before the settings arrive', () => {
    expect(renderHeader()).not.toContain('3.4 s')
  })

  it('shows the response time after the model name of a finished check once the setting is on', () => {
    settingsStoreMock.settings = toSettings({ shouldShowResponseTime: true })

    expect(renderHeader()).toMatch(
      /Local\/llama3\.1:latest<\/span><span[^>]* title="Time the model took to check the text">· 3\.4 s<\/span>/,
    )
  })

  it('keeps the response time out of the header while a check is still running', () => {
    grammarStoreMock.status = { model: 'Local/llama3.1:latest', state: GrammarCheckState.CHECKING }
    settingsStoreMock.settings = toSettings({ shouldShowResponseTime: true })

    const header = renderHeader()

    expect(header).toContain('Local/llama3.1:latest')
    expect(header).not.toContain('3.4 s')
  })
})

describe('GrammarReviewPage copy feedback', () => {
  const getCopyButton = (): RenderedElement<{ onClick: () => void }> => {
    const view = renderPage()
    const button = renderedTreeUtil.listElements({ node: view.tree }).find((element) => {
      const children = element.props.children

      return element.type === 'button' && Array.isArray(children) && (children as unknown[]).includes('Copy')
    })
    if (button === undefined) {
      throw new Error('No copy button was rendered')
    }

    return button as RenderedElement<{ onClick: () => void }>
  }

  beforeEach(() => {
    vi.stubGlobal('document', { documentElement: { classList: { toggle: (): void => {} } } })
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn() }, platform: '' })
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('clears the pending feedback timer when the page unmounts', () => {
    getCopyButton().props.onClick()
    expect(vi.getTimerCount()).toBe(1)

    reactSsrHarnessSingleton().unmount()

    expect(vi.getTimerCount()).toBe(0)
  })

  it('restarts the feedback timer on a repeated copy', () => {
    const copy = getCopyButton().props.onClick
    copy()
    vi.advanceTimersByTime(1000)

    copy()

    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(1000)
    expect(renderPage().html).toContain('Copied')
    vi.advanceTimersByTime(500)
    expect(renderPage().html).not.toContain('Copied')
  })
})

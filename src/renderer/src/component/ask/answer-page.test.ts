// Supplements: no answer-page.contract.yaml exists on purpose: AnswerPage is a React component,
// which contract yaml cannot render. Covered here through server rendering with ReactSsrHarness is
// only the response time in the header: it stays hidden while the setting is off, also before the
// settings arrive and also while the answer is still being generated, and once the setting is on
// it follows the model name of a finished answer. Both store modules are mocked because a zustand
// store hands a server render its initial state only, `window` and `document` because the page
// listens for Escape on mount and applies the theme while mounting, and `#src/renderer/src/api`
// because the page subscribes to it on mount.
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AnswerPage } from '#src/renderer/src/component/ask/answer-page'
import { reactSsrHarnessSingleton } from '#src/renderer/src/component/settings/__tests__/react-ssr-harness'
import {
  type RenderedElement,
  renderedTreeUtil,
} from '#src/renderer/src/component/settings/__tests__/rendered-tree-util'
import { type AskResult, AskState, type AskStatus, type Settings } from '#src/shared/types'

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

const askStoreMock = vi.hoisted(() => ({
  askNow: vi.fn(),
  cancel: vi.fn(),
  init: vi.fn(),
  question: null as string | null,
  regenerate: vi.fn(),
  result: null as AskResult | null,
  status: undefined as AskStatus | undefined,
}))

const settingsStoreMock = vi.hoisted(() => ({
  load: vi.fn(),
  replace: vi.fn(),
  settings: null as Settings | null,
}))

vi.mock('#src/renderer/src/store/ask', () => ({
  useAskStore: (selector: (state: unknown) => unknown) => {
    return selector(askStoreMock)
  },
}))

vi.mock('#src/renderer/src/store/settings', () => ({
  useSettingsStore: (selector: (state: unknown) => unknown) => {
    return selector(settingsStoreMock)
  },
}))

type RenderedView = { html: string; tree: ReactNode }

const answer: AskResult = {
  answer: 'Paris.',
  generationDurationMs: 2500,
  langCode: 'en',
  model: 'Local/ask-model',
  question: 'What is the capital of France?',
}

const toSettings = (overrides: Partial<Settings> = {}): Settings => {
  return {
    askLlmModel: 'Local/ask-model',
    askPrompt: '',
    askResponseTimeoutMs: 30000,
    askShortcut: '',
    grammarLlmModel: '',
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

const documentMock = {
  documentElement: {
    classList: {
      toggle: (): void => {},
    },
  },
}

const windowMock = {
  addEventListener: (): void => {},
  close: (): void => {},
  matchMedia: () => {
    return { addEventListener: (): void => {}, matches: false, removeEventListener: (): void => {} }
  },
  removeEventListener: (): void => {},
}

const renderHeader = (): string => {
  const view = reactSsrHarnessSingleton().render({ component: AnswerPage, props: {} })

  return view.html.replaceAll('<!-- -->', '')
}

describe('AnswerPage response time', () => {
  beforeEach(() => {
    reactSsrHarnessSingleton().reset()
    askStoreMock.result = answer
    askStoreMock.status = { result: answer, state: AskState.DONE }
    settingsStoreMock.settings = null
    vi.stubGlobal('document', documentMock)
    vi.stubGlobal('window', windowMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps the response time out of the header while the setting is off', () => {
    settingsStoreMock.settings = toSettings({ shouldShowResponseTime: false })

    const header = renderHeader()

    expect(header).toContain('Local/ask-model')
    expect(header).not.toContain('2.5 s')
    expect(header).not.toContain('Time the model took')
  })

  it('keeps the response time out of the header before the settings arrive', () => {
    expect(renderHeader()).not.toContain('2.5 s')
  })

  it('shows the response time after the model name of a finished answer once the setting is on', () => {
    settingsStoreMock.settings = toSettings({ shouldShowResponseTime: true })

    expect(renderHeader()).toMatch(
      /Local\/ask-model<\/span><span[^>]* title="Time the model took to generate the answer">· 2\.5 s<\/span>/,
    )
  })

  it('keeps the response time out of the header while the answer is still being generated', () => {
    askStoreMock.status = { model: 'Local/ask-model', state: AskState.ANSWERING }
    settingsStoreMock.settings = toSettings({ shouldShowResponseTime: true })

    const header = renderHeader()

    expect(header).toContain('Local/ask-model')
    expect(header).not.toContain('2.5 s')
  })
})

describe('AnswerPage copy feedback', () => {
  const getCopyButton = (): RenderedElement<{ onClick: () => void }> => {
    const view = reactSsrHarnessSingleton().render({ component: AnswerPage, props: {} })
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
    reactSsrHarnessSingleton().reset()
    askStoreMock.result = answer
    askStoreMock.status = { result: answer, state: AskState.DONE }
    settingsStoreMock.settings = null
    vi.stubGlobal('document', documentMock)
    vi.stubGlobal('window', windowMock)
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
    expect(reactSsrHarnessSingleton().render({ component: AnswerPage, props: {} }).html).toContain('Copied')
    vi.advanceTimersByTime(500)
    expect(reactSsrHarnessSingleton().render({ component: AnswerPage, props: {} }).html).not.toContain('Copied')
  })
})

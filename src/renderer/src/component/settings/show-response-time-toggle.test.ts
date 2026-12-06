// Supplements: no show-response-time-toggle.contract.yaml exists on purpose: ShowResponseTimeToggle
// is a React component, which contract yaml cannot render. Covered here through server rendering
// the way thinking-toggle.test.ts does it: the row names the setting and says where the time shows,
// the switch reports the stored state, and clicking the switch (rendered on its own with the props
// the row gives it) hands the parent the opposite state. The row sits in the Ask tab and in the
// Grammar tab, so both tabs are rendered as well, to check that each one reads and saves the one
// setting they share. The settings store module is mocked because a zustand store hands a server
// render its initial state only.
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { reactSsrHarnessSingleton } from '#src/renderer/src/component/settings/__tests__/react-ssr-harness'
import {
  type RenderedElement,
  renderedTreeUtil,
} from '#src/renderer/src/component/settings/__tests__/rendered-tree-util'
import { GeneralTabAsk } from '#src/renderer/src/component/settings/general-tab-ask'
import { GeneralTabGrammar } from '#src/renderer/src/component/settings/general-tab-grammar'
import { ShowResponseTimeToggle } from '#src/renderer/src/component/settings/show-response-time-toggle'
import { Toggle } from '#src/renderer/src/component/ui/toggle'
import { type Settings } from '#src/shared/types'

vi.mock('react', async (importOriginal) => {
  const { reactSsrHarnessSingleton } = await import('#src/renderer/src/component/settings/__tests__/react-ssr-harness')

  return reactSsrHarnessSingleton().toTrackedReact({ importOriginal })
})

const settingsStoreMock = vi.hoisted(() => ({
  settings: null as Settings | null,
  update: vi.fn(),
}))

vi.mock('#src/renderer/src/store/settings', () => ({
  useSettingsStore: (selector: (state: unknown) => unknown) => {
    return selector(settingsStoreMock)
  },
}))

type RenderedView = { html: string; tree: ReactNode }

type SwitchButtonProps = { onClick: () => void }

type SwitchProps = Parameters<typeof Toggle>[0]

type RowProps = Parameters<typeof ShowResponseTimeToggle>[0]

type TabComponent = () => ReactNode

const onChangeEnabledMock = vi.fn()

const settings = (overrides: Partial<Settings> = {}): Settings => {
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

const renderToggle = (overrides: Partial<RowProps> = {}): RenderedView => {
  return reactSsrHarnessSingleton().render({
    component: ShowResponseTimeToggle,
    props: { isEnabled: false, onChangeEnabled: onChangeEnabledMock, ...overrides },
  })
}

const renderTab = (tab: TabComponent): RenderedView => {
  return reactSsrHarnessSingleton().render({ component: tab, props: {} })
}

const renderRowOfTab = (tab: TabComponent): RenderedView => {
  const tabView = renderTab(tab)
  const row = renderedTreeUtil.getRequiredElement<RowProps>({ node: tabView.tree, type: ShowResponseTimeToggle })

  return reactSsrHarnessSingleton().render({ component: ShowResponseTimeToggle, props: row.props })
}

const getSwitch = (view: RenderedView): RenderedElement<SwitchProps> => {
  return renderedTreeUtil.getRequiredElement<SwitchProps>({ node: view.tree, type: Toggle })
}

const getSwitchButton = (view: RenderedView): RenderedElement<SwitchButtonProps> => {
  return renderedTreeUtil.getRequiredElement<SwitchButtonProps>({ node: view.tree, type: 'button' })
}

const clickSwitch = (switchProps: SwitchProps): void => {
  const switchView = reactSsrHarnessSingleton().render({ component: Toggle, props: switchProps })

  getSwitchButton(switchView).props.onClick()
}

beforeEach(() => {
  reactSsrHarnessSingleton().reset()
  onChangeEnabledMock.mockReset()
  settingsStoreMock.update.mockReset()
  settingsStoreMock.settings = null
})

describe('ShowResponseTimeToggle', () => {
  it('names the setting, says where the time shows and shows it off', () => {
    const view = renderToggle()

    expect(view.html).toContain('Show response time')
    expect(view.html).toContain('next to its name in the Ask and Grammar popups')
    expect(view.html).toContain('aria-label="Show response time"')
    expect(view.html).toContain('aria-checked="false"')
    expect(getSwitch(view).props.checked).toBe(false)
  })

  it('shows the setting on when it is stored as on', () => {
    const view = renderToggle({ isEnabled: true })

    expect(view.html).toContain('aria-checked="true"')
    expect(getSwitch(view).props.checked).toBe(true)
  })

  it.each([
    [true, false],
    [false, true],
  ])('hands the parent %s once a switch that shows %s is clicked', (expectedEnabled, isEnabled) => {
    clickSwitch(getSwitch(renderToggle({ isEnabled })).props)

    expect(onChangeEnabledMock).toHaveBeenCalledTimes(1)
    expect(onChangeEnabledMock).toHaveBeenCalledWith(expectedEnabled)
  })
})

describe.each([
  ['the Ask tab', GeneralTabAsk],
  ['the Grammar tab', GeneralTabGrammar],
] as const)('the switch in %s', (_label, tab) => {
  it('renders nothing before the settings arrive', () => {
    expect(renderTab(tab).html).toBe('')
  })

  it('shows the setting as it is stored', () => {
    settingsStoreMock.settings = settings({ shouldShowResponseTime: true })

    expect(getSwitch(renderRowOfTab(tab)).props.checked).toBe(true)
  })

  it('saves the switch as the setting it shares with the other tab', () => {
    settingsStoreMock.settings = settings({ shouldShowResponseTime: false })

    clickSwitch(getSwitch(renderRowOfTab(tab)).props)

    expect(settingsStoreMock.update).toHaveBeenCalledTimes(1)
    expect(settingsStoreMock.update).toHaveBeenCalledWith({ shouldShowResponseTime: true })
  })
})

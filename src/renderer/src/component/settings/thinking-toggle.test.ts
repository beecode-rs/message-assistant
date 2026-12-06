// Supplements: no thinking-toggle.contract.yaml exists on purpose: ThinkingToggle is a React
// component, which contract yaml cannot render. Covered here through server rendering the way
// mac-native-idle-unload-input.test.ts does it: the row names the setting and explains it for the
// kind of the provider and for no other kind, the switch reports the stored state, and clicking the
// switch (rendered on its own with the props the row gives it) hands the parent the opposite state.
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { reactSsrHarnessSingleton } from '#src/renderer/src/component/settings/__tests__/react-ssr-harness'
import {
  type RenderedElement,
  renderedTreeUtil,
} from '#src/renderer/src/component/settings/__tests__/rendered-tree-util'
import { ThinkingToggle } from '#src/renderer/src/component/settings/thinking-toggle'
import { Toggle } from '#src/renderer/src/component/ui/toggle'
import { LlmProviderUtil } from '#src/shared/llm/llm-provider-util'
import { LlmProviderKind } from '#src/shared/types'

vi.mock('react', async (importOriginal) => {
  const { reactSsrHarnessSingleton } = await import('#src/renderer/src/component/settings/__tests__/react-ssr-harness')

  return reactSsrHarnessSingleton().toTrackedReact({ importOriginal })
})

type RenderedView = { html: string; tree: ReactNode }

type SwitchButtonProps = { onClick: () => void }

type SwitchProps = Parameters<typeof Toggle>[0]

type ComponentProps = {
  isEnabled: boolean
  kind: LlmProviderKind
  onChangeEnabled: (isEnabled: boolean) => void
}

const onChangeEnabledMock = vi.fn()

const renderToggle = (overrides: Partial<ComponentProps> = {}): RenderedView => {
  return reactSsrHarnessSingleton().render({
    component: ThinkingToggle,
    props: { isEnabled: false, kind: LlmProviderKind.Z_AI, onChangeEnabled: onChangeEnabledMock, ...overrides },
  })
}

const getSwitch = (view: RenderedView): RenderedElement<SwitchProps> => {
  return renderedTreeUtil.getRequiredElement<SwitchProps>({ node: view.tree, type: Toggle })
}

const getSwitchButton = (view: RenderedView): RenderedElement<SwitchButtonProps> => {
  return renderedTreeUtil.getRequiredElement<SwitchButtonProps>({ node: view.tree, type: 'button' })
}

beforeEach(() => {
  reactSsrHarnessSingleton().reset()
  onChangeEnabledMock.mockReset()
})

describe('ThinkingToggle', () => {
  it('names the setting, explains it for the kind of the provider and shows it off', () => {
    const view = renderToggle()
    const description = new LlmProviderUtil().getThinkingDescription({ kind: LlmProviderKind.Z_AI })

    expect(view.html).toContain('Thinking')
    expect(view.html).toContain(description)
    expect(view.html).toContain('aria-label="Provider thinking"')
    expect(view.html).toContain('aria-checked="false"')
    expect(getSwitch(view).props.checked).toBe(false)
  })

  it('explains the setting for its own kind, not for another', () => {
    const util = new LlmProviderUtil()
    const html = renderToggle({ kind: LlmProviderKind.OLLAMA }).html

    expect(html).toContain(util.getThinkingDescription({ kind: LlmProviderKind.OLLAMA }))
    expect(html).not.toContain(util.getThinkingDescription({ kind: LlmProviderKind.Z_AI }))
  })

  it('shows the setting on when the provider has it on', () => {
    const view = renderToggle({ isEnabled: true })

    expect(view.html).toContain('aria-checked="true"')
    expect(getSwitch(view).props.checked).toBe(true)
  })

  it.each([
    [true, false],
    [false, true],
  ])('hands the parent %s once a switch that shows %s is clicked', (expectedEnabled, isEnabled) => {
    const switchProps = getSwitch(renderToggle({ isEnabled })).props
    const switchView = reactSsrHarnessSingleton().render({ component: Toggle, props: switchProps })

    getSwitchButton(switchView).props.onClick()

    expect(onChangeEnabledMock).toHaveBeenCalledTimes(1)
    expect(onChangeEnabledMock).toHaveBeenCalledWith(expectedEnabled)
  })
})

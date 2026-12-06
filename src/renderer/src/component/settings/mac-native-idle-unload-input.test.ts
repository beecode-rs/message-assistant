// Supplements: no mac-native-idle-unload-input.contract.yaml exists on purpose:
// MacNativeIdleUnloadInput is a React component, which contract yaml cannot render. Covered here
// through server rendering the way mac-native-model-manager.test.ts does it: the repository has no
// DOM test environment, so ReactSsrHarness captures the element tree the component returns, keeps
// its state between renders and lets a test call the handlers it finds in that tree. Handlers are
// read again from every fresh render, because each render creates its own ones. Covered: what the
// field shows and how it is bounded, which drafts are handed to the parent on blur (a whole number
// inside the range, spaces allowed), which are refused with the explanation and the stored value
// kept (empty, out of range, a fraction, not a number), that nothing is saved for an unchanged
// value, that the explanation clears on the next edit, Enter committing the value, and the draft
// following a new value from the parent.
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { reactSsrHarnessSingleton } from '#src/renderer/src/component/settings/__tests__/react-ssr-harness'
import {
  type RenderedElement,
  renderedTreeUtil,
} from '#src/renderer/src/component/settings/__tests__/rendered-tree-util'
import { MacNativeIdleUnloadInput } from '#src/renderer/src/component/settings/mac-native-idle-unload-input'
import {
  MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT,
  MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX,
  MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN,
} from '#src/shared/llm/llm-defaults'

vi.mock('react', async (importOriginal) => {
  const { reactSsrHarnessSingleton } = await import('#src/renderer/src/component/settings/__tests__/react-ssr-harness')

  return reactSsrHarnessSingleton().toTrackedReact({ importOriginal })
})

type RenderedView = { html: string; tree: ReactNode }

type IdleUnloadInputProps = {
  onBlur: () => void
  onChange: (event: { target: { value: string } }) => void
  onKeyDown: (event: { key: string; currentTarget: { blur: () => void } }) => void
  value: string
}

type ComponentProps = { onChangeSeconds: (seconds: number) => void; valueSeconds: number }

const onChangeSecondsMock = vi.fn()

const rangeExplanation = `The idle time must be a whole number from ${String(
  MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN,
)} to ${String(MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX)} seconds. It was not saved.`

const renderInput = (overrides: Partial<ComponentProps> = {}): RenderedView => {
  return reactSsrHarnessSingleton().render({
    component: MacNativeIdleUnloadInput,
    props: { onChangeSeconds: onChangeSecondsMock, valueSeconds: MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT, ...overrides },
  })
}

const getInput = (view: RenderedView): RenderedElement<IdleUnloadInputProps> => {
  return renderedTreeUtil.getRequiredElement<IdleUnloadInputProps>({ node: view.tree, type: 'input' })
}

const getExplanation = (view: RenderedView): unknown => {
  return renderedTreeUtil.listElements({ node: view.tree }).find((element) => {
    return element.type === 'p' && String(element.props.className).includes('red')
  })?.props.children
}

const editAndBlur = (overrides: Partial<ComponentProps>, draft: string): RenderedView => {
  getInput(renderInput(overrides)).props.onChange({ target: { value: draft } })
  getInput(renderInput(overrides)).props.onBlur()

  return renderInput(overrides)
}

beforeEach(() => {
  reactSsrHarnessSingleton().reset()
  onChangeSecondsMock.mockReset()
})

describe('MacNativeIdleUnloadInput', () => {
  it('shows the stored value inside the bounds of the setting, without a complaint', () => {
    const view = renderInput()

    expect(view.html).toContain('Unload after idle')
    expect(view.html).toContain(
      'The model is loaded on first use and removed from memory after this many seconds without requests.',
    )
    expect(view.html).toContain('aria-label="Provider idle unload"')
    expect(view.html).toContain(`min="${String(MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN)}"`)
    expect(view.html).toContain(`max="${String(MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX)}"`)
    expect(view.html).toContain('step="1"')
    expect(view.html).toContain(`value="${String(MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT)}"`)
    expect(view.html).toContain('aria-invalid="false"')
    expect(getExplanation(view)).toBeUndefined()
  })

  it.each([
    ['10', 10],
    ['120', 120],
    ['3600', 3600],
    [' 300 ', 300],
  ] as const)('hands %j to the parent as %i when the field loses focus', (draft, seconds) => {
    const view = editAndBlur({}, draft)

    expect(onChangeSecondsMock).toHaveBeenCalledTimes(1)
    expect(onChangeSecondsMock).toHaveBeenCalledWith(seconds)
    expect(getInput(view).props.value).toBe(String(seconds))
    expect(view.html).toContain('aria-invalid="false"')
    expect(getExplanation(view)).toBeUndefined()
  })

  it('saves nothing when the field loses focus with the stored value', () => {
    editAndBlur({}, '60')
    editAndBlur({}, ' 60 ')

    expect(onChangeSecondsMock).not.toHaveBeenCalled()
  })

  it.each(['', '9', '3601', '-5', '12.5', 'abc'])(
    'keeps the stored value, explains the problem and saves nothing when the field holds %j',
    (draft) => {
      const view = editAndBlur({}, draft)

      expect(onChangeSecondsMock).not.toHaveBeenCalled()
      expect(getExplanation(view)).toBe(rangeExplanation)
      expect(view.html).toContain('aria-invalid="true"')
      expect(getInput(view).props.value).toBe(String(MAC_NATIVE_IDLE_UNLOAD_SECONDS_DEFAULT))
    },
  )

  it('clears the explanation as soon as the field is edited again', () => {
    getInput(editAndBlur({}, 'abc')).props.onChange({ target: { value: '90' } })
    const view = renderInput()

    expect(getExplanation(view)).toBeUndefined()
    expect(view.html).toContain('aria-invalid="false"')
    expect(getInput(view).props.value).toBe('90')
    expect(onChangeSecondsMock).not.toHaveBeenCalled()
  })

  it('commits the value through the blur that Enter asks for', () => {
    getInput(renderInput()).props.onChange({ target: { value: '120' } })
    const view = renderInput()
    const blur = vi.fn(() => {
      getInput(view).props.onBlur()
    })

    getInput(view).props.onKeyDown({ currentTarget: { blur }, key: 'Enter' })

    expect(blur).toHaveBeenCalledTimes(1)
    expect(onChangeSecondsMock).toHaveBeenCalledWith(120)
  })

  it('leaves the field alone on any other key', () => {
    const blur = vi.fn()

    getInput(renderInput()).props.onKeyDown({ currentTarget: { blur }, key: 'Escape' })

    expect(blur).not.toHaveBeenCalled()
  })

  it('follows a new value from the parent, dropping an unconfirmed draft', () => {
    getInput(renderInput()).props.onChange({ target: { value: '99' } })
    expect(getInput(renderInput()).props.value).toBe('99')

    expect(getInput(renderInput({ valueSeconds: 300 })).props.value).toBe('300')
    expect(onChangeSecondsMock).not.toHaveBeenCalled()
  })
})

// Supplements: no mac-native-model-row.contract.yaml exists on purpose: MacNativeModelRow is a
// React component, which contract yaml cannot render. Covered here through server rendering with
// ReactSsrHarness, which captures the element tree the component returns so a test can read the
// checkbox state off it and reach its handlers. Covered: the checkbox mirrors the allow list and
// is marked as the allowed switch, the title and the size are shown, a detail shows up under the
// title only when there is one, and the checkbox and the remove button reach the caller.
import { describe, expect, it, vi } from 'vitest'

import { reactSsrHarnessSingleton } from '#src/renderer/src/component/settings/__tests__/react-ssr-harness'
import {
  type RenderedElement,
  renderedTreeUtil,
} from '#src/renderer/src/component/settings/__tests__/rendered-tree-util'
import { MacNativeModelRow } from '#src/renderer/src/component/settings/mac-native-model-row'
import type { MacNativeModel } from '#src/shared/types'

type CheckboxProps = { checked: boolean; onChange: () => void; title: string }

type RemoveButtonProps = { onClick: () => void }

type RowProps = {
  detail: string | null
  isChecked: boolean
  model: MacNativeModel
  onRemove: () => void
  onToggle: () => void
}

type RenderedRow = {
  checkbox: RenderedElement<CheckboxProps>
  html: string
  onRemove: () => void
  onToggle: () => void
  removeButton: RenderedElement<RemoveButtonProps>
}

const model: MacNativeModel = {
  id: 'qwen2.5-7b-instruct',
  repoId: 'Qwen/Qwen2.5-7B-Instruct-GGUF',
  sizeBytes: 4670482121,
  title: 'qwen2.5-7b-instruct',
}

const renderRow = (overrides: Partial<RowProps> = {}): RenderedRow => {
  const onRemove = vi.fn<() => void>()
  const onToggle = vi.fn<() => void>()
  const { html, tree } = reactSsrHarnessSingleton().render({
    component: MacNativeModelRow,
    props: { detail: null, isChecked: false, model, onRemove, onToggle, ...overrides },
  })
  const elements = renderedTreeUtil.listElements({ node: tree })

  return {
    checkbox: renderedTreeUtil.getRequiredElement<CheckboxProps>({ node: tree, type: 'input' }),
    html,
    onRemove,
    onToggle,
    removeButton: renderedTreeUtil.getRequiredElement<RemoveButtonProps>({ node: tree, type: 'button' }),
  }
}

describe('MacNativeModelRow', () => {
  it('shows the checkbox as the allowed switch, following the allow list', () => {
    expect(renderRow().checkbox.props).toMatchObject({ checked: false, title: 'Allowed' })
    expect(renderRow({ isChecked: true }).checkbox.props.checked).toBe(true)
    expect(renderRow({ isChecked: true }).html).toContain('checked=""')
  })

  it('shows the title and the size of the model', () => {
    const rendered = renderRow()

    expect(rendered.html).toContain('>qwen2.5-7b-instruct</span>')
    expect(rendered.html).toContain('4.3 GB')
  })

  it('shows a detail under the title only when there is one', () => {
    expect(renderRow({ detail: model.repoId }).html).toContain(`>${model.repoId}</span>`)
    expect(renderRow().html).not.toContain(model.repoId)
  })

  it('routes the checkbox and the remove button to the caller', () => {
    const rendered = renderRow()

    expect(rendered.checkbox.props.onChange).toBe(rendered.onToggle)
    expect(rendered.removeButton.props.onClick).toBe(rendered.onRemove)
    expect(rendered.html).toContain(`aria-label="Remove model ${model.title}"`)
    expect(rendered.html).toContain('title="Remove model"')
  })
})

// Supplements: no local-download-progress.contract.yaml exists on purpose:
// LocalDownloadProgress is a React component, which contract yaml cannot render. Covered here
// through server rendering with ReactSsrHarness, which captures the element tree the component
// returns so a test can read the label and the bar width off it. Covered: the label and the bar for
// each state the manager shows (queued, downloading with and without a known size, verifying), the
// rounding of the percentage, and that cancelling reaches the caller.
import { describe, expect, it, vi } from 'vitest'

import { reactSsrHarnessSingleton } from '#src/renderer/src/component/settings/__tests__/react-ssr-harness'
import {
  type RenderedElement,
  renderedTreeUtil,
} from '#src/renderer/src/component/settings/__tests__/rendered-tree-util'
import { LocalDownloadProgress } from '#src/renderer/src/component/settings/local-download-progress'
import { CancelButton } from '#src/renderer/src/component/ui/cancel-button'
import type { LocalModelDownloadProgress } from '#src/shared/types'

type BarProps = { className: string; style: { width: string } }

type RenderedProgress = {
  bar: RenderedElement<BarProps>
  cancelButton: RenderedElement<{ onClick: () => void }>
  label: unknown
  onCancel: () => void
}

const toProgress = (overrides: Partial<LocalModelDownloadProgress> = {}): LocalModelDownloadProgress => {
  return {
    errorMessage: null,
    modelId: 'gemma-4-12b-it-qat-q4_0',
    receivedBytes: 0,
    repoId: 'owner/repo',
    state: 'downloading',
    totalBytes: 0,
    weightPath: 'model.gguf',
    ...overrides,
  }
}

const renderProgress = (progress: LocalModelDownloadProgress): RenderedProgress => {
  const onCancel = vi.fn<() => void>()
  const { tree } = reactSsrHarnessSingleton().render({
    component: LocalDownloadProgress,
    props: { onCancel, progress },
  })
  const elements = renderedTreeUtil.listElements({ node: tree })
  const bar = elements.find((element) => {
    return element.props.style !== undefined
  }) as RenderedElement<BarProps>
  const labelElement = elements.find((element) => {
    return element.type === 'span'
  })

  return {
    bar,
    cancelButton: renderedTreeUtil.getRequiredElement<{ onClick: () => void }>({ node: tree, type: CancelButton }),
    label: labelElement?.props.children,
    onCancel,
  }
}

describe('LocalDownloadProgress', () => {
  it('shows a queued download at zero, without a pulsing bar', () => {
    const rendered = renderProgress(toProgress({ state: 'queued' }))

    expect(rendered.label).toBe('Queued…')
    expect(rendered.bar.props.style.width).toBe('0%')
    expect(rendered.bar.props.className).not.toContain('animate-pulse')
  })

  it('shows a verifying download at full width, without a pulsing bar', () => {
    const rendered = renderProgress(toProgress({ receivedBytes: 200, state: 'verifying', totalBytes: 200 }))

    expect(rendered.label).toBe('Verifying…')
    expect(rendered.bar.props.style.width).toBe('100%')
    expect(rendered.bar.props.className).not.toContain('animate-pulse')
  })

  it('shows a pulsing bar and the bytes so far while the size of the download is unknown', () => {
    const rendered = renderProgress(toProgress({ receivedBytes: 1536 }))

    expect(rendered.label).toBe('Downloading… 1.5 KB')
    expect(rendered.bar.props.style.width).toBe('100%')
    expect(rendered.bar.props.className).toContain('motion-safe:animate-pulse')
  })

  it('shows the bytes so far out of the total, and their share as the bar width', () => {
    const rendered = renderProgress(toProgress({ receivedBytes: 50, totalBytes: 200 }))

    expect(rendered.label).toBe('50 B of 200 B')
    expect(rendered.bar.props.style.width).toBe('25%')
    expect(rendered.bar.props.className).not.toContain('animate-pulse')
  })

  it('shows nothing received as an empty bar', () => {
    const rendered = renderProgress(toProgress({ totalBytes: 200 }))

    expect(rendered.label).toBe('0 B of 200 B')
    expect(rendered.bar.props.style.width).toBe('0%')
  })

  it('rounds the share down and never lets it pass the full bar', () => {
    expect(renderProgress(toProgress({ receivedBytes: 1, totalBytes: 3 })).bar.props.style.width).toBe('33%')
    expect(renderProgress(toProgress({ receivedBytes: 250, totalBytes: 200 })).bar.props.style.width).toBe('100%')
  })

  it('routes the cancel button to the caller', () => {
    const rendered = renderProgress(toProgress())

    expect(rendered.cancelButton.props.onClick).toBe(rendered.onCancel)
  })
})

// Supplements: no mac-native-engine-status-line.contract.yaml exists on purpose:
// MacNativeEngineStatusLine is a React component, which contract yaml cannot render. Covered here
// through a static render, the way provider-card.test.ts does it, with the store module mocked
// because a zustand store hands a server render its initial state only. Covered: the text for each
// state of the engine (no status yet, nothing loaded, a catalog model in memory, a model from
// another repository in memory) and that an inactive engine never names a model.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { MacNativeEngineStatusLine } from '#src/renderer/src/component/settings/mac-native-engine-status-line'
import { MAC_NATIVE_MODEL_CATALOG } from '#src/shared/llm/mac-native-model-catalog'
import type { MacNativeEngineStatus } from '#src/shared/types'

const engineStatusHolder = vi.hoisted(() => ({ current: null as MacNativeEngineStatus | null }))

vi.mock('#src/renderer/src/store/mac-native-model', () => ({
  useMacNativeModelStore: (selector: (state: { engineStatus: MacNativeEngineStatus | null }) => unknown) => {
    return selector({ engineStatus: engineStatusHolder.current })
  },
}))

const renderStatusLine = (engineStatus: MacNativeEngineStatus | null): string => {
  engineStatusHolder.current = engineStatus

  return renderToStaticMarkup(createElement(MacNativeEngineStatusLine))
}

describe('MacNativeEngineStatusLine', () => {
  const [catalogModel] = MAC_NATIVE_MODEL_CATALOG

  it('renders nothing while the engine status is unknown', () => {
    expect(renderStatusLine(null)).toBe('')
  })

  it('says that no model is loaded while the engine is idle', () => {
    expect(renderStatusLine({ isActive: false, modelId: null })).toContain('No model is loaded')
  })

  it('says that no model is loaded while the engine is idle, even when a model id is left over', () => {
    const html = renderStatusLine({ isActive: false, modelId: catalogModel.id })

    expect(html).toContain('No model is loaded')
    expect(html).not.toContain(catalogModel.title)
  })

  it('says that no model is loaded while the engine is active without a model', () => {
    expect(renderStatusLine({ isActive: true, modelId: null })).toContain('No model is loaded')
  })

  it('names a catalog model in memory by its title', () => {
    expect(renderStatusLine({ isActive: true, modelId: catalogModel.id })).toContain(`In memory: ${catalogModel.title}`)
  })

  it('names a model from another repository in memory by its id', () => {
    expect(renderStatusLine({ isActive: true, modelId: 'qwen2.5-7b-instruct' })).toContain(
      'In memory: qwen2.5-7b-instruct',
    )
  })
})

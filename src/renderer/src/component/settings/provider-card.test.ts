// Supplements: no provider-card.contract.yaml exists on purpose: ProviderCard is a React
// component, which contract yaml cannot render. Covered here through a static render, since the
// repository has no DOM test environment and clicks cannot be simulated (the endpoint lookups the
// click handlers rely on are covered in llm-provider-util.test.ts): the API URL row of a Z.ai
// provider offers Standard API, Coding Plan and Custom and shows the URL field only for Custom,
// the stored base URL decides which option is selected, and a kind with a single endpoint keeps
// the plain URL field; the context length row is offered to an Ollama provider only, showing its
// stored value or the default. `#src/renderer/src/api` is mocked because it reads `window.api`,
// which is absent outside Electron.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { ProviderCard } from '#src/renderer/src/component/settings/provider-card'
import {
  OLLAMA_CONTEXT_TOKENS_DEFAULT,
  OLLAMA_CONTEXT_TOKENS_MAX,
  OLLAMA_CONTEXT_TOKENS_MIN,
} from '#src/shared/llm/llm-defaults'
import { type LlmProviderSettings, LlmProviderKind } from '#src/shared/types'

vi.mock('#src/renderer/src/api', () => ({ api: {} }))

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

const renderCard = (cardProvider: LlmProviderSettings): string => {
  return renderToStaticMarkup(
    createElement(ProviderCard, {
      onChange: (): void => {},
      onRemove: (): void => {},
      provider: cardProvider,
      providers: [cardProvider],
    }),
  )
}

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
    expect(html).toContain(`min="${String(OLLAMA_CONTEXT_TOKENS_MIN)}"`)
    expect(html).toContain(`max="${String(OLLAMA_CONTEXT_TOKENS_MAX)}"`)
    expect(html).toContain('value="4096"')
  })

  it('shows the default context length to an Ollama provider that has none stored', () => {
    const html = renderCard(provider({ kind: LlmProviderKind.OLLAMA, name: 'Local', ollama: undefined }))

    expect(html).toContain(`value="${String(OLLAMA_CONTEXT_TOKENS_DEFAULT)}"`)
  })

  it('offers no context length to the cloud kinds, even with a stale value stored', () => {
    const html = renderCard(provider({ ollama: { contextTokens: 4096 } }))

    expect(html).not.toContain('Context length')
    expect(html).not.toContain('value="4096"')
  })
})

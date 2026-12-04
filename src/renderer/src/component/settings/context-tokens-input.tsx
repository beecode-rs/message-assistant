import { useEffect, useState } from 'react'

import { Row } from '#src/renderer/src/component/ui/row'
import { OLLAMA_CONTEXT_TOKENS_MAX, OLLAMA_CONTEXT_TOKENS_MIN } from '#src/shared/llm/llm-defaults'
import { LlmProviderUtil } from '#src/shared/llm/llm-provider-util'

const INPUT_CLASS_NAME =
  'w-28 px-3 py-1.5 text-sm text-right rounded-lg border border-mid-gray/40 bg-mid-gray/10 focus:outline-none focus:ring-1 focus:ring-logo-primary'

export function ContextTokensInput(props: {
  valueTokens: number
  onChangeTokens: (tokens: number) => void
}): React.JSX.Element {
  const { valueTokens, onChangeTokens } = props
  const [draftTokens, setDraftTokens] = useState(String(valueTokens))
  const [tokensError, setTokensError] = useState<string | null>(null)
  const llmProviderUtil = new LlmProviderUtil()

  useEffect(() => {
    setDraftTokens(String(valueTokens))
  }, [valueTokens])

  return (
    <>
      <Row
        title="Context length"
        description="Tokens the model can see per request, prompt plus answer. A larger value uses more memory."
      >
        <input
          type="number"
          aria-label="Provider context length"
          aria-invalid={tokensError !== null}
          className={INPUT_CLASS_NAME}
          min={OLLAMA_CONTEXT_TOKENS_MIN}
          max={OLLAMA_CONTEXT_TOKENS_MAX}
          step={1}
          value={draftTokens}
          onChange={(e) => {
            setDraftTokens(e.target.value)
            setTokensError(null)
          }}
          onBlur={commitDraftTokens}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur()
            }
          }}
        />
      </Row>
      {tokensError !== null && <p className="px-4 py-2 text-xs text-red-500">{tokensError}</p>}
    </>
  )

  function commitDraftTokens(): void {
    const tokens = Number(draftTokens)
    const isTokensValid = draftTokens.trim() !== '' && llmProviderUtil.isContextTokensValid({ tokens })
    if (!isTokensValid) {
      setDraftTokens(String(valueTokens))
      setTokensError(getTokensError())

      return
    }
    setDraftTokens(String(tokens))
    if (tokens !== valueTokens) {
      onChangeTokens(tokens)
    }
  }

  function getTokensError(): string {
    const minTokens = String(OLLAMA_CONTEXT_TOKENS_MIN)
    const maxTokens = String(OLLAMA_CONTEXT_TOKENS_MAX)

    return `The context length must be a whole number from ${minTokens} to ${maxTokens} tokens. It was not saved.`
  }
}

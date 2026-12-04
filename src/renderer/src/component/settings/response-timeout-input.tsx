import { Row } from '#src/renderer/src/component/ui/row'
import { LLM_RESPONSE_TIMEOUT_MAX_MS, LLM_RESPONSE_TIMEOUT_MIN_MS } from '#src/shared/llm/llm-defaults'

const INPUT_CLASS_NAME =
  'w-24 px-3 py-1.5 text-sm text-right rounded-lg border border-mid-gray/40 bg-mid-gray/10 focus:outline-none focus:ring-1 focus:ring-logo-primary'

export function ResponseTimeoutInput(params: {
  ariaLabel: string
  valueMs: number
  onChangeMs: (ms: number) => void
}): React.JSX.Element {
  const { ariaLabel, valueMs, onChangeMs } = params

  return (
    <Row
      title="Response timeout"
      description="Seconds to wait for the model before the request is dropped. Slow local models may need more."
    >
      <input
        type="number"
        aria-label={ariaLabel}
        className={INPUT_CLASS_NAME}
        min={minSeconds()}
        max={maxSeconds()}
        step={1}
        value={secondsFromMs({ ms: valueMs })}
        onBlur={() => {
          onChangeMs(clampMs({ ms: valueMs }))
        }}
        onChange={(e) => {
          const ms = resolveMs({ raw: e.target.value })
          if (ms !== null) {
            onChangeMs(ms)
          }
        }}
      />
    </Row>
  )

  function minSeconds(): number {
    return LLM_RESPONSE_TIMEOUT_MIN_MS / 1000
  }

  function maxSeconds(): number {
    return LLM_RESPONSE_TIMEOUT_MAX_MS / 1000
  }

  function secondsFromMs(p: { ms: number }): number {
    return Math.round(p.ms / 1000)
  }

  function resolveMs(p: { raw: string }): number | null {
    if (p.raw.trim() === '') {
      return null
    }
    const seconds = Number(p.raw)
    if (!Number.isFinite(seconds)) {
      return null
    }

    return clampMs({ ms: seconds * 1000 })
  }

  function clampMs(p: { ms: number }): number {
    if (p.ms < LLM_RESPONSE_TIMEOUT_MIN_MS) {
      return LLM_RESPONSE_TIMEOUT_MIN_MS
    }
    if (p.ms > LLM_RESPONSE_TIMEOUT_MAX_MS) {
      return LLM_RESPONSE_TIMEOUT_MAX_MS
    }

    return p.ms
  }
}

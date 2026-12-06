import { useEffect, useState } from 'react'

import { Row } from '#src/renderer/src/component/ui/row'
import { MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX, MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN } from '#src/shared/llm/llm-defaults'
import { LlmProviderUtil } from '#src/shared/llm/llm-provider-util'

const INPUT_CLASS_NAME =
  'w-28 px-3 py-1.5 text-sm text-right rounded-lg border border-mid-gray/40 bg-mid-gray/10 focus:outline-none focus:ring-1 focus:ring-logo-primary'

export function MacNativeIdleUnloadInput(props: {
  valueSeconds: number
  onChangeSeconds: (seconds: number) => void
}): React.JSX.Element {
  const { valueSeconds, onChangeSeconds } = props
  const [draftSeconds, setDraftSeconds] = useState(String(valueSeconds))
  const [secondsError, setSecondsError] = useState<string | null>(null)
  const llmProviderUtil = new LlmProviderUtil()

  useEffect(() => {
    setDraftSeconds(String(valueSeconds))
  }, [valueSeconds])

  return (
    <>
      <Row
        title="Unload after idle"
        description="The model is loaded on first use and removed from memory after this many seconds without requests."
      >
        <input
          type="number"
          aria-label="Provider idle unload"
          aria-invalid={secondsError !== null}
          className={INPUT_CLASS_NAME}
          min={MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN}
          max={MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX}
          step={1}
          value={draftSeconds}
          onChange={(e) => {
            setDraftSeconds(e.target.value)
            setSecondsError(null)
          }}
          onBlur={commitDraftSeconds}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur()
            }
          }}
        />
      </Row>
      {secondsError !== null && <p className="px-4 py-2 text-xs text-red-500">{secondsError}</p>}
    </>
  )

  function commitDraftSeconds(): void {
    const seconds = Number(draftSeconds)
    const isSecondsValid = draftSeconds.trim() !== '' && llmProviderUtil.isIdleUnloadSecondsValid({ seconds })
    if (!isSecondsValid) {
      setDraftSeconds(String(valueSeconds))
      setSecondsError(getSecondsError())

      return
    }
    setDraftSeconds(String(seconds))
    if (seconds !== valueSeconds) {
      onChangeSeconds(seconds)
    }
  }

  function getSecondsError(): string {
    const minSeconds = String(MAC_NATIVE_IDLE_UNLOAD_SECONDS_MIN)
    const maxSeconds = String(MAC_NATIVE_IDLE_UNLOAD_SECONDS_MAX)

    return `The idle time must be a whole number from ${minSeconds} to ${maxSeconds} seconds. It was not saved.`
  }
}

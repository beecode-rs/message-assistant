import { Row } from '#src/renderer/src/component/ui/row'
import { Toggle } from '#src/renderer/src/component/ui/toggle'
import { LlmProviderUtil } from '#src/shared/llm/llm-provider-util'
import type { LlmProviderKind } from '#src/shared/types'

export function ThinkingToggle(props: {
  isEnabled: boolean
  kind: LlmProviderKind
  onChangeEnabled: (isEnabled: boolean) => void
}): React.JSX.Element {
  const { isEnabled, kind, onChangeEnabled } = props
  const llmProviderUtil = new LlmProviderUtil()

  return (
    <Row title="Thinking" description={llmProviderUtil.getThinkingDescription({ kind })}>
      <Toggle checked={isEnabled} onChange={onChangeEnabled} ariaLabel="Provider thinking" />
    </Row>
  )
}

import { Row } from '#src/renderer/src/component/ui/row'
import { Toggle } from '#src/renderer/src/component/ui/toggle'

export function ShowResponseTimeToggle(props: {
  isEnabled: boolean
  onChangeEnabled: (isEnabled: boolean) => void
}): React.JSX.Element {
  const { isEnabled, onChangeEnabled } = props

  return (
    <Row
      title="Show response time"
      description="Show how long the model took next to its name in the Ask and Grammar popups. The same switch covers both."
    >
      <Toggle checked={isEnabled} onChange={onChangeEnabled} ariaLabel="Show response time" />
    </Row>
  )
}

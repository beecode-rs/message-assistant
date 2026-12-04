import { RotateCcw } from 'lucide-react'

import { Row } from '#src/renderer/src/component/ui/row'

export function PromptRow(params: {
  label: string
  onChange: (value: string) => void
  onReset: () => void
  placeholder: string
  value: string
}): React.JSX.Element {
  return (
    <Row title={params.label} isStacked>
      <div className="flex flex-col gap-2">
        <textarea
          value={params.value}
          placeholder={params.placeholder}
          rows={6}
          onChange={(e) => {
            params.onChange(e.target.value)
          }}
          className="px-3 py-2 text-xs leading-relaxed font-mono rounded-lg border border-mid-gray/40 bg-mid-gray/10 placeholder:text-text/40 focus:outline-none focus:ring-1 focus:ring-logo-primary resize-y"
        />
        <button
          type="button"
          onClick={params.onReset}
          className="inline-flex items-center gap-1.5 self-start px-2.5 py-1 text-xs font-medium rounded-lg border border-mid-gray/40 bg-mid-gray/10 hover:bg-mid-gray/20 transition-colors"
        >
          <RotateCcw size={12} />
          Reset to default
        </button>
      </div>
    </Row>
  )
}

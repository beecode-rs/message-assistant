import { Trash2 } from 'lucide-react'

import { formatSingleton } from '#src/renderer/src/lib/format'
import type { MacNativeModel } from '#src/shared/types'

const ROW_CLASS_NAME = 'flex items-center gap-2.5 text-sm selectable rounded-lg px-2 py-1.5 hover:bg-mid-gray/10'

const REMOVE_BUTTON_CLASS_NAME =
  'p-1.5 rounded-md text-text/60 hover:text-text hover:bg-mid-gray/20 transition-colors hover:text-red-500'

export function MacNativeModelRow(props: {
  detail: string | null
  isChecked: boolean
  model: MacNativeModel
  onRemove: () => void
  onToggle: () => void
}): React.JSX.Element {
  const { detail, isChecked, model, onRemove, onToggle } = props

  return (
    <div className={ROW_CLASS_NAME}>
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
        <input
          type="checkbox"
          checked={isChecked}
          title="Allowed"
          onChange={onToggle}
          className="h-3.5 w-3.5 shrink-0 accent-logo-primary"
        />
        <span className="min-w-0 break-words">{model.title}</span>
        {detail !== null && <span className="text-xs text-text/50 break-all">{detail}</span>}
      </label>
      <span className="shrink-0 text-xs text-text/50">{formatSingleton().formatBytes(model.sizeBytes)}</span>
      <button
        type="button"
        aria-label={`Remove model ${model.title}`}
        title="Remove model"
        onClick={onRemove}
        className={REMOVE_BUTTON_CLASS_NAME}
      >
        <Trash2 size={14} />
      </button>
    </div>
  )
}

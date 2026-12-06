import { CancelButton } from '#src/renderer/src/component/ui/cancel-button'
import { formatSingleton } from '#src/renderer/src/lib/format'
import type { MacNativeModelDownloadProgress } from '#src/shared/types'

const TRACK_CLASS_NAME = 'h-1.5 flex-1 overflow-hidden rounded-full bg-mid-gray/20'

const FILL_CLASS_NAME = 'h-full rounded-full bg-logo-primary'

export function MacNativeDownloadProgress(props: {
  onCancel: () => void
  progress: MacNativeModelDownloadProgress
}): React.JSX.Element {
  const { onCancel, progress } = props

  return (
    <div className="flex items-center gap-2">
      <div className={TRACK_CLASS_NAME}>
        <div className={getFillClassName()} style={{ width: `${String(getPercent())}%` }} />
      </div>
      <span className="shrink-0 text-xs text-text/55">{getLabel()}</span>
      <CancelButton onClick={onCancel} />
    </div>
  )

  function isTotalBytesKnown(): boolean {
    return progress.totalBytes > 0
  }

  function getFillClassName(): string {
    if (isTotalBytesKnown() || progress.state === 'queued') {
      return FILL_CLASS_NAME
    }

    return `${FILL_CLASS_NAME} animate-pulse`
  }

  function getPercent(): number {
    if (progress.state === 'queued') {
      return 0
    }
    if (progress.state === 'verifying' || !isTotalBytesKnown()) {
      return 100
    }

    return Math.min(100, Math.floor((progress.receivedBytes / progress.totalBytes) * 100))
  }

  function getLabel(): string {
    const receivedLabel = formatSingleton().formatBytes(progress.receivedBytes)
    if (progress.state === 'queued') {
      return 'Queued…'
    }
    if (progress.state === 'verifying') {
      return 'Verifying…'
    }
    if (!isTotalBytesKnown()) {
      return `Downloading… ${receivedLabel}`
    }

    return `${receivedLabel} of ${formatSingleton().formatBytes(progress.totalBytes)}`
  }
}

export function CancelButton({ onClick }: { onClick: () => void }): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className="shrink-0 px-3 py-1.5 text-sm font-medium rounded-lg text-text/70 hover:bg-mid-gray/20 transition-colors"
    >
      Cancel
    </button>
  )
}

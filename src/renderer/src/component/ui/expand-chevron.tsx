import { ChevronDown } from 'lucide-react'

export function ExpandChevron({ isExpanded, size = 16 }: { isExpanded: boolean; size?: number }): React.JSX.Element {
  return <ChevronDown size={size} className={getChevronClassName({ isExpanded })} />

  function getChevronClassName(params: { isExpanded: boolean }): string {
    if (params.isExpanded) {
      return 'transition-transform'
    }

    return 'transition-transform -rotate-90'
  }
}

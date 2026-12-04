import { Info, Settings } from 'lucide-react'
import type { ComponentType } from 'react'

import iconUrl from '#src/renderer/src/asset/icon.png'

export type Section = 'general' | 'about'

const ITEMS: { id: Section; label: string; icon: ComponentType<{ size?: number | string }> }[] = [
  { icon: Settings, id: 'general', label: 'Settings' },
  { icon: Info, id: 'about', label: 'About' },
]

export function Sidebar({ active, onChange }: { active: Section; onChange: (s: Section) => void }): React.JSX.Element {
  const getItemClassName = (params: { isActive: boolean }): string => {
    const base = 'flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors'
    if (params.isActive) {
      return `${base} bg-logo-primary text-logo-stroke`
    }

    return `${base} text-text/85 hover:bg-mid-gray/20`
  }

  return (
    <nav className="flex flex-col w-44 h-full border-r border-mid-gray/20 items-stretch px-2 pt-4 pb-2 select-none">
      <div className="flex items-center gap-2 px-2 mb-5">
        <img src={iconUrl} alt="" className="h-7 w-7 rounded-lg" draggable={false} />
        <span className="text-sm font-semibold tracking-tight">Message Assistant</span>
      </div>

      <div className="flex flex-col gap-1">
        {ITEMS.map(({ id, label, icon: Icon }) => {
          const isActive = active === id
          const itemClassName = getItemClassName({ isActive })

          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                onChange(id)
              }}
              className={itemClassName}
            >
              <Icon size={17} />
              {label}
            </button>
          )
        })}
      </div>

      <footer className="mt-auto px-2 py-1 text-[11px] leading-snug text-text/45 select-none">
        Menu bar writing assistant
      </footer>
    </nav>
  )
}

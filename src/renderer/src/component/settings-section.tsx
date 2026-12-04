import { AboutSettings } from '#src/renderer/src/component/settings/about'
import { GeneralSettings } from '#src/renderer/src/component/settings/general'
import type { Section } from '#src/renderer/src/component/sidebar'

export function SettingsSection({ active }: { active: Section }): React.JSX.Element {
  switch (active) {
    case 'general':
      return <GeneralSettings />
    case 'about':
      return <AboutSettings />
    default: {
      const exhaustive: never = active
      throw new Error(`Unknown settings section: ${String(exhaustive)}`)
    }
  }
}

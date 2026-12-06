import { useEffect, useState } from 'react'

import { api } from '#src/renderer/src/api'
import { SettingsSection } from '#src/renderer/src/component/settings-section'
import { type Section, Sidebar } from '#src/renderer/src/component/sidebar'
import { useTheme } from '#src/renderer/src/lib/use-theme'
import { useLocalModelStore } from '#src/renderer/src/store/local-model'
import { useSettingsStore } from '#src/renderer/src/store/settings'

export default function App(): React.JSX.Element {
  const [section, setSection] = useState<Section>('general')
  const settings = useSettingsStore((s) => s.settings)
  const loadLocalModels = useLocalModelStore((s) => s.load)
  const loadSettings = useSettingsStore((s) => s.load)
  const replaceSettings = useSettingsStore((s) => s.replace)

  useEffect(() => {
    void loadSettings()
    void loadLocalModels()

    const offSettings = api.onSettingsChanged(replaceSettings)

    return () => {
      offSettings()
    }
  }, [loadLocalModels, loadSettings, replaceSettings])

  useTheme(settings?.theme)

  return (
    <div className="h-screen flex flex-col bg-background text-text">
      <div className="app-region-drag h-7 shrink-0" />

      <div className="flex flex-1 overflow-hidden">
        {settings === null && (
          <div className="flex-1 flex items-center justify-center text-text/50 text-sm">Loading…</div>
        )}
        {settings !== null && (
          <>
            <Sidebar active={section} onChange={setSection} />
            <main className="flex-1 overflow-x-auto overflow-y-auto">
              <div className="p-6">
                <SettingsSection active={section} />
              </div>
            </main>
          </>
        )}
      </div>
    </div>
  )
}

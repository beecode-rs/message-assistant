import { AppWindow, MessageCircleQuestion, Plug, ShieldCheck, SpellCheck } from 'lucide-react'
import { useState } from 'react'

import { GeneralTabAsk } from '#src/renderer/src/component/settings/general-tab-ask'
import { GeneralTabGrammar } from '#src/renderer/src/component/settings/general-tab-grammar'
import { GeneralTabPermissions } from '#src/renderer/src/component/settings/general-tab-permissions'
import { GeneralTabProvider } from '#src/renderer/src/component/settings/general-tab-provider'
import { GeneralTabWindow } from '#src/renderer/src/component/settings/general-tab-window'
import { SettingsPage } from '#src/renderer/src/component/ui/settings-page'
import { TabBar, type TabItem } from '#src/renderer/src/component/ui/tab-bar'
import { platformSingleton } from '#src/renderer/src/lib/platform'

enum GeneralTab {
  ASK = 'ASK',
  GRAMMAR = 'GRAMMAR',
  PERMISSIONS = 'PERMISSIONS',
  PROVIDER = 'PROVIDER',
  WINDOW = 'WINDOW',
}

const TABS: TabItem<GeneralTab>[] = [
  { icon: Plug, id: GeneralTab.PROVIDER, label: 'Providers' },
  { icon: SpellCheck, id: GeneralTab.GRAMMAR, label: 'Grammar' },
  { icon: MessageCircleQuestion, id: GeneralTab.ASK, label: 'Ask' },
  { icon: AppWindow, id: GeneralTab.WINDOW, label: 'Window' },
  { icon: ShieldCheck, id: GeneralTab.PERMISSIONS, label: 'Permissions' },
]

export function GeneralSettings(): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<GeneralTab>(GeneralTab.WINDOW)
  const tabs = platformSingleton().isMac() ? TABS : TABS.filter((t) => t.id !== GeneralTab.PERMISSIONS)

  return (
    <SettingsPage>
      <header>
        <h1 className="text-xl font-semibold">Settings</h1>
        <p className="text-sm text-text/55 mt-1">Providers, grammar, ask, window behavior and permissions.</p>
      </header>

      <TabBar tabs={tabs} activeId={activeTab} onChange={setActiveTab} />

      {getActiveTabPanel({ activeTab })}
    </SettingsPage>
  )

  function getActiveTabPanel(params: { activeTab: GeneralTab }): React.JSX.Element {
    switch (params.activeTab) {
      case GeneralTab.ASK: {
        return <GeneralTabAsk />
      }
      case GeneralTab.GRAMMAR: {
        return <GeneralTabGrammar />
      }
      case GeneralTab.PERMISSIONS: {
        return <GeneralTabPermissions />
      }
      case GeneralTab.PROVIDER: {
        return <GeneralTabProvider />
      }
      case GeneralTab.WINDOW: {
        return <GeneralTabWindow />
      }
    }
  }
}

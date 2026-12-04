import { singletonPattern } from '@beecode/msh-util/singleton/pattern'
import { app, globalShortcut } from 'electron'

import { askServiceSingleton } from '#src/main/business/service/ask-service'
import { grammarServiceSingleton } from '#src/main/business/service/grammar-service'
import { settingsDalSingleton } from '#src/main/dal/settings-dal'
import { logger } from '#src/main/util/logger'

export class Shortcuts {
  registerAll(): void {
    globalShortcut.unregisterAll()
    const settings = settingsDalSingleton().get()
    if (settings.askShortcut) {
      this._registerShortcut({
        accel: settings.askShortcut,
        action: () => {
          void askServiceSingleton().ask()
        },
        label: 'ask',
      })
    }
    if (settings.grammarShortcut) {
      this._registerShortcut({
        accel: settings.grammarShortcut,
        action: () => {
          void grammarServiceSingleton().checkSelection()
        },
        label: 'grammar',
      })
    }
  }

  unregisterAll(): void {
    this._unregisterGlobalShortcutsIfAppReady()
  }

  protected _unregisterGlobalShortcutsIfAppReady(): void {
    if (!app.isReady()) {
      return
    }
    globalShortcut.unregisterAll()
  }

  protected _registerShortcut(params: { accel: string; action: () => void; label: string }): void {
    try {
      const registered = globalShortcut.register(params.accel, params.action)
      if (registered) {
        return
      }
      logger().warn(`could not register "${params.label}" = ${params.accel} (conflict with another app?)`)
    } catch (err) {
      logger().warn(`skipped invalid "${params.label}" = ${params.accel}:`, err)
    }
  }
}

export const shortcutsSingleton = singletonPattern(() => new Shortcuts())

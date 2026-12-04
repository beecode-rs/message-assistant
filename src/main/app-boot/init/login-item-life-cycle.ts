import { LifeCycle } from '@beecode/msh-app-boot'
import { app } from 'electron'

import { settingsDalSingleton } from '#src/main/dal/settings-dal'

export class LoginItemLifeCycle extends LifeCycle {
  protected _unsubscribeSettingsChanged: (() => void) | undefined

  constructor() {
    super({ name: 'LoginItem' })
  }

  protected _createFn(): Promise<void> {
    this._applyLoginItemSettings()
    this._unsubscribeSettingsChanged = settingsDalSingleton().onChange(() => {
      this._applyLoginItemSettings()
    })

    return Promise.resolve()
  }

  protected _destroyFn(): Promise<void> {
    this._unsubscribeSettingsChanged?.()
    this._unsubscribeSettingsChanged = undefined

    return Promise.resolve()
  }

  protected _applyLoginItemSettings(): void {
    app.setLoginItemSettings({
      openAtLogin: settingsDalSingleton().get().shouldLaunchAtLogin,
    })
  }
}

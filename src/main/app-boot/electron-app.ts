import { AppFlow } from '@beecode/msh-app-boot'
import type { BrowserWindow } from 'electron'

import { askWindowLifeCycleSingleton } from '#src/main/app-boot/init/ask-window-life-cycle'
import { DalLifeCycle } from '#src/main/app-boot/init/dal-life-cycle'
import { grammarWindowLifeCycleSingleton } from '#src/main/app-boot/init/grammar-window-life-cycle'
import { IpcLifeCycle } from '#src/main/app-boot/init/ipc-life-cycle'
import { LoginItemLifeCycle } from '#src/main/app-boot/init/login-item-life-cycle'
import { MacNativeEngineLifeCycle } from '#src/main/app-boot/init/mac-native-engine-life-cycle'
import { type MainWindowLifeCycle } from '#src/main/app-boot/init/main-window-life-cycle'
import { PlatformLifeCycle } from '#src/main/app-boot/init/platform-life-cycle'
import { ShortcutsLifeCycle } from '#src/main/app-boot/init/shortcuts-life-cycle'
import { TrayLifeCycle } from '#src/main/app-boot/init/tray-life-cycle'
import { UpdateCheckLifeCycle } from '#src/main/app-boot/init/update-check-life-cycle'
import { UserDataMigrationLifeCycle } from '#src/main/app-boot/init/user-data-migration-life-cycle'

export class ElectronApp extends AppFlow {
  constructor(params: { mainWindow: MainWindowLifeCycle }) {
    const { mainWindow } = params
    const askWindowGetter = (): BrowserWindow | null => {
      return askWindowLifeCycleSingleton().getWindow()
    }
    const grammarWindowGetter = (): BrowserWindow | null => {
      return grammarWindowLifeCycleSingleton().getWindow()
    }
    const windowGetter = (): BrowserWindow | null => {
      return mainWindow.getWindow()
    }
    super(
      new UserDataMigrationLifeCycle(),
      new DalLifeCycle(),
      new PlatformLifeCycle(),
      mainWindow,
      grammarWindowLifeCycleSingleton(),
      askWindowLifeCycleSingleton(),
      [
        new TrayLifeCycle({ windowGetter }),
        new ShortcutsLifeCycle(),
        new IpcLifeCycle({ askWindowGetter, grammarWindowGetter, windowGetter }),
        new LoginItemLifeCycle(),
        new UpdateCheckLifeCycle(),
        new MacNativeEngineLifeCycle(),
      ],
    )
  }
}

import { singletonPattern } from '@beecode/msh-util/singleton/pattern'
import { type BrowserWindow, Tray as ElectronTray, Menu, nativeImage } from 'electron'

import { grammarServiceSingleton } from '#src/main/business/service/grammar-service'
import { APP_DISPLAY_NAME, APP_NAME } from '#src/main/util/constants'
import { pathUtil } from '#src/main/util/path-util'

const TRAY_ICON_HEIGHT_PX = 18

export class Tray {
  protected _tray: Electron.Tray | null = null

  protected _trayWindow: BrowserWindow | null = null

  create(params: { window: BrowserWindow }): Electron.Tray {
    this._trayWindow = params.window
    this._tray = new ElectronTray(this._staticIcon())
    this._tray.setToolTip(APP_DISPLAY_NAME)
    this._tray.setContextMenu(Menu.buildFromTemplate(this._buildTrayMenuTemplate()))
    this._tray.on('click', () => {
      params.window.show()
      params.window.focus()
    })

    return this._tray
  }

  refreshMenu(): void {
    if (!this._tray || !this._trayWindow) {
      return
    }
    this._tray.setContextMenu(Menu.buildFromTemplate(this._buildTrayMenuTemplate()))
  }

  destroy(): void {
    this._tray?.destroy()
    this._tray = null
  }

  protected _staticIcon(): Electron.NativeImage {
    return nativeImage.createFromPath(pathUtil.appIcon()).resize({ height: TRAY_ICON_HEIGHT_PX })
  }

  protected _buildTrayMenuTemplate(): Electron.MenuItemConstructorOptions[] {
    return [
      {
        click: (): void => {
          if (this._trayWindow) {
            this._trayWindow.show()
            this._trayWindow.focus()
          }
        },
        label: 'Settings…',
      },
      {
        click: (): void => {
          void grammarServiceSingleton().checkSelection()
        },
        label: 'Grammar check',
      },
      { type: 'separator' },
      { label: `Quit ${APP_NAME}`, role: 'quit' },
    ]
  }
}

export const traySingleton = singletonPattern(() => new Tray())

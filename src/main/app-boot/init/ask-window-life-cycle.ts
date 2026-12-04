import { LifeCycle } from '@beecode/msh-app-boot'
import { singletonPattern } from '@beecode/msh-util/singleton/pattern'
import { typeUtil } from '@beecode/msh-util/type-util'
import { BrowserWindow, app, nativeTheme, shell } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { askServiceSingleton } from '#src/main/business/service/ask-service'
import { settingsDalSingleton } from '#src/main/dal/settings-dal'
import { constant } from '#src/main/util/constants'
import { logger } from '#src/main/util/logger'
import { AskState, type AskStatusEvent, type ThemePreference } from '#src/shared/types'

export class AskWindowLifeCycle extends LifeCycle {
  protected _win: BrowserWindow | null = null

  protected _showOnAskStatus: ((status: AskStatusEvent) => void) | null = null

  constructor() {
    super({ name: 'Ask window' })
  }

  getWindow(): BrowserWindow | null {
    return this._win
  }

  show(): void {
    this._win = this._win ?? this._buildWindow()
    this._win.show()
    this._win.focus()
  }

  protected _createFn(): Promise<void> {
    this._showOnAskStatus = (status: AskStatusEvent): void => {
      if (this._isPopupStatus({ state: status.state })) {
        this.show()
      }
    }
    askServiceSingleton().events.on('status', this._showOnAskStatus)

    return Promise.resolve()
  }

  protected _destroyFn(): Promise<void> {
    if (this._showOnAskStatus !== null) {
      askServiceSingleton().events.off('status', this._showOnAskStatus)
      this._showOnAskStatus = null
    }
    this._win?.destroy()
    this._win = null

    return Promise.resolve()
  }

  protected _isPopupStatus(params: { state: AskState }): boolean {
    switch (params.state) {
      case AskState.IDLE: {
        return false
      }
      case AskState.CAPTURING: {
        return false
      }
      case AskState.CAPTURED: {
        return true
      }
      case AskState.ANSWERING: {
        return true
      }
      case AskState.ERROR: {
        return true
      }
      case AskState.DONE: {
        return true
      }
      case AskState.CANCELLED: {
        return false
      }
      default: {
        throw typeUtil.exhaustiveError('AskWindowLifeCycle._isPopupStatus', params.state)
      }
    }
  }

  protected _buildWindow(): BrowserWindow {
    const settings = settingsDalSingleton().get()
    const win = new BrowserWindow({
      backgroundColor: this._resolveBackgroundColor({ theme: settings.theme }),
      fullscreenable: false,
      height: 832,
      maximizable: false,
      minHeight: 400,
      minWidth: 420,
      resizable: true,
      show: false,
      webPreferences: {
        contextIsolation: true,
        preload: path.join(this._bundleDir(), '../preload/index.mjs'),
        sandbox: false,
      },
      width: 840,
    })

    win.on('closed', () => {
      this._win = null
    })

    this._attachDevDiagnostics({ win })

    win.webContents.setWindowOpenHandler(({ url }) => {
      void shell.openExternal(url)

      return { action: 'deny' }
    })

    this._loadRenderer({ win })

    return win
  }

  protected _attachDevDiagnostics(params: { win: BrowserWindow }): void {
    if (app.isPackaged) {
      return
    }
    const { win } = params
    win.webContents.on('console-message', (_e, _level, message) => {
      logger().debug(`ask renderer console: ${message}`)
    })
    win.webContents.on('did-finish-load', () => {
      logger().debug('ask renderer finished loading')
    })
    win.webContents.on('did-fail-load', (_e, code, desc) => {
      logger().error(`ask renderer load failed ${String(code)}: ${desc}`)
    })
    win.webContents.on('preload-error', (_e, p, err) => {
      logger().error(`ask preload error in ${p}: ${String(err)}`)
    })
  }

  protected _loadRenderer(params: { win: BrowserWindow }): void {
    const { win } = params
    const rendererUrl = process.env['ELECTRON_RENDERER_URL']
    if (rendererUrl) {
      void win.loadURL(`${rendererUrl}#ask`)

      return
    }
    void win.loadFile(path.join(this._bundleDir(), '../renderer/index.html'), { hash: 'ask' })
  }

  protected _resolveBackgroundColor(params: { theme: ThemePreference }): string {
    const { theme } = params
    if (theme === 'dark') {
      return constant().mainWindow.darkBackground
    }
    if (theme === 'light') {
      return constant().mainWindow.lightBackground
    }
    if (nativeTheme.shouldUseDarkColors) {
      return constant().mainWindow.darkBackground
    }

    return constant().mainWindow.lightBackground
  }

  protected _bundleDir(): string {
    return path.dirname(fileURLToPath(import.meta.url))
  }
}

export const askWindowLifeCycleSingleton = singletonPattern(() => {
  return new AskWindowLifeCycle()
})

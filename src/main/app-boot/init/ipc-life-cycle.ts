import { LifeCycle } from '@beecode/msh-app-boot'
import type { BrowserWindow } from 'electron'

import { ipcController } from '#src/main/controller/ipc-controller'

export class IpcLifeCycle extends LifeCycle {
  protected readonly _askWindowGetter: () => BrowserWindow | null

  protected readonly _grammarWindowGetter: () => BrowserWindow | null

  protected readonly _showSettings: () => void

  protected readonly _windowGetter: () => BrowserWindow | null

  constructor(params: {
    askWindowGetter?: () => BrowserWindow | null
    grammarWindowGetter: () => BrowserWindow | null
    showSettings: () => void
    windowGetter: () => BrowserWindow | null
  }) {
    super({ name: 'IPC controller' })
    this._askWindowGetter = params.askWindowGetter ?? ((): BrowserWindow | null => null)
    this._grammarWindowGetter = params.grammarWindowGetter
    this._showSettings = params.showSettings
    this._windowGetter = params.windowGetter
  }

  protected _createFn(): Promise<void> {
    ipcController.register({
      getAskWindow: this._askWindowGetter,
      getGrammarWindow: this._grammarWindowGetter,
      getWindow: this._windowGetter,
      showSettings: this._showSettings,
    })

    return Promise.resolve()
  }

  protected _destroyFn(): Promise<void> {
    ipcController.unregister()

    return Promise.resolve()
  }
}

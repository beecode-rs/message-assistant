import { LifeCycle } from '@beecode/msh-app-boot'

import { traySingleton } from '#src/main/lib/tray'

export class TrayLifeCycle extends LifeCycle {
  protected readonly _showSettings: () => void

  constructor(params: { showSettings: () => void }) {
    super({ name: 'Tray' })
    this._showSettings = params.showSettings
  }

  protected _createFn(): Promise<void> {
    traySingleton().create({ showSettings: this._showSettings })

    return Promise.resolve()
  }

  protected _destroyFn(): Promise<void> {
    traySingleton().destroy()

    return Promise.resolve()
  }
}

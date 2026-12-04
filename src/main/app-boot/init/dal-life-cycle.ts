import { LifeCycle } from '@beecode/msh-app-boot'

import { settingsDalSingleton } from '#src/main/dal/settings-dal'

export class DalLifeCycle extends LifeCycle {
  constructor() {
    super({ name: 'DAL' })
  }

  protected _createFn(): Promise<void> {
    settingsDalSingleton().init()

    return Promise.resolve()
  }

  protected _destroyFn(): Promise<void> {
    return Promise.resolve()
  }
}

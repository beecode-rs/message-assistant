import { app } from 'electron'
import path from 'node:path'

export const pathUtil = {
  _bundledPath(params: { segments: string[] }): string {
    return path.join(this.bundledRoot(), ...params.segments)
  },

  appIcon(): string {
    return this._bundledPath({ segments: ['resource', 'icon.png'] })
  },

  bundledRoot(): string {
    if (app.isPackaged) {
      return app.getAppPath()
    }

    return this.projectRoot()
  },

  dataRoot(): string {
    if (app.isPackaged) {
      return app.getPath('userData')
    }

    return this.projectRoot()
  },

  projectRoot(): string {
    const envRoot = process.env.APP_ROOT
    if (envRoot) {
      return envRoot
    }

    return process.cwd()
  },

  userDataFile(name: string): string {
    return path.join(app.getPath('userData'), name)
  },
}

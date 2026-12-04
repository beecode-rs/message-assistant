/**
 * Removes Message Assistant's user data folder (settings, including saved
 * provider API keys, for both the installed app and the `dev` profile used by
 * `pnpm dev`). Quit the app before running: pnpm clean-app-cache
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const APP_NAME = 'Message Assistant'

class CleanAppCache {
  clean = () => {
    const appDataDir = this._resolveAppDataDir()
    this._removeCleanTarget({ dirPath: path.join(appDataDir, APP_NAME), label: 'app data' })
  }

  _resolveAppDataDir = () => {
    switch (process.platform) {
      case 'darwin': {
        return path.join(os.homedir(), 'Library', 'Application Support')
      }
      case 'win32': {
        return process.env.APPDATA
      }
      case 'linux': {
        return path.join(os.homedir(), '.config')
      }
      default: {
        throw new Error(`unsupported platform: ${process.platform}`)
      }
    }
  }

  _removeCleanTarget = (params) => {
    try {
      fs.rmSync(params.dirPath, { recursive: true, force: true })
      console.log(`removed ${params.label}: ${params.dirPath}`)
    } catch (error) {
      console.error(`failed to remove ${params.label}: ${params.dirPath}: ${error.message}`)
      console.error('Is the app still running? Quit it and re-run pnpm clean-app-cache.')
      process.exitCode = 1
    }
  }
}

new CleanAppCache().clean()

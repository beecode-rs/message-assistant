import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

import { constant } from '#src/main/util/constants'
import { pathUtil } from '#src/main/util/path-util'

export class LlamaCppServerFile {
  resolveInstalledPath(): string {
    const serverFilePath = this.resolvePath()
    if (!fs.existsSync(serverFilePath)) {
      throw new Error(this._missingMessage())
    }

    return serverFilePath
  }

  resolvePath(): string {
    const { resourcesFolderName, serverFileName } = constant().macNativeLlm
    if (app.isPackaged) {
      return path.join(process.resourcesPath, resourcesFolderName, serverFileName)
    }

    return path.join(pathUtil.projectRoot(), 'build', resourcesFolderName, serverFileName)
  }

  protected _missingMessage(): string {
    if (app.isPackaged) {
      return 'The local LLM engine (llama-server) is missing from this app. The installation is incomplete: install Message Assistant again to repair it.'
    }

    return 'The local LLM engine (llama-server) is not installed. Run "pnpm install" in the project folder to download it.'
  }
}

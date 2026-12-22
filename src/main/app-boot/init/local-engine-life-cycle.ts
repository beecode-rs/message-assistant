import { LifeCycle } from '@beecode/msh-app-boot'

import { localEngineServiceSingleton } from '#src/main/business/service/local-engine-service'
import { localModelServiceSingleton } from '#src/main/business/service/local-model-service'
import { LlamaCppPidFile } from '#src/main/lib/llama-cpp/llama-cpp-pid-file'

export class LocalEngineLifeCycle extends LifeCycle {
  constructor() {
    super({ name: 'Local engine' })
  }

  protected async _createFn(): Promise<void> {
    await new LlamaCppPidFile().terminateStaleServer()
    await localModelServiceSingleton().pruneMissingAllowedModels()
  }

  protected async _destroyFn(): Promise<void> {
    localModelServiceSingleton().pauseDownloads()
    await localEngineServiceSingleton().stop()
  }
}

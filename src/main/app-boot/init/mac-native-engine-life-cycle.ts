import { LifeCycle } from '@beecode/msh-app-boot'

import { macNativeEngineServiceSingleton } from '#src/main/business/service/mac-native-engine-service'
import { macNativeModelServiceSingleton } from '#src/main/business/service/mac-native-model-service'
import { LlamaCppPidFile } from '#src/main/lib/llama-cpp/llama-cpp-pid-file'

export class MacNativeEngineLifeCycle extends LifeCycle {
  constructor() {
    super({ name: 'Mac native engine' })
  }

  protected async _createFn(): Promise<void> {
    await new LlamaCppPidFile().terminateStaleServer()
    await macNativeModelServiceSingleton().pruneMissingAllowedModels()
  }

  protected async _destroyFn(): Promise<void> {
    await macNativeEngineServiceSingleton().stop()
  }
}

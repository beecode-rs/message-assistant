export class MacNativeEngineStoppedError extends Error {
  constructor() {
    super('The local LLM engine was stopped.')
    this.name = 'MacNativeEngineStoppedError'
  }
}

export class LocalEngineStoppedError extends Error {
  constructor() {
    super('The local LLM engine was stopped.')
    this.name = 'LocalEngineStoppedError'
  }
}

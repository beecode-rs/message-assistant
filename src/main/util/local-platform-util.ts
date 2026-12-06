export class LocalPlatformUtil {
  isSupported(): boolean {
    return this.unsupportedReason() === null
  }

  unsupportedReason(): string | null {
    switch (process.platform) {
      case 'darwin': {
        return this._unsupportedMacReason()
      }
      case 'linux': {
        return this._unsupportedLinuxReason()
      }
      default: {
        return 'Local models run only on macOS and Linux.'
      }
    }
  }

  protected _unsupportedLinuxReason(): string | null {
    if (process.arch !== 'x64') {
      return 'Local models run only on Linux computers with an x64 processor.'
    }

    return null
  }

  protected _unsupportedMacReason(): string | null {
    if (process.arch !== 'arm64') {
      return 'Local models run only on Macs with Apple Silicon.'
    }

    return null
  }
}

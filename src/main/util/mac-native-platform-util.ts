export class MacNativePlatformUtil {
  isSupported(): boolean {
    return this.unsupportedReason() === null
  }

  unsupportedReason(): string | null {
    if (process.platform !== 'darwin') {
      return 'Mac native models run only on macOS.'
    }
    if (process.arch !== 'arm64') {
      return 'Mac native models run only on Macs with Apple Silicon.'
    }

    return null
  }
}

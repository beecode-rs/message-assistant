// Supplements: no mac-native-platform-util.contract.yaml exists on purpose.
// Covers: MacNativePlatformUtil platform support. The contract runner could load this module (it
// imports nothing), but its behaviour follows `process.platform` and `process.arch`, and contract
// yaml cannot stub process properties without an `__import__` helper module. So this is a Vitest
// fallback with both properties stubbed: Apple Silicon Macs are supported, Intel Macs get the Apple
// Silicon reason, other operating systems get the macOS reason, and the operating system is judged
// before the CPU architecture.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MacNativePlatformUtil } from '#src/main/util/mac-native-platform-util'

const appleSiliconReason = 'Mac native models run only on Macs with Apple Silicon.'

const macOSReason = 'Mac native models run only on macOS.'

type PlatformCase = {
  arch: NodeJS.Architecture
  name: string
  platform: NodeJS.Platform
  reason: string | null
}

const cases: PlatformCase[] = [
  { arch: 'arm64', name: 'an Apple Silicon Mac', platform: 'darwin', reason: null },
  { arch: 'x64', name: 'an Intel Mac', platform: 'darwin', reason: appleSiliconReason },
  { arch: 'ia32', name: 'a 32-bit Mac', platform: 'darwin', reason: appleSiliconReason },
  { arch: 'arm64', name: 'Linux on ARM', platform: 'linux', reason: macOSReason },
  { arch: 'x64', name: 'Linux on Intel', platform: 'linux', reason: macOSReason },
  { arch: 'x64', name: 'Windows', platform: 'win32', reason: macOSReason },
]

const stubPlatform = (params: { arch: NodeJS.Architecture; platform: NodeJS.Platform }): void => {
  vi.spyOn(process, 'arch', 'get').mockReturnValue(params.arch)
  vi.spyOn(process, 'platform', 'get').mockReturnValue(params.platform)
}

describe('MacNativePlatformUtil', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each(cases)('reports $name ($platform/$arch)', ({ arch, platform, reason }) => {
    stubPlatform({ arch, platform })

    expect(new MacNativePlatformUtil().unsupportedReason()).toBe(reason)
    expect(new MacNativePlatformUtil().isSupported()).toBe(reason === null)
  })

  it('agrees with the real platform this test runs on', () => {
    const isMacOnAppleSilicon = process.platform === 'darwin' && process.arch === 'arm64'

    expect(new MacNativePlatformUtil().isSupported()).toBe(isMacOnAppleSilicon)
  })
})

// Supplements: no local-platform-util.contract.yaml exists on purpose.
// Covers: LocalPlatformUtil platform support. The contract runner could load this module (it
// imports nothing), but its behaviour follows `process.platform` and `process.arch`, and contract
// yaml cannot stub process properties without an `__import__` helper module. So this is a Vitest
// fallback with both properties stubbed: Apple Silicon Macs and x64 Linux computers are supported,
// Intel Macs get the Apple Silicon reason, Linux on other processors gets the x64 reason, other
// operating systems get the macOS and Linux reason, and the operating system is judged before the
// CPU architecture.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { LocalPlatformUtil } from '#src/main/util/local-platform-util'

const appleSiliconReason = 'Local models run only on Macs with Apple Silicon.'

const linuxX64Reason = 'Local models run only on Linux computers with an x64 processor.'

const otherSystemReason = 'Local models run only on macOS and Linux.'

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
  { arch: 'x64', name: 'Linux on an x64 processor', platform: 'linux', reason: null },
  { arch: 'arm64', name: 'Linux on ARM', platform: 'linux', reason: linuxX64Reason },
  { arch: 'ia32', name: '32-bit Linux', platform: 'linux', reason: linuxX64Reason },
  { arch: 'x64', name: 'Windows', platform: 'win32', reason: otherSystemReason },
  { arch: 'arm64', name: 'Windows on ARM', platform: 'win32', reason: otherSystemReason },
]

const stubPlatform = (params: { arch: NodeJS.Architecture; platform: NodeJS.Platform }): void => {
  vi.spyOn(process, 'arch', 'get').mockReturnValue(params.arch)
  vi.spyOn(process, 'platform', 'get').mockReturnValue(params.platform)
}

describe('LocalPlatformUtil', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each(cases)('reports $name ($platform/$arch)', ({ arch, platform, reason }) => {
    stubPlatform({ arch, platform })

    expect(new LocalPlatformUtil().unsupportedReason()).toBe(reason)
    expect(new LocalPlatformUtil().isSupported()).toBe(reason === null)
  })

  it('agrees with the real platform this test runs on', () => {
    const isMacOnAppleSilicon = process.platform === 'darwin' && process.arch === 'arm64'
    const isLinuxOnX64 = process.platform === 'linux' && process.arch === 'x64'

    expect(new LocalPlatformUtil().isSupported()).toBe(isMacOnAppleSilicon || isLinuxOnX64)
  })
})

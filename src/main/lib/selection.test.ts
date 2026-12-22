// Supplements: no selection.contract.yaml exists for this module on purpose.
// Covers: the macOS selection grab. Cmd+C is sent to the frontmost app: when it puts new text on the clipboard, that
// text is the selection; when it changes nothing because the app copies its selection by itself (Tmux Companion),
// the text already on the clipboard is the selection; for every other app an unchanged clipboard means nothing is
// selected. Cmd+C gets only a short window in an app that copies its selection itself, and the usual one everywhere
// else. The previous clipboard content is restored after the grab, a denied Automation permission surfaces as
// SelectionPermissionError listing the missing permissions, and any other script failure as a plain error. Only the
// Automation permission probe runs with a timeout, and a probe that times out reports the permission as missing. This is a
// Vitest fallback because contract yaml cannot express it: the module imports `electron` (clipboard and
// systemPreferences, plus `#src/main/util/constants` reading `app.isPackaged` during module evaluation), and contract
// mocks intercept unit calls, not module-load property reads on an npm package. `child_process.execFile` is replaced,
// so no AppleScript runs and no keystroke is ever sent; the platform is pinned to macOS so `grab()` takes this path.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MacPermission } from '#src/shared/types'

const childProcessMock = vi.hoisted(() => {
  return { execFile: vi.fn() }
})

const clipboardMock = vi.hoisted(() => {
  return {
    readText: vi.fn<() => Promise<string>>(),
    writeText: vi.fn<(text: string) => Promise<void>>(),
  }
})

const systemPreferencesMock = vi.hoisted(() => {
  return { isTrustedAccessibilityClient: vi.fn(() => true) }
})

const loggerMock = vi.hoisted(() => {
  return { warn: vi.fn() }
})

vi.mock('electron', () => ({
  app: {
    getAppPath: vi.fn((): string => '/tmp/text-lantern-test'),
    getPath: vi.fn((): string => '/tmp/text-lantern-test'),
    isPackaged: true,
  },
  clipboard: clipboardMock,
  systemPreferences: systemPreferencesMock,
}))

vi.mock('node:child_process', () => {
  return { execFile: childProcessMock.execFile }
})

vi.mock('#src/main/util/logger', () => {
  return { logger: () => loggerMock }
})

const { Selection, SelectionPermissionError } = await import('#src/main/lib/selection')
const { APP_NAME, constant } = await import('#src/main/util/constants')

type ExecFileCallback = (error: Error | null, stdout: string, stderr: string) => void

type AppleScriptRun = { stderr?: string; stdout?: string }

type FakeProcess = { stdin: { end: ReturnType<typeof vi.fn> } }

const originalPlatform = process.platform

const AUTOMATION_DENIED = 'execution error: Not authorized to send Apple events to System Events. (-1743)'

const mockAppleScriptRuns = (runs: AppleScriptRun[]): void => {
  const pending = [...runs]

  childProcessMock.execFile.mockImplementation(
    (_file: string, _args: string[], _options: unknown, callback: ExecFileCallback) => {
      const run = pending.shift()

      if (run?.stderr !== undefined) {
        callback(new Error(run.stderr), '', run.stderr)
      } else {
        callback(null, run?.stdout ?? '', '')
      }

      return { stdin: { end: vi.fn() } }
    },
  )
}

const capturedAppleScript = (): string => {
  const fakeProcess = childProcessMock.execFile.mock.results[0]?.value as FakeProcess

  return fakeProcess.stdin.end.mock.calls[0]?.[0]
}

const pollsFor = (timeoutMs: number): number => {
  return Math.round(timeoutMs / constant().textSelection.copyPollStepMs)
}

describe('Selection.grab on macOS', () => {
  beforeEach(() => {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    clipboardMock.readText.mockResolvedValue('')
    clipboardMock.writeText.mockResolvedValue(undefined)
    systemPreferencesMock.isTrustedAccessibilityClient.mockReturnValue(true)
    mockAppleScriptRuns([{ stdout: 'com.apple.Safari\nfalse\n' }])
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: originalPlatform })
  })

  it('reads the text Cmd+C put on the clipboard and restores the previous content', async () => {
    mockAppleScriptRuns([{ stdout: 'com.apple.Safari\ntrue\n' }])
    clipboardMock.readText.mockResolvedValueOnce('earlier copy').mockResolvedValueOnce('  newly selected text  ')

    await expect(new Selection().grab()).resolves.toBe('newly selected text')
    expect(clipboardMock.writeText).toHaveBeenCalledExactlyOnceWith('earlier copy')
  })

  it('reads the text already on the clipboard when the app copies its selection itself and Cmd+C changes nothing', async () => {
    mockAppleScriptRuns([{ stdout: 'com.tmux-companion.app\r\nfalse\r\n' }])
    clipboardMock.readText.mockResolvedValue('  text selected in the companion  ')

    await expect(new Selection().grab()).resolves.toBe('text selected in the companion')
    expect(clipboardMock.readText).toHaveBeenCalledTimes(1)
    expect(clipboardMock.writeText).toHaveBeenCalledExactlyOnceWith('  text selected in the companion  ')
  })

  it('reads nothing when the app copies its selection itself but the clipboard is empty', async () => {
    mockAppleScriptRuns([{ stdout: 'com.tmux-companion.app\nfalse\n' }])

    await expect(new Selection().grab()).resolves.toBe('')
    expect(clipboardMock.writeText).not.toHaveBeenCalled()
  })

  it('gives Cmd+C a short window in an app that copies its selection itself, and the usual one everywhere else', async () => {
    mockAppleScriptRuns([{ stdout: 'com.tmux-companion.app\nfalse\n' }])
    clipboardMock.readText.mockResolvedValue('text selected in the companion')

    await new Selection().grab()

    const { copyTimeoutMs, selfCopyingApp } = constant().textSelection
    const script = capturedAppleScript()
    expect(script).toContain(`set maxPolls to ${String(pollsFor(copyTimeoutMs))}`)
    expect(script).toContain(`if {"com.tmux-companion.app"} contains frontBundleId then`)
    expect(script).toContain(`set maxPolls to ${String(pollsFor(selfCopyingApp.copyTimeoutMs))}`)
    expect(script).toContain('repeat maxPolls times')
    expect(selfCopyingApp.copyTimeoutMs).toBeLessThan(copyTimeoutMs)
  })

  it('prefers what Cmd+C copied over the earlier clipboard content in an app that copies its selection itself', async () => {
    mockAppleScriptRuns([{ stdout: 'com.tmux-companion.app\ntrue\n' }])
    clipboardMock.readText.mockResolvedValueOnce('earlier copy').mockResolvedValueOnce('new selection in the companion')

    await expect(new Selection().grab()).resolves.toBe('new selection in the companion')
    expect(clipboardMock.writeText).toHaveBeenCalledExactlyOnceWith('earlier copy')
  })

  it('reads nothing when Cmd+C changes nothing in any other app', async () => {
    clipboardMock.readText.mockResolvedValue('copied an hour ago')

    await expect(new Selection().grab()).resolves.toBe('')
    expect(clipboardMock.writeText).toHaveBeenCalledExactlyOnceWith('copied an hour ago')
  })

  it('reads nothing when Cmd+C changes nothing and the frontmost app has no bundle identifier', async () => {
    mockAppleScriptRuns([{ stdout: '\nfalse\n' }])
    clipboardMock.readText.mockResolvedValue('copied an hour ago')

    await expect(new Selection().grab()).resolves.toBe('')
  })

  it('leaves the clipboard untouched when it was empty before the grab', async () => {
    await expect(new Selection().grab()).resolves.toBe('')
    expect(clipboardMock.writeText).not.toHaveBeenCalled()
  })

  it('reports the missing permissions when System Events is not allowed to send Cmd+C', async () => {
    mockAppleScriptRuns([{ stderr: AUTOMATION_DENIED }, { stderr: AUTOMATION_DENIED }])
    systemPreferencesMock.isTrustedAccessibilityClient.mockReturnValue(false)

    const grab = new Selection().grab()

    await expect(grab).rejects.toBeInstanceOf(SelectionPermissionError)
    await expect(grab).rejects.toMatchObject({
      missingMacPermissions: [MacPermission.ACCESSIBILITY, MacPermission.AUTOMATION],
    })
    expect(clipboardMock.writeText).not.toHaveBeenCalled()
  })

  it('lists only the permissions that are actually missing', async () => {
    mockAppleScriptRuns([{ stderr: AUTOMATION_DENIED }, { stdout: 'Finder\n' }])

    await expect(new Selection().grab()).rejects.toMatchObject({ missingMacPermissions: [] })
  })

  it('reports any other script failure with the script error', async () => {
    mockAppleScriptRuns([{ stderr: 'execution error: some other problem (-2700)' }])

    await expect(new Selection().grab()).rejects.toThrow(
      `${APP_NAME} could not copy the selection. execution error: some other problem (-2700)`,
    )
    expect(clipboardMock.writeText).not.toHaveBeenCalled()
  })
})

describe('Selection.checkMissingPermissions on macOS', () => {
  beforeEach(() => {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    systemPreferencesMock.isTrustedAccessibilityClient.mockReturnValue(true)
    childProcessMock.execFile.mockReset()
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: originalPlatform })
  })

  const capturedOptions = (): unknown => {
    return childProcessMock.execFile.mock.calls[0]?.[2]
  }

  it('gives the permission probe a timeout', async () => {
    mockAppleScriptRuns([{ stdout: 'Finder\n' }])

    await expect(new Selection().checkMissingPermissions()).resolves.toEqual([])

    expect(capturedOptions()).toEqual({ timeout: constant().macPermissions.probeTimeoutMs })
  })

  it('reports Automation as missing when the probe is killed by its timeout', async () => {
    childProcessMock.execFile.mockImplementation(
      (_file: string, _args: string[], _options: unknown, callback: ExecFileCallback) => {
        callback(Object.assign(new Error('Command failed: osascript'), { killed: true }), '', '')

        return { stdin: { end: vi.fn() } }
      },
    )

    await expect(new Selection().checkMissingPermissions()).resolves.toEqual([MacPermission.AUTOMATION])
  })

  it('runs the selection grab without a timeout', async () => {
    clipboardMock.readText.mockResolvedValue('')
    mockAppleScriptRuns([{ stdout: 'com.apple.Safari\nfalse\n' }])

    await new Selection().grab()

    expect(capturedOptions()).toEqual({ timeout: undefined })
  })
})

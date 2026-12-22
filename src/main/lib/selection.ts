import { typeUtil } from '@beecode/msh-util/type-util'
import { app, clipboard, systemPreferences } from 'electron'
import { execFile } from 'node:child_process'

import { APP_NAME, constant } from '#src/main/util/constants'
import { logger } from '#src/main/util/logger'
import { MacPermission } from '#src/shared/types'

const COPY_MAX_POLLS = Math.round(constant().textSelection.copyTimeoutMs / constant().textSelection.copyPollStepMs)
const COPY_POLL_STEP_SECONDS = constant().textSelection.copyPollStepMs / 1000
const SELF_COPYING_APP_BUNDLE_IDS = constant()
  .textSelection.selfCopyingApp.bundleIds.map((bundleId) => {
    return JSON.stringify(bundleId)
  })
  .join(', ')
const SELF_COPYING_APP_MAX_POLLS = Math.round(
  constant().textSelection.selfCopyingApp.copyTimeoutMs / constant().textSelection.copyPollStepMs,
)

const COPY_SELECTION_SCRIPT = `use framework "AppKit"
use scripting additions
set pb to current application's NSPasteboard's generalPasteboard()
set priorCount to (pb's changeCount()) as integer
set frontBundleId to ""
try
	set frontBundleId to (current application's NSWorkspace's sharedWorkspace()'s frontmostApplication()'s bundleIdentifier()) as text
end try
set maxPolls to ${String(COPY_MAX_POLLS)}
if {${SELF_COPYING_APP_BUNDLE_IDS}} contains frontBundleId then
	set maxPolls to ${String(SELF_COPYING_APP_MAX_POLLS)}
end if
tell application "System Events" to keystroke "c" using command down
set didChange to false
repeat maxPolls times
	if ((pb's changeCount()) as integer) > priorCount then
		set didChange to true
		exit repeat
	end if
	delay ${String(COPY_POLL_STEP_SECONDS)}
end repeat
set outcome to didChange as string
return frontBundleId & linefeed & outcome`

const WARMUP_SCRIPT = `use framework "AppKit"
use scripting additions
tell application "System Events" to get name of first application process`

type SelectionCopyOutcome = {
  appBundleId: string
  hasPasteboardChanged: boolean
}

export class SelectionPermissionError extends Error {
  readonly missingMacPermissions: MacPermission[]

  constructor(params: { message: string; missingMacPermissions: MacPermission[] }) {
    const { message, missingMacPermissions } = params
    super(message)
    this.name = 'SelectionPermissionError'
    this.missingMacPermissions = missingMacPermissions
  }
}

export class Selection {
  async grab(): Promise<string> {
    if (process.platform === 'darwin') {
      return this._grabSelectionMac()
    }
    if (process.platform === 'linux') {
      return this._grabSelectionLinux()
    }

    return (await clipboard.readText()).trim()
  }

  async warmUp(): Promise<void> {
    await this._runAppleScript({ source: WARMUP_SCRIPT })
  }

  protected async _grabSelectionMac(): Promise<string> {
    const saved = await clipboard.readText()
    const copy = await this._copySelectionInFrontmostApp()
    const selection = await this._resolveCopiedText({ copy, saved })
    await this._restoreClipboard({ saved })

    return selection.trim()
  }

  protected async _copySelectionInFrontmostApp(): Promise<SelectionCopyOutcome> {
    try {
      return await this._copySelectionAndWait()
    } catch (error) {
      throw await this._toGrabError({ error })
    }
  }

  protected async _toGrabError(params: { error: unknown }): Promise<Error> {
    const { error } = params
    const stderr = this._stderrFrom(error)

    if (this._isPermissionDenied({ stderr })) {
      return this._createPermissionError()
    }

    return new Error(this._grabFailureMessage({ stderr }))
  }

  protected async _resolveCopiedText(params: { copy: SelectionCopyOutcome; saved: string }): Promise<string> {
    const { copy, saved } = params

    if (copy.hasPasteboardChanged) {
      return clipboard.readText()
    }

    return this._resolveSelfCopiedText({ appBundleId: copy.appBundleId, saved })
  }

  protected _resolveSelfCopiedText(params: { appBundleId: string; saved: string }): string {
    const { appBundleId, saved } = params
    const isSelfCopying = constant().textSelection.selfCopyingApp.bundleIds.includes(appBundleId)

    if (!isSelfCopying) {
      return ''
    }

    return saved
  }

  protected async _grabSelectionLinux(): Promise<string> {
    const primarySelection = await clipboard.selection.readText()
    if (primarySelection !== '') {
      return primarySelection.trim()
    }

    return (await clipboard.readText()).trim()
  }

  async checkMissingPermissions(): Promise<MacPermission[]> {
    if (process.platform !== 'darwin') {
      return []
    }
    const accessibility = this._probeAccessibility()
    const automation = await this._probeAutomation()

    return [accessibility, automation].filter((pane): pane is MacPermission => {
      return pane !== undefined
    })
  }

  protected _runAppleScript(params: { source: string; timeoutMs?: number }): Promise<string> {
    const { source, timeoutMs } = params

    return new Promise((resolve, reject) => {
      const proc = execFile('osascript', [], { timeout: timeoutMs }, (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr || err.message))

          return
        }
        resolve(stdout)
      })
      proc.stdin?.end(source)
    })
  }

  protected async _restoreClipboard(params: { saved: string }): Promise<void> {
    if (params.saved) {
      await clipboard.writeText(params.saved)
    }
  }

  protected _stderrFrom(error: unknown): string {
    if (error instanceof Error) {
      return error.message
    }

    return String(error)
  }

  protected _isPermissionDenied(params: { stderr: string }): boolean {
    const haystack = params.stderr.toLowerCase()

    return constant().textSelection.permissionDeniedMarkers.some((marker) => {
      return haystack.includes(marker)
    })
  }

  protected _permissionDeniedMessage(params: { missingMacPermissions: MacPermission[] }): string {
    const { missingMacPermissions } = params
    const panes = this._panesForMessage({ missingMacPermissions })
    const instructions = panes.map((pane) => {
      return this._permissionInstruction({ pane })
    })

    return [
      `${APP_NAME} is not allowed to copy the selection.`,
      ...instructions,
      'Then press the shortcut again.',
    ].join(' ')
  }

  protected _panesForMessage(params: { missingMacPermissions: MacPermission[] }): MacPermission[] {
    const { missingMacPermissions } = params
    if (missingMacPermissions.length > 0) {
      return missingMacPermissions
    }

    return [MacPermission.ACCESSIBILITY, MacPermission.AUTOMATION]
  }

  protected _permissionInstruction(params: { pane: MacPermission }): string {
    const { pane } = params
    const grantee = this._permissionGrantee()
    switch (pane) {
      case MacPermission.ACCESSIBILITY: {
        return `Enable ${grantee} in System Settings → Privacy & Security → Accessibility.`
      }
      case MacPermission.AUTOMATION: {
        return `In System Settings → Privacy & Security → Automation → ${grantee}, enable System Events.`
      }
      default: {
        throw typeUtil.exhaustiveError('unknown mac permission', pane)
      }
    }
  }

  protected _permissionGrantee(): string {
    if (app.isPackaged) {
      return APP_NAME
    }

    return 'the terminal app that started pnpm dev'
  }

  protected _probeAccessibility(): MacPermission | undefined {
    if (systemPreferences.isTrustedAccessibilityClient(false)) {
      return undefined
    }

    return MacPermission.ACCESSIBILITY
  }

  protected async _probeAutomation(): Promise<MacPermission | undefined> {
    try {
      await this._runAppleScript({ source: WARMUP_SCRIPT, timeoutMs: constant().macPermissions.probeTimeoutMs })

      return undefined
    } catch (error) {
      const stderr = this._stderrFrom(error)
      if (this._isPermissionDenied({ stderr })) {
        return MacPermission.AUTOMATION
      }
      logger().warn(`Automation probe failed for an unknown reason: ${stderr}`)

      return MacPermission.AUTOMATION
    }
  }

  protected async _createPermissionError(): Promise<SelectionPermissionError> {
    const missingMacPermissions = await this.checkMissingPermissions()

    return new SelectionPermissionError({
      message: this._permissionDeniedMessage({ missingMacPermissions }),
      missingMacPermissions,
    })
  }

  protected _grabFailureMessage(params: { stderr: string }): string {
    return `${APP_NAME} could not copy the selection. ${params.stderr}`
  }

  protected async _copySelectionAndWait(): Promise<SelectionCopyOutcome> {
    const stdout = await this._runAppleScript({ source: COPY_SELECTION_SCRIPT })
    const [appBundleId = '', didChange = ''] = stdout.split('\n')

    return { appBundleId: appBundleId.trim(), hasPasteboardChanged: didChange.trim() === 'true' }
  }
}

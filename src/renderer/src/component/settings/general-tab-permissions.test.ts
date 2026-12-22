// Supplements: no general-tab-permissions.contract.yaml exists on purpose: GeneralTabPermissions is
// a React component, which contract yaml cannot render. Covered here through server rendering with
// ReactSsrHarness: the permission check on mount, the coalescing of the focus and visibility
// triggers, the explicit re-check that always runs and the status after a failed check. `window`,
// `document`, the platform and `#src/renderer/src/api` are mocked because there is no DOM and no
// Electron here.
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { reactSsrHarnessSingleton } from '#src/renderer/src/component/settings/__tests__/react-ssr-harness'
import {
  type RenderedElement,
  renderedTreeUtil,
} from '#src/renderer/src/component/settings/__tests__/rendered-tree-util'
import { GeneralTabPermissions } from '#src/renderer/src/component/settings/general-tab-permissions'

const apiMock = vi.hoisted(() => ({
  checkMacPermissions: vi.fn(),
}))

vi.mock('react', async (importOriginal) => {
  const { reactSsrHarnessSingleton } = await import('#src/renderer/src/component/settings/__tests__/react-ssr-harness')

  return reactSsrHarnessSingleton().toTrackedReact({ importOriginal })
})

vi.mock('#src/renderer/src/api', () => ({ api: apiMock }))

vi.mock('#src/renderer/src/lib/platform', () => ({
  platformSingleton: () => {
    return {
      isMac: (): boolean => {
        return true
      },
    }
  },
}))

const permissionsResult = { isDevBuild: false, missingMacPermissions: [] }

const listeners = new Map<string, () => void>()

const addEventListener = (type: string, listener: () => void): void => {
  listeners.set(type, listener)
}

const removeEventListener = (type: string): void => {
  listeners.delete(type)
}

const renderPermissions = (): { html: string; tree: ReactNode } => {
  return reactSsrHarnessSingleton().render({ component: GeneralTabPermissions, props: {} })
}

const clickCheckAgain = (): void => {
  const button = renderedTreeUtil.listElements({ node: renderPermissions().tree }).find((element) => {
    return element.props['aria-label'] === 'Check permissions again'
  }) as RenderedElement<{ onClick: () => void }> | undefined
  button?.props.onClick()
}

const returnToWindow = (): void => {
  listeners.get('focus')?.()
  listeners.get('visibilitychange')?.()
}

describe('GeneralTabPermissions permission check', () => {
  beforeEach(() => {
    reactSsrHarnessSingleton().reset()
    listeners.clear()
    apiMock.checkMacPermissions.mockReset()
    apiMock.checkMacPermissions.mockResolvedValue(permissionsResult)
    vi.stubGlobal('window', { addEventListener, removeEventListener })
    vi.stubGlobal('document', { addEventListener, removeEventListener, visibilityState: 'visible' })
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('checks once on mount', async () => {
    renderPermissions()
    await vi.advanceTimersByTimeAsync(0)

    expect(apiMock.checkMacPermissions).toHaveBeenCalledTimes(1)
    expect(renderPermissions().html).toContain('aria-label="Accessibility granted"')
  })

  it('runs one check when focus and visibility fire together', async () => {
    renderPermissions()
    await vi.advanceTimersByTimeAsync(1000)

    returnToWindow()
    await vi.advanceTimersByTimeAsync(0)

    expect(apiMock.checkMacPermissions).toHaveBeenCalledTimes(2)
  })

  it('ignores a trigger within 1000 ms of the last check start', async () => {
    renderPermissions()
    await vi.advanceTimersByTimeAsync(999)

    returnToWindow()

    expect(apiMock.checkMacPermissions).toHaveBeenCalledTimes(1)
  })

  it('runs exactly one follow-up check after the one in flight, however many triggers arrived', async () => {
    const resolvers: ((value: typeof permissionsResult) => void)[] = []
    apiMock.checkMacPermissions.mockReturnValueOnce(
      new Promise((resolve) => {
        resolvers.push(resolve)
      }),
    )
    renderPermissions()
    await vi.advanceTimersByTimeAsync(5000)

    returnToWindow()
    await vi.advanceTimersByTimeAsync(5000)
    returnToWindow()
    expect(apiMock.checkMacPermissions).toHaveBeenCalledTimes(1)

    resolvers[0]?.({ isDevBuild: false, missingMacPermissions: [] })
    await vi.advanceTimersByTimeAsync(5000)

    expect(apiMock.checkMacPermissions).toHaveBeenCalledTimes(2)
  })

  it('runs no follow-up for a trigger that fires together with the start of the check', async () => {
    const resolvers: ((value: typeof permissionsResult) => void)[] = []
    apiMock.checkMacPermissions.mockReturnValueOnce(
      new Promise((resolve) => {
        resolvers.push(resolve)
      }),
    )
    renderPermissions()
    await vi.advanceTimersByTimeAsync(999)

    returnToWindow()
    resolvers[0]?.(permissionsResult)
    await vi.advanceTimersByTimeAsync(5000)

    expect(apiMock.checkMacPermissions).toHaveBeenCalledTimes(1)
  })

  it('runs an explicit re-check after the one in flight finishes', async () => {
    const resolvers: ((value: typeof permissionsResult) => void)[] = []
    apiMock.checkMacPermissions.mockReturnValueOnce(
      new Promise((resolve) => {
        resolvers.push(resolve)
      }),
    )
    renderPermissions()

    clickCheckAgain()
    expect(apiMock.checkMacPermissions).toHaveBeenCalledTimes(1)

    resolvers[0]?.(permissionsResult)
    await vi.advanceTimersByTimeAsync(0)

    expect(apiMock.checkMacPermissions).toHaveBeenCalledTimes(2)
  })

  it('leaves the checking status when the check fails, and checks again later', async () => {
    apiMock.checkMacPermissions.mockRejectedValueOnce(new Error('osascript timed out'))
    renderPermissions()
    await vi.advanceTimersByTimeAsync(1000)

    expect(renderPermissions().html).toContain('aria-label="Accessibility unknown"')
    expect(renderPermissions().html).not.toContain('animate-pulse')

    returnToWindow()
    await vi.advanceTimersByTimeAsync(0)

    expect(renderPermissions().html).toContain('aria-label="Accessibility granted"')
  })
})

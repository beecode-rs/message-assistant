// Supplements: contract yaml cannot emit the window events the life cycle subscribes to, so it is
// covered here with BrowserWindow and the settings DAL faked.
import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { MainWindowLifeCycle } from '#src/main/app-boot/init/main-window-life-cycle'

type FakeWindow = EventEmitter & { destroy: Mock; focus: Mock; show: Mock }

const mocks = vi.hoisted(() => {
  return {
    isPackaged: true,
    quit: vi.fn(),
    settings: { shouldCloseToTray: true, shouldStartHidden: true, theme: 'dark' },
    windows: [] as unknown[],
  }
})

vi.mock('electron', async () => {
  const events = await import('node:events')

  return {
    BrowserWindow: class extends events.EventEmitter {
      readonly destroy = vi.fn(() => {
        this.emit('closed')
      })

      readonly focus = vi.fn()

      readonly loadFile = vi.fn()

      readonly setTitle = vi.fn()

      readonly show = vi.fn()

      readonly webContents = { on: vi.fn(), setWindowOpenHandler: vi.fn() }

      constructor() {
        super()
        mocks.windows.push(this)
      }
    },
    app: {
      get isPackaged(): boolean {
        return mocks.isPackaged
      },
      quit: mocks.quit,
    },
    nativeTheme: { shouldUseDarkColors: false },
    shell: { openExternal: vi.fn() },
  }
})

vi.mock('#src/main/dal/settings-dal', () => {
  return {
    settingsDalSingleton: (): unknown => {
      return { get: (): unknown => mocks.settings }
    },
  }
})

const windows = (): FakeWindow[] => mocks.windows as FakeWindow[]

const closeWindow = (win: FakeWindow): boolean => {
  const event = { preventDefault: vi.fn() }
  win.emit('close', event)
  const isPrevented = event.preventDefault.mock.calls.length > 0
  if (!isPrevented) {
    win.emit('closed')
  }

  return isPrevented
}

describe('MainWindowLifeCycle', () => {
  let lifeCycle: MainWindowLifeCycle

  beforeEach(() => {
    mocks.isPackaged = true
    mocks.settings = { shouldCloseToTray: true, shouldStartHidden: true, theme: 'dark' }
    mocks.windows = []
    lifeCycle = new MainWindowLifeCycle()
  })

  it('builds nothing on a hidden start', async () => {
    await lifeCycle.create()

    expect(windows()).toHaveLength(0)
    expect(lifeCycle.getWindow()).toBeNull()
  })

  it.each([
    { isPackaged: true, shouldStartHidden: false },
    { isPackaged: false, shouldStartHidden: true },
  ])('shows the window at launch for %o', async ({ isPackaged, shouldStartHidden }) => {
    mocks.isPackaged = isPackaged
    mocks.settings.shouldStartHidden = shouldStartHidden

    await lifeCycle.create()

    expect(windows()).toHaveLength(1)
    expect(windows()[0]?.show).toHaveBeenCalledTimes(1)
  })

  it('does nothing when shown before it is created', () => {
    lifeCycle.show()

    expect(windows()).toHaveLength(0)
  })

  it('builds the window once for repeated shows', async () => {
    await lifeCycle.create()

    lifeCycle.show()
    lifeCycle.show()

    expect(windows()).toHaveLength(1)
    expect(windows()[0]?.show).toHaveBeenCalledTimes(2)
    expect(windows()[0]?.focus).toHaveBeenCalledTimes(2)
  })

  it('lets a close destroy the window when closing to tray, and rebuilds it', async () => {
    await lifeCycle.create()
    lifeCycle.show()

    const isPrevented = closeWindow(windows()[0] as FakeWindow)

    expect(isPrevented).toBe(false)
    expect(mocks.quit).not.toHaveBeenCalled()
    expect(lifeCycle.getWindow()).toBeNull()

    lifeCycle.show()

    expect(windows()).toHaveLength(2)
    expect(lifeCycle.getWindow()).toBe(windows()[1])
  })

  it('quits on close when not closing to tray', async () => {
    mocks.settings.shouldCloseToTray = false
    await lifeCycle.create()
    lifeCycle.show()

    const isPrevented = closeWindow(windows()[0] as FakeWindow)

    expect(isPrevented).toBe(true)
    expect(mocks.quit).toHaveBeenCalledTimes(1)
    expect(lifeCycle.getWindow()).toBe(windows()[0])
  })

  it('lets a close through while destroying', async () => {
    mocks.settings.shouldCloseToTray = false
    await lifeCycle.create()
    lifeCycle.show()
    lifeCycle.beginDestroy()

    const isPrevented = closeWindow(windows()[0] as FakeWindow)

    expect(isPrevented).toBe(false)
    expect(mocks.quit).not.toHaveBeenCalled()
  })

  it('does not build a window while destroying', async () => {
    await lifeCycle.create()
    await lifeCycle.destroy()

    lifeCycle.show()

    expect(windows()).toHaveLength(0)
  })

  it('destroys an open window', async () => {
    await lifeCycle.create()
    lifeCycle.show()

    await lifeCycle.destroy()

    expect(windows()[0]?.destroy).toHaveBeenCalledTimes(1)
    expect(lifeCycle.getWindow()).toBeNull()
  })
})

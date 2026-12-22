// Supplements: contract yaml cannot drive powerMonitor events against a fake clock, so the life
// cycle is covered here with electron and the three services mocked.
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PowerLifeCycle } from '#src/main/app-boot/init/power-life-cycle'
import { constant } from '#src/main/util/constants'

const mocks = vi.hoisted(() => {
  return {
    abortDownload: vi.fn(),
    isOnBatteryPower: vi.fn<() => boolean>(),
    isOnline: vi.fn<() => boolean>(),
    pauseDownloads: vi.fn(),
    powerMonitor: undefined as unknown,
    resumeDownloads: vi.fn(),
    setOnBattery: vi.fn(),
    stopIfIdle: vi.fn<() => Promise<void>>(),
    warn: vi.fn(),
  }
})

vi.mock('electron', () => {
  return {
    app: { isPackaged: false },
    net: { isOnline: mocks.isOnline },
    get powerMonitor(): unknown {
      return mocks.powerMonitor
    },
  }
})

vi.mock('#src/main/util/logger', () => {
  return {
    logger: (): unknown => {
      return { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: mocks.warn }
    },
  }
})

vi.mock('#src/main/business/service/local-engine-service', () => {
  return {
    localEngineServiceSingleton: (): unknown => {
      return { setOnBattery: mocks.setOnBattery, stopIfIdle: mocks.stopIfIdle }
    },
  }
})

vi.mock('#src/main/business/service/local-model-service', () => {
  return {
    localModelServiceSingleton: (): unknown => {
      return { pauseDownloads: mocks.pauseDownloads, resumeDownloads: mocks.resumeDownloads }
    },
  }
})

vi.mock('#src/main/business/service/update-service', () => {
  return {
    updateServiceSingleton: (): unknown => {
      return { abortDownload: mocks.abortDownload }
    },
  }
})

const eventNames = ['suspend', 'lock-screen', 'resume', 'on-battery', 'on-ac']

describe('PowerLifeCycle', () => {
  const delayMs = constant().power.downloadResumeDelayMs
  let monitor: EventEmitter
  let lifeCycle: PowerLifeCycle

  beforeEach(async () => {
    vi.useFakeTimers()
    monitor = new EventEmitter()
    mocks.powerMonitor = Object.assign(monitor, { isOnBatteryPower: mocks.isOnBatteryPower })
    mocks.isOnBatteryPower.mockReturnValue(true)
    mocks.isOnline.mockReturnValue(true)
    mocks.stopIfIdle.mockResolvedValue()
    lifeCycle = new PowerLifeCycle()
    await lifeCycle.create()
  })

  afterEach(async () => {
    await lifeCycle.destroy()
    vi.useRealTimers()
  })

  it('reports the power source on create and on every change', () => {
    monitor.emit('on-ac')
    monitor.emit('on-battery')

    expect(mocks.setOnBattery.mock.calls).toEqual([
      [{ isOnBattery: true }],
      [{ isOnBattery: false }],
      [{ isOnBattery: true }],
    ])
  })

  it('stops the idle engine and stops all downloads on suspend', () => {
    monitor.emit('suspend')

    expect(mocks.stopIfIdle).toHaveBeenCalledTimes(1)
    expect(mocks.pauseDownloads).toHaveBeenCalledTimes(1)
    expect(mocks.abortDownload).toHaveBeenCalledTimes(1)
  })

  it('only stops the idle engine when the screen locks', () => {
    monitor.emit('lock-screen')

    expect(mocks.stopIfIdle).toHaveBeenCalledTimes(1)
    expect(mocks.pauseDownloads).not.toHaveBeenCalled()
    expect(mocks.abortDownload).not.toHaveBeenCalled()
  })

  it('logs a failed engine stop', async () => {
    const error = new Error('stop failed')
    mocks.stopIfIdle.mockRejectedValue(error)

    monitor.emit('lock-screen')
    await vi.advanceTimersByTimeAsync(0)

    expect(mocks.warn).toHaveBeenCalledWith('Stopping the idle local engine failed:', error)
  })

  it('resumes downloads after the delay when online', async () => {
    monitor.emit('resume')
    await vi.advanceTimersByTimeAsync(delayMs - 1)
    expect(mocks.resumeDownloads).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)

    expect(mocks.resumeDownloads).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('waits one more delay when offline, then resumes regardless', async () => {
    mocks.isOnline.mockReturnValue(false)
    monitor.emit('resume')
    await vi.advanceTimersByTimeAsync(delayMs)
    expect(mocks.resumeDownloads).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(delayMs)

    expect(mocks.resumeDownloads).toHaveBeenCalledTimes(1)
    expect(mocks.isOnline).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps one timer for two resume events', async () => {
    monitor.emit('resume')
    monitor.emit('resume')
    expect(vi.getTimerCount()).toBe(1)

    await vi.advanceTimersByTimeAsync(delayMs * 3)

    expect(mocks.resumeDownloads).toHaveBeenCalledTimes(1)
  })

  it.each([delayMs - 1, delayMs + 1])('cancels a pending resume on suspend after %i ms offline', async (elapsedMs) => {
    mocks.isOnline.mockReturnValue(false)
    monitor.emit('resume')
    await vi.advanceTimersByTimeAsync(elapsedMs)

    monitor.emit('suspend')
    await vi.advanceTimersByTimeAsync(delayMs * 3)

    expect(mocks.resumeDownloads).not.toHaveBeenCalled()
  })

  it('removes its listeners and timer on destroy', async () => {
    monitor.emit('resume')

    await lifeCycle.destroy()

    expect(eventNames.map((eventName) => monitor.listenerCount(eventName))).toEqual([0, 0, 0, 0, 0])
    expect(vi.getTimerCount()).toBe(0)
  })
})

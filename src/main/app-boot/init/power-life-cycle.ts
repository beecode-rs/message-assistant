import { LifeCycle } from '@beecode/msh-app-boot'
import { net, powerMonitor } from 'electron'

import { localEngineServiceSingleton } from '#src/main/business/service/local-engine-service'
import { localModelServiceSingleton } from '#src/main/business/service/local-model-service'
import { updateServiceSingleton } from '#src/main/business/service/update-service'
import { constant } from '#src/main/util/constants'
import { logger } from '#src/main/util/logger'

export class PowerLifeCycle extends LifeCycle {
  protected _resumeTimer: NodeJS.Timeout | undefined

  constructor() {
    super({ name: 'Power' })
  }

  protected _createFn(): Promise<void> {
    localEngineServiceSingleton().setOnBattery({ isOnBattery: powerMonitor.isOnBatteryPower() })
    powerMonitor.on('suspend', this._handleSuspend)
    powerMonitor.on('lock-screen', this._handleLockScreen)
    powerMonitor.on('resume', this._handleResume)
    powerMonitor.on('on-battery', this._handleOnBattery)
    powerMonitor.on('on-ac', this._handleOnAc)

    return Promise.resolve()
  }

  protected _destroyFn(): Promise<void> {
    powerMonitor.off('suspend', this._handleSuspend)
    powerMonitor.off('lock-screen', this._handleLockScreen)
    powerMonitor.off('resume', this._handleResume)
    powerMonitor.off('on-battery', this._handleOnBattery)
    powerMonitor.off('on-ac', this._handleOnAc)
    this._clearResumeTimer()

    return Promise.resolve()
  }

  protected readonly _handleSuspend = (): void => {
    this._clearResumeTimer()
    this._stopIdleEngine()
    localModelServiceSingleton().pauseDownloads()
    updateServiceSingleton().abortDownload()
  }

  protected readonly _handleLockScreen = (): void => {
    this._stopIdleEngine()
  }

  protected readonly _handleResume = (): void => {
    this._clearResumeTimer()
    this._resumeTimer = setTimeout(this._resumeDownloadsWhenOnline, constant().power.downloadResumeDelayMs)
  }

  protected readonly _handleOnBattery = (): void => {
    localEngineServiceSingleton().setOnBattery({ isOnBattery: true })
  }

  protected readonly _handleOnAc = (): void => {
    localEngineServiceSingleton().setOnBattery({ isOnBattery: false })
  }

  protected readonly _resumeDownloadsWhenOnline = (): void => {
    if (net.isOnline()) {
      this._resumeDownloads()

      return
    }
    this._resumeTimer = setTimeout(this._resumeDownloads, constant().power.downloadResumeDelayMs)
  }

  protected readonly _resumeDownloads = (): void => {
    localModelServiceSingleton().resumeDownloads()
  }

  protected _stopIdleEngine(): void {
    void localEngineServiceSingleton()
      .stopIfIdle()
      .catch((error: unknown) => {
        logger().warn('Stopping the idle local engine failed:', error)
      })
  }

  protected _clearResumeTimer(): void {
    clearTimeout(this._resumeTimer)
    this._resumeTimer = undefined
  }
}

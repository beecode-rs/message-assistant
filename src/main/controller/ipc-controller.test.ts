// Supplements: contract yaml cannot emit the service events the controller forwards, so the event
// routing and the window handlers are covered here with electron and the services mocked.
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ipcController } from '#src/main/controller/ipc-controller'

const mocks = await vi.hoisted(async () => {
  const events = await import('node:events')

  return {
    askEvents: new events.EventEmitter(),
    engineEvents: new events.EventEmitter(),
    grammarEvents: new events.EventEmitter(),
    handlers: new Map<string, (event?: unknown, payload?: unknown) => unknown>(),
    listeners: {} as Record<string, (payload?: unknown) => void>,
    modelDownload: vi.fn(),
    unsubscribes: {} as Record<string, () => void>,
    modelEvents: new events.EventEmitter(),
  }
})

vi.mock('electron', () => {
  return {
    ipcMain: {
      handle: (channel: string, handler: (event?: unknown, payload?: unknown) => unknown): void => {
        mocks.handlers.set(channel, handler)
      },
      removeHandler: (channel: string): void => {
        mocks.handlers.delete(channel)
      },
    },
    shell: { openExternal: vi.fn() },
  }
})

vi.mock('#src/main/business/service/ask-service', () => {
  return { askServiceSingleton: (): unknown => ({ events: mocks.askEvents }) }
})

vi.mock('#src/main/business/service/grammar-service', () => {
  return { grammarServiceSingleton: (): unknown => ({ events: mocks.grammarEvents }) }
})

vi.mock('#src/main/business/service/llm-provider-service', () => {
  return { LlmProviderService: class {} }
})

vi.mock('#src/main/business/service/local-engine-service', () => {
  return { localEngineServiceSingleton: (): unknown => ({ events: mocks.engineEvents }) }
})

vi.mock('#src/main/business/service/local-model-service', () => {
  return {
    localModelServiceSingleton: (): unknown => {
      return {
        download: mocks.modelDownload,
        events: mocks.modelEvents,
        listDownloads: (): string[] => ['model-download'],
      }
    },
  }
})

vi.mock('#src/main/business/service/permission-service', () => {
  return { permissionServiceSingleton: vi.fn() }
})

vi.mock('#src/main/business/service/update-service', () => {
  return {
    updateServiceSingleton: (): unknown => {
      return {
        getDownloadStatus: (): string => 'update-progress',
        onChange: (listener: (payload?: unknown) => void): (() => void) => {
          mocks.listeners['update'] = listener
          const unsubscribe = vi.fn()
          mocks.unsubscribes['update'] = unsubscribe

          return unsubscribe
        },
        onDownloadChange: (listener: (payload?: unknown) => void): (() => void) => {
          mocks.listeners['updateDownload'] = listener
          const unsubscribe = vi.fn()
          mocks.unsubscribes['updateDownload'] = unsubscribe

          return unsubscribe
        },
      }
    },
  }
})

vi.mock('#src/main/dal/settings-dal', () => {
  return {
    settingsDalSingleton: (): unknown => {
      return {
        get: (): string => 'settings',
        onChange: (listener: () => void): (() => void) => {
          mocks.listeners['settings'] = listener
          const unsubscribe = vi.fn()
          mocks.unsubscribes['settings'] = unsubscribe

          return unsubscribe
        },
      }
    },
  }
})

vi.mock('#src/main/lib/shortcuts', () => {
  return { shortcutsSingleton: (): unknown => ({ registerAll: vi.fn() }) }
})

vi.mock('#src/main/lib/tray', () => {
  return { traySingleton: (): unknown => ({ refreshMenu: vi.fn() }) }
})

vi.mock('#src/main/util/constants', () => {
  return { constant: vi.fn() }
})

vi.mock('#src/main/util/local-platform-util', () => {
  return { LocalPlatformUtil: class {} }
})

const createWindow = (params: { isDestroyed: boolean } = { isDestroyed: false }) => {
  const { isDestroyed } = params
  const send = vi.fn<(channel: string, payload: unknown) => void>()
  const window = { isDestroyed: (): boolean => isDestroyed, webContents: { send } } as unknown as BrowserWindow

  return { send, window }
}

const emitEveryEvent = (): void => {
  mocks.askEvents.emit('status', 'ask')
  mocks.grammarEvents.emit('status', 'grammar')
  mocks.engineEvents.emit('status', 'engine')
  mocks.modelEvents.emit('modelsChange', 'models')
  mocks.modelEvents.emit('downloadChange', 'download')
  mocks.listeners['update']?.('update')
  mocks.listeners['updateDownload']?.('updateDownload')
  mocks.listeners['settings']?.()
}

describe('ipcController', () => {
  const showSettings = vi.fn()

  beforeEach(() => {
    mocks.listeners = {}
  })

  afterEach(() => {
    ipcController.unregister()
  })

  it('sends each event only to the windows that use it', () => {
    const settings = createWindow()
    const grammar = createWindow()
    const ask = createWindow()
    ipcController.register({
      getAskWindow: () => ask.window,
      getGrammarWindow: () => grammar.window,
      getWindow: () => settings.window,
      showSettings,
    })

    emitEveryEvent()

    expect(settings.send.mock.calls.map(([channel]) => channel)).toEqual([
      'local:engineStatusChanged',
      'local:modelsChanged',
      'local:downloadChanged',
      'update:changed',
      'update:downloadChanged',
      'settings:changed',
    ])
    expect(grammar.send.mock.calls.map(([channel]) => channel)).toEqual(['grammar:status', 'settings:changed'])
    expect(ask.send.mock.calls.map(([channel]) => channel)).toEqual(['ask:status', 'settings:changed'])
  })

  it('skips missing and destroyed windows', () => {
    const destroyed = createWindow({ isDestroyed: true })
    ipcController.register({
      getAskWindow: () => null,
      getGrammarWindow: () => destroyed.window,
      getWindow: () => null,
      showSettings,
    })

    emitEveryEvent()

    expect(destroyed.send).not.toHaveBeenCalled()
  })

  it('serves the settings window and download handlers, and removes them', () => {
    ipcController.register({ getGrammarWindow: () => null, getWindow: () => null, showSettings })

    mocks.handlers.get('app:showSettings')?.()

    expect(showSettings).toHaveBeenCalledTimes(1)
    expect(mocks.handlers.get('local:listDownloads')?.()).toEqual(['model-download'])
    expect(mocks.handlers.get('update:getDownloadProgress')?.()).toBe('update-progress')

    ipcController.unregister()

    expect(mocks.handlers.size).toBe(0)
  })

  it('removes every event listener on unregister', () => {
    ipcController.register({ getGrammarWindow: () => null, getWindow: () => null, showSettings })
    const listenerCounts = (): number[] => {
      return [
        mocks.askEvents.listenerCount('status'),
        mocks.grammarEvents.listenerCount('status'),
        mocks.engineEvents.listenerCount('status'),
        mocks.modelEvents.listenerCount('modelsChange'),
        mocks.modelEvents.listenerCount('downloadChange'),
      ]
    }
    expect(listenerCounts()).toEqual([1, 1, 1, 1, 1])

    ipcController.unregister()

    expect(listenerCounts()).toEqual([0, 0, 0, 0, 0])
    expect(mocks.unsubscribes['settings']).toHaveBeenCalledTimes(1)
    expect(mocks.unsubscribes['update']).toHaveBeenCalledTimes(1)
    expect(mocks.unsubscribes['updateDownload']).toHaveBeenCalledTimes(1)
  })

  it('hands a download request with its provider to the model service, and refuses one without', () => {
    ipcController.register({ getGrammarWindow: () => null, getWindow: () => null, showSettings })
    const request = { modelId: 'alpha', providerId: 'p-native', repoId: 'owner/alpha', weightPath: 'model.gguf' }
    const download = mocks.handlers.get('local:download')

    download?.(undefined, request)

    expect(mocks.modelDownload).toHaveBeenCalledWith(request)
    expect(() => download?.(undefined, { ...request, providerId: undefined })).toThrow()
    expect(mocks.modelDownload).toHaveBeenCalledTimes(1)
  })
})

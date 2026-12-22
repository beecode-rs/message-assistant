import { type BrowserWindow, ipcMain, shell } from 'electron'
import { z } from 'zod'

import { askServiceSingleton } from '#src/main/business/service/ask-service'
import { grammarServiceSingleton } from '#src/main/business/service/grammar-service'
import { LlmProviderService } from '#src/main/business/service/llm-provider-service'
import { localEngineServiceSingleton } from '#src/main/business/service/local-engine-service'
import { localModelServiceSingleton } from '#src/main/business/service/local-model-service'
import { permissionServiceSingleton } from '#src/main/business/service/permission-service'
import { updateServiceSingleton } from '#src/main/business/service/update-service'
import { settingsDalSingleton } from '#src/main/dal/settings-dal'
import { shortcutsSingleton } from '#src/main/lib/shortcuts'
import { traySingleton } from '#src/main/lib/tray'
import { constant } from '#src/main/util/constants'
import { LocalPlatformUtil } from '#src/main/util/local-platform-util'
import { ValidationUtil } from '#src/main/util/validation-util'
import {
  type AppCapabilities,
  type AskStatusEvent,
  AskTone,
  type GrammarCheckStatusEvent,
  type LocalEngineStatus,
  type LocalModel,
  type LocalModelDownloadProgress,
  MacPermission,
  type Settings,
  type UpdateDownloadProgress,
  type UpdateStatus,
} from '#src/shared/types'

const askRegeneratePayloadSchema = z
  .object({
    intent: z.string().optional(),
    modelReference: z.string().optional(),
    tone: z.enum(AskTone).optional(),
  })
  .default({})

const grammarRecheckPayloadSchema = z
  .object({
    modelReference: z.string().optional(),
    text: z.string().optional(),
  })
  .default({})

const grammarSetIssueIgnoredPayloadSchema = z.object({
  isIgnored: z.boolean(),
  issueIndex: z.number().int().nonnegative(),
})

const listModelsPayloadSchema = z.object({
  providerId: z.string().min(1),
})

const localCancelDownloadPayloadSchema = z.object({
  modelId: z.string().min(1),
})

const localDownloadPayloadSchema = z.object({
  modelId: z.string().min(1),
  providerId: z.string().min(1),
  repoId: z.string().min(1),
  weightPath: z.string().min(1),
})

const localInspectRepoPayloadSchema = z.object({
  input: z.string(),
})

const localRemovePayloadSchema = z.object({
  modelId: z.string().min(1),
})

const openMacSettingsPanePayloadSchema = z.enum(MacPermission)

const handledChannels = [
  'settings:get',
  'settings:update',
  'ask:ask',
  'ask:cancel',
  'ask:regenerate',
  'ask:getStatus',
  'ask:getLastResult',
  'grammar:check',
  'grammar:cancel',
  'grammar:recheck',
  'grammar:getStatus',
  'grammar:getLastResult',
  'grammar:setIssueIgnored',
  'llm:listModels',
  'local:getEngineStatus',
  'local:listModels',
  'local:inspectRepo',
  'local:download',
  'local:listDownloads',
  'local:cancelDownload',
  'local:remove',
  'shortcuts:reregister',
  'app:getCapabilities',
  'app:showSettings',
  'permissions:openMacSettingsPane',
  'permissions:checkMac',
  'permissions:resetMac',
  'update:getStatus',
  'update:check',
  'update:download',
  'update:getDownloadProgress',
  'update:restart',
]

let teardownFns: (() => void)[] = []

export const ipcController = {
  register(params: {
    getAskWindow?: () => BrowserWindow | null
    getGrammarWindow: () => BrowserWindow | null
    getWindow: () => BrowserWindow | null
    showSettings: () => void
  }): void {
    const sendToWindow = (win: BrowserWindow | null | undefined, channel: string, payload: unknown): void => {
      if (!win || win.isDestroyed()) {
        return
      }
      win.webContents.send(channel, payload)
    }
    const sendToSettingsWindow = (channel: string, payload: unknown): void => {
      sendToWindow(params.getWindow(), channel, payload)
    }

    ipcMain.handle('settings:get', () => {
      return settingsDalSingleton().get()
    })
    ipcMain.handle('settings:update', (_e, patch: Partial<Settings>) => {
      return settingsDalSingleton().update({ patch })
    })

    ipcMain.handle('ask:ask', () => {
      void askServiceSingleton().ask()

      return true
    })
    ipcMain.handle('ask:cancel', () => {
      askServiceSingleton().cancel()

      return true
    })
    ipcMain.handle('ask:regenerate', (_e, payload: unknown) => {
      askServiceSingleton().regenerate(
        new ValidationUtil().parse({ schema: askRegeneratePayloadSchema, value: payload }),
      )

      return true
    })
    ipcMain.handle('ask:getStatus', () => {
      return askServiceSingleton().getStatus()
    })
    ipcMain.handle('ask:getLastResult', () => {
      return askServiceSingleton().getLastResult()
    })

    ipcMain.handle('permissions:openMacSettingsPane', async (_e, payload: unknown) => {
      if (process.platform !== 'darwin') {
        return false
      }
      const pane = new ValidationUtil().parse({ schema: openMacSettingsPanePayloadSchema, value: payload })
      const paneUrls: Record<MacPermission, string> = {
        [MacPermission.ACCESSIBILITY]: constant().macPermissions.accessibilitySettingsUrl,
        [MacPermission.AUTOMATION]: constant().macPermissions.automationSettingsUrl,
      }
      await shell.openExternal(paneUrls[pane])

      return true
    })

    ipcMain.handle('permissions:checkMac', () => {
      return permissionServiceSingleton().checkMacPermissions()
    })
    ipcMain.handle('permissions:resetMac', () => {
      return permissionServiceSingleton().resetMacPermissions()
    })

    ipcMain.handle('grammar:check', () => {
      void grammarServiceSingleton().checkSelection()

      return true
    })
    ipcMain.handle('grammar:cancel', () => {
      grammarServiceSingleton().cancel()

      return true
    })
    ipcMain.handle('grammar:recheck', (_e, payload: unknown) => {
      grammarServiceSingleton().recheck(
        new ValidationUtil().parse({ schema: grammarRecheckPayloadSchema, value: payload }),
      )

      return true
    })
    ipcMain.handle('grammar:getStatus', () => {
      return grammarServiceSingleton().getStatus()
    })
    ipcMain.handle('grammar:getLastResult', () => {
      return grammarServiceSingleton().getLastResult()
    })
    ipcMain.handle('grammar:setIssueIgnored', (_e, payload: unknown) => {
      return grammarServiceSingleton().setIssueIgnored(
        new ValidationUtil().parse({ schema: grammarSetIssueIgnoredPayloadSchema, value: payload }),
      )
    })
    ipcMain.handle('llm:listModels', (_e, payload: unknown) => {
      return new LlmProviderService().listModels(
        new ValidationUtil().parse({ schema: listModelsPayloadSchema, value: payload }),
      )
    })
    ipcMain.handle('local:getEngineStatus', () => {
      return localEngineServiceSingleton().getStatus()
    })
    ipcMain.handle('local:listModels', () => {
      return localModelServiceSingleton().pruneAndListModels()
    })
    ipcMain.handle('local:inspectRepo', (_e, payload: unknown) => {
      return localModelServiceSingleton().inspectRepo(
        new ValidationUtil().parse({ schema: localInspectRepoPayloadSchema, value: payload }),
      )
    })
    ipcMain.handle('local:download', (_e, payload: unknown) => {
      return localModelServiceSingleton().download(
        new ValidationUtil().parse({ schema: localDownloadPayloadSchema, value: payload }),
      )
    })
    ipcMain.handle('local:listDownloads', () => {
      return localModelServiceSingleton().listDownloads()
    })
    ipcMain.handle('local:cancelDownload', (_e, payload: unknown) => {
      return localModelServiceSingleton().cancelDownload(
        new ValidationUtil().parse({ schema: localCancelDownloadPayloadSchema, value: payload }),
      )
    })
    ipcMain.handle('local:remove', (_e, payload: unknown) => {
      return localModelServiceSingleton().removeModel(
        new ValidationUtil().parse({ schema: localRemovePayloadSchema, value: payload }),
      )
    })

    ipcMain.handle('shortcuts:reregister', () => {
      shortcutsSingleton().registerAll()

      return true
    })
    ipcMain.handle('app:getCapabilities', (): AppCapabilities => {
      const platformUtil = new LocalPlatformUtil()

      return {
        isLocalLlmSupported: platformUtil.isSupported(),
        localLlmUnsupportedReason: platformUtil.unsupportedReason(),
      }
    })
    ipcMain.handle('app:showSettings', () => {
      params.showSettings()
    })

    ipcMain.handle('update:getStatus', () => {
      return updateServiceSingleton().getStatus()
    })
    ipcMain.handle('update:check', () => {
      return updateServiceSingleton().checkNow()
    })
    ipcMain.handle('update:download', () => {
      return updateServiceSingleton().downloadLatest()
    })
    ipcMain.handle('update:getDownloadProgress', () => {
      return updateServiceSingleton().getDownloadStatus()
    })
    ipcMain.handle('update:restart', () => {
      updateServiceSingleton().relaunchForUpdate()

      return true
    })

    const onGrammarStatus = (s: GrammarCheckStatusEvent): void => {
      sendToWindow(params.getGrammarWindow(), 'grammar:status', s)
    }
    grammarServiceSingleton().events.on('status', onGrammarStatus)

    const onAskStatus = (s: AskStatusEvent): void => {
      sendToWindow(params.getAskWindow?.(), 'ask:status', s)
    }
    askServiceSingleton().events.on('status', onAskStatus)

    const onLocalEngineStatus = (status: LocalEngineStatus): void => {
      sendToSettingsWindow('local:engineStatusChanged', status)
    }
    localEngineServiceSingleton().events.on('status', onLocalEngineStatus)

    const onLocalModelsChange = (models: LocalModel[]): void => {
      sendToSettingsWindow('local:modelsChanged', models)
    }
    localModelServiceSingleton().events.on('modelsChange', onLocalModelsChange)

    const onLocalDownloadChange = (progress: LocalModelDownloadProgress): void => {
      sendToSettingsWindow('local:downloadChanged', progress)
    }
    localModelServiceSingleton().events.on('downloadChange', onLocalDownloadChange)

    const unsubscribeSettingsChanged = settingsDalSingleton().onChange(() => {
      shortcutsSingleton().registerAll()
      traySingleton().refreshMenu()
      const settings = settingsDalSingleton().get()
      const windows = [params.getWindow(), params.getGrammarWindow(), params.getAskWindow?.()]
      windows.forEach((win) => {
        sendToWindow(win, 'settings:changed', settings)
      })
    })

    const onUpdateChanged = (status: UpdateStatus): void => {
      sendToSettingsWindow('update:changed', status)
    }
    const unsubscribeUpdateChanged = updateServiceSingleton().onChange(onUpdateChanged)

    const onUpdateDownloadChanged = (progress: UpdateDownloadProgress): void => {
      sendToSettingsWindow('update:downloadChanged', progress)
    }
    const unsubscribeUpdateDownloadChanged = updateServiceSingleton().onDownloadChange(onUpdateDownloadChanged)

    teardownFns = [
      () => {
        askServiceSingleton().events.off('status', onAskStatus)
      },
      () => {
        grammarServiceSingleton().events.off('status', onGrammarStatus)
      },
      () => {
        localEngineServiceSingleton().events.off('status', onLocalEngineStatus)
      },
      () => {
        localModelServiceSingleton().events.off('modelsChange', onLocalModelsChange)
      },
      () => {
        localModelServiceSingleton().events.off('downloadChange', onLocalDownloadChange)
      },
      unsubscribeSettingsChanged,
      unsubscribeUpdateChanged,
      unsubscribeUpdateDownloadChanged,
    ]
  },

  unregister(): void {
    handledChannels.forEach((channel) => {
      ipcMain.removeHandler(channel)
    })
    teardownFns.forEach((teardownFn) => {
      teardownFn()
    })
    teardownFns = []
  },
}

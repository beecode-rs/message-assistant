import { type BrowserWindow, ipcMain, shell } from 'electron'
import { z } from 'zod'

import { askServiceSingleton } from '#src/main/business/service/ask-service'
import { grammarServiceSingleton } from '#src/main/business/service/grammar-service'
import { LlmProviderService } from '#src/main/business/service/llm-provider-service'
import { macNativeEngineServiceSingleton } from '#src/main/business/service/mac-native-engine-service'
import { macNativeModelServiceSingleton } from '#src/main/business/service/mac-native-model-service'
import { permissionServiceSingleton } from '#src/main/business/service/permission-service'
import { updateServiceSingleton } from '#src/main/business/service/update-service'
import { settingsDalSingleton } from '#src/main/dal/settings-dal'
import { shortcutsSingleton } from '#src/main/lib/shortcuts'
import { traySingleton } from '#src/main/lib/tray'
import { constant } from '#src/main/util/constants'
import { MacNativePlatformUtil } from '#src/main/util/mac-native-platform-util'
import { ValidationUtil } from '#src/main/util/validation-util'
import {
  type AppCapabilities,
  type AskStatusEvent,
  AskTone,
  type GrammarCheckStatusEvent,
  type MacNativeEngineStatus,
  type MacNativeModel,
  type MacNativeModelDownloadProgress,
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

const macNativeCancelDownloadPayloadSchema = z.object({
  modelId: z.string().min(1),
})

const macNativeDownloadPayloadSchema = z.object({
  modelId: z.string().min(1),
  repoId: z.string().min(1),
  weightPath: z.string().min(1),
})

const macNativeInspectRepoPayloadSchema = z.object({
  input: z.string(),
})

const macNativeRemovePayloadSchema = z.object({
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
  'macNative:getEngineStatus',
  'macNative:listModels',
  'macNative:inspectRepo',
  'macNative:download',
  'macNative:cancelDownload',
  'macNative:remove',
  'shortcuts:reregister',
  'app:getCapabilities',
  'app:showSettings',
  'permissions:openMacSettingsPane',
  'permissions:checkMac',
  'permissions:resetMac',
  'update:getStatus',
  'update:check',
  'update:download',
  'update:restart',
]

let teardownFns: (() => void)[] = []

export const ipcController = {
  register(params: {
    getAskWindow?: () => BrowserWindow | null
    getGrammarWindow: () => BrowserWindow | null
    getWindow: () => BrowserWindow | null
  }): void {
    const send = (channel: string, ...args: unknown[]): void => {
      params.getWindow()?.webContents.send(channel, ...args)
    }
    const sendToEachWindow = (channel: string, payload: unknown): void => {
      const windows = [params.getWindow(), params.getGrammarWindow(), params.getAskWindow?.()]
      windows.forEach((win) => {
        win?.webContents.send(channel, payload)
      })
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
    ipcMain.handle('macNative:getEngineStatus', () => {
      return macNativeEngineServiceSingleton().getStatus()
    })
    ipcMain.handle('macNative:listModels', () => {
      return macNativeModelServiceSingleton().pruneAndListModels()
    })
    ipcMain.handle('macNative:inspectRepo', (_e, payload: unknown) => {
      return macNativeModelServiceSingleton().inspectRepo(
        new ValidationUtil().parse({ schema: macNativeInspectRepoPayloadSchema, value: payload }),
      )
    })
    ipcMain.handle('macNative:download', (_e, payload: unknown) => {
      return macNativeModelServiceSingleton().download(
        new ValidationUtil().parse({ schema: macNativeDownloadPayloadSchema, value: payload }),
      )
    })
    ipcMain.handle('macNative:cancelDownload', (_e, payload: unknown) => {
      return macNativeModelServiceSingleton().cancelDownload(
        new ValidationUtil().parse({ schema: macNativeCancelDownloadPayloadSchema, value: payload }),
      )
    })
    ipcMain.handle('macNative:remove', (_e, payload: unknown) => {
      return macNativeModelServiceSingleton().removeModel(
        new ValidationUtil().parse({ schema: macNativeRemovePayloadSchema, value: payload }),
      )
    })

    ipcMain.handle('shortcuts:reregister', () => {
      shortcutsSingleton().registerAll()

      return true
    })
    ipcMain.handle('app:getCapabilities', (): AppCapabilities => {
      const platformUtil = new MacNativePlatformUtil()

      return {
        isMacNativeLlmSupported: platformUtil.isSupported(),
        macNativeLlmUnsupportedReason: platformUtil.unsupportedReason(),
      }
    })
    ipcMain.handle('app:showSettings', () => {
      const win = params.getWindow()
      if (win) {
        win.show()
        win.focus()
      }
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
    ipcMain.handle('update:restart', () => {
      updateServiceSingleton().relaunchForUpdate()

      return true
    })

    const onGrammarStatus = (s: GrammarCheckStatusEvent): void => {
      sendToEachWindow('grammar:status', s)
    }
    grammarServiceSingleton().events.on('status', onGrammarStatus)

    const onAskStatus = (s: AskStatusEvent): void => {
      sendToEachWindow('ask:status', s)
    }
    askServiceSingleton().events.on('status', onAskStatus)

    const onMacNativeEngineStatus = (status: MacNativeEngineStatus): void => {
      sendToEachWindow('macNative:engineStatusChanged', status)
    }
    macNativeEngineServiceSingleton().events.on('status', onMacNativeEngineStatus)

    const onMacNativeModelsChange = (models: MacNativeModel[]): void => {
      sendToEachWindow('macNative:modelsChanged', models)
    }
    macNativeModelServiceSingleton().events.on('modelsChange', onMacNativeModelsChange)

    const onMacNativeDownloadChange = (progress: MacNativeModelDownloadProgress): void => {
      sendToEachWindow('macNative:downloadChanged', progress)
    }
    macNativeModelServiceSingleton().events.on('downloadChange', onMacNativeDownloadChange)

    const unsubscribeSettingsChanged = settingsDalSingleton().onChange(() => {
      shortcutsSingleton().registerAll()
      traySingleton().refreshMenu()
      sendToEachWindow('settings:changed', settingsDalSingleton().get())
    })

    const onUpdateChanged = (status: UpdateStatus): void => {
      send('update:changed', status)
    }
    const unsubscribeUpdateChanged = updateServiceSingleton().onChange(onUpdateChanged)

    const onUpdateDownloadChanged = (progress: UpdateDownloadProgress): void => {
      send('update:downloadChanged', progress)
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
        macNativeEngineServiceSingleton().events.off('status', onMacNativeEngineStatus)
      },
      () => {
        macNativeModelServiceSingleton().events.off('modelsChange', onMacNativeModelsChange)
      },
      () => {
        macNativeModelServiceSingleton().events.off('downloadChange', onMacNativeDownloadChange)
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

import { contextBridge, ipcRenderer } from 'electron'

import { channelSubscriber } from '#src/preload/_channel-subscriber'
import type { TtsApi } from '#src/shared/types'

const api: TtsApi = {
  askNow: () => {
    return ipcRenderer.invoke('ask:ask')
  },
  cancelAsk: () => {
    return ipcRenderer.invoke('ask:cancel')
  },
  cancelGrammar: () => {
    return ipcRenderer.invoke('grammar:cancel')
  },
  cancelMacNativeModelDownload: (params) => {
    return ipcRenderer.invoke('macNative:cancelDownload', params)
  },
  checkForUpdate: () => {
    return ipcRenderer.invoke('update:check')
  },
  checkMacPermissions: () => {
    return ipcRenderer.invoke('permissions:checkMac')
  },

  downloadMacNativeModel: (params) => {
    return ipcRenderer.invoke('macNative:download', params)
  },

  downloadUpdate: () => {
    return ipcRenderer.invoke('update:download')
  },
  getAppCapabilities: () => {
    return ipcRenderer.invoke('app:getCapabilities')
  },
  getAskLastResult: () => {
    return ipcRenderer.invoke('ask:getLastResult')
  },
  getAskStatus: () => {
    return ipcRenderer.invoke('ask:getStatus')
  },
  getGrammarLastResult: () => {
    return ipcRenderer.invoke('grammar:getLastResult')
  },
  getGrammarStatus: () => {
    return ipcRenderer.invoke('grammar:getStatus')
  },
  getMacNativeEngineStatus: () => {
    return ipcRenderer.invoke('macNative:getEngineStatus')
  },
  getSettings: () => {
    return ipcRenderer.invoke('settings:get')
  },
  getUpdateStatus: () => {
    return ipcRenderer.invoke('update:getStatus')
  },
  grammarCheck: () => {
    return ipcRenderer.invoke('grammar:check')
  },

  inspectMacNativeModelRepo: (params) => {
    return ipcRenderer.invoke('macNative:inspectRepo', params)
  },

  listMacNativeModels: () => {
    return ipcRenderer.invoke('macNative:listModels')
  },

  listModels: (params) => {
    return ipcRenderer.invoke('llm:listModels', params)
  },

  onAskStatus: channelSubscriber.createForChannel({ channel: 'ask:status' }),

  onDownloadChanged: channelSubscriber.createForChannel({ channel: 'update:downloadChanged' }),

  onGrammarStatus: channelSubscriber.createForChannel({ channel: 'grammar:status' }),

  onMacNativeEngineStatusChanged: channelSubscriber.createForChannel({ channel: 'macNative:engineStatusChanged' }),

  onMacNativeModelDownloadChanged: channelSubscriber.createForChannel({ channel: 'macNative:downloadChanged' }),

  onMacNativeModelsChanged: channelSubscriber.createForChannel({ channel: 'macNative:modelsChanged' }),

  onSettingsChanged: channelSubscriber.createForChannel({ channel: 'settings:changed' }),

  onUpdateChanged: channelSubscriber.createForChannel({ channel: 'update:changed' }),

  openMacSettingsPane: (pane) => {
    return ipcRenderer.invoke('permissions:openMacSettingsPane', pane)
  },
  recheckGrammar: (params) => {
    return ipcRenderer.invoke('grammar:recheck', params)
  },
  regenerateAsk: (params) => {
    return ipcRenderer.invoke('ask:regenerate', params)
  },
  removeMacNativeModel: (params) => {
    return ipcRenderer.invoke('macNative:remove', params)
  },
  reregisterShortcuts: () => {
    return ipcRenderer.invoke('shortcuts:reregister')
  },
  resetMacPermissions: () => {
    return ipcRenderer.invoke('permissions:resetMac')
  },
  restartUpdate: () => {
    return ipcRenderer.invoke('update:restart')
  },
  setGrammarIssueIgnored: (params) => {
    return ipcRenderer.invoke('grammar:setIssueIgnored', params)
  },
  showSettings: () => {
    return ipcRenderer.invoke('app:showSettings')
  },
  updateSettings: (patch) => {
    return ipcRenderer.invoke('settings:update', patch)
  },
}

contextBridge.exposeInMainWorld('api', api)

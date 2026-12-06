import { type IpcRendererEvent, ipcRenderer } from 'electron'

import {
  type AskStatusEvent,
  type GrammarCheckStatusEvent,
  type MacNativeEngineStatus,
  type MacNativeModel,
  type MacNativeModelDownloadProgress,
  type Settings,
  type UpdateDownloadProgress,
  type UpdateStatus,
} from '#src/shared/types'

export type ChannelPayloads = {
  'ask:status': AskStatusEvent
  'grammar:status': GrammarCheckStatusEvent
  'macNative:downloadChanged': MacNativeModelDownloadProgress
  'macNative:engineStatusChanged': MacNativeEngineStatus
  'macNative:modelsChanged': MacNativeModel[]
  'settings:changed': Settings
  'update:changed': UpdateStatus
  'update:downloadChanged': UpdateDownloadProgress
}

export const channelSubscriber = {
  createForChannel<Channel extends keyof ChannelPayloads>(params: { channel: Channel }) {
    return (cb: (payload: ChannelPayloads[Channel]) => void): (() => void) => {
      const listener = (_e: IpcRendererEvent, payload: ChannelPayloads[Channel]): void => {
        cb(payload)
      }
      ipcRenderer.on(params.channel, listener)

      return () => {
        ipcRenderer.removeListener(params.channel, listener)
      }
    }
  },
}

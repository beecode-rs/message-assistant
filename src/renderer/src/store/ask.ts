import { create } from 'zustand'

import { api } from '#src/renderer/src/api'
import { type AskResult, AskState, type AskStatus, type AskStatusEvent, type AskTone } from '#src/shared/types'

interface AskStore {
  status: AskStatus
  result: AskResult | null
  question: string | null
  askNow: () => Promise<void>
  cancel: () => Promise<void>
  init: () => void
  load: () => Promise<void>
  regenerate: (params: { intent: string; modelReference?: string; tone: AskTone }) => Promise<void>
  replaceStatus: (status: AskStatusEvent) => void
}

let hasReceivedStatusPush = false

let unsubscribeFromStatus: (() => void) | null = null

export const useAskStore = create<AskStore>((set, get) => ({
  askNow: async () => {
    set({ question: null })
    await api.askNow()
  },
  cancel: async () => {
    await api.cancelAsk()
  },
  init: () => {
    if (unsubscribeFromStatus !== null) {
      return
    }
    unsubscribeFromStatus = api.onAskStatus(get().replaceStatus)
    void get().load()
  },
  load: async () => {
    const [status, result] = await Promise.all([api.getAskStatus(), api.getAskLastResult()])
    if (hasReceivedStatusPush) {
      return
    }
    const loadedState: Pick<AskStore, 'result' | 'status'> = { result, status }
    if (status.state === AskState.CAPTURED) {
      set({ ...loadedState, question: status.question })

      return
    }
    set({ ...loadedState, question: result?.question ?? null })
  },
  question: null,
  regenerate: async (params) => {
    set({ status: { model: params.modelReference ?? get().result?.model ?? '', state: AskState.ANSWERING } })
    await api.regenerateAsk({ intent: params.intent, modelReference: params.modelReference, tone: params.tone })
  },
  replaceStatus: (status) => {
    hasReceivedStatusPush = true
    if (status.state === AskState.CANCELLED) {
      set({ status: status.restored })

      return
    }
    if (status.state === AskState.DONE) {
      set({ question: status.result.question, result: status.result, status })

      return
    }
    if (status.state === AskState.CAPTURED) {
      set({ question: status.question, result: null, status })

      return
    }

    set({ status })
  },
  result: null,
  status: { state: AskState.IDLE },
}))

// Supplements: no *.contract.yaml exists for this module on purpose.
// Covers: the AskStore question bookkeeping the popup's "Try again" relies on, and the model
// picked at run time reaching regenerate. A captured question is remembered (from the initial
// load and from a status push), a new ask clears it, and a failed generation keeps it so the
// retry regenerates the same question instead of re-capturing. This is a Vitest fallback
// because contract yaml cannot express it: the store imports `#src/renderer/src/api`, which
// reads `window.api` (absent outside Electron), so the module must be mocked with vi.mock.
// The module-level "a status push was received" flag persists across tests in this file, so the
// initial-load case runs first, before any push. Also covers the cancel push: the store goes back
// to the settled status the push carries while keeping its own `result` object, so edits made to
// the answer survive a cancelled generation.
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AskState, AskTone, type AskResult, type AskStatus } from '#src/shared/types'

const cancelAskMock = vi.fn()
const regenerateAskMock = vi.fn()

const pushListeners: ((payload: unknown) => void)[] = []

vi.mock('#src/renderer/src/api', () => ({
  api: {
    askNow: vi.fn((): Promise<boolean> => Promise.resolve(true)),
    cancelAsk: () => cancelAskMock(),
    getAskLastResult: vi.fn((): Promise<AskResult | null> => Promise.resolve(null)),
    getAskStatus: vi.fn((): Promise<AskStatus> =>
      Promise.resolve({ model: 'Local/llama3', question: 'Loaded question', state: AskState.CAPTURED }),
    ),
    onAskStatus:
      () =>
      (cb: (payload: unknown) => void): (() => void) => {
        pushListeners.push(cb)

        return () => {}
      },
    regenerateAsk: (params: unknown) => regenerateAskMock(params),
  },
}))

const { useAskStore } = await import('#src/renderer/src/store/ask')

describe('AskStore question bookkeeping', () => {
  beforeEach(() => {
    regenerateAskMock.mockReset()
    regenerateAskMock.mockReturnValue(Promise.resolve(true))
    pushListeners.length = 0
    useAskStore.setState({ question: null, result: null, status: { state: AskState.IDLE } })
  })

  it('restores a captured question on the initial load of the popup', async () => {
    await useAskStore.getState().load()

    expect(useAskStore.getState().question).toBe('Loaded question')
    expect(useAskStore.getState().status.state).toBe(AskState.CAPTURED)
  })

  it('remembers the captured question and keeps it through a failed generation', () => {
    const store = useAskStore.getState()
    store.replaceStatus({ model: 'Local/llama3', state: AskState.CAPTURING })
    store.replaceStatus({ model: 'Local/llama3', question: 'Pushed question', state: AskState.CAPTURED })

    expect(useAskStore.getState().question).toBe('Pushed question')

    store.replaceStatus({ model: 'Local/llama3', state: AskState.ANSWERING })
    store.replaceStatus({ error: 'boom', state: AskState.ERROR })

    expect(useAskStore.getState().question).toBe('Pushed question')
  })

  it('clears the question when a new ask starts, so a failed capture retries with a fresh one', async () => {
    const store = useAskStore.getState()
    store.replaceStatus({ model: 'Local/llama3', question: 'Pushed question', state: AskState.CAPTURED })
    await store.askNow()

    expect(useAskStore.getState().question).toBeNull()

    useAskStore.getState().replaceStatus({ error: 'No text found.', state: AskState.ERROR })

    expect(useAskStore.getState().question).toBeNull()
  })

  it('takes the question from the finished result', () => {
    const store = useAskStore.getState()
    store.replaceStatus({ model: 'Local/llama3', question: 'Pushed question', state: AskState.CAPTURED })
    store.replaceStatus({
      result: {
        answer: 'Answer.',
        generationDurationMs: 0,
        langCode: 'en',
        model: 'Local/llama3',
        question: 'Pushed question',
      },
      state: AskState.DONE,
    })

    expect(useAskStore.getState().question).toBe('Pushed question')
    expect(useAskStore.getState().result?.answer).toBe('Answer.')
  })
})

describe('AskStore.regenerate', () => {
  beforeEach(() => {
    regenerateAskMock.mockReset()
    regenerateAskMock.mockReturnValue(Promise.resolve(true))
    useAskStore.setState({ question: null, result: null, status: { state: AskState.IDLE } })
  })

  it('passes the model picked at run time to the main process and shows it while answering', async () => {
    await useAskStore.getState().regenerate({
      intent: 'reply politely',
      modelReference: 'Cloud/claude-sonnet-4-5',
      tone: AskTone.FRIENDLY,
    })

    expect(regenerateAskMock).toHaveBeenCalledWith({
      intent: 'reply politely',
      modelReference: 'Cloud/claude-sonnet-4-5',
      tone: AskTone.FRIENDLY,
    })
    expect(useAskStore.getState().status).toEqual({
      model: 'Cloud/claude-sonnet-4-5',
      state: AskState.ANSWERING,
    })
  })

  it('falls back to the model of the last result while answering when none is picked', async () => {
    useAskStore.setState({
      result: {
        answer: 'Answer.',
        generationDurationMs: 0,
        langCode: 'en',
        model: 'Local/llama3',
        question: 'Question?',
      },
      status: { state: AskState.IDLE },
    })

    await useAskStore.getState().regenerate({ intent: '', tone: AskTone.PROFESSIONAL })

    expect(regenerateAskMock).toHaveBeenCalledWith({
      intent: '',
      modelReference: undefined,
      tone: AskTone.PROFESSIONAL,
    })
    expect(useAskStore.getState().status).toEqual({ model: 'Local/llama3', state: AskState.ANSWERING })
  })
})

describe('AskStore.cancel', () => {
  const answer: AskResult = {
    answer: 'Answer.',
    generationDurationMs: 0,
    langCode: 'en',
    model: 'Local/llama3',
    question: 'Question?',
  }

  beforeEach(() => {
    cancelAskMock.mockReset()
    useAskStore.setState({
      question: 'Question?',
      result: answer,
      status: { model: 'Local/llama3', state: AskState.ANSWERING },
    })
  })

  it('asks the main process to cancel the answer in flight', async () => {
    await useAskStore.getState().cancel()

    expect(cancelAskMock).toHaveBeenCalledTimes(1)
    expect(useAskStore.getState().status).toEqual({ model: 'Local/llama3', state: AskState.ANSWERING })
  })

  it('goes back to the previous answer of a cancelled generation and keeps the same result object', () => {
    useAskStore.getState().replaceStatus({
      restored: { result: structuredClone(answer), state: AskState.DONE },
      state: AskState.CANCELLED,
    })

    const state = useAskStore.getState()
    expect(state.status).toEqual({ result: answer, state: AskState.DONE })
    expect(state.result).toBe(answer)
    expect(state.question).toBe('Question?')
  })

  it('goes back to the captured question when a cancelled answer had nothing to return to', () => {
    useAskStore.getState().replaceStatus({
      restored: { model: 'Local/llama3', question: 'Question?', state: AskState.CAPTURED },
      state: AskState.CANCELLED,
    })

    expect(useAskStore.getState().status).toEqual({
      model: 'Local/llama3',
      question: 'Question?',
      state: AskState.CAPTURED,
    })
  })
})

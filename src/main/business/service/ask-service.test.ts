// Supplements: no ask-service.contract.yaml exists on purpose (same reasoning as
// grammar-service.test.ts): AskService transitively imports `electron` and drives capture
// through `new Selection()`, which contract yaml cannot intercept. Covered here: the
// capture without a default model (the model is chosen when generating), the clipboard fallback
// when nothing is selected, the both-empty friendly error, the capture-only ask flow (question
// populated, no provider call, last result cleared), the question cap, and under regenerate:
// answering the captured question (trimmed answer, model recorded as the app-wide
// provider/model name, CAPTURING -> CAPTURED -> ANSWERING -> DONE sequence, default system
// prompt), the model requested at run time instead of the default, the prompt override, the
// configured response timeout passed to the provider, the intent line, the tone fragment (with
// and without a prompt override), the no-question and no-model guards, and provider failure
// surfacing as ERROR. Cancelling is a race between an abort and a late response, which contract
// yaml cannot order, so it is exercised here as well, with the provider request held open until
// its signal aborts. How long the model took is read off the system clock, which contract yaml
// cannot move, so the recorded generation time is measured here against a faked clock.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_ASK_PROMPT } from '#src/shared/ask/prompt-default'
import {
  type AskCancelledStatus,
  type AskResult,
  AskState,
  type AskStatus,
  type AskStatusEvent,
  AskTone,
  type Settings,
} from '#src/shared/types'

const mocks = vi.hoisted(() => {
  return {
    clipboardReadText: vi.fn((): string => ''),
    complete: vi.fn((_params: { signal: AbortSignal }): Promise<string> => Promise.resolve('')),
    grab: vi.fn((): Promise<string> => Promise.resolve('')),
    resolveModel: vi.fn(),
    settings: {
      askLlmModel: 'Local/ask-model',
      askPrompt: '',
      askResponseTimeoutMs: 45000,
    } as Partial<Settings> as Settings,
  }
})

vi.mock('electron', () => ({
  app: {
    getAppPath: vi.fn((): string => '/tmp/message-assistant-test'),
    getPath: vi.fn((): string => '/tmp/message-assistant-test'),
    isPackaged: false,
  },
  clipboard: {
    readText: (): string => mocks.clipboardReadText(),
  },
  systemPreferences: {},
}))

vi.mock('#src/main/lib/selection', () => ({
  Selection: class {
    grab(): Promise<string> {
      return mocks.grab()
    }
  },
}))

vi.mock('#src/main/dal/settings-dal', () => ({
  settingsDalSingleton: (): { get: () => Settings } => ({
    get: (): Settings => mocks.settings,
  }),
}))

vi.mock('#src/main/business/service/llm-provider-service', () => ({
  LlmProviderService: class {
    resolveModel(params: { modelReference: string }): {
      adapter: { complete: typeof mocks.complete }
      modelId: string
    } {
      mocks.resolveModel({ modelReference: params.modelReference })

      return { adapter: { complete: mocks.complete }, modelId: params.modelReference }
    }
  },
}))

const { AskService } = await import('#src/main/business/service/ask-service')

type AskServiceInstance = InstanceType<typeof AskService>

const waitForStatus = (service: AskServiceInstance, states: AskState[]): Promise<AskStatus> => {
  return new Promise((resolve) => {
    const listener = (status: AskStatus): void => {
      if (states.includes(status.state)) {
        service.events.off('status', listener)
        resolve(status)
      }
    }
    service.events.on('status', listener)
  })
}

const requireDone = (status: AskStatus): Extract<AskStatus, { state: AskState.DONE }> => {
  if (status.state !== AskState.DONE) {
    throw new Error(`expected DONE, got ${status.state}`)
  }

  return status
}

const requireCaptured = (status: AskStatus): Extract<AskStatus, { state: AskState.CAPTURED }> => {
  if (status.state !== AskState.CAPTURED) {
    throw new Error(`expected CAPTURED, got ${status.state}`)
  }

  return status
}

describe('AskService.ask', () => {
  beforeEach(() => {
    mocks.clipboardReadText.mockReturnValue('')
    mocks.complete.mockResolvedValue('Default answer.')
    mocks.grab.mockResolvedValue('')
    mocks.resolveModel.mockClear()
    mocks.settings.askLlmModel = 'Local/ask-model'
    mocks.settings.askPrompt = ''
    mocks.settings.askResponseTimeoutMs = 45000
  })

  it('captures the question even when no default model is selected, so a model can be picked when asking', async () => {
    mocks.settings.askLlmModel = ''
    mocks.grab.mockResolvedValue('Question?')
    const service = new AskService()
    const seen: AskStatus[] = []
    service.events.on('status', (s) => {
      seen.push(s)
    })
    const settled = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()

    expect(seen.map((s) => s.state)).toEqual([AskState.CAPTURING, AskState.CAPTURED])
    expect(requireCaptured(await settled)).toEqual({ model: '', question: 'Question?', state: AskState.CAPTURED })
    expect(mocks.complete).not.toHaveBeenCalled()
  })

  it('emits an error status when both the selection and the clipboard are empty', async () => {
    mocks.grab.mockResolvedValue('')
    mocks.clipboardReadText.mockReturnValue('')
    const service = new AskService()
    const settled = waitForStatus(service, [AskState.ERROR])
    await service.ask()

    expect(await settled).toEqual({
      error: 'No text found. Select or copy the text you want an answer for, then press the ask shortcut.',
      state: AskState.ERROR,
    })
  })

  it('falls back to the clipboard (trimmed) when the selection grab returns an empty string', async () => {
    mocks.grab.mockResolvedValue('')
    mocks.clipboardReadText.mockReturnValue('  copied question  ')
    const service = new AskService()
    const settled = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    const status = requireCaptured(await settled)

    expect(status.question).toBe('copied question')
    expect(service.getLastResult()).toBeNull()
  })

  it('captures the question without generating an answer', async () => {
    mocks.grab.mockResolvedValue('What is the capital of France?')
    const service = new AskService()
    const seen: AskStatus[] = []
    service.events.on('status', (s) => {
      seen.push(s)
    })
    const settled = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    const status = requireCaptured(await settled)

    expect(seen.map((s) => s.state)).toEqual([AskState.CAPTURING, AskState.CAPTURED])
    expect(status).toEqual({
      model: 'Local/ask-model',
      question: 'What is the capital of France?',
      state: AskState.CAPTURED,
    })
    expect(mocks.complete).not.toHaveBeenCalled()
    expect(service.getLastResult()).toBeNull()
  })

  it('caps the captured question at the configured maximum of 12000 characters', async () => {
    mocks.grab.mockResolvedValue(`${'word '.repeat(2600)}`)
    const service = new AskService()
    const settled = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    const status = requireCaptured(await settled)
    const capped = 'word '.repeat(2600).slice(0, 12000)

    expect(status.question).toBe(capped)
    expect(mocks.complete).not.toHaveBeenCalled()
  })
})

describe('AskService.regenerate', () => {
  beforeEach(() => {
    mocks.clipboardReadText.mockReturnValue('')
    mocks.complete.mockResolvedValue('Default answer.')
    mocks.grab.mockResolvedValue('')
    mocks.resolveModel.mockClear()
    mocks.settings.askLlmModel = 'Local/ask-model'
    mocks.settings.askPrompt = ''
    mocks.settings.askResponseTimeoutMs = 45000
  })

  it('answers the captured question with a trimmed answer, the model recorded, and the default system prompt', async () => {
    mocks.grab.mockResolvedValue('What is the capital of France?')
    mocks.complete.mockResolvedValue('\n  Paris. It has been the capital for centuries.  \n')
    const service = new AskService()
    const seen: AskStatus[] = []
    service.events.on('status', (s) => {
      seen.push(s)
    })
    const captured = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await captured
    mocks.complete.mockClear()

    const settled = waitForStatus(service, [AskState.DONE])
    service.regenerate({ intent: '' })
    const status = requireDone(await settled)

    expect(status.result).toEqual({
      answer: 'Paris. It has been the capital for centuries.',
      generationDurationMs: expect.any(Number),
      langCode: 'en',
      model: 'Local/ask-model',
      question: 'What is the capital of France?',
    })
    expect(seen.map((s) => s.state)).toEqual([AskState.CAPTURING, AskState.CAPTURED, AskState.ANSWERING, AskState.DONE])
    expect(seen[2]).toEqual({ model: 'Local/ask-model', state: AskState.ANSWERING })
    expect(mocks.resolveModel).toHaveBeenCalledWith({ modelReference: 'Local/ask-model' })
    expect(mocks.complete).toHaveBeenCalledWith({
      model: 'Local/ask-model',
      signal: expect.any(AbortSignal),
      system: DEFAULT_ASK_PROMPT,
      timeoutMs: 45000,
      user: 'What is the capital of France?',
    })
  })

  it('answers with the model requested at run time instead of the default, without changing the default', async () => {
    mocks.grab.mockResolvedValue('Question?')
    mocks.complete.mockResolvedValue('Answer from the cloud.')
    const service = new AskService()
    const seen: AskStatus[] = []
    service.events.on('status', (s) => {
      seen.push(s)
    })
    const captured = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await captured

    const settled = waitForStatus(service, [AskState.DONE])
    service.regenerate({ intent: '', modelReference: 'Cloud/claude-sonnet-4-5' })
    const status = requireDone(await settled)

    expect(mocks.resolveModel).toHaveBeenCalledWith({ modelReference: 'Cloud/claude-sonnet-4-5' })
    expect(status.result.model).toBe('Cloud/claude-sonnet-4-5')
    expect(seen[2]).toEqual({ model: 'Cloud/claude-sonnet-4-5', state: AskState.ANSWERING })
    expect(mocks.settings.askLlmModel).toBe('Local/ask-model')
  })

  it('emits an error status when neither a default nor a requested model is selected', async () => {
    mocks.grab.mockResolvedValue('Question?')
    mocks.settings.askLlmModel = ''
    const service = new AskService()
    const captured = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await captured

    const settled = waitForStatus(service, [AskState.ERROR])
    service.regenerate({ intent: '' })

    expect(await settled).toEqual({
      error: 'No LLM model selected. Choose a model in this window, or set a default in Settings → General → Ask.',
      state: AskState.ERROR,
    })
    expect(mocks.resolveModel).not.toHaveBeenCalled()
  })

  it('uses the askPrompt setting as the system prompt when set', async () => {
    mocks.grab.mockResolvedValue('Question?')
    mocks.settings.askPrompt = 'Answer in one word.'
    const service = new AskService()
    const captured = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await captured
    mocks.complete.mockClear()

    const settled = waitForStatus(service, [AskState.DONE])
    service.regenerate({ intent: '' })
    await settled

    expect(mocks.complete).toHaveBeenCalledWith(expect.objectContaining({ system: 'Answer in one word.' }))
  })

  it('passes the configured ask response timeout to the provider', async () => {
    mocks.grab.mockResolvedValue('Question?')
    mocks.settings.askResponseTimeoutMs = 120000
    const service = new AskService()
    const captured = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await captured
    mocks.complete.mockClear()

    const settled = waitForStatus(service, [AskState.DONE])
    service.regenerate({ intent: '' })
    await settled

    expect(mocks.complete).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 120000 }))
  })

  it('emits an ERROR status when the provider fails', async () => {
    mocks.grab.mockResolvedValue('Question?')
    mocks.complete.mockRejectedValue(new Error('boom'))
    const service = new AskService()
    const captured = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await captured

    const settled = waitForStatus(service, [AskState.ERROR])
    service.regenerate({ intent: '' })

    expect(await settled).toEqual({ error: 'boom', state: AskState.ERROR })
  })

  it('appends the intent as a second Instructions line and keeps the stored question', async () => {
    mocks.grab.mockResolvedValue('Draft a reply to this email.')
    const service = new AskService()
    const first = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await first
    mocks.complete.mockClear()

    const second = waitForStatus(service, [AskState.DONE])
    service.regenerate({ intent: 'reply politely' })
    const status = requireDone(await second)

    expect(mocks.complete).toHaveBeenCalledWith({
      model: 'Local/ask-model',
      signal: expect.any(AbortSignal),
      system: DEFAULT_ASK_PROMPT,
      timeoutMs: 45000,
      user: 'Draft a reply to this email.\nInstructions: reply politely',
    })
    expect(status.result.question).toBe('Draft a reply to this email.')
    expect(service.getLastResult()?.question).toBe('Draft a reply to this email.')
  })

  it('appends the selected tone fragment to the default system prompt', async () => {
    mocks.grab.mockResolvedValue('Draft a reply to this email.')
    const service = new AskService()
    const first = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await first
    mocks.complete.mockClear()

    const second = waitForStatus(service, [AskState.DONE])
    service.regenerate({ intent: '', tone: AskTone.FRIENDLY })
    await second

    expect(mocks.complete).toHaveBeenCalledWith({
      model: 'Local/ask-model',
      signal: expect.any(AbortSignal),
      system: `${DEFAULT_ASK_PROMPT}\n\nWrite the reply in a friendly, warm tone.`,
      timeoutMs: 45000,
      user: 'Draft a reply to this email.',
    })
  })

  it('appends the tone fragment after a custom askPrompt override', async () => {
    mocks.grab.mockResolvedValue('Draft a reply to this email.')
    mocks.settings.askPrompt = 'Answer in one word.'
    const service = new AskService()
    const first = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await first
    mocks.complete.mockClear()

    const second = waitForStatus(service, [AskState.DONE])
    service.regenerate({ intent: '', tone: AskTone.DIRECT })
    await second

    expect(mocks.complete).toHaveBeenCalledWith({
      model: 'Local/ask-model',
      signal: expect.any(AbortSignal),
      system: 'Answer in one word.\n\nWrite the reply in a direct, concise, to-the-point tone.',
      timeoutMs: 45000,
      user: 'Draft a reply to this email.',
    })
  })

  it('regenerates without an Instructions line when the intent is empty', async () => {
    mocks.grab.mockResolvedValue('Question?')
    const service = new AskService()
    const first = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await first
    mocks.complete.mockClear()

    const second = waitForStatus(service, [AskState.DONE])
    service.regenerate({ intent: '' })
    await second

    expect(mocks.complete).toHaveBeenCalledWith(expect.objectContaining({ user: 'Question?' }))
  })

  it('emits an error status when there is no stored question', () => {
    const service = new AskService()
    service.regenerate({ intent: '' })

    expect(service.getStatus()).toEqual({
      error: 'Nothing to ask yet. Press the ask shortcut with text selected or copied first.',
      state: AskState.ERROR,
    })
  })
})

const ANSWER_STARTED_AT = new Date('2026-12-06T12:00:00Z')

const answerAfter = (params: { byMs: number }): void => {
  mocks.complete.mockImplementation(async () => {
    vi.advanceTimersByTime(params.byMs)

    return 'Answer.'
  })
}

describe('AskService generation time', () => {
  beforeEach(() => {
    mocks.clipboardReadText.mockReturnValue('')
    mocks.complete.mockResolvedValue('Default answer.')
    mocks.grab.mockResolvedValue('Question?')
    mocks.resolveModel.mockClear()
    mocks.settings.askLlmModel = 'Local/ask-model'
    mocks.settings.askPrompt = ''
    mocks.settings.askResponseTimeoutMs = 45000
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(ANSWER_STARTED_AT)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('records how long the model took to answer', async () => {
    answerAfter({ byMs: 2500 })
    const service = new AskService()
    const captured = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await captured

    const settled = waitForStatus(service, [AskState.DONE])
    service.regenerate({ intent: '' })

    expect(requireDone(await settled).result.generationDurationMs).toBe(2500)
  })

  it('does not count the time spent capturing the question', async () => {
    mocks.grab.mockImplementation(async () => {
      vi.advanceTimersByTime(8000)

      return 'Question?'
    })
    answerAfter({ byMs: 2500 })
    const service = new AskService()
    const captured = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await captured

    const settled = waitForStatus(service, [AskState.DONE])
    service.regenerate({ intent: '' })

    expect(requireDone(await settled).result.generationDurationMs).toBe(2500)
  })

  it('measures again for every answer instead of adding the times up', async () => {
    answerAfter({ byMs: 2500 })
    const service = new AskService()
    const captured = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await captured
    const first = waitForStatus(service, [AskState.DONE])
    service.regenerate({ intent: '' })
    requireDone(await first)
    answerAfter({ byMs: 900 })

    const second = waitForStatus(service, [AskState.DONE])
    service.regenerate({ intent: 'keep it short' })

    expect(requireDone(await second).result.generationDurationMs).toBe(900)
  })
})

const holdProviderRequestUntilAborted = (): { signal: AbortSignal | undefined } => {
  const held: { signal: AbortSignal | undefined } = { signal: undefined }
  mocks.complete.mockImplementation((params: { signal: AbortSignal }): Promise<string> => {
    held.signal = params.signal

    return new Promise<string>((_resolve, reject) => {
      params.signal.addEventListener('abort', () => {
        reject(params.signal.reason)
      })
    })
  })

  return held
}

const waitForCancelled = (service: AskServiceInstance): Promise<AskCancelledStatus> => {
  return new Promise((resolve) => {
    const listener = (status: AskStatusEvent): void => {
      if (status.state === AskState.CANCELLED) {
        service.events.off('status', listener)
        resolve(status)
      }
    }
    service.events.on('status', listener)
  })
}

const settleAsyncWork = (): Promise<void> => {
  return new Promise<void>((resolve) => {
    setImmediate(resolve)
  })
}

const collectStatuses = (service: AskServiceInstance): AskStatusEvent[] => {
  const seen: AskStatusEvent[] = []
  service.events.on('status', (s) => {
    seen.push(s)
  })

  return seen
}

describe('AskService.cancel', () => {
  beforeEach(() => {
    mocks.clipboardReadText.mockReturnValue('')
    mocks.complete.mockResolvedValue('Default answer.')
    mocks.grab.mockResolvedValue('Question?')
    mocks.resolveModel.mockClear()
    mocks.settings.askLlmModel = 'Local/ask-model'
  })

  it('aborts the request of the answer in flight and returns to the captured question', async () => {
    const held = holdProviderRequestUntilAborted()
    const service = new AskService()
    const seen = collectStatuses(service)
    const captured = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await captured
    const answering = waitForStatus(service, [AskState.ANSWERING])
    service.regenerate({ intent: '' })
    await answering

    const cancelled = waitForCancelled(service)
    service.cancel()

    expect(held.signal?.aborted).toBe(true)
    expect(await cancelled).toEqual({
      restored: { model: 'Local/ask-model', question: 'Question?', state: AskState.CAPTURED },
      state: AskState.CANCELLED,
    })
    await settleAsyncWork()
    expect(seen.map((s) => s.state)).toEqual([
      AskState.CAPTURING,
      AskState.CAPTURED,
      AskState.ANSWERING,
      AskState.CANCELLED,
    ])
    expect(service.getStatus()).toEqual({ model: 'Local/ask-model', question: 'Question?', state: AskState.CAPTURED })
    expect(service.getLastResult()).toBeNull()
  })

  it('returns to the previous answer when a regeneration is cancelled', async () => {
    const service = new AskService()
    const captured = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await captured
    const firstAnswer = waitForStatus(service, [AskState.DONE])
    service.regenerate({ intent: '' })
    const firstResult = requireDone(await firstAnswer).result
    const held = holdProviderRequestUntilAborted()

    const answering = waitForStatus(service, [AskState.ANSWERING])
    service.regenerate({ intent: '' })
    await answering
    const cancelled = waitForCancelled(service)
    service.cancel()

    expect(held.signal?.aborted).toBe(true)
    expect(await cancelled).toEqual({
      restored: { result: firstResult, state: AskState.DONE },
      state: AskState.CANCELLED,
    })
    expect(service.getLastResult()).toBe(firstResult)
  })

  it('aborts the request of the run that a new answer replaces', async () => {
    const replaced = holdProviderRequestUntilAborted()
    const service = new AskService()
    const captured = waitForStatus(service, [AskState.CAPTURED])
    await service.ask()
    await captured
    const firstAnswer = waitForStatus(service, [AskState.ANSWERING])
    service.regenerate({ intent: '' })
    await firstAnswer
    const replacement = holdProviderRequestUntilAborted()

    const secondAnswer = waitForStatus(service, [AskState.ANSWERING])
    service.regenerate({ intent: 'keep it short' })
    await secondAnswer

    expect(replaced.signal?.aborted).toBe(true)
    expect(replacement.signal?.aborted).toBe(false)
    expect(replacement.signal).not.toBe(replaced.signal)
  })

  it('does not keep the captured text when cancelled while the clipboard is being read', async () => {
    mocks.grab.mockResolvedValue('')
    const service = new AskService()
    const seen = collectStatuses(service)
    mocks.clipboardReadText.mockImplementation(() => {
      service.cancel()

      return 'Copied question'
    })

    await service.ask()
    service.regenerate({ intent: '' })

    expect(seen.map((s) => s.state)).toEqual([AskState.CAPTURING, AskState.CANCELLED, AskState.ERROR])
    expect(seen.at(-1)).toEqual({
      error: 'Nothing to ask yet. Press the ask shortcut with text selected or copied first.',
      state: AskState.ERROR,
    })
  })
})

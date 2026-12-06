// Supplements: no grammar-service.contract.yaml exists on purpose.
// Covers: GrammarService location-based issue mapping - initial span location per issue, the
// Ignore/Undo swap at the stored location, recalculation (shifting) of other issues' locations
// after an app-driven swap, and marking an issue unrevertable when its span no longer matches
// (stale mapping). This is a Vitest fallback because contract yaml cannot express it:
// grammar-service transitively imports `electron` (`#src/main/util/constants` reads `app` during
// module evaluation, `#src/main/lib/selection` imports clipboard/systemPreferences), and contract
// mocks intercept unit calls, not module-load property reads on an npm package. `vi.mock('electron')`
// is hoisted above the imports by Vitest, keeping this test Node-runnable. Protected members are
// exposed through a test subclass; setIssueIgnored itself is exercised through the public API with
// `_lastResult` seeded directly. The check entry points are exercised through the public API with
// the selection grab, the settings DAL and the LLM provider service mocked. Cancelling is a race
// between an abort and a late response, which contract yaml cannot order, so it is exercised here
// as well, with the provider request held open until its signal aborts. How long the model took
// is read off the system clock, which contract yaml cannot move, so the recorded generation time
// is measured here against a faked clock.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  type GrammarCheckCancelledStatus,
  type GrammarCheckResult,
  GrammarCheckState,
  type GrammarCheckStatus,
  type GrammarCheckStatusEvent,
  type GrammarIssue,
  type Settings,
} from '#src/shared/types'

const mocks = vi.hoisted(() => {
  return {
    complete: vi.fn((_params: { signal: AbortSignal }): Promise<string> => Promise.resolve('')),
    grab: vi.fn((): Promise<string> => Promise.resolve('')),
    resolveModel: vi.fn(),
    settings: {
      grammarLlmModel: 'Local/llama3',
      grammarPromptEn: '',
      grammarPromptSr: '',
      grammarResponseTimeoutMs: 45000,
      shouldFixSerbianDiacritics: true,
    } as Partial<Settings> as Settings,
  }
})

vi.mock('electron', () => ({
  app: {
    getAppPath: vi.fn((): string => '/tmp/message-assistant-test'),
    getPath: vi.fn((): string => '/tmp/message-assistant-test'),
    isPackaged: false,
  },
  clipboard: {},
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

const { GrammarService } = await import('#src/main/business/service/grammar-service')

type GrammarServiceInstance = InstanceType<typeof GrammarService>

class TestGrammarService extends GrammarService {
  locateIssuesForTest(params: { correctedText: string; inputText: string; issues: GrammarIssue[] }): GrammarIssue[] {
    return this._locateIssues(params)
  }

  sortIssuesByLocationForTest(params: { issues: GrammarIssue[] }): GrammarIssue[] {
    return this._sortIssuesByLocation(params)
  }

  seedLastResultForTest(result: GrammarCheckResult | null): void {
    this._lastResult = result
  }
}

const issue = (overrides: Partial<GrammarIssue> & { original: string; suggestion: string }): GrammarIssue => {
  return { explanation: '', isIgnored: false, location: null, ...overrides }
}

const resultWith = (correctedText: string, issues: GrammarIssue[]): GrammarCheckResult => {
  return { correctedText, generationDurationMs: 0, issues, langCode: 'en', model: 'Cloud/test-model' }
}

const noIssuesResponse = JSON.stringify({ correctedText: 'Hello.', issues: [], langCode: 'en' })

const waitForStatus = (service: GrammarServiceInstance, states: GrammarCheckState[]): Promise<GrammarCheckStatus> => {
  return new Promise((resolve) => {
    const listener = (status: GrammarCheckStatus): void => {
      if (states.includes(status.state)) {
        service.events.off('status', listener)
        resolve(status)
      }
    }
    service.events.on('status', listener)
  })
}

const requireDone = (status: GrammarCheckStatus): Extract<GrammarCheckStatus, { state: GrammarCheckState.DONE }> => {
  if (status.state !== GrammarCheckState.DONE) {
    throw new Error(`expected DONE, got ${status.state}`)
  }

  return status
}

describe('GrammarService._locateIssues', () => {
  it('assigns each issue the first free occurrence of its suggestion in document order', () => {
    const located = new TestGrammarService().locateIssuesForTest({
      correctedText: 'The cat sat on the mat.',
      inputText: 'Teh cat sat on teh mat.',
      issues: [issue({ original: 'Teh', suggestion: 'The' }), issue({ original: 'teh', suggestion: 'the' })],
    })

    expect(located[0]?.location).toBe(0)
    expect(located[1]?.location).toBe(15)
  })

  it('gives repeated suggestions distinct occurrences instead of the same first match', () => {
    const located = new TestGrammarService().locateIssuesForTest({
      correctedText: 'the the the',
      inputText: 'teh teh teh',
      issues: [issue({ original: 'teh', suggestion: 'the' }), issue({ original: 'teh', suggestion: 'the' })],
    })

    expect(located[0]?.location).toBe(0)
    expect(located[1]?.location).toBe(4)
  })

  it('leaves location null when the suggestion is missing from the corrected text', () => {
    const located = new TestGrammarService().locateIssuesForTest({
      correctedText: 'Nothing to see here.',
      inputText: 'Nothing to see here.',
      issues: [issue({ original: 'recieve', suggestion: 'receive' })],
    })

    expect(located[0]?.location).toBeNull()
  })

  it('skips occurrences that overlap an already assigned span', () => {
    const located = new TestGrammarService().locateIssuesForTest({
      correctedText: 'abc',
      inputText: 'xbc',
      issues: [issue({ original: 'x', suggestion: 'bc' }), issue({ original: 'y', suggestion: 'abc' })],
    })

    expect(located[0]?.location).toBe(1)
    expect(located[1]?.location).toBeNull()
  })

  it('anchors a punctuation issue to the sentence the LLM actually fixed, not the first matching char', () => {
    const inputText = 'A ovo je na srpskom, da vidimo. Da li stvno može i srpski da ispravi.'
    const correctedText = 'A ovo je na srpskom, da vidimo. Da li stvarno može i srpski da ispravi?'
    const located = new TestGrammarService().locateIssuesForTest({
      correctedText,
      inputText,
      issues: [issue({ original: 'stvno', suggestion: 'stvarno' }), issue({ original: '.', suggestion: '?' })],
    })

    // the input has two dots (index 30 and 68); the LLM fixed only the second one
    expect(located[0]?.location).toBe(38)
    expect(located[1]?.location).toBe(70)
  })
})

describe('GrammarService._sortIssuesByLocation', () => {
  it('orders issues by their position in the text regardless of the LLM order', () => {
    const sorted = new TestGrammarService().sortIssuesByLocationForTest({
      issues: [
        issue({ location: 15, original: 'teh', suggestion: 'the' }),
        issue({ location: 0, original: 'Teh', suggestion: 'The' }),
        issue({ location: 7, original: 'cta', suggestion: 'cat' }),
      ],
    })

    expect(
      sorted.map((current) => {
        return current.location
      }),
    ).toEqual([0, 7, 15])
  })

  it('keeps unlocatable issues at the end in their original relative order', () => {
    const sorted = new TestGrammarService().sortIssuesByLocationForTest({
      issues: [
        issue({ location: null, original: 'first-null', suggestion: 'x' }),
        issue({ location: 5, original: 'teh', suggestion: 'the' }),
        issue({ location: null, original: 'second-null', suggestion: 'y' }),
        issue({ location: 0, original: 'Teh', suggestion: 'The' }),
      ],
    })

    expect(
      sorted.map((current) => {
        return current.original
      }),
    ).toEqual(['Teh', 'teh', 'first-null', 'second-null'])
  })
})

describe('GrammarService.setIssueIgnored', () => {
  it('swaps the span at the stored location and shifts later issue locations by the length delta', () => {
    const service = new TestGrammarService()
    service.seedLastResultForTest(
      resultWith('The cat sat on the mat.', [
        issue({ location: 0, original: 'Teh big', suggestion: 'The' }),
        issue({ location: 15, original: 'teh', suggestion: 'the' }),
      ]),
    )

    const updated = service.setIssueIgnored({ isIgnored: true, issueIndex: 0 })

    expect(updated?.correctedText).toBe('Teh big cat sat on the mat.')
    expect(updated?.issues[0]).toMatchObject({ isIgnored: true, location: 0 })
    expect(updated?.issues[1]?.location).toBe(19)
    expect(service.getLastResult()).toBe(updated)
  })

  it('shifts earlier issue locations on undo and restores the corrected text', () => {
    const service = new TestGrammarService()
    service.seedLastResultForTest(
      resultWith('Teh big cat sat on the mat.', [
        issue({ isIgnored: true, location: 0, original: 'Teh big', suggestion: 'The' }),
        issue({ location: 19, original: 'teh', suggestion: 'the' }),
      ]),
    )

    const updated = service.setIssueIgnored({ isIgnored: false, issueIndex: 0 })

    expect(updated?.correctedText).toBe('The cat sat on the mat.')
    expect(updated?.issues[0]).toMatchObject({ isIgnored: false, location: 0 })
    expect(updated?.issues[1]?.location).toBe(15)
  })

  it('keeps locations of issues before the swapped span untouched', () => {
    const service = new TestGrammarService()
    service.seedLastResultForTest(
      resultWith('The cat sat upon the mat.', [
        issue({ location: 0, original: 'Teh', suggestion: 'The' }),
        issue({ location: 12, original: 'on', suggestion: 'upon' }),
        issue({ location: 17, original: 'teh', suggestion: 'the' }),
      ]),
    )

    const updated = service.setIssueIgnored({ isIgnored: true, issueIndex: 1 })

    expect(updated?.correctedText).toBe('The cat sat on the mat.')
    expect(updated?.issues[0]?.location).toBe(0)
    expect(updated?.issues[1]).toMatchObject({ isIgnored: true, location: 12 })
    expect(updated?.issues[2]?.location).toBe(15)
  })

  it('marks the issue unrevertable when the span at its location no longer matches the text', () => {
    const service = new TestGrammarService()
    service.seedLastResultForTest(
      resultWith('The cat sat on the mat.', [
        issue({ location: 4, original: 'teh', suggestion: 'The' }), // location 4 holds 'cat', not 'The'
      ]),
    )

    const updated = service.setIssueIgnored({ isIgnored: true, issueIndex: 0 })

    expect(updated?.correctedText).toBe('The cat sat on the mat.')
    expect(updated?.issues[0]).toMatchObject({ isIgnored: false, location: null })
  })

  it('returns the result unchanged when the issue was never located', () => {
    const service = new TestGrammarService()
    const seeded = resultWith('The cat sat on the mat.', [
      issue({ location: null, original: 'teh', suggestion: 'the' }),
    ])
    service.seedLastResultForTest(seeded)

    expect(service.setIssueIgnored({ isIgnored: true, issueIndex: 0 })).toBe(seeded)
  })

  it('returns null when no result exists', () => {
    expect(new TestGrammarService().setIssueIgnored({ isIgnored: true, issueIndex: 0 })).toBeNull()
  })

  it('keeps the punctuation issue on the second sentence across a length-changing revert', () => {
    const service = new TestGrammarService()
    const inputText = 'A ovo je na srpskom, da vidimo. Da li stvno može i srpski da ispravi.'
    const correctedText = 'A ovo je na srpskom, da vidimo. Da li stvarno može i srpski da ispravi?'
    const issues = service.locateIssuesForTest({
      correctedText,
      inputText,
      issues: [issue({ original: 'stvno', suggestion: 'stvarno' }), issue({ original: '.', suggestion: '?' })],
    })
    service.seedLastResultForTest(resultWith(correctedText, issues))

    // reverting stvarno -> stvno shortens the text; the ? issue must shift earlier with it
    const reverted = service.setIssueIgnored({ isIgnored: true, issueIndex: 0 })
    expect(reverted?.correctedText).toBe('A ovo je na srpskom, da vidimo. Da li stvno može i srpski da ispravi?')
    expect(reverted?.issues[1]?.location).toBe(68)

    // ignoring the ? fix must change the end of the second sentence, never the first sentence dot
    const ignored = service.setIssueIgnored({ isIgnored: true, issueIndex: 1 })
    expect(ignored?.correctedText).toBe(inputText)
    expect(ignored?.issues[1]?.location).toBe(68)

    // re-enabling restores the ? at the end of the second sentence
    const reenabled = service.setIssueIgnored({ isIgnored: false, issueIndex: 1 })
    expect(reenabled?.correctedText).toBe('A ovo je na srpskom, da vidimo. Da li stvno može i srpski da ispravi?')
    expect(reenabled?.issues[1]?.location).toBe(68)

    // re-applying stvarno grows the text back; the ? issue shifts to its original offset
    const reapplied = service.setIssueIgnored({ isIgnored: false, issueIndex: 0 })
    expect(reapplied?.correctedText).toBe(correctedText)
    expect(reapplied?.issues[1]?.location).toBe(70)
  })
})

describe('GrammarService check entry points', () => {
  beforeEach(() => {
    mocks.complete.mockResolvedValue(noIssuesResponse)
    mocks.complete.mockClear()
    mocks.grab.mockResolvedValue('Helo.')
    mocks.grab.mockClear()
    mocks.resolveModel.mockReset()
    mocks.settings.grammarLlmModel = 'Local/llama3'
  })

  it('checks the selection with the default grammar model', async () => {
    const service = new GrammarService()
    const seen: GrammarCheckStatus[] = []
    service.events.on('status', (s) => {
      seen.push(s)
    })
    const settled = waitForStatus(service, [GrammarCheckState.DONE])
    await service.checkSelection()

    expect(seen.map((s) => s.state)).toEqual([
      GrammarCheckState.GRABBING,
      GrammarCheckState.CHECKING,
      GrammarCheckState.DONE,
    ])
    expect(seen[1]).toEqual({ model: 'Local/llama3', state: GrammarCheckState.CHECKING })
    expect(mocks.resolveModel).toHaveBeenCalledWith({ modelReference: 'Local/llama3' })
    expect(mocks.complete).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'Local/llama3', system: expect.stringContaining('grammar'), timeoutMs: 45000 }),
    )
    expect(requireDone(await settled).result).toMatchObject({ correctedText: 'Hello.', model: 'Local/llama3' })
    expect(service.getLastResult()?.model).toBe('Local/llama3')
  })

  it('checks the selection with the model requested at run time instead of the default', async () => {
    const service = new GrammarService()
    const settled = waitForStatus(service, [GrammarCheckState.DONE])
    await service.checkSelection({ modelReference: 'Cloud/claude-sonnet-4-5' })
    const status = requireDone(await settled)

    expect(mocks.resolveModel).toHaveBeenCalledWith({ modelReference: 'Cloud/claude-sonnet-4-5' })
    expect(mocks.complete).toHaveBeenCalledWith(expect.objectContaining({ model: 'Cloud/claude-sonnet-4-5' }))
    expect(status.result.model).toBe('Cloud/claude-sonnet-4-5')
    expect(mocks.settings.grammarLlmModel).toBe('Local/llama3')
  })

  it('rechecks the given text with the requested model without grabbing the selection again', async () => {
    const service = new GrammarService()
    const settled = waitForStatus(service, [GrammarCheckState.DONE])
    service.recheck({ modelReference: 'Cloud/claude-sonnet-4-5', text: 'Helo.' })
    const status = requireDone(await settled)

    expect(mocks.grab).not.toHaveBeenCalled()
    expect(mocks.resolveModel).toHaveBeenCalledWith({ modelReference: 'Cloud/claude-sonnet-4-5' })
    expect(status.result.model).toBe('Cloud/claude-sonnet-4-5')
  })

  it('rechecks with the default model when no model is requested', async () => {
    const service = new GrammarService()
    const settled = waitForStatus(service, [GrammarCheckState.DONE])
    service.recheck({ text: 'Helo.' })
    await settled

    expect(mocks.resolveModel).toHaveBeenCalledWith({ modelReference: 'Local/llama3' })
  })

  it('grabs a fresh selection when asked to recheck before anything was captured', async () => {
    const service = new GrammarService()
    const settled = waitForStatus(service, [GrammarCheckState.DONE])
    service.recheck({ modelReference: 'Local/llama3' })
    const status = requireDone(await settled)

    expect(mocks.grab).toHaveBeenCalledTimes(1)
    expect(status.result.correctedText).toBe('Hello.')
  })

  it('emits an error status when neither a default nor a requested model is selected', async () => {
    mocks.settings.grammarLlmModel = ''
    const service = new GrammarService()
    const settled = waitForStatus(service, [GrammarCheckState.ERROR])
    await service.checkSelection()

    expect(await settled).toEqual({
      error: 'No LLM model selected. Choose a model in this window, or set a default in Settings → General → Grammar.',
      state: GrammarCheckState.ERROR,
    })
    expect(mocks.grab).not.toHaveBeenCalled()
  })

  it('surfaces a model that is not allowed as an error status', async () => {
    mocks.resolveModel.mockImplementation((): never => {
      throw new Error('Model "Cloud/claude" is not allowed. Allow it under Settings → General → Providers.')
    })
    const service = new GrammarService()
    const settled = waitForStatus(service, [GrammarCheckState.ERROR])
    await service.checkSelection({ modelReference: 'Cloud/claude' })

    expect(await settled).toEqual({
      error: 'Model "Cloud/claude" is not allowed. Allow it under Settings → General → Providers.',
      state: GrammarCheckState.ERROR,
    })
    expect(mocks.complete).not.toHaveBeenCalled()
  })
})

const CHECK_STARTED_AT = new Date('2026-12-06T12:00:00Z')

const oneIssueResponse = JSON.stringify({
  correctedText: 'Hello.',
  issues: [{ explanation: 'A sentence starts with a capital letter.', original: 'Helo', suggestion: 'Hello' }],
  langCode: 'en',
})

const answerAfter = (params: { byMs: number; response?: string }): void => {
  mocks.complete.mockImplementation(async () => {
    vi.advanceTimersByTime(params.byMs)

    return params.response ?? noIssuesResponse
  })
}

describe('GrammarService generation time', () => {
  beforeEach(() => {
    mocks.complete.mockResolvedValue(noIssuesResponse)
    mocks.grab.mockResolvedValue('Helo.')
    mocks.resolveModel.mockReset()
    mocks.settings.grammarLlmModel = 'Local/llama3'
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(CHECK_STARTED_AT)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('records how long the model took to check the text', async () => {
    answerAfter({ byMs: 4100 })
    const service = new GrammarService()
    const settled = waitForStatus(service, [GrammarCheckState.DONE])
    service.recheck({ text: 'Helo.' })

    expect(requireDone(await settled).result.generationDurationMs).toBe(4100)
  })

  it('does not count the time spent reading the selection', async () => {
    mocks.grab.mockImplementation(async () => {
      vi.advanceTimersByTime(3000)

      return 'Helo.'
    })
    answerAfter({ byMs: 4100 })
    const service = new GrammarService()
    const settled = waitForStatus(service, [GrammarCheckState.DONE])
    await service.checkSelection()

    expect(requireDone(await settled).result.generationDurationMs).toBe(4100)
  })

  it('measures again for every check instead of adding the times up', async () => {
    answerAfter({ byMs: 4100 })
    const service = new GrammarService()
    const first = waitForStatus(service, [GrammarCheckState.DONE])
    service.recheck({ text: 'Helo.' })
    requireDone(await first)
    answerAfter({ byMs: 900 })

    const second = waitForStatus(service, [GrammarCheckState.DONE])
    service.recheck({ text: 'Helo again.' })

    expect(requireDone(await second).result.generationDurationMs).toBe(900)
  })

  it('keeps the recorded time while an issue is ignored', async () => {
    answerAfter({ byMs: 4100, response: oneIssueResponse })
    const service = new GrammarService()
    const settled = waitForStatus(service, [GrammarCheckState.DONE])
    service.recheck({ text: 'Helo.' })
    requireDone(await settled)

    const ignored = service.setIssueIgnored({ isIgnored: true, issueIndex: 0 })

    expect(ignored?.correctedText).toBe('Helo.')
    expect(ignored?.generationDurationMs).toBe(4100)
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

const waitForCancelled = (service: GrammarServiceInstance): Promise<GrammarCheckCancelledStatus> => {
  return new Promise((resolve) => {
    const listener = (status: GrammarCheckStatusEvent): void => {
      if (status.state === GrammarCheckState.CANCELLED) {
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

const collectStatuses = (service: GrammarServiceInstance): GrammarCheckStatusEvent[] => {
  const seen: GrammarCheckStatusEvent[] = []
  service.events.on('status', (s) => {
    seen.push(s)
  })

  return seen
}

describe('GrammarService.cancel', () => {
  beforeEach(() => {
    mocks.complete.mockResolvedValue(noIssuesResponse)
    mocks.complete.mockClear()
    mocks.grab.mockResolvedValue('Helo.')
    mocks.grab.mockClear()
    mocks.resolveModel.mockReset()
    mocks.settings.grammarLlmModel = 'Local/llama3'
  })

  it('aborts the request of the check in flight and goes back to idle when nothing was checked before', async () => {
    const held = holdProviderRequestUntilAborted()
    const service = new GrammarService()
    const seen = collectStatuses(service)
    const checking = waitForStatus(service, [GrammarCheckState.CHECKING])
    void service.checkSelection()
    await checking

    const cancelled = waitForCancelled(service)
    service.cancel()

    expect(held.signal?.aborted).toBe(true)
    expect(await cancelled).toEqual({
      restored: { state: GrammarCheckState.IDLE },
      state: GrammarCheckState.CANCELLED,
    })
    await settleAsyncWork()
    expect(seen.map((s) => s.state)).toEqual([
      GrammarCheckState.GRABBING,
      GrammarCheckState.CHECKING,
      GrammarCheckState.CANCELLED,
    ])
    expect(service.getStatus()).toEqual({ state: GrammarCheckState.IDLE })
    expect(service.getLastResult()).toBeNull()
  })

  it('returns to the previous result when a re-check is cancelled', async () => {
    const service = new GrammarService()
    const firstCheck = waitForStatus(service, [GrammarCheckState.DONE])
    await service.checkSelection()
    const firstResult = requireDone(await firstCheck).result
    const held = holdProviderRequestUntilAborted()

    const checking = waitForStatus(service, [GrammarCheckState.CHECKING])
    service.recheck({ text: 'Helo again.' })
    await checking
    const cancelled = waitForCancelled(service)
    service.cancel()

    expect(held.signal?.aborted).toBe(true)
    expect(await cancelled).toEqual({
      restored: { result: firstResult, state: GrammarCheckState.DONE },
      state: GrammarCheckState.CANCELLED,
    })
    expect(service.getStatus()).toEqual({ result: firstResult, state: GrammarCheckState.DONE })
    expect(service.getLastResult()).toBe(firstResult)
  })

  it('aborts the request of the run that a new check replaces', async () => {
    const replaced = holdProviderRequestUntilAborted()
    const service = new GrammarService()
    const firstChecking = waitForStatus(service, [GrammarCheckState.CHECKING])
    void service.recheck({ text: 'First text.' })
    await firstChecking
    const replacement = holdProviderRequestUntilAborted()

    const secondChecking = waitForStatus(service, [GrammarCheckState.CHECKING])
    service.recheck({ text: 'Second text.' })
    await secondChecking

    expect(replaced.signal?.aborted).toBe(true)
    expect(replacement.signal?.aborted).toBe(false)
    expect(replacement.signal).not.toBe(replaced.signal)
  })

  it('never calls the model when cancelled while the selection is still being read', async () => {
    const grab = { resolve: (_text: string): void => {} }
    mocks.grab.mockImplementation(() => {
      return new Promise<string>((resolve) => {
        grab.resolve = resolve
      })
    })
    const service = new GrammarService()
    const seen = collectStatuses(service)
    const grabbing = waitForStatus(service, [GrammarCheckState.GRABBING])
    void service.checkSelection()
    await grabbing
    const cancelled = waitForCancelled(service)

    service.cancel()
    grab.resolve('Helo.')
    await settleAsyncWork()

    expect(await cancelled).toEqual({
      restored: { state: GrammarCheckState.IDLE },
      state: GrammarCheckState.CANCELLED,
    })
    expect(seen.map((s) => s.state)).toEqual([GrammarCheckState.GRABBING, GrammarCheckState.CANCELLED])
    expect(mocks.complete).not.toHaveBeenCalled()
  })
})

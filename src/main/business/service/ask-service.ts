import { singletonPattern } from '@beecode/msh-util/singleton/pattern'
import { clipboard } from 'electron'
import { EventEmitter } from 'node:events'

import { LlmProviderService } from '#src/main/business/service/llm-provider-service'
import { settingsDalSingleton } from '#src/main/dal/settings-dal'
import { Selection } from '#src/main/lib/selection'
import { constant } from '#src/main/util/constants'
import { langUtil } from '#src/main/util/lang-util'
import { buildAskSystemPrompt } from '#src/shared/ask/prompt-default'
import { toneCatalogSingleton } from '#src/shared/ask/tone-catalog'
import { LlmProviderUtil } from '#src/shared/llm/llm-provider-util'
import {
  type AskResult,
  type AskSettledStatus,
  AskState,
  type AskStatus,
  type AskTone,
  type Settings,
} from '#src/shared/types'

export class AskService {
  readonly events: EventEmitter

  protected _abortController: AbortController | null = null

  protected _lastQuestion: string | null = null

  protected _lastResult: AskResult | null = null

  protected _lastStatus: AskStatus = { state: AskState.IDLE }

  protected _runGeneration = 0

  protected _settledStatus: AskSettledStatus = { state: AskState.IDLE }

  protected readonly _llmProviderUtil = new LlmProviderUtil()

  constructor() {
    this.events = new EventEmitter()
    this.events.setMaxListeners(50)
  }

  async ask(): Promise<void> {
    const runGeneration = this._beginRun()
    const settings = settingsDalSingleton().get()
    this._emitStatus({ model: settings.askLlmModel, state: AskState.CAPTURING })
    const text = await this._grabText({ runGeneration })
    if (text === null) {
      return
    }
    const question = this._capQuestionToMaxLength({ text })
    this._lastQuestion = question
    this._lastResult = null
    this._emitStatus({ model: settings.askLlmModel, question, state: AskState.CAPTURED })
  }

  regenerate(params: { intent?: string; modelReference?: string; tone?: AskTone } = {}): void {
    this._beginRun()
    const intent = params.intent ?? ''
    const question = this._lastQuestion
    if (question === null) {
      this._emitError({ error: 'Nothing to ask yet. Press the ask shortcut with text selected or copied first.' })

      return
    }
    const settings = settingsDalSingleton().get()
    const modelReference = this._llmProviderUtil.resolveEffectiveModelReference({
      defaultModelReference: settings.askLlmModel,
      requestedModelReference: params.modelReference ?? '',
    })
    if (modelReference === '') {
      this._emitNoModelError()

      return
    }
    void this._runAnswer({ intent, modelReference, settings, text: question, tone: params.tone })
  }

  cancel(): void {
    this._abortActiveRun()
    this._lastStatus = this._settledStatus
    this.events.emit('status', { restored: this._settledStatus, state: AskState.CANCELLED })
  }

  getLastResult(): AskResult | null {
    return this._lastResult
  }

  getStatus(): AskStatus {
    return this._lastStatus
  }

  protected _abortActiveRun(): void {
    ++this._runGeneration
    this._abortController?.abort()
  }

  protected _beginRun(): number {
    this._abortActiveRun()

    return this._runGeneration
  }

  protected async _grabText(params: { runGeneration: number }): Promise<string | null> {
    try {
      let text = await new Selection().grab()
      if (text === '') {
        text = (await clipboard.readText()).trim()
      }
      if (this._runGeneration !== params.runGeneration) {
        return null
      }
      if (text === '') {
        this._emitError({
          error: 'No text found. Select or copy the text you want an answer for, then press the ask shortcut.',
        })

        return null
      }

      return text
    } catch (error) {
      if (this._runGeneration === params.runGeneration) {
        this._emitError({ error: this._errorMessage(error) })
      }

      return null
    }
  }

  protected async _runAnswer(params: {
    intent?: string
    modelReference: string
    settings: Settings
    text: string
    tone?: AskTone
  }): Promise<void> {
    const { modelReference, settings, text, tone } = params
    const intent = params.intent ?? ''
    const runGeneration = this._runGeneration
    const controller = new AbortController()
    this._abortController = controller
    try {
      const langCode = this._resolveLangCode({ text })
      const system = buildAskSystemPrompt({
        toneFragment: toneCatalogSingleton().systemPromptFragment({ tone }),
        userPromptOverride: settings.askPrompt,
      })
      this._emitStatus({ model: modelReference, state: AskState.ANSWERING })
      const { adapter, modelId } = new LlmProviderService().resolveModel({ modelReference })
      const generationStartedAtMs = Date.now()
      const raw = await adapter.complete({
        model: modelId,
        signal: controller.signal,
        system,
        timeoutMs: settings.askResponseTimeoutMs,
        user: this._buildUserMessage({ intent, question: text }),
      })
      const generationDurationMs = Date.now() - generationStartedAtMs
      if (this._runGeneration !== runGeneration) {
        return
      }
      this._lastResult = {
        answer: raw.trim(),
        generationDurationMs,
        langCode,
        model: modelReference,
        question: text,
      }
      this._emitStatus({ result: this._lastResult, state: AskState.DONE })
    } catch (error) {
      if (this._runGeneration !== runGeneration) {
        return
      }
      this._emitError({ error: this._errorMessage(error) })
    }
  }

  protected _buildUserMessage(params: { intent: string; question: string }): string {
    const { intent, question } = params
    if (intent !== '') {
      return `${question}\nInstructions: ${intent}`
    }

    return question
  }

  protected _emitStatus(status: AskStatus): void {
    const isInProgress = status.state === AskState.CAPTURING || status.state === AskState.ANSWERING
    this._lastStatus = status
    if (!isInProgress) {
      this._settledStatus = status
    }
    this.events.emit('status', status)
  }

  protected _emitError(params: { error: string }): void {
    this._emitStatus({ error: params.error, state: AskState.ERROR })
  }

  protected _emitNoModelError(): void {
    this._emitError({
      error: 'No LLM model selected. Choose a model in this window, or set a default in Settings → General → Ask.',
    })
  }

  protected _capQuestionToMaxLength(params: { text: string }): string {
    const maxTextChars = constant().ask.maxTextChars
    if (params.text.length > maxTextChars) {
      return params.text.slice(0, maxTextChars)
    }

    return params.text
  }

  protected _resolveLangCode(params: { text: string }): string {
    const detected = langUtil.detectLang({ text: params.text })
    if (detected === 'sr') {
      return 'sr'
    }

    return 'en'
  }

  protected _errorMessage(error: unknown): string {
    if (error instanceof Error) {
      return error.message
    }

    return String(error)
  }
}

export const askServiceSingleton = singletonPattern(() => new AskService())

import { AlertTriangle, Check, Copy, Loader2, MessageCircleQuestion, RefreshCw, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { api } from '#src/renderer/src/api'
import { AllowedModelSelect } from '#src/renderer/src/component/ui/allowed-model-select'
import { CancelButton } from '#src/renderer/src/component/ui/cancel-button'
import { Select, type SelectOption } from '#src/renderer/src/component/ui/select'
import { formatSingleton } from '#src/renderer/src/lib/format'
import { useTheme } from '#src/renderer/src/lib/use-theme'
import { useAskStore } from '#src/renderer/src/store/ask'
import { useSettingsStore } from '#src/renderer/src/store/settings'
import { toneCatalogSingleton } from '#src/shared/ask/tone-catalog'
import { languageCatalogSingleton } from '#src/shared/language/language-catalog'
import { AskState, AskTone } from '#src/shared/types'

const COPY_FEEDBACK_MS = 1500

const STEER_INPUT_PLACEHOLDER = 'Steer the answer (optional, e.g. keep it short, mention the deadline)'

const UNKNOWN_LABEL = '-'

const toneSelectOptions: SelectOption<AskTone>[] = toneCatalogSingleton()
  .list()
  .map((option) => {
    return { label: option.label, value: option.tone }
  })

export function AnswerPage(): React.JSX.Element {
  const status = useAskStore((s) => s.status)
  const result = useAskStore((s) => s.result)
  const question = useAskStore((s) => s.question)
  const init = useAskStore((s) => s.init)
  const askNow = useAskStore((s) => s.askNow)
  const regenerate = useAskStore((s) => s.regenerate)
  const cancel = useAskStore((s) => s.cancel)
  const settings = useSettingsStore((s) => s.settings)
  const loadSettings = useSettingsStore((s) => s.load)
  const replaceSettings = useSettingsStore((s) => s.replace)
  const [isCopied, setIsCopied] = useState(false)
  const [draftAnswerText, setDraftAnswerText] = useState<string | null>(null)
  const [steerText, setSteerText] = useState('')
  const [tone, setTone] = useState<AskTone>(AskTone.PROFESSIONAL)
  const [pickedModelReference, setPickedModelReference] = useState('')
  const answerTextAreaRef = useRef<HTMLTextAreaElement | null>(null)
  const steerTextAreaRef = useRef<HTMLTextAreaElement | null>(null)
  const copyFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    return () => {
      clearTimeout(copyFeedbackTimerRef.current)
    }
  }, [])

  useEffect(() => {
    init()
    void loadSettings()

    const offSettings = api.onSettingsChanged(replaceSettings)
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        window.close()
      }
    }
    window.addEventListener('keydown', onKeyDown)

    return () => {
      offSettings()
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [init, loadSettings, replaceSettings])

  useTheme(settings?.theme)

  useEffect(() => {
    setDraftAnswerText(null)
  }, [result])

  const answerText = getAnswerText()

  useEffect(() => {
    const el = answerTextAreaRef.current
    if (el === null) {
      return
    }
    el.style.height = 'auto'
    el.style.height = `${String(el.scrollHeight)}px`
  }, [answerText])

  useEffect(() => {
    const el = steerTextAreaRef.current
    if (el === null) {
      return
    }
    el.style.height = 'auto'
    el.style.height = `${String(el.scrollHeight)}px`
  }, [steerText, status.state])

  useEffect(() => {
    if (status.state !== AskState.CAPTURED) {
      return
    }
    steerTextAreaRef.current?.focus()
  }, [status])

  return (
    <div className="h-screen flex flex-col bg-background text-text">
      <div className="flex-1 overflow-y-auto px-4 py-3.5 flex flex-col gap-3.5">
        <header className="flex items-center gap-2.5">
          <MessageCircleQuestion size={16} className="shrink-0 text-logo-primary" />
          <div className="min-w-0 flex-1">
            <h1 className="text-sm font-semibold leading-tight">Ask</h1>
            <p className="flex items-center gap-1 text-xs text-text/55">
              <span className="truncate">
                {getLanguageLabel()} · {getModelLine()}
              </span>
              {getGenerationTime()}
            </p>
          </div>
          <AllowedModelSelect
            ariaLabel="Model for the next answer"
            value={getModelReference()}
            onChange={setPickedModelReference}
          />
        </header>
        {getBody()}
      </div>
      {getAnswerFooter()}
    </div>
  )

  function getAnswerText(): string {
    if (status.state !== AskState.DONE) {
      return ''
    }

    return draftAnswerText ?? status.result.answer
  }

  function getBody(): React.JSX.Element {
    switch (status.state) {
      case AskState.IDLE: {
        return (
          <div className="rounded-xl border border-mid-gray/30 bg-mid-gray/5 p-4">
            <p className="text-sm text-text/70">{getIdleHintText()}</p>
          </div>
        )
      }
      case AskState.CAPTURING: {
        return getSpinnerRow({ label: 'Capturing text…' })
      }
      case AskState.ANSWERING: {
        return getSpinnerRow({ label: getAnsweringLabel() })
      }
      case AskState.ERROR: {
        return (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle size={17} className="text-red-600 dark:text-red-400 mt-0.5 shrink-0" />
              <div className="flex-1 min-w-0 flex flex-col gap-3">
                <p className="text-sm leading-relaxed break-words selectable">{status.error}</p>
                <button
                  type="button"
                  disabled={question !== null && getModelReference() === ''}
                  onClick={retryAsk}
                  className="inline-flex items-center gap-1.5 self-start px-3 py-1.5 text-sm font-medium rounded-lg border border-mid-gray/40 bg-mid-gray/10 hover:bg-mid-gray/20 transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RefreshCw size={14} />
                  Try again
                </button>
              </div>
            </div>
          </div>
        )
      }
      case AskState.CAPTURED: {
        return (
          <div className="flex flex-col gap-3.5">
            {getQuestionCard({ text: status.question })}
            {getSteerSection()}
          </div>
        )
      }
      case AskState.DONE: {
        return (
          <div className="flex flex-col gap-3.5">
            {getQuestionCard({ text: status.result.question })}
            {getSteerSection()}
          </div>
        )
      }
    }
  }

  function getQuestionCard(params: { text: string }): React.JSX.Element {
    return (
      <div className="rounded-xl border border-mid-gray/30 bg-mid-gray/5 p-3 flex flex-col gap-1.5">
        <h2 className="text-[11px] font-medium uppercase tracking-wide text-text/50">Question</h2>
        <p className="text-sm leading-relaxed break-words whitespace-pre-wrap selectable">{params.text}</p>
      </div>
    )
  }

  function getSteerSection(): React.JSX.Element {
    return (
      <div className="rounded-xl border border-mid-gray/30 bg-mid-gray/5 p-3 flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium uppercase tracking-wide text-text/50 shrink-0">Reply type</span>
          <Select
            ariaLabel="Reply type"
            options={toneSelectOptions}
            value={tone}
            onChange={(nextTone) => {
              setTone(nextTone)
            }}
          />
          <div className="flex-1" />
          {getSteerActionButton()}
        </div>
        {getModelReference() === '' && (
          <p className="text-xs text-amber-700 dark:text-amber-400">
            Pick a model in the header above, or allow models under Settings → General → Providers.
          </p>
        )}
        <textarea
          ref={steerTextAreaRef}
          value={steerText}
          rows={2}
          spellCheck={false}
          placeholder={STEER_INPUT_PLACEHOLDER}
          onChange={(e) => {
            setSteerText(e.target.value)
          }}
          onKeyDown={(e) => {
            handleSteerKeyDown(e)
          }}
          className="block w-full max-h-[30vh] overflow-y-auto px-2.5 py-1.5 text-sm leading-relaxed rounded-lg border border-mid-gray/40 bg-mid-gray/10 placeholder:text-text/40 resize-none focus:outline-none focus:ring-1 focus:ring-logo-primary"
        />
      </div>
    )
  }

  function getSteerActionButton(): React.JSX.Element {
    if (status.state === AskState.CAPTURED) {
      return (
        <button
          type="button"
          disabled={getModelReference() === ''}
          onClick={() => {
            void regenerate({ intent: steerText, modelReference: getModelReference(), tone })
          }}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-logo-primary/50 bg-logo-primary/10 hover:bg-logo-primary/20 transition-colors shrink-0 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Sparkles size={12} />
          Generate
        </button>
      )
    }

    return getRegenerateButton()
  }

  function handleSteerKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (e.key !== 'Enter' || e.shiftKey) {
      return
    }
    e.preventDefault()
    if (getModelReference() === '') {
      return
    }
    void regenerate({ intent: steerText, modelReference: getModelReference(), tone })
  }

  function retryAsk(): void {
    if (question !== null) {
      void regenerate({ intent: steerText, modelReference: getModelReference(), tone })

      return
    }

    void askNow()
  }

  function getAnswerFooter(): React.JSX.Element | null {
    if (status.state !== AskState.DONE) {
      return null
    }

    return (
      <div className="shrink-0 border-t border-mid-gray/30 bg-background px-4 py-3 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[11px] font-medium uppercase tracking-wide text-text/50">Answer</h2>
          <div className="flex items-center gap-1.5">
            {getRegenerateButton()}
            <button
              type="button"
              onClick={() => {
                copyAndSignalCopied({ text: answerText })
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-mid-gray/40 bg-mid-gray/10 hover:bg-mid-gray/20 transition-colors"
            >
              {getCopyIcon()}
              {getCopyLabel()}
            </button>
          </div>
        </div>
        <textarea
          ref={answerTextAreaRef}
          value={answerText}
          spellCheck={false}
          onChange={(e) => {
            setDraftAnswerText(e.target.value)
          }}
          className="block w-full min-h-[60px] max-h-[35vh] overflow-y-auto px-2 py-1.5 rounded-lg border border-mid-gray/40 bg-transparent text-sm leading-relaxed font-mono selectable focus:outline-none focus:ring-1 focus:ring-logo-primary resize-none"
        />
      </div>
    )
  }

  function getRegenerateButton(): React.JSX.Element {
    return (
      <button
        type="button"
        onClick={() => {
          void regenerate({ intent: steerText, modelReference: getModelReference(), tone })
        }}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-mid-gray/40 bg-mid-gray/10 hover:bg-mid-gray/20 transition-colors shrink-0"
      >
        <RefreshCw size={12} />
        Regenerate
      </button>
    )
  }

  function getSpinnerRow(params: { label: string }): React.JSX.Element {
    return (
      <div className="rounded-xl border border-mid-gray/30 bg-mid-gray/5 p-4 flex items-center gap-2.5 text-sm text-text/70">
        <Loader2 size={15} className="motion-safe:animate-spin shrink-0" />
        <span className="flex-1">{params.label}</span>
        <CancelButton
          onClick={() => {
            void cancel()
          }}
        />
      </div>
    )
  }

  function getAnsweringLabel(): string {
    if (status.state !== AskState.ANSWERING || status.model === '') {
      return 'Answering…'
    }

    return `Answering with ${status.model}…`
  }

  function getIdleHintText(): string {
    const shortcut = settings?.askShortcut ?? ''
    if (shortcut === '') {
      return 'Press the ask shortcut with text selected or copied to load the question here.'
    }

    return `Press ${formatSingleton().formatAccelerator(shortcut)} with text selected or copied to load the question here, then steer and generate the answer.`
  }

  function getLanguageLabel(): string {
    if (result === null) {
      return UNKNOWN_LABEL
    }

    return languageCatalogSingleton().getDisplayName({ code: result.langCode })
  }

  function getModelLine(): string {
    switch (status.state) {
      case AskState.ANSWERING: {
        return getLabelForModelReference({ modelReference: status.model })
      }
      case AskState.DONE: {
        return status.result.model
      }
      default: {
        return getLabelForModelReference({ modelReference: getModelReference() })
      }
    }
  }

  function getGenerationTime(): React.JSX.Element | null {
    if (settings?.shouldShowResponseTime !== true || status.state !== AskState.DONE) {
      return null
    }

    return (
      <span className="shrink-0" title="Time the model took to generate the answer">
        · {formatSingleton().formatDurationMs(status.result.generationDurationMs)}
      </span>
    )
  }

  function getLabelForModelReference(params: { modelReference: string }): string {
    if (params.modelReference === '') {
      return UNKNOWN_LABEL
    }

    return params.modelReference
  }

  function getModelReference(): string {
    if (pickedModelReference !== '') {
      return pickedModelReference
    }

    return settings?.askLlmModel ?? ''
  }

  function getCopyLabel(): string {
    if (isCopied) {
      return 'Copied'
    }

    return 'Copy'
  }

  function getCopyIcon(): React.JSX.Element {
    if (isCopied) {
      return <Check size={12} />
    }

    return <Copy size={12} />
  }

  function copyAndSignalCopied(params: { text: string }): void {
    void navigator.clipboard.writeText(params.text)
    setIsCopied(true)
    clearTimeout(copyFeedbackTimerRef.current)
    copyFeedbackTimerRef.current = setTimeout(() => {
      setIsCopied(false)
    }, COPY_FEEDBACK_MS)
  }
}

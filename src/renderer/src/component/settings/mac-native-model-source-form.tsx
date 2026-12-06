import { Download, Loader2, Search } from 'lucide-react'
import { useRef, useState } from 'react'

import { Select, type SelectOption } from '#src/renderer/src/component/ui/select'
import { formatSingleton } from '#src/renderer/src/lib/format'
import { ipcError } from '#src/renderer/src/lib/ipc-error'
import { useMacNativeModelStore } from '#src/renderer/src/store/mac-native-model'
import { HuggingFaceRepoUtil } from '#src/shared/llm/hugging-face-repo-util'
import type { MacNativeModelDownloadOption, MacNativeModelRepo } from '#src/shared/types'

type SourceFormStatus =
  | { errorMessage: string; state: 'error' }
  | { state: 'idle' }
  | { state: 'pending' }
  | {
      errorMessage: string | null
      isStarting: boolean
      repo: MacNativeModelRepo
      selectedOption: MacNativeModelDownloadOption
      state: 'picking'
    }

const BUTTON_CLASS_NAME =
  'inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-mid-gray/40 bg-mid-gray/10 hover:bg-mid-gray/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed'

const ERROR_TEXT_CLASS_NAME = 'text-xs text-amber-700 dark:text-amber-400 break-words selectable'

const INPUT_CLASS_NAME =
  'px-3 py-1.5 text-sm rounded-lg border border-mid-gray/40 bg-mid-gray/10 placeholder:text-text/40 focus:outline-none focus:ring-1 focus:ring-logo-primary'

export function MacNativeModelSourceForm(props: {
  onDownload: (params: { option: MacNativeModelDownloadOption; repoId: string }) => Promise<void>
}): React.JSX.Element {
  const { onDownload } = props
  const inspectRepo = useMacNativeModelStore((s) => s.inspectRepo)
  const [repoInput, setRepoInput] = useState('')
  const [status, setStatus] = useState<SourceFormStatus>({ state: 'idle' })
  const requestRef = useRef(0)

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-text/70">Add from Hugging Face</span>
      <div className="flex items-center gap-2">
        <input
          type="text"
          aria-label="Hugging Face repository"
          spellCheck={false}
          value={repoInput}
          placeholder="https://huggingface.co/owner/repo or owner/repo"
          onChange={(e) => {
            changeInput(e.target.value)
            setStatus({ state: 'idle' })
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void checkRepo()
            }
          }}
          className={`${INPUT_CLASS_NAME} min-w-0 flex-1`}
        />
        <button
          type="button"
          disabled={!isCheckEnabled()}
          onClick={() => {
            void checkRepo()
          }}
          className={`${BUTTON_CLASS_NAME} shrink-0`}
        >
          {getCheckIcon()}
          {getCheckLabel()}
        </button>
      </div>
      {status.state === 'picking' && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <Select
              value={status.selectedOption.weightPath}
              options={status.repo.options.map((option) => {
                return getOption({ option })
              })}
              onChange={(weightPath) => {
                selectOption({ weightPath })
              }}
              ariaLabel="Model to download"
              className="min-w-0 flex-1"
            />
            <button
              type="button"
              disabled={status.isStarting}
              onClick={() => {
                void downloadSelectedOption()
              }}
              className={`${BUTTON_CLASS_NAME} shrink-0`}
            >
              <Download size={12} />
              Download
            </button>
          </div>
          {status.errorMessage !== null && <p className={ERROR_TEXT_CLASS_NAME}>{status.errorMessage}</p>}
        </div>
      )}
      {status.state === 'error' && <p className={ERROR_TEXT_CLASS_NAME}>{status.errorMessage}</p>}
      <p className="text-xs text-text/55">Works with GGUF models. Repositories with several sizes let you pick one.</p>
    </div>
  )

  function isCheckEnabled(): boolean {
    return repoInput.trim() !== '' && !isFormBusy()
  }

  function isFormBusy(): boolean {
    if (status.state === 'pending') {
      return true
    }

    return status.state === 'picking' && status.isStarting
  }

  function getCheckLabel(): string {
    if (status.state === 'pending') {
      return 'Checking…'
    }

    return 'Check'
  }

  function getCheckIcon(): React.JSX.Element {
    if (status.state === 'pending') {
      return <Loader2 size={12} className="animate-spin" />
    }

    return <Search size={12} />
  }

  function getOption(params: { option: MacNativeModelDownloadOption }): SelectOption<string> {
    const { option } = params

    return {
      label: `${option.title} · ${formatSingleton().formatBytes(option.sizeBytes)}`,
      value: option.weightPath,
    }
  }

  function resetForm(): void {
    changeInput('')
    setStatus({ state: 'idle' })
  }

  function changeInput(value: string): void {
    setRepoInput(value)
    invalidateRequests()
  }

  function invalidateRequests(): void {
    requestRef.current += 1
  }

  function isRequestCurrent(params: { requestId: number }): boolean {
    return requestRef.current === params.requestId
  }

  function selectOption(params: { weightPath: string }): void {
    const { weightPath } = params
    if (status.state !== 'picking') {
      return
    }
    const selectedOption = status.repo.options.find((option) => {
      return option.weightPath === weightPath
    })
    if (selectedOption === undefined) {
      return
    }

    setStatus({ ...status, selectedOption })
  }

  function getPreselectedOption(params: { repo: MacNativeModelRepo }): MacNativeModelDownloadOption {
    const { repo } = params
    const parsedInput = new HuggingFaceRepoUtil().parseInput({ input: repoInput })
    const linkedOption = repo.options.find((option) => {
      return option.weightPath === parsedInput?.filePath
    })
    if (linkedOption !== undefined) {
      return linkedOption
    }

    return repo.options[0]
  }

  async function checkRepo(): Promise<void> {
    if (!isCheckEnabled()) {
      return
    }
    invalidateRequests()
    const requestId = requestRef.current
    setStatus({ state: 'pending' })
    try {
      const repo = await inspectRepo({ input: repoInput })
      if (!isRequestCurrent({ requestId })) {
        return
      }
      await handleInspectedRepo({ repo, requestId })
    } catch (error) {
      if (!isRequestCurrent({ requestId })) {
        return
      }
      setStatus({ errorMessage: ipcError.getMessage({ error }), state: 'error' })
    }
  }

  async function handleInspectedRepo(params: { repo: MacNativeModelRepo; requestId: number }): Promise<void> {
    const { repo, requestId } = params
    if (repo.options.length === 0) {
      setStatus({ errorMessage: 'The repository offers no GGUF model.', state: 'error' })

      return
    }
    if (repo.options.length === 1) {
      await onDownload({ option: repo.options[0], repoId: repo.repoId })
      if (isRequestCurrent({ requestId })) {
        resetForm()
      }

      return
    }
    setStatus({
      errorMessage: null,
      isStarting: false,
      repo,
      selectedOption: getPreselectedOption({ repo }),
      state: 'picking',
    })
  }

  async function downloadSelectedOption(): Promise<void> {
    if (status.state !== 'picking' || status.isStarting) {
      return
    }
    invalidateRequests()
    const requestId = requestRef.current
    setStatus({ ...status, isStarting: true })
    try {
      await onDownload({ option: status.selectedOption, repoId: status.repo.repoId })
      if (!isRequestCurrent({ requestId })) {
        return
      }
      resetForm()
    } catch (error) {
      if (!isRequestCurrent({ requestId })) {
        return
      }
      setStatus({ ...status, errorMessage: ipcError.getMessage({ error }), isStarting: false })
    }
  }
}

import { Download, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'

import { MacNativeDownloadProgress } from '#src/renderer/src/component/settings/mac-native-download-progress'
import { MacNativeModelRow } from '#src/renderer/src/component/settings/mac-native-model-row'
import { MacNativeModelSourceForm } from '#src/renderer/src/component/settings/mac-native-model-source-form'
import { ConfirmDialog } from '#src/renderer/src/component/ui/confirm-dialog'
import { Row } from '#src/renderer/src/component/ui/row'
import { formatSingleton } from '#src/renderer/src/lib/format'
import { ipcError } from '#src/renderer/src/lib/ipc-error'
import { useMacNativeModelStore } from '#src/renderer/src/store/mac-native-model'
import { MAC_NATIVE_MODEL_CATALOG } from '#src/shared/llm/mac-native-model-catalog'
import {
  type MacNativeCatalogModel,
  type MacNativeModel,
  type MacNativeModelDownloadOption,
  type MacNativeModelDownloadProgress,
  type MacNativeModelDownloadState,
} from '#src/shared/types'

type CatalogModelState =
  | { download: MacNativeModelDownloadProgress; state: 'downloading' }
  | { errorMessage: string; state: 'failed' }
  | { state: 'notDownloaded' }
  | { model: MacNativeModel; state: 'onDisk' }

type DownloadStartError = {
  errorMessage: string
  modelId: string
}

type StartedRepoDownload = {
  option: MacNativeModelDownloadOption
  repoId: string
}

const BUTTON_CLASS_NAME =
  'inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-mid-gray/40 bg-mid-gray/10 hover:bg-mid-gray/20 transition-colors'

const ERROR_TEXT_CLASS_NAME = 'text-xs text-amber-700 dark:text-amber-400 break-words selectable'

export function MacNativeModelManager(props: {
  allowedModels: string[]
  onChange: (allowedModels: string[]) => void
  providerName: string
}): React.JSX.Element {
  const { allowedModels, onChange, providerName } = props
  const cancelDownload = useMacNativeModelStore((s) => s.cancelDownload)
  const downloadCatalogModel = useMacNativeModelStore((s) => s.downloadCatalogModel)
  const downloadRepoModel = useMacNativeModelStore((s) => s.downloadRepoModel)
  const downloads = useMacNativeModelStore((s) => s.downloads)
  const models = useMacNativeModelStore((s) => s.models)
  const removeModel = useMacNativeModelStore((s) => s.removeModel)
  const [actionError, setActionError] = useState<string | null>(null)
  const [downloadStartError, setDownloadStartError] = useState<DownloadStartError | null>(null)
  const [removeCandidate, setRemoveCandidate] = useState<MacNativeModel | null>(null)
  const [startedDownloadModelIds, setStartedDownloadModelIds] = useState<string[]>([])
  const [startedRepoDownloads, setStartedRepoDownloads] = useState<StartedRepoDownload[]>([])
  const onDiskModels = models ?? []
  const catalogModelIds = MAC_NATIVE_MODEL_CATALOG.map((model) => {
    return model.id
  })
  const customModels = onDiskModels.filter((model) => {
    return !catalogModelIds.includes(model.id)
  })
  const listedModelIds = [
    ...catalogModelIds,
    ...onDiskModels.map((model) => {
      return model.id
    }),
  ]
  const customDownloads = downloads.filter((download) => {
    return isCustomDownloadShown({ state: download.state }) && !listedModelIds.includes(download.modelId)
  })

  useEffect(() => {
    allowFinishedDownloads()
  }, [allowedModels, models, onChange, startedDownloadModelIds])

  return (
    <>
      <Row
        title="Models"
        description="Download a model to this Mac. A finished download is ticked by itself; only ticked models can be picked for a grammar check or an answer."
        isStacked
      >
        <div className="flex flex-col gap-2">
          {actionError !== null && <p className={ERROR_TEXT_CLASS_NAME}>{actionError}</p>}
          <div role="group" aria-label={`${providerName} models`} className="flex flex-col gap-0.5">
            {MAC_NATIVE_MODEL_CATALOG.map((model) => {
              return getCatalogModelEntry({ model })
            })}
            {customModels.map((model) => {
              return getCustomModelRow({ model })
            })}
            {customDownloads.map((download) => {
              return getCustomDownloadEntry({ download })
            })}
          </div>
          <MacNativeModelSourceForm onDownload={startRepoDownload} />
        </div>
      </Row>
      {removeCandidate !== null && (
        <ConfirmDialog
          title={`Remove "${removeCandidate.title}"?`}
          message={`The model "${removeCandidate.title}" is deleted from this Mac and stops being available. This cannot be undone.`}
          confirmLabel="Remove"
          onConfirm={() => {
            void confirmRemove()
          }}
          onCancel={() => {
            setRemoveCandidate(null)
          }}
        />
      )}
    </>
  )

  function allowFinishedDownloads(): void {
    const newAllowedModelIds = startedDownloadModelIds.filter((modelId) => {
      return !allowedModels.includes(modelId) && hasOnDiskModel({ modelId })
    })
    if (newAllowedModelIds.length > 0) {
      onChange([...allowedModels, ...newAllowedModelIds])
    }
    const pendingModelIds = startedDownloadModelIds.filter((modelId) => {
      return !allowedModels.includes(modelId)
    })
    if (pendingModelIds.length !== startedDownloadModelIds.length) {
      setStartedDownloadModelIds(pendingModelIds)
    }
  }

  function hasOnDiskModel(params: { modelId: string }): boolean {
    const { modelId } = params

    return onDiskModels.some((model) => {
      return model.id === modelId
    })
  }

  function isDownloadActive(params: { state: MacNativeModelDownloadState }): boolean {
    const { state } = params

    return state === 'queued' || state === 'downloading' || state === 'verifying'
  }

  function isCustomDownloadShown(params: { state: MacNativeModelDownloadState }): boolean {
    const { state } = params

    return isDownloadActive({ state }) || state === 'error'
  }

  function toggleModel(params: { modelId: string }): void {
    const { modelId } = params
    if (allowedModels.includes(modelId)) {
      onChange(
        allowedModels.filter((allowedModelId) => {
          return allowedModelId !== modelId
        }),
      )

      return
    }

    onChange([...allowedModels, modelId])
  }

  function rememberStartedDownload(params: { modelId: string }): void {
    const { modelId } = params
    if (startedDownloadModelIds.includes(modelId)) {
      return
    }

    setStartedDownloadModelIds([...startedDownloadModelIds, modelId])
  }

  function rememberStartedRepoDownload(params: StartedRepoDownload): void {
    setStartedRepoDownloads((previousDownloads) => {
      const otherDownloads = previousDownloads.filter((previousDownload) => {
        return previousDownload.option.modelId !== params.option.modelId
      })

      return [...otherDownloads, params]
    })
  }

  function findStartedRepoDownload(params: { modelId: string }): StartedRepoDownload | undefined {
    const { modelId } = params

    return startedRepoDownloads.find((startedDownload) => {
      return startedDownload.option.modelId === modelId
    })
  }

  function getCatalogModelEntry(params: { model: MacNativeCatalogModel }): React.JSX.Element {
    const { model } = params

    return (
      <div key={model.id} className="flex flex-col">
        {getCatalogModelLine({ model })}
        <p className="px-2 pb-1.5 text-xs leading-relaxed text-text/55">{model.description}</p>
      </div>
    )
  }

  function getCatalogModelLine(params: { model: MacNativeCatalogModel }): React.JSX.Element {
    const { model } = params
    const modelState = getCatalogModelState({ model })

    switch (modelState.state) {
      case 'downloading': {
        return (
          <div className="flex flex-col gap-1 px-2 py-1.5">
            <span className="text-sm break-words selectable">{model.title}</span>
            <MacNativeDownloadProgress
              progress={modelState.download}
              onCancel={() => {
                void cancelModelDownload({ modelId: model.id })
              }}
            />
          </div>
        )
      }
      case 'failed': {
        return (
          <div className="flex flex-col gap-1 px-2 py-1.5">
            <div className="flex items-center gap-2.5 text-sm">
              <span className="min-w-0 flex-1 break-words selectable">{model.title}</span>
              <span className="shrink-0 text-xs text-text/50">{formatSingleton().formatBytes(model.sizeBytes)}</span>
              <button
                type="button"
                onClick={() => {
                  void startCatalogDownload({ model })
                }}
                className={BUTTON_CLASS_NAME}
              >
                <RefreshCw size={12} />
                Retry
              </button>
            </div>
            <p className={ERROR_TEXT_CLASS_NAME}>{modelState.errorMessage}</p>
          </div>
        )
      }
      case 'notDownloaded': {
        return (
          <div className="flex items-center gap-2.5 px-2 py-1.5 text-sm">
            <span className="min-w-0 flex-1 break-words selectable">{model.title}</span>
            <button
              type="button"
              onClick={() => {
                void startCatalogDownload({ model })
              }}
              className={BUTTON_CLASS_NAME}
            >
              <Download size={12} />
              {`Download (${formatSingleton().formatBytes(model.sizeBytes)})`}
            </button>
          </div>
        )
      }
      case 'onDisk': {
        return (
          <MacNativeModelRow
            detail={null}
            isChecked={allowedModels.includes(modelState.model.id)}
            model={modelState.model}
            onRemove={() => {
              setRemoveCandidate(modelState.model)
            }}
            onToggle={() => {
              toggleModel({ modelId: modelState.model.id })
            }}
          />
        )
      }
    }
  }

  function getCatalogModelState(params: { model: MacNativeCatalogModel }): CatalogModelState {
    const { model } = params
    const onDiskModel = onDiskModels.find((candidateModel) => {
      return candidateModel.id === model.id
    })
    if (onDiskModel !== undefined) {
      return { model: onDiskModel, state: 'onDisk' }
    }
    const download = downloads.find((candidateDownload) => {
      return candidateDownload.modelId === model.id
    })
    if (download !== undefined && isDownloadActive({ state: download.state })) {
      return { download, state: 'downloading' }
    }
    if (downloadStartError?.modelId === model.id) {
      return { errorMessage: downloadStartError.errorMessage, state: 'failed' }
    }
    if (download?.state === 'error') {
      return { errorMessage: getReportedDownloadMessage({ download }), state: 'failed' }
    }

    return { state: 'notDownloaded' }
  }

  function getCustomModelRow(params: { model: MacNativeModel }): React.JSX.Element {
    const { model } = params

    return (
      <MacNativeModelRow
        key={model.id}
        detail={model.repoId}
        isChecked={allowedModels.includes(model.id)}
        model={model}
        onRemove={() => {
          setRemoveCandidate(model)
        }}
        onToggle={() => {
          toggleModel({ modelId: model.id })
        }}
      />
    )
  }

  function getCustomDownloadEntry(params: { download: MacNativeModelDownloadProgress }): React.JSX.Element {
    const { download } = params

    return (
      <div key={download.modelId} className="flex flex-col gap-1 px-2 py-1.5">
        <div className="flex items-center gap-2.5 text-sm">
          <span className="min-w-0 flex-1 break-all selectable">{download.modelId}</span>
          {download.state === 'error' && getRetryButton({ modelId: download.modelId })}
        </div>
        {isDownloadActive({ state: download.state }) && (
          <MacNativeDownloadProgress
            progress={download}
            onCancel={() => {
              void cancelModelDownload({ modelId: download.modelId })
            }}
          />
        )}
        {download.state === 'error' && (
          <p className={ERROR_TEXT_CLASS_NAME}>{getReportedDownloadMessage({ download })}</p>
        )}
      </div>
    )
  }

  function getRetryButton(params: { modelId: string }): React.JSX.Element | null {
    const { modelId } = params
    const startedDownload = findStartedRepoDownload({ modelId })
    if (startedDownload === undefined) {
      return null
    }

    return (
      <button
        type="button"
        onClick={() => {
          void retryRepoDownload(startedDownload)
        }}
        className={BUTTON_CLASS_NAME}
      >
        <RefreshCw size={12} />
        Retry
      </button>
    )
  }

  function getReportedDownloadMessage(params: { download: MacNativeModelDownloadProgress }): string {
    const { download } = params

    return ipcError.getMessage({ error: download.errorMessage ?? 'The download failed.' })
  }

  async function startCatalogDownload(params: { model: MacNativeCatalogModel }): Promise<void> {
    const { model } = params
    setActionError(null)
    setDownloadStartError(null)
    rememberStartedDownload({ modelId: model.id })
    try {
      await downloadCatalogModel({ model })
    } catch (error) {
      setDownloadStartError({ errorMessage: ipcError.getMessage({ error }), modelId: model.id })
    }
  }

  async function startRepoDownload(params: StartedRepoDownload): Promise<void> {
    const { option, repoId } = params
    setActionError(null)
    rememberStartedDownload({ modelId: option.modelId })
    rememberStartedRepoDownload(params)
    await downloadRepoModel({ option, repoId })
  }

  async function retryRepoDownload(params: StartedRepoDownload): Promise<void> {
    const { option, repoId } = params
    setActionError(null)
    rememberStartedDownload({ modelId: option.modelId })
    try {
      await downloadRepoModel({ option, repoId })
    } catch (error) {
      setActionError(ipcError.getMessage({ error }))
    }
  }

  async function cancelModelDownload(params: { modelId: string }): Promise<void> {
    const { modelId } = params
    setActionError(null)
    try {
      await cancelDownload({ modelId })
    } catch (error) {
      setActionError(ipcError.getMessage({ error }))
    }
  }

  async function confirmRemove(): Promise<void> {
    if (removeCandidate === null) {
      return
    }
    const { id: modelId } = removeCandidate
    setRemoveCandidate(null)
    setActionError(null)
    try {
      await removeModel({ modelId })
      if (allowedModels.includes(modelId)) {
        onChange(
          allowedModels.filter((allowedModelId) => {
            return allowedModelId !== modelId
          }),
        )
      }
    } catch (error) {
      setActionError(ipcError.getMessage({ error }))
    }
  }
}

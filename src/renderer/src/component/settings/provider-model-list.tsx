import { Plus, RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'

import { api } from '#src/renderer/src/api'
import { Row } from '#src/renderer/src/component/ui/row'
import { llmModelCache } from '#src/renderer/src/lib/llm-model-cache'
import type { LlmModel } from '#src/shared/types'

type FetchedModelList = {
  fetchedModels: LlmModel[]
  hasFetched: boolean
}

type ModelRow = {
  id: string
  isListed: boolean
  name: string
}

export function ProviderModelList(props: {
  allowedModels: string[]
  cacheKey: string
  onChange: (allowedModels: string[]) => void
  providerId: string
}): React.JSX.Element {
  const { allowedModels, cacheKey, onChange, providerId } = props
  const [modelList, setModelList] = useState<FetchedModelList>(() => {
    return readCachedModelList()
  })
  const [isLoading, setIsLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [manualModelId, setManualModelId] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const buttonClassName =
    'inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-mid-gray/40 bg-mid-gray/10 hover:bg-mid-gray/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed'
  const inputClassName =
    'px-3 py-1.5 text-sm rounded-lg border border-mid-gray/40 bg-mid-gray/10 placeholder:text-text/40 focus:outline-none focus:ring-1 focus:ring-logo-primary'
  const rows = listRows({ modelList })
  const matchingRows = filterRowsBySearch({ rows, searchQuery })

  return (
    <Row
      title="Allowed models"
      description="Tick the models the rest of the app may use; nothing else can be picked for a grammar check or an answer. Unticking a model that is a default clears that default."
      isStacked
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-text/55">{getCountLabel({ modelList })}</span>
          <button
            type="button"
            disabled={isLoading}
            onClick={() => {
              void loadModels()
            }}
            className={buttonClassName}
          >
            {getLoadIcon()}
            {getLoadButtonLabel()}
          </button>
        </div>
        {loadError !== null && (
          <p className="text-xs text-amber-700 dark:text-amber-400 break-words selectable">{loadError}</p>
        )}
        {rows.length === 0 && (
          <p className="text-xs text-text/55">No models yet. Load the model list, or add a model id by hand.</p>
        )}
        {rows.length > 0 && (
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-text/40" />
            <input
              type="text"
              aria-label="Search models"
              value={searchQuery}
              placeholder="Search models"
              onChange={(e) => {
                setSearchQuery(e.target.value)
              }}
              className={`${inputClassName} w-full pl-8`}
            />
          </div>
        )}
        {rows.length > 0 && matchingRows.length === 0 && (
          <p className="text-xs text-text/55">No models match "{searchQuery.trim()}".</p>
        )}
        {matchingRows.length > 0 && (
          <div className="flex flex-col gap-0.5 max-h-64 overflow-y-auto">
            {matchingRows.map((row) => {
              return getModelRow({ row })
            })}
          </div>
        )}
        <div className="flex items-center gap-2">
          <input
            type="text"
            aria-label="Model id to allow"
            value={manualModelId}
            placeholder="Add a model id by hand, for example llama3.1:latest"
            onChange={(e) => {
              setManualModelId(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                addManualModel()
              }
            }}
            className={`${inputClassName} flex-1 min-w-0`}
          />
          <button
            type="button"
            disabled={manualModelId.trim() === ''}
            onClick={addManualModel}
            className={`${buttonClassName} shrink-0`}
          >
            <Plus size={12} />
            Add
          </button>
        </div>
      </div>
    </Row>
  )

  function listRows(params: { modelList: FetchedModelList }): ModelRow[] {
    const listedRows = params.modelList.fetchedModels.map((model) => {
      return { id: model.id, isListed: true, name: model.name }
    })
    const listedIds = listedRows.map((row) => {
      return row.id
    })
    const allowedButUnlistedRows = allowedModels
      .filter((modelId) => {
        return !listedIds.includes(modelId)
      })
      .map((modelId) => {
        return { id: modelId, isListed: false, name: modelId }
      })

    return sortRowsByName({ rows: [...allowedButUnlistedRows, ...listedRows] })
  }

  function sortRowsByName(params: { rows: ModelRow[] }): ModelRow[] {
    const { rows } = params

    return [...rows].sort((firstRow, secondRow) => {
      const nameComparison = firstRow.name.localeCompare(secondRow.name)
      if (nameComparison !== 0) {
        return nameComparison
      }

      return firstRow.id.localeCompare(secondRow.id)
    })
  }

  function filterRowsBySearch(params: { rows: ModelRow[]; searchQuery: string }): ModelRow[] {
    const { rows, searchQuery } = params
    const normalizedSearchQuery = searchQuery.trim().toLowerCase()

    return rows.filter((row) => {
      return isRowMatchingSearch({ row, searchQuery: normalizedSearchQuery })
    })
  }

  function isRowMatchingSearch(params: { row: ModelRow; searchQuery: string }): boolean {
    const { row, searchQuery } = params
    if (row.name.toLowerCase().includes(searchQuery)) {
      return true
    }

    return row.id.toLowerCase().includes(searchQuery)
  }

  function getCountLabel(params: { modelList: FetchedModelList }): string {
    if (!params.modelList.hasFetched) {
      return `${String(allowedModels.length)} allowed`
    }

    return `${String(allowedModels.length)} of ${String(rows.length)} allowed`
  }

  function getLoadButtonLabel(): string {
    if (isLoading) {
      return 'Loading…'
    }

    return 'Load models'
  }

  function getLoadIcon(): React.JSX.Element {
    if (isLoading) {
      return <RefreshCw size={12} className="motion-safe:animate-spin" />
    }

    return <RefreshCw size={12} />
  }

  function getModelRow(params: { row: ModelRow }): React.JSX.Element {
    const { row } = params

    return (
      <label
        key={row.id}
        className="flex items-center gap-2.5 text-sm cursor-pointer selectable rounded-lg px-2 py-1.5 hover:bg-mid-gray/10"
      >
        <input
          type="checkbox"
          checked={allowedModels.includes(row.id)}
          onChange={() => {
            toggleModel({ modelId: row.id })
          }}
          className="h-3.5 w-3.5 shrink-0 accent-logo-primary"
        />
        <span className="min-w-0 break-all">{row.name}</span>
        {row.isListed && row.name !== row.id && <span className="text-xs text-text/50 break-all">{row.id}</span>}
        {!row.isListed && modelList.hasFetched && (
          <span className="text-xs text-amber-700 dark:text-amber-400 shrink-0">not listed by the provider</span>
        )}
      </label>
    )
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

  function addManualModel(): void {
    const modelId = manualModelId.trim()
    if (modelId === '') {
      return
    }
    if (!allowedModels.includes(modelId)) {
      onChange([...allowedModels, modelId])
    }
    setSearchQuery('')
    setManualModelId('')
  }

  async function loadModels(): Promise<void> {
    setIsLoading(true)
    setLoadError(null)
    try {
      const fetchedModels = await api.listModels({ providerId })
      llmModelCache.save({ cacheKey, models: fetchedModels })
      setModelList({ fetchedModels, hasFetched: true })
    } catch (error) {
      setLoadError(getLoadErrorMessage({ error }))
    }
    setIsLoading(false)
  }

  function getLoadErrorMessage(params: { error: unknown }): string {
    if (params.error instanceof Error) {
      return params.error.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')
    }

    return String(params.error)
  }

  function readCachedModelList(): FetchedModelList {
    const cachedModels = llmModelCache.list({ cacheKey })

    return { fetchedModels: cachedModels ?? [], hasFetched: cachedModels !== undefined }
  }
}

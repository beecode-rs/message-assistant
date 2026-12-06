import { useLocalModelStore } from '#src/renderer/src/store/local-model'
import { LOCAL_MODEL_CATALOG } from '#src/shared/llm/local-model-catalog'
import type { LocalEngineStatus } from '#src/shared/types'

export function LocalEngineStatusLine(): React.JSX.Element | null {
  const engineStatus = useLocalModelStore((s) => s.engineStatus)

  if (engineStatus === null) {
    return null
  }

  return <p className="px-4 pb-3 text-xs text-text/55 break-words">{getStatusLabel({ engineStatus })}</p>

  function getStatusLabel(params: { engineStatus: LocalEngineStatus }): string {
    const { engineStatus } = params
    if (!engineStatus.isActive || engineStatus.modelId === null) {
      return 'No model is loaded'
    }

    return `In memory: ${getModelName({ modelId: engineStatus.modelId })}`
  }

  function getModelName(params: { modelId: string }): string {
    const { modelId } = params
    const catalogModel = LOCAL_MODEL_CATALOG.find((model) => {
      return model.id === modelId
    })

    return catalogModel?.title ?? modelId
  }
}

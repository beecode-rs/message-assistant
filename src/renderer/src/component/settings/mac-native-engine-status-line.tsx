import { useMacNativeModelStore } from '#src/renderer/src/store/mac-native-model'
import { MAC_NATIVE_MODEL_CATALOG } from '#src/shared/llm/mac-native-model-catalog'
import type { MacNativeEngineStatus } from '#src/shared/types'

export function MacNativeEngineStatusLine(): React.JSX.Element | null {
  const engineStatus = useMacNativeModelStore((s) => s.engineStatus)

  if (engineStatus === null) {
    return null
  }

  return <p className="px-4 pb-3 text-xs text-text/55 break-words">{getStatusLabel({ engineStatus })}</p>

  function getStatusLabel(params: { engineStatus: MacNativeEngineStatus }): string {
    const { engineStatus } = params
    if (!engineStatus.isActive || engineStatus.modelId === null) {
      return 'No model is loaded'
    }

    return `In memory: ${getModelName({ modelId: engineStatus.modelId })}`
  }

  function getModelName(params: { modelId: string }): string {
    const { modelId } = params
    const catalogModel = MAC_NATIVE_MODEL_CATALOG.find((model) => {
      return model.id === modelId
    })

    return catalogModel?.title ?? modelId
  }
}

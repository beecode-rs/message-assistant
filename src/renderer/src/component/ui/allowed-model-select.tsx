import { Select, type SelectOption } from '#src/renderer/src/component/ui/select'
import { useSettingsStore } from '#src/renderer/src/store/settings'
import { LlmProviderUtil } from '#src/shared/llm/llm-provider-util'

export function AllowedModelSelect(props: {
  ariaLabel?: string
  onChange: (modelReference: string) => void
  value: string
}): React.JSX.Element {
  const { ariaLabel, onChange, value } = props
  const settings = useSettingsStore((s) => s.settings)
  const allowedModelReferences = new LlmProviderUtil().listAllowedModelReferences({
    providers: settings?.llmProviders ?? [],
  })

  return (
    <Select
      value={value}
      options={getOptions({ allowedModelReferences, value })}
      onChange={onChange}
      ariaLabel={ariaLabel}
      className="max-w-52 shrink-0 truncate"
    />
  )

  function getOptions(params: { allowedModelReferences: string[]; value: string }): SelectOption<string>[] {
    const { allowedModelReferences, value: modelReference } = params
    const allowedOptions = allowedModelReferences.map((allowedModelReference) => {
      return { label: allowedModelReference, value: allowedModelReference }
    })
    if (modelReference === '') {
      return [getEmptyOption({ hasAllowedModels: allowedOptions.length > 0 }), ...allowedOptions]
    }
    if (allowedModelReferences.includes(modelReference)) {
      return allowedOptions
    }

    return [{ label: `${modelReference} (not allowed)`, value: modelReference }, ...allowedOptions]
  }

  function getEmptyOption(params: { hasAllowedModels: boolean }): SelectOption<string> {
    if (!params.hasAllowedModels) {
      return { label: 'No allowed models. Allow some under Providers.', value: '' }
    }

    return { label: 'Select a model…', value: '' }
  }
}

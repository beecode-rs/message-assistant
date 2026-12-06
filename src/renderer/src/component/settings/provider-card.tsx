import { typeUtil } from '@beecode/msh-util/type-util'
import { Eye, EyeOff, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'

import { ContextTokensInput } from '#src/renderer/src/component/settings/context-tokens-input'
import { MacNativeEngineStatusLine } from '#src/renderer/src/component/settings/mac-native-engine-status-line'
import { MacNativeIdleUnloadInput } from '#src/renderer/src/component/settings/mac-native-idle-unload-input'
import { MacNativeModelManager } from '#src/renderer/src/component/settings/mac-native-model-manager'
import { ProviderModelList } from '#src/renderer/src/component/settings/provider-model-list'
import { ThinkingToggle } from '#src/renderer/src/component/settings/thinking-toggle'
import { ConfirmDialog } from '#src/renderer/src/component/ui/confirm-dialog'
import { ExpandChevron } from '#src/renderer/src/component/ui/expand-chevron'
import { Row } from '#src/renderer/src/component/ui/row'
import { Select, type SelectOption } from '#src/renderer/src/component/ui/select'
import { useMacNativeModelStore } from '#src/renderer/src/store/mac-native-model'
import { LlmProviderUtil } from '#src/shared/llm/llm-provider-util'
import { LlmProviderEndpoint, LlmProviderKind, type LlmProviderSettings } from '#src/shared/types'

export function ProviderCard(props: {
  onChange: (provider: LlmProviderSettings) => void
  onRemove: () => void
  provider: LlmProviderSettings
  providers: LlmProviderSettings[]
}): React.JSX.Element {
  const { onChange, onRemove, provider, providers } = props
  const capabilities = useMacNativeModelStore((s) => s.capabilities)
  const [draftName, setDraftName] = useState(provider.name)
  const [nameError, setNameError] = useState<string | null>(null)
  const [isApiKeyVisible, setIsApiKeyVisible] = useState(false)
  const [isExpanded, setIsExpanded] = useState(false)
  const [isRemoveConfirmVisible, setIsRemoveConfirmVisible] = useState(false)
  const [isCustomUrlSelected, setIsCustomUrlSelected] = useState(false)
  const llmProviderUtil = new LlmProviderUtil()
  const endpoints = llmProviderUtil.listEndpoints({ kind: provider.kind })
  const hasEndpointChoice = endpoints.length > 1
  const isMacNativeSupported = capabilities?.isMacNativeLlmSupported ?? false
  const macNativeUnsupportedReason = getMacNativeUnsupportedReason()
  const selectedEndpoint = getSelectedEndpoint()
  const bodyId = `${provider.id}-body`
  const modelListCacheKey = `${provider.id}:${provider.kind}:${provider.baseUrl}`
  const inputClassName =
    'px-3 py-1.5 text-sm rounded-lg border border-mid-gray/40 bg-mid-gray/10 placeholder:text-text/40 focus:outline-none focus:ring-1 focus:ring-logo-primary'
  const iconButtonClassName = 'p-1.5 rounded-md text-text/60 hover:text-text hover:bg-mid-gray/20 transition-colors'

  useEffect(() => {
    setDraftName(provider.name)
  }, [provider.name])

  return (
    <>
      <div className="rounded-xl border border-mid-gray/30 bg-mid-gray/5 divide-y divide-mid-gray/15 overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-expanded={isExpanded}
              aria-controls={bodyId}
              aria-label={getExpandButtonLabel({ isExpanded })}
              title={getExpandButtonLabel({ isExpanded })}
              onClick={toggleExpanded}
              className={`${iconButtonClassName} shrink-0`}
            >
              <ExpandChevron isExpanded={isExpanded} />
            </button>
            <input
              type="text"
              aria-label="Provider name"
              aria-invalid={nameError !== null}
              title="Provider name. It must be unique and is part of every model name, as name/model."
              value={draftName}
              onChange={(e) => {
                setDraftName(e.target.value)
                setNameError(null)
              }}
              onBlur={commitDraftName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur()
                }
              }}
              className={getNameInputClassName()}
            />
            <Select
              value={provider.kind}
              options={getKindOptions()}
              onChange={(kind) => {
                onChange({ ...provider, kind })
              }}
              ariaLabel="Provider type"
            />
          </div>
          <button
            type="button"
            aria-label={`Remove provider ${provider.name}`}
            title="Remove provider"
            onClick={() => {
              setIsRemoveConfirmVisible(true)
            }}
            className={`${iconButtonClassName} hover:text-red-500`}
          >
            <Trash2 size={14} />
          </button>
        </div>
        {nameError !== null && <p className="px-4 py-2 text-xs text-red-500">{nameError}</p>}
        {macNativeUnsupportedReason !== null && (
          <p className="px-4 py-2 text-xs text-amber-700 dark:text-amber-400 break-words selectable">
            {macNativeUnsupportedReason}
          </p>
        )}
        <div id={bodyId} hidden={!isExpanded} className="divide-y divide-mid-gray/15">
          {provider.kind !== LlmProviderKind.MAC_NATIVE && (
            <Row title="API URL" description={getUrlDescription()}>
              <div className="flex items-center gap-2">
                {hasEndpointChoice && (
                  <Select
                    value={selectedEndpoint}
                    options={getEndpointOptions()}
                    onChange={selectEndpoint}
                    ariaLabel="Provider API URL type"
                  />
                )}
                {isUrlInputShown() && (
                  <input
                    type="text"
                    aria-label="Provider API URL"
                    value={provider.baseUrl}
                    placeholder={llmProviderUtil.getDefaultBaseUrl({ kind: provider.kind })}
                    onChange={(e) => {
                      onChange({ ...provider, baseUrl: e.target.value })
                    }}
                    className={`${inputClassName} w-64`}
                  />
                )}
              </div>
            </Row>
          )}
          {llmProviderUtil.hasContextTokens({ kind: provider.kind }) && (
            <ContextTokensInput
              valueTokens={llmProviderUtil.resolveContextTokens({ provider })}
              onChangeTokens={(contextTokens) => {
                onChange(llmProviderUtil.withContextTokens({ contextTokens, provider }))
              }}
            />
          )}
          {llmProviderUtil.hasIdleUnloadSeconds({ kind: provider.kind }) && (
            <div>
              <MacNativeIdleUnloadInput
                valueSeconds={llmProviderUtil.resolveIdleUnloadSeconds({ provider })}
                onChangeSeconds={(idleUnloadSeconds) => {
                  onChange(llmProviderUtil.withIdleUnloadSeconds({ idleUnloadSeconds, provider }))
                }}
              />
              <MacNativeEngineStatusLine />
            </div>
          )}
          {llmProviderUtil.hasThinking({ kind: provider.kind }) && (
            <ThinkingToggle
              isEnabled={llmProviderUtil.isThinkingEnabled({ provider })}
              kind={provider.kind}
              onChangeEnabled={(isThinkingEnabled) => {
                onChange({ ...provider, isThinkingEnabled })
              }}
            />
          )}
          {llmProviderUtil.hasApiKey({ kind: provider.kind }) && (
            <Row title="API key" description="Stored locally in settings.json.">
              <div className="flex items-center gap-1.5">
                <input
                  type={getApiKeyInputType({ isVisible: isApiKeyVisible })}
                  aria-label="Provider API key"
                  value={provider.apiKey}
                  onChange={(e) => {
                    onChange({ ...provider, apiKey: e.target.value })
                  }}
                  className={`${inputClassName} w-56`}
                />
                <button
                  type="button"
                  title={getApiKeyToggleTitle({ isVisible: isApiKeyVisible })}
                  onClick={() => {
                    setIsApiKeyVisible((isVisible) => {
                      return !isVisible
                    })
                  }}
                  className={iconButtonClassName}
                >
                  {getApiKeyToggleIcon({ isVisible: isApiKeyVisible })}
                </button>
              </div>
            </Row>
          )}
          {getModelManager()}
        </div>
      </div>
      {isRemoveConfirmVisible && (
        <ConfirmDialog
          title={`Remove "${provider.name}"?`}
          message={`Removes the provider "${provider.name}". Its models stop being available for grammar checks and answers, and a default that used one of them is cleared. This cannot be undone.`}
          confirmLabel="Remove"
          onConfirm={() => {
            setIsRemoveConfirmVisible(false)
            onRemove()
          }}
          onCancel={() => {
            setIsRemoveConfirmVisible(false)
          }}
        />
      )}
    </>
  )

  function toggleExpanded(): void {
    setIsExpanded((isCurrentlyExpanded) => {
      return !isCurrentlyExpanded
    })
  }

  function getExpandButtonLabel(params: { isExpanded: boolean }): string {
    if (params.isExpanded) {
      return `Collapse provider ${provider.name}`
    }

    return `Expand provider ${provider.name}`
  }

  function getKindOptions(): SelectOption<LlmProviderKind>[] {
    const supportedKinds = llmProviderUtil.listProviderKinds({ isMacNativeSupported })
    const kinds = Object.values(LlmProviderKind).filter((kind) => {
      return kind === provider.kind || supportedKinds.includes(kind)
    })

    return kinds.map((kind) => {
      return { label: llmProviderUtil.getProviderKindLabel({ kind }), value: kind }
    })
  }

  function getMacNativeUnsupportedReason(): string | null {
    if (provider.kind !== LlmProviderKind.MAC_NATIVE || capabilities === null) {
      return null
    }
    if (capabilities.isMacNativeLlmSupported) {
      return null
    }

    return capabilities.macNativeLlmUnsupportedReason
  }

  function getModelManager(): React.JSX.Element {
    if (provider.kind === LlmProviderKind.MAC_NATIVE) {
      return (
        <MacNativeModelManager
          allowedModels={provider.allowedModels}
          onChange={(allowedModels) => {
            onChange({ ...provider, allowedModels })
          }}
          providerName={provider.name}
        />
      )
    }

    return (
      <ProviderModelList
        key={modelListCacheKey}
        allowedModels={provider.allowedModels}
        cacheKey={modelListCacheKey}
        providerId={provider.id}
        onChange={(allowedModels) => {
          onChange({ ...provider, allowedModels })
        }}
      />
    )
  }

  function getSelectedEndpoint(): LlmProviderEndpoint {
    if (isCustomUrlSelected) {
      return LlmProviderEndpoint.CUSTOM
    }

    return llmProviderUtil.findEndpoint({ baseUrl: provider.baseUrl, kind: provider.kind })
  }

  function getEndpointOptions(): SelectOption<LlmProviderEndpoint>[] {
    const endpointOptions = endpoints.map((endpoint) => {
      return { label: endpoint.label, value: endpoint.endpoint }
    })
    const customOption: SelectOption<LlmProviderEndpoint> = { label: 'Custom', value: LlmProviderEndpoint.CUSTOM }

    return [...endpointOptions, customOption]
  }

  function selectEndpoint(endpoint: LlmProviderEndpoint): void {
    const isCustom = endpoint === LlmProviderEndpoint.CUSTOM
    setIsCustomUrlSelected(isCustom)
    if (isCustom) {
      return
    }
    onChange({
      ...provider,
      baseUrl: llmProviderUtil.getEndpointBaseUrl({ endpoint, kind: provider.kind }),
    })
  }

  function isUrlInputShown(): boolean {
    if (!hasEndpointChoice) {
      return true
    }

    return selectedEndpoint === LlmProviderEndpoint.CUSTOM
  }

  function getUrlDescription(): string {
    if (!hasEndpointChoice) {
      return 'Leave empty to use the provider default.'
    }

    return getEndpointDescription()
  }

  function getEndpointDescription(): string {
    switch (selectedEndpoint) {
      case LlmProviderEndpoint.DEFAULT: {
        return 'For standard API keys (pay-as-you-go or a usage bundle).'
      }
      case LlmProviderEndpoint.CODING_PLAN: {
        return 'For GLM Coding Plan keys, so calls use the plan quota.'
      }
      case LlmProviderEndpoint.CUSTOM: {
        return 'Enter the full base URL, or leave empty to use the default one.'
      }
      default: {
        throw typeUtil.exhaustiveError('ProviderCard.getEndpointDescription', selectedEndpoint)
      }
    }
  }

  function getNameInputClassName(): string {
    if (nameError !== null) {
      return `${inputClassName} w-52 border-red-500/70`
    }

    return `${inputClassName} w-52`
  }

  function commitDraftName(): void {
    const name = draftName.trim()
    const errorMessage = getNameError({ name })
    setNameError(errorMessage)
    if (errorMessage !== null) {
      setDraftName(provider.name)

      return
    }
    setDraftName(name)
    if (name !== provider.name) {
      onChange({ ...provider, name })
    }
  }

  function getNameError(params: { name: string }): string | null {
    const { name } = params
    if (!llmProviderUtil.isProviderNameValid({ name })) {
      return 'The name cannot be empty or contain "/". It was not saved.'
    }
    const otherProviders = providers.filter((otherProvider) => {
      return otherProvider.id !== provider.id
    })
    if (llmProviderUtil.isProviderNameTaken({ name, providers: otherProviders })) {
      return 'Another provider already uses this name. It was not saved.'
    }

    return null
  }

  function getApiKeyInputType(params: { isVisible: boolean }): string {
    if (params.isVisible) {
      return 'text'
    }

    return 'password'
  }

  function getApiKeyToggleTitle(params: { isVisible: boolean }): string {
    if (params.isVisible) {
      return 'Hide API key'
    }

    return 'Show API key'
  }

  function getApiKeyToggleIcon(params: { isVisible: boolean }): React.JSX.Element {
    if (params.isVisible) {
      return <EyeOff size={14} />
    }

    return <Eye size={14} />
  }
}

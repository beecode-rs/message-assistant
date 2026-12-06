import { Plus } from 'lucide-react'

import { ProviderCard } from '#src/renderer/src/component/settings/provider-card'
import { useMacNativeModelStore } from '#src/renderer/src/store/mac-native-model'
import { useSettingsStore } from '#src/renderer/src/store/settings'
import { LlmProviderUtil } from '#src/shared/llm/llm-provider-util'
import { type LlmProviderKind, type LlmProviderSettings } from '#src/shared/types'

export function GeneralTabProvider(): React.JSX.Element {
  const capabilities = useMacNativeModelStore((s) => s.capabilities)
  const settings = useSettingsStore((s) => s.settings)
  const update = useSettingsStore((s) => s.update)
  const llmProviderUtil = new LlmProviderUtil()
  const isMacNativeSupported = capabilities?.isMacNativeLlmSupported ?? false
  const addProviderButtonClassName =
    'inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-mid-gray/40 bg-mid-gray/10 hover:bg-mid-gray/20 transition-colors'

  if (!settings) {
    return <></>
  }

  return (
    <section className="w-full">
      <h2 className="text-sm font-semibold mb-1 px-1">Providers</h2>
      <p className="text-xs text-text/55 mb-2 px-1">
        Every provider is a named connection, and each needs a unique name. Allow the models you want to use; in the
        rest of the app they appear as provider name/model.
      </p>
      <div className="flex flex-col gap-3">
        {settings.llmProviders.map((provider) => {
          return (
            <ProviderCard
              key={provider.id}
              provider={provider}
              providers={settings.llmProviders}
              onChange={(nextProvider) => {
                void update({ llmProviders: replaceProvider({ nextProvider, providers: settings.llmProviders }) })
              }}
              onRemove={() => {
                void update({
                  llmProviders: removeProvider({ providerId: provider.id, providers: settings.llmProviders }),
                })
              }}
            />
          )
        })}
        {settings.llmProviders.length === 0 && (
          <div className="rounded-xl border border-mid-gray/30 bg-mid-gray/5 p-4 text-sm text-text/70">
            No providers yet. Add one below.
          </div>
        )}
        <div className="flex items-center gap-2 px-1 pt-1">
          <span className="text-xs text-text/55">Add provider</span>
          {llmProviderUtil.listProviderKinds({ isMacNativeSupported }).map((kind) => {
            return (
              <button
                key={kind}
                type="button"
                onClick={() => {
                  addProvider({ kind, providers: settings.llmProviders })
                }}
                className={addProviderButtonClassName}
              >
                <Plus size={12} />
                {llmProviderUtil.getProviderKindLabel({ kind })}
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )

  function addProvider(params: { kind: LlmProviderKind; providers: LlmProviderSettings[] }): void {
    const { kind, providers } = params
    const baseName = llmProviderUtil.getProviderKindLabel({ kind })

    void update({
      llmProviders: [
        ...providers,
        {
          allowedModels: [],
          apiKey: '',
          baseUrl: '',
          id: crypto.randomUUID(),
          kind,
          name: llmProviderUtil.suggestUniqueProviderName({ baseName, providers }),
        },
      ],
    })
  }

  function replaceProvider(params: {
    nextProvider: LlmProviderSettings
    providers: LlmProviderSettings[]
  }): LlmProviderSettings[] {
    const { nextProvider, providers } = params

    return providers.map((provider) => {
      if (provider.id === nextProvider.id) {
        return nextProvider
      }

      return provider
    })
  }

  function removeProvider(params: { providerId: string; providers: LlmProviderSettings[] }): LlmProviderSettings[] {
    const { providerId, providers } = params

    return providers.filter((provider) => {
      return provider.id !== providerId
    })
  }
}

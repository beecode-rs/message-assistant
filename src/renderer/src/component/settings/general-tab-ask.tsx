import { PromptRow } from '#src/renderer/src/component/settings/prompt-row'
import { ResponseTimeoutInput } from '#src/renderer/src/component/settings/response-timeout-input'
import { ShowResponseTimeToggle } from '#src/renderer/src/component/settings/show-response-time-toggle'
import { AllowedModelSelect } from '#src/renderer/src/component/ui/allowed-model-select'
import { Row } from '#src/renderer/src/component/ui/row'
import { SettingsGroup } from '#src/renderer/src/component/ui/settings-group'
import { ShortcutInput } from '#src/renderer/src/component/ui/shortcut-input'
import { hasShortcutConflict } from '#src/renderer/src/lib/shortcut-conflict'
import { useSettingsStore } from '#src/renderer/src/store/settings'
import { DEFAULT_ASK_PROMPT } from '#src/shared/ask/prompt-default'

export function GeneralTabAsk(): React.JSX.Element {
  const settings = useSettingsStore((s) => s.settings)
  const update = useSettingsStore((s) => s.update)

  if (!settings) {
    return <></>
  }

  const shortcutAccelerators = [settings.grammarShortcut, settings.askShortcut]

  return (
    <>
      <SettingsGroup title="Shortcut" description="Turn the selected or copied text into a professional answer.">
        <Row title="Ask shortcut" description="Opens the answer popup for the selected or copied text.">
          <ShortcutInput
            value={settings.askShortcut}
            hasConflict={hasShortcutConflict({
              accelerators: shortcutAccelerators,
              value: settings.askShortcut,
            })}
            onChange={(accel) => {
              void update({ askShortcut: accel })
            }}
          />
        </Row>
      </SettingsGroup>

      <SettingsGroup
        title="Model"
        description="The default for every answer. Another allowed model can be picked in the popup for a single answer; models are allowed under Providers."
      >
        <Row title="Ask model" isStacked>
          <AllowedModelSelect
            ariaLabel="Ask model"
            value={settings.askLlmModel}
            onChange={(modelReference) => {
              void update({ askLlmModel: modelReference })
            }}
          />
        </Row>
        <ResponseTimeoutInput
          ariaLabel="Ask response timeout"
          valueMs={settings.askResponseTimeoutMs}
          onChangeMs={(ms) => {
            void update({ askResponseTimeoutMs: ms })
          }}
        />
        <ShowResponseTimeToggle
          isEnabled={settings.shouldShowResponseTime}
          onChangeEnabled={(isEnabled) => {
            void update({ shouldShowResponseTime: isEnabled })
          }}
        />
      </SettingsGroup>

      <SettingsGroup
        title="Prompt"
        description="Leave empty to use the built-in prompt. Your prompt fully replaces the built-in one."
      >
        <PromptRow
          label="Ask system prompt"
          onChange={(value) => {
            void update({ askPrompt: value })
          }}
          onReset={() => {
            void update({ askPrompt: '' })
          }}
          placeholder={DEFAULT_ASK_PROMPT}
          value={settings.askPrompt}
        />
      </SettingsGroup>
    </>
  )
}

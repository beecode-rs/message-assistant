import { PromptRow } from '#src/renderer/src/component/settings/prompt-row'
import { ResponseTimeoutInput } from '#src/renderer/src/component/settings/response-timeout-input'
import { ShowResponseTimeToggle } from '#src/renderer/src/component/settings/show-response-time-toggle'
import { AllowedModelSelect } from '#src/renderer/src/component/ui/allowed-model-select'
import { Row } from '#src/renderer/src/component/ui/row'
import { SettingsGroup } from '#src/renderer/src/component/ui/settings-group'
import { ShortcutInput } from '#src/renderer/src/component/ui/shortcut-input'
import { Toggle } from '#src/renderer/src/component/ui/toggle'
import { hasShortcutConflict } from '#src/renderer/src/lib/shortcut-conflict'
import { useSettingsStore } from '#src/renderer/src/store/settings'
import { DEFAULT_GRAMMAR_PROMPT_EN, DEFAULT_GRAMMAR_PROMPT_SR } from '#src/shared/grammar/prompt-default'

export function GeneralTabGrammar(): React.JSX.Element {
  const settings = useSettingsStore((s) => s.settings)
  const update = useSettingsStore((s) => s.update)

  if (!settings) {
    return <></>
  }

  const shortcutAccelerators = [settings.grammarShortcut, settings.askShortcut]

  return (
    <>
      <SettingsGroup title="Shortcut" description="Grab the selected text and review the corrections in a popup.">
        <Row title="Check selection shortcut" description="Opens the grammar popup with the checked selection.">
          <ShortcutInput
            value={settings.grammarShortcut}
            hasConflict={hasShortcutConflict({
              accelerators: shortcutAccelerators,
              value: settings.grammarShortcut,
            })}
            onChange={(accel) => {
              void update({ grammarShortcut: accel })
            }}
          />
        </Row>
      </SettingsGroup>

      <SettingsGroup
        title="Model"
        description="The default for every grammar check. Another allowed model can be picked in the popup for a single check; models are allowed under Providers."
      >
        <Row title="Grammar model" isStacked>
          <AllowedModelSelect
            ariaLabel="Grammar model"
            value={settings.grammarLlmModel}
            onChange={(modelReference) => {
              void update({ grammarLlmModel: modelReference })
            }}
          />
        </Row>
        <ResponseTimeoutInput
          ariaLabel="Grammar response timeout"
          valueMs={settings.grammarResponseTimeoutMs}
          onChangeMs={(ms) => {
            void update({ grammarResponseTimeoutMs: ms })
          }}
        />
        <ShowResponseTimeToggle
          isEnabled={settings.shouldShowResponseTime}
          onChangeEnabled={(isEnabled) => {
            void update({ shouldShowResponseTime: isEnabled })
          }}
        />
      </SettingsGroup>

      <SettingsGroup title="Serbian diacritics">
        <Row
          title="Fix Serbian diacritics (Milos → Miloš)"
          description="When off, ASCII spellings (s/c/z/dj) are kept and not flagged."
        >
          <Toggle
            checked={settings.shouldFixSerbianDiacritics}
            onChange={(v) => {
              void update({ shouldFixSerbianDiacritics: v })
            }}
            ariaLabel="Fix Serbian diacritics"
          />
        </Row>
      </SettingsGroup>

      <SettingsGroup
        title="Prompts"
        description="Leave empty to use the built-in prompt. Your prompt fully replaces the built-in one; the Serbian
        diacritics setting is always appended for Serbian."
      >
        <PromptRow
          label="English system prompt"
          onChange={(value) => {
            void update({ grammarPromptEn: value })
          }}
          onReset={() => {
            void update({ grammarPromptEn: '' })
          }}
          placeholder={DEFAULT_GRAMMAR_PROMPT_EN}
          value={settings.grammarPromptEn}
        />
        <PromptRow
          label="Serbian system prompt"
          onChange={(value) => {
            void update({ grammarPromptSr: value })
          }}
          onReset={() => {
            void update({ grammarPromptSr: '' })
          }}
          placeholder={DEFAULT_GRAMMAR_PROMPT_SR}
          value={settings.grammarPromptSr}
        />
      </SettingsGroup>
    </>
  )
}

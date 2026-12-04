import { LogLevel } from '@beecode/msh-logger'
import { singletonPattern } from '@beecode/msh-util/singleton/pattern'
import { app } from 'electron'

import packageJson from '#packageJson' with { type: 'json' }
import { objectUtil } from '#src/main/util/object-util'
import { LLM_RESPONSE_TIMEOUT_DEFAULT_MS, OLLAMA_CONTEXT_TOKENS_DEFAULT } from '#src/shared/llm/llm-defaults'
import { LlmProviderUtil } from '#src/shared/llm/llm-provider-util'
import { LlmProviderKind, type Settings } from '#src/shared/types'

export const APP_NAME = 'Message Assistant'

function appDisplayName(): string {
  if (app.isPackaged) {
    return APP_NAME
  }

  return `${APP_NAME} (dev)`
}

export const APP_DISPLAY_NAME = appDisplayName()

export const constant = singletonPattern(() => {
  const currentSettingsSchemaVersion = 6
  const defaultSettings: Settings = {
    askLlmModel: '',
    askPrompt: '',
    askResponseTimeoutMs: LLM_RESPONSE_TIMEOUT_DEFAULT_MS,
    askShortcut: 'CommandOrControl+Shift+A',
    grammarLlmModel: '',
    grammarPromptEn: '',
    grammarPromptSr: '',
    grammarResponseTimeoutMs: LLM_RESPONSE_TIMEOUT_DEFAULT_MS,
    grammarShortcut: 'CommandOrControl+Shift+G',
    llmProviders: [
      {
        allowedModels: [],
        apiKey: '',
        baseUrl: '',
        id: 'default',
        kind: LlmProviderKind.OLLAMA,
        name: new LlmProviderUtil().getProviderKindLabel({ kind: LlmProviderKind.OLLAMA }),
        ollama: { contextTokens: OLLAMA_CONTEXT_TOKENS_DEFAULT },
      },
    ],
    schemaVersion: currentSettingsSchemaVersion,
    shouldCloseToTray: false,
    shouldFixSerbianDiacritics: true,
    shouldLaunchAtLogin: false,
    shouldStartHidden: true,
    theme: 'system',
  }

  return objectUtil.deepFreeze({
    ask: {
      maxTextChars: 12000,
    },
    grammar: {
      maxTextChars: 12000,
    },
    llm: {
      bodyExcerptChars: 200,
      listTimeoutMs: 10000,
    },
    localNetwork: {
      probePort: 9,
      probeTimeoutMs: 2000,
    },
    logger: {
      defaultLogLevel: LogLevel.INFO,
    },
    macPermissions: {
      accessibilitySettingsUrl:
        'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Accessibility',
      accessibilityTccService: 'Accessibility',
      automationSettingsUrl:
        'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Automation',
      automationTccService: 'AppleEvents',
      fallbackBundleId: 'com.message-assistant.app',
    },
    mainWindow: {
      darkBackground: '#101816',
      lightBackground: '#F4F7F5',
    },
    projectName: packageJson.name,
    projectVersion: packageJson.version,
    settings: {
      currentSchemaVersion: currentSettingsSchemaVersion,
      defaultSettings,
    },
    textSelection: {
      copyPollStepMs: 10,
      copyTimeoutMs: 1000,
      permissionDeniedMarkers: ['-1743', 'not authorized', 'assistive', 'apple events', 'not allowed'],
    },
    update: {
      checkTimeoutMs: 10000,
      latestReleaseApiUrl: 'https://api.github.com/repos/PLACEHOLDER/message-assistant/releases/latest',
    },
  })
})

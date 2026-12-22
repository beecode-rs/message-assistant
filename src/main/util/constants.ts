import { LogLevel } from '@beecode/msh-logger'
import { singletonPattern } from '@beecode/msh-util/singleton/pattern'
import { app } from 'electron'

import packageJson from '#packageJson' with { type: 'json' }
import { objectUtil } from '#src/main/util/object-util'
import { CONTEXT_TOKENS_DEFAULT, LLM_RESPONSE_TIMEOUT_DEFAULT_MS } from '#src/shared/llm/llm-defaults'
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
        ollama: { contextTokens: CONTEXT_TOKENS_DEFAULT },
      },
    ],
    schemaVersion: currentSettingsSchemaVersion,
    shouldCloseToTray: false,
    shouldFixSerbianDiacritics: true,
    shouldLaunchAtLogin: false,
    shouldShowResponseTime: false,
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
      zai: {
        forcedThinkingMinGlmVersion: { major: 5, minor: 3 },
        thinkingMinGlmVersion: { major: 4, minor: 5 },
      },
    },
    localLlm: {
      downloadIdleTimeoutMs: 30000,
      downloadProgressIntervalMs: 500,
      downloadStallCheckIntervalMs: 5000,
      engineReadyTimeoutMs: 180000,
      engineReasoningBudget: { disabled: 0, unlimited: -1 },
      engineStopTimeoutMs: 5000,
      healthPollIntervalMs: 250,
      healthRequestTimeoutMs: 5000,
      host: '127.0.0.1',
      huggingFaceApiBaseUrl: 'https://huggingface.co/api/models',
      huggingFaceRequestTimeoutMs: 30000,
      huggingFaceResolveBaseUrl: 'https://huggingface.co',
      idleUnloadOnBatteryMaxSeconds: 30,
      requestTemperature: 0,
      resourcesFolderName: 'llama-cpp',
      serverFileName: 'llama-server',
      serverPidFileName: 'llama-server.pid',
      staleServerExitTimeoutMs: 3000,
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
      probeTimeoutMs: 30000,
    },
    mainWindow: {
      darkBackground: '#101816',
      lightBackground: '#F4F7F5',
    },
    power: {
      downloadResumeDelayMs: 5000,
    },
    projectName: packageJson.name,
    projectVersion: packageJson.version,
    settings: {
      currentSchemaVersion: currentSettingsSchemaVersion,
      defaultSettings,
      legacyLocalProvider: {
        kind: 'MAC_NATIVE',
        name: 'Mac native',
        optionsKey: 'macNative',
      },
    },
    textSelection: {
      copyPollStepMs: 10,
      copyTimeoutMs: 1000,
      permissionDeniedMarkers: ['-1743', 'not authorized', 'assistive', 'apple events', 'not allowed'],
      selfCopyingApp: {
        bundleIds: ['com.tmux-companion.app'],
        copyTimeoutMs: 300,
      },
    },
    update: {
      checkTimeoutMs: 10000,
      downloadIdleTimeoutMs: 30000,
      downloadProgressIntervalMs: 500,
      downloadStallCheckIntervalMs: 5000,
      latestReleaseApiUrl: 'https://api.github.com/repos/beecode-rs/message-assistant/releases/latest',
    },
  })
})

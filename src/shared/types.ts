export type ThemePreference = 'system' | 'light' | 'dark'

export interface Settings {
  askLlmModel: string
  askPrompt: string
  askResponseTimeoutMs: number
  askShortcut: string
  grammarLlmModel: string
  grammarPromptEn: string
  grammarPromptSr: string
  grammarResponseTimeoutMs: number
  grammarShortcut: string
  llmProviders: LlmProviderSettings[]
  schemaVersion: number
  shouldCloseToTray: boolean
  shouldFixSerbianDiacritics: boolean
  shouldLaunchAtLogin: boolean
  shouldShowResponseTime: boolean
  shouldStartHidden: boolean
  theme: ThemePreference
}

export enum LlmProviderKind {
  ANTHROPIC = 'ANTHROPIC',
  LOCAL = 'LOCAL',
  OLLAMA = 'OLLAMA',
  Z_AI = 'Z_AI',
}

export enum LlmProviderEndpoint {
  CODING_PLAN = 'CODING_PLAN',
  CUSTOM = 'CUSTOM',
  DEFAULT = 'DEFAULT',
}

export interface LlmProviderSettings {
  apiKey: string
  allowedModels: string[]
  baseUrl: string
  id: string
  isThinkingEnabled?: boolean
  kind: LlmProviderKind
  local?: { contextTokens: number; idleUnloadSeconds: number }
  name: string
  ollama?: { contextTokens: number }
}

export interface LlmProviderEndpointOption {
  baseUrl: string
  endpoint: LlmProviderEndpoint
  label: string
}

export interface LlmModel {
  id: string
  name: string
}

export interface LlmModelReferenceParts {
  modelId: string
  providerName: string
}

export interface LlmAllowedModel {
  modelId: string
  provider: LlmProviderSettings
}

export type LocalModelDownloadState = 'cancelled' | 'downloading' | 'done' | 'error' | 'queued' | 'verifying'

export interface LocalCatalogModel {
  description: string
  id: string
  repoId: string
  sizeBytes: number
  title: string
  weightPath: string
}

export interface LocalModel {
  id: string
  repoId: string
  sizeBytes: number
  title: string
}

export interface LocalModelDownloadOption {
  modelId: string
  sizeBytes: number
  title: string
  weightPath: string
}

export interface LocalModelRepo {
  options: LocalModelDownloadOption[]
  repoId: string
}

export interface LocalModelDownloadProgress {
  errorMessage: string | null
  modelId: string
  receivedBytes: number
  repoId: string
  state: LocalModelDownloadState
  totalBytes: number
  weightPath: string
}

export interface LocalEngineStatus {
  isActive: boolean
  modelId: string | null
}

export interface AppCapabilities {
  isLocalLlmSupported: boolean
  localLlmUnsupportedReason: string | null
}

export enum MacPermission {
  ACCESSIBILITY = 'ACCESSIBILITY',
  AUTOMATION = 'AUTOMATION',
}

export interface MacPermissionReport {
  isDevBuild: boolean
  missingMacPermissions: MacPermission[]
}

export interface MacPermissionResetResult {
  errorMessage: string | null
  success: boolean
}

export interface GrammarIssue {
  explanation: string
  isIgnored: boolean
  /**
   * Start offset of this issue's span in `correctedText`: the `suggestion` text while applied,
   * the `original` text while ignored. Null when the span cannot be located, which makes the
   * issue non-reversible in the UI.
   */
  location: number | null
  original: string
  suggestion: string
}

export interface GrammarCheckResult {
  langCode: string
  correctedText: string
  generationDurationMs: number
  issues: GrammarIssue[]
  model: string
}

export enum GrammarCheckState {
  IDLE = 'IDLE',
  GRABBING = 'GRABBING',
  CHECKING = 'CHECKING',
  DONE = 'DONE',
  ERROR = 'ERROR',
  CANCELLED = 'CANCELLED',
}

export type GrammarCheckSettledStatus =
  | { state: GrammarCheckState.IDLE }
  | { state: GrammarCheckState.DONE; result: GrammarCheckResult }
  | { state: GrammarCheckState.ERROR; error: string }

export type GrammarCheckStatus =
  | GrammarCheckSettledStatus
  | { state: GrammarCheckState.GRABBING }
  | { state: GrammarCheckState.CHECKING; model: string }

export interface GrammarCheckCancelledStatus {
  restored: GrammarCheckSettledStatus
  state: GrammarCheckState.CANCELLED
}

export type GrammarCheckStatusEvent = GrammarCheckStatus | GrammarCheckCancelledStatus

export interface AskResult {
  answer: string
  generationDurationMs: number
  langCode: string
  model: string
  question: string
}

export enum AskState {
  IDLE = 'IDLE',
  CAPTURING = 'CAPTURING',
  CAPTURED = 'CAPTURED',
  ANSWERING = 'ANSWERING',
  ERROR = 'ERROR',
  DONE = 'DONE',
  CANCELLED = 'CANCELLED',
}

export enum AskTone {
  PROFESSIONAL = 'PROFESSIONAL',
  POLITE = 'POLITE',
  FRIENDLY = 'FRIENDLY',
  CASUAL = 'CASUAL',
  DIRECT = 'DIRECT',
  EMPATHETIC = 'EMPATHETIC',
}

export type AskSettledStatus =
  | { state: AskState.IDLE }
  | { state: AskState.CAPTURED; model: string; question: string }
  | { state: AskState.ERROR; error: string }
  | { state: AskState.DONE; result: AskResult }

export type AskStatus =
  AskSettledStatus | { state: AskState.CAPTURING; model: string } | { state: AskState.ANSWERING; model: string }

export interface AskCancelledStatus {
  restored: AskSettledStatus
  state: AskState.CANCELLED
}

export type AskStatusEvent = AskStatus | AskCancelledStatus

export type UpdateCheckState = 'idle' | 'checking' | 'upToDate' | 'updateAvailable' | 'error'

export enum UpdateErrorKind {
  HTTP_ERROR = 'HTTP_ERROR',
  INVALID_RESPONSE = 'INVALID_RESPONSE',
  NETWORK = 'NETWORK',
  RATE_LIMITED = 'RATE_LIMITED',
  TIMEOUT = 'TIMEOUT',
  UNKNOWN = 'UNKNOWN',
}

export interface UpdateAsset {
  name: string
  sizeBytes: number
  url: string
}

export interface UpdateCheckError {
  kind: UpdateErrorKind
  message: string | null
  rateLimitResetAt: number | null
  statusCode: number | null
}

export type UpdateDownloadStatus = 'idle' | 'downloading' | 'installing' | 'restart-required' | 'completed' | 'error'

export interface UpdateDownloadProgress {
  errorMessage?: string
  filePath?: string
  receivedBytes: number
  state: UpdateDownloadStatus
  totalBytes: number
}

export interface UpdateDownloadResult {
  filePath: string | null
  outcome: 'installer-opened' | 'release-page' | 'restart-required'
}

export type UpdateInstallType = 'appImage' | 'deb' | 'dev' | 'dmg' | 'exe' | 'unsupported'

export interface UpdateStatus {
  asset: UpdateAsset | null
  currentVersion: string
  error: UpdateCheckError | null
  latestVersion: string | null
  releaseUrl: string
  state: UpdateCheckState
}

export interface TtsApi {
  getSettings(): Promise<Settings>
  updateSettings(patch: Partial<Settings>): Promise<Settings>

  cancelGrammar(): Promise<boolean>
  grammarCheck(): Promise<boolean>
  recheckGrammar(params?: { modelReference?: string; text?: string }): Promise<boolean>
  getGrammarStatus(): Promise<GrammarCheckStatus>
  getGrammarLastResult(): Promise<GrammarCheckResult | null>
  setGrammarIssueIgnored(params: { isIgnored: boolean; issueIndex: number }): Promise<GrammarCheckResult | null>

  askNow(): Promise<boolean>
  cancelAsk(): Promise<boolean>
  regenerateAsk(params: { intent: string; modelReference?: string; tone: AskTone }): Promise<boolean>
  getAskStatus(): Promise<AskStatus>
  getAskLastResult(): Promise<AskResult | null>

  listModels(params: { providerId: string }): Promise<LlmModel[]>

  getAppCapabilities(): Promise<AppCapabilities>
  getLocalEngineStatus(): Promise<LocalEngineStatus>
  listLocalModels(): Promise<LocalModel[]>
  inspectLocalModelRepo(params: { input: string }): Promise<LocalModelRepo>
  downloadLocalModel(params: {
    modelId: string
    providerId: string
    repoId: string
    weightPath: string
  }): Promise<boolean>
  cancelLocalModelDownload(params: { modelId: string }): Promise<boolean>
  removeLocalModel(params: { modelId: string }): Promise<boolean>
  listLocalModelDownloads(): Promise<LocalModelDownloadProgress[]>
  onLocalModelsChanged(cb: (models: LocalModel[]) => void): () => void
  onLocalModelDownloadChanged(cb: (progress: LocalModelDownloadProgress) => void): () => void
  onLocalEngineStatusChanged(cb: (status: LocalEngineStatus) => void): () => void

  reregisterShortcuts(): Promise<boolean>
  showSettings(): Promise<void>
  openMacSettingsPane(pane: MacPermission): Promise<boolean>
  checkMacPermissions(): Promise<MacPermissionReport>
  resetMacPermissions(): Promise<MacPermissionResetResult>

  getUpdateStatus(): Promise<UpdateStatus>
  getUpdateDownloadProgress(): Promise<UpdateDownloadProgress>
  checkForUpdate(): Promise<UpdateStatus>
  downloadUpdate(): Promise<UpdateDownloadResult>
  restartUpdate(): Promise<boolean>
  onUpdateChanged(cb: (status: UpdateStatus) => void): () => void
  onDownloadChanged(cb: (progress: UpdateDownloadProgress) => void): () => void

  onSettingsChanged(cb: (s: Settings) => void): () => void
  onGrammarStatus(cb: (s: GrammarCheckStatusEvent) => void): () => void
  onAskStatus(cb: (s: AskStatusEvent) => void): () => void
}

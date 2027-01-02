import fs from 'fs'
import path from 'path'
import os from 'os'
import crypto from 'crypto'
import { renameSyncWithRetry } from './fsRetry'
import { normalizeThemeMode } from '../../shared/theme'
import { getAiProviderPreset } from '../../shared/aiPresets'
import {
  clampIntervalMinutes,
  DEFAULT_INTERVAL_DAYS,
  DEFAULT_INTERVAL_MINUTES,
  DEFAULT_INTERVAL_WINDOW_END,
  DEFAULT_INTERVAL_WINDOW_START,
  DEFAULT_SNOOZE_MINUTES,
  normalizeWindowBounds
} from '../../shared/reminderSchedule'
import {
  DEFAULT_MCP_BRIDGE_CONFIG,
  normalizeMcpBridgeConfig,
  type McpBridgeConfig
} from '../../shared/mcpBridge'
import type {
  AiConfig,
  AiConfigUpdate,
  AiCustomPromptConfig,
  AiFeatureFlags,
  AiProfile,
  AiProfileInput,
  AiProviderPreset,
  AiRoutingConfig,
  AppBackgroundConfig,
  AppBackgroundUpdatePatch,
  AppConfig,
  GitConfig,
  GitConfigUpdate,
  MemoryPolicy,
  NotificationPreferences,
  ThemeMode,
  WidgetState
} from '../../shared/types'
import {
  clampOrbMenuCardSize,
  clampOrbOpacity,
  clampOrbSize,
  defaultFloatingOrbPrefs,
  normalizeOrbMenuOrder,
  type FloatingOrbPrefs,
  type OrbExternalApp
} from '../../shared/floatingOrb'
import type { UpdatePreferences } from '../../shared/updateTypes'
import type { PrivacyNetworkConfig } from '../../shared/networkAuditTypes'
import {
  isWebhookProvider,
  maskWebhookUrl,
  MAX_WEBHOOK_CHANNELS,
  validateWebhookUrl,
  WEBHOOK_PROVIDERS,
  type WebhookChannel,
  type WebhookChannelUpsertInput,
  type WebhookProvider
} from '../../shared/webhook'
import type {
  WebToolBookmarkItem,
  WebToolCredentialSummary,
  WebToolCredentialUpsertInput
} from '../../shared/workbenchTypes'
import {
  clampWebToolZoom,
  isSameBookmarkUrl,
  normalizeBookmarkTitle,
  WEB_TOOL_BOOKMARK_LIMIT
} from '../../shared/webToolEnhancements'
import { MEMORY_POLICY_PROFILES } from './memoryManager'

const DEFAULT_FLOATING_AUTO_CLOSE_SECONDS = 5

function normalizeFloatingAutoCloseSeconds(raw: unknown): number {
  if (raw === 0) return 0
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.max(3, Math.min(120, Math.round(raw)))
  }
  return DEFAULT_FLOATING_AUTO_CLOSE_SECONDS
}

export interface PersistedMainWindowPref {
  x?: number
  y?: number
  width?: number
  height?: number
  maximized?: boolean
  updatedAt: number
}

const MAIN_WINDOW_MIN_WIDTH = 720
const MAIN_WINDOW_MIN_HEIGHT = 560
const MAIN_WINDOW_MAX_DIM = 8192
const MAIN_WINDOW_MAX_COORD = 16384

function sanitizeMainWindowPref(raw: unknown): PersistedMainWindowPref | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const obj = raw as Partial<PersistedMainWindowPref>
  const pref: PersistedMainWindowPref = {
    updatedAt:
      typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt >= 0
        ? Math.round(obj.updatedAt)
        : 0
  }
  const rawW = typeof obj.width === 'number' && Number.isFinite(obj.width) ? Math.round(obj.width) : NaN
  const rawH = typeof obj.height === 'number' && Number.isFinite(obj.height) ? Math.round(obj.height) : NaN
  if (
    rawW >= MAIN_WINDOW_MIN_WIDTH &&
    rawW <= MAIN_WINDOW_MAX_DIM &&
    rawH >= MAIN_WINDOW_MIN_HEIGHT &&
    rawH <= MAIN_WINDOW_MAX_DIM
  ) {
    pref.width = rawW
    pref.height = rawH
    const rawX = typeof obj.x === 'number' && Number.isFinite(obj.x) ? Math.round(obj.x) : NaN
    const rawY = typeof obj.y === 'number' && Number.isFinite(obj.y) ? Math.round(obj.y) : NaN
    if (
      rawX >= -MAIN_WINDOW_MAX_COORD &&
      rawX <= MAIN_WINDOW_MAX_COORD &&
      rawY >= -MAIN_WINDOW_MAX_COORD &&
      rawY <= MAIN_WINDOW_MAX_COORD
    ) {
      pref.x = rawX
      pref.y = rawY
    }
  }
  if (typeof obj.maximized === 'boolean') {
    pref.maximized = obj.maximized
  }
  if (pref.width === undefined && pref.maximized === undefined) return undefined
  return pref
}

export interface PersistedPluginWindowPref {
  width?: number
  height?: number
  maximized?: boolean
  updatedAt: number
}

export const MAX_PERSISTED_PLUGIN_WINDOW_PREFS = 120
const PLUGIN_WINDOW_MIN_DIM = 240
const PLUGIN_WINDOW_MAX_DIM = 8192
const WARM_STANDBY_PLUGIN_ID = '__warm-standby__'

function sanitizePluginWindowPrefs(raw: unknown): Record<string, PersistedPluginWindowPref> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const entries: Array<[string, PersistedPluginWindowPref]> = []
  for (const [rawKey, value] of Object.entries(raw as Record<string, unknown>)) {
    const key = rawKey.trim()
    if (!key || key === WARM_STANDBY_PLUGIN_ID || key.length > 120) continue
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const obj = value as Partial<PersistedPluginWindowPref>
    const pref: PersistedPluginWindowPref = {
      updatedAt:
        typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt >= 0
          ? Math.round(obj.updatedAt)
          : 0
    }
    const rawW = typeof obj.width === 'number' && Number.isFinite(obj.width) ? Math.round(obj.width) : NaN
    const rawH = typeof obj.height === 'number' && Number.isFinite(obj.height) ? Math.round(obj.height) : NaN
    if (
      rawW >= PLUGIN_WINDOW_MIN_DIM &&
      rawW <= PLUGIN_WINDOW_MAX_DIM &&
      rawH >= PLUGIN_WINDOW_MIN_DIM &&
      rawH <= PLUGIN_WINDOW_MAX_DIM
    ) {
      pref.width = rawW
      pref.height = rawH
    }
    if (typeof obj.maximized === 'boolean') {
      pref.maximized = obj.maximized
    }
    if (pref.width === undefined && pref.maximized === undefined) continue
    entries.push([key, pref])
  }
  if (entries.length > MAX_PERSISTED_PLUGIN_WINDOW_PREFS) {
    entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    entries.length = MAX_PERSISTED_PLUGIN_WINDOW_PREFS
  }
  return Object.fromEntries(entries)
}

export interface HistoryRetentionConfig {
  screenshotMaxItems: number
  screenshotMaxBytes: number
  clipboardMaxItems: number
  clipboardMaxTotalChars: number
}

function defaultHistoryRetentionForPolicy(policy: MemoryPolicy): HistoryRetentionConfig {
  const profile = MEMORY_POLICY_PROFILES[policy] ?? MEMORY_POLICY_PROFILES.balanced
  return {
    screenshotMaxItems: profile.screenshotMaxItems,
    screenshotMaxBytes: profile.screenshotMaxBytes,
    clipboardMaxItems: profile.clipboardMaxItems,
    clipboardMaxTotalChars: profile.clipboardMaxTotalChars
  }
}

function normalizeHistoryRetention(
  raw: Partial<HistoryRetentionConfig> | undefined,
  fallback: HistoryRetentionConfig
): HistoryRetentionConfig {
  const clampInt = (v: unknown, min: number, max: number, fb: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : fb
  return {
    screenshotMaxItems: clampInt(raw?.screenshotMaxItems, 1, 32, fallback.screenshotMaxItems),
    screenshotMaxBytes: clampInt(raw?.screenshotMaxBytes, 2 * 1024 * 1024, 128 * 1024 * 1024, fallback.screenshotMaxBytes),
    clipboardMaxItems: clampInt(raw?.clipboardMaxItems, 16, 200, fallback.clipboardMaxItems),
    clipboardMaxTotalChars: clampInt(raw?.clipboardMaxTotalChars, 800_000, 32_000_000, fallback.clipboardMaxTotalChars)
  }
}

export interface ExecutableIdentity {
  path: string
  dev: number
  ino: number
  mtimeMs: number
}

export function captureExecutableIdentity(execPath: string): ExecutableIdentity | null {
  try {
    const stat = fs.statSync(execPath)
    return { path: execPath, dev: stat.dev, ino: stat.ino, mtimeMs: stat.mtimeMs }
  } catch {
    return null
  }
}

export function isExecutableReplacedOnDisk(initial: ExecutableIdentity | null): boolean {
  if (!initial) return false
  try {
    const current = fs.statSync(initial.path)
    return (
      current.dev !== initial.dev ||
      current.ino !== initial.ino ||
      current.mtimeMs !== initial.mtimeMs
    )
  } catch {
    return true
  }
}

export function describeUnavailableSecretStorage(opts: {
  platform: NodeJS.Platform
  executableReplaced?: boolean
  linuxBackend?: string
}): string {
  if (opts.platform === 'darwin') {
    if (opts.executableReplaced) {
      return '检测到 MarkVault 在运行期间已被覆盖更新，当前进程无法通过 macOS 钥匙串签名校验，请完全退出并重新打开 MarkVault 后再试'
    }
    return '请完全退出并重启 MarkVault，或在系统「钥匙串访问」中解锁登录钥匙串并允许 MarkVault 访问'
  }
  if (opts.platform === 'linux') {
    if (opts.linuxBackend === 'basic_text') {
      return '未检测到可用的系统密钥环（Secret Service / KWallet）'
    }
    return '请确认系统密钥环已解锁后重试'
  }
  if (opts.platform === 'win32') {
    return 'Windows 安全存储（DPAPI）当前不可用，请重启应用后重试'
  }
  return '请重启应用后重试'
}

export interface SecretCryptoAdapter {
  isAvailable(): boolean
  encrypt(plainText: string): string // returns base64
  decrypt(cipherBase64: string): string
  getUnavailableReason?: () => string | null
}

const unavailableCryptoAdapter: SecretCryptoAdapter = {
  isAvailable: () => false,
  encrypt: () => { throw new Error('系统安全存储不可用') },
  decrypt: () => { throw new Error('系统安全存储不可用') }
}

interface PersistedVaultGitConfig {
  remoteUrl: string
  branch: string
  authType: 'https_token' | 'ssh' | 'none'
  username: string
  encryptedToken?: string
  tokenEncryptedWithOs?: boolean
  autoSyncEnabled: boolean
  syncIntervalMinutes: number
  debounceSeconds: number
  syncOnQuit: boolean
  mirrorExportsMd: boolean
  gitBinaryPath: string
}

interface PersistedWebToolCredential {
  id: string
  pluginId: string
  origin: string
  label?: string
  username: string
  encryptedPassword: string
  passwordEncryptedWithOs: boolean
  autoFill: boolean
  updatedAt: number
}

interface PersistedWebhookChannel {
  id: string
  provider: WebhookProvider
  name: string
  enabled: boolean
  forwardReminders: boolean
  urlPreview: string
  encryptedUrl: string
  urlEncryptedWithOs: boolean
  encryptedSecret?: string
  secretEncryptedWithOs?: boolean
  updatedAt: number
}

interface PersistedAppConfig {
  currentVaultPath: string | null
  recentVaults: string[]
  theme: ThemeMode
  deviceName: string
  appBackground?: {
    fileName: string | null
    opacity: number
    blur: number
  }
  vaultGitConfigs: Record<string, PersistedVaultGitConfig>
  widgetBounds?: {
    x?: number
    y?: number
    width?: number
    height?: number
    alwaysOnTop: boolean
    compact?: boolean
    anchoredToTray?: boolean
    shortcut?: string
    autoHide?: boolean
  }
  notificationPrefs?: NotificationPreferences
  floatingOrb?: FloatingOrbPrefs
  floatingOrbExternalApps?: OrbExternalApp[]
  floatingOrbItemOrder?: string[]
  webhookChannels?: PersistedWebhookChannel[]
  autoLaunch?: {
    openAtLogin: boolean
    openAsHidden: boolean
  }
  memoryPolicy?: MemoryPolicy
  webToolKeepAliveIds?: string[]
  webToolCredentials?: PersistedWebToolCredential[]
  webToolZoomFactors?: Record<string, number>
  webToolBookmarks?: Record<string, WebToolBookmarkItem[]>
  mainWindowPrefs?: PersistedMainWindowPref
  pluginWindowPrefs?: Record<string, PersistedPluginWindowPref>
  historyRetention?: HistoryRetentionConfig
  updatePrefs?: UpdatePreferences
  privacyNetwork?: PrivacyNetworkConfig
  aiConfig?: {
    provider: AiProviderPreset
    baseUrl: string
    model: string
    savedModels?: string[]
    encryptedApiKey?: string
    keyEncryptedWithOs?: boolean
    temperature: number
    systemPrompt: string
  }
  activeAiProfileId?: string
  aiProfiles?: PersistedAiProfile[]
  aiRouting?: AiRoutingConfig
  aiFeatures?: Partial<AiFeatureFlags>
  aiCustomPrompts?: AiCustomPromptConfig[]
  mcpBridge?: McpBridgeConfig
}

interface PersistedAiProfile {
  id: string
  name: string
  provider: AiProviderPreset
  baseUrl: string
  model: string
  savedModels?: string[]
  encryptedApiKey?: string
  keyEncryptedWithOs?: boolean
  temperature: number
  systemPrompt: string
  maxOutputTokens?: number
  contextWindow?: number
  connectTimeoutMs?: number
  idleTimeoutMs?: number
}

const DEFAULT_AI_FEATURES: AiFeatureFlags = {
  inlineGhost: false,
  inlineGhostDailyCap: 300,
  autoTitleTags: false,
  semanticIndex: false,
  agentTools: false,
  localOnly: false,
  redactSensitive: true,
  allowLocalOffline: false
}

function normalizeAiFeatures(raw?: Partial<AiFeatureFlags>): AiFeatureFlags {
  const capRaw = raw?.inlineGhostDailyCap
  const cap =
    typeof capRaw === 'number' && Number.isFinite(capRaw)
      ? Math.max(10, Math.min(2000, Math.round(capRaw)))
      : DEFAULT_AI_FEATURES.inlineGhostDailyCap
  const budget =
    typeof raw?.monthlyBudgetUsd === 'number' && Number.isFinite(raw.monthlyBudgetUsd) && raw.monthlyBudgetUsd > 0
      ? raw.monthlyBudgetUsd
      : undefined
  return {
    inlineGhost: Boolean(raw?.inlineGhost),
    inlineGhostDailyCap: cap,
    autoTitleTags: Boolean(raw?.autoTitleTags),
    semanticIndex: Boolean(raw?.semanticIndex),
    agentTools: Boolean(raw?.agentTools),
    localOnly: Boolean(raw?.localOnly),
    redactSensitive: raw?.redactSensitive !== false,
    allowLocalOffline: Boolean(raw?.allowLocalOffline),
    monthlyBudgetUsd: budget,
    modelPricing: raw?.modelPricing && typeof raw.modelPricing === 'object' ? raw.modelPricing : undefined
  }
}

function normalizeCustomAiPrompts(raw?: AiCustomPromptConfig[]): AiCustomPromptConfig[] {
  if (!Array.isArray(raw)) return []
  const out: AiCustomPromptConfig[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const label = String(item.label ?? '').trim().slice(0, 32)
    const instruction = String(item.instruction ?? '').trim().slice(0, 1200)
    if (!label || !instruction) continue
    const id = String(item.id ?? '').trim() || `cp-${crypto.randomUUID().slice(0, 8)}`
    if (seen.has(id)) continue
    seen.add(id)
    out.push({ id, label, instruction })
    if (out.length >= 20) break
  }
  return out
}

function sanitizeOptionalPositiveInt(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined
  return Math.max(min, Math.min(max, Math.round(value)))
}

const DEFAULT_AI_SYSTEM_PROMPT =
  '你是 MarkVault 的个人写作与知识工程助手。请遵循：1）结论先行、直奔主题，不写「好的，以下是为您整理的内容」等客套开场白；2）善用清晰的 Markdown 层级标题、加粗关键词、要点列表、对比表格、带语言标识的代码块与 Mermaid 图表提升可读性；3）忠实基于用户提供的笔记或上下文回答，不编造不存在的事实；4）输出应凝练有质感，方便直接插入笔记。'

function sanitizeSavedModels(models: unknown, currentModel?: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const push = (val: unknown) => {
    if (typeof val !== 'string') return
    const clean = val.trim()
    if (!clean || seen.has(clean)) return
    seen.add(clean)
    out.push(clean)
  }
  if (Array.isArray(models)) {
    for (const item of models) push(item)
  }
  if (currentModel) push(currentModel)
  return out.slice(0, 64)
}

function normalizeWebCredentialOrigin(raw: string): string {
  const parsed = URL.parse(String(raw ?? '').trim())
  if (
    !parsed ||
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error('仅支持为 http:// 或 https:// 在线网站保存账号密码')
  }
  return parsed.origin.toLowerCase()
}

function sanitizePersistedWebToolCredentials(raw: unknown): PersistedWebToolCredential[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: PersistedWebToolCredential[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Partial<PersistedWebToolCredential>
    const id = typeof obj.id === 'string' ? obj.id.trim() : ''
    const pluginId = typeof obj.pluginId === 'string' ? obj.pluginId.trim() : ''
    const username = typeof obj.username === 'string' ? obj.username.trim() : ''
    const encryptedPassword = typeof obj.encryptedPassword === 'string' ? obj.encryptedPassword : ''
    if (!id || !pluginId || !encryptedPassword || seen.has(id)) continue
    let origin = ''
    try {
      origin = normalizeWebCredentialOrigin(String(obj.origin ?? ''))
    } catch {
      continue
    }
    seen.add(id)
    out.push({
      id,
      pluginId,
      origin,
      label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim().slice(0, 40) : undefined,
      username: username.slice(0, 200),
      encryptedPassword,
      passwordEncryptedWithOs: Boolean(obj.passwordEncryptedWithOs),
      autoFill: obj.autoFill !== false,
      updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0
    })
    if (out.length >= 200) break
  }
  return out
}

function sanitizePersistedWebhookChannels(raw: unknown): PersistedWebhookChannel[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: PersistedWebhookChannel[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Partial<PersistedWebhookChannel>
    const id = typeof obj.id === 'string' ? obj.id.trim() : ''
    const name = typeof obj.name === 'string' ? obj.name.trim() : ''
    const encryptedUrl = typeof obj.encryptedUrl === 'string' ? obj.encryptedUrl : ''
    if (!id || !name || !encryptedUrl || !isWebhookProvider(obj.provider) || seen.has(id)) continue
    seen.add(id)
    out.push({
      id,
      provider: obj.provider,
      name: name.slice(0, 40),
      enabled: obj.enabled !== false,
      forwardReminders: obj.forwardReminders !== false,
      urlPreview:
        typeof obj.urlPreview === 'string' && obj.urlPreview.trim()
          ? obj.urlPreview.trim().slice(0, 120)
          : `${WEBHOOK_PROVIDERS[obj.provider].shortLabel} Webhook`,
      encryptedUrl,
      urlEncryptedWithOs: Boolean(obj.urlEncryptedWithOs),
      encryptedSecret:
        typeof obj.encryptedSecret === 'string' && obj.encryptedSecret
          ? obj.encryptedSecret
          : undefined,
      secretEncryptedWithOs: Boolean(obj.secretEncryptedWithOs),
      updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0
    })
    if (out.length >= MAX_WEBHOOK_CHANNELS) break
  }
  return out
}

function sanitizeWebToolZoomFactors(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim()
    if (!key || typeof v !== 'number' || !Number.isFinite(v)) continue
    const clamped = clampWebToolZoom(v)
    if (Math.abs(clamped - 1) > 0.005) {
      out[key] = clamped
    }
  }
  return out
}

function sanitizeWebToolBookmarks(raw: unknown): Record<string, WebToolBookmarkItem[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, WebToolBookmarkItem[]> = {}
  for (const [pluginKey, list] of Object.entries(raw as Record<string, unknown>)) {
    const pluginId = pluginKey.trim()
    if (!pluginId || !Array.isArray(list)) continue
    const items: WebToolBookmarkItem[] = []
    const seenIds = new Set<string>()
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue
      const obj = entry as Partial<WebToolBookmarkItem>
      const id = typeof obj.id === 'string' ? obj.id.trim() : ''
      const rawUrl = typeof obj.url === 'string' ? obj.url.trim() : ''
      if (!id || !rawUrl || seenIds.has(id)) continue
      let parsed: URL
      try {
        parsed = new URL(rawUrl)
      } catch {
        continue
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue
      const url = parsed.toString()
      seenIds.add(id)
      items.push({
        id,
        title: normalizeBookmarkTitle(String(obj.title ?? ''), url),
        url,
        createdAt: typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : 0
      })
      if (items.length >= WEB_TOOL_BOOKMARK_LIMIT) break
    }
    if (items.length > 0) {
      out[pluginId] = items
    }
  }
  return out
}

export function defaultGitConfig(): GitConfig {
  return {
    remoteUrl: '',
    branch: 'main',
    authType: 'https_token',
    username: '',
    hasToken: false,
    autoSyncEnabled: true,
    syncIntervalMinutes: 15,
    debounceSeconds: 60,
    syncOnQuit: true,
    mirrorExportsMd: false,
    gitBinaryPath: ''
  }
}

export function validateGitRemoteUrl(remote: string): string {
  const value = remote.trim()
  if (/^https?:\/\//i.test(value)) {
    const url = URL.parse(value)
    if (!url) throw new Error('Git 远程仓库地址无效')
    if (url.username || url.password) throw new Error('请将 Git 凭据填写在用户名和令牌字段中')
  }
  return value
}

/**
 * 应用配置与加密凭据持久化管理类。
 * 作者：Xuesong Tang
 */
export class ConfigStore {
  private readonly filePath: string
  private readonly crypto: SecretCryptoAdapter
  private data: PersistedAppConfig

  constructor(configDir: string, cryptoAdapter: SecretCryptoAdapter = unavailableCryptoAdapter) {
    fs.mkdirSync(configDir, { recursive: true })
    this.filePath = path.join(configDir, 'markvault-config.json')
    this.crypto = cryptoAdapter
    const loaded = this.load()
    this.data = loaded.config
    let changed = loaded.migrated
    if (this.migrateLegacyTokens()) {
      changed = true
    }
    if (changed) {
      this.save()
    }
  }

  private encryptSecret(plainText: string, targetLabel: string): string {
    if (!this.crypto.isAvailable()) {
      const reason = this.crypto.getUnavailableReason?.()?.trim()
      throw new Error(
        reason
          ? `系统安全存储不可用，无法安全保存${targetLabel}（${reason}）`
          : `系统安全存储不可用，无法安全保存${targetLabel}`
      )
    }
    try {
      return this.crypto.encrypt(plainText)
    } catch (err) {
      const reason = this.crypto.getUnavailableReason?.()?.trim()
      const detail = err instanceof Error ? err.message : String(err)
      throw new Error(
        reason
          ? `系统安全存储不可用，无法安全保存${targetLabel}（${reason}）`
          : `系统安全存储加密失败，无法安全保存${targetLabel}：${detail}`
      )
    }
  }

  private load(): { config: PersistedAppConfig; migrated: boolean } {
    const defaults: PersistedAppConfig = {
      currentVaultPath: null,
      recentVaults: [],
      theme: 'system',
      deviceName: os.hostname() || (process.platform === 'darwin' ? 'Mac' : 'Windows'),
      vaultGitConfigs: {}
    }
    if (!fs.existsSync(this.filePath)) return { config: defaults, migrated: false }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedAppConfig>
      const normalizedTheme = normalizeThemeMode(parsed.theme)
      const themeMigrated = typeof parsed.theme === 'string' && parsed.theme !== normalizedTheme
      // Existing installation upgrade: inherit pre-upgrade memoryPolicy's history capacity once
      // and store it independently so future memoryPolicy switches never shrink history.
      const legacyPolicy: MemoryPolicy =
        parsed.memoryPolicy === 'eco' || parsed.memoryPolicy === 'performance'
          ? parsed.memoryPolicy
          : 'balanced'
      const retentionFallback = defaultHistoryRetentionForPolicy(legacyPolicy)
      const hadSavedRetention = Boolean(parsed.historyRetention && typeof parsed.historyRetention === 'object')
      const historyRetention = normalizeHistoryRetention(parsed.historyRetention, retentionFallback)
      return {
        config: {
          ...defaults,
          ...parsed,
          theme: normalizedTheme,
          historyRetention,
          webToolKeepAliveIds: Array.isArray(parsed.webToolKeepAliveIds)
            ? Array.from(
                new Set(
                  parsed.webToolKeepAliveIds.filter(
                    (id): id is string => typeof id === 'string' && id.trim().length > 0
                  )
                )
              )
            : [],
          webToolCredentials: sanitizePersistedWebToolCredentials(parsed.webToolCredentials),
          webhookChannels: sanitizePersistedWebhookChannels(parsed.webhookChannels),
          webToolZoomFactors: sanitizeWebToolZoomFactors(parsed.webToolZoomFactors),
          webToolBookmarks: sanitizeWebToolBookmarks(parsed.webToolBookmarks),
          mainWindowPrefs: sanitizeMainWindowPref(parsed.mainWindowPrefs),
          pluginWindowPrefs: sanitizePluginWindowPrefs(parsed.pluginWindowPrefs),
          recentVaults: Array.isArray(parsed.recentVaults) ? parsed.recentVaults : [],
          vaultGitConfigs: parsed.vaultGitConfigs || {}
        },
        migrated: themeMigrated || !hadSavedRetention
      }
    } catch {
      return { config: defaults, migrated: false }
    }
  }

  private save(): void {
    const dir = path.dirname(this.filePath)
    const tempFile = path.join(dir, `.markvault-config-${process.pid}.tmp`)
    try {
      fs.writeFileSync(tempFile, JSON.stringify(this.data, null, 2), { encoding: 'utf8', mode: 0o600 })
      renameSyncWithRetry(tempFile, this.filePath)
    } catch (err) {
      try {
        if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile)
      } catch {
        // ignore temp cleanup failure
      }
      throw err
    }
  }

  private migrateLegacyTokens(): boolean {
    let changed = false
    for (const entry of Object.values(this.data.vaultGitConfigs)) {
      if (!entry?.encryptedToken || entry.tokenEncryptedWithOs) continue
      let encrypted: string | undefined
      try {
        if (this.crypto.isAvailable()) {
          encrypted = this.crypto.encrypt(Buffer.from(entry.encryptedToken, 'base64').toString('utf8'))
        }
      } catch {
        // Discard reversibly encoded credentials if the OS cannot protect them.
      }
      entry.encryptedToken = encrypted
      entry.tokenEncryptedWithOs = Boolean(encrypted)
      changed = true
    }
    return changed
  }

  public getHistoryRetentionConfig(): HistoryRetentionConfig {
    const fallback = defaultHistoryRetentionForPolicy('balanced')
    return normalizeHistoryRetention(this.data.historyRetention, fallback)
  }

  public setHistoryRetentionConfig(patch: Partial<HistoryRetentionConfig>): HistoryRetentionConfig {
    const current = this.getHistoryRetentionConfig()
    const next = normalizeHistoryRetention({ ...current, ...patch }, current)
    this.data.historyRetention = next
    this.save()
    return next
  }

  public getMemoryPolicy(): MemoryPolicy {
    const raw = this.data.memoryPolicy
    if (raw === 'eco' || raw === 'balanced' || raw === 'performance') return raw
    return 'balanced'
  }

  public setMemoryPolicy(policy: MemoryPolicy): MemoryPolicy {
    const valid: MemoryPolicy =
      policy === 'eco' || policy === 'performance' ? policy : 'balanced'
    // Lock in independent history retention before changing policy on fresh installs
    // so switching memoryPolicy never alters history capacity even across restarts.
    if (!this.data.historyRetention) {
      this.data.historyRetention = defaultHistoryRetentionForPolicy(this.getMemoryPolicy())
    }
    if (this.data.memoryPolicy !== valid) {
      this.data.memoryPolicy = valid
      this.save()
    }
    return valid
  }

  public getWebToolKeepAliveIds(): string[] {
    return Array.isArray(this.data.webToolKeepAliveIds) ? [...this.data.webToolKeepAliveIds] : []
  }

  public isWebToolKeepAlive(pluginId: string): boolean {
    if (!pluginId) return false
    return Array.isArray(this.data.webToolKeepAliveIds) && this.data.webToolKeepAliveIds.includes(pluginId)
  }

  public setWebToolKeepAlive(pluginId: string, keepAlive: boolean): boolean {
    const trimmed = pluginId.trim()
    if (!trimmed) return false
    const current = new Set(this.getWebToolKeepAliveIds())
    const had = current.has(trimmed)
    if (keepAlive) current.add(trimmed)
    else current.delete(trimmed)
    if (had !== keepAlive) {
      this.data.webToolKeepAliveIds = [...current]
      this.save()
    }
    return keepAlive
  }

  private toWebCredentialSummary(item: PersistedWebToolCredential): WebToolCredentialSummary {
    return {
      id: item.id,
      pluginId: item.pluginId,
      origin: item.origin,
      label: item.label,
      username: item.username,
      hasPassword: Boolean(item.encryptedPassword && item.passwordEncryptedWithOs),
      autoFill: item.autoFill,
      updatedAt: item.updatedAt
    }
  }

  public listWebToolCredentials(pluginId: string, origin?: string): WebToolCredentialSummary[] {
    const cleanPluginId = pluginId.trim()
    if (!cleanPluginId) return []
    let normOrigin: string | null = null
    if (origin && origin.trim()) {
      try {
        normOrigin = normalizeWebCredentialOrigin(origin)
      } catch {
        return []
      }
    }
    const list = this.data.webToolCredentials ?? []
    return list
      .filter((item) => item.pluginId === cleanPluginId && (!normOrigin || item.origin === normOrigin))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((item) => this.toWebCredentialSummary(item))
  }

  public getDecryptedWebToolCredentialDetailed(credentialId: string):
    | {
        ok: true
        cred: {
          id: string
          pluginId: string
          origin: string
          username: string
          password: string
          autoFill: boolean
        }
      }
    | { ok: false; reason: 'not-found' | 'crypto-unavailable' | 'decrypt-failed'; error?: string } {
    const entry = (this.data.webToolCredentials ?? []).find((c) => c.id === credentialId)
    if (!entry || !entry.encryptedPassword || !entry.passwordEncryptedWithOs) {
      return { ok: false, reason: 'not-found', error: '未找到已保存的登录密码' }
    }
    if (!this.crypto.isAvailable()) {
      const reason = this.crypto.getUnavailableReason?.()?.trim()
      return {
        ok: false,
        reason: 'crypto-unavailable',
        error: reason
          ? `系统钥匙串不可用，无法解密（${reason}）`
          : '系统钥匙串不可用，无法解密已存密码'
      }
    }
    try {
      const password = this.crypto.decrypt(entry.encryptedPassword)
      if (!password) {
        return {
          ok: false,
          reason: 'decrypt-failed',
          error: '已存密码为空或损坏，请点击编辑重新输入密码保存'
        }
      }
      return {
        ok: true,
        cred: {
          id: entry.id,
          pluginId: entry.pluginId,
          origin: entry.origin,
          username: entry.username,
          password,
          autoFill: entry.autoFill
        }
      }
    } catch {
      return {
        ok: false,
        reason: 'decrypt-failed',
        error: '系统钥匙串解密失败（可能因应用重签或钥匙串锁定），请点击编辑重新输入密码保存'
      }
    }
  }

  public getDecryptedWebToolCredential(credentialId: string): {
    id: string
    pluginId: string
    origin: string
    username: string
    password: string
    autoFill: boolean
  } | null {
    const res = this.getDecryptedWebToolCredentialDetailed(credentialId)
    return res.ok ? res.cred : null
  }

  public findAutoFillWebToolCredential(
    pluginId: string,
    origin: string
  ): { id: string; pluginId: string; origin: string; username: string; password: string } | null {
    let normOrigin: string
    try {
      normOrigin = normalizeWebCredentialOrigin(origin)
    } catch {
      return null
    }
    const matches = (this.data.webToolCredentials ?? [])
      .filter((c) => c.pluginId === pluginId && c.origin === normOrigin && c.autoFill)
      .sort((a, b) => b.updatedAt - a.updatedAt)
    for (const candidate of matches) {
      const dec = this.getDecryptedWebToolCredential(candidate.id)
      if (dec) return dec
    }
    return null
  }

  public hasMatchingWebToolCredential(
    pluginId: string,
    origin: string,
    username: string,
    password: string
  ): { matched: boolean; existingId?: string } {
    let normOrigin: string
    try {
      normOrigin = normalizeWebCredentialOrigin(origin)
    } catch {
      return { matched: false }
    }
    const cleanUser = username.trim()
    const existing = (this.data.webToolCredentials ?? []).find(
      (c) => c.pluginId === pluginId && c.origin === normOrigin && c.username === cleanUser
    )
    if (!existing) return { matched: false }
    const dec = this.getDecryptedWebToolCredential(existing.id)
    if (dec && dec.password === password) {
      return { matched: true, existingId: existing.id }
    }
    return { matched: false, existingId: existing.id }
  }

  public upsertWebToolCredential(input: WebToolCredentialUpsertInput): {
    saved: WebToolCredentialSummary
    credentials: WebToolCredentialSummary[]
  } {
    const pluginId = String(input.pluginId ?? '').trim()
    if (!pluginId) throw new Error('插件标识无效')
    const origin = normalizeWebCredentialOrigin(input.origin)
    const username = String(input.username ?? '').trim().slice(0, 200)
    const label =
      typeof input.label === 'string' && input.label.trim()
        ? input.label.trim().slice(0, 40)
        : undefined
    const list = [...(this.data.webToolCredentials ?? [])]
    const existingIdx = list.findIndex(
      (item) =>
        (input.id && item.id === input.id && item.pluginId === pluginId) ||
        (item.pluginId === pluginId && item.origin === origin && item.username === username)
    )
    const now = Date.now()

    if (existingIdx >= 0) {
      const prev = list[existingIdx]
      let encryptedPassword = prev.encryptedPassword
      let passwordEncryptedWithOs = prev.passwordEncryptedWithOs
      if (typeof input.password === 'string' && input.password.length > 0) {
        encryptedPassword = this.encryptSecret(input.password, '网页密码')
        passwordEncryptedWithOs = true
      }
      const nextAutoFill = input.autoFill !== undefined ? Boolean(input.autoFill) : prev.autoFill
      const next: PersistedWebToolCredential = {
        ...prev,
        origin,
        username,
        label: input.label !== undefined ? label : prev.label,
        encryptedPassword,
        passwordEncryptedWithOs,
        autoFill: nextAutoFill,
        updatedAt: now
      }
      list[existingIdx] = next
      if (nextAutoFill) {
        for (let i = 0; i < list.length; i++) {
          if (i !== existingIdx && list[i].pluginId === pluginId && list[i].origin === origin && list[i].autoFill) {
            list[i] = { ...list[i], autoFill: false }
          }
        }
      }
      this.data.webToolCredentials = list
      this.save()
      return {
        saved: this.toWebCredentialSummary(next),
        credentials: this.listWebToolCredentials(pluginId, origin)
      }
    }

    if (!input.password || input.password.length === 0) {
      throw new Error('请输入登录密码')
    }
    const encryptedPassword = this.encryptSecret(input.password, '网页密码')
    const autoFill = input.autoFill !== false
    const created: PersistedWebToolCredential = {
      id: `wcred-${crypto.randomUUID().slice(0, 12)}`,
      pluginId,
      origin,
      label,
      username,
      encryptedPassword,
      passwordEncryptedWithOs: true,
      autoFill,
      updatedAt: now
    }
    const updatedList = autoFill
      ? list.map((item) =>
          item.pluginId === pluginId && item.origin === origin && item.autoFill
            ? { ...item, autoFill: false }
            : item
        )
      : list
    const nextList = [created, ...updatedList].slice(0, 200)
    this.data.webToolCredentials = nextList
    this.save()
    return {
      saved: this.toWebCredentialSummary(created),
      credentials: this.listWebToolCredentials(pluginId, origin)
    }
  }

  public deleteWebToolCredential(
    credentialId: string,
    pluginId?: string,
    origin?: string
  ): WebToolCredentialSummary[] {
    const prev = this.data.webToolCredentials ?? []
    const next = prev.filter((item) => item.id !== credentialId)
    if (next.length !== prev.length) {
      this.data.webToolCredentials = next
      this.save()
    }
    return pluginId ? this.listWebToolCredentials(pluginId, origin) : []
  }

  public clearWebToolCredentialsForPlugin(pluginId: string): void {
    let changed = false
    const prev = this.data.webToolCredentials ?? []
    const next = prev.filter((item) => item.pluginId !== pluginId)
    if (next.length !== prev.length) {
      this.data.webToolCredentials = next
      changed = true
    }
    if (this.data.webToolZoomFactors && pluginId in this.data.webToolZoomFactors) {
      delete this.data.webToolZoomFactors[pluginId]
      changed = true
    }
    if (Array.isArray(this.data.webToolKeepAliveIds)) {
      const nextKeep = this.data.webToolKeepAliveIds.filter((id) => id !== pluginId)
      if (nextKeep.length !== this.data.webToolKeepAliveIds.length) {
        this.data.webToolKeepAliveIds = nextKeep
        changed = true
      }
    }
    if (this.data.webToolBookmarks && pluginId in this.data.webToolBookmarks) {
      delete this.data.webToolBookmarks[pluginId]
      changed = true
    }
    if (changed) {
      this.save()
    }
  }

  public getWebToolZoomFactor(pluginId: string): number {
    const key = pluginId.trim()
    if (!key) return 1.0
    const raw = this.data.webToolZoomFactors?.[key]
    return typeof raw === 'number' && Number.isFinite(raw) ? clampWebToolZoom(raw) : 1.0
  }

  public setWebToolZoomFactor(pluginId: string, factor: number): number {
    const key = pluginId.trim()
    if (!key) return 1.0
    const next = clampWebToolZoom(factor)
    const map = { ...(this.data.webToolZoomFactors ?? {}) }
    const prev = typeof map[key] === 'number' ? map[key] : 1.0
    if (Math.abs(next - 1) <= 0.005) {
      if (key in map) {
        delete map[key]
        this.data.webToolZoomFactors = map
        this.save()
      }
      return 1.0
    }
    if (Math.abs(prev - next) > 0.005) {
      map[key] = next
      this.data.webToolZoomFactors = map
      this.save()
    }
    return next
  }

  public listWebToolBookmarks(pluginId: string): WebToolBookmarkItem[] {
    const key = pluginId.trim()
    if (!key) return []
    const list = this.data.webToolBookmarks?.[key]
    return Array.isArray(list) ? list.map((item) => ({ ...item })) : []
  }

  public upsertWebToolBookmark(
    pluginId: string,
    input: { id?: string; title: string; url: string }
  ): WebToolBookmarkItem[] {
    const key = pluginId.trim()
    if (!key) return []
    let parsed: URL
    try {
      parsed = new URL(String(input.url ?? '').trim())
    } catch {
      throw new Error('书签地址格式不正确')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('仅支持收藏 http / https 网页地址')
    }
    const url = parsed.toString()
    const title = normalizeBookmarkTitle(input.title, url)
    const existingList = this.listWebToolBookmarks(key)
    const byId = input.id ? existingList.find((b) => b.id === input.id) : undefined
    const byUrl = existingList.find((b) => isSameBookmarkUrl(b.url, url))
    const target = byId ?? byUrl
    let nextList: WebToolBookmarkItem[]
    if (target) {
      nextList = existingList.map((item) =>
        item.id === target.id ? { ...item, title, url } : item
      )
    } else {
      const created: WebToolBookmarkItem = {
        id: crypto.randomUUID(),
        title,
        url,
        createdAt: Date.now()
      }
      nextList = [...existingList, created].slice(-WEB_TOOL_BOOKMARK_LIMIT)
    }
    this.data.webToolBookmarks = {
      ...(this.data.webToolBookmarks ?? {}),
      [key]: nextList
    }
    this.save()
    return nextList.map((item) => ({ ...item }))
  }

  public deleteWebToolBookmark(pluginId: string, bookmarkId: string): WebToolBookmarkItem[] {
    const key = pluginId.trim()
    if (!key) return []
    const existingList = this.listWebToolBookmarks(key)
    const nextList = existingList.filter((item) => item.id !== bookmarkId)
    if (nextList.length !== existingList.length) {
      const map = { ...(this.data.webToolBookmarks ?? {}) }
      if (nextList.length > 0) map[key] = nextList
      else delete map[key]
      this.data.webToolBookmarks = map
      this.save()
    }
    return nextList.map((item) => ({ ...item }))
  }

  public getAppBackgroundConfig(): AppBackgroundConfig {
    const raw = this.data.appBackground
    const opacity =
      typeof raw?.opacity === 'number' && Number.isFinite(raw.opacity)
        ? Math.max(0.15, Math.min(1, Math.round(raw.opacity * 100) / 100))
        : 0.55
    const blur =
      typeof raw?.blur === 'number' && Number.isFinite(raw.blur)
        ? Math.max(0, Math.min(20, Math.round(raw.blur)))
        : 0
    const fileName =
      typeof raw?.fileName === 'string' &&
      /^custom-bg-[a-zA-Z0-9_-]+\.(png|jpe?g|webp|gif|avif)$/i.test(raw.fileName)
        ? raw.fileName
        : null
    let imageUrl: string | null = null
    if (fileName) {
      const fullPath = path.join(path.dirname(this.filePath), 'backgrounds', fileName)
      if (fs.existsSync(fullPath)) {
        imageUrl = `app-bg://custom/${encodeURIComponent(fileName)}`
      }
    }
    return { imageUrl, opacity, blur }
  }

  public setAppBackgroundFileName(fileName: string | null): AppBackgroundConfig {
    const prev = this.getAppBackgroundConfig()
    const valid =
      typeof fileName === 'string' &&
      /^custom-bg-[a-zA-Z0-9_-]+\.(png|jpe?g|webp|gif|avif)$/i.test(fileName)
        ? fileName
        : null
    this.data.appBackground = {
      fileName: valid,
      opacity: prev.opacity,
      blur: prev.blur
    }
    this.save()
    return this.getAppBackgroundConfig()
  }

  public updateAppBackground(patch: AppBackgroundUpdatePatch): AppBackgroundConfig {
    const prev = this.getAppBackgroundConfig()
    const prevFileName =
      typeof this.data.appBackground?.fileName === 'string' ? this.data.appBackground.fileName : null
    const opacity =
      typeof patch.opacity === 'number' && Number.isFinite(patch.opacity)
        ? Math.max(0.15, Math.min(1, Math.round(patch.opacity * 100) / 100))
        : prev.opacity
    const blur =
      typeof patch.blur === 'number' && Number.isFinite(patch.blur)
        ? Math.max(0, Math.min(20, Math.round(patch.blur)))
        : prev.blur
    this.data.appBackground = {
      fileName: prevFileName,
      opacity,
      blur
    }
    this.save()
    return this.getAppBackgroundConfig()
  }

  public getAppConfig(): AppConfig {
    return {
      currentVaultPath: this.data.currentVaultPath,
      recentVaults: this.data.recentVaults,
      theme: this.data.theme,
      deviceName: this.data.deviceName,
      platform: process.platform,
      background: this.getAppBackgroundConfig()
    }
  }

  public setCurrentVaultPath(vaultPath: string | null): void {
    const resolved = vaultPath ? path.resolve(vaultPath) : null
    this.data.currentVaultPath = resolved
    if (resolved) {
      this.data.recentVaults = [
        resolved,
        ...this.data.recentVaults.filter((v) => path.resolve(v) !== resolved)
      ].slice(0, 8)
    }
    this.save()
  }

  public setTheme(theme: ThemeMode): void {
    const next = normalizeThemeMode(theme)
    if (next === this.data.theme) return
    this.data.theme = next
    this.save()
  }

  public setDeviceName(name: string): void {
    this.data.deviceName = name.trim() || os.hostname()
    this.save()
  }

  public getWidgetBounds(): Omit<WidgetState, 'open'> {
    return {
      alwaysOnTop: this.data.widgetBounds?.alwaysOnTop ?? true,
      compact: this.data.widgetBounds?.compact ?? false,
      anchoredToTray: this.data.widgetBounds?.anchoredToTray ?? false,
      shortcut:
        this.data.widgetBounds?.shortcut ??
        (process.platform === 'win32' ? 'Control+Alt+Space' : 'Alt+Shift+Space'),
      autoHide: this.data.widgetBounds?.autoHide ?? true,
      x: this.data.widgetBounds?.x,
      y: this.data.widgetBounds?.y,
      width: this.data.widgetBounds?.width,
      height: this.data.widgetBounds?.height
    }
  }

  public updateWidgetBounds(patch: Partial<Omit<WidgetState, 'open'>>): Omit<WidgetState, 'open'> {
    const prev = this.getWidgetBounds()
    this.data.widgetBounds = {
      ...prev,
      ...patch
    }
    this.save()
    return this.getWidgetBounds()
  }

  public getPluginWindowPrefs(): Record<string, PersistedPluginWindowPref> {
    const raw = this.data.pluginWindowPrefs ?? {}
    const out: Record<string, PersistedPluginWindowPref> = {}
    for (const [id, pref] of Object.entries(raw)) {
      out[id] = { ...pref }
    }
    return out
  }

  public updatePluginWindowPrefsBatch(
    changes: Record<string, Partial<Omit<PersistedPluginWindowPref, 'updatedAt'>> | null>
  ): boolean {
    const next: Record<string, PersistedPluginWindowPref> = {
      ...(this.data.pluginWindowPrefs ?? {})
    }
    let changed = false
    const now = Date.now()
    for (const [rawKey, patch] of Object.entries(changes)) {
      const key = rawKey.trim()
      if (!key || key === WARM_STANDBY_PLUGIN_ID || key.length > 120) continue
      const prev = next[key]
      if (patch === null) {
        if (prev !== undefined) {
          delete next[key]
          changed = true
        }
        continue
      }
      if (!patch || typeof patch !== 'object') continue
      let nextW = prev?.width
      let nextH = prev?.height
      if (patch.width !== undefined || patch.height !== undefined) {
        const w = typeof patch.width === 'number' && Number.isFinite(patch.width) ? Math.round(patch.width) : NaN
        const h = typeof patch.height === 'number' && Number.isFinite(patch.height) ? Math.round(patch.height) : NaN
        if (
          w >= PLUGIN_WINDOW_MIN_DIM &&
          w <= PLUGIN_WINDOW_MAX_DIM &&
          h >= PLUGIN_WINDOW_MIN_DIM &&
          h <= PLUGIN_WINDOW_MAX_DIM
        ) {
          nextW = w
          nextH = h
        }
      }
      const nextMax = typeof patch.maximized === 'boolean' ? patch.maximized : prev?.maximized
      if (nextW === undefined && nextMax === undefined) continue
      if (prev && prev.width === nextW && prev.height === nextH && prev.maximized === nextMax) {
        continue
      }
      const merged: PersistedPluginWindowPref = { updatedAt: now }
      if (nextW !== undefined && nextH !== undefined) {
        merged.width = nextW
        merged.height = nextH
      }
      if (nextMax !== undefined) {
        merged.maximized = nextMax
      }
      next[key] = merged
      changed = true
    }
    if (!changed) return false
    this.data.pluginWindowPrefs = sanitizePluginWindowPrefs(next)
    this.save()
    return true
  }

  public getMainWindowPref(): PersistedMainWindowPref | undefined {
    const raw = this.data.mainWindowPrefs
    return raw ? { ...raw } : undefined
  }

  public updateMainWindowPref(
    patch: Partial<Omit<PersistedMainWindowPref, 'updatedAt'>>
  ): boolean {
    if (!patch || typeof patch !== 'object') return false
    const prev = this.data.mainWindowPrefs
    let nextW = prev?.width
    let nextH = prev?.height
    let nextX = prev?.x
    let nextY = prev?.y
    if (patch.width !== undefined || patch.height !== undefined) {
      const w = typeof patch.width === 'number' && Number.isFinite(patch.width) ? Math.round(patch.width) : NaN
      const h = typeof patch.height === 'number' && Number.isFinite(patch.height) ? Math.round(patch.height) : NaN
      if (
        w >= MAIN_WINDOW_MIN_WIDTH &&
        w <= MAIN_WINDOW_MAX_DIM &&
        h >= MAIN_WINDOW_MIN_HEIGHT &&
        h <= MAIN_WINDOW_MAX_DIM
      ) {
        nextW = w
        nextH = h
      }
    }
    if (nextW !== undefined && nextH !== undefined && (patch.x !== undefined || patch.y !== undefined)) {
      const x = typeof patch.x === 'number' && Number.isFinite(patch.x) ? Math.round(patch.x) : NaN
      const y = typeof patch.y === 'number' && Number.isFinite(patch.y) ? Math.round(patch.y) : NaN
      if (
        x >= -MAIN_WINDOW_MAX_COORD &&
        x <= MAIN_WINDOW_MAX_COORD &&
        y >= -MAIN_WINDOW_MAX_COORD &&
        y <= MAIN_WINDOW_MAX_COORD
      ) {
        nextX = x
        nextY = y
      }
    }
    const nextMax = typeof patch.maximized === 'boolean' ? patch.maximized : prev?.maximized
    if (nextW === undefined && nextMax === undefined) return false
    if (
      prev &&
      prev.x === nextX &&
      prev.y === nextY &&
      prev.width === nextW &&
      prev.height === nextH &&
      prev.maximized === nextMax
    ) {
      return false
    }
    const merged: PersistedMainWindowPref = { updatedAt: Date.now() }
    if (nextW !== undefined && nextH !== undefined) {
      merged.width = nextW
      merged.height = nextH
      if (nextX !== undefined && nextY !== undefined) {
        merged.x = nextX
        merged.y = nextY
      }
    }
    if (nextMax !== undefined) {
      merged.maximized = nextMax
    }
    this.data.mainWindowPrefs = sanitizeMainWindowPref(merged)
    this.save()
    return true
  }

  public getNotificationPreferences(): NotificationPreferences {
    const raw = this.data.notificationPrefs
    const win =
      raw?.defaultIntervalWindowStart === null && raw?.defaultIntervalWindowEnd === null
        ? { windowStartMin: null, windowEndMin: null }
        : normalizeWindowBounds(
            raw?.defaultIntervalWindowStart ?? DEFAULT_INTERVAL_WINDOW_START,
            raw?.defaultIntervalWindowEnd ?? DEFAULT_INTERVAL_WINDOW_END
          )
    return {
      systemNotification: raw?.systemNotification ?? true,
      floatingPopup: raw?.floatingPopup ?? true,
      soundEnabled: raw?.soundEnabled ?? true,
      floatingAutoCloseSeconds: normalizeFloatingAutoCloseSeconds(raw?.floatingAutoCloseSeconds),
      defaultIntervalMinutes: clampIntervalMinutes(raw?.defaultIntervalMinutes) ?? DEFAULT_INTERVAL_MINUTES,
      defaultIntervalDays: raw?.defaultIntervalDays === 'daily' ? 'daily' : DEFAULT_INTERVAL_DAYS,
      defaultIntervalWindowStart: win.windowStartMin,
      defaultIntervalWindowEnd: win.windowEndMin,
      defaultSnoozeMinutes:
        typeof raw?.defaultSnoozeMinutes === 'number' && Number.isFinite(raw.defaultSnoozeMinutes)
          ? Math.max(1, Math.min(120, Math.round(raw.defaultSnoozeMinutes)))
          : DEFAULT_SNOOZE_MINUTES
    }
  }

  public updateNotificationPreferences(
    patch: Partial<NotificationPreferences>
  ): NotificationPreferences {
    const prev = this.getNotificationPreferences()
    const nextStart =
      patch.defaultIntervalWindowStart !== undefined
        ? patch.defaultIntervalWindowStart
        : prev.defaultIntervalWindowStart
    const nextEnd =
      patch.defaultIntervalWindowEnd !== undefined
        ? patch.defaultIntervalWindowEnd
        : prev.defaultIntervalWindowEnd
    const win =
      nextStart === null && nextEnd === null
        ? { windowStartMin: null, windowEndMin: null }
        : normalizeWindowBounds(nextStart, nextEnd)
    this.data.notificationPrefs = {
      ...prev,
      ...patch,
      floatingAutoCloseSeconds:
        patch.floatingAutoCloseSeconds !== undefined
          ? normalizeFloatingAutoCloseSeconds(patch.floatingAutoCloseSeconds)
          : prev.floatingAutoCloseSeconds,
      defaultIntervalMinutes:
        patch.defaultIntervalMinutes !== undefined
          ? (clampIntervalMinutes(patch.defaultIntervalMinutes) ?? prev.defaultIntervalMinutes)
          : prev.defaultIntervalMinutes,
      defaultIntervalDays:
        patch.defaultIntervalDays !== undefined
          ? (patch.defaultIntervalDays === 'daily' ? 'daily' : 'weekdays')
          : prev.defaultIntervalDays,
      defaultIntervalWindowStart: win.windowStartMin,
      defaultIntervalWindowEnd: win.windowEndMin,
      defaultSnoozeMinutes:
        patch.defaultSnoozeMinutes !== undefined && Number.isFinite(patch.defaultSnoozeMinutes)
          ? Math.max(1, Math.min(120, Math.round(patch.defaultSnoozeMinutes)))
          : prev.defaultSnoozeMinutes
    }
    this.save()
    return this.getNotificationPreferences()
  }

  public getUpdatePrefs(): UpdatePreferences {
    const customFeedUrl = (this.data.updatePrefs?.customFeedUrl ?? '').trim()
    return {
      // Updates are OFF by default and cannot auto-check unless the user configured an author-provided HTTP(S) link
      autoCheckEnabled: Boolean(customFeedUrl && this.data.updatePrefs?.autoCheckEnabled),
      customFeedUrl
    }
  }

  public updateUpdatePrefs(patch: Partial<UpdatePreferences>): UpdatePreferences {
    const prev = this.getUpdatePrefs()
    let nextFeedUrl = prev.customFeedUrl
    if (patch.customFeedUrl !== undefined) {
      const trimmed = patch.customFeedUrl.trim()
      if (trimmed) {
        const parsed = URL.parse(trimmed)
        if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
          throw new Error('更新链接必须为有效的 http/https URL')
        }
      }
      nextFeedUrl = trimmed
    }
    const nextAutoCheck =
      nextFeedUrl.length > 0
        ? patch.autoCheckEnabled !== undefined
          ? Boolean(patch.autoCheckEnabled)
          : prev.autoCheckEnabled
        : false
    this.data.updatePrefs = {
      autoCheckEnabled: nextAutoCheck,
      customFeedUrl: nextFeedUrl
    }
    this.save()
    return this.getUpdatePrefs()
  }

  public getPrivacyNetworkConfig(): PrivacyNetworkConfig {
    return {
      strictOfflineMode: Boolean(this.data.privacyNetwork?.strictOfflineMode)
    }
  }

  public updatePrivacyNetworkConfig(patch: Partial<PrivacyNetworkConfig>): PrivacyNetworkConfig {
    const prev = this.getPrivacyNetworkConfig()
    const next: PrivacyNetworkConfig = {
      strictOfflineMode:
        patch.strictOfflineMode !== undefined
          ? Boolean(patch.strictOfflineMode)
          : prev.strictOfflineMode
    }
    this.data.privacyNetwork = next
    this.save()
    return this.getPrivacyNetworkConfig()
  }

  private resolvePersistedAiProfiles(): { profiles: PersistedAiProfile[]; activeId: string } {
    if (Array.isArray(this.data.aiProfiles) && this.data.aiProfiles.length > 0) {
      const profiles = this.data.aiProfiles.map((p) => ({
        id: p.id || 'default',
        name: p.name?.trim() || getAiProviderPreset(p.provider || 'deepseek').label,
        provider: p.provider || 'deepseek',
        baseUrl: p.baseUrl ?? '',
        model: p.model ?? '',
        savedModels: sanitizeSavedModels(p.savedModels, p.model),
        encryptedApiKey: p.encryptedApiKey,
        keyEncryptedWithOs: p.keyEncryptedWithOs,
        temperature: typeof p.temperature === 'number' ? p.temperature : 0.7,
        systemPrompt: p.systemPrompt ?? DEFAULT_AI_SYSTEM_PROMPT,
        maxOutputTokens: sanitizeOptionalPositiveInt(p.maxOutputTokens, 64, 65536),
        contextWindow: sanitizeOptionalPositiveInt(p.contextWindow, 2048, 2_000_000),
        connectTimeoutMs: sanitizeOptionalPositiveInt(p.connectTimeoutMs, 2000, 120_000),
        idleTimeoutMs: sanitizeOptionalPositiveInt(p.idleTimeoutMs, 5000, 300_000)
      }))
      const activeId =
        this.data.activeAiProfileId && profiles.some((p) => p.id === this.data.activeAiProfileId)
          ? this.data.activeAiProfileId
          : profiles[0].id
      return { profiles, activeId }
    }

    const raw = this.data.aiConfig
    const provider: AiProviderPreset = raw?.provider ?? 'deepseek'
    const baseUrl = raw?.baseUrl ?? 'https://api.deepseek.com/v1'
    const model = raw?.model ?? 'deepseek-chat'
    const initial: PersistedAiProfile = {
      id: 'default',
      name: getAiProviderPreset(provider).label,
      provider,
      baseUrl,
      model,
      savedModels: sanitizeSavedModels(raw?.savedModels, model),
      encryptedApiKey: raw?.encryptedApiKey,
      keyEncryptedWithOs: raw?.keyEncryptedWithOs,
      temperature: raw?.temperature ?? 0.7,
      systemPrompt: raw?.systemPrompt ?? DEFAULT_AI_SYSTEM_PROMPT
    }
    return { profiles: [initial], activeId: initial.id }
  }

  private toPublicAiProfile(raw: PersistedAiProfile): AiProfile {
    return {
      id: raw.id,
      name: raw.name,
      provider: raw.provider,
      baseUrl: raw.baseUrl,
      model: raw.model,
      savedModels: sanitizeSavedModels(raw.savedModels, raw.model),
      hasApiKey: Boolean(raw.encryptedApiKey && raw.keyEncryptedWithOs),
      temperature: raw.temperature,
      systemPrompt: raw.systemPrompt,
      maxOutputTokens: raw.maxOutputTokens,
      contextWindow: raw.contextWindow,
      connectTimeoutMs: raw.connectTimeoutMs,
      idleTimeoutMs: raw.idleTimeoutMs
    }
  }

  private commitAiProfiles(profiles: PersistedAiProfile[], activeId: string): AiConfig {
    const active = profiles.find((p) => p.id === activeId) ?? profiles[0]
    this.data.aiProfiles = profiles
    this.data.activeAiProfileId = active.id
    this.data.aiConfig = {
      provider: active.provider,
      baseUrl: active.baseUrl,
      model: active.model,
      savedModels: active.savedModels,
      encryptedApiKey: active.encryptedApiKey,
      keyEncryptedWithOs: active.keyEncryptedWithOs,
      temperature: active.temperature,
      systemPrompt: active.systemPrompt
    }
    this.save()
    return this.getAiConfig()
  }

  public getAiConfig(): AiConfig {
    const { profiles, activeId } = this.resolvePersistedAiProfiles()
    const active = profiles.find((p) => p.id === activeId) ?? profiles[0]
    const profileIds = new Set(profiles.map((p) => p.id))
    const rawRouting = this.data.aiRouting
    const sanitizeRef = (ref?: { profileId: string; model: string }) => {
      if (!ref || !ref.profileId || !profileIds.has(ref.profileId)) return undefined
      const model = (ref.model || '').trim()
      return model ? { profileId: ref.profileId, model } : undefined
    }
    const routing: AiRoutingConfig = {
      main: sanitizeRef(rawRouting?.main) ?? { profileId: active.id, model: active.model },
      fast: sanitizeRef(rawRouting?.fast),
      reasoning: sanitizeRef(rawRouting?.reasoning),
      vision: sanitizeRef(rawRouting?.vision),
      embedding: sanitizeRef(rawRouting?.embedding),
      image: sanitizeRef(rawRouting?.image)
    }
    return {
      provider: active.provider,
      baseUrl: active.baseUrl,
      model: active.model,
      hasApiKey: Boolean(active.encryptedApiKey && active.keyEncryptedWithOs),
      temperature: active.temperature,
      systemPrompt: active.systemPrompt,
      activeProfileId: active.id,
      profiles: profiles.map((p) => this.toPublicAiProfile(p)),
      routing,
      features: normalizeAiFeatures(this.data.aiFeatures),
      customPrompts: normalizeCustomAiPrompts(this.data.aiCustomPrompts)
    }
  }

  public listAiProfiles(): AiProfile[] {
    const { profiles } = this.resolvePersistedAiProfiles()
    return profiles.map((p) => this.toPublicAiProfile(p))
  }

  public getDecryptedAiApiKey(profileId?: string): string {
    const { profiles, activeId } = this.resolvePersistedAiProfiles()
    const target =
      (profileId ? profiles.find((p) => p.id === profileId) : undefined) ??
      profiles.find((p) => p.id === activeId) ??
      profiles[0]
    if (!target?.encryptedApiKey || !target.keyEncryptedWithOs) return ''
    try {
      return this.crypto.isAvailable() ? this.crypto.decrypt(target.encryptedApiKey) : ''
    } catch {
      return ''
    }
  }

  public updateAiConfig(patch: AiConfigUpdate): AiConfig {
    const { profiles, activeId } = this.resolvePersistedAiProfiles()
    const targetId =
      patch.profileId && profiles.some((p) => p.id === patch.profileId) ? patch.profileId : activeId
    const idx = profiles.findIndex((p) => p.id === targetId)
    const prev = profiles[idx >= 0 ? idx : 0]

    const nextProvider = patch.provider ?? prev.provider
    const nextModel = patch.model !== undefined ? patch.model.trim() : prev.model
    const nextBaseUrl = patch.baseUrl !== undefined ? patch.baseUrl.trim() : prev.baseUrl
    const next: PersistedAiProfile = {
      id: prev.id,
      name:
        patch.name !== undefined && patch.name.trim()
          ? patch.name.trim()
          : patch.provider && patch.provider !== prev.provider && prev.name === getAiProviderPreset(prev.provider).label
            ? getAiProviderPreset(patch.provider).label
            : prev.name,
      provider: nextProvider,
      baseUrl: nextBaseUrl,
      model: nextModel,
      savedModels: sanitizeSavedModels(patch.savedModels ?? prev.savedModels, nextModel),
      encryptedApiKey: prev.encryptedApiKey,
      keyEncryptedWithOs: prev.keyEncryptedWithOs,
      temperature:
        patch.temperature !== undefined
          ? Math.max(0, Math.min(2, patch.temperature))
          : prev.temperature,
      systemPrompt:
        patch.systemPrompt !== undefined ? patch.systemPrompt.trim() : prev.systemPrompt,
      maxOutputTokens:
        patch.maxOutputTokens !== undefined
          ? sanitizeOptionalPositiveInt(patch.maxOutputTokens, 64, 65536)
          : prev.maxOutputTokens,
      contextWindow:
        patch.contextWindow !== undefined
          ? sanitizeOptionalPositiveInt(patch.contextWindow, 2048, 2_000_000)
          : prev.contextWindow,
      connectTimeoutMs:
        patch.connectTimeoutMs !== undefined
          ? sanitizeOptionalPositiveInt(patch.connectTimeoutMs, 2000, 120_000)
          : prev.connectTimeoutMs,
      idleTimeoutMs:
        patch.idleTimeoutMs !== undefined
          ? sanitizeOptionalPositiveInt(patch.idleTimeoutMs, 5000, 300_000)
          : prev.idleTimeoutMs
    }

    if (patch.routing !== undefined) {
      const nextRouting = { ...(this.data.aiRouting ?? {}) }
      for (const [k, v] of Object.entries(patch.routing)) {
        const tier = k as keyof typeof nextRouting
        if (v === undefined || v === null) {
          delete nextRouting[tier]
        } else {
          nextRouting[tier] = v
        }
      }
      this.data.aiRouting = nextRouting
    }
    if (patch.features !== undefined) {
      this.data.aiFeatures = normalizeAiFeatures({
        ...(this.data.aiFeatures ?? {}),
        ...patch.features
      })
    }
    if (patch.customPrompts !== undefined) {
      this.data.aiCustomPrompts = normalizeCustomAiPrompts(patch.customPrompts)
    }

    const prevOrigin = URL.parse(prev.baseUrl)?.origin
    const nextOrigin = URL.parse(next.baseUrl)?.origin
    const originChanged = Boolean(prevOrigin && nextOrigin && prevOrigin !== nextOrigin)

    if (patch.clearApiKey) {
      next.encryptedApiKey = undefined
      next.keyEncryptedWithOs = false
    } else if (patch.apiKey !== undefined && patch.apiKey.trim().length > 0) {
      next.encryptedApiKey = this.encryptSecret(patch.apiKey.trim(), ' AI API Key')
      next.keyEncryptedWithOs = true
    } else if (originChanged) {
      next.encryptedApiKey = undefined
      next.keyEncryptedWithOs = false
    }

    const updatedProfiles = profiles.map((p, i) => (i === (idx >= 0 ? idx : 0) ? next : p))
    return this.commitAiProfiles(updatedProfiles, activeId)
  }

  public upsertAiProfile(input: AiProfileInput): AiConfig {
    const { profiles, activeId } = this.resolvePersistedAiProfiles()
    const existingIdx = input.id ? profiles.findIndex((p) => p.id === input.id) : -1

    if (existingIdx >= 0) {
      const prev = profiles[existingIdx]
      const nextProvider = input.provider ?? prev.provider
      const nextModel = input.model !== undefined ? input.model.trim() : prev.model
      const nextBaseUrl = input.baseUrl !== undefined ? input.baseUrl.trim() : prev.baseUrl
      const next: PersistedAiProfile = {
        id: prev.id,
        name: input.name !== undefined && input.name.trim() ? input.name.trim() : prev.name,
        provider: nextProvider,
        baseUrl: nextBaseUrl,
        model: nextModel,
        savedModels: sanitizeSavedModels(input.savedModels ?? prev.savedModels, nextModel),
        encryptedApiKey: prev.encryptedApiKey,
        keyEncryptedWithOs: prev.keyEncryptedWithOs,
        temperature:
          input.temperature !== undefined
            ? Math.max(0, Math.min(2, input.temperature))
            : prev.temperature,
        systemPrompt:
          input.systemPrompt !== undefined ? input.systemPrompt.trim() : prev.systemPrompt,
        maxOutputTokens:
          input.maxOutputTokens !== undefined
            ? sanitizeOptionalPositiveInt(input.maxOutputTokens, 64, 65536)
            : prev.maxOutputTokens,
        contextWindow:
          input.contextWindow !== undefined
            ? sanitizeOptionalPositiveInt(input.contextWindow, 2048, 2_000_000)
            : prev.contextWindow,
        connectTimeoutMs:
          input.connectTimeoutMs !== undefined
            ? sanitizeOptionalPositiveInt(input.connectTimeoutMs, 2000, 120_000)
            : prev.connectTimeoutMs,
        idleTimeoutMs:
          input.idleTimeoutMs !== undefined
            ? sanitizeOptionalPositiveInt(input.idleTimeoutMs, 5000, 300_000)
            : prev.idleTimeoutMs
      }

      const prevOrigin = URL.parse(prev.baseUrl)?.origin
      const nextOrigin = URL.parse(next.baseUrl)?.origin
      const originChanged = Boolean(prevOrigin && nextOrigin && prevOrigin !== nextOrigin)

      if (input.clearApiKey) {
        next.encryptedApiKey = undefined
        next.keyEncryptedWithOs = false
      } else if (input.apiKey !== undefined && input.apiKey.trim().length > 0) {
        next.encryptedApiKey = this.encryptSecret(input.apiKey.trim(), ' AI API Key')
        next.keyEncryptedWithOs = true
      } else if (originChanged) {
        next.encryptedApiKey = undefined
        next.keyEncryptedWithOs = false
      }

      const nextProfiles = profiles.map((p, i) => (i === existingIdx ? next : p))
      if (input.activate && this.data.aiRouting?.main) {
        delete this.data.aiRouting.main
      }
      return this.commitAiProfiles(nextProfiles, input.activate ? next.id : activeId)
    }

    const provider: AiProviderPreset = input.provider ?? 'deepseek'
    const preset = getAiProviderPreset(provider)
    const model = (input.model ?? preset.defaultModel).trim()
    const baseUrl = (input.baseUrl ?? preset.baseUrl).trim()
    const id = input.id?.trim() || `prof-${crypto.randomUUID().slice(0, 10)}`

    let encryptedApiKey: string | undefined
    let keyEncryptedWithOs = false
    if (input.apiKey && input.apiKey.trim().length > 0) {
      encryptedApiKey = this.encryptSecret(input.apiKey.trim(), ' AI API Key')
      keyEncryptedWithOs = true
    }

    const created: PersistedAiProfile = {
      id,
      name: input.name?.trim() || preset.label,
      provider,
      baseUrl,
      model,
      savedModels: sanitizeSavedModels(input.savedModels, model),
      encryptedApiKey,
      keyEncryptedWithOs,
      temperature:
        input.temperature !== undefined ? Math.max(0, Math.min(2, input.temperature)) : 0.7,
      systemPrompt:
        input.systemPrompt !== undefined && input.systemPrompt.trim()
          ? input.systemPrompt.trim()
          : DEFAULT_AI_SYSTEM_PROMPT,
      maxOutputTokens: sanitizeOptionalPositiveInt(input.maxOutputTokens, 64, 65536),
      contextWindow: sanitizeOptionalPositiveInt(input.contextWindow, 2048, 2_000_000),
      connectTimeoutMs: sanitizeOptionalPositiveInt(input.connectTimeoutMs, 2000, 120_000),
      idleTimeoutMs: sanitizeOptionalPositiveInt(input.idleTimeoutMs, 5000, 300_000)
    }

    const nextProfiles = [...profiles, created].slice(0, 24)
    return this.commitAiProfiles(nextProfiles, input.activate !== false ? created.id : activeId)
  }

  public setActiveAiProfile(profileId: string, modelOverride?: string): AiConfig {
    const { profiles, activeId } = this.resolvePersistedAiProfiles()
    const idx = profiles.findIndex((p) => p.id === profileId)
    if (idx < 0) return this.getAiConfig()
    const cleanModel = modelOverride?.trim()
    const nextProfiles = cleanModel
      ? profiles.map((p, i) =>
          i === idx
            ? {
                ...p,
                model: cleanModel,
                savedModels: sanitizeSavedModels(p.savedModels, cleanModel)
              }
            : p
        )
      : profiles
    // Switching the active default profile/model should always take effect instead of being shadowed by a stale routing.main override.
    if (this.data.aiRouting?.main) {
      delete this.data.aiRouting.main
    }
    return this.commitAiProfiles(nextProfiles, profileId || activeId)
  }

  public deleteAiProfile(profileId: string): AiConfig {
    const { profiles, activeId } = this.resolvePersistedAiProfiles()
    if (profiles.length <= 1) {
      return this.getAiConfig()
    }
    const remaining = profiles.filter((p) => p.id !== profileId)
    if (remaining.length === profiles.length) return this.getAiConfig()
    const nextActive = remaining.some((p) => p.id === activeId) ? activeId : remaining[0].id
    return this.commitAiProfiles(remaining, nextActive)
  }

  public getGitConfig(vaultPath: string): GitConfig {
    const key = path.resolve(vaultPath)
    const raw = this.data.vaultGitConfigs[key]
    if (!raw) return defaultGitConfig()
    return {
      remoteUrl: raw.remoteUrl || '',
      branch: raw.branch || 'main',
      authType: raw.authType || 'https_token',
      username: raw.username || '',
      hasToken: Boolean(raw.encryptedToken),
      autoSyncEnabled: raw.autoSyncEnabled ?? true,
      syncIntervalMinutes: raw.syncIntervalMinutes ?? 15,
      debounceSeconds: raw.debounceSeconds ?? 60,
      syncOnQuit: raw.syncOnQuit ?? true,
      mirrorExportsMd: raw.mirrorExportsMd ?? false,
      gitBinaryPath: raw.gitBinaryPath || ''
    }
  }

  public getDecryptedGitToken(vaultPath: string): string {
    const key = path.resolve(vaultPath)
    const raw = this.data.vaultGitConfigs[key]
    if (!raw?.encryptedToken || !raw.tokenEncryptedWithOs) return ''
    try {
      return this.crypto.isAvailable() ? this.crypto.decrypt(raw.encryptedToken) : ''
    } catch {
      return ''
    }
  }

  public getAutoLaunchPrefs(): { openAtLogin: boolean; openAsHidden: boolean } {
    return {
      openAtLogin: Boolean(this.data.autoLaunch?.openAtLogin),
      openAsHidden: Boolean(this.data.autoLaunch?.openAsHidden)
    }
  }

  public setAutoLaunchPrefs(patch: {
    openAtLogin?: boolean
    openAsHidden?: boolean
  }): { openAtLogin: boolean; openAsHidden: boolean } {
    const prev = this.getAutoLaunchPrefs()
    this.data.autoLaunch = {
      openAtLogin: patch.openAtLogin !== undefined ? Boolean(patch.openAtLogin) : prev.openAtLogin,
      openAsHidden: patch.openAsHidden !== undefined ? Boolean(patch.openAsHidden) : prev.openAsHidden
    }
    this.save()
    return this.getAutoLaunchPrefs()
  }

  public updateGitConfig(vaultPath: string, patch: GitConfigUpdate): GitConfig {
    const key = path.resolve(vaultPath)
    const existing = this.data.vaultGitConfigs[key] || {
      ...defaultGitConfig(),
      encryptedToken: undefined,
      tokenEncryptedWithOs: false
    }

    const updated: PersistedVaultGitConfig = {
      remoteUrl: patch.remoteUrl !== undefined ? validateGitRemoteUrl(patch.remoteUrl) : existing.remoteUrl,
      branch: patch.branch !== undefined ? patch.branch.trim() || 'main' : existing.branch,
      authType: patch.authType !== undefined ? patch.authType : existing.authType,
      username: patch.username !== undefined ? patch.username.trim() : existing.username,
      encryptedToken: existing.encryptedToken,
      tokenEncryptedWithOs: existing.tokenEncryptedWithOs,
      autoSyncEnabled:
        patch.autoSyncEnabled !== undefined ? patch.autoSyncEnabled : existing.autoSyncEnabled,
      syncIntervalMinutes:
        patch.syncIntervalMinutes !== undefined
          ? Math.max(1, patch.syncIntervalMinutes)
          : existing.syncIntervalMinutes,
      debounceSeconds:
        patch.debounceSeconds !== undefined
          ? Math.max(10, patch.debounceSeconds)
          : existing.debounceSeconds,
      syncOnQuit: patch.syncOnQuit !== undefined ? patch.syncOnQuit : existing.syncOnQuit,
      mirrorExportsMd:
        patch.mirrorExportsMd !== undefined ? patch.mirrorExportsMd : existing.mirrorExportsMd,
      gitBinaryPath:
        patch.gitBinaryPath !== undefined ? patch.gitBinaryPath.trim() : existing.gitBinaryPath
    }

    if (patch.clearToken) {
      updated.encryptedToken = undefined
      updated.tokenEncryptedWithOs = false
    } else if (patch.token !== undefined && patch.token.length > 0) {
      updated.encryptedToken = this.encryptSecret(patch.token, ' Git 令牌')
      updated.tokenEncryptedWithOs = true
    }

    this.data.vaultGitConfigs[key] = updated
    this.save()
    return this.getGitConfig(key)
  }

  private toPublicWebhookChannel(entry: PersistedWebhookChannel): WebhookChannel {
    return {
      id: entry.id,
      provider: entry.provider,
      name: entry.name,
      enabled: entry.enabled,
      forwardReminders: entry.forwardReminders,
      urlPreview: entry.urlPreview,
      hasWebhookUrl: Boolean(entry.encryptedUrl && entry.urlEncryptedWithOs),
      hasSecret: Boolean(entry.encryptedSecret && entry.secretEncryptedWithOs),
      updatedAt: entry.updatedAt
    }
  }

  private decryptWebhookTarget(entry: PersistedWebhookChannel): {
    channel: WebhookChannel
    webhookUrl: string
    secret: string
  } {
    let webhookUrl = ''
    let secret = ''
    if (entry.encryptedUrl && entry.urlEncryptedWithOs && this.crypto.isAvailable()) {
      try {
        webhookUrl = this.crypto.decrypt(entry.encryptedUrl)
      } catch {
        webhookUrl = ''
      }
    }
    if (entry.encryptedSecret && entry.secretEncryptedWithOs && this.crypto.isAvailable()) {
      try {
        secret = this.crypto.decrypt(entry.encryptedSecret)
      } catch {
        secret = ''
      }
    }
    return {
      channel: this.toPublicWebhookChannel(entry),
      webhookUrl,
      secret
    }
  }

  public listWebhookChannels(): WebhookChannel[] {
    return (this.data.webhookChannels ?? []).map((entry) => this.toPublicWebhookChannel(entry))
  }

  public upsertWebhookChannel(input: WebhookChannelUpsertInput): WebhookChannel[] {
    if (!isWebhookProvider(input?.provider)) {
      throw new Error('不支持的群机器人平台')
    }
    const provider = input.provider
    const meta = WEBHOOK_PROVIDERS[provider]
    const name = String(input.name ?? '').trim().slice(0, 40)
    if (!name) {
      throw new Error('请填写机器人名称（例如：工作群提醒）')
    }
    const list = [...(this.data.webhookChannels ?? [])]
    const now = Date.now()
    const targetId = typeof input.id === 'string' ? input.id.trim() : ''
    const existingIndex = targetId ? list.findIndex((c) => c.id === targetId) : -1
    const rawUrl = typeof input.webhookUrl === 'string' ? input.webhookUrl.trim() : ''

    if (existingIndex >= 0) {
      const prev = list[existingIndex]
      const providerChanged = prev.provider !== provider
      let encryptedUrl = prev.encryptedUrl
      let urlEncryptedWithOs = prev.urlEncryptedWithOs
      let urlPreview = prev.urlPreview
      if (rawUrl) {
        const validated = validateWebhookUrl(provider, rawUrl)
        encryptedUrl = this.encryptSecret(validated, ` ${meta.shortLabel} Webhook`)
        urlEncryptedWithOs = true
        urlPreview = maskWebhookUrl(provider, validated)
      } else if (providerChanged) {
        throw new Error(`切换为${meta.shortLabel}后，请重新填写对应的 Webhook 地址`)
      }

      let encryptedSecret = providerChanged ? undefined : prev.encryptedSecret
      let secretEncryptedWithOs = providerChanged ? false : prev.secretEncryptedWithOs
      if (!meta.supportsSecret) {
        encryptedSecret = undefined
        secretEncryptedWithOs = false
      } else if (input.secret !== undefined) {
        const trimmedSecret = String(input.secret).trim()
        if (!trimmedSecret) {
          encryptedSecret = undefined
          secretEncryptedWithOs = false
        } else {
          encryptedSecret = this.encryptSecret(trimmedSecret, ` ${meta.shortLabel}密钥`)
          secretEncryptedWithOs = true
        }
      }

      list[existingIndex] = {
        ...prev,
        provider,
        name,
        enabled: input.enabled !== undefined ? Boolean(input.enabled) : prev.enabled,
        forwardReminders:
          input.forwardReminders !== undefined
            ? Boolean(input.forwardReminders)
            : prev.forwardReminders,
        urlPreview,
        encryptedUrl,
        urlEncryptedWithOs,
        encryptedSecret,
        secretEncryptedWithOs,
        updatedAt: now
      }
    } else {
      if (list.length >= MAX_WEBHOOK_CHANNELS) {
        throw new Error(`最多支持配置 ${MAX_WEBHOOK_CHANNELS} 个群机器人`)
      }
      if (!rawUrl) {
        throw new Error(`请填写${meta.shortLabel}机器人 Webhook 地址`)
      }
      const validated = validateWebhookUrl(provider, rawUrl)
      const encryptedUrl = this.encryptSecret(validated, ` ${meta.shortLabel} Webhook`)
      const urlPreview = maskWebhookUrl(provider, validated)
      let encryptedSecret: string | undefined
      let secretEncryptedWithOs = false
      if (meta.supportsSecret && typeof input.secret === 'string' && input.secret.trim()) {
        encryptedSecret = this.encryptSecret(input.secret.trim(), ` ${meta.shortLabel}密钥`)
        secretEncryptedWithOs = true
      }
      list.push({
        id: crypto.randomUUID(),
        provider,
        name,
        enabled: input.enabled !== false,
        forwardReminders: input.forwardReminders !== false,
        urlPreview,
        encryptedUrl,
        urlEncryptedWithOs: true,
        encryptedSecret,
        secretEncryptedWithOs,
        updatedAt: now
      })
    }

    this.data.webhookChannels = list
    this.save()
    return this.listWebhookChannels()
  }

  public deleteWebhookChannel(id: string): WebhookChannel[] {
    const targetId = String(id ?? '').trim()
    const list = this.data.webhookChannels ?? []
    const next = list.filter((c) => c.id !== targetId)
    if (next.length !== list.length) {
      this.data.webhookChannels = next
      this.save()
    }
    return this.listWebhookChannels()
  }

  public getResolvedWebhookTarget(id: string): {
    channel: WebhookChannel
    webhookUrl: string
    secret: string
  } | null {
    const targetId = String(id ?? '').trim()
    const entry = (this.data.webhookChannels ?? []).find((c) => c.id === targetId)
    if (!entry) return null
    return this.decryptWebhookTarget(entry)
  }

  public getFloatingOrbPrefs(): FloatingOrbPrefs {
    const raw = this.data.floatingOrb
    const defaults = defaultFloatingOrbPrefs()
    if (!raw || typeof raw !== 'object') return defaults
    const dockEdge = raw.dockEdge === 'left' || raw.dockEdge === 'right' ? raw.dockEdge : 'none'
    const menuSize =
      typeof raw.menuWidth === 'number' || typeof raw.menuHeight === 'number'
        ? clampOrbMenuCardSize(raw.menuWidth, raw.menuHeight)
        : undefined
    return {
      enabled: Boolean(raw.enabled),
      // Keep the floating orb permanently pinned above other windows and workspaces;
      // users hide it explicitly via the right-click menu, tray, or settings.
      alwaysOnTop: true,
      autoDockEdge: raw.autoDockEdge !== false,
      dockEdge,
      size: clampOrbSize(raw.size),
      opacity: clampOrbOpacity(raw.opacity),
      x: typeof raw.x === 'number' && Number.isFinite(raw.x) ? Math.round(raw.x) : undefined,
      y: typeof raw.y === 'number' && Number.isFinite(raw.y) ? Math.round(raw.y) : undefined,
      ...(menuSize ? { menuWidth: menuSize.width, menuHeight: menuSize.height } : {})
    }
  }

  public updateFloatingOrbPrefs(patch: Partial<FloatingOrbPrefs>): FloatingOrbPrefs {
    const prev = this.getFloatingOrbPrefs()
    const nextDock =
      patch.dockEdge === 'left' || patch.dockEdge === 'right' || patch.dockEdge === 'none'
        ? patch.dockEdge
        : prev.dockEdge
    const hasMenuPatch = patch.menuWidth !== undefined || patch.menuHeight !== undefined
    const nextMenu = hasMenuPatch
      ? clampOrbMenuCardSize(patch.menuWidth ?? prev.menuWidth, patch.menuHeight ?? prev.menuHeight)
      : prev.menuWidth !== undefined || prev.menuHeight !== undefined
        ? clampOrbMenuCardSize(prev.menuWidth, prev.menuHeight)
        : undefined
    const next: FloatingOrbPrefs = {
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : prev.enabled,
      alwaysOnTop: true,
      autoDockEdge: patch.autoDockEdge !== undefined ? Boolean(patch.autoDockEdge) : prev.autoDockEdge,
      dockEdge: nextDock,
      size: patch.size !== undefined ? clampOrbSize(patch.size) : prev.size,
      opacity: patch.opacity !== undefined ? clampOrbOpacity(patch.opacity) : prev.opacity,
      x: patch.x !== undefined && Number.isFinite(patch.x) ? Math.round(patch.x) : prev.x,
      y: patch.y !== undefined && Number.isFinite(patch.y) ? Math.round(patch.y) : prev.y,
      ...(nextMenu ? { menuWidth: nextMenu.width, menuHeight: nextMenu.height } : {})
    }
    this.data.floatingOrb = next
    this.save()
    return next
  }

  public getOrbExternalApps(): OrbExternalApp[] {
    const raw = this.data.floatingOrbExternalApps
    if (!Array.isArray(raw)) return []
    const out: OrbExternalApp[] = []
    const seen = new Set<string>()
    for (const item of raw) {
      if (!item || typeof item.id !== 'string' || typeof item.path !== 'string' || typeof item.name !== 'string') {
        continue
      }
      const id = item.id.trim()
      const name = item.name.trim()
      const appPath = item.path.trim()
      if (!id || !name || !appPath || seen.has(id)) continue
      seen.add(id)
      const shortcut = typeof item.shortcut === 'string' && item.shortcut.trim() ? item.shortcut.trim() : undefined
      out.push({ id, name, path: appPath, ...(shortcut ? { shortcut } : {}) })
    }
    return out
  }

  public addOrbExternalApp(input: { id: string; name: string; path: string; shortcut?: string }): OrbExternalApp[] {
    const list = this.getOrbExternalApps()
    const normalizedPath = input.path.trim()
    if (list.some((item) => item.path === normalizedPath)) return list
    const shortcut = typeof input.shortcut === 'string' && input.shortcut.trim() ? input.shortcut.trim() : undefined
    const next: OrbExternalApp[] = [
      ...list,
      { id: input.id.trim(), name: input.name.trim(), path: normalizedPath, ...(shortcut ? { shortcut } : {}) }
    ]
    this.data.floatingOrbExternalApps = next
    this.save()
    return next
  }

  public updateOrbExternalApp(
    id: string,
    patch: { name?: string; shortcut?: string | null }
  ): OrbExternalApp[] {
    const list = this.getOrbExternalApps()
    let changed = false
    const next = list.map((item) => {
      if (item.id !== id) return item
      changed = true
      const name = patch.name !== undefined && patch.name.trim() ? patch.name.trim() : item.name
      const shortcut =
        patch.shortcut === null || patch.shortcut === ''
          ? undefined
          : patch.shortcut !== undefined
            ? patch.shortcut.trim()
            : item.shortcut
      return { id: item.id, name, path: item.path, ...(shortcut ? { shortcut } : {}) }
    })
    if (changed) {
      this.data.floatingOrbExternalApps = next
      this.save()
    }
    return next
  }

  public removeOrbExternalApp(id: string): OrbExternalApp[] {
    const list = this.getOrbExternalApps()
    const next = list.filter((item) => item.id !== id)
    if (next.length !== list.length) {
      this.data.floatingOrbExternalApps = next
      this.save()
    }
    return next
  }

  public moveOrbExternalApp(move: { id: string; targetId: string; position: 'before' | 'after' }): OrbExternalApp[] {
    const list = this.getOrbExternalApps()
    const from = list.findIndex((item) => item.id === move.id)
    const target = list.findIndex((item) => item.id === move.targetId)
    if (from < 0 || target < 0 || from === target) return list
    const insertion = target + (move.position === 'after' ? 1 : 0) - (from < target ? 1 : 0)
    if (insertion === from) return list
    const next = list.slice()
    const [moved] = next.splice(from, 1)
    next.splice(insertion, 0, moved)
    this.data.floatingOrbExternalApps = next
    this.save()
    return next
  }

  public getOrbMenuOrder(): string[] {
    return normalizeOrbMenuOrder(this.data.floatingOrbItemOrder)
  }

  public setOrbMenuOrder(keys: string[]): string[] {
    const out = normalizeOrbMenuOrder(keys)
    this.data.floatingOrbItemOrder = out
    this.save()
    return out
  }

  public getReminderWebhookTargets(): Array<{
    channel: WebhookChannel
    webhookUrl: string
    secret: string
  }> {
    return (this.data.webhookChannels ?? [])
      .filter((c) => c.enabled && c.forwardReminders)
      .map((entry) => this.decryptWebhookTarget(entry))
  }

  public getMcpBridgeConfig(): McpBridgeConfig {
    return normalizeMcpBridgeConfig(this.data.mcpBridge ?? DEFAULT_MCP_BRIDGE_CONFIG)
  }

  public updateMcpBridgeConfig(patch: Partial<McpBridgeConfig>): McpBridgeConfig {
    const next = normalizeMcpBridgeConfig({
      ...this.getMcpBridgeConfig(),
      ...patch
    })
    this.data.mcpBridge = next
    this.save()
    return next
  }
}

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import webpush from 'web-push'
import type { GitAuthType, GitConfig } from '@shared/types'

export interface PushSubscriptionRecord {
  id: string
  endpoint: string
  keys: {
    p256dh: string
    auth: string
  }
  deviceLabel: string
  createdAt: number
  lastSuccessAt: number | null
}

export interface MobileNotificationConfig {
  webPushEnabled: boolean
  vapidPublicKey: string
  vapidPrivateKey: string
  vapidSubject: string
  barkUrl: string
  icsToken: string
  subscriptions: PushSubscriptionRecord[]
}

export interface MobileGitPersistedConfig {
  remoteUrl: string
  branch: string
  authType: GitAuthType
  username: string
  token: string
  autoSyncEnabled: boolean
  syncIntervalMinutes: number
  debounceSeconds: number
  gitBinaryPath: string
}

export interface MobileServerConfig {
  version: number
  deviceName: string
  vaultDir: string
  localSourceVaultPath: string
  authPinSalt: string
  authPinHash: string
  sessionSecret: string
  apiToken: string
  git: MobileGitPersistedConfig
  notifications: MobileNotificationConfig
}

export interface PublicMobileConfig {
  deviceName: string
  vaultDir: string
  localSourceVaultPath: string
  git: GitConfig
  notifications: {
    webPushEnabled: boolean
    vapidPublicKey: string
    subscriptionCount: number
    subscriptions: Array<{
      id: string
      deviceLabel: string
      createdAt: number
      lastSuccessAt: number | null
    }>
    barkConfigured: boolean
    barkUrlMasked: string
    icsToken: string
  }
  apiTokenMasked: string
}

export function loadDotEnvFile(envPath: string): void {
  if (!fs.existsSync(envPath)) return
  try {
    const raw = fs.readFileSync(envPath, 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const eq = trimmed.indexOf('=')
      if (eq <= 0) continue
      const key = trimmed.slice(0, eq).trim()
      if (!/^[A-Z0-9_]+$/.test(key) || process.env[key] !== undefined) continue
      let value = trimmed.slice(eq + 1).trim()
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }
      process.env[key] = value
    }
  } catch {
    // ignore malformed .env
  }
}

export function hashPin(pin: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(pin, actualSalt, 32).toString('hex')
  return { salt: actualSalt, hash: derived }
}

export function verifyPinHash(pin: string, salt: string, expectedHash: string): boolean {
  if (!pin || !salt || !expectedHash) return false
  try {
    const derived = crypto.scryptSync(pin, salt, 32)
    const expected = Buffer.from(expectedHash, 'hex')
    if (derived.length !== expected.length) return false
    return crypto.timingSafeEqual(derived, expected)
  } catch {
    return false
  }
}

export function maskSecret(secret: string): string {
  const s = secret.trim()
  if (!s) return ''
  if (s.length <= 8) return '••••••••'
  return `${s.slice(0, 4)}••••${s.slice(-4)}`
}

export function maskBarkUrl(rawUrl: string): string {
  const s = rawUrl.trim()
  if (!s) return ''
  try {
    const parsed = new URL(s)
    const segments = parsed.pathname.split('/').filter(Boolean)
    if (segments.length > 0) {
      const last = segments[segments.length - 1]
      segments[segments.length - 1] = last.length > 6 ? `${last.slice(0, 3)}•••${last.slice(-3)}` : '•••'
    }
    return `${parsed.origin}/${segments.join('/')}`
  } catch {
    return maskSecret(s)
  }
}

export function resolveMobileHomeDir(): string {
  const custom = process.env.MARKVAULT_MOBILE_HOME?.trim()
  if (custom) return path.resolve(custom)
  return path.join(os.homedir(), '.markvault-mobile')
}

export class MobileConfigStore {
  public readonly homeDir: string
  public readonly configPath: string
  private config: MobileServerConfig
  public initialGeneratedPin: string | null = null

  constructor(homeDir = resolveMobileHomeDir()) {
    this.homeDir = path.resolve(homeDir)
    this.configPath = path.join(this.homeDir, 'config.json')
    fs.mkdirSync(this.homeDir, { recursive: true, mode: 0o700 })
    this.config = this.loadOrInitialize()
  }

  private loadOrInitialize(): MobileServerConfig {
    let loaded: Partial<MobileServerConfig> | null = null
    if (fs.existsSync(this.configPath)) {
      try {
        loaded = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Partial<MobileServerConfig>
      } catch {
        loaded = null
      }
    }

    const envPin = process.env.MARKVAULT_MOBILE_PIN?.trim()
    let authPinSalt = loaded?.authPinSalt || ''
    let authPinHash = loaded?.authPinHash || ''
    if (envPin) {
      const hashed = hashPin(envPin)
      authPinSalt = hashed.salt
      authPinHash = hashed.hash
    } else if (!authPinSalt || !authPinHash) {
      const generated = String(crypto.randomInt(100000, 999999))
      const hashed = hashPin(generated)
      authPinSalt = hashed.salt
      authPinHash = hashed.hash
      this.initialGeneratedPin = generated
    }

    const vapidKeys =
      loaded?.notifications?.vapidPublicKey && loaded?.notifications?.vapidPrivateKey
        ? {
            publicKey: loaded.notifications.vapidPublicKey,
            privateKey: loaded.notifications.vapidPrivateKey
          }
        : webpush.generateVAPIDKeys()

    const publicUrl = process.env.MARKVAULT_PUBLIC_URL?.trim()
    const vapidSubject =
      publicUrl && /^https?:\/\//i.test(publicUrl)
        ? publicUrl
        : loaded?.notifications?.vapidSubject || 'mailto:markvault-mobile@localhost'

    const envSyncMin = Number.parseInt(process.env.MARKVAULT_SYNC_INTERVAL_MIN || '', 10)
    const defaultVaultDir = path.join(this.homeDir, 'vault')
    const envVaultDir = process.env.MARKVAULT_VAULT_DIR?.trim()

    const merged: MobileServerConfig = {
      version: 1,
      deviceName: loaded?.deviceName || process.env.MARKVAULT_DEVICE_NAME?.trim() || 'MarkVault-iPhone',
      vaultDir: envVaultDir ? path.resolve(envVaultDir) : loaded?.vaultDir || defaultVaultDir,
      localSourceVaultPath:
        process.env.MARKVAULT_LOCAL_SOURCE_VAULT?.trim() || loaded?.localSourceVaultPath || '',
      authPinSalt,
      authPinHash,
      sessionSecret: loaded?.sessionSecret || crypto.randomBytes(32).toString('hex'),
      apiToken: process.env.MARKVAULT_API_TOKEN?.trim() || loaded?.apiToken || crypto.randomBytes(24).toString('hex'),
      git: {
        remoteUrl: process.env.MARKVAULT_GIT_REMOTE?.trim() || loaded?.git?.remoteUrl || '',
        branch: process.env.MARKVAULT_GIT_BRANCH?.trim() || loaded?.git?.branch || 'main',
        authType:
          (process.env.MARKVAULT_GIT_AUTH_TYPE?.trim() as GitAuthType) ||
          loaded?.git?.authType ||
          'https_token',
        username: process.env.MARKVAULT_GIT_USERNAME?.trim() || loaded?.git?.username || '',
        token: process.env.MARKVAULT_GIT_TOKEN?.trim() || loaded?.git?.token || '',
        autoSyncEnabled:
          loaded?.git?.autoSyncEnabled !== undefined ? Boolean(loaded.git.autoSyncEnabled) : true,
        syncIntervalMinutes:
          Number.isFinite(envSyncMin) && envSyncMin >= 1
            ? Math.min(180, envSyncMin)
            : loaded?.git?.syncIntervalMinutes ?? 5,
        debounceSeconds: loaded?.git?.debounceSeconds ?? 15,
        gitBinaryPath: loaded?.git?.gitBinaryPath || ''
      },
      notifications: {
        webPushEnabled:
          loaded?.notifications?.webPushEnabled !== undefined
            ? Boolean(loaded.notifications.webPushEnabled)
            : true,
        vapidPublicKey: vapidKeys.publicKey,
        vapidPrivateKey: vapidKeys.privateKey,
        vapidSubject,
        barkUrl: process.env.MARKVAULT_BARK_URL?.trim() || loaded?.notifications?.barkUrl || '',
        icsToken: loaded?.notifications?.icsToken || crypto.randomBytes(16).toString('hex'),
        subscriptions: Array.isArray(loaded?.notifications?.subscriptions)
          ? loaded.notifications.subscriptions
          : []
      }
    }

    this.saveRaw(merged)
    return merged
  }

  private saveRaw(cfg: MobileServerConfig): void {
    const tmpPath = `${this.configPath}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(tmpPath, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tmpPath, this.configPath)
  }

  public get(): MobileServerConfig {
    return this.config
  }

  public getGitConfig(): GitConfig {
    const g = this.config.git
    return {
      remoteUrl: g.remoteUrl,
      branch: g.branch || 'main',
      authType: g.authType || 'https_token',
      username: g.username || '',
      hasToken: Boolean(g.token.trim()),
      autoSyncEnabled: g.autoSyncEnabled,
      syncIntervalMinutes: Math.max(1, Math.min(180, g.syncIntervalMinutes || 5)),
      debounceSeconds: Math.max(5, Math.min(300, g.debounceSeconds || 15)),
      syncOnQuit: false,
      mirrorExportsMd: false,
      gitBinaryPath: g.gitBinaryPath || ''
    }
  }

  public getGitToken(): string {
    return this.config.git.token || ''
  }

  public updateGitConfig(patch: {
    remoteUrl?: string
    branch?: string
    authType?: GitAuthType
    username?: string
    token?: string
    clearToken?: boolean
    autoSyncEnabled?: boolean
    syncIntervalMinutes?: number
    debounceSeconds?: number
  }): GitConfig {
    const next = { ...this.config.git }
    if (patch.remoteUrl !== undefined) next.remoteUrl = patch.remoteUrl.trim()
    if (patch.branch !== undefined) next.branch = patch.branch.trim() || 'main'
    if (patch.authType !== undefined) next.authType = patch.authType
    if (patch.username !== undefined) next.username = patch.username.trim()
    if (patch.clearToken) {
      next.token = ''
    } else if (patch.token !== undefined && patch.token.trim()) {
      next.token = patch.token.trim()
    }
    if (patch.autoSyncEnabled !== undefined) next.autoSyncEnabled = Boolean(patch.autoSyncEnabled)
    if (patch.syncIntervalMinutes !== undefined && Number.isFinite(patch.syncIntervalMinutes)) {
      next.syncIntervalMinutes = Math.max(1, Math.min(180, Math.round(patch.syncIntervalMinutes)))
    }
    if (patch.debounceSeconds !== undefined && Number.isFinite(patch.debounceSeconds)) {
      next.debounceSeconds = Math.max(5, Math.min(300, Math.round(patch.debounceSeconds)))
    }
    this.config = { ...this.config, git: next }
    this.saveRaw(this.config)
    return this.getGitConfig()
  }

  public updatePin(newPin: string): void {
    const trimmed = newPin.trim()
    if (trimmed.length < 4 || trimmed.length > 64) {
      throw new Error('访问口令长度需在 4 到 64 位之间')
    }
    const hashed = hashPin(trimmed)
    this.config = {
      ...this.config,
      authPinSalt: hashed.salt,
      authPinHash: hashed.hash,
      sessionSecret: crypto.randomBytes(32).toString('hex')
    }
    this.saveRaw(this.config)
  }

  public rotateApiToken(): string {
    const token = crypto.randomBytes(24).toString('hex')
    this.config = { ...this.config, apiToken: token }
    this.saveRaw(this.config)
    return token
  }

  public updateLocalSourceVaultPath(sourcePath: string): void {
    this.config = { ...this.config, localSourceVaultPath: sourcePath.trim() }
    this.saveRaw(this.config)
  }

  public updateNotifications(patch: {
    webPushEnabled?: boolean
    barkUrl?: string
    clearBarkUrl?: boolean
    rotateIcsToken?: boolean
  }): void {
    const next = { ...this.config.notifications }
    if (patch.webPushEnabled !== undefined) next.webPushEnabled = Boolean(patch.webPushEnabled)
    if (patch.clearBarkUrl) {
      next.barkUrl = ''
    } else if (patch.barkUrl !== undefined) {
      const cleaned = patch.barkUrl.trim()
      if (cleaned && !/^https?:\/\//i.test(cleaned)) {
        throw new Error('Bark 推送地址必须以 http:// 或 https:// 开头')
      }
      next.barkUrl = cleaned.replace(/\/+$/, '')
    }
    if (patch.rotateIcsToken) {
      next.icsToken = crypto.randomBytes(16).toString('hex')
    }
    this.config = { ...this.config, notifications: next }
    this.saveRaw(this.config)
  }

  public upsertPushSubscription(sub: {
    endpoint: string
    keys: { p256dh: string; auth: string }
    deviceLabel?: string
  }): PushSubscriptionRecord {
    const endpoint = sub.endpoint.trim()
    if (!endpoint || !sub.keys?.p256dh || !sub.keys?.auth) {
      throw new Error('无效的 Web Push 订阅数据')
    }
    const existing = this.config.notifications.subscriptions.find((s) => s.endpoint === endpoint)
    const record: PushSubscriptionRecord = existing
      ? {
          ...existing,
          keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
          deviceLabel: (sub.deviceLabel || existing.deviceLabel || 'iPhone').slice(0, 60)
        }
      : {
          id: crypto.randomBytes(8).toString('hex'),
          endpoint,
          keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
          deviceLabel: (sub.deviceLabel || 'iPhone').slice(0, 60),
          createdAt: Date.now(),
          lastSuccessAt: null
        }

    const filtered = this.config.notifications.subscriptions.filter((s) => s.endpoint !== endpoint)
    const nextSubs = [record, ...filtered].slice(0, 12)
    this.config = {
      ...this.config,
      notifications: {
        ...this.config.notifications,
        subscriptions: nextSubs
      }
    }
    this.saveRaw(this.config)
    return record
  }

  public removePushSubscription(endpointOrId: string): boolean {
    const before = this.config.notifications.subscriptions.length
    const nextSubs = this.config.notifications.subscriptions.filter(
      (s) => s.endpoint !== endpointOrId && s.id !== endpointOrId
    )
    if (nextSubs.length === before) return false
    this.config = {
      ...this.config,
      notifications: {
        ...this.config.notifications,
        subscriptions: nextSubs
      }
    }
    this.saveRaw(this.config)
    return true
  }

  public markSubscriptionSuccess(endpoint: string): void {
    let changed = false
    const now = Date.now()
    const nextSubs = this.config.notifications.subscriptions.map((s) => {
      if (s.endpoint !== endpoint) return s
      changed = true
      return { ...s, lastSuccessAt: now }
    })
    if (!changed) return
    this.config = {
      ...this.config,
      notifications: {
        ...this.config.notifications,
        subscriptions: nextSubs
      }
    }
    this.saveRaw(this.config)
  }

  public getPublicConfig(): PublicMobileConfig {
    const n = this.config.notifications
    return {
      deviceName: this.config.deviceName,
      vaultDir: this.config.vaultDir,
      localSourceVaultPath: this.config.localSourceVaultPath,
      git: this.getGitConfig(),
      notifications: {
        webPushEnabled: n.webPushEnabled,
        vapidPublicKey: n.vapidPublicKey,
        subscriptionCount: n.subscriptions.length,
        subscriptions: n.subscriptions.map((s) => ({
          id: s.id,
          deviceLabel: s.deviceLabel,
          createdAt: s.createdAt,
          lastSuccessAt: s.lastSuccessAt
        })),
        barkConfigured: Boolean(n.barkUrl.trim()),
        barkUrlMasked: maskBarkUrl(n.barkUrl),
        icsToken: n.icsToken
      },
      apiTokenMasked: maskSecret(this.config.apiToken)
    }
  }
}

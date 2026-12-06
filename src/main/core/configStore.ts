import fs from 'fs'
import path from 'path'
import os from 'os'
import type { AppConfig, GitConfig, GitConfigUpdate, ThemeMode, WidgetState } from '../../shared/types'

export interface SecretCryptoAdapter {
  isAvailable(): boolean
  encrypt(plainText: string): string // returns base64
  decrypt(cipherBase64: string): string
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

interface PersistedAppConfig {
  currentVaultPath: string | null
  recentVaults: string[]
  theme: ThemeMode
  deviceName: string
  vaultGitConfigs: Record<string, PersistedVaultGitConfig>
  widgetBounds?: {
    x?: number
    y?: number
    width?: number
    height?: number
    alwaysOnTop: boolean
    compact?: boolean
    anchoredToTray?: boolean
  }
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

export class ConfigStore {
  private readonly filePath: string
  private readonly crypto: SecretCryptoAdapter
  private data: PersistedAppConfig

  constructor(configDir: string, cryptoAdapter: SecretCryptoAdapter = unavailableCryptoAdapter) {
    fs.mkdirSync(configDir, { recursive: true })
    this.filePath = path.join(configDir, 'markvault-config.json')
    this.crypto = cryptoAdapter
    this.data = this.load()
    this.migrateLegacyTokens()
  }

  private load(): PersistedAppConfig {
    const defaults: PersistedAppConfig = {
      currentVaultPath: null,
      recentVaults: [],
      theme: 'system',
      deviceName: os.hostname() || (process.platform === 'darwin' ? 'Mac' : 'Windows'),
      vaultGitConfigs: {}
    }
    if (!fs.existsSync(this.filePath)) return defaults
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedAppConfig>
      return {
        ...defaults,
        ...parsed,
        recentVaults: Array.isArray(parsed.recentVaults) ? parsed.recentVaults : [],
        vaultGitConfigs: parsed.vaultGitConfigs || {}
      }
    } catch {
      return defaults
    }
  }

  private save(): void {
    const tempDir = fs.mkdtempSync(path.join(path.dirname(this.filePath), '.markvault-config-'))
    try {
      const tempFile = path.join(tempDir, 'config.json')
      fs.writeFileSync(tempFile, JSON.stringify(this.data, null, 2), { encoding: 'utf8', mode: 0o600 })
      fs.renameSync(tempFile, this.filePath)
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  }

  private migrateLegacyTokens(): void {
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
    if (changed) this.save()
  }

  public getAppConfig(): AppConfig {
    return {
      currentVaultPath: this.data.currentVaultPath,
      recentVaults: this.data.recentVaults,
      theme: this.data.theme,
      deviceName: this.data.deviceName,
      platform: process.platform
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
    this.data.theme = theme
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
      if (!this.crypto.isAvailable()) throw new Error('系统安全存储不可用，无法保存 Git 令牌')
      updated.encryptedToken = this.crypto.encrypt(patch.token)
      updated.tokenEncryptedWithOs = true
    }

    this.data.vaultGitConfigs[key] = updated
    this.save()
    return this.getGitConfig(key)
  }
}

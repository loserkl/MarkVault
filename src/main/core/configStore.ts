import fs from 'fs'
import path from 'path'
import os from 'os'
import type { AppConfig, GitConfig, GitConfigUpdate, ThemeMode } from '../../shared/types'

export interface SecretCryptoAdapter {
  isAvailable(): boolean
  encrypt(plainText: string): string // returns base64
  decrypt(cipherBase64: string): string
}

/**
 * Fallback obfuscator only used in headless test environments where Electron safeStorage isn't present.
 * In Electron runtime (macOS Keychain / Windows DPAPI), Electron's native safeStorage adapter is always injected.
 */
export const fallbackCryptoAdapter: SecretCryptoAdapter = {
  isAvailable: () => false,
  encrypt: (plain) => Buffer.from(plain, 'utf8').toString('base64'),
  decrypt: (cipher) => Buffer.from(cipher, 'base64').toString('utf8')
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

export class ConfigStore {
  private readonly filePath: string
  private readonly crypto: SecretCryptoAdapter
  private data: PersistedAppConfig

  constructor(configDir: string, cryptoAdapter: SecretCryptoAdapter = fallbackCryptoAdapter) {
    fs.mkdirSync(configDir, { recursive: true })
    this.filePath = path.join(configDir, 'markvault-config.json')
    this.crypto = cryptoAdapter
    this.data = this.load()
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
    const tmp = `${this.filePath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8')
    fs.renameSync(tmp, this.filePath)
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
    if (!raw?.encryptedToken) return ''
    try {
      if (raw.tokenEncryptedWithOs && this.crypto.isAvailable()) {
        return this.crypto.decrypt(raw.encryptedToken)
      }
      return Buffer.from(raw.encryptedToken, 'base64').toString('utf8')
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
      remoteUrl: patch.remoteUrl !== undefined ? patch.remoteUrl.trim() : existing.remoteUrl,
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
      if (this.crypto.isAvailable()) {
        updated.encryptedToken = this.crypto.encrypt(patch.token)
        updated.tokenEncryptedWithOs = true
      } else {
        updated.encryptedToken = Buffer.from(patch.token, 'utf8').toString('base64')
        updated.tokenEncryptedWithOs = false
      }
    }

    this.data.vaultGitConfigs[key] = updated
    this.save()
    return this.getGitConfig(key)
  }
}

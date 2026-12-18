import fs from 'node:fs'
import path from 'node:path'
import { VaultDatabase, verifySqliteFile } from '@core/database'
import { mergeSqliteDatabases } from '@core/sqliteMerger'
import { ReminderScheduler } from '@core/reminderScheduler'
import { WriteGate } from '@sync/writeGate'
import { cloneVaultFromGit, SyncPipeline, testRemoteGitConnection } from '@sync/pipeline'
import { SyncScheduler } from '@sync/scheduler'
import type {
  GitAuthType,
  MergeReport,
  ReminderItem,
  SyncResult,
  SyncStatus,
  VaultReloadPayload
} from '@shared/types'
import { MobileConfigStore } from './config'
import { MobilePushService } from './pushService'

export type CompanionEventType = 'sync_status' | 'vault_reloaded' | 'reminders_due'

export interface CompanionEvent {
  type: CompanionEventType
  payload: unknown
  at: number
}

type EventListener = (event: CompanionEvent) => void

function copyAssetsRecursive(srcDir: string, dstDir: string): number {
  if (!fs.existsSync(srcDir)) return 0
  let copied = 0
  fs.mkdirSync(dstDir, { recursive: true })
  const entries = fs.readdirSync(srcDir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    const srcPath = path.join(srcDir, entry.name)
    const dstPath = path.join(dstDir, entry.name)
    if (entry.isDirectory()) {
      copied += copyAssetsRecursive(srcPath, dstPath)
    } else if (entry.isFile() && !fs.existsSync(dstPath)) {
      fs.copyFileSync(srcPath, dstPath)
      copied++
    }
  }
  return copied
}

export class MobileVaultService {
  public readonly configStore: MobileConfigStore
  public readonly pushService: MobilePushService
  public readonly writeGate = new WriteGate()

  private db!: VaultDatabase
  private syncPipeline!: SyncPipeline
  private syncScheduler!: SyncScheduler
  private reminderScheduler!: ReminderScheduler
  private listeners = new Set<EventListener>()
  private lastSyncStatus: SyncStatus | null = null
  private disposed = false

  constructor(configStore: MobileConfigStore, pushService: MobilePushService) {
    this.configStore = configStore
    this.pushService = pushService
    this.mountVault(this.configStore.get().vaultDir)
  }

  public getDb(): VaultDatabase {
    return this.db
  }

  public getSyncStatus(): SyncStatus {
    return this.lastSyncStatus ?? this.syncScheduler.getStatus()
  }

  public subscribeEvents(listener: EventListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  public broadcast(type: CompanionEventType, payload: unknown): void {
    const evt: CompanionEvent = { type, payload, at: Date.now() }
    for (const listener of this.listeners) {
      try {
        listener(evt)
      } catch {
        // ignore broken SSE client
      }
    }
  }

  private mountVault(vaultDir: string): void {
    const resolvedDir = path.resolve(vaultDir)
    fs.mkdirSync(resolvedDir, { recursive: true })

    const cfg = this.configStore.get()
    this.db = new VaultDatabase(resolvedDir, cfg.deviceName)

    this.syncPipeline = new SyncPipeline({
      db: this.db,
      writeGate: this.writeGate,
      getConfig: () => this.configStore.getGitConfig(),
      getToken: () => this.configStore.getGitToken(),
      onProgress: (phase, detail) => {
        this.syncScheduler?.setPhase(phase, detail)
      },
      onDatabaseReloaded: (payload: VaultReloadPayload) => {
        this.reminderScheduler?.rearm()
        this.broadcast('vault_reloaded', payload)
      }
    })

    const logs = this.db.listSyncLogs(1)
    const initialLastSyncedAt =
      logs.length > 0 && logs[0].status !== 'error' ? logs[0].syncedAt : null

    this.syncScheduler = new SyncScheduler({
      getConfig: () => this.configStore.getGitConfig(),
      hasPendingLocalChanges: () => {
        if (this.db.isClosed()) return false
        return this.db.hasUnsnapshottedChanges()
      },
      getConflictCount: () => {
        if (this.db.isClosed()) return 0
        return this.db.getConflictCount()
      },
      executeSync: async (trigger) => {
        return this.syncPipeline.run(trigger)
      },
      onStatusChange: (status) => {
        this.lastSyncStatus = status
        this.broadcast('sync_status', status)
      },
      initialLastSyncedAt
    })

    this.reminderScheduler = new ReminderScheduler({
      db: this.db,
      isWriteLocked: () => this.writeGate.isExclusive(),
      onDue: (items: ReminderItem[]) => {
        if (items.length === 0) return
        this.broadcast('reminders_due', items)
        this.pushService.notifyReminders(items).catch((err) => {
          console.error('[markvault-mobile] push notification error:', err)
        })
        // Persist notified_at & next interval occurrence back to Git on debounce
        this.syncScheduler.notifyLocalChange()
      }
    })

    this.reminderScheduler.start()
    this.syncScheduler.start()
  }

  private async unmountVault(): Promise<void> {
    this.reminderScheduler?.stop()
    if (this.syncScheduler) {
      this.syncScheduler.stop()
      await this.syncScheduler.waitForIdle(8_000)
    }
    if (this.db && !this.db.isClosed()) {
      try {
        this.db.checkpointWal()
      } catch {
        // ignore
      }
      this.db.close()
    }
  }

  public async runMutation<T>(fn: (db: VaultDatabase) => T, opts?: { rearmReminders?: boolean }): Promise<T> {
    const result = await this.writeGate.runWrite(() => fn(this.db))
    if (opts?.rearmReminders) {
      this.reminderScheduler.rearm()
    }
    this.syncScheduler.notifyLocalChange()
    return result
  }

  public async triggerSyncNow(): Promise<SyncResult> {
    const res = await this.syncScheduler.trigger('manual')
    this.reminderScheduler.rearm()
    return res
  }

  public onGitConfigUpdated(): void {
    this.syncScheduler.onConfigUpdated()
  }

  public async testGitRemote(params: {
    remoteUrl: string
    branch?: string
    authType?: GitAuthType
    username?: string
    token?: string
  }): Promise<{ ok: boolean; message: string }> {
    const cfg = this.configStore.getGitConfig()
    const token = params.token?.trim() || this.configStore.getGitToken()
    return testRemoteGitConnection({
      remoteUrl: params.remoteUrl.trim(),
      authType: params.authType || cfg.authType || 'https_token',
      username: params.username?.trim() ?? cfg.username,
      token,
      gitBinaryPath: cfg.gitBinaryPath
    })
  }

  /**
   * Safely clones a remote MarkVault Git repository into a fresh temp folder,
   * swaps the companion vault cleanly, and starts scheduled auto-sync.
   */
  public async cloneAndBindGitRepo(params: {
    remoteUrl: string
    branch?: string
    authType?: GitAuthType
    username?: string
    token?: string
    autoSyncEnabled?: boolean
    syncIntervalMinutes?: number
  }): Promise<{ ok: true; noteCount: number; reminderCount: number; message: string }> {
    const remoteUrl = params.remoteUrl.trim()
    if (!remoteUrl) {
      throw new Error('请填写 Git 远程仓库地址')
    }
    const branch = params.branch?.trim() || 'main'
    const authType: GitAuthType = params.authType || 'https_token'
    const username = params.username?.trim() || ''
    const token = params.token?.trim() || this.configStore.getGitToken()

    const vaultDir = this.configStore.get().vaultDir
    const stagingDir = `${vaultDir}.clone-${Date.now()}`
    const backupDir = `${vaultDir}.bak-${Date.now()}`

    try {
      await cloneVaultFromGit({
        remoteUrl,
        branch,
        authType,
        username,
        token,
        targetDir: stagingDir,
        gitBinaryPath: this.configStore.getGitConfig().gitBinaryPath
      })

      const snapshotPath = path.join(stagingDir, 'data', 'notes.sqlite')
      if (fs.existsSync(snapshotPath)) {
        const check = verifySqliteFile(snapshotPath, false, true)
        if (!check.ok) {
          throw new Error(`远程仓库数据库校验失败：${check.detail}`)
        }
      }

      // Persist Git config before mounting
      this.configStore.updateGitConfig({
        remoteUrl,
        branch,
        authType,
        username,
        token: params.token?.trim() ? params.token.trim() : undefined,
        autoSyncEnabled: params.autoSyncEnabled ?? true,
        syncIntervalMinutes: params.syncIntervalMinutes ?? 5
      })

      await this.unmountVault()

      let movedOld = false
      if (fs.existsSync(vaultDir)) {
        fs.renameSync(vaultDir, backupDir)
        movedOld = true
      }

      try {
        fs.renameSync(stagingDir, vaultDir)
        this.mountVault(vaultDir)
      } catch (swapErr) {
        // Restore previous vault on mount failure
        if (movedOld && fs.existsSync(backupDir)) {
          fs.rmSync(vaultDir, { recursive: true, force: true })
          fs.renameSync(backupDir, vaultDir)
          this.mountVault(vaultDir)
        }
        throw swapErr
      }

      if (movedOld && fs.existsSync(backupDir)) {
        fs.rmSync(backupDir, { recursive: true, force: true })
      }

      const stats = this.db.getLightStats()
      const reminders = this.db.listReminders({ includeDone: false })
      this.broadcast('vault_reloaded', {
        changedNoteIds: [],
        foldersChanged: true,
        tagsChanged: true,
        remindersChanged: true
      })

      return {
        ok: true,
        noteCount: stats.noteCount,
        reminderCount: reminders.length,
        message: `已连接远程仓库并加载 ${stats.noteCount} 篇笔记、${reminders.length} 条待办提醒`
      }
    } catch (err) {
      if (fs.existsSync(stagingDir)) {
        fs.rmSync(stagingDir, { recursive: true, force: true })
      }
      throw err
    }
  }

  /**
   * Safely imports/merges data from a local Desktop MarkVault vault folder on the same machine.
   * NEVER writes to or locks desktop MarkVault's `.local/working.sqlite` — reads only the
   * compacted snapshot `data/notes.sqlite` (or copies it read-only) and merges via 3-way SQLite merge.
   */
  public async importFromLocalDesktopVault(sourceVaultPath: string): Promise<{
    ok: true
    mergeReport: MergeReport
    copiedAssets: number
    noteCount: number
  }> {
    const resolvedSource = path.resolve(sourceVaultPath.trim())
    if (!fs.existsSync(resolvedSource)) {
      throw new Error(`找不到本地笔记目录：${resolvedSource}`)
    }
    if (resolvedSource === path.resolve(this.db.paths.root)) {
      throw new Error('不能导入移动端当前自身的存储目录')
    }

    const candidateSnapshot = path.join(resolvedSource, 'data', 'notes.sqlite')
    if (!fs.existsSync(candidateSnapshot)) {
      throw new Error(
        '该目录下未找到 data/notes.sqlite。请先在桌面端 MarkVault 执行一次同步或备份以生成快照文件。'
      )
    }

    const check = verifySqliteFile(candidateSnapshot, false, true)
    if (!check.ok) {
      throw new Error(`本地快照校验失败：${check.detail}`)
    }

    const tmpDir = path.join(this.configStore.homeDir, `import-${Date.now()}`)
    fs.mkdirSync(tmpDir, { recursive: true })
    const localDump = path.join(tmpDir, 'local.sqlite')
    const remoteCopy = path.join(tmpDir, 'source.sqlite')
    const mergedOut = path.join(tmpDir, 'merged.sqlite')

    try {
      fs.copyFileSync(candidateSnapshot, remoteCopy)
      const mergeReport = await this.writeGate.withExclusive(() => {
        this.db.vacuumWorkingInto(localDump)
        const report = mergeSqliteDatabases({
          localDbPath: localDump,
          remoteDbPath: remoteCopy,
          baseDbPath: null,
          outputDbPath: mergedOut
        })
        this.db.swapWorkingDatabaseFromFile(mergedOut)
        this.db.createSnapshot(true)
        return report
      })

      const copiedAssets = copyAssetsRecursive(
        path.join(resolvedSource, 'assets'),
        this.db.paths.assetsDir
      )

      this.configStore.updateLocalSourceVaultPath(resolvedSource)
      this.reminderScheduler.rearm()
      this.syncScheduler.notifyLocalChange()
      this.broadcast('vault_reloaded', {
        changedNoteIds: [],
        foldersChanged: true,
        tagsChanged: true,
        remindersChanged: true
      })

      return {
        ok: true,
        mergeReport,
        copiedAssets,
        noteCount: this.db.getLightStats().noteCount
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  }

  public async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.listeners.clear()
    await this.unmountVault()
  }
}

import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { app, shell } from 'electron'
import { resolveWindowsPowerShellPath } from '../core/winPowerShell'
import {
  dedupeStagedPaths,
  isProtectedSystemPath,
  type DiskDeleteItemResult,
  type DiskDeleteMode,
  type DiskDeleteResponse,
  type DiskOpenItemMode,
  type DiskQuickLocation,
  type DiskScanProgress,
  type DiskScanResult,
  type DiskStagedItem,
  type DiskVolumeInfo
} from '../../shared/diskAnalyzer'
import { scanDirectoryTree } from './diskAnalyzerWorker'

interface ActiveScanEntry {
  scanId: string
  ownerId?: number
  worker?: Worker
  cancelled: boolean
  forceTimer?: ReturnType<typeof setTimeout>
}

async function statFsVolume(
  id: string,
  name: string,
  mountPath: string,
  isSystem?: boolean
): Promise<DiskVolumeInfo | null> {
  try {
    const sfs = await fs.promises.statfs(mountPath)
    const bsize = Number(sfs.bsize) || 4096
    const totalBytes = Math.max(0, Number(sfs.blocks) * bsize)
    if (totalBytes <= 0) return null
    const freeBytes = Math.max(0, Number(sfs.bfree) * bsize)
    const availableBytes = Math.max(0, Number(sfs.bavail) * bsize)
    const usedBytes = Math.max(0, totalBytes - availableBytes)
    return {
      id,
      name,
      mountPath,
      totalBytes,
      freeBytes,
      availableBytes,
      usedBytes,
      isSystem
    }
  } catch {
    return null
  }
}

async function measureEntrySizeQuick(
  targetPath: string,
  st: fs.Stats,
  platform: NodeJS.Platform
): Promise<{ size: number; diskSize: number }> {
  const toDisk = (s: fs.Stats) =>
    s.size <= 0
      ? 0
      : platform !== 'win32' && typeof s.blocks === 'number' && s.blocks >= 0
        ? s.blocks * 512
        : Math.ceil(s.size / 4096) * 4096

  if (!st.isDirectory() || st.isSymbolicLink()) {
    return { size: st.size, diskSize: toDisk(st) }
  }

  let size = 0
  let diskSize = 0
  let visited = 0
  const maxVisited = 25_000
  const deadline = Date.now() + 1_200
  const stack = [targetPath]

  while (stack.length > 0 && visited < maxVisited && Date.now() < deadline) {
    const dir = stack.pop()!
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (visited >= maxVisited || Date.now() >= deadline) break
      if (entry.isSymbolicLink()) continue
      const full = path.join(dir, entry.name)
      visited++
      if (entry.isDirectory()) {
        stack.push(full)
      } else {
        try {
          const cst = await fs.promises.lstat(full)
          if (!cst.isSymbolicLink() && cst.isFile()) {
            size += cst.size
            diskSize += toDisk(cst)
          }
        } catch {
          // ignore transient error
        }
      }
    }
  }

  return { size, diskSize }
}

function normalizeWinDriveArg(rawPath: string): string {
  const trimmed = rawPath.trim()
  if (/^[a-zA-Z]:$/.test(trimmed)) return `${trimmed}\\`
  return trimmed
}

function isSystemRootPath(resolved: string): boolean {
  if (resolved === '/') return true
  if (process.platform === 'win32' && /^[a-zA-Z]:[\\/]?$/.test(resolved)) {
    const sysDrive = (process.env.SystemDrive || 'C:').toUpperCase()
    return resolved.slice(0, 2).toUpperCase() === sysDrive
  }
  return false
}

function normalizeRevealPath(targetPath: string): string {
  const normalized = path.normalize(targetPath)
  if (normalized === '/' || /^[a-zA-Z]:[\\/]?$/.test(normalized)) {
    return /^[a-zA-Z]:/.test(normalized) ? `${normalized.slice(0, 2)}\\` : '/'
  }
  return normalized.replace(/[\\/]+$/, '') || normalized
}

export class DiskAnalyzerService {
  private readonly activeScans = new Map<string, ActiveScanEntry>()
  private scanSeq = 0

  async listVolumes(): Promise<DiskVolumeInfo[]> {
    const platform = process.platform
    const volumes: DiskVolumeInfo[] = []

    if (platform === 'darwin') {
      let bootVolName = 'Macintosh HD'
      let entries: fs.Dirent[] = []
      try {
        entries = await fs.promises.readdir('/Volumes', { withFileTypes: true })
        for (const entry of entries) {
          const volPath = path.join('/Volumes', entry.name)
          try {
            const real = await fs.promises.realpath(volPath)
            if (real === '/') {
              bootVolName = entry.name
              break
            }
          } catch {
            // ignore inaccessible mount
          }
        }
      } catch {
        // ignore missing /Volumes
      }

      const rootVol = await statFsVolume('root', bootVolName, '/', true)
      if (rootVol) volumes.push(rootVol)

      const seenReal = new Set<string>(['/'])
      for (const entry of entries) {
        const volPath = path.join('/Volumes', entry.name)
        try {
          const real = await fs.promises.realpath(volPath)
          if (seenReal.has(real) || real === '/System/Volumes/Data') continue
          seenReal.add(real)
          const st = await fs.promises.lstat(real)
          if (!st.isDirectory()) continue
          const info = await statFsVolume(`vol:${entry.name}`, entry.name, volPath, false)
          if (info) volumes.push(info)
        } catch {
          // ignore inaccessible mount
        }
      }
      return volumes
    }

    if (platform === 'win32') {
      const systemDrive = (process.env.SystemDrive || 'C:').toUpperCase()
      const letters = Array.from({ length: 26 }, (_, i) => `${String.fromCharCode(65 + i)}:`)
      const checks = await Promise.all(
        letters.map(async (drive) => {
          const mountPath = `${drive}\\`
          const isSys = drive === systemDrive
          return statFsVolume(`drive:${drive}`, `${drive} 本地磁盘`, mountPath, isSys)
        })
      )
      for (const vol of checks) {
        if (vol) volumes.push(vol)
      }
      return volumes
    }

    // Linux / other POSIX
    const seenMounts = new Set<string>()
    try {
      const mountsRaw = await fs.promises.readFile('/proc/mounts', 'utf8')
      const skipFs = new Set([
        'proc', 'sysfs', 'tmpfs', 'devtmpfs', 'devpts', 'cgroup', 'cgroup2',
        'pstore', 'bpf', 'tracefs', 'debugfs', 'securityfs', 'fusectl',
        'mqueue', 'hugetlbfs', 'squashfs', 'overlay', 'autofs', 'nsfs'
      ])
      for (const line of mountsRaw.split('\n')) {
        const parts = line.split(' ')
        if (parts.length < 3) continue
        const mountPoint = parts[1].replace(/\\040/g, ' ')
        const fsType = parts[2]
        if (skipFs.has(fsType)) continue
        if (mountPoint.startsWith('/snap/') || mountPoint.startsWith('/sys/') || mountPoint.startsWith('/proc/')) {
          continue
        }
        if (seenMounts.has(mountPoint)) continue
        seenMounts.add(mountPoint)
        const name = mountPoint === '/' ? '系统根目录 (/)' : path.basename(mountPoint) || mountPoint
        const vol = await statFsVolume(`mount:${mountPoint}`, name, mountPoint, mountPoint === '/')
        if (vol) {
          vol.fsType = fsType
          volumes.push(vol)
        }
      }
    } catch {
      // ignore /proc/mounts read errors
    }

    if (volumes.length === 0) {
      const rootVol = await statFsVolume('root', '根目录 (/)', '/', true)
      if (rootVol) volumes.push(rootVol)
    }
    return volumes
  }

  async listQuickLocations(activeVaultPath?: string | null): Promise<DiskQuickLocation[]> {
    const locations: DiskQuickLocation[] = []
    const seen = new Set<string>()

    const tryAdd = async (
      id: DiskQuickLocation['id'],
      label: string,
      dirPath: string | null | undefined,
      kind: DiskQuickLocation['kind']
    ) => {
      if (!dirPath) return
      const resolved = path.resolve(dirPath)
      if (seen.has(resolved)) return
      try {
        const st = await fs.promises.stat(resolved)
        if (!st.isDirectory()) return
        seen.add(resolved)
        locations.push({ id, label, path: resolved, kind })
      } catch {
        // ignore missing directory
      }
    }

    await tryAdd('home', '用户主目录', os.homedir(), 'home')
    if (activeVaultPath) {
      await tryAdd('vault', '当前笔记库', activeVaultPath, 'vault')
    }

    const appPaths: Array<{ id: string; label: string; name: 'downloads' | 'desktop' | 'documents'; kind: DiskQuickLocation['kind'] }> = [
      { id: 'downloads', label: '下载', name: 'downloads', kind: 'downloads' },
      { id: 'desktop', label: '桌面', name: 'desktop', kind: 'desktop' },
      { id: 'documents', label: '文档', name: 'documents', kind: 'documents' }
    ]
    for (const item of appPaths) {
      try {
        await tryAdd(item.id, item.label, app.getPath(item.name), item.kind)
      } catch {
        // ignore
      }
    }

    if (process.platform === 'darwin') {
      await tryAdd('applications', '应用程序', '/Applications', 'applications')
    }

    return locations
  }

  async startScan(
    targetPath: string,
    onProgress: (progress: DiskScanProgress) => void,
    ownerId?: number,
    clientScanId?: string
  ): Promise<DiskScanResult> {
    if (typeof targetPath !== 'string' || !targetPath.trim()) {
      throw new Error('请选择有效的磁盘或文件夹路径')
    }

    const normalizedInput = process.platform === 'win32' ? normalizeWinDriveArg(targetPath) : targetPath
    const resolved = path.resolve(normalizedInput)
    let st: fs.Stats
    try {
      st = await fs.promises.stat(resolved)
    } catch {
      throw new Error('目标路径不存在或无访问权限')
    }
    if (!st.isDirectory()) {
      throw new Error('请选择文件夹或磁盘卷进行分析')
    }

    if (ownerId !== undefined) {
      this.cancelByOwner(ownerId)
    }

    const trimmedClientId = typeof clientScanId === 'string' && clientScanId.trim() ? clientScanId.trim() : ''
    const scanId = trimmedClientId || `scan-${Date.now()}-${++this.scanSeq}`
    const entry: ActiveScanEntry = {
      scanId,
      ownerId,
      cancelled: false
    }
    this.activeScans.set(scanId, entry)

    const guardedProgress = (progress: DiskScanProgress) => {
      if (entry.cancelled) return
      onProgress(progress)
    }

    const volumePromise = statFsVolume(
      'target',
      path.basename(resolved) || resolved,
      resolved,
      isSystemRootPath(resolved)
    )

    try {
      const workerScript = [
        path.join(__dirname, 'diskAnalyzerWorker.js'),
        path.join(__dirname, '../diskAnalyzerWorker.js')
      ].find((candidate) => fs.existsSync(candidate))

      let result: DiskScanResult
      if (workerScript) {
        let sawProgress = false
        try {
          result = await new Promise<DiskScanResult>((resolve, reject) => {
            const worker = new Worker(workerScript, {
              workerData: {
                kind: 'disk-analyzer-scan',
                scanId,
                rootPath: resolved
              }
            })
            entry.worker = worker

            let settled = false
            const cleanup = () => {
              if (entry.forceTimer) {
                clearTimeout(entry.forceTimer)
                entry.forceTimer = undefined
              }
            }

            worker.on('message', (msg: unknown) => {
              if (!msg || typeof msg !== 'object') return
              const typed = msg as { type?: string; progress?: DiskScanProgress; result?: DiskScanResult; message?: string }
              if (typed.type === 'progress' && typed.progress) {
                sawProgress = true
                guardedProgress(typed.progress)
              } else if (typed.type === 'result' && typed.result) {
                if (!settled) {
                  settled = true
                  cleanup()
                  resolve(typed.result)
                }
              } else if (typed.type === 'error') {
                if (!settled) {
                  settled = true
                  cleanup()
                  reject(new Error(typed.message || '磁盘扫描失败'))
                }
              }
            })

            worker.on('error', (err) => {
              if (!settled) {
                settled = true
                cleanup()
                reject(err instanceof Error ? err : new Error(String(err)))
              }
            })

            worker.on('exit', (code) => {
              if (!settled) {
                settled = true
                cleanup()
                if (entry.cancelled) {
                  resolve({
                    scanId,
                    rootPath: resolved,
                    root: {
                      id: resolved,
                      name: path.basename(resolved) || resolved,
                      path: resolved,
                      kind: 'dir',
                      size: 0,
                      diskSize: 0,
                      fileCount: 0,
                      dirCount: 0,
                      mtimeMs: st.mtimeMs,
                      children: []
                    },
                    topFiles: [],
                    categories: [],
                    totalFiles: 0,
                    totalDirs: 0,
                    skippedCount: 0,
                    elapsedMs: 0,
                    cancelled: true,
                    truncated: false
                  })
                } else {
                  reject(new Error(`扫描工作线程意外退出（code ${code}）`))
                }
              }
            })

            if (entry.cancelled) {
              worker.postMessage({ type: 'cancel' })
            }
          })
        } catch (workerErr) {
          if (sawProgress || entry.cancelled) throw workerErr
          // Fallback in-process if Windows/ASAR blocks worker thread bootstrap before scanning begins
          entry.worker = undefined
          result = await scanDirectoryTree(
            resolved,
            { scanId },
            guardedProgress,
            () => entry.cancelled
          )
        }
      } else {
        result = await scanDirectoryTree(
          resolved,
          { scanId },
          guardedProgress,
          () => entry.cancelled
        )
      }

      result.volume = await volumePromise
      return result
    } finally {
      if (entry.forceTimer) clearTimeout(entry.forceTimer)
      this.activeScans.delete(scanId)
    }
  }

  cancelScan(scanId?: string, ownerId?: number): boolean {
    if (scanId) {
      const entry = this.activeScans.get(scanId)
      if (!entry) return false
      if (ownerId !== undefined && entry.ownerId !== ownerId) return false
      this.triggerCancel(entry)
      return true
    }
    if (ownerId !== undefined) {
      return this.cancelByOwner(ownerId)
    }
    return this.cancelAll() > 0
  }

  cancelByOwner(ownerId: number): boolean {
    let hit = false
    for (const entry of this.activeScans.values()) {
      if (entry.ownerId === ownerId) {
        this.triggerCancel(entry)
        hit = true
      }
    }
    return hit
  }

  cancelAll(): number {
    let count = 0
    for (const entry of this.activeScans.values()) {
      this.triggerCancel(entry)
      count++
    }
    return count
  }

  private triggerCancel(entry: ActiveScanEntry): void {
    entry.cancelled = true
    const worker = entry.worker
    if (!worker) return
    try {
      worker.postMessage({ type: 'cancel' })
    } catch {
      // ignore closed port
    }
    if (!entry.forceTimer) {
      entry.forceTimer = setTimeout(() => {
        void worker.terminate().catch(() => undefined)
      }, 500)
    }
  }

  async deleteTargets(
    paths: string[],
    mode: DiskDeleteMode,
    activeVaultPath?: string | null
  ): Promise<DiskDeleteResponse> {
    if (!Array.isArray(paths) || paths.length === 0 || paths.length > 2000) {
      throw new Error('请选择 1 到 2000 个有效文件或目录')
    }
    if (mode !== 'trash' && mode !== 'permanent') {
      throw new Error('无效的删除模式')
    }

    const homeDir = os.homedir()
    const physicalHome = await fs.promises.realpath(homeDir).catch(() => path.resolve(homeDir))
    const physicalVault = activeVaultPath
      ? await fs.promises.realpath(activeVaultPath).catch(() => path.resolve(activeVaultPath))
      : null
    const rawItems: DiskStagedItem[] = []
    for (const raw of paths) {
      if (typeof raw !== 'string' || !raw.trim()) {
        throw new Error('存在无效的文件路径')
      }
      if (!path.isAbsolute(raw) || path.parse(raw).root === path.resolve(raw)) {
        throw new Error('不能删除相对路径或磁盘根目录')
      }
      const normalized = path.resolve(raw)
      const guard = isProtectedSystemPath(normalized, process.platform, homeDir, activeVaultPath)
      if (guard.blocked) {
        throw new Error(`${guard.reason || '受保护路径'}：${normalized}`)
      }
      // Resolve the parent only. Removing a symbolic link removes the link itself.
      const parent = await fs.promises.realpath(path.dirname(normalized)).catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return null
        throw err
      })
      if (parent) {
        const physical = path.join(parent, path.basename(normalized))
        const physicalGuard = isProtectedSystemPath(physical, process.platform, physicalHome, physicalVault)
        if (physicalGuard.blocked) throw new Error(`${physicalGuard.reason}：${normalized}`)
      }
      rawItems.push({
        path: normalized,
        name: path.basename(normalized) || normalized,
        kind: 'file',
        size: 0,
        diskSize: 0
      })
    }

    const deduped = dedupeStagedPaths(rawItems)
    const results: DiskDeleteItemResult[] = []
    let totalFreedBytes = 0
    let totalFreedDiskBytes = 0
    let succeededCount = 0
    let failedCount = 0

    for (const item of deduped) {
      const target = item.path
      let st: fs.Stats
      try {
        st = await fs.promises.lstat(target)
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code
        failedCount++
        results.push({
          path: target,
          ok: false,
          freedBytes: 0,
          freedDiskBytes: 0,
          error: code === 'ENOENT' ? '文件或目录已不存在' : '无法访问目标路径'
        })
        continue
      }

      const measured = await measureEntrySizeQuick(target, st, process.platform)

      try {
        if (mode === 'trash') {
          await shell.trashItem(target)
        } else if (st.isSymbolicLink()) {
          await fs.promises.unlink(target)
        } else {
          await fs.promises.rm(target, { recursive: true, force: false })
        }
        succeededCount++
        totalFreedBytes += measured.size
        totalFreedDiskBytes += measured.diskSize
        results.push({
          path: target,
          ok: true,
          freedBytes: measured.size,
          freedDiskBytes: measured.diskSize
        })
      } catch (err) {
        failedCount++
        const message = err instanceof Error ? err.message : String(err)
        results.push({
          path: target,
          ok: false,
          freedBytes: 0,
          freedDiskBytes: 0,
          error: message || '删除失败（可能被占用或缺少权限）'
        })
      }
    }

    return {
      mode,
      results,
      totalFreedBytes,
      totalFreedDiskBytes,
      succeededCount,
      failedCount
    }
  }

  async openItem(targetPath: string, mode: DiskOpenItemMode): Promise<boolean> {
    if (typeof targetPath !== 'string' || !targetPath.trim()) {
      throw new Error('路径无效')
    }
    const normalized = path.normalize(targetPath)
    const st = await fs.promises.lstat(normalized).catch(() => null)
    if (!st) {
      throw new Error('目标文件或目录已移动或不存在')
    }

    if (mode === 'reveal') {
      shell.showItemInFolder(normalizeRevealPath(normalized))
      return true
    }

    if (mode === 'terminal') {
      const targetDir = st.isDirectory() ? normalized : path.dirname(normalized)
      if (process.platform === 'darwin') {
        await new Promise<void>((resolve, reject) => {
          execFile('/usr/bin/open', ['-a', 'Terminal', targetDir], (err) => (err ? reject(err) : resolve()))
        })
        return true
      }
      if (process.platform === 'win32') {
        const powershell = resolveWindowsPowerShellPath()
        const spawned = await new Promise<boolean>((resolve) => {
          const child = spawn(
            powershell,
            ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process cmd.exe -WorkingDirectory $env:MV_TERM_DIR'],
            {
              env: { ...process.env, MV_TERM_DIR: targetDir },
              detached: true,
              stdio: 'ignore',
              windowsHide: true
            }
          )
          let settled = false
          child.once('error', () => {
            if (!settled) {
              settled = true
              resolve(false)
            }
          })
          child.once('spawn', () => {
            if (!settled) {
              settled = true
              child.unref()
              resolve(true)
            }
          })
        })
        if (!spawned) {
          const openErr = await shell.openPath(targetDir)
          if (openErr) throw new Error(`无法打开终端或目录：${openErr}`)
        }
        return true
      }
      const openErr = await shell.openPath(targetDir)
      if (openErr) throw new Error(`无法打开目录：${openErr}`)
      return true
    }

    const openErr = await shell.openPath(normalized)
    if (openErr) {
      throw new Error(`无法打开：${openErr}`)
    }
    return true
  }

  getMemoryStats(): { active: boolean; windowCount: number; approxBytes: number } {
    return {
      active: this.activeScans.size > 0,
      windowCount: 0,
      approxBytes: this.activeScans.size * 64 * 1024
    }
  }

  trimMemory(): number {
    return this.cancelAll() * 64 * 1024
  }
}

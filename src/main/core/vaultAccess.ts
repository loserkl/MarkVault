import fs from 'fs'
import os from 'os'
import path from 'path'

export interface VaultTargetValidationContext {
  platform?: NodeJS.Platform
  execPath?: string
  portableExecutableDir?: string | null
  resourcesPath?: string | null
}

function pathApi(platform: NodeJS.Platform): typeof path {
  return platform === 'win32' ? path.win32 : path.posix
}

function normalizeForCompare(p: string, platform: NodeJS.Platform): string {
  const api = pathApi(platform)
  const resolved = api.resolve(p).replace(/[\\/]+$/, '')
  return platform === 'win32' ? resolved.toLowerCase() : resolved
}

function isSameOrInside(candidate: string, baseDir: string, platform: NodeJS.Platform): boolean {
  const c = normalizeForCompare(candidate, platform)
  const b = normalizeForCompare(baseDir, platform)
  if (!b) return false
  if (c === b) return true
  const sep = platform === 'win32' ? '\\' : '/'
  const normalizedC = platform === 'win32' ? c.replace(/\//g, '\\') : c
  const normalizedB = platform === 'win32' ? b.replace(/\//g, '\\') : b
  return normalizedC.startsWith(normalizedB + sep)
}

function looksLikeWindowsSystemProtectedDir(targetPath: string): boolean {
  const clean = targetPath.replace(/\//g, '\\').replace(/\\+$/, '')
  // Bare drive root like C:\ or D:\
  if (/^[a-zA-Z]:$/.test(clean)) return true
  const lower = clean.toLowerCase()
  const systemPrefixes = [
    'c:\\windows',
    'c:\\program files',
    'c:\\program files (x86)',
    'c:\\programdata'
  ]
  return systemPrefixes.some((prefix) => lower === prefix || lower.startsWith(`${prefix}\\`))
}

function looksLikeMarkVaultBinaryDir(dirPath: string): boolean {
  try {
    if (!fs.existsSync(dirPath)) return false
    const hasWinExe =
      fs.existsSync(path.join(dirPath, 'MarkVault.exe')) &&
      fs.existsSync(path.join(dirPath, 'resources'))
    const hasUninstaller = fs.existsSync(path.join(dirPath, 'Uninstall MarkVault.exe'))
    const hasMacApp =
      fs.existsSync(path.join(dirPath, 'Contents', 'Info.plist')) &&
      fs.existsSync(path.join(dirPath, 'Contents', 'MacOS', 'MarkVault'))
    return hasWinExe || hasUninstaller || hasMacApp
  } catch {
    return false
  }
}

/**
 * Reject obviously unsafe or protected vault target paths (such as MarkVault's own
 * install folder or Windows system root/Program Files) with clear, actionable Chinese guidance.
 */
export function assertValidVaultTargetPath(
  vaultPath: string,
  ctx: VaultTargetValidationContext = {}
): string {
  const platform = ctx.platform ?? process.platform
  const api = pathApi(platform)
  const trimmed = String(vaultPath ?? '').trim()
  if (!trimmed) {
    throw new Error('请先选择一个用于存放笔记的文件夹。')
  }
  const resolved = api.resolve(trimmed)

  if (platform === 'win32' && looksLikeWindowsSystemProtectedDir(resolved)) {
    throw new Error(
      `不能将系统受保护目录或磁盘根目录（${resolved}）直接作为笔记仓库。请在普通目录（如「文档\\MarkVault」或 D 盘新建子文件夹）下存放笔记。`
    )
  }

  const installDirs: string[] = []
  if (ctx.execPath) {
    const execDir = api.dirname(api.resolve(ctx.execPath))
    // Ignore dev electron binary inside node_modules
    if (!/node_modules[\\/]+electron/i.test(execDir)) {
      installDirs.push(execDir)
    }
  }
  if (ctx.resourcesPath && !/node_modules[\\/]+electron/i.test(ctx.resourcesPath)) {
    installDirs.push(api.resolve(ctx.resourcesPath))
  }
  if (ctx.portableExecutableDir) {
    // Allow subfolders beside portable exe, but warn if user puts vault directly inside an installed MarkVault app dir
    const portableDir = api.resolve(ctx.portableExecutableDir)
    if (looksLikeMarkVaultBinaryDir(portableDir)) {
      installDirs.push(portableDir)
    }
  }

  if (
    looksLikeMarkVaultBinaryDir(resolved) ||
    installDirs.some((dir) => isSameOrInside(resolved, dir, platform))
  ) {
    throw new Error(
      `不能将 MarkVault 软件安装目录（${resolved}）作为笔记仓库，否则更新覆盖或系统权限保护会导致无法写入。请单独选择或新建一个笔记文件夹（推荐「文档\\MarkVault」）。`
    )
  }

  return resolved
}

export function formatVaultAccessError(
  vaultPath: string,
  err: unknown,
  platform: NodeJS.Platform = process.platform
): Error {
  const code = (err as NodeJS.ErrnoException | undefined)?.code
  const rawMsg = err instanceof Error ? err.message : String(err)

  if (code === 'EPERM' || code === 'EACCES') {
    if (platform === 'win32') {
      return new Error(
        `无法在「${vaultPath}」创建或写入笔记数据（系统拒绝访问 ${code}）。\n` +
          `常见原因：\n` +
          `1. Windows 安全中心「受控文件夹访问」或 360/火绒等安全软件拦截了 MarkVault 写入；\n` +
          `2. 所选目录为只读目录、软件安装目录，或当前 Windows 账户无写入权限。\n` +
          `建议：点击「使用推荐默认目录」把仓库建在个人文档目录下，或在安全软件中将 MarkVault 加入白名单后重试。`
      )
    }
    return new Error(
      `无法在「${vaultPath}」创建或写入笔记数据（无写入权限 ${code}）。请确认该目录可写，或在系统「隐私与安全性 → 文件和文件夹」中允许 MarkVault 访问，也可改选「文稿/MarkVault」。`
    )
  }

  if (code === 'EROFS') {
    return new Error(`所选目录「${vaultPath}」位于只读磁盘或只读挂载卷，请改选本地可写目录。`)
  }

  if (code === 'EBUSY' || code === 'ENOTEMPTY') {
    return new Error(`目录「${vaultPath}」正被其他程序占用（${code}），请关闭占用程序或改选其他文件夹后重试。`)
  }

  if (code === 'ENOSPC') {
    return new Error(`目录「${vaultPath}」所在磁盘空间不足，请清理磁盘空间或更换其他磁盘。`)
  }

  return err instanceof Error ? err : new Error(rawMsg || '打开笔记仓库失败')
}

/**
 * Verifies that `vaultRoot` and its `data` subdirectory can actually be created and written
 * BEFORE closing any previously open vault. Cleans up its temporary probe file immediately.
 */
export function probeVaultDirectoryWritable(
  vaultRoot: string,
  platform: NodeJS.Platform = process.platform
): void {
  const resolved = path.resolve(vaultRoot)
  const probeName = `.markvault-write-probe-${process.pid}-${Date.now()}`
  const probeFile = path.join(resolved, probeName)

  let dataProbe: string | null = null
  try {
    fs.mkdirSync(resolved, { recursive: true })
    const stat = fs.statSync(resolved)
    if (!stat.isDirectory()) {
      throw new Error(`所选路径不是文件夹：${resolved}`)
    }
    fs.writeFileSync(probeFile, 'ok', 'utf8')
    fs.unlinkSync(probeFile)

    const dataDir = path.join(resolved, 'data')
    if (fs.existsSync(dataDir)) {
      dataProbe = path.join(dataDir, probeName)
      fs.writeFileSync(dataProbe, 'ok', 'utf8')
      fs.unlinkSync(dataProbe)
    }
  } catch (err) {
    for (const temp of [probeFile, dataProbe]) {
      if (!temp) continue
      try {
        if (fs.existsSync(temp)) fs.unlinkSync(temp)
      } catch {
        // ignore cleanup error
      }
    }
    throw formatVaultAccessError(resolved, err, platform)
  }
}

export function resolveRecommendedDefaultVaultPath(documentsDir?: string | null): string {
  const base = documentsDir && documentsDir.trim() ? documentsDir : path.join(os.homedir(), 'Documents')
  return path.join(path.resolve(base), 'MarkVault')
}

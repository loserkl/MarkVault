// Shared types, safety guards, visualization geometry, and formatting for builtin.disk-analyzer.
// Must remain 100% pure (no Node, Electron, or DOM imports) so main, worker, preload, and renderer share it cleanly.

export type DiskSizeMetric = 'logical' | 'allocated'

export type DiskFileCategory =
  | 'video'
  | 'image'
  | 'audio'
  | 'document'
  | 'code'
  | 'archive'
  | 'app'
  | 'cache'
  | 'other'

export interface DiskVolumeInfo {
  id: string
  name: string
  mountPath: string
  totalBytes: number
  freeBytes: number
  availableBytes: number
  usedBytes: number
  fsType?: string
  isSystem?: boolean
}

export interface DiskQuickLocation {
  id: string
  label: string
  path: string
  kind: 'home' | 'downloads' | 'desktop' | 'documents' | 'vault' | 'applications'
}

export interface DiskTreeNode {
  id: string
  name: string
  path: string
  kind: 'dir' | 'file' | 'other-bucket'
  size: number
  diskSize: number
  fileCount: number
  dirCount: number
  mtimeMs: number
  ext?: string
  category?: DiskFileCategory
  hasPermissionErrors?: boolean
  truncatedChildren?: boolean
  children?: DiskTreeNode[]
}

export interface DiskTopFile {
  path: string
  name: string
  parentPath: string
  size: number
  diskSize: number
  mtimeMs: number
  ext: string
  category: DiskFileCategory
}

export interface DiskCategoryStat {
  category: DiskFileCategory
  bytes: number
  diskBytes: number
  count: number
}

export interface DiskScanProgress {
  scanId: string
  rootPath: string
  phase: 'scanning' | 'finalizing'
  scannedBytes: number
  scannedDiskBytes: number
  scannedFiles: number
  scannedDirs: number
  skippedCount: number
  currentPath: string
  elapsedMs: number
}

export interface DiskScanResult {
  scanId: string
  rootPath: string
  root: DiskTreeNode
  topFiles: DiskTopFile[]
  /** Top files ranked by actual allocated disk blocks (`diskSize`), avoiding sparse/cloud files crowding the list. */
  topFilesAllocated?: DiskTopFile[]
  /** Per-category top files so clicking any category always displays concrete large files for that category. */
  categoryTopFiles?: Partial<Record<DiskFileCategory, DiskTopFile[]>>
  categories: DiskCategoryStat[]
  totalFiles: number
  totalDirs: number
  skippedCount: number
  elapsedMs: number
  cancelled: boolean
  truncated: boolean
  volume?: DiskVolumeInfo | null
}

export type DiskDeleteMode = 'trash' | 'permanent'

export interface DiskDeleteItemResult {
  path: string
  ok: boolean
  freedBytes: number
  freedDiskBytes: number
  error?: string
}

export interface DiskDeleteResponse {
  mode: DiskDeleteMode
  results: DiskDeleteItemResult[]
  totalFreedBytes: number
  totalFreedDiskBytes: number
  succeededCount: number
  failedCount: number
}

export interface DiskStagedItem {
  path: string
  name: string
  kind: 'dir' | 'file'
  size: number
  diskSize: number
}

export type DiskOpenItemMode = 'reveal' | 'open' | 'terminal'

export interface DiskCategoryMeta {
  label: string
  description: string
  lightColor: string
  darkColor: string
}

export const DISK_CATEGORY_META: Record<DiskFileCategory, DiskCategoryMeta> = {
  video: {
    label: '视频影音',
    description: 'MP4、MOV、MKV、AVI 等影片与录屏',
    lightColor: '#6366f1',
    darkColor: '#818cf8'
  },
  image: {
    label: '图片摄影',
    description: 'PNG、JPG、RAW、PSD、WebP 等图像',
    lightColor: '#ec4899',
    darkColor: '#f472b6'
  },
  audio: {
    label: '音频音乐',
    description: 'MP3、FLAC、WAV、AAC、M4A 等音频',
    lightColor: '#8b5cf6',
    darkColor: '#a78bfa'
  },
  document: {
    label: '文档资料',
    description: 'PDF、Word、Excel、PPT、Markdown、电子书',
    lightColor: '#0071e3',
    darkColor: '#38bdf8'
  },
  code: {
    label: '代码工程',
    description: '源码、配置文件、脚本与数据库文件',
    lightColor: '#10b981',
    darkColor: '#34d399'
  },
  archive: {
    label: '压缩包与镜像',
    description: 'ZIP、TAR、7Z、RAR、ISO、GZ 等归档',
    lightColor: '#f59e0b',
    darkColor: '#fbbf24'
  },
  app: {
    label: '应用与安装包',
    description: 'APP、DMG、PKG、EXE、MSI、APK 等程序',
    lightColor: '#06b6d4',
    darkColor: '#22d3ee'
  },
  cache: {
    label: '缓存与构建产物',
    description: 'node_modules、Caches、DerivedData、日志与临时文件',
    lightColor: '#f97316',
    darkColor: '#fb923c'
  },
  other: {
    label: '其他文件',
    description: '二进制数据、字体、模型权重与未归类文件',
    lightColor: '#64748b',
    darkColor: '#94a3b8'
  }
}

export const DISK_SECTOR_PALETTE_LIGHT: readonly string[] = [
  '#2563eb', // Cobalt
  '#0891b2', // Cyan
  '#059669', // Emerald
  '#d97706', // Amber
  '#e11d48', // Rose
  '#7c3aed', // Violet
  '#4f46e5', // Indigo
  '#0d9488', // Teal
  '#ea580c', // Orange
  '#65a30d' // Lime
]

export const DISK_SECTOR_PALETTE_DARK: readonly string[] = [
  '#3b82f6',
  '#22d3ee',
  '#34d399',
  '#fbbf24',
  '#fb7185',
  '#a78bfa',
  '#818cf8',
  '#2dd4bf',
  '#fb923c',
  '#a3e635'
]

function adjustHexLuminance(hex: string, mixTarget: string, ratio: number): string {
  const clean = hex.replace('#', '')
  if (clean.length !== 6) return hex
  const targetClean = mixTarget.replace('#', '')
  const r1 = parseInt(clean.slice(0, 2), 16)
  const g1 = parseInt(clean.slice(2, 4), 16)
  const b1 = parseInt(clean.slice(4, 6), 16)
  const r2 = parseInt(targetClean.slice(0, 2), 16)
  const g2 = parseInt(targetClean.slice(2, 4), 16)
  const b2 = parseInt(targetClean.slice(4, 6), 16)
  const r = Math.round(r1 + (r2 - r1) * ratio)
  const g = Math.round(g1 + (g2 - g1) * ratio)
  const b = Math.round(b1 + (b2 - b1) * ratio)
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`
}

export function getDiskSectorColor(
  sectorIndex: number,
  depth: number,
  isDark: boolean,
  isMuted = false
): string {
  if (isMuted) {
    return isDark ? '#3f3f46' : '#cbd5e1'
  }
  const palette = isDark ? DISK_SECTOR_PALETTE_DARK : DISK_SECTOR_PALETTE_LIGHT
  const base = palette[((sectorIndex % palette.length) + palette.length) % palette.length]
  if (depth <= 0) return base
  const ratio = Math.min(0.46, depth * 0.13)
  return isDark ? adjustHexLuminance(base, '#18181b', ratio * 0.7) : adjustHexLuminance(base, '#ffffff', ratio)
}

/**
 * Returns whether light (white) text has better WCAG contrast on top of a hex background color.
 * Prevents unreadable dark-on-dark or white-on-yellow labels in Treemap tiles across light/dark themes.
 */
export function shouldUseLightTextOnHex(hex: string): boolean {
  const clean = hex.replace('#', '')
  if (clean.length !== 6) return true
  const toLinear = (channel: number) => {
    const s = channel / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  const r = toLinear(parseInt(clean.slice(0, 2), 16))
  const g = toLinear(parseInt(clean.slice(2, 4), 16))
  const b = toLinear(parseInt(clean.slice(4, 6), 16))
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  // Contrast against white (1.0) vs dark slate (#0f172a, L ≈ 0.0086)
  const contrastWhite = 1.05 / (luminance + 0.05)
  const contrastDark = (luminance + 0.05) / 0.0586
  return contrastWhite >= contrastDark
}

const VIDEO_EXTS = new Set([
  '.mp4', '.mov', '.mkv', '.avi', '.wmv', '.flv', '.webm', '.m4v', '.mts', '.m2ts', '.3gp', '.mpg', '.mpeg', '.vob'
])
const IMAGE_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tiff', '.tif', '.heic', '.heif', '.avif', '.svg', '.ico', '.raw', '.cr2', '.nef', '.arw', '.dng', '.psd', '.ai', '.sketch', '.fig'
])
const AUDIO_EXTS = new Set([
  '.mp3', '.flac', '.wav', '.aac', '.m4a', '.ogg', '.opus', '.wma', '.aiff', '.alac', '.mid', '.midi'
])
const DOCUMENT_EXTS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.md', '.markdown', '.txt', '.rtf', '.csv', '.tsv', '.epub', '.mobi', '.azw3', '.pages', '.numbers', '.key', '.odt', '.ods', '.odp'
])
const CODE_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.java', '.go', '.rs', '.c', '.cpp', '.h', '.hpp', '.cs', '.rb', '.php', '.swift', '.kt', '.kts', '.scala', '.sh', '.bash', '.zsh', '.ps1', '.sql', '.json', '.yaml', '.yml', '.toml', '.xml', '.html', '.css', '.scss', '.less', '.vue', '.svelte', '.graphql', '.proto', '.sqlite', '.db'
])
const ARCHIVE_EXTS = new Set([
  '.zip', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.zst', '.7z', '.rar', '.iso', '.img', '.cab', '.jar', '.war', '.whl'
])
const APP_EXTS = new Set([
  '.app', '.dmg', '.pkg', '.exe', '.msi', '.msix', '.ipa', '.apk', '.aab', '.deb', '.rpm', '.appimage', '.bat', '.cmd', '.dll', '.dylib', '.so'
])
const CACHE_EXTS = new Set([
  '.log', '.tmp', '.temp', '.cache', '.bak', '.swp', '.swo', '.dmp', '.lock', '.map'
])
const CACHE_PATH_MARKERS = [
  '/node_modules/',
  '/caches/',
  '/.cache/',
  '/deriveddata/',
  '/.npm/',
  '/.pnpm-store/',
  '/.yarn/',
  '/__pycache__/',
  '/.gradle/caches/',
  '/gpucache/',
  '/code cache/',
  '/cacheddata/',
  '/.next/',
  '/.turbo/'
]

export function classifyFileCategory(name: string, ext?: string, fullPath?: string): DiskFileCategory {
  const lowerName = (name || '').toLowerCase()
  let resolvedExt = (ext || '').toLowerCase()
  if (!resolvedExt) {
    const dot = lowerName.lastIndexOf('.')
    if (dot > 0) resolvedExt = lowerName.slice(dot)
  }
  const normPath = (fullPath || '').replaceAll('\\', '/').toLowerCase()
  if (
    CACHE_EXTS.has(resolvedExt) ||
    lowerName === '.ds_store' ||
    lowerName === 'thumbs.db' ||
    (normPath && CACHE_PATH_MARKERS.some((marker) => normPath.includes(marker)))
  ) {
    return 'cache'
  }
  if (VIDEO_EXTS.has(resolvedExt)) return 'video'
  if (IMAGE_EXTS.has(resolvedExt)) return 'image'
  if (AUDIO_EXTS.has(resolvedExt)) return 'audio'
  if (DOCUMENT_EXTS.has(resolvedExt)) return 'document'
  if (CODE_EXTS.has(resolvedExt)) return 'code'
  if (ARCHIVE_EXTS.has(resolvedExt)) return 'archive'
  if (APP_EXTS.has(resolvedExt)) return 'app'
  return 'other'
}

export function getNodeSize(node: Pick<DiskTreeNode, 'size' | 'diskSize'>, metric: DiskSizeMetric): number {
  return metric === 'allocated' ? node.diskSize : node.size
}

/**
 * Returns true when a file/directory has a large gap between logical size and actual allocated
 * disk blocks (e.g., Docker.raw sparse virtual disks, iCloud dataless placeholders, APFS compression).
 */
export function hasSignificantSparseGap(size: number, diskSize: number): boolean {
  const diff = size - diskSize
  return diff >= 64 * 1024 * 1024 && diskSize < size * 0.5
}

export interface DiskScopedAnalytics {
  isRootScope: boolean
  isPartialSubtree: boolean
  categories: DiskCategoryStat[]
  topFiles: DiskTopFile[]
  categoryTopFiles: Partial<Record<DiskFileCategory, DiskTopFile[]>>
}

function isPathInsideDir(candidatePath: string, dirPath: string): boolean {
  const cKey = toCompareKey(candidatePath)
  const dKey = toCompareKey(dirPath)
  if (!cKey || !dKey) return false
  if (cKey === dKey) return false
  const prefix = dKey.endsWith('/') ? dKey : `${dKey}/`
  return cKey.startsWith(prefix)
}

function sortTopFilesByMetric(files: DiskTopFile[], metric: DiskSizeMetric): DiskTopFile[] {
  return files.sort((a, b) =>
    metric === 'allocated'
      ? b.diskSize - a.diskSize || b.size - a.size
      : b.size - a.size || b.diskSize - a.diskSize
  )
}

function getParentPathText(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  if (idx <= 0) return filePath
  return filePath.slice(0, idx)
}

/**
 * Computes scoped category statistics and ranked top files for either the scan root
 * or a drilled-down subdirectory, using per-category top-file buckets so clicking any
 * category always yields real matching files.
 */
export function collectDiskScopedAnalytics(
  result: DiskScanResult,
  focusNode: DiskTreeNode,
  metric: DiskSizeMetric
): DiskScopedAnalytics {
  const isRootScope = toCompareKey(focusNode.path) === toCompareKey(result.root.path)

  if (isRootScope) {
    const categories = [...result.categories].sort((a, b) =>
      metric === 'allocated'
        ? b.diskBytes - a.diskBytes || b.bytes - a.bytes
        : b.bytes - a.bytes || b.diskBytes - a.diskBytes
    )

    const primaryTop =
      metric === 'allocated' && result.topFilesAllocated && result.topFilesAllocated.length > 0
        ? [...result.topFilesAllocated]
        : sortTopFilesByMetric([...result.topFiles], metric)

    const catMap: Partial<Record<DiskFileCategory, DiskTopFile[]>> = {}
    const mergeIntoCat = (list?: readonly DiskTopFile[]) => {
      if (!list) return
      for (const file of list) {
        const arr = (catMap[file.category] ??= [])
        if (!arr.some((existing) => existing.path === file.path)) {
          arr.push(file)
        }
      }
    }
    if (result.categoryTopFiles) {
      for (const list of Object.values(result.categoryTopFiles)) {
        mergeIntoCat(list)
      }
    }
    mergeIntoCat(primaryTop)
    mergeIntoCat(result.topFiles)
    for (const list of Object.values(catMap)) {
      if (list) sortTopFilesByMetric(list, metric)
    }

    return {
      isRootScope: true,
      isPartialSubtree: false,
      categories,
      topFiles: primaryTop,
      categoryTopFiles: catMap
    }
  }

  // Drilled-down subdirectory scope: walk materialized tree + include matching global/category top files
  let isPartialSubtree = Boolean(focusNode.truncatedChildren)
  const fileByKey = new Map<string, DiskTopFile>()
  const catAcc = new Map<DiskFileCategory, { bytes: number; diskBytes: number; count: number }>()

  const addCat = (cat: DiskFileCategory, size: number, diskSize: number) => {
    const cur = catAcc.get(cat) ?? { bytes: 0, diskBytes: 0, count: 0 }
    cur.bytes += size
    cur.diskBytes += diskSize
    cur.count += 1
    catAcc.set(cat, cur)
  }

  const walk = (node: DiskTreeNode) => {
    if (node.kind === 'other-bucket') {
      isPartialSubtree = true
      return
    }
    if (node.kind === 'dir') {
      if (node.truncatedChildren) isPartialSubtree = true
      if (node.children) {
        for (const child of node.children) walk(child)
      }
      return
    }
    const key = toCompareKey(node.path)
    const category = node.category ?? classifyFileCategory(node.name, node.ext, node.path)
    addCat(category, node.size, node.diskSize)
    if (key && !fileByKey.has(key)) {
      fileByKey.set(key, {
        path: node.path,
        name: node.name,
        parentPath: getParentPathText(node.path),
        size: node.size,
        diskSize: node.diskSize,
        mtimeMs: node.mtimeMs,
        ext: node.ext ?? '',
        category
      })
    }
  }
  walk(focusNode)

  for (const file of collectKnownTopFiles(result)) {
    if (!isPathInsideDir(file.path, focusNode.path)) continue
    const key = toCompareKey(file.path)
    if (key && !fileByKey.has(key)) {
      fileByKey.set(key, file)
      addCat(file.category, file.size, file.diskSize)
    }
  }

  const allFiles = sortTopFilesByMetric([...fileByKey.values()], metric)
  const topFiles = allFiles.slice(0, 200)
  const categoryTopFiles: Partial<Record<DiskFileCategory, DiskTopFile[]>> = {}
  for (const file of allFiles) {
    const list = (categoryTopFiles[file.category] ??= [])
    if (list.length < 80) list.push(file)
  }

  const categories: DiskCategoryStat[] = [...catAcc.entries()]
    .map(([category, acc]) => ({
      category,
      bytes: acc.bytes,
      diskBytes: acc.diskBytes,
      count: acc.count
    }))
    .sort((a, b) =>
      metric === 'allocated'
        ? b.diskBytes - a.diskBytes || b.bytes - a.bytes
        : b.bytes - a.bytes || b.diskBytes - a.diskBytes
    )

  return {
    isRootScope: false,
    isPartialSubtree,
    categories,
    topFiles,
    categoryTopFiles
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  let value = bytes
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx++
  }
  if (idx === 0) return `${Math.round(value)} B`
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2
  return `${value.toFixed(digits)} ${units[idx]}`
}

export function formatPercent(part: number, total: number): string {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0 || part <= 0) return '0%'
  const pct = (part / total) * 100
  if (pct < 0.1) return '<0.1%'
  if (pct >= 10) return `${pct.toFixed(1)}%`
  return `${pct.toFixed(1)}%`
}

function canonicalizePathSegments(rawPath: string): {
  canonical: string
  isWindowsDrive: boolean
  isPosixAbs: boolean
} {
  if (!rawPath) return { canonical: '', isWindowsDrive: false, isPosixAbs: false }
  const isWindows = /^[a-z]:/i.test(rawPath) || rawPath.startsWith('\\\\')
  const slash = (isWindows ? rawPath.replaceAll('\\', '/') : rawPath).replace(/\/{2,}/g, '/')
  const winDrive = /^([A-Za-z]:)(\/.*)?$/.exec(slash)
  if (winDrive) {
    const drive = winDrive[1].toLowerCase()
    const rest = (winDrive[2] || '/').replace(/\/+$/, '') || '/'
    return {
      canonical: `${drive}${rest === '/' ? '/' : rest.toLowerCase()}`,
      isWindowsDrive: true,
      isPosixAbs: false
    }
  }
  if (slash.startsWith('/')) {
    const stripped = slash.length > 1 ? slash.replace(/\/+$/, '') : '/'
    return { canonical: stripped || '/', isWindowsDrive: false, isPosixAbs: true }
  }
  return { canonical: slash, isWindowsDrive: false, isPosixAbs: false }
}

function isSameOrAncestor(candidate: string, target: string, caseInsensitive: boolean): boolean {
  const a = caseInsensitive ? candidate.toLowerCase() : candidate
  const b = caseInsensitive ? target.toLowerCase() : target
  if (a === b) return true
  const prefix = a.endsWith('/') ? a : `${a}/`
  return b.startsWith(prefix)
}

const MAC_PROTECTED_EXACT = new Set([
  '/usr',
  '/bin',
  '/sbin',
  '/library',
  '/applications',
  '/private',
  '/etc',
  '/var',
  '/dev',
  '/cores',
  '/opt',
  '/users',
  '/volumes'
])

const LINUX_PROTECTED_EXACT = new Set([
  '/bin',
  '/boot',
  '/dev',
  '/etc',
  '/lib',
  '/lib64',
  '/proc',
  '/root',
  '/run',
  '/sbin',
  '/sys',
  '/usr',
  '/var',
  '/home'
])

const VAULT_MANAGED_ENTRIES = new Set(['.local', 'data', 'assets', '.git', '.gitignore'])

const WIN_PROTECTED_ROOT_DIRS = new Set([
  'program files',
  'program files (x86)',
  'programdata',
  'users',
  'boot',
  'recovery',
  '$recycle.bin',
  'system volume information'
])

/**
 * Hard safety guard preventing accidental deletion of OS roots, critical system trees,
 * user home root, or the active MarkVault vault directory.
 */
export function isProtectedSystemPath(
  targetPath: string,
  platform: NodeJS.Platform,
  homeDir: string,
  activeVaultPath?: string | null
): { blocked: boolean; reason?: string } {
  const parsed = canonicalizePathSegments(targetPath)
  if (!parsed.canonical || (!parsed.isPosixAbs && !parsed.isWindowsDrive)) {
    return { blocked: true, reason: '路径无效或不是绝对路径' }
  }

  const canonical = parsed.canonical
  const lower = canonical.toLowerCase()
  const parsedHome = canonicalizePathSegments(homeDir || '')
  const homeCanon = parsedHome.canonical
  const ci = parsed.isWindowsDrive || platform === 'win32' || platform === 'darwin'

  if (canonical === '/' || /^[a-z]:\/$/.test(lower)) {
    return { blocked: true, reason: '不能删除系统或磁盘根目录' }
  }

  if (homeCanon) {
    if ((ci ? lower === homeCanon.toLowerCase() : canonical === homeCanon)) {
      return { blocked: true, reason: '不能删除用户主目录' }
    }
    if (isSameOrAncestor(canonical, homeCanon, ci)) {
      return { blocked: true, reason: '不能删除包含用户主目录的上级目录' }
    }
  }

  if (activeVaultPath) {
    const vaultParsed = canonicalizePathSegments(activeVaultPath)
    const vault = vaultParsed.canonical
    if (vault && isSameOrAncestor(canonical, vault, ci)) {
      return { blocked: true, reason: '当前笔记库受保护，无法直接删除' }
    }
    if (vault && isSameOrAncestor(vault, canonical, ci)) {
      const entry = canonical.slice(vault.length).replace(/^\/+/, '').split('/', 1)[0]
      if (VAULT_MANAGED_ENTRIES.has(ci ? entry.toLowerCase() : entry)) {
        return { blocked: true, reason: '当前笔记库的数据、附件和同步文件受保护' }
      }
    }
  }

  if (platform === 'darwin' || (parsed.isPosixAbs && platform !== 'linux' && platform !== 'win32')) {
    if (lower === '/system' || lower.startsWith('/system/')) {
      return { blocked: true, reason: '受 macOS 系统保护，禁止删除 /System 目录' }
    }
    if (/^\/volumes\/[^/]+$/.test(lower)) {
      return { blocked: true, reason: '不能直接删除挂载磁盘卷根目录' }
    }
    if (MAC_PROTECTED_EXACT.has(lower)) {
      return { blocked: true, reason: '不能删除 macOS 系统关键目录' }
    }
    if (homeCanon && lower === `${homeCanon.toLowerCase()}/library`) {
      return { blocked: true, reason: '不能直接删除用户资源库根目录（可展开子目录清理缓存）' }
    }
  }

  if (platform === 'win32' || parsed.isWindowsDrive) {
    const driveMatch = /^([a-z]:)\/(.+)$/.exec(lower)
    if (driveMatch) {
      const rest = driveMatch[2]
      const firstSeg = rest.split('/')[0]
      if (firstSeg === 'windows') {
        return { blocked: true, reason: '不能删除 Windows 系统目录' }
      }
      if (firstSeg === '$recycle.bin' || firstSeg === 'system volume information') {
        return { blocked: true, reason: '不能删除 Windows 系统回收站或卷信息目录' }
      }
      if (!rest.includes('/') && WIN_PROTECTED_ROOT_DIRS.has(firstSeg)) {
        return { blocked: true, reason: '不能删除 Windows 系统关键目录' }
      }
    }
    if (homeCanon && lower === `${homeCanon.toLowerCase()}/appdata`) {
      return { blocked: true, reason: '不能直接删除 AppData 根目录（可展开子目录清理缓存）' }
    }
  }

  if (platform === 'linux') {
    if (LINUX_PROTECTED_EXACT.has(lower)) {
      return { blocked: true, reason: '不能删除 Linux 系统关键目录' }
    }
    if (
      lower.startsWith('/proc/') ||
      lower.startsWith('/sys/') ||
      lower.startsWith('/dev/')
    ) {
      return { blocked: true, reason: '不能删除 Linux 虚拟文件系统目录' }
    }
  }

  return { blocked: false }
}

/**
 * Normalizes and deduplicates staged paths by dropping duplicates and items whose ancestor directory
 * is already staged, preventing double-counted space and redundant delete calls.
 */
export function dedupeStagedPaths(items: readonly DiskStagedItem[]): DiskStagedItem[] {
  const prepared = items
    .map((item, index) => {
      const parsed = canonicalizePathSegments(item.path)
      const cmp = parsed.isWindowsDrive ? parsed.canonical.toLowerCase() : parsed.canonical
      return { item, index, cmp }
    })
    .filter((entry) => Boolean(entry.cmp))

  // Process shorter (ancestor) paths first
  const byDepth = [...prepared].sort((a, b) => a.cmp.length - b.cmp.length || a.index - b.index)
  const keptIndices = new Set<number>()
  const keptPaths: string[] = []

  for (const entry of byDepth) {
    const covered = keptPaths.some((parent) => {
      if (parent === entry.cmp) return true
      const prefix = parent.endsWith('/') ? parent : `${parent}/`
      return entry.cmp.startsWith(prefix)
    })
    if (!covered) {
      keptPaths.push(entry.cmp)
      keptIndices.add(entry.index)
    }
  }

  return prepared.filter((e) => keptIndices.has(e.index)).map((e) => e.item)
}

function toCompareKey(rawPath: string): string {
  const parsed = canonicalizePathSegments(rawPath)
  return parsed.isWindowsDrive ? parsed.canonical.toLowerCase() : parsed.canonical
}

function isUnderAnyKey(candidateKey: string, keys: ReadonlySet<string>): boolean {
  if (keys.has(candidateKey)) return true
  for (const k of keys) {
    const prefix = k.endsWith('/') ? k : `${k}/`
    if (candidateKey.startsWith(prefix)) return true
  }
  return false
}

export function matchRemovedDiskPaths(paths: ReadonlySet<string>): (path: string) => boolean {
  const keys = new Set([...paths].map(toCompareKey).filter(Boolean))
  return (path) => isUnderAnyKey(toCompareKey(path), keys)
}

function collectDeletedCategoryTotals(
  node: DiskTreeNode,
  deltas: Map<DiskFileCategory, { bytes: number; diskBytes: number; count: number }>
): void {
  if (node.kind === 'file') {
    const cat = node.category ?? classifyFileCategory(node.name, node.ext, node.path)
    const cur = deltas.get(cat) ?? { bytes: 0, diskBytes: 0, count: 0 }
    cur.bytes += node.size
    cur.diskBytes += node.diskSize
    cur.count += 1
    deltas.set(cat, cur)
    return
  }
  if (node.children) {
    for (const child of node.children) {
      collectDeletedCategoryTotals(child, deltas)
    }
  }
}

function addCategoryDelta(
  deltas: Map<DiskFileCategory, { bytes: number; diskBytes: number; count: number }>,
  category: DiskFileCategory,
  size: number,
  diskSize: number,
  count = 1
): void {
  const cur = deltas.get(category) ?? { bytes: 0, diskBytes: 0, count: 0 }
  cur.bytes += size
  cur.diskBytes += diskSize
  cur.count += count
  deltas.set(category, cur)
}

function collectKnownTopFiles(result: DiskScanResult): DiskTopFile[] {
  const byKey = new Map<string, DiskTopFile>()
  const add = (list?: readonly DiskTopFile[]) => {
    if (!list) return
    for (const file of list) {
      const key = toCompareKey(file.path)
      if (key && !byKey.has(key)) byKey.set(key, file)
    }
  }
  add(result.topFiles)
  add(result.topFilesAllocated)
  if (result.categoryTopFiles) {
    for (const list of Object.values(result.categoryTopFiles)) {
      add(list)
    }
  }
  return [...byKey.values()]
}

/**
 * Immutably prunes deleted paths from an in-memory scan snapshot, recalculating every ancestor's
 * size/count, topFiles lists, and category totals instantaneously — including files deleted from
 * Top Files / Category views that lived inside folded `other-bucket` or `truncatedChildren` subtrees.
 */
export function pruneDeletedPathsFromScan(
  result: DiskScanResult,
  deletedPaths: ReadonlySet<string>
): DiskScanResult {
  if (deletedPaths.size === 0) return result
  const wasRemoved = matchRemovedDiskPaths(deletedPaths)

  const catDeltas = new Map<DiskFileCategory, { bytes: number; diskBytes: number; count: number }>()
  const matchedTreeKeys = new Set<string>()

  const pruneNode = (node: DiskTreeNode): DiskTreeNode | null => {
    if (node.kind !== 'other-bucket' && wasRemoved(node.path)) {
      const key = toCompareKey(node.path)
      if (key) matchedTreeKeys.add(key)
      collectDeletedCategoryTotals(node, catDeltas)
      return null
    }
    if (!node.children || node.children.length === 0) {
      return node
    }
    let changed = false
    const nextChildren: DiskTreeNode[] = []
    for (const child of node.children) {
      const next = pruneNode(child)
      if (next !== child) changed = true
      if (next) nextChildren.push(next)
    }
    if (!changed) return node
    let size = 0
    let diskSize = 0
    let fileCount = 0
    let dirCount = 0
    for (const c of nextChildren) {
      size += c.size
      diskSize += c.diskSize
      fileCount += c.fileCount
      dirCount += c.kind === 'dir' ? 1 + c.dirCount : c.dirCount
    }
    return {
      ...node,
      size,
      diskSize,
      fileCount,
      dirCount,
      children: nextChildren
    }
  }

  let nextRoot = pruneNode(result.root) ?? {
    ...result.root,
    size: 0,
    diskSize: 0,
    fileCount: 0,
    dirCount: 0,
    children: []
  }

  // Handle deleted files that were not materialized as individual nodes in the pruned tree
  // (e.g. deleted from Top Files / Category view while residing in a truncated dir or other-bucket).
  const unprunedTopFiles = collectKnownTopFiles(result).filter((file) => {
    if (!wasRemoved(file.path)) return false
    const key = toCompareKey(file.path)
    return key ? !isUnderAnyKey(key, matchedTreeKeys) : false
  })

  if (unprunedTopFiles.length > 0) {
    for (const file of unprunedTopFiles) {
      addCategoryDelta(catDeltas, file.category, file.size, file.diskSize, 1)
    }

    const deductFromTree = (node: DiskTreeNode, targetKey: string, file: DiskTopFile): DiskTreeNode => {
      const nodeKey = toCompareKey(node.path)
      if (!nodeKey || (targetKey !== nodeKey && !targetKey.startsWith(nodeKey.endsWith('/') ? nodeKey : `${nodeKey}/`))) {
        return node
      }
      if (node.children && node.children.length > 0) {
        let matchedChild = false
        const nextChildren = node.children.map((child) => {
          if (child.kind !== 'dir') return child
          const cKey = toCompareKey(child.path)
          if (cKey && (targetKey === cKey || targetKey.startsWith(cKey.endsWith('/') ? cKey : `${cKey}/`))) {
            matchedChild = true
            return deductFromTree(child, targetKey, file)
          }
          return child
        })

        // If no materialized child dir matched, the file lived in this directory's other-bucket
        if (!matchedChild) {
          let adjustedBucket = false
          const adjustedChildren = nextChildren
            .map((child) => {
              if (child.kind !== 'other-bucket') return child
              adjustedBucket = true
              const nextFiles = Math.max(0, child.fileCount - 1)
              const nextSize = Math.max(0, child.size - file.size)
              const nextDisk = Math.max(0, child.diskSize - file.diskSize)
              if (nextFiles === 0 && child.dirCount === 0 && nextSize === 0 && nextDisk === 0) {
                return null
              }
              return {
                ...child,
                size: nextSize,
                diskSize: nextDisk,
                fileCount: nextFiles
              }
            })
            .filter((c): c is DiskTreeNode => c !== null)
          return {
            ...node,
            size: Math.max(0, node.size - file.size),
            diskSize: Math.max(0, node.diskSize - file.diskSize),
            fileCount: Math.max(0, node.fileCount - 1),
            children: adjustedBucket ? adjustedChildren : nextChildren
          }
        }

        return {
          ...node,
          size: Math.max(0, node.size - file.size),
          diskSize: Math.max(0, node.diskSize - file.diskSize),
          fileCount: Math.max(0, node.fileCount - 1),
          children: nextChildren
        }
      }

      // Truncated leaf directory whose children were omitted for memory control
      return {
        ...node,
        size: Math.max(0, node.size - file.size),
        diskSize: Math.max(0, node.diskSize - file.diskSize),
        fileCount: Math.max(0, node.fileCount - 1)
      }
    }

    for (const file of unprunedTopFiles) {
      const key = toCompareKey(file.path)
      if (key) {
        nextRoot = deductFromTree(nextRoot, key, file)
      }
    }
  }

  const nextTopFiles = result.topFiles.filter((f) => !wasRemoved(f.path))
  const nextTopFilesAllocated = result.topFilesAllocated
    ? result.topFilesAllocated.filter((f) => !wasRemoved(f.path))
    : undefined
  let nextCategoryTopFiles: Partial<Record<DiskFileCategory, DiskTopFile[]>> | undefined
  if (result.categoryTopFiles) {
    nextCategoryTopFiles = {}
    for (const [cat, list] of Object.entries(result.categoryTopFiles) as Array<
      [DiskFileCategory, DiskTopFile[] | undefined]
    >) {
      if (!list) continue
      const filtered = list.filter((f) => !wasRemoved(f.path))
      if (filtered.length > 0) {
        nextCategoryTopFiles[cat] = filtered
      }
    }
  }

  const nextCategories = result.categories
    .map((stat) => {
      const delta = catDeltas.get(stat.category)
      if (!delta) return stat
      return {
        category: stat.category,
        bytes: Math.max(0, stat.bytes - delta.bytes),
        diskBytes: Math.max(0, stat.diskBytes - delta.diskBytes),
        count: Math.max(0, stat.count - delta.count)
      }
    })
    .filter((stat) => stat.count > 0 || stat.bytes > 0 || stat.diskBytes > 0)
    .sort((a, b) => b.diskBytes - a.diskBytes || b.bytes - a.bytes)

  return {
    ...result,
    root: nextRoot,
    topFiles: nextTopFiles,
    topFilesAllocated: nextTopFilesAllocated,
    categoryTopFiles: nextCategoryTopFiles,
    categories: nextCategories,
    totalFiles: nextRoot.fileCount,
    totalDirs: nextRoot.dirCount
  }
}

export interface SunburstArc {
  id: string
  node: DiskTreeNode
  path: string
  name: string
  size: number
  diskSize: number
  depth: number
  sectorIndex: number
  startAngle: number
  endAngle: number
  innerR: number
  outerR: number
  color: string
  isFoldedOther: boolean
  foldedCount: number
  parentPath: string
  parentSize: number
}

export function computeSunburstArcs(
  root: DiskTreeNode,
  metric: DiskSizeMetric,
  options?: {
    maxDepth?: number
    innerRadius?: number
    ringWidth?: number
    ringGap?: number
    minAngleRad?: number
    isDark?: boolean
  }
): SunburstArc[] {
  const maxDepth = options?.maxDepth ?? 4
  const innerRadius = options?.innerRadius ?? 72
  const ringWidth = options?.ringWidth ?? 31
  const ringGap = options?.ringGap ?? 2
  const minAngleRad = options?.minAngleRad ?? 0.024
  const isDark = options?.isDark ?? false

  const arcs: SunburstArc[] = []
  const fullCircle = Math.PI * 2
  const startOffset = -Math.PI / 2

  const walk = (
    parent: DiskTreeNode,
    depth: number,
    parentStart: number,
    parentEnd: number,
    parentSector: number
  ) => {
    if (depth >= maxDepth || !parent.children || parent.children.length === 0) return
    const span = parentEnd - parentStart
    if (span < minAngleRad) return

    const positiveChildren = parent.children
      .filter((c) => getNodeSize(c, metric) > 0)
      .sort((a, b) => getNodeSize(b, metric) - getNodeSize(a, metric))
    if (positiveChildren.length === 0) return

    const total = positiveChildren.reduce((acc, c) => acc + getNodeSize(c, metric), 0)
    if (total <= 0) return

    const innerR = innerRadius + depth * (ringWidth + ringGap)
    const outerR = innerR + ringWidth

    const major: DiskTreeNode[] = []
    const minor: DiskTreeNode[] = []
    for (const child of positiveChildren) {
      const childVal = getNodeSize(child, metric)
      const angle = (childVal / total) * span
      if (child.kind !== 'other-bucket' && angle >= minAngleRad) {
        major.push(child)
      } else {
        minor.push(child)
      }
    }

    let cursor = parentStart
    major.forEach((child, idx) => {
      const val = getNodeSize(child, metric)
      const angle = (val / total) * span
      const sectorIndex = depth === 0 ? idx : parentSector
      const end = cursor + angle
      arcs.push({
        id: `${depth}:${child.path || child.id}`,
        node: child,
        path: child.path,
        name: child.name,
        size: child.size,
        diskSize: child.diskSize,
        depth,
        sectorIndex,
        startAngle: cursor,
        endAngle: end,
        innerR,
        outerR,
        color: getDiskSectorColor(sectorIndex, depth, isDark, false),
        isFoldedOther: false,
        foldedCount: 0,
        parentPath: parent.path,
        parentSize: total
      })
      if (child.kind === 'dir' && child.children && child.children.length > 0) {
        walk(child, depth + 1, cursor, end, sectorIndex)
      }
      cursor = end
    })

    if (minor.length > 0) {
      const minorSize = minor.reduce((acc, c) => acc + c.size, 0)
      const minorDiskSize = minor.reduce((acc, c) => acc + c.diskSize, 0)
      const minorVal = metric === 'allocated' ? minorDiskSize : minorSize
      const angle = Math.max(0, parentEnd - cursor)
      if (angle >= 0.004 && minorVal > 0) {
        const foldedCount = minor.reduce(
          (acc, c) => acc + (c.kind === 'other-bucket' ? Math.max(1, c.fileCount + c.dirCount) : 1),
          0
        )
        const bucketNode: DiskTreeNode = {
          id: `folded:${depth}:${parent.path}`,
          name: `其余 ${minor.length} 项`,
          path: parent.path,
          kind: 'other-bucket',
          size: minorSize,
          diskSize: minorDiskSize,
          fileCount: minor.reduce((a, c) => a + c.fileCount, 0),
          dirCount: minor.reduce((a, c) => a + c.dirCount, 0),
          mtimeMs: parent.mtimeMs
        }
        arcs.push({
          id: `folded:${depth}:${parent.path}`,
          node: bucketNode,
          path: `${parent.path}::other::${depth}`,
          name: bucketNode.name,
          size: minorSize,
          diskSize: minorDiskSize,
          depth,
          sectorIndex: depth === 0 ? major.length : parentSector,
          startAngle: cursor,
          endAngle: parentEnd,
          innerR,
          outerR,
          color: getDiskSectorColor(0, depth, isDark, true),
          isFoldedOther: true,
          foldedCount,
          parentPath: parent.path,
          parentSize: total
        })
      }
    }
  }

  walk(root, 0, startOffset, startOffset + fullCircle, 0)
  return arcs
}

export interface TreemapTile {
  id: string
  node: DiskTreeNode
  x: number
  y: number
  w: number
  h: number
  value: number
  color: string
  isFoldedOther: boolean
  foldedCount: number
  subTiles?: TreemapTile[]
}

interface LayoutInput {
  node: DiskTreeNode
  value: number
  sectorIndex: number
  isFoldedOther: boolean
  foldedCount: number
}

function worstAspectRatio(row: LayoutInput[], rowSum: number, sideLength: number, totalArea: number, totalValue: number): number {
  if (row.length === 0 || rowSum <= 0 || sideLength <= 0 || totalValue <= 0) return Infinity
  const scale = totalArea / totalValue
  const rowArea = rowSum * scale
  const rowThickness = rowArea / sideLength
  if (rowThickness <= 0) return Infinity
  let worst = 0
  for (const item of row) {
    const itemArea = item.value * scale
    const itemLength = itemArea / rowThickness
    if (itemLength <= 0) continue
    const ratio = Math.max(rowThickness / itemLength, itemLength / rowThickness)
    if (ratio > worst) worst = ratio
  }
  return worst
}

function squarifyLayout(
  items: LayoutInput[],
  rect: { x: number; y: number; w: number; h: number },
  isDark: boolean,
  depth: number
): TreemapTile[] {
  const tiles: TreemapTile[] = []
  let rx = rect.x
  let ry = rect.y
  let rw = rect.w
  let rh = rect.h
  let remaining = items.filter((i) => i.value > 0)
  let remainingValue = remaining.reduce((sum, i) => sum + i.value, 0)

  const commitRow = (row: LayoutInput[], rowSum: number) => {
    if (row.length === 0 || rowSum <= 0 || remainingValue <= 0) return
    const horizontalCut = rw >= rh
    const fraction = Math.min(1, rowSum / remainingValue)
    if (horizontalCut) {
      const stripW = rw * fraction
      let cy = ry
      row.forEach((item, idx) => {
        const itemH = idx === row.length - 1 ? Math.max(0, ry + rh - cy) : rh * (item.value / rowSum)
        tiles.push({
          id: `${depth}:${item.node.path || item.node.id}:${tiles.length}`,
          node: item.node,
          x: rx,
          y: cy,
          w: stripW,
          h: itemH,
          value: item.value,
          color: getDiskSectorColor(item.sectorIndex, depth, isDark, item.isFoldedOther),
          isFoldedOther: item.isFoldedOther,
          foldedCount: item.foldedCount
        })
        cy += itemH
      })
      rx += stripW
      rw = Math.max(0, rw - stripW)
    } else {
      const stripH = rh * fraction
      let cx = rx
      row.forEach((item, idx) => {
        const itemW = idx === row.length - 1 ? Math.max(0, rx + rw - cx) : rw * (item.value / rowSum)
        tiles.push({
          id: `${depth}:${item.node.path || item.node.id}:${tiles.length}`,
          node: item.node,
          x: cx,
          y: ry,
          w: itemW,
          h: stripH,
          value: item.value,
          color: getDiskSectorColor(item.sectorIndex, depth, isDark, item.isFoldedOther),
          isFoldedOther: item.isFoldedOther,
          foldedCount: item.foldedCount
        })
        cx += itemW
      })
      ry += stripH
      rh = Math.max(0, rh - stripH)
    }
    remainingValue -= rowSum
  }

  let row: LayoutInput[] = []
  let rowSum = 0

  for (let i = 0; i < remaining.length; i++) {
    const item = remaining[i]
    const side = Math.min(rw, rh)
    const totalArea = rw * rh
    if (side <= 0 || totalArea <= 0) break

    if (row.length === 0) {
      row.push(item)
      rowSum = item.value
      continue
    }

    const currentWorst = worstAspectRatio(row, rowSum, side, totalArea, remainingValue)
    const nextRow = [...row, item]
    const nextSum = rowSum + item.value
    const nextWorst = worstAspectRatio(nextRow, nextSum, side, totalArea, remainingValue)

    if (nextWorst <= currentWorst) {
      row = nextRow
      rowSum = nextSum
    } else {
      commitRow(row, rowSum)
      row = [item]
      rowSum = item.value
    }
  }
  if (row.length > 0) {
    commitRow(row, rowSum)
  }

  return tiles
}

export function computeSquarifiedTreemap(
  children: readonly DiskTreeNode[],
  metric: DiskSizeMetric,
  width: number,
  height: number,
  options?: {
    maxItems?: number
    minAreaPx?: number
    isDark?: boolean
    includeSubTiles?: boolean
  }
): TreemapTile[] {
  if (width <= 2 || height <= 2) return []
  const maxItems = options?.maxItems ?? 60
  const minAreaPx = options?.minAreaPx ?? 64
  const isDark = options?.isDark ?? false
  const includeSubTiles = options?.includeSubTiles ?? true

  const sorted = [...children]
    .filter((c) => getNodeSize(c, metric) > 0)
    .sort((a, b) => getNodeSize(b, metric) - getNodeSize(a, metric))

  if (sorted.length === 0) return []

  const totalValue = sorted.reduce((sum, c) => sum + getNodeSize(c, metric), 0)
  const totalArea = width * height
  if (totalValue <= 0 || totalArea <= 0) return []

  const major: LayoutInput[] = []
  const folded: DiskTreeNode[] = []

  sorted.forEach((child, idx) => {
    const val = getNodeSize(child, metric)
    const approxArea = (val / totalValue) * totalArea
    if (
      child.kind !== 'other-bucket' &&
      major.length < maxItems &&
      (approxArea >= minAreaPx || major.length < 6)
    ) {
      major.push({
        node: child,
        value: val,
        sectorIndex: idx,
        isFoldedOther: false,
        foldedCount: 0
      })
    } else {
      folded.push(child)
    }
  })

  if (folded.length > 0) {
    const foldedSize = folded.reduce((s, c) => s + c.size, 0)
    const foldedDiskSize = folded.reduce((s, c) => s + c.diskSize, 0)
    const foldedVal = metric === 'allocated' ? foldedDiskSize : foldedSize
    if (foldedVal > 0) {
      const bucketNode: DiskTreeNode = {
        id: `treemap-other-${folded.length}`,
        name: `其余 ${folded.length} 项`,
        path: '',
        kind: 'other-bucket',
        size: foldedSize,
        diskSize: foldedDiskSize,
        fileCount: folded.reduce((s, c) => s + c.fileCount, 0),
        dirCount: folded.reduce((s, c) => s + c.dirCount, 0),
        mtimeMs: 0
      }
      major.push({
        node: bucketNode,
        value: foldedVal,
        sectorIndex: major.length,
        isFoldedOther: true,
        foldedCount: folded.length
      })
    }
  }

  const tiles = squarifyLayout(major, { x: 0, y: 0, w: width, h: height }, isDark, 0)

  if (includeSubTiles) {
    for (const tile of tiles) {
      if (
        !tile.isFoldedOther &&
        tile.node.kind === 'dir' &&
        tile.w >= 120 &&
        tile.h >= 88 &&
        tile.node.children &&
        tile.node.children.length > 0
      ) {
        const padX = 4
        const headerH = 22
        const innerW = tile.w - padX * 2
        const innerH = tile.h - headerH - padX
        if (innerW >= 40 && innerH >= 32) {
          const rawSub = computeSquarifiedTreemap(tile.node.children, metric, innerW, innerH, {
            maxItems: 12,
            minAreaPx: 48,
            isDark,
            includeSubTiles: false
          })
          tile.subTiles = rawSub.map((sub) => ({
            ...sub,
            x: tile.x + padX + sub.x,
            y: tile.y + headerH + sub.y,
            color: getDiskSectorColor(
              major.find((m) => m.node === tile.node)?.sectorIndex ?? 0,
              1,
              isDark,
              sub.isFoldedOther
            )
          }))
        }
      }
    }
  }

  return tiles
}

function renderProgressBarText(ratio: number, width = 12): string {
  const clamped = Math.max(0, Math.min(1, ratio))
  const filled = Math.round(clamped * width)
  return '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled))
}

export function buildDiskReportMarkdown(
  result: DiskScanResult,
  focusNode: DiskTreeNode,
  metric: DiskSizeMetric,
  removedBytes = 0
): string {
  const metricLabel = metric === 'allocated' ? '实际磁盘占用' : '文件逻辑大小'
  const focusSize = getNodeSize(focusNode, metric)
  const lines: string[] = [
    `# 磁盘空间分析报告：${focusNode.name || result.rootPath}`,
    '',
    `- **分析路径**：\`${focusNode.path || result.rootPath}\``,
    `- **统计口径**：${metricLabel}`,
    `- **总占用**：${formatBytes(focusSize)}（${focusNode.fileCount.toLocaleString()} 个文件，${focusNode.dirCount.toLocaleString()} 个文件夹）`,
    `- **扫描耗时**：${(result.elapsedMs / 1000).toFixed(2)}s${result.skippedCount > 0 ? `（跳过受限目录 ${result.skippedCount} 处）` : ''}`
  ]
  if (removedBytes > 0) {
    lines.push(`- **已处理的项目大小**：${formatBytes(removedBytes)}`)
  }

  const children = [...(focusNode.children ?? [])]
    .sort((a, b) => getNodeSize(b, metric) - getNodeSize(a, metric))
    .slice(0, 20)

  if (children.length > 0) {
    lines.push('', '## 子项占用排行（Top 20）', '', '| 名称 | 类型 | 占比 | 分布 | 大小 |', '| --- | --- | ---: | --- | ---: |')
    for (const child of children) {
      const sz = getNodeSize(child, metric)
      const ratio = focusSize > 0 ? sz / focusSize : 0
      const kindLabel = child.kind === 'dir' ? '文件夹' : child.kind === 'other-bucket' ? '汇总' : '文件'
      const safeName = child.name.replaceAll('|', '\\|')
      lines.push(
        `| ${safeName} | ${kindLabel} | ${formatPercent(sz, focusSize)} | \`${renderProgressBarText(ratio)}\` | ${formatBytes(sz)} |`
      )
    }
  }

  if (result.categories.length > 0) {
    const sortedCats = [...result.categories].sort(
      (a, b) =>
        (metric === 'allocated' ? b.diskBytes - a.diskBytes : b.bytes - a.bytes) ||
        b.bytes - a.bytes
    )
    const totalCat = sortedCats.reduce(
      (s, c) => s + (metric === 'allocated' ? c.diskBytes : c.bytes),
      0
    )
    lines.push('', '## 文件类型分布', '', '| 分类 | 文件数 | 占比 | 大小 |', '| --- | ---: | ---: | ---: |')
    for (const cat of sortedCats) {
      const sz = metric === 'allocated' ? cat.diskBytes : cat.bytes
      lines.push(
        `| ${DISK_CATEGORY_META[cat.category].label} | ${cat.count.toLocaleString()} | ${formatPercent(sz, totalCat)} | ${formatBytes(sz)} |`
      )
    }
  }

  const reportTopFiles =
    metric === 'allocated' && result.topFilesAllocated && result.topFilesAllocated.length > 0
      ? result.topFilesAllocated
      : [...result.topFiles].sort(
          (a, b) => (metric === 'allocated' ? b.diskSize - a.diskSize : b.size - a.size)
        )

  if (reportTopFiles.length > 0) {
    lines.push('', '## 最大单文件（Top 15）', '', '| 文件名 | 大小 | 路径 |', '| --- | ---: | --- |')
    for (const file of reportTopFiles.slice(0, 15)) {
      const sz = metric === 'allocated' ? file.diskSize : file.size
      const safeName = file.name.replaceAll('|', '\\|')
      const safePath = file.path.replaceAll('|', '\\|')
      lines.push(`| ${safeName} | ${formatBytes(sz)} | \`${safePath}\` |`)
    }
  }

  return lines.join('\n')
}

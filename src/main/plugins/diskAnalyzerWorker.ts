import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import {
  classifyFileCategory,
  type DiskCategoryStat,
  type DiskFileCategory,
  type DiskScanProgress,
  type DiskScanResult,
  type DiskTopFile,
  type DiskTreeNode
} from '../../shared/diskAnalyzer'

const WALK_CONCURRENCY = 36
const PROGRESS_INTERVAL_MS = 120
const DEFAULT_MAX_CHILDREN_PER_DIR = 200
const DEFAULT_MAX_IPC_NODES = 40_000
const DEFAULT_TOP_FILES_LIMIT = 200
const DEFAULT_CATEGORY_TOP_FILES_LIMIT = 80

const MAC_SKIP_ABS = new Set([
  '/dev',
  '/System/Volumes',
  '/Volumes',
  '/.vol',
  '/.nofollow',
  '/.resolve',
  '/cores',
  '/net',
  '/home',
  '/private/var/vm'
])

const LINUX_SKIP_ABS = new Set(['/proc', '/sys', '/dev', '/run'])

const WIN_SKIP_NAMES = new Set([
  '$recycle.bin',
  'system volume information',
  '$windows.~bt',
  '$windows.~ws',
  '$winreagent',
  'config.msi',
  'recovery',
  'msocache',
  'perflogs',
  'documents and settings',
  'onedrivetemp'
])

const WIN_LEGACY_JUNCTION_NAMES = new Set([
  'application data',
  'cookies',
  'local settings',
  'my documents',
  'nethood',
  'printhood',
  'recent',
  'sendto',
  'start menu',
  'templates'
])

function normalizeWinRootPath(rawPath: string): string {
  const trimmed = rawPath.trim()
  if (/^[a-zA-Z]:$/.test(trimmed)) return `${trimmed}\\`
  return trimmed
}

interface MutableNode {
  id: string
  name: string
  path: string
  kind: 'dir' | 'file'
  size: number
  diskSize: number
  fileCount: number
  dirCount: number
  mtimeMs: number
  ext?: string
  category?: DiskFileCategory
  hasPermissionErrors?: boolean
  children: MutableNode[]
}

export interface ScanDirectoryOptions {
  scanId: string
  platform?: NodeJS.Platform
  maxChildrenPerDir?: number
  maxIpcNodes?: number
  topFilesLimit?: number
}

function toCanonicalForSkip(fullPath: string, rootPath: string, canonicalRoot: string): string {
  if (rootPath === canonicalRoot) return fullPath
  if (fullPath === rootPath) return canonicalRoot
  const rel = path.relative(rootPath, fullPath)
  if (!rel || rel.startsWith('..')) return fullPath
  return path.join(canonicalRoot, rel)
}

function shouldSkipDirectory(
  fullPath: string,
  name: string,
  rootPath: string,
  canonicalRoot: string,
  platform: NodeJS.Platform,
  winHomeNorm = ''
): boolean {
  if (fullPath === rootPath) return false
  const canonicalPath = toCanonicalForSkip(fullPath, rootPath, canonicalRoot)
  if (platform === 'darwin') {
    return MAC_SKIP_ABS.has(canonicalPath)
  }
  if (platform === 'linux') {
    return LINUX_SKIP_ABS.has(canonicalPath)
  }
  if (platform === 'win32') {
    const lowerName = name.toLowerCase()
    if (WIN_SKIP_NAMES.has(lowerName)) return true
    const norm = canonicalPath.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase()
    if (winHomeNorm && norm.startsWith(`${winHomeNorm}\\`)) {
      const relHome = norm.slice(winHomeNorm.length + 1)
      if (!relHome.includes('\\') && WIN_LEGACY_JUNCTION_NAMES.has(relHome)) return true
    }
    if (/^[a-z]:\\programdata\\(application data|desktop|documents|start menu|templates)$/.test(norm)) {
      return true
    }
    return false
  }
  return false
}

function computeAllocatedBytes(st: fs.BigIntStats, platform: NodeJS.Platform): number {
  const size = Number(st.size)
  if (size <= 0) return 0
  if (platform !== 'win32' && typeof st.blocks === 'bigint' && st.blocks >= 0n) {
    return Number(st.blocks) * 512
  }
  return Math.ceil(size / 4096) * 4096
}

interface HeapQueueItem {
  src: MutableNode
  dst: DiskTreeNode
  priority: number
}

function heapPush(heap: HeapQueueItem[], item: HeapQueueItem): void {
  heap.push(item)
  let i = heap.length - 1
  while (i > 0) {
    const parent = (i - 1) >> 1
    if (heap[parent].priority >= heap[i].priority) break
    const tmp = heap[parent]
    heap[parent] = heap[i]
    heap[i] = tmp
    i = parent
  }
}

function heapPop(heap: HeapQueueItem[]): HeapQueueItem | undefined {
  if (heap.length === 0) return undefined
  const top = heap[0]
  const last = heap.pop()!
  if (heap.length > 0) {
    heap[0] = last
    let i = 0
    const len = heap.length
    while (true) {
      const left = i * 2 + 1
      const right = left + 1
      let largest = i
      if (left < len && heap[left].priority > heap[largest].priority) largest = left
      if (right < len && heap[right].priority > heap[largest].priority) largest = right
      if (largest === i) break
      const tmp = heap[i]
      heap[i] = heap[largest]
      heap[largest] = tmp
      i = largest
    }
  }
  return top
}

function pruneTreeForIpc(
  rootSrc: MutableNode,
  maxChildrenPerDir: number,
  maxIpcNodes: number
): { root: DiskTreeNode; truncated: boolean } {
  let nodeCount = 1
  let truncated = false

  const rootDst: DiskTreeNode = {
    id: rootSrc.id,
    name: rootSrc.name,
    path: rootSrc.path,
    kind: 'dir',
    size: rootSrc.size,
    diskSize: rootSrc.diskSize,
    fileCount: rootSrc.fileCount,
    dirCount: rootSrc.dirCount,
    mtimeMs: rootSrc.mtimeMs,
    hasPermissionErrors: rootSrc.hasPermissionErrors || undefined,
    children: []
  }

  const heap: HeapQueueItem[] = [
    { src: rootSrc, dst: rootDst, priority: rootSrc.diskSize > 0 ? rootSrc.diskSize : rootSrc.size }
  ]

  while (heap.length > 0) {
    // Expand largest directories first in O(log Q) so Sunburst/Treemap gets full detail on main space hogs
    const current = heapPop(heap)!
    const { src, dst } = current

    if (src.children.length === 0) {
      dst.children = []
      continue
    }

    const remainingBudget = maxIpcNodes - nodeCount
    if (remainingBudget <= 0) {
      dst.children = undefined
      dst.truncatedChildren = true
      truncated = true
      continue
    }

    const sorted = [...src.children].sort((a, b) => b.diskSize - a.diskSize || b.size - a.size)
    const effectiveMax =
      sorted.length <= remainingBudget
        ? Math.min(maxChildrenPerDir, sorted.length)
        : Math.min(maxChildrenPerDir, Math.max(1, remainingBudget - 1))
    const hasTail = sorted.length > effectiveMax
    const kept = hasTail ? sorted.slice(0, effectiveMax) : sorted
    const tail = hasTail ? sorted.slice(effectiveMax) : []

    if (hasTail && sorted.length <= maxChildrenPerDir) {
      truncated = true
    }

    const outChildren: DiskTreeNode[] = []
    for (const child of kept) {
      const hasSubdirsOrFiles = child.kind === 'dir' && child.children.length > 0
      const childDto: DiskTreeNode = {
        id: child.id,
        name: child.name,
        path: child.path,
        kind: child.kind,
        size: child.size,
        diskSize: child.diskSize,
        fileCount: child.fileCount,
        dirCount: child.dirCount,
        mtimeMs: child.mtimeMs,
        ext: child.ext,
        category: child.category,
        hasPermissionErrors: child.hasPermissionErrors || undefined,
        truncatedChildren: hasSubdirsOrFiles ? true : undefined
      }
      outChildren.push(childDto)
      nodeCount++
      if (hasSubdirsOrFiles) {
        heapPush(heap, {
          src: child,
          dst: childDto,
          priority: child.diskSize > 0 ? child.diskSize : child.size
        })
      }
    }

    if (tail.length > 0) {
      let tailSize = 0
      let tailDiskSize = 0
      let tailFiles = 0
      let tailDirs = 0
      for (const t of tail) {
        tailSize += t.size
        tailDiskSize += t.diskSize
        tailFiles += t.fileCount
        tailDirs += t.kind === 'dir' ? 1 + t.dirCount : t.dirCount
      }
      outChildren.push({
        id: `other:${src.path}`,
        name: `其余 ${tail.length} 项`,
        path: src.path,
        kind: 'other-bucket',
        size: tailSize,
        diskSize: tailDiskSize,
        fileCount: tailFiles,
        dirCount: tailDirs,
        mtimeMs: src.mtimeMs
      })
      nodeCount++
    }

    dst.children = outChildren
    dst.truncatedChildren = undefined
  }

  return { root: rootDst, truncated }
}

export async function scanDirectoryTree(
  rawRootPath: string,
  options: ScanDirectoryOptions,
  onProgress?: (progress: DiskScanProgress) => void,
  isCancelled?: () => boolean
): Promise<DiskScanResult> {
  const platform = options.platform ?? process.platform
  const maxChildrenPerDir = options.maxChildrenPerDir ?? DEFAULT_MAX_CHILDREN_PER_DIR
  const maxIpcNodes = options.maxIpcNodes ?? DEFAULT_MAX_IPC_NODES
  const topFilesLimit = options.topFilesLimit ?? DEFAULT_TOP_FILES_LIMIT

  const startedAt = Date.now()
  const rootPath = path.resolve(platform === 'win32' ? normalizeWinRootPath(rawRootPath) : rawRootPath)
  const canonicalRoot = await fs.promises.realpath(rootPath).catch(() => rootPath)
  const winHomeNorm = platform === 'win32' ? os.homedir().replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase() : ''
  const rootStat = await fs.promises.stat(rootPath, { bigint: true })
  if (!rootStat.isDirectory()) {
    throw new Error('目标路径不是有效目录')
  }

  const trackPosixVolume = platform === 'darwin' || platform === 'linux'
  const rootDev = rootStat.dev
  const seenDirs = new Set<string>()
  if (trackPosixVolume && rootStat.ino > 0n) {
    seenDirs.add(`${rootStat.dev}:${rootStat.ino}`)
  }

  const rootName = path.basename(rootPath) || rootPath
  const rootNode: MutableNode = {
    id: rootPath,
    name: rootName,
    path: rootPath,
    kind: 'dir',
    size: 0,
    diskSize: 0,
    fileCount: 0,
    dirCount: 0,
    mtimeMs: Number(rootStat.mtimeMs),
    children: []
  }

  const seenHardlinks = new Set<string>()
  const categoryMap = new Map<DiskFileCategory, { bytes: number; diskBytes: number; count: number }>()
  const topFiles: DiskTopFile[] = []
  let minTopFileSize = 0
  const topFilesAllocated: DiskTopFile[] = []
  let minTopAllocated = 0
  const categoryTopBuckets = new Map<DiskFileCategory, { list: DiskTopFile[]; minKey: number }>()

  let scannedBytes = 0
  let scannedDiskBytes = 0
  let scannedFiles = 0
  let scannedDirs = 0
  let skippedCount = 0
  let currentPath = rootPath
  let lastProgressAt = 0

  const emitProgress = (phase: 'scanning' | 'finalizing', force = false) => {
    if (!onProgress) return
    const now = Date.now()
    if (!force && now - lastProgressAt < PROGRESS_INTERVAL_MS) return
    lastProgressAt = now
    onProgress({
      scanId: options.scanId,
      rootPath,
      phase,
      scannedBytes,
      scannedDiskBytes,
      scannedFiles,
      scannedDirs,
      skippedCount,
      currentPath,
      elapsedMs: now - startedAt
    })
  }

  const recordTopFile = (entry: DiskTopFile) => {
    if (entry.size <= 0 && entry.diskSize <= 0) return

    if (entry.size > 0 && (topFiles.length < topFilesLimit || entry.size > minTopFileSize)) {
      topFiles.push(entry)
      topFiles.sort((a, b) => b.size - a.size || b.diskSize - a.diskSize)
      if (topFiles.length > topFilesLimit) {
        topFiles.length = topFilesLimit
      }
      minTopFileSize = topFiles.length >= topFilesLimit ? topFiles[topFiles.length - 1].size : 0
    }

    const allocKey = entry.diskSize > 0 ? entry.diskSize : 0
    if (allocKey > 0 && (topFilesAllocated.length < topFilesLimit || allocKey > minTopAllocated)) {
      topFilesAllocated.push(entry)
      topFilesAllocated.sort((a, b) => b.diskSize - a.diskSize || b.size - a.size)
      if (topFilesAllocated.length > topFilesLimit) {
        topFilesAllocated.length = topFilesLimit
      }
      minTopAllocated =
        topFilesAllocated.length >= topFilesLimit
          ? topFilesAllocated[topFilesAllocated.length - 1].diskSize
          : 0
    }

    const catScore = entry.diskSize > 0 ? entry.diskSize : entry.size
    let bucket = categoryTopBuckets.get(entry.category)
    if (!bucket) {
      bucket = { list: [], minKey: 0 }
      categoryTopBuckets.set(entry.category, bucket)
    }
    if (bucket.list.length < DEFAULT_CATEGORY_TOP_FILES_LIMIT || catScore > bucket.minKey) {
      bucket.list.push(entry)
      bucket.list.sort((a, b) => b.diskSize - a.diskSize || b.size - a.size)
      if (bucket.list.length > DEFAULT_CATEGORY_TOP_FILES_LIMIT) {
        bucket.list.length = DEFAULT_CATEGORY_TOP_FILES_LIMIT
      }
      if (bucket.list.length >= DEFAULT_CATEGORY_TOP_FILES_LIMIT) {
        const tail = bucket.list[bucket.list.length - 1]
        bucket.minKey = tail.diskSize > 0 ? tail.diskSize : tail.size
      }
    }
  }

  const pendingDirs: MutableNode[] = [rootNode]
  let activeWorkers = 0

  await new Promise<void>((resolve) => {
    let settled = false
    const finishIfDone = () => {
      if (settled) return
      if (pendingDirs.length === 0 && activeWorkers === 0) {
        settled = true
        resolve()
      }
    }

    const pump = () => {
      if (settled) return
      if (isCancelled?.()) {
        pendingDirs.length = 0
        finishIfDone()
        return
      }
      while (activeWorkers < WALK_CONCURRENCY && pendingDirs.length > 0) {
        if (isCancelled?.()) {
          pendingDirs.length = 0
          break
        }
        const dirNode = pendingDirs.pop()!
        activeWorkers++
        void processDir(dirNode).finally(() => {
          activeWorkers--
          pump()
          finishIfDone()
        })
      }
      finishIfDone()
    }

    const processDir = async (dirNode: MutableNode): Promise<void> => {
      if (isCancelled?.()) return
      currentPath = dirNode.path
      emitProgress('scanning')

      let dirents: fs.Dirent[]
      try {
        dirents = await fs.promises.readdir(dirNode.path, { withFileTypes: true })
      } catch {
        dirNode.hasPermissionErrors = true
        skippedCount++
        return
      }

      for (const dirent of dirents) {
        if (isCancelled?.()) return
        const name = dirent.name
        const fullPath = path.join(dirNode.path, name)

        if (dirent.isSymbolicLink()) {
          // Never traverse or count symlink targets to avoid loops & double counting
          continue
        }

        const isUnknownType = !dirent.isDirectory() && !dirent.isFile() && !dirent.isSymbolicLink()
        if (dirent.isDirectory() || isUnknownType) {
          let st: fs.BigIntStats | null = null
          if (isUnknownType) {
            try {
              st = await fs.promises.lstat(fullPath, { bigint: true })
            } catch {
              dirNode.hasPermissionErrors = true
              skippedCount++
              continue
            }
            if (st.isSymbolicLink()) continue
          }
          if (dirent.isDirectory() || st?.isDirectory()) {
            if (shouldSkipDirectory(fullPath, name, rootPath, canonicalRoot, platform, winHomeNorm)) {
              skippedCount++
              continue
            }
            if (!st) {
              try {
                st = await fs.promises.lstat(fullPath, { bigint: true })
              } catch {
                dirNode.hasPermissionErrors = true
                skippedCount++
                continue
              }
            }
            if (!st.isDirectory() || st.isSymbolicLink()) continue
            // Stay on the same mounted volume on POSIX so scanning / never crosses into
            // external drives, mounted DMGs, network mounts, or virtual filesystems.
            if (trackPosixVolume && st.dev !== rootDev) {
              skippedCount++
              continue
            }
            // Deduplicate directories by (dev, ino) to guarantee firmlinks/bind mounts are never double-counted.
            if (trackPosixVolume && st.ino > 0n) {
              const dirKey = `${st.dev}:${st.ino}`
              if (seenDirs.has(dirKey)) {
                skippedCount++
                continue
              }
              seenDirs.add(dirKey)
            }
            scannedDirs++
            const childDir: MutableNode = {
              id: fullPath,
              name,
              path: fullPath,
              kind: 'dir',
              size: 0,
              diskSize: 0,
              fileCount: 0,
              dirCount: 0,
              mtimeMs: Number(st.mtimeMs),
              children: []
            }
            dirNode.children.push(childDir)
            pendingDirs.push(childDir)
            continue
          }
        }

        if (dirent.isFile() || !dirent.isDirectory()) {
          let st: fs.BigIntStats
          try {
            st = await fs.promises.lstat(fullPath, { bigint: true })
          } catch {
            dirNode.hasPermissionErrors = true
            skippedCount++
            continue
          }
          if (st.isSymbolicLink() || !st.isFile()) continue

          let size = Number(st.size)
          let diskSize = computeAllocatedBytes(st, platform)

          // Deduplicate hardlinks by exact 64-bit device+inode so shared blocks aren't double-counted
          if (st.nlink > 1n && st.ino > 0n) {
            const linkKey = `${st.dev}:${st.ino}`
            if (seenHardlinks.has(linkKey)) {
              size = 0
              diskSize = 0
            } else {
              seenHardlinks.add(linkKey)
            }
          }

          const ext = path.extname(name).toLowerCase()
          const category = classifyFileCategory(name, ext, fullPath)
          const mtimeMs = Number(st.mtimeMs)
          const fileNode: MutableNode = {
            id: fullPath,
            name,
            path: fullPath,
            kind: 'file',
            size,
            diskSize,
            fileCount: 1,
            dirCount: 0,
            mtimeMs,
            ext: ext || undefined,
            category,
            children: []
          }
          dirNode.children.push(fileNode)

          scannedFiles++
          scannedBytes += size
          scannedDiskBytes += diskSize

          const catAcc = categoryMap.get(category) ?? { bytes: 0, diskBytes: 0, count: 0 }
          catAcc.bytes += size
          catAcc.diskBytes += diskSize
          catAcc.count += 1
          categoryMap.set(category, catAcc)

          recordTopFile({
            path: fullPath,
            name,
            parentPath: dirNode.path,
            size,
            diskSize,
            mtimeMs,
            ext,
            category
          })
        }
      }
      emitProgress('scanning')
    }

    pump()
  })

  const cancelled = Boolean(isCancelled?.())
  emitProgress('finalizing', true)

  // Bottom-up roll-up of sizes & counts
  const aggregate = (node: MutableNode): void => {
    if (node.kind !== 'dir') return
    let size = 0
    let diskSize = 0
    let fileCount = 0
    let dirCount = 0
    let hasPermissionErrors = Boolean(node.hasPermissionErrors)
    for (const child of node.children) {
      if (child.kind === 'dir') {
        aggregate(child)
        dirCount += 1 + child.dirCount
      }
      size += child.size
      diskSize += child.diskSize
      fileCount += child.fileCount
      if (child.hasPermissionErrors) hasPermissionErrors = true
    }
    node.size = size
    node.diskSize = diskSize
    node.fileCount = fileCount
    node.dirCount = dirCount
    node.hasPermissionErrors = hasPermissionErrors
  }
  aggregate(rootNode)

  const { root, truncated } = pruneTreeForIpc(rootNode, maxChildrenPerDir, maxIpcNodes)

  const categories: DiskCategoryStat[] = [...categoryMap.entries()]
    .map(([category, acc]) => ({
      category,
      bytes: acc.bytes,
      diskBytes: acc.diskBytes,
      count: acc.count
    }))
    .sort((a, b) => b.diskBytes - a.diskBytes || b.bytes - a.bytes)

  const categoryTopFiles: Partial<Record<DiskFileCategory, DiskTopFile[]>> = {}
  for (const [cat, bucket] of categoryTopBuckets.entries()) {
    if (bucket.list.length > 0) {
      categoryTopFiles[cat] = bucket.list
    }
  }

  return {
    scanId: options.scanId,
    rootPath,
    root,
    topFiles,
    topFilesAllocated,
    categoryTopFiles,
    categories,
    totalFiles: rootNode.fileCount,
    totalDirs: rootNode.dirCount,
    skippedCount,
    elapsedMs: Date.now() - startedAt,
    cancelled,
    truncated
  }
}

if (!isMainThread && workerData && typeof workerData === 'object' && workerData.kind === 'disk-analyzer-scan') {
  let cancelled = false
  parentPort?.on('message', (msg: unknown) => {
    if (msg && typeof msg === 'object' && (msg as { type?: string }).type === 'cancel') {
      cancelled = true
    }
  })

  const { scanId, rootPath } = workerData as { scanId: string; rootPath: string }
  void scanDirectoryTree(
    rootPath,
    { scanId },
    (progress) => {
      parentPort?.postMessage({ type: 'progress', progress })
    },
    () => cancelled
  )
    .then((result) => {
      parentPort?.postMessage({ type: 'result', result })
    })
    .catch((err) => {
      parentPort?.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : String(err)
      })
    })
    .finally(() => parentPort?.close())
}

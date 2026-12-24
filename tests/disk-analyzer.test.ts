import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildDiskReportMarkdown,
  classifyFileCategory,
  collectDiskScopedAnalytics,
  computeSquarifiedTreemap,
  computeSunburstArcs,
  dedupeStagedPaths,
  formatBytes,
  hasSignificantSparseGap,
  isProtectedSystemPath,
  pruneDeletedPathsFromScan,
  shouldUseLightTextOnHex,
  type DiskStagedItem,
  type DiskTreeNode
} from '../src/shared/diskAnalyzer'
import { scanDirectoryTree } from '../src/main/plugins/diskAnalyzerWorker'

const { trashMock, showItemMock, openPathMock } = vi.hoisted(() => ({
  trashMock: vi.fn(async () => undefined),
  showItemMock: vi.fn(),
  openPathMock: vi.fn(async () => '')
}))

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => os.tmpdir() || `/tmp/${name}`
  },
  shell: {
    trashItem: trashMock,
    showItemInFolder: showItemMock,
    openPath: openPathMock
  }
}))

import { DiskAnalyzerService } from '../src/main/plugins/diskAnalyzerService'

const tempDirs: string[] = []

function makeTempDir(prefix = 'mv-disk-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  trashMock.mockClear()
  showItemMock.mockClear()
  openPathMock.mockClear()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Disk Analyzer Engine, Geometry, Safety & Service', () => {
  it('scans nested directories accurately, handles symlinks safely, deduplicates hardlinks, and folds tail children', async () => {
    const root = makeTempDir()
    const subA = path.join(root, 'alpha')
    const subB = path.join(root, 'beta')
    const nested = path.join(subA, 'deep')
    fs.mkdirSync(nested, { recursive: true })
    fs.mkdirSync(subB, { recursive: true })

    const bigBuf = Buffer.alloc(16 * 1024, 0x61)
    const midBuf = Buffer.alloc(6 * 1024, 0x62)
    const smallBuf = Buffer.alloc(1024, 0x63)

    const bigFile = path.join(nested, 'movie.mp4')
    fs.writeFileSync(bigFile, bigBuf)
    fs.writeFileSync(path.join(subB, 'notes.md'), midBuf)
    fs.writeFileSync(path.join(root, 'pic.png'), smallBuf)

    // Hardlink to bigFile in same subtree should NOT double-count size
    const hardlinkPath = path.join(subA, 'movie-hardlink.mp4')
    fs.linkSync(bigFile, hardlinkPath)

    // Symlink cycle pointing back to root must NOT cause infinite recursion or double counting
    const symlinkCycle = path.join(subA, 'loop-to-root')
    fs.symlinkSync(root, symlinkCycle)

    const result = await scanDirectoryTree(root, { scanId: 'test-1' })

    expect(result.cancelled).toBe(false)
    expect(result.root.size).toBe(bigBuf.length + midBuf.length + smallBuf.length)
    expect(result.totalFiles).toBe(4) // hardlink is a file entry, counted with 0 extra bytes
    expect(result.totalDirs).toBe(3) // alpha, alpha/deep, beta
    expect(result.root.children![0].name).toBe('alpha')
    expect(['movie.mp4', 'movie-hardlink.mp4']).toContain(result.topFiles[0].name)
    expect(result.topFiles[0].size).toBe(bigBuf.length)
    expect(result.topFiles[0].category).toBe('video')

    const catMap = new Map(result.categories.map((c) => [c.category, c]))
    expect(catMap.get('video')?.bytes).toBe(bigBuf.length)
    expect(catMap.get('document')?.bytes).toBe(midBuf.length)
    expect(catMap.get('image')?.bytes).toBe(smallBuf.length)

    // Test folding with small maxChildrenPerDir
    const foldedDir = makeTempDir('mv-disk-fold-')
    for (let i = 1; i <= 6; i++) {
      fs.writeFileSync(path.join(foldedDir, `f${i}.bin`), Buffer.alloc(i * 100, 1))
    }
    const foldedRes = await scanDirectoryTree(foldedDir, {
      scanId: 'test-fold',
      maxChildrenPerDir: 3
    })
    expect(foldedRes.root.size).toBe(2100)
    expect(foldedRes.root.children).toHaveLength(4) // 3 kept + 1 other-bucket
    const otherBucket = foldedRes.root.children![3]
    expect(otherBucket.kind).toBe('other-bucket')
    expect(otherBucket.size).toBe(100 + 200 + 300)
    expect(otherBucket.fileCount).toBe(3)
  })

  it('supports early scan cancellation', async () => {
    const root = makeTempDir()
    for (let i = 0; i < 20; i++) {
      const sub = path.join(root, `dir-${i}`)
      fs.mkdirSync(sub)
      fs.writeFileSync(path.join(sub, 'file.txt'), 'hello')
    }
    let checks = 0
    const res = await scanDirectoryTree(
      root,
      { scanId: 'cancel-test' },
      undefined,
      () => {
        checks++
        return checks > 2
      }
    )
    expect(res.cancelled).toBe(true)
  })

  it('enforces cross-platform protected system path guards', () => {
    const macHome = '/Users/alice'
    const winHome = 'C:\\Users\\Alice'
    const vault = '/Users/alice/Documents/MyVault'

    // Blocked macOS paths
    expect(isProtectedSystemPath('/', 'darwin', macHome).blocked).toBe(true)
    expect(isProtectedSystemPath('/System', 'darwin', macHome).blocked).toBe(true)
    expect(isProtectedSystemPath('/System/Library/CoreServices', 'darwin', macHome).blocked).toBe(true)
    expect(isProtectedSystemPath('/Applications', 'darwin', macHome).blocked).toBe(true)
    expect(isProtectedSystemPath('/Users/alice', 'darwin', macHome).blocked).toBe(true)
    expect(isProtectedSystemPath('/Users/alice/Library', 'darwin', macHome).blocked).toBe(true)
    expect(isProtectedSystemPath('/Volumes/Macintosh HD', 'darwin', macHome).blocked).toBe(true)
    expect(isProtectedSystemPath(vault, 'darwin', macHome, vault).blocked).toBe(true)
    expect(isProtectedSystemPath('/Users/alice/Documents', 'darwin', macHome, vault).blocked).toBe(true)

    // Allowed macOS user subpaths
    expect(isProtectedSystemPath('/Users/alice/Downloads/installer.dmg', 'darwin', macHome, vault).blocked).toBe(false)
    expect(isProtectedSystemPath('/Users/alice/Library/Caches/test-app', 'darwin', macHome, vault).blocked).toBe(false)
    expect(isProtectedSystemPath('/Applications/Sample.app', 'darwin', macHome, vault).blocked).toBe(false)

    // Blocked Windows paths
    expect(isProtectedSystemPath('C:\\', 'win32', winHome).blocked).toBe(true)
    expect(isProtectedSystemPath('C:\\Windows', 'win32', winHome).blocked).toBe(true)
    expect(isProtectedSystemPath('c:\\windows\\system32', 'win32', winHome).blocked).toBe(true)
    expect(isProtectedSystemPath('C:\\Program Files', 'win32', winHome).blocked).toBe(true)
    expect(isProtectedSystemPath('C:\\Users\\Alice', 'win32', winHome).blocked).toBe(true)
    expect(isProtectedSystemPath('C:\\Users\\Alice\\AppData', 'win32', winHome).blocked).toBe(true)

    // Allowed Windows user subpaths
    expect(isProtectedSystemPath('C:\\Users\\Alice\\Downloads\\big.zip', 'win32', winHome).blocked).toBe(false)
    expect(isProtectedSystemPath('D:\\Projects\\temp\\dist', 'win32', winHome).blocked).toBe(false)

    // Blocked Linux paths
    expect(isProtectedSystemPath('/etc', 'linux', '/home/bob').blocked).toBe(true)
    expect(isProtectedSystemPath('/proc/1', 'linux', '/home/bob').blocked).toBe(true)
    expect(isProtectedSystemPath('/home/bob/Downloads/archive.tar.gz', 'linux', '/home/bob').blocked).toBe(false)
  })

  it.skipIf(process.platform === 'win32')('keeps distinct POSIX filenames intact when scanning and deleting selections', async () => {
    const root = makeTempDir()
    const plain = path.join(root, 'report')
    const withSpace = path.join(root, 'report ')
    fs.writeFileSync(plain, 'keep')
    fs.writeFileSync(withSpace, 'remove')
    const svc = new DiskAnalyzerService()
    const scan = await svc.startScan(root, () => {})
    const items = scan.root.children!.map((child) => ({
      path: child.path, name: child.name, kind: 'file' as const, size: child.size, diskSize: child.diskSize
    }))
    expect(dedupeStagedPaths(items)).toHaveLength(2)
    const result = await svc.deleteTargets([withSpace], 'permanent')
    expect(result.results[0]).toMatchObject({ path: withSpace, ok: true })
    expect(fs.existsSync(withSpace)).toBe(false)
    expect(fs.readFileSync(plain, 'utf8')).toBe('keep')
  })

  it('protects vault storage while allowing cleanup of ordinary co-located files', async () => {
    const root = makeTempDir()
    const vault = path.join(root, 'active')
    const assets = path.join(vault, 'assets')
    const asset = path.join(assets, 'sample.png')
    fs.mkdirSync(assets, { recursive: true })
    fs.writeFileSync(asset, 'keep')
    const svc = new DiskAnalyzerService()
    await expect(svc.deleteTargets([asset], 'trash', vault)).rejects.toThrow('受保护')
    if (process.platform !== 'win32') {
      const alias = path.join(root, 'linked')
      fs.symlinkSync(assets, alias, 'dir')
      await expect(svc.deleteTargets([path.join(alias, 'sample.png')], 'trash', vault)).rejects.toThrow('受保护')
    }
    expect(trashMock).not.toHaveBeenCalled()
    expect(fs.readFileSync(asset, 'utf8')).toBe('keep')
    const sibling = path.join(vault, 'assets-copy')
    fs.writeFileSync(sibling, 'copy')
    expect((await svc.deleteTargets([sibling], 'trash', vault)).succeededCount).toBe(1)
  })

  it('deduplicates staged ancestor and descendant paths cleanly', () => {
    const items: DiskStagedItem[] = [
      { path: '/tmp/work/project/node_modules/pkg', name: 'pkg', kind: 'dir', size: 100, diskSize: 4096 },
      { path: '/tmp/work/project/node_modules', name: 'node_modules', kind: 'dir', size: 500, diskSize: 8192 },
      { path: '/tmp/work/project/node_modules/', name: 'node_modules', kind: 'dir', size: 500, diskSize: 8192 },
      { path: '/tmp/work/other.zip', name: 'other.zip', kind: 'file', size: 200, diskSize: 4096 }
    ]
    const deduped = dedupeStagedPaths(items)
    expect(deduped).toHaveLength(2)
    expect(deduped.map((i) => i.path)).toEqual([
      '/tmp/work/project/node_modules',
      '/tmp/work/other.zip'
    ])
  })

  it('prunes deleted paths from scan snapshot and recalculates tree, topFiles, and categories', async () => {
    const root = makeTempDir()
    const sub = path.join(root, 'cache-dir')
    fs.mkdirSync(sub)
    fs.writeFileSync(path.join(sub, 'bundle.zip'), Buffer.alloc(4096, 1))
    fs.writeFileSync(path.join(root, 'keep.pdf'), Buffer.alloc(2048, 2))

    const scan = await scanDirectoryTree(root, { scanId: 'prune-test' })
    expect(scan.root.size).toBe(6144)
    expect(scan.totalFiles).toBe(2)

    const pruned = pruneDeletedPathsFromScan(scan, new Set([sub]))
    expect(pruned.root.size).toBe(2048)
    expect(pruned.totalFiles).toBe(1)
    expect(pruned.totalDirs).toBe(0)
    expect(pruned.topFiles.map((f) => f.name)).toEqual(['keep.pdf'])
    expect(pruned.categories.some((c) => c.category === 'archive')).toBe(false)
    expect(pruned.categories.find((c) => c.category === 'document')?.bytes).toBe(2048)
  })

  it('computes non-overlapping Sunburst arcs and Squarified Treemap tiles conserving area and bounds', async () => {
    const root = makeTempDir()
    for (let i = 1; i <= 8; i++) {
      fs.writeFileSync(path.join(root, `item-${i}.bin`), Buffer.alloc(i * 512, i))
    }
    const sub = path.join(root, 'folder')
    fs.mkdirSync(sub)
    fs.writeFileSync(path.join(sub, 'inner.mp4'), Buffer.alloc(8192, 9))

    const scan = await scanDirectoryTree(root, { scanId: 'viz-test' })

    const arcs = computeSunburstArcs(scan.root, 'logical', { minAngleRad: 0.05 })
    expect(arcs.length).toBeGreaterThan(0)
    const depth0Span = arcs
      .filter((a) => a.depth === 0)
      .reduce((sum, a) => sum + (a.endAngle - a.startAngle), 0)
    expect(depth0Span).toBeCloseTo(Math.PI * 2, 4)

    const width = 800
    const height = 500
    const tiles = computeSquarifiedTreemap(scan.root.children ?? [], 'logical', width, height)
    expect(tiles.length).toBeGreaterThan(0)
    let areaSum = 0
    for (const tile of tiles) {
      expect(tile.w).toBeGreaterThan(0)
      expect(tile.h).toBeGreaterThan(0)
      expect(tile.x).toBeGreaterThanOrEqual(-0.01)
      expect(tile.y).toBeGreaterThanOrEqual(-0.01)
      expect(tile.x + tile.w).toBeLessThanOrEqual(width + 0.05)
      expect(tile.y + tile.h).toBeLessThanOrEqual(height + 0.05)
      areaSum += tile.w * tile.h
    }
    expect(areaSum).toBeCloseTo(width * height, 0)
  })

  it('formats bytes, classifies file categories, and builds Markdown report', async () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1536)).toBe('1.50 KB')
    expect(formatBytes(1024 * 1024 * 25)).toBe('25.0 MB')
    expect(classifyFileCategory('app.log', '.log', '/tmp/app.log')).toBe('cache')
    expect(classifyFileCategory('index.ts', '.ts', '/proj/node_modules/pkg/index.ts')).toBe('cache')
    expect(classifyFileCategory('index.ts', '.ts', '/proj/src/index.ts')).toBe('code')
    expect(classifyFileCategory('clip.mov', '.mov')).toBe('video')

    const root = makeTempDir()
    fs.writeFileSync(path.join(root, 'report.pdf'), Buffer.alloc(2048, 1))
    const scan = await scanDirectoryTree(root, { scanId: 'md-test' })
    const md = buildDiskReportMarkdown(scan, scan.root, 'logical', 1024)
    expect(md).toContain('# 磁盘空间分析报告')
    expect(md).toContain('report.pdf')
    expect(md).toContain('1.00 KB')
  })

  it('DiskAnalyzerService permanently deletes temp targets and hard-blocks protected paths', async () => {
    const svc = new DiskAnalyzerService()
    const root = makeTempDir()
    const victimFile = path.join(root, 'old.tmp')
    const victimDir = path.join(root, 'old-dir')
    fs.mkdirSync(victimDir)
    fs.writeFileSync(victimFile, Buffer.alloc(1024, 1))
    fs.writeFileSync(path.join(victimDir, 'nested.bin'), Buffer.alloc(2048, 2))

    // Protected path rejection
    await expect(svc.deleteTargets(['/'], 'permanent')).rejects.toThrow()
    await expect(svc.deleteTargets([os.homedir()], 'trash')).rejects.toThrow()
    await expect(svc.deleteTargets([root], 'permanent', root)).rejects.toThrow()

    // Permanent deletion in temp directory (even if activeVaultPath no longer exists on disk)
    const missingVault = path.join(root, 'moved-or-missing-vault')
    const res = await svc.deleteTargets([victimFile, victimDir], 'permanent', missingVault)
    expect(res.succeededCount).toBe(2)
    expect(res.failedCount).toBe(0)
    expect(res.totalFreedBytes).toBe(3072)
    expect(fs.existsSync(victimFile)).toBe(false)
    expect(fs.existsSync(victimDir)).toBe(false)
  })

  it('populates per-category top files and scopes analytics to drilled-down subdirectories', async () => {
    const root = makeTempDir()
    const mediaDir = path.join(root, 'media')
    const docsDir = path.join(root, 'docs')
    fs.mkdirSync(mediaDir, { recursive: true })
    fs.mkdirSync(docsDir, { recursive: true })

    // 4 huge binary files fill topFilesLimit=3 completely
    for (let i = 1; i <= 4; i++) {
      fs.writeFileSync(path.join(root, `blob-${i}.bin`), Buffer.alloc(16 * 1024 + i * 512, i))
    }
    // Smaller image and document files would be crowded out of global topFiles
    fs.writeFileSync(path.join(mediaDir, 'photo.png'), Buffer.alloc(4096, 1))
    fs.writeFileSync(path.join(docsDir, 'spec.pdf'), Buffer.alloc(2048, 2))

    const scan = await scanDirectoryTree(root, { scanId: 'cat-top', topFilesLimit: 3 })
    expect(scan.topFiles).toHaveLength(3)
    expect(scan.topFiles.every((f) => f.category === 'other')).toBe(true)

    // Root scope still exposes photo.png and spec.pdf via categoryTopFiles
    const rootScoped = collectDiskScopedAnalytics(scan, scan.root, 'allocated')
    expect(rootScoped.isRootScope).toBe(true)
    expect(rootScoped.categoryTopFiles.image?.map((f) => f.name)).toEqual(['photo.png'])
    expect(rootScoped.categoryTopFiles.document?.map((f) => f.name)).toEqual(['spec.pdf'])

    // Subdirectory scope filters categories & files strictly to docsDir
    const docsNode = scan.root.children!.find((c) => c.name === 'docs')!
    const subScoped = collectDiskScopedAnalytics(scan, docsNode, 'allocated')
    expect(subScoped.isRootScope).toBe(false)
    expect(subScoped.categories.map((c) => c.category)).toEqual(['document'])
    expect(subScoped.topFiles.map((f) => f.name)).toEqual(['spec.pdf'])
  })

  it.skipIf(process.platform === 'win32')(
    'separates sparse logical size from allocated disk usage and ranks topFilesAllocated accurately',
    async () => {
      const root = makeTempDir()
      const sparsePath = path.join(root, 'Docker.raw')
      const realPath = path.join(root, 'real-video.mp4')
      // 128 MiB sparse file with 0 allocated blocks on APFS/POSIX
      fs.writeFileSync(sparsePath, Buffer.alloc(0))
      fs.truncateSync(sparsePath, 128 * 1024 * 1024)
      fs.writeFileSync(realPath, Buffer.alloc(32 * 1024, 0x7a))

      const scan = await scanDirectoryTree(root, { scanId: 'sparse-test' })
      expect(scan.root.size).toBeGreaterThanOrEqual(128 * 1024 * 1024)
      expect(scan.root.diskSize).toBeLessThan(1024 * 1024)
      expect(hasSignificantSparseGap(scan.root.size, scan.root.diskSize)).toBe(true)

      // Logical top file is Docker.raw; allocated top file is real-video.mp4
      expect(scan.topFiles[0].name).toBe('Docker.raw')
      expect(scan.topFilesAllocated?.[0].name).toBe('real-video.mp4')
    }
  )

  it('deducts root size, bucket, and categories when pruning a deleted file inside a folded bucket or truncated dir', async () => {
    const root = makeTempDir()
    const sub = path.join(root, 'deep')
    fs.mkdirSync(sub)
    const big = path.join(root, 'a-big.bin')
    const folded = path.join(root, 'b-small.png')
    const nested = path.join(sub, 'c-nested.pdf')
    fs.writeFileSync(big, Buffer.alloc(16 * 1024, 1))
    fs.writeFileSync(folded, Buffer.alloc(4 * 1024, 2))
    fs.writeFileSync(nested, Buffer.alloc(2 * 1024, 3))

    // Force small budget so `folded` lands in other-bucket and `sub` is truncated
    const scan = await scanDirectoryTree(root, {
      scanId: 'folded-prune',
      maxChildrenPerDir: 1,
      maxIpcNodes: 3
    })
    const initialSize = scan.root.size
    const initialFiles = scan.totalFiles
    expect(scan.root.children?.some((c) => c.kind === 'other-bucket')).toBe(true)

    const pruned = pruneDeletedPathsFromScan(scan, new Set([folded]))
    expect(pruned.root.size).toBe(initialSize - 4 * 1024)
    expect(pruned.totalFiles).toBe(initialFiles - 1)
    expect(pruned.categories.some((c) => c.category === 'image')).toBe(false)
    expect(pruned.categoryTopFiles?.image).toBeUndefined()
  })

  it('sorts Sunburst arcs by active metric and picks WCAG-readable Treemap tile text colors', () => {
    const syntheticRoot: DiskTreeNode = {
      id: '/root',
      name: 'root',
      path: '/root',
      kind: 'dir',
      size: 1100,
      diskSize: 600,
      fileCount: 2,
      dirCount: 0,
      mtimeMs: 0,
      children: [
        {
          id: '/root/sparse.raw',
          name: 'sparse.raw',
          path: '/root/sparse.raw',
          kind: 'file',
          size: 1000,
          diskSize: 100,
          fileCount: 1,
          dirCount: 0,
          mtimeMs: 0
        },
        {
          id: '/root/solid.mp4',
          name: 'solid.mp4',
          path: '/root/solid.mp4',
          kind: 'file',
          size: 100,
          diskSize: 500,
          fileCount: 1,
          dirCount: 0,
          mtimeMs: 0
        }
      ]
    }

    const allocArcs = computeSunburstArcs(syntheticRoot, 'allocated')
    expect(allocArcs[0].name).toBe('solid.mp4')
    const logicalArcs = computeSunburstArcs(syntheticRoot, 'logical')
    expect(logicalArcs[0].name).toBe('sparse.raw')

    expect(shouldUseLightTextOnHex('#3f3f46')).toBe(true)
    expect(shouldUseLightTextOnHex('#cbd5e1')).toBe(false)
    expect(shouldUseLightTextOnHex('#fbbf24')).toBe(false)
    expect(shouldUseLightTextOnHex('#2563eb')).toBe(true)
  })

  it('supports clientScanId, skips Windows legacy junctions/system dirs, and resets full workspace history on every scan', async () => {
    const root = makeTempDir()
    fs.mkdirSync(path.join(root, '$Recycle.Bin'), { recursive: true })
    fs.writeFileSync(path.join(root, '$Recycle.Bin', 'trashed.bin'), Buffer.alloc(1024, 1))
    fs.mkdirSync(path.join(root, 'Documents and Settings'), { recursive: true })
    fs.writeFileSync(path.join(root, 'Documents and Settings', 'dup.bin'), Buffer.alloc(2048, 2))
    fs.writeFileSync(path.join(root, 'keep.txt'), 'hello')

    const winScan = await scanDirectoryTree(root, { scanId: 'win-skip', platform: 'win32' })
    expect(winScan.root.children?.map((c) => c.name)).toEqual(['keep.txt'])
    expect(winScan.skippedCount).toBeGreaterThanOrEqual(2)

    const svc = new DiskAnalyzerService()
    const echoed = await svc.startScan(root, () => {}, 99, 'client-scan-42')
    expect(echoed.scanId).toBe('client-scan-42')

    const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
    const uiSrc = read('src/renderer/src/components/workbench/DiskAnalyzerTool.tsx')
    const overviewSrc = read('src/renderer/src/components/workbench/disk/DiskHomeOverview.tsx')
    const serviceSrc = read('src/main/plugins/diskAnalyzerService.ts')

    // Every scan must start fresh and clear previous workspace/navigation/basket/filter state
    expect(uiSrc).not.toContain('if (!isSameRoot)')
    expect(uiSrc).toContain('activeScanIdRef.current')
    expect(uiSrc).toContain('if (!activeScanIdRef.current || next.scanId !== activeScanIdRef.current) return')
    expect(uiSrc).toContain('setStagedItems([])')
    expect(uiSrc).toContain("setSearchQuery('')")
    expect(uiSrc).toContain("setTypeFilter('all')")
    expect(uiSrc).toContain('setScanResult(null)')
    expect(uiSrc).toContain('setNavHistory([])')
    expect(uiSrc).toContain('setRemovedSize({ size: 0, diskSize: 0 })')
    expect(uiSrc).toContain('normalizeDiskComparePath')
    expect(uiSrc).toContain("navigator.platform")
    expect(overviewSrc).toContain("isMac ? '废纸篓' : '回收站'")
    expect(serviceSrc).toContain('normalizeRevealPath(normalized)')
    expect(serviceSrc).toContain("child.on('error', () => undefined)")
    expect(serviceSrc).toContain('if (entry.cancelled) return')
  })
})

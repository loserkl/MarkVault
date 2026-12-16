import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildDiskReportMarkdown,
  classifyFileCategory,
  computeSquarifiedTreemap,
  computeSunburstArcs,
  dedupeStagedPaths,
  formatBytes,
  isProtectedSystemPath,
  pruneDeletedPathsFromScan,
  type DiskStagedItem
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

    // Permanent deletion in temp directory
    const res = await svc.deleteTargets([victimFile, victimDir], 'permanent')
    expect(res.succeededCount).toBe(2)
    expect(res.failedCount).toBe(0)
    expect(res.totalFreedBytes).toBe(3072)
    expect(fs.existsSync(victimFile)).toBe(false)
    expect(fs.existsSync(victimDir)).toBe(false)
  })
})

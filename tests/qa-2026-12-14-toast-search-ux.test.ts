import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  classifySearchEntryCategory,
  getSearchPreviewKind,
  matchesSearchCategory,
  parseAdvancedSearchTokens,
  resolveSearchEntryToolHandoff
} from '../src/shared/folderSearchActions'
import { clearFolderSearchCache, searchPaths } from '../src/main/plugins/folderSearchService'
import { extractSummaryAndWordCount } from '../src/main/core/pathUtils'
import { resolveToastDurationMs, shouldSuppressToast } from '../src/renderer/src/ui/toastPolicy'

const ROOT = path.resolve(__dirname, '..')
const tempDirs: string[] = []

afterEach(() => {
  clearFolderSearchCache()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

describe('2026-12-14 QA · Toast noise reduction & tiered duration', () => {
  it('assigns crisp tiered durations by severity and compact mode', () => {
    expect(resolveToastDurationMs({ kind: 'success' }, false)).toBe(1600)
    expect(resolveToastDurationMs({ kind: 'success' }, true)).toBe(1400)
    expect(resolveToastDurationMs({ kind: 'info' }, false)).toBe(2200)
    expect(resolveToastDurationMs({ kind: 'info' }, true)).toBe(1800)
    expect(resolveToastDurationMs({ kind: 'warning' }, false)).toBe(3200)
    expect(resolveToastDurationMs({ kind: 'error' }, false)).toBe(4500)
    expect(resolveToastDurationMs({ kind: 'info', action: { label: '撤销', onClick: () => {} } }, false)).toBe(5000)
    expect(resolveToastDurationMs({ kind: 'success', durationMs: 2800 }, true)).toBe(2800)
  })

  it('suppresses ordinary success/info toasts in quiet mode while preserving actions, warnings, and errors', () => {
    expect(shouldSuppressToast({ kind: 'success' }, 'standard')).toBe(false)
    expect(shouldSuppressToast({ kind: 'success' }, 'quiet')).toBe(true)
    expect(shouldSuppressToast({ kind: 'info' }, 'quiet')).toBe(true)
    expect(shouldSuppressToast({ kind: 'warning' }, 'quiet')).toBe(false)
    expect(shouldSuppressToast({ kind: 'error' }, 'quiet')).toBe(false)
    expect(
      shouldSuppressToast({ kind: 'info', action: { label: '撤销', onClick: () => {} } }, 'quiet')
    ).toBe(false)
  })
})

describe('2026-12-14 QA · File Search advanced features', () => {
  it('parses ext:, *.ext, -exclude, and type: operators cleanly', () => {
    const parsed = parseAdvancedSearchTokens('order *.sql ext:md,txt -node_modules -dist type:file')
    expect(parsed.text).toBe('order')
    expect(parsed.extensions).toEqual(['sql', 'md', 'txt'])
    expect(parsed.excludes).toEqual(['node_modules', 'dist'])
    expect(parsed.kindFilter).toBe('file')
    expect(parsed.highlightTerms).toEqual(['order'])
  })

  it('classifies categories, expanded preview types, and smart tool handoffs', () => {
    expect(classifySearchEntryCategory({ path: '/a/app.ts', kind: 'file' })).toBe('code')
    expect(classifySearchEntryCategory({ path: '/a/orders.sql', kind: 'file' })).toBe('data')
    expect(classifySearchEntryCategory({ path: '/a/spec.md', kind: 'file' })).toBe('doc')
    expect(classifySearchEntryCategory({ path: '/a/logo.webp', kind: 'file' })).toBe('image')
    expect(matchesSearchCategory({ path: '/a/app.ts', kind: 'file' }, 'code')).toBe(true)
    expect(matchesSearchCategory({ path: '/a/app.ts', kind: 'file' }, 'image')).toBe(false)

    expect(getSearchPreviewKind({ path: '/a/query.sql', kind: 'file' })).toBe('text')
    expect(getSearchPreviewKind({ path: '/a/config.json', kind: 'file' })).toBe('text')
    expect(getSearchPreviewKind({ path: '/a/Makefile', kind: 'file' })).toBe('text')
    expect(getSearchPreviewKind({ path: '/a/icon.svg', kind: 'file' })).toBe('image')
    expect(getSearchPreviewKind({ path: '/a/banner.webp', kind: 'file' })).toBe('image')

    expect(resolveSearchEntryToolHandoff({ path: '/a/data.json', kind: 'file' })?.pluginId).toBe('builtin.json-workbench')
    expect(resolveSearchEntryToolHandoff({ path: '/a/mig.sql', kind: 'file' })?.pluginId).toBe('builtin.sql-workbench')
    expect(resolveSearchEntryToolHandoff({ path: '/a/app.log', kind: 'file' })?.pluginId).toBe('builtin.log-analyzer')
    expect(resolveSearchEntryToolHandoff({ path: '/a/doc.docx', kind: 'file' })).toBeNull()
  })

  it('supports extension/exclude syntax, metadata, sorting, categories, and scoped content grep', async () => {
    const dir = makeTempDir('mv-fs-upgrade-')
    const srcDir = path.join(dir, 'src')
    const skipDir = path.join(dir, 'archive')
    fs.mkdirSync(srcDir, { recursive: true })
    fs.mkdirSync(skipDir, { recursive: true })

    const smallSql = path.join(srcDir, 'alpha.sql')
    const bigSql = path.join(srcDir, 'zeta.sql')
    const archivedSql = path.join(skipDir, 'old.sql')
    const codeTs = path.join(srcDir, 'service.ts')
    const binFile = path.join(srcDir, 'raw.dat')

    fs.writeFileSync(smallSql, 'SELECT * FROM orders WHERE code = 1;\n', 'utf8')
    fs.writeFileSync(bigSql, `${'SELECT 1;\n'.repeat(60)}-- FIND_ME_TARGET_TOKEN order_sync\n`, 'utf8')
    fs.writeFileSync(archivedSql, '-- FIND_ME_TARGET_TOKEN archived\n', 'utf8')
    fs.writeFileSync(codeTs, 'export const FIND_ME_TARGET_TOKEN = "hello";\n', 'utf8')
    fs.writeFileSync(binFile, Buffer.from([0x00, 0x01, 0x02, 0x46, 0x49, 0x4e, 0x44]))

    const ac = new AbortController()

    // 1. Pure extension filter + exclusion + sort by size descending
    const sqlBySize = await searchPaths('*.sql -archive', dir, ac.signal, { sortBy: 'size' })
    expect(sqlBySize.items.map((i) => i.name)).toEqual(['zeta.sql', 'alpha.sql'])
    expect(sqlBySize.items[0].sizeBytes).toBeGreaterThan(sqlBySize.items[1].sizeBytes!)
    expect(typeof sqlBySize.items[0].mtimeMs).toBe('number')

    // 2. Category filter (code only)
    const codeOnly = await searchPaths('service', dir, ac.signal, { category: 'code' })
    expect(codeOnly.items.map((i) => i.name)).toEqual(['service.ts'])

    // 3. Content grep mode with exclusion (finds exact line number & skips binary + excluded dir)
    const contentHits = await searchPaths('FIND_ME_TARGET_TOKEN -archive', dir, ac.signal, {
      mode: 'content',
      sortBy: 'name'
    })
    expect(contentHits.mode).toBe('content')
    expect(contentHits.items.map((i) => i.name)).toEqual(['service.ts', 'zeta.sql'])
    const tsHit = contentHits.items.find((i) => i.name === 'service.ts')!
    const sqlHit = contentHits.items.find((i) => i.name === 'zeta.sql')!
    expect(tsHit.matchLine).toBe(1)
    expect(tsHit.matchSnippet).toContain('FIND_ME_TARGET_TOKEN')
    expect(sqlHit.matchLine).toBe(61)
    expect(sqlHit.matchSnippet).toContain('order_sync')
  })
})

describe('2026-12-14 QA · Real-machine bug regressions', () => {
  it('guards WebToolView against undefined webContents after destroy', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/main/plugins/webToolView.ts'), 'utf8')
    expect(src).toContain('private hasLiveWebContents(): boolean')
    expect(src).toContain('if (this.hasLiveWebContents()')
  })

  it('strips indented leading markdown heading hashes from note summaries', () => {
    const { summary } = extractSummaryAndWordCount('  # 旧其他出库单(勿发)\n正文内容')
    expect(summary.startsWith('#')).toBe(false)
    expect(summary).toContain('旧其他出库单')
  })
})

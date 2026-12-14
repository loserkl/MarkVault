import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { matchesSearchCategory } from '../src/shared/folderSearchActions'
import {
  compareSearchCandidates,
  parseSearchQuery,
  queryCompactIndex,
  type CompactScopeIndex,
  type ParsedQuery
} from '../src/main/plugins/folderSearchService'

const MAX_INDEX_PATHS = 280

function foldPathRef(value: string): string {
  const portable = process.platform === 'win32' ? value.replaceAll('\\', '/') : value
  return portable.normalize('NFC').toLowerCase()
}

function stripExtRef(foldedName: string): string {
  const dot = foldedName.lastIndexOf('.')
  return dot > 0 ? foldedName.slice(0, dot) : foldedName
}

function materializePathRef(index: CompactScopeIndex, entryIdx: number): string {
  const parts: string[] = []
  let cur = entryIdx
  while (cur >= 0) {
    const parent = index.parents[cur]
    if (parent < 0) {
      const root = index.names[cur]
      if (parts.length === 0) return root
      parts.reverse()
      return root === '/' || root.endsWith(path.sep)
        ? root + parts.join(path.sep)
        : root + path.sep + parts.join(path.sep)
    }
    parts.push(index.names[cur])
    cur = parent
  }
  return ''
}

/** Exact legacy full-materialization + full-sort oracle retained from 9f94d23 for equivalence verification. */
function legacyQueryCompactIndexOracle(index: CompactScopeIndex, parsed: ParsedQuery) {
  const candidates: Array<{ path: string; name: string; kind: 'file' | 'folder'; rank: number; depth: number; orderIndex: number }> = []
  const { names, foldedNames, kinds, depths } = index
  const total = names.length
  const singleNameOnly = !parsed.hasFilterOnly && !parsed.matchPath && parsed.tokens.length <= 1
  const longestToken = parsed.tokens.reduce((a, b) => (b.length > a.length ? b : a), parsed.folded)

  const scoreRef = (candidatePath: string, fn: string, kind: 'file' | 'folder') => {
    if (parsed.kindFilter && kind !== parsed.kindFilter) return -1
    if (parsed.extensions.length > 0) {
      if (kind === 'folder') return -1
      if (!parsed.extensions.some((ext) => fn.endsWith(`.${ext}`))) return -1
    }
    if (parsed.category !== 'all' && !matchesSearchCategory({ path: candidatePath, kind }, parsed.category)) return -1
    if (parsed.excludes.length > 0) {
      const foldedFull = foldPathRef(candidatePath)
      if (parsed.excludes.some((ex) => foldedFull.includes(ex))) return -1
    }
    if (parsed.hasFilterOnly) return 2
    if (!parsed.matchPath && parsed.tokens.length <= 1) {
      if (fn === parsed.folded) return 0
      if (stripExtRef(fn) === parsed.folded) return 0.5
      if (fn.startsWith(parsed.folded)) return 1
      if (fn.includes(parsed.folded)) return 2
      return -1
    }
    if (parsed.matchPath) {
      const foldedFull = foldPathRef(candidatePath)
      if (foldedFull.includes(parsed.folded)) {
        if (fn === parsed.leafToken) return 0
        if (stripExtRef(fn) === parsed.leafToken) return 0.5
        if (fn.startsWith(parsed.leafToken)) return 1
        return 2
      }
      if (parsed.tokens.length > 1 && parsed.tokens.every((t) => foldedFull.includes(t))) return 4
      return -1
    }
    if (fn === parsed.folded) return 0
    if (stripExtRef(fn) === parsed.folded) return 0.5
    if (fn.startsWith(parsed.folded)) return 1
    if (fn.includes(parsed.folded)) return 2
    if (parsed.tokens.every((t) => fn.includes(t))) return 3
    const foldedFull = foldPathRef(candidatePath)
    if (parsed.tokens.every((t) => foldedFull.includes(t))) return 4
    return -1
  }

  for (let i = 0; i < total; i++) {
    if (index.parents[i] < 0) continue
    const kind: 'file' | 'folder' = kinds[i] === 1 ? 'folder' : 'file'
    if (parsed.kindFilter && kind !== parsed.kindFilter) continue
    const fn = foldedNames[i]
    if (parsed.extensions.length > 0) {
      if (kind === 'folder') continue
      if (!parsed.extensions.some((ext) => fn.endsWith(`.${ext}`))) continue
    }
    if (parsed.category !== 'all' && !matchesSearchCategory({ path: names[i], kind }, parsed.category)) continue

    if (parsed.hasFilterOnly) {
      const fullPath = materializePathRef(index, i)
      if (parsed.excludes.length > 0 && parsed.excludes.some((ex) => foldPathRef(fullPath).includes(ex))) continue
      candidates.push({ path: fullPath, name: names[i], kind, rank: 2, depth: depths[i], orderIndex: i })
      continue
    }
    if (singleNameOnly) {
      if (!fn.includes(parsed.folded)) continue
      const fullPath = materializePathRef(index, i)
      if (parsed.excludes.length > 0 && parsed.excludes.some((ex) => foldPathRef(fullPath).includes(ex))) continue
      const rank = fn === parsed.folded ? 0 : stripExtRef(fn) === parsed.folded ? 0.5 : fn.startsWith(parsed.folded) ? 1 : 2
      candidates.push({ path: fullPath, name: names[i], kind, rank, depth: depths[i], orderIndex: i })
      continue
    }
    if (parsed.matchPath) {
      if (parsed.leafToken && !fn.includes(parsed.leafToken)) continue
      const fullPath = materializePathRef(index, i)
      const rank = scoreRef(fullPath, fn, kind)
      if (rank < 0) continue
      candidates.push({ path: fullPath, name: names[i], kind, rank, depth: depths[i], orderIndex: i })
      continue
    }
    const matchesInName = parsed.tokens.every((t) => fn.includes(t))
    if (matchesInName) {
      const fullPath = materializePathRef(index, i)
      if (parsed.excludes.length > 0 && parsed.excludes.some((ex) => foldPathRef(fullPath).includes(ex))) continue
      const rank = fn === parsed.folded ? 0 : fn.startsWith(parsed.folded) ? 1 : fn.includes(parsed.folded) ? 2 : 3
      candidates.push({ path: fullPath, name: names[i], kind, rank, depth: depths[i], orderIndex: i })
    } else if (fn.includes(longestToken) || parsed.tokens.some((t) => fn.includes(t))) {
      const fullPath = materializePathRef(index, i)
      const rank = scoreRef(fullPath, fn, kind)
      if (rank < 0) continue
      candidates.push({ path: fullPath, name: names[i], kind, rank, depth: depths[i], orderIndex: i })
    }
  }

  candidates.sort(compareSearchCandidates)
  return {
    paths: candidates.slice(0, MAX_INDEX_PATHS).map(({ orderIndex: _o, ...rest }) => rest),
    limited: !index.complete || candidates.length > MAX_INDEX_PATHS
  }
}

function buildSyntheticReportIndex(count: number, complete = true): CompactScopeIndex {
  const names = new Array<string>(count + 1)
  const foldedNames = new Array<string>(count + 1)
  const parents = new Int32Array(count + 1)
  const kinds = new Uint8Array(count + 1)
  const depths = new Uint8Array(count + 1)
  names[0] = '/mock'
  foldedNames[0] = '/mock'
  parents[0] = -1
  kinds[0] = 1
  depths[0] = 0
  for (let i = 1; i <= count; i++) {
    const seq = (i * 7919) % count
    const name = `report-${String(seq).padStart(6, '0')}.md`
    names[i] = name
    foldedNames[i] = name
    parents[i] = 0
    kinds[i] = 0
    depths[i] = 1
  }
  return { scopeKey: '/mock', roots: ['/mock'], names, foldedNames, parents, kinds, depths, complete, builtAt: Date.now() }
}

function buildRichTreeIndex(): CompactScopeIndex {
  const names: string[] = []
  const foldedNames: string[] = []
  const parentList: number[] = []
  const kindList: number[] = []
  const depthList: number[] = []

  const add = (name: string, parent: number, kind: 0 | 1, depth: number) => {
    const idx = names.length
    names.push(name)
    foldedNames.push(foldPathRef(name))
    parentList.push(parent)
    kindList.push(kind)
    depthList.push(depth)
    return idx
  }

  const root = add('/workspace', -1, 1, 0)
  const dirNames = ['zeta', 'alpha', 'archive', 'beta', '华东', 'dist']
  const dirs = dirNames.map((d) => add(d, root, 1, 1))
  const nestedDirs = dirs.map((d, idx) => add(`sub-${idx}`, d, 1, 2))

  // Add exact name collisions across different directories & depths + mixed extensions & cases
  const baseFiles = [
    'report',
    'report.md',
    'REPORT.MD',
    'report-draft.md',
    'my-report.sql',
    '订单.xlsx',
    'report-2026-final.ts',
    'alpha report notes.md',
    'summary.txt'
  ]
  for (let round = 0; round < 60; round++) {
    const d = dirs[round % dirs.length]
    const nd = nestedDirs[round % nestedDirs.length]
    add(`订单.xlsx`, d, 0, 2)
    add(`report-${String((round * 37) % 500).padStart(4, '0')}.md`, d, 0, 2)
    add(`report-${String((round * 53) % 500).padStart(4, '0')}.sql`, nd, 0, 3)
    add(baseFiles[round % baseFiles.length], round % 2 === 0 ? d : nd, 0, round % 2 === 0 ? 2 : 3)
  }

  return {
    scopeKey: '/workspace',
    roots: ['/workspace'],
    names,
    foldedNames,
    parents: Int32Array.from(parentList),
    kinds: Uint8Array.from(kindList),
    depths: Uint8Array.from(depthList),
    complete: true,
    builtAt: Date.now()
  }
}

describe('Batch 1C: Bounded top-280 max-heap equivalence against legacy full-sort', () => {
  it.each([0, 1, 60, 61, 279, 280, 281, 1_500])(
    'matches legacy full-sort output item-for-item and limited flag at N=%i matches',
    (count) => {
      const idx = buildSyntheticReportIndex(count, true)
      const parsed = parseSearchQuery('report', 'all')
      const expected = legacyQueryCompactIndexOracle(idx, parsed)
      const actual = queryCompactIndex(idx, parsed)

      expect(actual.limited).toBe(count > MAX_INDEX_PATHS)
      expect(actual.limited).toBe(expected.limited)
      expect(actual.paths).toEqual(expected.paths)

      // Incomplete index must always report limited=true even when count <= 280
      const incompleteIdx = { ...idx, complete: false }
      const actualIncomplete = queryCompactIndex(incompleteIdx, parsed)
      expect(actualIncomplete.limited).toBe(true)
      expect(actualIncomplete.paths).toEqual(expected.paths)
    }
  )

  it('matches legacy full-sort output item-for-item on the 100,000-entry full-hit and single-hit benchmark datasets', () => {
    const idx100k = buildSyntheticReportIndex(100_000, true)

    const parsedAll = parseSearchQuery('report', 'all')
    const expectedAll = legacyQueryCompactIndexOracle(idx100k, parsedAll)
    const actualAll = queryCompactIndex(idx100k, parsedAll)
    expect(actualAll.limited).toBe(true)
    expect(actualAll.paths).toHaveLength(MAX_INDEX_PATHS)
    expect(actualAll.paths).toEqual(expectedAll.paths)

    const parsedSingle = parseSearchQuery('report-000123', 'all')
    const expectedSingle = legacyQueryCompactIndexOracle(idx100k, parsedSingle)
    const actualSingle = queryCompactIndex(idx100k, parsedSingle)
    expect(actualSingle.limited).toBe(false)
    expect(actualSingle.paths).toEqual(expectedSingle.paths)
    expect(actualSingle.paths).toHaveLength(1)
    expect(actualSingle.paths[0].path).toBe('/mock/report-000123.md')
  })

  it('matches legacy full-sort across tie-breaking same names, path queries, multi-tokens, extensions, excludes, categories, and filter-only queries', () => {
    const rich = buildRichTreeIndex()
    const queries: Array<[string, 'all' | 'code' | 'doc' | 'data' | 'image']> = [
      ['report', 'all'],
      ['订单', 'all'],
      ['订单.xlsx', 'all'],
      ['alpha/report', 'all'],
      ['华东/report', 'all'],
      ['alpha report', 'all'],
      ['sub-1 sql', 'all'],
      ['report *.md', 'all'],
      ['report ext:sql,ts -archive -dist', 'all'],
      ['*.md -archive', 'all'],
      ['type:folder alpha', 'all'],
      ['type:file report', 'doc'],
      ['report', 'data'],
      ['-archive -dist', 'all'],
      ['nonexistent-token-xyz', 'all']
    ]

    for (const [q, cat] of queries) {
      const parsed = parseSearchQuery(q, cat)
      const expected = legacyQueryCompactIndexOracle(rich, parsed)
      const actual = queryCompactIndex(rich, parsed)
      expect(actual.limited, `limited mismatch for query="${q}" cat="${cat}"`).toBe(expected.limited)
      expect(actual.paths, `paths mismatch for query="${q}" cat="${cat}"`).toEqual(expected.paths)
    }
  })
})

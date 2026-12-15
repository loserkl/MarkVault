import { describe, expect, it } from 'vitest'
import {
  addChildAtPath,
  buildVisibleTreeRows,
  closeJsonTab,
  closeOtherJsonTabs,
  closeRightJsonTabs,
  collectCollapsibleIdsByDepth,
  createJsonTab,
  deleteNodeAtPath,
  duplicateJsonTab,
  escapeJsonString,
  findJsonPathAtOffset,
  findJsonTextMatches,
  formatBracketPath,
  formatJson,
  formatJsonPath,
  getQuickJsonStatus,
  getJsonSourceRanges,
  getJsonTreeMatches,
  JsonTextMatchIndex,
  hydrateJsonTabs,
  isNestedJsonString,
  minifyJson,
  nextJsonTabTitle,
  openTextInJsonTabs,
  parseJsonWithDiagnostics,
  parseTypedInputValue,
  renameJsonTab,
  repairRelaxedJson,
  serializeJsonTabs,
  setValueAtPath,
  unescapeJsonString,
  unicodeDecodeJson,
  unicodeEncodeJson
} from '../src/renderer/src/utils/jsonTool'

describe('JSON Tool Engine (Formatting, Smart Repair, Diagnostics & Node Tree)', () => {
  it('parses valid JSON with accurate stats and detects escaped JSON strings', () => {
    const res = parseJsonWithDiagnostics('{"a":1,"b":{"c":[10,20]}}')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.stats.rootType).toBe('object')
    expect(res.stats.topLevelSize).toBe(2)
    expect(res.stats.maxDepth).toBe(3)
    expect(res.stats.nodeCount).toBe(6)
    expect(res.isEscapedJsonString).toBe(false)

    const escaped = parseJsonWithDiagnostics('"{\\"orderNo\\":\\"SO100\\"}"')
    expect(escaped.ok).toBe(true)
    if (escaped.ok) {
      expect(escaped.isEscapedJsonString).toBe(true)
    }
  })

  it('reports accurate line and column diagnostics for invalid JSON', () => {
    const broken = '{\n  "a": 1,\n  "b": [1, 2,]\n}'
    const res = parseJsonWithDiagnostics(broken)
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.line).toBe(3)
    expect(res.column).toBeGreaterThan(1)
    expect(res.snippet).toContain('"b"')
  })

  it('formats with 2 spaces, 4 spaces, tab, recursive key sorting, and minifies', () => {
    const raw = '{"z":1,"a":{"d":4,"b":2}}'

    const sorted = formatJson(raw, 2, { sortKeys: true })
    expect(sorted.ok).toBe(true)
    if (sorted.ok) {
      expect(sorted.text).toBe('{\n  "a": {\n    "b": 2,\n    "d": 4\n  },\n  "z": 1\n}')
    }

    const tabbed = formatJson(raw, 'tab')
    expect(tabbed.ok).toBe(true)
    if (tabbed.ok) {
      expect(tabbed.text).toContain('\t"z": 1')
    }

    const min = minifyJson('{\n  "x": 1,\n  "y": [2, 3]\n}')
    expect(min.ok).toBe(true)
    if (min.ok) {
      expect(min.text).toBe('{"x":1,"y":[2,3]}')
    }
  })

  it('escapes and unescapes both quoted and raw-log escaped JSON payloads', () => {
    const source = '{"orderNo":"SO-01","ok":true}'
    const escaped = escapeJsonString(source)
    expect(escaped).toBe('"{\\"orderNo\\":\\"SO-01\\",\\"ok\\":true}"')

    const unescaped1 = unescapeJsonString(escaped, 2)
    expect(unescaped1.ok).toBe(true)
    if (unescaped1.ok) {
      expect(JSON.parse(unescaped1.text)).toEqual({ orderNo: 'SO-01', ok: true })
    }

    // Raw escaped log payload without outer quotes
    const rawLog = '{\\"billNo\\":\\"IN2026\\",\\"count\\":5}'
    const unescaped2 = unescapeJsonString(rawLog, 2)
    expect(unescaped2.ok).toBe(true)
    if (unescaped2.ok) {
      expect(JSON.parse(unescaped2.text)).toEqual({ billNo: 'IN2026', count: 5 })
    }
  })

  it('repairs relaxed JSON (fences, comments, single quotes, trailing commas, unquoted keys, Python literals) without breaking URLs', () => {
    const messy = [
      '```json',
      '{',
      '  // API endpoint must keep https:// intact!',
      "  url: 'https://api.example.com/v1/orders',",
      '  /* block comment */',
      '  active: True,',
      '  remark: None,',
      '  items: [1, 2, 3,],',
      '}',
      '```'
    ].join('\n')

    const repaired = repairRelaxedJson(messy, 2)
    expect(repaired.ok).toBe(true)
    if (!repaired.ok) return
    expect(repaired.value).toEqual({
      url: 'https://api.example.com/v1/orders',
      active: true,
      remark: null,
      items: [1, 2, 3]
    })
    expect(repaired.fixes.length).toBeGreaterThanOrEqual(4)
  })

  it('decodes and encodes Unicode sequences while preserving JSON syntax escapes', () => {
    const encoded = '{"msg":"\\u4e2d\\u6587\\n\\u0022ok\\u0022","keep":"\\\\u4e2d"}'
    const decoded = unicodeDecodeJson(encoded)
    expect(decoded).toContain('"中文\\n\\u0022ok\\u0022"')
    expect(decoded).toContain('"\\\\u4e2d"')
    expect(() => JSON.parse(decoded)).not.toThrow()

    const reEncoded = unicodeEncodeJson('{"a":"中文"}')
    expect(reEncoded).toBe('{"a":"\\u4e2d\\u6587"}')
  })

  it('builds visible tree rows with depth folding, search auto-expand, match filtering, nested JSON detection, and immutable edits', () => {
    const sample = {
      orderNo: 'SO001',
      'meta.info': {
        payload: '{"nested":true,"count":3}'
      },
      items: [
        { sku: 'A-100', qty: 2 },
        { sku: 'B-200', qty: 5 }
      ]
    }

    // JSONPath & bracket path formatting
    expect(formatJsonPath(['items', 0, 'sku'])).toBe('$.items[0].sku')
    expect(formatJsonPath(['meta.info', 'payload'])).toBe('$["meta.info"].payload')
    expect(formatBracketPath(['items', 0, 'sku'])).toBe('items[0]["sku"]')
    expect(isNestedJsonString(sample['meta.info'].payload)).toBe(true)
    expect(isNestedJsonString('plain text')).toBe(false)

    // Fold at depth 1: root expanded, child objects/arrays collapsed
    const collapsedDepth1 = collectCollapsibleIdsByDepth(sample, 1)
    const folded = buildVisibleTreeRows(sample, collapsedDepth1, '', false)
    expect(folded.rows.map((r) => r.id)).toEqual(['$', '$.orderNo', '$["meta.info"]', '$.items'])

    // Searching "B-200" auto-expands $.items and $.items[1] even while collapsed!
    const searched = buildVisibleTreeRows(sample, collapsedDepth1, 'B-200', true)
    expect(searched.totalMatches).toBe(1)
    expect(searched.rows.map((r) => r.id)).toEqual(['$', '$.items', '$.items[1]', '$.items[1].sku'])
    const firstPage = buildVisibleTreeRows(sample, collapsedDepth1, 'B-200', true, 2)
    expect(firstPage.rows.map((r) => r.id)).toEqual(['$', '$.items'])
    expect(firstPage.totalMatches).toBe(1)
    expect(firstPage.hasMore).toBe(true)
    expect(buildVisibleTreeRows(sample, collapsedDepth1, '', false, 4).hasMore).toBe(false)

    // Immutable tree mutations
    expect(parseTypedInputValue('42')).toBe(42)
    expect(parseTypedInputValue('true')).toBe(true)
    expect(parseTypedInputValue('null')).toBe(null)
    expect(parseTypedInputValue('{"k":1}')).toEqual({ k: 1 })
    expect(parseTypedInputValue('hello')).toBe('hello')

    const updated = setValueAtPath(sample, ['items', 0, 'qty'], 99) as typeof sample
    expect(updated.items[0].qty).toBe(99)
    expect(sample.items[0].qty).toBe(2) // original untouched

    const withAdded = addChildAtPath(updated, ['items'], null, { sku: 'C-300', qty: 1 }) as typeof sample
    expect(withAdded.items).toHaveLength(3)

    const afterDelete = deleteNodeAtPath(withAdded, ['items', 1]) as typeof sample
    expect(afterDelete.items.map((x) => x.sku)).toEqual(['A-100', 'C-300'])
  })

  it('finds every literal source match in original Unicode offsets and supports case and result limits', () => {
    const raw = 'İ Foo foo .* .*[0] 🎉 Σς'
    expect(findJsonTextMatches(raw, 'foo')).toEqual([{ from: 2, to: 5 }, { from: 6, to: 9 }])
    expect(findJsonTextMatches(raw, 'foo', true)).toEqual([{ from: 6, to: 9 }])
    expect(findJsonTextMatches(raw, '.*').map(({ from, to }) => raw.slice(from, to))).toEqual(['.*', '.*'])
    expect(findJsonTextMatches(raw, '🎉')).toEqual([{ from: 19, to: 21 }])
    expect(findJsonTextMatches(raw, 'Σ').map(({ from, to }) => raw.slice(from, to))).toEqual(['Σ', 'ς'])
    expect(findJsonTextMatches(raw, 'foo', false, 1)).toEqual([{ from: 2, to: 5 }])
    expect(findJsonTextMatches(raw, '')).toEqual([])
    expect(findJsonTextMatches('one\ntwo', 'e\nt')).toEqual([{ from: 2, to: 5 }])
    const compact = JsonTextMatchIndex.build(raw, 'foo')
    expect(compact.length).toBe(2)
    expect(compact.at(0)).toEqual({ from: 2, to: 5 })
    expect(compact.at(1)).toEqual({ from: 6, to: 9 })
    expect(compact.firstIntersecting(3)).toBe(0)
    expect(compact.firstIntersecting(5)).toBe(1)
    expect(compact.firstIntersecting(9)).toBe(2)
    const repeated = JsonTextMatchIndex.build('a'.repeat(5000), 'a')
    expect(repeated.length).toBe(5000)
    expect(repeated.at(4999)).toEqual({ from: 4999, to: 5000 })
  })

  it('indexes exact JSON value/key offsets, preserves escaped keys and resolves duplicate keys to their latest value', () => {
    const raw = String.raw`{
  "a": {"old": 1},
  "\u0061": [{"line\n\"": "a\\b"}, true, null, -1.2e+3],
  "0": false
}`
    const ranges = getJsonSourceRanges(raw)
    const root = ranges.get('$')!
    const array = ranges.get('$.a')!
    const escapedPath = formatJsonPath(['a', 0, 'line\n"'])
    const escaped = ranges.get(escapedPath)!
    const valueAt = (path: string) => {
      const range = ranges.get(path)!
      return raw.slice(range.from, range.to)
    }
    expect(root.from).toBe(0)
    expect(root.to).toBe(raw.length)
    expect(ranges.has('$.a.old')).toBe(false)
    expect(valueAt('$.a')).toBe(String.raw`[{"line\n\"": "a\\b"}, true, null, -1.2e+3]`)
    expect(raw.slice(array.keyFrom!, array.keyTo!)).toBe(String.raw`"\u0061"`)
    expect(array.parentId).toBe('$')
    expect(escaped.parentId).toBe('$.a[0]')
    expect(valueAt(escapedPath)).toBe(String.raw`"a\\b"`)
    expect(valueAt('$.a[1]')).toBe('true')
    expect(valueAt('$.a[2]')).toBe('null')
    expect(valueAt('$.a[3]')).toBe('-1.2e+3')
    expect(valueAt('$["0"]')).toBe('false')

    expect(findJsonPathAtOffset(ranges, escaped.keyFrom! + 1)).toBe(escapedPath)
    expect(findJsonPathAtOffset(ranges, escaped.from + 1)).toBe(escapedPath)
    expect(findJsonPathAtOffset(ranges, raw.indexOf('true') + 1)).toBe('$.a[1]')
    expect(findJsonPathAtOffset(ranges, raw.indexOf('old'))).toBe('$')
    expect(findJsonPathAtOffset(ranges, raw.indexOf(', true'))).toBe('$.a')
    expect(findJsonPathAtOffset(ranges, raw.length)).toBe(null)

    const minified = '{"a":{"x":1},"a":{"y":2},"a":3}'
    expect([...getJsonSourceRanges(minified).keys()]).toEqual(['$', '$.a'])
    const scalar = getJsonSourceRanges('  "你好"  ')
    expect(scalar.get('$')).toMatchObject({ from: 2, to: 6 })
    for (const invalid of ['', '[1,]', '{"a":1,}', '{"a"1}', '"\\q"', '01']) {
      expect(getJsonSourceRanges(invalid).size).toBe(0)
    }
  })

  it('separates literal key/value matching from path lookup and preserves complete match order beyond a bounded tree page', () => {
    const nested = { order: { id: 1, approved: true, note: null }, other: 'ORDER' }
    expect([...getJsonTreeMatches(nested, 'order').matchIds]).toEqual(['$.order', '$.other'])
    expect([...getJsonTreeMatches(nested, '$.order').matchIds]).toEqual(['$.order'])
    expect([...getJsonTreeMatches(nested, '$["order"]["approved"]').matchIds]).toEqual(['$.order.approved'])
    expect([...getJsonTreeMatches(nested, '$.order.ap').matchIds]).toEqual(['$.order.approved'])
    expect([...getJsonTreeMatches(nested, 'true').matchIds]).toEqual(['$.order.approved'])
    expect([...getJsonTreeMatches(nested, 'null').matchIds]).toEqual(['$.order.note'])

    const many = Array.from({ length: 2000 }, (_, index) => index % 2 ? 'find me' : 'other')
    const index = getJsonTreeMatches(many, 'find me')
    const first = buildVisibleTreeRows(many, new Set(['$']), 'find me', true, 20, undefined, 0, index)
    expect(first.rows).toHaveLength(20)
    expect(first.totalMatches).toBe(1000)
    expect(first.hasPrevious).toBe(false)
    expect(first.hasMore).toBe(true)
    expect([...first.matchIds].slice(0, 3)).toEqual(['$[1]', '$[3]', '$[5]'])
    expect([...first.matchIds].at(-1)).toBe('$[1999]')
    const target = buildVisibleTreeRows(many, new Set(['$']), 'find me', true, 20, '$[1599]', 0, index)
    expect(target.rows).toHaveLength(20)
    expect(target.rows[10].id).toBe('$[1599]')
    expect(target.startIndex).toBe(790)
    expect(target.hasPrevious).toBe(true)
    expect(target.hasMore).toBe(true)
    const existing = buildVisibleTreeRows(many, new Set(['$']), 'find me', true, 20, '$[1599]', 795, index)
    expect(existing.startIndex).toBe(795)
    expect(existing.rows[5].id).toBe('$[1599]')
    const tail = buildVisibleTreeRows(many, new Set(['$']), 'find me', true, 20, '$[1999]', 0, index)
    expect(tail.rows.at(-1)?.id).toBe('$[1999]')
    expect(tail.hasMore).toBe(false)
    const shortened = buildVisibleTreeRows([1, 2], new Set(), '', false, 20, undefined, 800)
    expect(shortened.rows.map((row) => row.id)).toEqual(['$', '$[0]', '$[1]'])
    expect(shortened.hasPrevious).toBe(false)
  })

  it('supports multi-tab lifecycle: legacy migration, create, duplicate, rename, close, smart note-snippet opening, and bounded persistence', () => {
    // 1. Migrates legacy single draft into JSON 1 seamlessly
    const migrated = hydrateJsonTabs(null, '{"migrated":true}')
    expect(migrated.tabs).toHaveLength(1)
    expect(migrated.tabs[0].title).toBe('JSON 1')
    expect(migrated.tabs[0].rawText).toBe('{"migrated":true}')

    // 2. Creates monotonic tab titles & duplicates cleanly
    const tab2 = createJsonTab({
      title: nextJsonTabTitle(migrated.tabs, 'JSON'),
      rawText: '{"tab":2}'
    })
    expect(tab2.title).toBe('JSON 2')
    const twoTabs = [...migrated.tabs, tab2]

    const dup = duplicateJsonTab(twoTabs, tab2.id)
    expect(dup.tabs).toHaveLength(3)
    expect(dup.duplicated?.title).toBe('JSON 2 副本')
    expect(dup.duplicated?.rawText).toBe('{"tab":2}')
    expect(dup.activeTabId).toBe(dup.duplicated?.id)

    // 3. Renaming preserves trimmed names & ignores blank inputs
    const renamed = renameJsonTab(dup.tabs, tab2.id, '  库存回传响应  ')
    expect(renamed.find((t) => t.id === tab2.id)?.title).toBe('库存回传响应')
    expect(renameJsonTab(renamed, tab2.id, '   ').find((t) => t.id === tab2.id)?.title).toBe(
      '库存回传响应'
    )

    // 4. Smart initialText opening: reuses identical content, or opens new tab without clobbering existing tabs
    const reused = openTextInJsonTabs(renamed, tab2.id, '{"migrated":true}')
    expect(reused.reused).toBe(true)
    expect(reused.activeTabId).toBe(renamed[0].id)
    expect(reused.tabs).toHaveLength(3)

    const openedNew = openTextInJsonTabs(renamed, tab2.id, '{"fromNote":1}', {
      titlePrefix: '笔记片段'
    })
    expect(openedNew.reused).toBe(false)
    expect(openedNew.tabs).toHaveLength(4)
    expect(openedNew.tabs[3].title).toBe('笔记片段 1')
    expect(openedNew.activeTabId).toBe(openedNew.tabs[3].id)

    // Fills empty active tab in-place instead of creating extra blank tabs
    const emptyState = hydrateJsonTabs(null, '')
    const filled = openTextInJsonTabs(emptyState.tabs, emptyState.activeTabId, '{"filled":true}')
    expect(filled.tabs).toHaveLength(1)
    expect(filled.tabs[0].rawText).toBe('{"filled":true}')

    // 5. Close active, close right, close others, and closing last tab resets cleanly
    const afterCloseRight = closeRightJsonTabs(openedNew.tabs, openedNew.activeTabId, tab2.id)
    expect(afterCloseRight.tabs).toHaveLength(2)
    expect(afterCloseRight.activeTabId).toBe(tab2.id)

    const afterCloseOther = closeOtherJsonTabs(openedNew.tabs, tab2.id)
    expect(afterCloseOther.tabs).toHaveLength(1)
    expect(afterCloseOther.tabs[0].id).toBe(tab2.id)

    const afterCloseLast = closeJsonTab(afterCloseOther.tabs, tab2.id, tab2.id)
    expect(afterCloseLast.tabs).toHaveLength(1)
    expect(afterCloseLast.tabs[0].title).toBe('JSON 1')
    expect(afterCloseLast.tabs[0].rawText).toBe('')

    // 6. Round-trip persistence respects byte budget & prioritizes active tab
    const serialized = serializeJsonTabs(openedNew.tabs, openedNew.activeTabId, 60)
    const hydrated = hydrateJsonTabs(serialized, null)
    expect(hydrated.tabs).toHaveLength(4)
    expect(hydrated.activeTabId).toBe(openedNew.activeTabId)
    expect(hydrated.tabs.find((t) => t.id === hydrated.activeTabId)?.rawText).toBe('{"fromNote":1}')

    // 7. Quick status helper
    expect(getQuickJsonStatus('   ')).toBe('empty')
    expect(getQuickJsonStatus('{"ok":1}')).toBe('valid')
    expect(getQuickJsonStatus('{bad}')).toBe('error')
  })

  it('allows manually collapsing and re-expanding search-auto-expanded ancestors on the first toggle', () => {
    const payload = {
      billType: '4G',
      lines: [
        { amount: 0, price: 0, qty: 1 },
        { amount: 10, price: 5, qty: 2 }
      ]
    }
    const baseCollapsed = collectCollapsibleIdsByDepth(payload, 1)
    const matchIndex = getJsonTreeMatches(payload, 'qty')

    // Search auto-expands $.lines and its matched items even though $.lines is in baseCollapsed
    const autoExpanded = buildVisibleTreeRows(payload, baseCollapsed, 'qty', true, Infinity, undefined, 0, matchIndex)
    expect(autoExpanded.rows.find((r) => r.id === '$.lines')?.isExpanded).toBe(true)
    expect(autoExpanded.rows.map((r) => r.id)).toContain('$.lines[0].qty')

    // Explicitly collapsing $.lines during search takes effect immediately on the first click
    const manuallyCollapsed = buildVisibleTreeRows(
      payload,
      baseCollapsed,
      'qty',
      true,
      Infinity,
      undefined,
      0,
      matchIndex,
      new Set(['$.lines'])
    )
    expect(manuallyCollapsed.rows.map((r) => r.id)).toEqual(['$', '$.lines'])
    expect(manuallyCollapsed.rows.find((r) => r.id === '$.lines')?.isExpanded).toBe(false)

    // Clearing searchCollapsedIds re-expands $.lines immediately
    const reExpanded = buildVisibleTreeRows(
      payload,
      baseCollapsed,
      'qty',
      true,
      Infinity,
      undefined,
      0,
      matchIndex,
      new Set()
    )
    expect(reExpanded.rows.find((r) => r.id === '$.lines')?.isExpanded).toBe(true)
  })
})

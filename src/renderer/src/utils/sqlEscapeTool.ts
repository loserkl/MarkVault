export type SqlEscapePreset =
  | 'sql-in-str'
  | 'sql-in-num'
  | 'where-in-str'
  | 'where-in-num'
  | 'dedupe-lines'
  | 'duplicates-only'
  | 'where-like'
  | 'sql-values'
  | 'union-select'
  | 'comma-plain'
  | 'json-array'
  | 'sql-template'
  | 'custom'

export type SqlSplitMode = 'auto' | 'newline' | 'comma' | 'tab' | 'whitespace'
export type SqlQuoteEscapeStyle = 'double' | 'backslash' | 'none'
export type SqlSortMode = 'none' | 'asc' | 'desc'
export type SqlFilterMode = 'none' | 'include' | 'exclude'
export type SqlLikeMatchMode = 'contains' | 'prefix' | 'suffix'

export interface SqlEscapeOptions {
  preset: SqlEscapePreset
  splitMode: SqlSplitMode
  /** -1 uses all cells; >= 0 picks that 0-based column when Excel multi-column TSV is pasted */
  columnIndex: number
  skipHeaderRow: boolean
  trim: boolean
  ignoreEmpty: boolean
  dedupe: boolean
  /** Ignore ASCII letter casing when deduplicating or extracting duplicate entries */
  caseInsensitiveDedupe: boolean
  /** Filter out non-numeric items (useful for numeric IN lists with stray headers/N/A) */
  onlyNumeric: boolean
  /** Non-destructive natural numeric-aware output sort */
  sortMode: SqlSortMode
  /** Include or exclude items matching filterKeyword (case-insensitive substring) */
  filterMode: SqlFilterMode
  filterKeyword: string
  /** Generate NOT IN (...) instead of IN (...) in WHERE IN modes (joins batches with AND) */
  negateIn: boolean
  /** Wildcard pattern for OR LIKE preset */
  likeMatchMode: SqlLikeMatchMode
  /** In duplicates-only preset, append Tab + occurrence count (pastes as 2 columns in Excel) */
  showDuplicateCount: boolean
  /** Line template supporting {v} (SQL-escaped), {raw} (unescaped), {i} (1-based), {i0} (0-based) */
  templatePattern: string
  stripOuterQuotes: boolean
  quoteEscapeStyle: SqlQuoteEscapeStyle
  columnName: string
  /** 0 = no chunking; > 0 splits into batches (e.g. 500 or 1000 for Oracle ORA-01795 / MySQL) */
  chunkSize: number
  /** 0 = single line; > 0 inserts a line break every N items */
  itemsPerLine: number
  customQuote: string
  customSeparator: string
  customPrefix: string
  customSuffix: string
}

export const DEFAULT_SQL_ESCAPE_OPTIONS: SqlEscapeOptions = {
  preset: 'sql-in-str',
  splitMode: 'auto',
  columnIndex: 0,
  skipHeaderRow: false,
  trim: true,
  ignoreEmpty: true,
  dedupe: true,
  caseInsensitiveDedupe: false,
  onlyNumeric: false,
  sortMode: 'none',
  filterMode: 'none',
  filterKeyword: '',
  negateIn: false,
  likeMatchMode: 'contains',
  showDuplicateCount: false,
  templatePattern: "UPDATE orders SET status = 1 WHERE bill_no = '{v}';",
  stripOuterQuotes: true,
  quoteEscapeStyle: 'double',
  columnName: 'bill_no',
  chunkSize: 0,
  itemsPerLine: 0,
  customQuote: "'",
  customSeparator: ', ',
  customPrefix: '(',
  customSuffix: ')'
}

export interface DuplicateEntry {
  value: string
  count: number
}

export interface SqlEscapeResult {
  items: string[]
  rawCount: number
  removedDuplicates: number
  duplicateEntries: DuplicateEntry[]
  invalidNumericCount: number
  filteredOutCount: number
  detectedColumns: number
  batches: string[]
  output: string
}

const STRICT_NUMERIC_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/

export function isValidSqlNumber(value: string): boolean {
  return STRICT_NUMERIC_RE.test(value.trim())
}

export function escapeSqlSingleQuotes(value: string, style: SqlQuoteEscapeStyle): string {
  if (style === 'none') return value
  if (style === 'backslash') {
    return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  }
  return value.replace(/'/g, "''")
}

function stripWrappingQuotes(value: string): string {
  if (value.length >= 2) {
    const first = value[0]
    const last = value[value.length - 1]
    if ((first === "'" && last === "'") || (first === '"' && last === '"')) {
      const inner = value.slice(1, -1)
      return first === "'" ? inner.replace(/''/g, "'") : inner.replace(/\\"/g, '"')
    }
  }
  return value
}

function splitRawItems(
  raw: string,
  opts: SqlEscapeOptions
): { rawItems: string[]; detectedColumns: number } {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (!normalized.trim()) {
    return { rawItems: [], detectedColumns: 0 }
  }

  const lines = normalized.split('\n')
  // Detect multi-column TSV pasted directly from Excel / Numbers / WPS via zero-allocation indexOf scan
  let detectedColumns = 1
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line || line.indexOf('\t') < 0) continue
    if (!line.trim()) continue
    let cols = 1
    let pos = -1
    while ((pos = line.indexOf('\t', pos + 1)) !== -1) cols++
    if (cols > detectedColumns) detectedColumns = cols
  }

  let effectiveLines = lines
  if (opts.skipHeaderRow && effectiveLines.length > 0) {
    const firstNonEmptyIdx = effectiveLines.findIndex((l) => l.trim().length > 0)
    if (firstNonEmptyIdx >= 0) {
      effectiveLines = effectiveLines.slice(firstNonEmptyIdx + 1)
    }
  }

  // Multi-column Excel paste with specific column selected (clamp out-of-bounds persisted columnIndex)
  if (
    detectedColumns > 1 &&
    opts.columnIndex >= 0 &&
    (opts.splitMode === 'auto' || opts.splitMode === 'newline' || opts.splitMode === 'tab')
  ) {
    const colIndex = opts.columnIndex < detectedColumns ? opts.columnIndex : 0
    const picked = effectiveLines.map((line) => {
      if (!line.trim()) return ''
      const cols = line.split('\t')
      return cols[colIndex] ?? ''
    })
    return { rawItems: picked, detectedColumns }
  }

  if (opts.splitMode === 'newline') {
    return { rawItems: effectiveLines, detectedColumns }
  }

  if (opts.splitMode === 'comma') {
    return {
      rawItems: effectiveLines.flatMap((line) => line.split(/[,，;；]/)),
      detectedColumns
    }
  }

  if (opts.splitMode === 'tab') {
    return {
      rawItems: effectiveLines.flatMap((line) => line.split('\t')),
      detectedColumns
    }
  }

  if (opts.splitMode === 'whitespace') {
    return {
      rawItems: effectiveLines.flatMap((line) => line.split(/\s+/)),
      detectedColumns
    }
  }

  // Auto mode:
  // - If multiple non-empty lines exist -> treat each line as an item (or split by tab when columnIndex === -1)
  // - If only a single non-empty line exists -> smartly split by tab, comma/semicolon, or whitespace
  const nonEmptyLines = effectiveLines.filter((l) => l.trim().length > 0)
  if (nonEmptyLines.length > 1) {
    if (detectedColumns > 1 && opts.columnIndex < 0) {
      return {
        rawItems: effectiveLines.flatMap((line) => line.split('\t')),
        detectedColumns
      }
    }
    return { rawItems: effectiveLines, detectedColumns }
  }

  const single = nonEmptyLines[0] ?? ''
  if (single.includes('\t')) {
    return { rawItems: single.split('\t'), detectedColumns }
  }
  if (/[,，;；]/.test(single)) {
    return { rawItems: single.split(/[,，;；]/), detectedColumns }
  }
  if (/\s+/.test(single.trim())) {
    return { rawItems: single.trim().split(/\s+/), detectedColumns }
  }
  return { rawItems: [single], detectedColumns }
}

function joinWithWrap(tokens: string[], separator: string, itemsPerLine: number): string {
  if (itemsPerLine <= 0 || tokens.length <= itemsPerLine) {
    return tokens.join(separator)
  }
  const lines: string[] = []
  for (let i = 0; i < tokens.length; i += itemsPerLine) {
    lines.push(tokens.slice(i, i + itemsPerLine).join(separator))
  }
  const trailingSep = separator.trimEnd()
  return lines.join(`${trailingSep}\n  `)
}

function formatLikeLiteral(value: string, opts: SqlEscapeOptions): string {
  const escaped = escapeSqlSingleQuotes(value, opts.quoteEscapeStyle)
  if (opts.likeMatchMode === 'prefix') return `'${escaped}%'`
  if (opts.likeMatchMode === 'suffix') return `'%${escaped}'`
  return `'%${escaped}%'`
}

function formatSingleBatch(
  items: string[],
  opts: SqlEscapeOptions,
  batchStartOffset: number,
  duplicateCountMap: Map<string, number>
): string {
  const col = opts.columnName.trim() || 'id'
  const inOp = opts.negateIn ? 'NOT IN' : 'IN'

  switch (opts.preset) {
    case 'dedupe-lines': {
      return items.join('\n')
    }
    case 'duplicates-only': {
      if (!opts.showDuplicateCount) return items.join('\n')
      return items
        .map((v) => {
          const key = opts.caseInsensitiveDedupe ? v.toLowerCase() : v
          const count = duplicateCountMap.get(key) ?? 2
          return `${v}\t${count}`
        })
        .join('\n')
    }
    case 'sql-in-str': {
      const quoted = items.map((v) => `'${escapeSqlSingleQuotes(v, opts.quoteEscapeStyle)}'`)
      const inner = joinWithWrap(quoted, ', ', opts.itemsPerLine)
      return opts.itemsPerLine > 0 && items.length > opts.itemsPerLine
        ? `(\n  ${inner}\n)`
        : `(${inner})`
    }
    case 'sql-in-num': {
      const inner = joinWithWrap(items, ', ', opts.itemsPerLine)
      return opts.itemsPerLine > 0 && items.length > opts.itemsPerLine
        ? `(\n  ${inner}\n)`
        : `(${inner})`
    }
    case 'where-in-str': {
      const quoted = items.map((v) => `'${escapeSqlSingleQuotes(v, opts.quoteEscapeStyle)}'`)
      const inner = joinWithWrap(quoted, ', ', opts.itemsPerLine)
      const body =
        opts.itemsPerLine > 0 && items.length > opts.itemsPerLine ? `(\n  ${inner}\n)` : `(${inner})`
      return `${col} ${inOp} ${body}`
    }
    case 'where-in-num': {
      const inner = joinWithWrap(items, ', ', opts.itemsPerLine)
      const body =
        opts.itemsPerLine > 0 && items.length > opts.itemsPerLine ? `(\n  ${inner}\n)` : `(${inner})`
      return `${col} ${inOp} ${body}`
    }
    case 'where-like': {
      const clauses = items.map((v) => `${col} LIKE ${formatLikeLiteral(v, opts)}`)
      return clauses.length > 1 ? `(\n  ${clauses.join('\n  OR ')}\n)` : clauses[0]
    }
    case 'sql-values': {
      return items
        .map((v) => `('${escapeSqlSingleQuotes(v, opts.quoteEscapeStyle)}')`)
        .join(',\n')
    }
    case 'union-select': {
      return items
        .map((v, idx) => {
          const lit = `'${escapeSqlSingleQuotes(v, opts.quoteEscapeStyle)}'`
          return idx === 0 ? `SELECT ${lit} AS ${col}` : `UNION ALL SELECT ${lit}`
        })
        .join('\n')
    }
    case 'comma-plain': {
      return joinWithWrap(items, ',', opts.itemsPerLine)
    }
    case 'json-array': {
      return JSON.stringify(items, null, opts.itemsPerLine > 0 ? 2 : undefined)
    }
    case 'sql-template': {
      const tpl = opts.templatePattern || '{v}'
      return items
        .map((v, idx) => {
          const escaped = escapeSqlSingleQuotes(v, opts.quoteEscapeStyle)
          const oneBased = String(batchStartOffset + idx + 1)
          const zeroBased = String(batchStartOffset + idx)
          return tpl
            .replace(/\{v\}/g, () => escaped)
            .replace(/\{raw\}/g, () => v)
            .replace(/\{i\}/g, () => oneBased)
            .replace(/\{i0\}/g, () => zeroBased)
        })
        .join('\n')
    }
    case 'custom': {
      const q = opts.customQuote
      const wrapped = items.map((v) => {
        const escaped = q === "'" ? escapeSqlSingleQuotes(v, opts.quoteEscapeStyle) : v
        return `${q}${escaped}${q}`
      })
      const inner = joinWithWrap(wrapped, opts.customSeparator, opts.itemsPerLine)
      return `${opts.customPrefix}${inner}${opts.customSuffix}`
    }
  }
}

export function transformColumnToSql(raw: string, opts: SqlEscapeOptions): SqlEscapeResult {
  const { rawItems, detectedColumns } = splitRawItems(raw, opts)

  let cleaned = rawItems.map((item) => {
    let val = opts.trim ? item.trim() : item
    if (opts.stripOuterQuotes) {
      val = stripWrappingQuotes(val)
      if (opts.trim) val = val.trim()
    }
    return val
  })

  if (opts.ignoreEmpty) {
    cleaned = cleaned.filter((v) => v.length > 0)
  }

  const beforeFilterCount = cleaned.length
  const keyword = opts.filterKeyword.trim().toLowerCase()
  if (opts.filterMode !== 'none' && keyword) {
    cleaned = cleaned.filter((v) => {
      const hit = v.toLowerCase().includes(keyword)
      return opts.filterMode === 'include' ? hit : !hit
    })
  }
  if (opts.onlyNumeric) {
    cleaned = cleaned.filter((v) => isValidSqlNumber(v))
  }
  const filteredOutCount = beforeFilterCount - cleaned.length

  const rawCount = cleaned.length
  const keyFn = (v: string) => (opts.caseInsensitiveDedupe ? v.toLowerCase() : v)

  // Always compute occurrence stats in one O(N) pass so duplicates-only & status badges stay exact
  const counts = new Map<string, { firstValue: string; count: number }>()
  for (const v of cleaned) {
    const key = keyFn(v)
    const entry = counts.get(key)
    if (entry) {
      entry.count++
    } else {
      counts.set(key, { firstValue: v, count: 1 })
    }
  }

  const duplicateEntries: DuplicateEntry[] = []
  const duplicateCountMap = new Map<string, number>()
  let totalDuplicateExtras = 0
  for (const [key, entry] of counts.entries()) {
    if (entry.count > 1) {
      duplicateEntries.push({ value: entry.firstValue, count: entry.count })
      duplicateCountMap.set(key, entry.count)
      totalDuplicateExtras += entry.count - 1
    }
  }

  let items: string[]
  let removedDuplicates = 0

  if (opts.preset === 'duplicates-only') {
    items = duplicateEntries.map((d) => d.value)
    removedDuplicates = totalDuplicateExtras
  } else if (opts.dedupe && cleaned.length > 1) {
    const seen = new Set<string>()
    items = []
    for (const v of cleaned) {
      const key = keyFn(v)
      if (!seen.has(key)) {
        seen.add(key)
        items.push(v)
      } else {
        removedDuplicates++
      }
    }
  } else {
    items = [...cleaned]
  }

  if (opts.sortMode !== 'none' && items.length > 1) {
    const dir = opts.sortMode === 'desc' ? -1 : 1
    items = [...items].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }) * dir)
  }

  let invalidNumericCount = 0
  for (const v of items) {
    if (!isValidSqlNumber(v)) invalidNumericCount++
  }

  if (items.length === 0) {
    return {
      items: [],
      rawCount,
      removedDuplicates,
      duplicateEntries,
      invalidNumericCount: 0,
      filteredOutCount,
      detectedColumns,
      batches: [],
      output: ''
    }
  }

  const chunkSize = opts.chunkSize > 0 ? Math.floor(opts.chunkSize) : 0
  const chunks: Array<{ items: string[]; offset: number }> = []
  if (chunkSize > 0 && items.length > chunkSize) {
    for (let i = 0; i < items.length; i += chunkSize) {
      chunks.push({ items: items.slice(i, i + chunkSize), offset: i })
    }
  } else {
    chunks.push({ items, offset: 0 })
  }

  const batches = chunks.map((chunk) =>
    formatSingleBatch(chunk.items, opts, chunk.offset, duplicateCountMap)
  )

  let output: string
  if (opts.preset === 'where-in-str' || opts.preset === 'where-in-num') {
    const joiner = opts.negateIn ? 'AND' : 'OR'
    output =
      batches.length > 1
        ? `WHERE (\n  ${batches.join(`\n  ${joiner} `)}\n)`
        : `WHERE ${batches[0]}`
  } else if (opts.preset === 'where-like') {
    output =
      batches.length > 1
        ? `WHERE (\n  ${batches.join('\n  OR ')}\n)`
        : `WHERE ${batches[0]}`
  } else {
    output = batches.join('\n\n')
  }

  return {
    items,
    rawCount,
    removedDuplicates,
    duplicateEntries,
    invalidNumericCount,
    filteredOutCount,
    detectedColumns,
    batches,
    output
  }
}

/**
 * Reverse parser: extracts values back to one-per-line text from SQL IN / NOT IN (...),
 * WHERE col LIKE '%a%' OR col LIKE '%b%', JSON array ["a","b"], or comma-separated text
 * so it can be pasted straight into Excel.
 */
export function reverseExtractSqlIn(raw: string): { items: string[]; text: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { items: [], text: '' }

  // 1. JSON array fast path
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    try {
      const arr = JSON.parse(trimmed)
      if (Array.isArray(arr)) {
        const items = arr.map((v) => (v === null || v === undefined ? '' : String(v)))
        return { items, text: items.join('\n') }
      }
    } catch {
      // fall through
    }
  }

  // 2. WHERE col LIKE '%a%' OR col LIKE '%b%' fast path
  if (/\bLIKE\s+'/i.test(trimmed)) {
    const likeItems: string[] = []
    const likeRe = /\bLIKE\s+'((?:''|\\'|[^'])*)'/gi
    let lm: RegExpExecArray | null
    while ((lm = likeRe.exec(trimmed)) !== null) {
      const unescaped = lm[1].replace(/''/g, "'").replace(/\\'/g, "'").replace(/\\\\/g, '\\')
      likeItems.push(unescaped.replace(/^%+|%+$/g, ''))
    }
    if (likeItems.length > 0) {
      return { items: likeItems, text: likeItems.join('\n') }
    }
  }

  // 3. Extract SQL single-quoted tokens (handling '' and \' escapes!)
  const quotedItems: string[] = []
  const singleQuoteRe = /'((?:''|\\'|[^'])*)'/g
  let m: RegExpExecArray | null
  while ((m = singleQuoteRe.exec(trimmed)) !== null) {
    quotedItems.push(m[1].replace(/''/g, "'").replace(/\\'/g, "'").replace(/\\\\/g, '\\'))
  }
  if (quotedItems.length > 0) {
    return { items: quotedItems, text: quotedItems.join('\n') }
  }

  // 4. Fallback: strip WHERE ... [NOT] IN ( ... ) wrapper and split by comma/newline
  const stripped = trimmed
    .replace(/^WHERE\s+/i, '')
    .replace(/^[`"\w.]+\s+(?:NOT\s+)?IN\s*/i, '')
    .replace(/^\(+/, '')
    .replace(/\)+;?$/, '')
  const items = stripped
    .split(/[\n,，;；]+/)
    .map((s) => stripWrappingQuotes(s.trim()).trim())
    .filter(Boolean)
  return { items, text: items.join('\n') }
}

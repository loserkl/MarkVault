export type SqlEscapePreset =
  | 'sql-in-str'
  | 'sql-in-num'
  | 'where-in-str'
  | 'where-in-num'
  | 'sql-values'
  | 'union-select'
  | 'comma-plain'
  | 'json-array'
  | 'custom'

export type SqlSplitMode = 'auto' | 'newline' | 'comma' | 'tab' | 'whitespace'
export type SqlQuoteEscapeStyle = 'double' | 'backslash' | 'none'

export interface SqlEscapeOptions {
  preset: SqlEscapePreset
  splitMode: SqlSplitMode
  /** -1 uses all cells; >= 0 picks that 0-based column when Excel multi-column TSV is pasted */
  columnIndex: number
  skipHeaderRow: boolean
  trim: boolean
  ignoreEmpty: boolean
  dedupe: boolean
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

export interface SqlEscapeResult {
  items: string[]
  rawCount: number
  removedDuplicates: number
  detectedColumns: number
  batches: string[]
  output: string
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

function formatSingleBatch(items: string[], opts: SqlEscapeOptions): string {
  const col = opts.columnName.trim() || 'id'

  switch (opts.preset) {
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
      return `${col} IN ${body}`
    }
    case 'where-in-num': {
      const inner = joinWithWrap(items, ', ', opts.itemsPerLine)
      const body =
        opts.itemsPerLine > 0 && items.length > opts.itemsPerLine ? `(\n  ${inner}\n)` : `(${inner})`
      return `${col} IN ${body}`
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

  const rawCount = cleaned.length
  let items = cleaned
  let removedDuplicates = 0

  if (opts.dedupe && cleaned.length > 1) {
    const seen = new Set<string>()
    items = []
    for (const v of cleaned) {
      if (!seen.has(v)) {
        seen.add(v)
        items.push(v)
      } else {
        removedDuplicates++
      }
    }
  }

  if (items.length === 0) {
    return {
      items: [],
      rawCount: 0,
      removedDuplicates: 0,
      detectedColumns,
      batches: [],
      output: ''
    }
  }

  const chunkSize = opts.chunkSize > 0 ? Math.floor(opts.chunkSize) : 0
  const chunks: string[][] = []
  if (chunkSize > 0 && items.length > chunkSize) {
    for (let i = 0; i < items.length; i += chunkSize) {
      chunks.push(items.slice(i, i + chunkSize))
    }
  } else {
    chunks.push(items)
  }

  const batches = chunks.map((chunk) => formatSingleBatch(chunk, opts))

  let output: string
  if (opts.preset === 'where-in-str' || opts.preset === 'where-in-num') {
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
    detectedColumns,
    batches,
    output
  }
}

/**
 * Reverse parser: extracts values back to one-per-line text from SQL IN (...),
 * WHERE col IN (...), JSON array ["a","b"], or comma-separated text so it can be pasted straight into Excel.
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

  // 2. Extract SQL single-quoted tokens (handling '' and \' escapes!)
  const quotedItems: string[] = []
  const singleQuoteRe = /'((?:''|\\'|[^'])*)'/g
  let m: RegExpExecArray | null
  while ((m = singleQuoteRe.exec(trimmed)) !== null) {
    quotedItems.push(m[1].replace(/''/g, "'").replace(/\\'/g, "'").replace(/\\\\/g, '\\'))
  }
  if (quotedItems.length > 0) {
    return { items: quotedItems, text: quotedItems.join('\n') }
  }

  // 3. Fallback: strip WHERE ... IN ( ... ) wrapper and split by comma/newline
  const stripped = trimmed
    .replace(/^WHERE\s+/i, '')
    .replace(/^[`"\w.]+\s+IN\s*/i, '')
    .replace(/^\(+/, '')
    .replace(/\)+;?$/, '')
  const items = stripped
    .split(/[\n,，;；]+/)
    .map((s) => stripWrappingQuotes(s.trim()).trim())
    .filter(Boolean)
  return { items, text: items.join('\n') }
}

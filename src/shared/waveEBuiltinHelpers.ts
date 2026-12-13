// Pure testable helpers for Wave E (15 Table, SQL, Reconcile, Calc, Text, Image, Diagram, QR, Color & Crypto Builtin Tools)

// 1. builtin.table-paste — Selective column export preserving RFC-4180 CSV cells and duplicate header indices
export type WaveETableAlign = 'left' | 'center' | 'right'
export type WaveETableFormat = 'markdown' | 'html' | 'csv' | 'tsv'

function escapeHtmlCell(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeCsvCell(text: string, delimiter: string): string {
  const needsQuote = text.includes(delimiter) || /["\r\n]/.test(text)
  return needsQuote ? `"${text.replace(/"/g, '""')}"` : text
}

export function formatSelectedTableColumns(params: {
  headers: string[]
  rows: string[][]
  selectedIndices: number[]
  align: WaveETableAlign
  format: WaveETableFormat
}): {
  text: string
  selectedHeaders: string[]
  selectedRows: string[][]
  selectedCount: number
  totalColumns: number
  rowCount: number
} {
  const totalColumns = params.headers.length
  const validIndices = Array.from(
    new Set(params.selectedIndices.filter((i) => Number.isInteger(i) && i >= 0 && i < totalColumns))
  ).sort((a, b) => a - b)

  if (validIndices.length === 0) {
    return {
      text: '',
      selectedHeaders: [],
      selectedRows: [],
      selectedCount: 0,
      totalColumns,
      rowCount: params.rows.length
    }
  }

  const selectedHeaders = validIndices.map((i) => params.headers[i] ?? '')
  const selectedRows = params.rows.map((row) => validIndices.map((i) => row[i] ?? ''))

  let text = ''
  if (params.format === 'markdown') {
    const mdRow = (cells: string[]) =>
      `| ${cells.map((c) => c.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br />')).join(' | ')} |`
    const sepToken = params.align === 'center' ? ':---:' : params.align === 'right' ? '---:' : '---'
    const sep = `| ${selectedHeaders.map(() => sepToken).join(' | ')} |`
    text = [mdRow(selectedHeaders), sep, ...selectedRows.map(mdRow)].join('\n')
  } else if (params.format === 'html') {
    const alignAttr = params.align === 'left' ? '' : ` style="text-align:${params.align}"`
    const th = selectedHeaders.map((h) => `<th${alignAttr}>${escapeHtmlCell(h)}</th>`).join('')
    const trs = selectedRows
      .map((r) => `    <tr>${r.map((c) => `<td${alignAttr}>${escapeHtmlCell(c).replace(/\r?\n/g, '<br />')}</td>`).join('')}</tr>`)
      .join('\n')
    text = `<table>\n  <thead>\n    <tr>${th}</tr>\n  </thead>\n  <tbody>\n${trs}\n  </tbody>\n</table>`
  } else {
    const delim = params.format === 'tsv' ? '\t' : ','
    text = [selectedHeaders, ...selectedRows]
      .map((r) => r.map((c) => escapeCsvCell(c, delim)).join(delim))
      .join('\n')
  }

  return {
    text,
    selectedHeaders,
    selectedRows,
    selectedCount: validIndices.length,
    totalColumns,
    rowCount: selectedRows.length
  }
}

// 2. builtin.data-converter — Conversion fidelity / round-trip diff inspector
export interface DataConversionDiffIssue {
  field: string
  kind: 'null-empty-merge' | 'leading-zero' | 'nested-flatten' | 'type-loss'
  detail: string
}

export function inspectDataConversionDiff(params: {
  sourceRows: Array<Record<string, unknown>>
  targetFormat: string
}): {
  issues: DataConversionDiffIssue[]
  summary: string
} {
  const { sourceRows, targetFormat } = params
  const issues: DataConversionDiffIssue[] = []
  const isFlatTextTarget = ['csv', 'tsv', 'markdown', 'excel'].includes(targetFormat)
  if (!sourceRows.length) {
    return { issues, summary: '当前无表格行数据可核对' }
  }

  const keys = Array.from(new Set(sourceRows.flatMap((r) => Object.keys(r))))
  for (const field of keys) {
    let hasNull = false
    let hasEmptyString = false
    let leadingZeroExample: string | null = null
    let hasNested = false
    const nonNullPrimitives = new Set<string>()

    for (const row of sourceRows) {
      if (!Object.prototype.hasOwnProperty.call(row, field)) continue
      const v = row[field]
      if (v === null) {
        hasNull = true
      } else if (v === '') {
        hasEmptyString = true
      } else if (typeof v === 'string') {
        nonNullPrimitives.add('string')
        if (/^0\d+$/.test(v) && leadingZeroExample === null) {
          leadingZeroExample = v
        }
      } else if (typeof v === 'number' || typeof v === 'boolean') {
        nonNullPrimitives.add(typeof v)
      } else if (typeof v === 'object') {
        hasNested = true
      }
    }

    if (isFlatTextTarget && hasNull && hasEmptyString) {
      issues.push({
        field,
        kind: 'null-empty-merge',
        detail: `字段「${field}」同时存在 null 与空字符串 ""，转为 ${targetFormat.toUpperCase()} 后均会输出为空单元格，无法反向区分`
      })
    } else if (isFlatTextTarget && hasNull) {
      issues.push({
        field,
        kind: 'null-empty-merge',
        detail: `字段「${field}」含 null 值，转为 ${targetFormat.toUpperCase()} 后会序列化为空文本`
      })
    }

    if (isFlatTextTarget && leadingZeroExample !== null) {
      issues.push({
        field,
        kind: 'leading-zero',
        detail: `字段「${field}」含前导零字符串（如 "${leadingZeroExample}"），在 Excel 或弱类型解析中可能被误转成数字 ${Number(leadingZeroExample)}`
      })
    }

    if (isFlatTextTarget && hasNested) {
      issues.push({
        field,
        kind: 'nested-flatten',
        detail: `字段「${field}」包含嵌套对象或数组，表格格式会将其展平或转为 JSON 字符串`
      })
    }

    if (isFlatTextTarget && nonNullPrimitives.size > 1) {
      issues.push({
        field,
        kind: 'type-loss',
        detail: `字段「${field}」混合了多种原始类型（${Array.from(nonNullPrimitives).join(' / ')}），转为纯文本列后将丢失类型差异`
      })
    }
  }

  const summary =
    issues.length === 0
      ? `核对 ${sourceRows.length} 行 × ${keys.length} 列，未发现明显的空值合并、前导零或类型丢失风险`
      : `核对 ${sourceRows.length} 行 × ${keys.length} 列，发现 ${issues.length} 项转换差异风险`

  return { issues, summary }
}

// 3. builtin.sql-escape — Per-line input audit preserving 1-based lineNo, leading zeros & quote escaping
export interface SqlEscapeAuditRow {
  lineNo: number
  rawLine: string
  pickedColumn: string
  pickedValue: string
  formattedPreview: string
  status: 'included' | 'skipped'
  skipReason?: '表头' | '空白' | '重复'
}

export function buildSqlEscapeAuditRows(
  rawInput: string,
  opts: {
    columnIndex: number
    trim: boolean
    stripOuterQuotes: boolean
    ignoreEmpty: boolean
    dedupe: boolean
    skipFirstLineHeader?: boolean
    quoteChar?: string
    quoteEscape?: 'double' | 'backslash'
    numericMode?: boolean
  }
): SqlEscapeAuditRow[] {
  if (!rawInput) return []
  const lines = rawInput.split(/\r?\n/)
  const seen = new Set<string>()
  const quote = opts.quoteChar ?? "'"
  const escapeMode = opts.quoteEscape ?? 'double'

  const stripQuotes = (s: string) => {
    if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
      return s.slice(1, -1)
    }
    return s
  }

  const formatVal = (val: string) => {
    if (opts.numericMode) return val
    if (!quote) return val
    const escaped =
      escapeMode === 'backslash'
        ? val.replace(/\\/g, '\\\\').split(quote).join(`\\${quote}`)
        : val.split(quote).join(`${quote}${quote}`)
    return `${quote}${escaped}${quote}`
  }

  return lines.map((rawLine, idx) => {
    const lineNo = idx + 1
    const cols = rawLine.includes('\t') ? rawLine.split('\t') : [rawLine]
    const colLabel =
      opts.columnIndex < 0
        ? `全部 ${cols.length} 列`
        : cols.length > 1
          ? `第 ${Math.min(opts.columnIndex + 1, cols.length)} 列`
          : '第 1 列'
    const rawPicked =
      opts.columnIndex < 0 ? rawLine : (cols[opts.columnIndex] ?? '')
    let val = opts.trim ? rawPicked.trim() : rawPicked
    if (opts.stripOuterQuotes) {
      val = stripQuotes(val)
      if (opts.trim) val = val.trim()
    }

    if (opts.skipFirstLineHeader && idx === 0) {
      return {
        lineNo,
        rawLine,
        pickedColumn: colLabel,
        pickedValue: val,
        formattedPreview: '',
        status: 'skipped',
        skipReason: '表头'
      }
    }
    if (opts.ignoreEmpty && val.length === 0) {
      return {
        lineNo,
        rawLine,
        pickedColumn: colLabel,
        pickedValue: '',
        formattedPreview: '',
        status: 'skipped',
        skipReason: '空白'
      }
    }
    if (opts.dedupe && seen.has(val)) {
      return {
        lineNo,
        rawLine,
        pickedColumn: colLabel,
        pickedValue: val,
        formattedPreview: formatVal(val),
        status: 'skipped',
        skipReason: '重复'
      }
    }
    seen.add(val)
    return {
      lineNo,
      rawLine,
      pickedColumn: colLabel,
      pickedValue: val,
      formattedPreview: formatVal(val),
      status: 'included'
    }
  })
}

// 4. builtin.sql-workbench — Batch SQL key-column validation & summary
export interface SqlBatchValidationResult {
  inputRows: number
  activeColumns: string[]
  excludedColumns: string[]
  missingKeyRows: number[]
  blockingError: string | null
}

export function validateSqlBatchRecords(params: {
  records: Array<Record<string, unknown>>
  operation: 'insert' | 'upsert' | 'update' | 'select' | 'select_in' | 'delete'
  keyCol: string
  allColumns: string[]
  excludedCols: ReadonlySet<string>
}): SqlBatchValidationResult {
  const { records, operation, keyCol, allColumns, excludedCols } = params
  const activeColumns = allColumns.filter((c) => !excludedCols.has(c))
  const excludedColumns = allColumns.filter((c) => excludedCols.has(c))
  const needsKey = operation === 'update' || operation === 'upsert' || operation === 'delete' || operation === 'select' || operation === 'select_in'
  const missingKeyRows: number[] = []

  if (needsKey) {
    records.forEach((row, idx) => {
      const val = row[keyCol]
      if (val === undefined || val === null || String(val).trim() === '') {
        missingKeyRows.push(idx + 1)
      }
    })
  }

  let blockingError: string | null = null
  if (records.length === 0) {
    blockingError = '当前数据中没有可生成的记录行'
  } else if (activeColumns.length === 0) {
    blockingError = '请至少保留一个输出字段'
  } else if (missingKeyRows.length > 0 && (operation === 'update' || operation === 'upsert' || operation === 'delete')) {
    const previewRows = missingKeyRows.slice(0, 6).map((n) => `第 ${n} 行`).join('、')
    const more = missingKeyRows.length > 6 ? ` 等共 ${missingKeyRows.length} 行` : ''
    blockingError = `${operation.toUpperCase()} 模式要求主键「${keyCol}」非空：${previewRows}${more}主键为空，已阻止生成以防误更新/误删`
  }

  return {
    inputRows: records.length,
    activeColumns,
    excludedColumns,
    missingKeyRows,
    blockingError
  }
}

// 5. builtin.list-reconcile — Provenance tracking (1-based line numbers & raw text per side)
export interface ReconcileLineHit {
  lineNo: number
  raw: string
}

export interface ReconcileProvenanceItem {
  key: string
  display: string
  leftHits: ReconcileLineHit[]
  rightHits: ReconcileLineHit[]
}

function cleanListLine(raw: string, stripQuotes: boolean): string {
  let s = raw.trim()
  if (stripQuotes) {
    s = s.replace(/^["'`[\](,;\s]+|["'`[\]),;\s]+$/g, '').trim()
  }
  return s
}

export function analyzeListReconcileProvenance(
  leftRaw: string,
  rightRaw: string,
  opts: { ignoreCase: boolean; stripQuotes: boolean }
): Map<string, ReconcileProvenanceItem> {
  const map = new Map<string, ReconcileProvenanceItem>()

  const scan = (source: string, side: 'left' | 'right') => {
    const lines = source.split(/\r?\n/)
    lines.forEach((line, idx) => {
      const cleaned = cleanListLine(line, opts.stripQuotes)
      if (!cleaned) return
      const key = opts.ignoreCase ? cleaned.toLowerCase() : cleaned
      let entry = map.get(key)
      if (!entry) {
        entry = { key, display: cleaned, leftHits: [], rightHits: [] }
        map.set(key, entry)
      }
      const hit: ReconcileLineHit = { lineNo: idx + 1, raw: line }
      if (side === 'left') entry.leftHits.push(hit)
      else entry.rightHits.push(hit)
    })
  }

  scan(leftRaw, 'left')
  scan(rightRaw, 'right')
  return map
}

export function buildReconcileProvenanceReport(params: {
  leftRaw: string
  rightRaw: string
  ignoreCase: boolean
  stripQuotes: boolean
  leftLabel?: string
  rightLabel?: string
}): string {
  const leftName = params.leftLabel || '清单 A（左侧）'
  const rightName = params.rightLabel || '清单 B（右侧）'
  const prov = analyzeListReconcileProvenance(params.leftRaw, params.rightRaw, {
    ignoreCase: params.ignoreCase,
    stripQuotes: params.stripQuotes
  })
  const items = Array.from(prov.values())
  const onlyLeft = items.filter((i) => i.leftHits.length > 0 && i.rightHits.length === 0)
  const onlyRight = items.filter((i) => i.rightHits.length > 0 && i.leftHits.length === 0)
  const shared = items.filter((i) => i.leftHits.length > 0 && i.rightHits.length > 0)
  const diffCount = shared.filter((i) => i.leftHits.length !== i.rightHits.length)

  const fmtLines = (hits: ReconcileLineHit[]) =>
    hits.length > 0 ? hits.map((h) => `L${h.lineNo}`).join(', ') : '—'

  const lines = [
    `### 清单核对报告（${leftName} vs ${rightName}）`,
    '',
    `- 仅 ${leftName}：${onlyLeft.length} 项`,
    `- 仅 ${rightName}：${onlyRight.length} 项`,
    `- 两侧共有：${shared.length} 项（其中出现次数不同 ${diffCount.length} 项）`,
    '',
    `| 值 | ${leftName}（次数 / 行号） | ${rightName}（次数 / 行号） | 归类 |`,
    '| --- | --- | --- | --- |'
  ]

  for (const item of items) {
    const tag =
      item.leftHits.length > 0 && item.rightHits.length === 0
        ? `仅 ${leftName}`
        : item.rightHits.length > 0 && item.leftHits.length === 0
          ? `仅 ${rightName}`
          : item.leftHits.length !== item.rightHits.length
            ? '次数差异'
            : '共有'
    lines.push(
      `| \`${item.display.replace(/\|/g, '\\|')}\` | ${item.leftHits.length} 次 (${fmtLines(item.leftHits)}) | ${item.rightHits.length} 次 (${fmtLines(item.rightHits)}) | ${tag} |`
    )
  }

  return lines.join('\n')
}

// 6. builtin.amount-tax — Non-fatal line-numbered batch tax calculator (exact BigInt cents)
function toMinorUnitsBigInt(raw: string, allowCurrency: boolean): bigint | null {
  let s = raw.trim()
  if (allowCurrency) {
    s = s.replace(/^[¥￥]\s*/, '').replace(/,/g, '').replace(/\s+/g, '')
  }
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(s)) return null
  const neg = s.startsWith('-')
  const unsigned = neg ? s.slice(1) : s
  const [intPart, decPart = ''] = unsigned.split('.')
  const cents = BigInt(intPart) * 100n + BigInt(decPart.padEnd(2, '0'))
  return neg ? -cents : cents
}

function roundHalfUpBigInt(numerator: bigint, denominator: bigint): bigint {
  const neg = (numerator < 0n) !== (denominator < 0n)
  const a = numerator < 0n ? -numerator : numerator
  const b = denominator < 0n ? -denominator : denominator
  const q = (a + b / 2n) / b
  return neg ? -q : q
}

function formatCents(cents: bigint): string {
  const neg = cents < 0n
  const abs = neg ? -cents : cents
  const yuan = abs / 100n
  const rem = abs % 100n
  return `${neg ? '-' : ''}${yuan.toString()}.${rem.toString().padStart(2, '0')}`
}

export interface LenientBatchTaxValidRow {
  lineNo: number
  label: string
  net: string
  tax: string
  gross: string
  netCents: bigint
  grossCents: bigint
}

export interface LenientBatchTaxInvalidRow {
  lineNo: number
  raw: string
  reason: string
}

export interface LenientBatchTaxResult {
  rateOk: boolean
  rateError?: string
  validRows: LenientBatchTaxValidRow[]
  invalidRows: LenientBatchTaxInvalidRow[]
  subtotal: {
    count: number
    net: string
    tax: string
    gross: string
  }
  hasErrors: boolean
  formalReportMarkdown: string
}

export function parseBatchTaxLenient(source: string, rate: string, grossInput: boolean): LenientBatchTaxResult {
  const bps = /^\d{1,3}(?:\.\d{1,2})?$/.test(rate.trim()) ? toMinorUnitsBigInt(rate, false) : null
  if (bps === null || bps > 10_000n) {
    return {
      rateOk: false,
      rateError: '税率须为 0 至 100%，最多保留 2 位小数',
      validRows: [],
      invalidRows: [],
      subtotal: { count: 0, net: '0.00', tax: '0.00', gross: '0.00' },
      hasErrors: true,
      formalReportMarkdown: ''
    }
  }

  const rawLines = source.split(/\r\n?|\n/)
  const validRows: LenientBatchTaxValidRow[] = []
  const invalidRows: LenientBatchTaxInvalidRow[] = []
  let totalNet = 0n
  let totalGross = 0n

  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = i + 1
    const line = rawLines[i].trim()
    if (!line) continue

    let label = `第 ${lineNo} 行`
    let amount = toMinorUnitsBigInt(line, true)
    if (amount === null) {
      const match = /^(.+?)(?:(?:[\s:：,\t]+)([-]?[¥￥]?\s*\S+)|([¥￥]\s*\S+))$/.exec(line)
      if (match) {
        const rawLabel = match[1].trim().replace(/[:：,\t]+$/, '').trim()
        if (rawLabel) label = rawLabel
        amount = toMinorUnitsBigInt(match[2] ?? match[3], true)
      }
    }

    if (amount === null) {
      invalidRows.push({
        lineNo,
        raw: line,
        reason: '未识别出有效金额（支持纯数字、¥ 前缀或「项目名 金额」，最多 2 位小数）'
      })
      continue
    }

    const netCents = grossInput ? roundHalfUpBigInt(amount * 10_000n, 10_000n + bps) : amount
    const grossCents = grossInput ? amount : amount + roundHalfUpBigInt(amount * bps, 10_000n)
    totalNet += netCents
    totalGross += grossCents
    validRows.push({
      lineNo,
      label,
      net: formatCents(netCents),
      tax: formatCents(grossCents - netCents),
      gross: formatCents(grossCents),
      netCents,
      grossCents
    })
  }

  const subtotal = {
    count: validRows.length,
    net: formatCents(totalNet),
    tax: formatCents(totalGross - totalNet),
    gross: formatCents(totalGross)
  }

  const hasErrors = invalidRows.length > 0
  let formalReportMarkdown = ''
  if (!hasErrors && validRows.length > 0) {
    const modeLabel = grossInput ? '已知含税 → 反算未税' : '已知未税 → 正算含税'
    const lines = [
      '### 批量金额与税额正式汇总',
      '',
      `- 计税口径：${modeLabel}`,
      `- 税率：${rate.trim()}%`,
      '- 舍入规则：逐行四舍五入至分（0.01 元）后汇总',
      '',
      '| 行号 | 项目 | 未税金额 | 税额 | 含税金额 |',
      '| ---: | --- | ---: | ---: | ---: |',
      ...validRows.map((r) => `| L${r.lineNo} | ${r.label.replace(/\|/g, '\\|')} | ¥${r.net} | ¥${r.tax} | ¥${r.gross} |`),
      `| **合计** | **共 ${subtotal.count} 笔** | **¥${subtotal.net}** | **¥${subtotal.tax}** | **¥${subtotal.gross}** |`
    ]
    formalReportMarkdown = lines.join('\n')
  }

  return {
    rateOk: true,
    validRows,
    invalidRows,
    subtotal,
    hasErrors,
    formalReportMarkdown
  }
}

// 7. builtin.calc-converter — Transitive variable dependency extractor for scratchpad calculation
export interface ScratchpadEvalLineLike {
  lineNumber: number
  raw: string
  variable?: string
  value: number | null
  formatted: string
  error?: string
}

export function extractScratchpadDependencyTrace(
  lines: readonly ScratchpadEvalLineLike[],
  targetLineNumber: number
):
  | { ok: true; includedLineNumbers: number[]; markdown: string }
  | { ok: false; errorLineNumber: number; error: string } {
  const targetIdx = lines.findIndex((l) => l.lineNumber === targetLineNumber)
  if (targetIdx < 0) {
    return { ok: false, errorLineNumber: targetLineNumber, error: '未找到目标计算行' }
  }
  const target = lines[targetIdx]
  if (target.error) {
    return { ok: false, errorLineNumber: target.lineNumber, error: `第 ${target.lineNumber} 行存在错误：${target.error}` }
  }
  if (target.value === null || !target.formatted) {
    return { ok: false, errorLineNumber: target.lineNumber, error: `第 ${target.lineNumber} 行没有有效计算结果` }
  }

  // Extract RHS expression of a line (strip variable assignment prefix and trailing comment)
  const extractExpr = (raw: string): string => {
    const noComment = raw.replace(/\/\/.*$/, '').trim()
    const assignMatch = /^([\p{L}_][\p{L}\p{N}_]*)\s*=(?!=)\s*(.*)$/u.exec(noComment)
    return assignMatch ? assignMatch[2] : noComment
  }

  const extractTokens = (expr: string): string[] => {
    const matches = expr.match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? []
    return matches
  }

  const includedIndices = new Set<number>([targetIdx])
  const queue: number[] = [targetIdx]

  while (queue.length > 0) {
    const idx = queue.shift()!
    const line = lines[idx]
    if (line.error) {
      return { ok: false, errorLineNumber: line.lineNumber, error: `依赖行第 ${line.lineNumber} 行有误：${line.error}` }
    }
    const expr = extractExpr(line.raw)
    const tokens = extractTokens(expr)
    for (const token of tokens) {
      if (token === 'prev') {
        for (let j = idx - 1; j >= 0; j--) {
          if (lines[j].value !== null || lines[j].error) {
            if (lines[j].error) {
              return { ok: false, errorLineNumber: lines[j].lineNumber, error: `前置引用 prev（第 ${lines[j].lineNumber} 行）有误：${lines[j].error}` }
            }
            if (!includedIndices.has(j)) {
              includedIndices.add(j)
              queue.push(j)
            }
            break
          }
        }
        continue
      }
      // Look backwards for latest assignment to `token` before `idx`
      for (let j = idx - 1; j >= 0; j--) {
        if (lines[j].variable === token) {
          if (lines[j].error) {
            return { ok: false, errorLineNumber: lines[j].lineNumber, error: `依赖变量「${token}」（第 ${lines[j].lineNumber} 行）有误：${lines[j].error}` }
          }
          if (!includedIndices.has(j)) {
            includedIndices.add(j)
            queue.push(j)
          }
          break
        }
      }
    }
  }

  const sortedIndices = Array.from(includedIndices).sort((a, b) => a - b)
  const includedLineNumbers = sortedIndices.map((i) => lines[i].lineNumber)
  const traceLines = sortedIndices.map((i) => {
    const l = lines[i]
    return `${l.raw.trim()}  // = ${l.formatted}`
  })

  const markdown = [
    `### 计算过程摘录（结果：${target.formatted}）`,
    '',
    '```text',
    ...traceLines,
    '```'
  ].join('\n')

  return { ok: true, includedLineNumbers, markdown }
}

// 8. builtin.uuid-mock — Reformat existing mock batch without regenerating IDs
export type MockRowLike = Record<string, string | number>
export type MockFormatLike = 'lines' | 'json' | 'csv' | 'markdown' | 'sql'

export function formatMockRowsBatch(rows: readonly MockRowLike[], format: MockFormatLike, tableName: string): string {
  if (!rows.length) return ''
  const keys = Object.keys(rows[0])
  if (format === 'lines') {
    if (keys.length === 1) return rows.map((r) => String(r[keys[0]])).join('\n')
    return rows.map((r) => keys.map((k) => `${k}=${r[k]}`).join('  ')).join('\n')
  }
  if (format === 'json') {
    return JSON.stringify(rows, null, 2)
  }
  if (format === 'csv') {
    const esc = (v: string | number) => {
      const s = String(v)
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    return [keys.join(','), ...rows.map((r) => keys.map((k) => esc(r[k])).join(','))].join('\n')
  }
  if (format === 'markdown') {
    const esc = (v: string | number) => String(v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
    return [
      `| ${keys.join(' | ')} |`,
      `| ${keys.map(() => '---').join(' | ')} |`,
      ...rows.map((r) => `| ${keys.map((k) => esc(r[k])).join(' | ')} |`)
    ].join('\n')
  }
  const safeTable = (tableName || 'mock_data').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 64) || 'mock_data'
  const cols = keys.map((k) => `\`${k}\``).join(', ')
  const vals = rows.map((r) => {
    const formatted = keys.map((k) => {
      const v = r[k]
      if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '0'
      return `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`
    })
    return `  (${formatted.join(', ')})`
  })
  return `INSERT INTO \`${safeTable}\` (${cols}) VALUES\n${vals.join(',\n')};`
}

// 9. builtin.text-studio — Session baseline vs current change summary
export interface TextSessionChangeRow {
  origLineNo?: number
  newLineNo?: number
  kind: 'removed' | 'modified' | 'added'
  before?: string
  after?: string
}

export function buildTextSessionChangeSummary(
  baselineText: string,
  currentText: string,
  appliedOps: readonly string[]
): {
  beforeLines: number
  afterLines: number
  removedCount: number
  modifiedCount: number
  addedCount: number
  rows: TextSessionChangeRow[]
} {
  const orig = baselineText === '' ? [] : baselineText.split(/\r?\n/)
  const curr = currentText === '' ? [] : currentText.split(/\r?\n/)
  const rows: TextSessionChangeRow[] = []

  // Simple greedy alignment favoring exact or trimmed matches so dedupe + trim changes read intuitively
  const usedCurr = new Set<number>()
  let cursor = 0

  for (let i = 0; i < orig.length; i++) {
    const raw = orig[i]
    let matchedIdx = -1
    // First look for exact match at or after cursor
    for (let j = cursor; j < curr.length; j++) {
      if (!usedCurr.has(j) && curr[j] === raw) {
        matchedIdx = j
        break
      }
    }
    if (matchedIdx >= 0) {
      usedCurr.add(matchedIdx)
      cursor = matchedIdx + 1
      continue
    }
    // Next look for trimmed match at or after cursor (e.g., " B " -> "B")
    const trimmed = raw.trim()
    for (let j = cursor; j < curr.length; j++) {
      if (!usedCurr.has(j) && curr[j].trim() === trimmed && trimmed !== '') {
        matchedIdx = j
        break
      }
    }
    if (matchedIdx >= 0) {
      usedCurr.add(matchedIdx)
      cursor = matchedIdx + 1
      rows.push({
        origLineNo: i + 1,
        newLineNo: matchedIdx + 1,
        kind: 'modified',
        before: raw,
        after: curr[matchedIdx]
      })
      continue
    }
    rows.push({
      origLineNo: i + 1,
      kind: 'removed',
      before: raw
    })
  }

  for (let j = 0; j < curr.length; j++) {
    if (!usedCurr.has(j)) {
      rows.push({
        newLineNo: j + 1,
        kind: 'added',
        after: curr[j]
      })
    }
  }

  void appliedOps
  return {
    beforeLines: orig.length,
    afterLines: curr.length,
    removedCount: rows.filter((r) => r.kind === 'removed').length,
    modifiedCount: rows.filter((r) => r.kind === 'modified').length,
    addedCount: rows.filter((r) => r.kind === 'added').length,
    rows
  }
}

// 10. builtin.text-redact — Hit locator & secret-free audit summary
export interface RedactionLocatedHit {
  ruleKey: string
  ruleLabel: string
  start: number
  end: number
  lineNo: number
  col: number
}

function offsetLineCol(text: string, offset: number): { lineNo: number; col: number } {
  const before = text.slice(0, Math.max(0, Math.min(text.length, offset)))
  const parts = before.split('\n')
  return { lineNo: parts.length, col: parts[parts.length - 1].length + 1 }
}

export function locateRedactionMatches(
  source: string,
  opts: {
    phone?: boolean
    email?: boolean
    identity?: boolean
    bankCard?: boolean
    ip?: boolean
    secret?: boolean
    customTerms?: string
  }
): RedactionLocatedHit[] {
  if (!source) return []
  const hits: RedactionLocatedHit[] = []
  const scan = (ruleKey: string, ruleLabel: string, regex: RegExp, filter?: (m: string) => boolean) => {
    const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`
    const re = new RegExp(regex.source, flags)
    let m: RegExpExecArray | null
    while ((m = re.exec(source)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex += 1
        continue
      }
      if (filter && !filter(m[0])) continue
      const pos = offsetLineCol(source, m.index)
      hits.push({
        ruleKey,
        ruleLabel,
        start: m.index,
        end: m.index + m[0].length,
        lineNo: pos.lineNo,
        col: pos.col
      })
    }
  }

  if (opts.secret) {
    scan(
      'secret',
      '密钥/Token',
      /\b(?:sk-[a-zA-Z0-9_-]{16,}|ghp_[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16}|eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}|Bearer\s+[a-zA-Z0-9._-]{16,})\b/g
    )
  }
  if (opts.email) {
    scan('email', '邮箱', /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g)
  }
  if (opts.phone) {
    scan('phone', '手机号', /(?:\+?86[\s-]?)?1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}\b/g)
  }
  if (opts.identity) {
    scan('identity', '身份证号', /\b[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/g)
  }
  if (opts.bankCard) {
    scan('bankCard', '银行卡', /\b(?:\d{4}[\s-]?){3,4}\d{3,4}\b/g, (v) => {
      const digits = v.replace(/\D/g, '')
      return digits.length >= 16 && digits.length <= 19
    })
  }
  if (opts.ip) {
    scan('ip', 'IP 地址', /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g)
  }
  if (opts.customTerms?.trim()) {
    const terms = opts.customTerms
      .split(/[,，\n]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2)
    for (const term of terms) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      scan('custom', '自定义敏感词', new RegExp(escaped, 'g'))
    }
  }

  return hits.sort((a, b) => a.start - b.start)
}

export function buildRedactionAuditSummary(params: {
  totalHits: number
  breakdown: ReadonlyArray<{ label: string; count: number }>
  enabledRuleLabels: readonly string[]
}): string {
  const { totalHits, breakdown, enabledRuleLabels } = params
  if (totalHits === 0) {
    const ruleText = enabledRuleLabels.length > 0 ? enabledRuleLabels.join('、') : '未开启任何规则'
    return `脱敏核对摘要：未命中任何敏感项（当前已启用规则：${ruleText}）。`
  }
  const activeParts = breakdown.filter((b) => b.count > 0).map((b) => `${b.label} ${b.count} 处`)
  return `脱敏核对摘要：共遮盖 ${totalHits} 处（${activeParts.join(' · ')}）。本摘要不包含任何敏感原文。`
}

// 11. builtin.image-studio — Output freshness guard
export function isImageRenderFresh(
  output: { sourceToken: number; settingsKey: string } | null,
  currentSourceToken: number,
  currentSettingsKey: string
): boolean {
  return Boolean(output && output.sourceToken === currentSourceToken && output.settingsKey === currentSettingsKey)
}

// 12. builtin.diagram-tool — Preview freshness status
export type DiagramPreviewStatus = 'empty' | 'rendering' | 'fresh' | 'stale' | 'error'

export function resolveDiagramPreviewState(params: {
  source: string
  renderedSource: string
  hasSvg: boolean
  busy: boolean
  error: string
}): { status: DiagramPreviewStatus; label: string; canExportCurrent: boolean } {
  if (!params.source.trim()) {
    return { status: 'empty', label: '等待输入源码', canExportCurrent: false }
  }
  if (params.busy) {
    return { status: 'rendering', label: '正在刷新预览…', canExportCurrent: false }
  }
  if (params.error) {
    return {
      status: 'error',
      label: params.hasSvg ? '语法错误（画布保留上次成功预览）' : '语法错误',
      canExportCurrent: false
    }
  }
  if (!params.hasSvg || params.source !== params.renderedSource) {
    return { status: 'stale', label: '源码已修改 · 预览待刷新', canExportCurrent: false }
  }
  return { status: 'fresh', label: '预览已更新', canExportCurrent: true }
}

// 13. builtin.qr-tool — Default safe caption (never leaks Wi-Fi password) & freshness check
export function buildQrInsertDefaults(params: {
  builder: 'text' | 'wifi' | 'vcard' | 'contact'
  rawText: string
  wifiSsid: string
  vcardName: string
  contactTarget: string
  customCaption: string
}): { defaultCaption: string; securityNotice: string | null } {
  if (params.builder === 'wifi') {
    const ssid = params.wifiSsid.trim() || 'Wi-Fi'
    return {
      defaultCaption: params.customCaption.trim() || `Wi-Fi：${ssid}`,
      securityNotice: '安全提示：Wi-Fi 二维码图片本身包含所填网络凭据，请确认目标笔记可保存此信息（默认说明不含明文密码）。'
    }
  }
  if (params.builder === 'vcard') {
    return {
      defaultCaption: params.customCaption.trim() || (params.vcardName.trim() ? `名片：${params.vcardName.trim()}` : '电子名片二维码'),
      securityNotice: null
    }
  }
  if (params.builder === 'contact') {
    return {
      defaultCaption: params.customCaption.trim() || (params.contactTarget.trim() ? `联系：${params.contactTarget.trim()}` : '联系方式二维码'),
      securityNotice: null
    }
  }
  const trimmed = params.rawText.trim()
  let fallback = '二维码'
  try {
    const u = new URL(trimmed)
    fallback = u.hostname + (u.pathname && u.pathname !== '/' ? u.pathname : '')
  } catch {
    fallback = trimmed.slice(0, 32) || '二维码'
  }
  return {
    defaultCaption: params.customCaption.trim() || fallback,
    securityNotice: null
  }
}

export function isQrRenderFresh(generatedKey: string, currentKey: string, hasPreview: boolean, error: string): boolean {
  return Boolean(hasPreview && !error && generatedKey !== '' && generatedKey === currentKey)
}

// 14. builtin.color-studio — Saved WCAG contrast groups
export interface SavedContrastGroup {
  id: string
  name: string
  fgHex: string
  bgHex: string
  ratio: number
  aaLarge: boolean
  aaBody: boolean
  aaa: boolean
}

export function createSavedContrastGroup(params: {
  id: string
  name: string
  fgHex: string
  bgHex: string
  ratio: number
}): SavedContrastGroup {
  return {
    id: params.id,
    name: params.name.trim() || '未命名配色组',
    fgHex: params.fgHex.toUpperCase(),
    bgHex: params.bgHex.toUpperCase(),
    ratio: params.ratio,
    aaLarge: params.ratio >= 3,
    aaBody: params.ratio >= 4.5,
    aaa: params.ratio >= 7
  }
}

export function formatContrastGroupsMarkdown(groups: readonly SavedContrastGroup[]): string {
  if (!groups.length) return ''
  const lines = [
    '### 配色对比度规范表',
    '',
    '| 用途 | 前景色 | 背景色 | 对比度 | AA 大字 | AA 正文 | AAA |',
    '| --- | --- | --- | ---: | --- | --- | --- |'
  ]
  for (const g of groups) {
    lines.push(
      `| ${g.name.replace(/\|/g, '\\|')} | \`${g.fgHex}\` | \`${g.bgHex}\` | ${g.ratio}:1 | ${g.aaLarge ? '通过' : '未达标'} | ${g.aaBody ? '通过' : '未达标'} | ${g.aaa ? '通过' : '未达标'} |`
    )
  }
  return lines.join('\n')
}

// 15. builtin.password-crypto — Fresh AES result guard distinguishing ciphertext vs plaintext
export interface AesResultEnvelope {
  mode: 'encrypt' | 'decrypt'
  value: string
  fingerprint: string
}

export function buildAesInputFingerprint(input: string, passphrase: string): string {
  return `${input.length}:${passphrase.length}:${input}\u0000${passphrase}`
}

export function isAesEnvelopeFresh(envelope: AesResultEnvelope | null, input: string, passphrase: string): boolean {
  return Boolean(envelope && envelope.value && envelope.fingerprint === buildAesInputFingerprint(input, passphrase))
}

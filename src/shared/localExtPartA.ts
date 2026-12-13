import type { LocalExtExecutionResult, LocalExtOptions, LocalExtTableRow } from './localExtTypes'

function splitLines(input: string): string[] {
  return input.replace(/\r\n?/g, '\n').split('\n')
}

// 1. ext.json-to-java-ts — all-sample schema merge + Java DTO / TypeScript switcher
export function runJsonToJavaTs(input: string): LocalExtExecutionResult {
  const trimmed = input.trim()
  if (!trimmed) return { ok: true, output: '' }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch (err) {
    return { ok: false, output: '', error: `JSON 语法错误：${err instanceof Error ? err.message : String(err)}` }
  }

  const samples: Record<string, unknown>[] = Array.isArray(parsed)
    ? parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && !Array.isArray(x)))
    : parsed && typeof parsed === 'object'
      ? [parsed as Record<string, unknown>]
      : []

  if (samples.length === 0) {
    return { ok: false, output: '', error: '请提供 JSON 对象或对象数组' }
  }

  const total = samples.length
  interface FieldStat {
    key: string
    present: number
    nullCount: number
    types: Set<string>
    sampleValues: string[]
  }
  const map = new Map<string, FieldStat>()
  for (const obj of samples) {
    for (const [k, v] of Object.entries(obj)) {
      const st = map.get(k) ?? { key: k, present: 0, nullCount: 0, types: new Set<string>(), sampleValues: [] }
      st.present++
      if (v === null) {
        st.nullCount++
        st.types.add('null')
      } else if (Array.isArray(v)) {
        st.types.add('array')
      } else if (typeof v === 'number') {
        st.types.add(Number.isInteger(v) ? 'integer' : 'number')
      } else {
        st.types.add(typeof v)
      }
      if (st.sampleValues.length < 3) {
        st.sampleValues.push(JSON.stringify(v).slice(0, 48))
      }
      map.set(k, st)
    }
  }

  const toCamel = (s: string) => s.replace(/_+([a-zA-Z0-9])/g, (_, c: string) => c.toUpperCase())
  const tsLines = ['export interface RootDto {']
  const javaLines = ['public class RootDto {']
  const tableRows: LocalExtTableRow[] = []
  let conflictCount = 0

  for (const st of map.values()) {
    const missing = total - st.present
    const optional = missing > 0
    const nullable = st.nullCount > 0
    const nonNullTypes = Array.from(st.types).filter((t) => t !== 'null')
    const hasConflict = nonNullTypes.length > 1
    if (hasConflict) conflictCount++

    let tsType: string
    if (nonNullTypes.length === 0) {
      tsType = 'unknown'
    } else {
      const mapped = new Set(
        nonNullTypes.map((t) =>
          t === 'integer' || t === 'number'
            ? 'number'
            : t === 'array'
              ? 'unknown[]'
              : t === 'object'
                ? 'Record<string, unknown>'
                : t
        )
      )
      tsType = Array.from(mapped).join(' | ')
    }
    if (nullable) tsType = `${tsType} | null`
    const noteComment =
      nonNullTypes.length === 0
        ? ' // 非空类型待确认（样本均为 null）'
        : hasConflict
          ? ` // 混合类型：${nonNullTypes.join(' / ')}`
          : ''
    tsLines.push(`  ${st.key}${optional ? '?' : ''}: ${tsType};${noteComment}`)

    let javaType = 'Object'
    if (nonNullTypes.length === 1) {
      const t = nonNullTypes[0]
      if (t === 'string') javaType = 'String'
      else if (t === 'integer') javaType = 'Long'
      else if (t === 'number') javaType = 'BigDecimal'
      else if (t === 'boolean') javaType = 'Boolean'
      else if (t === 'array') javaType = 'List<Object>'
      else if (t === 'object') javaType = 'Map<String, Object>'
    }
    javaLines.push(`  private ${javaType} ${toCamel(st.key)};${noteComment}`)

    const statusTags: string[] = []
    if (optional) statusTags.push(`可缺失 (${missing}/${total})`)
    if (nullable) statusTags.push(`可为 null (${st.nullCount})`)
    if (nonNullTypes.length === 0) statusTags.push('非空类型待确认')
    if (hasConflict) statusTags.push(`类型冲突: ${nonNullTypes.join('/')}`)
    tableRows.push({
      id: st.key,
      cells: [st.key, `${st.present}/${total}`, Array.from(st.types).join(' | '), statusTags.join(' · ') || '稳定'],
      status: hasConflict ? 'warning' : nonNullTypes.length === 0 ? 'warning' : 'ok',
      expandDetail: `观察到的样例值：${st.sampleValues.join(' , ')}`
    })
  }
  tsLines.push('}')
  javaLines.push('}')

  const tsCode = tsLines.join('\n')
  const javaCode = javaLines.join('\n')

  return {
    ok: true,
    output: tsCode,
    language: 'typescript',
    defaultViewId: 'ts',
    badges: [
      { label: `共 ${total} 条样本 · ${map.size} 个字段`, tone: 'accent' },
      ...(conflictCount > 0 ? [{ label: `${conflictCount} 处类型冲突`, tone: 'warning' as const }] : [])
    ],
    views: [
      { id: 'ts', label: 'TypeScript', output: tsCode, language: 'typescript', copyLabel: '复制 TypeScript' },
      { id: 'java', label: 'Java DTO', output: javaCode, language: 'java', copyLabel: '复制 Java DTO' }
    ],
    table: {
      headers: ['字段', '出现次数', '观察类型', '状态说明'],
      rows: tableRows,
      kind: 'info'
    }
  }
}

// 2. ext.excel-two-col-case — customizable column name + duplicate code conflict guard
export function runExcelTwoColCase(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  const lines = splitLines(input)
  const colName = (opts.caseColumnName?.trim() || 'bill_type').replace(/[^a-zA-Z0-9_.$]/g, '') || 'bill_type'
  const entries: Array<{ line: number; code: string; label: string }> = []
  const byCode = new Map<string, Array<{ line: number; label: string }>>()

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim()
    if (!raw) continue
    const parts = raw.includes('\t') ? raw.split('\t') : raw.split(/[,，]/)
    if (parts.length < 2) {
      return { ok: false, output: '', error: `第 ${i + 1} 行缺少两列映射（请用制表符或逗号分隔编码与名称）` }
    }
    const code = parts[0].trim()
    const label = parts.slice(1).join(',').trim()
    if (!code) continue
    entries.push({ line: i + 1, code, label })
    const list = byCode.get(code) ?? []
    list.push({ line: i + 1, label })
    byCode.set(code, list)
  }

  if (entries.length === 0) return { ok: true, output: '' }

  const conflicts: NonNullable<LocalExtExecutionResult['conflicts']> = []
  const deduped: Array<{ line: number; code: string; label: string }> = []
  const seenExact = new Set<string>()

  for (const [code, list] of byCode.entries()) {
    const distinctLabels = Array.from(new Set(list.map((x) => x.label)))
    if (distinctLabels.length > 1) {
      const lineNums = list.map((x) => x.line)
      conflicts.push({
        id: `dup-${code}`,
        line: lineNums[0],
        message: `编码「${code}」在第 ${lineNums.join('、')} 行映射到不同名称：${distinctLabels.join(' / ')}`
      })
    }
  }

  for (const e of entries) {
    const key = `${e.code}::${e.label}`
    if (!seenExact.has(key)) {
      seenExact.add(key)
      deduped.push(e)
    }
  }

  const tableRows: LocalExtTableRow[] = entries.map((e) => {
    const list = byCode.get(e.code) ?? []
    const isConflict = new Set(list.map((x) => x.label)).size > 1
    return {
      id: `line-${e.line}`,
      cells: [`L${e.line}`, e.code, e.label, isConflict ? '冲突' : '正常'],
      status: isConflict ? 'danger' : 'ok'
    }
  })

  if (conflicts.length > 0) {
    return {
      ok: true,
      output: '',
      language: 'sql',
      conflicts,
      blockingConflict: true,
      badges: [{ label: `发现 ${conflicts.length} 处重复编码冲突`, tone: 'danger' }],
      table: { headers: ['原行', '编码', '映射名称', '状态'], rows: tableRows, kind: 'info' }
    }
  }

  const escSql = (s: string) => s.replace(/'/g, "''")
  const isNumericCode = (c: string) => /^-?\d+(?:\.\d+)?$/.test(c) && !/^0\d+/.test(c)
  const whenLines = deduped.map((e) => {
    const cond = isNumericCode(e.code) ? e.code : `'${escSql(e.code)}'`
    return `  WHEN ${cond} THEN '${escSql(e.label)}'`
  })
  const sql = `CASE ${colName}\n${whenLines.join('\n')}\n  ELSE '未知'\nEND`

  return {
    ok: true,
    output: sql,
    language: 'sql',
    badges: [
      { label: `映射字段：${colName}`, tone: 'accent' },
      { label: `${deduped.length} 条分支`, tone: 'success' }
    ],
    table: { headers: ['原行', '编码', '映射名称', '状态'], rows: tableRows, kind: 'info' }
  }
}

// 3. ext.uuid-batch — shared generated batch between UUID and 32-char hex + 200 limit
export function generateUuidBatch(count: number): string[] {
  const out: string[] = []
  const cryptoObj = globalThis.crypto
  for (let i = 0; i < count; i++) {
    if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
      out.push(cryptoObj.randomUUID())
    } else {
      const bytes = new Uint8Array(16)
      cryptoObj.getRandomValues(bytes)
      bytes[6] = (bytes[6] & 0x0f) | 0x40
      bytes[8] = (bytes[8] & 0x3f) | 0x80
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
      out.push(`${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`)
    }
  }
  return out
}

export function runUuidBatch(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  const trimmed = input.trim()
  const parsedNum = trimmed === '' ? 5 : Number(trimmed)
  if (!Number.isInteger(parsedNum) || parsedNum < 1) {
    return { ok: false, output: '', error: '请输入 1 到 200 之间的正整数数量' }
  }
  if (parsedNum > 200) {
    return {
      ok: false,
      output: '',
      error: `请求数量 ${parsedNum} 超出单次上限 200，请将数量调整至 200 以内`
    }
  }
  const batch =
    opts.uuidSeedBatch && opts.uuidSeedBatch.length === parsedNum
      ? opts.uuidSeedBatch
      : generateUuidBatch(parsedNum)
  const standard = batch.join('\n')
  const compact32 = batch.map((u) => u.replace(/-/g, '')).join('\n')
  return {
    ok: true,
    output: standard,
    language: 'text',
    defaultViewId: 'uuid',
    badges: [{ label: `当前批次 ${parsedNum} / 上限 200`, tone: 'accent' }],
    views: [
      { id: 'uuid', label: '标准 UUID', output: standard, language: 'text', copyLabel: '复制标准 UUID' },
      { id: 'hex32', label: '32 位无连字符', output: compact32, language: 'text', copyLabel: '复制 32 位 ID' }
    ]
  }
}

// 4. ext.log-extract-ids — ID / count / first line + expandable occurrences + pure vs sourced copy
export function runLogExtractIds(input: string): LocalExtExecutionResult {
  const lines = splitLines(input)
  if (!input.trim()) return { ok: true, output: '' }
  const idRegex = /\b(?:[A-Z]{2,6}[-_]?\d{4,18}|\d{12,20})\b/g
  const map = new Map<string, Array<{ line: number; text: string }>>()

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const matches = line.match(idRegex)
    if (!matches) continue
    for (const id of matches) {
      const arr = map.get(id) ?? []
      arr.push({ line: i + 1, text: line.trim() })
      map.set(id, arr)
    }
  }

  if (map.size === 0) {
    return {
      ok: true,
      output: '',
      summaryNote:
        '未识别到单号。当前识别规则：2–6 位大写字母前缀 + 4–18 位数字（如 SO2026001、PO-2026002），或 12–20 位纯数字单号。',
      badges: [{ label: '命中 0 个单号', tone: 'warning' }]
    }
  }

  const pureIds = Array.from(map.keys()).join('\n')
  const withSources = Array.from(map.entries())
    .map(([id, occ]) => `${id}\t(${occ.length} 次 · 行 ${occ.map((o) => `L${o.line}`).join(', ')})`)
    .join('\n')

  const tableRows: LocalExtTableRow[] = Array.from(map.entries()).map(([id, occ]) => ({
    id,
    cells: [id, String(occ.length), `L${occ[0].line}`],
    status: occ.length > 1 ? 'warning' : 'ok',
    expandDetail: occ.map((o) => `L${o.line}: ${o.text}`).join('\n')
  }))

  return {
    ok: true,
    output: pureIds,
    language: 'text',
    defaultViewId: 'pure',
    badges: [{ label: `共 ${map.size} 个唯一单号`, tone: 'accent' }],
    views: [
      { id: 'pure', label: '纯单号列表', output: pureIds, language: 'text', copyLabel: '复制纯单号' },
      { id: 'sourced', label: '带来源行记录', output: withSources, language: 'text', copyLabel: '复制带来源记录' }
    ],
    table: {
      headers: ['单号', '次数', '首个来源行'],
      rows: tableRows,
      kind: 'info'
    }
  }
}

// 5. ext.line-dedupe-sort — ascending vs preserve first-seen order + blank/dup stats separate from output
export function runLineDedupeSort(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  if (!input.trim()) return { ok: true, output: '' }
  const rawLines = splitLines(input)
  let blankCount = 0
  let dupCount = 0
  const seen = new Set<string>()
  const uniqueInOrder: string[] = []

  for (const raw of rawLines) {
    const cleaned = raw.trim()
    if (!cleaned) {
      blankCount++
      continue
    }
    if (seen.has(cleaned)) {
      dupCount++
      continue
    }
    seen.add(cleaned)
    uniqueInOrder.push(cleaned)
  }

  const finalList = opts.dedupePreserveOrder
    ? uniqueInOrder
    : [...uniqueInOrder].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
  const output = finalList.join('\n')

  return {
    ok: true,
    output,
    language: 'text',
    badges: [
      { label: `保留 ${finalList.length} 行`, tone: 'success' },
      { label: `移除空行 ${blankCount}`, tone: 'neutral' },
      { label: `移除重复 ${dupCount}`, tone: dupCount > 0 ? 'warning' : 'neutral' }
    ]
  }
}

// 6. ext.snake-to-camel — preserve leading underscores + collision detection + inline rename override
export function runSnakeToCamel(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  if (!input.trim()) return { ok: true, output: '' }
  const preserveLeading = Boolean(opts.snakePreserveLeading)
  const overrides = opts.snakeRenameOverrides ?? {}
  const lines = splitLines(input)
  const rows: Array<{ idx: number; raw: string; target: string }> = []

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim()
    if (!raw) continue
    let converted: string
    if (overrides[i] !== undefined && overrides[i].trim()) {
      converted = overrides[i].trim()
    } else {
      const leadMatch = /^(_+)/.exec(raw)
      const leading = preserveLeading && leadMatch ? leadMatch[1] : ''
      const body = raw.replace(/^_+/, '').replace(/_+$/, '')
      const parts = body.split(/_+/).filter(Boolean)
      const camel = parts
        .map((p, idx) =>
          idx === 0 ? p.toLowerCase() : p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()
        )
        .join('')
      converted = `${leading}${camel}`
    }
    rows.push({ idx: i, raw, target: converted })
  }

  const targetBuckets = new Map<string, number[]>()
  for (const r of rows) {
    const list = targetBuckets.get(r.target) ?? []
    list.push(r.idx + 1)
    targetBuckets.set(r.target, list)
  }

  const conflicts: NonNullable<LocalExtExecutionResult['conflicts']> = []
  for (const [target, lineNums] of targetBuckets.entries()) {
    if (lineNums.length > 1) {
      conflicts.push({
        id: `col-${target}`,
        line: lineNums[0],
        message: `第 ${lineNums.join('、')} 行映射到相同目标名「${target}」，请在下方改名后使用`
      })
    }
  }

  const tableRows: LocalExtTableRow[] = rows.map((r) => {
    const collided = (targetBuckets.get(r.target)?.length ?? 0) > 1
    return {
      id: String(r.idx),
      cells: [`L${r.idx + 1}`, r.raw, r.target],
      status: collided ? 'danger' : 'ok',
      editableValue: r.target,
      metaKey: String(r.idx)
    }
  })

  return {
    ok: true,
    output: conflicts.length > 0 ? '' : rows.map((r) => r.target).join('\n'),
    language: 'text',
    conflicts,
    blockingConflict: conflicts.length > 0,
    badges: [
      { label: `共 ${rows.length} 个字段`, tone: 'accent' },
      ...(conflicts.length > 0 ? [{ label: `${conflicts.length} 处目标名冲突`, tone: 'danger' as const }] : [])
    ],
    table: {
      headers: ['原行', '原字段名', '目标小驼峰（可点改）'],
      rows: tableRows,
      kind: 'rename-target'
    }
  }
}

// 7. ext.camel-to-snake — acronym-aware word splitter (userID -> user_id, HTTPServerURL -> http_server_url, line2Count -> line2_count)
export function splitCamelWords(ident: string): string[] {
  const cleaned = ident.trim()
  if (!cleaned) return []
  const spaced = cleaned
    // HTTPServer -> HTTP Server
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    // userID -> user ID, line2Count -> line2 Count
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-\s_]+/g, ' ')
    .trim()
  return spaced.split(' ').filter(Boolean)
}

export function runCamelToSnake(input: string): LocalExtExecutionResult {
  if (!input.trim()) return { ok: true, output: '' }
  const lines = splitLines(input)
  const items: Array<{ line: number; raw: string; words: string[]; snake: string }> = []
  const buckets = new Map<string, number[]>()

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim()
    if (!raw) continue
    const words = splitCamelWords(raw)
    const snake = words.map((w) => w.toLowerCase()).join('_')
    items.push({ line: i + 1, raw, words, snake })
    const b = buckets.get(snake) ?? []
    b.push(i + 1)
    buckets.set(snake, b)
  }

  const conflicts: NonNullable<LocalExtExecutionResult['conflicts']> = []
  for (const [snake, lineNums] of buckets.entries()) {
    if (lineNums.length > 1) {
      conflicts.push({
        id: `snake-${snake}`,
        line: lineNums[0],
        message: `第 ${lineNums.join('、')} 行同时生成「${snake}」`
      })
    }
  }

  return {
    ok: true,
    output: items.map((x) => x.snake).join('\n'),
    language: 'text',
    conflicts,
    badges: [{ label: `共 ${items.length} 个字段`, tone: 'accent' }],
    table: {
      headers: ['原名', '识别到的词', '目标下划线字段'],
      rows: items.map((x) => ({
        id: `L${x.line}`,
        cells: [x.raw, x.words.join(' · '), x.snake],
        status: (buckets.get(x.snake)?.length ?? 0) > 1 ? 'warning' : 'ok'
      })),
      kind: 'info'
    }
  }
}

// 8. ext.base64-encode — UTF-8 byte count, trailing newline badge, single-line output, verify handoff
export function runBase64Encode(input: string): LocalExtExecutionResult {
  if (input.length === 0) return { ok: true, output: '' }
  const bytes = new TextEncoder().encode(input)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  const encoded = btoa(bin)
  const hasTrailingNewline = /\r?\n$/.test(input)

  return {
    ok: true,
    output: encoded,
    language: 'text',
    badges: [
      { label: `UTF-8 共 ${bytes.length} 字节`, tone: 'accent' },
      ...(hasTrailingNewline ? [{ label: '含末尾换行符', tone: 'warning' as const }] : [{ label: '无末尾换行', tone: 'neutral' as const }])
    ],
    handoffAction: {
      label: '在 Base64 解码中核对',
      targetPluginId: 'ext.base64-decode',
      text: encoded
    }
  }
}

// 9. ext.base64-decode — syntax error position vs binary non-UTF-8 detection (blocks note insert on binary)
export function runBase64Decode(input: string): LocalExtExecutionResult {
  const cleaned = input.replace(/\s+/g, '')
  if (!cleaned) return { ok: true, output: '' }
  const badIdx = cleaned.search(/[^A-Za-z0-9+/=_-]/)
  if (badIdx >= 0) {
    return {
      ok: false,
      output: '',
      error: `Base64 语法错误：第 ${badIdx + 1} 个字符「${cleaned[badIdx]}」是非法字符`
    }
  }
  const normalized = cleaned.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized.length % 4 === 0 ? normalized : normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  let bin: string
  try {
    bin = atob(padded)
  } catch {
    return { ok: false, output: '', error: 'Base64 长度或填充位（=）不合法，请检查输入' }
  }
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)

  const hexPreview = Array.from(bytes.slice(0, 64), (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')
  try {
    const decodedText = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return {
      ok: true,
      output: decodedText,
      language: 'text',
      badges: [{ label: `UTF-8 文本 · ${bytes.length} 字节`, tone: 'success' }]
    }
  } catch {
    const binarySummary = `[二进制数据 · 共 ${bytes.length} 字节 · 非有效 UTF-8 文本]\nHEX 预览：${hexPreview}${bytes.length > 64 ? ' …' : ''}`
    return {
      ok: true,
      output: binarySummary,
      language: 'text',
      binaryPreview: { bytes: bytes.length, hexPreview },
      views: [
        {
          id: 'hex',
          label: '十六进制预览（不可插为文本）',
          output: hexPreview,
          language: 'text',
          copyLabel: '复制 HEX',
          allowInsert: false
        }
      ],
      badges: [{ label: `二进制数据 (${bytes.length} B) · 非 UTF-8`, tone: 'warning' }],
      summaryNote: '解码结果为非 UTF-8 二进制字节，仅提供十六进制预览，不作为纯文本插入笔记。'
    }
  }
}

// 10. ext.url-decode — component vs form (+ -> space) + multi-layer decode with depth & malformed % position
export function runUrlDecode(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  if (!input) return { ok: true, output: '' }
  const formMode = Boolean(opts.urlDecodeFormMode)
  const depth = Math.max(1, Math.min(10, opts.urlDecodeDepth ?? 1))
  let current = input

  for (let layer = 1; layer <= depth; layer++) {
    const source = formMode ? current.replace(/\+/g, ' ') : current
    // Validate %XX sequences with exact offset before calling decodeURIComponent
    for (let i = 0; i < source.length; i++) {
      if (source[i] === '%') {
        const hex = source.slice(i + 1, i + 3)
        if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
          return {
            ok: false,
            output: '',
            error: `第 ${layer} 层解码失败：位置 ${i + 1} 处存在残缺的百分号编码「${source.slice(i, i + 3)}」`
          }
        }
      }
    }
    try {
      current = decodeURIComponent(source)
    } catch {
      return {
        ok: false,
        output: '',
        error: `第 ${layer} 层解码失败：包含无效的 UTF-8 百分号字节序列`
      }
    }
  }

  const stillEncoded = /%[0-9a-fA-F]{2}/.test(current)
  return {
    ok: true,
    output: current,
    language: 'text',
    badges: [
      { label: formMode ? '表单值模式（+ 转空格）' : '普通组件模式（保留 +）', tone: 'accent' },
      { label: `已解码 ${depth} 层`, tone: 'neutral' },
      ...(stillEncoded ? [{ label: '检测到仍含百分号编码，可再解一层', tone: 'warning' as const }] : [])
    ]
  }
}

// 11. ext.lines-to-todo — preserve existing checkbox state + explicit dedupe + keep indentation
export function runLinesToTodo(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  if (!input.trim()) return { ok: true, output: '' }
  const preserveExisting = opts.todoPreserveExisting !== false
  const dedupe = Boolean(opts.todoDedupe)
  const lines = splitLines(input)
  const seen = new Set<string>()
  const out: string[] = []
  let skippedDups = 0

  for (const raw of lines) {
    if (!raw.trim()) continue
    const indentMatch = /^(\s*)/.exec(raw)
    const indent = indentMatch ? indentMatch[1] : ''
    const rest = raw.slice(indent.length)

    let formatted: string
    const existingTodo = /^[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(rest)
    if (existingTodo && preserveExisting) {
      const mark = existingTodo[1] === ' ' ? ' ' : 'x'
      formatted = `${indent}- [${mark}] ${existingTodo[2].trim()}`
    } else {
      const cleaned = rest.replace(/^[-*+]\s+(?:\[[ xX]\]\s+)?/, '').replace(/^\d+\.\s+/, '').trim()
      formatted = `${indent}- [ ] ${cleaned}`
    }

    if (dedupe) {
      const normKey = formatted.trim().toLowerCase()
      if (seen.has(normKey)) {
        skippedDups++
        continue
      }
      seen.add(normKey)
    }
    out.push(formatted)
  }

  return {
    ok: true,
    output: out.join('\n'),
    language: 'markdown',
    badges: [
      { label: `共 ${out.length} 条待办`, tone: 'success' },
      ...(dedupe ? [{ label: `已合并重复 ${skippedDups} 条`, tone: 'neutral' as const }] : [{ label: '保留重复项', tone: 'neutral' as const }])
    ]
  }
}

// 12. ext.jwt-decoder — prominent unverified badge + Local/UTC + safe summary copy (no token/sub)
export function runJwtDecoder(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  const token = input.trim().replace(/^Bearer\s+/i, '').trim()
  if (!token) return { ok: true, output: '' }
  const parts = token.split('.')
  if (parts.length !== 3) {
    return { ok: false, output: '', error: 'JWT 格式应为 header.payload.signature 三段 Base64URL 字符串' }
  }
  const decodePart = (seg: string) => {
    const b64 = seg.replace(/-/g, '+').replace(/_/g, '/')
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
    const bin = atob(pad)
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
    return JSON.parse(new TextDecoder('utf-8').decode(bytes)) as Record<string, unknown>
  }
  let header: Record<string, unknown>
  let payload: Record<string, unknown>
  try {
    header = decodePart(parts[0])
    payload = decodePart(parts[1])
  } catch {
    return { ok: false, output: '', error: 'JWT Header 或 Payload 无法解析为合法 JSON' }
  }

  const useUtc = Boolean(opts.jwtUseUtc)
  const fmtEpoch = (sec: unknown) => {
    if (typeof sec !== 'number' || !Number.isFinite(sec)) return '未设置'
    const d = new Date(sec * 1000)
    return useUtc ? d.toISOString().replace('T', ' ').replace('.000Z', ' UTC') : d.toLocaleString('zh-CN', { hour12: false })
  }

  const nowSec = Math.floor(Date.now() / 1000)
  const exp = typeof payload.exp === 'number' ? payload.exp : null
  const nbf = typeof payload.nbf === 'number' ? payload.nbf : null
  const expiryStatus =
    exp === null
      ? '无过期时间 (exp 未设置)'
      : exp < nowSec
        ? `已过期（${fmtEpoch(exp)}）`
        : nbf !== null && nbf > nowSec
          ? `尚未生效（nbf: ${fmtEpoch(nbf)}）`
          : `尚未到期（到期：${fmtEpoch(exp)}）`

  const alg = String(header.alg ?? '未知')
  const safeSummaryLines = [
    `算法: ${alg}`,
    `签名状态: 签名未验证（离线解码不校验签名）`,
    `时间判断: ${expiryStatus}`,
    `签发时间 (iat): ${fmtEpoch(payload.iat)}`,
    `到期时间 (exp): ${fmtEpoch(payload.exp)}`,
    `载荷字段名: ${Object.keys(payload).join(', ') || '无'}`
  ]
  const safeSummary = safeSummaryLines.join('\n')
  const fullDecoded = JSON.stringify({ header, payload, signaturePresent: Boolean(parts[2]) }, null, 2)

  return {
    ok: true,
    output: safeSummary,
    language: 'text',
    defaultViewId: 'summary',
    badges: [
      { label: '签名未验证', tone: 'warning' },
      { label: exp !== null && exp < nowSec ? '已过期' : '尚未到期', tone: exp !== null && exp < nowSec ? 'danger' : 'success' },
      { label: `算法 ${alg}`, tone: 'neutral' }
    ],
    views: [
      { id: 'summary', label: '安全时间摘要（不含令牌与主体）', output: safeSummary, language: 'text', copyLabel: '复制时间摘要' },
      { id: 'full', label: '完整解码 JSON', output: fullDecoded, language: 'json', copyLabel: '复制完整解码' }
    ],
    handoffAction: {
      label: '前往本地 JWT 工作台验签',
      targetPluginId: 'builtin.jwt-inspector',
      text: token
    }
  }
}

// 13. ext.cron-offline — explicit 5/6-field order, timezone, base instant, exact field error
function expandCronField(field: string, min: number, max: number, fieldLabel: string): number[] {
  const out = new Set<number>()
  for (const part of field.split(',')) {
    const [rangePart, stepPart] = part.split('/')
    const step = stepPart !== undefined ? Number(stepPart) : 1
    if (!Number.isInteger(step) || step <= 0) {
      throw new Error(`${fieldLabel}步长「${stepPart}」无效`)
    }
    let start: number
    let end: number
    if (rangePart === '*' || rangePart === '?') {
      start = min
      end = max
    } else if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-').map(Number)
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < min || b > max || a > b) {
        throw new Error(`${fieldLabel}范围「${rangePart}」超出允许范围 ${min}-${max}`)
      }
      start = a
      end = b
    } else {
      const v = Number(rangePart)
      if (!Number.isInteger(v) || v < min || v > max) {
        throw new Error(`${fieldLabel}值「${rangePart}」超出允许范围 ${min}-${max}`)
      }
      start = v
      end = stepPart !== undefined ? max : v
    }
    for (let v = start; v <= end; v += step) out.add(v)
  }
  return Array.from(out).sort((a, b) => a - b)
}

export function runCronOffline(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  const expr = input.trim().replace(/\s+/g, ' ')
  if (!expr) return { ok: true, output: '' }
  const parts = expr.split(' ')
  if (parts.length !== 5 && parts.length !== 6) {
    return {
      ok: false,
      output: '',
      error: `Cron 表达式需为 5 字段（分 时 日 月 周）或 6 字段（秒 分 时 日 月 周），当前共 ${parts.length} 段`
    }
  }
  const hasSeconds = parts.length === 6
  const tz = opts.cronTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'

  let secSet: Set<number>
  let minSet: Set<number>
  let hourSet: Set<number>
  let domSet: Set<number>
  let monSet: Set<number>
  let dowSet: Set<number>
  try {
    secSet = new Set(hasSeconds ? expandCronField(parts[0], 0, 59, '秒字段') : [0])
    const off = hasSeconds ? 1 : 0
    minSet = new Set(expandCronField(parts[off], 0, 59, '分钟字段'))
    hourSet = new Set(expandCronField(parts[off + 1], 0, 23, '小时字段'))
    domSet = new Set(expandCronField(parts[off + 2], 1, 31, '日期字段'))
    monSet = new Set(expandCronField(parts[off + 3], 1, 12, '月份字段'))
    dowSet = new Set(expandCronField(parts[off + 4], 0, 7, '星期字段').map((d) => (d === 7 ? 0 : d)))
  } catch (err) {
    return { ok: false, output: '', error: err instanceof Error ? err.message : String(err) }
  }

  const baseDate = opts.cronBaseIso ? new Date(opts.cronBaseIso) : new Date()
  if (Number.isNaN(baseDate.getTime())) {
    return { ok: false, output: '', error: '推算基准时间无效' }
  }

  const dtf = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })
  const dowMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
  const readParts = (d: Date) => {
    const map: Record<string, string> = {}
    for (const p of dtf.formatToParts(d)) {
      if (p.type !== 'literal') map[p.type] = p.value
    }
    const hour = Number(map.hour) === 24 ? 0 : Number(map.hour)
    return {
      year: Number(map.year),
      month: Number(map.month),
      day: Number(map.day),
      hour,
      minute: Number(map.minute),
      second: Number(map.second),
      dow: dowMap[map.weekday] ?? 0,
      formatted: `${map.year}-${map.month}-${map.day} ${String(hour).padStart(2, '0')}:${map.minute}:${map.second}`
    }
  }

  const hits: string[] = []
  const stepMs = hasSeconds && secSet.size > 1 ? 1000 : 60_000
  let cursorMs = Math.floor(baseDate.getTime() / stepMs) * stepMs + stepMs
  const maxSteps = hasSeconds && secSet.size > 1 ? 86400 * 3 : 60 * 24 * 366
  for (let i = 0; i < maxSteps && hits.length < 5; i++) {
    const p = readParts(new Date(cursorMs))
    if (
      monSet.has(p.month) &&
      domSet.has(p.day) &&
      dowSet.has(p.dow) &&
      hourSet.has(p.hour) &&
      minSet.has(p.minute) &&
      (!hasSeconds || secSet.has(p.second))
    ) {
      hits.push(p.formatted)
    }
    cursorMs += stepMs
  }

  const baseFormatted = readParts(baseDate).formatted
  const orderLabel = hasSeconds ? '6 字段（秒 分 时 日 月 周）' : '5 字段（分 时 日 月 周）'
  const lines = [
    `表达式：${expr}`,
    `字段顺序：${orderLabel}`,
    `解释时区：${tz} · 基准时刻：${baseFormatted}`,
    '',
    ...(hits.length > 0
      ? ['后续触发时间：', ...hits.map((h, idx) => `${idx + 1}. ${h}`)]
      : ['在当前预览窗口内未命中触发时刻（请检查日期/月份组合，如 2 月 30 日）'])
  ]

  return {
    ok: true,
    output: lines.join('\n'),
    language: 'text',
    badges: [
      { label: orderLabel, tone: 'accent' },
      { label: `时区 ${tz}`, tone: 'neutral' }
    ],
    handoffAction: {
      label: '在 Cron 表达式工作台编辑',
      targetPluginId: 'builtin.cron-tool',
      text: expr
    }
  }
}

// 14. ext.sql-formatter — Beautify / Minify switcher preserving string literals & line comments
export function runSqlFormatter(input: string): LocalExtExecutionResult {
  const src = input.trim()
  if (!src) return { ok: true, output: '' }

  // Tokenize SQL preserving single/double quoted strings, -- line comments, /* */ block comments
  type Tok = { kind: 'string' | 'line-comment' | 'block-comment' | 'code'; text: string }
  const tokens: Tok[] = []
  let i = 0
  let buf = ''
  const flushCode = () => {
    if (buf) {
      tokens.push({ kind: 'code', text: buf })
      buf = ''
    }
  }
  while (i < src.length) {
    const ch = src[i]
    const next = src[i + 1]
    if (ch === "'" || ch === '"') {
      flushCode()
      const q = ch
      let str = q
      i++
      while (i < src.length) {
        if (src[i] === q) {
          str += q
          i++
          if (src[i] === q) {
            str += q
            i++
            continue
          }
          break
        }
        if (src[i] === '\\' && i + 1 < src.length) {
          str += src[i] + src[i + 1]
          i += 2
          continue
        }
        str += src[i++]
      }
      tokens.push({ kind: 'string', text: str })
    } else if (ch === '-' && next === '-') {
      flushCode()
      let c = ''
      while (i < src.length && src[i] !== '\n') c += src[i++]
      tokens.push({ kind: 'line-comment', text: c })
    } else if (ch === '/' && next === '*') {
      flushCode()
      let c = '/*'
      i += 2
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) c += src[i++]
      if (i < src.length) {
        c += '*/'
        i += 2
      }
      tokens.push({ kind: 'block-comment', text: c })
    } else {
      buf += src[i++]
    }
  }
  flushCode()

  const majorClauseRe =
    /\b(SELECT|FROM|WHERE|LEFT\s+JOIN|RIGHT\s+JOIN|INNER\s+JOIN|FULL\s+JOIN|JOIN|GROUP\s+BY|ORDER\s+BY|HAVING|LIMIT|UNION\s+ALL|UNION|INSERT\s+INTO|VALUES|UPDATE|SET|DELETE\s+FROM)\b/gi

  const prettyParts: string[] = []
  const miniParts: string[] = []
  for (let idx = 0; idx < tokens.length; idx++) {
    const tok = tokens[idx]
    if (tok.kind === 'string' || tok.kind === 'block-comment') {
      prettyParts.push(tok.text)
      miniParts.push(tok.text)
    } else if (tok.kind === 'line-comment') {
      prettyParts.push(`${tok.text}\n`)
      // Preserve newline after line comment so subsequent SQL clauses stay OUTSIDE the comment!
      miniParts.push(`${tok.text}\n`)
    } else {
      const normalized = tok.text.replace(/\s+/g, ' ')
      miniParts.push(normalized)
      const formatted = normalized.replace(majorClauseRe, (m) => `\n${m.toUpperCase().replace(/\s+/g, ' ')}`)
      prettyParts.push(formatted)
    }
  }

  const pretty = prettyParts
    .join('')
    .replace(/\n{2,}/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .trim()

  const minified = miniParts
    .join('')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')

  return {
    ok: true,
    output: pretty,
    language: 'sql',
    defaultViewId: 'pretty',
    views: [
      { id: 'pretty', label: '美化排版', output: pretty, language: 'sql', copyLabel: '复制美化 SQL' },
      { id: 'minify', label: '安全压缩', output: minified, language: 'sql', copyLabel: '复制压缩 SQL' }
    ]
  }
}

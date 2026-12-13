// Pure testable helpers for Wave D (9 Dev, Log & Code Builtin Tools)

// 1. builtin.json-extract — Array wildcard missing-item inspector
export type JsonFieldPresenceStatus = 'value' | 'missing' | 'null' | 'empty'

export interface JsonArrayFieldCheckRow {
  index: number
  concretePath: string
  status: JsonFieldPresenceStatus
  displayValue: string
}

export function inspectJsonArrayWildcard(
  jsonText: string,
  wildcardPath: string
):
  | { ok: true; arrayPath: string; fieldSuffix: string; rows: JsonArrayFieldCheckRow[] }
  | { ok: false; error: string } {
  let root: unknown
  try {
    root = JSON.parse(jsonText.replace(/^\uFEFF/, ''))
  } catch (err) {
    return { ok: false, error: `JSON 语法无效：${err instanceof Error ? err.message : String(err)}` }
  }
  const clean = wildcardPath.trim()
  const match = /^(\$?(?:\.[A-Za-z0-9_$-]+|\[\d+\])*)\[\*\]((?:\.[A-Za-z0-9_$-]+|\[\d+\])+)$/.exec(clean)
  if (!match) {
    return { ok: false, error: '检查缺失项仅适用于单一数组通配路径，例如 $[*].qty 或 $.data.orders[*].billNo' }
  }
  const rawArrPath = match[1] || '$'
  const arrPrefix = rawArrPath.startsWith('$') ? rawArrPath : `$${rawArrPath.startsWith('.') ? '' : '.'}${rawArrPath}`
  const fieldSuffix = match[2]

  const resolveSegs = (start: unknown, pathPart: string): { found: boolean; value: unknown } => {
    const segs = pathPart
      .replace(/^\$\.?/, '')
      .split(/\.|\[|\]/)
      .filter(Boolean)
    let cur: unknown = start
    for (const seg of segs) {
      if (cur == null || typeof cur !== 'object') return { found: false, value: undefined }
      if (Array.isArray(cur)) {
        const idx = Number(seg)
        if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return { found: false, value: undefined }
        cur = cur[idx]
      } else {
        const rec = cur as Record<string, unknown>
        if (!Object.prototype.hasOwnProperty.call(rec, seg)) return { found: false, value: undefined }
        cur = rec[seg]
      }
    }
    return { found: true, value: cur }
  }

  const arrTarget = arrPrefix === '$' ? { found: true, value: root } : resolveSegs(root, arrPrefix)
  if (!arrTarget.found || !Array.isArray(arrTarget.value)) {
    return { ok: false, error: `路径「${arrPrefix}」不是数组` }
  }

  const rows: JsonArrayFieldCheckRow[] = arrTarget.value.map((item, idx) => {
    const concretePath = `${arrPrefix}[${idx}]${fieldSuffix}`
    const resolved = resolveSegs(item, fieldSuffix)
    if (!resolved.found) {
      return { index: idx, concretePath, status: 'missing', displayValue: '（字段缺失）' }
    }
    if (resolved.value === null) {
      return { index: idx, concretePath, status: 'null', displayValue: 'null' }
    }
    if (resolved.value === '') {
      return { index: idx, concretePath, status: 'empty', displayValue: '""（空串）' }
    }
    const displayValue =
      typeof resolved.value === 'object' ? JSON.stringify(resolved.value) : String(resolved.value)
    return { index: idx, concretePath, status: 'value', displayValue }
  })

  return { ok: true, arrayPath: arrPrefix, fieldSuffix, rows }
}

// 2. builtin.log-analyzer — Single-event excerpt builder with clamped line bounds
export interface LogExcerptInputLine {
  lineNo: number
  level: string
  timestamp?: string
  raw: string
}

export function buildLogEventExcerpt(params: {
  allLines: LogExcerptInputLine[]
  targetLineNo: number
  contextCount: number
  sourceLabel?: string
  coverageNote?: string
}): {
  fromLine: number
  toLine: number
  timestamp: string
  lines: LogExcerptInputLine[]
  markdown: string
} | null {
  const { allLines, targetLineNo, contextCount, sourceLabel, coverageNote } = params
  const idx = allLines.findIndex((l) => l.lineNo === targetLineNo)
  if (idx < 0) return null
  const safeCtx = Math.max(0, Math.min(50, Math.floor(contextCount)))
  const startIdx = Math.max(0, idx - safeCtx)
  const endIdx = Math.min(allLines.length - 1, idx + safeCtx)
  const slice = allLines.slice(startIdx, endIdx + 1)
  const target = allLines[idx]
  const fromLine = slice[0].lineNo
  const toLine = slice[slice.length - 1].lineNo
  const timestamp = target.timestamp || '（无时间戳）'

  const metaParts = [`行号范围：L${fromLine}–L${toLine}（目标行 L${target.lineNo} · ${target.level}）`, `日志时间：${timestamp}`]
  if (sourceLabel) metaParts.push(`来源：${sourceLabel}`)
  if (coverageNote) metaParts.push(`覆盖范围：${coverageNote}`)

  const body = slice.map((l) => `${l.lineNo === target.lineNo ? '>' : ' '} L${l.lineNo}: ${l.raw}`).join('\n')
  const markdown = [
    `### 日志事件摘录（L${fromLine}–L${toLine}）`,
    '',
    ...metaParts.map((m) => `- ${m}`),
    '',
    '```log',
    body,
    '```'
  ].join('\n')

  return { fromLine, toLine, timestamp, lines: slice, markdown }
}

// 3. builtin.code-gen — All-sample field evidence analyzer + consistent TS / field-table synthesis
export interface CodeGenFieldEvidence {
  key: string
  present: number
  total: number
  missing: number
  nullCount: number
  observedTypes: string[]
  isMixed: boolean
  samples: string[]
}

export function analyzeJsonModelEvidence(rawJson: string): {
  ok: true
  sampleCount: number
  fields: CodeGenFieldEvidence[]
} | { ok: false; error: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson.replace(/^\uFEFF/, ''))
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'JSON 解析失败' }
  }
  const records: Record<string, unknown>[] = Array.isArray(parsed)
    ? parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && !Array.isArray(x)))
    : parsed && typeof parsed === 'object'
      ? [parsed as Record<string, unknown>]
      : []

  if (records.length === 0) {
    return { ok: false, error: '请输入 JSON 对象或对象数组以分析字段依据' }
  }

  const total = records.length
  const acc = new Map<
    string,
    { present: number; nullCount: number; types: Set<string>; samples: string[] }
  >()
  for (const rec of records) {
    for (const [k, v] of Object.entries(rec)) {
      const entry = acc.get(k) ?? { present: 0, nullCount: 0, types: new Set<string>(), samples: [] }
      entry.present++
      if (v === null) {
        entry.nullCount++
        entry.types.add('null')
      } else if (Array.isArray(v)) {
        entry.types.add('array')
      } else if (typeof v === 'number') {
        entry.types.add(Number.isInteger(v) ? 'integer' : 'number')
      } else {
        entry.types.add(typeof v)
      }
      if (entry.samples.length < 3) entry.samples.push(JSON.stringify(v).slice(0, 40))
      acc.set(k, entry)
    }
  }

  const fields: CodeGenFieldEvidence[] = Array.from(acc.entries()).map(([key, e]) => {
    const nonNull = Array.from(e.types).filter((t) => t !== 'null')
    return {
      key,
      present: e.present,
      total,
      missing: total - e.present,
      nullCount: e.nullCount,
      observedTypes: Array.from(e.types),
      isMixed: nonNull.length > 1,
      samples: e.samples
    }
  })
  return { ok: true, sampleCount: total, fields }
}

export type MixedTypeResolution = 'union' | 'string' | 'unknown'

export function generateEvidenceModelCode(params: {
  fields: CodeGenFieldEvidence[]
  target: 'ts' | 'java' | 'go' | 'python' | 'mysql' | 'markdown'
  rootName: string
  mixedOverrides?: Record<string, MixedTypeResolution>
}): string {
  const { fields, target, rootName, mixedOverrides = {} } = params
  const name = rootName.trim() || 'RootModel'
  const resolveFieldType = (f: CodeGenFieldEvidence) => {
    const nonNull = f.observedTypes.filter((t) => t !== 'null')
    const optional = f.missing > 0
    const nullable = f.nullCount > 0
    const override = f.isMixed ? mixedOverrides[f.key] ?? 'union' : 'union'

    let baseTs = 'unknown'
    let baseJava = 'Object'
    let baseGo = 'any'
    let basePy = 'Any'
    let baseSql = 'TEXT'

    if (nonNull.length === 1) {
      const t = nonNull[0]
      if (t === 'string') {
        baseTs = 'string'; baseJava = 'String'; baseGo = 'string'; basePy = 'str'; baseSql = 'VARCHAR(255)'
      } else if (t === 'integer') {
        baseTs = 'number'; baseJava = 'Long'; baseGo = 'int64'; basePy = 'int'; baseSql = 'BIGINT'
      } else if (t === 'number') {
        baseTs = 'number'; baseJava = 'BigDecimal'; baseGo = 'float64'; basePy = 'float'; baseSql = 'DECIMAL(18,4)'
      } else if (t === 'boolean') {
        baseTs = 'boolean'; baseJava = 'Boolean'; baseGo = 'bool'; basePy = 'bool'; baseSql = 'TINYINT(1)'
      } else if (t === 'array') {
        baseTs = 'unknown[]'; baseJava = 'List<Object>'; baseGo = '[]any'; basePy = 'list[Any]'; baseSql = 'JSON'
      } else if (t === 'object') {
        baseTs = 'Record<string, unknown>'; baseJava = 'Map<String, Object>'; baseGo = 'map[string]any'; basePy = 'dict[str, Any]'; baseSql = 'JSON'
      }
    } else if (nonNull.length > 1) {
      if (override === 'string') {
        baseTs = 'string'; baseJava = 'String'; baseGo = 'string'; basePy = 'str'; baseSql = 'VARCHAR(255)'
      } else if (override === 'unknown') {
        baseTs = 'unknown'; baseJava = 'Object'; baseGo = 'any'; basePy = 'Any'; baseSql = 'JSON'
      } else {
        const tsSet = new Set(
          nonNull.map((t) => (t === 'integer' || t === 'number' ? 'number' : t === 'array' ? 'unknown[]' : t === 'object' ? 'Record<string, unknown>' : t))
        )
        baseTs = Array.from(tsSet).join(' | ')
        baseJava = 'Object'; baseGo = 'any'; basePy = 'Any'; baseSql = 'JSON'
      }
    }

    return { optional, nullable, baseTs, baseJava, baseGo, basePy, baseSql }
  }

  if (target === 'ts') {
    const lines = [`export interface ${name} {`]
    for (const f of fields) {
      const r = resolveFieldType(f)
      const typeStr = r.nullable ? `${r.baseTs} | null` : r.baseTs
      lines.push(`  ${f.key}${r.optional ? '?' : ''}: ${typeStr};`)
    }
    lines.push('}')
    return lines.join('\n')
  }
  if (target === 'markdown') {
    const lines = [
      `### ${name} 字段模型表（样本数：${fields[0]?.total ?? 0}）`,
      '',
      '| 字段 | 命中/样本 | 缺失 | null | 推断类型 | 可缺失 | 可空 |',
      '| --- | ---: | ---: | ---: | --- | --- | --- |'
    ]
    for (const f of fields) {
      const r = resolveFieldType(f)
      const typeStr = r.nullable ? `${r.baseTs} \\| null` : r.baseTs
      lines.push(
        `| \`${f.key}\` | ${f.present}/${f.total} | ${f.missing} | ${f.nullCount} | \`${typeStr}\` | ${r.optional ? '是' : '否'} | ${r.nullable ? '是' : '否'} |`
      )
    }
    return lines.join('\n')
  }
  if (target === 'java') {
    const toCamel = (s: string) => s.replace(/_+([a-zA-Z0-9])/g, (_, c: string) => c.toUpperCase())
    const lines = [`public class ${name} {`]
    for (const f of fields) {
      const r = resolveFieldType(f)
      const note = r.optional || r.nullable ? ` // 缺失:${f.missing} null:${f.nullCount}` : ''
      lines.push(`  private ${r.baseJava} ${toCamel(f.key)};${note}`)
    }
    lines.push('}')
    return lines.join('\n')
  }
  if (target === 'go') {
    const toPascal = (s: string) => s.replace(/(^|_+)([a-zA-Z0-9])/g, (_, __, c: string) => c.toUpperCase())
    const lines = [`type ${name} struct {`]
    for (const f of fields) {
      const r = resolveFieldType(f)
      const goType = r.nullable && !r.baseGo.startsWith('[]') && !r.baseGo.startsWith('map') && r.baseGo !== 'any' ? `*${r.baseGo}` : r.baseGo
      lines.push(`  ${toPascal(f.key)} ${goType} \`json:"${f.key}${r.optional ? ',omitempty' : ''}"\``)
    }
    lines.push('}')
    return lines.join('\n')
  }
  if (target === 'python') {
    const lines = ['from typing import Any, Optional', 'from dataclasses import dataclass', '', '@dataclass', `class ${name}:`]
    for (const f of fields) {
      const r = resolveFieldType(f)
      const t = r.nullable || r.optional ? `Optional[${r.basePy}] = None` : r.basePy
      lines.push(`    ${f.key}: ${t}`)
    }
    return lines.join('\n')
  }
  // mysql
  const snakeTable = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()
  const lines = [`CREATE TABLE \`${snakeTable}\` (`]
  fields.forEach((f, idx) => {
    const r = resolveFieldType(f)
    const comma = idx < fields.length - 1 ? ',' : ''
    lines.push(`  \`${f.key}\` ${r.baseSql} ${r.optional || r.nullable ? 'NULL' : 'NOT NULL'}${comma}`)
  })
  lines.push(');')
  return lines.join('\n')
}

// 4. builtin.command-library — Template note formatter keeping {{slots}} clean
export function formatCommandTemplateForNote(params: {
  title: string
  category?: string
  description?: string
  templateContent: string
  templateParams: Array<{ name: string; defaultValue: string }>
}): string {
  const lines = [`### ${params.title}${params.category ? `（${params.category}）` : ''}`]
  if (params.description?.trim()) {
    lines.push('', `> 用途：${params.description.trim()}`)
  }
  lines.push('', '```bash', params.templateContent.trim(), '```')
  if (params.templateParams.length > 0) {
    lines.push('', '| 参数槽位 | 默认值 | 说明 |', '| --- | --- | --- |')
    for (const p of params.templateParams) {
      lines.push(`| \`{{${p.name}}}\` | ${p.defaultValue ? `\`${p.defaultValue}\`` : '必填（无默认值）'} | 使用时按需替换 |`)
    }
  }
  return lines.join('\n')
}

// 5. builtin.cron-tool — Compare timezone display on identical UTC instant + explicit UTC offset
export function resolveActualTimezoneName(tz: string): string {
  if (!tz || tz === 'local') {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  }
  return tz
}

export function formatTimezoneUtcOffset(date: Date, tz: string): string {
  const resolved = resolveActualTimezoneName(tz)
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: resolved,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
    const map: Record<string, number> = {}
    for (const p of dtf.formatToParts(date)) {
      if (p.type !== 'literal') map[p.type] = Number(p.value)
    }
    const h = map.hour === 24 ? 0 : map.hour
    const asUtc = Date.UTC(map.year, map.month - 1, map.day, h, map.minute, map.second)
    const offsetMin = Math.round((asUtc - date.getTime()) / 60_000)
    const sign = offsetMin >= 0 ? '+' : '-'
    const abs = Math.abs(offsetMin)
    return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
  } catch {
    return 'UTC+00:00'
  }
}

export function formatInstantInTimezone(date: Date, tz: string): { text: string; offset: string; zoneName: string } {
  const zoneName = resolveActualTimezoneName(tz)
  const offset = formatTimezoneUtcOffset(date, zoneName)
  try {
    const dtf = new Intl.DateTimeFormat('en-CA', {
      timeZone: zoneName,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
    const map: Record<string, string> = {}
    for (const p of dtf.formatToParts(date)) {
      if (p.type !== 'literal') map[p.type] = p.value
    }
    const hh = map.hour === '24' ? '00' : map.hour
    return {
      text: `${map.year}-${map.month}-${map.day} ${hh}:${map.minute}:${map.second}`,
      offset,
      zoneName
    }
  } catch {
    return { text: date.toISOString(), offset: 'UTC+00:00', zoneName }
  }
}

// 6. builtin.jwt-inspector — Safe diagnostic summary (ZERO secret, raw token, or subject values!)
export function buildJwtDiagnosticSummary(params: {
  alg: string
  statusLabel: string
  issuedAt?: string | null
  expiresAt?: string | null
  notBefore?: string | null
  verifyState: 'idle' | 'valid' | 'invalid'
  claimNames: string[]
}): string {
  const isHs256 = params.alg.toUpperCase() === 'HS256'
  const verifyLabel = !isHs256
    ? `未验证（当前仅支持本地 HS256 验签，检测到 ${params.alg}）`
    : params.verifyState === 'valid'
      ? '通过（本机 HS256 验签一致）'
      : params.verifyState === 'invalid'
        ? '未通过（本机 HS256 签名不匹配）'
        : '未验证（尚未执行本地验签）'

  const lines = [
    '### JWT 诊断摘要（脱敏）',
    '',
    `- 算法：\`${params.alg}\``,
    `- 有效期判断：${params.statusLabel}`,
    `- 签名状态：**${verifyLabel}**`
  ]
  if (params.issuedAt) lines.push(`- 签发时间 (iat)：${params.issuedAt}`)
  if (params.notBefore) lines.push(`- 生效时间 (nbf)：${params.notBefore}`)
  if (params.expiresAt) lines.push(`- 到期时间 (exp)：${params.expiresAt}`)
  if (params.claimNames.length > 0) {
    lines.push(`- 包含字段名：${params.claimNames.map((n) => `\`${n}\``).join('、')}`)
  }
  lines.push('', '> 说明：本摘要不含原始令牌、验签密钥及具体主体标识值。')
  return lines.join('\n')
}

// 7. builtin.regex-lab — Line/column resolver + single-match / negative rule example exporter
export function offsetToLineCol(text: string, offset: number): { line: number; col: number; lineText: string } {
  const safe = Math.max(0, Math.min(text.length, offset))
  const before = text.slice(0, safe)
  const linesBefore = before.split('\n')
  const line = linesBefore.length
  const col = linesBefore[linesBefore.length - 1].length + 1
  const allLines = text.split('\n')
  return { line, col, lineText: allLines[line - 1] ?? '' }
}

export function formatRegexRuleExample(params: {
  pattern: string
  flags: string
  sampleLine: string
  lineNo?: number
  matchedValue?: string
  groups?: string[]
  replaceTpl?: string
  replacedValue?: string
  isNegativeExample?: boolean
}): string {
  const lines = [
    `### 正则规则示例：\`/${params.pattern}/${params.flags}\``,
    '',
    `- 表达式：\`${params.pattern}\``,
    `- 标志：\`${params.flags || '无'}\``
  ]
  if (params.isNegativeExample) {
    lines.push(
      `- 样例类型：**负例（预期无命中）**`,
      '',
      '```text',
      params.sampleLine,
      '```'
    )
    return lines.join('\n')
  }
  lines.push(
    `- 样例文本${params.lineNo ? `（第 ${params.lineNo} 行）` : ''}：\`${params.sampleLine}\``,
    `- 命中文本：\`${params.matchedValue ?? ''}\``
  )
  if (params.groups && params.groups.length > 0) {
    lines.push(
      `- 捕获组：${params.groups.map((g, i) => `\`$${i + 1}\` = \`${g ?? 'undefined'}\``).join(' · ')}`
    )
  }
  if (params.replaceTpl && params.replacedValue !== undefined) {
    lines.push(`- 替换模板：\`${params.replaceTpl}\` → 替换结果：\`${params.replacedValue}\``)
  }
  return lines.join('\n')
}

// 8. builtin.net-url-studio — Compare current URL params vs original baseline (preserving duplicate key order & fragment)
export interface UrlParamRowLike {
  key: string
  value: string
  enabled: boolean
}

export interface UrlCompareDiffItem {
  index: number
  kind: 'disabled' | 'modified' | 'added' | 'removed'
  detail: string
}

export function diffUrlParamSnapshots(
  baseline: { hash: string; params: UrlParamRowLike[] },
  current: { hash: string; params: UrlParamRowLike[] }
): { items: UrlCompareDiffItem[]; hashChanged: boolean } {
  const items: UrlCompareDiffItem[] = []
  const maxLen = Math.max(baseline.params.length, current.params.length)
  for (let i = 0; i < maxLen; i++) {
    const b = baseline.params[i]
    const c = current.params[i]
    if (b && !c) {
      items.push({ index: i + 1, kind: 'removed', detail: `第 ${i + 1} 行「${b.key}=${b.value}」已删除` })
    } else if (!b && c) {
      items.push({ index: i + 1, kind: 'added', detail: `新增第 ${i + 1} 行「${c.key}=${c.value}」` })
    } else if (b && c) {
      if (b.enabled && !c.enabled) {
        items.push({ index: i + 1, kind: 'disabled', detail: `第 ${i + 1} 行「${c.key}=${c.value}」已停用` })
      } else if (b.key !== c.key || b.value !== c.value) {
        items.push({
          index: i + 1,
          kind: 'modified',
          detail: `第 ${i + 1} 行「${b.key}=${b.value}」→「${c.key}=${c.value}」`
        })
      }
    }
  }
  return { items, hashChanged: baseline.hash !== current.hash }
}

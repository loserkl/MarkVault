import TurndownService from 'turndown'
import { parseOfficeHtmlToMarkdown } from './officeRichPaste'
import { formatJsonPath, getJsonSourceRanges, type JsonPathSegment } from './jsonTool'
import { parseDelimited } from './workbenchData'

export const EVERYDAY_TEXT_LIMIT = 250_000
const OUTPUT_LIMIT = 1_000_000
const ARRAY_ITEMS = Symbol('array items')
type QueryStep = JsonPathSegment | typeof ARRAY_ITEMS

function readJsonPath(query: string): QueryStep[] {
  const steps: QueryStep[] = []
  const key = /[\p{L}_$][\p{L}\p{N}_$-]*/uy
  const bracket = /\[(\*|0|[1-9]\d*|"(?:\\["\\/bfnrt]|\\u[\da-fA-F]{4}|[^"\\])*")\]/y
  let offset = query.startsWith('$') ? 1 : 0
  if (!offset && !query.startsWith('[')) {
    const first = key.exec(query)
    if (!first) throw new Error('路径必须从 $ 或字段名开始')
    steps.push(first[0])
    offset = key.lastIndex
  }
  while (offset < query.length) {
    if (steps.length >= 64) throw new Error('路径最多支持 64 层')
    if (query[offset] === '.') {
      key.lastIndex = offset + 1
      const match = key.exec(query)
      if (!match) throw new Error('点号后需要字段名')
      steps.push(match[0])
      offset = key.lastIndex
    } else {
      bracket.lastIndex = offset
      const match = bracket.exec(query)
      if (!match) throw new Error('方括号支持数字下标、双引号键名或 [*]')
      const token = match[1]
      steps.push(token === '*' ? ARRAY_ITEMS : token.startsWith('"') ? (JSON.parse(token) as string) : Number(token))
      offset = bracket.lastIndex
    }
  }
  return steps
}

export function discoverJsonPaths(source: string, limit = 24): string[] {
  const raw = source.replace(/^\uFEFF/, '').trim()
  if (!raw || raw.length > EVERYDAY_TEXT_LIMIT) return []
  let root: unknown
  try {
    root = JSON.parse(raw)
  } catch {
    return []
  }
  const found = new Set<string>()
  const formatSegment = (parent: string, key: string) =>
    /^[\p{L}_$][\p{L}\p{N}_$-]*$/u.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`

  const walk = (value: unknown, path: string, depth: number) => {
    if (found.size >= limit || depth > 8) return
    if (Array.isArray(value)) {
      if (value.length === 0) return
      const sample = value.find((item) => item !== null && item !== undefined) ?? value[0]
      if (sample !== null && typeof sample === 'object' && !Array.isArray(sample)) {
        for (const [k, v] of Object.entries(sample as Record<string, unknown>)) {
          const next = formatSegment(`${path}[*]`, k)
          if (v === null || typeof v !== 'object') {
            found.add(next)
          } else {
            walk(v, next, depth + 1)
          }
          if (found.size >= limit) break
        }
      } else {
        found.add(`${path}[*]`)
      }
      return
    }
    if (value !== null && typeof value === 'object') {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        const next = formatSegment(path, k)
        if (v === null || typeof v !== 'object') {
          found.add(next)
        } else {
          walk(v, next, depth + 1)
        }
        if (found.size >= limit) break
      }
    }
  }

  walk(root, '$', 0)
  return Array.from(found)
}

export type JsonExtractOutputMode = 'values' | 'json' | 'csv'

export interface JsonExtractRow {
  path: string
  value: string
  rawLiteral: string
}

export function extractJsonFields(
  source: string,
  queries: string,
  mode: boolean | JsonExtractOutputMode
): { text: string; status: string; empty: boolean; rows: JsonExtractRow[] } {
  const outputMode: JsonExtractOutputMode = typeof mode === 'boolean' ? (mode ? 'values' : 'json') : mode
  const raw = source.replace(/^\uFEFF/, '')
  const lines = queries
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (!raw.trim()) throw new Error('请粘贴 JSON 原文')
  if (raw.length > EVERYDAY_TEXT_LIMIT) throw new Error('JSON 原文超过 250 KB，请先裁剪输入')
  if (!lines.length || lines.length > 24 || queries.length > 8_000) throw new Error('请填写 1 至 24 条路径，每行一条')
  let root: unknown
  try {
    root = JSON.parse(raw)
  } catch (error) {
    throw new Error(error instanceof Error ? 'JSON 格式有误：' + error.message : 'JSON 格式有误')
  }
  let ranges: Map<string, { from: number; to: number }>
  try {
    ranges = getJsonSourceRanges(raw, 64)
  } catch {
    throw new Error('JSON 嵌套超过 64 层，请缩小输入范围')
  }
  if (!ranges.size) throw new Error('未能解析 JSON 结构，请检查输入格式')

  let missing = 0
  let visits = 0
  let size = 0
  const results: string[] = []
  const rows: JsonExtractRow[] = []
  for (const [line, query] of lines.entries()) {
    let steps: QueryStep[]
    try {
      steps = readJsonPath(query)
    } catch (error) {
      throw new Error('第 ' + (line + 1) + ' 条路径无效：' + (error as Error).message)
    }
    let found = false
    const visit = (value: unknown, path: JsonPathSegment[], depth: number) => {
      if (++visits > 50_000) throw new Error('路径匹配范围过大，请减少通配符')
      if (depth >= steps.length) {
        const id = formatJsonPath(path)
        const range = ranges.get(id)
        if (!range) return
        found = true
        const literal = raw.slice(range.from, range.to)
        const compactLiteral = literal.replace(/"(?:[^"\\]|\\.)*"|[\t\r\n ]+/g, (match) =>
          match.startsWith('"') ? match : ''
        )
        const displayVal =
          typeof value === 'string' && value !== '' && !/[\r\n]/.test(value) ? value : compactLiteral
        let result: string
        if (outputMode === 'values') {
          result = displayVal
        } else if (outputMode === 'csv') {
          const esc = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
          result = `${esc(id)},${esc(displayVal)}`
        } else {
          result = '  {"path": ' + JSON.stringify(id) + ', "value": ' + literal + '}'
        }
        size += result.length + 2
        if (results.length >= 2_000 || size > OUTPUT_LIMIT) throw new Error('结果过多，请减少查询范围')
        results.push(result)
        rows.push({ path: id, value: displayVal, rawLiteral: compactLiteral })
        return
      }

      const step = steps[depth]
      if (step === ARRAY_ITEMS) {
        if (!Array.isArray(value)) return
        for (let index = 0; index < value.length; index++) visit(value[index], [...path, index], depth + 1)
      } else if (Array.isArray(value)) {
        const index = typeof step === 'number' ? step : /^(?:0|[1-9]\d*)$/.test(step) ? Number(step) : -1
        if (index >= 0 && index < value.length) visit(value[index], [...path, index], depth + 1)
      } else if (value !== null && typeof value === 'object' && Object.hasOwn(value, step)) {
        visit((value as Record<string, unknown>)[step], [...path, String(step)], depth + 1)
      }
    }
    visit(root, [], 0)
    if (!found) missing++
  }

  let text = ''
  if (outputMode === 'values') {
    text = results.join('\n')
  } else if (outputMode === 'csv') {
    text = results.length ? ['path,value', ...results].join('\n') : ''
  } else {
    text = results.length ? '[\n' + results.join(',\n') + '\n]' : '[]'
  }

  return {
    text,
    status: '提取 ' + results.length + ' 项' + (missing ? ' · ' + missing + ' 条路径未匹配' : ''),
    empty: results.length === 0,
    rows
  }
}

export type TablePasteAlign = 'left' | 'center' | 'right'
export type TablePasteFormat = 'markdown' | 'html' | 'csv' | 'tsv'

export interface TablePasteOptions {
  align?: TablePasteAlign
  format?: TablePasteFormat
  trimCells?: boolean
  skipEmptyRows?: boolean
}

export function makePastedTable(
  source: string,
  mode: string,
  header: boolean,
  options: TablePasteOptions = {}
) {
  if (!source.trim()) throw new Error('请粘贴 Excel、CSV 或制表符文本')
  let delimiter = mode === 'tsv' ? '\t' : ','
  if (mode === 'auto') {
    let inQuotes = false
    for (const char of source) {
      if (char === '"') inQuotes = !inQuotes
      if (inQuotes) continue
      if (char === '\t') {
        delimiter = '\t'
        break
      }
      if (char === '\r' || char === '\n') break
    }
  }
  const trimCells = options.trimCells ?? true
  const skipEmptyRows = options.skipEmptyRows ?? true
  const align = options.align ?? 'left'
  const format = options.format ?? 'markdown'

  let rows = parseDelimited(source, delimiter)
  if (trimCells) {
    rows = rows.map((row) => row.map((cell) => cell.trim()))
  }
  if (skipEmptyRows) {
    rows = rows.filter((row) => row.some((cell) => cell.trim().length > 0))
  }
  const columns = rows.reduce((width, row) => Math.max(row.length, width), 0)
  if (!columns) throw new Error('没有可转换的单元格')
  if (columns > 100 || columns * rows.length > 50_000) throw new Error('表格过大，请分批粘贴')

  const padRow = (row: string[]) => Array.from({ length: columns }, (_, index) => row[index] ?? '')
  const headings = padRow(header ? rows[0] : Array.from({ length: columns }, (_, index) => '列 ' + (index + 1)))
  const data = (header ? rows.slice(1) : rows).map(padRow)

  let text = ''
  if (format === 'markdown') {
    const formatRow = (row: string[]) =>
      '| ' +
      row
        .map((cell) =>
          cell
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/[\\|*_[\]~\x60]/g, '\\$&')
            .replace(/\r\n?|\n/g, '<br>')
        )
        .join(' | ') +
      ' |'
    const sepCell = align === 'center' ? ':---:' : align === 'right' ? '---:' : '---'
    const separator = '| ' + Array.from({ length: columns }, () => sepCell).join(' | ') + ' |'
    text = [formatRow(headings), separator, ...data.map(formatRow)].join('\n')
  } else if (format === 'html') {
    const escHtml = (s: string) =>
      s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/\r\n?|\n/g, '<br>')
    const alignAttr = align === 'left' ? '' : ` style="text-align:${align}"`
    const thead = `  <thead>\n    <tr>${headings.map((h) => `<th${alignAttr}>${escHtml(h)}</th>`).join('')}</tr>\n  </thead>`
    const tbody = `  <tbody>\n${data
      .map((row) => `    <tr>${row.map((c) => `<td${alignAttr}>${escHtml(c)}</td>`).join('')}</tr>`)
      .join('\n')}\n  </tbody>`
    text = `<table>\n${thead}\n${tbody}\n</table>`
  } else if (format === 'csv') {
    const escCsv = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
    text = [headings, ...data].map((row) => row.map(escCsv).join(',')).join('\n')
  } else {
    const escTsv = (s: string) => s.replace(/\t/g, ' ').replace(/\r\n?|\n/g, ' ')
    text = [headings, ...data].map((row) => row.map(escTsv).join('\t')).join('\n')
  }

  if (text.length > OUTPUT_LIMIT) throw new Error('输出表格过大，请分批粘贴')
  return {
    text,
    headers: headings,
    rows: data,
    detectedDelimiter: delimiter === '\t' ? 'TSV' : 'CSV',
    status: data.length + ' 行数据 · ' + columns + ' 列 · ' + (delimiter === '\t' ? 'Tab 分隔' : '逗号分隔')
  }
}

export interface RedactOptions {
  phone?: boolean
  email?: boolean
  identity?: boolean
  bankCard?: boolean
  ip?: boolean
  secret?: boolean
  customTerms?: string
}

const ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
const ID_CHECKSUM = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2']

export function isValidChineseIdNumber(id: string): boolean {
  if (!/^[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/.test(id)) {
    return false
  }
  const year = Number(id.slice(6, 10))
  const month = Number(id.slice(10, 12))
  const day = Number(id.slice(12, 14))
  const d = new Date(Date.UTC(year, month - 1, day))
  if (d.getUTCFullYear() !== year || d.getUTCMonth() + 1 !== month || d.getUTCDate() !== day) {
    return false
  }
  let sum = 0
  for (let i = 0; i < 17; i++) {
    sum += Number(id[i]) * ID_WEIGHTS[i]
  }
  return ID_CHECKSUM[sum % 11] === id[17].toUpperCase()
}

export function redactPastedText(
  source: string,
  scope: string | RedactOptions,
  full: boolean
) {
  if (!source) throw new Error('请粘贴待脱敏的文本')
  if (source.length > EVERYDAY_TEXT_LIMIT) throw new Error('输入文本超过 250 KB，请分段脱敏')
  const opts: RedactOptions =
    typeof scope === 'string'
      ? {
          email: scope === 'all' || scope === 'email',
          identity: scope === 'all' || scope === 'identity',
          phone: scope === 'all' || scope === 'phone',
          bankCard: false,
          ip: false,
          secret: false
        }
      : scope

  let text = source
  const counts: string[] = []
  const breakdown: Array<{ label: string; count: number }> = []
  let totalHits = 0

  const mask = (name: string, pattern: RegExp, replace: (value: string) => string | null) => {
    let count = 0
    text = text.replace(pattern, (value) => {
      const next = replace(value)
      if (next === null) return value
      count++
      totalHits++
      return next
    })
    counts.push(name + ' ' + count + ' 处')
    breakdown.push({ label: name, count })
  }

  if (opts.secret) {
    mask(
      '密钥/Token',
      /\b(?:sk-[a-zA-Z0-9_-]{16,}|ghp_[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16}|eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}|Bearer\s+[a-zA-Z0-9._-]{16,})\b/g,
      (value) => {
        if (full) return '[密钥已脱敏]'
        if (value.startsWith('Bearer ')) return 'Bearer ' + value.slice(7, 11) + '****' + value.slice(-4)
        return value.slice(0, 6) + '****' + value.slice(-4)
      }
    )
  }
  if (opts.email) {
    mask(
      '邮箱',
      /(?<![\w%@.+-])[a-z\d][a-z\d._%+-]{0,63}@[a-z\d][a-z\d-]{0,62}(?:\.[a-z\d][a-z\d-]{0,62}){0,15}\.[a-z]{2,63}(?![\w@-]|\.[a-z\d])/gi,
      (value) => (full ? '[邮箱]' : value[0] + '***' + value.slice(value.lastIndexOf('@')))
    )
  }
  if (opts.identity) {
    mask(
      '证件号',
      /(?<!\d)[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![\dXx])/g,
      (value) => {
        if (!isValidChineseIdNumber(value)) return null
        return full ? '[证件号]' : value.slice(0, 6) + '********' + value.slice(-4)
      }
    )
  }
  if (opts.phone) {
    mask(
      '手机号',
      /(?<!\d)(?:\+86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)/g,
      (value) => (full ? '[手机号]' : value.replace(/(1[3-9]\d)([ -]?)\d{4}([ -]?\d{4})$/, '$1$2****$3'))
    )
  }
  if (opts.bankCard) {
    mask(
      '银行卡',
      /(?<!\d)(?:62|4\d|5[1-5])\d{2}(?:[ -]?\d{4}){3}(?:[ -]?\d{1,3})?(?!\d)/g,
      (value) => {
        const digits = value.replace(/[ -]/g, '')
        if (digits.length < 16 || digits.length > 19) return null
        return full ? '[银行卡]' : digits.slice(0, 4) + ' **** **** ' + digits.slice(-4)
      }
    )
  }
  if (opts.ip) {
    mask(
      'IP 地址',
      /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?![\d.])/g,
      (value) => {
        if (full) return '[IP]'
        const parts = value.split('.')
        return `${parts[0]}.${parts[1]}.*.*`
      }
    )
  }
  if (opts.customTerms && opts.customTerms.trim()) {
    const terms = opts.customTerms
      .split(/\r\n?|\n|[,，]/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2)
      .slice(0, 30)
    if (terms.length > 0) {
      const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
      mask('自定义词', new RegExp(escaped, 'gi'), (value) =>
        full ? '[已脱敏]' : value.length <= 2 ? '**' : value[0] + '*'.repeat(Math.min(6, value.length - 1))
      )
    }
  }
  return {
    text,
    status: counts.length ? counts.join(' · ') : '未选择脱敏规则',
    totalHits,
    breakdown
  }
}

export interface TextCountMetrics {
  characters: number
  charactersWithoutSpaces: number
  han: number
  words: number
  numbers: number
  punctuation: number
  lines: number
  nonEmptyLines: number
  paragraphs: number
  utf8Bytes: number
  readMinutes: number
  speakMinutes: number
  topTerms: Array<{ term: string; count: number }>
}

export function countPastedText(source: string): { text: string; status: string; metrics: TextCountMetrics } {
  if (!source.length) throw new Error('请粘贴要统计的文本')
  const normalized = source.replace(/\r\n?/g, '\n')
  const textLines = normalized.split('\n')
  let characters = 0
  let charactersWithoutSpaces = 0
  let han = 0
  let punctuation = 0
  const whitespace = /\s/u
  const isHan = /\p{Script=Han}/u
  const isPunct = /\p{P}/u
  for (const char of source) {
    characters++
    if (!whitespace.test(char)) charactersWithoutSpaces++
    if (isHan.test(char)) han++
    else if (isPunct.test(char)) punctuation++
  }
  const wordMatches = source.match(/[a-z0-9]+(?:['’-][a-z0-9]+)*/gi) ?? []
  const words = wordMatches.filter((tok) => /[a-z]/i.test(tok)).length
  const numbers = (source.match(/\b\d+(?:\.\d+)?\b/g) ?? []).length
  const nonEmptyLines = textLines.filter((line) => line.trim()).length
  const paragraphs = normalized
    .trim()
    .split(/\n[\t ]*\n/)
    .filter((part) => part.trim()).length
  const utf8Bytes = new TextEncoder().encode(source).length
  const readingUnits = han + words
  const readMinutes = Math.max(0.1, Number((readingUnits / 350).toFixed(1)))
  const speakMinutes = Math.max(0.1, Number((readingUnits / 180).toFixed(1)))

  // Lightweight top-10 frequency (2-4 char Han segments or 2+ char Latin words)
  const freq = new Map<string, number>()
  const tokens = source.match(/[\p{Script=Han}]{2,6}|[a-z][a-z0-9_-]{1,24}/giu) ?? []
  for (const rawTok of tokens) {
    const tok = rawTok.toLowerCase()
    freq.set(tok, (freq.get(tok) ?? 0) + 1)
  }
  const topTerms = Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 10)
    .map(([term, count]) => ({ term, count }))

  const metrics: TextCountMetrics = {
    characters,
    charactersWithoutSpaces,
    han,
    words,
    numbers,
    punctuation,
    lines: textLines.length,
    nonEmptyLines,
    paragraphs,
    utf8Bytes,
    readMinutes,
    speakMinutes,
    topTerms
  }

  return {
    text: [
      '字符（含空白和换行）\t' + characters,
      '字符（不含空白）\t' + charactersWithoutSpaces,
      '汉字\t' + han,
      '英文词\t' + words,
      '数字\t' + numbers,
      '标点符号\t' + punctuation,
      '行数\t' + textLines.length,
      '非空行\t' + nonEmptyLines,
      '段落（按空行分隔）\t' + paragraphs,
      'UTF-8 字节\t' + utf8Bytes,
      '预计阅读时长\t约 ' + readMinutes + ' 分钟',
      '预计朗读时长\t约 ' + speakMinutes + ' 分钟'
    ].join('\n'),
    status: han + ' 个汉字 · ' + words + ' 个英文词 · ' + utf8Bytes + ' B',
    metrics
  }
}

export function reconcilePastedLists(
  left: string,
  right: string,
  ignoreCase: boolean,
  view: string,
  stripWrappingQuotes = false
) {
  const build = (source: string) => {
    const items = new Map<string, { value: string; count: number }>()
    for (const raw of source.split(/\r\n?|\n/)) {
      let value = raw.trim()
      if (stripWrappingQuotes) {
        value = value.replace(/^['"`]+|['"`,;]+$/g, '').trim()
      }
      if (!value) continue
      const key = ignoreCase ? value.toLowerCase() : value
      const item = items.get(key)
      if (item) item.count++
      else items.set(key, { value, count: 1 })
    }
    return items
  }
  const a = build(left)
  const b = build(right)
  if (!a.size && !b.size) throw new Error('请粘贴至少一份清单，每行一项')
  const onlyA: string[] = []
  const onlyB: string[] = []
  const shared: string[] = []
  const duplicates: string[] = []
  const differentCounts: string[] = []
  for (const [key, { value, count }] of a) {
    const other = b.get(key)
    if (!other) onlyA.push(value)
    else {
      shared.push(value)
      if (count !== other.count) differentCounts.push(value + '\t左 ' + count + '\t右 ' + other.count)
    }
    if (count > 1) duplicates.push(value + '\t左 ' + count + ' 次')
  }
  for (const [key, { value, count }] of b) {
    if (!a.has(key)) onlyB.push(value)
    if (count > 1) duplicates.push(value + '\t右 ' + count + ' 次')
  }
  const groups = [
    { id: 'left', title: '仅左侧', values: onlyA },
    { id: 'right', title: '仅右侧', values: onlyB },
    { id: 'shared', title: '两侧共有', values: shared },
    { id: 'duplicates', title: '重复项', values: duplicates },
    { id: 'countDifference', title: '共有项次数不同', values: differentCounts }
  ]
  const text =
    view === 'report'
      ? groups.map(({ title, values }) => title + '（' + values.length + '）\n' + (values.join('\n') || '无')).join('\n\n')
      : groups.find((group) => group.id === view)?.values.join('\n') ?? ''
  return {
    text,
    status: '仅左 ' + onlyA.length + ' 项 · 仅右 ' + onlyB.length + ' 项 · 共有 ' + shared.length + ' 项',
    empty: !text,
    leftCount: a.size,
    rightCount: b.size,
    onlyA,
    onlyB,
    shared,
    duplicates,
    differentCounts
  }
}

function toMinorUnits(raw: string, allowThousands: boolean): bigint | null {
  const text = raw.trim().replace(/^[¥￥]\s*/, '')
  const match = /^(-?)((?:\d{1,3}(?:,\d{3})+|\d{1,12}))(\.\d{1,2})?$/.exec(text)
  if (!match || (!allowThousands && match[2].includes(','))) return null
  const digits = match[2].replace(/,/g, '')
  if (digits.length > 12) return null
  const fraction = (match[3]?.slice(1) ?? '').padEnd(2, '0')
  return BigInt(match[1] + digits + fraction)
}

function roundMinor(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n) return -roundMinor(-numerator, denominator)
  return (numerator + denominator / 2n) / denominator
}

function formatYuan(cents: bigint): string {
  const abs = cents < 0n ? -cents : cents
  return (cents < 0n ? '-' : '') + (abs / 100n).toLocaleString('zh-CN') + '.' + String(abs % 100n).padStart(2, '0')
}

function uppercaseYuan(cents: bigint): string {
  const numerals = '零壹贰叁肆伍陆柒捌玖'
  const places = ['', '拾', '佰', '仟']
  const groups = ['', '万', '亿', '万亿']
  const value = cents < 0n ? -cents : cents
  let whole = value / 100n
  let integer = ''
  let bridge = false
  for (let group = 0; whole > 0n; group++, whole /= 10_000n) {
    const part = Number(whole % 10_000n)
    if (!part) {
      bridge = Boolean(integer)
      continue
    }
    let formatted = ''
    let zero = false
    for (let index = 3; index >= 0; index--) {
      const digit = Math.floor(part / 10 ** index) % 10
      if (digit === 0) {
        zero = Boolean(formatted)
        continue
      }
      formatted += (zero ? '零' : '') + numerals[digit] + places[index]
      zero = false
    }
    integer = formatted + groups[group] + (bridge ? '零' : '') + integer
    bridge = part < 1_000
  }
  const jiao = Number((value / 10n) % 10n)
  const fen = Number(value % 10n)
  const fraction = (jiao ? numerals[jiao] + '角' : fen && value >= 100n ? '零' : '') + (fen ? numerals[fen] + '分' : '')
  return (cents < 0n ? '负' : '') + (integer || '零') + '元' + (fraction || '整')
}

export interface TaxAmountBreakdown {
  net: string
  tax: string
  gross: string
  uppercaseGross: string
  uppercaseNet: string
  text: string
  status: string
}

export function calculateTaxAmount(raw: string, rate: string, grossInput: boolean): TaxAmountBreakdown {
  const amount = toMinorUnits(raw, true)
  const bps = /^\d{1,3}(?:\.\d{1,2})?$/.test(rate.trim()) ? toMinorUnits(rate, false) : null
  if (amount === null) throw new Error('请输入最多 12 位整数、2 位小数的金额')
  if (bps === null || bps > 10_000n) throw new Error('税率须为 0 至 100%，最多保留 2 位小数')
  const netCents = grossInput ? roundMinor(amount * 10_000n, 10_000n + bps) : amount
  const grossCents = grossInput ? amount : amount + roundMinor(amount * bps, 10_000n)
  const taxCents = grossCents - netCents
  const net = formatYuan(netCents)
  const tax = formatYuan(taxCents)
  const gross = formatYuan(grossCents)
  const uppercaseGross = uppercaseYuan(grossCents)
  const uppercaseNet = uppercaseYuan(netCents)
  return {
    net,
    tax,
    gross,
    uppercaseGross,
    uppercaseNet,
    text: [
      '未税金额\t¥' + net,
      '税额\t¥' + tax,
      '含税金额\t¥' + gross,
      '大写人民币（含税）\t' + uppercaseGross
    ].join('\n'),
    status: '税率 ' + rate.trim() + '% · 四舍五入到分'
  }
}

export interface BatchTaxRow {
  label: string
  net: string
  tax: string
  gross: string
}

export function calculateBatchTaxAmounts(source: string, rate: string, grossInput: boolean) {
  const bps = /^\d{1,3}(?:\.\d{1,2})?$/.test(rate.trim()) ? toMinorUnits(rate, false) : null
  if (bps === null || bps > 10_000n) throw new Error('税率须为 0 至 100%，最多保留 2 位小数')
  const lines = source
    .split(/\r\n?|\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (!lines.length) throw new Error('请每行输入一个金额（支持「名称 金额」格式）')
  if (lines.length > 500) throw new Error('批量明细最多支持 500 行')

  const rows: BatchTaxRow[] = []
  let totalNet = 0n
  let totalGross = 0n
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let label = `第 ${i + 1} 项`
    let amount = toMinorUnits(line, true)
    if (amount === null) {
      const match = /^(.+?)(?:(?:[\s:：,\t]+)([-]?[¥￥]?\s*\S+)|([¥￥]\s*\S+))$/.exec(line)
      if (match) {
        const rawLabel = match[1].trim().replace(/[:：,\t]+$/, '').trim()
        if (rawLabel) {
          label = rawLabel
        }
        amount = toMinorUnits(match[2] ?? match[3], true)
      }
    }
    if (amount === null) {
      throw new Error(`第 ${i + 1} 行金额格式无效：${line}`)
    }
    const netCents = grossInput ? roundMinor(amount * 10_000n, 10_000n + bps) : amount
    const grossCents = grossInput ? amount : amount + roundMinor(amount * bps, 10_000n)
    totalNet += netCents
    totalGross += grossCents
    rows.push({
      label,
      net: formatYuan(netCents),
      tax: formatYuan(grossCents - netCents),
      gross: formatYuan(grossCents)
    })
  }
  const totalTax = totalGross - totalNet
  const summary = {
    count: rows.length,
    net: formatYuan(totalNet),
    tax: formatYuan(totalTax),
    gross: formatYuan(totalGross),
    uppercaseGross: uppercaseYuan(totalGross)
  }
  const mdLines = [
    '| 项目 | 未税金额 | 税额 | 含税金额 |',
    '| --- | ---: | ---: | ---: |',
    ...rows.map((r) => `| ${r.label.replace(/\|/g, '\\|')} | ¥${r.net} | ¥${r.tax} | ¥${r.gross} |`),
    `| **合计 (${rows.length} 项)** | **¥${summary.net}** | **¥${summary.tax}** | **¥${summary.gross}** |`,
    '',
    `大写人民币（含税合计）：${summary.uppercaseGross}`
  ]
  return {
    rows,
    summary,
    text: mdLines.join('\n'),
    status: `共 ${rows.length} 笔 · 含税合计 ¥${summary.gross}`
  }
}

export interface RichPasteOptions {
  keepLinks?: boolean
  keepImages?: boolean
  collapseBlankLines?: boolean
  stripFormatting?: boolean
}

export function htmlToCleanMarkdown(html: string, options: RichPasteOptions = {}): { markdown: string; status: string } {
  const source = html.trim()
  if (!source) throw new Error('请粘贴富文本内容或 HTML 代码')
  if (source.length > EVERYDAY_TEXT_LIMIT * 2) throw new Error('粘贴内容过大，请分段转换')

  // In renderer (Electron/browser) where native DOMParser is available, use our full Office/Excel/Word parser
  if (typeof DOMParser !== 'undefined') {
    const parsed = parseOfficeHtmlToMarkdown(source, {
      keepLinks: options.keepLinks,
      keepImages: options.keepImages,
      collapseBlankLines: options.collapseBlankLines,
      stripFormatting: options.stripFormatting
    })
    if (parsed?.oversizedTable) {
      throw new Error('表格超过 50,000 单元格上限，请分批转换')
    }
    if (parsed) {
      // Restore inline base64 data URIs if any were extracted in the standalone text-conversion plugin
      let md = parsed.markdown
      for (const img of parsed.images) {
        md = md.split(img.placeholder).join(`data:${img.mimeType};base64,${img.base64}`)
      }
      const lineCount = md ? md.split('\n').length : 0
      return {
        markdown: md,
        status: `${lineCount} 行 · ${md.length} 字符`
      }
    }
  }

  const keepLinks = options.keepLinks ?? true
  const keepImages = options.keepImages ?? true
  const collapseBlankLines = options.collapseBlankLines ?? true
  const stripFormatting = options.stripFormatting ?? false

  // Remove script/style/meta/comment noise before conversion
  const cleanedHtml = source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|meta|link)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(meta|link)\b[^>]*\/?>/gi, '')

  const td = new TurndownService({
    headingStyle: 'atx',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    strongDelimiter: '**'
  })

  if (!keepLinks) {
    td.addRule('stripLinks', {
      filter: 'a',
      replacement: (content) => content
    })
  }
  if (!keepImages) {
    td.addRule('stripImages', {
      filter: 'img',
      replacement: () => ''
    })
  }
  if (stripFormatting) {
    td.addRule('stripEmphasis', {
      filter: ['strong', 'b', 'em', 'i', 'u', 'mark'],
      replacement: (content) => content
    })
  }

  // Convert simple HTML tables cleanly to Markdown pipe tables
  td.addRule('pipeTables', {
    filter: 'table',
    replacement: (_content, node) => {
      const el = node as HTMLElement
      const rowEls = Array.from(el.querySelectorAll?.('tr') ?? [])
      if (!rowEls.length) return ''
      const matrix = rowEls.map((tr) =>
        Array.from(tr.querySelectorAll('th, td')).map((cell) =>
          (cell.textContent ?? '').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|')
        )
      )
      const cols = matrix.reduce((m, r) => Math.max(m, r.length), 0)
      if (!cols) return ''
      const norm = (r: string[]) => '| ' + Array.from({ length: cols }, (_, i) => r[i] ?? '').join(' | ') + ' |'
      const sep = '| ' + Array.from({ length: cols }, () => '---').join(' | ') + ' |'
      return `\n\n${norm(matrix[0])}\n${sep}\n${matrix.slice(1).map(norm).join('\n')}\n\n`
    }
  })

  let md = td.turndown(cleanedHtml).replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ')
  md = md
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
  if (collapseBlankLines) {
    md = md.replace(/\n{3,}/g, '\n\n')
  }
  md = md.trim()

  const lineCount = md ? md.split('\n').length : 0
  return {
    markdown: md,
    status: `${lineCount} 行 · ${md.length} 字符`
  }
}

export function normalizeHashDigest(input: string): string {
  return input.trim().toLowerCase().replace(/^0x/i, '').replace(/[\s:-]+/g, '')
}

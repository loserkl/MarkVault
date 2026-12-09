import { checkText, TEXT_LIMIT, type DataRow, type DataValue } from './workbenchData'

export type SqlOperation = 'insert' | 'select' | 'update' | 'delete'
export type SqlDialect = 'standard' | 'mysql' | 'sqlserver'

function quoteSqlIdentifier(identifier: string, dialect: SqlDialect): string {
  if (!identifier.trim() || /[\x00-\x1f\x7f]/.test(identifier)) throw new Error('表名或字段名为空或包含非法字符')
  if (dialect === 'sqlserver') return `[${identifier.replaceAll(']', ']]')}]`
  const quote = dialect === 'mysql' ? '`' : '"'
  return `${quote}${identifier.replaceAll(quote, quote + quote)}${quote}`
}

function sqlValue(value: DataValue, dialect: SqlDialect): string {
  if (value === null) return 'NULL'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return dialect === 'sqlserver' ? (value ? '1' : '0') : (value ? 'TRUE' : 'FALSE')
  let text = typeof value === 'object' ? JSON.stringify(value) : value
  if (text.includes('\0')) throw new Error('SQL 字符串不能包含空字节')
  if (dialect === 'mysql') text = text.replaceAll('\\', '\\\\')
  return `${dialect === 'sqlserver' ? 'N' : ''}'${text.replaceAll("'", "''")}'`
}

function protectedSqlTokenEnd(sql: string, position: number, dialect: SqlDialect): number | null {
  const char = sql[position]
  const next = sql[position + 1]
  if ((char === '-' && next === '-' && (dialect !== 'mysql' || /[\s\x00-\x1f]/.test(sql[position + 2] ?? ' '))) || (dialect === 'mysql' && char === '#')) {
    const end = sql.indexOf('\n', position)
    return end < 0 ? sql.length : end
  }
  if (char === '/' && next === '*') {
    const end = sql.indexOf('*/', position + 2)
    if (end < 0) throw new Error('SQL 块注释未闭合')
    return end + 2
  }
  if (char === "'" || char === '"' || char === '`' || (dialect === 'sqlserver' && char === '[')) {
    const quote = char === '[' ? ']' : char
    const escapedString = dialect === 'standard' && char === "'" && /(?:^|[^\w])E$/i.test(sql.slice(Math.max(0, position - 2), position))
    let index = position + 1
    while (index < sql.length) {
      if ((dialect === 'mysql' || escapedString) && sql[index] === '\\') index += 2
      else if (sql[index] === quote) {
        index++
        if (sql[index] === quote) index++
        else return index
      } else index++
    }
    throw new Error('SQL 字符串或标识符未闭合')
  }
  if (char === '$') {
    const tag = /^(?:\$\$|\$[A-Za-z_][A-Za-z0-9_]*\$)/.exec(sql.slice(position))?.[0]
    if (tag) {
      const end = sql.indexOf(tag, position + tag.length)
      if (end < 0) throw new Error('SQL 字符串未闭合')
      return end + tag.length
    }
  }
  return null
}

function sqlTokensForComparison(sql: string, dialect: SqlDialect): string[] {
  const tokens: string[] = []
  const pattern = /(?:\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|[\p{L}_$][\p{L}\p{N}_$]*|::|->>|->|#>>|#>|>=|<=|<>|!=|\|\||:=|&&|!~\*|!~|~\*|@>|<@|\?\||\?&|\$\d+|[^\s])/uy
  let position = 0
  while (position < sql.length) {
    if (tokens.length > 100_000) throw new Error('SQL 语句过长，请分段处理')
    if (/\s/.test(sql[position])) { position++; continue }
    const protectedEnd = protectedSqlTokenEnd(sql, position, dialect)
    if (protectedEnd !== null) {
      tokens.push(`protected:${sql.slice(position, protectedEnd).trimEnd()}`)
      position = protectedEnd
      continue
    }
    pattern.lastIndex = position
    const token = pattern.exec(sql)?.[0]
    if (!token) throw new Error('SQL 包含无法识别的字符')
    // Prefixes such as N'...', E'...' and :name must remain adjacent to their operand.
    const next = sql[position + token.length]
    const prefixedQuote = /^(?:N|E|B|X)$/i.test(token) && next === "'"
    const namedPlaceholder = (token === ':' || token === '@') && !!next && /[\w_]/.test(next)
    tokens.push(`token:${token.toUpperCase()}${prefixedQuote || namedPlaceholder ? ':adjacent' : ''}`)
    position += token.length
  }
  return tokens
}

export async function formatSqlSafely(sql: string, dialect: SqlDialect): Promise<string> {
  checkText(sql)
  if (!sql.trim()) throw new Error('请输入 SQL 语句')
  const before = sqlTokensForComparison(sql, dialect)
  const { formatCode } = await import('../components/editor/codeFormatter')
  const { formatted, error } = formatCode(sql, 'sql')
  if (error) throw new Error(error)
  const after = sqlTokensForComparison(formatted, dialect)
  if (before.length !== after.length || before.some((token, index) => token !== after[index])) {
    throw new Error('包含当前格式化器无法安全处理的语法，请保留原始 SQL')
  }
  return checkText(formatted)
}

export function substituteSqlParameters(sql: string, values: DataValue, dialect: SqlDialect): string {
  checkText(sql)
  if (!values || typeof values !== 'object') throw new Error('参数需要 JSON 对象或数组')
  const result: string[] = []
  let position = 0
  let copyStart = 0
  let positionalIndex = 0
  let outputLength = 0
  const append = (text: string) => {
    if ((outputLength += text.length) > TEXT_LIMIT) throw new Error('SQL 输出超过 2 Mi 字符上限，请分批处理')
    result.push(text)
  }
  const replace = (value: DataValue, end: number) => {
    append(sql.slice(copyStart, position))
    append(sqlValue(value, dialect))
    position = end
    copyStart = end
  }
  while (position < sql.length) {
    const char = sql[position]
    const next = sql[position + 1]
    const protectedEnd = protectedSqlTokenEnd(sql, position, dialect)
    if (protectedEnd !== null) position = protectedEnd
    else if (char === '?' && Array.isArray(values)) {
      if (positionalIndex >= values.length) throw new Error('SQL 中的 ? 参数数量超过数组长度')
      replace(values[positionalIndex++], position + 1)
    } else if (char === ':' && next !== ':' && sql[position - 1] !== ':' && !Array.isArray(values)) {
      const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(position + 1))?.[0]
      if (name) {
        if (!Object.hasOwn(values, name)) throw new Error(`缺少 SQL 参数 ${name}`)
        replace(values[name], position + 1 + name.length)
      } else position++
    } else position++
  }
  if (Array.isArray(values) && positionalIndex !== values.length) throw new Error('SQL ? 占位符数量与参数数组长度不一致')
  append(sql.slice(copyStart))
  return result.join('')
}

export function generateSql(records: DataRow[], table: string, key: string, operation: SqlOperation, dialect: SqlDialect): string {
  if (!records.length) throw new Error('没有可生成 SQL 的记录')
  const quotedTable = table.trim().split('.').map((part) => quoteSqlIdentifier(part.trim(), dialect)).join('.')
  const quote = (identifier: string) => quoteSqlIdentifier(identifier, dialect)
  const literal = (value: DataValue) => sqlValue(value, dialect)
  const lines: string[] = []
  let length = 0
  for (const [index, row] of records.entries()) {
    const columns = Object.keys(row)
    let line: string
    if (operation === 'insert') {
      if (!columns.length) throw new Error(`第 ${index + 1} 条记录没有字段`)
      line = `INSERT INTO ${quotedTable} (${columns.map(quote).join(', ')}) VALUES (${columns.map((column) => literal(row[column])).join(', ')});`
    } else {
      const value = Object.hasOwn(row, key) ? row[key] : undefined
      if (!key.trim() || value === null || value === undefined || value === '' || typeof value === 'object') {
        throw new Error(`第 ${index + 1} 条记录缺少有效主键 ${key || '（请选择）'}`)
      }
      const where = `WHERE ${quote(key)} = ${literal(value)}`
      if (operation === 'select') line = `SELECT * FROM ${quotedTable} ${where};`
      else if (operation === 'delete') line = `DELETE FROM ${quotedTable} ${where};`
      else {
        const updateColumns = columns.filter((column) => column !== key)
        if (!updateColumns.length) throw new Error(`第 ${index + 1} 条记录没有可更新的字段`)
        line = `UPDATE ${quotedTable} SET ${updateColumns.map((column) => `${quote(column)} = ${literal(row[column])}`).join(', ')} ${where};`
      }
    }
    length += line.length + 1
    if (length > 2 * 1024 * 1024) throw new Error('SQL 输出过大，请分批生成')
    lines.push(line)
  }
  return lines.join('\n')
}

type Comparable = DataValue | undefined

function equivalent(left: Comparable, right: Comparable, strict: boolean): boolean {
  if (left === right) return true
  if (left == null || right == null) return false
  if (typeof left !== 'object' && typeof right !== 'object') return !strict && String(left) === String(right)
  if (typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((item, index) => equivalent(item, right[index], strict))
  }
  const leftKeys = Object.keys(left)
  return leftKeys.length === Object.keys(right).length && leftKeys.every((key) => Object.hasOwn(right, key) && equivalent(left[key], right[key], strict))
}

export interface DataComparisonRow {
  key: string
  kind: 'added' | 'removed' | 'changed' | 'same'
  fields: { field: string; oldValue?: DataValue; newValue?: DataValue }[]
}

export function compareDataRows(oldRecords: DataRow[], newRecords: DataRow[], keyColumn: string, strict = false): DataComparisonRow[] {
  function indexRows(rows: DataRow[], side: string): Map<string, DataRow> {
    const result = new Map<string, DataRow>()
    for (const [index, row] of rows.entries()) {
      const value = Object.hasOwn(row, keyColumn) ? row[keyColumn] : undefined
      if (value == null || typeof value === 'object' || value === '') throw new Error(`${side}第 ${index + 1} 条记录缺少主键 ${keyColumn}`)
      const key = strict ? JSON.stringify(value) : String(value)
      if (result.has(key)) throw new Error(`${side}主键重复：${String(value)}`)
      result.set(key, row)
    }
    return result
  }
  if (!keyColumn.trim()) throw new Error('请填写唯一主键字段，例如 id')
  const before = indexRows(oldRecords, '原数据')
  const after = indexRows(newRecords, '新数据')
  const results: DataComparisonRow[] = []
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(key)
    const next = after.get(key)
    const fields = [...new Set([...Object.keys(old ?? {}), ...Object.keys(next ?? {})])]
      .filter((field) => !equivalent(old?.[field], next?.[field], strict))
      .map((field) => ({ field, oldValue: old?.[field], newValue: next?.[field] }))
    results.push({ key: String((old ?? next)![keyColumn]), kind: !old ? 'added' : !next ? 'removed' : fields.length ? 'changed' : 'same', fields })
  }
  return results
}

export type LogLevel = 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'TRACE' | 'OTHER'
export type LogLine = { number: number; text: string; level: LogLevel }

function logLevel(line: string): LogLevel | null {
  const prefix = line.slice(0, 500)
  const level = (/"level"\s*:\s*"(FATAL|CRITICAL|ERROR|WARNING|WARN|INFO|DEBUG|TRACE)"/i.exec(prefix)?.[1] ??
    /(?:^|[\s\[(])(?:level[=:]\s*"?)?(FATAL|CRITICAL|ERROR|WARNING|WARN|INFO|DEBUG|TRACE)(?:$|[\s\]":),])/i.exec(prefix)?.[1])?.toUpperCase()
  if (level === 'FATAL' || level === 'CRITICAL' || level === 'ERROR') return 'ERROR'
  if (level === 'WARN' || level === 'WARNING') return 'WARN'
  if (level === 'INFO' || level === 'DEBUG' || level === 'TRACE') return level
  return null
}

function stackLine(line: string): boolean {
  return /^\s*(?:at\s+|Caused by:|Suppressed:|Traceback\b|File\s+"|\.\.\. \d+ more)/.test(line)
}

function containsException(line: string): boolean {
  return /\b(?:[\w.$]*Exception|Traceback|[\w.$]*Error)\b/.test(line)
}

export function parseLog(text: string): LogLine[] {
  checkText(text)
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (!lines[lines.length - 1]) lines.pop()
  if (lines.length > 100_000) throw new Error('日志超过 100000 行，请分段处理')
  let previous: LogLevel = 'OTHER'
  return lines.map((text, index) => {
    const level = logLevel(text) ?? (/^\s*Traceback\b/.test(text) ? 'ERROR' : stackLine(text) ? previous : 'OTHER')
    previous = level
    return { number: index + 1, text, level }
  })
}

export function filterLog(lines: LogLine[], level: LogLevel | 'ALL', query: string, exceptionsOnly: boolean): LogLine[] {
  const needle = query.trim().toLowerCase()
  if (!exceptionsOnly) return lines.filter((line) => (level === 'ALL' || line.level === level) && (!needle || line.text.toLowerCase().includes(needle)))
  const exceptions: LogLine[] = []
  let includeStack = false
  for (const line of lines) {
    if (/^\s*Traceback\b/.test(line.text)) includeStack = true
    else if (!stackLine(line.text)) includeStack = line.level === 'ERROR' || containsException(line.text)
    if (includeStack && (level === 'ALL' || line.level === level) && (!needle || line.text.toLowerCase().includes(needle))) exceptions.push(line)
  }
  return exceptions
}

export const LOG_FILE_LIMIT = 200 * 1024 * 1024

export interface StreamLogResult {
  rows: LogLine[]
  total: number
  matched: number
  counts: Partial<Record<LogLevel, number>>
  output: string
  truncated: boolean
  page: number
}

export async function scanLogFile(file: File, options: {
  level: LogLevel | 'ALL'
  query: string
  exceptionsOnly: boolean
  page?: number
  pageSize?: number
  signal?: AbortSignal
  onProgress?: (percent: number) => void
}): Promise<StreamLogResult> {
  if (file.size > LOG_FILE_LIMIT) throw new Error('日志文件超过 200 MiB 上限，请分段分析')
  const { signal } = options
  signal?.throwIfAborted()
  const page = Math.max(0, Math.floor(options.page ?? 0))
  const pageSize = Math.max(1, Math.min(200, Math.floor(options.pageSize ?? 100)))
  const start = page * pageSize
  const needle = options.query.trim().toLowerCase()
  if (needle.length > 512) throw new Error('搜索关键词最多支持 512 字符')
  const decoder = new TextDecoder()
  const lines: LogLine[] = []
  const counts: Partial<Record<LogLevel, number>> = {}
  const outputParts: string[] = []
  let outputBatch: string[] = []
  let outputLength = 0
  let truncated = false
  let total = 0
  let matched = 0
  let physicalBytes = 0
  let level: LogLevel = 'OTHER'
  let includeStack = false
  let current = ''
  let currentTruncated = false
  let currentContainsQuery = !needle
  let searchTail = ''
  let exceptionTail = ''
  let currentContainsException = false
  let ignoreNextLF = false

  const appendFragment = (fragment: string) => {
    const remaining = TEXT_LIMIT - current.length
    if (remaining > 0) current += fragment.slice(0, remaining)
    if (fragment.length > remaining) currentTruncated = true
    if (!currentContainsQuery) {
      const search = searchTail + fragment.toLowerCase()
      currentContainsQuery = search.includes(needle)
      searchTail = needle.length > 1 ? search.slice(-(needle.length - 1)) : ''
    }
    if (options.exceptionsOnly && !currentContainsException) {
      const search = exceptionTail + fragment
      currentContainsException = containsException(search)
      exceptionTail = search.slice(-128)
    }
  }
  const completeLine = () => {
    const text = current
    const isTraceback = /^\s*Traceback\b/.test(text)
    const isStackLine = stackLine(text)
    level = logLevel(text) ?? (isTraceback ? 'ERROR' : isStackLine ? level : 'OTHER')
    if (isTraceback) includeStack = true
    else if (!isStackLine) includeStack = level === 'ERROR' || currentContainsException
    total++
    counts[level] = (counts[level] ?? 0) + 1
    if ((options.level === 'ALL' || level === options.level) && (!options.exceptionsOnly || includeStack) && currentContainsQuery) {
      if (matched >= start && matched < start + pageSize) {
        lines.push({ number: total, level, text: text.length > 4000 || currentTruncated ? `${text.slice(0, 4000)}…` : text })
      }
      if (outputLength < TEXT_LIMIT) {
        const separator = matched ? '\n' : ''
        const available = TEXT_LIMIT - outputLength - separator.length
        if (available >= 0) {
          const retained = separator + text.slice(0, available)
          outputLength += retained.length
          outputBatch.push(retained)
          if (outputBatch.length >= 1000) {
            outputParts.push(outputBatch.join(''))
            outputBatch = []
          }
        }
        if (text.length > available || currentTruncated) truncated = true
      } else truncated = true
      matched++
    }
    current = ''
    searchTail = ''
    currentContainsQuery = !needle
    currentContainsException = false
    exceptionTail = ''
    currentTruncated = false
  }
  const consume = (chunk: string) => {
    let offset = 0
    if (ignoreNextLF && chunk[0] === '\n') offset++
    if (!chunk.length) return
    ignoreNextLF = false
    const newline = /\r\n|\r|\n/g
    newline.lastIndex = offset
    let match: RegExpExecArray | null
    while ((match = newline.exec(chunk))) {
      appendFragment(chunk.slice(offset, match.index))
      completeLine()
      offset = match.index + match[0].length
      if (match[0] === '\r' && offset === chunk.length) ignoreNextLF = true
    }
    if (offset < chunk.length) appendFragment(chunk.slice(offset))
  }

  const reader = file.stream().getReader()
  const abort = () => { void reader.cancel().catch(() => undefined) }
  signal?.addEventListener('abort', abort, { once: true })
  let lastReported = -1
  let lastYield = Date.now()
  try {
    while (true) {
      signal?.throwIfAborted()
      const chunk = await reader.read()
      signal?.throwIfAborted()
      if (chunk.done) break
      consume(decoder.decode(chunk.value, { stream: true }))
      physicalBytes += chunk.value.byteLength
      const percent = Math.min(99, Math.floor(file.size ? physicalBytes * 100 / file.size : 0))
      if (percent !== lastReported) { lastReported = percent; options.onProgress?.(percent) }
      if (Date.now() - lastYield > 20) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
        lastYield = Date.now()
      }
    }
    consume(decoder.decode())
    if (current || currentTruncated) completeLine()
    options.onProgress?.(100)
    outputParts.push(outputBatch.join(''))
    return { rows: lines, counts, total, matched, output: outputParts.join(''), truncated, page }
  } finally {
    signal?.removeEventListener('abort', abort)
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

export const CRON_FIELDS = [
  { label: '秒', min: 0, max: 59 },
  { label: '分钟', min: 0, max: 59 },
  { label: '小时', min: 0, max: 23 },
  { label: '日', min: 1, max: 31 },
  { label: '月', min: 1, max: 12 },
  { label: '星期', min: 0, max: 7 }
] as const
export type CronDialect = 'unix' | 'quartz'
type CronField = { values: number[]; any: boolean }
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']

function readCronField(raw: string, min: number, max: number, label: string, names: string[] = [], nameStart = min, allowQuestion = false): CronField {
  const text = raw.toUpperCase()
  if (text === '?') {
    if (!allowQuestion) throw new Error(`${label}不支持 ?`)
    return { values: Array.from({ length: max - min + 1 }, (_, index) => min + index), any: true }
  }
  const parse = (token: string): number => {
    const nameIndex = names.indexOf(token)
    const value = nameIndex >= 0 ? nameIndex + nameStart : /^\d+$/.test(token) ? Number(token) : NaN
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${label}字段无效：${token}，范围 ${min}–${max}`)
    return value
  }
  const values = new Set<number>()
  for (const part of text.split(',')) {
    const [range, stepText, extra] = part.split('/')
    if (extra !== undefined || !range || (stepText !== undefined && (!/^\d+$/.test(stepText) || +stepText < 1 || +stepText > max - min + 1))) throw new Error(`${label}步长无效`)
    const step = Number(stepText ?? 1)
    let start = min
    let end = max
    if (range !== '*') {
      const [from, to, trailing] = range.split('-')
      if (trailing !== undefined) throw new Error(`${label}范围无效`)
      start = parse(from)
      end = to === undefined ? (stepText === undefined ? start : max) : parse(to)
    }
    if (start > end) throw new Error(`${label}范围起点不能大于终点`)
    for (let value = start; value <= end; value += step) values.add(value)
  }
  return { values: [...values].sort((a, b) => a - b), any: text === '*' || text.startsWith('*/') }
}

export function nextCronRuns(expression: string, dialect: CronDialect, after = new Date(), count = 10, utc = false): Date[] {
  const parts = expression.trim().split(/\s+/)
  if ((dialect === 'unix' && parts.length !== 5) || (dialect === 'quartz' && parts.length !== 6 && parts.length !== 7)) {
    throw new Error(dialect === 'unix' ? 'Linux Cron 需要 5 个字段' : 'Quartz Cron 需要 6 个字段，可附加年份')
  }
  const [secondsRaw, minutesRaw, hoursRaw, daysRaw, monthsRaw, weekdaysRaw, yearRaw] = dialect === 'unix' ? ['0', ...parts] : parts
  const quartz = dialect === 'quartz'
  if (quartz && (daysRaw === '?') === (weekdaysRaw === '?')) throw new Error('Quartz 需要在日与星期字段之一使用 ?')
  const seconds = readCronField(secondsRaw, 0, 59, '秒').values
  const minutes = readCronField(minutesRaw, 0, 59, '分钟').values
  const hours = readCronField(hoursRaw, 0, 23, '小时').values
  const days = readCronField(daysRaw, 1, 31, '日', [], 1, quartz)
  const months = readCronField(monthsRaw, 1, 12, '月', MONTHS, 1).values
  const weekdays = readCronField(weekdaysRaw, quartz ? 1 : 0, 7, '星期', DAYS, quartz ? 1 : 0, quartz)
  const years = yearRaw ? readCronField(yearRaw, 1970, 2199, '年').values : null
  const weekdayValues = weekdays.values.map((day) => quartz ? day - 1 : day % 7)
  const year = utc ? after.getUTCFullYear() : after.getFullYear()
  const month = utc ? after.getUTCMonth() : after.getMonth()
  const day = utc ? after.getUTCDate() : after.getDate()
  const origin = new Date(Date.UTC(year, month, day))
  const results: Date[] = []
  const maxCount = Math.max(1, Math.min(50, Math.floor(count)))
  for (let dayOffset = 0; dayOffset <= 3660 && results.length < maxCount; dayOffset++) {
    const date = new Date(origin.getTime() + dayOffset * 86400000)
    const y = date.getUTCFullYear()
    const m = date.getUTCMonth()
    const d = date.getUTCDate()
    if ((years && !years.includes(y)) || !months.includes(m + 1)) continue
    const dayMatch = days.values.includes(d)
    const weekMatch = weekdayValues.includes(date.getUTCDay())
    const matches = !quartz && !days.any && !weekdays.any ? dayMatch || weekMatch : dayMatch && weekMatch
    if (!matches) continue
    // Local days can be 23 or 25 hours; include both occurrences of a repeated hour and skip non-existent times.
    const shift = utc ? 0 : new Date(y, m, d + 1).getTimezoneOffset() - new Date(y, m, d).getTimezoneOffset()
    const candidates: Date[] = []
    for (const hour of hours) {
      for (const minute of minutes) {
        for (const second of seconds) {
          const candidate = utc ? new Date(Date.UTC(y, m, d, hour, minute, second)) : new Date(y, m, d, hour, minute, second)
          if (!utc && (candidate.getFullYear() !== y || candidate.getMonth() !== m || candidate.getDate() !== d || candidate.getHours() !== hour || candidate.getMinutes() !== minute)) continue
          if (candidate > after) candidates.push(candidate)
          if (shift > 0) {
            const repeated = new Date(candidate.getTime() + shift * 60000)
            if (repeated.getHours() === hour && repeated.getMinutes() === minute && repeated.getDate() === d && repeated > after) candidates.push(repeated)
          }
          if (!shift && candidates.length >= maxCount - results.length) break
        }
        if (!shift && candidates.length >= maxCount - results.length) break
      }
      if (!shift && candidates.length >= maxCount - results.length) break
    }
    candidates.sort((a, b) => a.getTime() - b.getTime())
    results.push(...candidates.slice(0, maxCount - results.length))
  }
  return results
}

import { checkText, TEXT_LIMIT, type DataRow, type DataValue } from './workbenchData'

export type SqlOperation = 'insert' | 'select' | 'update' | 'delete' | 'upsert' | 'select_in'
export type SqlDialect = 'standard' | 'mysql' | 'sqlserver'

export function minifySql(sql: string, dialect: SqlDialect): string {
  checkText(sql)
  const normalized = sql.replace(/^\uFEFF/, '').replace(/\u00A0/g, ' ').trim()
  if (!normalized) throw new Error('请输入 SQL 语句')
  const parts: string[] = []
  let pos = 0
  while (pos < normalized.length) {
    if (/\s/.test(normalized[pos])) {
      while (pos < normalized.length && /\s/.test(normalized[pos])) pos++
      if (parts.length && !parts[parts.length - 1].endsWith(' ')) parts.push(' ')
      continue
    }
    const end = protectedSqlTokenEnd(normalized, pos, dialect)
    if (end !== null) {
      const chunk = normalized.slice(pos, end)
      const isComment =
        chunk.startsWith('--') || chunk.startsWith('/*') || (dialect === 'mysql' && chunk.startsWith('#'))
      if (!isComment) parts.push(chunk)
      pos = end
      continue
    }
    parts.push(normalized[pos++])
  }
  return parts.join('').replace(/\s+/g, ' ').trim()
}

export interface DetectedSqlPlaceholder {
  kind: 'positional' | 'named'
  token: string
  name: string
  index: number
}

export function extractSqlPlaceholders(sql: string, dialect: SqlDialect): DetectedSqlPlaceholder[] {
  const found: DetectedSqlPlaceholder[] = []
  const seenNamed = new Set<string>()
  let pos = 0
  let positionalIdx = 0
  while (pos < sql.length) {
    try {
      const end = protectedSqlTokenEnd(sql, pos, dialect)
      if (end !== null) {
        pos = end
        continue
      }
    } catch {
      break
    }
    const ch = sql[pos]
    const next = sql[pos + 1]
    if (ch === '?') {
      positionalIdx++
      found.push({ kind: 'positional', token: '?', name: `参数 ${positionalIdx}`, index: positionalIdx - 1 })
      pos++
    } else if (ch === ':' && next !== ':' && sql[pos - 1] !== ':') {
      const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(pos + 1))?.[0]
      if (name) {
        if (!seenNamed.has(name)) {
          seenNamed.add(name)
          found.push({ kind: 'named', token: `:${name}`, name, index: found.length })
        }
        pos += 1 + name.length
      } else pos++
    } else pos++
  }
  return found
}

function parseSafeNumericToken(raw: string, preserveLeadingZero: boolean): number | string {
  const trimmed = raw.trim()
  if (preserveLeadingZero && /^-?0\d+$/.test(trimmed)) {
    return trimmed
  }
  if (/^-?\d+$/.test(trimmed)) {
    const n = Number(trimmed)
    return Number.isSafeInteger(n) ? n : trimmed
  }
  if (/^-?\d+\.\d+$/.test(trimmed)) {
    const sigDigits = trimmed.replace(/^-/, '').replace('.', '').length
    const n = Number(trimmed)
    return sigDigits <= 15 && Number.isFinite(n) ? n : trimmed
  }
  return trimmed
}

/** Parse MyBatis / JDBC log lines like: `Parameters: 1001(Long), paid(String), null, true(Boolean)` */
export function parseMyBatisParameters(raw: string): DataValue[] {
  const cleaned = raw.trim().replace(/^.*?Parameters:\s*/i, '').trim()
  if (!cleaned) {
    return []
  }
  const items: string[] = []
  let cur = ''
  let depth = 0
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]
    if (ch === '(') {
      depth++
    } else if (ch === ')' && depth > 0) {
      depth--
    }
    if (ch === ',' && depth === 0) {
      items.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  if (cur.trim()) {
    items.push(cur.trim())
  }
  return items.map((item): DataValue => {
    if (/^null$/i.test(item)) {
      return null
    }
    const typed = /^(.*)\((Integer|Long|Short|Byte|Double|Float|BigDecimal|Number|Boolean|String|Timestamp|Date|LocalDate|LocalDateTime)\)$/i.exec(item)
    if (!typed) {
      if (/^-?\d+(?:\.\d+)?$/.test(item)) {
        return parseSafeNumericToken(item, true)
      }
      if (/^(?:true|false)$/i.test(item)) {
        return item.toLowerCase() === 'true'
      }
      return item
    }
    const val = typed[1]
    const type = typed[2].toLowerCase()
    if (['integer', 'long', 'short', 'byte', 'double', 'float', 'bigdecimal', 'number'].includes(type)) {
      return parseSafeNumericToken(val, false)
    }
    if (type === 'boolean') {
      return val.toLowerCase() === 'true'
    }
    return val
  })
}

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
      if ((dialect === 'mysql' && char !== '`' || escapedString) && sql[index] === '\\') index += 2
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
  const normalizedSql = sql.replace(/^\uFEFF/, '').replace(/\u00A0/g, ' ')
  if (!normalizedSql.trim()) throw new Error('请输入 SQL 语句')
  const before = sqlTokensForComparison(normalizedSql, dialect)
  const { formatCode } = await import('../components/editor/codeFormatter')
  const { formatted, error } = formatCode(normalizedSql, 'sql')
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
  let namedReplaced = 0
  let sawPositional = false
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
    else if (char === '?') {
      sawPositional = true
      if (Array.isArray(values)) {
        if (positionalIndex >= values.length) throw new Error('SQL 中的 ? 参数数量超过数组长度')
        replace(values[positionalIndex++], position + 1)
      } else position++
    } else if (char === ':' && next !== ':' && sql[position - 1] !== ':' && !Array.isArray(values)) {
      const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(position + 1))?.[0]
      if (name) {
        if (!Object.hasOwn(values, name)) throw new Error(`缺少 SQL 参数 ${name}`)
        namedReplaced++
        replace(values[name], position + 1 + name.length)
      } else position++
    } else position++
  }
  if (Array.isArray(values) && positionalIndex !== values.length) throw new Error('SQL ? 占位符数量与参数数组长度不一致')
  if (!Array.isArray(values) && sawPositional && namedReplaced === 0) throw new Error('SQL 使用了 ? 占位符，请提供 JSON 数组参数（例如 [1, "value"]）')
  append(sql.slice(copyStart))
  return result.join('')
}

export interface GenerateSqlOptions {
  columns?: string[]
  batchSize?: number
  wrapTransaction?: boolean
}

export function generateSql(
  records: DataRow[],
  table: string,
  key: string,
  operation: SqlOperation,
  dialect: SqlDialect,
  options?: GenerateSqlOptions
): string {
  if (!records.length) throw new Error('没有可生成 SQL 的记录')
  const quotedTable = table.trim().split('.').map((part) => quoteSqlIdentifier(part.trim(), dialect)).join('.')
  const quote = (identifier: string) => quoteSqlIdentifier(identifier, dialect)
  const literal = (value: DataValue) => sqlValue(value, dialect)
  const keyCol = key.trim()
  const selectedCols = options?.columns?.length ? options.columns : null
  const batchSize = Math.max(1, Math.min(500, Math.floor(options?.batchSize ?? 1)))
  const lines: string[] = []
  let length = 0
  const pushLine = (line: string) => {
    length += line.length + 1
    if (length > 2 * 1024 * 1024) throw new Error('SQL 输出过大，请分批生成')
    lines.push(line)
  }

  if (options?.wrapTransaction) {
    pushLine(dialect === 'sqlserver' ? 'BEGIN TRANSACTION;' : 'BEGIN;')
  }

  if (operation === 'select_in') {
    const keys: DataValue[] = []
    for (const [index, row] of records.entries()) {
      const value = Object.hasOwn(row, keyCol) ? row[keyCol] : undefined
      if (!keyCol || value === null || value === undefined || value === '' || typeof value === 'object') {
        throw new Error(`第 ${index + 1} 条记录缺少有效主键 ${keyCol || '（请选择）'}`)
      }
      keys.push(value)
    }
    const proj = selectedCols ? selectedCols.map(quote).join(', ') : '*'
    const chunkLimit = Math.max(1, batchSize > 1 ? batchSize : 200)
    for (let i = 0; i < keys.length; i += chunkLimit) {
      const chunk = keys.slice(i, i + chunkLimit).map(literal).join(', ')
      pushLine(`SELECT ${proj} FROM ${quotedTable} WHERE ${quote(keyCol)} IN (${chunk});`)
    }
  } else if (operation === 'insert' && batchSize > 1) {
    const allCols = selectedCols ?? [...new Set(records.flatMap((r) => Object.keys(r)))]
    if (!allCols.length) throw new Error('没有可生成的字段')
    const colList = allCols.map(quote).join(', ')
    for (let i = 0; i < records.length; i += batchSize) {
      const slice = records.slice(i, i + batchSize)
      const tuples = slice
        .map((row) => `(${allCols.map((col) => literal(Object.hasOwn(row, col) ? row[col] : null)).join(', ')})`)
        .join(',\n  ')
      pushLine(`INSERT INTO ${quotedTable} (${colList}) VALUES\n  ${tuples};`)
    }
  } else {
    for (const [index, row] of records.entries()) {
      const rowCols = Object.keys(row)
      const columns = selectedCols ? selectedCols.filter((c) => Object.hasOwn(row, c)) : rowCols
      let line: string
      if (operation === 'insert') {
        if (!columns.length) throw new Error(`第 ${index + 1} 条记录没有字段`)
        line = `INSERT INTO ${quotedTable} (${columns.map(quote).join(', ')}) VALUES (${columns.map((column) => literal(row[column])).join(', ')});`
      } else {
        const value = Object.hasOwn(row, keyCol) ? row[keyCol] : undefined
        if (!keyCol || value === null || value === undefined || value === '' || typeof value === 'object') {
          throw new Error(`第 ${index + 1} 条记录缺少有效主键 ${keyCol || '（请选择）'}`)
        }
        const where = `WHERE ${quote(keyCol)} = ${literal(value)}`
        if (operation === 'select') {
          const proj = selectedCols ? selectedCols.map(quote).join(', ') : '*'
          line = `SELECT ${proj} FROM ${quotedTable} ${where};`
        } else if (operation === 'delete') {
          line = `DELETE FROM ${quotedTable} ${where};`
        } else if (operation === 'upsert') {
          const allCols = columns.includes(keyCol) ? columns : [keyCol, ...columns]
          const updateCols = allCols.filter((c) => c !== keyCol)
          const colList = allCols.map(quote).join(', ')
          const valList = allCols.map((c) => literal(row[c] ?? null)).join(', ')
          if (dialect === 'mysql') {
            const setClause = updateCols.length
              ? updateCols.map((c) => `${quote(c)} = VALUES(${quote(c)})`).join(', ')
              : `${quote(keyCol)} = ${quote(keyCol)}`
            line = `INSERT INTO ${quotedTable} (${colList}) VALUES (${valList}) ON DUPLICATE KEY UPDATE ${setClause};`
          } else if (dialect === 'sqlserver') {
            const setClause = updateCols.length
              ? updateCols.map((c) => `${quote(c)} = ${literal(row[c] ?? null)}`).join(', ')
              : `${quote(keyCol)} = ${literal(value)}`
            line = `IF EXISTS (SELECT 1 FROM ${quotedTable} ${where}) UPDATE ${quotedTable} SET ${setClause} ${where}; ELSE INSERT INTO ${quotedTable} (${colList}) VALUES (${valList});`
          } else {
            const conflictClause = updateCols.length
              ? `DO UPDATE SET ${updateCols.map((c) => `${quote(c)} = EXCLUDED.${quote(c)}`).join(', ')}`
              : 'DO NOTHING'
            line = `INSERT INTO ${quotedTable} (${colList}) VALUES (${valList}) ON CONFLICT (${quote(keyCol)}) ${conflictClause};`
          }
        } else {
          const updateColumns = columns.filter((column) => column !== keyCol)
          if (!updateColumns.length) throw new Error(`第 ${index + 1} 条记录没有可更新的字段`)
          line = `UPDATE ${quotedTable} SET ${updateColumns.map((column) => `${quote(column)} = ${literal(row[column])}`).join(', ')} ${where};`
        }
      }
      pushLine(line)
    }
  }

  if (options?.wrapTransaction) {
    pushLine('COMMIT;')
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

export interface DataComparisonDuplicate {
  key: string
  oldRowNumbers: number[]
  newRowNumbers: number[]
  reason: 'duplicate-key' | 'missing-key'
}

export interface DetailedDataComparisonResult {
  rows: DataComparisonRow[]
  duplicates: DataComparisonDuplicate[]
}

/**
 * Compares two record arrays by keyColumn while isolating duplicate-key or missing-key rows
 * into `duplicates` ("待核对") so ONLY unique-key rows enter deterministic added/changed/removed stats.
 */
export function compareDataRowsDetailed(
  oldRecords: DataRow[],
  newRecords: DataRow[],
  keyColumn: string,
  strict = false
): DetailedDataComparisonResult {
  const keyCol = keyColumn.trim()
  if (!keyCol) throw new Error('请填写唯一主键字段，例如 id')

  const indexAll = (records: DataRow[]) => {
    const byKey = new Map<string, Array<{ rowNo: number; row: DataRow; displayKey: string }>>()
    const missingRows: number[] = []
    for (const [index, row] of records.entries()) {
      const value = Object.hasOwn(row, keyCol) ? row[keyCol] : undefined
      if (value == null || typeof value === 'object' || value === '') {
        missingRows.push(index + 1)
        continue
      }
      const key = strict ? JSON.stringify(value) : String(value)
      const displayKey = strict && typeof value === 'string' ? JSON.stringify(value) : String(value)
      const bucket = byKey.get(key) ?? []
      bucket.push({ rowNo: index + 1, row, displayKey })
      byKey.set(key, bucket)
    }
    return { byKey, missingRows }
  }

  const oldIdx = indexAll(oldRecords)
  const newIdx = indexAll(newRecords)
  const rows: DataComparisonRow[] = []
  const duplicates: DataComparisonDuplicate[] = []

  if (oldIdx.missingRows.length > 0 || newIdx.missingRows.length > 0) {
    duplicates.push({
      key: `（缺少主键 ${keyCol}）`,
      oldRowNumbers: oldIdx.missingRows,
      newRowNumbers: newIdx.missingRows,
      reason: 'missing-key'
    })
  }

  for (const key of new Set([...oldIdx.byKey.keys(), ...newIdx.byKey.keys()])) {
    const oldList = oldIdx.byKey.get(key) ?? []
    const newList = newIdx.byKey.get(key) ?? []
    const displayKey = (oldList[0] ?? newList[0])!.displayKey

    if (oldList.length > 1 || newList.length > 1) {
      duplicates.push({
        key: displayKey,
        oldRowNumbers: oldList.map((e) => e.rowNo),
        newRowNumbers: newList.map((e) => e.rowNo),
        reason: 'duplicate-key'
      })
      continue
    }

    const oldRow = oldList[0]?.row
    const newRow = newList[0]?.row
    const fields = [...new Set([...Object.keys(oldRow ?? {}), ...Object.keys(newRow ?? {})])]
      .filter((field) => !equivalent(oldRow?.[field], newRow?.[field], strict))
      .map((field) => ({ field, oldValue: oldRow?.[field], newValue: newRow?.[field] }))
    rows.push({
      key: displayKey,
      kind: !oldRow ? 'added' : !newRow ? 'removed' : fields.length ? 'changed' : 'same',
      fields
    })
  }

  return { rows, duplicates }
}

export function compareDataRows(oldRecords: DataRow[], newRecords: DataRow[], keyColumn: string, strict = false): DataComparisonRow[] {
  const keyCol = keyColumn.trim()
  function indexRows(rows: DataRow[], side: string): Map<string, DataRow> {
    const result = new Map<string, DataRow>()
    for (const [index, row] of rows.entries()) {
      const value = Object.hasOwn(row, keyCol) ? row[keyCol] : undefined
      if (value == null || typeof value === 'object' || value === '') throw new Error(`${side}第 ${index + 1} 条记录缺少主键 ${keyCol}`)
      const key = strict ? JSON.stringify(value) : String(value)
      if (result.has(key)) throw new Error(`${side}主键重复：${String(value)}`)
      result.set(key, row)
    }
    return result
  }
  if (!keyCol) throw new Error('请填写唯一主键字段，例如 id')
  const before = indexRows(oldRecords, '原数据')
  const after = indexRows(newRecords, '新数据')
  const results: DataComparisonRow[] = []
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(key)
    const next = after.get(key)
    const fields = [...new Set([...Object.keys(old ?? {}), ...Object.keys(next ?? {})])]
      .filter((field) => !equivalent(old?.[field], next?.[field], strict))
      .map((field) => ({ field, oldValue: old?.[field], newValue: next?.[field] }))
    const rawKey = (old ?? next)![keyCol]
    const displayKey = strict && typeof rawKey === 'string' ? JSON.stringify(rawKey) : String(rawKey)
    results.push({ key: displayKey, kind: !old ? 'added' : !next ? 'removed' : fields.length ? 'changed' : 'same', fields })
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

export interface AdvancedLogFilterOptions {
  levels: Set<LogLevel> | null
  query: string
  exclude?: string
  regex?: boolean
  caseSensitive?: boolean
  exceptionsOnly: boolean
  contextLines?: number
}

export function filterLogAdvanced(lines: LogLine[], opts: AdvancedLogFilterOptions): {
  rows: Array<LogLine & { isContext?: boolean }>
  directMatchCount: number
  regexError?: string
} {
  let includeRe: RegExp | null = null
  const q = opts.query.trim()
  if (q && opts.regex) {
    try {
      includeRe = new RegExp(q, opts.caseSensitive ? '' : 'i')
    } catch (err) {
      return {
        rows: [],
        directMatchCount: 0,
        regexError: err instanceof Error ? err.message : '正则表达式无效'
      }
    }
  }
  const needle = q && !opts.regex ? (opts.caseSensitive ? q : q.toLowerCase()) : ''
  const exclude = (opts.exclude ?? '').trim()
  const excludeNeedle = exclude ? (opts.caseSensitive ? exclude : exclude.toLowerCase()) : ''

  const matchedIndexes = new Set<number>()
  let includeStack = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (opts.exceptionsOnly) {
      if (/^\s*Traceback\b/.test(line.text)) includeStack = true
      else if (!stackLine(line.text)) includeStack = line.level === 'ERROR' || containsException(line.text)
      if (!includeStack) continue
    }
    if (opts.levels && opts.levels.size > 0 && !opts.levels.has(line.level)) continue
    const hay = opts.caseSensitive ? line.text : line.text.toLowerCase()
    if (excludeNeedle && hay.includes(excludeNeedle)) continue
    if (includeRe) {
      if (!includeRe.test(line.text)) continue
    } else if (needle && !hay.includes(needle)) continue
    matchedIndexes.add(i)
  }

  const ctx = Math.max(0, Math.min(10, opts.contextLines ?? 0))
  if (ctx === 0) {
    const rows: Array<LogLine & { isContext?: boolean }> = []
    for (const idx of matchedIndexes) rows.push(lines[idx])
    return { rows, directMatchCount: matchedIndexes.size }
  }

  const visibleIndexes = new Set<number>()
  for (const idx of matchedIndexes) {
    const from = Math.max(0, idx - ctx)
    const to = Math.min(lines.length - 1, idx + ctx)
    for (let j = from; j <= to; j++) visibleIndexes.add(j)
  }
  const sorted = [...visibleIndexes].sort((a, b) => a - b)
  return {
    rows: sorted.map((idx) => (matchedIndexes.has(idx) ? lines[idx] : { ...lines[idx], isContext: true })),
    directMatchCount: matchedIndexes.size
  }
}

export interface LogErrorCluster {
  signature: string
  count: number
  firstLine: number
  lastLine: number
  level: LogLevel
  sample: string
}

export function aggregateLogErrors(lines: LogLine[]): LogErrorCluster[] {
  const map = new Map<string, LogErrorCluster>()
  for (const line of lines) {
    if (line.level !== 'ERROR' && line.level !== 'WARN') continue
    if (stackLine(line.text)) continue
    const sig = line.text
      .replace(/^\d{4}[-/]\d{2}[-/]\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\s*/i, '')
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
      .replace(/\b\d{4,}\b/g, '<num>')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140)
    if (!sig) continue
    const key = `${line.level}:${sig}`
    const existing = map.get(key)
    if (existing) {
      existing.count++
      existing.lastLine = line.number
    } else {
      map.set(key, {
        signature: sig,
        count: 1,
        firstLine: line.number,
        lastLine: line.number,
        level: line.level,
        sample: line.text
      })
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.firstLine - b.firstLine)
}

export function describeCronExpression(expression: string, dialect: CronDialect): string {
  const parts = expression.trim().split(/\s+/)
  if ((dialect === 'unix' && parts.length !== 5) || (dialect === 'quartz' && parts.length !== 6 && parts.length !== 7)) {
    return ''
  }
  const [sec, min, hour, dom, mon, dow, year] = dialect === 'unix' ? ['0', ...parts] : parts
  const chunks: string[] = []
  if (year && year !== '*') chunks.push(`${year} 年`)
  if (mon !== '*') chunks.push(mon.startsWith('*/') ? `每 ${mon.slice(2)} 个月` : `${mon} 月`)
  const dowNames: Record<string, string> = {
    '0': '周日', '1': '周一', '2': '周二', '3': '周三', '4': '周四', '5': '周五', '6': '周六', '7': '周日',
    SUN: '周日', MON: '周一', TUE: '周二', WED: '周三', THU: '周四', FRI: '周五', SAT: '周六'
  }
  const formatDow = (raw: string) => {
    const upper = raw.toUpperCase()
    if ((dialect === 'unix' && upper === '1-5') || upper === 'MON-FRI' || (dialect === 'quartz' && upper === '2-6')) {
      return '工作日（周一至周五）'
    }
    if (
      (dialect === 'unix' && (upper === '0,6' || upper === '6,7')) ||
      (dialect === 'quartz' && (upper === '1,7' || upper === '7,1')) ||
      upper === 'SAT,SUN' ||
      upper === 'SUN,SAT'
    ) {
      return '周末'
    }
    return upper
      .split(',')
      .map((seg) =>
        seg
          .split('-')
          .map((tok) => {
            if (dialect === 'quartz' && /^\d+$/.test(tok)) {
              const qIdx = (Number(tok) - 1 + 7) % 7
              return dowNames[String(qIdx)] ?? tok
            }
            return dowNames[tok] ?? tok
          })
          .join('至')
      )
      .join('、')
  }
  if (dom !== '*' && dom !== '?') {
    chunks.push(dom.startsWith('*/') ? `每 ${dom.slice(2)} 天` : `每月 ${dom} 日`)
  }
  if (dow !== '*' && dow !== '?') {
    chunks.push(`每${formatDow(dow)}`)
  }
  if (dom === '*' && (dow === '*' || dow === '?') && mon === '*') {
    if (hour === '*' && min.startsWith('*/')) {
      return `每隔 ${min.slice(2)} 分钟执行一次`
    }
    if (hour.startsWith('*/') && /^\d+$/.test(min)) {
      return `每隔 ${hour.slice(2)} 小时的第 ${min.padStart(2, '0')} 分执行`
    }
    if (hour === '*' && min === '*' && sec === '*') return '每秒执行一次'
    if (dialect === 'quartz' && hour === '*' && min === '*' && sec.startsWith('*/')) {
      return `每隔 ${sec.slice(2)} 秒执行一次`
    }
    if (hour === '*' && min === '*' && (sec === '0' || sec === '*')) return '每分钟执行一次'
    if (hour === '*' && /^\d+$/.test(min)) return `每小时的第 ${min.padStart(2, '0')} 分执行`
    chunks.push('每天')
  }
  if (/^\d+$/.test(hour) && /^\d+$/.test(min)) {
    const timeStr = `${hour.padStart(2, '0')}:${min.padStart(2, '0')}${sec !== '0' ? `:${sec.padStart(2, '0')}` : ''}`
    chunks.push(timeStr)
  } else {
    if (hour !== '*') chunks.push(hour.startsWith('*/') ? `每 ${hour.slice(2)} 小时` : `${hour} 点`)
    if (min !== '*') chunks.push(min.startsWith('*/') ? `每 ${min.slice(2)} 分钟` : `${min} 分`)
    if (dialect === 'quartz' && sec !== '0' && sec !== '*') chunks.push(sec.startsWith('*/') ? `每 ${sec.slice(2)} 秒` : `${sec} 秒`)
  }
  return `${chunks.join(' ')} 执行`
}

function shiftCronWeekday(field: string, direction: 'unixToQuartz' | 'quartzToUnix'): string {
  if (field === '*' || field === '?') return field
  const mapNum = (n: number) => {
    if (direction === 'unixToQuartz') {
      return n === 0 || n === 7 ? 1 : Math.min(7, n + 1)
    }
    return Math.max(0, Math.min(6, n - 1))
  }
  return field
    .split(',')
    .map((segment) => {
      const [rangePart, stepPart] = segment.split('/')
      const rangeMatch = /^(\d)-(\d)$/.exec(rangePart)
      if (rangeMatch) {
        const s = mapNum(Number(rangeMatch[1]))
        const e = mapNum(Number(rangeMatch[2]))
        if (s > e && direction === 'unixToQuartz' && e === 1 && !stepPart) {
          // Wraparound like Unix 5-7 (Fri-Sun) -> Quartz 1,6-7 (or 6-7 -> 1,7)
          return s === 7 ? '1,7' : `1,${s}-7`
        }
        const shiftedRange = `${s}-${e}`
        return stepPart !== undefined ? `${shiftedRange}/${stepPart}` : shiftedRange
      }
      const shiftedRange = rangePart.replace(/\b(\d)\b/g, (raw) => String(mapNum(Number(raw))))
      return stepPart !== undefined ? `${shiftedRange}/${stepPart}` : shiftedRange
    })
    .join(',')
}

export function convertCronDialect(expression: string, from: CronDialect, to: CronDialect): string {
  if (from === to) return expression.trim()
  const parts = expression.trim().split(/\s+/)
  if (from === 'unix' && to === 'quartz' && parts.length === 5) {
    const [min, hour, dom, mon, dow] = parts
    const nextDom = dom === '*' && dow !== '*' ? '?' : dom
    const nextDow = nextDom === '?' ? shiftCronWeekday(dow, 'unixToQuartz') : '?'
    return `0 ${min} ${hour} ${nextDom} ${mon} ${nextDow}`
  }
  if (from === 'quartz' && to === 'unix' && (parts.length === 6 || parts.length === 7)) {
    const [, min, hour, dom, mon, dow] = parts
    const nextDow = dow === '?' ? '*' : shiftCronWeekday(dow, 'quartzToUnix')
    return `${min} ${hour} ${dom === '?' ? '*' : dom} ${mon} ${nextDow}`
  }
  return to === 'unix' ? '*/5 * * * *' : '0 */5 * * * ?'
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
  return { values: [...values].sort((a, b) => a - b), any: text === '*' || text === '*/1' }
}

const tzPartsFormatters = new Map<string, Intl.DateTimeFormat>()
function getTzPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = tzPartsFormatters.get(timeZone)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    })
    tzPartsFormatters.set(timeZone, fmt)
  }
  return fmt
}

function getZonedWallParts(date: Date, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = getTzPartsFormatter(timeZone).formatToParts(date)
  let year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0
  for (const p of parts) {
    if (p.type === 'year') year = Number(p.value)
    else if (p.type === 'month') month = Number(p.value)
    else if (p.type === 'day') day = Number(p.value)
    else if (p.type === 'hour') hour = Number(p.value) % 24
    else if (p.type === 'minute') minute = Number(p.value)
    else if (p.type === 'second') second = Number(p.value)
  }
  return { year, month, day, hour, minute, second }
}

function zonedWallTimeToDate(y: number, m: number, d: number, hour: number, minute: number, second: number, timeZone: string): Date | null {
  const targetUtcMs = Date.UTC(y, m, d, hour, minute, second)
  let guess = targetUtcMs
  for (let i = 0; i < 3; i++) {
    const p = getZonedWallParts(new Date(guess), timeZone)
    const shownUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
    const diff = targetUtcMs - shownUtcMs
    if (diff === 0) break
    guess += diff
  }
  const verify = getZonedWallParts(new Date(guess), timeZone)
  if (verify.year !== y || verify.month !== m + 1 || verify.day !== d || verify.hour !== hour || verify.minute !== minute || verify.second !== second) {
    return null
  }
  return new Date(guess)
}

export function nextCronRuns(
  expression: string,
  dialect: CronDialect,
  after = new Date(),
  count = 10,
  utc = false,
  timeZone?: string
): Date[] {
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
  const namedTz = !utc && timeZone && timeZone !== 'local' && timeZone !== 'UTC' ? timeZone : undefined
  const isUtc = utc || timeZone === 'UTC'
  const startWall = namedTz ? getZonedWallParts(after, namedTz) : null
  const year = startWall ? startWall.year : isUtc ? after.getUTCFullYear() : after.getFullYear()
  const month = startWall ? startWall.month - 1 : isUtc ? after.getUTCMonth() : after.getMonth()
  const day = startWall ? startWall.day : isUtc ? after.getUTCDate() : after.getDate()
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
    const shift = isUtc || namedTz ? 0 : new Date(y, m, d + 1).getTimezoneOffset() - new Date(y, m, d).getTimezoneOffset()
    const candidates: Date[] = []
    for (const hour of hours) {
      for (const minute of minutes) {
        for (const second of seconds) {
          let candidate: Date | null
          if (namedTz) {
            candidate = zonedWallTimeToDate(y, m, d, hour, minute, second, namedTz)
          } else if (isUtc) {
            candidate = new Date(Date.UTC(y, m, d, hour, minute, second))
          } else {
            candidate = new Date(y, m, d, hour, minute, second)
            if (candidate.getFullYear() !== y || candidate.getMonth() !== m || candidate.getDate() !== d || candidate.getHours() !== hour || candidate.getMinutes() !== minute) {
              candidate = null
            }
          }
          if (!candidate) continue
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

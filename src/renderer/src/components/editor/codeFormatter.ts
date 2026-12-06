export interface FormatCodeResult {
  formatted: string
  changed: boolean
  error?: string
}

// ==================== 1. JSON Formatter ====================

function formatJson(code: string): FormatCodeResult {
  const trimmed = code.trim()
  if (!trimmed) return { formatted: code, changed: false }
  try {
    const parsed = JSON.parse(trimmed)
    const formatted = JSON.stringify(parsed, null, 2)
    return { formatted, changed: formatted !== code }
  } catch (err) {
    return {
      formatted: code,
      changed: false,
      error: `JSON 语法有误：${err instanceof Error ? err.message : '请检查引号与逗号'}`
    }
  }
}

// ==================== 2. Lexer-Safe SQL Formatter ====================

const SQL_UPPER_WORDS = new Set([
  'SELECT',
  'DISTINCT',
  'FROM',
  'WHERE',
  'AND',
  'OR',
  'NOT',
  'IN',
  'IS',
  'NULL',
  'AS',
  'ON',
  'JOIN',
  'INNER',
  'LEFT',
  'RIGHT',
  'FULL',
  'OUTER',
  'CROSS',
  'GROUP',
  'ORDER',
  'BY',
  'HAVING',
  'LIMIT',
  'OFFSET',
  'UNION',
  'ALL',
  'INSERT',
  'INTO',
  'VALUES',
  'UPDATE',
  'SET',
  'DELETE',
  'CREATE',
  'ALTER',
  'DROP',
  'TABLE',
  'INDEX',
  'VIEW',
  'DATABASE',
  'COLUMN',
  'ADD',
  'MODIFY',
  'CHANGE',
  'PRIMARY',
  'KEY',
  'UNIQUE',
  'FOREIGN',
  'REFERENCES',
  'DEFAULT',
  'AUTO_INCREMENT',
  'COMMENT',
  'ENGINE',
  'CHARSET',
  'COLLATE',
  'IF',
  'EXISTS',
  'CASE',
  'WHEN',
  'THEN',
  'ELSE',
  'END',
  'BETWEEN',
  'LIKE',
  'ASC',
  'DESC',
  'TRUE',
  'FALSE',
  'COUNT',
  'SUM',
  'AVG',
  'MIN',
  'MAX',
  'COALESCE',
  'IFNULL',
  'NOW',
  'CAST',
  'CONVERT'
])

interface SqlToken {
  type: 'word' | 'string' | 'comment' | 'punct' | 'newline'
  value: string
}

function tokenizeSql(sql: string): SqlToken[] {
  const tokens: SqlToken[] = []
  let i = 0
  const n = sql.length

  while (i < n) {
    const ch = sql[i]

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++
      continue
    }

    // Line comment -- ...
    if (ch === '-' && sql[i + 1] === '-') {
      const start = i
      while (i < n && sql[i] !== '\n') i++
      tokens.push({ type: 'comment', value: sql.slice(start, i).trimEnd() })
      continue
    }

    // Block comment /* ... */
    if (ch === '/' && sql[i + 1] === '*') {
      const start = i
      i += 2
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) i++
      i = Math.min(n, i + 2)
      tokens.push({ type: 'comment', value: sql.slice(start, i) })
      continue
    }

    // Quoted string / identifier: '...', "...", `...`
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      const start = i
      i++
      while (i < n) {
        if (sql[i] === '\\' && i + 1 < n) {
          i += 2
          continue
        }
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            i += 2
            continue
          }
          i++
          break
        }
        i++
      }
      tokens.push({ type: 'string', value: sql.slice(start, i) })
      continue
    }

    // Words / Identifiers
    if (/[a-zA-Z0-9_$\u4e00-\u9fa5]/.test(ch)) {
      const start = i
      while (i < n && /[a-zA-Z0-9_$\u4e00-\u9fa5]/.test(sql[i])) i++
      const raw = sql.slice(start, i)
      const upper = raw.toUpperCase()
      tokens.push({
        type: 'word',
        value: SQL_UPPER_WORDS.has(upper) ? upper : raw
      })
      continue
    }

    // Multi-char operators: !=, <>, <=, >=, :=
    const two = sql.slice(i, i + 2)
    if (['!=', '<>', '<=', '>=', ':=', '||'].includes(two)) {
      tokens.push({ type: 'punct', value: two })
      i += 2
      continue
    }

    tokens.push({ type: 'punct', value: ch })
    i++
  }

  return tokens
}

function formatSql(code: string): FormatCodeResult {
  const trimmed = code.trim()
  if (!trimmed) return { formatted: code, changed: false }

  const tokens = tokenizeSql(trimmed)
  if (tokens.length === 0) return { formatted: code, changed: false }

  const lines: string[] = []
  let current = ''
  let parenDepth = 0
  let inSelectCols = false
  let inCreateTable = false

  const pushLine = () => {
    const clean = current.trimEnd()
    if (clean) lines.push(clean)
    current = ''
  }

  const append = (str: string, noLeadingSpace = false) => {
    if (!current) {
      current = str
      return
    }
    if (
      noLeadingSpace ||
      current.endsWith('(') ||
      current.endsWith('.') ||
      current.endsWith(' ')
    ) {
      current += str
    } else {
      current += ' ' + str
    }
  }

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    const next = tokens[i + 1]
    const next2 = tokens[i + 2]

    if (tok.type === 'comment') {
      if (tok.value.startsWith('--')) {
        if (current.trim()) {
          current += ' ' + tok.value
          pushLine()
        } else {
          lines.push('  '.repeat(Math.min(parenDepth, 3)) + tok.value)
        }
      } else {
        append(tok.value)
      }
      continue
    }

    if (tok.type === 'punct') {
      if (tok.value === ';') {
        current = current.trimEnd() + ';'
        pushLine()
        if (i < tokens.length - 1) lines.push('')
        inSelectCols = false
        inCreateTable = false
        parenDepth = 0
        continue
      }
      if (tok.value === '(') {
        parenDepth++
        if (inCreateTable && parenDepth === 1) {
          append('(')
          pushLine()
          current = '  '
        } else {
          const prev = tokens[i - 1]
          const isFuncCall =
            prev &&
            prev.type === 'word' &&
            !['IN', 'VALUES', 'ON', 'WHERE', 'AND', 'OR', 'SELECT', 'FROM'].includes(prev.value)
          append('(', isFuncCall)
        }
        continue
      }
      if (tok.value === ')') {
        parenDepth = Math.max(0, parenDepth - 1)
        if (inCreateTable && parenDepth === 0) {
          pushLine()
          current = ')'
        } else {
          current = current.trimEnd() + ')'
        }
        continue
      }
      if (tok.value === ',') {
        current = current.trimEnd() + ','
        if ((inSelectCols && parenDepth === 0) || (inCreateTable && parenDepth === 1)) {
          pushLine()
          current = '  '
        }
        continue
      }
      if (tok.value === '.') {
        current = current.trimEnd() + '.'
        continue
      }
      append(tok.value)
      continue
    }

    if (tok.type === 'word' && parenDepth === 0) {
      // Compound clauses: LEFT JOIN / INNER JOIN / RIGHT JOIN / FULL JOIN / CROSS JOIN / GROUP BY / ORDER BY / UNION ALL / INSERT INTO / DELETE FROM / CREATE TABLE
      if (
        (tok.value === 'LEFT' ||
          tok.value === 'RIGHT' ||
          tok.value === 'INNER' ||
          tok.value === 'FULL' ||
          tok.value === 'CROSS') &&
        (next?.value === 'JOIN' || (next?.value === 'OUTER' && next2?.value === 'JOIN'))
      ) {
        inSelectCols = false
        pushLine()
        if (next?.value === 'OUTER') {
          current = `${tok.value} OUTER JOIN`
          i += 2
        } else {
          current = `${tok.value} JOIN`
          i += 1
        }
        continue
      }

      if ((tok.value === 'GROUP' || tok.value === 'ORDER') && next?.value === 'BY') {
        inSelectCols = false
        pushLine()
        current = `${tok.value} BY`
        i += 1
        continue
      }

      if (tok.value === 'UNION') {
        inSelectCols = false
        pushLine()
        if (next?.value === 'ALL') {
          current = 'UNION ALL'
          i += 1
        } else {
          current = 'UNION'
        }
        pushLine()
        continue
      }

      if (tok.value === 'CREATE' && next?.value === 'TABLE') {
        inSelectCols = false
        inCreateTable = true
        pushLine()
        current = 'CREATE TABLE'
        i += 1
        continue
      }

      if (tok.value === 'SELECT') {
        pushLine()
        current = 'SELECT'
        inSelectCols = true
        if (next?.value === 'DISTINCT') {
          current += ' DISTINCT'
          i += 1
        }
        continue
      }

      if (
        ['FROM', 'WHERE', 'HAVING', 'LIMIT', 'OFFSET', 'SET', 'VALUES', 'JOIN', 'ON'].includes(
          tok.value
        )
      ) {
        inSelectCols = false
        pushLine()
        current = tok.value === 'ON' ? `  ${tok.value}` : tok.value
        continue
      }

      if (tok.value === 'AND' || tok.value === 'OR') {
        pushLine()
        current = `  ${tok.value}`
        continue
      }
    }

    append(tok.value)
  }

  pushLine()
  const formatted = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return { formatted, changed: formatted !== code }
}

// ==================== 3. Lexer-Safe Brace Language Formatter (TS/JS/Java/Go/Rust/C/CSS) ====================

function formatBraceCode(code: string, indentSize = 2): FormatCodeResult {
  const trimmed = code.trim()
  if (!trimmed) return { formatted: code, changed: false }

  const indentUnit = ' '.repeat(indentSize)
  const outLines: string[] = []
  let line = ''
  let depth = 0
  let parenDepth = 0
  let i = 0
  const n = trimmed.length

  const flush = (extraDepthOffset = 0) => {
    const content = line.trim()
    if (content) {
      const level = Math.max(0, depth + extraDepthOffset)
      outLines.push(`${indentUnit.repeat(level)}${content}`)
    }
    line = ''
  }

  while (i < n) {
    const ch = trimmed[i]
    const next = trimmed[i + 1]

    // Line comment // ...
    if (ch === '/' && next === '/') {
      const start = i
      while (i < n && trimmed[i] !== '\n') i++
      const comment = trimmed.slice(start, i).trimEnd()
      if (line.trim()) {
        line = `${line.trimEnd()} ${comment}`
        flush()
      } else {
        outLines.push(`${indentUnit.repeat(depth)}${comment}`)
      }
      continue
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      const start = i
      i += 2
      while (i < n && !(trimmed[i] === '*' && trimmed[i + 1] === '/')) i++
      i = Math.min(n, i + 2)
      const comment = trimmed.slice(start, i)
      if (comment.includes('\n')) {
        flush()
        for (const cl of comment.split('\n')) {
          const clean = cl.trim()
          const prefix = clean.startsWith('*') ? `${indentUnit.repeat(depth)} ` : indentUnit.repeat(depth)
          outLines.push(`${prefix}${clean}`)
        }
      } else {
        line += comment
      }
      continue
    }

    // String literals: '...', "...", `...`
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      const start = i
      i++
      while (i < n) {
        if (trimmed[i] === '\\' && i + 1 < n) {
          i += 2
          continue
        }
        if (trimmed[i] === quote) {
          i++
          break
        }
        i++
      }
      line += trimmed.slice(start, i)
      continue
    }

    if (ch === '(') {
      parenDepth++
      line += ch
      i++
      continue
    }

    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1)
      line += ch
      i++
      continue
    }

    // Preserve empty {} compactly
    if (ch === '{') {
      let look = i + 1
      while (look < n && (trimmed[look] === ' ' || trimmed[look] === '\t')) look++
      if (trimmed[look] === '}') {
        line += '{}'
        i = look + 1
        continue
      }
      if (parenDepth === 0) {
        const before = line.trimEnd()
        line = before ? `${before} {` : '{'
        flush()
        depth++
      } else {
        line += '{'
      }
      i++
      continue
    }

    if (ch === '}') {
      if (parenDepth === 0) {
        flush()
        depth = Math.max(0, depth - 1)
        // Check if followed by `;`, `,`, `)`, `else`, `catch`, `finally`
        let look = i + 1
        while (look < n && (trimmed[look] === ' ' || trimmed[look] === '\t')) look++
        const rest = trimmed.slice(look)
        if (rest.startsWith(';') || rest.startsWith(',') || rest.startsWith(')')) {
          line = '}'
        } else if (/^(else|catch|finally)\b/.test(rest)) {
          line = '} '
        } else {
          outLines.push(`${indentUnit.repeat(depth)}}`)
        }
      } else {
        line += '}'
      }
      i++
      continue
    }

    if (ch === ';' && parenDepth === 0) {
      line += ';'
      // Keep trailing inline comment on same line
      let look = i + 1
      while (look < n && (trimmed[look] === ' ' || trimmed[look] === '\t')) look++
      if (trimmed[look] === '/' && trimmed[look + 1] === '/') {
        i = look
        continue
      }
      flush()
      i++
      continue
    }

    if (ch === '\n') {
      if (line.trim()) {
        flush()
      } else if (outLines.length > 0 && outLines[outLines.length - 1] !== '') {
        // Preserve intentional single blank line
        outLines.push('')
      }
      i++
      continue
    }

    if (ch === '\r') {
      i++
      continue
    }

    if (ch === '\t') {
      if (line.length > 0 && !line.endsWith(' ')) line += ' '
      i++
      continue
    }

    if (ch === ' ') {
      if (line.length > 0 && !line.endsWith(' ')) line += ' '
      i++
      continue
    }

    line += ch
    i++
  }

  flush()
  const formatted = outLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { formatted, changed: formatted !== code }
}

// ==================== 4. HTML / XML Formatter ====================

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr'
])

function formatHtmlXml(code: string): FormatCodeResult {
  const trimmed = code.trim()
  if (!trimmed) return { formatted: code, changed: false }

  const raw = trimmed.replace(/>\s*</g, '>\n<')
  const parts = raw.split('\n').map((l) => l.trim()).filter(Boolean)
  const out: string[] = []
  let depth = 0

  for (let idx = 0; idx < parts.length; idx++) {
    const part = parts[idx]
    const isClosing = /^<\/[a-zA-Z]/.test(part)
    if (isClosing) depth = Math.max(0, depth - 1)
    out.push(`${'  '.repeat(depth)}${part}`)

    const openOnly = /^<([a-zA-Z][a-zA-Z0-9:-]*)(?:\s[^>]*)?>$/.exec(part)
    if (openOnly) {
      const tag = openOnly[1].toLowerCase()
      const selfClosing = part.endsWith('/>') || VOID_TAGS.has(tag)
      if (!selfClosing) depth++
    }
  }

  const formatted = out.join('\n')
  return { formatted, changed: formatted !== code }
}

// ==================== 5. Indentation-Sensitive Normalizer (Python / YAML / Bash) ====================

function formatWhitespaceClean(code: string, tabSpaces = 2): FormatCodeResult {
  const spaces = ' '.repeat(tabSpaces)
  const formatted = code
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\t/g, spaces).trimEnd())
    .join('\n')
    .replace(/^\n+|\n+$/g, '')
    .replace(/\n{3,}/g, '\n\n')
  return { formatted, changed: formatted !== code }
}

// ==================== Public Entry Point ====================

export function formatCode(code: string, rawLang: string): FormatCodeResult {
  const lang = (rawLang || '').trim().toLowerCase()

  if (lang === 'json') return formatJson(code)
  if (lang === 'sql' || lang === 'mysql' || lang === 'postgresql') return formatSql(code)
  if (lang === 'html' || lang === 'xml') return formatHtmlXml(code)

  if (
    [
      'ts',
      'typescript',
      'tsx',
      'js',
      'javascript',
      'jsx',
      'css',
      'scss',
      'go',
      'rust',
      'rs',
      'swift',
      'kotlin',
      'c',
      'cpp',
      'c++',
      'csharp',
      'cs',
      'php',
      'nginx'
    ].includes(lang)
  ) {
    return formatBraceCode(code, 2)
  }

  if (lang === 'java') {
    return formatBraceCode(code, 4)
  }

  if (lang === 'python' || lang === 'py') {
    return formatWhitespaceClean(code, 4)
  }

  return formatWhitespaceClean(code, 2)
}

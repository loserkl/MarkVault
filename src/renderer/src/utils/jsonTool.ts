export type JsonIndent = 2 | 4 | 'tab'
export type JsonValueType = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null'
export type JsonPathSegment = string | number

export interface JsonStats {
  nodeCount: number
  maxDepth: number
  byteSize: number
  rootType: JsonValueType
  topLevelSize: number
}

export type JsonParseResult =
  | {
      ok: true
      value: unknown
      stats: JsonStats
      isEscapedJsonString: boolean
    }
  | {
      ok: false
      error: string
      line: number
      column: number
      offset: number
      snippet: string
    }

export interface VisibleJsonTreeRow {
  id: string
  path: JsonPathSegment[]
  jsonPath: string
  bracketPath: string
  key: string | number | null
  value: unknown
  type: JsonValueType
  depth: number
  childCount: number
  isExpandable: boolean
  isExpanded: boolean
  isMatch: boolean
  hasNestedJsonString: boolean
  previewText: string
}

export function getJsonValueType(value: unknown): JsonValueType {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  const t = typeof value
  if (t === 'object') return 'object'
  if (t === 'string') return 'string'
  if (t === 'number') return 'number'
  if (t === 'boolean') return 'boolean'
  return 'null'
}

export function getIndentString(indent: JsonIndent): string {
  if (indent === 'tab') return '\t'
  return ' '.repeat(indent)
}

const MAX_NESTED_JSON_CHECK_LEN = 32_768
const STICKY_JSON_NUMBER_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y

/** Zero-allocation UTF-8 byte length calculation (avoids allocating TextEncoder Uint8Array on every keystroke). */
function utf8ByteLength(str: string): number {
  let bytes = 0
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i)
    if (code < 0x80) {
      bytes += 1
    } else if (code < 0x800) {
      bytes += 2
    } else if (code >= 0xd800 && code <= 0xdbff) {
      // Surrogate pair (4 UTF-8 bytes)
      bytes += 4
      i++
    } else {
      bytes += 3
    }
  }
  return bytes
}

export function isNestedJsonString(val: unknown): boolean {
  if (typeof val !== 'string' || val.length > MAX_NESTED_JSON_CHECK_LEN) return false
  const trimmed = val.trim()
  if (trimmed.length < 2) return false
  const first = trimmed[0]
  const last = trimmed[trimmed.length - 1]
  if (!((first === '{' && last === '}') || (first === '[' && last === ']'))) {
    return false
  }
  try {
    const parsed = JSON.parse(trimmed)
    return parsed !== null && typeof parsed === 'object'
  } catch {
    return false
  }
}

export function formatJsonPath(path: readonly JsonPathSegment[]): string {
  let out = '$'
  for (const seg of path) {
    if (typeof seg === 'number') {
      out += `[${seg}]`
    } else if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(seg)) {
      out += `.${seg}`
    } else {
      out += `[${JSON.stringify(seg)}]`
    }
  }
  return out
}

export function formatBracketPath(path: readonly JsonPathSegment[]): string {
  if (path.length === 0) return 'root'
  let out = ''
  for (let i = 0; i < path.length; i++) {
    const seg = path[i]
    if (typeof seg === 'number') {
      out += `[${seg}]`
    } else if (i === 0 && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(seg)) {
      out += seg
    } else {
      out += `[${JSON.stringify(seg)}]`
    }
  }
  return out
}

function offsetToLineColumn(text: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, text.length))
  let line = 1
  let lastNl = -1
  for (let i = 0; i < clamped; i++) {
    if (text.charCodeAt(i) === 10) {
      line++
      lastNl = i
    }
  }
  return { line, column: clamped - lastNl }
}

function buildErrorSnippet(text: string, line: number): string {
  const lines = text.split('\n')
  const idx = Math.max(0, Math.min(line - 1, lines.length - 1))
  return (lines[idx] ?? '').slice(0, 120)
}

/**
 * Fallback offset locator for modern V8 engines whose JSON.parse error messages omit "at position N".
 * Scans tokens and finds the exact offset of the first syntax violation (trailing comma, invalid token, etc.).
 */
function locateJsonSyntaxErrorOffset(raw: string): number {
  let i = 0
  const n = raw.length
  const skipWs = () => {
    while (i < n && (raw[i] === ' ' || raw[i] === '\t' || raw[i] === '\n' || raw[i] === '\r')) i++
  }

  const parseString = (): boolean => {
    if (raw[i] !== '"') return false
    i++
    while (i < n) {
      const c = raw[i]
      if (c === '\\') {
        i += 2
        continue
      }
      if (c === '"') {
        i++
        return true
      }
      if (c.charCodeAt(0) < 0x20) return false
      i++
    }
    return false
  }

  const parseValue = (): boolean => {
    skipWs()
    if (i >= n) return false
    const c = raw[i]
    if (c === '"') return parseString()
    if (c === '{') {
      i++
      skipWs()
      if (raw[i] === '}') {
        i++
        return true
      }
      while (i < n) {
        skipWs()
        if (!parseString()) return false
        skipWs()
        if (raw[i] !== ':') return false
        i++
        if (!parseValue()) return false
        skipWs()
        if (raw[i] === ',') {
          i++
          continue
        }
        if (raw[i] === '}') {
          i++
          return true
        }
        return false
      }
      return false
    }
    if (c === '[') {
      i++
      skipWs()
      if (raw[i] === ']') {
        i++
        return true
      }
      while (i < n) {
        if (!parseValue()) return false
        skipWs()
        if (raw[i] === ',') {
          i++
          continue
        }
        if (raw[i] === ']') {
          i++
          return true
        }
        return false
      }
      return false
    }
    if (raw.startsWith('true', i)) {
      i += 4
      return true
    }
    if (raw.startsWith('false', i)) {
      i += 5
      return true
    }
    if (raw.startsWith('null', i)) {
      i += 4
      return true
    }
    STICKY_JSON_NUMBER_RE.lastIndex = i
    const numMatch = STICKY_JSON_NUMBER_RE.exec(raw)
    if (numMatch) {
      i += numMatch[0].length
      return true
    }
    return false
  }

  if (parseValue()) {
    skipWs()
  }
  return Math.min(i, n)
}

function computeJsonStats(value: unknown, raw: string): JsonStats {
  let nodeCount = 0
  let maxDepth = 0
  const stack: Array<{ val: unknown; depth: number }> = [{ val: value, depth: 0 }]

  while (stack.length > 0) {
    const cur = stack.pop()!
    nodeCount++
    if (cur.depth > maxDepth) maxDepth = cur.depth
    if (cur.val !== null && typeof cur.val === 'object') {
      if (Array.isArray(cur.val)) {
        for (let i = cur.val.length - 1; i >= 0; i--) {
          stack.push({ val: cur.val[i], depth: cur.depth + 1 })
        }
      } else {
        const vals = Object.values(cur.val as Record<string, unknown>)
        for (let i = vals.length - 1; i >= 0; i--) {
          stack.push({ val: vals[i], depth: cur.depth + 1 })
        }
      }
    }
  }

  const rootType = getJsonValueType(value)
  const topLevelSize =
    rootType === 'array'
      ? (value as unknown[]).length
      : rootType === 'object'
        ? Object.keys(value as Record<string, unknown>).length
        : 1

  const byteSize = utf8ByteLength(raw)

  return { nodeCount, maxDepth, byteSize, rootType, topLevelSize }
}

export function parseJsonWithDiagnostics(raw: string): JsonParseResult {
  const trimmed = raw.trim()
  if (!trimmed) {
    return {
      ok: false,
      error: '请输入或粘贴 JSON 内容',
      line: 1,
      column: 1,
      offset: 0,
      snippet: ''
    }
  }

  try {
    const value = JSON.parse(raw)
    const stats = computeJsonStats(value, raw)
    return {
      ok: true,
      value,
      stats,
      isEscapedJsonString: isNestedJsonString(value)
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    let offset = 0
    let line = 1
    let column = 1

    const lineColMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(msg)
    const posMatch = /position\s+(\d+)/i.exec(msg)

    if (lineColMatch) {
      line = Math.max(1, parseInt(lineColMatch[1], 10))
      column = Math.max(1, parseInt(lineColMatch[2], 10))
      const lines = raw.split('\n')
      let acc = 0
      for (let i = 0; i < Math.min(line - 1, lines.length); i++) {
        acc += lines[i].length + 1
      }
      offset = Math.min(raw.length, acc + Math.max(0, column - 1))
    } else if (posMatch) {
      offset = Math.max(0, parseInt(posMatch[1], 10))
      const loc = offsetToLineColumn(raw, offset)
      line = loc.line
      column = loc.column
    } else {
      offset = locateJsonSyntaxErrorOffset(raw)
      const loc = offsetToLineColumn(raw, offset)
      line = loc.line
      column = loc.column
    }

    return {
      ok: false,
      error: msg,
      line,
      column,
      offset,
      snippet: buildErrorSnippet(raw, line)
    }
  }
}

export function sortJsonKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonKeysDeep)
  }
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(obj).sort((a, b) => a.localeCompare(b))) {
      sorted[key] = sortJsonKeysDeep(obj[key])
    }
    return sorted
  }
  return value
}

export function formatJson(
  raw: string,
  indent: JsonIndent = 2,
  options?: { sortKeys?: boolean }
):
  | { ok: true; text: string; value: unknown }
  | { ok: false; error: string; line: number; column: number } {
  const parsed = parseJsonWithDiagnostics(raw)
  if (!parsed.ok) {
    return { ok: false, error: parsed.error, line: parsed.line, column: parsed.column }
  }
  const target = options?.sortKeys ? sortJsonKeysDeep(parsed.value) : parsed.value
  return {
    ok: true,
    value: target,
    text: JSON.stringify(target, null, getIndentString(indent))
  }
}

export function minifyJson(
  raw: string
):
  | { ok: true; text: string; value: unknown }
  | { ok: false; error: string; line: number; column: number } {
  const parsed = parseJsonWithDiagnostics(raw)
  if (!parsed.ok) {
    return { ok: false, error: parsed.error, line: parsed.line, column: parsed.column }
  }
  return {
    ok: true,
    value: parsed.value,
    text: JSON.stringify(parsed.value)
  }
}

export function escapeJsonString(raw: string): string {
  return JSON.stringify(raw)
}

export function unescapeJsonString(
  raw: string,
  indent: JsonIndent = 2
): { ok: true; text: string } | { ok: false; error: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false, error: '内容为空' }

  // Case 1: Already a JSON string literal: "{\"a\":1}"
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const inner = JSON.parse(trimmed)
      if (typeof inner === 'string') {
        try {
          const parsedInner = JSON.parse(inner)
          return { ok: true, text: JSON.stringify(parsedInner, null, getIndentString(indent)) }
        } catch {
          return { ok: true, text: inner }
        }
      }
    } catch {
      // fall through
    }
  }

  // Case 2: Raw escaped JSON copied from Java/MySQL/Logback without outer quotes: {\"a\":1}
  if (trimmed.includes('\\"') || trimmed.includes('\\n') || trimmed.includes('\\t')) {
    try {
      const wrapped = `"${trimmed.replace(/\r/g, '\\r').replace(/\n/g, '\\n')}"`
      const inner = JSON.parse(wrapped)
      if (typeof inner === 'string') {
        try {
          const parsedInner = JSON.parse(inner)
          return { ok: true, text: JSON.stringify(parsedInner, null, getIndentString(indent)) }
        } catch {
          return { ok: true, text: inner }
        }
      }
    } catch {
      // fall through
    }
  }

  return { ok: false, error: '未检测到可去除转义的 JSON 字符串' }
}

/**
 * Decode \uXXXX unicode escape sequences (including surrogate pairs) into readable characters,
 * preserving escaped backslashes (\\uXXXX).
 */
export function unicodeDecodeJson(raw: string): string {
  return raw.replace(/(\\+)u([0-9a-fA-F]{4})/g, (match, slashes: string, hex: string) => {
    // Even number of preceding backslashes means the backslash itself is escaped (e.g. \\u4e2d)
    if (slashes.length % 2 === 0) return match
    const code = parseInt(hex, 16)
    // Keep control chars (0x00..0x1f), double quote, backslash escaped so JSON stays valid!
    if (code < 0x20 || code === 0x22 || code === 0x5c) {
      return match
    }
    return `${slashes.slice(0, -1)}${String.fromCharCode(code)}`
  })
}

export function unicodeEncodeJson(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (code > 0x7f) {
      out += `\\u${code.toString(16).padStart(4, '0')}`
    } else {
      out += raw[i]
    }
  }
  return out
}

/**
 * Safely cleans common relaxed / dirty JSON (fenced code blocks, comments, trailing commas,
 * single-quoted strings, unquoted JS keys, Python True/False/None) without mangling string contents.
 */
export function repairRelaxedJson(
  raw: string,
  indent: JsonIndent = 2
): { ok: true; text: string; value: unknown; fixes: string[] } | { ok: false; error: string } {
  let src = raw.replace(/^\uFEFF/, '').trim()
  if (!src) return { ok: false, error: '内容为空' }
  const fixes: string[] = []

  // Strip surrounding ```json ... ``` markdown fence if pasted from docs/chat
  const fenceMatch = /^```(?:jsonc?|json5|javascript|js|ts)?\s*\n([\s\S]*?)\n?```$/i.exec(src)
  if (fenceMatch) {
    src = fenceMatch[1].trim()
    fixes.push('移除 Markdown 代码围栏')
  }

  // Handle escaped JSON string directly if that's the entire payload
  if (
    (src.startsWith('"') && src.endsWith('"') && src.includes('\\"')) ||
    (!src.startsWith('{') && !src.startsWith('[') && src.includes('\\"'))
  ) {
    const unescaped = unescapeJsonString(src, indent)
    if (unescaped.ok) {
      try {
        const val = JSON.parse(unescaped.text)
        fixes.push('自动去除字符串转义')
        return { ok: true, text: unescaped.text, value: val, fixes }
      } catch {
        // continue with relaxed scan
      }
    }
  }

  // Single-pass lexical cleaner that respects string boundaries
  let out = ''
  let i = 0
  let strippedComments = false
  let convertedSingleQuotes = false
  let convertedPythonLiterals = false

  while (i < src.length) {
    const ch = src[i]
    const next = src[i + 1]

    // Double-quoted string: copy verbatim
    if (ch === '"') {
      out += ch
      i++
      while (i < src.length) {
        const c = src[i]
        out += c
        i++
        if (c === '\\' && i < src.length) {
          out += src[i]
          i++
        } else if (c === '"') {
          break
        }
      }
      continue
    }

    // Single-quoted string: convert to double-quoted string
    if (ch === "'") {
      convertedSingleQuotes = true
      out += '"'
      i++
      while (i < src.length) {
        const c = src[i]
        if (c === '\\' && i + 1 < src.length) {
          const esc = src[i + 1]
          if (esc === "'") {
            out += "'"
          } else {
            out += '\\' + esc
          }
          i += 2
        } else if (c === '"') {
          out += '\\"'
          i++
        } else if (c === "'") {
          out += '"'
          i++
          break
        } else {
          out += c
          i++
        }
      }
      continue
    }

    // Line comment //
    if (ch === '/' && next === '/') {
      strippedComments = true
      i += 2
      while (i < src.length && src[i] !== '\n') i++
      continue
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      strippedComments = true
      i += 2
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++
      i += 2
      continue
    }

    // Python / JS bareword literals (outside strings)
    if (/[A-Za-z_]/.test(ch)) {
      let j = i
      while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) j++
      const word = src.slice(i, j)
      // Check if followed by colon (unquoted object key)
      let k = j
      while (k < src.length && /\s/.test(src[k])) k++
      if (src[k] === ':') {
        out += `"${word}"`
        if (!fixes.includes('补全未加引号的键名')) fixes.push('补全未加引号的键名')
      } else if (word === 'True') {
        out += 'true'
        convertedPythonLiterals = true
      } else if (word === 'False') {
        out += 'false'
        convertedPythonLiterals = true
      } else if (word === 'None' || word === 'undefined') {
        out += 'null'
        convertedPythonLiterals = true
      } else {
        out += word
      }
      i = j
      continue
    }

    out += ch
    i++
  }

  if (strippedComments) fixes.push('移除注释')
  if (convertedSingleQuotes) fixes.push('单引号转为双引号')
  if (convertedPythonLiterals) fixes.push('转换 Python/JS 字面量')

  // Remove trailing commas before } or ] (respecting string literals)
  let noTrailing = ''
  let strippedTrailing = false
  let inStr = false
  for (let p = 0; p < out.length; p++) {
    const c = out[p]
    if (inStr) {
      noTrailing += c
      if (c === '\\' && p + 1 < out.length) {
        noTrailing += out[++p]
      } else if (c === '"') {
        inStr = false
      }
      continue
    }
    if (c === '"') {
      inStr = true
      noTrailing += c
      continue
    }
    if (c === ',') {
      let q = p + 1
      while (q < out.length && /\s/.test(out[q])) q++
      if (out[q] === '}' || out[q] === ']') {
        strippedTrailing = true
        continue
      }
    }
    noTrailing += c
  }
  if (strippedTrailing) fixes.push('移除多余尾随逗号')

  try {
    const val = JSON.parse(noTrailing)
    return {
      ok: true,
      value: val,
      text: JSON.stringify(val, null, getIndentString(indent)),
      fixes
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export function buildCollapsedPreview(value: unknown, type: JsonValueType): string {
  if (type === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return '{}'
    const parts = entries.slice(0, 3).map(([k, v]) => {
      const vt = getJsonValueType(v)
      if (vt === 'object') return `${k}: {…}`
      if (vt === 'array') return `${k}: [${(v as unknown[]).length}]`
      if (vt === 'string') {
        const s = v as string
        return `${k}: "${s.length > 18 ? `${s.slice(0, 18)}…` : s}"`
      }
      return `${k}: ${String(v)}`
    })
    return `{ ${parts.join(', ')}${entries.length > 3 ? ', …' : ''} }`
  }
  if (type === 'array') {
    const arr = value as unknown[]
    if (arr.length === 0) return '[]'
    const parts = arr.slice(0, 3).map((item) => {
      const vt = getJsonValueType(item)
      if (vt === 'object') return '{…}'
      if (vt === 'array') return `[${(item as unknown[]).length}]`
      if (vt === 'string') {
        const s = item as string
        return `"${s.length > 16 ? `${s.slice(0, 16)}…` : s}"`
      }
      return String(item)
    })
    return `[ ${parts.join(', ')}${arr.length > 3 ? ', …' : ''} ]`
  }
  return ''
}

export function collectCollapsibleIdsByDepth(
  root: unknown,
  maxExpandedDepth: number
): Set<string> {
  const collapsed = new Set<string>()
  const walk = (val: unknown, path: JsonPathSegment[], depth: number) => {
    const type = getJsonValueType(val)
    if (type !== 'object' && type !== 'array') return
    const entries =
      type === 'array'
        ? (val as unknown[]).map((v, idx) => [idx, v] as const)
        : Object.entries(val as Record<string, unknown>)
    if (entries.length === 0) return
    const id = formatJsonPath(path)
    if (depth >= maxExpandedDepth) {
      collapsed.add(id)
    }
    for (const [k, child] of entries) {
      walk(child, [...path, k], depth + 1)
    }
  }
  walk(root, [], 0)
  return collapsed
}

export function buildVisibleTreeRows(
  root: unknown,
  collapsedIds: ReadonlySet<string>,
  searchQuery: string,
  filterMatchesOnly: boolean
): { rows: VisibleJsonTreeRow[]; matchIds: Set<string>; totalMatches: number } {
  const q = searchQuery.trim().toLowerCase()
  const matchIds = new Set<string>()
  const ancestorOfMatchIds = new Set<string>()

  if (q) {
    const markMatches = (
      val: unknown,
      key: string | number | null,
      path: JsonPathSegment[]
    ): boolean => {
      const id = formatJsonPath(path)
      const type = getJsonValueType(val)
      let selfMatches = false

      if (key !== null && String(key).toLowerCase().includes(q)) {
        selfMatches = true
      } else if (id.toLowerCase().includes(q)) {
        selfMatches = true
      } else if (type !== 'object' && type !== 'array') {
        if (String(val).toLowerCase().includes(q)) {
          selfMatches = true
        }
      }

      if (selfMatches) matchIds.add(id)

      let childMatched = false
      if (type === 'array') {
        const arr = val as unknown[]
        for (let i = 0; i < arr.length; i++) {
          if (markMatches(arr[i], i, [...path, i])) childMatched = true
        }
      } else if (type === 'object') {
        for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
          if (markMatches(v, k, [...path, k])) childMatched = true
        }
      }

      if (childMatched) ancestorOfMatchIds.add(id)
      return selfMatches || childMatched
    }
    markMatches(root, null, [])
  }

  const rows: VisibleJsonTreeRow[] = []
  const visit = (
    val: unknown,
    key: string | number | null,
    path: JsonPathSegment[],
    depth: number
  ) => {
    const id = formatJsonPath(path)
    const type = getJsonValueType(val)
    const isMatch = matchIds.has(id)
    const hasMatchedDescendant = ancestorOfMatchIds.has(id)

    if (q && filterMatchesOnly && !isMatch && !hasMatchedDescendant) {
      return
    }

    const entries =
      type === 'array'
        ? (val as unknown[]).map((v, idx) => [idx, v] as const)
        : type === 'object'
          ? Object.entries(val as Record<string, unknown>)
          : []

    const childCount = entries.length
    const isExpandable = (type === 'object' || type === 'array') && childCount > 0
    // Auto-expand ancestors of search matches so matches are always immediately visible
    const isExpanded = isExpandable && (hasMatchedDescendant || !collapsedIds.has(id))

    rows.push({
      id,
      path,
      jsonPath: id,
      bracketPath: formatBracketPath(path),
      key,
      value: val,
      type,
      depth,
      childCount,
      isExpandable,
      isExpanded,
      isMatch,
      hasNestedJsonString: isNestedJsonString(val),
      previewText: isExpandable && !isExpanded ? buildCollapsedPreview(val, type) : ''
    })

    if (isExpanded) {
      for (const [childKey, childVal] of entries) {
        visit(childVal, childKey, [...path, childKey], depth + 1)
      }
    }
  }

  visit(root, null, [], 0)
  return { rows, matchIds, totalMatches: matchIds.size }
}

/**
 * Parses a user-entered string from inline node editing into a typed JSON value.
 */
export function parseTypedInputValue(raw: string): unknown {
  const trimmed = raw.trim()
  if (trimmed === 'null') return null
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  if (
    trimmed.length > 0 &&
    /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(trimmed)
  ) {
    const num = Number(trimmed)
    if (Number.isFinite(num)) return num
  }
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    try {
      return JSON.parse(trimmed)
    } catch {
      // treat as plain string
    }
  }
  return raw
}

function cloneShallow(val: unknown): unknown {
  if (Array.isArray(val)) return [...val]
  if (val !== null && typeof val === 'object') return { ...(val as Record<string, unknown>) }
  return val
}

export function setValueAtPath(
  root: unknown,
  path: readonly JsonPathSegment[],
  nextValue: unknown
): unknown {
  if (path.length === 0) return nextValue
  const [head, ...rest] = path
  if (Array.isArray(root) && typeof head === 'number') {
    const copy = [...root]
    copy[head] = setValueAtPath(copy[head], rest, nextValue)
    return copy
  }
  if (root !== null && typeof root === 'object' && typeof head === 'string') {
    const obj = root as Record<string, unknown>
    return {
      ...obj,
      [head]: setValueAtPath(obj[head], rest, nextValue)
    }
  }
  return root
}

export function deleteNodeAtPath(root: unknown, path: readonly JsonPathSegment[]): unknown {
  if (path.length === 0) return root
  const parentPath = path.slice(0, -1)
  const last = path[path.length - 1]
  const update = (node: unknown, segs: readonly JsonPathSegment[]): unknown => {
    if (segs.length === 0) {
      if (Array.isArray(node) && typeof last === 'number') {
        return node.filter((_, idx) => idx !== last)
      }
      if (node !== null && typeof node === 'object' && typeof last === 'string') {
        const copy = { ...(node as Record<string, unknown>) }
        delete copy[last]
        return copy
      }
      return node
    }
    const [head, ...rest] = segs
    if (Array.isArray(node) && typeof head === 'number') {
      const copy = [...node]
      copy[head] = update(copy[head], rest)
      return copy
    }
    if (node !== null && typeof node === 'object' && typeof head === 'string') {
      const obj = node as Record<string, unknown>
      return { ...obj, [head]: update(obj[head], rest) }
    }
    return node
  }
  return update(root, parentPath)
}

export function addChildAtPath(
  root: unknown,
  parentPath: readonly JsonPathSegment[],
  key: string | null,
  value: unknown
): unknown {
  const update = (node: unknown, segs: readonly JsonPathSegment[]): unknown => {
    if (segs.length === 0) {
      if (Array.isArray(node)) {
        return [...node, value]
      }
      if (node !== null && typeof node === 'object') {
        const obj = { ...(node as Record<string, unknown>) }
        const finalKey = (key ?? '').trim() || `field_${Object.keys(obj).length + 1}`
        obj[finalKey] = value
        return obj
      }
      return cloneShallow(node)
    }
    const [head, ...rest] = segs
    if (Array.isArray(node) && typeof head === 'number') {
      const copy = [...node]
      copy[head] = update(copy[head], rest)
      return copy
    }
    if (node !== null && typeof node === 'object' && typeof head === 'string') {
      const obj = node as Record<string, unknown>
      return { ...obj, [head]: update(obj[head], rest) }
    }
    return node
  }
  return update(root, parentPath)
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

// ==================== Multi-Tab JSON Workbench State Helpers ====================

export interface JsonWorkbenchTab {
  id: string
  title: string
  rawText: string
  history: string[]
  treeSearch: string
  filterMatchesOnly: boolean
  collapsedIds: string[]
  selectedNodeId: string
}

export interface PersistedJsonTabsPayload {
  version: 1
  activeTabId: string
  tabs: Array<{
    id: string
    title: string
    rawText: string
  }>
}

export const MAX_JSON_WORKBENCH_TABS = 24

let jsonTabSeq = 1

export function createJsonTabId(): string {
  return `jtab-${Date.now().toString(36)}-${(jsonTabSeq++).toString(36)}`
}

export function nextJsonTabTitle(
  tabs: readonly { title: string }[],
  prefix = 'JSON'
): string {
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^${escapedPrefix}\\s+(\\d+)$`)
  let maxNum = 0
  for (const tab of tabs) {
    const m = re.exec(tab.title.trim())
    if (m) {
      const n = Number.parseInt(m[1], 10)
      if (Number.isFinite(n) && n > maxNum) maxNum = n
    }
  }
  return `${prefix} ${maxNum + 1}`
}

export function createJsonTab(opts?: {
  id?: string
  title?: string
  rawText?: string
  collapsedIds?: string[]
}): JsonWorkbenchTab {
  return {
    id: opts?.id ?? createJsonTabId(),
    title: opts?.title?.trim() || 'JSON 1',
    rawText: opts?.rawText ?? '',
    history: [],
    treeSearch: '',
    filterMatchesOnly: false,
    collapsedIds: opts?.collapsedIds ?? [],
    selectedNodeId: '$'
  }
}

export function hydrateJsonTabs(
  storedJson: string | null | undefined,
  legacyDraft?: string | null
): { tabs: JsonWorkbenchTab[]; activeTabId: string } {
  if (storedJson) {
    try {
      const parsed = JSON.parse(storedJson) as Partial<PersistedJsonTabsPayload>
      if (parsed && Array.isArray(parsed.tabs) && parsed.tabs.length > 0) {
        const tabs: JsonWorkbenchTab[] = []
        const seenIds = new Set<string>()
        for (const item of parsed.tabs.slice(0, MAX_JSON_WORKBENCH_TABS)) {
          if (!item || typeof item !== 'object') continue
          const id =
            typeof item.id === 'string' && item.id.trim() && !seenIds.has(item.id)
              ? item.id
              : createJsonTabId()
          seenIds.add(id)
          const title =
            typeof item.title === 'string' && item.title.trim()
              ? item.title.trim().slice(0, 48)
              : nextJsonTabTitle(tabs)
          const rawText = typeof item.rawText === 'string' ? item.rawText : ''
          tabs.push(createJsonTab({ id, title, rawText }))
        }
        if (tabs.length > 0) {
          const activeTabId =
            typeof parsed.activeTabId === 'string' && tabs.some((t) => t.id === parsed.activeTabId)
              ? parsed.activeTabId
              : tabs[0].id
          return { tabs, activeTabId }
        }
      }
    } catch {
      // Fall through to legacy migration
    }
  }

  const first = createJsonTab({
    title: 'JSON 1',
    rawText: typeof legacyDraft === 'string' ? legacyDraft : ''
  })
  return { tabs: [first], activeTabId: first.id }
}

export function serializeJsonTabs(
  tabs: readonly JsonWorkbenchTab[],
  activeTabId: string,
  maxTotalChars = 512 * 1024
): string {
  const safeTabs = tabs.length > 0 ? tabs : [createJsonTab({ title: 'JSON 1' })]
  const activeIdx = Math.max(
    0,
    safeTabs.findIndex((t) => t.id === activeTabId)
  )
  // Prioritize persisting the active tab's content first, then fill remaining tabs within byte budget
  const persistedTexts = new Map<string, string>()
  let remaining = maxTotalChars
  const activeTab = safeTabs[activeIdx]
  if (activeTab.rawText.length <= remaining) {
    persistedTexts.set(activeTab.id, activeTab.rawText)
    remaining -= activeTab.rawText.length
  } else {
    persistedTexts.set(activeTab.id, '')
  }
  for (const tab of safeTabs) {
    if (tab.id === activeTab.id) continue
    if (tab.rawText.length <= remaining) {
      persistedTexts.set(tab.id, tab.rawText)
      remaining -= tab.rawText.length
    } else {
      persistedTexts.set(tab.id, '')
    }
  }
  const payload: PersistedJsonTabsPayload = {
    version: 1,
    activeTabId: safeTabs[activeIdx].id,
    tabs: safeTabs.map((t) => ({
      id: t.id,
      title: t.title,
      rawText: persistedTexts.get(t.id) ?? ''
    }))
  }
  return JSON.stringify(payload)
}

export function closeJsonTab(
  tabs: readonly JsonWorkbenchTab[],
  activeTabId: string,
  targetId: string
): { tabs: JsonWorkbenchTab[]; activeTabId: string } {
  const idx = tabs.findIndex((t) => t.id === targetId)
  if (idx < 0) return { tabs: [...tabs], activeTabId }
  if (tabs.length <= 1) {
    const fresh = createJsonTab({ title: 'JSON 1' })
    return { tabs: [fresh], activeTabId: fresh.id }
  }
  const nextTabs = tabs.filter((t) => t.id !== targetId)
  if (activeTabId !== targetId) {
    return { tabs: nextTabs, activeTabId }
  }
  const nextActive = nextTabs[Math.min(idx, nextTabs.length - 1)]
  return { tabs: nextTabs, activeTabId: nextActive.id }
}

export function closeOtherJsonTabs(
  tabs: readonly JsonWorkbenchTab[],
  keepId: string
): { tabs: JsonWorkbenchTab[]; activeTabId: string } {
  const target = tabs.find((t) => t.id === keepId)
  if (!target) {
    const fresh = createJsonTab({ title: 'JSON 1' })
    return { tabs: [fresh], activeTabId: fresh.id }
  }
  return { tabs: [target], activeTabId: target.id }
}

export function closeRightJsonTabs(
  tabs: readonly JsonWorkbenchTab[],
  activeTabId: string,
  pivotId: string
): { tabs: JsonWorkbenchTab[]; activeTabId: string } {
  const idx = tabs.findIndex((t) => t.id === pivotId)
  if (idx < 0) return { tabs: [...tabs], activeTabId }
  const nextTabs = tabs.slice(0, idx + 1)
  const nextActiveId = nextTabs.some((t) => t.id === activeTabId)
    ? activeTabId
    : nextTabs[nextTabs.length - 1].id
  return { tabs: nextTabs, activeTabId: nextActiveId }
}

export function duplicateJsonTab(
  tabs: readonly JsonWorkbenchTab[],
  targetId: string
): { tabs: JsonWorkbenchTab[]; activeTabId: string; duplicated: JsonWorkbenchTab | null } {
  const idx = tabs.findIndex((t) => t.id === targetId)
  if (idx < 0 || tabs.length >= MAX_JSON_WORKBENCH_TABS) {
    return { tabs: [...tabs], activeTabId: tabs[0]?.id ?? targetId, duplicated: null }
  }
  const src = tabs[idx]
  const baseTitle = src.title.replace(/\s*副本(\s*\d+)?$/, '').trim() || 'JSON'
  const existingTitles = new Set(tabs.map((t) => t.title))
  let candidate = `${baseTitle} 副本`
  let seq = 2
  while (existingTitles.has(candidate)) {
    candidate = `${baseTitle} 副本 ${seq++}`
  }
  const clone = createJsonTab({
    title: candidate,
    rawText: src.rawText,
    collapsedIds: [...src.collapsedIds]
  })
  const nextTabs = [...tabs.slice(0, idx + 1), clone, ...tabs.slice(idx + 1)]
  return { tabs: nextTabs, activeTabId: clone.id, duplicated: clone }
}

export function renameJsonTab(
  tabs: readonly JsonWorkbenchTab[],
  targetId: string,
  nextTitle: string
): JsonWorkbenchTab[] {
  const cleaned = nextTitle.trim().slice(0, 48)
  if (!cleaned) return [...tabs]
  return tabs.map((t) => (t.id === targetId ? { ...t, title: cleaned } : t))
}

export function openTextInJsonTabs(
  tabs: readonly JsonWorkbenchTab[],
  activeTabId: string,
  text: string,
  opts?: { titlePrefix?: string; collapsedIds?: string[] }
): { tabs: JsonWorkbenchTab[]; activeTabId: string; reused: boolean } {
  // 1. Reuse existing tab with identical content
  const matched = tabs.find((t) => t.rawText === text)
  if (matched) {
    return { tabs: [...tabs], activeTabId: matched.id, reused: true }
  }

  // 2. Load into currently active tab if it is empty
  const activeIdx = tabs.findIndex((t) => t.id === activeTabId)
  if (activeIdx >= 0 && !tabs[activeIdx].rawText.trim()) {
    const updated = tabs.map((t, idx) =>
      idx === activeIdx
        ? {
            ...t,
            rawText: text,
            history: [],
            treeSearch: '',
            filterMatchesOnly: false,
            collapsedIds: opts?.collapsedIds ?? [],
            selectedNodeId: '$'
          }
        : t
    )
    return { tabs: updated, activeTabId: tabs[activeIdx].id, reused: false }
  }

  // 3. Otherwise open a brand-new tab without overwriting user's existing JSON tabs
  const title = nextJsonTabTitle(tabs, opts?.titlePrefix ?? 'JSON')
  const created = createJsonTab({
    title,
    rawText: text,
    collapsedIds: opts?.collapsedIds ?? []
  })
  const base =
    tabs.length >= MAX_JSON_WORKBENCH_TABS ? tabs.slice(tabs.length - MAX_JSON_WORKBENCH_TABS + 1) : tabs
  return {
    tabs: [...base, created],
    activeTabId: created.id,
    reused: false
  }
}

export function getQuickJsonStatus(rawText: string): 'empty' | 'valid' | 'error' {
  if (!rawText.trim()) return 'empty'
  try {
    JSON.parse(rawText)
    return 'valid'
  } catch {
    return 'error'
  }
}

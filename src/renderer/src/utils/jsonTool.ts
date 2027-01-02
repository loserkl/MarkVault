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

export interface JsonTextMatch {
  from: number
  to: number
}

export interface JsonSourceRange extends JsonTextMatch {
  keyFrom?: number
  keyTo?: number
  parentId?: string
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

function appendJsonPathSegment(parent: string, segment: JsonPathSegment): string {
  if (typeof segment === 'number') return `${parent}[${segment}]`
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(segment)) return `${parent}.${segment}`
  return `${parent}[${JSON.stringify(segment)}]`
}

export function formatJsonPath(path: readonly JsonPathSegment[]): string {
  let id = '$'
  for (const segment of path) id = appendJsonPathSegment(id, segment)
  return id
}

function literalSearchPattern(query: string, flags: string): RegExp {
  return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags)
}

/** Match literal text in the original source, preserving UTF-16 editor offsets during case folding. */
export function findJsonTextMatches(
  text: string,
  query: string,
  caseSensitive = false,
  maxMatches = Infinity
): JsonTextMatch[] {
  if (!text || !query || maxMatches <= 0) return []
  const pattern = literalSearchPattern(query, caseSensitive ? 'gu' : 'giu')
  const matches: JsonTextMatch[] = []
  for (const match of text.matchAll(pattern)) {
    matches.push({ from: match.index, to: match.index + match[0].length })
    if (matches.length >= maxMatches) break
  }
  return matches
}

/** Compact source-search index so even one-character queries avoid one heap object per match. */
export class JsonTextMatchIndex {
  private constructor(private readonly offsets: Uint32Array) {}

  static build(text: string, query: string, caseSensitive = false): JsonTextMatchIndex {
    if (!text || !query) return new JsonTextMatchIndex(new Uint32Array(0))
    const pattern = literalSearchPattern(query, caseSensitive ? 'gu' : 'giu')
    let offsets = new Uint32Array(128)
    let count = 0
    for (const match of text.matchAll(pattern)) {
      if (count * 2 === offsets.length) {
        const next = new Uint32Array(offsets.length * 2)
        next.set(offsets)
        offsets = next
      }
      offsets[count * 2] = match.index
      offsets[count * 2 + 1] = match.index + match[0].length
      count++
    }
    return new JsonTextMatchIndex(offsets.subarray(0, count * 2))
  }

  get length(): number { return this.offsets.length / 2 }

  at(index: number): JsonTextMatch | undefined {
    if (index < 0 || index >= this.length) return undefined
    return { from: this.offsets[index * 2], to: this.offsets[index * 2 + 1] }
  }

  firstIntersecting(from: number): number {
    let low = 0
    let high = this.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (this.offsets[middle * 2 + 1] <= from) low = middle + 1
      else high = middle
    }
    return low
  }
}

type IndexedSourceEntry = {
  id: string
  range: JsonSourceRange
  subtreeEnd: number
  keyName?: string
  discarded?: boolean
}

/** Index original value and object-key offsets without reserializing or normalizing the source. */
export function getJsonSourceRanges(raw: string, maxDepth = Infinity): Map<string, JsonSourceRange> {
  let cursor = 0
  const entries: IndexedSourceEntry[] = []
  type Frame = {
    entryIndex: number
    close: '}' | ']'
    state: 'first' | 'next' | 'after'
    nextIndex: number
    keys: Map<string, number> | null
  }
  const stack: Frame[] = []

  const skipWhitespace = () => {
    while (cursor < raw.length && /[ \t\r\n]/.test(raw[cursor])) cursor++
  }
  const readString = () => {
    if (raw[cursor++] !== '"') throw new Error('Invalid JSON string')
    while (cursor < raw.length) {
      const character = raw[cursor++]
      if (character === '"') return
      if (character === '\\') {
        const escape = raw[cursor++]
        if (escape === 'u') {
          if (!/^[\da-fA-F]{4}$/.test(raw.slice(cursor, cursor + 4))) throw new Error('Invalid JSON escape')
          cursor += 4
        } else if (!escape || !'"\\/bfnrt'.includes(escape)) {
          throw new Error('Invalid JSON escape')
        }
      } else if (character.charCodeAt(0) < 0x20) {
        throw new Error('Invalid JSON string')
      }
    }
    throw new Error('Unterminated JSON string')
  }
  const complete = (entryIndex: number) => {
    entries[entryIndex].range.to = cursor
    entries[entryIndex].subtreeEnd = entries.length
  }
  const readValue = (id: string, parentId?: string, keyFrom?: number, keyTo?: number, keyName?: string) => {
    if (stack.length > maxDepth) throw new Error('JSON nesting limit exceeded')
    skipWhitespace()
    const entryIndex = entries.length
    const range: JsonSourceRange = { from: cursor, to: cursor, parentId, keyFrom, keyTo }
    entries.push({ id, range, subtreeEnd: entryIndex + 1, keyName })
    const character = raw[cursor]
    if (character === '{' || character === '[') {
      cursor++
      stack.push({
        entryIndex,
        close: character === '{' ? '}' : ']',
        state: 'first',
        nextIndex: 0,
        keys: character === '{' ? new Map() : null
      })
      return
    }
    if (character === '"') readString()
    else if (raw.startsWith('true', cursor) || raw.startsWith('null', cursor)) cursor += 4
    else if (raw.startsWith('false', cursor)) cursor += 5
    else {
      STICKY_JSON_NUMBER_RE.lastIndex = cursor
      const match = STICKY_JSON_NUMBER_RE.exec(raw)
      if (!match) throw new Error('Invalid JSON value')
      cursor = STICKY_JSON_NUMBER_RE.lastIndex
    }
    complete(entryIndex)
  }

  try {
    readValue('$')
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]
      skipWhitespace()
      if (raw[cursor] === frame.close && frame.state !== 'next') {
        cursor++
        complete(frame.entryIndex)
        stack.pop()
        continue
      }
      if (frame.state === 'after') {
        if (raw[cursor++] !== ',') throw new Error('Invalid JSON delimiter')
        frame.state = 'next'
        continue
      }
      const parentId = entries[frame.entryIndex].id
      frame.state = 'after'
      if (frame.keys) {
        const keyFrom = cursor
        readString()
        const keyTo = cursor
        const key = JSON.parse(raw.slice(keyFrom, keyTo)) as string
        skipWhitespace()
        if (raw[cursor++] !== ':') throw new Error('Invalid JSON object')
        const previous = frame.keys.get(key)
        if (previous !== undefined) entries[previous].discarded = true
        frame.keys.set(key, entries.length)
        readValue(appendJsonPathSegment(parentId, key), parentId, keyFrom, keyTo, key)
      } else {
        readValue(appendJsonPathSegment(parentId, frame.nextIndex++), parentId)
      }
    }
    skipWhitespace()
    if (cursor !== raw.length) return new Map()
  } catch {
    return new Map()
  }

  // Entries are in source order. Skip each overwritten object's entire old subtree, even
  // if the replacement is a scalar, so every indexed path agrees with JSON.parse.
  const result = new Map<string, JsonSourceRange>()
  const keyOrderByParent = new Map<string, string[]>()
  for (let index = 0; index < entries.length;) {
    const entry = entries[index]
    if (entry.discarded) index = entry.subtreeEnd
    else {
      result.set(entry.id, entry.range)
      if (entry.keyName !== undefined && entry.range.parentId !== undefined) {
        let list = keyOrderByParent.get(entry.range.parentId)
        if (!list) {
          list = []
          keyOrderByParent.set(entry.range.parentId, list)
        }
        list.push(entry.keyName)
      }
      index++
    }
  }
  sourceKeyOrderCache.set(result, keyOrderByParent)
  return result
}

const sourceRangeOrder = new WeakMap<ReadonlyMap<string, JsonSourceRange>, string[]>()
const sourceKeyOrderCache = new WeakMap<
  ReadonlyMap<string, JsonSourceRange>,
  ReadonlyMap<string, readonly string[]>
>()

/** Return per-object child key order as written in the original JSON source (immune to JS numeric-key hoisting). */
export function getJsonSourceKeyOrder(
  ranges: ReadonlyMap<string, JsonSourceRange> | null | undefined
): ReadonlyMap<string, readonly string[]> | undefined {
  return ranges ? sourceKeyOrderCache.get(ranges) : undefined
}

/** Locate the most specific surviving JSON path containing an offset, including its key. */
export function findJsonPathAtOffset(ranges: ReadonlyMap<string, JsonSourceRange>, offset: number): string | null {
  let ids = sourceRangeOrder.get(ranges)
  if (!ids) {
    ids = Array.from(ranges.keys())
    sourceRangeOrder.set(ranges, ids)
  }
  let left = 0
  let right = ids.length
  while (left < right) {
    const mid = (left + right) >>> 1
    const range = ranges.get(ids[mid])!
    if ((range.keyFrom ?? range.from) <= offset) left = mid + 1
    else right = mid
  }
  let id: string | undefined = ids[left - 1]
  while (id !== undefined) {
    const range = ranges.get(id)
    if (!range) return null
    if ((range.keyFrom ?? range.from) <= offset && offset < range.to) return id
    id = range.parentId
  }
  return null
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

function formatJsonPreservingOrder(raw: string, indentStr: string): string {
  const out: string[] = []
  let depth = 0
  let inString = false
  let escaped = false
  let pendingOpen: '' | '{' | '[' = ''
  const flushOpen = () => {
    if (!pendingOpen) return
    out.push(pendingOpen, '\n', indentStr.repeat(depth))
    pendingOpen = ''
  }
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (inString) {
      out.push(ch)
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') continue
    if (ch === '"' ) {
      flushOpen()
      inString = true
      out.push(ch)
      continue
    }
    if (ch === '{' || ch === '[') {
      flushOpen()
      depth++
      pendingOpen = ch
      continue
    }
    if (ch === '}' || ch === ']') {
      depth = Math.max(0, depth - 1)
      if (pendingOpen) {
        out.push(pendingOpen, ch)
        pendingOpen = ''
      } else {
        out.push('\n', indentStr.repeat(depth), ch)
      }
      continue
    }
    if (ch === ',') {
      out.push(',\n', indentStr.repeat(depth))
      continue
    }
    if (ch === ':') {
      out.push(': ')
      continue
    }
    flushOpen()
    out.push(ch)
  }
  if (pendingOpen) out.push(pendingOpen)
  return out.join('')
}

function minifyJsonPreservingOrder(raw: string): string {
  const out: string[] = []
  let inString = false
  let escaped = false
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (inString) {
      out.push(ch)
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') continue
    if (ch === '"') inString = true
    out.push(ch)
  }
  return out.join('')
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
  const indentStr = getIndentString(indent)
  if (options?.sortKeys) {
    const target = sortJsonKeysDeep(parsed.value)
    return {
      ok: true,
      value: target,
      text: JSON.stringify(target, null, indentStr)
    }
  }
  return {
    ok: true,
    value: parsed.value,
    text: formatJsonPreservingOrder(raw, indentStr)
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
    text: minifyJsonPreservingOrder(raw)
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

interface JsonTreeNode {
  id: string
  key: JsonPathSegment | null
  value: unknown
  type: JsonValueType
  childCount: number
  objectKeys: string[] | null
}

type TreeVisitDecision = 'descend' | 'skip' | 'stop'

/** Depth-first traversal holding only the current branch, even for very large arrays. */
function orderedObjectKeys(
  obj: Record<string, unknown>,
  nodeId: string,
  sourceKeyOrder?: ReadonlyMap<string, readonly string[]>
): string[] {
  const actualKeys = Object.keys(obj)
  const preferred = sourceKeyOrder?.get(nodeId)
  if (!preferred || preferred.length === 0) return actualKeys
  const out: string[] = []
  const seen = new Set<string>()
  for (const k of preferred) {
    if (!seen.has(k) && Object.prototype.hasOwnProperty.call(obj, k)) {
      seen.add(k)
      out.push(k)
    }
  }
  if (out.length < actualKeys.length) {
    for (const k of actualKeys) {
      if (!seen.has(k)) out.push(k)
    }
  }
  return out
}

function walkJsonTree(
  root: unknown,
  visit: (node: JsonTreeNode, path: readonly JsonPathSegment[], ancestors: readonly string[]) => TreeVisitDecision,
  sourceKeyOrder?: ReadonlyMap<string, readonly string[]>
): void {
  type Frame = { node: JsonTreeNode; nextChild: number }
  const frameFor = (value: unknown, key: JsonPathSegment | null, id: string): Frame => {
    const type = getJsonValueType(value)
    const objectKeys =
      type === 'object' ? orderedObjectKeys(value as Record<string, unknown>, id, sourceKeyOrder) : null
    const childCount = type === 'array' ? (value as unknown[]).length : objectKeys?.length ?? 0
    return { node: { id, key, value, type, childCount, objectKeys }, nextChild: -1 }
  }
  const stack = [frameFor(root, null, '$')]
  const path: JsonPathSegment[] = []
  const ancestors: string[] = []
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]
    const { node } = frame
    if (frame.nextChild === -1) {
      const decision = visit(node, path, ancestors)
      if (decision === 'stop') return
      frame.nextChild = decision === 'descend' ? 0 : node.childCount
    }
    if (frame.nextChild < node.childCount) {
      const index = frame.nextChild++
      const key = node.objectKeys ? node.objectKeys[index] : index
      const value = node.objectKeys
        ? (node.value as Record<string, unknown>)[key]
        : (node.value as unknown[])[index]
      path.push(key)
      ancestors.push(node.id)
      stack.push(frameFor(value, key, appendJsonPathSegment(node.id, key)))
    } else {
      stack.pop()
      if (stack.length > 0) {
        path.pop()
        ancestors.pop()
      }
    }
  }
}

export interface JsonTreeMatches {
  query: string
  matchIds: Set<string>
  ancestorIds: Set<string>
}

/** Normalize complete bracket-notation paths as well as the workbench's mixed dot/bracket paths. */
function normalizeExplicitJsonPath(query: string): string | null {
  if (!query.startsWith('$')) return null
  let cursor = 1
  let id = '$'
  while (cursor < query.length) {
    if (query[cursor] === '.') {
      const match = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(query.slice(cursor + 1))
      if (!match) return null
      id = appendJsonPathSegment(id, match[0])
      cursor += match[0].length + 1
    } else if (query[cursor] === '[') {
      const start = ++cursor
      if (query[cursor] === '"') {
        cursor++
        while (cursor < query.length && query[cursor] !== '"') {
          cursor += query[cursor] === '\\' ? 2 : 1
        }
        if (query[cursor] !== '"' || query[cursor + 1] !== ']') return null
        try {
          id = appendJsonPathSegment(id, JSON.parse(query.slice(start, cursor + 1)))
        } catch {
          return null
        }
        cursor += 2
      } else {
        const match = /^(?:0|[1-9]\d*)\]/.exec(query.slice(start))
        if (!match) return null
        const index = Number(match[0].slice(0, -1))
        if (!Number.isSafeInteger(index)) return null
        id = appendJsonPathSegment(id, index)
        cursor += match[0].length
      }
    } else return null
  }
  return id
}

/** Search results use preorder so navigation is stable even when matches fall on later pages. */
export function getJsonTreeMatches(
  root: unknown,
  searchQuery: string,
  sourceKeyOrder?: ReadonlyMap<string, readonly string[]>
): JsonTreeMatches {
  const query = searchQuery.trim()
  const matchIds = new Set<string>()
  const ancestorIds = new Set<string>()
  if (!query) return { query, matchIds, ancestorIds }
  if (query === '$') {
    matchIds.add('$')
    return { query, matchIds, ancestorIds }
  }

  const pathSearch = query.startsWith('$.') || query.startsWith('$[')
  const pathQuery = pathSearch ? normalizeExplicitJsonPath(query) ?? query : query
  const pattern = literalSearchPattern(pathQuery, 'iu')
  const pathPattern = pathSearch ? new RegExp(`^${pattern.source}`, 'iu') : null
  const exactPathPattern = pathSearch ? new RegExp(`^${pattern.source}$`, 'iu') : null
  let foundExactPath = false
  const markAncestors = (ids: Set<string>, ancestors: readonly string[]) => {
    for (let index = ancestors.length - 1; index >= 0; index--) {
      if (ids.has(ancestors[index])) break
      ids.add(ancestors[index])
    }
  }
  walkJsonTree(root, (node, _path, ancestors) => {
    if (exactPathPattern?.test(node.id)) {
      if (!foundExactPath) {
        foundExactPath = true
        matchIds.clear()
        ancestorIds.clear()
      }
      matchIds.add(node.id)
      markAncestors(ancestorIds, ancestors)
      // Descendant paths are always longer than the exact query.
      return 'skip'
    }
    const selfMatches = pathPattern
      ? !foundExactPath && pathPattern.test(node.id)
      : (node.key !== null && pattern.test(String(node.key))) ||
        (node.type !== 'object' && node.type !== 'array' && pattern.test(String(node.value)))
    if (selfMatches) {
      matchIds.add(node.id)
      markAncestors(ancestorIds, ancestors)
    }
    return 'descend'
  }, sourceKeyOrder)
  return { query, matchIds, ancestorIds }
}

export interface VisibleJsonTreePage {
  rows: VisibleJsonTreeRow[]
  matchIds: Set<string>
  totalMatches: number
  hasMore: boolean
  hasPrevious: boolean
  startIndex: number
}

export function buildVisibleTreeRows(
  root: unknown,
  collapsedIds: ReadonlySet<string>,
  searchQuery: string,
  filterMatchesOnly: boolean,
  maxRows = Infinity,
  targetId?: string,
  pageStart = 0,
  searchIndex?: JsonTreeMatches,
  searchCollapsedIds?: ReadonlySet<string>,
  sourceKeyOrder?: ReadonlyMap<string, readonly string[]>
): VisibleJsonTreePage {
  const query = searchQuery.trim()
  const matches =
    searchIndex?.query === query ? searchIndex : getJsonTreeMatches(root, query, sourceKeyOrder)
  const { matchIds, ancestorIds } = matches
  const pageSize = Number.isFinite(maxRows) ? Math.max(0, Math.floor(maxRows)) : Infinity
  let startIndex = Number.isFinite(pageStart) ? Math.max(0, Math.floor(pageStart)) : 0
  const walkVisible = (
    visit: (node: JsonTreeNode, path: readonly JsonPathSegment[], expanded: boolean) => boolean
  ) => {
    walkJsonTree(root, (node, path) => {
      if (query && filterMatchesOnly && !matchIds.has(node.id) && !ancestorIds.has(node.id)) return 'skip'
      const expanded =
        node.childCount > 0 &&
        (query && ancestorIds.has(node.id)
          ? !searchCollapsedIds?.has(node.id)
          : !collapsedIds.has(node.id))
      if (!visit(node, path, expanded)) return 'stop'
      return expanded ? 'descend' : 'skip'
    }, sourceKeyOrder)
  }

  // Count visible rows to the target without creating earlier rendered row objects. Only
  // build the requested page to keep DOM size and expensive per-node metadata bounded.
  if (targetId !== undefined) {
    let visibleIndex = 0
    walkVisible((node) => {
      if (node.id !== targetId) {
        visibleIndex++
        return true
      }
      if (visibleIndex < startIndex || visibleIndex >= startIndex + pageSize) {
        startIndex = Math.max(0, visibleIndex - (Number.isFinite(pageSize) ? Math.floor(pageSize / 2) : 0))
      }
      return false
    })
  }

  const rows: VisibleJsonTreeRow[] = []
  let hasMore = false
  let visibleIndex = 0
  walkVisible((node, path, expanded) => {
    if (visibleIndex++ < startIndex) return true
    if (rows.length >= pageSize) {
      hasMore = true
      return false
    }
    const { id, key, value, type, childCount } = node
    const expandable = childCount > 0
    rows.push({
      id,
      path: [...path],
      jsonPath: id,
      bracketPath: formatBracketPath(path),
      key,
      value,
      type,
      depth: path.length,
      childCount,
      isExpandable: expandable,
      isExpanded: expanded,
      isMatch: matchIds.has(id),
      hasNestedJsonString: isNestedJsonString(value),
      previewText: expandable && !expanded ? buildCollapsedPreview(value, type) : ''
    })
    return true
  })
  // Edits or folding can shorten the tree while the user is on a later page.
  if (!rows.length && pageSize > 0 && visibleIndex > 0 && startIndex >= visibleIndex) {
    return buildVisibleTreeRows(root, collapsedIds, query, filterMatchesOnly, pageSize,
      undefined, Math.max(0, visibleIndex - pageSize), matches, searchCollapsedIds, sourceKeyOrder)
  }
  return { rows, matchIds, totalMatches: matchIds.size, hasMore, hasPrevious: startIndex > 0, startIndex }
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
    const isInt = /^-?(?:0|[1-9]\d*)$/.test(trimmed)
    const num = Number(trimmed)
    if (Number.isFinite(num) && (!isInt || Number.isSafeInteger(num))) return num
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
  pinned?: boolean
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
    pinned?: boolean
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
  pinned?: boolean
  collapsedIds?: string[]
}): JsonWorkbenchTab {
  return {
    id: opts?.id ?? createJsonTabId(),
    title: opts?.title?.trim() || 'JSON 1',
    rawText: opts?.rawText ?? '',
    ...(opts?.pinned ? { pinned: true } : {}),
    history: [],
    treeSearch: '',
    filterMatchesOnly: false,
    collapsedIds: opts?.collapsedIds ?? [],
    selectedNodeId: '$'
  }
}

function sortJsonTabsWithPinnedFirst(tabs: readonly JsonWorkbenchTab[]): JsonWorkbenchTab[] {
  return [...tabs.filter((t) => t.pinned), ...tabs.filter((t) => !t.pinned)]
}

export function togglePinJsonTab(
  tabs: readonly JsonWorkbenchTab[],
  targetId: string
): JsonWorkbenchTab[] {
  const updated = tabs.map((t) => {
    if (t.id !== targetId) return t
    if (t.pinned) {
      const copy = { ...t }
      delete copy.pinned
      return copy
    }
    return { ...t, pinned: true }
  })
  return sortJsonTabsWithPinnedFirst(updated)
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
          tabs.push(createJsonTab({ id, title, rawText, pinned: Boolean(item.pinned) }))
        }
        if (tabs.length > 0) {
          const ordered = sortJsonTabsWithPinnedFirst(tabs)
          const activeTabId =
            typeof parsed.activeTabId === 'string' && ordered.some((t) => t.id === parsed.activeTabId)
              ? parsed.activeTabId
              : ordered[0].id
          return { tabs: ordered, activeTabId }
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
  // Prioritize persisting active tab, then pinned tabs, then remaining unpinned tabs within byte budget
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
    if (tab.id === activeTab.id || !tab.pinned) continue
    if (tab.rawText.length <= remaining) {
      persistedTexts.set(tab.id, tab.rawText)
      remaining -= tab.rawText.length
    } else {
      persistedTexts.set(tab.id, '')
    }
  }
  for (const tab of safeTabs) {
    if (tab.id === activeTab.id || tab.pinned) continue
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
      rawText: persistedTexts.get(t.id) ?? '',
      ...(t.pinned ? { pinned: true } : {})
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
  if (tabs[idx].pinned) return { tabs: [...tabs], activeTabId }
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
  const nextTabs = tabs.filter((t) => t.id === keepId || Boolean(t.pinned))
  return { tabs: nextTabs, activeTabId: target.id }
}

export function closeRightJsonTabs(
  tabs: readonly JsonWorkbenchTab[],
  activeTabId: string,
  pivotId: string
): { tabs: JsonWorkbenchTab[]; activeTabId: string } {
  const idx = tabs.findIndex((t) => t.id === pivotId)
  if (idx < 0) return { tabs: [...tabs], activeTabId }
  const nextTabs = tabs.filter((t, i) => i <= idx || Boolean(t.pinned))
  const nextActiveId = nextTabs.some((t) => t.id === activeTabId)
    ? activeTabId
    : tabs[idx].id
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
  // Keep pinned tabs grouped contiguously on the left
  let insertAt = idx + 1
  if (src.pinned) {
    while (insertAt < tabs.length && tabs[insertAt].pinned) {
      insertAt++
    }
  }
  const nextTabs = [...tabs.slice(0, insertAt), clone, ...tabs.slice(insertAt)]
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

  // 2. Load into currently active tab if it is empty and not pinned
  const activeIdx = tabs.findIndex((t) => t.id === activeTabId)
  if (activeIdx >= 0 && !tabs[activeIdx].rawText.trim() && !tabs[activeIdx].pinned) {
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

  // 3. Otherwise open a brand-new tab without overwriting user's existing or pinned JSON tabs
  let base: readonly JsonWorkbenchTab[] = tabs
  if (tabs.length >= MAX_JSON_WORKBENCH_TABS) {
    const evictIdx = tabs.findIndex((t) => !t.pinned)
    if (evictIdx < 0) {
      // Every tab is pinned: refuse to silently evict any pinned tab
      return { tabs: [...tabs], activeTabId, reused: false }
    }
    base = [...tabs.slice(0, evictIdx), ...tabs.slice(evictIdx + 1)]
  }
  const title = nextJsonTabTitle(tabs, opts?.titlePrefix ?? 'JSON')
  const created = createJsonTab({
    title,
    rawText: text,
    collapsedIds: opts?.collapsedIds ?? []
  })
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

function canonicalJsonKey(val: unknown): string {
  if (val === null || typeof val !== 'object') return JSON.stringify(val)
  if (Array.isArray(val)) return `[${val.map(canonicalJsonKey).join(',')}]`
  const obj = val as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonKey(obj[k])}`).join(',')}}`
}

export function dedupeJsonArrays(
  rawText: string,
  indent: JsonIndent = 2
): { ok: true; text: string; removedCount: number } | { ok: false; error: string } {
  if (!rawText.trim()) return { ok: false, error: '内容为空' }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch {
    return { ok: false, error: 'JSON 存在语法错误，请先智能修复后再去重' }
  }
  let removedCount = 0
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      const seen = new Set<string>()
      const next: unknown[] = []
      for (const item of node) {
        const cleaned = walk(item)
        const key = canonicalJsonKey(cleaned)
        if (seen.has(key)) {
          removedCount++
        } else {
          seen.add(key)
          next.push(cleaned)
        }
      }
      return next
    }
    if (node !== null && typeof node === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        out[k] = walk(v)
      }
      return out
    }
    return node
  }
  const deduped = walk(parsed)
  return {
    ok: true,
    text: JSON.stringify(deduped, null, getIndentString(indent)),
    removedCount
  }
}

export interface JsonScrollAnchor {
  left: number
  right: number
}

/**
 * Select the longest non-decreasing subsequence on `left` from right-ordered anchor pairs
 * (O(N log N)), ensuring a single out-of-order point can never wipe out subsequent valid anchors.
 */
function selectLongestNonDecreasingAnchors(points: readonly JsonScrollAnchor[]): JsonScrollAnchor[] {
  const valid: JsonScrollAnchor[] = []
  for (const pt of points) {
    if (!Number.isFinite(pt.left) || !Number.isFinite(pt.right)) continue
    const left = Math.max(0, pt.left)
    const right = Math.max(0, pt.right)
    if (valid.length > 0 && right < valid[valid.length - 1].right) continue
    valid.push({ left, right })
  }
  const n = valid.length
  if (n <= 1) return valid

  const tailIdx: number[] = []
  const prevIdx = new Int32Array(n).fill(-1)
  for (let i = 0; i < n; i++) {
    const x = valid[i].left
    let lo = 0
    let hi = tailIdx.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (valid[tailIdx[mid]].left <= x) lo = mid + 1
      else hi = mid
    }
    if (lo > 0) prevIdx[i] = tailIdx[lo - 1]
    tailIdx[lo] = i
  }

  const out: JsonScrollAnchor[] = new Array(tailIdx.length)
  let k = tailIdx[tailIdx.length - 1]
  for (let i = out.length - 1; i >= 0; i--) {
    out[i] = valid[k]
    k = prevIdx[k]
  }
  return out
}

export function buildMonotonicScrollAnchors(
  points: readonly JsonScrollAnchor[],
  opts: {
    includeStart: boolean
    includeEnd: boolean
    leftMax: number
    rightMax: number
  }
): JsonScrollAnchor[] {
  const { includeStart, includeEnd, leftMax, rightMax } = opts
  const safeLeftMax = Math.max(0, leftMax)
  const safeRightMax = Math.max(0, rightMax)
  const ordered = selectLongestNonDecreasingAnchors(points)

  const out: JsonScrollAnchor[] = []
  const pushPoint = (left: number, right: number) => {
    const l = Math.max(0, left)
    const r = Math.max(0, right)
    if (out.length === 0) {
      out.push({ left: l, right: r })
      return
    }
    const prev = out[out.length - 1]
    if (l < prev.left || r < prev.right) return
    if (l === prev.left && r === prev.right) return
    out.push({ left: l, right: r })
  }

  if (includeStart) pushPoint(0, 0)

  // Keep direct top-edge scroll anchors inside [0, leftMax] x [0, rightMax] for 0px horizontal alignment.
  for (const pt of ordered) {
    if (includeEnd && (pt.left > safeLeftMax || pt.right > safeRightMax)) continue
    pushPoint(pt.left, pt.right)
  }

  if (includeEnd && safeLeftMax > 0 && safeRightMax > 0) {
    // Drop only boundary-pinned points on either max edge so the final segment smoothly connects
    // the last interior exact anchor to (leftMax, rightMax) without discarding any earlier anchors.
    while (
      out.length > 1 &&
      (out[out.length - 1].left >= safeLeftMax - 1 || out[out.length - 1].right >= safeRightMax - 1)
    ) {
      out.pop()
    }
    pushPoint(safeLeftMax, safeRightMax)
  }

  return out
}

export function mapScrollAnchorPosition(
  anchors: readonly JsonScrollAnchor[],
  sourceAxis: 'left' | 'right',
  sourcePos: number
): number | null {
  if (anchors.length === 0 || !Number.isFinite(sourcePos)) return null
  const targetAxis = sourceAxis === 'left' ? 'right' : 'left'
  if (sourcePos <= anchors[0][sourceAxis]) return anchors[0][targetAxis]
  const last = anchors[anchors.length - 1]
  if (sourcePos >= last[sourceAxis]) return last[targetAxis]

  let lo = 0
  let hi = anchors.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1
    if (anchors[mid][sourceAxis] <= sourcePos) lo = mid
    else hi = mid - 1
  }

  // Collapse flat plateaus on the source axis to their first entry so mapping stays C0 continuous.
  let startIdx = lo
  while (startIdx > 0 && anchors[startIdx - 1][sourceAxis] === anchors[lo][sourceAxis]) {
    startIdx -= 1
  }
  const a = anchors[startIdx]
  if (sourcePos === a[sourceAxis]) return a[targetAxis]
  const b = anchors[lo + 1]
  const span = b[sourceAxis] - a[sourceAxis]
  if (span <= 0) return a[targetAxis]
  const ratio = (sourcePos - a[sourceAxis]) / span
  return a[targetAxis] + ratio * (b[targetAxis] - a[targetAxis])
}

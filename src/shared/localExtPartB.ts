import type { LocalExtExecutionResult, LocalExtOptions, LocalExtTableRow } from './localExtTypes'

function splitLines(input: string): string[] {
  return input.replace(/\r\n?/g, '\n').split('\n')
}

// 15. ext.list-set-compare — A/B split or separator + 4 clean views with zero header pollution
export function runListSetCompare(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  let rawA = ''
  let rawB = ''
  if (opts.listSplitB !== undefined && opts.listSplitB.length > 0) {
    rawA = input
    rawB = opts.listSplitB
  } else {
    const sepMatch = input.match(/\n\s*(?:---+|\=\=\=+)\s*\n/)
    if (sepMatch && sepMatch.index !== undefined) {
      rawA = input.slice(0, sepMatch.index)
      rawB = input.slice(sepMatch.index + sepMatch[0].length)
    } else {
      rawA = input
      rawB = opts.listSplitB ?? ''
    }
  }
  const listA = splitLines(rawA).map((s) => s.trim()).filter(Boolean)
  const listB = splitLines(rawB).map((s) => s.trim()).filter(Boolean)
  if (listA.length === 0 && listB.length === 0) return { ok: true, output: '' }

  const setA = new Set(listA)
  const setB = new Set(listB)
  const onlyA = Array.from(setA).filter((x) => !setB.has(x))
  const onlyB = Array.from(setB).filter((x) => !setA.has(x))
  const both = Array.from(setA).filter((x) => setB.has(x))
  const union = Array.from(new Set([...setA, ...setB]))

  return {
    ok: true,
    output: onlyA.join('\n'),
    language: 'text',
    defaultViewId: 'onlyA',
    badges: [
      { label: `A：${listA.length} 行（去重后 ${setA.size}）`, tone: 'neutral' },
      { label: `B：${listB.length} 行（去重后 ${setB.size}）`, tone: 'neutral' },
      { label: `并集 ${union.length} 项`, tone: 'accent' }
    ],
    views: [
      { id: 'onlyA', label: `仅 A (${onlyA.length})`, output: onlyA.join('\n'), language: 'text', copyLabel: `复制仅 A (${onlyA.length})` },
      { id: 'onlyB', label: `仅 B (${onlyB.length})`, output: onlyB.join('\n'), language: 'text', copyLabel: `复制仅 B (${onlyB.length})` },
      { id: 'both', label: `共有 (${both.length})`, output: both.join('\n'), language: 'text', copyLabel: `复制共有 (${both.length})` },
      { id: 'union', label: `并集 (${union.length})`, output: union.join('\n'), language: 'text', copyLabel: `复制并集 (${union.length})` }
    ]
  }
}

// 16. ext.curl-parser — offline parser + doc-safe sanitized Fetch (strips auth/cookie by default)
const SENSITIVE_HEADER_RE = /^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|api-key)$/i

function tokenizeShellArgs(src: string): string[] {
  const joined = src.replace(/\\\r?\n/g, ' ')
  const tokens: string[] = []
  let cur = ''
  let quote: "'" | '"' | null = null
  for (let i = 0; i < joined.length; i++) {
    const ch = joined[i]
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < joined.length) {
        cur += joined[++i]
      } else if (ch === quote) {
        quote = null
      } else {
        cur += ch
      }
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
    } else if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur)
        cur = ''
      }
    } else {
      cur += ch
    }
  }
  if (cur) tokens.push(cur)
  return tokens
}

export function runCurlParser(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  const trimmed = input.trim()
  if (!trimmed) return { ok: true, output: '' }
  const stripAuth = opts.curlStripAuth !== false
  const tokens = tokenizeShellArgs(trimmed)
  if (tokens.length === 0) return { ok: true, output: '' }

  let method = ''
  let url = ''
  const headers: Array<[string, string]> = []
  const bodies: string[] = []
  const unknownFlags: string[] = []

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    if (i === 0 && tok.toLowerCase() === 'curl') continue
    if ((tok === '-X' || tok === '--request') && tokens[i + 1]) {
      method = tokens[++i].toUpperCase()
    } else if ((tok === '-H' || tok === '--header') && tokens[i + 1]) {
      const h = tokens[++i]
      const colon = h.indexOf(':')
      if (colon > 0) {
        headers.push([h.slice(0, colon).trim(), h.slice(colon + 1).trim()])
      }
    } else if ((tok === '-b' || tok === '--cookie') && tokens[i + 1]) {
      headers.push(['Cookie', tokens[++i]])
    } else if (
      (tok === '-d' || tok === '--data' || tok === '--data-raw' || tok === '--data-binary' || tok === '--data-urlencode') &&
      tokens[i + 1]
    ) {
      bodies.push(tokens[++i])
    } else if ((tok === '-u' || tok === '--user') && tokens[i + 1]) {
      headers.push(['Authorization', `Basic <redacted:${tokens[++i].split(':')[0]}>`])
    } else if (tok === '--url' && tokens[i + 1]) {
      url = tokens[++i]
    } else if (tok.startsWith('-')) {
      if (!['-s', '-S', '-i', '-v', '-L', '--location', '--compressed', '--silent', '-k', '--insecure'].includes(tok)) {
        unknownFlags.push(tok)
      }
    } else if (!url && /^https?:\/\//i.test(tok)) {
      url = tok
    } else if (!url) {
      url = tok
    }
  }

  if (!url) return { ok: false, output: '', error: '未在 cURL 命令中识别到请求 URL' }
  const finalMethod = method || (bodies.length > 0 ? 'POST' : 'GET')
  const bodyStr = bodies.join('&')
  const removedHeaders = headers.filter(([k]) => SENSITIVE_HEADER_RE.test(k)).map(([k]) => k)
  const docHeaders = stripAuth ? headers.filter(([k]) => !SENSITIVE_HEADER_RE.test(k)) : headers

  const buildFetch = (hdrs: Array<[string, string]>) => {
    const optsObj: Record<string, unknown> = { method: finalMethod }
    if (hdrs.length > 0) {
      optsObj.headers = Object.fromEntries(hdrs)
    }
    if (bodyStr) {
      optsObj.body = bodyStr
    }
    return `fetch(${JSON.stringify(url)}, ${JSON.stringify(optsObj, null, 2)})`
  }

  const docFetch = buildFetch(docHeaders)
  const rawFetch = buildFetch(headers)

  return {
    ok: true,
    output: docFetch,
    language: 'javascript',
    defaultViewId: 'doc',
    badges: [
      { label: `${finalMethod} · 离线解析`, tone: 'accent' },
      ...(removedHeaders.length > 0 && stripAuth
        ? [{ label: `已脱敏移除 ${removedHeaders.join(', ')}`, tone: 'success' as const }]
        : []),
      ...(unknownFlags.length > 0 ? [{ label: `未识别参数：${unknownFlags.join(' ')}`, tone: 'warning' as const }] : [])
    ],
    views: [
      { id: 'doc', label: '文档示例（默认去认证头）', output: docFetch, language: 'javascript', copyLabel: '复制文档示例' },
      { id: 'full', label: '完整 Fetch（含原请求头）', output: rawFetch, language: 'javascript', copyLabel: '复制完整 Fetch' }
    ]
  }
}

// 17. ext.color-converter — HEX / RGB / HSL separate copy + alpha + jump to Color Studio
function parseColorInput(raw: string): { r: number; g: number; b: number; a: number } | null {
  const s = raw.trim()
  const hexM = /^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s)
  if (hexM) {
    let h = hexM[1]
    if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('')
    const r = parseInt(h.slice(0, 2), 16)
    const g = parseInt(h.slice(2, 4), 16)
    const b = parseInt(h.slice(4, 6), 16)
    const a = h.length === 8 ? Math.round((parseInt(h.slice(6, 8), 16) / 255) * 100) / 100 : 1
    return { r, g, b, a }
  }
  const rgbM = /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(s)
  if (rgbM) {
    const r = Number(rgbM[1])
    const g = Number(rgbM[2])
    const b = Number(rgbM[3])
    if (r > 255 || g > 255 || b > 255) return null
    let a = 1
    if (rgbM[4]) {
      a = rgbM[4].endsWith('%') ? parseFloat(rgbM[4]) / 100 : parseFloat(rgbM[4])
      if (!Number.isFinite(a) || a < 0 || a > 1) return null
    }
    return { r, g, b, a }
  }
  const hslM = /^hsla?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)%\s*[,\s]\s*([\d.]+)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(s)
  if (hslM) {
    const h = ((Number(hslM[1]) % 360) + 360) % 360
    const sat = Number(hslM[2]) / 100
    const lig = Number(hslM[3]) / 100
    if (sat < 0 || sat > 1 || lig < 0 || lig > 1) return null
    const c = (1 - Math.abs(2 * lig - 1)) * sat
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
    const m = lig - c / 2
    const [r1, g1, b1] =
      h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
    let a = 1
    if (hslM[4]) {
      a = hslM[4].endsWith('%') ? parseFloat(hslM[4]) / 100 : parseFloat(hslM[4])
      if (!Number.isFinite(a) || a < 0 || a > 1) return null
    }
    return {
      r: Math.round((r1 + m) * 255),
      g: Math.round((g1 + m) * 255),
      b: Math.round((b1 + m) * 255),
      a
    }
  }
  return null
}

export function runColorConverter(input: string): LocalExtExecutionResult {
  const trimmed = input.trim()
  if (!trimmed) return { ok: true, output: '' }
  const parsed = parseColorInput(trimmed)
  if (!parsed) {
    return {
      ok: false,
      output: '',
      error: `无法识别色值「${trimmed}」（支持 #HEX / rgb() / rgba() / hsl() / hsla()）`
    }
  }
  const { r, g, b, a } = parsed
  const toHex2 = (n: number) => n.toString(16).toUpperCase().padStart(2, '0')
  const hex = a < 1 ? `#${toHex2(r)}${toHex2(g)}${toHex2(b)}${toHex2(Math.round(a * 255))}` : `#${toHex2(r)}${toHex2(g)}${toHex2(b)}`
  const rgb = a < 1 ? `rgba(${r}, ${g}, ${b}, ${a})` : `rgb(${r}, ${g}, ${b})`

  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const d = max - min
  let h = 0
  const l = (max + min) / 2
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
  if (d !== 0) {
    if (max === rn) h = 60 * (((gn - bn) / d) % 6)
    else if (max === gn) h = 60 * ((bn - rn) / d + 2)
    else h = 60 * ((rn - gn) / d + 4)
  }
  if (h < 0) h += 360
  const hsl =
    a < 1
      ? `hsla(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%, ${a})`
      : `hsl(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`

  const fullGroup = [`HEX: ${hex}`, `RGB: ${rgb}`, `HSL: ${hsl}`, ...(a < 1 ? [`Alpha: ${Math.round(a * 100)}%`] : [])].join('\n')

  return {
    ok: true,
    output: fullGroup,
    language: 'css',
    defaultViewId: 'group',
    swatchColor: rgb,
    colorButtons: [
      { label: 'HEX', value: hex },
      { label: 'RGB', value: rgb },
      { label: 'HSL', value: hsl }
    ],
    badges: [
      { label: hex, tone: 'accent' },
      ...(a < 1 ? [{ label: `透明度 ${Math.round(a * 100)}%`, tone: 'neutral' as const }] : [])
    ],
    views: [
      { id: 'group', label: '完整色值组', output: fullGroup, language: 'css', copyLabel: '复制整组' },
      { id: 'hex', label: 'HEX', output: hex, language: 'text', copyLabel: '复制 HEX' },
      { id: 'rgb', label: 'RGB', output: rgb, language: 'text', copyLabel: '复制 RGB' },
      { id: 'hsl', label: 'HSL', output: hsl, language: 'text', copyLabel: '复制 HSL' }
    ],
    handoffAction: {
      label: '前往配色与对比度工作台',
      targetPluginId: 'builtin.color-studio',
      text: hex
    }
  }
}

// 18. ext.xml-formatter — Beautify/Minify + protect mixed-text whitespace + exact line/col tag balance error
interface XmlNode {
  kind: 'text' | 'comment' | 'pi' | 'element'
  text?: string
  tag?: string
  attrs?: string
  selfClosing?: boolean
  children?: XmlNode[]
}

function parseXmlTree(src: string): { ok: true; nodes: XmlNode[] } | { ok: false; error: string } {
  const root: XmlNode = { kind: 'element', tag: '__root__', children: [] }
  const stack: Array<{ node: XmlNode; line: number; col: number }> = [{ node: root, line: 1, col: 1 }]
  let i = 0
  let line = 1
  let col = 1

  const advance = (count: number) => {
    for (let k = 0; k < count && i < src.length; k++) {
      if (src[i] === '\n') {
        line++
        col = 1
      } else {
        col++
      }
      i++
    }
  }

  while (i < src.length) {
    if (src[i] === '<') {
      const startLine = line
      const startCol = col
      if (src.startsWith('<!--', i)) {
        const end = src.indexOf('-->', i + 4)
        if (end < 0) return { ok: false, error: `第 ${startLine} 行第 ${startCol} 列：XML 注释未闭合` }
        const content = src.slice(i, end + 3)
        stack[stack.length - 1].node.children!.push({ kind: 'comment', text: content })
        advance(end + 3 - i)
        continue
      }
      if (src.startsWith('<?', i) || src.startsWith('<!', i)) {
        const end = src.indexOf('>', i + 2)
        if (end < 0) return { ok: false, error: `第 ${startLine} 行第 ${startCol} 列：声明标签未闭合` }
        const content = src.slice(i, end + 1)
        stack[stack.length - 1].node.children!.push({ kind: 'pi', text: content })
        advance(end + 1 - i)
        continue
      }
      const closeIdx = src.indexOf('>', i + 1)
      if (closeIdx < 0) return { ok: false, error: `第 ${startLine} 行第 ${startCol} 列：标签缺少结束符 '>'` }
      const inner = src.slice(i + 1, closeIdx).trim()
      if (inner.startsWith('/')) {
        const closeTag = inner.slice(1).trim()
        const top = stack[stack.length - 1]
        if (stack.length <= 1 || top.node.tag !== closeTag) {
          return {
            ok: false,
            error: `第 ${startLine} 行第 ${startCol} 列：闭合标签 </${closeTag}> 与当前未闭合的 <${top.node.tag}>（第 ${top.line} 行）不匹配`
          }
        }
        stack.pop()
      } else {
        const selfClosing = inner.endsWith('/')
        const clean = selfClosing ? inner.slice(0, -1).trim() : inner
        const m = /^([A-Za-z_][\w:.-]*)([\s\S]*)$/.exec(clean)
        if (!m) return { ok: false, error: `第 ${startLine} 行第 ${startCol} 列：无效标签名 <${inner}>` }
        const elem: XmlNode = { kind: 'element', tag: m[1], attrs: m[2] || '', selfClosing, children: [] }
        stack[stack.length - 1].node.children!.push(elem)
        if (!selfClosing) stack.push({ node: elem, line: startLine, col: startCol })
      }
      advance(closeIdx + 1 - i)
    } else {
      const nextTag = src.indexOf('<', i)
      const end = nextTag < 0 ? src.length : nextTag
      const text = src.slice(i, end)
      stack[stack.length - 1].node.children!.push({ kind: 'text', text })
      advance(end - i)
    }
  }

  if (stack.length > 1) {
    const unclosed = stack[stack.length - 1]
    return { ok: false, error: `第 ${unclosed.line} 行第 ${unclosed.col} 列：标签 <${unclosed.node.tag}> 缺少对应的闭合标签 </${unclosed.node.tag}>` }
  }
  return { ok: true, nodes: root.children! }
}

function hasSignificantText(nodes: XmlNode[]): boolean {
  return nodes.some((n) => n.kind === 'text' && n.text && n.text.trim().length > 0)
}

function serializeXml(nodes: XmlNode[], depth: number, pretty: boolean, protectMixed: boolean): string {
  const indent = '  '.repeat(depth)
  const parts: string[] = []
  for (const node of nodes) {
    if (node.kind === 'comment' || node.kind === 'pi') {
      parts.push(pretty ? `${indent}${node.text}` : node.text!)
    } else if (node.kind === 'text') {
      const t = node.text ?? ''
      if (t.trim().length === 0) continue
      parts.push(pretty ? `${indent}${t.trim()}` : t)
    } else if (node.kind === 'element') {
      const open = `<${node.tag}${node.attrs || ''}${node.selfClosing ? '/>' : '>'}`
      if (node.selfClosing) {
        parts.push(pretty ? `${indent}${open}` : open)
        continue
      }
      const children = node.children ?? []
      const mixed = protectMixed && hasSignificantText(children)
      if (mixed) {
        // Keep inline text and child tags verbatim so spaces like <p>Hello <b>Mark</b> Vault</p> are NEVER corrupted!
        const inlineSerialize = (list: XmlNode[]): string =>
          list
            .map((c) => {
              if (c.kind === 'text' || c.kind === 'comment' || c.kind === 'pi') return c.text ?? ''
              return c.selfClosing
                ? `<${c.tag}${c.attrs || ''}/>`
                : `<${c.tag}${c.attrs || ''}>${inlineSerialize(c.children ?? [])}</${c.tag}>`
            })
            .join('')
        const body = inlineSerialize(children)
        parts.push(pretty ? `${indent}${open}${body}</${node.tag}>` : `${open}${body}</${node.tag}>`)
      } else if (children.every((c) => c.kind === 'text' && !c.text?.trim())) {
        parts.push(pretty ? `${indent}${open}</${node.tag}>` : `${open}</${node.tag}>`)
      } else {
        const inner = serializeXml(children, depth + 1, pretty, protectMixed)
        parts.push(pretty ? `${indent}${open}\n${inner}\n${indent}</${node.tag}>` : `${open}${inner}</${node.tag}>`)
      }
    }
  }
  return pretty ? parts.join('\n') : parts.join('')
}

export function runXmlFormatter(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  const trimmed = input.trim()
  if (!trimmed) return { ok: true, output: '' }
  const parsed = parseXmlTree(trimmed)
  if (!parsed.ok) return { ok: false, output: '', error: parsed.error }
  const protectMixed = opts.xmlPreserveMixedText !== false
  const pretty = serializeXml(parsed.nodes, 0, true, protectMixed)
  const minified = serializeXml(parsed.nodes, 0, false, protectMixed)
  const vis = (s: string) => (opts.xmlShowWhitespace ? s.replace(/ /g, '·') : s)

  return {
    ok: true,
    output: pretty,
    language: 'xml',
    defaultViewId: 'pretty',
    badges: [
      { label: protectMixed ? '已保护混合文本空白' : '标准缩进', tone: 'success' }
    ],
    views: [
      { id: 'pretty', label: '美化缩进', output: vis(pretty), language: 'xml', copyLabel: '复制美化 XML' },
      { id: 'minify', label: '压缩单行', output: vis(minified), language: 'xml', copyLabel: '复制压缩 XML' }
    ]
  }
}

// 19. ext.env-json-convert — type inference vs all-strings + duplicate key line numbers
export function runEnvJsonConvert(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  const trimmed = input.trim()
  if (!trimmed) return { ok: true, output: '' }
  const allStrings = Boolean(opts.envAllStrings)

  if (trimmed.startsWith('{')) {
    // JSON -> ENV
    let obj: unknown
    try {
      obj = JSON.parse(trimmed)
    } catch (err) {
      return { ok: false, output: '', error: `JSON 语法错误：${err instanceof Error ? err.message : String(err)}` }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return { ok: false, output: '', error: 'JSON 必须是键值对对象' }
    }
    const envLines: string[] = []
    let flattenedNested = false
    const walk = (node: Record<string, unknown>, prefix: string) => {
      for (const [k, v] of Object.entries(node)) {
        const key = prefix ? `${prefix}.${k}` : k
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          flattenedNested = true
          walk(v as Record<string, unknown>, key)
        } else if (typeof v === 'string') {
          const needsQuote = /^0\d+/.test(v) || /^(?:true|false|null|\d+(?:\.\d+)?)$/i.test(v) || /[\s#=]/.test(v)
          envLines.push(`${key}=${needsQuote ? JSON.stringify(v) : v}`)
        } else {
          envLines.push(`${key}=${JSON.stringify(v)}`)
        }
      }
    }
    walk(obj as Record<string, unknown>, '')
    return {
      ok: true,
      output: envLines.join('\n'),
      language: 'properties',
      badges: [
        { label: `JSON → ENV (${envLines.length} 项)`, tone: 'accent' },
        ...(flattenedNested ? [{ label: '嵌套对象已按点分键展开', tone: 'warning' as const }] : [])
      ]
    }
  }

  // ENV / Properties -> JSON
  const lines = splitLines(input)
  const rawEntries: Array<{ line: number; key: string; rawVal: string; quoted: boolean; val: unknown; inferredType: string }> = []
  const keyLines = new Map<string, number[]>()

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line || line.startsWith('#') || line.startsWith(';')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).replace(/^export\s+/, '').trim()
    const rawVal = line.slice(eq + 1).trim()
    let quoted = false
    let unquoted = rawVal
    if ((rawVal.startsWith('"') && rawVal.endsWith('"')) || (rawVal.startsWith("'") && rawVal.endsWith("'"))) {
      quoted = true
      unquoted = rawVal.slice(1, -1)
    }
    let val: unknown = unquoted
    let inferredType = 'string'
    if (!allStrings && !quoted) {
      if (unquoted === 'true' || unquoted === 'false') {
        val = unquoted === 'true'
        inferredType = 'boolean'
      } else if (unquoted === 'null') {
        val = null
        inferredType = 'null'
      } else if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(unquoted)) {
        val = Number(unquoted)
        inferredType = 'number'
      }
    }
    rawEntries.push({ line: i + 1, key, rawVal, quoted, val, inferredType })
    const arr = keyLines.get(key) ?? []
    arr.push(i + 1)
    keyLines.set(key, arr)
  }

  const conflicts: NonNullable<LocalExtExecutionResult['conflicts']> = []
  const chosenLine = opts.envDuplicateChoice ?? {}
  for (const [k, lns] of keyLines.entries()) {
    if (lns.length > 1 && chosenLine[k] === undefined) {
      conflicts.push({
        id: `dup-${k}`,
        line: lns[0],
        message: `键「${k}」在第 ${lns.join('、')} 行重复出现，请先选择保留哪一行`
      })
    }
  }

  const resultObj: Record<string, unknown> = {}
  for (const e of rawEntries) {
    const lns = keyLines.get(e.key) ?? []
    if (lns.length > 1) {
      const picked = chosenLine[e.key]
      if (picked !== undefined && picked !== e.line) continue
    }
    resultObj[e.key] = e.val
  }

  const tableRows: LocalExtTableRow[] = rawEntries.map((e) => {
    const isDup = (keyLines.get(e.key)?.length ?? 0) > 1
    return {
      id: `${e.key}:${e.line}`,
      cells: [`L${e.line}`, e.key, e.inferredType, JSON.stringify(e.val)],
      status: isDup ? (chosenLine[e.key] === e.line ? 'ok' : 'warning') : 'ok',
      metaKey: `${e.key}::${e.line}`
    }
  })

  return {
    ok: true,
    output: conflicts.length > 0 ? '' : JSON.stringify(resultObj, null, 2),
    language: 'json',
    conflicts,
    blockingConflict: conflicts.length > 0,
    badges: [
      { label: allStrings ? '全部保留为字符串' : '类型推断模式', tone: 'accent' },
      { label: `${Object.keys(resultObj).length} 个配置项`, tone: 'success' }
    ],
    table: {
      headers: ['原行', '键名', '读取类型', '目标值'],
      rows: tableRows,
      kind: conflicts.length > 0 ? 'duplicate-pick' : 'info'
    }
  }
}

// 20. ext.text-stats-clean — separated cleaned text vs extracted URLs/emails/IPs (trims Chinese trailing punctuation)
export function runTextStatsClean(input: string): LocalExtExecutionResult {
  if (!input.trim()) return { ok: true, output: '' }
  const cleaned = input
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  const rawUrls = input.match(/https?:\/\/[^\s<>"'`\u3002\uff0c\u3001\uff1b\uff1a\uff01\uff1f\u300b\u3009\u3011\uff09\u201d\u2019]+/g) ?? []
  const urls = Array.from(new Set(rawUrls.map((u) => u.replace(/[.,;:!?)\]}>。，、；：！？）》】”’]+$/, ''))))
  const emails = Array.from(new Set(input.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []))
  const ips = Array.from(new Set(input.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? []))

  const chars = input.length
  const nonSpace = input.replace(/\s/g, '').length
  const linesCount = splitLines(input).length
  const statsReport = [
    `总字符数：${chars}（不含空白：${nonSpace}）`,
    `总行数：${linesCount}`,
    `提取网址：${urls.length} 条`,
    `提取邮箱：${emails.length} 条`,
    `提取 IP：${ips.length} 条`
  ].join('\n')

  return {
    ok: true,
    output: cleaned,
    language: 'text',
    defaultViewId: 'cleaned',
    badges: [
      { label: `${nonSpace} 字`, tone: 'neutral' },
      { label: `网址 ${urls.length}`, tone: 'accent' },
      { label: `邮箱 ${emails.length}`, tone: 'neutral' },
      { label: `IP ${ips.length}`, tone: 'neutral' }
    ],
    views: [
      { id: 'cleaned', label: '清洗后正文', output: cleaned, language: 'text', copyLabel: '复制清洗正文' },
      { id: 'urls', label: `提取网址 (${urls.length})`, output: urls.join('\n'), language: 'text', copyLabel: '复制网址' },
      { id: 'emails', label: `提取邮箱 (${emails.length})`, output: emails.join('\n'), language: 'text', copyLabel: '复制邮箱' },
      { id: 'ips', label: `提取 IP (${ips.length})`, output: ips.join('\n'), language: 'text', copyLabel: '复制 IP' },
      { id: 'stats', label: '统计概览', output: statsReport, language: 'text', copyLabel: '复制统计' }
    ]
  }
}

// 21. ext.mybatis-sql-stitcher — per-group binding ignoring literal '?' inside quotes + valid-only copy
function parseMybatisParams(paramStr: string): string[] {
  const trimmed = paramStr.trim()
  if (!trimmed) return []
  const items: string[] = []
  let cur = ''
  let depth = 0
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (ch === '(') depth++
    else if (ch === ')' && depth > 0) depth--
    if (ch === ',' && depth === 0) {
      items.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur.trim()) items.push(cur.trim())
  return items.map((raw) => {
    if (raw === 'null') return 'NULL'
    const m = /^(.*)\((String|Integer|Long|BigDecimal|Double|Float|Boolean|Timestamp|Date|LocalDateTime|LocalDate)\)$/i.exec(raw)
    if (!m) return `'${raw.replace(/'/g, "''")}'`
    const val = m[1]
    const type = m[2].toLowerCase()
    if (['integer', 'long', 'bigdecimal', 'double', 'float', 'boolean'].includes(type)) return val
    return `'${val.replace(/'/g, "''")}'`
  })
}

function stitchSqlIgnoringQuotedQuestionMarks(sql: string, params: string[]): {
  placeholderCount: number
  stitched: string
} {
  let out = ''
  let qCount = 0
  let inQuote = false
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]
    if (ch === "'") {
      out += ch
      if (inQuote && sql[i + 1] === "'") {
        out += "'"
        i++
      } else {
        inQuote = !inQuote
      }
      continue
    }
    if (!inQuote && ch === '?') {
      out += qCount < params.length ? params[qCount] : '?'
      qCount++
    } else {
      out += ch
    }
  }
  return { placeholderCount: qCount, stitched: out }
}

export function runMybatisSqlStitcher(input: string): LocalExtExecutionResult {
  if (!input.trim()) return { ok: true, output: '' }
  const lines = splitLines(input)
  const groups: Array<{
    index: number
    line: number
    sql: string
    params: string[]
    placeholderCount: number
    stitched: string
    status: 'ok' | 'mismatch'
    note: string
  }> = []

  let pendingSql: { line: number; sql: string } | null = null
  const finalizeGroup = (sqlInfo: { line: number; sql: string }, params: string[]) => {
    const { placeholderCount, stitched } = stitchSqlIgnoringQuotedQuestionMarks(sqlInfo.sql, params)
    const diff = placeholderCount - params.length
    const status = diff === 0 ? 'ok' : 'mismatch'
    const note =
      diff === 0
        ? `匹配（${placeholderCount} 个参数）`
        : diff > 0
          ? `缺 ${diff} 个参数（需 ${placeholderCount}，实得 ${params.length}）`
          : `多 ${Math.abs(diff)} 个参数（需 ${placeholderCount}，实得 ${params.length}）`
    groups.push({
      index: groups.length + 1,
      line: sqlInfo.line,
      sql: sqlInfo.sql,
      params,
      placeholderCount,
      stitched,
      status,
      note
    })
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const prepM = /Preparing:\s*(.+)$/i.exec(line)
    if (prepM) {
      if (pendingSql) finalizeGroup(pendingSql, [])
      pendingSql = { line: i + 1, sql: prepM[1].trim() }
      continue
    }
    const paramM = /Parameters:\s*(.*)$/i.exec(line)
    if (paramM && pendingSql) {
      finalizeGroup(pendingSql, parseMybatisParams(paramM[1]))
      pendingSql = null
    }
  }
  if (pendingSql) finalizeGroup(pendingSql, [])

  if (groups.length === 0) {
    return { ok: false, output: '', error: '未识别到 MyBatis 日志中的 Preparing: 与 Parameters: 行' }
  }

  const validGroups = groups.filter((g) => g.status === 'ok')
  const badGroups = groups.filter((g) => g.status === 'mismatch')
  const validSqlOutput = validGroups.map((g) => `${g.stitched.replace(/;\s*$/, '')};`).join('\n\n')
  const conflicts = badGroups.map((g) => ({
    id: `grp-${g.index}`,
    line: g.line,
    message: `第 ${g.index} 组（第 ${g.line} 行）：${g.note}`
  }))

  return {
    ok: true,
    output: validSqlOutput,
    language: 'sql',
    conflicts,
    blockingConflict: validGroups.length === 0 && badGroups.length > 0,
    badges: [
      { label: `有效组 ${validGroups.length}/${groups.length}`, tone: badGroups.length > 0 ? 'warning' : 'success' },
      ...(badGroups.length > 0 ? [{ label: `${badGroups.length} 组参数不匹配`, tone: 'danger' as const }] : [])
    ],
    table: {
      headers: ['组', '原行', '占位/实参', '状态'],
      rows: groups.map((g) => ({
        id: `g-${g.index}`,
        cells: [`#${g.index}`, `L${g.line}`, `${g.placeholderCount} / ${g.params.length}`, g.note],
        status: g.status === 'ok' ? 'ok' : 'danger',
        expandDetail: g.status === 'ok' ? g.stitched : `原 SQL：${g.sql}`
      })),
      kind: 'info'
    }
  }
}

// 22. ext.ddl-dict-table — comma-safe DECIMAL(12,2) + comment commas + composite PK ordering + unparsed "待核对"
function splitTopLevelCommas(body: string): string[] {
  const parts: string[] = []
  let cur = ''
  let paren = 0
  let quote: "'" | '"' | '`' | null = null
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (quote) {
      cur += ch
      if (ch === '\\' && i + 1 < body.length) cur += body[++i]
      else if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      cur += ch
    } else if (ch === '(') {
      paren++
      cur += ch
    } else if (ch === ')' && paren > 0) {
      paren--
      cur += ch
    } else if (ch === ',' && paren === 0) {
      if (cur.trim()) parts.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  if (cur.trim()) parts.push(cur.trim())
  return parts
}

function extractCreateTableBlocks(sql: string): Array<{ tableName: string; body: string }> {
  const out: Array<{ tableName: string; body: string }> = []
  const headerRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([\w.]+)[`"']?\s*\(/gi
  let m: RegExpExecArray | null
  while ((m = headerRe.exec(sql)) !== null) {
    const tableName = m[1]
    const openIdx = headerRe.lastIndex - 1
    let depth = 0
    let quote: "'" | '"' | '`' | null = null
    let closeIdx = -1
    for (let i = openIdx; i < sql.length; i++) {
      const ch = sql[i]
      if (quote) {
        if (ch === '\\' && i + 1 < sql.length) {
          i++
          continue
        }
        if (ch === quote) quote = null
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') quote = ch
      else if (ch === '(') depth++
      else if (ch === ')') {
        depth--
        if (depth === 0) {
          closeIdx = i
          break
        }
      }
    }
    if (closeIdx > openIdx) {
      out.push({ tableName, body: sql.slice(openIdx + 1, closeIdx) })
      headerRe.lastIndex = closeIdx + 1
    }
  }
  return out
}

export function runDdlDictTable(input: string): LocalExtExecutionResult {
  if (!input.trim()) return { ok: true, output: '' }
  const blocks = extractCreateTableBlocks(input)
  const sections: string[] = []
  const unparsed: string[] = []
  let tableCount = 0

  for (const { tableName, body } of blocks) {
    tableCount++
    const items = splitTopLevelCommas(body)
    const pkOrder = new Map<string, number>()
    const cols: Array<{ name: string; type: string; nullable: string; defVal: string; comment: string }> = []

    for (const rawItem of items) {
      const item = rawItem.trim()
      const pkM = /^(?:CONSTRAINT\s+[`"']?\w+[`"']?\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)/i.exec(item)
      if (pkM) {
        pkM[1]
          .split(',')
          .map((c) => c.trim().replace(/^[`"']|[`"']$/g, ''))
          .filter(Boolean)
          .forEach((col, idx) => pkOrder.set(col.toLowerCase(), idx + 1))
        continue
      }
      if (/^(?:CONSTRAINT|UNIQUE|KEY|INDEX|FULLTEXT|FOREIGN\s+KEY|CHECK)\b/i.test(item)) {
        continue
      }
      const colM = /^[`"']?([A-Za-z_][\w$]*)[`"']?\s+([A-Za-z0-9_]+(?:\s*\([^)]*\))?(?:\s+UNSIGNED)?)(.*)$/i.exec(item)
      if (!colM) {
        unparsed.push(`[${tableName}] ${item}`)
        continue
      }
      const name = colM[1]
      const type = colM[2].trim()
      const rest = colM[3] || ''
      if (/\bPRIMARY\s+KEY\b/i.test(rest) && !pkOrder.has(name.toLowerCase())) {
        pkOrder.set(name.toLowerCase(), pkOrder.size + 1)
      }
      const nullable = /\bNOT\s+NULL\b/i.test(rest) ? '否' : '是'
      const defM = /\bDEFAULT\s+((?:'(?:''|[^'])*')|(?:"[^"]*")|[^\s,]+)/i.exec(rest)
      const defVal = defM ? defM[1] : '—'
      const cmtM = /\bCOMMENT\s+'((?:''|\\'|[^'])*)'/i.exec(rest)
      const comment = cmtM ? cmtM[1].replace(/''|\\'/g, "'") : ''
      cols.push({ name, type, nullable, defVal, comment })
    }

    const mdLines = [
      `### 表：\`${tableName}\``,
      '',
      '| 字段名 | 类型 | 主键序 | 可空 | 默认值 | 注释 |',
      '| --- | --- | ---: | --- | --- | --- |',
      ...cols.map((c) => {
        const pkNum = pkOrder.get(c.name.toLowerCase())
        return `| \`${c.name}\` | \`${c.type}\` | ${pkNum ? `PK #${pkNum}` : '—'} | ${c.nullable} | ${c.defVal} | ${c.comment.replace(/\|/g, '\\|') || '—'} |`
      })
    ]
    sections.push(mdLines.join('\n'))
  }

  if (tableCount === 0) {
    return { ok: false, output: '', error: '未识别到 CREATE TABLE (...) 建表语句' }
  }

  return {
    ok: true,
    output: sections.join('\n\n'),
    language: 'markdown',
    conflicts: unparsed.map((u, idx) => ({ id: `unp-${idx}`, message: `待核对未归类片段：${u}` })),
    badges: [
      { label: `解析 ${tableCount} 张表`, tone: 'success' },
      ...(unparsed.length > 0 ? [{ label: `${unparsed.length} 处待核对片段`, tone: 'warning' as const }] : [])
    ]
  }
}

// 23. ext.query-json-bridge — order-preserving KV preview + round-trip query + JSON object view
export function runQueryJsonBridge(input: string): LocalExtExecutionResult {
  const trimmed = input.trim()
  if (!trimmed) return { ok: true, output: '' }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch (err) {
      return { ok: false, output: '', error: `JSON 语法错误：${err instanceof Error ? err.message : String(err)}` }
    }
    const pairs: Array<[string, string]> = []
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (Array.isArray(item) && item.length >= 2) pairs.push([String(item[0]), String(item[1] ?? '')])
      }
    } else if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (Array.isArray(v)) {
          for (const item of v) pairs.push([k, item == null ? '' : String(item)])
        } else {
          pairs.push([k, v == null ? '' : String(v)])
        }
      }
    }
    const query = pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
    return {
      ok: true,
      output: query,
      language: 'text',
      badges: [{ label: `JSON → Query (${pairs.length} 对)`, tone: 'accent' }]
    }
  }

  // Query string -> ordered pairs + round-trip + merged JSON object
  const qIndex = trimmed.indexOf('?')
  const hashIndex = trimmed.indexOf('#')
  const rawQuery = (qIndex >= 0 ? trimmed.slice(qIndex + 1, hashIndex >= 0 ? hashIndex : undefined) : trimmed.split('#')[0]).trim()
  const segments = rawQuery ? rawQuery.split('&') : []
  const pairs: Array<{ index: number; key: string; value: string }> = []
  for (const seg of segments) {
    if (!seg) continue
    const eq = seg.indexOf('=')
    const rawK = eq >= 0 ? seg.slice(0, eq) : seg
    const rawV = eq >= 0 ? seg.slice(eq + 1) : ''
    const safeDecode = (s: string) => {
      try {
        return decodeURIComponent(s.replace(/\+/g, ' '))
      } catch {
        return s
      }
    }
    pairs.push({ index: pairs.length + 1, key: safeDecode(rawK), value: safeDecode(rawV) })
  }

  const roundTripQuery = pairs.map((p) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`).join('&')
  const mergedObj: Record<string, string | string[]> = {}
  const duplicateKeys = new Set<string>()
  for (const p of pairs) {
    if (Object.prototype.hasOwnProperty.call(mergedObj, p.key)) {
      duplicateKeys.add(p.key)
      const prev = mergedObj[p.key]
      mergedObj[p.key] = Array.isArray(prev) ? [...prev, p.value] : [prev, p.value]
    } else {
      mergedObj[p.key] = p.value
    }
  }
  const mergedJson = JSON.stringify(mergedObj, null, 2)

  return {
    ok: true,
    output: mergedJson,
    language: 'json',
    defaultViewId: 'json',
    badges: [
      { label: `共 ${pairs.length} 对参数`, tone: 'accent' },
      ...(duplicateKeys.size > 0
        ? [{ label: `重复键 ${Array.from(duplicateKeys).join(', ')} 在纯 JSON 中已合并为数组`, tone: 'warning' as const }]
        : [])
    ],
    views: [
      { id: 'json', label: '纯 JSON 对象', output: mergedJson, language: 'json', copyLabel: '复制 JSON 对象' },
      { id: 'roundtrip', label: '保序回转参数串', output: roundTripQuery, language: 'text', copyLabel: '复制保序 Query' }
    ],
    table: {
      headers: ['序号', '键', '值'],
      rows: pairs.map((p) => ({
        id: String(p.index),
        cells: [String(p.index), p.key, p.value === '' ? '（空串）' : p.value],
        status: duplicateKeys.has(p.key) ? 'warning' : 'ok'
      })),
      kind: 'info'
    }
  }
}

// 24. ext.props-yaml-bridge — detects scalar vs subkey path conflicts (db.host + db.host.port) & blocks silent overwrite
function toYamlLines(obj: Record<string, unknown>, indent = 0): string[] {
  const pad = '  '.repeat(indent)
  const out: string[] = []
  for (const [k, v] of Object.entries(obj)) {
    const safeKey = /[:#\s.]/.test(k) ? JSON.stringify(k) : k
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out.push(`${pad}${safeKey}:`)
      out.push(...toYamlLines(v as Record<string, unknown>, indent + 1))
    } else {
      const valStr = typeof v === 'string' && (/^0\d+/.test(v) || v === '' || /[:#]/.test(v)) ? JSON.stringify(v) : String(v)
      out.push(`${pad}${safeKey}: ${valStr}`)
    }
  }
  return out
}

export function runPropsYamlBridge(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  const trimmed = input.trim()
  if (!trimmed) return { ok: true, output: '' }
  const lines = splitLines(input)

  // Detect Properties style (lines with key=value) vs YAML
  const propEntries: Array<{ line: number; key: string; value: string }> = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim()
    if (!l || l.startsWith('#')) continue
    const eq = l.indexOf('=')
    if (eq > 0) {
      propEntries.push({ line: i + 1, key: l.slice(0, eq).trim(), value: l.slice(eq + 1).trim() })
    }
  }

  if (propEntries.length === 0) {
    // Simple YAML -> Properties
    const stack: Array<{ indent: number; key: string }> = []
    const out: string[] = []
    for (const raw of lines) {
      if (!raw.trim() || raw.trim().startsWith('#')) continue
      const indent = raw.match(/^(\s*)/)?.[1].length ?? 0
      const m = /^([^:]+):\s*(.*)$/.exec(raw.trim())
      if (!m) continue
      const k = m[1].trim().replace(/^["']|["']$/g, '')
      const v = m[2].trim()
      while (stack.length > 0 && stack[stack.length - 1].indent >= indent) stack.pop()
      stack.push({ indent, key: k })
      if (v) {
        out.push(`${stack.map((s) => s.key).join('.')}=${v}`)
      }
    }
    return {
      ok: true,
      output: out.join('\n'),
      language: 'properties',
      badges: [{ label: `YAML → Properties (${out.length} 项)`, tone: 'accent' }]
    }
  }

  // Properties -> YAML with scalar vs subkey conflict detection
  const root: Record<string, unknown> = {}
  const scalarPaths = new Map<string, number>()
  const branchPaths = new Map<string, number>()
  const conflicts: NonNullable<LocalExtExecutionResult['conflicts']> = []

  for (const e of propEntries) {
    const segs = e.key.split('.').filter(Boolean)
    let prefix = ''
    for (let s = 0; s < segs.length - 1; s++) {
      prefix = prefix ? `${prefix}.${segs[s]}` : segs[s]
      if (scalarPaths.has(prefix)) {
        conflicts.push({
          id: `c-${prefix}-${e.line}`,
          line: e.line,
          message: `路径「${prefix}」冲突：第 ${scalarPaths.get(prefix)} 行是标量值，第 ${e.line} 行（${e.key}）又作为父节点展开`
        })
      }
      branchPaths.set(prefix, branchPaths.get(prefix) ?? e.line)
    }
    if (branchPaths.has(e.key)) {
      conflicts.push({
        id: `c-${e.key}-${e.line}`,
        line: e.line,
        message: `路径「${e.key}」冲突：第 ${branchPaths.get(e.key)} 行已有子键，第 ${e.line} 行又赋标量值`
      })
    }
    scalarPaths.set(e.key, e.line)
  }

  if (conflicts.length > 0 && !opts.propsLiteralOnConflict) {
    return {
      ok: true,
      output: '',
      language: 'yaml',
      conflicts,
      blockingConflict: true,
      badges: [{ label: `${conflicts.length} 处标量与子键路径冲突`, tone: 'danger' }],
      table: {
        headers: ['原行', '属性键', '值'],
        rows: propEntries.map((e) => ({
          id: `p-${e.line}`,
          cells: [`L${e.line}`, e.key, e.value],
          status: conflicts.some((c) => c.line === e.line || c.message.includes(e.key)) ? 'danger' : 'ok'
        })),
        kind: 'info'
      }
    }
  }

  if (opts.propsLiteralOnConflict && conflicts.length > 0) {
    const flatYaml = propEntries.map((e) => `${JSON.stringify(e.key)}: ${e.value}`).join('\n')
    return {
      ok: true,
      output: flatYaml,
      language: 'yaml',
      badges: [{ label: '已采用字面键保留冲突路径', tone: 'warning' }]
    }
  }

  for (const e of propEntries) {
    const segs = e.key.split('.').filter(Boolean)
    let cur = root
    for (let s = 0; s < segs.length - 1; s++) {
      const seg = segs[s]
      if (!cur[seg] || typeof cur[seg] !== 'object') cur[seg] = {}
      cur = cur[seg] as Record<string, unknown>
    }
    cur[segs[segs.length - 1]] = e.value
  }

  return {
    ok: true,
    output: toYamlLines(root).join('\n'),
    language: 'yaml',
    badges: [{ label: `Properties → YAML (${propEntries.length} 项)`, tone: 'success' }]
  }
}

// 25. ext.number-batch-stats — column selector for multi-number rows + valid/skipped row status (blank != 0)
export function runNumberBatchStats(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  if (!input.trim()) return { ok: true, output: '' }
  const lines = splitLines(input)
  const parsedRows = lines.map((raw, idx) => {
    const matches = raw.match(/-?\d+(?:,\d{3})*(?:\.\d+)?/g) ?? []
    const nums = matches.map((m) => Number(m.replace(/,/g, ''))).filter((n) => Number.isFinite(n))
    return { line: idx + 1, raw, nums }
  })

  const maxCols = parsedRows.reduce((acc, r) => Math.max(acc, r.nums.length), 0)
  const colIdx = opts.numberColumnIndex !== undefined ? opts.numberColumnIndex : -1 // -1 = last number on row

  const values: number[] = []
  let skippedCount = 0
  let multiWarnCount = 0
  const tableRows: LocalExtTableRow[] = []

  for (const r of parsedRows) {
    if (!r.raw.trim()) continue
    if (r.nums.length === 0) {
      skippedCount++
      tableRows.push({
        id: `L${r.line}`,
        cells: [`L${r.line}`, r.raw.trim(), '—', '跳过（无数值）'],
        status: 'muted'
      })
      continue
    }
    const chosen = colIdx < 0 ? r.nums[r.nums.length - 1] : r.nums[colIdx]
    if (chosen === undefined) {
      skippedCount++
      tableRows.push({
        id: `L${r.line}`,
        cells: [`L${r.line}`, r.raw.trim(), '—', `待确认（仅 ${r.nums.length} 列数值）`],
        status: 'warning'
      })
      continue
    }
    if (r.nums.length > 1) multiWarnCount++
    values.push(chosen)
    tableRows.push({
      id: `L${r.line}`,
      cells: [`L${r.line}`, r.raw.trim(), String(chosen), r.nums.length > 1 ? `有效（共 ${r.nums.length} 数，取第 ${colIdx < 0 ? r.nums.length : colIdx + 1} 个）` : '有效'],
      status: 'ok'
    })
  }

  const sum = values.reduce((a, b) => a + b, 0)
  const avg = values.length > 0 ? sum / values.length : 0
  const min = values.length > 0 ? Math.min(...values) : 0
  const max = values.length > 0 ? Math.max(...values) : 0
  const fmt = (n: number) => Number(n.toFixed(6)).toString()
  const scopeLabel = colIdx < 0 ? '每行最后一个数值' : `每行第 ${colIdx + 1} 个数值`

  const report = [
    `统计口径：${scopeLabel}`,
    `有效行：${values.length} · 跳过行：${skippedCount}`,
    `合计 (SUM)：${fmt(sum)}`,
    `均值 (AVG)：${fmt(avg)}`,
    `最小 / 最大：${fmt(min)} / ${fmt(max)}`
  ].join('\n')

  return {
    ok: true,
    output: report,
    language: 'text',
    availableNumberColumns: maxCols,
    badges: [
      { label: `合计 ${fmt(sum)}`, tone: 'success' },
      { label: `有效 ${values.length} 行 · 跳过 ${skippedCount} 行`, tone: 'neutral' },
      ...(multiWarnCount > 0 ? [{ label: `${multiWarnCount} 行含多个数值（可切列重算）`, tone: 'accent' as const }] : [])
    ],
    table: {
      headers: ['原行', '原文', '参与计算值', '状态'],
      rows: tableRows,
      kind: 'info'
    }
  }
}

// 26. ext.log-timestamp-human — field-name filter + UTC/Local toggle + replace ONLY selected fields
function formatEpochTimestamp(ms: number, useUtc: boolean): string {
  const d = new Date(ms)
  if (useUtc) {
    return d.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC')
  }
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function runLogTimestampHuman(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  if (!input.trim()) return { ok: true, output: '' }
  const useUtc = Boolean(opts.logTsUseUtc)
  // Match optional fieldName= (or "fieldName": ) preceding 10-digit (2001-2099) or 13-digit ms timestamp
  const tokenRe = /(?:(["']?[A-Za-z_][\w.-]*["']?)\s*[:=]\s*)?\b(\d{13}|\d{10})\b/g

  interface Hit {
    field: string
    rawDigits: string
    unit: 'ms' | 's'
    formatted: string
    selected: boolean
  }

  const detectedFieldsSet = new Set<string>()
  const allMatches: Array<{ field: string; rawDigits: string; unit: 'ms' | 's'; ms: number }> = []
  let m: RegExpExecArray | null
  while ((m = tokenRe.exec(input)) !== null) {
    const digits = m[2]
    const num = Number(digits)
    const isMs = digits.length === 13 && num >= 946684800000 && num <= 4102444800000
    const isSec = digits.length === 10 && num >= 946684800 && num <= 4102444800
    if (!isMs && !isSec) continue
    const field = m[1] ? m[1].replace(/^["']|["']$/g, '') : '（匿名数值）'
    detectedFieldsSet.add(field)
    allMatches.push({ field, rawDigits: digits, unit: isMs ? 'ms' : 's', ms: isMs ? num : num * 1000 })
  }

  const availableFields = Array.from(detectedFieldsSet)
  const selectedSet = new Set(opts.logTsSelectedFields ?? availableFields)
  const hits: Hit[] = []

  const output = input.replace(tokenRe, (full, rawField: string | undefined, digits: string) => {
    const num = Number(digits)
    const isMs = digits.length === 13 && num >= 946684800000 && num <= 4102444800000
    const isSec = digits.length === 10 && num >= 946684800 && num <= 4102444800
    if (!isMs && !isSec) return full
    const field = rawField ? rawField.replace(/^["']|["']$/g, '') : '（匿名数值）'
    const ms = isMs ? num : num * 1000
    const formatted = formatEpochTimestamp(ms, useUtc)
    const selected = selectedSet.has(field)
    hits.push({ field, rawDigits: digits, unit: isMs ? 'ms' : 's', formatted, selected })
    if (!selected) return full
    return `${full} [${formatted}]`
  })

  return {
    ok: true,
    output,
    language: 'text',
    availableFields,
    badges: [
      { label: useUtc ? 'UTC 时区' : '本机时区', tone: 'accent' },
      { label: `已勾选 ${hits.filter((h) => h.selected).length}/${hits.length} 处`, tone: 'success' }
    ],
    table: {
      headers: ['字段名', '原值', '判定单位', '转换结果'],
      rows: hits.map((h, idx) => ({
        id: `ts-${idx}`,
        cells: [h.field, h.rawDigits, h.unit === 'ms' ? '毫秒 (13位)' : '秒 (10位)', h.selected ? h.formatted : '已保留原值'],
        status: h.selected ? 'ok' : 'muted',
        checked: h.selected,
        metaKey: h.field
      })),
      kind: 'field-filter'
    }
  }
}

// 27. ext.stacktrace-cleaner — group outer + Caused by, collapse framework frames into expandable count row
const FRAMEWORK_FRAME_RE =
  /^\s*at\s+(?:java\.|javax\.|jakarta\.|sun\.|jdk\.|org\.springframework\.|org\.apache\.|org\.hibernate\.|org\.mybatis\.|com\.sun\.|io\.netty\.|reactor\.|net\.sf\.cglib\.|com\.fasterxml\.)/

export function runStacktraceCleaner(input: string, opts: LocalExtOptions): LocalExtExecutionResult {
  if (!input.trim()) return { ok: true, output: '' }
  const lines = splitLines(input)
  const expanded = new Set(opts.stackExpandedGroups ?? [])

  interface StackGroup {
    index: number
    headerLineNo: number
    header: string
    businessFrames: Array<{ lineNo: number; text: string }>
    omittedFrames: Array<{ lineNo: number; text: string }>
  }

  const groups: StackGroup[] = []
  let current: StackGroup | null = null

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const trimmed = raw.trim()
    if (!trimmed) continue
    const isFrame = /^\s*at\s+/.test(raw)
    const isMore = /^\s*\.\.\.\s+\d+\s+more/.test(raw)
    const isCausedBy = /^Caused by:/i.test(trimmed)

    if (!current || isCausedBy || (!isFrame && !isMore && current.businessFrames.length + current.omittedFrames.length > 0)) {
      current = {
        index: groups.length,
        headerLineNo: i + 1,
        header: trimmed,
        businessFrames: [],
        omittedFrames: []
      }
      groups.push(current)
      continue
    }

    if (isFrame) {
      if (FRAMEWORK_FRAME_RE.test(raw)) {
        current.omittedFrames.push({ lineNo: i + 1, text: trimmed })
      } else {
        current.businessFrames.push({ lineNo: i + 1, text: trimmed })
      }
    } else if (isMore) {
      current.omittedFrames.push({ lineNo: i + 1, text: trimmed })
    }
  }

  const summaryLines: string[] = []
  const tableRows: LocalExtTableRow[] = []

  for (const g of groups) {
    summaryLines.push(`[L${g.headerLineNo}] ${g.header}`)
    for (const bf of g.businessFrames) {
      summaryLines.push(`  [L${bf.lineNo}] ${bf.text}`)
    }
    if (g.omittedFrames.length > 0) {
      if (expanded.has(g.index)) {
        for (const ofr of g.omittedFrames) {
          summaryLines.push(`  [L${ofr.lineNo}] ${ofr.text}`)
        }
      } else {
        summaryLines.push(`  ... 已折叠 ${g.omittedFrames.length} 条框架/反射栈帧`)
      }
    }
    tableRows.push({
      id: `grp-${g.index}`,
      cells: [
        `#${g.index + 1} (L${g.headerLineNo})`,
        g.header.slice(0, 56),
        `业务帧 ${g.businessFrames.length} · 已省略 ${g.omittedFrames.length}`
      ],
      status: g.businessFrames.length > 0 ? 'ok' : 'warning',
      expandDetail:
        g.omittedFrames.length > 0
          ? `已折叠的框架栈帧：\n${g.omittedFrames.map((f) => `L${f.lineNo}: ${f.text}`).join('\n')}`
          : '无折叠栈帧'
    })
  }

  return {
    ok: true,
    output: summaryLines.join('\n'),
    language: 'text',
    badges: [
      { label: `共 ${groups.length} 层异常链`, tone: 'accent' },
      { label: `省略框架帧 ${groups.reduce((s, g) => s + g.omittedFrames.length, 0)} 条`, tone: 'neutral' }
    ],
    table: {
      headers: ['异常层', '异常类型与消息', '业务帧 / 折叠数'],
      rows: tableRows,
      kind: 'info'
    }
  }
}

// 28. ext.rmb-invoice-convert — bidirectional number <-> Chinese uppercase RMB, rejects >2 decimal places without silent rounding
const CN_DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖']
const CN_INT_RADICE = ['', '拾', '佰', '仟']
const CN_INT_UNITS = ['', '万', '亿', '兆']

function numberToRmbUpper(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const cleaned = raw.replace(/[,¥￥\s]/g, '')
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(cleaned)
  if (!m) return { ok: false, error: '金额格式无效' }
  const neg = Boolean(m[1])
  const intPart = m[2].replace(/^0+(?=\d)/, '')
  const decPart = m[3] ?? ''
  if (decPart.length > 2) {
    return { ok: false, error: `超过两位小数（${raw}），财务核对禁止静默舍入` }
  }
  if (intPart.length > 16) {
    return { ok: false, error: '超过最大支持位数（16 位整数）' }
  }
  const jiao = decPart.length >= 1 ? Number(decPart[0]) : 0
  const fen = decPart.length >= 2 ? Number(decPart[1]) : 0

  let cnInt = ''
  if (Number(intPart) === 0) {
    cnInt = jiao === 0 && fen === 0 ? '零元' : ''
  } else {
    let zeroCount = 0
    const len = intPart.length
    for (let i = 0; i < len; i++) {
      const d = Number(intPart[i])
      const p = len - i - 1
      const q = Math.floor(p / 4)
      const r = p % 4
      if (d === 0) {
        zeroCount++
      } else {
        if (zeroCount > 0) cnInt += '零'
        zeroCount = 0
        cnInt += CN_DIGITS[d] + CN_INT_RADICE[r]
      }
      if (r === 0 && zeroCount < 4) {
        cnInt += CN_INT_UNITS[q]
      }
    }
    cnInt += '元'
  }

  let cnDec = ''
  if (jiao === 0 && fen === 0) {
    cnDec = '整'
  } else {
    if (jiao > 0) cnDec += `${CN_DIGITS[jiao]}角`
    else if (cnInt) cnDec += '零'
    if (fen > 0) cnDec += `${CN_DIGITS[fen]}分`
  }

  return { ok: true, value: `${neg ? '负' : ''}${cnInt}${cnDec}` }
}

function rmbUpperToNumber(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  let s = raw.replace(/^人民币|\s+/g, '')
  let neg = false
  if (s.startsWith('负')) {
    neg = true
    s = s.slice(1)
  }
  s = s.replace(/[整正]$/, '')
  const digitMap: Record<string, number> = { 零: 0, 壹: 1, 贰: 2, 叁: 3, 肆: 4, 伍: 5, 陆: 6, 柒: 7, 捌: 8, 玖: 9 }
  const smallUnit: Record<string, number> = { 拾: 10, 佰: 100, 仟: 1000 }
  const bigUnit: Record<string, number> = { 万: 1e4, 亿: 1e8, 兆: 1e12 }

  const yuanIdx = s.search(/[元圆]/)
  const intStr = yuanIdx >= 0 ? s.slice(0, yuanIdx) : s.includes('角') || s.includes('分') ? '' : s
  const decStr = yuanIdx >= 0 ? s.slice(yuanIdx + 1) : s.includes('角') || s.includes('分') ? s : ''

  let total = 0
  let section = 0
  let num = 0
  for (const ch of intStr) {
    if (digitMap[ch] !== undefined) {
      num = digitMap[ch]
    } else if (smallUnit[ch] !== undefined) {
      section += (num === 0 ? 1 : num) * smallUnit[ch]
      num = 0
    } else if (bigUnit[ch] !== undefined) {
      section = (section + num) * bigUnit[ch]
      total += section
      section = 0
      num = 0
    } else {
      return { ok: false, error: `大写金额含无法识别字符「${ch}」` }
    }
  }
  total += section + num

  let cents = 0
  const jiaoM = /([零壹贰叁肆伍陆柒捌玖])角/.exec(decStr)
  const fenM = /([零壹贰叁肆伍陆柒捌玖])分/.exec(decStr)
  if (jiaoM) cents += digitMap[jiaoM[1]] * 10
  if (fenM) cents += digitMap[fenM[1]]
  const finalNum = total + cents / 100
  return { ok: true, value: `${neg ? '-' : ''}${finalNum.toFixed(2)}` }
}

export function runRmbInvoiceConvert(input: string): LocalExtExecutionResult {
  if (!input.trim()) return { ok: true, output: '' }
  const lines = splitLines(input)
  const rows: Array<{
    line: number
    raw: string
    direction: string
    upper: string
    numeric: string
    ok: boolean
    error?: string
  }> = []

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim()
    if (!raw) continue
    if (/[零壹贰叁肆伍陆柒捌玖拾佰仟万亿元圆角分整]/.test(raw)) {
      const res = rmbUpperToNumber(raw)
      if (res.ok) {
        rows.push({ line: i + 1, raw, direction: '大写 → 数字', upper: raw, numeric: res.value, ok: true })
      } else {
        rows.push({ line: i + 1, raw, direction: '大写 → 数字', upper: '', numeric: '', ok: false, error: res.error })
      }
    } else {
      const res = numberToRmbUpper(raw)
      if (res.ok) {
        const cleanNum = Number(raw.replace(/[,¥￥\s]/g, '')).toFixed(2)
        rows.push({ line: i + 1, raw, direction: '数字 → 大写', upper: res.value, numeric: cleanNum, ok: true })
      } else {
        rows.push({ line: i + 1, raw, direction: '数字 → 大写', upper: '', numeric: '', ok: false, error: res.error })
      }
    }
  }

  const invalid = rows.filter((r) => !r.ok)
  const valid = rows.filter((r) => r.ok)
  const upperCol = valid.map((r) => r.upper).join('\n')
  const numCol = valid.map((r) => r.numeric).join('\n')
  const mdTable = [
    '| 原值 | 方向 | 大写金额 | 数字金额 |',
    '| --- | --- | --- | ---: |',
    ...valid.map((r) => `| ${r.raw} | ${r.direction} | ${r.upper} | ${r.numeric} |`)
  ].join('\n')

  return {
    ok: true,
    output: invalid.length > 0 ? '' : upperCol,
    language: 'text',
    defaultViewId: 'upper',
    conflicts: invalid.map((r) => ({
      id: `rmb-${r.line}`,
      line: r.line,
      message: `第 ${r.line} 行「${r.raw}」：${r.error}`
    })),
    blockingConflict: invalid.length > 0,
    badges: [
      { label: `有效 ${valid.length}/${rows.length} 笔`, tone: invalid.length > 0 ? 'warning' : 'success' },
      ...(invalid.length > 0 ? [{ label: `${invalid.length} 笔待修正（禁止作为已核金额导出）`, tone: 'danger' as const }] : [])
    ],
    views: [
      { id: 'upper', label: '纯大写列', output: upperCol, language: 'text', copyLabel: '复制大写列' },
      { id: 'numeric', label: '纯数字列', output: numCol, language: 'text', copyLabel: '复制数字列' },
      { id: 'table', label: '核对表格 (MD)', output: mdTable, language: 'markdown', copyLabel: '复制核对表' }
    ],
    table: {
      headers: ['原行', '原值', '识别方向', '结果 / 提示'],
      rows: rows.map((r) => ({
        id: `r-${r.line}`,
        cells: [
          `L${r.line}`,
          r.raw,
          r.direction,
          r.ok ? (r.direction.startsWith('数字') ? r.upper : r.numeric) : `错误：${r.error}`
        ],
        status: r.ok ? 'ok' : 'danger'
      })),
      kind: 'info'
    }
  }
}

/**
 * Pure offline engines for 4 additional MarkVault productivity & developer plugins:
 *   1. JSON -> Code Model Generator (Java Lombok DTO, TypeScript, Go, MySQL DDL, Python, Markdown API doc table)
 *   2. Regex Lab (safe match highlighter, capture groups, replacement preview, 18+ dev presets)
 *   3. Network & URL Studio (URL query builder, IPv4 CIDR subnet calculator, HTTP status & dev port catalog)
 */

// ---------------------------------------------------------------------------
// 1. JSON -> Code Model & API Doc Generator
// ---------------------------------------------------------------------------

export type CodeGenTarget = 'java' | 'ts' | 'go' | 'mysql' | 'python' | 'markdown'

function toPascalCase(raw: string): string {
  const parts = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
  if (parts.length === 0) return 'Item'
  const joined = parts.map((p) => p[0].toUpperCase() + p.slice(1)).join('')
  return /^[0-9]/.test(joined) ? `N${joined}` : joined
}

function toCamelCase(raw: string): string {
  const p = toPascalCase(raw)
  return p[0].toLowerCase() + p.slice(1)
}

function toSnakeCase(raw: string): string {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase() || 'field'
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function mergeArrayObjects(arr: unknown[]): Record<string, unknown> {
  const merged: Record<string, unknown> = {}
  for (const item of arr) {
    if (!isPlainObject(item)) continue
    for (const [k, v] of Object.entries(item)) {
      if (!(k in merged) || merged[k] === null || merged[k] === undefined) {
        merged[k] = v
      }
    }
  }
  return merged
}

function inferPrimitiveKind(val: unknown): 'null' | 'boolean' | 'int' | 'decimal' | 'date' | 'datetime' | 'string' {
  if (val === null || val === undefined) return 'null'
  if (typeof val === 'boolean') return 'boolean'
  if (typeof val === 'number') {
    return Number.isInteger(val) ? 'int' : 'decimal'
  }
  if (typeof val === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return 'date'
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(val)) return 'datetime'
  }
  return 'string'
}

export function generateCodeFromJson(
  rawJson: string,
  target: CodeGenTarget,
  rootNameRaw = 'RootPayload'
): string {
  const parsed: unknown = JSON.parse(rawJson)
  const rootName = toPascalCase(rootNameRaw.trim() || 'RootPayload')
  const rootObj: Record<string, unknown> = isPlainObject(parsed)
    ? parsed
    : Array.isArray(parsed)
      ? mergeArrayObjects(parsed)
      : { value: parsed }

  if (target === 'markdown') {
    const rows: string[] = [
      '| 字段路径 | 类型 | 必填 | 示例值 | 说明 |',
      '| --- | --- | :---: | --- | --- |'
    ]
    const walk = (obj: Record<string, unknown>, prefix: string) => {
      for (const [key, val] of Object.entries(obj)) {
        const path = prefix ? `${prefix}.${key}` : key
        if (isPlainObject(val)) {
          rows.push(`| \`${path}\` | Object | 选填 | - | 嵌套对象 |`)
          walk(val, path)
        } else if (Array.isArray(val)) {
          const first = val.find((x) => x !== null && x !== undefined)
          if (isPlainObject(first)) {
            rows.push(`| \`${path}\` | List<Object> | 必填 | \`[${val.length}项]\` | 明细列表 |`)
            walk(mergeArrayObjects(val), `${path}[]`)
          } else {
            const prim = first !== undefined ? typeof first : 'any'
            rows.push(`| \`${path}\` | List<${prim}> | 选填 | \`${JSON.stringify(val.slice(0, 2)).replace(/\|/g, '\\|')}\` | 数组 |`)
          }
        } else {
          const k = inferPrimitiveKind(val)
          const typeLabel =
            k === 'int'
              ? 'Long'
              : k === 'decimal'
                ? 'Decimal'
                : k === 'boolean'
                  ? 'Boolean'
                  : k === 'date'
                    ? 'Date (yyyy-MM-dd)'
                    : k === 'datetime'
                      ? 'DateTime (yyyy-MM-dd HH:mm:ss)'
                      : 'String'
          const sample = val === null || val === undefined ? '' : String(val).slice(0, 48).replace(/\|/g, '\\|')
          rows.push(`| \`${path}\` | ${typeLabel} | 选填 | \`${sample}\` |  |`)
        }
      }
    }
    walk(rootObj, '')
    return rows.join('\n')
  }

  if (target === 'mysql') {
    const escSqlComment = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "''")
    const tableName = toSnakeCase(rootName)
    const cols: string[] = ["  `id` BIGINT NOT NULL AUTO_INCREMENT COMMENT '主键ID'"]
    const usedCols = new Set<string>(['id'])
    const uniqueCol = (rawKey: string) => {
      const base = toSnakeCase(rawKey)
      if (!usedCols.has(base)) {
        usedCols.add(base)
        return base
      }
      let n = 2
      while (usedCols.has(`${base}_${n}`)) n++
      const next = `${base}_${n}`
      usedCols.add(next)
      return next
    }
    for (const [key, val] of Object.entries(rootObj)) {
      if (toSnakeCase(key) === 'id' && key.toLowerCase() === 'id') continue
      const col = uniqueCol(key)
      const safeComment = escSqlComment(key)
      if (isPlainObject(val) || Array.isArray(val)) {
        cols.push(`  \`${col}\` JSON NULL COMMENT '${safeComment}'`)
      } else {
        const k = inferPrimitiveKind(val)
        const sqlType =
          k === 'boolean'
            ? 'TINYINT(1) DEFAULT 0'
            : k === 'int'
              ? 'BIGINT DEFAULT NULL'
              : k === 'decimal'
                ? 'DECIMAL(18, 4) DEFAULT NULL'
                : k === 'date'
                  ? 'DATE DEFAULT NULL'
                  : k === 'datetime'
                    ? 'DATETIME DEFAULT NULL'
                    : `VARCHAR(${Math.max(64, Math.min(512, String(val ?? '').length * 2))}) DEFAULT NULL`
        cols.push(`  \`${col}\` ${sqlType} COMMENT '${safeComment}'`)
      }
    }
    cols.push("  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间'")
    cols.push('  PRIMARY KEY (`id`)')
    return `CREATE TABLE \`${tableName}\` (\n${cols.join(',\n')}\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='${escSqlComment(rootName)}';`
  }

  // Collect object schemas in topological order for Java / TS / Go / Python
  const schemas: Array<{ name: string; obj: Record<string, unknown> }> = []
  const usedNames = new Set<string>()
  const uniqueName = (hint: string): string => {
    const base = toPascalCase(hint)
    if (!usedNames.has(base)) {
      usedNames.add(base)
      return base
    }
    let idx = 2
    while (usedNames.has(`${base}${idx}`)) idx++
    const next = `${base}${idx}`
    usedNames.add(next)
    return next
  }

  const registerSchema = (name: string, obj: Record<string, unknown>): string => {
    const finalName = uniqueName(name)
    schemas.push({ name: finalName, obj })
    return finalName
  }

  const childTypeMap = new Map<Record<string, unknown>, Map<string, string>>()
  const collect = (name: string, obj: Record<string, unknown>) => {
    const selfName = registerSchema(name, obj)
    const fieldTypes = new Map<string, string>()
    childTypeMap.set(obj, fieldTypes)
    for (const [k, v] of Object.entries(obj)) {
      if (isPlainObject(v)) {
        const childName = collect(k, v)
        fieldTypes.set(k, childName)
      } else if (Array.isArray(v)) {
        const firstObj = v.find((item) => isPlainObject(item))
        if (firstObj) {
          const merged = mergeArrayObjects(v)
          const itemHint = k.endsWith('s') && k.length > 2 ? k.slice(0, -1) : `${k}Item`
          const childName = collect(itemHint, merged)
          fieldTypes.set(k, `ARRAY:${childName}`)
        }
      }
    }
    return selfName
  }
  collect(rootName, rootObj)

  const JAVA_KEYWORDS = new Set([
    'abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const',
    'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final', 'finally', 'float',
    'for', 'goto', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long', 'native',
    'new', 'null', 'package', 'private', 'protected', 'public', 'return', 'short', 'static',
    'strictfp', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient', 'true',
    'false', 'try', 'void', 'volatile', 'while'
  ])
  const PYTHON_KEYWORDS = new Set([
    'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue',
    'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import',
    'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while',
    'with', 'yield'
  ])
  const claimUniqueField = (candidate: string, used: Set<string>): string => {
    if (!used.has(candidate)) {
      used.add(candidate)
      return candidate
    }
    let idx = 2
    while (used.has(`${candidate}${idx}`)) {
      idx++
    }
    const next = `${candidate}${idx}`
    used.add(next)
    return next
  }

  if (target === 'java') {
    const lines: string[] = [
      'import com.fasterxml.jackson.annotation.JsonProperty;',
      'import java.math.BigDecimal;',
      'import java.util.List;',
      'import lombok.Data;',
      ''
    ]
    const emitJavaClass = (name: string, obj: Record<string, unknown>, isInner: boolean) => {
      const pad = isInner ? '  ' : ''
      const fMap = childTypeMap.get(obj)
      const usedFields = new Set<string>()
      lines.push(`${pad}@Data`)
      lines.push(`${pad}${isInner ? 'public static class' : 'public class'} ${name} {`)
      for (const [key, val] of Object.entries(obj)) {
        const rawCamel = toCamelCase(key)
        const safeBase = JAVA_KEYWORDS.has(rawCamel) ? `${rawCamel}Val` : rawCamel
        const fieldName = claimUniqueField(safeBase, usedFields)
        const child = fMap?.get(key)
        let jType = 'String'
        if (child?.startsWith('ARRAY:')) {
          jType = `List<${child.slice(6)}>`
        } else if (child) {
          jType = child
        } else if (Array.isArray(val)) {
          const first = val.find((x) => x !== null && x !== undefined)
          const pk = inferPrimitiveKind(first)
          jType = pk === 'int' ? 'List<Long>' : pk === 'decimal' ? 'List<BigDecimal>' : pk === 'boolean' ? 'List<Boolean>' : 'List<String>'
        } else {
          const pk = inferPrimitiveKind(val)
          jType = pk === 'int' ? 'Long' : pk === 'decimal' ? 'BigDecimal' : pk === 'boolean' ? 'Boolean' : 'String'
        }
        if (fieldName !== key) {
          lines.push(`${pad}  @JsonProperty(${JSON.stringify(key)})`)
        }
        lines.push(`${pad}  private ${jType} ${fieldName};`)
      }
      if (!isInner && schemas.length > 1) {
        lines.push('')
        for (let i = 1; i < schemas.length; i++) {
          emitJavaClass(schemas[i].name, schemas[i].obj, true)
          if (i < schemas.length - 1) {
            lines.push('')
          }
        }
      }
      lines.push(`${pad}}`)
    }
    if (schemas.length > 0) {
      emitJavaClass(schemas[0].name, schemas[0].obj, false)
    }
    return lines.join('\n').trim()
  }

  if (target === 'ts') {
    const blocks: string[] = []
    for (const { name, obj } of schemas) {
      const fMap = childTypeMap.get(obj)
      const fields = Object.entries(obj).map(([key, val]) => {
        const child = fMap?.get(key)
        let tsType = 'string'
        if (child?.startsWith('ARRAY:')) {
          tsType = `${child.slice(6)}[]`
        } else if (child) {
          tsType = child
        } else if (Array.isArray(val)) {
          const first = val.find((x) => x !== null && x !== undefined)
          tsType = first === undefined ? 'unknown[]' : `${typeof first}[]`
        } else if (val === null || val === undefined) {
          tsType = 'string | null'
        } else if (typeof val === 'number') {
          tsType = 'number'
        } else if (typeof val === 'boolean') {
          tsType = 'boolean'
        }
        const safeKey = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key)
        return `  ${safeKey}: ${tsType}`
      })
      blocks.push(`export interface ${name} {\n${fields.join('\n')}\n}`)
    }
    return blocks.join('\n\n')
  }

  if (target === 'go') {
    const blocks: string[] = []
    for (const { name, obj } of schemas) {
      const fMap = childTypeMap.get(obj)
      const usedGoFields = new Set<string>()
      const fields = Object.entries(obj).map(([key, val]) => {
        const goName = claimUniqueField(toPascalCase(key), usedGoFields)
        const child = fMap?.get(key)
        let goType = 'string'
        if (child?.startsWith('ARRAY:')) {
          goType = `[]${child.slice(6)}`
        } else if (child) {
          goType = child
        } else if (Array.isArray(val)) {
          const first = val.find((x) => x !== null && x !== undefined)
          const pk = inferPrimitiveKind(first)
          goType = pk === 'int' ? '[]int64' : pk === 'decimal' ? '[]float64' : pk === 'boolean' ? '[]bool' : '[]string'
        } else {
          const pk = inferPrimitiveKind(val)
          goType = pk === 'int' ? 'int64' : pk === 'decimal' ? 'float64' : pk === 'boolean' ? 'bool' : 'string'
        }
        const safeTagKey = key.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/`/g, '')
        return `\t${goName} ${goType} \`json:"${safeTagKey}"\``
      })
      blocks.push(`type ${name} struct {\n${fields.join('\n')}\n}`)
    }
    return blocks.join('\n\n')
  }

  // Python dataclasses (emit children first; required fields before defaulted fields to avoid TypeError)
  const pyLines: string[] = ['from __future__ import annotations', 'from dataclasses import dataclass', 'from typing import List, Optional', '']
  for (const { name, obj } of [...schemas].reverse()) {
    const fMap = childTypeMap.get(obj)
    const usedPyFields = new Set<string>()
    pyLines.push('@dataclass')
    pyLines.push(`class ${name}:`)
    const entries = Object.entries(obj)
    if (entries.length === 0) {
      pyLines.push('    pass')
    } else {
      const requiredLines: string[] = []
      const optionalLines: string[] = []
      for (const [key, val] of entries) {
        const rawSnake = toSnakeCase(key)
        const nonDigit = /^[0-9]/.test(rawSnake) ? `f_${rawSnake}` : rawSnake
        const safeBase = PYTHON_KEYWORDS.has(nonDigit) ? `${nonDigit}_` : nonDigit
        const pyField = claimUniqueField(safeBase, usedPyFields)
        const child = fMap?.get(key)
        let pyType = 'str'
        let hasDefault = false
        if (child?.startsWith('ARRAY:')) {
          pyType = `List[${child.slice(6)}]`
        } else if (child) {
          pyType = child
        } else if (Array.isArray(val)) {
          const first = val.find((x) => x !== null && x !== undefined)
          const pk = inferPrimitiveKind(first)
          pyType = pk === 'int' ? 'List[int]' : pk === 'decimal' ? 'List[float]' : pk === 'boolean' ? 'List[bool]' : 'List[str]'
        } else {
          const pk = inferPrimitiveKind(val)
          if (pk === 'null') {
            pyType = 'Optional[str] = None'
            hasDefault = true
          } else {
            pyType = pk === 'int' ? 'int' : pk === 'decimal' ? 'float' : pk === 'boolean' ? 'bool' : 'str'
          }
        }
        const line = `    ${pyField}: ${pyType}`
        if (hasDefault) {
          optionalLines.push(line)
        } else {
          requiredLines.push(line)
        }
      }
      pyLines.push(...requiredLines, ...optionalLines)
    }
    pyLines.push('')
  }
  return pyLines.join('\n').trim()
}

// ---------------------------------------------------------------------------
// 2. Regex Lab Engine & Curated Presets
// ---------------------------------------------------------------------------

export interface RegexPreset {
  id: string
  name: string
  pattern: string
  flags: string
  sample: string
}

export const REGEX_PRESETS: readonly RegexPreset[] = [
  { id: 'cn-phone', name: '中国大陆手机号', pattern: '(?<!\\d)1[3-9]\\d{9}(?!\\d)', flags: 'g', sample: '客服 13800138000，备用 18612345678，无效 12345678901' },
  { id: 'email', name: '电子邮箱', pattern: '[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}', flags: 'g', sample: '开发 dev@markvault.app，运维 ops.team@corp-cn.com' },
  { id: 'url', name: 'HTTP/HTTPS 链接', pattern: 'https?:\\/\\/[^\\s"\'<>\\)\\]]+', flags: 'g', sample: '文档 https://markvault.app/docs?tab=api 和 http://localhost:8080/health' },
  { id: 'ipv4', name: 'IPv4 地址', pattern: '\\b(?:(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\b', flags: 'g', sample: '节点 192.168.1.25、10.0.0.1，越界 999.2.3.4 不匹配' },
  { id: 'date', name: '日期 (yyyy-MM-dd)', pattern: '(\\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])', flags: 'g', sample: '单据日期 2026-12-09，归还日期 2026-12-16，非法 2026-13-40' },
  { id: 'money', name: '金额/小数 (最多4位)', pattern: '\\b\\d+(?:\\.\\d{1,4})?\\b', flags: 'g', sample: '数量 4.0000，单价 80.50，总额 322' },
  { id: 'cn-id', name: '18位身份证号', pattern: '\\b[1-9]\\d{5}(?:19|20)\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])\\d{3}[\\dXx]\\b', flags: 'g', sample: '示例 11010519900307123X 与 440305199508152345' },
  { id: 'uscc', name: '统一社会信用代码', pattern: '\\b[0-9A-HJ-NPQRTUWXY]{2}\\d{6}[0-9A-HJ-NPQRTUWXY]{10}\\b', flags: 'g', sample: '企业信用代码 91440300MA5D9X1234' },
  { id: 'cjk', name: '中文字符段', pattern: '[\\u4e00-\\u9fa5]+', flags: 'g', sample: 'MarkVault 离线笔记工具 supports 2026 中文匹配' },
  { id: 'uuid', name: 'UUID v4', pattern: '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', flags: 'gi', sample: 'traceId=550e8400-e29b-41d4-a716-446655440000' },
  { id: 'semver', name: '语义化版本号', pattern: 'v?(\\d+)\\.(\\d+)\\.(\\d+)(?:-[0-9A-Za-z.-]+)?', flags: 'g', sample: '升级 v0.2.0 -> 1.4.2-beta.1' },
  { id: 'kv', name: '键值对 key=value', pattern: '([A-Za-z_][A-Za-z0-9_]*)=([^\\s&;,]+)', flags: 'g', sample: 'synBillNo=HEX202612090004 status=OK retryCount=2' }
]

export interface RegexMatchItem {
  index: number
  length: number
  value: string
  groups: string[]
}

export interface RegexEvalResult {
  valid: boolean
  error?: string
  matches: RegexMatchItem[]
  truncated: boolean
  replaced: string
}

export const REGEX_INPUT_LIMIT = 200_000

export function evaluateRegexLab(
  pattern: string,
  flags: string,
  text: string,
  replaceTemplate?: string
): RegexEvalResult {
  if (!pattern) {
    return { valid: true, matches: [], truncated: false, replaced: text }
  }
  if (text.length > REGEX_INPUT_LIMIT) {
    return {
      valid: false,
      error: `测试文本超过 ${REGEX_INPUT_LIMIT.toLocaleString()} 字符上限，请缩短后再匹配`,
      matches: [],
      truncated: false,
      replaced: ''
    }
  }
  let re: RegExp
  try {
    re = new RegExp(pattern, flags)
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : '正则表达式语法错误',
      matches: [],
      truncated: false,
      replaced: text
    }
  }

  const matches: RegexMatchItem[] = []
  let truncated = false
  const isGlobal = flags.includes('g')
  const iter = isGlobal ? re : new RegExp(pattern, `${flags}g`)
  let resultSize = 0
  for (const m of text.matchAll(iter)) {
    const groups = m.slice(1).map((value) => value ?? '')
    resultSize += m[0].length + groups.reduce((length, value) => length + value.length, 0)
    if (matches.length === 500 || resultSize > 2_000_000) {
      truncated = true
      break
    }
    matches.push({
      index: m.index,
      length: m[0].length,
      value: m[0],
      groups
    })
    if (!isGlobal) break
  }

  let replaced = text
  if (replaceTemplate !== undefined && replaceTemplate !== '') {
    try {
      replaced = text.replace(re, replaceTemplate)
      if (replaced.length > 2_000_000) {
        return {
          valid: false,
          error: '替换结果过大，请缩小文本或替换范围',
          matches,
          truncated,
          replaced: ''
        }
      }
    } catch (err) {
      return {
        valid: false,
        error: err instanceof Error ? err.message : '替换失败',
        matches,
        truncated,
        replaced: ''
      }
    }
  }

  return { valid: true, matches, truncated, replaced }
}

// ---------------------------------------------------------------------------
// 3. Network & URL Studio (URL Builder + IPv4 CIDR + HTTP Status / Dev Ports)
// ---------------------------------------------------------------------------

export interface ParsedUrlParts {
  protocol: string
  host: string
  pathname: string
  hash: string
  params: Array<{ key: string; value: string; enabled: boolean }>
}

export function parseUrlParts(raw: string): ParsedUrlParts | null {
  try {
    const u = new URL(raw.trim())
    const params: Array<{ key: string; value: string; enabled: boolean }> = []
    u.searchParams.forEach((value, key) => {
      params.push({ key, value, enabled: true })
    })
    return {
      protocol: u.protocol,
      host: u.host,
      pathname: u.pathname,
      hash: u.hash,
      params
    }
  } catch {
    return null
  }
}

export function buildUrlFromParts(parts: ParsedUrlParts): string {
  const rawProto = (parts.protocol || 'https:').trim()
  const protocol = rawProto.endsWith(':') ? rawProto : `${rawProto}:`
  const host = (parts.host || 'example.com').trim().replace(/^\/+|\/+$/g, '')
  const rawPath = (parts.pathname || '/').trim()
  const pathname = rawPath.startsWith('/') ? rawPath : `/${rawPath}`
  const base = `${protocol}//${host}${pathname}`
  try {
    const u = new URL(base)
    for (const p of parts.params) {
      if (p.enabled && p.key.trim()) {
        u.searchParams.append(p.key.trim(), p.value)
      }
    }
    if (parts.hash) u.hash = parts.hash.startsWith('#') ? parts.hash : `#${parts.hash}`
    return u.toString()
  } catch {
    return base
  }
}

export interface CidrResult {
  cidr: string
  networkAddress: string
  broadcastAddress: string
  subnetMask: string
  wildcardMask: string
  firstHost: string
  lastHost: string
  totalAddresses: number
  usableHosts: number
  ipClass: string
  isPrivate: boolean
  binaryMask: string
}

function intToIpv4(n: number): string {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')
}

export function calculateIpv4Cidr(raw: string): CidrResult | null {
  const m = /^\s*(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?\s*$/.exec(raw)
  if (!m) return null
  const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]
  if (octets.some((o) => o < 0 || o > 255)) return null
  const prefix = m[5] !== undefined ? Number(m[5]) : 24
  if (prefix < 0 || prefix > 32) return null

  const ipInt = (((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0)
  const maskInt = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0
  const wildcardInt = (~maskInt) >>> 0
  const networkInt = (ipInt & maskInt) >>> 0
  const broadcastInt = (networkInt | wildcardInt) >>> 0
  const totalAddresses = Math.pow(2, 32 - prefix)
  const usableHosts = prefix === 32 ? 1 : prefix === 31 ? 2 : Math.max(0, totalAddresses - 2)
  const firstHostInt = prefix >= 31 ? networkInt : (networkInt + 1) >>> 0
  const lastHostInt = prefix >= 31 ? broadcastInt : (broadcastInt - 1) >>> 0

  const first = octets[0]
  const ipClass =
    first < 128 ? 'A 类' : first < 192 ? 'B 类' : first < 224 ? 'C 类' : first < 240 ? 'D 类 (组播)' : 'E 类 (保留)'
  const isPrivate =
    first === 10 ||
    (first === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (first === 192 && octets[1] === 168) ||
    (first === 100 && octets[1] >= 64 && octets[1] <= 127) ||
    (first === 169 && octets[1] === 254) ||
    first === 127

  const binaryMask = [24, 16, 8, 0]
    .map((shift) => ((maskInt >>> shift) & 255).toString(2).padStart(8, '0'))
    .join('.')

  return {
    cidr: `${intToIpv4(networkInt)}/${prefix}`,
    networkAddress: intToIpv4(networkInt),
    broadcastAddress: intToIpv4(broadcastInt),
    subnetMask: intToIpv4(maskInt),
    wildcardMask: intToIpv4(wildcardInt),
    firstHost: intToIpv4(firstHostInt),
    lastHost: intToIpv4(lastHostInt),
    totalAddresses,
    usableHosts,
    ipClass,
    isPrivate,
    binaryMask
  }
}

export const HTTP_STATUS_CATALOG: ReadonlyArray<{ code: number; name: string; zh: string; tip: string }> = [
  { code: 200, name: 'OK', zh: '请求成功', tip: '标准成功响应' },
  { code: 201, name: 'Created', zh: '已创建', tip: 'POST 新建资源成功' },
  { code: 204, name: 'No Content', zh: '无返回体', tip: 'DELETE / PUT 成功且无正文' },
  { code: 301, name: 'Moved Permanently', zh: '永久重定向', tip: '浏览器会缓存跳转目标' },
  { code: 302, name: 'Found', zh: '临时重定向', tip: '常见于登录跳转或网关转发' },
  { code: 304, name: 'Not Modified', zh: '未修改 (缓存命中)', tip: 'ETag / If-Modified-Since 命中本地缓存' },
  { code: 400, name: 'Bad Request', zh: '请求参数错误', tip: '检查 JSON 格式、必填字段或数据类型' },
  { code: 401, name: 'Unauthorized', zh: '未认证', tip: '缺少或过期的 Token / Cookie / 签名' },
  { code: 403, name: 'Forbidden', zh: '无权限访问', tip: '已认证但角色权限不足、IP 白名单或 CORS 拒绝' },
  { code: 404, name: 'Not Found', zh: '资源不存在', tip: '检查路径前缀、路由版本或资源 ID' },
  { code: 405, name: 'Method Not Allowed', zh: '请求方法不支持', tip: '检查 GET/POST/PUT 是否与接口定义一致' },
  { code: 408, name: 'Request Timeout', zh: '请求超时', tip: '客户端发送过慢或网络中断' },
  { code: 409, name: 'Conflict', zh: '数据冲突', tip: '常见于单号重复、乐观锁版本冲突' },
  { code: 413, name: 'Payload Too Large', zh: '请求体过大', tip: '检查 Nginx client_max_body_size 或网关限制' },
  { code: 415, name: 'Unsupported Media Type', zh: 'Content-Type 不支持', tip: '确认是否为 application/json' },
  { code: 422, name: 'Unprocessable Entity', zh: '业务校验失败', tip: '语法正确但字段规则未通过校验' },
  { code: 429, name: 'Too Many Requests', zh: '触发限流', tip: '降低并发或按 Retry-After 退避重试' },
  { code: 500, name: 'Internal Server Error', zh: '服务端内部异常', tip: '排查后端空指针、SQL 异常或未捕获错误' },
  { code: 502, name: 'Bad Gateway', zh: '网关错误', tip: '上游应用挂掉、端口未监听或重启中' },
  { code: 503, name: 'Service Unavailable', zh: '服务不可用', tip: '过载熔断、线程池满或维护停机' },
  { code: 504, name: 'Gateway Timeout', zh: '网关超时', tip: '下游接口/慢 SQL 超过 Nginx/网关超时时间' }
]

export const COMMON_DEV_PORTS: ReadonlyArray<{ port: number; service: string; note: string }> = [
  { port: 22, service: 'SSH / SFTP', note: '远程终端与安全文件传输' },
  { port: 80, service: 'HTTP', note: '明文 Web 服务默认端口' },
  { port: 443, service: 'HTTPS', note: 'TLS 加密 Web 服务默认端口' },
  { port: 3000, service: 'Node / React / Grafana', note: '前端开发服务或 Grafana 监控' },
  { port: 3306, service: 'MySQL / MariaDB', note: '关系型数据库默认端口' },
  { port: 5432, service: 'PostgreSQL', note: 'PostgreSQL 默认端口' },
  { port: 5672, service: 'RabbitMQ (AMQP)', note: '消息队列通信端口（控制台 15672）' },
  { port: 6379, service: 'Redis', note: '缓存/键值数据库默认端口' },
  { port: 8080, service: 'Spring Boot / Tomcat', note: 'Java Web 服务常用端口' },
  { port: 8848, service: 'Nacos', note: '注册中心与配置中心默认端口' },
  { port: 9000, service: 'MinIO / PHP-FPM', note: '对象存储 API（控制台常用 9001）' },
  { port: 9092, service: 'Apache Kafka', note: 'Kafka Broker 默认监听端口' },
  { port: 9200, service: 'Elasticsearch', note: 'ES HTTP REST 接口（节点通信 9300）' },
  { port: 27017, service: 'MongoDB', note: '文档数据库默认端口' },
  { port: 2181, service: 'ZooKeeper', note: '分布式协调服务客户端端口' },
  { port: 20880, service: 'Apache Dubbo', note: 'Dubbo RPC 默认服务端口' }
]

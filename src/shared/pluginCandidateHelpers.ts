import { extractSuggestedNameFromPath, isLocalHtmlFileUrl } from './localHtmlUrl'

export type JsonSubtreeExtractResult =
  | {
      ok: true
      value: unknown
      normalizedPath: string
      valueType: string
      byteSize: number
      serialized: string
    }
  | {
      ok: false
      error: string
    }

export function describeJsonValueType(value: unknown): string {
  if (value === null) return 'Null'
  if (Array.isArray(value)) return `Array (${value.length} 项)`
  switch (typeof value) {
    case 'object':
      return `Object (${Object.keys(value as Record<string, unknown>).length} 字段)`
    case 'string':
      return `String (${value.length} 字符)`
    case 'number':
      return 'Number'
    case 'boolean':
      return 'Boolean'
    default:
      return typeof value
  }
}

export function formatByteSizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function extractJsonSubtree(root: unknown, pathStr: string): JsonSubtreeExtractResult {
  const trimmed = pathStr.trim()
  const clean = trimmed.replace(/^\$\.?/, '')
  let cur: unknown = root
  if (clean) {
    const segs = clean.split(/\.|\[|\]/).filter(Boolean)
    for (const rawSeg of segs) {
      const seg = rawSeg.replace(/^['"]|['"]$/g, '')
      if (cur == null || typeof cur !== 'object') {
        return { ok: false, error: `路径「${trimmed}」不存在（在「${seg}」处中断）` }
      }
      if (Array.isArray(cur)) {
        const idx = Number(seg)
        if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) {
          return { ok: false, error: `数组下标「${seg}」超出范围` }
        }
        cur = cur[idx]
      } else {
        const record = cur as Record<string, unknown>
        if (!Object.prototype.hasOwnProperty.call(record, seg)) {
          return { ok: false, error: `响应中不存在字段「${trimmed}」` }
        }
        cur = record[seg]
      }
    }
  }
  const serialized = JSON.stringify(cur, null, 2)
  const byteSize = new TextEncoder().encode(serialized).length
  return {
    ok: true,
    value: cur,
    normalizedPath: clean ? `$.${clean}` : '$',
    valueType: describeJsonValueType(cur),
    byteSize,
    serialized
  }
}

export function formatJsonNodeExampleMarkdown(params: {
  tabTitle: string
  jsonPath: string
  value: unknown
  indentStr?: string
}): { serialized: string; markdown: string } {
  const serialized = JSON.stringify(params.value, null, params.indentStr ?? '  ')
  const displayPath = params.jsonPath.trim() || '$'
  const tabLabel = params.tabTitle.trim() || 'JSON 草稿'
  const markdown = [
    `#### JSON 示例：\`${displayPath}\``,
    '',
    `> 来源标签：${tabLabel}`,
    '',
    '```json',
    serialized,
    '```'
  ].join('\n')
  return { serialized, markdown }
}

function normalizeUrlForHomepageCheck(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim())
    if (parsed.protocol === 'file:') {
      if (!isLocalHtmlFileUrl(parsed.href)) return null
      return `file://${parsed.pathname}${parsed.search}${parsed.hash}`
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/'
    return `${parsed.origin.toLowerCase()}${pathname}${parsed.search}${parsed.hash}`
  } catch {
    return null
  }
}

export function isSameAsHomepageUrl(currentUrl: string, homepageUrl: string): boolean {
  const cur = normalizeUrlForHomepageCheck(currentUrl)
  const home = normalizeUrlForHomepageCheck(homepageUrl)
  if (!cur || !home) return false
  return cur === home
}

export function formatWebDocLinkMarkdown(params: {
  title: string
  url: string
  version?: string
  isHomepageSource?: boolean
}): { ok: true; markdown: string; normalizedUrl: string } | { ok: false; error: string } {
  const rawUrl = params.url.trim()
  if (isLocalHtmlFileUrl(rawUrl)) {
    const normalizedUrl = new URL(rawUrl).toString()
    const fallbackTitle = extractSuggestedNameFromPath(normalizedUrl)
    const safeTitle = (params.title.trim() || fallbackTitle).replace(/\[/g, '\\[').replace(/\]/g, '\\]')
    return {
      ok: true,
      normalizedUrl,
      markdown: `[${safeTitle}](${normalizedUrl})`
    }
  }
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return { ok: false, error: '请输入有效的 http:// 或 https:// 链接' }
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    return { ok: false, error: '仅支持 http:// 或 https:// 链接' }
  }
  const normalizedUrl = parsed.toString()
  const safeTitle = (params.title.trim() || parsed.hostname).replace(/\[/g, '\\[').replace(/\]/g, '\\]')
  const version = params.version?.trim() || ''
  if (params.isHomepageSource) {
    const suffix = version ? `（版本：${version}）` : ''
    return {
      ok: true,
      normalizedUrl,
      markdown: `- 参考站点来源：[${safeTitle}](${normalizedUrl})${suffix}`
    }
  }
  const versionSuffix = version ? `（版本：${version}）` : ''
  return {
    ok: true,
    normalizedUrl,
    markdown: `[${safeTitle}](${normalizedUrl})${versionSuffix}`
  }
}

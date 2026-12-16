// 在线 Web 增强能力纯逻辑：缩放档位、地址栏 URL 规范化、子书签匹配、选中摘录与正文剪藏 Markdown 组装。

export const WEB_TOOL_ZOOM_PRESETS = [0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0] as const
export const WEB_TOOL_ZOOM_MIN = 0.5
export const WEB_TOOL_ZOOM_MAX = 2.0
export const WEB_TOOL_BOOKMARK_LIMIT = 20
export const WEB_TOOL_CLIP_MAX_CHARS = 80_000

export function clampWebToolZoom(factor: number): number {
  if (!Number.isFinite(factor)) return 1.0
  const clamped = Math.max(WEB_TOOL_ZOOM_MIN, Math.min(WEB_TOOL_ZOOM_MAX, factor))
  return Math.round(clamped * 100) / 100
}

export function stepWebToolZoom(current: number, direction: 'in' | 'out' | 'reset'): number {
  if (direction === 'reset') return 1.0
  const norm = clampWebToolZoom(current)
  if (direction === 'in') {
    for (const preset of WEB_TOOL_ZOOM_PRESETS) {
      if (preset > norm + 0.01) return preset
    }
    return WEB_TOOL_ZOOM_MAX
  }
  for (let i = WEB_TOOL_ZOOM_PRESETS.length - 1; i >= 0; i--) {
    if (WEB_TOOL_ZOOM_PRESETS[i] < norm - 0.01) return WEB_TOOL_ZOOM_PRESETS[i]
  }
  return WEB_TOOL_ZOOM_MIN
}

export function formatZoomPercent(factor: number): string {
  return `${Math.round(clampWebToolZoom(factor) * 100)}%`
}

function isLocalOrIpHost(raw: string): boolean {
  const host = raw.split('/')[0].toLowerCase()
  return (
    host === 'localhost' ||
    host.startsWith('localhost:') ||
    host === '127.0.0.1' ||
    host.startsWith('127.0.0.1:') ||
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}(?::\d+)?$/.test(host) ||
    /^192\.168\.\d{1,3}\.\d{1,3}(?::\d+)?$/.test(host) ||
    /^172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}(?::\d+)?$/.test(host)
  )
}

/**
 * Resolves user address-bar input into a safe http(s) URL.
 * Supports full URLs, relative paths against current page origin, and bare hostnames (e.g. devdocs.io/react).
 */
export function resolveWebToolAddressInput(
  rawInput: string,
  currentUrl?: string
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = String(rawInput ?? '').trim()
  if (!trimmed) {
    return { ok: false, error: '请输入要访问的网址' }
  }
  if (/[\r\n]/.test(trimmed)) {
    return { ok: false, error: '网址不能包含换行符' }
  }

  // Relative path against current http(s) page
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    if (!currentUrl) {
      return { ok: false, error: '当前页面无有效基础地址，请输入完整网址' }
    }
    try {
      const base = new URL(currentUrl)
      if (base.protocol !== 'http:' && base.protocol !== 'https:') {
        return { ok: false, error: '仅支持跳转到 http / https 网页地址' }
      }
      const resolved = new URL(trimmed, base.origin)
      return { ok: true, url: resolved.toString() }
    } catch {
      return { ok: false, error: '无法解析相对路径，请输入完整网址' }
    }
  }

  // Explicit scheme check: block javascript:, data:, file:, etc.
  // Distinguish `host:port` (e.g. `localhost:3000/api` or `erp.local:8080`) from URL schemes.
  const looksLikeHostPort = /^[a-zA-Z0-9.-]+:\d+(?:[/?#]|$)/.test(trimmed)
  const schemeMatch = looksLikeHostPort ? null : trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/)
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase()
    if (scheme !== 'http' && scheme !== 'https') {
      return { ok: false, error: `不支持的协议「${scheme}:」，仅允许 http / https 网址` }
    }
    try {
      const parsed = new URL(trimmed)
      if (!parsed.hostname) return { ok: false, error: '请输入有效的网址域名' }
      return { ok: true, url: parsed.toString() }
    } catch {
      return { ok: false, error: '网址格式不正确，请检查后重试' }
    }
  }

  if (/\s/.test(trimmed)) {
    return { ok: false, error: '网址不能包含空格' }
  }

  const candidate = trimmed.startsWith('//')
    ? `https:${trimmed}`
    : `${isLocalOrIpHost(trimmed) ? 'http://' : 'https://'}${trimmed}`
  try {
    const parsed = new URL(candidate)
    if (!parsed.hostname || (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost')) {
      return { ok: false, error: '请输入有效的网址（如 https://example.com）' }
    }
    return { ok: true, url: parsed.toString() }
  } catch {
    return { ok: false, error: '网址格式不正确，请检查后重试' }
  }
}

export function normalizeBookmarkTitle(rawTitle: string, url: string): string {
  const cleaned = String(rawTitle ?? '').replace(/\s+/g, ' ').trim()
  if (cleaned) return cleaned.slice(0, 48)
  try {
    const parsed = new URL(url)
    const segs = parsed.pathname.split('/').filter(Boolean)
    const tail = segs.length > 0 ? decodeURIComponent(segs[segs.length - 1]) : parsed.hostname
    return (tail || parsed.hostname).slice(0, 48)
  } catch {
    return url.slice(0, 48)
  }
}

export function normalizeBookmarkCompareKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return rawUrl.trim()
    const path = parsed.pathname.replace(/\/+$/, '') || '/'
    return `${parsed.origin.toLowerCase()}${path}${parsed.search}${parsed.hash}`
  } catch {
    return rawUrl.trim()
  }
}

export function isSameBookmarkUrl(a: string, b: string): boolean {
  if (!a || !b) return false
  return normalizeBookmarkCompareKey(a) === normalizeBookmarkCompareKey(b)
}

export function formatSelectionExcerptMarkdown(params: {
  text: string
  pageTitle: string
  pageUrl: string
}): string {
  const body = String(params.text ?? '').replace(/\r\n?/g, '\n').trim()
  if (!body) return ''
  const safeTitle = (params.pageTitle || params.pageUrl || '网页').replace(/[\[\]]/g, '').trim()
  const safeUrl = (params.pageUrl || '').trim()
  const quoted = body
    .split('\n')
    .map((line) => (line.trim() ? `> ${line}` : '>'))
    .join('\n')
  const source = safeUrl ? `> —— [${safeTitle}](${safeUrl})` : `> —— ${safeTitle}`
  return `${quoted}\n>\n${source}\n`
}

export function assembleClippedArticleMarkdown(params: {
  title: string
  url: string
  bodyMarkdown: string
  mode: 'selection' | 'article'
  now?: Date
}): { markdown: string; charCount: number; truncated: boolean } {
  const safeTitle = (params.title || params.url || '网页剪藏').replace(/[\[\]\r\n]/g, ' ').trim()
  const safeUrl = (params.url || '').trim()
  const date = params.now ?? new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`

  let cleanedBody = String(params.bodyMarkdown ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  let truncated = false
  if (cleanedBody.length > WEB_TOOL_CLIP_MAX_CHARS) {
    cleanedBody = `${cleanedBody.slice(0, WEB_TOOL_CLIP_MAX_CHARS).trim()}\n\n> *（页面正文较长，已自动截断至前 ${WEB_TOOL_CLIP_MAX_CHARS.toLocaleString()} 字）*`
    truncated = true
  }

  const label = params.mode === 'selection' ? '选中片段剪藏' : '网页正文剪藏'
  const sourceLine = safeUrl
    ? `> 来源：[${safeTitle}](${safeUrl}) · ${label}（${stamp}）`
    : `> 来源：${safeTitle} · ${label}（${stamp}）`

  const markdown = `${sourceLine}\n\n${cleanedBody}\n`
  return {
    markdown,
    charCount: cleanedBody.length,
    truncated
  }
}

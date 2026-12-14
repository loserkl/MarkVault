// 共享的本地 HTML 路径与 file:// 地址判定、展示格式化辅助函数（主进程与渲染进程共用，不依赖 Node）。

const LOCAL_HTML_EXT_RE = /\.html?$/i

export function isLocalHtmlExtension(filePathOrName: string): boolean {
  return LOCAL_HTML_EXT_RE.test(filePathOrName)
}

function isLocalHtmlPathname(pathname: string): boolean {
  try {
    return LOCAL_HTML_EXT_RE.test(decodeURIComponent(pathname))
  } catch {
    return LOCAL_HTML_EXT_RE.test(pathname)
  }
}

export function isHttpWebUrl(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false
  const parsed = URL.parse(raw.trim())
  return Boolean(
    parsed &&
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname &&
      !parsed.username &&
      !parsed.password
  )
}

export function isLocalHtmlFileUrl(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (!trimmed || /%00|\0/i.test(trimmed)) return false
  const parsed = URL.parse(trimmed)
  if (!parsed || parsed.protocol !== 'file:') return false
  if (parsed.username || parsed.password) return false
  const host = parsed.hostname.toLowerCase()
  if (host !== '' && host !== 'localhost') return false
  if (!parsed.pathname || parsed.pathname === '/') return false
  return isLocalHtmlPathname(parsed.pathname)
}

export function isSupportedWebToolUrl(
  raw?: string | null,
  options?: { allowLocalFile?: boolean }
): boolean {
  if (isHttpWebUrl(raw)) return true
  if (options?.allowLocalFile !== false && isLocalHtmlFileUrl(raw)) return true
  return false
}

/**
 * 将 file:///... 格式化为可读的本机文件路径，保留可选的 ?query 与 #hash。
 * 非 file: 链接原样返回。
 */
export function formatLocalHtmlDisplayPath(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  const parsed = URL.parse(trimmed)
  if (!parsed || parsed.protocol !== 'file:') return rawUrl
  let decodedPath = parsed.pathname
  try {
    decodedPath = decodeURIComponent(parsed.pathname)
  } catch {
    // Keep raw pathname when malformed percent-encoding is encountered
  }
  // Windows drive path: /C:/Users/... -> C:\Users\...
  if (/^\/[a-zA-Z]:\//.test(decodedPath)) {
    decodedPath = decodedPath.slice(1).replace(/\//g, '\\')
  }
  return `${decodedPath}${parsed.search}${parsed.hash}`
}

/**
 * 根据本地 HTML 文件路径推导默认插件名：
 * 若文件名为 index.html / index.htm，优先使用上级目录名；否则使用去后缀的文件名。
 */
export function extractSuggestedNameFromPath(filePath: string): string {
  let clean = filePath
  if (/^file:/i.test(clean.trim())) {
    const parsed = URL.parse(clean.trim())
    if (parsed) {
      try {
        clean = decodeURIComponent(parsed.pathname)
      } catch {
        clean = parsed.pathname
      }
    }
  }
  clean = clean.replace(/[\\/]+$/, '')
  const parts = clean.split(/[\\/]+/).filter(Boolean)
  const fileName = parts[parts.length - 1] || ''
  const stem = fileName.replace(LOCAL_HTML_EXT_RE, '').trim()
  if (stem.toLowerCase() === 'index' && parts.length >= 2) {
    const parent = parts[parts.length - 2].trim()
    if (parent && !/^[a-zA-Z]:$/.test(parent)) {
      return parent.slice(0, 48)
    }
  }
  return (stem || '本地 HTML 网页').slice(0, 48)
}

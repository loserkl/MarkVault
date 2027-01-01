// Pure helpers for lightweight multi-tab management inside standalone WebTool windows.

export const WEB_TOOL_MAX_TABS = 6

export interface WebToolTabSummary {
  id: string
  title: string
  url: string
  status: 'loading' | 'ready' | 'error'
  active: boolean
}

export function deriveWebToolTabLabel(
  title: string | undefined,
  url: string,
  fallbackName = '网页'
): string {
  const cleanedTitle = String(title ?? '').replace(/\s+/g, ' ').trim()
  if (cleanedTitle) {
    return cleanedTitle.length > 36 ? `${cleanedTitle.slice(0, 35)}…` : cleanedTitle
  }
  const trimmedUrl = String(url ?? '').trim()
  if (trimmedUrl) {
    try {
      const parsed = new URL(trimmedUrl)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        const segments = parsed.pathname.split('/').filter(Boolean)
        const label = segments.length > 0 ? `${parsed.hostname}/${decodeURIComponent(segments[segments.length - 1])}` : parsed.hostname
        return label.length > 36 ? `${label.slice(0, 35)}…` : label
      }
    } catch {
      // fall through to fallbackName
    }
  }
  const fb = String(fallbackName ?? '网页').trim() || '网页'
  return fb.length > 36 ? `${fb.slice(0, 35)}…` : fb
}

export function resolveNextActiveTabIdOnClose(
  tabs: readonly { id: string }[],
  closingId: string,
  activeId: string
): string | null {
  const idx = tabs.findIndex((t) => t.id === closingId)
  if (idx < 0) return activeId || (tabs[0]?.id ?? null)
  const remaining = tabs.filter((t) => t.id !== closingId)
  if (remaining.length === 0) return null
  if (closingId !== activeId) return activeId
  // Prefer the right neighbor; otherwise fall back to the left neighbor.
  return remaining[Math.min(idx, remaining.length - 1)]?.id ?? null
}

import path from 'path'
import crypto from 'crypto'
import fs from 'fs'

const windowsDeviceName = /^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i

/**
 * Normalize any OS path to POSIX forward-slash relative path for storage in SQLite & Markdown.
 * Ensures macOS and Windows share the exact same database and Markdown image links seamlessly.
 */
export function toPosixPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '')
}

/**
 * Resolve a relative path without following symlinks below the selected root.
 * Missing components are allowed so callers can create files.
 */
export function resolveInsideVault(vaultPath: string, relPosixPath: string): string {
  const segments = relPosixPath.replace(/\\/g, '/').split('/')
  if (segments.some((s) => !s || /[<>:"|?*\x00-\x1f]|[. ]$/.test(s) || windowsDeviceName.test(s))) {
    throw new Error(`Invalid relative path: ${relPosixPath}`)
  }
  let full = path.resolve(vaultPath)
  for (const [index, segment] of segments.entries()) {
    full = path.join(full, segment)
    const entry = fs.lstatSync(full, { throwIfNoEntry: false })
    if (entry && !entry.isDirectory() && (index !== segments.length - 1 || !entry.isFile())) {
      throw new Error(`Unsafe relative path: ${relPosixPath}`)
    }
  }
  return full
}

export function resolveVaultAssetPath(vaultPath: string, relPosixPath: string): string {
  if (!relPosixPath.startsWith('assets/')) throw new Error('附件必须位于 assets 目录内')
  const fullPath = resolveInsideVault(vaultPath, relPosixPath)
  const entry = fs.lstatSync(fullPath, { throwIfNoEntry: false })
  if (entry && (!entry.isFile() || entry.nlink > 1)) throw new Error('附件路径必须指向普通文件')
  return fullPath
}

/**
 * Sanitize a string so it is a safe filename on BOTH macOS and Windows.
 */
export function sanitizeFileName(name: string, fallback = 'untitled'): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/, '')
  // Guard Windows reserved device names
  if (!cleaned || windowsDeviceName.test(cleaned)) {
    return fallback
  }
  return cleaned
}

export function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

export function sha256String(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

export function mimeTypeFromExt(ext: string): string {
  const lower = ext.toLowerCase().replace(/^\./, '')
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    avif: 'image/avif',
    tiff: 'image/tiff',
    tif: 'image/tiff',
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    doc: 'application/msword'
  }
  return Object.hasOwn(map, lower) ? map[lower] : 'application/octet-stream'
}

export function extFromMimeType(mime: string): string {
  const lower = mime.toLowerCase().split(';')[0].trim()
  const map: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    'image/bmp': 'bmp',
    'image/x-icon': 'ico',
    'image/avif': 'avif',
    'image/tiff': 'tiff'
  }
  return Object.hasOwn(map, lower) ? map[lower] : 'bin'
}

/**
 * Extract Markdown plain-text summary (first ~180 chars) and word/character count (CJK + Latin aware).
 */
export function extractSummaryAndWordCount(md: string): { summary: string; wordCount: number } {
  const plain = md
    .replace(/^---[\s\S]*?---\n?/, '') // Strip frontmatter
    .replace(/```[\s\S]*?```/g, ' ') // Strip fenced code
    .replace(/`[^`]*`/g, ' ') // Strip inline code
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '') // Strip images
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // Keep link label
    .replace(/^#{1,6}\s+/gm, '') // Strip heading hashes
    .replace(/[*_~>|-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const summary = plain.slice(0, 180)
  // Count CJK characters individually + Latin/number words
  const cjkMatches = plain.match(/[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/g)
  const cjkCount = cjkMatches ? cjkMatches.length : 0
  const nonCjk = plain.replace(/[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/g, ' ').trim()
  const latinWords = nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0

  return { summary, wordCount: cjkCount + latinWords }
}

/**
 * Extract all vault-relative asset paths referenced in a Markdown string.
 * Supports both ![alt](assets/...) and <img src="assets/..."> (and URL-encoded variants).
 */
export function extractAssetRefsFromMarkdown(md: string): string[] {
  const refs = new Set<string>()
  const mdImgRegex = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
  let match: RegExpExecArray | null
  while ((match = mdImgRegex.exec(md)) !== null) {
    const raw = decodeSafe(match[1].replace(/^<|>$/g, ''))
    const normalized = normalizeVaultAssetRef(raw)
    if (normalized) refs.add(normalized)
  }

  const htmlImgRegex = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi
  while ((match = htmlImgRegex.exec(md)) !== null) {
    const raw = decodeSafe(match[1])
    const normalized = normalizeVaultAssetRef(raw)
    if (normalized) refs.add(normalized)
  }
  return Array.from(refs)
}

function decodeSafe(str: string): string {
  try {
    return decodeURIComponent(str)
  } catch {
    return str
  }
}

export function normalizeVaultAssetRef(raw: string): string | null {
  const cleaned = raw.replace(/^vault-asset:\/\/vault\//i, '').replace(/^\.\//, '')
  const posix = toPosixPath(cleaned)
  if (posix.startsWith('assets/')) {
    return posix
  }
  // Handle relative paths like ../assets/...
  const idx = posix.indexOf('assets/')
  if (idx > 0 && /^(\.\.\/)+$/.test(posix.slice(0, idx))) {
    return posix.slice(idx)
  }
  return null
}

/**
 * Extract image URLs/paths (both local and remote) from Markdown for import rewriting.
 */
export function findMarkdownImages(md: string): Array<{ fullMatch: string; alt: string; src: string; isHtml: boolean }> {
  const results: Array<{ fullMatch: string; alt: string; src: string; isHtml: boolean }> = []
  const mdRegex = /!\[([^\]]*)\]\((<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\)/g
  let m: RegExpExecArray | null
  while ((m = mdRegex.exec(md)) !== null) {
    results.push({
      fullMatch: m[0],
      alt: m[1],
      src: m[2].replace(/^<|>$/g, ''),
      isHtml: false
    })
  }
  const htmlRegex = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi
  while ((m = htmlRegex.exec(md)) !== null) {
    const altMatch = /alt=["']([^"']*)["']/i.exec(m[0])
    results.push({
      fullMatch: m[0],
      alt: altMatch ? altMatch[1] : '',
      src: m[1],
      isHtml: true
    })
  }
  return results
}

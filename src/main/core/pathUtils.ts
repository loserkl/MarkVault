import path from 'path'
import crypto from 'crypto'
import fs from 'fs'
import { stripTableLayoutComments } from '../../shared/tableLayout'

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
  const plain = stripTableLayoutComments(md)
    .replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '') // Strip frontmatter (LF & CRLF)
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

export function decodeSafe(str: string): string {
  try {
    return decodeURIComponent(str)
  } catch {
    return str
  }
}

export function normalizeVaultAssetRef(raw: string): string | null {
  const cleaned = raw.replace(/^vault-asset:\/\/vault\//i, '').replace(/^\.[\\/]/, '')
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

export interface MarkdownImageMatch {
  fullMatch: string
  alt: string
  src: string
  isHtml: boolean
  isWikiEmbed?: boolean
  isRefDef?: boolean
}

function stripMarkdownOutsideFences(md: string): string {
  const lines = md.split('\n')
  const out: string[] = []
  let fenceChar: string | null = null
  let fenceLen = 0
  for (const line of lines) {
    const m = /^\s*(`{3,}|~{3,})/.exec(line)
    if (m) {
      const ch = m[1][0]
      const len = m[1].length
      if (!fenceChar) {
        fenceChar = ch
        fenceLen = len
        out.push('')
        continue
      } else if (fenceChar === ch && len >= fenceLen && /^\s*(`{3,}|~{3,})\s*$/.test(line)) {
        fenceChar = null
        fenceLen = 0
        out.push('')
        continue
      }
    }
    out.push(fenceChar ? '' : line)
  }
  return out.join('\n')
}

function isImagePathLike(rawPath: string): boolean {
  const cleaned = rawPath.split(/[?#]/, 1)[0].trim()
  if (!cleaned) return false
  return mimeTypeFromExt(path.extname(cleaned)).startsWith('image/')
}

function parseInlineImageTarget(rawInner: string): string {
  const trimmed = rawInner.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('<')) {
    const close = trimmed.indexOf('>')
    if (close > 1) return trimmed.slice(1, close).trim()
  }
  // Strip optional trailing "title" or 'title'
  const withoutTitle = trimmed.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '').trim()
  return withoutTitle
}

/**
 * Extract image URLs/paths (local, remote, data URI, Obsidian `![[...]]`, and reference defs)
 * from Markdown for import rewriting, safely skipping fenced code blocks.
 */
export function findMarkdownImages(md: string): MarkdownImageMatch[] {
  const results: MarkdownImageMatch[] = []
  const scanText = stripMarkdownOutsideFences(md)

  // 1. Standard Markdown inline images: ![alt](url "title") — supports spaces & balanced () in filenames
  let i = 0
  while (i < scanText.length) {
    const bangIdx = scanText.indexOf('![', i)
    if (bangIdx === -1) break
    // Skip Obsidian ![[...]] here (handled below)
    if (scanText[bangIdx + 2] === '[') {
      i = bangIdx + 3
      continue
    }
    const closeBracket = scanText.indexOf(']', bangIdx + 2)
    if (closeBracket === -1 || scanText[closeBracket + 1] !== '(') {
      i = bangIdx + 2
      continue
    }
    const alt = scanText.slice(bangIdx + 2, closeBracket)
    if (alt.includes('\n') || alt.includes('\r')) {
      i = bangIdx + 2
      continue
    }
    let pos = closeBracket + 2
    let depth = 1
    let inAngle = false
    let quote: string | null = null
    while (pos < scanText.length && depth > 0) {
      const ch = scanText[pos]
      if (ch === '\n' || ch === '\r') {
        break
      }
      if (quote) {
        if (ch === '\\') {
          pos += 2
          continue
        }
        if (ch === quote) quote = null
      } else if (inAngle) {
        if (ch === '>') inAngle = false
      } else {
        if (ch === '<' && pos === closeBracket + 2) inAngle = true
        else if (ch === '"' || ch === "'") quote = ch
        else if (ch === '(') depth++
        else if (ch === ')') depth--
      }
      if (depth > 0) pos++
    }
    if (depth === 0) {
      const fullMatch = scanText.slice(bangIdx, pos + 1)
      const rawInner = scanText.slice(closeBracket + 2, pos)
      const src = parseInlineImageTarget(rawInner)
      if (src) {
        results.push({ fullMatch, alt, src, isHtml: false })
      }
      i = pos + 1
    } else {
      i = bangIdx + 2
    }
  }

  // 2. Obsidian wiki-embed images: ![[pic.png]], ![[dir/pic.png|500]], ![[pic.png|说明]]
  const wikiImgRegex = /!\[\[([^\]|\n]+?)(?:\|([^\]\n]*))?\]\]/g
  let m: RegExpExecArray | null
  while ((m = wikiImgRegex.exec(scanText)) !== null) {
    const target = m[1].trim()
    if (!isImagePathLike(target)) continue
    const rawAlias = (m[2] || '').trim()
    // Obsidian size hints like |500 or |500x300 should not become literal alt text
    const alt = /^\d+(?:x\d+)?$/i.test(rawAlias) ? '' : rawAlias
    results.push({
      fullMatch: m[0],
      alt,
      src: target,
      isHtml: false,
      isWikiEmbed: true
    })
  }

  // 3. HTML <img src="..."> tags
  const htmlRegex = /<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi
  while ((m = htmlRegex.exec(scanText)) !== null) {
    const altMatch = /\balt=["']([^"']*)["']/i.exec(m[0])
    results.push({
      fullMatch: m[0],
      alt: altMatch ? altMatch[1] : '',
      src: m[1],
      isHtml: true
    })
  }

  // 4. Markdown reference-style image definitions: [id]: ./images/logo.png "title" (supports Windows CRLF)
  const refDefRegex = /^[ \t]{0,3}\[([^\]]+)\]:[ \t]*(<[^>]+>|\S+)(?:[ \t]+(?:"[^"]*"|'[^']*'))?[ \t]*\r?$/gm
  while ((m = refDefRegex.exec(scanText)) !== null) {
    const rawTarget = m[2].replace(/^<|>$/g, '').trim()
    if (rawTarget.startsWith('data:image/') || isImagePathLike(rawTarget)) {
      results.push({
        fullMatch: m[0],
        alt: '',
        src: rawTarget,
        isHtml: false,
        isRefDef: true
      })
    }
  }

  return results
}

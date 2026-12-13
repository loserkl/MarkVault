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
 * Supports Markdown inline images (including spaces/parens/titles/escaped alt),
 * HTML <img src="...">, reference definitions, Obsidian embeds, and URL-encoded variants.
 */
export function extractAssetRefsFromMarkdown(md: string): string[] {
  const refs = new Set<string>()
  for (const match of findMarkdownImages(md)) {
    const normalized = normalizeVaultAssetRef(match.src)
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
  const stripped = raw.split(/[?#]/, 1)[0].trim().replace(/^<|>$/g, '').trim()
  if (!stripped) return null
  const decoded = decodeSafe(stripped)
  const cleaned = decoded
    .replace(/^vault-asset:\/\/vault\//i, '')
    .replace(/%5c/gi, '/')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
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
  start: number
  end: number
  alt: string
  src: string
  titlePart?: string
  isHtml: boolean
  isWikiEmbed?: boolean
  isRefDef?: boolean
}

/**
 * Mask lines inside fenced code blocks with spaces while preserving exact character offsets.
 */
function maskFencedCodeBlocks(md: string): string {
  const lines = md.split('\n')
  const out: string[] = []
  let fenceChar: string | null = null
  let fenceLen = 0
  for (const line of lines) {
    const lineNoCr = line.endsWith('\r') ? line.slice(0, -1) : line
    const cr = line.endsWith('\r') ? '\r' : ''
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(lineNoCr)
    if (m) {
      const ch = m[1][0]
      const len = m[1].length
      const rest = m[2]
      if (!fenceChar && !(ch === '`' && rest.includes('`'))) {
        fenceChar = ch
        fenceLen = len
        out.push(' '.repeat(lineNoCr.length) + cr)
        continue
      } else if (fenceChar === ch && len >= fenceLen && /^\s*$/.test(rest)) {
        fenceChar = null
        fenceLen = 0
        out.push(' '.repeat(lineNoCr.length) + cr)
        continue
      }
    }
    out.push(fenceChar ? ' '.repeat(lineNoCr.length) + cr : line)
  }
  return out.join('\n')
}

function isImagePathLike(rawPath: string): boolean {
  const cleaned = rawPath.split(/[?#]/, 1)[0].trim()
  if (!cleaned) return false
  return mimeTypeFromExt(path.extname(cleaned)).startsWith('image/')
}

function parseInlineImageTarget(rawInner: string): { src: string; titlePart: string } {
  const trimmed = rawInner.trim()
  if (!trimmed) return { src: '', titlePart: '' }
  if (trimmed.startsWith('<')) {
    const close = trimmed.indexOf('>')
    if (close > 1) {
      return {
        src: trimmed.slice(1, close).trim(),
        titlePart: trimmed.slice(close + 1).trim()
      }
    }
  }
  // Extract optional trailing "title" or 'title'
  const titleMatch = /(\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'))\s*$/.exec(trimmed)
  if (titleMatch) {
    return {
      src: trimmed.slice(0, titleMatch.index).trim(),
      titlePart: titleMatch[1].trim()
    }
  }
  return { src: trimmed, titlePart: '' }
}

function formatMarkdownTarget(target: string): string {
  if (/[\s()]/.test(target) && !/^data:/i.test(target)) {
    return `<${target}>`
  }
  return target
}

export function replaceHtmlImgSrc(imgTag: string, nextSrc: string): string {
  const escapedAttr = nextSrc.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  return imgTag.replace(
    /(\bsrc\s*=\s*)(?:"[^"]*"|'[^']*')/i,
    (_m, prefix: string) => `${prefix}"${escapedAttr}"`
  )
}

export function formatMarkdownImageReplacement(
  img: MarkdownImageMatch,
  nextSrc: string
): string {
  if (img.isHtml) {
    return replaceHtmlImgSrc(img.fullMatch, nextSrc)
  }
  if (img.isRefDef) {
    const targetFormatted = formatMarkdownTarget(nextSrc)
    return img.fullMatch.replace(
      /^([ \t]{0,3}\[[^\]]+\]:[ \t]*)(?:<[^>]+>|\S+)/,
      (_m, prefix: string) => `${prefix}${targetFormatted}`
    )
  }
  const targetFormatted = formatMarkdownTarget(nextSrc)
  const titleSuffix = img.titlePart ? ` ${img.titlePart}` : ''
  return `![${img.alt}](${targetFormatted}${titleSuffix})`
}

/**
 * Extract image URLs/paths (local, remote, data URI, Obsidian `![[...]]`, and reference defs)
 * from Markdown with exact offsets, safely skipping fenced code blocks.
 */
export function findMarkdownImages(md: string): MarkdownImageMatch[] {
  const results: MarkdownImageMatch[] = []
  const scanText = maskFencedCodeBlocks(md)

  // 1. Standard Markdown inline images: ![alt](url "title") — supports escaped \], spaces & balanced ()
  let i = 0
  while (i < scanText.length) {
    const bangIdx = scanText.indexOf('![', i)
    if (bangIdx === -1) break
    // Skip Obsidian ![[...]] here (handled below)
    if (scanText[bangIdx + 2] === '[') {
      i = bangIdx + 3
      continue
    }
    let closeBracket = -1
    for (let j = bangIdx + 2; j < scanText.length; j++) {
      const ch = scanText[j]
      if (ch === '\n' || ch === '\r') break
      if (ch === '\\') {
        j++
        continue
      }
      if (ch === ']') {
        closeBracket = j
        break
      }
    }
    if (closeBracket === -1 || scanText[closeBracket + 1] !== '(') {
      i = bangIdx + 2
      continue
    }
    const alt = scanText.slice(bangIdx + 2, closeBracket)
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
      const end = pos + 1
      const fullMatch = scanText.slice(bangIdx, end)
      const rawInner = scanText.slice(closeBracket + 2, pos)
      const { src, titlePart } = parseInlineImageTarget(rawInner)
      if (src) {
        results.push({ fullMatch, start: bangIdx, end, alt, src, titlePart, isHtml: false })
      }
      i = end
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
      start: m.index,
      end: m.index + m[0].length,
      alt,
      src: target,
      isHtml: false,
      isWikiEmbed: true
    })
  }

  // 3. HTML <img src="..."> tags (supports multi-line tags & '>' inside quoted attributes)
  const htmlRegex = /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi
  while ((m = htmlRegex.exec(scanText)) !== null) {
    const srcMatch = /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(m[0])
    if (!srcMatch) continue
    const src = srcMatch[1] ?? srcMatch[2] ?? ''
    if (!src) continue
    const altMatch = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[0])
    results.push({
      fullMatch: m[0],
      start: m.index,
      end: m.index + m[0].length,
      alt: altMatch ? (altMatch[1] ?? altMatch[2] ?? '') : '',
      src,
      isHtml: true
    })
  }

  // 4. Markdown reference-style image definitions: [id]: ./images/logo.png "title" (supports Windows CRLF)
  const refDefRegex = /^[ \t]{0,3}\[([^\]]+)\]:[ \t]*(<[^>]+>|\S+)([ \t]+(?:"[^"]*"|'[^']*'))?[ \t]*\r?$/gm
  while ((m = refDefRegex.exec(scanText)) !== null) {
    const rawTarget = m[2].replace(/^<|>$/g, '').trim()
    if (rawTarget.startsWith('data:image/') || isImagePathLike(rawTarget)) {
      results.push({
        fullMatch: m[0],
        start: m.index,
        end: m.index + m[0].length,
        alt: '',
        src: rawTarget,
        titlePart: m[3]?.trim() || '',
        isHtml: false,
        isRefDef: true
      })
    }
  }

  results.sort((a, b) => a.start - b.start)
  return results
}

/**
 * Rewrite image references outside fenced code blocks in a single non-overlapping pass,
 * preserving alt text, titles, HTML attributes, and reference labels.
 */
export function rewriteMarkdownImages(
  md: string,
  replacer: (img: MarkdownImageMatch) => string | null
): string {
  const matches = findMarkdownImages(md)
  if (matches.length === 0) return md

  let out = ''
  let cursor = 0
  for (const img of matches) {
    if (img.start < cursor) continue
    const nextSrc = replacer(img)
    if (nextSrc === null) continue
    out += md.slice(cursor, img.start)
    out += formatMarkdownImageReplacement(img, nextSrc)
    cursor = img.end
  }
  if (cursor === 0) return md
  out += md.slice(cursor)
  return out
}

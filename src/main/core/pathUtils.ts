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
 * Uses conditional regex fast paths and a single-pass zero-allocation charCode counter for 100k+ char notes.
 */
export function extractSummaryAndWordCount(md: string): { summary: string; wordCount: number } {
  if (!md) {
    return { summary: '', wordCount: 0 }
  }
  let s = md.includes('<!--') ? stripTableLayoutComments(md) : md
  if (s.startsWith('---')) {
    s = s.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '') // Strip frontmatter (LF & CRLF)
  }
  if (s.includes('```')) {
    s = s.replace(/```[\s\S]*?```/g, ' ') // Strip fenced code
  }
  if (s.includes('`')) {
    s = s.replace(/`[^`]*`/g, ' ') // Strip inline code
  }
  if (s.includes('](')) {
    s = s.replace(/!\[[^\]]*\]\([^)]+\)/g, '') // Strip images
    s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // Keep link label
  }
  if (s.includes('#')) {
    s = s.replace(/^\s*#{1,6}\s+/gm, '') // Strip heading hashes (even when indented)
  }
  const plain = s
    .replace(/[*_~>|-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const summary = plain.slice(0, 180)
  // Single-pass zero-allocation count: CJK characters individually + Latin/number whitespace-delimited words
  let cjkCount = 0
  let latinWords = 0
  let inLatinWord = false
  for (let i = 0; i < plain.length; i++) {
    const ch = plain.charCodeAt(i)
    const isCjk =
      (ch >= 0x4e00 && ch <= 0x9fff) ||
      (ch >= 0x3400 && ch <= 0x4dbf) ||
      (ch >= 0xf900 && ch <= 0xfaff)
    if (isCjk) {
      cjkCount++
      inLatinWord = false
    } else if (ch <= 32 || ch === 0x00a0 || ch === 0x3000) {
      inLatinWord = false
    } else if (!inLatinWord) {
      latinWords++
      inLatinWord = true
    }
  }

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

export type ImportSourceFormat =
  | 'markdown'
  | 'word'
  | 'html'
  | 'rtf'
  | 'pdf'
  | 'spreadsheet'
  | 'text'

export interface ImportDedupSession {
  /** Notes created during the current import operation: noteId -> source format */
  createdNotes: Map<string, ImportSourceFormat>
}

export interface CanonicalDedupFingerprint {
  titleKey: string
  rawNormalized: string
  canonicalText: string
  coreText: string
  coreTextNoUrls: string
  vaultImages: string[]
}

export interface ImportedNoteDedupOptions {
  /**
   * Enable cross-format similarity matching (for lossy converted formats like .docx/.doc/.html/.rtf/.pdf
   * or same-folder multi-format companions like Foo.md + Foo.docx).
   */
  allowCrossFormatFuzzy?: boolean
  /**
   * True when comparing two different source formats for the same note (e.g. Foo.md vs Foo.docx):
   * allows matching Word-recompressed images by image count instead of strict byte hash.
   */
  isCrossFormatPair?: boolean
}

export interface ImportedNoteDedupMatch {
  isDuplicate: boolean
  incomingHasRicherImages: boolean
}

const DEDUP_CALLOUT_MAP: Record<string, string> = {
  NOTE: '说明',
  INFO: '说明',
  ABSTRACT: '说明',
  SUMMARY: '说明',
  TLDR: '说明',
  TODO: '说明',
  TIP: '提示',
  HINT: '提示',
  SUCCESS: '提示',
  CHECK: '提示',
  DONE: '提示',
  IMPORTANT: '重要',
  EXAMPLE: '重要',
  WARNING: '注意',
  ATTENTION: '注意',
  QUESTION: '注意',
  HELP: '注意',
  FAQ: '注意',
  CAUTION: '警告',
  DANGER: '警告',
  ERROR: '警告',
  FAILURE: '警告',
  FAIL: '警告',
  MISSING: '警告',
  BUG: '警告'
}

const DEDUP_INLINE_HTML_TAGS_RE =
  /<\/?(?:strong|b|em|i|u|s|del|strike|mark|sup|sub|code|span|font|center|small|big|abbr|kbd|ins|details|summary)(?:\s[^>]*)?>/gi

const GFM_TABLE_SEP_RE =
  /^(?:\|(?:\s*:?-{2,}:?\s*\|)+|(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*)$/

function decodeBasicHtmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const cp = parseInt(hex, 16)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const cp = parseInt(dec, 10)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
}

function normalizeCommonTextTypography(text: string): string {
  return text
    .replace(/[\u00A0\u3000]/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/\u2026/g, '...')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(
      /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi,
      (_m, dHref: string, sHref: string, label: string) => `[${label}](${dHref ?? sHref ?? ''})`
    )
    .replace(DEDUP_INLINE_HTML_TAGS_RE, '')
}

function normalizeLinkUrlForDedup(url: string): string {
  const trimmed = url.trim().replace(/^<|>$/g, '')
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/\/+$/, '')
  }
  return trimmed
}

function resolveMarkdownReferenceLinksForDedup(prose: string): string {
  const defs = new Map<string, string>()
  const keptLines: string[] = []
  for (const line of prose.split('\n')) {
    const m =
      /^[ \t]{0,3}\[([^\]]+)\]:[ \t]*<?([^>\s]+)>?(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/.exec(
        line
      )
    if (m) {
      defs.set(m[1].trim().toLowerCase(), m[2].trim())
      continue
    }
    keptLines.push(line)
  }
  if (defs.size === 0) return prose
  return keptLines
    .join('\n')
    .replace(/\[([^\]]+)\]\[([^\]]*)\]/g, (full, label: string, refId: string) => {
      const key = (refId.trim() || label.trim()).toLowerCase()
      const url = defs.get(key)
      return url ? `[${label}](${url})` : full
    })
}

function normalizeProseChunkForDedup(prose: string): string {
  let text = resolveMarkdownReferenceLinksForDedup(prose)
  text = normalizeCommonTextTypography(text)
    // Reference-style image usages ![alt][id]
    .replace(/!\[[^\]]*\]\[[^\]]*\]/g, ' ')
    // Strip Markdown hard-break trailing backslashes (not preceded by another backslash)
    .replace(/(?<!\\)\\(?=\n|$)/gm, '')
    .replace(/<(https?:\/\/[^>\s]+)>/gi, (_m, u: string) => normalizeLinkUrlForDedup(u))
    .replace(
      /\[([^\]]*)\]\(([^)\s]+)(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'))?\)/g,
      (_m, label: string, url: string) => {
        const cleanLabel = label.trim()
        const cleanUrl = normalizeLinkUrlForDedup(url)
        if (!cleanLabel || normalizeLinkUrlForDedup(cleanLabel).toLowerCase() === cleanUrl.toLowerCase()) {
          return cleanUrl
        }
        return `${cleanLabel} ${cleanUrl}`
      }
    )

  const rawLines = text.split('\n')
  const strippedLines = rawLines.map((l) => l.trim().replace(/^(?:>\s*)+/, '').trim())
  const isTableSep = strippedLines.map((l) => GFM_TABLE_SEP_RE.test(l))
  const isTableLine = new Array<boolean>(rawLines.length).fill(false)
  for (let i = 0; i < rawLines.length; i++) {
    if (isTableSep[i]) {
      isTableLine[i] = true
      if (i > 0 && strippedLines[i - 1].includes('|')) isTableLine[i - 1] = true
      for (let j = i + 1; j < rawLines.length; j++) {
        if (!strippedLines[j] || !strippedLines[j].includes('|')) break
        isTableLine[j] = true
      }
    } else if (strippedLines[i].startsWith('|') && strippedLines[i].endsWith('|') && strippedLines[i].length >= 2) {
      isTableLine[i] = true
    }
  }

  const outLines: string[] = []
  for (let i = 0; i < rawLines.length; i++) {
    let rawRow = strippedLines[i]
    if (!rawRow) continue
    // Skip GFM table separator rows, horizontal rules, and Setext underlines
    if (isTableSep[i]) continue
    if (/^(?:[-*_]\s*){3,}$/.test(rawRow)) continue
    if (/^={3,}$/.test(rawRow)) continue

    // Only strip unescaped table pipes on actual table rows BEFORE expanding `<br>` inside table cells
    // (preserves JS `a || b` in code-as-prose AND handles 1x1 Word code-block tables cleanly!)
    if (isTableLine[i]) {
      rawRow = rawRow.replace(/(?<!\\)\|/g, ' ')
    }

    for (const part of rawRow.split(/<br\s*\/?>/gi)) {
      let line = part.trim()
      if (!line) continue

      line = line.replace(
        /^\[!(NOTE|INFO|ABSTRACT|SUMMARY|TLDR|TODO|TIP|HINT|SUCCESS|CHECK|DONE|IMPORTANT|EXAMPLE|WARNING|ATTENTION|QUESTION|HELP|FAQ|CAUTION|DANGER|ERROR|FAILURE|FAIL|MISSING|BUG)\][+-]?\s*/i,
        (_m, kind: string) => `${DEDUP_CALLOUT_MAP[kind.toUpperCase()] ?? '说明'} `
      )
      line = line.replace(/^▸\s*/, '')

      // Preserve task list checked vs unchecked state
      if (/^(?:[-*+]\s+)?\[[xX]\](?:\s+|$)/.test(line) || /^☑\s*/.test(line)) {
        line = '[checked] ' + line.replace(/^(?:(?:[-*+]\s+)?\[[xX]\](?:\s+|$)|☑\s*)/, '')
      } else if (/^(?:[-*+]\s+)?\[\s\](?:\s+|$)/.test(line) || /^☐\s*/.test(line)) {
        line = '[unchecked] ' + line.replace(/^(?:(?:[-*+]\s+)?\[\s\](?:\s+|$)|☐\s*)/, '')
      } else {
        // Strip ATX headings and unordered/ordered list prefixes
        line = line.replace(/^#{1,6}\s+/, '').replace(/\s+#+\s*$/, '')
        line = line.replace(/^(?:[-*+•●◦▪]|\d+\\?[.)])\s+/, '')
      }

      if (line.trim()) outLines.push(line)
    }
  }

  text = outLines.join('\n')
  // Strip unescaped Markdown inline wrappers (before unescaping backslashes!)
  text = text
    .replace(/(?<!\\)(`+)([^`\n]+?)\1/g, '$2')
    .replace(/(?<!\\)(\*\*|__)(?!\s)([^\n]+?)(?<!\s)\1/g, '$2')
    .replace(/(?<!\\)(~~|==)(?!\s)([^\n]+?)(?<!\s)\1/g, '$2')
    .replace(/(?<!\\)\*(?!\s)([^*\n]+?)(?<!\s)\*/g, '$1')
    .replace(/(?<![\\A-Za-z0-9])_(?!\s)([^_\n]+?)(?<!\s)_(?![A-Za-z0-9])/g, '$1')
    .replace(/\[\[([^\]\n]+?)\]\]/g, (_m, inner: string) => {
      const pipe = inner.indexOf('|')
      return (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim()
    })
  // Unescape Markdown backslash escapes emitted by Turndown/converters
  text = text.replace(/\\([\\`*_{}[\]()#+\-.!|>~=])/g, '$1')
  text = decodeBasicHtmlEntities(text)
  return text
}

function normalizeCodeChunkForDedup(code: string): string {
  // Keep code literal (do not strip Markdown operators or unescape backslashes),
  // while keeping typography & inline HTML formatting tags symmetric with `.docx` prose fallback.
  return decodeBasicHtmlEntities(
    normalizeCommonTextTypography(code)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(
        /\[([^\]]*)\]\(([^)\s]+)(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'))?\)/g,
        (_m, label: string, url: string) => {
          const cleanLabel = label.trim()
          const cleanUrl = normalizeLinkUrlForDedup(url)
          if (!cleanLabel || normalizeLinkUrlForDedup(cleanLabel).toLowerCase() === cleanUrl.toLowerCase()) {
            return cleanUrl
          }
          return `${cleanLabel} ${cleanUrl}`
        }
      )
  )
}

function collapseSpacesForDedup(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(
      /(?<=[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])\s+|\s+(?=[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])/g,
      ''
    )
    .trim()
}

/**
 * Compute a semantic fingerprint (normalized title, canonical visible text, compact core text,
 * and resolved vault image list) so companion multi-format exports (e.g. Foo.md + Foo.docx)
 * and minor Markdown formatting variations deduplicate accurately without false positives.
 */
export function canonicalizeNoteForDedup(
  title: string | undefined,
  contentMd: string | undefined
): CanonicalDedupFingerprint {
  const normalizedTitle = (title ?? '').normalize('NFC').trim() || '无标题笔记'
  const titleKey = normalizedTitle.toLowerCase()
  const rawNormalized = (contentMd ?? '').normalize('NFC').replace(/\r\n?/g, '\n').trim()

  const imageMatches = findMarkdownImages(rawNormalized)
  const vaultImages: string[] = []
  let withoutImages = ''
  let cursor = 0
  for (const img of imageMatches) {
    if (img.start < cursor) continue
    const vaultRel = normalizeVaultAssetRef(img.src)
    if (vaultRel) vaultImages.push(vaultRel)
    withoutImages += rawNormalized.slice(cursor, img.start) + ' '
    cursor = img.end
  }
  withoutImages += rawNormalized.slice(cursor)

  // Split into prose vs fenced-code segments so code content stays literal while prose syntax is normalized
  const lines = withoutImages.split('\n')
  const normalizedSegments: string[] = []
  let proseBuf: string[] = []
  let codeBuf: string[] = []
  let fenceChar: string | null = null
  let fenceLen = 0

  const flushProse = () => {
    if (proseBuf.length === 0) return
    const norm = normalizeProseChunkForDedup(proseBuf.join('\n'))
    if (norm.trim()) normalizedSegments.push(norm)
    proseBuf = []
  }

  const flushCode = () => {
    if (codeBuf.length === 0) return
    const norm = normalizeCodeChunkForDedup(codeBuf.join('\n'))
    if (norm.trim()) normalizedSegments.push(norm)
    codeBuf = []
  }

  for (const line of lines) {
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(line)
    if (m) {
      const ch = m[1][0]
      const len = m[1].length
      const rest = m[2]
      if (!fenceChar && !(ch === '`' && rest.includes('`'))) {
        flushProse()
        fenceChar = ch
        fenceLen = len
        continue
      } else if (fenceChar === ch && len >= fenceLen && /^\s*$/.test(rest)) {
        flushCode()
        fenceChar = null
        fenceLen = 0
        continue
      }
    }
    if (fenceChar) codeBuf.push(line)
    else proseBuf.push(line)
  }
  flushProse()
  flushCode()

  // Drop redundant leading standalone title line (e.g. `# Vue3` added by Word export) when body text follows
  const allLines = normalizedSegments
    .join('\n')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  if (allLines.length > 1 && allLines[0].toLowerCase() === titleKey) {
    allLines.shift()
  }

  const canonicalText = collapseSpacesForDedup(allLines.join(' '))
  const coreText = canonicalText.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
  const coreTextNoUrls = canonicalText
    .replace(/\[图片:\s*[^\]]*\]/g, ' ')
    .replace(/\[(?:checked|unchecked)\]/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')

  return { titleKey, rawNormalized, canonicalText, coreText, coreTextNoUrls, vaultImages }
}

function sameStringArray(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function computeNgramOverlap(a: string, b: string): { dice: number; containment: number; minLen: number } {
  const minLen = Math.min(a.length, b.length)
  if (minLen === 0) return { dice: 0, containment: 0, minLen: 0 }
  if (a === b) return { dice: 1, containment: 1, minLen }

  const n = minLen >= 12 ? 3 : 2
  if (minLen < n) return { dice: 0, containment: 0, minLen }

  const counts = new Map<string, number>()
  const totalA = a.length - n + 1
  const totalB = b.length - n + 1
  for (let i = 0; i < totalA; i++) {
    const gram = a.slice(i, i + n)
    counts.set(gram, (counts.get(gram) ?? 0) + 1)
  }

  let intersection = 0
  for (let i = 0; i < totalB; i++) {
    const gram = b.slice(i, i + n)
    const remaining = counts.get(gram)
    if (remaining && remaining > 0) {
      intersection++
      counts.set(gram, remaining - 1)
    }
  }

  const dice = (2 * intersection) / (totalA + totalB)
  const containment = intersection / Math.min(totalA, totalB)
  return { dice, containment, minLen }
}

function isHighCrossFormatSimilarity(a: string, b: string): boolean {
  if (!a || !b) return false
  if (a === b) return a.length >= 6
  const { dice, containment, minLen } = computeNgramOverlap(a, b)
  if (minLen >= 20 && dice >= 0.85) return true
  if (minLen >= 10 && dice >= 0.9) return true
  if (minLen >= 50 && containment >= 0.9 && dice >= 0.65) return true
  return false
}

function areCanonicalTextsCrossFormatEquivalent(
  a: CanonicalDedupFingerprint,
  b: CanonicalDedupFingerprint
): boolean {
  if (a.canonicalText === b.canonicalText) return true
  if (isHighCrossFormatSimilarity(a.coreText, b.coreText)) return true
  if (isHighCrossFormatSimilarity(a.coreTextNoUrls, b.coreTextNoUrls)) return true
  return false
}

export function areImportedNotesDuplicate(
  existing: { title: string; contentMd: string },
  incoming: { title: string; contentMd: string },
  options: ImportedNoteDedupOptions = {}
): ImportedNoteDedupMatch {
  const a = canonicalizeNoteForDedup(existing.title, existing.contentMd)
  const b = canonicalizeNoteForDedup(incoming.title, incoming.contentMd)
  if (a.titleKey !== b.titleKey) {
    return { isDuplicate: false, incomingHasRicherImages: false }
  }
  if (a.rawNormalized === b.rawNormalized) {
    return { isDuplicate: true, incomingHasRicherImages: false }
  }

  const strictTextMatch = a.canonicalText === b.canonicalText
  const fuzzyTextMatch =
    !strictTextMatch &&
    Boolean(options.allowCrossFormatFuzzy) &&
    areCanonicalTextsCrossFormatEquivalent(a, b)
  if (!strictTextMatch && !fuzzyTextMatch) {
    return { isDuplicate: false, incomingHasRicherImages: false }
  }

  // Empty-text (image-only) notes
  if (!a.canonicalText && !b.canonicalText) {
    if (sameStringArray(a.vaultImages, b.vaultImages)) {
      return { isDuplicate: true, incomingHasRicherImages: false }
    }
    if (options.isCrossFormatPair) {
      if (b.vaultImages.length > a.vaultImages.length) {
        return { isDuplicate: true, incomingHasRicherImages: true }
      }
      if (a.vaultImages.length > 0 && b.vaultImages.length <= a.vaultImages.length) {
        return { isDuplicate: true, incomingHasRicherImages: false }
      }
    }
    return { isDuplicate: false, incomingHasRicherImages: false }
  }

  // Identical text + identical vault images (including both having 0 images)
  if (sameStringArray(a.vaultImages, b.vaultImages)) {
    return { isDuplicate: true, incomingHasRicherImages: false }
  }

  // Existing already has valid vault images while incoming has none (e.g. companion .md without local images)
  if (a.vaultImages.length > 0 && b.vaultImages.length === 0) {
    return { isDuplicate: true, incomingHasRicherImages: false }
  }

  // Existing has no vault images while incoming has real embedded vault images (e.g. companion .docx with images)
  if (a.vaultImages.length === 0 && b.vaultImages.length > 0) {
    return { isDuplicate: true, incomingHasRicherImages: true }
  }

  // Cross-format companion pairs (e.g. Foo.md + Foo.docx where Word re-encoded images with different hashes)
  if (options.isCrossFormatPair) {
    if (b.vaultImages.length > a.vaultImages.length) {
      return { isDuplicate: true, incomingHasRicherImages: true }
    }
    return { isDuplicate: true, incomingHasRicherImages: false }
  }

  // Same-format non-empty vault images with different content (e.g. replaced image) -> keep as distinct update
  return { isDuplicate: false, incomingHasRicherImages: false }
}

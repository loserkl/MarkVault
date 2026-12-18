// 统一解析 Word / Excel / WPS / Numbers / Google Docs / 飞书 / 网页剪贴板富文本为干净的 Markdown。
import TurndownService from 'turndown'
import { isMarkdownFenceLanguage } from '@shared/markdownFence'
import { inspectRawHtmlTableSize } from './largePasteGuard'

const MAX_TABLE_COLUMNS = 100
const MAX_TABLE_CELLS = 50_000
const MAX_HTML_LENGTH = 4_000_000
const RICH_CELL_CHILD_TAG_RE = /^(?:A|IMG|STRONG|B|EM|I|U|DEL|S|STRIKE|CODE|PRE|MARK|UL|OL|LI|SUP|SUB|TABLE|BLOCKQUOTE|H[1-6]|BR|P|DIV)$/

const DATA_IMAGE_RE = /^data:(image\/(?:png|jpe?g|gif|webp|bmp|avif));base64,([a-z0-9+/=\s]+)$/i
const SAFE_HTTP_URL_RE = /^(?:https?:\/\/|mailto:)/i
const ORDERED_MARKER_RE = /^(?:\(?\d+[.)、]|\(?[a-zA-Z][.)]|(?:\(|（)?[一二三四五六七八九十百]+[、.）)]|[ivxlcdm]+[.)])\s*/i
const UNORDERED_MARKER_RE = /^(?:[·•●○▪▫■□◆◇➢➣➤►▸▹–—−\-*+§ü]|o(?=\s|\u00a0))\s*/

export interface ExtractedPasteImage {
  placeholder: string
  mimeType: string
  base64: string
  alt: string
  extension: string
}

export interface OfficePasteResult {
  kind: 'spreadsheet' | 'office-rich' | 'single-cell'
  markdown: string
  images: ExtractedPasteImage[]
  oversizedTable?: boolean
  tableRows?: number
  tableCols?: number
}

export interface OfficePasteOptions {
  /** Whether the cursor is currently inside an existing table cell (prevents nested tables). */
  inTableCell?: boolean
  /** Keep hyperlinks (default true). */
  keepLinks?: boolean
  /** Keep remote & inline images (default true). */
  keepImages?: boolean
  /** Collapse 3+ consecutive newlines to 2 (default true). */
  collapseBlankLines?: boolean
  /** Strip bold/italic/highlight/strikethrough emphasis (default false). */
  stripFormatting?: boolean
  /** Optional custom DOM parser (useful for Node/Vitest environments). */
  parseHtml?: (html: string) => Document
  /** Optional upper limits on parsed table dimensions (allows rich editors to bail out before DOM bloat). */
  maxTableRows?: number
  maxTableColumns?: number
  maxTableCells?: number
}

function defaultParseHtml(html: string): Document {
  if (typeof DOMParser !== 'undefined') {
    return new DOMParser().parseFromString(html, 'text/html')
  }
  throw new Error('DOMParser is not available in this environment')
}

/**
 * Decide whether clipboard image files should take priority over text/html + text/plain.
 *
 * Microsoft Excel, WPS Spreadsheets, Numbers, and Word frequently place a synthetic PNG
 * screenshot in `clipboardData.files` ALONGSIDE rich `text/html` and `text/plain`.
 * We only treat the paste as an image when there is no real text/table document payload
 * (e.g. screenshot capture, Finder image file, browser "Copy Image", or single picture copy).
 */
export function shouldPreferImagePaste(input: {
  hasImageFiles: boolean
  html?: string | null
  plain?: string | null
}): boolean {
  if (!input.hasImageFiles) return false
  const html = (input.html ?? '').trim()
  const plain = (input.plain ?? '').trim()

  if (!html && !plain) return true

  // Spreadsheets or rich Office documents with tables/paragraphs must NEVER be hijacked as PNG screenshots
  if (html) {
    const bodyHtml = extractHtmlFragment(html)
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(style|script|meta|link|title|xml|head)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<(meta|link)\b[^>]*\/?>/gi, '')
    const strippedText = bodyHtml
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()

    if (strippedText.length > 0) {
      return false
    }
    // HTML has only <img> (no real text): e.g. browser "Copy Image" or Word single selected picture
    if (/<img\b/i.test(bodyHtml)) {
      return true
    }
  }

  // No HTML text — check if plain text is just an image filename or URL
  if (!plain) return true
  if (/^[^\n]+\.(?:png|jpe?g|gif|webp|bmp|svg|heic|tiff?)$/i.test(plain)) return true
  if (/^https?:\/\/\S+\.(?:png|jpe?g|gif|webp|bmp|svg)(?:\?\S*)?$/i.test(plain)) return true

  // Plain text contains real textual data (e.g. TSV or words) -> prefer text over synthetic image
  return false
}

const OFFICE_DOCUMENT_SIGNATURE_RE =
  /urn:schemas-microsoft-com:office|MsoNormal|MsoListParagraph|MsoHeading|MsoTitle|google-sheets-html-origin|docs-internal-guid-|data-sheets-value|data-lake-id|lark-record-data|notion-/i

/**
 * Extract the source editor language mode from VS Code / Cursor / Antigravity clipboard metadata.
 */
export function extractIdeClipboardLanguage(dt: Pick<DataTransfer, 'getData' | 'types'> | null | undefined): string | null {
  if (!dt) return null
  try {
    if (Array.from(dt.types || []).includes('vscode-editor-data')) {
      const raw = dt.getData('vscode-editor-data')
      if (raw) {
        const parsed = JSON.parse(raw) as { mode?: unknown }
        if (typeof parsed.mode === 'string' && parsed.mode.trim()) {
          return parsed.mode.trim().toLowerCase()
        }
      }
    }
  } catch {
    // ignore malformed metadata
  }
  return null
}

function isSinglePreWrapperHtml(html: string): boolean {
  const stripped = extractHtmlFragment(html)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(?:head|style|script|meta|link|title)\b[^>]*>[\s\S]*?<\/(?:head|style|script|meta|link|title)>/gi, '')
    .replace(/<(?:meta|link|base)\b[^>]*\/?>/gi, '')
    .replace(/<\/?(?:html|body)\b[^>]*>/gi, '')
    .trim()
  if (!/<pre\b/i.test(stripped)) return false
  const outsidePreText = stripped
    .replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/\s+/g, '')
  return outsidePreText.length === 0
}

/**
 * Detect clipboard HTML copied from code editors / IDEs (VS Code, IntelliJ, Cursor, Xcode, Terminal)
 * or raw `<pre>` code/text views.
 */
export function isIdeCodeClipboard(input: {
  html?: string | null
  types?: readonly string[]
}): boolean {
  if (input.types?.some((t) => t === 'vscode-editor-data' || t.includes('jetbrains'))) {
    return true
  }
  const html = input.html ?? ''
  if (!html) return false
  if (/data-vscode-context|vscode-editor/i.test(html)) return true
  // Classic VS Code / Cursor / Antigravity clipboard HTML: root <div style="...white-space: pre...font-family: monospace...">
  if (
    !/<(?:table|h[1-6]|ul|ol|blockquote|img)\b/i.test(html) &&
    /<div\b[^>]*style=["'][^"']*white-space\s*:\s*pre/i.test(html) &&
    /font-family\s*:[^;"']*(?:monospace|consolas|menlo|monaco|jetbrains|fira\s*code|sf\s*mono|courier|source\s*code)/i.test(
      html
    )
  ) {
    return true
  }
  // IntelliJ IDEA / WebStorm / JetBrains / GitHub Raw / Terminal: single <pre> wrapping syntax-highlighted text
  if (isSinglePreWrapperHtml(html)) {
    return true
  }
  return false
}

/**
 * Detect whether a clipboard payload is raw Markdown source (e.g. copied from README.md in
 * VS Code / Antigravity / IntelliJ / GitHub Raw / Chat / Terminal) that should be parsed from
 * `text/plain` directly instead of being converted via HTML-to-Markdown or trapped inside `<pre>`.
 */
export function isRawMarkdownSourceClipboard(input: {
  html?: string | null
  plain?: string | null
  types?: readonly string[]
  ideLanguage?: string | null
  looksLikeMarkdown: (text: string) => boolean
}): boolean {
  const plain = input.plain ?? ''
  if (!plain.trim()) return false

  const ideLang = input.ideLanguage?.toLowerCase() ?? ''
  if (ideLang === 'markdown' || ideLang === 'md' || ideLang === 'mdx') {
    return true
  }

  if (!input.looksLikeMarkdown(plain)) {
    return false
  }

  const html = (input.html ?? '').trim()
  if (!html) return true

  // Never override genuine Office / Word / Excel / Google Docs / Notion / Feishu rich documents
  if (OFFICE_DOCUMENT_SIGNATURE_RE.test(html)) {
    return false
  }

  // Raw Markdown copied from an IDE (VS Code / IntelliJ / Cursor) or single <pre>
  if (isIdeCodeClipboard({ html, types: input.types })) {
    return true
  }

  // Raw Markdown copied from a browser/chat/textarea whose HTML contains no rendered block structure
  // (only trivial wrappers like <div>, <p>, <span>, <br>, <code>, or auto-linkified <a>)
  const hasRenderedBlockHtml = /<(?:h[1-6]|table|ul|ol|li|blockquote|hr|strong|b|em|i)\b/i.test(html)
  if (!hasRenderedBlockHtml) {
    return true
  }

  return false
}

/**
 * Detect HTML copied from MarkVault's own TipTap/ProseMirror rich editor so internal
 * copy/paste of callouts, Mermaid/KaTeX blocks, wikilinks, and vault images stays lossless.
 */
export function isInternalProseMirrorClipboard(html: string): boolean {
  if (!html) return false
  return (
    /data-pm-slice=/i.test(html) ||
    /vault-asset:\/\//i.test(html) ||
    /data-type=["'](?:callout|mermaidBlock|mathBlock|mathInline|wikiLink|autoToc)["']/i.test(html)
  )
}

/**
 * Detect whether clipboard HTML carries meaningful rich formatting or Office/Excel structure
 * worth converting to Markdown (as opposed to trivial plain-text wrappers).
 */
export function hasRichClipboardStructure(html: string): boolean {
  if (!html || !html.trim()) return false
  if (
    /urn:schemas-microsoft-com:office|MsoNormal|MsoListParagraph|MsoHeading|MsoTitle|google-sheets-html-origin|docs-internal-guid-|data-sheets-value|data-lake-id|lark-record-data|notion-/i.test(
      html
    )
  ) {
    return true
  }
  return /<(?:table|h[1-6]|ul|ol|li|blockquote|pre|strong|b|em|i|del|s|strike|code|mark|a\s+href|hr|img|sup|sub)\b/i.test(
    html
  ) || /style=["'][^"']*(?:font-weight\s*:\s*(?:bold|[6-9]00)|font-style\s*:\s*italic|text-decoration[^;"']*line-through|mso-list)/i.test(
    html
  )
}

function extractHtmlFragment(raw: string): string {
  const startMarker = '<!--StartFragment-->'
  const endMarker = '<!--EndFragment-->'
  const startIdx = raw.indexOf(startMarker)
  const endIdx = raw.indexOf(endMarker)
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    return raw.slice(startIdx + startMarker.length, endIdx)
  }
  return raw
}

function isSpreadsheetHtml(rawHtml: string, body: HTMLElement): boolean {
  if (
    /ProgId\s+content=Excel\.Sheet|urn:schemas-microsoft-com:office:excel|google-sheets-html-origin|data-sheets-value|xmlns:x=["']urn:schemas-microsoft-com:office:excel/i.test(
      rawHtml
    )
  ) {
    return Boolean(body.querySelector('table'))
  }
  // Check if body's meaningful top-level content is purely a single <table>
  const tables = body.querySelectorAll('table')
  if (tables.length !== 1) return false
  const clone = body.cloneNode(true) as HTMLElement
  for (const t of Array.from(clone.querySelectorAll('table'))) t.remove()
  const leftover = (clone.textContent ?? '').replace(/[\s\u00a0\u200b]+/g, '')
  return leftover.length === 0
}

function parseInlineStyleMap(styleText: string | null): Map<string, string> {
  const map = new Map<string, string>()
  if (!styleText) return map
  for (const decl of styleText.split(';')) {
    const colon = decl.indexOf(':')
    if (colon === -1) continue
    const prop = decl.slice(0, colon).trim().toLowerCase()
    const val = decl.slice(colon + 1).trim().toLowerCase()
    if (prop && val) map.set(prop, val)
  }
  return map
}

function parseFontSizePt(val: string | undefined): number | null {
  if (!val) return null
  const pt = /^([\d.]+)\s*pt$/i.exec(val)
  if (pt) return parseFloat(pt[1])
  const px = /^([\d.]+)\s*px$/i.exec(val)
  if (px) return parseFloat(px[1]) * 0.75
  return null
}

function isMeaningfulHighlightColor(bg: string | undefined): boolean {
  if (!bg) return false
  const cleaned = bg.replace(/\s+/g, '').toLowerCase()
  if (
    !cleaned ||
    cleaned === 'none' ||
    cleaned === 'transparent' ||
    cleaned === 'inherit' ||
    cleaned === 'initial' ||
    cleaned === 'white' ||
    cleaned === '#fff' ||
    cleaned === '#ffffff' ||
    cleaned === 'rgb(255,255,255)' ||
    cleaned === 'rgba(0,0,0,0)' ||
    cleaned === 'rgba(255,255,255,0)' ||
    cleaned === 'rgba(255,255,255,1)' ||
    cleaned === 'window' ||
    cleaned === 'windowtext'
  ) {
    return false
  }
  // Ignore near-white or neutral light gray page/box backgrounds (e.g. #f7f7f7, #fafafa, rgb(248,249,250))
  const rgbMatch = /^rgba?\((\d+),(\d+),(\d+)(?:,([\d.]+))?\)$/.exec(cleaned)
  if (rgbMatch) {
    const r = Number(rgbMatch[1])
    const g = Number(rgbMatch[2])
    const b = Number(rgbMatch[3])
    const a = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1
    if (a < 0.08) return false
    const spread = Math.max(r, g, b) - Math.min(r, g, b)
    if (spread < 24 && (r + g + b) / 3 > 225) return false
    return true
  }
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(cleaned)
  if (hexMatch) {
    let hex = hexMatch[1]
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('')
    const r = parseInt(hex.slice(0, 2), 16)
    const g = parseInt(hex.slice(2, 4), 16)
    const b = parseInt(hex.slice(4, 6), 16)
    const spread = Math.max(r, g, b) - Math.min(r, g, b)
    if (spread < 24 && (r + g + b) / 3 > 225) return false
    return true
  }
  // Named highlight colors commonly emitted by Word/WPS
  return /^(yellow|lime|aqua|cyan|magenta|fuchsia|pink|gold|lightgreen|lightblue|lightyellow|khaki|orange)$/.test(
    cleaned
  )
}

function isMonospaceFont(fontFamily: string | undefined): boolean {
  if (!fontFamily) return false
  return /(?:^|[\s,'"])(?:monospace|consolas|menlo|monaco|courier(?:\s+new)?|fira\s*code|jetbrains\s*mono|sf\s*mono|source\s*code\s*pro|dejavu\s*sans\s*mono)(?:$|[\s,'"])/i.test(
    fontFamily
  )
}

function isBoldWeight(weight: string | undefined): boolean {
  if (!weight) return false
  if (weight === 'bold' || weight === 'bolder') return true
  const num = Number(weight)
  return Number.isFinite(num) && num >= 600
}

function unwrapElement(el: Element): void {
  const parent = el.parentNode
  if (!parent) return
  while (el.firstChild) {
    parent.insertBefore(el.firstChild, el)
  }
  parent.removeChild(el)
}

const EQUIVALENT_ANCESTORS: Record<string, string> = {
  strong: 'strong, b',
  em: 'em, i',
  del: 'del, s, strike',
  code: 'code, pre',
  mark: 'mark',
  sup: 'sup',
  sub: 'sub'
}

function wrapElementContents(doc: Document, el: Element, tagName: string): void {
  const ancestorSelector = EQUIVALENT_ANCESTORS[tagName] ?? tagName
  if (el.closest(ancestorSelector)) return
  const wrapper = doc.createElement(tagName)
  while (el.firstChild) {
    wrapper.appendChild(el.firstChild)
  }
  el.appendChild(wrapper)
}

interface WordListInfo {
  listId: string
  level: number
  ordered: boolean
}

function peekWordListInfo(p: Element): WordListInfo | null {
  const styleText = p.getAttribute('style') ?? ''
  const cls = p.getAttribute('class') ?? ''
  const msoListMatch = /mso-list\s*:\s*([^\s;]+)\s+level(\d+)/i.exec(styleText)
  const isMsoListClass = /\bMsoListParagraph/i.test(cls)
  if (!msoListMatch && !isMsoListClass) return null

  const listId = msoListMatch ? msoListMatch[1].toLowerCase() : 'default'
  let level = msoListMatch ? Math.max(1, parseInt(msoListMatch[2], 10)) : 1

  // Fallback indent detection when WPS omits levelN
  if (!msoListMatch) {
    const styles = parseInlineStyleMap(styleText)
    const marginLeft = parseFontSizePt(styles.get('margin-left'))
    if (marginLeft && marginLeft >= 36) {
      level = Math.min(6, Math.max(1, Math.round(marginLeft / 21)))
    }
  }

  let markerText = ''
  const ignoreSpans = Array.from(p.querySelectorAll('span')).filter((s) =>
    /mso-list\s*:\s*ignore/i.test(s.getAttribute('style') ?? '')
  )
  if (ignoreSpans.length > 0) {
    markerText = ignoreSpans
      .map((s) => (s.textContent ?? '').replace(/\u00a0/g, ' '))
      .join('')
      .trim()
  } else {
    const leadingText = (p.textContent ?? '').replace(/\u00a0/g, ' ').trimStart()
    const ord = ORDERED_MARKER_RE.exec(leadingText)
    const unord = UNORDERED_MARKER_RE.exec(leadingText)
    markerText = (ord?.[0] ?? unord?.[0] ?? '').trim()
  }

  const ordered =
    Boolean(markerText) &&
    ORDERED_MARKER_RE.test(markerText) &&
    !UNORDERED_MARKER_RE.test(markerText)

  return { listId, level, ordered }
}

function stripWordListMarker(p: Element): void {
  const ignoreSpans = Array.from(p.querySelectorAll('span')).filter((s) =>
    /mso-list\s*:\s*ignore/i.test(s.getAttribute('style') ?? '')
  )
  if (ignoreSpans.length > 0) {
    for (const s of ignoreSpans) s.remove()
    return
  }
  const leadingText = (p.textContent ?? '').replace(/\u00a0/g, ' ').trimStart()
  if (ORDERED_MARKER_RE.test(leadingText)) {
    stripLeadingTextMatch(p, ORDERED_MARKER_RE)
  } else if (UNORDERED_MARKER_RE.test(leadingText)) {
    stripLeadingTextMatch(p, UNORDERED_MARKER_RE)
  }
}

function stripLeadingTextMatch(root: Element, pattern: RegExp): void {
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */)
  let node = walker.nextNode()
  while (node) {
    const raw = (node.nodeValue ?? '').replace(/\u00a0/g, ' ')
    if (raw.trim().length > 0) {
      const trimmedStart = raw.replace(/^\s+/, '')
      const m = pattern.exec(trimmedStart)
      if (m) {
        node.nodeValue = trimmedStart.slice(m[0].length)
      }
      break
    }
    node = walker.nextNode()
  }
}

/**
 * Reconstruct consecutive Word/WPS `MsoListParagraph` `<p>` elements into genuine nested
 * `<ul>` / `<ol>` / `<li>` DOM trees so Turndown & TipTap produce real Markdown lists.
 */
function reconstructWordLists(doc: Document, container: Element): void {
  const children = Array.from(container.children)
  let i = 0
  while (i < children.length) {
    const first = children[i]
    if (first.tagName !== 'P') {
      if (first.children.length > 0) reconstructWordLists(doc, first)
      i++
      continue
    }
    const firstInfo = peekWordListInfo(first)
    if (!firstInfo) {
      i++
      continue
    }

    // Collect consecutive Word list paragraphs belonging to compatible root list type
    const run: Array<{ el: Element; info: WordListInfo }> = [{ el: first, info: firstInfo }]
    let j = i + 1
    while (j < children.length && children[j].tagName === 'P') {
      const nextInfo = peekWordListInfo(children[j])
      if (!nextInfo) break
      if (nextInfo.level <= firstInfo.level && nextInfo.ordered !== firstInfo.ordered) break
      run.push({ el: children[j], info: nextInfo })
      j++
    }
    for (const item of run) stripWordListMarker(item.el)

    // Build nested list DOM from the run
    const rootList = doc.createElement(firstInfo.ordered ? 'ol' : 'ul')
    const stack: Array<{ level: number; ordered: boolean; listEl: HTMLElement; lastLi: HTMLElement | null }> = [
      { level: firstInfo.level, ordered: firstInfo.ordered, listEl: rootList, lastLi: null }
    ]

    for (const item of run) {
      const { el, info } = item
      // Pop deeper levels
      while (stack.length > 1 && stack[stack.length - 1].level > info.level) {
        stack.pop()
      }
      let top = stack[stack.length - 1]
      if (info.level > top.level && top.lastLi) {
        const subList = doc.createElement(info.ordered ? 'ol' : 'ul')
        top.lastLi.appendChild(subList)
        top = { level: info.level, ordered: info.ordered, listEl: subList, lastLi: null }
        stack.push(top)
      } else if (info.level === top.level && info.ordered !== top.ordered && stack.length > 1) {
        // Different list type at same nested level: start sibling nested list
        stack.pop()
        const parent = stack[stack.length - 1]
        const subList = doc.createElement(info.ordered ? 'ol' : 'ul')
        if (parent.lastLi) {
          parent.lastLi.appendChild(subList)
        } else {
          parent.listEl.appendChild(subList)
        }
        top = { level: info.level, ordered: info.ordered, listEl: subList, lastLi: null }
        stack.push(top)
      }

      const li = doc.createElement('li')
      while (el.firstChild) {
        li.appendChild(el.firstChild)
      }
      top.listEl.appendChild(li)
      top.lastLi = li
    }

    container.insertBefore(rootList, first)
    for (const item of run) item.el.remove()
    i = j
  }
}

function preprocessRawHtml(raw: string): string {
  let html = extractHtmlFragment(raw)
  // Convert Word's `[if !supportLists]` blocks into `<span style="mso-list:Ignore">` first so we can
  // detect bullet vs numbered list type before stripping the marker, then drop all other Office
  // conditional comment blocks (such as `<!--[if gte mso 9]><xml>...</xml><![endif]-->`).
  html = html
    .replace(
      /<!--\[if\s+!supportLists\]-->([\s\S]*?)<!--\[endif\]-->/gi,
      '<span style="mso-list:Ignore">$1</span>'
    )
    .replace(
      /<!\[if\s+!supportLists\]>([\s\S]*?)<!\[endif\]>/gi,
      '<span style="mso-list:Ignore">$1</span>'
    )
    .replace(/<!--\[if\b[^\]]*\]>[\s\S]*?<!\[endif\]-->/gi, '')
    .replace(/<!--\[if\b[^\]]*\][\s\S]*?<!\[endif\]-->/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|xml|head|title|object|embed|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(meta|link|base)\b[^>]*\/?>/gi, '')
    // Strip Office XML namespace tags (`<o:p>`, `<w:sdt>`, `<v:shape>`, `<st1:...>`) while preserving inner text
    .replace(/<\/?(?:o|w|v|m|st\d+|x):[a-z0-9_-]+(?:\s[^>]*)?\/?>/gi, '')
  return html
}

function normalizeCellMarkdown(rawMd: string): string {
  return rawMd
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b\ufeff]/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line, idx, arr) => line.length > 0 || (idx > 0 && idx < arr.length - 1 && arr[idx - 1].length > 0))
    .join('<br>')
    .replace(/(?:<br>){3,}/g, '<br><br>')
    .replace(/^<br>|<br>$/g, '')
    // Escape unescaped pipe characters so they never split GFM table columns
    .replace(/(^|[^\\])\|/g, '$1\\|')
    .trim()
}

function getCellAlignment(cell: Element): 'left' | 'center' | 'right' | null {
  const alignAttr = (cell.getAttribute('align') ?? '').trim().toLowerCase()
  const styles = parseInlineStyleMap(cell.getAttribute('style'))
  const textAlign = styles.get('text-align') ?? alignAttr
  if (textAlign === 'center') return 'center'
  if (textAlign === 'right') return 'right'
  if (textAlign === 'left') return 'left'
  return null
}

/** Fast check: true when a table cell contains only plain text (or unstyled inline wrappers) so we can skip Turndown. */
function canExtractPlainCellText(cell: Element): boolean {
  for (let i = 0; i < cell.children.length; i++) {
    const child = cell.children[i]
    if (RICH_CELL_CHILD_TAG_RE.test(child.tagName)) return false
    if (child.getAttribute('style')) return false
    if (child.children.length > 0 && !canExtractPlainCellText(child)) return false
  }
  return true
}

function parseTableToGrid(
  tableEl: Element,
  renderCellContent: (cell: Element) => string,
  limits: { maxRows?: number; maxCols?: number; maxCells?: number } = {}
): {
  grid: string[][]
  alignments: Array<'left' | 'center' | 'right' | null>
  bannerTitle?: string
  oversized?: boolean
  rawRows?: number
  rawCols?: number
} {
  const maxRows = limits.maxRows ?? Number.POSITIVE_INFINITY
  const maxCols = limits.maxCols ?? MAX_TABLE_COLUMNS
  const maxCells = limits.maxCells ?? MAX_TABLE_CELLS

  // Collect only direct rows of this table (avoid grabbing rows from nested layout tables)
  const trs: Element[] = []
  const collectRows = (parent: Element) => {
    for (const child of Array.from(parent.children)) {
      const tag = child.tagName
      if (tag === 'TR') {
        trs.push(child)
      } else if (tag === 'THEAD' || tag === 'TBODY' || tag === 'TFOOT') {
        collectRows(child)
      }
    }
  }
  collectRows(tableEl)
  if (trs.length === 0) return { grid: [], alignments: [] }

  // O(1) early bailout before touching tens of thousands of cells
  const firstRowCols = Array.from(trs[0].children).filter((c) => c.tagName === 'TD' || c.tagName === 'TH').length
  if (trs.length > maxRows || firstRowCols > maxCols || trs.length * Math.max(1, firstRowCols) > maxCells) {
    return { grid: [], alignments: [], oversized: true, rawRows: trs.length, rawCols: firstRowCols }
  }

  // Build 2D occupancy grid resolving colspan & rowspan without shifting columns
  const grid: string[][] = []
  const occupied: boolean[][] = []
  const rowAligns: Array<Array<'left' | 'center' | 'right' | null>> = []
  const rawRowMeta: Array<{ cellCount: number; firstColspan: number; firstText: string; hasTh: boolean }> = []
  let totalOccupiedCells = 0

  for (let r = 0; r < trs.length; r++) {
    if (!grid[r]) grid[r] = []
    if (!occupied[r]) occupied[r] = []
    if (!rowAligns[r]) rowAligns[r] = []

    const cells = Array.from(trs[r].children).filter((c) => c.tagName === 'TD' || c.tagName === 'TH')
    let col = 0
    let firstColspan = 1
    let firstText = ''
    let hasTh = false

    for (let ci = 0; ci < cells.length; ci++) {
      const cell = cells[ci]
      while (occupied[r][col]) col++
      const rawCs = parseInt(cell.getAttribute('colspan') ?? '1', 10)
      const rawRs = parseInt(cell.getAttribute('rowspan') ?? '1', 10)
      const colspan = Number.isFinite(rawCs) && rawCs > 1 ? Math.min(rawCs, maxCols) : 1
      const rowspan = Number.isFinite(rawRs) && rawRs > 1 ? Math.min(rawRs, 200) : 1

      if (col + colspan > maxCols) {
        return { grid: [], alignments: [], oversized: true, rawRows: trs.length, rawCols: col + colspan }
      }
      totalOccupiedCells += colspan * rowspan
      if (totalOccupiedCells > maxCells) {
        return { grid: [], alignments: [], oversized: true, rawRows: trs.length, rawCols: Math.max(firstRowCols, col + colspan) }
      }

      const rawContent = canExtractPlainCellText(cell) ? (cell.textContent ?? '') : renderCellContent(cell)
      const content = normalizeCellMarkdown(rawContent)
      const align = getCellAlignment(cell)
      if (cell.tagName === 'TH') hasTh = true
      if (ci === 0) {
        firstColspan = colspan
        firstText = content
      }

      for (let dr = 0; dr < rowspan; dr++) {
        const rr = r + dr
        if (!grid[rr]) grid[rr] = []
        if (!occupied[rr]) occupied[rr] = []
        if (!rowAligns[rr]) rowAligns[rr] = []
        for (let dc = 0; dc < colspan; dc++) {
          const cc = col + dc
          occupied[rr][cc] = true
          grid[rr][cc] = dr === 0 && dc === 0 ? content : ''
          rowAligns[rr][cc] = align
        }
      }
      col += colspan
    }

    rawRowMeta.push({ cellCount: cells.length, firstColspan, firstText, hasTh })
  }

  let colCount = grid.reduce((max, row) => Math.max(max, row.length), 0)
  if (colCount === 0) return { grid: [], alignments: [] }
  if (grid.length > maxRows || colCount > maxCols || colCount * grid.length > maxCells) {
    return { grid: [], alignments: [], oversized: true, rawRows: grid.length, rawCols: colCount }
  }

  // Pad ragged rows to uniform column count
  for (const row of grid) {
    while (row.length < colCount) row.push('')
  }

  // Trim completely empty trailing columns (common Excel/WPS selection phantom columns)
  while (colCount > 1 && grid.every((row) => !row[colCount - 1])) {
    for (const row of grid) row.pop()
    colCount--
  }

  // Trim completely empty leading & trailing rows
  let firstRowOffset = 0
  while (grid.length > 0 && grid[0].every((c) => !c)) {
    grid.shift()
    rowAligns.shift()
    rawRowMeta.shift()
    firstRowOffset++
  }
  while (grid.length > 0 && grid[grid.length - 1].every((c) => !c)) {
    grid.pop()
    rowAligns.pop()
    rawRowMeta.pop()
  }
  if (grid.length === 0) return { grid: [], alignments: [] }

  // Detect Excel/Word full-width merged report banner row (e.g., A1:E1 = "2026年采购汇总表"),
  // even when Excel padded empty trailing phantom columns before trimming.
  let bannerTitle: string | undefined
  const topMeta = rawRowMeta[0]
  if (
    firstRowOffset === 0 &&
    grid.length >= 3 &&
    colCount >= 2 &&
    topMeta &&
    topMeta.firstColspan >= colCount &&
    topMeta.firstText &&
    grid[0].slice(1).every((c) => !c) &&
    !topMeta.firstText.includes('<br>') &&
    topMeta.firstText.length <= 80 &&
    grid[1].filter(Boolean).length >= 2
  ) {
    bannerTitle = topMeta.firstText.replace(/^\*\*|\*\*$/g, '').trim()
    grid.shift()
    rowAligns.shift()
  }

  // Infer column alignments from body rows (or header if 1 row)
  const alignments: Array<'left' | 'center' | 'right' | null> = Array.from({ length: colCount }, (_, c) => {
    let centerCount = 0
    let rightCount = 0
    const startRow = grid.length > 1 ? 1 : 0
    const sampleRows = Math.min(grid.length, startRow + 10)
    let nonEmpty = 0
    for (let r = startRow; r < sampleRows; r++) {
      if (!grid[r][c]) continue
      nonEmpty++
      const a = rowAligns[r]?.[c]
      if (a === 'center') centerCount++
      else if (a === 'right') rightCount++
    }
    if (nonEmpty > 0 && rightCount >= Math.ceil(nonEmpty * 0.6)) return 'right'
    if (nonEmpty > 0 && centerCount >= Math.ceil(nonEmpty * 0.6)) return 'center'
    const headerAlign = rowAligns[0]?.[c]
    return headerAlign === 'center' || headerAlign === 'right' ? headerAlign : null
  })

  return { grid, alignments, bannerTitle }
}

function formatGridAsMarkdownTable(
  grid: string[][],
  alignments: Array<'left' | 'center' | 'right' | null>,
  bannerTitle?: string
): string {
  if (grid.length === 0) return ''
  const colCount = grid[0].length
  const formatRow = (row: string[]) => `| ${row.map((c) => c ?? '').join(' | ')} |`
  const sep = `| ${Array.from({ length: colCount }, (_, i) => {
    const a = alignments[i]
    if (a === 'center') return ':---:'
    if (a === 'right') return '---:'
    return '---'
  }).join(' | ')} |`

  const lines = [formatRow(grid[0]), sep, ...grid.slice(1).map(formatRow)]
  const tableMd = lines.join('\n')
  return bannerTitle ? `### ${bannerTitle}\n\n${tableMd}` : tableMd
}

function normalizeDomForMarkdown(
  doc: Document,
  body: HTMLElement,
  options: OfficePasteOptions,
  images: ExtractedPasteImage[]
): void {
  const keepImages = options.keepImages ?? true
  const stripFormatting = options.stripFormatting ?? false

  // 1. Unwrap Google Docs' notorious `<b style="font-weight:normal" id="docs-internal-guid-...">` wrapper
  for (const b of Array.from(body.querySelectorAll('b, strong'))) {
    const styles = parseInlineStyleMap(b.getAttribute('style'))
    const fw = styles.get('font-weight')
    if (fw === 'normal' || fw === '400' || fw === '300') {
      unwrapElement(b)
    }
  }

  // 2. Reconstruct Word / WPS `MsoListParagraph` paragraphs into true nested `<ul>/<ol>/<li>`
  reconstructWordLists(doc, body)

  // 3. Promote Word / WPS pseudo-headings (`MsoTitle`, `MsoSubtitle`, `MsoHeading1..6`)
  for (const p of Array.from(body.querySelectorAll('p'))) {
    const cls = p.getAttribute('class') ?? ''
    let level = 0
    if (/\bMsoTitle\b/i.test(cls)) level = 1
    else if (/\bMsoSubtitle\b/i.test(cls)) level = 2
    else {
      const m = /\b(?:Mso)?Heading([1-6])\b/i.exec(cls)
      if (m) level = parseInt(m[1], 10)
    }
    if (level === 0 && !p.closest('td, th, li, blockquote')) {
      // Conservative heuristic for Word/WPS styled headings without heading class
      const text = (p.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (text.length > 0 && text.length <= 60 && !/[。；;!?]$/.test(text) && !p.querySelector('br')) {
        const pStyle = parseInlineStyleMap(p.getAttribute('style'))
        const firstSpan = p.children.length === 1 && (p.children[0].tagName === 'SPAN' || p.children[0].tagName === 'B' || p.children[0].tagName === 'STRONG')
          ? p.children[0]
          : null
        const spanStyle = firstSpan ? parseInlineStyleMap(firstSpan.getAttribute('style')) : null
        const pt = parseFontSizePt(spanStyle?.get('font-size') ?? pStyle.get('font-size'))
        const bold =
          isBoldWeight(spanStyle?.get('font-weight') ?? pStyle.get('font-weight')) ||
          firstSpan?.tagName === 'B' ||
          firstSpan?.tagName === 'STRONG' ||
          Boolean(p.querySelector('strong, b'))
        if (pt && bold && pt >= 18) {
          level = pt >= 22 ? 1 : 2
        }
      }
    }
    if (level >= 1 && level <= 6) {
      const heading = doc.createElement(`h${level}`)
      while (p.firstChild) heading.appendChild(p.firstChild)
      p.parentNode?.replaceChild(heading, p)
    }
  }

  // 4. Promote inline CSS styles from Word / WPS / Excel / Google Docs to semantic tags
  if (!stripFormatting) {
    for (const el of Array.from(body.querySelectorAll('span, font, p, div, td, th'))) {
      if (el.closest('pre, code')) continue
      const styles = parseInlineStyleMap(el.getAttribute('style'))
      if (styles.size === 0) continue
      const isInlineEl = el.tagName === 'SPAN' || el.tagName === 'FONT'
      const text = (el.textContent ?? '').trim()
      if (!text) continue

      if (isInlineEl) {
        if (isMonospaceFont(styles.get('font-family')) && !el.closest('h1, h2, h3, h4, h5, h6')) {
          wrapElementContents(doc, el, 'code')
        } else {
          if (isBoldWeight(styles.get('font-weight')) && !el.closest('h1, h2, h3, h4, h5, h6')) {
            wrapElementContents(doc, el, 'strong')
          }
          if (styles.get('font-style') === 'italic' || styles.get('font-style') === 'oblique') {
            wrapElementContents(doc, el, 'em')
          }
          if ((styles.get('text-decoration') ?? styles.get('text-decoration-line') ?? '').includes('line-through')) {
            wrapElementContents(doc, el, 'del')
          }
          const bg = styles.get('background-color') ?? styles.get('background')
          if (isMeaningfulHighlightColor(bg)) {
            wrapElementContents(doc, el, 'mark')
          }
          const va = styles.get('vertical-align')
          if (va === 'super') wrapElementContents(doc, el, 'sup')
          else if (va === 'sub') wrapElementContents(doc, el, 'sub')
        }
      }
    }
  }

  // 5. Handle images: extract inline data:image base64 for vault upload, drop broken file:// or 1x1 trackers
  for (const img of Array.from(body.querySelectorAll('img'))) {
    if (!keepImages) {
      img.remove()
      continue
    }
    const rawSrc = (img.getAttribute('src') ?? '').trim()
    const alt = (img.getAttribute('alt') ?? '').replace(/\s+/g, ' ').trim()
    const width = parseInt(img.getAttribute('width') ?? '', 10)
    const height = parseInt(img.getAttribute('height') ?? '', 10)
    if ((Number.isFinite(width) && width <= 2) || (Number.isFinite(height) && height <= 2)) {
      img.remove()
      continue
    }
    const dataMatch = DATA_IMAGE_RE.exec(rawSrc)
    if (dataMatch) {
      const mimeType = dataMatch[1].toLowerCase()
      const base64 = dataMatch[2].replace(/\s+/g, '')
      const extMap: Record<string, string> = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/jpg': 'jpg',
        'image/gif': 'gif',
        'image/webp': 'webp',
        'image/bmp': 'bmp',
        'image/avif': 'avif'
      }
      const placeholder = `mv-paste-img://${images.length}`
      images.push({
        placeholder,
        mimeType,
        base64,
        alt: alt || 'image',
        extension: extMap[mimeType] ?? 'png'
      })
      img.setAttribute('src', placeholder)
      img.setAttribute('alt', alt || 'image')
      continue
    }
    if (!SAFE_HTTP_URL_RE.test(rawSrc)) {
      // Strip broken local file://, cid:, webkit-fake-url:// paths from Word/WPS/Pages
      img.remove()
    }
  }

  // 6. Clean empty Office spacer paragraphs (`<p>&nbsp;</p>` outside tables/lists)
  for (const p of Array.from(body.querySelectorAll('p'))) {
    if (p.closest('td, th, li')) continue
    const hasMedia = Boolean(p.querySelector('img, hr, table, pre, input'))
    const text = (p.textContent ?? '').replace(/[\s\u00a0\u200b\ufeff]+/g, '')
    if (!hasMedia && text.length === 0) {
      p.remove()
    }
  }

  // 7. Unwrap trivial anchor-only or empty-href links
  for (const a of Array.from(body.querySelectorAll('a'))) {
    const href = (a.getAttribute('href') ?? '').trim()
    if (!href || href === '#' || !SAFE_HTTP_URL_RE.test(href)) {
      unwrapElement(a)
    }
  }
}

function createMarkdownTurndown(
  options: OfficePasteOptions,
  state: { oversizedTable: boolean; tableRows: number; tableCols: number }
): TurndownService {
  const keepLinks = options.keepLinks ?? true
  const keepImages = options.keepImages ?? true
  const stripFormatting = options.stripFormatting ?? false

  const td = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    strongDelimiter: '**'
  })

  if (!keepLinks) {
    td.addRule('stripLinks', {
      filter: 'a',
      replacement: (content) => content
    })
  }
  if (!keepImages) {
    td.addRule('stripImages', {
      filter: 'img',
      replacement: () => ''
    })
  }
  if (stripFormatting) {
    td.addRule('stripEmphasis', {
      filter: ['strong', 'b', 'em', 'i', 'u', 'del', 's', 'mark'],
      replacement: (content) => content
    })
  } else {
    td.addRule('strikethrough', {
      filter: (node) => node.nodeName === 'DEL' || node.nodeName === 'S' || node.nodeName === 'STRIKE',
      replacement: (content) => {
        const trimmed = content.trim()
        return trimmed ? `~~${trimmed}~~` : ''
      }
    })
    td.addRule('highlight', {
      filter: 'mark',
      replacement: (content) => {
        const trimmed = content.trim()
        return trimmed ? `==${trimmed}==` : ''
      }
    })
    td.addRule('cleanBold', {
      filter: ['strong', 'b'],
      replacement: (content) => {
        if (!content.trim()) return content
        const lead = /^\s*/.exec(content)?.[0] ?? ''
        const trail = /\s*$/.exec(content)?.[0] ?? ''
        const core = content.trim()
        return `${lead}**${core}**${trail}`
      }
    })
    td.addRule('cleanItalic', {
      filter: ['em', 'i'],
      replacement: (content) => {
        if (!content.trim()) return content
        const lead = /^\s*/.exec(content)?.[0] ?? ''
        const trail = /\s*$/.exec(content)?.[0] ?? ''
        const core = content.trim()
        return `${lead}*${core}*${trail}`
      }
    })
  }

  // Preserve language hints on fenced code blocks (`<pre><code class="language-sql">`)
  td.addRule('fencedCodeWithLang', {
    filter: (node) => node.nodeName === 'PRE',
    replacement: (_content, node) => {
      const el = node as HTMLElement
      const codeEl = el.querySelector('code')
      const cls = `${el.getAttribute('class') ?? ''} ${codeEl?.getAttribute('class') ?? ''}`
      const langMatch = /(?:language|lang)-([a-z0-9_+#.-]+)/i.exec(cls)
      const lang = langMatch ? langMatch[1].toLowerCase() : ''
      const rawCode = (codeEl ? codeEl.textContent : el.textContent) ?? ''
      const cleanCode = rawCode.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').replace(/\n+$/, '')
      if (isMarkdownFenceLanguage(lang)) {
        return cleanCode.trim() ? `\n\n${cleanCode}\n\n` : '\n\n'
      }
      const maxTicks = Math.max(2, ...(cleanCode.match(/`{3,}/g) ?? []).map((m) => m.length))
      const fence = '`'.repeat(maxTicks + 1)
      return `\n\n${fence}${lang}\n${cleanCode}\n${fence}\n\n`
    }
  })

  // Task list items (`<li data-checked="true">` or `<li><input type="checkbox">`)
  td.addRule('taskListItem', {
    filter: (node) => {
      if (node.nodeName !== 'LI') return false
      const el = node as HTMLElement
      return (
        el.hasAttribute('data-checked') ||
        Boolean(el.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]'))
      )
    },
    replacement: (content, node) => {
      const el = node as HTMLElement
      const cb = el.querySelector('input[type="checkbox"]') as HTMLInputElement | null
      const checked =
        el.getAttribute('data-checked') === 'true' || Boolean(cb?.checked || cb?.hasAttribute('checked'))
      const cleaned = content
        .replace(/^\n+/, '')
        .replace(/\n+$/, '\n')
        .replace(/\n/gm, '\n  ')
        .trim()
      return `- [${checked ? 'x' : ' '}] ${cleaned}\n`
    }
  })

  // Strip standalone checkbox inputs inside already-handled task items
  td.addRule('stripCheckboxes', {
    filter: (node) => node.nodeName === 'INPUT' && (node as HTMLElement).getAttribute('type') === 'checkbox',
    replacement: () => ''
  })

  // Full 2D merged-cell table engine for Excel / WPS / Numbers / Word / Web tables
  td.addRule('officeTables', {
    filter: 'table',
    replacement: (_content, node) => {
      const tableEl = node as HTMLElement
      const ownerDoc = tableEl.ownerDocument
      const parsed = parseTableToGrid(
        tableEl,
        (cell) => {
          if (!cell.childNodes.length) return ''
          const wrapper = ownerDoc.createElement('div')
          wrapper.appendChild(cell.cloneNode(true))
          const clonedCell = wrapper.firstElementChild
          if (!clonedCell) return ''
          const innerWrap = ownerDoc.createElement('div')
          while (clonedCell.firstChild) innerWrap.appendChild(clonedCell.firstChild)
          return td.turndown(innerWrap)
        },
        {
          maxRows: options.maxTableRows,
          maxCols: options.maxTableColumns,
          maxCells: options.maxTableCells
        }
      )
      if (parsed.oversized) {
        state.oversizedTable = true
        if (parsed.rawRows) state.tableRows = parsed.rawRows
        if (parsed.rawCols) state.tableCols = parsed.rawCols
        return ''
      }
      if (parsed.grid.length === 0) return ''

      // Single-cell table (1x1): unwrap to clean inline text (avoids ugly 1x1 Excel tables!)
      if (parsed.grid.length === 1 && parsed.grid[0].length === 1) {
        return parsed.grid[0][0].replace(/<br>/g, '\n')
      }

      state.tableRows = parsed.grid.length
      state.tableCols = parsed.grid[0].length
      const tableMd = formatGridAsMarkdownTable(parsed.grid, parsed.alignments, parsed.bannerTitle)
      return `\n\n${tableMd}\n\n`
    }
  })

  return td
}

function tidyMarkdownOutput(raw: string, collapseBlankLines: boolean): string {
  let md = raw
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b\ufeff]/g, '')
    // Normalize Turndown's excessive 3-space list padding (`-   item` -> `- item`)
    .replace(/^([ \t]*)[-*+][ \t]{2,}/gm, '$1- ')
    .replace(/^([ \t]*\d+\.)[ \t]{2,}/gm, '$1 ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')

  if (collapseBlankLines) {
    md = md.replace(/\n{3,}/g, '\n\n')
  }
  return md.trim()
}

/**
 * Parse clipboard HTML from Word, Excel, WPS, Numbers, Google Docs, Feishu, Notion, or Web
 * into spotless, round-trip-safe Markdown.
 */
export function parseOfficeHtmlToMarkdown(
  rawHtml: string,
  options: OfficePasteOptions = {}
): OfficePasteResult | null {
  const source = rawHtml.trim()
  if (!source) return null

  const tableLimits = {
    maxRows: options.maxTableRows ?? Number.POSITIVE_INFINITY,
    maxCols: options.maxTableColumns ?? MAX_TABLE_COLUMNS,
    maxCells: options.maxTableCells ?? MAX_TABLE_CELLS
  }

  // Zero-DOM fast bailout for huge database/Excel HTML tables (even > 4 MB!) before running DOMParser or Turndown
  if (/<table[\s>]/i.test(source)) {
    const precheck = inspectRawHtmlTableSize(source, tableLimits)
    if (precheck.exceedsRichLimit) {
      return {
        kind: 'spreadsheet',
        markdown: '',
        images: [],
        oversizedTable: true,
        tableRows: precheck.rows,
        tableCols: precheck.cols
      }
    }
  }

  if (source.length > MAX_HTML_LENGTH) return null

  const parseHtml = options.parseHtml ?? defaultParseHtml
  const preprocessed = preprocessRawHtml(source)
  const doc = parseHtml(`<!DOCTYPE html><html><body>${preprocessed}</body></html>`)
  const body = doc.body
  if (!body) return null

  const images: ExtractedPasteImage[] = []
  const isSheet = isSpreadsheetHtml(rawHtml, body)
  normalizeDomForMarkdown(doc, body, options, images)

  const state = { oversizedTable: false, tableRows: 0, tableCols: 0 }
  const td = createMarkdownTurndown(options, state)

  // Fast path: pure spreadsheet (Excel / WPS / Numbers / Google Sheets)
  if (isSheet) {
    const tableEl = body.querySelector('table')
    if (tableEl) {
      const parsed = parseTableToGrid(
        tableEl,
        (cell) => {
          if (!cell.childNodes.length) return ''
          const innerWrap = doc.createElement('div')
          const clonedCell = cell.cloneNode(true) as Element
          while (clonedCell.firstChild) innerWrap.appendChild(clonedCell.firstChild)
          return td.turndown(innerWrap)
        },
        tableLimits
      )
      if (parsed.oversized) {
        return {
          kind: 'spreadsheet',
          markdown: '',
          images: [],
          oversizedTable: true,
          ...(parsed.rawRows ? { tableRows: parsed.rawRows } : {}),
          ...(parsed.rawCols ? { tableCols: parsed.rawCols } : {})
        }
      }
      if (parsed.grid.length === 0) return null

      // 1x1 single cell copied from Excel -> clean inline text!
      if (parsed.grid.length === 1 && parsed.grid[0].length === 1) {
        const cellText = parsed.grid[0][0].replace(/<br>/g, '\n').replace(/\\\|/g, '|').trim()
        return cellText ? { kind: 'single-cell', markdown: cellText, images } : null
      }

      // If cursor is already inside an existing Markdown table cell, flatten cleanly instead of nesting a table
      if (options.inTableCell) {
        const flat = parsed.grid.map((r) => r.filter(Boolean).join(' ')).filter(Boolean).join('\n')
        return flat ? { kind: 'single-cell', markdown: flat, images } : null
      }

      const md = tidyMarkdownOutput(
        formatGridAsMarkdownTable(parsed.grid, parsed.alignments, parsed.bannerTitle),
        options.collapseBlankLines ?? true
      )
      if (!md) return null
      return {
        kind: 'spreadsheet',
        markdown: md,
        images,
        tableRows: parsed.grid.length,
        tableCols: parsed.grid[0].length
      }
    }
  }

  // General Office / Word / WPS / Google Docs / Feishu / Web rich HTML path
  const rawMd = td.turndown(body)
  if (state.oversizedTable) {
    return {
      kind: 'office-rich',
      markdown: '',
      images: [],
      oversizedTable: true,
      ...(state.tableRows > 0 ? { tableRows: state.tableRows } : {}),
      ...(state.tableCols > 0 ? { tableCols: state.tableCols } : {})
    }
  }
  const md = tidyMarkdownOutput(rawMd, options.collapseBlankLines ?? true)
  if (!md) return null

  return {
    kind: 'office-rich',
    markdown: md,
    images,
    ...(state.tableRows > 0 ? { tableRows: state.tableRows, tableCols: state.tableCols } : {})
  }
}

/** Upload extracted base64 clipboard images into vault assets and replace placeholders in Markdown. */
export async function resolveOfficePasteImages(
  markdown: string,
  images: readonly ExtractedPasteImage[],
  saveAttachment: (base64: string, name: string, mimeType: string) => Promise<{ relPath: string }>
): Promise<{ markdown: string; savedCount: number }> {
  if (images.length === 0) return { markdown, savedCount: 0 }
  let resolved = markdown
  let savedCount = 0
  const capped = images.slice(0, 20)
  for (let i = 0; i < capped.length; i++) {
    const img = capped[i]
    const name = `paste-office-${Date.now()}-${i}.${img.extension}`
    try {
      const att = await saveAttachment(img.base64, name, img.mimeType)
      resolved = resolved.split(img.placeholder).join(att.relPath)
      savedCount++
    } catch {
      // Remove broken placeholder image link if attachment save fails
      const escapedPlaceholder = img.placeholder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      resolved = resolved.replace(new RegExp(`!\\[[^\\]]*\\]\\(${escapedPlaceholder}\\)`, 'g'), '')
    }
  }
  // Remove any placeholders beyond the 20-image cap
  for (let i = capped.length; i < images.length; i++) {
    const escapedPlaceholder = images[i].placeholder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    resolved = resolved.replace(new RegExp(`!\\[[^\\]]*\\]\\(${escapedPlaceholder}\\)`, 'g'), '')
  }
  return { markdown: resolved.replace(/\n{3,}/g, '\n\n').trim(), savedCount }
}

/** Convert an extracted base64 clipboard image into a standard File suitable for vault upload. */
export function extractedPasteImageToFile(img: ExtractedPasteImage, index: number): File {
  const binary = atob(img.base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  const name = `paste-office-${Date.now()}-${index}.${img.extension}`
  return new File([bytes], name, { type: img.mimeType })
}

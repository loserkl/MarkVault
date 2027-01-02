/**
 * 多格式文档导入/导出（Markdown / DOCX / HTML / PDF / XLSX / ZIP）核心转换引擎。
 * 作者：Xuesong Tang
 */
import fs from 'fs'
import { parseImageDimensions } from './imageDimensions'
import path from 'path'
import os from 'os'
import { Readable } from 'stream'
import { execFile } from 'child_process'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'url'
import { promisify } from 'util'
import mammoth from 'mammoth'
import TurndownService from 'turndown'
import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import MarkdownIt from 'markdown-it'
// @ts-ignore markdown-it-task-lists lacks TS definitions
import taskLists from 'markdown-it-task-lists'
import katex from 'katex'
import hljs from '../../shared/hljsCore'
import { cjkFriendlyEmphasisPlugin } from '../../shared/markdownCjk'
import { unwrapMarkdownFencePlugin } from '../../shared/markdownFence'
import { parseMermaidFlowchart, preprocessMermaidSource } from '../../shared/flowchartCodec'
import { renderFlowchartCanvasSvg } from '../../shared/flowchartSvgRenderer'
import {
  buildMermaidPngAssetRelPath,
  inferMermaidDiagramLabel,
  normalizeMermaidBlockKey,
  replaceMermaidFencesWithMarkdownImages
} from '../../shared/mermaidExportMap'
import { sanitizeNoteHtml, svgMarkupToSafeDataUrl } from '../../shared/noteHtml'
import { parseColoredSpanOpenTag, resolveDocxHexColor } from '../../shared/noteColors'
import { stripTableLayoutComments, tableLayoutPlugin } from '../../shared/tableLayout'
import { formatWikiLinkDisplay, parseWikiLinkRaw } from '../../shared/wikiLinks'
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
  convertInchesToTwip
} from 'docx'
import type { ImportResult, Note } from '../../shared/types'
import { VaultDatabase } from './database'
import { buildEncryptedStandaloneHtml } from './encryptedHtml'
import { networkGuard } from './networkGuard'
import { resolveWindowsPowerShellPath } from './winPowerShell'
import {
  type ImportDedupSession,
  type ImportSourceFormat,
  decodeSafe,
  extFromMimeType,
  extractAssetRefsFromMarkdown,
  findMarkdownImages,
  mimeTypeFromExt,
  normalizeVaultAssetRef,
  resolveInsideVault,
  resolveVaultAssetPath,
  rewriteMarkdownImages,
  sanitizeFileName
} from './pathUtils'

const execFileAsync = promisify(execFile)

export interface ImportProgressEvent {
  phase: 'preparing' | 'extracting' | 'importing'
  label: string
  currentItem?: string
  percent: number | null
  completed: number
  total: number
  importedNotes: number
  importedFolders: number
  extractedImages: number
  warningsCount: number
}

export type ImportProgressCallback = (event: ImportProgressEvent) => void

/**
 * Periodically yields back to the Node event loop during large batch imports so
 * Electron IPC progress messages flush smoothly and the main process stays responsive.
 */
function createYieldClock(intervalMs = 24): () => Promise<void> {
  let lastYield = Date.now()
  return async () => {
    const now = Date.now()
    if (now - lastYield >= intervalMs) {
      lastYield = now
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
  }
}

function mapProgressSlice(
  onProgress: ImportProgressCallback | undefined,
  rangeStart: number,
  rangeEnd: number,
  baseCounts: { notes: number; folders: number; images: number; warnings: number }
): ImportProgressCallback | undefined {
  if (!onProgress) return undefined
  const span = Math.max(0, rangeEnd - rangeStart)
  return (ev) => {
    const mappedPercent =
      ev.percent === null
        ? Math.round(rangeStart)
        : Math.min(100, Math.max(0, Math.round(rangeStart + (ev.percent / 100) * span)))
    onProgress({
      ...ev,
      percent: mappedPercent,
      importedNotes: baseCounts.notes + ev.importedNotes,
      importedFolders: baseCounts.folders + ev.importedFolders,
      extractedImages: baseCounts.images + ev.extractedImages,
      warningsCount: baseCounts.warnings + ev.warningsCount
    })
  }
}

interface DomLikeNode {
  nodeName: string
  nodeType: number
  textContent: string | null
  innerHTML?: string
  className?: string
  type?: string
  checked?: boolean
  parentNode?: DomLikeNode | null
  firstChild?: DomLikeNode | null
  nextSibling?: DomLikeNode | null
  childNodes: ArrayLike<DomLikeNode>
  children?: ArrayLike<DomLikeNode>
  getAttribute?(name: string): string | null
}

function getElementChildren(node: DomLikeNode): DomLikeNode[] {
  const out: DomLikeNode[] = []
  const kids = node.childNodes
  for (let i = 0; i < kids.length; i++) {
    const child = kids[i]
    if (child && child.nodeType === 1) out.push(child)
  }
  return out
}

function isInsideAncestor(node: DomLikeNode, tagName: string): boolean {
  let cur = node.parentNode
  while (cur) {
    if (cur.nodeName === tagName) return true
    cur = cur.parentNode
  }
  return false
}

function wrapInlineDelimiter(content: string, open: string, close = open): string {
  const collapsed = content.replace(/\r?\n+/g, ' ')
  if (!collapsed.trim()) return collapsed
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(collapsed)
  if (!m) return `${open}${collapsed}${close}`
  return `${m[1]}${open}${m[2]}${close}${m[3]}`
}

function extractCellAlign(cell: DomLikeNode): 'left' | 'center' | 'right' | null {
  const rawAlign = (cell.getAttribute?.('align') || '').trim().toLowerCase()
  if (rawAlign === 'left' || rawAlign === 'center' || rawAlign === 'right') return rawAlign
  const style = (cell.getAttribute?.('style') || '').toLowerCase()
  const styleMatch = /text-align\s*:\s*(left|center|right)/i.exec(style)
  if (styleMatch) return styleMatch[1].toLowerCase() as 'left' | 'center' | 'right'
  return null
}

function collectDirectTableRows(tableNode: DomLikeNode): DomLikeNode[] {
  const rows: DomLikeNode[] = []
  const walk = (parent: DomLikeNode) => {
    for (const child of getElementChildren(parent)) {
      if (child.nodeName === 'TR') {
        rows.push(child)
      } else if (
        child.nodeName === 'THEAD' ||
        child.nodeName === 'TBODY' ||
        child.nodeName === 'TFOOT'
      ) {
        walk(child)
      }
    }
  }
  walk(tableNode)
  return rows
}

function normalizeTableCellMarkdown(rawMd: string): string {
  return rawMd
    .replace(/\r\n/g, '\n')
    .replace(/\n{2,}/g, '<br>')
    .replace(/\n/g, '<br>')
    .replace(/(?:\s*<br>\s*){2,}/g, '<br>')
    .replace(/^(?:\s*<br>\s*)+|(?:\s*<br>\s*)+$/g, '')
    .trim()
    .replace(/(?<!\\)\|/g, '\\|')
}

function extractCodeLanguage(el: DomLikeNode | null | undefined): string {
  if (!el) return ''
  const cls = el.getAttribute?.('class') || el.className || ''
  const match = /(?:language|lang|highlight-(?:text|source))-([a-zA-Z0-9_+#.-]+)/i.exec(cls)
  return match ? match[1].toLowerCase() : ''
}

function formatFencedCode(lang: string, rawCode: string): string {
  const code = rawCode.replace(/\r\n/g, '\n').replace(/\n$/, '')
  let maxBackticks = 2
  const matches = code.match(/`{3,}/g)
  if (matches) {
    for (const m of matches) {
      if (m.length > maxBackticks) maxBackticks = m.length
    }
  }
  const fence = '`'.repeat(maxBackticks + 1)
  return `\n\n${fence}${lang}\n${code}\n${fence}\n\n`
}

/**
 * Create a clean, GFM-compliant Turndown instance for Word (.docx/.doc), HTML and RTF conversion.
 * Fixes common turndown & turndown-plugin-gfm defects:
 * - Multi-line `<p>` cells & whitespace text nodes breaking Markdown tables
 * - Headerless Word tables dumped as raw `<table>` HTML instead of GFM tables
 * - `colspan` / `rowspan` alignment & unescaped `|` in table cells
 * - Single-tilde `~strike~` clashing with subscript (uses standard `~~strike~~`)
 * - Dropped `<mark>` highlights, `<u>` underlines, `<sup>`/`<sub>`, `<pre>` code blocks
 * - Broken task checkboxes nested inside `<p>` / `<label>` inside `<li>`
 * - Over-escaped intraword underscores (`open_id` -> `open\_id`) and loose `-   item` lists
 */
export function createTurndown(): TurndownService {
  const td = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*'
  })

  // Smarter Markdown text escaping: preserve intraword underscores (`open_id`, `wx_login.html`)
  // and plain brackets (`[INFO]`, `arr[0]`) unless they would form Markdown link/wikilink syntax.
  td.escape = (str: string) =>
    str
      .replace(/\\/g, '\\\\')
      .replace(/\*/g, '\\*')
      .replace(/^-/gm, '\\-')
      .replace(/^\+ /gm, '\\+ ')
      .replace(/^(=+)/gm, '\\$1')
      .replace(/^(#{1,6}) /gm, '\\$1 ')
      .replace(/`/g, '\\`')
      .replace(/^~~~/gm, '\\~~~')
      .replace(/^>/gm, '\\>')
      .replace(/^(\d+)\. /gm, '$1\\. ')
      .replace(/(?<![A-Za-z0-9])_(?=[A-Za-z0-9])|(?<=[A-Za-z0-9])_(?![A-Za-z0-9])|(?<![A-Za-z0-9])_(?![A-Za-z0-9])/g, '\\_')
      .replace(/\[\[/g, '\\[\\[')
      .replace(/\[(?=[^\]]*\]\()/g, '\\[')

  // Clean headings: never let internal `<br>` break ATX heading line; drop empty Word bookmark headings
  td.addRule('cleanHeading', {
    filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
    replacement: (content, node) => {
      const level = Number(node.nodeName.charAt(1)) || 1
      const clean = content.replace(/\s*\n+\s*/g, ' ').trim()
      if (!clean) return ''
      return `\n\n${'#'.repeat(level)} ${clean}\n\n`
    }
  })

  // Clean inline emphasis / highlight / strike / underline / sub / sup
  td.addRule('cleanStrong', {
    filter: ['strong', 'b'],
    replacement: (content) => wrapInlineDelimiter(content, '**')
  })

  td.addRule('cleanEm', {
    filter: ['em', 'i'],
    replacement: (content) => wrapInlineDelimiter(content, '*')
  })

  td.addRule('gfmStrikethrough', {
    filter: (node) =>
      node.nodeName === 'DEL' || node.nodeName === 'S' || node.nodeName === 'STRIKE',
    replacement: (content) => wrapInlineDelimiter(content, '~~')
  })

  td.addRule('markHighlight', {
    filter: 'mark',
    replacement: (content) => wrapInlineDelimiter(content, '==')
  })

  td.addRule('underlineTag', {
    filter: 'u',
    replacement: (content) => wrapInlineDelimiter(content, '<u>', '</u>')
  })

  td.addRule('supTag', {
    filter: 'sup',
    replacement: (content) => (content.trim() ? `<sup>${content.trim()}</sup>` : '')
  })

  td.addRule('subTag', {
    filter: 'sub',
    replacement: (content) => (content.trim() ? `<sub>${content.trim()}</sub>` : '')
  })

  // Clean links: ignore empty bookmark anchors (e.g. Word `<a id="_Toc123"></a>`)
  td.addRule('cleanAnchor', {
    filter: 'a',
    replacement: (content, node) => {
      const el = node as unknown as DomLikeNode
      const href = (el.getAttribute?.('href') || '').trim()
      const cleanContent = content.replace(/\s*\n+\s*/g, ' ').trim()
      if (!href) return cleanContent
      if (!cleanContent) return ''
      const title = (el.getAttribute?.('title') || '').trim()
      const titlePart = title ? ` "${title.replace(/"/g, '\\"')}"` : ''
      return `[${cleanContent}](${href}${titlePart})`
    }
  })

  // Keep images clean
  td.addRule('imgWithAlt', {
    filter: 'img',
    replacement: (_content, node) => {
      const el = node as unknown as DomLikeNode
      const alt = (el.getAttribute?.('alt') || '').replace(/[\r\n]+/g, ' ').trim()
      const src = (el.getAttribute?.('src') || '').trim()
      return src ? `![${alt}](${src})` : ''
    }
  })

  // GitHub-style highlighted code wrapper `<div class="highlight-source-js"><pre>...</pre></div>`
  td.addRule('highlightedCodeWrapper', {
    filter: (node) => {
      const el = node as unknown as DomLikeNode
      if (el.nodeName !== 'DIV') return false
      const cls = el.getAttribute?.('class') || el.className || ''
      if (!/highlight-(?:text|source)-/i.test(cls)) return false
      const kids = getElementChildren(el)
      return kids.length === 1 && kids[0].nodeName === 'PRE'
    },
    replacement: (_content, node) => {
      const el = node as unknown as DomLikeNode
      const pre = getElementChildren(el)[0]
      const lang = extractCodeLanguage(el) || extractCodeLanguage(pre)
      return formatFencedCode(lang, pre.textContent || '')
    }
  })

  // Fenced code blocks: handles `<pre><code>` AND bare `<pre>` (from Mammoth Word Code style!)
  td.addRule('cleanFencedCode', {
    filter: 'pre',
    replacement: (_content, node) => {
      const el = node as unknown as DomLikeNode
      const kids = getElementChildren(el)
      const codeChild = kids.length === 1 && kids[0].nodeName === 'CODE' ? kids[0] : null
      const lang = extractCodeLanguage(codeChild) || extractCodeLanguage(el)
      const rawText = (codeChild ? codeChild.textContent : el.textContent) || ''
      if (isInsideAncestor(el, 'TD') || isInsideAncestor(el, 'TH')) {
        const lines = rawText
          .replace(/\r\n/g, '\n')
          .trim()
          .split('\n')
          .map((l) => (l ? `\`${l.replace(/`/g, '\\`')}\`` : ''))
          .filter(Boolean)
        return lines.join('<br>')
      }
      return formatFencedCode(lang, rawText)
    }
  })

  // Task list checkboxes anywhere inside an `<li>` (direct child, `<p>`, or `<label>`)
  td.addRule('gfmTaskCheckbox', {
    filter: (node) => {
      const el = node as unknown as DomLikeNode
      if (el.nodeName !== 'INPUT') return false
      const type = (el.getAttribute?.('type') || el.type || '').toLowerCase()
      return type === 'checkbox' && isInsideAncestor(el, 'LI')
    },
    replacement: (_content, node) => {
      const el = node as unknown as DomLikeNode
      const checked = Boolean(el.checked || el.getAttribute?.('checked') !== null)
      return checked ? '[x] ' : '[ ] '
    }
  })

  // Clean tight lists: single space after `-` / `1.`, clean 2-space nested indentation
  td.addRule('cleanListItem', {
    filter: 'li',
    replacement: (content, node, options) => {
      const el = node as unknown as DomLikeNode
      const parent = el.parentNode
      let prefix = `${options.bulletListMarker || '-'} `
      if (parent && parent.nodeName === 'OL') {
        const start = parseInt(parent.getAttribute?.('start') || '1', 10) || 1
        const siblings = getElementChildren(parent).filter((c) => c.nodeName === 'LI')
        const idx = Math.max(0, siblings.indexOf(el))
        prefix = `${start + idx}. `
      }
      const cleaned = content
        .replace(/^\n+/, '')
        .replace(/\n+$/, '')
        .replace(/\n{3,}/g, '\n\n')
      // Normalize checkbox spacing if checkbox was inside `<p>`
      const normalized = cleaned.replace(/^(\[[ xX]\])\s+/, '$1 ')
      const indent = ' '.repeat(prefix.length)
      const indented = normalized.replace(/\n/g, `\n${indent}`)
      const hasNextLi = Boolean(
        parent &&
          getElementChildren(parent).some((c, i, arr) => c === el && i < arr.length - 1)
      )
      return `${prefix}${indented}${hasNextLi ? '\n' : ''}`
    }
  })

  // Bulletproof GFM table converter (handles Mammoth `<p>` cells, headerless Word tables,
  // whitespace text nodes, `colspan`/`rowspan`, alignment, and pipe escaping)
  td.addRule('cleanGfmTable', {
    filter: 'table',
    replacement: (_content, node) => {
      const tableEl = node as unknown as DomLikeNode
      const trNodes = collectDirectTableRows(tableEl)
      if (trNodes.length === 0) return ''

      // Nested table inside a cell: flatten cleanly to `<br>` lines so outer table stays intact
      if (isInsideAncestor(tableEl, 'TABLE')) {
        const flatRows = trNodes
          .map((tr) =>
            getElementChildren(tr)
              .filter((c) => c.nodeName === 'TH' || c.nodeName === 'TD')
              .map((c) => normalizeTableCellMarkdown(td.turndown(c.innerHTML || '')))
              .filter(Boolean)
              .join(' / ')
          )
          .filter(Boolean)
        return flatRows.join('<br>')
      }

      const grid: Array<Array<{ text: string; align: 'left' | 'center' | 'right' | null }>> = []
      const activeRowspans: number[] = []

      for (const tr of trNodes) {
        const cellEls = getElementChildren(tr).filter(
          (c) => c.nodeName === 'TH' || c.nodeName === 'TD'
        )
        if (cellEls.length === 0) continue

        const row: Array<{ text: string; align: 'left' | 'center' | 'right' | null }> = []
        let col = 0

        const fillSpannedCols = () => {
          while ((activeRowspans[col] ?? 0) > 0) {
            row.push({ text: '', align: null })
            activeRowspans[col]--
            col++
          }
        }

        for (const cellEl of cellEls) {
          fillSpannedCols()
          const colspan = Math.max(
            1,
            Math.min(20, parseInt(cellEl.getAttribute?.('colspan') || '1', 10) || 1)
          )
          const rowspan = Math.max(
            1,
            Math.min(50, parseInt(cellEl.getAttribute?.('rowspan') || '1', 10) || 1)
          )
          const align = extractCellAlign(cellEl)
          const cellMd = normalizeTableCellMarkdown(td.turndown(cellEl.innerHTML || ''))

          row.push({ text: cellMd, align })
          if (rowspan > 1) {
            activeRowspans[col] = Math.max(activeRowspans[col] ?? 0, rowspan - 1)
          }
          col++

          for (let spanIdx = 1; spanIdx < colspan; spanIdx++) {
            row.push({ text: '', align: null })
            if (rowspan > 1) {
              activeRowspans[col] = Math.max(activeRowspans[col] ?? 0, rowspan - 1)
            }
            col++
          }
        }
        fillSpannedCols()

        if (row.length > 0) grid.push(row)
      }

      if (grid.length === 0) return ''

      const colCount = Math.max(1, ...grid.map((r) => r.length))
      const padRow = (r: Array<{ text: string; align: 'left' | 'center' | 'right' | null }>) => {
        const copy = [...r]
        while (copy.length < colCount) copy.push({ text: '', align: null })
        return copy
      }

      const header = padRow(grid[0])
      const headerLine = `| ${header.map((c) => c.text).join(' | ')} |`
      const sepLine = `| ${header
        .map((c) => {
          if (c.align === 'center') return ':---:'
          if (c.align === 'right') return '---:'
          if (c.align === 'left') return ':---'
          return '---'
        })
        .join(' | ')} |`

      const bodyLines = grid.slice(1).map((r) => {
        const padded = padRow(r)
        return `| ${padded.map((c) => c.text).join(' | ')} |`
      })

      return `\n\n${[headerLine, sepLine, ...bodyLines].join('\n')}\n\n`
    }
  })

  return td
}

/**
 * Comprehensive Mammoth style map supporting English & Chinese Microsoft Word, WPS Office,
 * Apple Pages, and LibreOffice heading/quote/code/highlight/underline/strikethrough styles.
 */
const WORD_MAMMOTH_STYLE_MAP = [
  "p[style-name='Title'] => h1:fresh",
  "p.Title => h1:fresh",
  "p[style-name='标题'] => h1:fresh",
  "p[style-name='Subtitle'] => h2:fresh",
  "p.Subtitle => h2:fresh",
  "p[style-name='副标题'] => h2:fresh",
  "p[style-name='标题 1'] => h1:fresh",
  "p[style-name='标题 2'] => h2:fresh",
  "p[style-name='标题 3'] => h3:fresh",
  "p[style-name='标题 4'] => h4:fresh",
  "p[style-name='标题 5'] => h5:fresh",
  "p[style-name='标题 6'] => h6:fresh",
  "p[style-name='标题1'] => h1:fresh",
  "p[style-name='标题2'] => h2:fresh",
  "p[style-name='标题3'] => h3:fresh",
  "p[style-name='标题4'] => h4:fresh",
  "p[style-name='标题5'] => h5:fresh",
  "p[style-name='标题6'] => h6:fresh",
  "p[style-name='Quote'] => blockquote > p:fresh",
  "p[style-name='Intense Quote'] => blockquote > p:fresh",
  "p[style-name='Block Text'] => blockquote > p:fresh",
  "p[style-name='引用'] => blockquote > p:fresh",
  "p[style-name='明显引用'] => blockquote > p:fresh",
  "p[style-name='Code'] => pre:separator('\\n')",
  "p[style-name='Source Code'] => pre:separator('\\n')",
  "p[style-name='Code Block'] => pre:separator('\\n')",
  "p[style-name='HTML Preformatted'] => pre:separator('\\n')",
  "p[style-name='代码'] => pre:separator('\\n')",
  "p[style-name='代码块'] => pre:separator('\\n')",
  "r[style-name='Code Char'] => code",
  "r[style-name='Code'] => code",
  "r[style-name='Verbatim Char'] => code",
  "r[style-name='HTML Code'] => code",
  "r[style-name='代码字符'] => code",
  'highlight => mark',
  'u => u',
  'strike => del',
  'p:unordered-list(6) => ul|ol > li > ul|ol > li > ul|ol > li > ul|ol > li > ul|ol > li > ul > li:fresh',
  'p:ordered-list(6) => ul|ol > li > ul|ol > li > ul|ol > li > ul|ol > li > ul|ol > li > ol > li:fresh'
]

function sniffImageMime(buf: Buffer, declaredMime?: string): string {
  const cleaned = (declaredMime || '').split(';', 1)[0].trim().toLowerCase()
  if (cleaned.startsWith('image/') && extFromMimeType(cleaned) !== 'bin') {
    return cleaned
  }
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png'
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg'
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'GIF8') {
    return 'image/gif'
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp'
  }
  if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) {
    return 'image/bmp'
  }
  const headText = buf.subarray(0, 256).toString('utf8').trimStart()
  if (/^<(?:svg|\?xml[^>]*>\s*<svg)\b/i.test(headText)) {
    return 'image/svg+xml'
  }
  return cleaned || 'image/png'
}

const EXPORT_CALLOUT_META: Record<
  'NOTE' | 'TIP' | 'IMPORTANT' | 'WARNING' | 'CAUTION',
  { label: string; kind: string; borderHex: string; fillHex: string; titleHex: string; icon: string }
> = {
  NOTE: {
    label: '说明',
    kind: 'note',
    borderHex: '3B82F6',
    fillHex: 'EFF6FF',
    titleHex: '1D4ED8',
    icon: '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/></svg>'
  },
  TIP: {
    label: '提示',
    kind: 'tip',
    borderHex: '10B981',
    fillHex: 'ECFDF5',
    titleHex: '047857',
    icon: '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z"/></svg>'
  },
  IMPORTANT: {
    label: '重要',
    kind: 'important',
    borderHex: '8B5CF6',
    fillHex: 'F5F3FF',
    titleHex: '6D28D9',
    icon: '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"/></svg>'
  },
  WARNING: {
    label: '注意',
    kind: 'warning',
    borderHex: 'F59E0B',
    fillHex: 'FFFBEB',
    titleHex: 'B45309',
    icon: '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"/></svg>'
  },
  CAUTION: {
    label: '警告',
    kind: 'caution',
    borderHex: 'EF4444',
    fillHex: 'FEF2F2',
    titleHex: 'B91C1C',
    icon: '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/></svg>'
  }
}

const EXPORT_CALLOUT_ALIAS_KEYS: Record<string, keyof typeof EXPORT_CALLOUT_META> = {
  NOTE: 'NOTE',
  INFO: 'NOTE',
  ABSTRACT: 'NOTE',
  SUMMARY: 'NOTE',
  TLDR: 'NOTE',
  TODO: 'NOTE',
  TIP: 'TIP',
  HINT: 'TIP',
  SUCCESS: 'TIP',
  CHECK: 'TIP',
  DONE: 'TIP',
  IMPORTANT: 'IMPORTANT',
  EXAMPLE: 'IMPORTANT',
  WARNING: 'WARNING',
  ATTENTION: 'WARNING',
  QUESTION: 'WARNING',
  HELP: 'WARNING',
  FAQ: 'WARNING',
  CAUTION: 'CAUTION',
  DANGER: 'CAUTION',
  ERROR: 'CAUTION',
  FAILURE: 'CAUTION',
  FAIL: 'CAUTION',
  MISSING: 'CAUTION',
  BUG: 'CAUTION'
}

const EXPORT_CALLOUT_MARKER_RE =
  /^\[!(NOTE|INFO|ABSTRACT|SUMMARY|TLDR|TODO|TIP|HINT|SUCCESS|CHECK|DONE|IMPORTANT|EXAMPLE|WARNING|ATTENTION|QUESTION|HELP|FAQ|CAUTION|DANGER|ERROR|FAILURE|FAIL|MISSING|BUG)\][+-]?\s*/i

function registerMarkVaultMarkdownPlugins(
  md: MarkdownIt,
  opts: { renderMathToHtml?: boolean } = {}
): void {
  // Block math: $$ ... $$
  md.block.ruler.after('fence', 'math_block', (state, startLine, endLine, silent) => {
    const startPos = state.bMarks[startLine] + state.tShift[startLine]
    const maxPos = state.eMarks[startLine]
    const firstLine = state.src.slice(startPos, maxPos).trim()
    if (!firstLine.startsWith('$$')) return false
    if (silent) return true

    if (firstLine.length > 4 && firstLine.endsWith('$$')) {
      const token = state.push('math_block', 'div', 0)
      token.content = firstLine.slice(2, -2).trim()
      state.line = startLine + 1
      return true
    }

    let nextLine = startLine + 1
    let found = false
    while (nextLine < endLine) {
      const p = state.bMarks[nextLine] + state.tShift[nextLine]
      const m = state.eMarks[nextLine]
      if (state.src.slice(p, m).trim().endsWith('$$')) {
        found = true
        break
      }
      nextLine++
    }
    if (!found) return false

    const lines: string[] = []
    const restFirst = firstLine.slice(2).trim()
    if (restFirst) lines.push(restFirst)
    for (let i = startLine + 1; i < nextLine; i++) {
      lines.push(state.src.slice(state.bMarks[i], state.eMarks[i]))
    }
    const lastLineText = state.src.slice(state.bMarks[nextLine], state.eMarks[nextLine]).trim()
    const beforeEnd = lastLineText.slice(0, -2).trim()
    if (beforeEnd) lines.push(beforeEnd)

    const token = state.push('math_block', 'div', 0)
    token.content = lines.join('\n').trim()
    state.line = nextLine + 1
    return true
  })

  // Inline math: $ ... $
  md.inline.ruler.after('escape', 'math_inline', (state, silent) => {
    const start = state.pos
    if (state.src[start] !== '$') return false
    if (state.src[start + 1] === '$' || state.src[start + 1] === ' ') return false

    let end = start + 1
    while (end < state.posMax) {
      if (state.src[end] === '\\') {
        end += 2
        continue
      }
      if (state.src[end] === '$') break
      if (state.src[end] === '\n') return false
      end++
    }
    if (end >= state.posMax || end === start + 1) return false
    if (state.src[end - 1] === ' ') return false
    if (state.src[end + 1] && /\d/.test(state.src[end + 1])) return false

    const latex = state.src.slice(start + 1, end)
    if (!silent) {
      const token = state.push('math_inline', 'span', 0)
      token.content = latex
    }
    state.pos = end + 1
    return true
  })

  // ==highlight==
  md.inline.ruler.after('emphasis', 'mark_highlight', (state, silent) => {
    const start = state.pos
    if (state.src.slice(start, start + 2) !== '==') return false
    const end = state.src.indexOf('==', start + 2)
    if (end === -1 || end === start + 2) return false
    const inner = state.src.slice(start + 2, end)
    if (inner.includes('\n')) return false
    if (!silent) {
      const token = state.push('mark_highlight', 'mark', 0)
      token.content = inner
    }
    state.pos = end + 2
    return true
  })

  // [[WikiLink]]
  md.inline.ruler.after('mark_highlight', 'wikilink', (state, silent) => {
    const start = state.pos
    if (state.src.slice(start, start + 2) !== '[[') return false
    const end = state.src.indexOf(']]', start + 2)
    if (end === -1 || end === start + 2) return false
    const title = state.src.slice(start + 2, end).trim()
    if (!title || title.includes('\n')) return false
    if (!silent) {
      const token = state.push('wikilink', 'span', 0)
      token.content = title
    }
    state.pos = end + 2
    return true
  })

  // ^superscript^
  md.inline.ruler.after('wikilink', 'sup_inline', (state, silent) => {
    const start = state.pos
    if (state.src[start] !== '^' || state.src[start + 1] === '^' || state.src[start + 1] === ' ') {
      return false
    }
    const end = state.src.indexOf('^', start + 1)
    if (end === -1 || end === start + 1) return false
    const inner = state.src.slice(start + 1, end)
    if (inner.includes('\n') || inner.includes(' ')) return false
    if (!silent) {
      const token = state.push('sup_inline', 'sup', 0)
      token.content = inner
    }
    state.pos = end + 1
    return true
  })

  // ~subscript~
  md.inline.ruler.after('sup_inline', 'sub_inline', (state, silent) => {
    const start = state.pos
    if (
      state.src[start] !== '~' ||
      state.src[start + 1] === '~' ||
      state.src[start - 1] === '~' ||
      state.src[start + 1] === ' '
    ) {
      return false
    }
    const end = state.src.indexOf('~', start + 1)
    if (end === -1 || end === start + 1 || state.src[end + 1] === '~') return false
    const inner = state.src.slice(start + 1, end)
    if (inner.includes('\n') || inner.includes(' ')) return false
    if (!silent) {
      const token = state.push('sub_inline', 'sub', 0)
      token.content = inner
    }
    state.pos = end + 1
    return true
  })

  if (opts.renderMathToHtml) {
    md.renderer.rules.math_block = (tokens, idx) => {
      const expr = tokens[idx].content
      try {
        const rendered = katex.renderToString(expr, {
          displayMode: true,
          throwOnError: false,
          strict: false,
          output: 'mathml'
        })
        return `<div class="math-block">${rendered}</div>\n`
      } catch {
        return `<pre class="math-error">${md.utils.escapeHtml(expr)}</pre>\n`
      }
    }

    md.renderer.rules.math_inline = (tokens, idx) => {
      const expr = tokens[idx].content
      try {
        return katex.renderToString(expr, {
          displayMode: false,
          throwOnError: false,
          strict: false,
          output: 'mathml'
        })
      } catch {
        return `<code>${md.utils.escapeHtml(expr)}</code>`
      }
    }
  }

  md.renderer.rules.mark_highlight = (tokens, idx) =>
    `<mark class="md-highlight">${md.renderInline(tokens[idx].content)}</mark>`

  md.renderer.rules.wikilink = (tokens, idx) => {
    const parsed = parseWikiLinkRaw(tokens[idx].content)
    const label = formatWikiLinkDisplay(tokens[idx].content)
    const escapedTarget = parsed.rawTarget.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    return `<span class="md-wikilink" data-title="${escapedTarget}">${md.utils.escapeHtml(label)}</span>`
  }

  md.renderer.rules.sup_inline = (tokens, idx) =>
    `<sup>${md.utils.escapeHtml(tokens[idx].content)}</sup>`

  md.renderer.rules.sub_inline = (tokens, idx) =>
    `<sub>${md.utils.escapeHtml(tokens[idx].content)}</sub>`
}

function transformExportCallouts(html: string): string {
  const openRe =
    /<blockquote([^>]*)>\s*<p([^>]*)>\[!(NOTE|INFO|ABSTRACT|SUMMARY|TLDR|TODO|TIP|HINT|SUCCESS|CHECK|DONE|IMPORTANT|EXAMPLE|WARNING|ATTENTION|QUESTION|HELP|FAQ|CAUTION|DANGER|ERROR|FAILURE|FAIL|MISSING|BUG)\][+-]?(?:<br\s*\/?>|\n)?/gi
  const tagRe = /<(\/?)blockquote\b[^>]*>/gi
  let out = ''
  let cursor = 0
  let match: RegExpExecArray | null
  while ((match = openRe.exec(html)) !== null) {
    const startIdx = match.index
    if (startIdx < cursor) continue
    tagRe.lastIndex = startIdx + match[0].length
    let depth = 1
    let closeStart = -1
    let closeEnd = -1
    let tagMatch: RegExpExecArray | null
    while ((tagMatch = tagRe.exec(html)) !== null) {
      if (tagMatch[1] === '/') {
        depth--
        if (depth === 0) {
          closeStart = tagMatch.index
          closeEnd = tagRe.lastIndex
          break
        }
      } else {
        depth++
      }
    }
    if (closeStart < 0) continue
    const [, bqAttrs, pAttrs, rawType] = match
    const key = EXPORT_CALLOUT_ALIAS_KEYS[rawType.toUpperCase()] || 'NOTE'
    const meta = EXPORT_CALLOUT_META[key] || EXPORT_CALLOUT_META.NOTE
    const cleanedRest = html.slice(startIdx + match[0].length, closeStart).trimStart()
    out += html.slice(cursor, startIdx)
    out += `<div class="md-callout md-callout-${meta.kind}"${bqAttrs}><div class="md-callout-title">${meta.icon}<span>${meta.label}</span></div><div class="md-callout-body"><p${pAttrs}>${cleanedRest}</div></div>`
    cursor = closeEnd
    openRe.lastIndex = closeEnd
  }
  return cursor === 0 ? html : out + html.slice(cursor)
}

function renderMermaidExportFallbackSvg(code: string, seq: number): string | null {
  try {
    const prepared = preprocessMermaidSource(code)
    if (!prepared) return null
    const parsed = parseMermaidFlowchart(prepared)
    if (!parsed || (parsed.nodes.length === 0 && (parsed.subgraphs?.length ?? 0) === 0)) {
      return null
    }
    return renderFlowchartCanvasSvg(parsed, false, `mv-export-flow-${seq}`)
  } catch {
    return null
  }
}

function createMarkdownRenderer(options?: {
  mermaidImages?: ReadonlyMap<string, Buffer>
  onMermaidRendered?: (key: string) => void
}): MarkdownIt {
  let mermaidFallbackSeq = 0
  const md: MarkdownIt = new MarkdownIt({
    html: true,
    linkify: true,
    typographer: false,
    highlight(str: string, lang: string): string {
      if (lang && hljs.getLanguage(lang)) {
        try {
          return `<pre class="hljs"><code>${hljs.highlight(str, { language: lang, ignoreIllegals: true }).value}</code></pre>`
        } catch {
          // ignore
        }
      }
      return `<pre class="hljs"><code>${md.utils.escapeHtml(str)}</code></pre>`
    }
  })
  md.use(cjkFriendlyEmphasisPlugin)
  md.use(taskLists, { enabled: false, label: true })
  md.use(tableLayoutPlugin)
  md.use(unwrapMarkdownFencePlugin)
  registerMarkVaultMarkdownPlugins(md, { renderMathToHtml: true })

  const defaultFence = md.renderer.rules.fence
  md.renderer.rules.fence = (tokens, idx, mdOptions, env, self) => {
    const token = tokens[idx]
    const lang = (token.info || '').trim().split(/\s+/)[0]?.toLowerCase() ?? ''
    if (lang === 'mermaid') {
      const code = token.content
      const key = normalizeMermaidBlockKey(code)
      const alt = md.utils.escapeHtml(inferMermaidDiagramLabel(code))
      const pngBuf = key ? options?.mermaidImages?.get(key) : undefined
      if (pngBuf && pngBuf.length > 0) {
        options?.onMermaidRendered?.(`mermaid:${key}`)
        return `<div class="mv-mermaid-diagram"><img src="data:image/png;base64,${pngBuf.toString('base64')}" alt="${alt}" /></div>\n`
      }
      const fallbackSvg = renderMermaidExportFallbackSvg(code, ++mermaidFallbackSeq)
      const svgDataUrl = fallbackSvg ? svgMarkupToSafeDataUrl(fallbackSvg) : null
      if (svgDataUrl) {
        options?.onMermaidRendered?.(`mermaid:${key || mermaidFallbackSeq}`)
        return `<div class="mv-mermaid-diagram"><img src="${svgDataUrl}" alt="${alt}" /></div>\n`
      }
    }
    return defaultFence
      ? defaultFence(tokens, idx, mdOptions, env, self)
      : self.renderToken(tokens, idx, mdOptions)
  }

  return md
}

/**
 * Normalize Obsidian image embeds (![[...]]) and un-angled spaced image paths so markdown-it
 * parses every image token reliably during HTML/PDF/DOCX export.
 */
function preprocessMarkdownImagesForRender(md: string): string {
  return rewriteMarkdownImages(md, (img) => {
    if (img.isWikiEmbed) {
      return img.src
    }
    if (!img.isHtml && !img.isRefDef && /[\s()]/.test(img.src) && !/^data:/i.test(img.src)) {
      return img.src
    }
    return null
  })
}

/**
 * Convert legacy .doc binary file to temporary .docx using OS-native or installed tools.
 * - macOS: built-in /usr/bin/textutil (zero extra setup!)
 * - Windows: tries LibreOffice soffice, then Word COM via PowerShell
 */
async function convertLegacyDocToDocx(docFilePath: string): Promise<{ tmpDocx: string; cleanup: () => void }> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-doc-'))
  const baseName = path.basename(docFilePath, path.extname(docFilePath))
  const tmpDocx = path.join(tmpDir, `${baseName}.docx`)
  const cleanup = () => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }

  try {
    if (process.platform === 'darwin') {
      await execFileAsync('/usr/bin/textutil', ['-convert', 'docx', docFilePath, '-output', tmpDocx], {
        timeout: 30000
      })
      if (fs.existsSync(tmpDocx)) {
        return { tmpDocx, cleanup }
      }
      throw new Error('textutil 转换 .doc 失败，未生成输出文件')
    }

    if (process.platform === 'win32') {
      const libreOfficePaths = [
        process.env.ProgramW6432,
        process.env.ProgramFiles,
        process.env['ProgramFiles(x86)']
      ].flatMap((dir) => dir ? [path.join(dir, 'LibreOffice', 'program')] : [])
      const installed = ['soffice.com', 'soffice.exe']
        .flatMap((name) => libreOfficePaths.map((dir) => path.join(dir, name)))
        .find((candidate) => fs.existsSync(candidate))
      for (const soffice of installed ? [installed] : ['soffice.com', 'soffice.exe']) {
        try {
          await execFileAsync(
            soffice,
            [
              `-env:UserInstallation=${pathToFileURL(path.join(tmpDir, 'lo-profile')).href}`,
              '--headless', '--convert-to', 'docx', '--outdir', tmpDir, docFilePath
            ],
            { timeout: 45000, windowsHide: true }
          )
          if (fs.existsSync(tmpDocx)) return { tmpDocx, cleanup }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
        }
        break
      }

      try {
        const psScript = [
          "$ErrorActionPreference = 'Stop'",
          '$word = New-Object -ComObject Word.Application',
          'try {',
          '  $word.Visible = $false',
          '  $word.AutomationSecurity = 3',
          '  $word.DisplayAlerts = 0',
          '  $doc = $word.Documents.Open($env:MV_DOC_IN, $false, $true, $false)',
          '  try { $doc.SaveAs2($env:MV_DOC_OUT, 12) } finally { $doc.Close(0) }',
          '} finally { $word.Quit(0) }'
        ].join('\n')
        const encodedScript = Buffer.from(psScript, 'utf16le').toString('base64')
        await execFileAsync(resolveWindowsPowerShellPath(), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedScript], {
          timeout: 45000,
          windowsHide: true,
          env: {
            ...process.env,
            MV_DOC_IN: docFilePath,
            MV_DOC_OUT: tmpDocx
          }
        })
        if (fs.existsSync(tmpDocx)) {
          return { tmpDocx, cleanup }
        }
      } catch {
        // fall through
      }

      throw new Error(
        'Windows 下直接导入旧版 .doc 需要本机安装 Microsoft Word 或 LibreOffice，建议在 Word 中另存为 .docx 后再导入。'
      )
    }

    // Linux fallback: LibreOffice
    await execFileAsync(
      'soffice',
      ['--headless', '--convert-to', 'docx', '--outdir', tmpDir, docFilePath],
      { timeout: 45000 }
    )
    if (fs.existsSync(tmpDocx)) {
      return { tmpDocx, cleanup }
    }
    throw new Error('请安装 LibreOffice 或将 .doc 另存为 .docx 后导入。')
  } catch (err) {
    cleanup()
    throw err
  }
}

type FolderIdTarget = string | null | (() => string | null)

function toImportedFolderOption(target: FolderIdTarget): {
  folderId?: string | null
  resolveFolderId?: () => string | null
} {
  return typeof target === 'function' ? { resolveFolderId: target } : { folderId: target }
}

function dedupeInputPaths(paths: string[]): { unique: string[]; duplicateCount: number } {
  const seen = new Set<string>()
  const unique: string[] = []
  let duplicateCount = 0
  const caseInsensitiveFs = process.platform === 'darwin' || process.platform === 'win32'
  for (const fp of paths) {
    const resolved = path.resolve(fp)
    const key = caseInsensitiveFs ? resolved.normalize('NFC').toLowerCase() : resolved
    if (seen.has(key)) {
      duplicateCount++
    } else {
      seen.add(key)
      unique.push(fp)
    }
  }
  return { unique, duplicateCount }
}

interface ImportDedupContext {
  session: ImportDedupSession
  companionKeys?: Set<string>
  onUpgradedNote?: (note: Note) => void
}

function getImportFormatFromExt(ext: string): ImportSourceFormat {
  switch (ext.toLowerCase()) {
    case '.md':
    case '.markdown':
      return 'markdown'
    case '.docx':
    case '.doc':
      return 'word'
    case '.html':
    case '.htm':
      return 'html'
    case '.rtf':
      return 'rtf'
    case '.pdf':
      return 'pdf'
    case '.xlsx':
    case '.xls':
    case '.csv':
    case '.tsv':
      return 'spreadsheet'
    default:
      return 'text'
  }
}

function getImportFormatPriority(fileName: string): number {
  const ext = path.extname(fileName).toLowerCase()
  switch (ext) {
    case '.md':
    case '.markdown':
      return 0
    case '.docx':
    case '.doc':
      return 1
    case '.html':
    case '.htm':
      return 2
    case '.rtf':
      return 3
    case '.pdf':
      return 4
    case '.xlsx':
    case '.xls':
    case '.csv':
    case '.tsv':
      return 5
    default:
      return 6
  }
}

function compareImportEntryNames(aName: string, bName: string): number {
  const aBase = path.basename(aName, path.extname(aName)).normalize('NFC')
  const bBase = path.basename(bName, path.extname(bName)).normalize('NFC')
  const baseCmp = aBase.localeCompare(bBase, 'zh-CN', { numeric: true })
  if (baseCmp !== 0) return baseCmp
  const prioCmp = getImportFormatPriority(aName) - getImportFormatPriority(bName)
  if (prioCmp !== 0) return prioCmp
  return aName.localeCompare(bName, 'zh-CN', { numeric: true })
}

function compareImportDirents(a: fs.Dirent, b: fs.Dirent): number {
  if (a.isFile() && b.isFile()) {
    return compareImportEntryNames(a.name, b.name)
  }
  return a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
}

function getFileCompanionKey(filePath: string): string {
  const ext = path.extname(filePath)
  const dir = path.resolve(path.dirname(filePath))
  const baseKey = path.basename(filePath, ext).normalize('NFC').trim().toLowerCase()
  return `${dir}\0${baseKey}`
}

function buildCrossFormatCompanionKeys(filePaths: string[]): Set<string> {
  const formatsByKey = new Map<string, Set<ImportSourceFormat>>()
  for (const fp of filePaths) {
    const key = getFileCompanionKey(fp)
    const fmt = getImportFormatFromExt(path.extname(fp))
    let set = formatsByKey.get(key)
    if (!set) {
      set = new Set<ImportSourceFormat>()
      formatsByKey.set(key, set)
    }
    set.add(fmt)
  }
  const companionKeys = new Set<string>()
  for (const [key, formats] of formatsByKey) {
    if (formats.size >= 2) companionKeys.add(key)
  }
  return companionKeys
}

function hasCrossFormatCompanionFile(
  filePath: string,
  dedupContext?: ImportDedupContext
): boolean {
  return Boolean(dedupContext?.companionKeys?.has(getFileCompanionKey(filePath)))
}

function createScopedDedupContext(
  parent: ImportDedupContext | undefined,
  importedNotes: ImportResult['importedNotes'],
  extraCompanionKeys?: Iterable<string>
): ImportDedupContext {
  const session: ImportDedupSession = parent?.session ?? { createdNotes: new Map() }
  const companionKeys = new Set<string>(parent?.companionKeys ?? [])
  if (extraCompanionKeys) {
    for (const k of extraCompanionKeys) companionKeys.add(k)
  }
  return {
    session,
    companionKeys,
    onUpgradedNote: (upgraded: Note) => {
      const idx = importedNotes.findIndex((n) => n.id === upgraded.id)
      if (idx >= 0) importedNotes[idx] = upgraded
      parent?.onUpgradedNote?.(upgraded)
    }
  }
}

/**
 * Import one or more Word documents (.docx / .doc) into the Vault as Markdown notes,
 * extracting all embedded images into Vault/assets/ with POSIX relative paths.
 */
export async function importWordFiles(
  db: VaultDatabase,
  filePaths: string[],
  targetFolderId: FolderIdTarget = null,
  onProgress?: ImportProgressCallback,
  dedupContext?: ImportDedupContext
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []
  let skippedDuplicates = 0
  let extractedImages = 0

  const turndown = createTurndown()
  const total = filePaths.length
  const maybeYield = createYieldClock()

  for (let i = 0; i < filePaths.length; i++) {
    const filePath = filePaths[i]
    const fileName = path.basename(filePath)
    onProgress?.({
      phase: 'importing',
      label: '正在导入 Word 文档…',
      currentItem: fileName,
      percent: total > 0 ? Math.round((i / total) * 100) : 0,
      completed: i,
      total,
      importedNotes: importedNotes.length,
      importedFolders: 0,
      extractedImages,
      warningsCount: warnings.length
    })
    const ext = path.extname(filePath).toLowerCase()
    const rawTitle = path.basename(filePath, path.extname(filePath))
    let docxPath = filePath
    let cleanup: (() => void) | null = null

    try {
      if (ext === '.doc') {
        const converted = await convertLegacyDocToDocx(filePath)
        docxPath = converted.tmpDocx
        cleanup = converted.cleanup
      } else if (ext !== '.docx') {
        warnings.push(`跳过不支持的文件格式: ${fileName}`)
        continue
      }

      const fileBuffer = fs.readFileSync(docxPath)
      let imageIndex = 0
      let fileImages = 0
      const result = await mammoth.convertToHtml(
        { buffer: fileBuffer },
        {
          styleMap: WORD_MAMMOTH_STYLE_MAP,
          convertImage: mammoth.images.imgElement(async (image) => {
            imageIndex++
            const imgBuf = await image.readAsBuffer()
            const mime = sniffImageMime(imgBuf, image.contentType)
            const imgExt = extFromMimeType(mime)
            if (imgExt === 'bin') {
              warnings.push(`[${fileName}] 跳过浏览器无法显示的图片格式 (${image.contentType || '未知'})`)
              return { src: '' }
            }
            const att = db.saveAttachmentBuffer(
              imgBuf,
              `${sanitizeFileName(rawTitle)}-img-${imageIndex}.${imgExt}`,
              mime
            )
            fileImages++
            return { src: att.relPath }
          })
        }
      )

      for (const msg of result.messages) {
        if (
          msg.type === 'warning' &&
          !/^Unrecognised (?:paragraph|run) style:/i.test(msg.message)
        ) {
          warnings.push(`[${fileName}] ${msg.message}`)
        }
      }

      let markdown = turndown.turndown(result.value || '')
      markdown = markdown.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()

      let upgradedInPlace = false
      const note = db.createImportedNote({
        ...toImportedFolderOption(targetFolderId),
        title: rawTitle || '导入的 Word 文档',
        contentMd: markdown,
        sourceFormat: 'word',
        hasCrossFormatCompanion: hasCrossFormatCompanionFile(filePath, dedupContext),
        dedupSession: dedupContext?.session,
        onUpgradedNote: (upgraded) => {
          upgradedInPlace = true
          dedupContext?.onUpgradedNote?.(upgraded)
        }
      })
      if (note) {
        importedNotes.push(note)
        extractedImages += fileImages
      } else {
        skippedDuplicates++
        if (upgradedInPlace) extractedImages += fileImages
      }
    } catch (err) {
      warnings.push(
        `导入 ${fileName} 失败: ${err instanceof Error ? err.message : String(err)}`
      )
    } finally {
      cleanup?.()
    }

    onProgress?.({
      phase: 'importing',
      label: '正在导入 Word 文档…',
      currentItem: fileName,
      percent: total > 0 ? Math.round(((i + 1) / total) * 100) : 100,
      completed: i + 1,
      total,
      importedNotes: importedNotes.length,
      importedFolders: 0,
      extractedImages,
      warningsCount: warnings.length
    })
    await maybeYield()
  }

  return {
    importedNotes,
    importedFolders: 0,
    extractedImages,
    skippedDuplicates,
    warnings
  }
}

interface ParsedFrontmatter {
  title?: string
  tags: string[]
  pinned?: boolean
  favorite?: boolean
  createdAt?: number
  body: string
}

function isValidYamlFrontmatterBlock(yamlBlock: string): boolean {
  const lines = yamlBlock.split('\n')
  let hasKeyValue = false
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    // Indented lines (nested YAML objects, multi-line strings, list items) are valid
    if (/^[ \t]+/.test(line)) continue
    // Top-level YAML list items
    if (/^-\s+/.test(trimmed)) continue
    // Top-level YAML key: value (keys must not contain spaces or Markdown syntax)
    if (/^[a-zA-Z0-9_.\u4e00-\u9fff-]+\s*:/.test(trimmed)) {
      hasKeyValue = true
      continue
    }
    // YAML comment (must not be a Markdown heading unless we already saw valid YAML keys)
    if (trimmed.startsWith('#') && !/^#{1,6}\s+/.test(trimmed)) continue
    return false
  }
  return hasKeyValue
}

export function parseYamlFrontmatter(rawMd: string): ParsedFrontmatter {
  const normalized = rawMd.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const match = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(normalized)
  if (!match || !isValidYamlFrontmatterBlock(match[1])) {
    return { tags: [], body: normalized }
  }

  const yamlBlock = match[1]
  const body = normalized.slice(match[0].length)
  const result: ParsedFrontmatter = { tags: [], body }

  const unquoteYamlScalar = (raw: string): string => {
    const trimmed = raw.trim()
    if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
      return trimmed.slice(1, -1).replace(/\\(["\\])/g, '$1')
    }
    if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
      return trimmed.slice(1, -1).replace(/''/g, "'")
    }
    return trimmed
  }

  const cleanTag = (raw: string) =>
    unquoteYamlScalar(raw)
      .replace(/^#+/, '')
      .trim()

  const lines = yamlBlock.split('\n')
  let inTagsList = false
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    if (inTagsList && trimmed.startsWith('- ')) {
      const val = cleanTag(trimmed.slice(2))
      if (val) result.tags.push(val)
      continue
    } else if (!trimmed.startsWith('- ')) {
      inTagsList = false
    }

    const kv = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(trimmed)
    if (!kv) continue
    const key = kv[1].toLowerCase()
    const rawVal = kv[2].trim()

    if (key === 'title') {
      result.title = unquoteYamlScalar(rawVal)
    } else if (key === 'pinned') {
      result.pinned = rawVal.toLowerCase() === 'true'
    } else if (key === 'favorite') {
      result.favorite = rawVal.toLowerCase() === 'true'
    } else if (key === 'created_at' || key === 'date' || key === 'created') {
      const parsed = Date.parse(unquoteYamlScalar(rawVal))
      if (!Number.isNaN(parsed)) result.createdAt = parsed
    } else if (key === 'tags' || key === 'tag') {
      if (!rawVal) {
        inTagsList = true
      } else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
        const inner = rawVal.slice(1, -1)
        const parts = inner.split(',').map(cleanTag).filter(Boolean)
        result.tags.push(...parts)
      } else if (rawVal.includes(',')) {
        const parts = rawVal.split(',').map(cleanTag).filter(Boolean)
        result.tags.push(...parts)
      } else {
        const val = cleanTag(rawVal)
        if (val) result.tags.push(val)
      }
    }
  }
  return result
}

async function readTextFileSmart(filePath: string): Promise<string> {
  const buf = await fs.promises.readFile(filePath)
  // SQL Server 等工具可将脚本导出为带 BOM 的 UTF-16 文本。
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf)
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    try {
      return new TextDecoder('gb18030').decode(buf)
    } catch {
      return buf.toString('utf8')
    }
  }
}

function findImageByBaseName(sourceRoot: string, targetName: string): string | null {
  const lower = targetName.toLowerCase()
  const walk = (dir: string, depth: number): string | null => {
    if (depth > 8) return null
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return null
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === '__MACOSX') continue
      const full = path.join(dir, e.name)
      if (e.isFile() && e.name.toLowerCase() === lower) {
        return full
      }
      if (e.isDirectory()) {
        const found = walk(full, depth + 1)
        if (found) return found
      }
    }
    return null
  }
  return walk(sourceRoot, 0)
}

function importDataUriImage(db: VaultDatabase, dataUri: string, baseName = 'embedded') {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(dataUri.trim())
  if (!match) {
    throw new Error('不支持的内联图片格式')
  }
  const declaredMime = match[1].toLowerCase()
  const base64Body = match[2].replace(/\s+/g, '')
  const estimatedBytes = Math.ceil((base64Body.length * 3) / 4)
  if (estimatedBytes > MAX_IMPORTED_IMAGE_BYTES) {
    throw new Error('内联图片超过大小限制')
  }
  const buf = Buffer.from(base64Body, 'base64')
  if (buf.length === 0 || buf.length > MAX_IMPORTED_IMAGE_BYTES) {
    throw new Error('内联图片内容无效或超过大小限制')
  }
  const mime = sniffImageMime(buf, declaredMime)
  const ext = extFromMimeType(mime)
  if (ext === 'bin') {
    throw new Error('不支持的内联图片类型')
  }
  return db.saveAttachmentBuffer(buf, `${sanitizeFileName(baseName, 'embedded')}.${ext}`, mime)
}

async function importSingleTextFile(
  db: VaultDatabase,
  filePath: string,
  targetFolderId: FolderIdTarget,
  options: { localizeRemoteImages?: boolean },
  warnings: string[],
  sourceRoot = path.dirname(filePath),
  isFolderOrZipScope = path.resolve(sourceRoot) !== path.resolve(path.dirname(filePath)),
  dedupContext?: ImportDedupContext
): Promise<{ note: Note | null; extractedImages: number }> {
  const raw = await readTextFileSmart(filePath)
  const extension = path.extname(filePath)
  const fileBaseName = path.basename(filePath, extension).normalize('NFC')
  const sourceFormat = getImportFormatFromExt(extension)
  const hasCompanion = hasCrossFormatCompanionFile(filePath, dedupContext)
  if (extension.toLowerCase() === '.sql') {
    const note = db.createImportedNote({
      ...toImportedFolderOption(targetFolderId),
      title: fileBaseName,
      contentMd: formatFencedCode('sql', raw).trim(),
      sourceFormat,
      hasCrossFormatCompanion: hasCompanion,
      dedupSession: dedupContext?.session,
      onUpgradedNote: dedupContext?.onUpgradedNote
    })
    return { note, extractedImages: 0 }
  }

  const parsed = parseYamlFrontmatter(raw)
  const title = (parsed.title || fileBaseName || '无标题笔记').normalize('NFC')
  const sourceDir = path.dirname(filePath)

  let content = parsed.body
  let extractedImages = 0
  const images = findMarkdownImages(content)
  const resolvedCache = new Map<string, string>()
  const replacementsByStart = new Map<number, string>()

  for (const img of images) {
    const rawSrc = img.src.trim()
    if (!rawSrc) continue

    const cachedRel = resolvedCache.get(rawSrc)
    if (cachedRel) {
      replacementsByStart.set(img.start, cachedRel)
      continue
    }

    // Embedded Base64 image -> extract & deduplicate into Vault/assets/
    if (/^data:image\//i.test(rawSrc)) {
      try {
        const att = importDataUriImage(db, rawSrc, fileBaseName)
        extractedImages++
        resolvedCache.set(rawSrc, att.relPath)
        replacementsByStart.set(img.start, att.relPath)
      } catch {
        // Leave original inline data URI untouched if invalid
      }
      continue
    }
    if (rawSrc.startsWith('data:')) continue

    // Remote image localization (optional)
    if (/^https?:\/\//i.test(rawSrc)) {
      if (!options.localizeRemoteImages) continue
      try {
        const att = await downloadImportedImage(db, rawSrc)
        extractedImages++
        resolvedCache.set(rawSrc, att.relPath)
        replacementsByStart.set(img.start, att.relPath)
      } catch {
        warnings.push(`下载网络图片失败，已保留原链接: ${rawSrc}`)
      }
      continue
    }

    try {
      const att = importLocalImage(db, rawSrc, sourceDir, sourceRoot, {
        allowRootRelative: isFolderOrZipScope,
        allowWikiLookup: Boolean(img.isWikiEmbed)
      })
      extractedImages++
      resolvedCache.set(rawSrc, att.relPath)
      replacementsByStart.set(img.start, att.relPath)
    } catch {
      // Fallback: if this is a re-imported MarkVault note whose assets/ already exist in the current vault, preserve cleanly.
      const existingVaultAsset = normalizeVaultAssetRef(rawSrc)
      if (existingVaultAsset && db.hasRegisteredAttachmentPath(existingVaultAsset)) {
        resolvedCache.set(rawSrc, existingVaultAsset)
        replacementsByStart.set(img.start, existingVaultAsset)
      } else {
        warnings.push(`跳过无法安全读取的本地图片: ${rawSrc}`)
      }
    }
  }

  if (replacementsByStart.size > 0) {
    content = rewriteMarkdownImages(content, (img) => replacementsByStart.get(img.start) ?? null)
  }

  let upgradedInPlace = false
  const note = db.createImportedNote({
    ...toImportedFolderOption(targetFolderId),
    title,
    contentMd: content.trim(),
    isPinned: parsed.pinned,
    isFavorite: parsed.favorite,
    createdAt: parsed.createdAt,
    sourceFormat,
    hasCrossFormatCompanion: hasCompanion,
    dedupSession: dedupContext?.session,
    onUpgradedNote: (upgraded) => {
      upgradedInPlace = true
      dedupContext?.onUpgradedNote?.(upgraded)
    }
  })

  if (!note) return { note: null, extractedImages: upgradedInPlace ? extractedImages : 0 }

  for (const tagName of parsed.tags) {
    try {
      const tag = db.createOrGetTag(tagName)
      db.addTagToNote(note.id, tag.id)
    } catch {
      // ignore empty tags
    }
  }

  return { note: db.getNote(note.id)!, extractedImages }
}

const MAX_IMPORTED_IMAGE_BYTES = 25 * 1024 * 1024

function importLocalImage(
  db: VaultDatabase,
  src: string,
  sourceDir: string,
  sourceRoot = sourceDir,
  opts: { allowRootRelative?: boolean; allowWikiLookup?: boolean } = {}
) {
  const withoutQueryHash = src.split(/[?#]/, 1)[0].trim()
  const relativeSrc = decodeSafe(withoutQueryHash).replace(/\\/g, '/')
  if (/^[a-z][a-z\d+.-]*:/i.test(relativeSrc)) {
    throw new Error('导入图片必须使用相对路径')
  }

  let candidateFullPath: string | null = null

  if (path.posix.isAbsolute(relativeSrc)) {
    if (!opts.allowRootRelative) {
      throw new Error('导入图片必须使用相对路径')
    }
    const stripped = relativeSrc.replace(/^\/+/, '')
    if (!stripped) throw new Error('导入图片路径无效')
    candidateFullPath = resolveInsideVault(sourceRoot, stripped)
  } else {
    // 1. Try relative to current note's directory
    try {
      const rel = path.relative(sourceRoot, path.resolve(sourceDir, relativeSrc))
      const resolved = resolveInsideVault(sourceRoot, rel)
      if (fs.existsSync(resolved)) {
        candidateFullPath = resolved
      }
    } catch {
      // Fall through to root-relative / wiki lookup below
    }

    // 2. For Obsidian/folder imports: try relative to sourceRoot (e.g. `assets/pic.png` from a subfolder)
    if (!candidateFullPath && path.resolve(sourceRoot) !== path.resolve(sourceDir)) {
      try {
        const cleanedRel = relativeSrc.replace(/^\.\//, '')
        const resolved = resolveInsideVault(sourceRoot, cleanedRel)
        if (fs.existsSync(resolved)) {
          candidateFullPath = resolved
        }
      } catch {
        // ignore
      }
    }

    // 3. For Obsidian ![[pic.png]] embeds: search inside sourceRoot by basename
    if (!candidateFullPath && opts.allowWikiLookup && !relativeSrc.includes('/')) {
      const found = findImageByBaseName(sourceRoot, relativeSrc)
      if (found) {
        const rel = path.relative(sourceRoot, found)
        candidateFullPath = resolveInsideVault(sourceRoot, rel)
      }
    }
  }

  if (!candidateFullPath) {
    throw new Error('导入的本地图片不存在或路径不安全')
  }

  const mime = mimeTypeFromExt(path.extname(candidateFullPath))
  const entry = fs.lstatSync(candidateFullPath)
  if (
    !mime.startsWith('image/') ||
    !entry.isFile() ||
    entry.nlink > 1 ||
    entry.size > MAX_IMPORTED_IMAGE_BYTES
  ) {
    throw new Error('导入的本地图片格式、路径或大小不受支持')
  }
  return db.saveAttachmentBuffer(fs.readFileSync(candidateFullPath), path.basename(candidateFullPath), mime)
}

async function downloadImportedImage(db: VaultDatabase, url: string) {
  const guardedFetch = networkGuard.wrapFetch('import-image', (input, init) => globalThis.fetch(input, init))
  const response = await guardedFetch(url, { signal: AbortSignal.timeout(10_000) })
  const mime = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() ?? ''
  const ext = extFromMimeType(mime)
  if (!response.ok || !response.body || ext === 'bin' ||
      Number(response.headers.get('content-length')) > MAX_IMPORTED_IMAGE_BYTES) {
    await response.body?.cancel()
    throw new Error('远程图片的格式或大小不受支持')
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_IMPORTED_IMAGE_BYTES) throw new Error('远程图片超过大小限制')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }

  const pathname = new URL(response.url || url).pathname
  const name = path.basename(pathname, path.extname(pathname))
  return db.saveAttachmentBuffer(Buffer.concat(chunks, size), `${name || 'remote'}.${ext}`, mime)
}

/**
 * Import Markdown, plain text, JSON or SQL files as notes.
 */
export async function importMarkdownFiles(
  db: VaultDatabase,
  filePaths: string[],
  targetFolderId: string | null = null,
  options: {
    localizeRemoteImages?: boolean
    onProgress?: ImportProgressCallback
    dedupContext?: ImportDedupContext
  } = {}
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []
  let skippedDuplicates = 0
  let extractedImages = 0
  const total = filePaths.length
  const maybeYield = createYieldClock()
  const dedupContext = createScopedDedupContext(
    options.dedupContext,
    importedNotes,
    buildCrossFormatCompanionKeys(filePaths)
  )

  for (let i = 0; i < filePaths.length; i++) {
    const filePath = filePaths[i]
    const fileName = path.basename(filePath)
    options.onProgress?.({
      phase: 'importing',
      label: '正在导入文本文件…',
      currentItem: fileName,
      percent: total > 0 ? Math.round((i / total) * 100) : 0,
      completed: i,
      total,
      importedNotes: importedNotes.length,
      importedFolders: 0,
      extractedImages,
      warningsCount: warnings.length
    })
    try {
      const res = await importSingleTextFile(
        db,
        filePath,
        targetFolderId,
        options,
        warnings,
        path.dirname(filePath),
        false,
        dedupContext
      )
      if (res.note) importedNotes.push(res.note)
      else skippedDuplicates++
      extractedImages += res.extractedImages
    } catch (err) {
      warnings.push(
        `导入 ${fileName} 失败: ${err instanceof Error ? err.message : String(err)}`
      )
    }
    options.onProgress?.({
      phase: 'importing',
      label: '正在导入文本文件…',
      currentItem: fileName,
      percent: total > 0 ? Math.round(((i + 1) / total) * 100) : 100,
      completed: i + 1,
      total,
      importedNotes: importedNotes.length,
      importedFolders: 0,
      extractedImages,
      warningsCount: warnings.length
    })
    await maybeYield()
  }

  return { importedNotes, importedFolders: 0, extractedImages, skippedDuplicates, warnings }
}

/**
 * Import supported documents recursively, preserving their folder hierarchy and referenced images.
 * Scan each directory once and keep only eligible file paths in the import plan.
 */
export async function importMarkdownFolder(
  db: VaultDatabase,
  dirPath: string,
  targetFolderId: string | null = null,
  options: {
    localizeRemoteImages?: boolean
    onProgress?: ImportProgressCallback
    dedupContext?: ImportDedupContext
  } = {}
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []
  let skippedDuplicates = 0
  let extractedImages = 0
  const folderIds = new Map<string, string | null>()
  let importedFolders = 0
  const countCreatedFolder = () => { importedFolders++ }
  const maybeYield = createYieldClock()

  const sourceRoot = path.resolve(dirPath)
  const rootName = path.basename(sourceRoot) || '导入的文件夹'
  options.onProgress?.({
    phase: 'preparing',
    label: '正在扫描文件夹…',
    currentItem: rootName,
    percent: null,
    completed: 0,
    total: 0,
    importedNotes: 0,
    importedFolders: 0,
    extractedImages: 0,
    warningsCount: 0
  })

  const files: string[] = []
  const scan = async (currentDir: string): Promise<void> => {
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(currentDir, { withFileTypes: true })
    } catch (err) {
      warnings.push(`无法读取文件夹 ${path.relative(sourceRoot, currentDir) || rootName}: ${err instanceof Error ? err.message : String(err)}`)
      return
    }
    entries.sort(compareImportDirents)
    for (const entry of entries) {
      if (isIgnoredImportFileName(entry.name)) continue
      const fullPath = path.join(currentDir, entry.name)
      if (entry.isDirectory()) await scan(fullPath)
      else if (entry.isFile() && isImportableFolderDocExt(path.extname(entry.name))) files.push(fullPath)
      await maybeYield()
    }
  }

  await scan(sourceRoot)
  const totalFiles = files.length
  if (!totalFiles) return { importedNotes, importedFolders: 0, extractedImages, skippedDuplicates, warnings }

  const dedupContext = createScopedDedupContext(
    options.dedupContext,
    importedNotes,
    buildCrossFormatCompanionKeys(files)
  )

  const resolveFolderId = (directory: string): string | null => {
    if (folderIds.has(directory)) return folderIds.get(directory)!
    const isRoot = directory === sourceRoot
    const parentId = isRoot ? targetFolderId : resolveFolderId(path.dirname(directory))
    const id = db.findOrCreateFolderPath([isRoot ? rootName : path.basename(directory)], parentId, countCreatedFolder)
    folderIds.set(directory, id)
    return id
  }

  const reportProgress = (filePath: string, completed: number) => {
    options.onProgress?.({
      phase: 'importing',
      label: '正在导入文件夹文档…',
      currentItem: path.relative(sourceRoot, filePath).split(path.sep).join('/'),
      percent: Math.round((completed / totalFiles) * 100),
      completed,
      total: totalFiles,
      importedNotes: importedNotes.length,
      importedFolders,
      extractedImages,
      warningsCount: warnings.length
    })
  }

  for (let i = 0; i < files.length; i++) {
    const filePath = files[i]
    reportProgress(filePath, i)
    const result = await importFolderDocument(
      db,
      filePath,
      () => resolveFolderId(path.dirname(filePath)),
      sourceRoot,
      options,
      dedupContext
    )
    importedNotes.push(...result.importedNotes)
    extractedImages += result.extractedImages
    skippedDuplicates += result.skippedDuplicates
    warnings.push(...result.warnings)
    reportProgress(filePath, i + 1)
    await maybeYield()
  }

  return { importedNotes, importedFolders, extractedImages, skippedDuplicates, warnings }
}

// ==================== Export Engine ====================

const TRANSPARENT_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

function escapeYamlDoubleQuoted(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ')
}

function buildNoteMarkdownWithFrontmatter(note: Note, contentOverride?: string): string {
  const fmLines = [
    '---',
    `title: "${escapeYamlDoubleQuoted(note.title)}"`,
    `tags: [${note.tags.map((t) => `"${escapeYamlDoubleQuoted(t.name)}"`).join(', ')}]`,
    ...(note.isPinned ? ['pinned: true'] : []),
    ...(note.isFavorite ? ['favorite: true'] : []),
    `created_at: "${new Date(note.createdAt).toISOString()}"`,
    `updated_at: "${new Date(note.updatedAt).toISOString()}"`,
    '---',
    ''
  ]
  const body = contentOverride !== undefined ? contentOverride : note.contentMd
  return `${fmLines.join('\n')}\n${body}\n`
}

interface ResolvedImageData {
  buffer: Buffer
  mime: string
  relPath?: string
}

function resolveVaultOrInlineImageData(db: VaultDatabase, rawSrc: string): ResolvedImageData | null {
  const trimmed = rawSrc.trim()
  if (!trimmed) return null

  const dataMatch = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(trimmed)
  if (dataMatch) {
    const base64Body = dataMatch[2].replace(/\s+/g, '')
    const estimatedBytes = Math.ceil((base64Body.length * 3) / 4)
    if (estimatedBytes <= 0 || estimatedBytes > MAX_IMPORTED_IMAGE_BYTES) return null
    const buffer = Buffer.from(base64Body, 'base64')
    if (buffer.length === 0 || buffer.length > MAX_IMPORTED_IMAGE_BYTES) return null
    const mime = sniffImageMime(buffer, dataMatch[1])
    return extFromMimeType(mime) === 'bin' ? null : { buffer, mime }
  }

  const relPath = normalizeVaultAssetRef(trimmed)
  if (!relPath) return null
  try {
    const fullPath = resolveVaultAssetPath(db.paths.root, relPath)
    const stat = fs.lstatSync(fullPath, { throwIfNoEntry: false })
    if (!stat?.isFile() || stat.size === 0 || stat.size > MAX_IMPORTED_IMAGE_BYTES) return null
    const buffer = fs.readFileSync(fullPath)
    const mime = sniffImageMime(buffer, mimeTypeFromExt(path.extname(fullPath)))
    if (!mime.startsWith('image/')) return null
    return { buffer, mime, relPath }
  } catch {
    return null
  }
}

function computeScaledDocxDimensions(
  natural: { width: number; height: number } | null,
  rawWidthAttr?: string,
  rawHeightAttr?: string,
  maxWidthPx = 560,
  maxHeightPx = 720
): { width: number; height: number } {
  const natW = natural && natural.width > 0 ? natural.width : 480
  const natH = natural && natural.height > 0 ? natural.height : 320
  const aspect = natH / natW

  let targetW = Math.min(natW, maxWidthPx)
  let targetH = Math.round(targetW * aspect)

  const trimmedW = (rawWidthAttr || '').trim()
  if (trimmedW) {
    const pctMatch = /^(\d+(?:\.\d+)?)%$/.exec(trimmedW)
    const pxMatch = /^(\d+(?:\.\d+)?)(?:px)?$/i.exec(trimmedW)
    if (pctMatch) {
      const pct = Math.max(5, Math.min(100, Number(pctMatch[1])))
      targetW = Math.round((maxWidthPx * pct) / 100)
      targetH = Math.round(targetW * aspect)
    } else if (pxMatch) {
      const px = Math.max(16, Number(pxMatch[1]))
      targetW = Math.min(px, maxWidthPx)
      targetH = Math.round(targetW * aspect)
    }
  }

  const trimmedH = (rawHeightAttr || '').trim()
  if (trimmedH && !trimmedW) {
    const pxH = /^(\d+(?:\.\d+)?)(?:px)?$/i.exec(trimmedH)
    if (pxH) {
      targetH = Math.max(16, Math.min(Number(pxH[1]), maxHeightPx))
      targetW = Math.round(targetH / aspect)
    }
  }

  if (targetW > maxWidthPx) {
    const ratio = maxWidthPx / targetW
    targetW = maxWidthPx
    targetH = Math.round(targetH * ratio)
  }
  if (targetH > maxHeightPx) {
    const ratio = maxHeightPx / targetH
    targetH = maxHeightPx
    targetW = Math.round(targetW * ratio)
  }

  return {
    width: Math.max(16, Math.round(targetW)),
    height: Math.max(16, Math.round(targetH))
  }
}

export interface MarkdownExportOptions {
  includeAssets?: boolean
  inlineAssets?: boolean
  /** Optional rendered PNG buffers keyed by `normalizeMermaidBlockKey(code)` to turn ```mermaid blocks into 1:1 images on export */
  mermaidImages?: ReadonlyMap<string, Buffer>
}

export interface MarkdownExportResult {
  assetCount: number
  missingAssets: string[]
}

/**
 * Export a single note to a .md file (either copying referenced assets beside it,
 * or inlining vault images as Base64 data URIs for self-contained single-file export/copy).
 */
export function exportNoteToMarkdownFile(
  db: VaultDatabase,
  noteId: string,
  outputFilePath: string,
  includeAssetsOrOptions: boolean | MarkdownExportOptions = true
): MarkdownExportResult {
  const note = db.getNote(noteId)
  if (!note) throw new Error('笔记不存在')

  const opts: MarkdownExportOptions =
    typeof includeAssetsOrOptions === 'boolean'
      ? { includeAssets: includeAssetsOrOptions, inlineAssets: false }
      : {
          includeAssets: includeAssetsOrOptions.includeAssets ?? !includeAssetsOrOptions.inlineAssets,
          inlineAssets: Boolean(includeAssetsOrOptions.inlineAssets),
          mermaidImages: includeAssetsOrOptions.mermaidImages
        }

  const exportedAssets = new Set<string>()
  const missingAssets: string[] = []
  let contentOut = note.contentMd

  if (opts.inlineAssets) {
    const dataUriCache = new Map<string, string | null>()
    contentOut = rewriteMarkdownImages(note.contentMd, (img) => {
      const rel = normalizeVaultAssetRef(img.src)
      if (!rel) return null
      if (!dataUriCache.has(rel)) {
        const resolved = resolveVaultOrInlineImageData(db, rel)
        if (resolved) {
          exportedAssets.add(rel)
          dataUriCache.set(rel, `data:${resolved.mime};base64,${resolved.buffer.toString('base64')}`)
        } else {
          missingAssets.push(rel)
          dataUriCache.set(rel, null)
        }
      }
      return dataUriCache.get(rel) ?? null
    })
  } else {
    contentOut = rewriteMarkdownImages(note.contentMd, (img) => {
      const rel = normalizeVaultAssetRef(img.src)
      if (!rel) return null
      return img.isWikiEmbed || img.src !== rel ? rel : null
    })
  }

  const mermaidAssetFiles = new Map<string, Buffer>()
  if (opts.mermaidImages && opts.mermaidImages.size > 0 && (opts.inlineAssets || opts.includeAssets)) {
    contentOut = replaceMermaidFencesWithMarkdownImages(contentOut, (block, index) => {
      const pngBuf = opts.mermaidImages?.get(block.key)
      if (!pngBuf || pngBuf.length === 0) return null
      const alt = inferMermaidDiagramLabel(block.code)
      if (opts.inlineAssets) {
        exportedAssets.add(`mermaid:${block.key}`)
        return { src: `data:image/png;base64,${pngBuf.toString('base64')}`, alt }
      }
      const relPath = buildMermaidPngAssetRelPath(block.key, index)
      if (!mermaidAssetFiles.has(relPath)) {
        mermaidAssetFiles.set(relPath, pngBuf)
      }
      exportedAssets.add(relPath)
      return { src: relPath, alt }
    })
  }

  fs.mkdirSync(path.dirname(outputFilePath), { recursive: true })
  fs.writeFileSync(outputFilePath, buildNoteMarkdownWithFrontmatter(note, contentOut), 'utf8')

  if (opts.includeAssets && !opts.inlineAssets) {
    const outDir = path.dirname(outputFilePath)
    const refs = extractAssetRefsFromMarkdown(note.contentMd)
    for (const rel of refs) {
      try {
        const src = resolveVaultAssetPath(db.paths.root, rel)
        if (!fs.lstatSync(src, { throwIfNoEntry: false })?.isFile()) {
          missingAssets.push(rel)
          continue
        }
        const dest = resolveVaultAssetPath(outDir, rel)
        exportedAssets.add(rel)
        if (src === dest) continue
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const tmpDir = fs.mkdtempSync(path.join(path.dirname(dest), '.markvault-'))
        try {
          const temp = path.join(tmpDir, 'asset')
          fs.copyFileSync(src, temp)
          fs.renameSync(temp, dest)
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true })
        }
      } catch {
        missingAssets.push(rel)
      }
    }
    for (const [rel, pngBuf] of mermaidAssetFiles.entries()) {
      try {
        const dest = resolveVaultAssetPath(outDir, rel)
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const tmpDir = fs.mkdtempSync(path.join(path.dirname(dest), '.markvault-'))
        try {
          const temp = path.join(tmpDir, 'asset')
          fs.writeFileSync(temp, pngBuf)
          fs.renameSync(temp, dest)
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true })
        }
      } catch {
        missingAssets.push(rel)
      }
    }
  }

  return { assetCount: exportedAssets.size, missingAssets }
}

/**
 * Export a single note, folder, or the whole vault as a portable .zip bundle containing .md files + assets/.
 */
export async function exportToMarkdownZip(
  db: VaultDatabase,
  outputZipPath: string,
  scope: {
    noteId?: string
    folderId?: string | null
    skipLocked?: boolean
    mermaidImages?: ReadonlyMap<string, Buffer>
  }
): Promise<{ noteCount: number; assetCount: number }> {
  const noteIds: string[] = []
  if (scope.noteId) {
    noteIds.push(scope.noteId)
  } else {
    const summaries = db.listNotes({ folderId: scope.folderId ?? undefined })
    for (const s of summaries) {
      if (scope.skipLocked && s.isLocked) continue
      noteIds.push(s.id)
    }
  }

  const folders = db.listFolders()
  const folderMap = new Map(folders.map((f) => [f.id, f]))
  const getFolderSegs = (folderId: string | null): string[] => {
    const segs: string[] = []
    const visited = new Set<string>()
    let cur = folderId
    while (cur && !visited.has(cur)) {
      visited.add(cur)
      const f = folderMap.get(cur)
      if (!f) break
      segs.unshift(sanitizeFileName(f.name, 'folder'))
      cur = f.parentId
    }
    return segs
  }

  fs.mkdirSync(path.dirname(outputZipPath), { recursive: true })
  const zip = new JSZip()

  const usedNames = new Set<string>()
  const addedAssets = new Set<string>()
  const precompressedExt = /\.(?:png|jpe?g|webp|gif|avif|mp4|zip|gz|7z|pdf)$/i
  let exportedCount = 0

  for (const id of noteIds) {
    const note = db.getNote(id)
    if (!note) continue
    exportedCount++
    const segs = scope.noteId ? [] : getFolderSegs(note.folderId)
    const base = sanitizeFileName(note.title || '无标题笔记', 'note')
    let relMd = [...segs, `${base}.md`].join('/')
    let idx = 2
    while (usedNames.has(relMd.toLowerCase())) {
      relMd = [...segs, `${base}-${idx++}.md`].join('/')
    }
    usedNames.add(relMd.toLowerCase())

    const relPrefix = '../'.repeat(segs.length)
    let rewrittenContent = rewriteMarkdownImages(note.contentMd, (img) => {
      const assetRel = normalizeVaultAssetRef(img.src)
      if (!assetRel) return null
      return `${relPrefix}${assetRel}`
    })

    if (scope.mermaidImages && scope.mermaidImages.size > 0) {
      rewrittenContent = replaceMermaidFencesWithMarkdownImages(rewrittenContent, (block, index) => {
        const pngBuf = scope.mermaidImages?.get(block.key)
        if (!pngBuf || pngBuf.length === 0) return null
        const relPath = buildMermaidPngAssetRelPath(block.key, index)
        if (!addedAssets.has(relPath)) {
          zip.file(relPath, pngBuf, { compression: 'STORE' })
          addedAssets.add(relPath)
        }
        return { src: `${relPrefix}${relPath}`, alt: inferMermaidDiagramLabel(block.code) }
      })
    }

    zip.file(relMd, buildNoteMarkdownWithFrontmatter(note, rewrittenContent))

    for (const assetRel of extractAssetRefsFromMarkdown(note.contentMd)) {
      if (addedAssets.has(assetRel)) continue
      try {
        const fullAsset = resolveVaultAssetPath(db.paths.root, assetRel)
        if (fs.lstatSync(fullAsset, { throwIfNoEntry: false })?.isFile()) {
          // Open each asset lazily only when JSZip actually streams that entry (keeps <=1 FD open, avoiding EMFILE)
          const lazyStream = createLazyFileReadStream(fullAsset)
          zip.file(assetRel, lazyStream, {
            compression: precompressedExt.test(assetRel) ? 'STORE' : 'DEFLATE'
          })
          addedAssets.add(assetRel)
        }
      } catch {
        // ignore
      }
    }
  }

  await new Promise<void>((resolve, reject) => {
    const outStream = fs.createWriteStream(outputZipPath)
    const zipStream = zip.generateNodeStream({
      type: 'nodebuffer',
      streamFiles: true,
      compression: 'DEFLATE'
    })
    let done = false
    const fail = (err: unknown) => {
      if (done) return
      done = true
      if ('destroy' in zipStream && typeof (zipStream as Readable).destroy === 'function') {
        ;(zipStream as Readable).destroy()
      }
      outStream.destroy()
      outStream.once('close', () => {
        try {
          if (fs.existsSync(outputZipPath)) fs.unlinkSync(outputZipPath)
        } catch {
          // ignore
        }
        reject(err)
      })
    }
    zipStream.on('error', fail)
    outStream.on('error', fail)
    outStream.on('close', () => {
      if (!done) {
        done = true
        resolve()
      }
    })
    zipStream.pipe(outStream)
  })
  return { noteCount: exportedCount, assetCount: addedAssets.size }
}

function createLazyFileReadStream(filePath: string): Readable {
  let inner: fs.ReadStream | null = null
  const outer = new Readable({
    read() {
      if (!inner) {
        inner = fs.createReadStream(filePath)
        inner.on('data', (chunk) => {
          if (!outer.push(chunk)) {
            inner?.pause()
          }
        })
        inner.on('end', () => outer.push(null))
        inner.on('error', (err) => outer.destroy(err))
      } else {
        inner.resume()
      }
    },
    destroy(err, cb) {
      inner?.destroy()
      inner = null
      cb(err)
    }
  })
  return outer
}

/**
 * Render a note to a self-contained styled HTML string (with local images inlined as Base64).
 * Used both for Export HTML and for Electron printToPDF!
 */
export interface HtmlExportOptions {
  /** Optional rendered PNG buffers keyed by `normalizeMermaidBlockKey(code)` for 1:1 diagram export */
  mermaidImages?: ReadonlyMap<string, Buffer>
}

export interface StandaloneHtmlParts {
  title: string
  escapedTitle: string
  metaHtml: string
  bodyHtml: string
  styleCss: string
  assetCount: number
}

const STANDALONE_HTML_STYLE_CSS = `
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
      color: #1f2937;
      background: #ffffff;
      line-height: 1.75;
      max-width: 820px;
      margin: 0 auto;
      padding: 36px 28px 64px;
      font-size: 15px;
      word-wrap: break-word;
    }
    h1, h2, h3, h4, h5, h6 {
      color: #111827;
      font-weight: 600;
      margin-top: 1.5em;
      margin-bottom: 0.6em;
      line-height: 1.35;
    }
    h1 { font-size: 1.9em; border-bottom: 1px solid #e5e7eb; padding-bottom: 0.3em; }
    h2 { font-size: 1.45em; border-bottom: 1px solid #f3f4f6; padding-bottom: 0.25em; }
    h3 { font-size: 1.2em; }
    p { margin: 0.8em 0; }
    a { color: #2563eb; text-decoration: none; }
    a:hover { text-decoration: underline; }
    mark, mark.md-highlight {
      background: #fef08a;
      color: #111827;
      padding: 0.08em 0.3em;
      border-radius: 3px;
    }
    span[data-mv-bg], span[style*="background-color"] {
      padding: 0.04em 0.22em;
      border-radius: 3px;
      box-decoration-break: clone;
      -webkit-box-decoration-break: clone;
    }
    .md-wikilink {
      color: #2563eb;
      background: #eff6ff;
      padding: 0.08em 0.42em;
      border-radius: 4px;
      font-weight: 500;
    }
    code {
      font-family: "SF Mono", Menlo, Consolas, monospace;
      font-size: 0.9em;
      background: #f3f4f6;
      padding: 0.15em 0.4em;
      border-radius: 4px;
      color: #be185d;
    }
    pre.hljs {
      background: #0f172a;
      color: #e2e8f0;
      padding: 14px 16px;
      border-radius: 8px;
      overflow-x: auto;
      line-height: 1.55;
      margin: 1em 0;
    }
    pre.hljs code {
      background: transparent;
      color: inherit;
      padding: 0;
      font-size: 13px;
    }
    .hljs-comment, .hljs-quote { color: #94a3b8; font-style: italic; }
    .hljs-keyword, .hljs-selector-tag, .hljs-subst { color: #c084fc; font-weight: 500; }
    .hljs-string, .hljs-doctag, .hljs-regexp, .hljs-addition { color: #86efac; }
    .hljs-number, .hljs-literal, .hljs-variable, .hljs-template-variable, .hljs-attr { color: #fdba74; }
    .hljs-title, .hljs-section, .hljs-selector-id, .hljs-function { color: #60a5fa; }
    .hljs-type, .hljs-class .hljs-title, .hljs-built_in { color: #fcd34d; }
    .hljs-tag, .hljs-name, .hljs-attribute { color: #7dd3fc; }
    .hljs-deletion { color: #fca5a5; }
    .hljs-meta, .hljs-symbol, .hljs-bullet { color: #f472b6; }
    blockquote {
      border-left: 4px solid #3b82f6;
      background: #f8fafc;
      margin: 1em 0;
      padding: 0.6em 1em;
      color: #475569;
      border-radius: 0 6px 6px 0;
    }
    .md-callout {
      margin: 1em 0;
      padding: 0.8em 1em;
      border-radius: 8px;
      border-left: 4px solid #3b82f6;
      background: #eff6ff;
    }
    .md-callout-title {
      display: flex;
      align-items: center;
      gap: 6px;
      font-weight: 600;
      font-size: 14px;
      margin-bottom: 0.35em;
      color: #1d4ed8;
    }
    .md-callout-body > p:first-child { margin-top: 0; }
    .md-callout-body > p:last-child { margin-bottom: 0; }
    .md-callout-tip { border-left-color: #10b981; background: #ecfdf5; }
    .md-callout-tip .md-callout-title { color: #047857; }
    .md-callout-important { border-left-color: #8b5cf6; background: #f5f3ff; }
    .md-callout-important .md-callout-title { color: #6d28d9; }
    .md-callout-warning { border-left-color: #f59e0b; background: #fffbeb; }
    .md-callout-warning .md-callout-title { color: #b45309; }
    .md-callout-caution { border-left-color: #ef4444; background: #fef2f2; }
    .md-callout-caution .md-callout-title { color: #b91c1c; }
    details {
      border: 1px solid #e5e7eb;
      border-radius: 8px;
      padding: 0.65em 1em;
      margin: 1em 0;
      background: #f9fafb;
    }
    summary { font-weight: 600; cursor: pointer; color: #111827; }
    .math-block { margin: 1.1em 0; text-align: center; overflow-x: auto; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 1.2em 0;
      font-size: 14px;
    }
    table[data-mv-table-position="center"] { margin-left: auto; margin-right: auto; }
    table[data-mv-table-position="right"] { margin-left: auto; margin-right: 0; }
    .mv-table-scroll { overflow-x: auto; }
    th, td {
      border: 1px solid #d1d5db;
      padding: 8px 12px;
      text-align: center;
      vertical-align: middle;
    }
    th { background: #f9fafb; font-weight: 600; }
    img {
      max-width: 100%;
      height: auto;
      border-radius: 6px;
      margin: 0.8em 0;
      display: block;
    }
    img[data-align="center"] { margin-left: auto; margin-right: auto; }
    img[data-align="right"] { margin-left: auto; margin-right: 0; }
    img[data-align="left"] { margin-left: 0; margin-right: auto; }
    .mv-mermaid-diagram {
      margin: 1.1em 0;
      padding: 12px;
      border: 1px solid #e5e7eb;
      border-radius: 10px;
      background: #ffffff;
      text-align: center;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .mv-mermaid-diagram img {
      margin: 0 auto;
      max-width: 100%;
      height: auto;
      border-radius: 0;
    }
    ul.contains-task-list { list-style: none; padding-left: 0.2em; }
    li.task-list-item input[type="checkbox"] { margin-right: 0.45em; vertical-align: middle; }
    hr { border: none; border-top: 1px solid #e5e7eb; margin: 1.5em 0; }
    .doc-meta {
      font-size: 12px;
      color: #6b7280;
      margin-bottom: 24px;
      padding-bottom: 12px;
      border-bottom: 1px dashed #e5e7eb;
    }
    @media print {
      * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
      body { padding: 0; max-width: none; }
      pre.hljs { white-space: pre-wrap; word-break: break-word; }
      img, pre, table, blockquote, .md-callout, .mv-mermaid-diagram, details { break-inside: avoid; }
      h1, h2, h3, h4, h5, h6 { break-after: avoid; }
    }
`

export function renderNoteToHtmlParts(
  db: VaultDatabase,
  noteId: string,
  options?: HtmlExportOptions
): StandaloneHtmlParts {
  const note = db.getNote(noteId)
  if (!note) throw new Error('笔记不存在')

  const inlinedAssets = new Set<string>()
  const md = createMarkdownRenderer({
    mermaidImages: options?.mermaidImages,
    onMermaidRendered: (key) => inlinedAssets.add(key)
  })
  const preparedMd = preprocessMarkdownImagesForRender(note.contentMd)
  const rawHtml = transformExportCallouts(md.render(preparedMd))
  const bodyHtml = sanitizeNoteHtml(rawHtml, {
    resolveImageSrc(src) {
      if (/^https?:\/\//i.test(src)) return src
      if (/^data:/i.test(src)) return src
      const resolved = resolveVaultOrInlineImageData(db, src)
      if (resolved) {
        if (resolved.relPath) inlinedAssets.add(resolved.relPath)
        return `data:${resolved.mime};base64,${resolved.buffer.toString('base64')}`
      }
      return null
    }
  }).replace(/<img\b([^>]*?)\s+loading=(?:"lazy"|'lazy')([^>]*)>/gi, '<img$1$2>')

  const escapedTitle = note.title
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
  const metaHtml = `<div class="doc-meta" data-mv-export-meta="true">
    <strong>${escapedTitle}</strong> · 更新于 ${new Date(note.updatedAt).toLocaleString('zh-CN')}
  </div>`

  return {
    title: note.title,
    escapedTitle,
    metaHtml,
    bodyHtml,
    styleCss: STANDALONE_HTML_STYLE_CSS,
    assetCount: inlinedAssets.size
  }
}

export function renderNoteToStandaloneHtml(
  db: VaultDatabase,
  noteId: string,
  options?: HtmlExportOptions
): { html: string; title: string; assetCount: number } {
  const parts = renderNoteToHtmlParts(db, noteId, options)
  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: http: https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" />
  <title>${parts.escapedTitle}</title>
  <style>${parts.styleCss}  </style>
</head>
<body>
  ${parts.metaHtml}
  ${parts.bodyHtml}
</body>
</html>`

  return { html, title: parts.title, assetCount: parts.assetCount }
}

export function exportNoteToHtmlFile(
  db: VaultDatabase,
  noteId: string,
  outputPath: string,
  options?: HtmlExportOptions
): { assetCount: number } {
  const { html, assetCount } = renderNoteToStandaloneHtml(db, noteId, options)
  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  fs.writeFileSync(outputPath, html, 'utf8')
  return { assetCount }
}

export function exportNoteToEncryptedHtmlFile(
  db: VaultDatabase,
  noteId: string,
  outputPath: string,
  options: HtmlExportOptions & { password: string; hint?: string }
): { assetCount: number } {
  const parts = renderNoteToHtmlParts(db, noteId, options)
  const html = buildEncryptedStandaloneHtml(
    {
      title: parts.title,
      metaHtml: parts.metaHtml,
      bodyHtml: parts.bodyHtml,
      styleCss: parts.styleCss
    },
    { password: options.password, hint: options.hint }
  )
  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  fs.writeFileSync(outputPath, html, 'utf8')
  return { assetCount: parts.assetCount }
}

export interface DocxExportOptions {
  /** Optional rasterizer (e.g. Electron nativeImage) to convert WebP/AVIF/TIFF/SVG-fallback to PNG */
  rasterizeImageToPng?: (buf: Buffer, mime: string) => Buffer | null
  /** Optional rendered PNG buffers keyed by `normalizeMermaidBlockKey(code)` for 1:1 diagram export */
  mermaidImages?: ReadonlyMap<string, Buffer>
}

function extractHtmlAttr(tag: string, name: string): string {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i')
  const m = re.exec(tag)
  return m ? (m[1] ?? m[2] ?? '') : ''
}

function unescapeHtmlEntities(str: string): string {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

function alignmentFromAttr(align: string): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  const lower = align.trim().toLowerCase()
  if (lower === 'center') return AlignmentType.CENTER
  if (lower === 'right') return AlignmentType.RIGHT
  if (lower === 'left') return AlignmentType.LEFT
  return undefined
}

/**
 * Export a Markdown note to a native Word (.docx) document with 1:1 headings, rich formatting,
 * ordered/bullet/task lists, callouts, code blocks, GFM tables, and all embedded images
 * (including HTML <img> tags with custom width/alignment, Base64 data URIs, SVG, and WebP).
 */
export async function exportNoteToDocxFile(
  db: VaultDatabase,
  noteId: string,
  outputPath: string,
  options: DocxExportOptions = {}
): Promise<{ assetCount: number }> {
  const note = db.getNote(noteId)
  if (!note) throw new Error('笔记不存在')

  const md = new MarkdownIt({ html: true, linkify: true })
  md.use(cjkFriendlyEmphasisPlugin)
  md.use(unwrapMarkdownFencePlugin)
  registerMarkVaultMarkdownPlugins(md, { renderMathToHtml: false })

  const cleanedMd = preprocessMarkdownImagesForRender(
    stripTableLayoutComments(note.contentMd).replace(/<!--\s*mv-toc:(?:start|end)\s*-->\r?\n?/gi, '')
  )
  const tokens = md.parse(cleanedMd, {})

  const children: Array<Paragraph | Table> = []
  const embeddedAssetKeys = new Set<string>()

  const buildImageRun = (
    rawSrc: string,
    alt: string,
    widthAttr?: string,
    heightAttr?: string,
    maxWidthPx = 560
  ): ImageRun | null => {
    const resolved = resolveVaultOrInlineImageData(db, rawSrc)
    if (!resolved) return null

    const { buffer, mime, relPath } = resolved
    const natural = parseImageDimensions(buffer, mime)
    const dims = computeScaledDocxDimensions(natural, widthAttr, heightAttr, maxWidthPx)
    const altText = alt
      ? { name: alt.slice(0, 80), description: alt, title: alt.slice(0, 80) }
      : undefined

    const trackKey = relPath || `inline:${buffer.length}:${buffer.subarray(0, 16).toString('hex')}`

    if (mime === 'image/svg+xml') {
      const fallbackPng = options.rasterizeImageToPng?.(buffer, mime) || TRANSPARENT_1X1_PNG
      embeddedAssetKeys.add(trackKey)
      return new ImageRun({
        type: 'svg',
        data: buffer,
        fallback: { type: 'png', data: fallbackPng },
        transformation: dims,
        altText
      })
    }

    const nativeType: 'png' | 'jpg' | 'gif' | 'bmp' | null =
      mime === 'image/png'
        ? 'png'
        : mime === 'image/jpeg' || mime === 'image/jpg'
          ? 'jpg'
          : mime === 'image/gif'
            ? 'gif'
            : mime === 'image/bmp'
              ? 'bmp'
              : null

    if (nativeType) {
      embeddedAssetKeys.add(trackKey)
      return new ImageRun({
        data: buffer,
        type: nativeType,
        transformation: dims,
        altText
      })
    }

    // WebP / AVIF / TIFF / ICO -> rasterize to PNG when available (Electron nativeImage)
    const convertedPng = options.rasterizeImageToPng?.(buffer, mime)
    if (convertedPng && convertedPng.length > 0) {
      const pngDims = computeScaledDocxDimensions(
        parseImageDimensions(convertedPng, 'image/png') ?? natural,
        widthAttr,
        heightAttr,
        maxWidthPx
      )
      embeddedAssetKeys.add(trackKey)
      return new ImageRun({
        data: convertedPng,
        type: 'png',
        transformation: pngDims,
        altText
      })
    }

    return null
  }

  // Helper to convert inline Markdown tokens (including HTML <img>, <u>, <mark>, <br>, etc.) to docx runs
  const buildInlineRuns = (
    inlineToken: { children?: ReturnType<typeof md.parse> | null },
    maxImgWidthPx = 560
  ): {
    runs: Array<TextRun | ExternalHyperlink | ImageRun>
    alignHint?: (typeof AlignmentType)[keyof typeof AlignmentType]
  } => {
    const runs: Array<TextRun | ExternalHyperlink | ImageRun> = []
    const inlineChildren = inlineToken.children || []
    let bold = false
    let italics = false
    let strike = false
    let underline = false
    let highlight = false
    let superScript = false
    let subScript = false
    let linkHref: string | null = null
    let alignHint: (typeof AlignmentType)[keyof typeof AlignmentType] | undefined
    const spanStyleStack: Array<{ color?: string; fill?: string }> = []

    const activeSpanStyle = (): { color?: string; fill?: string } => {
      let color: string | undefined
      let fill: string | undefined
      for (const item of spanStyleStack) {
        if (item.color) color = item.color
        if (item.fill) fill = item.fill
      }
      return { color, fill }
    }

    const pushStyledText = (text: string, extra?: { color?: string; font?: string; fill?: string }) => {
      if (!text) return
      const spanStyle = activeSpanStyle()
      const resolvedColor = extra?.color ?? spanStyle.color ?? (linkHref ? '2563EB' : undefined)
      const resolvedFill = extra?.fill ?? spanStyle.fill ?? (highlight ? 'FEF08A' : undefined)
      const runOpts = {
        text,
        bold: bold || undefined,
        italics: italics || undefined,
        strike: strike || undefined,
        underline: underline || linkHref ? {} : undefined,
        superScript: superScript || undefined,
        subScript: subScript || undefined,
        color: resolvedColor,
        font: extra?.font,
        shading: resolvedFill ? { type: ShadingType.CLEAR, fill: resolvedFill } : undefined
      }
      if (linkHref) {
        runs.push(
          new ExternalHyperlink({
            link: linkHref,
            children: [new TextRun(runOpts)]
          })
        )
      } else {
        runs.push(new TextRun(runOpts))
      }
    }

    for (const t of inlineChildren) {
      if (t.type === 'strong_open') bold = true
      else if (t.type === 'strong_close') bold = false
      else if (t.type === 'em_open') italics = true
      else if (t.type === 'em_close') italics = false
      else if (t.type === 's_open') strike = true
      else if (t.type === 's_close') strike = false
      else if (t.type === 'link_open') linkHref = t.attrGet('href')
      else if (t.type === 'link_close') linkHref = null
      else if (t.type === 'softbreak' || t.type === 'hardbreak') {
        runs.push(new TextRun({ break: 1 }))
      } else if (t.type === 'code_inline') {
        runs.push(
          new TextRun({
            text: t.content,
            font: 'Consolas',
            color: 'BE185D',
            shading: { type: ShadingType.CLEAR, fill: 'F3F4F6' }
          })
        )
      } else if (t.type === 'mark_highlight') {
        pushStyledText(t.content, { fill: 'FEF08A' })
      } else if (t.type === 'wikilink') {
        pushStyledText(formatWikiLinkDisplay(t.content), { color: '2563EB', fill: 'EFF6FF' })
      } else if (t.type === 'sup_inline') {
        runs.push(new TextRun({ text: t.content, superScript: true }))
      } else if (t.type === 'sub_inline') {
        runs.push(new TextRun({ text: t.content, subScript: true }))
      } else if (t.type === 'math_inline') {
        runs.push(
          new TextRun({
            text: t.content,
            font: 'Cambria Math',
            italics: true,
            shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' }
          })
        )
      } else if (t.type === 'image') {
        const src = t.attrGet('src') || ''
        const alt = t.content || ''
        const imgRun = buildImageRun(src, alt, undefined, undefined, maxImgWidthPx)
        if (imgRun) {
          runs.push(imgRun)
        } else {
          runs.push(new TextRun({ text: `[图片: ${alt || src}]`, italics: true, color: '6B7280' }))
        }
      } else if (t.type === 'html_inline') {
        const tag = t.content.trim()
        if (/^<!--[\s\S]*-->$/.test(tag)) continue
        if (/^<br\s*\/?>$/i.test(tag)) {
          runs.push(new TextRun({ break: 1 }))
        } else if (/^<u\b[^>]*>$/i.test(tag)) {
          underline = true
        } else if (/^<\/u>$/i.test(tag)) {
          underline = false
        } else if (/^<mark\b[^>]*>$/i.test(tag)) {
          highlight = true
        } else if (/^<\/mark>$/i.test(tag)) {
          highlight = false
        } else if (/^<(?:s|del|strike)\b[^>]*>$/i.test(tag)) {
          strike = true
        } else if (/^<\/(?:s|del|strike)>$/i.test(tag)) {
          strike = false
        } else if (/^<(?:strong|b)\b[^>]*>$/i.test(tag)) {
          bold = true
        } else if (/^<\/(?:strong|b)>$/i.test(tag)) {
          bold = false
        } else if (/^<(?:em|i)\b[^>]*>$/i.test(tag)) {
          italics = true
        } else if (/^<\/(?:em|i)>$/i.test(tag)) {
          italics = false
        } else if (/^<sup\b[^>]*>$/i.test(tag)) {
          superScript = true
        } else if (/^<\/sup>$/i.test(tag)) {
          superScript = false
        } else if (/^<sub\b[^>]*>$/i.test(tag)) {
          subScript = true
        } else if (/^<\/sub>$/i.test(tag)) {
          subScript = false
        } else if (/^<span\b[^>]*>$/i.test(tag)) {
          const parsed = parseColoredSpanOpenTag(tag)
          spanStyleStack.push({
            color: resolveDocxHexColor(parsed.fg, 'fg') ?? undefined,
            fill: resolveDocxHexColor(parsed.bg, 'bg') ?? undefined
          })
        } else if (/^<\/span>$/i.test(tag)) {
          if (spanStyleStack.length > 0) spanStyleStack.pop()
        } else if (/^<a\b[^>]*>$/i.test(tag)) {
          const href = extractHtmlAttr(tag, 'href').trim()
          if (href) linkHref = href
        } else if (/^<\/a>$/i.test(tag)) {
          linkHref = null
        } else if (/^<img\b/i.test(tag)) {
          const src = unescapeHtmlEntities(extractHtmlAttr(tag, 'src'))
          const alt = unescapeHtmlEntities(extractHtmlAttr(tag, 'alt'))
          const width = extractHtmlAttr(tag, 'width')
          const height = extractHtmlAttr(tag, 'height')
          const align = alignmentFromAttr(extractHtmlAttr(tag, 'data-align'))
          if (align) alignHint = align
          const imgRun = buildImageRun(src, alt, width, height, maxImgWidthPx)
          if (imgRun) {
            runs.push(imgRun)
          } else if (src) {
            runs.push(new TextRun({ text: `[图片: ${alt || src}]`, italics: true, color: '6B7280' }))
          }
        }
      } else if (t.type === 'text') {
        pushStyledText(t.content)
      }
    }
    return { runs, alignHint }
  }

  const headingLevels: Record<string, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
    h1: HeadingLevel.HEADING_1,
    h2: HeadingLevel.HEADING_2,
    h3: HeadingLevel.HEADING_3,
    h4: HeadingLevel.HEADING_4,
    h5: HeadingLevel.HEADING_5,
    h6: HeadingLevel.HEADING_6
  }

  const listStack: Array<'bullet' | 'ordered'> = []
  type ActiveCallout = (typeof EXPORT_CALLOUT_META)[keyof typeof EXPORT_CALLOUT_META] | null
  let blockquoteDepth = 0
  let activeCallout: ActiveCallout = null

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]

    if (tok.type === 'heading_open') {
      const level = headingLevels[tok.tag] || HeadingLevel.HEADING_2
      const inline = tokens[i + 1]
      const { runs } = inline ? buildInlineRuns(inline) : { runs: [] }
      children.push(
        new Paragraph({
          heading: level,
          spacing: { before: 220, after: 120 },
          children: runs
        })
      )
      i += 2
    } else if (tok.type === 'bullet_list_open') {
      listStack.push('bullet')
    } else if (tok.type === 'ordered_list_open') {
      listStack.push('ordered')
    } else if (tok.type === 'bullet_list_close' || tok.type === 'ordered_list_close') {
      listStack.pop()
    } else if (tok.type === 'blockquote_open') {
      blockquoteDepth++
      if (blockquoteDepth === 1) {
        activeCallout = null
      }
      // Detect GitHub/Obsidian Callout (> [!TIP] ...) only on outermost blockquote
      const pOpen = tokens[i + 1]
      const inlineTok = tokens[i + 2]
      if (
        blockquoteDepth === 1 &&
        pOpen?.type === 'paragraph_open' &&
        inlineTok?.type === 'inline' &&
        inlineTok.children &&
        inlineTok.children.length > 0 &&
        inlineTok.children[0].type === 'text'
      ) {
        const m = EXPORT_CALLOUT_MARKER_RE.exec(inlineTok.children[0].content)
        if (m) {
          const key = EXPORT_CALLOUT_ALIAS_KEYS[m[1].toUpperCase()] || 'NOTE'
          activeCallout = EXPORT_CALLOUT_META[key]
          inlineTok.children[0].content = inlineTok.children[0].content.slice(m[0].length)
          if (
            inlineTok.children[0].content === '' &&
            inlineTok.children.length > 1 &&
            (inlineTok.children[1].type === 'softbreak' || inlineTok.children[1].type === 'hardbreak')
          ) {
            inlineTok.children.splice(0, 2)
          }
          children.push(
            new Paragraph({
              indent: { left: 360 },
              border: {
                left: { style: BorderStyle.SINGLE, size: 20, color: activeCallout.borderHex, space: 10 }
              },
              shading: { type: ShadingType.CLEAR, fill: activeCallout.fillHex },
              spacing: { before: 120, after: 40 },
              children: [
                new TextRun({ text: activeCallout.label, bold: true, color: activeCallout.titleHex })
              ]
            })
          )
        }
      }
    } else if (tok.type === 'blockquote_close') {
      blockquoteDepth = Math.max(0, blockquoteDepth - 1)
      if (blockquoteDepth === 0) {
        activeCallout = null
      }
    } else if (tok.type === 'paragraph_open') {
      const inline = tokens[i + 1]
      let taskCheckboxPrefix: string | null = null
      if (
        listStack.length > 0 &&
        inline?.type === 'inline' &&
        inline.children &&
        inline.children.length > 0 &&
        inline.children[0].type === 'text'
      ) {
        const taskMatch = /^\[([ xX])\](?:\s+|$)/.exec(inline.children[0].content)
        if (taskMatch) {
          taskCheckboxPrefix = taskMatch[1].toLowerCase() === 'x' ? '☑ ' : '☐ '
          inline.children[0].content = inline.children[0].content.slice(taskMatch[0].length)
        }
      }

      const { runs, alignHint } = inline ? buildInlineRuns(inline) : { runs: [], alignHint: undefined }
      if (activeCallout && runs.length === 0) {
        i += 2
        continue
      }
      if (taskCheckboxPrefix !== null) {
        runs.unshift(new TextRun({ text: taskCheckboxPrefix }))
        children.push(
          new Paragraph({
            indent: { left: Math.min(listStack.length, 5) * 360 },
            spacing: { after: 80 },
            children: runs
          })
        )
      } else if (listStack.length > 0) {
        const level = Math.min(listStack.length - 1, 4)
        const listKind = listStack[listStack.length - 1]
        children.push(
          new Paragraph({
            ...(listKind === 'ordered'
              ? { numbering: { reference: 'mv-ordered', level } }
              : { bullet: { level } }),
            spacing: { after: 80 },
            alignment: alignHint,
            children: runs
          })
        )
      } else if (blockquoteDepth > 0) {
        const borderColor = activeCallout ? activeCallout.borderHex : '3B82F6'
        const fillColor = activeCallout ? activeCallout.fillHex : 'F8FAFC'
        children.push(
          new Paragraph({
            indent: { left: 360 },
            border: { left: { style: BorderStyle.SINGLE, size: 18, color: borderColor, space: 10 } },
            shading: { type: ShadingType.CLEAR, fill: fillColor },
            spacing: { before: 40, after: 80 },
            alignment: alignHint,
            children: runs
          })
        )
      } else {
        children.push(
          new Paragraph({
            spacing: { after: 120 },
            alignment: alignHint,
            children: runs
          })
        )
      }
      i += 2
    } else if (tok.type === 'html_block') {
      const rawBlock = tok.content.trim()
      if (!rawBlock || /^<!--[\s\S]*-->$/.test(rawBlock)) continue

      const summaryMatch = /<summary[^>]*>([\s\S]*?)<\/summary>/i.exec(rawBlock)
      let blockRemainder = rawBlock
      if (summaryMatch) {
        const summaryText = unescapeHtmlEntities(summaryMatch[1].replace(/<[^>]+>/g, '').trim())
        if (summaryText) {
          children.push(
            new Paragraph({
              spacing: { before: 120, after: 60 },
              children: [new TextRun({ text: `▸ ${summaryText}`, bold: true })]
            })
          )
        }
        blockRemainder = rawBlock.replace(summaryMatch[0], '')
      }

      const imgTags = blockRemainder.match(/<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)
      if (imgTags && imgTags.length > 0) {
        for (const tag of imgTags) {
          const src = unescapeHtmlEntities(extractHtmlAttr(tag, 'src'))
          const alt = unescapeHtmlEntities(extractHtmlAttr(tag, 'alt'))
          const width = extractHtmlAttr(tag, 'width')
          const height = extractHtmlAttr(tag, 'height')
          const align = alignmentFromAttr(extractHtmlAttr(tag, 'data-align'))
          const imgRun = buildImageRun(src, alt, width, height)
          children.push(
            new Paragraph({
              spacing: { before: 80, after: 120 },
              alignment: align,
              children: imgRun
                ? [imgRun]
                : [new TextRun({ text: `[图片: ${alt || src}]`, italics: true, color: '6B7280' })]
            })
          )
        }
      } else {
        const stripped = unescapeHtmlEntities(
          blockRemainder
            .replace(/<\/?(?:details|summary)\b[^>]*>/gi, '')
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<[^>]+>/g, '')
        ).trim()
        if (stripped) {
          const lines = stripped.split('\n')
          children.push(
            new Paragraph({
              spacing: { after: 120 },
              children: lines.flatMap((line, idx) => [
                new TextRun({ text: line }),
                ...(idx < lines.length - 1 ? [new TextRun({ break: 1 })] : [])
              ])
            })
          )
        }
      }
    } else if (tok.type === 'math_block') {
      const lines = tok.content.replace(/\n$/, '').split('\n')
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' },
          spacing: { before: 120, after: 120 },
          children: lines.flatMap((line, idx) => [
            new TextRun({ text: line, font: 'Cambria Math', italics: true }),
            ...(idx < lines.length - 1 ? [new TextRun({ break: 1 })] : [])
          ])
        })
      )
    } else if (tok.type === 'fence' || tok.type === 'code_block') {
      const lang = tok.type === 'fence' ? (tok.info || '').trim().split(/\s+/)[0]?.toLowerCase() ?? '' : ''
      if (lang === 'mermaid') {
        const key = normalizeMermaidBlockKey(tok.content)
        const alt = inferMermaidDiagramLabel(tok.content)
        const pngBuf = key ? options.mermaidImages?.get(key) : undefined
        if (pngBuf && pngBuf.length > 0) {
          const natural = parseImageDimensions(pngBuf, 'image/png')
          const dims = computeScaledDocxDimensions(natural, undefined, undefined, 560, 680)
          embeddedAssetKeys.add(`mermaid:${key}`)
          children.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 120, after: 120 },
              children: [
                new ImageRun({
                  data: pngBuf,
                  type: 'png',
                  transformation: dims,
                  altText: { name: alt, description: alt, title: alt }
                })
              ]
            })
          )
          i++
          continue
        }
        const fallbackSvg = renderMermaidExportFallbackSvg(tok.content, i + 1)
        if (fallbackSvg) {
          const svgBuf = Buffer.from(fallbackSvg, 'utf8')
          const natural = parseImageDimensions(svgBuf, 'image/svg+xml')
          const dims = computeScaledDocxDimensions(natural, undefined, undefined, 560, 680)
          const fallbackPng = options.rasterizeImageToPng?.(svgBuf, 'image/svg+xml') || TRANSPARENT_1X1_PNG
          embeddedAssetKeys.add(`mermaid:${key || i}`)
          children.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 120, after: 120 },
              children: [
                new ImageRun({
                  type: 'svg',
                  data: svgBuf,
                  fallback: { type: 'png', data: fallbackPng },
                  transformation: dims,
                  altText: { name: alt, description: alt, title: alt }
                })
              ]
            })
          )
          i++
          continue
        }
      }
      const lines = tok.content.replace(/\n$/, '').split('\n')
      children.push(
        new Paragraph({
          shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
          spacing: { before: 120, after: 120 },
          children: lines.flatMap((line, idx) => [
            new TextRun({ text: line, font: 'Consolas', size: 20 }),
            ...(idx < lines.length - 1 ? [new TextRun({ break: 1 })] : [])
          ])
        })
      )
    } else if (tok.type === 'table_open') {
      const tableRows: TableRow[] = []
      let currentCells: TableCell[] = []
      let isHeader = false
      i++
      while (i < tokens.length && tokens[i].type !== 'table_close') {
        const cur = tokens[i]
        if (cur.type === 'thead_open') isHeader = true
        else if (cur.type === 'thead_close') isHeader = false
        else if (cur.type === 'tr_open') currentCells = []
        else if (cur.type === 'tr_close') {
          if (currentCells.length > 0) {
            tableRows.push(new TableRow({ children: currentCells, tableHeader: isHeader }))
          }
        } else if (cur.type === 'th_open' || cur.type === 'td_open') {
          const inline = tokens[i + 1]
          const styleAttr = cur.attrGet('style') || ''
          const alignMatch = /text-align\s*:\s*(left|center|right)/i.exec(styleAttr)
          const cellAlign = alignMatch ? alignmentFromAttr(alignMatch[1]) : AlignmentType.CENTER
          const rawCellBg =
            cur.attrGet('data-mv-cell-bg') ||
            /(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i.exec(styleAttr)?.[1]
          const cellFillHex =
            resolveDocxHexColor(rawCellBg, 'cell') ?? (isHeader ? 'F3F4F6' : undefined)
          const { runs, alignHint } = inline ? buildInlineRuns(inline, 360) : { runs: [], alignHint: undefined }
          currentCells.push(
            new TableCell({
              verticalAlign: VerticalAlign.CENTER,
              shading: cellFillHex ? { type: ShadingType.CLEAR, fill: cellFillHex } : undefined,
              children: [
                new Paragraph({
                  alignment: cellAlign ?? alignHint,
                  children: runs
                })
              ]
            })
          )
          i += 2
        }
        i++
      }
      if (tableRows.length > 0) {
        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: tableRows
          })
        )
      }
    } else if (tok.type === 'hr') {
      children.push(
        new Paragraph({
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'D1D5DB', space: 4 } },
          spacing: { before: 120, after: 120 }
        })
      )
    }
  }

  // Ensure document always has at least one paragraph
  if (children.length === 0) {
    children.push(new Paragraph({ children: [new TextRun(note.title)] }))
  }

  const doc = new Document({
    title: note.title,
    numbering: {
      config: [
        {
          reference: 'mv-ordered',
          levels: [0, 1, 2, 3, 4].map((level) => ({
            level,
            format: LevelFormat.DECIMAL,
            text: `%${level + 1}.`,
            alignment: AlignmentType.START,
            style: {
              paragraph: {
                indent: {
                  left: convertInchesToTwip(0.35 * (level + 1)),
                  hanging: convertInchesToTwip(0.25)
                }
              }
            }
          }))
        }
      ]
    },
    sections: [{ children }]
  })

  const buffer = await Packer.toBuffer(doc)
  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  fs.writeFileSync(outputPath, buffer)
  return { assetCount: embeddedAssetKeys.size }
}

// ==================== Extended Multi-Format Importers (Excel/CSV, PDF, HTML, RTF) ====================

function escapeMdTableCell(val: unknown): string {
  if (val === null || val === undefined) return ''
  return String(val)
    .replace(/\r?\n/g, '<br>')
    .replace(/\|/g, '\\|')
    .trim()
}

/**
 * Import Excel (.xlsx / .xls) or CSV / TSV spreadsheets as clean GFM Markdown tables.
 */
function decodeSpreadsheetTextBuffer(buf: Buffer): string {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8')
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2))
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf.subarray(2))
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    try {
      return new TextDecoder('gb18030').decode(buf)
    } catch {
      return buf.toString('utf8')
    }
  }
}

/**
 * Fast slice-based RFC-4180 CSV/TSV parser supporting 100,000+ rows without SheetJS heap bloat.
 * Cooperatively yields to the event loop so Electron's main process stays responsive.
 */
export async function parseCsvTsvTextFast(
  text: string,
  delimiter: ',' | '\t',
  maxRows: number,
  maybeYield?: () => Promise<void>
): Promise<{ rows: string[][]; totalRows: number; truncated: boolean }> {
  const len = text.length
  const delimCode = delimiter.charCodeAt(0)
  const rows: string[][] = []
  let row: string[] = []
  let rowNonEmpty = false
  let pos = 0
  let truncated = false
  let extraRows = 0

  const flushRow = () => {
    if (rowNonEmpty) {
      if (rows.length < maxRows) {
        rows.push(row)
      } else {
        truncated = true
        extraRows++
      }
    }
    row = []
    rowNonEmpty = false
  }

  let parsedRowCounter = 0
  while (pos < len) {
    if (truncated) {
      // Count remaining non-empty lines quickly via indexOf without allocating cells
      let scan = pos
      while (scan < len) {
        const nl = text.indexOf('\n', scan)
        const lineEnd = nl === -1 ? len : nl
        if (lineEnd > scan) extraRows++
        if (nl === -1) break
        scan = nl + 1
      }
      break
    }

    const ch = text.charCodeAt(pos)
    let quoteCheckPos = pos
    if (delimiter === ',' && (ch === 32 || ch === 9)) {
      while (quoteCheckPos < len) {
        const wc = text.charCodeAt(quoteCheckPos)
        if (wc !== 32 && wc !== 9) break
        quoteCheckPos++
      }
    }
    if (quoteCheckPos < len && text.charCodeAt(quoteCheckPos) === 34 /* " */) {
      pos = quoteCheckPos + 1
      const parts: string[] = []
      let segStart = pos
      let closed = false
      while (pos < len) {
        const c = text.charCodeAt(pos)
        if (c === 34) {
          if (pos + 1 < len && text.charCodeAt(pos + 1) === 34) {
            parts.push(text.slice(segStart, pos + 1))
            pos += 2
            segStart = pos
            continue
          }
          parts.push(text.slice(segStart, pos))
          pos++
          closed = true
          break
        }
        pos++
      }
      if (!closed && segStart < len) {
        parts.push(text.slice(segStart, len))
      }
      const cell = parts.length === 1 ? parts[0] : parts.join('')
      if (cell.length > 0) rowNonEmpty = true
      row.push(cell)
      // Consume optional whitespace until delimiter or newline
      while (pos < len) {
        const c = text.charCodeAt(pos)
        if (c === delimCode) {
          pos++
          if (pos === len) row.push('')
          break
        }
        if (c === 13 || c === 10) {
          if (c === 13 && pos + 1 < len && text.charCodeAt(pos + 1) === 10) pos += 2
          else pos++
          flushRow()
          if (++parsedRowCounter % 2048 === 0 && maybeYield) await maybeYield()
          break
        }
        pos++
      }
      continue
    }

    const start = pos
    while (pos < len) {
      const c = text.charCodeAt(pos)
      if (c === delimCode || c === 13 || c === 10) break
      pos++
    }
    const cell = text.slice(start, pos)
    if (cell.length > 0) rowNonEmpty = true
    row.push(cell)

    if (pos < len) {
      const sep = text.charCodeAt(pos)
      if (sep === delimCode) {
        pos++
        if (pos === len) row.push('')
      } else {
        if (sep === 13 && pos + 1 < len && text.charCodeAt(pos + 1) === 10) pos += 2
        else pos++
        flushRow()
        if (++parsedRowCounter % 2048 === 0 && maybeYield) await maybeYield()
      }
    }
  }
  if (!truncated && row.length > 0) {
    flushRow()
  }

  return {
    rows,
    totalRows: rows.length + extraRows,
    truncated
  }
}

export async function importExcelOrCsvFiles(
  db: VaultDatabase,
  filePaths: string[],
  targetFolderId: FolderIdTarget = null,
  onProgress?: ImportProgressCallback,
  dedupContext?: ImportDedupContext
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []
  let skippedDuplicates = 0
  const MAX_ROWS_PER_SHEET = 100_000
  const RICH_TABLE_MAX_ROWS = 120
  const RICH_TABLE_MAX_COLS = 30
  const RICH_TABLE_MAX_CELLS = 1_500
  const total = filePaths.length
  const maybeYield = createYieldClock()

  for (let i = 0; i < filePaths.length; i++) {
    const filePath = filePaths[i]
    const fileName = path.basename(filePath)
    onProgress?.({
      phase: 'importing',
      label: '正在导入表格文件…',
      currentItem: fileName,
      percent: total > 0 ? Math.round((i / total) * 100) : 0,
      completed: i,
      total,
      importedNotes: importedNotes.length,
      importedFolders: 0,
      extractedImages: 0,
      warningsCount: warnings.length
    })
    try {
      const ext = path.extname(filePath).toLowerCase()
      const title = path.basename(filePath, path.extname(filePath)) || '导入表格'
      const buf = fs.readFileSync(filePath)

      const sheetEntries: Array<{
        sheetName: string
        rows: unknown[][]
        totalRows: number
        truncated: boolean
      }> = []

      if (ext === '.csv' || ext === '.tsv') {
        const decoded = decodeSpreadsheetTextBuffer(buf)
        const firstNl = decoded.indexOf('\n')
        const firstLine = firstNl === -1 ? decoded.slice(0, 4096) : decoded.slice(0, Math.min(firstNl, 4096))
        const delimiter: ',' | '\t' =
          ext === '.tsv' || (firstLine.includes('\t') && !firstLine.includes(',')) ? '\t' : ','
        const parsed = await parseCsvTsvTextFast(decoded, delimiter, MAX_ROWS_PER_SHEET, maybeYield)
        if (parsed.rows.length > 0) {
          sheetEntries.push({
            sheetName: title,
            rows: parsed.rows,
            totalRows: parsed.totalRows,
            truncated: parsed.truncated
          })
        }
      } else {
        // Cap SheetJS row decoding to MAX_ROWS_PER_SHEET + 1 so huge 500k-row .xlsx files don't OOM
        const workbook = XLSX.read(buf, { type: 'buffer', sheetRows: MAX_ROWS_PER_SHEET + 1 })
        for (const sheetName of workbook.SheetNames) {
          const sheet = workbook.Sheets[sheetName]
          if (!sheet) continue
          const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
            header: 1,
            defval: '',
            blankrows: false
          })
          if (rawRows.length === 0) continue
          const truncated = rawRows.length > MAX_ROWS_PER_SHEET
          sheetEntries.push({
            sheetName,
            rows: truncated ? rawRows.slice(0, MAX_ROWS_PER_SHEET) : rawRows,
            totalRows: rawRows.length,
            truncated
          })
        }
      }

      const sections: string[] = [`# ${title}`, '']
      let nonEmptySheets = 0

      for (const entry of sheetEntries) {
        const { sheetName, rows, totalRows, truncated } = entry
        nonEmptySheets++
        if (sheetEntries.length > 1) {
          sections.push(`## ${sheetName}`, '')
        }

        let colCount = 1
        for (let r = 0; r < rows.length; r++) {
          const row = rows[r]
          if (Array.isArray(row) && row.length > colCount) colCount = row.length
        }

        const totalCells = rows.length * colCount
        const useSafeCodeBlock =
          rows.length > RICH_TABLE_MAX_ROWS ||
          colCount > RICH_TABLE_MAX_COLS ||
          totalCells > RICH_TABLE_MAX_CELLS

        if (useSafeCodeBlock) {
          const tsvLines: string[] = new Array(rows.length)
          let maxBackticks = 2
          for (let r = 0; r < rows.length; r++) {
            const row = Array.isArray(rows[r]) ? rows[r] : []
            const cells: string[] = new Array(colCount)
            for (let c = 0; c < colCount; c++) {
              const rawCell = row[c]
              const str =
                rawCell === null || rawCell === undefined
                  ? ''
                  : String(rawCell).replace(/\r\n?|\n|\t/g, ' ')
              cells[c] = str
            }
            const line = cells.join('\t')
            if (line.includes('```')) {
              const ticks = line.match(/`{3,}/g)
              if (ticks) {
                for (const t of ticks) {
                  if (t.length > maxBackticks) maxBackticks = t.length
                }
              }
            }
            tsvLines[r] = line
            if ((r & 2047) === 2047) {
              await maybeYield()
            }
          }
          const fence = '`'.repeat(maxBackticks + 1)
          sections.push(
            `> 共 ${rows.length.toLocaleString('zh-CN')} 行 × ${colCount} 列（数据较大，已以代码块格式保存以防编辑器卡顿）`,
            '',
            `${fence}text`,
            tsvLines.join('\n'),
            fence
          )
        } else {
          const formatRow = (row: unknown[]) => {
            const cells: string[] = []
            for (let c = 0; c < colCount; c++) {
              cells.push(escapeMdTableCell(row[c]))
            }
            return `| ${cells.join(' | ')} |`
          }

          sections.push(formatRow(rows[0] || []))
          sections.push(`| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`)
          for (let r = 1; r < rows.length; r++) {
            sections.push(formatRow(rows[r] || []))
          }
        }
        if (truncated) {
          sections.push(
            '',
            `> [!NOTE]`,
            `> 原工作表超过 ${MAX_ROWS_PER_SHEET.toLocaleString('zh-CN')} 行（检测到至少 ${totalRows.toLocaleString('zh-CN')} 行），为保障轻量流畅体验已截取前 ${MAX_ROWS_PER_SHEET.toLocaleString('zh-CN')} 行。`
          )
          warnings.push(`${fileName} (${sheetName}) 超过 ${MAX_ROWS_PER_SHEET} 行已自动截取`)
        }
        sections.push('')
      }

      if (nonEmptySheets === 0) {
        warnings.push(`${fileName} 为空表格，已跳过`)
      } else {
        const note = db.createImportedNote({
          ...toImportedFolderOption(targetFolderId),
          title,
          contentMd: sections.join('\n').trim(),
          sourceFormat: 'spreadsheet',
          hasCrossFormatCompanion: hasCrossFormatCompanionFile(filePath, dedupContext),
          dedupSession: dedupContext?.session,
          onUpgradedNote: dedupContext?.onUpgradedNote
        })
        if (note) importedNotes.push(note)
        else skippedDuplicates++
      }
    } catch (err) {
      warnings.push(
        `导入表格 ${fileName} 失败: ${err instanceof Error ? err.message : String(err)}`
      )
    }

    onProgress?.({
      phase: 'importing',
      label: '正在导入表格文件…',
      currentItem: fileName,
      percent: total > 0 ? Math.round(((i + 1) / total) * 100) : 100,
      completed: i + 1,
      total,
      importedNotes: importedNotes.length,
      importedFolders: 0,
      extractedImages: 0,
      warningsCount: warnings.length
    })
    await maybeYield()
  }

  return { importedNotes, importedFolders: 0, extractedImages: 0, skippedDuplicates, warnings }
}

/**
 * Import PDF (.pdf) documents by extracting structured page text into Markdown.
 */
/**
 * Resolve `unpdf`'s ESM entry when running from an extracted hot-update bundle
 * outside app.asar (Node's ESM bare-specifier resolver ignores NODE_PATH, so
 * `import('unpdf')` throws ERR_MODULE_NOT_FOUND unless resolved to a file:// URL).
 */
export function resolveUnpdfEntryPath(extraSearchDirs: string[] = []): string | null {
  const candidates: string[] = []
  const seen = new Set<string>()
  const addDir = (dir?: string | null): void => {
    if (!dir) return
    const trimmed = dir.trim()
    if (!trimmed || seen.has(trimmed)) return
    seen.add(trimmed)
    candidates.push(trimmed)
  }

  for (const dir of extraSearchDirs) addDir(dir)
  for (const dir of (process.env.NODE_PATH || '').split(path.delimiter)) addDir(dir)
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resourcesPath) {
    addDir(path.join(resourcesPath, 'app.asar.unpacked', 'node_modules'))
    addDir(path.join(resourcesPath, 'app.asar', 'node_modules'))
  }

  // Prefer explicit candidate dirs first when caller passed custom dirs, then CJS resolver (honors NODE_PATH)
  for (const dir of extraSearchDirs) {
    const trimmed = dir.trim()
    if (!trimmed) continue
    const entry = path.join(trimmed, 'unpdf', 'dist', 'index.mjs')
    if (fs.existsSync(entry)) return entry
  }

  try {
    const baseFile = typeof __filename === 'string' ? __filename : path.join(process.cwd(), 'package.json')
    const req = createRequire(baseFile)
    return req.resolve('unpdf')
  } catch {
    // fall through to explicit candidate search
  }

  for (const dir of candidates) {
    const entry = path.join(dir, 'unpdf', 'dist', 'index.mjs')
    if (fs.existsSync(entry)) return entry
  }

  return null
}

async function loadUnpdf(): Promise<typeof import('unpdf')> {
  try {
    return await import('unpdf')
  } catch (primaryErr) {
    const entryPath = resolveUnpdfEntryPath()
    if (!entryPath) {
      throw primaryErr
    }
    const entryUrl = pathToFileURL(entryPath).href
    return (await import(/* @vite-ignore */ entryUrl)) as typeof import('unpdf')
  }
}

export async function importPdfFiles(
  db: VaultDatabase,
  filePaths: string[],
  targetFolderId: FolderIdTarget = null,
  onProgress?: ImportProgressCallback,
  dedupContext?: ImportDedupContext
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []
  let skippedDuplicates = 0
  const total = filePaths.length
  const maybeYield = createYieldClock()

  const { extractText, getDocumentProxy } = await loadUnpdf()

  for (let i = 0; i < filePaths.length; i++) {
    const filePath = filePaths[i]
    const fileName = path.basename(filePath)
    onProgress?.({
      phase: 'importing',
      label: '正在提取 PDF 文本…',
      currentItem: fileName,
      percent: total > 0 ? Math.round((i / total) * 100) : 0,
      completed: i,
      total,
      importedNotes: importedNotes.length,
      importedFolders: 0,
      extractedImages: 0,
      warningsCount: warnings.length
    })
    try {
      const title = path.basename(filePath, path.extname(filePath)) || 'PDF 笔记'
      const buf = fs.readFileSync(filePath)
      const view = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
      const pdf = await getDocumentProxy(view)
      let pages: string | string[]
      try {
        const extracted = await extractText(pdf, { mergePages: false })
        pages = extracted.text
      } finally {
        try {
          const disposable = pdf as unknown as {
            destroy?: () => Promise<void> | void
            cleanup?: () => Promise<void> | void
          }
          if (typeof disposable.destroy === 'function') {
            await disposable.destroy()
          } else if (typeof disposable.cleanup === 'function') {
            await disposable.cleanup()
          }
        } catch {
          // ignore pdf cleanup error
        }
      }

      const pageArray = Array.isArray(pages) ? pages : [String(pages || '')]
      const cleanedPages = pageArray
        .map((p) =>
          p
            .replace(/\r\n/g, '\n')
            .replace(/[ \t]+\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim()
        )
        .filter(Boolean)

      if (cleanedPages.length === 0) {
        warnings.push(
          `${fileName} 未检测到可提取文本（可能是纯图片扫描件 PDF）`
        )
      } else {
        const mdParts: string[] = [`# ${title}`, '']
        if (cleanedPages.length === 1) {
          mdParts.push(cleanedPages[0])
        } else {
          cleanedPages.forEach((pageText, idx) => {
            mdParts.push(`## 第 ${idx + 1} 页`, '', pageText, '')
          })
        }

        const note = db.createImportedNote({
          ...toImportedFolderOption(targetFolderId),
          title,
          contentMd: mdParts.join('\n').trim(),
          sourceFormat: 'pdf',
          hasCrossFormatCompanion: hasCrossFormatCompanionFile(filePath, dedupContext),
          dedupSession: dedupContext?.session,
          onUpgradedNote: dedupContext?.onUpgradedNote
        })
        if (note) importedNotes.push(note)
        else skippedDuplicates++
      }
    } catch (err) {
      warnings.push(
        `导入 PDF ${fileName} 失败: ${err instanceof Error ? err.message : String(err)}`
      )
    }

    onProgress?.({
      phase: 'importing',
      label: '正在提取 PDF 文本…',
      currentItem: fileName,
      percent: total > 0 ? Math.round(((i + 1) / total) * 100) : 100,
      completed: i + 1,
      total,
      importedNotes: importedNotes.length,
      importedFolders: 0,
      extractedImages: 0,
      warningsCount: warnings.length
    })
    await maybeYield()
  }

  return { importedNotes, importedFolders: 0, extractedImages: 0, skippedDuplicates, warnings }
}

/**
 * Import HTML (.html / .htm) files cleanly to GFM Markdown while migrating local images into Vault/assets/.
 */
export async function importHtmlFiles(
  db: VaultDatabase,
  filePaths: string[],
  targetFolderId: FolderIdTarget = null,
  sourceRoot?: string,
  onProgress?: ImportProgressCallback,
  dedupContext?: ImportDedupContext
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []
  let skippedDuplicates = 0
  let extractedImages = 0
  const turndown = createTurndown()
  const total = filePaths.length
  const maybeYield = createYieldClock()

  for (let i = 0; i < filePaths.length; i++) {
    const filePath = filePaths[i]
    const fileName = path.basename(filePath)
    onProgress?.({
      phase: 'importing',
      label: '正在导入 HTML 网页…',
      currentItem: fileName,
      percent: total > 0 ? Math.round((i / total) * 100) : 0,
      completed: i,
      total,
      importedNotes: importedNotes.length,
      importedFolders: 0,
      extractedImages,
      warningsCount: warnings.length
    })
    try {
      const rawHtml = await readTextFileSmart(filePath)
      const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(rawHtml)
      const fileBase = path.basename(filePath, path.extname(filePath)).normalize('NFC')
      const title =
        (titleMatch ? unescapeHtmlEntities(titleMatch[1]).trim() : '') || fileBase || '导入网页'

      const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(rawHtml)
      const rawBody = (bodyMatch ? bodyMatch[1] : rawHtml).replace(
        /<div\b[^>]*\bdata-mv-export-meta\s*=\s*["']true["'][^>]*>[\s\S]*?<\/div>/gi,
        ''
      )
      const cleanHtml = sanitizeNoteHtml(rawBody)

      let markdown = turndown.turndown(cleanHtml).replace(/\n{3,}/g, '\n\n').trim()

      // Migrate local relative & embedded Base64 images referenced inside the HTML
      const sourceDir = path.dirname(filePath)
      const effectiveRoot = sourceRoot ?? sourceDir
      const isFolderOrZipScope = path.resolve(effectiveRoot) !== path.resolve(sourceDir)
      const imgs = findMarkdownImages(markdown)
      const resolvedCache = new Map<string, string>()
      const replacementsByStart = new Map<number, string>()
      let fileImages = 0
      for (const img of imgs) {
        const src = img.src.trim()
        if (!src || /^https?:\/\//i.test(src)) continue
        const cached = resolvedCache.get(src)
        if (cached) {
          replacementsByStart.set(img.start, cached)
          continue
        }
        if (/^data:image\//i.test(src)) {
          try {
            const att = importDataUriImage(db, src, fileBase)
            fileImages++
            resolvedCache.set(src, att.relPath)
            replacementsByStart.set(img.start, att.relPath)
          } catch {
            // keep original data URI if invalid
          }
          continue
        }
        if (src.startsWith('data:')) continue
        try {
          const att = importLocalImage(db, src, sourceDir, effectiveRoot, {
            allowRootRelative: isFolderOrZipScope
          })
          fileImages++
          resolvedCache.set(src, att.relPath)
          replacementsByStart.set(img.start, att.relPath)
        } catch {
          warnings.push(`跳过无法安全读取的本地图片: ${src}`)
        }
      }

      if (replacementsByStart.size > 0) {
        markdown = rewriteMarkdownImages(markdown, (img) => replacementsByStart.get(img.start) ?? null)
      }

      let upgradedInPlace = false
      const note = db.createImportedNote({
        ...toImportedFolderOption(targetFolderId),
        title,
        contentMd: markdown,
        sourceFormat: 'html',
        hasCrossFormatCompanion: hasCrossFormatCompanionFile(filePath, dedupContext),
        dedupSession: dedupContext?.session,
        onUpgradedNote: (upgraded) => {
          upgradedInPlace = true
          dedupContext?.onUpgradedNote?.(upgraded)
        }
      })
      if (note) {
        importedNotes.push(note)
        extractedImages += fileImages
      } else {
        skippedDuplicates++
        if (upgradedInPlace) extractedImages += fileImages
      }
    } catch (err) {
      warnings.push(
        `导入 HTML ${fileName} 失败: ${err instanceof Error ? err.message : String(err)}`
      )
    }

    onProgress?.({
      phase: 'importing',
      label: '正在导入 HTML 网页…',
      currentItem: fileName,
      percent: total > 0 ? Math.round(((i + 1) / total) * 100) : 100,
      completed: i + 1,
      total,
      importedNotes: importedNotes.length,
      importedFolders: 0,
      extractedImages,
      warningsCount: warnings.length
    })
    await maybeYield()
  }

  return { importedNotes, importedFolders: 0, extractedImages, skippedDuplicates, warnings }
}

const RTF_IGNORED_DESTINATIONS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'header',
  'headerl',
  'headerr',
  'headerf',
  'footer',
  'footerl',
  'footerr',
  'footerf',
  'listtable',
  'listoverridetable',
  'revtbl',
  'rsidtbl',
  'generator',
  'themedata',
  'colorschememapping',
  'latentstyles',
  'datastore',
  'xmlnstbl'
])

function rtfCodePageToEncoding(cpg: number): string {
  switch (cpg) {
    case 936:
    case 54936:
      return 'gb18030'
    case 950:
      return 'big5'
    case 932:
      return 'shift_jis'
    case 949:
      return 'euc-kr'
    case 65001:
      return 'utf-8'
    case 1252:
    default:
      return 'windows-1252'
  }
}

export function extractPlainTextFromRtf(buf: Buffer): string {
  const ascii = buf.toString('latin1')
  const cpgMatch = /\\ansicpg(\d+)/.exec(ascii)
  const encoding = cpgMatch ? rtfCodePageToEncoding(Number(cpgMatch[1])) : 'gb18030'
  let decoder: TextDecoder
  try {
    decoder = new TextDecoder(encoding, { fatal: false })
  } catch {
    decoder = new TextDecoder('windows-1252', { fatal: false })
  }

  interface RtfGroupState {
    skip: boolean
    uc: number
  }
  const stack: RtfGroupState[] = [{ skip: false, uc: 1 }]
  let skipChars = 0
  let hexBytes: number[] = []
  const parts: string[] = []

  const flushHexBytes = () => {
    if (hexBytes.length === 0) return
    const bytes = Uint8Array.from(hexBytes)
    hexBytes = []
    if (!stack[stack.length - 1].skip) {
      parts.push(decoder.decode(bytes))
    }
  }

  const pushText = (text: string) => {
    flushHexBytes()
    if (!stack[stack.length - 1].skip) {
      parts.push(text)
    }
  }

  let i = 0
  while (i < ascii.length) {
    const ch = ascii[i]
    if (ch === '{') {
      flushHexBytes()
      const parent = stack[stack.length - 1]
      stack.push({ skip: parent.skip, uc: parent.uc })
      i++
      continue
    }
    if (ch === '}') {
      flushHexBytes()
      if (stack.length > 1) stack.pop()
      i++
      continue
    }
    if (ch === '\\') {
      const next = ascii[i + 1]
      if (!next) break
      if (next === '*' && ascii[i + 2] === '\\') {
        flushHexBytes()
        stack[stack.length - 1].skip = true
        i += 2
        continue
      }
      if (next === "'") {
        const hex = ascii.slice(i + 2, i + 4)
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          if (skipChars > 0) {
            skipChars--
          } else {
            hexBytes.push(parseInt(hex, 16))
          }
          i += 4
          continue
        }
      }
      if (next === '\\' || next === '{' || next === '}') {
        if (skipChars > 0) skipChars--
        else pushText(next)
        i += 2
        continue
      }
      if (next === '\r' || next === '\n') {
        pushText('\n')
        i += 2
        continue
      }
      if (next === '~') {
        pushText(' ')
        i += 2
        continue
      }
      if (next === '-' || next === '_') {
        if (next === '_') pushText('-')
        i += 2
        continue
      }
      const ctrlMatch = /^\\([a-zA-Z]+)(-?\d*) ?/.exec(ascii.slice(i))
      if (ctrlMatch) {
        const word = ctrlMatch[1].toLowerCase()
        const paramRaw = ctrlMatch[2]
        const param = paramRaw ? Number(paramRaw) : NaN
        i += ctrlMatch[0].length
        if (word === 'u' && Number.isFinite(param)) {
          const code = param < 0 ? param + 65536 : param
          pushText(String.fromCharCode(code))
          skipChars = stack[stack.length - 1].uc
          continue
        }
        if (word === 'uc' && Number.isFinite(param)) {
          stack[stack.length - 1].uc = Math.max(0, param)
          continue
        }
        if (RTF_IGNORED_DESTINATIONS.has(word)) {
          flushHexBytes()
          stack[stack.length - 1].skip = true
          continue
        }
        if (word === 'par' || word === 'line' || word === 'row') {
          pushText('\n')
          continue
        }
        if (word === 'tab' || word === 'cell') {
          pushText('\t')
          continue
        }
        flushHexBytes()
        continue
      }
      i += 2
      continue
    }
    if (ch === '\r' || ch === '\n') {
      i++
      continue
    }
    if (skipChars > 0) {
      skipChars--
      i++
      continue
    }
    pushText(ch)
    i++
  }
  flushHexBytes()
  return parts
    .join('')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Import RTF (.rtf) rich text documents.
 * macOS uses native textutil -> HTML -> Markdown; Windows/Linux falls back to clean RTF text extraction.
 */
export async function importRtfFiles(
  db: VaultDatabase,
  filePaths: string[],
  targetFolderId: FolderIdTarget = null,
  onProgress?: ImportProgressCallback,
  dedupContext?: ImportDedupContext
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []
  let skippedDuplicates = 0
  const turndown = createTurndown()
  const total = filePaths.length
  const maybeYield = createYieldClock()

  for (let i = 0; i < filePaths.length; i++) {
    const filePath = filePaths[i]
    const fileName = path.basename(filePath)
    onProgress?.({
      phase: 'importing',
      label: '正在导入 RTF 文档…',
      currentItem: fileName,
      percent: total > 0 ? Math.round((i / total) * 100) : 0,
      completed: i,
      total,
      importedNotes: importedNotes.length,
      importedFolders: 0,
      extractedImages: 0,
      warningsCount: warnings.length
    })
    try {
      const title = path.basename(filePath, path.extname(filePath)) || 'RTF 笔记'
      let markdown = ''

      if (process.platform === 'darwin') {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-rtf-'))
        const tmpHtml = path.join(tmpDir, 'out.html')
        try {
          await execFileAsync('/usr/bin/textutil', ['-convert', 'html', filePath, '-output', tmpHtml], {
            timeout: 30000
          })
          const html = fs.readFileSync(tmpHtml, 'utf8')
          const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html)
          markdown = turndown.turndown(bodyMatch ? bodyMatch[1] : html).trim()
        } finally {
          try {
            fs.rmSync(tmpDir, { recursive: true, force: true })
          } catch {
            // ignore
          }
        }
      } else {
        markdown = extractPlainTextFromRtf(fs.readFileSync(filePath))
      }

      const note = db.createImportedNote({
        ...toImportedFolderOption(targetFolderId),
        title,
        contentMd: markdown,
        sourceFormat: 'rtf',
        hasCrossFormatCompanion: hasCrossFormatCompanionFile(filePath, dedupContext),
        dedupSession: dedupContext?.session,
        onUpgradedNote: dedupContext?.onUpgradedNote
      })
      if (note) importedNotes.push(note)
      else skippedDuplicates++
    } catch (err) {
      warnings.push(
        `导入 RTF ${fileName} 失败: ${err instanceof Error ? err.message : String(err)}`
      )
    }

    onProgress?.({
      phase: 'importing',
      label: '正在导入 RTF 文档…',
      currentItem: fileName,
      percent: total > 0 ? Math.round(((i + 1) / total) * 100) : 100,
      completed: i + 1,
      total,
      importedNotes: importedNotes.length,
      importedFolders: 0,
      extractedImages: 0,
      warningsCount: warnings.length
    })
    await maybeYield()
  }

  return { importedNotes, importedFolders: 0, extractedImages: 0, skippedDuplicates, warnings }
}

const MAX_ZIP_FILE_BYTES = 200 * 1024 * 1024 // 200 MB compressed archive cap
const MAX_ZIP_ENTRY_BYTES = 50 * 1024 * 1024 // 50 MB per extracted file
const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 300 * 1024 * 1024 // 300 MB total extracted cap
const MAX_ZIP_ENTRIES = 10_000
const WINDOWS_RESERVED_NAME_RE = /^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i

const TEXT_IMPORT_EXTS = new Set(['.md', '.markdown', '.txt', '.json', '.sql'])

const IMPORTABLE_FOLDER_DOC_EXTS = new Set([
  ...TEXT_IMPORT_EXTS,
  '.docx',
  '.doc',
  '.xlsx',
  '.xls',
  '.csv',
  '.tsv',
  '.pdf',
  '.html',
  '.htm',
  '.rtf'
])

export interface ZipImportOptions {
  localizeRemoteImages?: boolean
  maxEntryBytes?: number
  maxTotalUncompressedBytes?: number
  maxEntries?: number
  onProgress?: ImportProgressCallback
  dedupContext?: ImportDedupContext
}

function isImportableFolderDocExt(ext: string): boolean {
  return IMPORTABLE_FOLDER_DOC_EXTS.has(ext.toLowerCase())
}

function isIgnoredImportSegment(segment: string): boolean {
  return segment === '__MACOSX' || segment === 'node_modules' || segment.startsWith('.')
}

function isIgnoredImportFileName(name: string): boolean {
  return isIgnoredImportSegment(name) || name.startsWith('~$') || /^(thumbs\.db|desktop\.ini)$/i.test(name)
}

async function importFolderDocument(
  db: VaultDatabase,
  filePath: string,
  targetFolderId: FolderIdTarget,
  sourceRoot: string,
  options: { localizeRemoteImages?: boolean },
  dedupContext?: ImportDedupContext
): Promise<ImportResult> {
  const ext = path.extname(filePath).toLowerCase()
  switch (ext) {
    case '.docx':
    case '.doc':
      return importWordFiles(db, [filePath], targetFolderId, undefined, dedupContext)
    case '.xlsx':
    case '.xls':
    case '.csv':
    case '.tsv':
      return importExcelOrCsvFiles(db, [filePath], targetFolderId, undefined, dedupContext)
    case '.pdf':
      return importPdfFiles(db, [filePath], targetFolderId, undefined, dedupContext)
    case '.html':
    case '.htm':
      return importHtmlFiles(db, [filePath], targetFolderId, sourceRoot, undefined, dedupContext)
    case '.rtf':
      return importRtfFiles(db, [filePath], targetFolderId, undefined, dedupContext)
    case '.md':
    case '.markdown':
    case '.txt':
    case '.json':
    case '.sql': {
      const warnings: string[] = []
      try {
        const result = await importSingleTextFile(
          db,
          filePath,
          targetFolderId,
          options,
          warnings,
          sourceRoot,
          true,
          dedupContext
        )
        return {
          importedNotes: result.note ? [result.note] : [],
          importedFolders: 0,
          extractedImages: result.extractedImages,
          skippedDuplicates: result.note ? 0 : 1,
          warnings
        }
      } catch (err) {
        warnings.push(`导入 ${path.basename(filePath)} 失败: ${err instanceof Error ? err.message : String(err)}`)
        return { importedNotes: [], importedFolders: 0, extractedImages: 0, skippedDuplicates: 0, warnings }
      }
    }
    default:
      return { importedNotes: [], importedFolders: 0, extractedImages: 0, skippedDuplicates: 0, warnings: [] }
  }
}

function decodeZipFileName(bytes: string[] | Uint8Array | Buffer): string {
  let raw: Uint8Array
  if (bytes instanceof Uint8Array) {
    raw = bytes
  } else if (Array.isArray(bytes)) {
    const nums = bytes.map((b) => (typeof b === 'number' ? b : String(b).charCodeAt(0)))
    raw = Uint8Array.from(nums)
  } else {
    raw = new Uint8Array(0)
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw).normalize('NFC')
  } catch {
    try {
      return new TextDecoder('gb18030').decode(raw).normalize('NFC')
    } catch {
      return new TextDecoder('utf-8').decode(raw).normalize('NFC')
    }
  }
}

function sanitizeZipSegment(seg: string, isFile: boolean): string {
  if (
    seg &&
    !/[<>:"|?*\x00-\x1f]|[. ]$/.test(seg) &&
    !WINDOWS_RESERVED_NAME_RE.test(seg) &&
    seg.length <= 200 &&
    Buffer.byteLength(seg, 'utf8') <= 240
  ) {
    return seg
  }
  if (isFile) {
    const rawExt = path.extname(seg)
    const cleanExt = rawExt
      ? '.' + rawExt.slice(1).replace(/[<>:"/\\|?*\x00-\x1f. ]/g, '').slice(0, 20)
      : ''
    const base = rawExt ? seg.slice(0, -rawExt.length) : seg
    const safeBase = sanitizeFileName(base, 'file')
    return `${safeBase}${cleanExt}`
  }
  return sanitizeFileName(seg, 'folder')
}

type ParsedZipPath =
  | { status: 'ok'; segments: string[] }
  | { status: 'ignore' }
  | { status: 'unsafe'; reason: string }

function parseSafeZipEntryPath(entry: JSZip.JSZipObject): ParsedZipPath {
  const rawName = (entry.unsafeOriginalName ?? entry.name).normalize('NFC')

  // Never extract Unix symbolic links stored in ZIP archives
  if (typeof entry.unixPermissions === 'number' && (entry.unixPermissions & 0o170000) === 0o120000) {
    return { status: 'unsafe', reason: `跳过压缩包内符号链接: ${rawName}` }
  }

  if (rawName.includes('\x00')) {
    return { status: 'unsafe', reason: `跳过不安全的压缩包路径: ${rawName}` }
  }

  const normalized = rawName.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    return { status: 'unsafe', reason: `跳过不安全的压缩包绝对路径: ${rawName}` }
  }

  const parts = normalized.split('/')
  while (parts.length > 0 && parts[parts.length - 1] === '') {
    parts.pop()
  }
  while (parts.length > 0 && parts[0] === '.') {
    parts.shift()
  }

  const nonEmptyParts = parts.filter((p) => p !== '')
  if (nonEmptyParts.length === 0) {
    return { status: 'ignore' }
  }

  if (nonEmptyParts.some((p) => p === '..' || p === '.')) {
    return { status: 'unsafe', reason: `跳过包含越权路径的压缩包条目: ${rawName}` }
  }

  for (let i = 0; i < nonEmptyParts.length; i++) {
    const seg = nonEmptyParts[i]
    if (isIgnoredImportSegment(seg)) {
      return { status: 'ignore' }
    }
    if (i === nonEmptyParts.length - 1 && isIgnoredImportFileName(seg)) {
      return { status: 'ignore' }
    }
  }

  const safeSegments = nonEmptyParts.map((seg, i) =>
    sanitizeZipSegment(seg, !entry.dir && i === nonEmptyParts.length - 1)
  )
  return { status: 'ok', segments: safeSegments }
}

class ZipSizeLimitError extends Error {
  public readonly isTotalLimit: boolean
  constructor(message: string, isTotalLimit: boolean) {
    super(message)
    this.isTotalLimit = isTotalLimit
  }
}

async function streamZipEntryToFile(
  entry: JSZip.JSZipObject,
  destPath: string,
  maxEntryBytes: number,
  remainingTotalBytes: number
): Promise<number> {
  const limit = Math.min(maxEntryBytes, remainingTotalBytes)
  fs.mkdirSync(path.dirname(destPath), { recursive: true })

  return new Promise<number>((resolve, reject) => {
    const readStream = entry.nodeStream('nodebuffer') as NodeJS.ReadableStream & {
      destroy?: (err?: Error) => void
      pause?: () => void
    }
    const writeStream = fs.createWriteStream(destPath, { flags: 'wx' })
    let written = 0
    let settled = false

    const fail = (err: Error) => {
      if (settled) return
      settled = true
      try {
        readStream.pause?.()
        readStream.destroy?.()
      } catch {
        // ignore
      }
      const cleanupAndReject = () => {
        try {
          if (fs.existsSync(destPath)) fs.unlinkSync(destPath)
        } catch {
          // ignore
        }
        reject(err)
      }
      if (writeStream.closed || writeStream.destroyed) {
        cleanupAndReject()
      } else {
        writeStream.once('close', cleanupAndReject)
        writeStream.destroy()
      }
    }

    readStream.on('data', (chunk: Buffer) => {
      if (settled) return
      written += chunk.byteLength
      if (written > limit) {
        const isTotal = written > remainingTotalBytes && written <= maxEntryBytes
        fail(
          new ZipSizeLimitError(
            isTotal
              ? '压缩包解压总大小超过安全上限，已停止继续解压'
              : `压缩包内单个文件超过大小限制 (${Math.max(1, Math.round(maxEntryBytes / 1024 / 1024))} MB)`,
            isTotal
          )
        )
        return
      }
      if (!writeStream.write(chunk)) {
        readStream.pause?.()
        writeStream.once('drain', () => {
          if (!settled) readStream.resume()
        })
      }
    })

    readStream.on('error', (err: Error) => fail(err))
    writeStream.on('error', (err: Error) => fail(err))

    readStream.on('end', () => {
      if (settled) return
      writeStream.end()
    })

    writeStream.on('finish', () => {
      if (settled) return
      settled = true
      resolve(written)
    })
  })
}

function containsImportableDocs(dir: string): boolean {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return false
  }
  for (const e of entries) {
    if (isIgnoredImportFileName(e.name)) continue
    if (e.isFile() && isImportableFolderDocExt(path.extname(e.name))) return true
    if (e.isDirectory() && containsImportableDocs(path.join(dir, e.name))) return true
  }
  return false
}

function countImportableDocs(dir: string): number {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  let count = 0
  for (const e of entries) {
    if (isIgnoredImportFileName(e.name)) continue
    if (e.isFile() && isImportableFolderDocExt(path.extname(e.name))) count++
    else if (e.isDirectory()) count += countImportableDocs(path.join(dir, e.name))
  }
  return count
}

/**
 * Import an entire folder packaged as a .zip archive, preserving folder hierarchy,
 * supporting all MarkVault document formats (Markdown, Word, Excel/CSV, PDF, HTML, RTF)
 * and migrating referenced local images (including MarkVault's own ZIP exports).
 */
export async function importZipFolder(
  db: VaultDatabase,
  zipPath: string,
  targetFolderId: string | null = null,
  options: ZipImportOptions = {}
): Promise<ImportResult> {
  const importedNotes: ImportResult['importedNotes'] = []
  const warnings: string[] = []
  let skippedDuplicates = 0
  let extractedImages = 0
  let importedFolders = 0
  const countCreatedFolder = () => { importedFolders++ }
  const maybeYield = createYieldClock()

  const zipFileName = path.basename(zipPath)
  const maxEntryBytes = options.maxEntryBytes ?? MAX_ZIP_ENTRY_BYTES
  const maxTotalBytes = options.maxTotalUncompressedBytes ?? MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES
  const maxEntries = options.maxEntries ?? MAX_ZIP_ENTRIES
  const onProgress = options.onProgress

  let extractRoot: string | null = null

  try {
    onProgress?.({
      phase: 'preparing',
      label: '正在读取压缩包…',
      currentItem: zipFileName,
      percent: 2,
      completed: 0,
      total: 0,
      importedNotes: 0,
      importedFolders: 0,
      extractedImages: 0,
      warningsCount: 0
    })

    const stat = fs.statSync(zipPath)
    if (!stat.isFile()) {
      warnings.push(`跳过无效压缩包: ${zipFileName}`)
      return { importedNotes, importedFolders: 0, extractedImages, skippedDuplicates, warnings }
    }
    if (stat.size > MAX_ZIP_FILE_BYTES) {
      warnings.push(
        `压缩包 "${zipFileName}" 超过大小限制 (${Math.round(MAX_ZIP_FILE_BYTES / 1024 / 1024)} MB)`
      )
      return { importedNotes, importedFolders: 0, extractedImages, skippedDuplicates, warnings }
    }

    const zipBuffer = fs.readFileSync(zipPath)
    let zip: JSZip
    try {
      zip = await JSZip.loadAsync(zipBuffer, { decodeFileName: decodeZipFileName })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (/encrypt/i.test(msg)) {
        warnings.push(`压缩包 "${zipFileName}" 已加密，暂不支持导入加密 ZIP 文件`)
      } else {
        warnings.push(`无法解析压缩包 "${zipFileName}"（文件可能已损坏或不是有效的 ZIP 格式）`)
      }
      return { importedNotes, importedFolders: 0, extractedImages, skippedDuplicates, warnings }
    }

    const entries = Object.values(zip.files)
    if (entries.length > maxEntries) {
      warnings.push(`压缩包 "${zipFileName}" 包含条目过多（超过 ${maxEntries} 个），已中止导入`)
      return { importedNotes, importedFolders: 0, extractedImages, skippedDuplicates, warnings }
    }

    // Pre-plan extractable entries so extraction phase has an exact total
    const plannedEntries: Array<{
      entry: JSZip.JSZipObject
      segments: string[]
      isDoc: boolean
      isImg: boolean
    }> = []

    for (const entry of entries) {
      if (entry.dir) continue
      const parsedPath = parseSafeZipEntryPath(entry)
      if (parsedPath.status === 'ignore') continue
      if (parsedPath.status === 'unsafe') {
        warnings.push(parsedPath.reason)
        continue
      }
      const fileName = parsedPath.segments[parsedPath.segments.length - 1]
      const ext = path.extname(fileName).toLowerCase()
      const isDoc = isImportableFolderDocExt(ext)
      const isImg = mimeTypeFromExt(ext).startsWith('image/')
      if (!isDoc && !isImg) continue
      plannedEntries.push({ entry, segments: parsedPath.segments, isDoc, isImg })
    }

    extractRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-zip-'))
    const usedRelPaths = new Set<string>()
    let totalExtractedBytes = 0
    const extractTotal = plannedEntries.length

    for (let idx = 0; idx < plannedEntries.length; idx++) {
      const { entry, isDoc, isImg } = plannedEntries[idx]
      const segments = [...plannedEntries[idx].segments]
      const fileName = segments[segments.length - 1]
      const ext = path.extname(fileName).toLowerCase()

      // Avoid case-insensitive or post-sanitization collisions on disk
      let relPosix = segments.join('/')
      if (usedRelPaths.has(relPosix.toLowerCase())) {
        if (!isDoc) continue
        const base = ext ? fileName.slice(0, -ext.length) : fileName
        let suffix = 2
        while (usedRelPaths.has(relPosix.toLowerCase())) {
          segments[segments.length - 1] = `${base}-${suffix++}${ext}`
          relPosix = segments.join('/')
        }
      }

      onProgress?.({
        phase: 'extracting',
        label: '正在解压压缩包…',
        currentItem: relPosix,
        percent: 5 + (extractTotal > 0 ? Math.round((idx / extractTotal) * 35) : 35),
        completed: idx,
        total: extractTotal,
        importedNotes: 0,
        importedFolders: 0,
        extractedImages: 0,
        warningsCount: warnings.length
      })

      let destPath: string
      try {
        destPath = resolveInsideVault(extractRoot, relPosix)
      } catch {
        warnings.push(`跳过不安全的压缩包路径: ${entry.unsafeOriginalName ?? entry.name}`)
        continue
      }

      const remaining = maxTotalBytes - totalExtractedBytes
      if (remaining <= 0) {
        warnings.push(`压缩包 "${zipFileName}" 解压总大小已达安全上限，已停止继续解压`)
        break
      }

      try {
        const entryLimit = isImg ? Math.min(MAX_IMPORTED_IMAGE_BYTES, maxEntryBytes) : maxEntryBytes
        const written = await streamZipEntryToFile(entry, destPath, entryLimit, remaining)
        totalExtractedBytes += written
        usedRelPaths.add(relPosix.toLowerCase())
      } catch (err) {
        if (err instanceof ZipSizeLimitError) {
          warnings.push(`[${zipFileName}] ${err.message}: ${relPosix}`)
          if (err.isTotalLimit) break
        } else {
          warnings.push(
            `解压 ${relPosix} 失败: ${err instanceof Error ? err.message : String(err)}`
          )
        }
      }

      onProgress?.({
        phase: 'extracting',
        label: '正在解压压缩包…',
        currentItem: relPosix,
        percent: 5 + (extractTotal > 0 ? Math.round(((idx + 1) / extractTotal) * 35) : 35),
        completed: idx + 1,
        total: extractTotal,
        importedNotes: 0,
        importedFolders: 0,
        extractedImages: 0,
        warningsCount: warnings.length
      })
      await maybeYield()
    }

    if (!containsImportableDocs(extractRoot)) {
      warnings.push(`压缩包 "${zipFileName}" 中未找到可导入的文档文件`)
      return { importedNotes, importedFolders: 0, extractedImages, skippedDuplicates, warnings }
    }

    // Decide root folder cleanly:
    // If there are no root-level docs and exactly one top-level directory containing docs
    // (e.g. a zipped folder or MarkVault's own single-folder ZIP export alongside assets/),
    // unwrap that single directory to avoid redundant "Folder/Folder" double nesting.
    const topEntries = fs.readdirSync(extractRoot, { withFileTypes: true })
    const rootDocFiles = topEntries.filter(
      (e) => e.isFile() && !isIgnoredImportFileName(e.name) && isImportableFolderDocExt(path.extname(e.name))
    )
    const topDocDirs = topEntries.filter(
      (e) =>
        e.isDirectory() &&
        !isIgnoredImportSegment(e.name) &&
        containsImportableDocs(path.join(extractRoot!, e.name))
    )

    let walkStartDir = extractRoot
    let rootFolderName = path.basename(zipPath, path.extname(zipPath)) || '导入的压缩包'
    if (rootDocFiles.length === 0 && topDocDirs.length === 1) {
      rootFolderName = topDocDirs[0].name
      walkStartDir = path.join(extractRoot, topDocDirs[0].name)
    }

    const totalDocs = countImportableDocs(walkStartDir)
    let processedDocs = 0

    const zipFolderIds = new Map<string, string | null>()
    const resolveZipFolderId = (segments: string[]): string | null => {
      const key = segments.join('\0')
      if (zipFolderIds.has(key)) return zipFolderIds.get(key)!
      const parentId =
        segments.length <= 1 ? targetFolderId : resolveZipFolderId(segments.slice(0, -1))
      const id = db.findOrCreateFolderPath(
        [segments[segments.length - 1]],
        parentId,
        countCreatedFolder
      )
      zipFolderIds.set(key, id)
      return id
    }

    const absorbSubResult = (r: ImportResult) => {
      importedNotes.push(...r.importedNotes)
      extractedImages += r.extractedImages
      skippedDuplicates += r.skippedDuplicates
      warnings.push(...r.warnings)
    }

    const dedupContext = createScopedDedupContext(options.dedupContext, importedNotes)

    const walkExtracted = async (currentDir: string, folderSegments: string[]): Promise<void> => {
      const dirEntries = fs
        .readdirSync(currentDir, { withFileTypes: true })
        .sort(compareImportDirents)

      const dirDocPaths = dirEntries
        .filter(
          (entry) =>
            entry.isFile() &&
            !isIgnoredImportFileName(entry.name) &&
            isImportableFolderDocExt(path.extname(entry.name))
        )
        .map((entry) => path.join(currentDir, entry.name))
      for (const k of buildCrossFormatCompanionKeys(dirDocPaths)) {
        dedupContext.companionKeys?.add(k)
      }

      for (const entry of dirEntries) {
        if (isIgnoredImportFileName(entry.name)) continue
        const fullPath = path.join(currentDir, entry.name)

        if (entry.isDirectory()) {
          if (containsImportableDocs(fullPath)) {
            await walkExtracted(fullPath, [...folderSegments, entry.name])
          }
          continue
        }

        if (!entry.isFile()) continue
        const ext = path.extname(entry.name).toLowerCase()
        if (!isImportableFolderDocExt(ext)) continue

        const displayPath = path.relative(walkStartDir, fullPath).replace(/\\/g, '/')
        onProgress?.({
          phase: 'importing',
          label: '正在导入文档与图片…',
          currentItem: displayPath,
          percent: 40 + (totalDocs > 0 ? Math.round((processedDocs / totalDocs) * 60) : 0),
          completed: processedDocs,
          total: totalDocs,
          importedNotes: importedNotes.length,
          importedFolders,
          extractedImages,
          warningsCount: warnings.length
        })

        absorbSubResult(
          await importFolderDocument(
            db,
            fullPath,
            () => resolveZipFolderId(folderSegments),
            extractRoot!,
            options,
            dedupContext
          )
        )

        processedDocs++
        onProgress?.({
          phase: 'importing',
          label: '正在导入文档与图片…',
          currentItem: displayPath,
          percent: 40 + (totalDocs > 0 ? Math.round((processedDocs / totalDocs) * 60) : 60),
          completed: processedDocs,
          total: totalDocs,
          importedNotes: importedNotes.length,
          importedFolders,
          extractedImages,
          warningsCount: warnings.length
        })
        await maybeYield()
      }
    }

    await walkExtracted(walkStartDir, [rootFolderName])
  } catch (err) {
    warnings.push(
      `导入压缩包 "${zipFileName}" 失败: ${err instanceof Error ? err.message : String(err)}`
    )
  } finally {
    if (extractRoot) {
      try {
        fs.rmSync(extractRoot, { recursive: true, force: true })
      } catch {
        // ignore temp cleanup errors
      }
    }
  }

  return {
    importedNotes,
    importedFolders,
    extractedImages,
    skippedDuplicates,
    warnings
  }
}

/**
 * Import one or more .zip folder archives into the Vault.
 */
export async function importZipFolders(
  db: VaultDatabase,
  zipPaths: string[],
  targetFolderId: string | null = null,
  options: ZipImportOptions = {}
): Promise<ImportResult> {
  if (zipPaths.length === 1) {
    return importZipFolder(db, zipPaths[0], targetFolderId, options)
  }

  const importedNotes: ImportResult['importedNotes'] = []
  let importedFolders = 0
  let extractedImages = 0
  const warnings: string[] = []
  const { unique: uniquePaths, duplicateCount } = dedupeInputPaths(zipPaths)
  const totalZips = uniquePaths.length
  let skippedDuplicates = duplicateCount
  const dedupContext = createScopedDedupContext(options.dedupContext, importedNotes)

  for (const [i, zipPath] of uniquePaths.entries()) {
    const sliceStart = (i / totalZips) * 100
    const sliceEnd = ((i + 1) / totalZips) * 100
    const subProgress = mapProgressSlice(options.onProgress, sliceStart, sliceEnd, {
      notes: importedNotes.length,
      folders: importedFolders,
      images: extractedImages,
      warnings: warnings.length
    })
    const res = await importZipFolder(db, zipPath, targetFolderId, {
      ...options,
      onProgress: subProgress,
      dedupContext
    })
    importedNotes.push(...res.importedNotes)
    importedFolders += res.importedFolders
    extractedImages += res.extractedImages
    skippedDuplicates += res.skippedDuplicates
    warnings.push(...res.warnings)
  }

  return { importedNotes, importedFolders, extractedImages, skippedDuplicates, warnings }
}

/**
 * Unified smart importer supporting Word, Excel/CSV, PDF, HTML, RTF, Markdown/TXT, ZIP archives and folders.
 */
export async function importAnySupportedPaths(
  db: VaultDatabase,
  filePaths: string[],
  targetFolderId: string | null = null,
  onProgress?: ImportProgressCallback,
  options: { localizeRemoteImages?: boolean } = {}
): Promise<ImportResult> {
  onProgress?.({
    phase: 'preparing',
    label: '正在扫描待导入项目…',
    percent: null,
    completed: 0,
    total: 0,
    importedNotes: 0,
    importedFolders: 0,
    extractedImages: 0,
    warningsCount: 0
  })

  const wordFiles: string[] = []
  const excelFiles: string[] = []
  const pdfFiles: string[] = []
  const htmlFiles: string[] = []
  const rtfFiles: string[] = []
  const textFiles: string[] = []
  const zipFiles: string[] = []
  const dirs: string[] = []
  const warnings: string[] = []

  const { unique: uniquePaths, duplicateCount } = dedupeInputPaths(filePaths)
  let skippedDuplicates = duplicateCount
  for (const fp of uniquePaths) {
    if (!fs.existsSync(fp)) continue
    const stat = fs.statSync(fp)
    if (stat.isDirectory()) {
      dirs.push(fp)
      continue
    }
    const ext = path.extname(fp).toLowerCase()
    if (ext === '.docx' || ext === '.doc') wordFiles.push(fp)
    else if (ext === '.xlsx' || ext === '.xls' || ext === '.csv' || ext === '.tsv')
      excelFiles.push(fp)
    else if (ext === '.pdf') pdfFiles.push(fp)
    else if (ext === '.html' || ext === '.htm') htmlFiles.push(fp)
    else if (ext === '.rtf') rtfFiles.push(fp)
    else if (TEXT_IMPORT_EXTS.has(ext)) textFiles.push(fp)
    else if (ext === '.zip') zipFiles.push(fp)
    else warnings.push(`暂不支持该文件格式: ${path.basename(fp)}`)
  }

  const importedNotes: ImportResult['importedNotes'] = []
  let importedFolders = 0
  let extractedImages = 0
  const looseFiles = [...textFiles, ...wordFiles, ...htmlFiles, ...rtfFiles, ...pdfFiles, ...excelFiles]
  const dedupContext = createScopedDedupContext(
    undefined,
    importedNotes,
    buildCrossFormatCompanionKeys(looseFiles)
  )
  // Prioritize native .md/.markdown over plain .txt/.json/.sql before lossy rich-document formats
  textFiles.sort((a, b) => getImportFormatPriority(a) - getImportFormatPriority(b))

  const absorb = (r: ImportResult) => {
    importedNotes.push(...r.importedNotes)
    importedFolders += r.importedFolders
    extractedImages += r.extractedImages
    skippedDuplicates += r.skippedDuplicates
    warnings.push(...r.warnings)
  }

  type ImportStep = {
    weight: number
    run: (cb: ImportProgressCallback | undefined) => Promise<ImportResult>
  }

  const steps: ImportStep[] = []
  if (textFiles.length > 0) {
    steps.push({
      weight: textFiles.length,
      run: (cb) =>
        importMarkdownFiles(db, textFiles, targetFolderId, {
          ...options,
          onProgress: cb,
          dedupContext
        })
    })
  }
  if (wordFiles.length > 0) {
    steps.push({
      weight: wordFiles.length,
      run: (cb) => importWordFiles(db, wordFiles, targetFolderId, cb, dedupContext)
    })
  }
  if (htmlFiles.length > 0) {
    steps.push({
      weight: htmlFiles.length,
      run: (cb) => importHtmlFiles(db, htmlFiles, targetFolderId, undefined, cb, dedupContext)
    })
  }
  if (rtfFiles.length > 0) {
    steps.push({
      weight: rtfFiles.length,
      run: (cb) => importRtfFiles(db, rtfFiles, targetFolderId, cb, dedupContext)
    })
  }
  if (pdfFiles.length > 0) {
    steps.push({
      weight: pdfFiles.length,
      run: (cb) => importPdfFiles(db, pdfFiles, targetFolderId, cb, dedupContext)
    })
  }
  if (excelFiles.length > 0) {
    steps.push({
      weight: excelFiles.length,
      run: (cb) => importExcelOrCsvFiles(db, excelFiles, targetFolderId, cb, dedupContext)
    })
  }
  if (zipFiles.length > 0) {
    steps.push({
      weight: zipFiles.length * 5,
      run: (cb) =>
        importZipFolders(db, zipFiles, targetFolderId, {
          ...options,
          onProgress: cb,
          dedupContext
        })
    })
  }
  for (const d of dirs) {
    steps.push({
      weight: 5,
      run: (cb) =>
        importMarkdownFolder(db, d, targetFolderId, {
          ...options,
          onProgress: cb,
          dedupContext
        })
    })
  }

  const totalWeight = steps.reduce((sum, s) => sum + s.weight, 0)
  let accWeight = 0

  for (const step of steps) {
    const startPct = totalWeight > 0 ? (accWeight / totalWeight) * 100 : 0
    accWeight += step.weight
    const endPct = totalWeight > 0 ? (accWeight / totalWeight) * 100 : 100
    const subProgress = mapProgressSlice(onProgress, startPct, endPct, {
      notes: importedNotes.length,
      folders: importedFolders,
      images: extractedImages,
      warnings: warnings.length
    })
    absorb(await step.run(subProgress))
  }

  return { importedNotes, importedFolders, extractedImages, skippedDuplicates, warnings }
}

// ==================== Extended Exporters (Plain TXT & CSV Tables) ====================

export function exportNoteToTxtFile(db: VaultDatabase, noteId: string, outputPath: string): void {
  const note = db.getNote(noteId)
  if (!note) throw new Error('笔记不存在')

  const plain = note.contentMd
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '[图片: $1]')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/==([^=]+)==/g, '$1')
    .replace(/`([^`]+)`/g, '$1')

  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  fs.writeFileSync(outputPath, `${note.title}\n${'='.repeat(Math.min(40, note.title.length * 2))}\n\n${plain}\n`, 'utf8')
}

export function exportNoteTablesToCsvFile(
  db: VaultDatabase,
  noteId: string,
  outputPath: string
): { tableCount: number; rowCount: number } {
  const note = db.getNote(noteId)
  if (!note) throw new Error('笔记不存在')

  const md = new MarkdownIt({ html: false })
  md.use(unwrapMarkdownFencePlugin)
  const tokens = md.parse(note.contentMd, {})
  const csvLines: string[] = []
  let tableCount = 0
  let rowCount = 0

  const csvEscape = (cell: string) => {
    const cleaned = cell.replace(/<br\s*\/?>/gi, ' ').trim()
    if (/[",\n\r]/.test(cleaned)) {
      return `"${cleaned.replace(/"/g, '""')}"`
    }
    return cleaned
  }

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type === 'table_open') {
      if (tableCount > 0) csvLines.push('')
      tableCount++
      let rowCells: string[] = []
      i++
      while (i < tokens.length && tokens[i].type !== 'table_close') {
        const cur = tokens[i]
        if (cur.type === 'tr_open') rowCells = []
        else if (cur.type === 'tr_close') {
          if (rowCells.length > 0) {
            csvLines.push(rowCells.map(csvEscape).join(','))
            rowCount++
          }
        } else if (cur.type === 'th_open' || cur.type === 'td_open') {
          const inline = tokens[i + 1]
          rowCells.push(inline ? inline.content : '')
          i += 2
        }
        i++
      }
    }
  }

  if (tableCount === 0) {
    throw new Error('当前笔记中没有检测到 Markdown 表格，无法导出 CSV')
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  // Prefix UTF-8 BOM so Microsoft Excel on Windows & macOS displays Chinese characters cleanly!
  fs.writeFileSync(outputPath, '\uFEFF' + csvLines.join('\r\n') + '\r\n', 'utf8')
  return { tableCount, rowCount }
}


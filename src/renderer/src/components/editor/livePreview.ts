import { EditorState, Facet, RangeSetBuilder, StateField, type Extension } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, WidgetType, keymap } from '@codemirror/view'
import katex from 'katex'
import hljs from '@shared/hljsCore'
import { renderMarkdownWithToc, renderMermaidBlocksInContainer } from '../../utils/markdown'

const IS_MAC = typeof navigator !== 'undefined' && navigator.platform.includes('Mac')

export interface LivePreviewCallbacks {
  onOpenWikiLink?: (title: string) => void
  onOpenImageLightbox?: (src: string) => void
  onEditTable?: (rawMarkdown: string, from: number, to: number) => void
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
  isDark?: boolean
}

export const livePreviewCallbacksFacet = Facet.define<
  LivePreviewCallbacks,
  LivePreviewCallbacks
>({
  combine: (vals) => vals[vals.length - 1] || {}
})

export const CODE_LANGUAGES: Array<{ value: string; label: string }> = [
  { value: 'ts', label: 'TypeScript' },
  { value: 'js', label: 'JavaScript' },
  { value: 'sql', label: 'SQL' },
  { value: 'java', label: 'Java' },
  { value: 'python', label: 'Python' },
  { value: 'go', label: 'Go' },
  { value: 'rust', label: 'Rust' },
  { value: 'bash', label: 'Bash / Shell' },
  { value: 'json', label: 'JSON' },
  { value: 'yaml', label: 'YAML' },
  { value: 'html', label: 'HTML / XML' },
  { value: 'css', label: 'CSS' },
  { value: 'markdown', label: 'Markdown' },
  { value: 'cpp', label: 'C / C++' },
  { value: 'csharp', label: 'C#' },
  { value: 'swift', label: 'Swift' },
  { value: 'kotlin', label: 'Kotlin' },
  { value: 'php', label: 'PHP' },
  { value: 'ruby', label: 'Ruby' },
  { value: 'dockerfile', label: 'Dockerfile' },
  { value: 'nginx', label: 'Nginx' },
  { value: 'diff', label: 'Diff' },
  { value: 'mermaid', label: 'Mermaid 图表' },
  { value: 'text', label: '纯文本' }
]

interface HljsSpan {
  from: number
  to: number
  cls: string
}

const hljsCache = new Map<string, HljsSpan[]>()
const MAX_HLJS_CACHE = 200

function decodeHtmlEntity(entity: string): string {
  switch (entity) {
    case '&lt;':
      return '<'
    case '&gt;':
      return '>'
    case '&amp;':
      return '&'
    case '&quot;':
      return '"'
    case '&#x27;':
    case '&#39;':
      return "'"
    case '&#x60;':
      return '`'
    default: {
      const hex = /^&#x([0-9a-fA-F]+);$/.exec(entity)
      if (hex) return String.fromCharCode(parseInt(hex[1], 16))
      const dec = /^&#(\d+);$/.exec(entity)
      if (dec) return String.fromCharCode(parseInt(dec[1], 10))
      return entity
    }
  }
}

/**
 * Convert highlight.js HTML output into exact character-offset token spans
 * so CodeMirror decorates real editable code lines with native syntax colors.
 */
function getHighlightSpans(code: string, lang: string): HljsSpan[] {
  const normalizedLang = lang.trim().toLowerCase()
  if (!normalizedLang || normalizedLang === 'text' || normalizedLang === 'plaintext') return []
  if (!hljs.getLanguage(normalizedLang)) return []

  const key = `${normalizedLang}\0${code}`
  const cached = hljsCache.get(key)
  if (cached) return cached

  let html = ''
  try {
    html = hljs.highlight(code, { language: normalizedLang, ignoreIllegals: true }).value
  } catch {
    return []
  }

  const spans: HljsSpan[] = []
  const classStack: string[] = []
  let offset = 0
  let i = 0

  while (i < html.length) {
    if (html[i] === '<') {
      const closeIdx = html.indexOf('>', i)
      if (closeIdx === -1) break
      const tag = html.slice(i, closeIdx + 1)
      if (tag.startsWith('</')) {
        classStack.pop()
      } else {
        const clsMatch = /class="([^"]+)"/.exec(tag)
        classStack.push(clsMatch ? clsMatch[1] : '')
      }
      i = closeIdx + 1
      continue
    }

    let textStart = i
    let decodedLen = 0
    while (i < html.length && html[i] !== '<') {
      if (html[i] === '&') {
        const semi = html.indexOf(';', i)
        if (semi !== -1 && semi - i <= 10) {
          decodedLen += decodeHtmlEntity(html.slice(i, semi + 1)).length
          i = semi + 1
          continue
        }
      }
      decodedLen++
      i++
    }

    if (i > textStart && decodedLen > 0) {
      const activeClasses = classStack.filter(Boolean).join(' ')
      if (activeClasses) {
        spans.push({ from: offset, to: offset + decodedLen, cls: activeClasses })
      }
      offset += decodedLen
    }
  }

  if (hljsCache.size >= MAX_HLJS_CACHE) {
    const firstKey = hljsCache.keys().next().value
    if (firstKey) hljsCache.delete(firstKey)
  }
  hljsCache.set(key, spans)
  return spans
}

function resolveVaultAssetUrl(rawSrc: string): string {
  const cleaned = rawSrc.trim().replace(/^\.\//, '')
  if (cleaned.startsWith('assets/')) {
    return `vault-asset://vault/${cleaned}`
  }
  return rawSrc.trim()
}

// ==================== Interactive Widgets ====================

class CodeHeaderWidget extends WidgetType {
  constructor(
    readonly lang: string,
    readonly openLineFrom: number,
    readonly openLineTo: number,
    readonly codeText: string,
    readonly blockFrom: number,
    readonly blockTo: number,
    readonly isMermaidEditing: boolean
  ) {
    super()
  }

  eq(other: CodeHeaderWidget): boolean {
    return (
      this.lang === other.lang &&
      this.openLineFrom === other.openLineFrom &&
      this.openLineTo === other.openLineTo &&
      this.codeText === other.codeText &&
      this.blockFrom === other.blockFrom &&
      this.blockTo === other.blockTo &&
      this.isMermaidEditing === other.isMermaidEditing
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const bar = document.createElement('div')
    bar.className = 'cm-live-code-header'
    bar.contentEditable = 'false'

    // Interactive Language Dropdown
    const select = document.createElement('select')
    select.className = 'cm-live-code-lang-select'
    select.setAttribute('aria-label', '选择代码语言')

    const normalized = (this.lang || 'text').toLowerCase()
    const hasNormalized = CODE_LANGUAGES.some((l) => l.value === normalized)
    if (!hasNormalized && normalized) {
      const customOpt = document.createElement('option')
      customOpt.value = normalized
      customOpt.textContent = normalized.toUpperCase()
      select.appendChild(customOpt)
    }
    for (const item of CODE_LANGUAGES) {
      const opt = document.createElement('option')
      opt.value = item.value
      opt.textContent = item.label
      select.appendChild(opt)
    }
    select.value = normalized || 'text'

    select.addEventListener('mousedown', (e) => e.stopPropagation())
    select.addEventListener('change', (e) => {
      e.stopPropagation()
      const nextLang = select.value === 'text' ? '' : select.value
      view.dispatch({
        changes: { from: this.openLineFrom, to: this.openLineTo, insert: '```' + nextLang }
      })
      view.focus()
    })
    bar.appendChild(select)

    const actions = document.createElement('div')
    actions.className = 'cm-live-code-actions'

    if (this.isMermaidEditing) {
      const doneBtn = document.createElement('button')
      doneBtn.type = 'button'
      doneBtn.className = 'cm-live-code-btn cm-live-code-btn-accent'
      doneBtn.textContent = '预览图表'
      doneBtn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
        const docLen = view.state.doc.length
        if (this.blockTo >= docLen) {
          view.dispatch({
            changes: { from: docLen, to: docLen, insert: '\n' },
            selection: { anchor: docLen + 1 }
          })
        } else {
          view.dispatch({ selection: { anchor: Math.min(docLen, this.blockTo + 1) } })
        }
        view.focus()
      })
      actions.appendChild(doneBtn)
    }

    const copyBtn = document.createElement('button')
    copyBtn.type = 'button'
    copyBtn.className = 'cm-live-code-btn'
    copyBtn.textContent = '复制'
    copyBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      void navigator.clipboard.writeText(this.codeText).then(() => {
        copyBtn.textContent = '已复制'
        copyBtn.classList.add('copied')
        setTimeout(() => {
          copyBtn.textContent = '复制'
          copyBtn.classList.remove('copied')
        }, 1500)
      })
    })
    actions.appendChild(copyBtn)

    const delBtn = document.createElement('button')
    delBtn.type = 'button'
    delBtn.className = 'cm-live-code-btn cm-live-code-btn-danger'
    delBtn.textContent = '删除'
    delBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      const deleteTo = Math.min(view.state.doc.length, this.blockTo + 1)
      view.dispatch({
        changes: { from: this.blockFrom, to: deleteTo, insert: '' }
      })
      view.focus()
    })
    actions.appendChild(delBtn)

    bar.appendChild(actions)
    return bar
  }

  ignoreEvent(): boolean {
    return true
  }
}

class CodeFooterWidget extends WidgetType {
  constructor(readonly closeLineTo: number) {
    super()
  }

  eq(other: CodeFooterWidget): boolean {
    return this.closeLineTo === other.closeLineTo
  }

  toDOM(view: EditorView): HTMLElement {
    const foot = document.createElement('div')
    foot.className = 'cm-live-code-footer'
    foot.contentEditable = 'false'

    const hint = document.createElement('span')
    hint.className = 'cm-live-code-exit-hint'
    hint.textContent = `点击此处或在块内按 ${IS_MAC ? '⌘↵' : 'Ctrl+↵'} 跳出代码块`
    foot.appendChild(hint)

    foot.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      const docLen = view.state.doc.length
      if (this.closeLineTo >= docLen) {
        view.dispatch({
          changes: { from: docLen, to: docLen, insert: '\n' },
          selection: { anchor: docLen + 1 }
        })
      } else {
        view.dispatch({ selection: { anchor: this.closeLineTo + 1 } })
      }
      view.focus()
    })

    return foot
  }

  ignoreEvent(): boolean {
    return true
  }
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly charPos: number
  ) {
    super()
  }

  eq(other: CheckboxWidget): boolean {
    return this.checked === other.checked && this.charPos === other.charPos
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('span')
    wrap.className = 'cm-live-checkbox-wrap'
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.checked = this.checked
    input.className = 'cm-live-checkbox'
    input.setAttribute('aria-label', this.checked ? '已完成任务' : '待办任务')
    input.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      view.dispatch({
        changes: {
          from: this.charPos,
          to: this.charPos + 1,
          insert: this.checked ? ' ' : 'x'
        }
      })
    })
    wrap.appendChild(input)
    return wrap
  }

  ignoreEvent(): boolean {
    return true
  }
}

class BulletWidget extends WidgetType {
  eq(): boolean {
    return true
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'cm-live-bullet'
    span.textContent = '•'
    return span
  }
}

class HrWidget extends WidgetType {
  eq(): boolean {
    return true
  }
  toDOM(): HTMLElement {
    const hr = document.createElement('div')
    hr.className = 'cm-live-hr'
    return hr
  }
}

class CalloutBadgeWidget extends WidgetType {
  constructor(
    readonly kind: string,
    readonly label: string
  ) {
    super()
  }
  eq(other: CalloutBadgeWidget): boolean {
    return this.kind === other.kind && this.label === other.label
  }
  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = `cm-live-callout-badge cm-live-callout-badge-${this.kind}`
    el.textContent = this.label
    return el
  }
}

class ImagePreviewWidget extends WidgetType {
  constructor(
    readonly alt: string,
    readonly rawSrc: string,
    readonly lineFrom: number
  ) {
    super()
  }

  eq(other: ImagePreviewWidget): boolean {
    return (
      this.alt === other.alt &&
      this.rawSrc === other.rawSrc &&
      this.lineFrom === other.lineFrom
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const resolved = resolveVaultAssetUrl(this.rawSrc)
    const callbacks = view.state.facet(livePreviewCallbacksFacet)

    const wrap = document.createElement('div')
    wrap.className = 'cm-live-image-card'
    wrap.contentEditable = 'false'

    const img = document.createElement('img')
    img.src = resolved
    img.alt = this.alt || '图片'
    img.className = 'cm-live-image-el'
    img.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      callbacks.onOpenImageLightbox?.(resolved)
    })
    wrap.appendChild(img)

    const toolbar = document.createElement('div')
    toolbar.className = 'cm-live-block-toolbar'

    const zoomBtn = document.createElement('button')
    zoomBtn.type = 'button'
    zoomBtn.className = 'cm-live-block-btn'
    zoomBtn.textContent = '放大'
    zoomBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      callbacks.onOpenImageLightbox?.(resolved)
    })

    const editBtn = document.createElement('button')
    editBtn.type = 'button'
    editBtn.className = 'cm-live-block-btn'
    editBtn.textContent = '编辑源码'
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      view.dispatch({ selection: { anchor: this.lineFrom } })
      view.focus()
    })

    toolbar.appendChild(zoomBtn)
    toolbar.appendChild(editBtn)
    wrap.appendChild(toolbar)
    return wrap
  }

  ignoreEvent(): boolean {
    return true
  }
}

class TablePreviewWidget extends WidgetType {
  constructor(
    readonly rawMarkdown: string,
    readonly from: number,
    readonly to: number
  ) {
    super()
  }

  eq(other: TablePreviewWidget): boolean {
    return (
      this.rawMarkdown === other.rawMarkdown &&
      this.from === other.from &&
      this.to === other.to
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const callbacks = view.state.facet(livePreviewCallbacksFacet)
    const wrap = document.createElement('div')
    wrap.className = 'cm-live-table-card'
    wrap.contentEditable = 'false'

    const toolbar = document.createElement('div')
    toolbar.className = 'cm-live-block-toolbar'

    const visualBtn = document.createElement('button')
    visualBtn.type = 'button'
    visualBtn.className = 'cm-live-block-btn cm-live-block-btn-accent'
    visualBtn.textContent = '可视化编辑'
    visualBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      callbacks.onEditTable?.(this.rawMarkdown, this.from, this.to)
    })

    const srcBtn = document.createElement('button')
    srcBtn.type = 'button'
    srcBtn.className = 'cm-live-block-btn'
    srcBtn.textContent = '源码'
    srcBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      view.dispatch({ selection: { anchor: this.from } })
      view.focus()
    })

    toolbar.appendChild(visualBtn)
    toolbar.appendChild(srcBtn)
    wrap.appendChild(toolbar)

    const body = document.createElement('div')
    body.className = 'markdown-preview cm-live-table-body'
    body.innerHTML = renderMarkdownWithToc(this.rawMarkdown).html
    body.addEventListener('dblclick', (e) => {
      e.preventDefault()
      e.stopPropagation()
      callbacks.onEditTable?.(this.rawMarkdown, this.from, this.to)
    })
    wrap.appendChild(body)

    return wrap
  }

  ignoreEvent(): boolean {
    return true
  }
}

class MathPreviewWidget extends WidgetType {
  constructor(
    readonly latex: string,
    readonly from: number
  ) {
    super()
  }

  eq(other: MathPreviewWidget): boolean {
    return this.latex === other.latex && this.from === other.from
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'cm-live-math-card'
    wrap.contentEditable = 'false'
    try {
      wrap.innerHTML = katex.renderToString(this.latex, {
        displayMode: true,
        throwOnError: false
      })
    } catch {
      wrap.textContent = this.latex
    }
    wrap.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      view.dispatch({ selection: { anchor: this.from } })
      view.focus()
    })
    return wrap
  }

  ignoreEvent(): boolean {
    return true
  }
}

class MermaidPreviewWidget extends WidgetType {
  constructor(
    readonly code: string,
    readonly codeLineFrom: number,
    readonly isDark: boolean
  ) {
    super()
  }

  eq(other: MermaidPreviewWidget): boolean {
    return (
      this.code === other.code &&
      this.codeLineFrom === other.codeLineFrom &&
      this.isDark === other.isDark
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'cm-live-mermaid-card'
    wrap.contentEditable = 'false'

    const header = document.createElement('div')
    header.className = 'cm-live-mermaid-header'
    const title = document.createElement('span')
    title.textContent = 'Mermaid 流程图'
    const editBtn = document.createElement('button')
    editBtn.type = 'button'
    editBtn.className = 'cm-live-code-btn'
    editBtn.textContent = '编辑代码'
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      view.dispatch({ selection: { anchor: this.codeLineFrom } })
      view.focus()
    })
    header.appendChild(title)
    header.appendChild(editBtn)
    wrap.appendChild(header)

    const diagram = document.createElement('div')
    diagram.className = 'mermaid-block cm-live-mermaid-body'
    diagram.setAttribute('data-mermaid', encodeURIComponent(this.code))
    diagram.innerHTML = '<div class="mermaid-loading">正在渲染流程图…</div>'
    wrap.appendChild(diagram)

    void renderMermaidBlocksInContainer(wrap, this.isDark)
    return wrap
  }

  ignoreEvent(): boolean {
    return true
  }
}

// ==================== Document Decoration Builder ====================

const CALLOUT_LABELS: Record<string, { kind: string; label: string }> = {
  NOTE: { kind: 'note', label: '说明' },
  TIP: { kind: 'tip', label: '提示' },
  IMPORTANT: { kind: 'important', label: '重要' },
  WARNING: { kind: 'warning', label: '注意' },
  CAUTION: { kind: 'caution', label: '警告' }
}

interface PendingDeco {
  from: number
  to: number
  deco: Decoration
  order: number
}

function isSelectionIntersecting(state: EditorState, from: number, to: number): boolean {
  for (const range of state.selection.ranges) {
    if (range.from <= to && range.to >= from) return true
  }
  return false
}

function isTableSeparatorLine(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false
  return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(trimmed)
}

function buildLivePreviewDecorations(state: EditorState): DecorationSet {
  const doc = state.doc
  const totalLines = doc.lines
  const callbacks = state.facet(livePreviewCallbacksFacet)
  const items: PendingDeco[] = []

  const add = (from: number, to: number, deco: Decoration, order = 1) => {
    items.push({ from, to, deco, order })
  }

  // Track which line numbers are already handled by multi-line blocks
  const handledLines = new Set<number>()

  // 1. Scan multi-line Fenced Code Blocks (```lang ... ```)
  let lineNum = 1
  while (lineNum <= totalLines) {
    const line = doc.line(lineNum)
    const openMatch = /^\s*```(\S*)\s*$/.exec(line.text)
    if (openMatch) {
      const lang = openMatch[1] || ''
      let closeNum = lineNum + 1
      let foundClose = false
      while (closeNum <= totalLines) {
        if (/^\s*```\s*$/.test(doc.line(closeNum).text)) {
          foundClose = true
          break
        }
        closeNum++
      }

      if (foundClose) {
        const closeLine = doc.line(closeNum)
        const blockFrom = line.from
        const blockTo = closeLine.to
        const bodyLines: string[] = []
        for (let ln = lineNum + 1; ln < closeNum; ln++) {
          bodyLines.push(doc.line(ln).text)
        }
        const codeText = bodyLines.join('\n')
        const isMermaid = lang.toLowerCase() === 'mermaid'
        const cursorInside = isSelectionIntersecting(state, blockFrom, blockTo)

        for (let ln = lineNum; ln <= closeNum; ln++) handledLines.add(ln)

        if (isMermaid && !cursorInside && codeText.trim().length > 0) {
          const firstCodePos = lineNum + 1 < closeNum ? doc.line(lineNum + 1).from : line.from
          add(
            blockFrom,
            blockTo,
            Decoration.replace({
              block: true,
              widget: new MermaidPreviewWidget(codeText, firstCodePos, Boolean(callbacks.isDark))
            }),
            0
          )
        } else {
          // Real Editable Code Card (Header Widget + Highlighted Code Lines + Footer Widget)
          add(line.from, line.from, Decoration.line({ class: 'cm-live-code-open-line' }), 0)
          add(
            line.from,
            line.to,
            Decoration.replace({
              widget: new CodeHeaderWidget(
                lang,
                line.from,
                line.to,
                codeText,
                blockFrom,
                blockTo,
                isMermaid
              )
            }),
            1
          )

          // Style each code line & apply highlight.js token marks
          const spans = getHighlightSpans(codeText, lang)
          const lineOffsets: Array<{ from: number; to: number; relStart: number; relEnd: number }> = []
          let relCursor = 0
          for (let ln = lineNum + 1; ln < closeNum; ln++) {
            const cl = doc.line(ln)
            add(cl.from, cl.from, Decoration.line({ class: 'cm-live-code-line' }), 0)
            lineOffsets.push({
              from: cl.from,
              to: cl.to,
              relStart: relCursor,
              relEnd: relCursor + cl.text.length
            })
            relCursor += cl.text.length + 1 // +1 for \n
          }

          // Project hljs spans cleanly within individual line bounds (no cross-line mark issues)
          let li = 0
          for (const sp of spans) {
            while (li < lineOffsets.length && lineOffsets[li].relEnd <= sp.from) li++
            let cur = li
            while (cur < lineOffsets.length && lineOffsets[cur].relStart < sp.to) {
              const lo = lineOffsets[cur]
              const segStart = Math.max(sp.from, lo.relStart)
              const segEnd = Math.min(sp.to, lo.relEnd)
              if (segEnd > segStart) {
                const absFrom = lo.from + (segStart - lo.relStart)
                const absTo = lo.from + (segEnd - lo.relStart)
                add(absFrom, absTo, Decoration.mark({ class: sp.cls }), 2)
              }
              cur++
            }
          }

          add(closeLine.from, closeLine.from, Decoration.line({ class: 'cm-live-code-close-line' }), 0)
          add(
            closeLine.from,
            closeLine.to,
            Decoration.replace({ widget: new CodeFooterWidget(closeLine.to) }),
            1
          )
        }

        lineNum = closeNum + 1
        continue
      }
    }

    // 2. Multi-line Block Math ($$ ... $$)
    if (line.text.trim().startsWith('$$')) {
      const trimmed = line.text.trim()
      if (trimmed.length > 4 && trimmed.endsWith('$$')) {
        const latex = trimmed.slice(2, -2).trim()
        handledLines.add(lineNum)
        if (!isSelectionIntersecting(state, line.from, line.to) && latex) {
          add(
            line.from,
            line.to,
            Decoration.replace({ block: true, widget: new MathPreviewWidget(latex, line.from) }),
            0
          )
        }
        lineNum++
        continue
      }

      let closeNum = lineNum + 1
      let foundMathClose = false
      while (closeNum <= totalLines) {
        if (doc.line(closeNum).text.trim().endsWith('$$')) {
          foundMathClose = true
          break
        }
        closeNum++
      }
      if (foundMathClose) {
        const closeLine = doc.line(closeNum)
        const parts: string[] = []
        const firstRest = trimmed.slice(2).trim()
        if (firstRest) parts.push(firstRest)
        for (let ln = lineNum + 1; ln < closeNum; ln++) parts.push(doc.line(ln).text)
        const lastBefore = closeLine.text.trim().slice(0, -2).trim()
        if (lastBefore) parts.push(lastBefore)
        const latex = parts.join('\n').trim()

        for (let ln = lineNum; ln <= closeNum; ln++) handledLines.add(ln)
        if (!isSelectionIntersecting(state, line.from, closeLine.to) && latex) {
          add(
            line.from,
            closeLine.to,
            Decoration.replace({ block: true, widget: new MathPreviewWidget(latex, line.from) }),
            0
          )
        }
        lineNum = closeNum + 1
        continue
      }
    }

    // 3. GFM Tables (header line with | followed by separator line)
    if (lineNum < totalLines && line.text.includes('|') && isTableSeparatorLine(doc.line(lineNum + 1).text)) {
      let endNum = lineNum + 1
      while (endNum + 1 <= totalLines) {
        const nextText = doc.line(endNum + 1).text.trim()
        if (!nextText || !nextText.includes('|')) break
        endNum++
      }
      const endLine = doc.line(endNum)
      for (let ln = lineNum; ln <= endNum; ln++) handledLines.add(ln)

      if (!isSelectionIntersecting(state, line.from, endLine.to)) {
        const rawTable = doc.sliceString(line.from, endLine.to)
        add(
          line.from,
          endLine.to,
          Decoration.replace({
            block: true,
            widget: new TablePreviewWidget(rawTable, line.from, endLine.to)
          }),
          0
        )
      }
      lineNum = endNum + 1
      continue
    }

    lineNum++
  }

  // 4. Line-level & Inline Live Preview decorations for all remaining lines
  let activeCalloutKind: string | null = null

  for (let ln = 1; ln <= totalLines; ln++) {
    if (handledLines.has(ln)) {
      activeCalloutKind = null
      continue
    }

    const line = doc.line(ln)
    const text = line.text
    const lineActive = isSelectionIntersecting(state, line.from, line.to)

    // Standalone image line: ![alt](src)
    const imgMatch = /^\s*!\[([^\]]*)\]\(([^)]+)\)\s*$/.exec(text)
    if (imgMatch && !lineActive) {
      activeCalloutKind = null
      add(
        line.from,
        line.to,
        Decoration.replace({
          block: true,
          widget: new ImagePreviewWidget(imgMatch[1], imgMatch[2], line.from)
        }),
        0
      )
      continue
    }

    // Horizontal Rule (--- / *** / ___)
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(text) && !lineActive) {
      activeCalloutKind = null
      add(line.from, line.to, Decoration.replace({ widget: new HrWidget() }), 1)
      continue
    }

    // Headings (# .. ######)
    const headingMatch = /^(#{1,6})(\s+)/.exec(text)
    if (headingMatch) {
      activeCalloutKind = null
      const level = Math.min(headingMatch[1].length, 4)
      add(line.from, line.from, Decoration.line({ class: `cm-live-h${level}` }), 0)
      if (!lineActive) {
        add(line.from, line.from + headingMatch[0].length, Decoration.replace({}), 1)
      }
    }

    // Blockquotes & Callouts (> [!TIP] ...)
    const quoteMatch = /^(\s*>\s?)/.exec(text)
    if (quoteMatch) {
      const restAfterQuote = text.slice(quoteMatch[0].length)
      const calloutHeader = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.exec(
        restAfterQuote.trim()
      )
      if (calloutHeader) {
        const meta = CALLOUT_LABELS[calloutHeader[1].toUpperCase()] || CALLOUT_LABELS.NOTE
        activeCalloutKind = meta.kind
        add(
          line.from,
          line.from,
          Decoration.line({ class: `cm-live-callout-line cm-live-callout-${meta.kind}` }),
          0
        )
        if (!lineActive) {
          add(
            line.from,
            line.to,
            Decoration.replace({ widget: new CalloutBadgeWidget(meta.kind, meta.label) }),
            1
          )
        }
        continue
      }

      if (activeCalloutKind) {
        add(
          line.from,
          line.from,
          Decoration.line({ class: `cm-live-callout-line cm-live-callout-${activeCalloutKind}` }),
          0
        )
      } else {
        add(line.from, line.from, Decoration.line({ class: 'cm-live-quote-line' }), 0)
      }
      if (!lineActive) {
        add(line.from, line.from + quoteMatch[0].length, Decoration.replace({}), 1)
      }
    } else {
      activeCalloutKind = null
    }

    // Task checkboxes (- [ ] / - [x])
    const taskMatch = /^(\s*)(?:[-*+]|\d+\.)\s+\[([ xX])\](\s+)/.exec(text)
    if (taskMatch) {
      const markerStart = line.from + taskMatch[1].length
      const bracketInnerPos = line.from + text.indexOf('[', taskMatch[1].length) + 1
      const markerEnd = line.from + taskMatch[0].length - taskMatch[3].length
      const checked = taskMatch[2].toLowerCase() === 'x'
      add(
        markerStart,
        markerEnd,
        Decoration.replace({ widget: new CheckboxWidget(checked, bracketInnerPos) }),
        1
      )
      if (checked && line.from + taskMatch[0].length < line.to) {
        add(line.from + taskMatch[0].length, line.to, Decoration.mark({ class: 'cm-live-task-done' }), 2)
      }
    } else {
      // Unordered bullet (- / * / +)
      const bulletMatch = /^(\s*)([-*+])(\s+)/.exec(text)
      if (bulletMatch) {
        const bFrom = line.from + bulletMatch[1].length
        const bTo = bFrom + bulletMatch[2].length
        if (!isSelectionIntersecting(state, bFrom, bTo + 1)) {
          add(bFrom, bTo, Decoration.replace({ widget: new BulletWidget() }), 1)
        }
      }
    }

    // Inline formatting decorations (skipping ranges where cursor is actively inside)
    decorateInlineTokens(state, line.from, text, add)
  }

  // Sort strictly by (from, startSide, to) as required by CodeMirror RangeSetBuilder
  items.sort((a, b) => a.from - b.from || a.deco.startSide - b.deco.startSide || a.to - b.to)

  const builder = new RangeSetBuilder<Decoration>()
  let lastReplaceEnd = -1
  for (const item of items) {
    const isReplace =
      Boolean(item.deco.spec.block) ||
      item.deco.spec.widget !== undefined ||
      (!item.deco.spec.class && item.to > item.from)

    // Guard against overlapping replace decorations
    if (isReplace && item.from < lastReplaceEnd) continue

    builder.add(item.from, item.to, item.deco)
    if (isReplace) {
      lastReplaceEnd = Math.max(lastReplaceEnd, item.to)
    }
  }
  return builder.finish()
}

function decorateInlineTokens(
  state: EditorState,
  lineFrom: number,
  text: string,
  add: (from: number, to: number, deco: Decoration, order?: number) => void
): void {
  const occupied: Array<[number, number]> = []
  const overlapsOccupied = (s: number, e: number) =>
    occupied.some(([a, b]) => s < b && e > a)

  const claim = (s: number, e: number) => occupied.push([s, e])

  // 1. Inline code: `code`
  const codeRe = /`([^`\n]+)`/g
  let m: RegExpExecArray | null
  while ((m = codeRe.exec(text)) !== null) {
    const absFrom = lineFrom + m.index
    const absTo = absFrom + m[0].length
    claim(absFrom, absTo)
    if (!isSelectionIntersecting(state, absFrom, absTo)) {
      add(absFrom, absFrom + 1, Decoration.replace({}), 1)
      add(absFrom + 1, absTo - 1, Decoration.mark({ class: 'cm-live-inline-code' }), 2)
      add(absTo - 1, absTo, Decoration.replace({}), 1)
    } else {
      add(absFrom + 1, absTo - 1, Decoration.mark({ class: 'cm-live-inline-code' }), 2)
    }
  }

  // 2. WikiLinks: [[Title]]
  const wikiRe = /\[\[([^\]\n]+)\]\]/g
  while ((m = wikiRe.exec(text)) !== null) {
    const absFrom = lineFrom + m.index
    const absTo = absFrom + m[0].length
    if (overlapsOccupied(absFrom, absTo)) continue
    claim(absFrom, absTo)
    if (!isSelectionIntersecting(state, absFrom, absTo)) {
      add(absFrom, absFrom + 2, Decoration.replace({}), 1)
      add(
        absFrom + 2,
        absTo - 2,
        Decoration.mark({
          class: 'cm-live-wikilink',
          attributes: { 'data-wikilink': m[1].trim() }
        }),
        2
      )
      add(absTo - 2, absTo, Decoration.replace({}), 1)
    }
  }

  // 3. Markdown Links: [label](url) (not images ![...])
  const linkRe = /(?<!!)\[([^\]\n]+)\]\(([^)\n]+)\)/g
  while ((m = linkRe.exec(text)) !== null) {
    const absFrom = lineFrom + m.index
    const absTo = absFrom + m[0].length
    if (overlapsOccupied(absFrom, absTo)) continue
    claim(absFrom, absTo)
    if (!isSelectionIntersecting(state, absFrom, absTo)) {
      const labelEnd = absFrom + 1 + m[1].length
      add(absFrom, absFrom + 1, Decoration.replace({}), 1)
      add(
        absFrom + 1,
        labelEnd,
        Decoration.mark({ class: 'cm-live-link', attributes: { 'data-href': m[2] } }),
        2
      )
      add(labelEnd, absTo, Decoration.replace({}), 1)
    }
  }

  // 4. Symmetric markers: **bold**, ~~strike~~, ==highlight==, *italic*
  const pairs: Array<{ re: RegExp; pad: number; cls: string }> = [
    { re: /\*\*([^*\n]+)\*\*/g, pad: 2, cls: 'cm-live-bold' },
    { re: /~~([^~\n]+)~~/g, pad: 2, cls: 'cm-live-strike' },
    { re: /==([^=\n]+)==/g, pad: 2, cls: 'cm-live-highlight' },
    { re: /<u>([^<\n]+)<\/u>/g, pad: 3, cls: 'cm-live-underline' },
    { re: /(?<!\*)\*([^*\n]+)\*(?!\*)/g, pad: 1, cls: 'cm-live-italic' }
  ]

  for (const { re, pad, cls } of pairs) {
    while ((m = re.exec(text)) !== null) {
      const absFrom = lineFrom + m.index
      const absTo = absFrom + m[0].length
      if (overlapsOccupied(absFrom, absTo)) continue
      claim(absFrom, absTo)
      const closePad = cls === 'cm-live-underline' ? 4 : pad
      if (!isSelectionIntersecting(state, absFrom, absTo)) {
        add(absFrom, absFrom + pad, Decoration.replace({}), 1)
        add(absFrom + pad, absTo - closePad, Decoration.mark({ class: cls }), 2)
        add(absTo - closePad, absTo, Decoration.replace({}), 1)
      } else {
        add(absFrom + pad, absTo - closePad, Decoration.mark({ class: cls }), 2)
      }
    }
  }
}

const livePreviewField = StateField.define<DecorationSet>({
  create(state) {
    return buildLivePreviewDecorations(state)
  },
  update(prev, tr) {
    if (tr.docChanged || tr.selection) {
      return buildLivePreviewDecorations(tr.state)
    }
    return prev
  },
  provide: (f) => EditorView.decorations.from(f)
})

/**
 * Smart keyboard ergonomics inside Live Preview:
 * - Cmd/Ctrl + Enter inside a fenced code block jumps cleanly outside below it
 * - Typing ```lang and pressing Enter auto-creates a complete code card and places cursor inside!
 */
const livePreviewKeymap = keymap.of([
  {
    key: 'Mod-Enter',
    run(view) {
      const { state } = view
      const curLineNum = state.doc.lineAt(state.selection.main.head).number
      // Check if we're inside a fenced code block
      let inFence = false
      let closeLineNum = -1
      for (let ln = 1; ln <= state.doc.lines; ln++) {
        const text = state.doc.line(ln).text
        if (/^\s*```/.test(text)) {
          if (!inFence) {
            inFence = true
          } else {
            if (ln >= curLineNum) {
              closeLineNum = ln
              break
            }
            inFence = false
          }
        }
      }
      if (closeLineNum > 0) {
        const closeLine = state.doc.line(closeLineNum)
        if (closeLine.to >= state.doc.length) {
          view.dispatch({
            changes: { from: closeLine.to, to: closeLine.to, insert: '\n' },
            selection: { anchor: closeLine.to + 1 }
          })
        } else {
          view.dispatch({ selection: { anchor: closeLine.to + 1 } })
        }
        return true
      }
      return false
    }
  },
  {
    key: 'Enter',
    run(view) {
      const { state } = view
      const sel = state.selection.main
      if (!sel.empty) return false
      const line = state.doc.lineAt(sel.head)
      if (sel.head !== line.to) return false

      // Auto-expand ```lang + Enter into a complete code card if not already inside an open fence
      if (/^\s*```[a-zA-Z0-9_+#-]*$/.test(line.text)) {
        let openCount = 0
        for (let ln = 1; ln < line.number; ln++) {
          if (/^\s*```/.test(state.doc.line(ln).text)) openCount++
        }
        if (openCount % 2 === 0) {
          const insert = '\n\n```'
          view.dispatch({
            changes: { from: sel.head, to: sel.head, insert },
            selection: { anchor: sel.head + 1 }
          })
          return true
        }
      }
      return false
    }
  }
])

const livePreviewClickHandler = EditorView.domEventHandlers({
  mousedown(event, view) {
    const target = event.target as HTMLElement | null
    if (!target) return false

    const wiki = target.closest<HTMLElement>('.cm-live-wikilink')
    if (wiki) {
      const title = wiki.getAttribute('data-wikilink')
      if (title) {
        event.preventDefault()
        view.state.facet(livePreviewCallbacksFacet).onOpenWikiLink?.(title)
        return true
      }
    }

    const link = target.closest<HTMLElement>('.cm-live-link')
    if (link && (event.metaKey || event.ctrlKey)) {
      const href = link.getAttribute('data-href')
      if (href && /^https?:\/\//i.test(href)) {
        event.preventDefault()
        window.open(href, '_blank')
        return true
      }
    }
    return false
  }
})

export function createLivePreviewExtension(callbacks: LivePreviewCallbacks): Extension {
  return [
    livePreviewCallbacksFacet.of(callbacks),
    livePreviewField,
    livePreviewKeymap,
    livePreviewClickHandler
  ]
}

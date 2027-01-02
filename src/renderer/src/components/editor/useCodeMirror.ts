import { ViewStateCache } from '../../utils/noteViewState'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Compartment, EditorSelection, EditorState, Prec } from '@codemirror/state'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { getPref, rememberPrefItem, usePref } from '../../utils/prefs'
import {
  formatSavedSizeLabel,
  prepareImageFileForVaultUpload
} from '../../utils/imagePasteCompress'
import { stripInlineFormattingFromMarkdown } from '@shared/noteColors'
import { polishMarkdownTypography } from '@shared/textPolish'
import { isMarkdownFenceLanguage } from '@shared/markdownFence'
import { EditorView, keymap, placeholder as cmPlaceholder, drawSelection } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { search, searchKeymap } from '@codemirror/search'
import { markdownLanguage, markdownKeymap } from '@codemirror/lang-markdown'
import {
  LanguageSupport,
  syntaxHighlighting,
  HighlightStyle,
  indentUnit,
  foldService,
  foldGutter,
  foldKeymap
} from '@codemirror/language'
import { tags as lezerTags } from '@lezer/highlight'
import type { Note } from '@shared/types'
import { groupSlashCommands, type SlashCommandItem } from './slashCommands'
import { registerEditorContentFlusher } from './nodeViewDraft'
import { detectTabularPaste } from '../../utils/smartTablePaste'
import {
  buildSafeFencedCodeBlock,
  exceedsRichTableLimit,
  formatLargePasteSummary,
  inspectJsonPaste,
  inspectRawHtmlTableSize,
  LARGE_PLAIN_PASTE_MAX_CHARS,
  peekOversizedTabularPaste,
  processLargePasteAsync,
  RICH_TABLE_MAX_CELLS,
  RICH_TABLE_MAX_COLS,
  RICH_TABLE_MAX_ROWS,
  shouldFastPastePlainAsCodeBlock,
  shouldShowPasteProgress,
  yieldToMainThread,
  type LargePasteProgress
} from '../../utils/largePasteGuard'
import { looksLikeMarkdown } from './markdownBridge'
import {
  extractIdeClipboardLanguage,
  hasRichClipboardStructure,
  isIdeCodeClipboard,
  isRawMarkdownSourceClipboard,
  parseOfficeHtmlToMarkdown,
  resolveOfficePasteImages,
  shouldPreferImagePaste
} from '../../utils/officeRichPaste'
import {
  CODE_SELECTION_WRAP_PAIRS,
  formatMarkdownLink,
  isDocPosInsideCodeFence,
  parseSinglePasteUrl
} from '../../utils/editorSmartInput'
import { findMarkdownHeadingFoldRange } from '../../utils/headingFold'

export interface CodeTablePasteState {
  from: number
  to: number
  rawText: string
  rows: number
  cols: number
  hasHeader: boolean
  x: number
  y: number
  docRef: unknown
}

export interface SlashMenuState {
  from: number
  query: string
  x: number
  y: number
  anchorTop?: number
  anchorBottom?: number
  activeIdx: number
}

export interface SelectionBubbleState {
  x: number
  y: number
}

const tokenHighlightStyle = HighlightStyle.define([
  { tag: lezerTags.heading, color: 'var(--mv-cm-heading)', fontWeight: '700' },
  { tag: lezerTags.strong, color: 'var(--mv-cm-heading)', fontWeight: '700' },
  { tag: lezerTags.emphasis, color: 'var(--mv-cm-emphasis)', fontStyle: 'italic' },
  { tag: lezerTags.strikethrough, textDecoration: 'line-through', color: 'var(--mv-cm-muted)' },
  { tag: lezerTags.link, color: 'var(--mv-fill-accent)' },
  { tag: lezerTags.url, color: 'var(--mv-fill-accent)' },
  { tag: lezerTags.quote, color: 'var(--mv-text-secondary)', fontStyle: 'italic' },
  { tag: lezerTags.processingInstruction, color: 'var(--mv-cm-punct)' },
  { tag: lezerTags.meta, color: 'var(--mv-cm-punct)' }
])

const tokenEditorTheme = EditorView.theme({
  '&': { color: 'var(--mv-cm-text)' },
  '.cm-cursor': { borderLeftColor: 'var(--mv-fill-accent)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
    background: 'var(--mv-cm-selection) !important'
  }
})

/**
 * Wraps non-empty selection(s) when typing Markdown markers (`*`, `~`, `_`, `=`, `` ` ``)
 * or brackets/quotes. Keeps inner text selected so pressing `*` twice yields `**text**`.
 * Fast-exits in O(1) on collapsed-cursor typing (zero allocation).
 */
const selectionWrapInputHandler = Prec.high(
  EditorView.inputHandler.of((view, from, to, text) => {
    if (from === to || view.composing || text.length !== 1) return false
    const close = CODE_SELECTION_WRAP_PAIRS[text]
    if (!close) return false
    if (view.state.selection.ranges.every((r) => r.empty)) return false
    const changes = view.state.changeByRange((range) => {
      if (range.empty) return { range }
      return {
        changes: [
          { from: range.from, insert: text },
          { from: range.to, insert: close }
        ],
        range: EditorSelection.range(range.from + text.length, range.to + text.length)
      }
    })
    view.dispatch(changes, { userEvent: 'input.type' })
    return true
  })
)

const markdownHeadingFoldService = foldService.of((state, lineStart) => {
  const line = state.doc.lineAt(lineStart)
  return findMarkdownHeadingFoldRange(state.doc, line.number)
})

const markdownFoldGutter = foldGutter({
  markerDOM(open) {
    const span = document.createElement('span')
    span.className = open ? 'mv-cm-fold-marker mv-cm-fold-open' : 'mv-cm-fold-marker mv-cm-fold-closed'
    span.setAttribute('aria-label', open ? '折叠章节' : '展开章节')
    span.textContent = open ? '▾' : '▸'
    return span
  }
})

export function wrapSelection(
  view: EditorView,
  before: string,
  after = '',
  placeholderText = ''
): boolean {
  const { from, to } = view.state.selection.main
  const selected = view.state.sliceDoc(from, to) || placeholderText
  const insert = `${before}${selected}${after}`
  view.dispatch({
    changes: { from, to, insert },
    selection: {
      anchor: from + before.length,
      head: from + before.length + selected.length
    }
  })
  view.focus()
  return true
}

export function insertCodeBlockAtCursor(view: EditorView, lang = 'ts'): boolean {
  const safeLang = isMarkdownFenceLanguage(lang) ? '' : lang
  const { from, to } = view.state.selection.main
  const selected = view.state.sliceDoc(from, to)
  const line = view.state.doc.lineAt(from)
  const needsLeadingNewline = from > line.from && line.text.slice(0, from - line.from).trim().length > 0
  const prefix = `${needsLeadingNewline ? '\n\n' : ''}\`\`\`${safeLang}\n`
  const suffix = `\n\`\`\`\n`
  const insert = `${prefix}${selected}${suffix}`
  view.dispatch({
    changes: { from, to, insert },
    selection: {
      anchor: from + prefix.length,
      head: from + prefix.length + selected.length
    }
  })
  view.focus()
  return true
}

export function useCodeMirror(params: {
  note: Note | null
  enabled: boolean
  containerRef: React.RefObject<HTMLDivElement | null>
  previewRef: React.RefObject<HTMLDivElement | null>
  slashMenuElRef?: React.RefObject<HTMLDivElement | null>
  slashCommands: SlashCommandItem[]
  onChangeContent: (content: string, noteId?: string) => void
  onDirty?: () => void
  onClean?: () => void
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}) {
  const {
    note,
    enabled,
    containerRef,
    previewRef,
    slashMenuElRef,
    slashCommands,
    onChangeContent,
    onDirty,
    onClean,
    onToast
  } = params

  const [spellcheck] = usePref('spellcheck')
  const [tabIndent] = usePref('tabIndent')
  const [autoPair] = usePref('autoPair')
  const [inputOptions] = useState(() => new Compartment())
  const viewStates = useRef(new ViewStateCache<{ scrollTop: number; anchor: number; head: number }>())
  const viewRef = useRef<EditorView | null>(null)
  const lastEmittedMdRef = useRef<string>(note?.contentMd ?? '')
  const currentNoteIdRef = useRef<string | null>(note?.id ?? null)
  currentNoteIdRef.current = note?.id ?? null
  const syncingExternalRef = useRef(false)
  const [selectionBubble, setSelectionBubble] = useState<SelectionBubbleState | null>(null)
  const selectionBubbleRef = useRef(selectionBubble)
  selectionBubbleRef.current = selectionBubble
  const [slashMenu, setSlashMenu] = useState<SlashMenuState | null>(null)
  const [tablePasteBanner, setTablePasteBanner] = useState<CodeTablePasteState | null>(null)
  const tablePasteBannerRef = useRef(tablePasteBanner)
  tablePasteBannerRef.current = tablePasteBanner

  const [pasteProgress, setPasteProgress] = useState<LargePasteProgress | null>(null)
  const pasteAbortRef = useRef<AbortController | null>(null)
  const pasteDismissTimerRef = useRef<number | null>(null)

  const cancelActiveLargePaste = useCallback((notify = false) => {
    if (pasteDismissTimerRef.current) {
      window.clearTimeout(pasteDismissTimerRef.current)
      pasteDismissTimerRef.current = null
    }
    if (pasteAbortRef.current) {
      pasteAbortRef.current.abort()
      pasteAbortRef.current = null
      setPasteProgress(null)
      if (notify) {
        onToastRef.current('已取消粘贴', 'info')
      }
    } else {
      setPasteProgress(null)
    }
  }, [])

  useEffect(() => {
    return () => {
      if (pasteDismissTimerRef.current) {
        window.clearTimeout(pasteDismissTimerRef.current)
        pasteDismissTimerRef.current = null
      }
      if (pasteAbortRef.current) {
        pasteAbortRef.current.abort()
        pasteAbortRef.current = null
      }
    }
  }, [])

  const slashMenuRef = useRef(slashMenu)
  slashMenuRef.current = slashMenu
  const onChangeRef = useRef(onChangeContent)
  onChangeRef.current = onChangeContent
  const onDirtyRef = useRef(onDirty)
  onDirtyRef.current = onDirty
  const onCleanRef = useRef(onClean)
  onCleanRef.current = onClean
  const suppressSyncUntilRef = useRef(0)
  const onToastRef = useRef(onToast)
  onToastRef.current = onToast
  const slashCmdsRef = useRef(slashCommands)
  slashCmdsRef.current = slashCommands

  const cachedSourceLineNodesRef = useRef<{
    container: HTMLElement | null
    firstChild: ChildNode | null
    childCount: number
    versionKey: string
    scrollHeight: number
    clientWidth: number
    items: Array<{ line: number; top: number }>
  }>({
    container: null,
    firstChild: null,
    childCount: -1,
    versionKey: '',
    scrollHeight: -1,
    clientWidth: -1,
    items: []
  })

  const syncPreviewToEditorScroll = (view: EditorView) => {
    if (performance.now() < suppressSyncUntilRef.current) {
      return
    }
    const previewEl = previewRef.current
    if (!previewEl) {
      return
    }
    const scroller = view.scrollDOM
    const maxEditorScroll = scroller.scrollHeight - scroller.clientHeight
    if (maxEditorScroll <= 0) {
      return
    }

    if (scroller.scrollTop >= maxEditorScroll - 16) {
      previewEl.scrollTop = previewEl.scrollHeight - previewEl.clientHeight
      return
    }

    const topBlock = view.lineBlockAtHeight(scroller.scrollTop)
    const topLine = view.state.doc.lineAt(topBlock.from).number - 1

    const articleEl =
      previewEl.querySelector<HTMLElement>('article.markdown-preview') ??
      (previewEl.firstElementChild as HTMLElement | null)
    const childCount = articleEl?.childElementCount ?? 0
    const versionKey = articleEl?.dataset.versionKey ?? ''
    const scrollHeight = previewEl.scrollHeight
    const clientWidth = previewEl.clientWidth
    const cache = cachedSourceLineNodesRef.current
    const cacheStale =
      cache.container !== previewEl ||
      cache.firstChild !== articleEl ||
      cache.childCount !== childCount ||
      cache.versionKey !== versionKey ||
      cache.scrollHeight !== scrollHeight ||
      cache.clientWidth !== clientWidth
    if (cacheStale) {
      const previewRectTop = previewEl.getBoundingClientRect().top
      const baseScrollTop = previewEl.scrollTop
      const els = (articleEl ?? previewEl).querySelectorAll<HTMLElement>('[data-source-line]')
      const items: Array<{ line: number; top: number }> = []
      const stride = els.length > 150 ? Math.ceil(els.length / 100) : 1
      for (let i = 0; i < els.length; i++) {
        const el = els[i]
        if (el.classList.contains('mv-folded-block')) continue
        if (
          stride > 1 &&
          i > 0 &&
          i < els.length - 1 &&
          i % stride !== 0 &&
          !/^H[1-6]$/.test(el.tagName)
        ) {
          continue
        }
        items.push({
          line: parseInt(el.getAttribute('data-source-line') || '0', 10),
          top: el.getBoundingClientRect().top - previewRectTop + baseScrollTop
        })
      }
      cachedSourceLineNodesRef.current = {
        container: previewEl,
        firstChild: articleEl,
        childCount,
        versionKey,
        scrollHeight,
        clientWidth,
        items
      }
    }
    const items = cachedSourceLineNodesRef.current.items
    if (items.length === 0) {
      const ratio = scroller.scrollTop / maxEditorScroll
      previewEl.scrollTop = ratio * (scrollHeight - previewEl.clientHeight)
      return
    }

    // Binary search last element with line <= topLine
    let lo = 0
    let hi = items.length - 1
    let idx = -1
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1
      if (items[mid].line <= topLine) {
        idx = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }

    const prevItem = idx >= 0 ? items[idx] : null
    const nextItem = idx + 1 < items.length ? items[idx + 1] : null
    if (prevItem && nextItem && nextItem.line > prevItem.line) {
      const fraction = (topLine - prevItem.line) / (nextItem.line - prevItem.line)
      const targetTop = prevItem.top + fraction * (nextItem.top - prevItem.top) - 24
      previewEl.scrollTop = Math.max(0, targetTop)
    } else if (prevItem) {
      previewEl.scrollTop = Math.max(0, prevItem.top - 24)
    } else {
      previewEl.scrollTop = 0
    }
  }

  const handleInsertImageFiles = async (files: File[]) => {
    const view = viewRef.current
    if (!view) return
    const imageFiles = files.filter((f) => f.type.startsWith('image/'))
    if (imageFiles.length === 0) return

    const compressEnabled = getPref('compressLargeImages')
    const inserts: string[] = []
    let totalSavedBytes = 0
    for (const file of imageFiles) {
      try {
        const prepared = await prepareImageFileForVaultUpload(file, compressEnabled)
        const att = await window.api.saveAttachmentBuffer(
          prepared.base64,
          prepared.name,
          prepared.mime
        )
        inserts.push(`![${prepared.name}](${att.relPath})`)
        totalSavedBytes += prepared.savedBytes
      } catch (err) {
        onToastRef.current(
          `保存图片失败：${err instanceof Error ? err.message : String(err)}`,
          'error'
        )
      }
    }

    if (inserts.length > 0 && viewRef.current === view) {
      const { from, to } = view.state.selection.main
      const text = inserts.join('\n')
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length }
      })
      onToastRef.current(
        totalSavedBytes > 0
          ? `已插入 ${inserts.length} 张图片（已压缩节省 ${formatSavedSizeLabel(totalSavedBytes)}）`
          : `已插入 ${inserts.length} 张图片`,
        'success'
      )
    }
  }

  const hasPendingDocEmitRef = useRef(false)
  const flushPendingEmitRef = useRef<() => void>(() => {})

  useLayoutEffect(() => {
    if (!note || !enabled || !containerRef.current) {
      if (viewRef.current) {
        viewRef.current.destroy()
        viewRef.current = null
      }
      setSlashMenu(null)
      setSelectionBubble(null)
      setTablePasteBanner(null)
      return
    }

    const markdownShortcuts = keymap.of([
      { key: 'Mod-b', run: (v) => wrapSelection(v, '**', '**', '加粗文本') },
      { key: 'Mod-i', run: (v) => wrapSelection(v, '*', '*', '斜体文本') },
      { key: 'Mod-u', run: (v) => wrapSelection(v, '<u>', '</u>', '下划线文本') },
      { key: 'Mod-e', run: (v) => wrapSelection(v, '`', '`', 'code') },
      { key: 'Mod-Shift-c', run: (v) => insertCodeBlockAtCursor(v, 'ts') },
      { key: 'Mod-Shift-h', run: (v) => wrapSelection(v, '==', '==', '高亮内容') },
      { key: 'Mod-Shift-k', run: (v) => wrapSelection(v, '[', '](https://)', '链接文本') },
      { key: 'Mod-Shift-x', run: (v) => wrapSelection(v, '~~', '~~', '删除线') },
      {
        key: 'Mod-Shift-\\',
        run: (v) => {
          const { from, to } = v.state.selection.main
          if (from === to) return false
          const selected = v.state.sliceDoc(from, to)
          const next = stripInlineFormattingFromMarkdown(selected)
          if (next === selected) return true
          v.dispatch({
            changes: { from, to, insert: next },
            selection: { anchor: from, head: from + next.length }
          })
          return true
        }
      },
      {
        key: 'Mod-l',
        run: (v) => {
          const line = v.state.doc.lineAt(v.state.selection.main.from)
          v.dispatch({ changes: { from: line.from, to: line.from, insert: '- [ ] ' } })
          return true
        }
      }
    ])

    const ownedNoteId = note.id
    let pointerDragging = false
    let emitTimer: number | null = null
    hasPendingDocEmitRef.current = false
    let viewRefLocal: EditorView | null = null
    const flushPendingEmit = () => {
      if (emitTimer !== null) {
        window.clearTimeout(emitTimer)
        emitTimer = null
      }
      if (!hasPendingDocEmitRef.current || !viewRefLocal) return
      hasPendingDocEmitRef.current = false
      // Guard against cross-note overwrite if cleanup runs after React already switched activeNote
      if (currentNoteIdRef.current !== ownedNoteId) return
      // Flatten CodeMirror rope to string ONLY once per 160ms pause (or on explicit flushPendingSave)
      const md = viewRefLocal.state.doc.toString()
      if (md !== lastEmittedMdRef.current) {
        lastEmittedMdRef.current = md
        onChangeRef.current(md, ownedNoteId)
      } else {
        onCleanRef.current?.()
      }
    }
    const unregisterFlusher = registerEditorContentFlusher(flushPendingEmit)
    flushPendingEmitRef.current = flushPendingEmit

    const computeSelectionBubble = (view: EditorView) => {
      if (pointerDragging || note.isDeleted) {
        if (selectionBubbleRef.current !== null) setSelectionBubble(null)
        return
      }
      const sel = view.state.selection.main
      if (!sel.empty && view.hasFocus) {
        if (slashMenuRef.current !== null) setSlashMenu(null)
        const startCoords = view.coordsAtPos(sel.from)
        const endCoords = view.coordsAtPos(sel.to)
        if (startCoords && endCoords) {
          const centerX = Math.round((startCoords.left + endCoords.right) / 2)
          const clampedX = Math.max(150, Math.min(window.innerWidth - 150, centerX))
          const topY = Math.round(startCoords.top > 110 ? startCoords.top - 44 : endCoords.bottom + 8)
          const prev = selectionBubbleRef.current
          if (!prev || Math.abs(prev.x - clampedX) >= 1 || Math.abs(prev.y - topY) >= 1) {
            setSelectionBubble({ x: clampedX, y: topY })
          }
          return
        }
      }
      if (selectionBubbleRef.current !== null) setSelectionBubble(null)
    }

    const state = EditorState.create({
      doc: note.contentMd,
      extensions: [
        history(),
        inputOptions.of([]),
        drawSelection(),
        search({ top: true }),
        EditorView.lineWrapping,
        markdownShortcuts,
        markdownHeadingFoldService,
        markdownFoldGutter,
        keymap.of([...foldKeymap, ...searchKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        // Use markdownLanguage (which already includes GFM) directly without html() nested parser
        // to avoid pulling ~120 KB of unused HTML/CSS/JS Lezer grammars into vendor-codemirror.
        new LanguageSupport(markdownLanguage, [
          Prec.high(keymap.of(markdownKeymap))
        ]),
        cmPlaceholder('开始书写，输入 / 插入内容，或点击顶部代码块直接编写代码'),
        tokenEditorTheme,
        syntaxHighlighting(tokenHighlightStyle),
        EditorView.editable.of(!note.isDeleted),
        EditorView.updateListener.of((update) => {
          if (update.focusChanged && !update.view.hasFocus) {
            if (slashMenuRef.current !== null) setSlashMenu(null)
            if (
              selectionBubbleRef.current !== null &&
              !document.querySelector('[data-mv-color-popover="open"]')
            ) {
              setSelectionBubble(null)
            }
            return
          }
          if (update.docChanged && !syncingExternalRef.current) {
            if (tablePasteBannerRef.current && tablePasteBannerRef.current.docRef !== update.state.doc) {
              setTablePasteBanner(null)
            }
            onDirtyRef.current?.()
            hasPendingDocEmitRef.current = true
            if (emitTimer !== null) window.clearTimeout(emitTimer)
            const docLen = update.state.doc.length
            const emitDelay = docLen > 150_000 ? 800 : docLen > 40_000 ? 450 : 160
            emitTimer = window.setTimeout(flushPendingEmit, emitDelay)
          }

          if (update.docChanged || update.selectionSet) {
            const sel = update.state.selection.main

            if (!sel.empty && !note.isDeleted) {
              computeSelectionBubble(update.view)
              return
            } else if (selectionBubbleRef.current !== null) {
              setSelectionBubble(null)
            }

            const line = update.state.doc.lineAt(sel.head)
            const offsetInLine = sel.head - line.from
            const startSlice = Math.max(0, offsetInLine - 24)
            const beforeCursor = line.text.slice(startSlice, offsetInLine)
            const match = beforeCursor.includes('/') ? /(?:^|\s)(\/[^\s/]{0,20})$/.exec(beforeCursor) : null
            if (match && !note.isDeleted) {
              const slashStr = match[1]
              const slashStart = sel.head - slashStr.length
              const coords = update.view.coordsAtPos(sel.head)
              if (coords) {
                const clampedX = Math.max(12, Math.min(coords.left, window.innerWidth - 280))
                const clampedY = Math.max(
                  56,
                  coords.bottom + 280 > window.innerHeight ? coords.top - 270 : coords.bottom + 6
                )
                const nextQuery = slashStr.slice(1)
                setSlashMenu((prev) => {
                  if (
                    prev &&
                    prev.from === slashStart &&
                    prev.query === nextQuery &&
                    Math.abs(prev.x - clampedX) < 1 &&
                    Math.abs(prev.y - clampedY) < 1
                  ) {
                    return prev
                  }
                  return {
                    from: slashStart,
                    query: nextQuery,
                    x: clampedX,
                    y: clampedY,
                    anchorTop: coords.top,
                    anchorBottom: coords.bottom,
                    activeIdx: prev && prev.from === slashStart ? prev.activeIdx : 0
                  }
                })
              }
            } else if (slashMenuRef.current !== null) {
              setSlashMenu(null)
            }
          }
        }),
        EditorView.domEventHandlers({
          keydown: (event, view) => {
            if (event.isComposing || event.keyCode === 229) return false
            const menu = slashMenuRef.current
            if (!menu) return false
            const list = groupSlashCommands(slashCmdsRef.current, menu.query, getPref('recentSlash')).flatMap((group) => group.commands)
            if (list.length === 0) {
              if (event.key === 'Escape') {
                event.preventDefault()
                setSlashMenu(null)
                return true
              }
              return false
            }
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              setSlashMenu((prev) =>
                prev ? { ...prev, activeIdx: (prev.activeIdx + 1) % list.length } : null
              )
              return true
            }
            if (event.key === 'ArrowUp') {
              event.preventDefault()
              setSlashMenu((prev) =>
                prev
                  ? { ...prev, activeIdx: (prev.activeIdx - 1 + list.length) % list.length }
                  : null
              )
              return true
            }
            if (event.key === 'Enter' || event.key === 'Tab') {
              event.preventDefault()
              const chosen = list[Math.min(menu.activeIdx, list.length - 1)]
              if (chosen) {
                rememberPrefItem('recentSlash', chosen.id, 3)
                chosen.action(view, menu.from, view.state.selection.main.head)
                setSlashMenu(null)
              }
              return true
            }
            if (event.key === 'Escape') {
              event.preventDefault()
              setSlashMenu(null)
              return true
            }
            return false
          },
          paste: (event) => {
            const dt = event.clipboardData
            if (!dt) return false
            const html = dt.getData('text/html')
            const text = dt.getData('text/plain')
            const items = dt.items
            const imgFiles: File[] = []
            for (const item of Array.from(items || [])) {
              if (item.kind === 'file' && item.type.startsWith('image/')) {
                const file = item.getAsFile()
                if (file) imgFiles.push(file)
              }
            }
            if (shouldPreferImagePaste({ hasImageFiles: imgFiles.length > 0, html, plain: text })) {
              event.preventDefault()
              void handleInsertImageFiles(imgFiles)
              return true
            }
            const view = viewRef.current
            const dtTypes = Array.from(dt.types || [])
            const ideLanguage = extractIdeClipboardLanguage(dt)
            const isIdeClipboard = Boolean(html && isIdeCodeClipboard({ html, types: dtTypes }))
            const startAsyncLargePaste = (params: {
              rawText: string
              rawHtml?: string
              reason: 'large-table' | 'large-text' | 'large-code' | 'large-json'
              wrapAsFence: boolean
              language?: string
              formatJson?: boolean
            }) => {
              if (!view) return
              cancelActiveLargePaste(false)
              const controller = new AbortController()
              pasteAbortRef.current = controller
              const startView = view
              const startNoteId = ownedNoteId
              const showProgress = shouldShowPasteProgress({
                text: params.rawText,
                html: params.rawHtml,
                formatJson: params.formatJson
              })

              void processLargePasteAsync({
                text: params.rawText,
                html: params.rawHtml,
                reason: params.reason,
                formatJson: params.formatJson,
                signal: controller.signal,
                onProgress: showProgress
                  ? (p) => {
                      if (pasteAbortRef.current === controller) {
                        setPasteProgress(p)
                      }
                    }
                  : undefined
              }).then(async (res) => {
                if (pasteAbortRef.current !== controller) return
                if (res.cancelled || !res.normalizedText) {
                  pasteAbortRef.current = null
                  setPasteProgress(null)
                  return
                }
                if (showProgress) {
                  await yieldToMainThread()
                  if (pasteAbortRef.current !== controller || controller.signal.aborted) {
                    setPasteProgress(null)
                    return
                  }
                }

                const currentView = viewRef.current
                if (!currentView || currentView !== startView || currentNoteIdRef.current !== startNoteId) {
                  pasteAbortRef.current = null
                  setPasteProgress(null)
                  return
                }

                const sel = currentView.state.selection.main
                const stillInFence = isDocPosInsideCodeFence(currentView.state.doc, sel.from)
                let insertPayload: string
                if (!params.wrapAsFence || stillInFence) {
                  insertPayload = res.normalizedText
                } else {
                  const fenced = buildSafeFencedCodeBlock(
                    res.normalizedText,
                    params.language || 'text',
                    {
                      knownMaxBackticks: res.maxBackticks,
                      alreadyNormalized: true
                    }
                  )
                  const beforeChar =
                    sel.from > 0 ? currentView.state.sliceDoc(sel.from - 1, sel.from) : ''
                  const afterChar =
                    sel.to < currentView.state.doc.length
                      ? currentView.state.sliceDoc(sel.to, sel.to + 1)
                      : ''
                  const prefix = sel.from > 0 && beforeChar !== '\n' ? '\n\n' : ''
                  const suffix =
                    sel.to < currentView.state.doc.length && afterChar !== '\n' ? '\n\n' : ''
                  insertPayload = `${prefix}${fenced}${suffix}`
                }

                currentView.dispatch({
                  changes: { from: sel.from, to: sel.to, insert: insertPayload },
                  selection: { anchor: sel.from + insertPayload.length }
                })

                pasteAbortRef.current = null
                if (showProgress) {
                  setPasteProgress({
                    phase: 'done',
                    percent: 100,
                    processedRows: res.rows,
                    totalRows: res.rows,
                    cols: res.cols > 1 ? res.cols : undefined,
                    label: '粘贴完成',
                    cancellable: false
                  })
                  pasteDismissTimerRef.current = window.setTimeout(() => {
                    pasteDismissTimerRef.current = null
                    setPasteProgress(null)
                  }, 700)
                }
                onToastRef.current(
                  formatLargePasteSummary(res.rows, res.cols, params.reason, Boolean(params.formatJson)),
                  'info'
                )
              })
            }

            let inFence = false
            if (view) {
              const { from, to } = view.state.selection.main
              inFence = isDocPosInsideCodeFence(view.state.doc, from)

              // 已在代码围栏内粘贴压缩 JSON 或万行大段内容 -> 分片异步写入并展示进度条
              if (inFence && text) {
                const jsonInside = inspectJsonPaste(text)
                if (
                  jsonInside?.needsFormat ||
                  shouldShowPasteProgress({ text, formatJson: Boolean(jsonInside?.needsFormat) })
                ) {
                  event.preventDefault()
                  startAsyncLargePaste({
                    rawText: text,
                    reason: jsonInside ? 'large-json' : 'large-code',
                    wrapAsFence: false,
                    formatJson: Boolean(jsonInside?.needsFormat)
                  })
                  return true
                }
              }

              if (text) {
                const pasteUrl = parseSinglePasteUrl(text)
                if (pasteUrl && from !== to) {
                  const selected = view.state.sliceDoc(from, to)
                  if (
                    !selected.includes('\n') &&
                    selected.trim().length > 0 &&
                    !parseSinglePasteUrl(selected) &&
                    !inFence
                  ) {
                    event.preventDefault()
                    const mdLink = formatMarkdownLink(selected, pasteUrl)
                    view.dispatch({
                      changes: { from, to, insert: mdLink },
                      selection: { anchor: from + mdLink.length }
                    })
                    return true
                  }
                }
              }

              // O(1) 零 DOM 极速预检：超大 HTML 表格立刻走分片异步粘贴，避免 DOMParser 卡死及预览渲染万行 HTML 表格
              if (html && !inFence && !isIdeClipboard && hasRichClipboardStructure(html)) {
                const htmlTableEst = inspectRawHtmlTableSize(html, {
                  maxRows: RICH_TABLE_MAX_ROWS,
                  maxCols: RICH_TABLE_MAX_COLS,
                  maxCells: RICH_TABLE_MAX_CELLS,
                  earlyExit: true
                })
                if (htmlTableEst.exceedsRichLimit) {
                  event.preventDefault()
                  startAsyncLargePaste({
                    rawText: text,
                    rawHtml: html,
                    reason: 'large-table',
                    wrapAsFence: true,
                    language: 'text'
                  })
                  return true
                }
              }

              // O(1) 极速预检：超大 TSV / JSON（含压缩单行 JSON 自动流式换行）/ 超大 Markdown 管道表格 / 万行批量数据
              if (!inFence && text) {
                const oversizedTsv = peekOversizedTabularPaste(text)
                if (oversizedTsv) {
                  event.preventDefault()
                  startAsyncLargePaste({
                    rawText: text,
                    reason: 'large-table',
                    wrapAsFence: true,
                    language: 'text'
                  })
                  return true
                }

                const jsonPaste = inspectJsonPaste(text)
                if (jsonPaste) {
                  event.preventDefault()
                  startAsyncLargePaste({
                    rawText: text,
                    reason: 'large-json',
                    wrapAsFence: true,
                    language: 'json',
                    formatJson: jsonPaste.needsFormat
                  })
                  return true
                }

                const plainLarge = shouldFastPastePlainAsCodeBlock(text)
                if (
                  plainLarge.fastPaste &&
                  !(isMarkdownFenceLanguage(ideLanguage) && plainLarge.reason !== 'large-table')
                ) {
                  const safeIdeLang =
                    isIdeClipboard &&
                    ideLanguage &&
                    /^[a-z0-9_+#.-]+$/i.test(ideLanguage) &&
                    ideLanguage !== 'plaintext' &&
                    !isMarkdownFenceLanguage(ideLanguage)
                      ? ideLanguage
                      : 'text'
                  event.preventDefault()
                  startAsyncLargePaste({
                    rawText: text,
                    reason:
                      plainLarge.reason === 'large-table'
                        ? 'large-table'
                        : safeIdeLang !== 'text'
                          ? 'large-code'
                          : 'large-text',
                    wrapAsFence: true,
                    language: safeIdeLang
                  })
                  return true
                }
              }

              const isRawMarkdown = isRawMarkdownSourceClipboard({
                html,
                plain: text,
                types: dtTypes,
                ideLanguage,
                looksLikeMarkdown
              })

              // Rich HTML from Word / Excel / WPS / Numbers / Google Docs / Feishu / DB clients / Web -> clean Markdown
              if (
                html &&
                !inFence &&
                !isRawMarkdown &&
                !isIdeClipboard &&
                hasRichClipboardStructure(html)
              ) {
                const parsed = parseOfficeHtmlToMarkdown(html, {
                  maxTableRows: RICH_TABLE_MAX_ROWS,
                  maxTableColumns: RICH_TABLE_MAX_COLS,
                  maxTableCells: RICH_TABLE_MAX_CELLS
                })
                if (parsed?.oversizedTable) {
                  event.preventDefault()
                  startAsyncLargePaste({
                    rawText: text,
                    rawHtml: html,
                    reason: 'large-table',
                    wrapAsFence: true,
                    language: 'text'
                  })
                  return true
                }
                if (parsed && parsed.markdown) {
                  event.preventDefault()
                  const insertMd = (md: string) => {
                    const currentView = viewRef.current
                    if (!currentView || currentView !== view) return
                    const sel = currentView.state.selection.main
                    currentView.dispatch({
                      changes: { from: sel.from, to: sel.to, insert: md },
                      selection: { anchor: sel.from + md.length }
                    })
                  }
                  if (parsed.images.length > 0) {
                    void resolveOfficePasteImages(parsed.markdown, parsed.images, (b64, name, mime) =>
                      window.api.saveAttachmentBuffer(b64, name, mime)
                    ).then(({ markdown: resolvedMd, savedCount }) => {
                      if (resolvedMd) insertMd(resolvedMd)
                      if (savedCount > 0) {
                        onToastRef.current(`已导入 ${savedCount} 张文档内嵌图片`, 'success')
                      }
                    })
                  } else {
                    insertMd(parsed.markdown)
                  }
                  return true
                }
              }

              if (text) {
                const tabular = detectTabularPaste(text)
                if (tabular && !inFence) {
                  if (tabular.oversized || exceedsRichTableLimit(tabular.rows, tabular.cols)) {
                    event.preventDefault()
                    startAsyncLargePaste({
                      rawText: text,
                      reason: 'large-table',
                      wrapAsFence: true,
                      language: 'text'
                    })
                    return true
                  }
                  event.preventDefault()
                  view.dispatch({
                    changes: { from, to, insert: text },
                    selection: { anchor: from + text.length }
                  })
                  const coords = view.coordsAtPos(from) ?? view.coordsAtPos(from + text.length)
                  const x = coords ? Math.round(coords.left + 120) : Math.round(window.innerWidth / 2)
                  const y = coords
                    ? Math.round(coords.top > 110 ? coords.top - 44 : coords.bottom + 8)
                    : 100
                  setTablePasteBanner({
                    from,
                    to: from + text.length,
                    rawText: text,
                    rows: tabular.rows,
                    cols: tabular.cols,
                    hasHeader: true,
                    x,
                    y,
                    docRef: view.state.doc
                  })
                  return true
                }
              }
            }
            if (
              text &&
              text.length < LARGE_PLAIN_PASTE_MAX_CHARS &&
              !inFence &&
              !(
                isIdeClipboard &&
                !isRawMarkdownSourceClipboard({
                  html,
                  plain: text,
                  types: dtTypes,
                  ideLanguage,
                  looksLikeMarkdown
                })
              ) &&
              getPref('pasteTypography')
            ) {
              const { content } = polishMarkdownTypography(text)
              if (content !== text) {
                event.preventDefault()
                if (view) view.dispatch(view.state.replaceSelection(content))
                return true
              }
            }
            return false
          },
          drop: (event) => {
            const files = Array.from(event.dataTransfer?.files || [])
            const imgFiles = files.filter((f) => f.type.startsWith('image/'))
            if (imgFiles.length > 0) {
              event.preventDefault()
              event.stopPropagation()
              void handleInsertImageFiles(imgFiles)
              return true
            }
            return false
          }
        })
      ]
    })

    const view = new EditorView({ state, parent: containerRef.current })
    viewRefLocal = view
    const remembered = viewStates.current.get(note.id)
    let restoreFrame = 0
    if (remembered) {
      view.dispatch({ selection: { anchor: Math.min(remembered.anchor, state.doc.length), head: Math.min(remembered.head, state.doc.length) } })
      view.scrollDOM.scrollTop = remembered.scrollTop
      restoreFrame = requestAnimationFrame(() => {
        if (viewRef.current === view) view.scrollDOM.scrollTop = remembered.scrollTop
      })
    }
    viewRef.current = view
    lastEmittedMdRef.current = note.contentMd

    const onDomMouseDown = (e: MouseEvent) => {
      if (e.button === 0) {
        pointerDragging = true
        if (selectionBubbleRef.current !== null) setSelectionBubble(null)
      }
    }
    const onWindowMouseUp = () => {
      if (!pointerDragging) return
      pointerDragging = false
      requestAnimationFrame(() => {
        if (viewRef.current === view) computeSelectionBubble(view)
      })
    }
    view.dom.addEventListener('mousedown', onDomMouseDown)
    window.addEventListener('mouseup', onWindowMouseUp, true)
    window.addEventListener('blur', onWindowMouseUp)

    let scrollRaf: number | null = null
    const onScroll = () => {
      if (selectionBubbleRef.current !== null) setSelectionBubble(null)
      if (slashMenuRef.current !== null) setSlashMenu(null)
      if (scrollRaf === null) {
        scrollRaf = requestAnimationFrame(() => {
          scrollRaf = null
          syncPreviewToEditorScroll(view)
        })
      }
    }
    view.scrollDOM.addEventListener('scroll', onScroll, { passive: true })

    return () => {
      unregisterFlusher()
      flushPendingEmit()
      cancelActiveLargePaste(false)
      setTablePasteBanner(null)
      flushPendingEmitRef.current = () => {}
      hasPendingDocEmitRef.current = false
      cancelAnimationFrame(restoreFrame)
      viewStates.current.set(note.id, { scrollTop: view.scrollDOM.scrollTop, anchor: view.state.selection.main.anchor, head: view.state.selection.main.head })
      if (scrollRaf !== null) cancelAnimationFrame(scrollRaf)
      view.dom.removeEventListener('mousedown', onDomMouseDown)
      window.removeEventListener('mouseup', onWindowMouseUp, true)
      window.removeEventListener('blur', onWindowMouseUp)
      view.scrollDOM.removeEventListener('scroll', onScroll)
      cachedSourceLineNodesRef.current = {
        container: null,
        firstChild: null,
        childCount: -1,
        versionKey: '',
        scrollHeight: -1,
        clientWidth: -1,
        items: []
      }
      viewRefLocal = null
      view.destroy()
      viewRef.current = null
    }
  }, [note?.id, note?.isDeleted, enabled])

  useEffect(() => {
    const effectiveSpellcheck = spellcheck && (note?.contentMd.length ?? 0) <= 50_000
    viewRef.current?.dispatch({
      effects: inputOptions.reconfigure([
        EditorView.contentAttributes.of({ spellcheck: String(effectiveSpellcheck) }),
        indentUnit.of(' '.repeat(Number(tabIndent))),
        ...(autoPair ? [selectionWrapInputHandler, closeBrackets(), keymap.of(closeBracketsKeymap)] : [])
      ])
    })
  }, [enabled, note?.id, note?.isDeleted, inputOptions, spellcheck, tabIndent, autoPair])

  // Dismiss SlashMenu cleanly when clicking outside it in Split/Source mode
  useEffect(() => {
    if (!slashMenu) return
    const onOutsideMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (slashMenuElRef?.current && target && slashMenuElRef.current.contains(target)) return
      setSlashMenu(null)
    }
    window.addEventListener('mousedown', onOutsideMouseDown, true)
    return () => window.removeEventListener('mousedown', onOutsideMouseDown, true)
  }, [Boolean(slashMenu), slashMenuElRef])

  // Sync external updates (e.g. remote sync reload) while avoiding echo overwrite during fast typing
  useEffect(() => {
    const view = viewRef.current
    if (!view || !note) return
    if (hasPendingDocEmitRef.current || note.contentMd === lastEmittedMdRef.current) return
    const currentDoc = view.state.doc.toString()
    if (currentDoc !== note.contentMd) {
      lastEmittedMdRef.current = note.contentMd
      const head = view.state.selection.main.head
      const oldLine = view.state.doc.lineAt(head)
      const colOffset = head - oldLine.from
      syncingExternalRef.current = true
      try {
        const nextLines = note.contentMd.split('\n')
        const targetLineIdx = Math.min(oldLine.number - 1, Math.max(0, nextLines.length - 1))
        let lineStart = 0
        for (let i = 0; i < targetLineIdx; i++) lineStart += nextLines[i].length + 1
        const nextAnchor = lineStart + Math.min(colOffset, nextLines[targetLineIdx]?.length ?? 0)
        view.dispatch({
          changes: { from: 0, to: currentDoc.length, insert: note.contentMd },
          selection: { anchor: Math.min(nextAnchor, note.contentMd.length) }
        })
      } finally {
        syncingExternalRef.current = false
      }
    }
  }, [note?.contentMd])

  return {
    viewRef,
    suppressSyncUntilRef,
    flushPendingEmitRef,
    selectionBubble,
    setSelectionBubble,
    slashMenu,
    setSlashMenu,
    tablePasteBanner,
    setTablePasteBanner,
    pasteProgress,
    cancelActiveLargePaste
  }
}

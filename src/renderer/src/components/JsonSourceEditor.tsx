import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from 'react'
import { Compartment, EditorState, StateEffect, StateField } from '@codemirror/state'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { HighlightStyle, StreamLanguage, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { Decoration, EditorView, ViewPlugin, keymap, lineNumbers, placeholder, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { getIndentString, JsonTextMatchIndex, type JsonIndent } from '../utils/jsonTool'

type TextRange = { from: number; to: number }

export interface JsonSourceScrollMetrics {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

export interface JsonSourceEditorHandle {
  focus(): void
  selection(): TextRange & { text: string }
  reveal(range: TextRange, focus?: boolean): void
  getScrollMetrics(): JsonSourceScrollMetrics | null
  getOffsetTop(offset: number): number | null
  setScrollTop(top: number): void
}

interface JsonSourceEditorProps {
  ref: Ref<JsonSourceEditorHandle>
  tabId: string
  tabIds?: string[]
  value: string
  indent: JsonIndent
  wrapLines: boolean
  matches: JsonTextMatchIndex
  activeMatch: TextRange | null
  linkedRange: TextRange | null
  errorLine: number | null
  onChange: (value: string) => void
  onPasteAll: (value: string) => boolean
  onFormat: () => void
  onScroll?: () => void
  onUserScrollIntent?: (kind: 'wheel' | 'pointer') => void
}

const jsonLanguage = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null
    if (stream.eat('"')) {
      while (!stream.eol()) {
        const char = stream.next()
        if (char === '\\') stream.next()
        else if (char === '"') break
      }
      return stream.match(/^\s*:/, false) ? 'propertyName' : 'string'
    }
    if (stream.match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/)) return 'number'
    if (stream.match(/^(?:true|false|null)\b/)) return 'atom'
    if (stream.match(/^[{}\[\],:]/)) return 'punctuation'
    stream.next()
    return null
  }
})

const jsonHighlight = HighlightStyle.define([
  { tag: tags.propertyName, color: 'var(--mv-hljs-attr)' },
  { tag: tags.string, color: 'var(--mv-hljs-string)' },
  { tag: tags.number, color: 'var(--mv-hljs-number)' },
  { tag: tags.atom, color: 'var(--mv-hljs-built-in)' },
  { tag: tags.punctuation, color: 'var(--mv-hljs-punctuation)' }
])

type Highlights = Pick<JsonSourceEditorProps, 'matches' | 'activeMatch' | 'linkedRange' | 'errorLine'>
const noHighlights: Highlights = { matches: JsonTextMatchIndex.build('', ''), activeMatch: null, linkedRange: null, errorLine: null }
const setHighlights = StateEffect.define<Highlights>()
const highlightField = StateField.define<Highlights>({
  create: () => noHighlights,
  update(previous, transaction) {
    let value = transaction.docChanged ? noHighlights : previous
    for (const effect of transaction.effects) {
      if (effect.is(setHighlights)) value = effect.value
    }
    return value
  }
})

const matchMark = Decoration.mark({ class: 'mv-find-match mv-json-source-match' })
const activeMark = Decoration.mark({ class: 'mv-find-match mv-find-match-active mv-json-source-match' })
const linkedMark = Decoration.mark({ class: 'mv-json-source-linked' })
const linkedActiveMark = Decoration.mark({ class: 'mv-find-match mv-find-match-active mv-json-source-match mv-json-source-linked-active' })
const errorMark = Decoration.line({ class: 'mv-json-source-error-line' })

const searchDecorations = ViewPlugin.fromClass(class {
  decorations: DecorationSet

  constructor(view: EditorView) {
    this.decorations = this.build(view)
  }

  update(update: ViewUpdate) {
    if (update.docChanged || update.viewportChanged ||
        update.startState.field(highlightField) !== update.state.field(highlightField)) {
      this.decorations = this.build(update.view)
    }
  }

  private build(view: EditorView): DecorationSet {
    const { matches, activeMatch, linkedRange, errorLine } = view.state.field(highlightField)
    const ranges = []
    const length = view.state.doc.length
    // Only build marks that intersect the editor's actual rendered viewport.
    for (const visible of view.visibleRanges) {
      for (let index = matches.firstIntersecting(visible.from); index < matches.length; index++) {
        const match = matches.at(index)!
        if (match.from >= visible.to) break
        if (match.from < 0 || match.to > length || match.to <= match.from) continue
        const active = activeMatch?.from === match.from && activeMatch.to === match.to
        const from = Math.max(match.from, visible.from)
        const to = Math.min(match.to, visible.to)
        if (from < to) ranges.push((active ? activeMark : matchMark).range(from, to))
      }
      if (linkedRange && linkedRange.from >= 0 && linkedRange.to <= length) {
        const from = Math.max(linkedRange.from, visible.from)
        const to = Math.min(linkedRange.to, visible.to)
        if (from < to) ranges.push((activeMatch ? linkedMark : linkedActiveMark).range(from, to))
      }
    }
    if (errorLine && errorLine <= view.state.doc.lines) {
      ranges.push(errorMark.range(view.state.doc.line(errorLine).from))
    }
    return Decoration.set(ranges, true)
  }
}, { decorations: (plugin) => plugin.decorations })

const editorTheme = EditorView.theme({
  '&': { height: '100%', minWidth: '0', color: 'var(--mv-code-card-text)', fontSize: 'var(--mv-ui-font)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { overflow: 'auto', fontFamily: 'inherit', lineHeight: '22px' },
  '.cm-content': { padding: '12px 0', caretColor: 'var(--mv-fill-accent) !important', minWidth: '0' },
  '.cm-line': { padding: '0 14px' },
  '.cm-gutters': { backgroundColor: 'var(--mv-code-card-gutter-bg)', color: 'var(--mv-code-card-gutter-text)', borderRight: '1px solid var(--mv-separator)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 8px', minWidth: '38px' },
  '.cm-cursor': { borderLeftColor: 'var(--mv-fill-accent)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
    background: 'var(--mv-cm-selection) !important'
  },
  '.cm-content ::selection, .cm-content::selection, .cm-line ::selection, .cm-line::selection': {
    backgroundColor: 'var(--mv-cm-selection) !important'
  },
  '.cm-placeholder': { color: 'var(--mv-text-tertiary)' }
})

interface CachedTabViewState {
  state: EditorState
  scrollTop: number
  scrollLeft: number
}

export function JsonSourceEditor(props: JsonSourceEditorProps) {
  const { tabId, tabIds, value, indent, wrapLines, matches, activeMatch, linkedRange, errorLine } = props
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const currentProps = useRef(props)
  currentProps.current = props
  const emittedValue = useRef(value)
  const activeTabIdRef = useRef(tabId)
  const tabCacheRef = useRef<Map<string, CachedTabViewState>>(new Map())
  const wrapCompartment = useRef(new Compartment())
  const indentCompartment = useRef(new Compartment())

  const buildEditorState = (doc: string, highlights: Highlights, curIndent: JsonIndent, curWrap: boolean) =>
    EditorState.create({
      doc,
      extensions: [
        EditorState.lineSeparator.of('\n'),
        EditorView.contentAttributes.of({
          'aria-label': 'JSON 源码',
          'data-initial-focus': '',
          spellcheck: 'false',
          autocapitalize: 'off',
          autocorrect: 'off'
        }),
        lineNumbers(),
        history(),
        wrapCompartment.current.of(curWrap ? EditorView.lineWrapping : []),
        indentCompartment.current.of(indentUnit.of(getIndentString(curIndent))),
        jsonLanguage,
        syntaxHighlighting(jsonHighlight),
        editorTheme,
        highlightField.init(() => highlights),
        searchDecorations,
        placeholder('粘贴或输入 JSON…'),
        keymap.of([
          { key: 'Mod-Shift-f', run: () => { currentProps.current.onFormat(); return true } },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap
        ]),
        EditorView.domEventHandlers({
          paste(event, currentView) {
            const pasted = event.clipboardData?.getData('text')
            const { from, to } = currentView.state.selection.main
            if (!pasted || (from !== 0 || to !== currentView.state.doc.length) && currentView.state.doc.toString().trim()) return false
            return currentProps.current.onPasteAll(pasted)
          }
        }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return
          const next = update.state.doc.toString()
          if (next === emittedValue.current) return
          emittedValue.current = next
          currentProps.current.onChange(next)
        })
      ]
    })

  useImperativeHandle(props.ref, () => ({
    focus: () => viewRef.current?.focus(),
    selection: () => {
      const view = viewRef.current
      if (!view) return { from: 0, to: 0, text: '' }
      const { from, to } = view.state.selection.main
      return { from, to, text: view.state.sliceDoc(from, to) }
    },
    reveal: (range, focus = false) => {
      const view = viewRef.current
      if (!view) return
      const from = Math.max(0, Math.min(range.from, view.state.doc.length))
      const to = Math.max(from, Math.min(range.to, view.state.doc.length))
      view.dispatch({
        selection: { anchor: from, head: to },
        effects: EditorView.scrollIntoView(from, { y: 'center', x: 'center' })
      })
      if (focus) view.focus()
    },
    getScrollMetrics: () => {
      const view = viewRef.current
      if (!view) return null
      const el = view.scrollDOM
      return {
        scrollTop: el.scrollTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight
      }
    },
    getOffsetTop: (offset: number) => {
      const view = viewRef.current
      if (!view) return null
      const clamped = Math.max(0, Math.min(offset, view.state.doc.length))
      return view.lineBlockAt(clamped).top + view.documentPadding.top
    },
    setScrollTop: (top: number) => {
      const view = viewRef.current
      if (!view) return
      view.scrollDOM.scrollTop = top
    }
  }), [])

  // Mount CodeMirror synchronously before paint (zero blank frame on modal open)
  useLayoutEffect(() => {
    if (!hostRef.current) return
    const initial = currentProps.current
    activeTabIdRef.current = initial.tabId
    emittedValue.current = initial.value
    const view = new EditorView({
      parent: hostRef.current,
      state: buildEditorState(
        initial.value,
        {
          matches: initial.matches,
          activeMatch: initial.activeMatch,
          linkedRange: initial.linkedRange,
          errorLine: initial.errorLine
        },
        initial.indent,
        initial.wrapLines
      )
    })
    viewRef.current = view
    const scrollEl = view.scrollDOM
    const handleScroll = () => currentProps.current.onScroll?.()
    const handleWheelIntent = () => currentProps.current.onUserScrollIntent?.('wheel')
    const handlePointerIntent = () => currentProps.current.onUserScrollIntent?.('pointer')
    scrollEl.addEventListener('scroll', handleScroll, { passive: true })
    scrollEl.addEventListener('wheel', handleWheelIntent, { passive: true })
    scrollEl.addEventListener('pointerdown', handlePointerIntent, { passive: true })
    scrollEl.addEventListener('touchstart', handleWheelIntent, { passive: true })
    return () => {
      scrollEl.removeEventListener('scroll', handleScroll)
      scrollEl.removeEventListener('wheel', handleWheelIntent)
      scrollEl.removeEventListener('pointerdown', handlePointerIntent)
      scrollEl.removeEventListener('touchstart', handleWheelIntent)
      viewRef.current = null
      tabCacheRef.current.clear()
      view.destroy()
    }
  }, [])

  // Swap EditorState synchronously per tab (zero unmount flash + preserves full per-tab Cmd+Z history & scroll)
  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view || activeTabIdRef.current === tabId) return
    const prevTabId = activeTabIdRef.current
    tabCacheRef.current.set(prevTabId, {
      state: view.state,
      scrollTop: view.scrollDOM.scrollTop,
      scrollLeft: view.scrollDOM.scrollLeft
    })
    activeTabIdRef.current = tabId
    emittedValue.current = value
    const cur = currentProps.current
    const highlights: Highlights = {
      matches: cur.matches,
      activeMatch: cur.activeMatch,
      linkedRange: cur.linkedRange,
      errorLine: cur.errorLine
    }
    const cached = tabCacheRef.current.get(tabId)
    if (cached) {
      view.setState(cached.state)
      const effects = [
        wrapCompartment.current.reconfigure(cur.wrapLines ? EditorView.lineWrapping : []),
        indentCompartment.current.reconfigure(indentUnit.of(getIndentString(cur.indent))),
        setHighlights.of(highlights)
      ]
      if (cached.state.doc.toString() !== value) {
        view.dispatch({
          changes: { from: 0, to: cached.state.doc.length, insert: value },
          effects
        })
      } else {
        view.dispatch({ effects })
      }
      view.scrollDOM.scrollTop = cached.scrollTop
      view.scrollDOM.scrollLeft = cached.scrollLeft
    } else {
      view.setState(buildEditorState(value, highlights, cur.indent, cur.wrapLines))
      view.scrollDOM.scrollTop = 0
      view.scrollDOM.scrollLeft = 0
    }
  }, [tabId, value])

  // Evict closed tabs from the EditorState cache so memory stays bounded
  useLayoutEffect(() => {
    if (!tabIds) return
    const live = new Set(tabIds)
    for (const id of tabCacheRef.current.keys()) {
      if (!live.has(id)) tabCacheRef.current.delete(id)
    }
  }, [tabIds])

  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view || value === emittedValue.current) return
    emittedValue.current = value
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value }
    })
  }, [value])

  useLayoutEffect(() => {
    viewRef.current?.dispatch({
      effects: [
        wrapCompartment.current.reconfigure(wrapLines ? EditorView.lineWrapping : []),
        indentCompartment.current.reconfigure(indentUnit.of(getIndentString(indent)))
      ]
    })
  }, [indent, wrapLines])

  useLayoutEffect(() => {
    viewRef.current?.dispatch({
      effects: setHighlights.of({ matches, activeMatch, linkedRange, errorLine })
    })
  }, [matches, activeMatch, linkedRange, errorLine, value, tabId])

  return <div ref={hostRef} className="mv-json-source-editor flex-1 min-w-0 min-h-0 font-mono select-text" />
}

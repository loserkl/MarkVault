import { TagPill } from '../../ui'
import { fetchWikiPreview } from '../../utils/wikiPreviewCache'
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Node, Extension, mergeAttributes, nodeInputRule } from '@tiptap/core'
import { Plugin, PluginKey, Selection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'
import Blockquote from '@tiptap/extension-blockquote'
import CodeBlock from '@tiptap/extension-code-block'
import HardBreak from '@tiptap/extension-hard-break'
import Highlight from '@tiptap/extension-highlight'
import Image from '@tiptap/extension-image'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import { Placeholder } from '@tiptap/extensions'
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps
} from '@tiptap/react'
import {
  Check,
  ChevronRight,
  Copy,
  FileSymlink,
  Info,
  Lightbulb,
  AlertCircle,
  AlertTriangle,
  OctagonAlert,
  Trash2,
  Maximize2,
  Pencil,
  Wand2,
  WrapText,
  CornerDownLeft,
  Braces,
  AlignLeft,
  AlignCenter,
  AlignRight,
  FolderOpen
} from 'lucide-react'
import type { NoteSummary } from '@shared/types'
import { formatRelativeTime } from '../../utils/format'
import { renderMermaidSvg } from '../../utils/mermaidRenderer'
import { getLoadedKatex, loadKatex } from '../../utils/katexLoader'
import { DropdownSelect, SatinCollapse, type DropdownOption } from '../../ui'
import {
  CODE_LANGUAGES,
  detectCodeLanguage,
  normalizeCodeLanguage
} from './lowlightSetup'
import { createCodeHighlightPlugin } from './codeHighlightPlugin'
import { formatCode } from './codeFormatter'
import { useNodeViewDraftInput } from './nodeViewDraft'
import { continueAfterNode, UnifiedBlockKeymapExtension } from './blockKeymap'
import { ActiveBlockFocusExtension, activeBlockFocusPluginKey } from './activeBlockFocus'

export { activeBlockFocusPluginKey }
import {
  type CalloutKind,
  resolveVaultAssetUrl,
  stripVaultAssetPrefix
} from './markdownBridge'

export const EditorThemeContext = createContext<boolean>(false)

export interface RichEditorCallbacks {
  onOpenWikiLink: (title: string) => void
  onOpenImageLightbox: (src: string) => void
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

const PASS_THROUGH_SELECTION_EVENTS = new Set([
  'mousemove',
  'mouseup',
  'pointermove',
  'pointerup',
  'selectionchange',
  'dragover',
  'drop'
])

function hasActiveDomTextSelection(): boolean {
  const sel = typeof window !== 'undefined' ? window.getSelection() : null
  return Boolean(sel && !sel.isCollapsed && sel.toString().length > 0)
}

/**
 * Shared stopEvent handler for ALL React NodeViews:
 * Prevents ProseMirror from intercepting clicks/keystrokes inside interactive controls
 * (buttons, inputs, textareas, dropdowns) while NEVER swallowing drag-selection mouse events
 * across non-editable headers/chips so cross-block text selection stays rock-solid.
 */
function stopInteractiveNodeViewEvent({ event }: { event: Event }): boolean {
  if (PASS_THROUGH_SELECTION_EVENTS.has(event.type)) return false
  const eventTarget = event.target
  const target = eventTarget instanceof globalThis.Node
    ? eventTarget instanceof Element ? eventTarget : eventTarget.parentElement
    : null
  if (!target) return false
  const wrapper = target.closest('[data-node-view-wrapper]')
  const content = target.closest('[data-node-view-content-react]')
  if (content?.closest('[data-node-view-wrapper]') === wrapper) return false
  if (
    target.closest(
      'button, input, textarea, select, option, [role="menu"], [role="menuitem"]'
    )
  ) {
    return true
  }
  if (target.closest('[contenteditable="false"]')) {
    return event.type !== 'mousedown' && event.type !== 'pointerdown'
  }
  return false
}

// ==================== 0. ProseMirror Scoped In-Note Find Plugin ====================

export interface FindPluginState {
  query: string
  caseSensitive: boolean
  activeIndex: number
  matches: Array<{ from: number; to: number }>
  decorations: DecorationSet
}

export const findHighlightPluginKey = new PluginKey<FindPluginState>('mvFindHighlight')

function computeFindState(
  doc: import('@tiptap/pm/model').Node,
  query: string,
  requestedIndex: number,
  caseSensitive = false
): FindPluginState {
  const q = query.trim()
  if (!q) {
    return {
      query: '',
      caseSensitive,
      activeIndex: 0,
      matches: [],
      decorations: DecorationSet.empty
    }
  }
  const needle = caseSensitive ? q : q.toLowerCase()
  const matches: Array<{ from: number; to: number }> = []

  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return true
    const hay = caseSensitive ? node.text : node.text.toLowerCase()
    let idx = hay.indexOf(needle)
    while (idx !== -1) {
      matches.push({ from: pos + idx, to: pos + idx + needle.length })
      idx = hay.indexOf(needle, idx + Math.max(1, needle.length))
    }
    return true
  })

  const activeIndex =
    matches.length > 0 ? ((requestedIndex % matches.length) + matches.length) % matches.length : 0

  const decos = matches.map((m, i) =>
    Decoration.inline(m.from, m.to, {
      class: i === activeIndex ? 'mv-find-match mv-find-match-active' : 'mv-find-match'
    })
  )

  return {
    query: q,
    caseSensitive,
    activeIndex,
    matches,
    decorations: DecorationSet.create(doc, decos)
  }
}

export const FindHighlightExtension = Extension.create({
  name: 'mvFindHighlight',
  addProseMirrorPlugins() {
    return [
      new Plugin<FindPluginState>({
        key: findHighlightPluginKey,
        state: {
          init: () => ({
            query: '',
            caseSensitive: false,
            activeIndex: 0,
            matches: [],
            decorations: DecorationSet.empty
          }),
          apply: (tr, prev, _oldState, newState) => {
            const meta = tr.getMeta(findHighlightPluginKey) as
              | { query?: string; activeIndex?: number; caseSensitive?: boolean }
              | undefined
            if (meta) {
              const nextQuery = meta.query !== undefined ? meta.query : prev.query
              const nextIndex = meta.activeIndex !== undefined ? meta.activeIndex : prev.activeIndex
              const nextCase =
                meta.caseSensitive !== undefined ? meta.caseSensitive : prev.caseSensitive
              return computeFindState(newState.doc, nextQuery, nextIndex, nextCase)
            }
            if (tr.docChanged && prev.query) {
              return computeFindState(newState.doc, prev.query, prev.activeIndex, prev.caseSensitive)
            }
            return prev
          }
        },
        props: {
          decorations(state) {
            return findHighlightPluginKey.getState(state)?.decorations ?? DecorationSet.empty
          }
        }
      })
    ]
  }
})

// ==================== 1. IDE-Grade Interactive Code Block Card ====================

function countLinesFast(text: string): number {
  let count = 1
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++
  }
  return count
}

const createCodeBlockCardView = (
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
): React.FC<NodeViewProps> => {
  const CodeBlockCardView: React.FC<NodeViewProps> = React.memo(({
    node,
    updateAttributes,
    deleteNode,
    editor,
    getPos
  }) => {
    const [copied, setCopied] = useState(false)
    const [formattedState, setFormattedState] = useState(false)
    const [wordWrap, setWordWrap] = useState(false)
    const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const formatTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    useEffect(() => {
      return () => {
        if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
        if (formatTimerRef.current) clearTimeout(formatTimerRef.current)
      }
    }, [])

    const isEditable = editor.isEditable
    const rawLang = String(node.attrs.language || '').trim()
    const normalizedLang = normalizeCodeLanguage(rawLang)
    const codeText = node.textContent || ''
    const lineCount = countLinesFast(codeText)

    const gutterLines = useMemo(
      () =>
        Array.from({ length: lineCount }, (_, idx) => (
          <div key={idx} className="mv-rich-code-line-num">
            {idx + 1}
          </div>
        )),
      [lineCount]
    )

    const detectedLang = useMemo(() => {
      if (normalizedLang !== 'auto' || !codeText.trim()) return null
      const det = detectCodeLanguage(codeText)
      return det !== 'auto' ? det : null
    }, [normalizedLang, codeText])

    const languageOptions = useMemo<DropdownOption[]>(() => {
      const hasCustom =
        normalizedLang &&
        !CODE_LANGUAGES.some((l) => l.value === normalizedLang)
      return hasCustom
        ? [
            {
              value: normalizedLang,
              label: normalizedLang.toUpperCase(),
              dotClass: 'bg-accent'
            },
            ...CODE_LANGUAGES
          ]
        : CODE_LANGUAGES.map((l) => ({
            value: l.value,
            label:
              l.value === 'auto' && detectedLang
                ? `自动 · ${CODE_LANGUAGES.find((x) => x.value === detectedLang)?.label || detectedLang.toUpperCase()}`
                : l.label,
            hint: l.hint,
            dotClass: l.dotClass
          }))
    }, [normalizedLang, detectedLang])

    const handleCopy = (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      void navigator.clipboard.writeText(codeText).then(() => {
        setCopied(true)
        if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
        copiedTimerRef.current = setTimeout(() => setCopied(false), 1500)
      })
    }

    const handleFormat = (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (!isEditable) return
      const pos = typeof getPos === 'function' ? getPos() : undefined
      if (typeof pos !== 'number') return

      const effectiveLang =
        normalizedLang === 'auto' ? detectedLang || 'text' : normalizedLang
      const result = formatCode(codeText, effectiveLang)
      if (result.error) {
        onToast?.(result.error, 'error')
        return
      }
      if (!result.changed) {
        onToast?.('代码格式已经很工整', 'info')
        return
      }

      const from = pos + 1
      const to = pos + node.nodeSize - 1
      const tr = result.formatted
        ? editor.state.tr.replaceWith(from, to, editor.state.schema.text(result.formatted))
        : editor.state.tr.delete(from, to)
      if (normalizedLang === 'auto' && detectedLang) {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, language: detectedLang })
      }
      editor.view.dispatch(tr)
      setFormattedState(true)
      if (formatTimerRef.current) clearTimeout(formatTimerRef.current)
      formatTimerRef.current = setTimeout(() => setFormattedState(false), 1500)
    }

    const handleExitBelow = (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      continueAfterNode(editor, getPos())
    }

    return (
      <NodeViewWrapper className="mv-rich-code-card group relative my-4 rounded-[10px] border overflow-hidden">
        {/* Clean Modern IDE Header Bar */}
        <div
          contentEditable={false}
          onMouseDown={(e) => e.preventDefault()}
          className="mv-rich-code-header h-8 flex items-center justify-between gap-2 px-3 border-b select-none"
        >
          <div className="flex items-center gap-2 min-w-0">
            <DropdownSelect
              ariaLabel="选择代码语言"
              disabled={!isEditable}
              value={normalizedLang}
              options={languageOptions}
              searchable
              searchPlaceholder="搜索语言 (sql, ts, java, json…)"
              size="xs"
              variant="pill"
              menuWidthClass="w-52"
              onChange={(val) => {
                updateAttributes({ language: val === 'auto' ? null : val })
              }}
            />

            <span className="px-1.5 py-[1px] rounded-full bg-subtle/80 text-[10.5px] font-mono text-tertiary tabular-nums hidden sm:inline">
              {lineCount} 行
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {(normalizedLang === 'json' ||
              normalizedLang === 'jsonc' ||
              normalizedLang === 'json5' ||
              (normalizedLang === 'auto' &&
                /^[\s]*[{[]/.test(node.textContent))) && (
              <button
                type="button"
                title="在 JSON 工具中打开交互式节点树"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation()
                  window.dispatchEvent(
                    new CustomEvent('mv:open-json-tool', {
                      detail: { text: node.textContent }
                    })
                  )
                }}
                className="h-6 inline-flex items-center gap-1 px-2 rounded-md text-caption font-medium text-accent hover:bg-accent-soft transition-all active:scale-[0.94]"
              >
                <Braces className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>节点树</span>
              </button>
            )}

            {isEditable && (
              <button
                type="button"
                title="格式化代码 (⌥⇧F)"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleFormat}
                className={`h-6 inline-flex items-center gap-1 px-2 rounded-md text-caption font-medium transition-all active:scale-[0.94] ${
                  formattedState
                    ? 'bg-success-soft text-success'
                    : 'text-secondary hover:bg-subtle-hover hover:text-primary'
                }`}
              >
                {formattedState ? (
                  <>
                    <Check className="w-3.5 h-3.5 mv-check-pop" strokeWidth={2} />
                    <span>已格式化</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>格式化</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              aria-label={wordWrap ? '关闭自动换行' : '开启自动换行'}
              aria-pressed={wordWrap}
              title={wordWrap ? '关闭自动换行' : '开启自动换行'}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation()
                setWordWrap((v) => !v)
              }}
              className={`h-6 w-6 inline-flex items-center justify-center rounded-md transition-all active:scale-[0.92] ${
                wordWrap
                  ? 'bg-accent-soft text-accent'
                  : 'text-secondary hover:bg-subtle-hover hover:text-primary'
              }`}
            >
              <WrapText className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              aria-label="复制代码"
              title="复制代码"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleCopy}
              className={`h-6 inline-flex items-center gap-1 px-2 rounded-md text-caption font-medium transition-all active:scale-[0.94] ${
                copied
                  ? 'bg-accent text-on-accent'
                  : 'text-secondary hover:bg-subtle-hover hover:text-primary'
              }`}
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 mv-check-pop" strokeWidth={2} />
                  <span>已复制</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>复制</span>
                </>
              )}
            </button>

            {isEditable && (
              <button
                type="button"
                title="删除代码块"
                aria-label="删除代码块"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation()
                  deleteNode()
                }}
                className="h-6 w-6 inline-flex items-center justify-center rounded-md text-tertiary hover:bg-danger-soft hover:text-danger transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            )}
          </div>
        </div>

        {/* Code Body: Single scroll surface on <pre> so gutter stays fixed and never triggers double-scrollbar jitter */}
        <div className="mv-rich-code-body flex items-stretch overflow-hidden">
          {!wordWrap && (
            <div
              contentEditable={false}
              aria-hidden="true"
              onMouseDown={(e) => e.preventDefault()}
              className="mv-rich-code-gutter shrink-0 select-none text-right font-mono tabular-nums"
            >
              {gutterLines}
            </div>
          )}

          <pre
            className={`mv-rich-code-pre mv-thin-scroll flex-1 min-w-0 m-0 ${
              wordWrap ? 'mv-rich-code-wrap' : ''
            }`}
          >
            <NodeViewContent
              className="mv-rich-code-content font-mono"
              style={{ whiteSpace: wordWrap ? 'pre-wrap' : 'pre' }}
            />
          </pre>
        </div>

        {/* Whisper-thin Hover-Only Exit Pill */}
        {isEditable && (
          <button
            type="button"
            contentEditable={false}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleExitBelow}
            className="opacity-0 group-hover:opacity-100 absolute bottom-2 right-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-elevated/90 border border-separator-strong text-caption text-tertiary hover:text-primary shadow-sm transition-all select-none"
          >
            <CornerDownLeft className="w-3 h-3" strokeWidth={1.75} />
            <span>⌘↵ 跳出</span>
          </button>
        )}
      </NodeViewWrapper>
    )
  })
  return CodeBlockCardView
}

export function createCodeBlockCardExtension(
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
) {
  return CodeBlock.extend({
    addKeyboardShortcuts() {
      return {
        ...this.parent?.(),
        'Alt-Shift-f': () => {
          if (!this.editor.isActive('codeBlock')) return false
          const { state } = this.editor
          const { $from } = state.selection
          for (let d = $from.depth; d > 0; d--) {
            const node = $from.node(d)
            if (node.type.name === 'codeBlock') {
              const pos = $from.before(d)
              const rawLang = normalizeCodeLanguage(String(node.attrs.language || ''))
              const effectiveLang =
                rawLang === 'auto' ? detectCodeLanguage(node.textContent) : rawLang
              const result = formatCode(node.textContent, effectiveLang)
              if (result.error) {
                onToast?.(result.error, 'error')
                return true
              }
              if (result.changed) {
                const tr = result.formatted
                  ? state.tr.replaceWith(
                      pos + 1,
                      pos + node.nodeSize - 1,
                      state.schema.text(result.formatted)
                    )
                  : state.tr.delete(pos + 1, pos + node.nodeSize - 1)
                this.editor.view.dispatch(tr)
                onToast?.('代码已格式化', 'success')
              }
              return true
            }
          }
          return false
        }
      }
    },
    addProseMirrorPlugins() {
      return [...(this.parent?.() || []), createCodeHighlightPlugin(this.name)]
    },
    addNodeView() {
      return ReactNodeViewRenderer(createCodeBlockCardView(onToast), {
        stopEvent: stopInteractiveNodeViewEvent
      })
    }
  }).configure({
    defaultLanguage: null,
    enableTabIndentation: true,
    tabSize: 2,
    exitOnTripleEnter: false,
    exitOnArrowDown: false,
    exitOnArrowUp: false
  })
}

// ==================== 2. Interactive Callout Card (Custom Apple Dropdown) ====================

const CALLOUT_CONFIG: Record<
  CalloutKind,
  { label: string; icon: React.ReactNode }
> = {
  note: { label: '说明', icon: <Info className="w-3.5 h-3.5" strokeWidth={2} /> },
  tip: { label: '提示', icon: <Lightbulb className="w-3.5 h-3.5" strokeWidth={2} /> },
  important: { label: '重要', icon: <AlertCircle className="w-3.5 h-3.5" strokeWidth={2} /> },
  warning: { label: '注意', icon: <AlertTriangle className="w-3.5 h-3.5" strokeWidth={2} /> },
  caution: { label: '警告', icon: <OctagonAlert className="w-3.5 h-3.5" strokeWidth={2} /> }
}

const CALLOUT_OPTIONS: DropdownOption[] = (Object.keys(CALLOUT_CONFIG) as CalloutKind[]).map(
  (k) => ({
    value: k,
    label: CALLOUT_CONFIG[k].label,
    icon: CALLOUT_CONFIG[k].icon
  })
)

const CalloutView: React.FC<NodeViewProps> = ({ node, updateAttributes, deleteNode, editor, getPos }) => {
  const kind = (CALLOUT_CONFIG[node.attrs.kind as CalloutKind]
    ? node.attrs.kind
    : 'note') as CalloutKind
  const isEditable = editor.isEditable

  return (
    <NodeViewWrapper
      className={`mv-rich-callout mv-rich-callout-${kind} group my-4 rounded-xl px-4 py-3 border border-separator`}
    >
      <div
        contentEditable={false}
        className="flex items-center justify-between gap-2 mb-1.5 select-none"
      >
        <div className="mv-rich-callout-title">
          <DropdownSelect
            ariaLabel="切换提示类型"
            disabled={!isEditable}
            value={kind}
            options={CALLOUT_OPTIONS}
            size="xs"
            variant="ghost"
            menuWidthClass="w-36"
            className="text-current font-semibold -ml-1.5"
            onChange={(nextKind) => updateAttributes({ kind: nextKind })}
          />
        </div>
        {isEditable && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="在提示卡片后继续编辑"
              title="在下方继续 (⌘↵)"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => continueAfterNode(editor, getPos())}
              className="p-1 rounded-md text-secondary hover:bg-subtle hover:text-primary transition-colors active:scale-90"
            >
              <CornerDownLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              aria-label="删除提示卡片"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation()
                deleteNode()
              }}
              className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-secondary hover:bg-danger-soft hover:text-danger transition-all"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        )}
      </div>
      <NodeViewContent className="mv-rich-callout-body" />
    </NodeViewWrapper>
  )
}

export const CalloutExtension = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      kind: {
        default: 'tip',
        parseHTML: (el) => el.getAttribute('data-kind') || 'tip',
        renderHTML: (attrs) => ({ 'data-kind': attrs.kind })
      }
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'callout' }), 0]
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutView, {
      stopEvent: stopInteractiveNodeViewEvent
    })
  }
})

// ==================== 3. Interactive KaTeX Math Block & Inline ====================

function useKatexReady(): boolean {
  const [ready, setReady] = useState(() => Boolean(getLoadedKatex()))
  useEffect(() => {
    if (ready) return
    let alive = true
    void loadKatex().then(() => {
      if (alive) setReady(true)
    })
    return () => {
      alive = false
    }
  }, [ready])
  return ready
}

function escapeMathFallback(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

const MathBlockView: React.FC<NodeViewProps> = ({ node, updateAttributes, deleteNode, editor, getPos }) => {
  const latex = String(node.attrs.latex || '')
  const [editing, setEditing] = useState(!latex.trim())
  const [draft, setDraft] = useState(latex)
  const finishing = useRef(false)
  const katexReady = useKatexReady()

  const isEditable = editor.isEditable

  useEffect(() => {
    setDraft(latex)
  }, [latex])

  const renderedHtml = useMemo(() => {
    const src = (editing ? draft : latex).trim()
    if (!src) return '<span class="text-tertiary text-footnote">点击编辑数学公式 (LaTeX)</span>'
    const katex = getLoadedKatex()
    if (!katex) {
      return `<pre class="font-mono text-footnote text-secondary">${escapeMathFallback(src)}</pre>`
    }
    try {
      return katex.renderToString(src, { displayMode: true, throwOnError: false, strict: false })
    } catch {
      return `<pre>${escapeMathFallback(src)}</pre>`
    }
  }, [editing, draft, latex, katexReady])

  const save = () => {
    const next = draft.trim()
    if (next && next !== latex) {
      updateAttributes({ latex: next })
    } else if (!next && !latex) {
      updateAttributes({ latex: 'E = mc^2' })
    }
  }
  const inputRef = useNodeViewDraftInput<HTMLTextAreaElement>(editing, save)

  useEffect(() => {
    if (!editing || !isEditable) return
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(raf)
  }, [editing, isEditable, inputRef])

  const finish = (keepDraft: boolean) => {
    finishing.current = true
    if (keepDraft) save()
    else setDraft(latex)
    setEditing(false)
    continueAfterNode(editor, getPos())
    finishing.current = false
  }

  return (
    <NodeViewWrapper
      contentEditable={false}
      className="mv-rich-math-card group my-4 rounded-xl border border-separator bg-list mv-sheen overflow-hidden select-none"
    >
      <div
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (hasActiveDomTextSelection()) return
          if (isEditable && !editing) setEditing(true)
        }}
        className={`px-4 py-4 overflow-x-auto text-center relative ${isEditable ? 'cursor-pointer' : ''}`}
      >
        <div dangerouslySetInnerHTML={{ __html: renderedHtml }} />
        {isEditable && !editing && (
          <div className="opacity-0 group-hover:opacity-100 absolute top-2 right-2 flex items-center gap-1 transition-opacity">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation()
                setEditing(true)
              }}
              className="px-2 py-0.5 rounded-md bg-elevated border border-separator-strong text-caption text-secondary hover:text-primary shadow-sm"
            >
              编辑公式
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation()
                deleteNode()
              }}
              className="px-2 py-0.5 rounded-md bg-elevated border border-separator-strong text-caption text-secondary hover:text-danger shadow-sm"
            >
              删除
            </button>
          </div>
        )}
      </div>

      <SatinCollapse open={editing && isEditable} unmountOnExit>
        <div className="px-3 py-2.5 border-t border-separator bg-window space-y-2">
          <textarea
            ref={inputRef}
            aria-label="数学公式源码"
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={(e) => {
              if (!finishing.current && !e.currentTarget.closest('[data-node-view-wrapper]')?.contains(e.relatedTarget)) save()
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                finish(true)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                finish(false)
              }
            }}
            placeholder="输入 LaTeX 公式，例如 E = mc^2"
            className="w-full px-2.5 py-1.5 rounded-md border border-separator-strong bg-list font-mono text-footnote text-primary focus:outline-none focus:border-accent select-text resize-none"
          />
          <div className="flex items-center justify-between">
            <span className="text-caption text-tertiary">支持 LaTeX 语法 · ⌘↵ 完成 · Esc 取消</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => deleteNode()}
                className="px-2.5 py-1 rounded-md text-caption text-danger hover:bg-danger-soft"
              >
                删除
              </button>
              <button
                type="button"
                onClick={() => finish(true)}
                className="px-3 py-1 rounded-md bg-ink hover:bg-ink-hover text-on-ink text-caption font-medium"
              >
                完成
              </button>
            </div>
          </div>
        </div>
      </SatinCollapse>
    </NodeViewWrapper>
  )
}

export const MathBlockExtension = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: {
        default: 'E = mc^2',
        parseHTML: (el) => el.getAttribute('data-latex') || '',
        renderHTML: (attrs) => ({ 'data-latex': attrs.latex })
      }
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-type="math-block"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'math-block' })]
  },

  addNodeView() {
    return ReactNodeViewRenderer(MathBlockView, {
      stopEvent: stopInteractiveNodeViewEvent
    })
  }
})

const MathInlineView: React.FC<NodeViewProps> = ({ node, updateAttributes, editor, getPos }) => {
  const latex = String(node.attrs.latex || '')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(latex)
  const finishing = useRef(false)
  const katexReady = useKatexReady()

  const save = () => {
    const value = draft.trim()
    if (value && value !== latex) updateAttributes({ latex: value })
  }
  const inputRef = useNodeViewDraftInput<HTMLInputElement>(editing, save)

  useEffect(() => {
    if (!editing || !editor.isEditable) return
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(raf)
  }, [editing, editor.isEditable, inputRef])

  const finish = (keepDraft: boolean) => {
    finishing.current = true
    if (keepDraft) save()
    setEditing(false)
    continueAfterNode(editor, getPos())
    finishing.current = false
  }

  const html = useMemo(() => {
    const katex = getLoadedKatex()
    if (!katex) return `<code class="font-mono text-caption">${escapeMathFallback(latex || 'x')}</code>`
    try {
      return katex.renderToString(latex || 'x', { displayMode: false, throwOnError: false })
    } catch {
      return escapeMathFallback(latex)
    }
  }, [latex, katexReady])

  if (editing && editor.isEditable) {
    return (
      <NodeViewWrapper as="span" contentEditable={false} className="inline-flex items-center gap-1 mx-0.5">
        <input
          ref={inputRef}
          aria-label="行内公式源码"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (!finishing.current) save()
            setEditing(false)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter') {
              e.preventDefault()
              finish(true)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              finish(false)
            }
          }}
          className="px-1.5 py-0.5 rounded-sm border border-accent bg-window font-mono text-caption text-primary focus:outline-none select-text"
        />
      </NodeViewWrapper>
    )
  }

  return (
    <NodeViewWrapper as="span" contentEditable={false} className="inline-block align-baseline">
      {editor.isEditable ? (
        <button
          type="button"
          aria-label={latex ? `编辑行内公式：${latex}` : '编辑行内公式'}
          onClick={() => {
            setDraft(latex)
            setEditing(true)
          }}
          className="mv-keyboard-focus rounded-sm px-1 select-none hover:bg-subtle"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <span className="px-1" dangerouslySetInnerHTML={{ __html: html }} />
      )}
    </NodeViewWrapper>
  )
}

export const MathInlineExtension = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      latex: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-latex') || '',
        renderHTML: (attrs) => ({ 'data-latex': attrs.latex })
      }
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-type="math-inline"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-type': 'math-inline' })]
  },

  addNodeView() {
    return ReactNodeViewRenderer(MathInlineView, {
      stopEvent: stopInteractiveNodeViewEvent
    })
  }
})

// ==================== 4. Interactive Mermaid Flowchart Card (Reactive Theme + Zero Leak) ====================

const MermaidBlockView: React.FC<NodeViewProps> = ({
  node,
  updateAttributes,
  deleteNode,
  editor,
  getPos
}) => {
  const isDark = useContext(EditorThemeContext)
  const code = String(node.attrs.code || '')
  const [editing, setEditing] = useState(!code.trim())
  const [draft, setDraft] = useState(code)
  const [svgHtml, setSvgHtml] = useState<string>('')
  const [renderError, setRenderError] = useState<string | null>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [copied, setCopied] = useState(false)

  const renderSeqRef = useRef(0)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const finishing = useRef(false)
  const editingRef = useRef(editing)
  editingRef.current = editing

  const isEditable = editor.isEditable
  const activeCode = editing ? draft : code

  useEffect(() => {
    setDraft(code)
  }, [code])

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    }
  }, [])

  // Serialized, theme-reactive, non-destructive Mermaid SVG rendering (never re-renders on pure edit-toggle!)
  useEffect(() => {
    const seq = ++renderSeqRef.current
    if (!activeCode.trim()) {
      setSvgHtml('')
      setRenderError(null)
      setLoading(false)
      return
    }

    const timer = setTimeout(() => {
      void renderMermaidSvg(activeCode, isDark).then((res) => {
        if (renderSeqRef.current !== seq) return
        setLoading(false)
        if (res.svg) {
          setSvgHtml(res.svg)
          setRenderError(null)
        } else {
          // Keep last valid SVG visible during active editing while surfacing concise syntax error
          if (!editingRef.current) setSvgHtml('')
          setRenderError(res.error || '无法解析 Mermaid 图表语法')
        }
      })
    }, editingRef.current ? 260 : 20)

    return () => {
      renderSeqRef.current++
      clearTimeout(timer)
    }
  }, [activeCode, isDark])

  // An invalid draft may finish rendering while the card is still being edited.
  // Finishing that draft keeps the same activeCode, so the render effect does not run again.
  useEffect(() => {
    if (!editing && renderError) setSvgHtml('')
  }, [editing, renderError])

  const save = () => {
    if (draft !== code) {
      updateAttributes({ code: draft })
    }
  }
  const inputRef = useNodeViewDraftInput<HTMLTextAreaElement>(editing, save)

  useEffect(() => {
    if (!editing || !isEditable) return
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(raf)
  }, [editing, isEditable, inputRef])

  const finish = (keepDraft: boolean) => {
    finishing.current = true
    if (keepDraft) save()
    else setDraft(code)
    setEditing(false)
    continueAfterNode(editor, getPos())
    finishing.current = false
  }

  return (
    <NodeViewWrapper
      contentEditable={false}
      className="mv-rich-mermaid-card my-4 rounded-xl border border-separator bg-list mv-sheen overflow-hidden select-none"
    >
      <div
        onMouseDown={(e) => e.preventDefault()}
        className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-separator bg-subtle/40"
      >
        <span className="text-caption font-semibold text-secondary">Mermaid 流程图</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              void navigator.clipboard.writeText(activeCode).then(() => {
                setCopied(true)
                if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
                copiedTimerRef.current = setTimeout(() => setCopied(false), 1500)
              })
            }}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-caption font-medium transition-all active:scale-[0.94] ${
              copied
                ? 'bg-accent text-on-accent'
                : 'text-secondary hover:bg-subtle-hover hover:text-primary'
            }`}
          >
            {copied ? (
              <Check className="w-3 h-3 mv-check-pop" strokeWidth={2} />
            ) : (
              <Copy className="w-3 h-3" strokeWidth={1.75} />
            )}
            <span>{copied ? '已复制' : '复制代码'}</span>
          </button>

          {isEditable && (
            <>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (editing) {
                    finish(true)
                  } else {
                    setEditing(true)
                  }
                }}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-caption font-medium transition-all active:scale-[0.94] ${
                  editing
                    ? 'bg-ink text-on-ink'
                    : 'text-secondary hover:bg-subtle-hover hover:text-primary'
                }`}
              >
                <Pencil className="w-3 h-3" strokeWidth={1.75} />
                <span>{editing ? '完成预览' : '编辑图表'}</span>
              </button>
              <button
                type="button"
                aria-label="删除流程图"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => deleteNode()}
                className="p-1 rounded-md text-tertiary hover:bg-danger-soft hover:text-danger transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Rendered Diagram Canvas */}
      <div
        onMouseDown={(e) => e.preventDefault()}
        onDoubleClick={() => {
          if (isEditable && !editing) setEditing(true)
        }}
        className="px-4 py-4 overflow-x-auto"
      >
        {loading && !svgHtml ? (
          <div className="mermaid-loading text-center">正在渲染流程图…</div>
        ) : svgHtml ? (
          <div className="mermaid-block" dangerouslySetInnerHTML={{ __html: svgHtml }} />
        ) : !renderError ? (
          <div className="mermaid-loading text-center">点击「编辑图表」输入 Mermaid 流程图代码</div>
        ) : null}

        {renderError && (
          <pre className="mermaid-error mt-2">Mermaid 语法提示：{renderError}</pre>
        )}
      </div>

      <SatinCollapse open={editing && isEditable} unmountOnExit>
        <div className="px-3.5 py-3 border-t border-separator bg-window space-y-2">
          <textarea
            ref={inputRef}
            aria-label="Mermaid 图表源码"
            rows={6}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={(e) => {
              if (!finishing.current && !e.currentTarget.closest('[data-node-view-wrapper]')?.contains(e.relatedTarget)) save()
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                finish(true)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                finish(false)
              }
            }}
            placeholder={'flowchart LR\n    A["开始"] --> B["处理"] --> C["完成"]'}
            className="w-full px-3 py-2 rounded-lg border border-separator-strong bg-list font-mono text-footnote text-primary focus:outline-none focus:border-accent select-text leading-relaxed"
          />
          <div className="flex items-center justify-between text-caption text-tertiary">
            <span>支持 flowchart / sequenceDiagram / mindmap / gantt · ⌘↵ 完成 · Esc 取消</span>
            <button
              type="button"
              onClick={() => finish(true)}
              className="px-3 py-1 rounded-md bg-ink hover:bg-ink-hover text-on-ink font-medium"
            >
              完成预览
            </button>
          </div>
        </div>
      </SatinCollapse>
    </NodeViewWrapper>
  )
}

export const MermaidBlockExtension = Node.create({
  name: 'mermaidBlock',
  group: 'block',
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      code: {
        default: 'flowchart LR\n    A["开始"] --> B["完成"]',
        parseHTML: (el) => el.getAttribute('data-code') || '',
        renderHTML: (attrs) => ({ 'data-code': attrs.code })
      }
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-type="mermaid-block"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'mermaid-block' })]
  },

  addNodeView() {
    return ReactNodeViewRenderer(MermaidBlockView, {
      stopEvent: stopInteractiveNodeViewEvent
    })
  }
})

// ==================== 5. Collapsible Details Block ====================

const DetailsBlockView: React.FC<NodeViewProps> = ({
  node,
  updateAttributes,
  editor,
  getPos
}) => {
  const [open, setOpen] = useState(true)
  const storedSummary =
    typeof node.attrs.summary === 'string' ? node.attrs.summary : '点击展开详情'
  const [titleDraft, setTitleDraft] = useState(storedSummary)
  const isEditable = editor.isEditable

  useEffect(() => {
    setTitleDraft(storedSummary)
  }, [storedSummary])

  // Auto-expand if editor selection moves inside while collapsed so cursor never disappears
  useEffect(() => {
    if (open) return
    const checkSelection = () => {
      const pos = typeof getPos === 'function' ? getPos() : undefined
      if (typeof pos !== 'number') return
      const { from, to } = editor.state.selection
      if (from > pos && to < pos + node.nodeSize) {
        setOpen(true)
      }
    }
    editor.on('selectionUpdate', checkSelection)
    return () => {
      editor.off('selectionUpdate', checkSelection)
    }
  }, [open, editor, getPos, node.nodeSize])

  return (
    <NodeViewWrapper className="mv-rich-details my-4 rounded-xl border border-separator bg-list/70 mv-sheen overflow-hidden">
      <div
        contentEditable={false}
        className="flex items-center gap-1.5 px-3 py-2 border-b border-separator/70 select-none"
      >
        <button
          type="button"
          aria-label={open ? '收起详情' : '展开详情'}
          aria-expanded={open}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (open && isEditable) {
              const pos = getPos()
              const { from, to } = editor.state.selection
              if (typeof pos === 'number' && from > pos && to < pos + node.nodeSize) {
                continueAfterNode(editor, pos)
              }
            }
            setOpen(!open)
          }}
          className="w-5 h-5 flex items-center justify-center rounded-sm text-secondary hover:bg-subtle transition-colors active:scale-90"
        >
          <ChevronRight
            className="w-3.5 h-3.5 mv-chevron"
            data-open={open}
            strokeWidth={2}
          />
        </button>
        <input
          disabled={!isEditable}
          value={titleDraft}
          placeholder="输入折叠标题…"
          onChange={(e) => {
            setTitleDraft(e.target.value)
            updateAttributes({ summary: e.target.value })
          }}
          onBlur={() => {
            if (!titleDraft.trim()) {
              setTitleDraft('点击展开详情')
              updateAttributes({ summary: '点击展开详情' })
            }
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter') {
              e.preventDefault()
              const wasClosed = !open
              setOpen(true)
              const pos = getPos()
              if (typeof pos === 'number') {
                const moveFocus = () => {
                  if (editor.isDestroyed || editor.view.isDestroyed) return
                  const { state, view } = editor
                  const curNode = state.doc.nodeAt(pos)
                  if (!curNode) return
                  const selection = Selection.findFrom(state.doc.resolve(pos + 1), 1, true)
                  if (selection && selection.from < pos + curNode.nodeSize - 1) {
                    view.dispatch(state.tr.setSelection(selection).scrollIntoView())
                    editor.commands.focus()
                  } else {
                    continueAfterNode(editor, pos)
                  }
                }
                if (wasClosed) requestAnimationFrame(moveFocus)
                else moveFocus()
              }
            }
          }}
          className="flex-1 bg-transparent text-callout font-medium text-primary placeholder:text-tertiary focus:outline-none select-text"
        />
        {isEditable && (
          <button
            type="button"
            aria-label="在折叠卡片后继续编辑"
            title="在下方继续 (⌘↵)"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => continueAfterNode(editor, getPos())}
            className="p-1 rounded-md text-secondary hover:bg-subtle hover:text-primary transition-colors active:scale-90"
          >
            <CornerDownLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        )}
      </div>
      <div className="mv-accordion" data-open={open} inert={!open} aria-hidden={!open}>
        <div className="mv-accordion-inner">
          <div className="px-4 py-3">
            <NodeViewContent className="mv-rich-details-body" />
          </div>
        </div>
      </div>
    </NodeViewWrapper>
  )
}

export const DetailsBlockExtension = Node.create({
  name: 'detailsBlock',
  group: 'block',
  content: 'block+',
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      summary: {
        default: '点击展开详情',
        parseHTML: (el) => el.getAttribute('data-summary') ?? '点击展开详情',
        renderHTML: (attrs) => ({ 'data-summary': attrs.summary })
      }
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-type="details-block"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'details-block' }), 0]
  },

  addNodeView() {
    return ReactNodeViewRenderer(DetailsBlockView, {
      stopEvent: stopInteractiveNodeViewEvent
    })
  }
})

// ==================== 6. WikiLink Chip + Hover Preview Card ====================

const createWikiLinkView = (onOpenWikiLink: (title: string) => void): React.FC<NodeViewProps> => {
  const WikiLinkView: React.FC<NodeViewProps> = ({ node }) => {
    const rawTitle = String(node.attrs.title || '')
    const [targetTitle, ...aliasParts] = rawTitle.split('|')
    const title = targetTitle.trim()
    const displayTitle = aliasParts.join('|').trim() || title
    const chipRef = useRef<HTMLSpanElement | null>(null)
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const mountedRef = useRef(true)
    const [hoverCard, setHoverCard] = useState<{
      x: number
      y: number
      above: boolean
      loading: boolean
      preview: NoteSummary | null
      folder?: string
    } | null>(null)

    useEffect(() => {
      mountedRef.current = true
      return () => {
        mountedRef.current = false
        if (timerRef.current) clearTimeout(timerRef.current)
      }
    }, [])

    const clearHover = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      setHoverCard(null)
    }

    const handleMouseEnter = () => {
      if (!title.trim()) return
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => {
        const el = chipRef.current
        if (!el || !mountedRef.current) return
        const rect = el.getBoundingClientRect()
        const x = Math.max(168, Math.min(window.innerWidth - 168, rect.left + rect.width / 2))
        const above = rect.bottom + 150 > window.innerHeight && rect.top > 150
        const y = above ? rect.top - 8 : rect.bottom + 8
        setHoverCard({ x, y, above, loading: true, preview: null })
        void fetchWikiPreview(title).catch(() => null).then((preview) => {
          if (!mountedRef.current) return
          setHoverCard((prev) => (prev ? { ...prev, loading: false, preview } : null))
          if (preview?.folderId) void window.api.listFolders().then((folders) => {
            const labels: string[] = []
            const visited = new Set<string>()
            let id = preview.folderId
            while (id && !visited.has(id)) {
              visited.add(id)
              const folder = folders.find((item) => item.id === id)
              if (!folder) break
              labels.unshift(folder.name)
              id = folder.parentId
            }
            if (mountedRef.current) setHoverCard((previous) => previous?.preview?.id === preview.id ? { ...previous, folder: labels.join(' / ') } : previous)
          }).catch(() => undefined)
        })
      }, 240)
    }

    return (
      <NodeViewWrapper
        as="span"
        contentEditable={false}
        className="inline align-baseline"
      >
        <span
          ref={chipRef}
          role="link"
          tabIndex={0}
          onFocus={handleMouseEnter}
          onBlur={clearHover}
          onKeyDown={(event) => {
            if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); clearHover(); onOpenWikiLink(title) }
          }}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={clearHover}
          onClick={(e: React.MouseEvent) => {
            if (hasActiveDomTextSelection()) return
            e.preventDefault()
            e.stopPropagation()
            clearHover()
            if (title) onOpenWikiLink(title)
          }}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 mx-0.5 rounded-sm bg-accent-soft text-accent text-footnote font-medium cursor-pointer hover:opacity-85 align-baseline select-none transition-opacity"
        >
          <FileSymlink className="w-3 h-3 shrink-0" strokeWidth={1.75} />
          <span>{displayTitle}</span>
        </span>
        {hoverCard &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              style={{
                left: `${hoverCard.x}px`,
                top: `${hoverCard.y}px`,
                transform: hoverCard.above ? 'translate(-50%, -100%)' : 'translateX(-50%)'
              }}
              className="fixed z-editor-popover w-[320px] p-3 rounded-xl mv-glass border border-separator-strong pointer-events-none mv-animate-in"
            >
              {hoverCard.loading ? (
                <div className="text-caption text-tertiary">正在加载笔记预览…</div>
              ) : hoverCard.preview ? (
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[15px] font-semibold text-primary line-clamp-1">
                      {hoverCard.preview.title}
                    </span>
                    <span className="text-caption text-tertiary tabular-nums shrink-0">
                      {hoverCard.preview.wordCount} 字
                    </span>
                  </div>
                  <p className="text-caption text-secondary leading-relaxed line-clamp-3">
                    {hoverCard.preview.summary || '（空白笔记）'}
                  </p>
                  <div className="pt-1 flex items-center justify-between gap-2 text-caption text-tertiary">
                    <span className="truncate">
                      {hoverCard.folder ? `${hoverCard.folder} · ` : ''}{formatRelativeTime(hoverCard.preview.updatedAt)}编辑
                    </span>
                    {hoverCard.preview.tags.length > 0 && (
                      <div className="flex items-center gap-1 shrink-0">
                        {hoverCard.preview.tags.slice(0, 2).map((t) => (
                          <TagPill key={t.id} tag={t} />
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="border-t border-separator pt-2 text-caption text-tertiary">↵ 打开 · ⌘点击 在新标签页打开</div>
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="text-footnote font-semibold text-primary truncate">{title}</div>
                  <div className="text-caption text-accent">笔记不存在 · 点击创建</div>
                </div>
              )}
            </div>,
            document.body
          )}
      </NodeViewWrapper>
    )
  }
  return WikiLinkView
}

export function createWikiLinkExtension(onOpenWikiLink: (title: string) => void) {
  return Node.create({
    name: 'wikiLink',
    group: 'inline',
    inline: true,
    atom: true,

    addAttributes() {
      return {
        title: {
          default: '',
          parseHTML: (el) => el.getAttribute('data-title') || el.textContent || '',
          renderHTML: (attrs) => ({ 'data-title': attrs.title })
        }
      }
    },

    parseHTML() {
      return [{ tag: 'span[data-type="wiki-link"]' }]
    },

    renderHTML({ HTMLAttributes }) {
      return [
        'span',
        mergeAttributes(HTMLAttributes, { 'data-type': 'wiki-link' }),
        HTMLAttributes['data-title'] || ''
      ]
    },

    addInputRules() {
      return [
        nodeInputRule({
          find: /\[\[([^\]\n]+)\]\]$/,
          type: this.type,
          getAttributes: (match) => ({ title: match[1].trim() })
        })
      ]
    },

    addNodeView() {
      return ReactNodeViewRenderer(createWikiLinkView(onOpenWikiLink), {
        stopEvent: stopInteractiveNodeViewEvent
      })
    }
  })
}

// ==================== 7. Vault Image Card (Width Presets + Editable Caption) ====================

const IMAGE_WIDTH_PRESETS = [{ label: '小', value: '50%' }, { label: '中', value: '75%' }, { label: '大', value: '100%' }, { label: '原始', value: null }] as const

function isAutoImageFilename(alt: string): boolean {
  const trimmed = alt.trim()
  if (!trimmed || trimmed === '图片' || trimmed === 'image') return true
  return /\.(?:png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(trimmed)
}

function sanitizeImageWidthAttr(raw: string | null): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (/^\d{1,4}(?:%|px)$/.test(trimmed)) return trimmed
  return null
}

const createVaultImageView = (
  onOpenImageLightbox: (src: string) => void
): React.FC<NodeViewProps> => {
  const VaultImageView: React.FC<NodeViewProps> = ({
    node,
    updateAttributes,
    deleteNode,
    editor,
    selected
  }) => {
    const rawSrc = String(node.attrs.rawSrc || node.attrs.src || '')
    const resolvedSrc = resolveVaultAssetUrl(rawSrc)
    const rawAlt = String(node.attrs.alt || '')
    const widthAttr = sanitizeImageWidthAttr(
      typeof node.attrs.width === 'string' ? node.attrs.width : null
    )
    const activeWidth = widthAttr
    const alignment = ['left', 'center', 'right'].includes(node.attrs.alignment) ? node.attrs.alignment : null
    const isEditable = editor.isEditable

    const [editingCaption, setEditingCaption] = useState(false)
    const [captionDraft, setCaptionDraft] = useState(rawAlt)
    const captionInputRef = useRef<HTMLInputElement | null>(null)

    useEffect(() => {
      if (!editingCaption) setCaptionDraft(rawAlt)
    }, [rawAlt, editingCaption])

    useEffect(() => {
      if (!editingCaption || !isEditable) return
      const raf = requestAnimationFrame(() => {
        captionInputRef.current?.focus({ preventScroll: true })
      })
      return () => cancelAnimationFrame(raf)
    }, [editingCaption, isEditable])

    const commitCaption = () => {
      const next = captionDraft.trim()
      updateAttributes({ alt: next })
      setEditingCaption(false)
    }

    const showCaption = editingCaption || (rawAlt.trim().length > 0 && !isAutoImageFilename(rawAlt))

    return (
      <NodeViewWrapper
        as="span"
        contentEditable={false}
        style={widthAttr ? { width: widthAttr } : undefined}
        data-align={alignment || undefined}
        className={`mv-rich-image-wrap group relative inline-block max-w-full my-2 align-middle ${
          selected ? 'ring-2 ring-accent rounded-xl' : ''
        }`}
      >
        <img
          src={resolvedSrc}
          alt={rawAlt || '图片'}
          onClick={(e) => {
            if (hasActiveDomTextSelection()) return
            e.preventDefault()
            onOpenImageLightbox(resolvedSrc)
          }}
          className={`${
            widthAttr ? 'w-full' : 'max-w-full'
          } max-h-[520px] rounded-xl border border-separator hover:border-separator-strong object-contain cursor-zoom-in block shadow-sm transition-colors duration-200`}
        />
        <span
          onMouseDown={(e) => e.preventDefault()}
          className={`${
            selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          } mv-image-tools absolute top-2 right-2 flex max-w-full flex-wrap justify-end items-center gap-1 transition-opacity`}
        >
          {isEditable && (
            <span className="inline-flex items-center p-0.5 rounded-md bg-hud text-hud-text backdrop-blur-md shadow-sm">
              {IMAGE_WIDTH_PRESETS.map(({ label, value: preset }) => (
                <button
                  key={label}
                  type="button"
                  aria-label={`图片宽度 ${label}`}
                  aria-pressed={activeWidth === preset}
                  title={`图片宽度 ${label}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    updateAttributes({ width: preset })
                  }}
                  className={`px-1.5 py-0.5 rounded text-[11px] tabular-nums transition-colors ${
                    activeWidth === preset
                      ? 'bg-white/25 text-white font-semibold'
                      : 'text-hud-text/80 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </span>
          )}
          {isEditable && <span className="inline-flex rounded-md bg-hud text-hud-text p-0.5">
            {(['left', 'center', 'right'] as const).map((value, index) => {
              const Icon = [AlignLeft, AlignCenter, AlignRight][index]
              return <button key={value} type="button" aria-label={['图片左对齐','图片居中','图片右对齐'][index]} aria-pressed={alignment === value}
                className={`h-6 w-6 rounded-md grid place-items-center ${alignment === value ? 'bg-accent text-on-accent' : 'hover:bg-white/10'}`}
                onClick={(event) => { event.stopPropagation(); updateAttributes({ alignment: alignment === value ? null : value }) }}><Icon size={14}/></button>
            })}
          </span>}
          {isEditable && /^assets\//.test(rawSrc) && !rawSrc.split('/').some((part) => part === '..' || part === '.') && !rawSrc.includes('\\') && (
            <button type="button" aria-label="在文件管理器中显示图片" title="在文件管理器中显示图片"
              className="inline-flex h-7 items-center gap-1 rounded-md bg-hud px-1.5 text-hud-text"
              onClick={(event) => {
                event.stopPropagation()
                void window.api.getAppConfig().then((config) => config.currentVaultPath ? window.api.showItemInFolder(`${config.currentVaultPath}/${rawSrc}`) : false).catch(() => undefined)
              }}><FolderOpen size={13}/></button>
          )}
          {isEditable && (
            <button
              type="button"
              aria-label="编辑图注"
              onClick={(e) => {
                e.stopPropagation()
                setCaptionDraft(isAutoImageFilename(rawAlt) ? '' : rawAlt)
                setEditingCaption(true)
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-hud text-hud-text backdrop-blur-md text-caption shadow-sm hover:text-white"
            >
              <Pencil className="w-3 h-3" strokeWidth={1.75} />
              <span>图注</span>
            </button>
          )}
          <button
            type="button"
            aria-label="放大图片"
            onClick={(e) => {
              e.stopPropagation()
              onOpenImageLightbox(resolvedSrc)
            }}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-hud text-hud-text backdrop-blur-md text-caption shadow-sm"
          >
            <Maximize2 className="w-3 h-3" strokeWidth={1.75} />
            <span>放大</span>
          </button>
          {isEditable && (
            <button
              type="button"
              aria-label="删除图片"
              onClick={(e) => {
                e.stopPropagation()
                deleteNode()
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-hud text-hud-text backdrop-blur-md text-caption shadow-sm hover:text-danger"
            >
              <Trash2 className="w-3 h-3" strokeWidth={1.75} />
              <span>删除</span>
            </button>
          )}
        </span>

        {showCaption && (
          <span className="block mt-1.5 text-center">
            {editingCaption && isEditable ? (
              <input
                ref={captionInputRef}
                value={captionDraft}
                onChange={(e) => setCaptionDraft(e.target.value)}
                onBlur={commitCaption}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitCaption()
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    setCaptionDraft(rawAlt)
                    setEditingCaption(false)
                  }
                }}
                placeholder="输入图片说明文字…"
                className="w-full max-w-sm px-2.5 py-1 text-center text-caption rounded-md border border-accent bg-window text-primary focus:outline-none select-text"
              />
            ) : (
              <span
                onClick={(e) => {
                  if (!isEditable) return
                  e.stopPropagation()
                  setCaptionDraft(rawAlt)
                  setEditingCaption(true)
                }}
                title={isEditable ? '点击编辑图注' : undefined}
                className={`inline-block text-caption text-tertiary leading-snug ${
                  isEditable ? 'cursor-text hover:text-secondary transition-colors' : ''
                }`}
              >
                {rawAlt}
              </span>
            )}
          </span>
        )}
      </NodeViewWrapper>
    )
  }
  return VaultImageView
}

export function createVaultImageExtension(onOpenImageLightbox: (src: string) => void) {
  return Image.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        rawSrc: {
          default: null,
          parseHTML: (el) =>
            el.getAttribute('data-raw-src') ||
            stripVaultAssetPrefix(el.getAttribute('src') || ''),
          renderHTML: (attrs) =>
            attrs.rawSrc ? { 'data-raw-src': attrs.rawSrc } : {}
        },
        alignment: {
          default: null,
          parseHTML: (el) => {
            const value = el.getAttribute('data-align')
            return value && ['left', 'center', 'right'].includes(value) ? value : null
          },
          renderHTML: (attrs) => ['left', 'center', 'right'].includes(attrs.alignment) ? { 'data-align': attrs.alignment } : {}
        },
        width: {
          default: null,
          parseHTML: (el) =>
            sanitizeImageWidthAttr(el.getAttribute('width') || el.style?.width || null),
          renderHTML: (attrs) => (attrs.width ? { width: attrs.width } : {})
        }
      }
    },
    addNodeView() {
      return ReactNodeViewRenderer(createVaultImageView(onOpenImageLightbox), {
        stopEvent: stopInteractiveNodeViewEvent
      })
    }
  }).configure({
    inline: true,
    allowBase64: true
  })
}

// ==================== 8. Aligned Table Cell & Header ====================

const textAlignAttr = {
  textAlign: {
    default: null,
    parseHTML: (el: HTMLElement) => el.style.textAlign || el.getAttribute('align') || null,
    renderHTML: (attrs: Record<string, unknown>) =>
      attrs.textAlign ? { style: `text-align: ${String(attrs.textAlign)}` } : {}
  }
}

export const AlignedTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...textAlignAttr
    }
  }
})

export const AlignedTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...textAlignAttr
    }
  }
})

// ==================== 9. Safe Blockquote & Shift-Only HardBreak ====================

/**
 * Isolated Blockquote without Tiptap's default Backspace rule that lifts/splits paragraph 2+
 * out of the quote. Enter/Backspace/Mod-Enter/Arrow behavior is unified in UnifiedBlockKeymapExtension.
 */
export const SafeBlockquoteExtension = Blockquote.extend({
  isolating: true,
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-b': () => this.editor.commands.toggleBlockquote()
    }
  }
})

/**
 * Keeps Shift-Enter for inline soft line breaks while freeing Mod-Enter (⌘↵)
 * for universally exiting Callout / Details / CodeBlock / Blockquote / Table cards.
 */
export const ShiftOnlyHardBreakExtension = HardBreak.extend({
  addKeyboardShortcuts() {
    return {
      'Shift-Enter': () => this.editor.commands.setHardBreak()
    }
  }
})

// ==================== Extension Assembler ====================

export function createRichEditorExtensions(callbacks: RichEditorCallbacks) {
  return [
    StarterKit.configure({
      codeBlock: false,
      blockquote: false,
      hardBreak: false,
      link: {
        openOnClick: false,
        autolink: true,
        HTMLAttributes: {
          class: 'mv-rich-link'
        }
      }
    }),
    SafeBlockquoteExtension,
    ShiftOnlyHardBreakExtension,
    UnifiedBlockKeymapExtension,
    ActiveBlockFocusExtension,
    Highlight.configure({ multicolor: false }),
    FindHighlightExtension,
    createCodeBlockCardExtension(callbacks.onToast),
    CalloutExtension,
    MathBlockExtension,
    MathInlineExtension,
    MermaidBlockExtension,
    DetailsBlockExtension,
    createWikiLinkExtension(callbacks.onOpenWikiLink),
    createVaultImageExtension(callbacks.onOpenImageLightbox),
    TaskList,
    TaskItem.configure({ nested: true }),
    Table.configure({ resizable: false }),
    TableRow,
    AlignedTableHeader,
    AlignedTableCell,
    Placeholder.configure({
      placeholder: '开始书写，输入 / 快速插入标题、代码块或表格…'
    })
  ]
}

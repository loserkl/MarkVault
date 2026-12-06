import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Node, mergeAttributes, nodeInputRule } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import CodeBlock from '@tiptap/extension-code-block'
import Highlight from '@tiptap/extension-highlight'
import Image from '@tiptap/extension-image'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import { Placeholder, TrailingNode } from '@tiptap/extensions'
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps
} from '@tiptap/react'
import katex from 'katex'
import {
  Check,
  ChevronDown,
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
  CornerDownLeft
} from 'lucide-react'
import { renderMermaidBlocksInContainer } from '../../utils/markdown'
import { DropdownSelect, type DropdownOption } from '../../ui'
import {
  CODE_LANGUAGES,
  detectCodeLanguage,
  normalizeCodeLanguage
} from './lowlightSetup'
import { createCodeHighlightPlugin } from './codeHighlightPlugin'
import { formatCode } from './codeFormatter'
import {
  type CalloutKind,
  resolveVaultAssetUrl,
  stripVaultAssetPrefix
} from './markdownBridge'

export interface RichEditorCallbacks {
  onOpenWikiLink: (title: string) => void
  onOpenImageLightbox: (src: string) => void
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
  getIsDark: () => boolean
}

// ==================== 1. IDE-Grade Interactive Code Block Card ====================

const createCodeBlockCardView = (
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
): React.FC<NodeViewProps> => {
  const CodeBlockCardView: React.FC<NodeViewProps> = ({
    node,
    updateAttributes,
    deleteNode,
    editor,
    getPos
  }) => {
    const [copied, setCopied] = useState(false)
    const [formattedState, setFormattedState] = useState(false)
    const [wordWrap, setWordWrap] = useState(false)

    const isEditable = editor.isEditable
    const rawLang = String(node.attrs.language || '').trim()
    const normalizedLang = normalizeCodeLanguage(rawLang)
    const codeText = node.textContent || ''
    const lineCount = Math.max(1, codeText.split('\n').length)

    // Auto-detect display hint when language is 'auto'
    const detectedLang = useMemo(() => {
      if (normalizedLang !== 'auto' || !codeText.trim()) return null
      const det = detectCodeLanguage(codeText)
      return det !== 'auto' ? det : null
    }, [normalizedLang, codeText])

    const languageOptions = useMemo<DropdownOption[]>(() => {
      const hasCustom =
        normalizedLang &&
        !CODE_LANGUAGES.some((l) => l.value === normalizedLang)
      const list: DropdownOption[] = hasCustom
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
      return list
    }, [normalizedLang, detectedLang])

    const handleCopy = (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      void navigator.clipboard.writeText(codeText).then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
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
      const tr = editor.state.tr.replaceWith(
        from,
        to,
        editor.state.schema.text(result.formatted)
      )
      // If language was 'auto' and we detected a real language, tag it cleanly too
      if (normalizedLang === 'auto' && detectedLang) {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, language: detectedLang })
      }
      editor.view.dispatch(tr)
      setFormattedState(true)
      setTimeout(() => setFormattedState(false), 1500)
    }

    const handleExitBelow = (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (!isEditable) return
      const pos = typeof getPos === 'function' ? getPos() : undefined
      if (typeof pos !== 'number') return
      const afterPos = pos + node.nodeSize
      const docSize = editor.state.doc.content.size
      if (afterPos >= docSize) {
        editor
          .chain()
          .focus()
          .insertContentAt(afterPos, { type: 'paragraph' })
          .setTextSelection(afterPos + 1)
          .run()
      } else {
        editor.chain().focus().setTextSelection(afterPos + 1).run()
      }
    }

    return (
      <NodeViewWrapper className="mv-rich-code-card group relative my-4 rounded-xl border overflow-hidden">
        {/* IDE / Raycast Header Bar */}
        <div
          contentEditable={false}
          className="mv-rich-code-header h-10 flex items-center justify-between gap-2 px-3 border-b select-none"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {/* Subtle macOS 3-dot window accent */}
            <div className="mv-code-dots flex items-center gap-1.5 shrink-0" aria-hidden="true">
              <span className="mv-code-dot mv-code-dot-red" />
              <span className="mv-code-dot mv-code-dot-yellow" />
              <span className="mv-code-dot mv-code-dot-green" />
            </div>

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

            <span className="text-caption font-mono text-tertiary tabular-nums hidden sm:inline">
              {lineCount} 行
            </span>
          </div>

          {/* Right Action Pills */}
          <div className="flex items-center gap-1 shrink-0">
            {isEditable && (
              <button
                type="button"
                title="格式化代码 (⌥⇧F)"
                onMouseDown={handleFormat}
                className={`h-6 inline-flex items-center gap-1 px-2 rounded-md text-caption font-medium transition-all ${
                  formattedState
                    ? 'bg-success-soft text-success'
                    : 'text-secondary hover:bg-subtle-hover hover:text-primary'
                }`}
              >
                {formattedState ? (
                  <>
                    <Check className="w-3.5 h-3.5" strokeWidth={2.2} />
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
              title={wordWrap ? '关闭自动换行' : '开启自动换行'}
              onMouseDown={(e) => {
                e.preventDefault()
                e.stopPropagation()
                setWordWrap((v) => !v)
              }}
              className={`h-6 w-6 inline-flex items-center justify-center rounded-md transition-colors ${
                wordWrap
                  ? 'bg-accent-soft text-accent'
                  : 'text-secondary hover:bg-subtle-hover hover:text-primary'
              }`}
            >
              <WrapText className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              title="复制代码"
              onMouseDown={handleCopy}
              className={`h-6 inline-flex items-center gap-1 px-2 rounded-md text-caption font-medium transition-all ${
                copied
                  ? 'bg-accent text-on-accent'
                  : 'text-secondary hover:bg-subtle-hover hover:text-primary'
              }`}
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5" strokeWidth={2.2} />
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
                onMouseDown={(e) => {
                  e.preventDefault()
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

        {/* Code Body: Synchronized Line Numbers Gutter + Real Syntax-Highlighted Editor */}
        <div className="mv-rich-code-body flex items-stretch overflow-x-auto">
          <div
            contentEditable={false}
            aria-hidden="true"
            className="mv-rich-code-gutter shrink-0 select-none text-right font-mono tabular-nums"
          >
            {Array.from({ length: lineCount }, (_, idx) => (
              <div key={idx} className="mv-rich-code-line-num">
                {idx + 1}
              </div>
            ))}
          </div>

          <pre
            className={`mv-rich-code-pre flex-1 min-w-0 m-0 ${
              wordWrap ? 'mv-rich-code-wrap' : ''
            }`}
          >
            <NodeViewContent className="mv-rich-code-content font-mono" />
          </pre>
        </div>

        {/* Whisper-thin Hover-Only Exit Pill (Zero Bulky Footer) */}
        {isEditable && (
          <button
            type="button"
            contentEditable={false}
            onMouseDown={handleExitBelow}
            className="opacity-0 group-hover:opacity-100 absolute bottom-2 right-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-elevated/90 border border-separator-strong text-caption text-tertiary hover:text-primary shadow-sm transition-all select-none"
          >
            <CornerDownLeft className="w-3 h-3" strokeWidth={1.75} />
            <span>⌘↵ 跳出</span>
          </button>
        )}
      </NodeViewWrapper>
    )
  }
  return CodeBlockCardView
}

export function createCodeBlockCardExtension(
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
) {
  return CodeBlock.extend({
    addKeyboardShortcuts() {
      return {
        ...this.parent?.(),
        Tab: () => {
          if (!this.editor.isActive('codeBlock')) return false
          return this.editor.commands.insertContent('  ')
        },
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
                const tr = state.tr.replaceWith(
                  pos + 1,
                  pos + node.nodeSize - 1,
                  state.schema.text(result.formatted)
                )
                this.editor.view.dispatch(tr)
                onToast?.('代码已格式化', 'success')
              }
              return true
            }
          }
          return false
        },
        'Mod-Enter': () => {
          if (!this.editor.isActive('codeBlock')) return false
          const { state } = this.editor
          const { $from } = state.selection
          for (let d = $from.depth; d > 0; d--) {
            if ($from.node(d).type.name === 'codeBlock') {
              const after = $from.after(d)
              if (after >= state.doc.content.size) {
                return this.editor
                  .chain()
                  .insertContentAt(after, { type: 'paragraph' })
                  .setTextSelection(after + 1)
                  .run()
              }
              return this.editor.chain().setTextSelection(after + 1).run()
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
      return ReactNodeViewRenderer(createCodeBlockCardView(onToast))
    }
  }).configure({
    defaultLanguage: null,
    exitOnTripleEnter: true,
    exitOnArrowDown: true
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

const CalloutView: React.FC<NodeViewProps> = ({ node, updateAttributes, deleteNode, editor }) => {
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
          <button
            type="button"
            aria-label="删除提示卡片"
            onMouseDown={(e) => {
              e.preventDefault()
              e.stopPropagation()
              deleteNode()
            }}
            className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-secondary hover:bg-danger-soft hover:text-danger transition-all"
          >
            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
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
    return ReactNodeViewRenderer(CalloutView)
  }
})

// ==================== 3. Interactive KaTeX Math Block & Inline ====================

const MathBlockView: React.FC<NodeViewProps> = ({ node, updateAttributes, deleteNode, editor }) => {
  const latex = String(node.attrs.latex || '')
  const [editing, setEditing] = useState(!latex.trim())
  const [draft, setDraft] = useState(latex)
  const isEditable = editor.isEditable

  useEffect(() => {
    setDraft(latex)
  }, [latex])

  const renderedHtml = useMemo(() => {
    const src = (editing ? draft : latex).trim()
    if (!src) return '<span class="text-tertiary text-footnote">点击编辑数学公式 (LaTeX)</span>'
    try {
      return katex.renderToString(src, { displayMode: true, throwOnError: false, strict: false })
    } catch {
      return `<pre>${src}</pre>`
    }
  }, [editing, draft, latex])

  const commit = () => {
    updateAttributes({ latex: draft.trim() || 'E = mc^2' })
    setEditing(false)
  }

  return (
    <NodeViewWrapper
      contentEditable={false}
      className="mv-rich-math-card group my-4 rounded-xl border border-separator bg-list mv-sheen overflow-hidden select-none"
    >
      <div
        onClick={() => {
          if (isEditable && !editing) setEditing(true)
        }}
        className={`px-4 py-4 overflow-x-auto text-center relative ${isEditable ? 'cursor-pointer' : ''}`}
      >
        <div dangerouslySetInnerHTML={{ __html: renderedHtml }} />
        {isEditable && !editing && (
          <div className="opacity-0 group-hover:opacity-100 absolute top-2 right-2 flex items-center gap-1 transition-opacity">
            <button
              type="button"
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

      {editing && isEditable && (
        <div className="px-3 py-2.5 border-t border-separator bg-window space-y-2">
          <textarea
            autoFocus
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                commit()
              } else if (e.key === 'Escape') {
                setDraft(latex)
                setEditing(false)
              }
            }}
            placeholder="输入 LaTeX 公式，例如 E = mc^2"
            className="w-full px-2.5 py-1.5 rounded-md border border-separator-strong bg-list font-mono text-footnote text-primary focus:outline-none focus:border-accent select-text resize-none"
          />
          <div className="flex items-center justify-between">
            <span className="text-caption text-tertiary">支持 LaTeX 语法 · ⌘↵ 完成</span>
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
                onClick={commit}
                className="px-3 py-1 rounded-md bg-accent text-on-accent text-caption font-medium"
              >
                完成
              </button>
            </div>
          </div>
        </div>
      )}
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
    return ReactNodeViewRenderer(MathBlockView)
  }
})

const MathInlineView: React.FC<NodeViewProps> = ({ node, updateAttributes, editor }) => {
  const latex = String(node.attrs.latex || '')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(latex)

  const html = useMemo(() => {
    try {
      return katex.renderToString(latex || 'x', { displayMode: false, throwOnError: false })
    } catch {
      return latex
    }
  }, [latex])

  if (editing && editor.isEditable) {
    return (
      <NodeViewWrapper as="span" contentEditable={false} className="inline-flex items-center gap-1 mx-0.5">
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            updateAttributes({ latex: draft.trim() || latex })
            setEditing(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              updateAttributes({ latex: draft.trim() || latex })
              setEditing(false)
            } else if (e.key === 'Escape') {
              setDraft(latex)
              setEditing(false)
            }
          }}
          className="px-1.5 py-0.5 rounded-sm border border-accent bg-window font-mono text-caption text-primary focus:outline-none select-text"
        />
      </NodeViewWrapper>
    )
  }

  return (
    <NodeViewWrapper
      as="span"
      contentEditable={false}
      onClick={() => {
        if (editor.isEditable) {
          setDraft(latex)
          setEditing(true)
        }
      }}
      className="inline-block px-1 rounded-sm hover:bg-subtle cursor-pointer align-baseline"
      dangerouslySetInnerHTML={{ __html: html }}
    />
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
    return ReactNodeViewRenderer(MathInlineView)
  }
})

// ==================== 4. Interactive Mermaid Flowchart Card ====================

const createMermaidView = (getIsDark: () => boolean): React.FC<NodeViewProps> => {
  const MermaidBlockView: React.FC<NodeViewProps> = ({
    node,
    updateAttributes,
    deleteNode,
    editor
  }) => {
    const code = String(node.attrs.code || '')
    const [editing, setEditing] = useState(!code.trim())
    const [draft, setDraft] = useState(code)
    const diagramRef = useRef<HTMLDivElement | null>(null)
    const isEditable = editor.isEditable

    useEffect(() => {
      setDraft(code)
    }, [code])

    const activeCode = editing ? draft : code

    useEffect(() => {
      const container = diagramRef.current
      if (!container || !activeCode.trim()) return
      const timer = setTimeout(() => {
        const block = container.querySelector<HTMLElement>('.mermaid-block')
        if (block) {
          block.setAttribute('data-mermaid', encodeURIComponent(activeCode))
          block.innerHTML = '<div class="mermaid-loading">正在渲染流程图…</div>'
          void renderMermaidBlocksInContainer(container, getIsDark())
        }
      }, editing ? 280 : 30)
      return () => clearTimeout(timer)
    }, [activeCode, editing])

    return (
      <NodeViewWrapper
        contentEditable={false}
        className="mv-rich-mermaid-card my-4 rounded-xl border border-separator bg-list mv-sheen overflow-hidden select-none"
      >
        <div className="flex items-center justify-between px-3.5 py-2 border-b border-separator bg-subtle/40">
          <span className="text-caption font-semibold text-secondary">Mermaid 流程图</span>
          {isEditable && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  if (editing) {
                    updateAttributes({ code: draft })
                    setEditing(false)
                  } else {
                    setEditing(true)
                  }
                }}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-caption font-medium transition-colors ${
                  editing
                    ? 'bg-accent text-on-accent'
                    : 'text-secondary hover:bg-subtle-hover hover:text-primary'
                }`}
              >
                <Pencil className="w-3 h-3" strokeWidth={1.75} />
                <span>{editing ? '完成预览' : '编辑图表'}</span>
              </button>
              <button
                type="button"
                onClick={() => deleteNode()}
                className="p-1 rounded-md text-tertiary hover:bg-danger-soft hover:text-danger transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </div>
          )}
        </div>

        <div ref={diagramRef} className="px-4 py-4 overflow-x-auto flex justify-center">
          <div className="mermaid-block w-full" data-mermaid={encodeURIComponent(activeCode)} />
        </div>

        {editing && isEditable && (
          <div className="px-3 py-2.5 border-t border-separator bg-window">
            <textarea
              autoFocus
              rows={5}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault()
                  updateAttributes({ code: draft })
                  setEditing(false)
                }
              }}
              className="w-full px-2.5 py-2 rounded-md border border-separator-strong bg-list font-mono text-footnote text-primary focus:outline-none focus:border-accent select-text"
            />
          </div>
        )}
      </NodeViewWrapper>
    )
  }
  return MermaidBlockView
}

export function createMermaidBlockExtension(getIsDark: () => boolean) {
  return Node.create({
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
      return ReactNodeViewRenderer(createMermaidView(getIsDark))
    }
  })
}

// ==================== 5. Collapsible Details Block ====================

const DetailsBlockView: React.FC<NodeViewProps> = ({ node, updateAttributes, editor }) => {
  const [open, setOpen] = useState(true)
  const summary = String(node.attrs.summary || '点击展开详情')
  const isEditable = editor.isEditable

  return (
    <NodeViewWrapper className="mv-rich-details my-4 rounded-xl border border-separator bg-list/70 mv-sheen overflow-hidden">
      <div
        contentEditable={false}
        className="flex items-center gap-1.5 px-3 py-2 border-b border-separator/70 select-none"
      >
        <button
          type="button"
          aria-label={open ? '收起详情' : '展开详情'}
          onClick={() => setOpen((v) => !v)}
          className="w-5 h-5 flex items-center justify-center rounded-sm text-secondary hover:bg-subtle"
        >
          {open ? (
            <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" strokeWidth={2} />
          )}
        </button>
        <input
          disabled={!isEditable}
          value={summary}
          onChange={(e) => updateAttributes({ summary: e.target.value })}
          onMouseDown={(e) => e.stopPropagation()}
          className="flex-1 bg-transparent text-callout font-medium text-primary focus:outline-none select-text"
        />
      </div>
      <div className={open ? 'px-4 py-3' : 'hidden'}>
        <NodeViewContent className="mv-rich-details-body" />
      </div>
    </NodeViewWrapper>
  )
}

export const DetailsBlockExtension = Node.create({
  name: 'detailsBlock',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      summary: {
        default: '点击展开详情',
        parseHTML: (el) => el.getAttribute('data-summary') || '点击展开详情',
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
    return ReactNodeViewRenderer(DetailsBlockView)
  }
})

// ==================== 6. WikiLink Chip ====================

const createWikiLinkView = (onOpenWikiLink: (title: string) => void): React.FC<NodeViewProps> => {
  const WikiLinkView: React.FC<NodeViewProps> = ({ node }) => {
    const title = String(node.attrs.title || '')
    return (
      <NodeViewWrapper
        as="span"
        contentEditable={false}
        onClick={(e: React.MouseEvent) => {
          e.preventDefault()
          e.stopPropagation()
          if (title) onOpenWikiLink(title)
        }}
        className="inline-flex items-center gap-1 px-1.5 py-0.5 mx-0.5 rounded-sm bg-accent-soft text-accent text-footnote font-medium cursor-pointer hover:opacity-85 align-baseline select-none"
      >
        <FileSymlink className="w-3 h-3 shrink-0" strokeWidth={1.75} />
        <span>{title}</span>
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
      return ReactNodeViewRenderer(createWikiLinkView(onOpenWikiLink))
    }
  })
}

// ==================== 7. Vault Image Card (Zero Raw Syntax) ====================

const createVaultImageView = (
  onOpenImageLightbox: (src: string) => void
): React.FC<NodeViewProps> => {
  const VaultImageView: React.FC<NodeViewProps> = ({ node, deleteNode, editor, selected }) => {
    const rawSrc = String(node.attrs.rawSrc || node.attrs.src || '')
    const resolvedSrc = resolveVaultAssetUrl(rawSrc)
    const alt = String(node.attrs.alt || '图片')
    const isEditable = editor.isEditable

    return (
      <NodeViewWrapper
        as="span"
        contentEditable={false}
        className={`mv-rich-image-wrap group relative inline-block max-w-full my-2 align-middle ${
          selected ? 'ring-2 ring-accent rounded-xl' : ''
        }`}
      >
        <img
          src={resolvedSrc}
          alt={alt}
          onClick={(e) => {
            e.preventDefault()
            onOpenImageLightbox(resolvedSrc)
          }}
          className="max-w-full max-h-[480px] rounded-xl border border-separator object-contain cursor-zoom-in block shadow-sm"
        />
        <span className="opacity-0 group-hover:opacity-100 absolute top-2 right-2 flex items-center gap-1 transition-opacity">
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
        }
      }
    },
    addNodeView() {
      return ReactNodeViewRenderer(createVaultImageView(onOpenImageLightbox))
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
    parseHTML: (el: HTMLElement) => el.style.textAlign || null,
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

// ==================== Extension Assembler ====================

export function createRichEditorExtensions(callbacks: RichEditorCallbacks) {
  return [
    StarterKit.configure({
      codeBlock: false,
      link: {
        openOnClick: false,
        autolink: true,
        HTMLAttributes: {
          class: 'mv-rich-link'
        }
      }
    }),
    Highlight.configure({ multicolor: false }),
    createCodeBlockCardExtension(callbacks.onToast),
    CalloutExtension,
    MathBlockExtension,
    MathInlineExtension,
    createMermaidBlockExtension(callbacks.getIsDark),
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
    }),
    TrailingNode
  ]
}

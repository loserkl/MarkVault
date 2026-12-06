import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Node, mergeAttributes, nodeInputRule } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Highlight from '@tiptap/extension-highlight'
import Image from '@tiptap/extension-image'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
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
  Pencil
} from 'lucide-react'
import { renderMermaidBlocksInContainer } from '../../utils/markdown'
import { CODE_LANGUAGES, lowlight } from './lowlightSetup'
import {
  type CalloutKind,
  resolveVaultAssetUrl,
  stripVaultAssetPrefix
} from './markdownBridge'

export interface RichEditorCallbacks {
  onOpenWikiLink: (title: string) => void
  onOpenImageLightbox: (src: string) => void
  getIsDark: () => boolean
}

// ==================== 1. Real Interactive Code Block Card ====================

const CodeBlockCardView: React.FC<NodeViewProps> = ({
  node,
  updateAttributes,
  deleteNode,
  editor,
  getPos
}) => {
  const [copied, setCopied] = useState(false)
  const rawLang = String(node.attrs.language || '').trim().toLowerCase()
  const normalizedLang = rawLang || 'text'
  const isEditable = editor.isEditable

  const hasPreset = CODE_LANGUAGES.some((l) => l.value === normalizedLang)

  const handleCopy = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    void navigator.clipboard.writeText(node.textContent).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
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
    <NodeViewWrapper className="mv-rich-code-card my-4 rounded-lg border border-separator overflow-hidden">
      {/* Header Toolbar */}
      <div
        contentEditable={false}
        className="mv-rich-code-header flex items-center justify-between gap-2 px-3 py-1.5 border-b border-separator select-none"
      >
        <select
          aria-label="选择代码语言"
          disabled={!isEditable}
          value={normalizedLang}
          onMouseDown={(e) => e.stopPropagation()}
          onChange={(e) => {
            const val = e.target.value
            updateAttributes({ language: val === 'text' ? null : val })
          }}
          className="mv-rich-code-lang text-caption font-mono font-medium bg-transparent text-secondary hover:text-primary rounded-sm px-1.5 py-0.5 cursor-pointer focus:outline-none"
        >
          {!hasPreset && normalizedLang && (
            <option value={normalizedLang}>{normalizedLang.toUpperCase()}</option>
          )}
          {CODE_LANGUAGES.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onMouseDown={handleCopy}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-caption transition-colors ${
              copied
                ? 'bg-accent text-on-accent font-medium'
                : 'text-secondary hover:bg-subtle hover:text-primary'
            }`}
          >
            {copied ? (
              <>
                <Check className="w-3 h-3" strokeWidth={2} />
                <span>已复制</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" strokeWidth={1.75} />
                <span>复制</span>
              </>
            )}
          </button>

          {isEditable && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault()
                e.stopPropagation()
                deleteNode()
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-caption text-secondary hover:bg-danger-soft hover:text-danger transition-colors"
            >
              <Trash2 className="w-3 h-3" strokeWidth={1.75} />
              <span>删除</span>
            </button>
          )}
        </div>
      </div>

      {/* Real Syntax-Highlighted Editable Code Body */}
      <pre className="mv-rich-code-pre m-0 px-4 py-3 overflow-x-auto">
        <NodeViewContent className="mv-rich-code-content font-mono" />
      </pre>

      {/* Subtle Exit Footer */}
      {isEditable && (
        <div
          contentEditable={false}
          onMouseDown={handleExitBelow}
          className="mv-rich-code-footer px-3 py-1 border-t border-separator flex justify-end cursor-pointer select-none"
        >
          <span className="mv-rich-code-exit-hint text-caption text-tertiary">
            点击此处或按 ⌘↵ 跳出代码块
          </span>
        </div>
      )}
    </NodeViewWrapper>
  )
}

export const CodeBlockCardExtension = CodeBlockLowlight.extend({
  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      Tab: () => {
        if (!this.editor.isActive('codeBlock')) return false
        return this.editor.commands.insertContent('  ')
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
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockCardView)
  }
}).configure({
  lowlight,
  defaultLanguage: 'ts',
  exitOnTripleEnter: true,
  exitOnArrowDown: true
})

// ==================== 2. Interactive Callout Card ====================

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

const CalloutView: React.FC<NodeViewProps> = ({ node, updateAttributes, deleteNode, editor }) => {
  const kind = (CALLOUT_CONFIG[node.attrs.kind as CalloutKind]
    ? node.attrs.kind
    : 'note') as CalloutKind
  const meta = CALLOUT_CONFIG[kind]
  const isEditable = editor.isEditable

  return (
    <NodeViewWrapper className={`mv-rich-callout mv-rich-callout-${kind} group my-4 rounded-lg px-4 py-3`}>
      <div
        contentEditable={false}
        className="flex items-center justify-between gap-2 mb-1.5 select-none"
      >
        <div className="mv-rich-callout-title inline-flex items-center gap-1.5 text-footnote font-semibold">
          {meta.icon}
          <select
            aria-label="切换提示类型"
            disabled={!isEditable}
            value={kind}
            onMouseDown={(e) => e.stopPropagation()}
            onChange={(e) => updateAttributes({ kind: e.target.value })}
            className="bg-transparent font-semibold cursor-pointer focus:outline-none"
          >
            {(Object.keys(CALLOUT_CONFIG) as CalloutKind[]).map((k) => (
              <option key={k} value={k}>
                {CALLOUT_CONFIG[k].label}
              </option>
            ))}
          </select>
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
            className="opacity-0 group-hover:opacity-100 px-1.5 py-0.5 rounded-sm text-caption text-secondary hover:bg-danger-soft hover:text-danger transition-all"
          >
            删除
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
      className="mv-rich-math-card group my-4 rounded-lg border border-separator bg-list overflow-hidden select-none"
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
              className="px-2 py-0.5 rounded-sm bg-window border border-separator text-caption text-secondary hover:text-primary"
            >
              编辑公式
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                deleteNode()
              }}
              className="px-2 py-0.5 rounded-sm bg-window border border-separator text-caption text-secondary hover:text-danger"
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
        className="mv-rich-mermaid-card my-4 rounded-lg border border-separator bg-list overflow-hidden select-none"
      >
        <div className="flex items-center justify-between px-3 py-1.5 border-b border-separator bg-subtle/50">
          <span className="text-caption font-medium text-secondary">Mermaid 流程图</span>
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
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-caption transition-colors ${
                  editing
                    ? 'bg-accent text-on-accent font-medium'
                    : 'text-secondary hover:bg-subtle hover:text-primary'
                }`}
              >
                <Pencil className="w-3 h-3" strokeWidth={1.75} />
                <span>{editing ? '完成预览' : '编辑图表'}</span>
              </button>
              <button
                type="button"
                onClick={() => deleteNode()}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-caption text-secondary hover:bg-danger-soft hover:text-danger transition-colors"
              >
                <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                <span>删除</span>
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
    <NodeViewWrapper className="mv-rich-details my-4 rounded-lg border border-separator bg-list/60 overflow-hidden">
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
          selected ? 'ring-2 ring-accent rounded-lg' : ''
        }`}
      >
        <img
          src={resolvedSrc}
          alt={alt}
          onClick={(e) => {
            e.preventDefault()
            onOpenImageLightbox(resolvedSrc)
          }}
          className="max-w-full max-h-[480px] rounded-lg border border-separator object-contain cursor-zoom-in block"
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
    CodeBlockCardExtension,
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

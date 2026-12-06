import React, { useEffect, useMemo, useRef, useState } from 'react'
import { EditorState, Compartment } from '@codemirror/state'
import { EditorView, keymap, placeholder as cmPlaceholder, drawSelection } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab, undo, redo } from '@codemirror/commands'
import { search, searchKeymap, openSearchPanel } from '@codemirror/search'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { GFM } from '@lezer/markdown'
import { syntaxHighlighting, HighlightStyle } from '@codemirror/language'
import { tags as lezerTags } from '@lezer/highlight'
import {
  Bold,
  Italic,
  Strikethrough,
  Underline,
  Heading1,
  Heading2,
  Heading3,
  Code,
  FileCode,
  Quote,
  List,
  ListOrdered,
  CheckSquare,
  Table as TableIcon,
  Link as LinkIcon,
  Image as ImageIcon,
  Columns2,
  Eye,
  PencilLine,
  ListTree,
  Plus,
  X,
  Folder as FolderIcon,
  AlertTriangle,
  Check,
  Trash2,
  RotateCcw,
  Maximize2,
  Minimize2,
  Search,
  Copy,
  Sparkles,
  Highlighter,
  Sigma,
  GitFork,
  MessageSquareQuote,
  Calendar,
  FileSymlink,
  Type,
  Star,
  Pin,
  Clock,
  BookOpen,
  History,
  Undo2,
  Redo2,
  ChevronsUpDown,
  ChevronDown,
  HelpCircle
} from 'lucide-react'
import type { Folder, Note, NoteSummary } from '@shared/types'
import {
  renderMarkdownWithToc,
  renderMermaidBlocksInContainer,
  toggleTaskCheckboxInMarkdown
} from '../utils/markdown'
import { formatRelativeTime } from '../utils/format'
import { TableBuilderModal } from './TableBuilderModal'

export type EditorViewMode = 'split' | 'edit' | 'preview'
export type EditorFontStyle = 'sans' | 'serif' | 'mono'

interface MarkdownEditorProps {
  note: Note | null
  folders: Folder[]
  backlinks: NoteSummary[]
  isDark: boolean
  zenMode: boolean
  onToggleZenMode: () => void
  onChangeTitle: (title: string) => void
  onChangeContent: (contentMd: string) => void
  onChangeFolder: (folderId: string | null) => void
  onTogglePin: (note: Note) => void
  onToggleFavorite: (note: Note) => void
  onDuplicateNote: (noteId: string) => Promise<void>
  onAddTag: (noteId: string, tagName: string) => Promise<void>
  onRemoveTag: (noteId: string, tagId: string) => Promise<void>
  onResolveConflict: (noteId: string, action: 'keep_as_normal' | 'delete') => Promise<void>
  onRestoreNote: (noteId: string) => Promise<void>
  onOpenWikiLink: (title: string) => Promise<void>
  onOpenHistory: () => void
  onOpenTemplates: () => void
  onOpenHelp: () => void
  onSelectNote: (noteId: string) => void
  onToast: (msg: string) => void
}

interface SlashCommandItem {
  id: string
  label: string
  keywords: string
  desc: string
  icon: React.FC<{ className?: string }>
  action: (view: EditorView, from: number, to: number) => void
}

const lightHighlightStyle = HighlightStyle.define([
  { tag: lezerTags.heading, color: '#1e293b', fontWeight: '700' },
  { tag: lezerTags.strong, color: '#0f172a', fontWeight: '700' },
  { tag: lezerTags.emphasis, color: '#334155', fontStyle: 'italic' },
  { tag: lezerTags.strikethrough, textDecoration: 'line-through', color: '#94a3b8' },
  { tag: lezerTags.link, color: '#4f46e5' },
  { tag: lezerTags.url, color: '#6366f1' },
  { tag: lezerTags.monospace, color: '#be185d', backgroundColor: 'rgba(241,245,249,0.85)' },
  { tag: lezerTags.quote, color: '#64748b', fontStyle: 'italic' },
  { tag: lezerTags.processingInstruction, color: '#94a3b8' },
  { tag: lezerTags.meta, color: '#94a3b8' }
])

const darkHighlightStyle = HighlightStyle.define([
  { tag: lezerTags.heading, color: '#93c5fd', fontWeight: '700' },
  { tag: lezerTags.strong, color: '#f8fafc', fontWeight: '700' },
  { tag: lezerTags.emphasis, color: '#cbd5e1', fontStyle: 'italic' },
  { tag: lezerTags.strikethrough, textDecoration: 'line-through', color: '#64748b' },
  { tag: lezerTags.link, color: '#818cf8' },
  { tag: lezerTags.url, color: '#38bdf8' },
  { tag: lezerTags.monospace, color: '#f472b6' },
  { tag: lezerTags.quote, color: '#94a3b8', fontStyle: 'italic' },
  { tag: lezerTags.processingInstruction, color: '#475569' },
  { tag: lezerTags.meta, color: '#475569' }
])

function readFileAsBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const str = String(reader.result || '')
      const comma = str.indexOf(',')
      resolve(comma >= 0 ? str.slice(comma + 1) : str)
    }
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

function wrapSelection(view: EditorView, before: string, after = '', placeholderText = ''): boolean {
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

export const MarkdownEditor: React.FC<MarkdownEditorProps> = ({
  note,
  folders,
  backlinks,
  isDark,
  zenMode,
  onToggleZenMode,
  onChangeTitle,
  onChangeContent,
  onChangeFolder,
  onTogglePin,
  onToggleFavorite,
  onDuplicateNote,
  onAddTag,
  onRemoveTag,
  onResolveConflict,
  onRestoreNote,
  onOpenWikiLink,
  onOpenHistory,
  onOpenTemplates,
  onOpenHelp,
  onSelectNote,
  onToast
}) => {
  const [viewMode, setViewMode] = useState<EditorViewMode>('split')
  const [showOutline, setShowOutline] = useState(false)
  const [addingTag, setAddingTag] = useState(false)
  const [tagInput, setTagInput] = useState('')
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const [tableModalOpen, setTableModalOpen] = useState(false)
  const [insertMenuOpen, setInsertMenuOpen] = useState(false)
  const [typoMenuOpen, setTypoMenuOpen] = useState(false)
  const [fontStyle, setFontStyle] = useState<EditorFontStyle>(
    () => (localStorage.getItem('mv:fontStyle') as EditorFontStyle) || 'sans'
  )
  const [fontSize, setFontSize] = useState<number>(
    () => Number(localStorage.getItem('mv:fontSize')) || 15
  )

  // Slash command floating menu state
  const [slashMenu, setSlashMenu] = useState<{
    from: number
    query: string
    x: number
    y: number
    activeIdx: number
  } | null>(null)
  const slashMenuRef = useRef(slashMenu)
  slashMenuRef.current = slashMenu

  const cmContainerRef = useRef<HTMLDivElement | null>(null)
  const cmViewRef = useRef<EditorView | null>(null)
  const themeCompRef = useRef(new Compartment())
  const previewRef = useRef<HTMLDivElement | null>(null)
  const onChangeContentRef = useRef(onChangeContent)
  const onToastRef = useRef(onToast)
  const scrollLockRef = useRef(false)

  onChangeContentRef.current = onChangeContent
  onToastRef.current = onToast

  const {
    html: previewHtml,
    headings,
    hasMermaid
  } = useMemo(() => renderMarkdownWithToc(note?.contentMd || ''), [note?.contentMd])

  // Render Mermaid diagrams dynamically ONLY when note actually uses ```mermaid
  useEffect(() => {
    if (!hasMermaid || viewMode === 'edit' || !previewRef.current) return
    const timer = setTimeout(() => {
      if (previewRef.current) {
        void renderMermaidBlocksInContainer(previewRef.current, isDark)
      }
    }, 80)
    return () => clearTimeout(timer)
  }, [previewHtml, hasMermaid, isDark, viewMode])

  // Close popovers on global window click
  useEffect(() => {
    const close = () => {
      setTypoMenuOpen(false)
      setInsertMenuOpen(false)
    }
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [])

  // Close Lightbox on Escape
  useEffect(() => {
    if (!lightboxSrc) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxSrc(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightboxSrc])

  // Persist typography preferences
  useEffect(() => {
    localStorage.setItem('mv:fontStyle', fontStyle)
    localStorage.setItem('mv:fontSize', String(fontSize))
  }, [fontStyle, fontSize])

  const insertSnippet = (before: string, after = '', placeholderText = '') => {
    const view = cmViewRef.current
    if (!view) return
    wrapSelection(view, before, after, placeholderText)
  }

  const insertLinePrefix = (prefix: string) => {
    const view = cmViewRef.current
    if (!view) return
    const { from } = view.state.selection.main
    const line = view.state.doc.lineAt(from)
    view.dispatch({
      changes: { from: line.from, to: line.from, insert: prefix }
    })
    view.focus()
  }

  const handleInsertImageFiles = async (files: File[]) => {
    const view = cmViewRef.current
    if (!view) return
    const imageFiles = files.filter((f) => f.type.startsWith('image/'))
    if (imageFiles.length === 0) return

    const inserts: string[] = []
    for (const file of imageFiles) {
      try {
        const b64 = await readFileAsBase64(file)
        const name = file.name || `paste-${Date.now()}.png`
        const att = await window.api.saveAttachmentBuffer(b64, name, file.type)
        inserts.push(`![${name}](${att.relPath})`)
      } catch (err) {
        onToastRef.current(`保存图片失败: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    if (inserts.length > 0) {
      const { from, to } = view.state.selection.main
      const text = inserts.join('\n')
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length }
      })
      onToastRef.current(`已保存 ${inserts.length} 张图片至本地 assets/ 目录`)
    }
  }

  const handlePickImageButton = async (replaceFrom?: number, replaceTo?: number) => {
    const atts = await window.api.pickAndSaveImages()
    if (!atts || atts.length === 0) return
    const mdLines = atts.map((a) => `![${a.originalName}](${a.relPath})`).join('\n')
    const view = cmViewRef.current
    if (view) {
      const from = replaceFrom ?? view.state.selection.main.from
      const to = replaceTo ?? view.state.selection.main.to
      view.dispatch({ changes: { from, to, insert: mdLines } })
      view.focus()
    } else if (note) {
      onChangeContent(`${note.contentMd}\n${mdLines}`)
    }
  }

  const slashCommands: SlashCommandItem[] = useMemo(
    () => [
      {
        id: 'h1',
        label: '一级标题',
        keywords: 'h1 heading 标题',
        desc: '大号章节标题',
        icon: Heading1,
        action: (v, f, t) =>
          v.dispatch({ changes: { from: f, to: t, insert: '# ' }, selection: { anchor: f + 2 } })
      },
      {
        id: 'h2',
        label: '二级标题',
        keywords: 'h2 heading 标题',
        desc: '中号小节标题',
        icon: Heading2,
        action: (v, f, t) =>
          v.dispatch({ changes: { from: f, to: t, insert: '## ' }, selection: { anchor: f + 3 } })
      },
      {
        id: 'h3',
        label: '三级标题',
        keywords: 'h3 heading 标题',
        desc: '小号子标题',
        icon: Heading3,
        action: (v, f, t) =>
          v.dispatch({ changes: { from: f, to: t, insert: '### ' }, selection: { anchor: f + 4 } })
      },
      {
        id: 'todo',
        label: '任务清单',
        keywords: 'todo task checkbox 待办 清单',
        desc: '可直接在预览区勾选',
        icon: CheckSquare,
        action: (v, f, t) =>
          v.dispatch({
            changes: { from: f, to: t, insert: '- [ ] ' },
            selection: { anchor: f + 6 }
          })
      },
      {
        id: 'table',
        label: '表格',
        keywords: 'table grid 表格',
        desc: '标准 GFM 三列表格',
        icon: TableIcon,
        action: (v, f, t) => {
          const tpl = '| 列 1 | 列 2 | 列 3 |\n| :--- | :--- | :--- |\n| 内容 | 内容 | 内容 |\n'
          v.dispatch({ changes: { from: f, to: t, insert: tpl }, selection: { anchor: f + 2 } })
        }
      },
      {
        id: 'code',
        label: '代码块',
        keywords: 'code fence 代码',
        desc: '支持语法高亮与一键复制',
        icon: FileCode,
        action: (v, f, t) => {
          const tpl = '```ts\n\n```'
          v.dispatch({ changes: { from: f, to: t, insert: tpl }, selection: { anchor: f + 6 } })
        }
      },
      {
        id: 'callout',
        label: 'Callout 提示框',
        keywords: 'callout tip note warning 提示 警示',
        desc: 'GitHub 风格彩色提示卡片',
        icon: MessageSquareQuote,
        action: (v, f, t) => {
          const tpl = '> [!TIP]\n> 在这里输入重点提示内容'
          v.dispatch({
            changes: { from: f, to: t, insert: tpl },
            selection: { anchor: f + 11, head: f + tpl.length }
          })
        }
      },
      {
        id: 'math',
        label: '数学公式 (LaTeX)',
        keywords: 'math latex katex formula 公式',
        desc: '离线 KaTeX 渲染块级公式',
        icon: Sigma,
        action: (v, f, t) => {
          const tpl = '$$\nE = mc^2\n$$'
          v.dispatch({
            changes: { from: f, to: t, insert: tpl },
            selection: { anchor: f + 3, head: f + 11 }
          })
        }
      },
      {
        id: 'mermaid',
        label: 'Mermaid 流程图',
        keywords: 'mermaid diagram chart flowchart 流程图 图表',
        desc: '流程图 / 时序图 / 类图',
        icon: GitFork,
        action: (v, f, t) => {
          const tpl = '```mermaid\nflowchart LR\n    A["开始"] --> B["处理"] --> C["完成"]\n```'
          v.dispatch({ changes: { from: f, to: t, insert: tpl }, selection: { anchor: f + tpl.length } })
        }
      },
      {
        id: 'highlight',
        label: '高亮荧光笔',
        keywords: 'highlight mark 高亮 标记',
        desc: '==重点内容== 荧光高亮',
        icon: Highlighter,
        action: (v, f, t) => {
          const tpl = '==重点内容=='
          v.dispatch({
            changes: { from: f, to: t, insert: tpl },
            selection: { anchor: f + 2, head: f + 6 }
          })
        }
      },
      {
        id: 'wikilink',
        label: '双链笔记',
        keywords: 'wikilink link 双链 引用',
        desc: '[[笔记标题]] 关联内部笔记',
        icon: FileSymlink,
        action: (v, f, t) => {
          const tpl = '[[笔记标题]]'
          v.dispatch({
            changes: { from: f, to: t, insert: tpl },
            selection: { anchor: f + 2, head: f + 6 }
          })
        }
      },
      {
        id: 'image',
        label: '插入本地图片',
        keywords: 'image picture img 图片',
        desc: '自动去重保存到 assets/',
        icon: ImageIcon,
        action: (_v, f, t) => {
          void handlePickImageButton(f, t)
        }
      },
      {
        id: 'date',
        label: '当前日期时间',
        keywords: 'date time today now 日期 时间',
        desc: '插入格式化时间戳',
        icon: Calendar,
        action: (v, f, t) => {
          const d = new Date()
          const pad = (n: number) => String(n).padStart(2, '0')
          const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
          v.dispatch({
            changes: { from: f, to: t, insert: stamp },
            selection: { anchor: f + stamp.length }
          })
        }
      }
    ],
    []
  )

  const filteredSlashCommands = useMemo(() => {
    if (!slashMenu) return []
    const q = slashMenu.query.trim().toLowerCase()
    if (!q) return slashCommands
    return slashCommands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.keywords.toLowerCase().includes(q) ||
        c.desc.toLowerCase().includes(q)
    )
  }, [slashMenu, slashCommands])

  const executeSlashCommand = (cmd: SlashCommandItem) => {
    const view = cmViewRef.current
    const menu = slashMenuRef.current
    if (!view || !menu) return
    const to = view.state.selection.main.head
    cmd.action(view, menu.from, to)
    setSlashMenu(null)
    view.focus()
  }

  // Synchronized scroll: Editor line -> Preview element with matching data-source-line
  const syncPreviewToEditorScroll = (view: EditorView) => {
    const previewEl = previewRef.current
    if (!previewEl || scrollLockRef.current) return

    const scroller = view.scrollDOM
    const maxEditorScroll = scroller.scrollHeight - scroller.clientHeight
    if (maxEditorScroll <= 0) return

    // Near bottom -> align bottom cleanly
    if (scroller.scrollTop >= maxEditorScroll - 16) {
      previewEl.scrollTop = previewEl.scrollHeight - previewEl.clientHeight
      return
    }

    const topBlock = view.lineBlockAtHeight(scroller.scrollTop)
    const topLine = view.state.doc.lineAt(topBlock.from).number - 1

    const nodes = Array.from(previewEl.querySelectorAll<HTMLElement>('[data-source-line]'))
    if (nodes.length === 0) {
      const ratio = scroller.scrollTop / maxEditorScroll
      previewEl.scrollTop = ratio * (previewEl.scrollHeight - previewEl.clientHeight)
      return
    }

    let prevNode: HTMLElement | null = null
    let prevLine = 0
    let nextNode: HTMLElement | null = null
    let nextLine = 0

    for (const el of nodes) {
      const l = parseInt(el.getAttribute('data-source-line') || '0', 10)
      if (l <= topLine) {
        prevNode = el
        prevLine = l
      } else {
        nextNode = el
        nextLine = l
        break
      }
    }

    if (prevNode && nextNode && nextLine > prevLine) {
      const fraction = (topLine - prevLine) / (nextLine - prevLine)
      const targetTop =
        prevNode.offsetTop + fraction * (nextNode.offsetTop - prevNode.offsetTop) - 24
      previewEl.scrollTop = Math.max(0, targetTop)
    } else if (prevNode) {
      previewEl.scrollTop = Math.max(0, prevNode.offsetTop - 24)
    } else {
      previewEl.scrollTop = 0
    }
  }

  // Mount CodeMirror 6 instance (lightweight — no 110 legacy parser chunks!)
  useEffect(() => {
    if (!note || viewMode === 'preview' || !cmContainerRef.current) {
      if (cmViewRef.current) {
        cmViewRef.current.destroy()
        cmViewRef.current = null
      }
      setSlashMenu(null)
      return
    }

    const themeExt = isDark
      ? [
          EditorView.theme(
            {
              '&': { color: '#e2e8f0' },
              '.cm-cursor': { borderLeftColor: '#818cf8', borderLeftWidth: '2px' },
              '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
                backgroundColor: 'rgba(99, 102, 241, 0.32)'
              }
            },
            { dark: true }
          ),
          syntaxHighlighting(darkHighlightStyle)
        ]
      : [
          EditorView.theme({
            '&': { color: '#1e293b' },
            '.cm-cursor': { borderLeftColor: '#4f46e5', borderLeftWidth: '2px' },
            '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
              backgroundColor: 'rgba(99, 102, 241, 0.16)'
            }
          }),
          syntaxHighlighting(lightHighlightStyle)
        ]

    const markdownShortcuts = keymap.of([
      { key: 'Mod-b', run: (v) => wrapSelection(v, '**', '**', '加粗文本') },
      { key: 'Mod-i', run: (v) => wrapSelection(v, '*', '*', '斜体文本') },
      { key: 'Mod-e', run: (v) => wrapSelection(v, '`', '`', 'code') },
      { key: 'Mod-Shift-h', run: (v) => wrapSelection(v, '==', '==', '重点内容') },
      { key: 'Mod-Shift-x', run: (v) => wrapSelection(v, '~~', '~~', '删除线') },
      {
        key: 'Mod-l',
        run: (v) => {
          const line = v.state.doc.lineAt(v.state.selection.main.from)
          v.dispatch({ changes: { from: line.from, to: line.from, insert: '- [ ] ' } })
          return true
        }
      }
    ])

    const state = EditorState.create({
      doc: note.contentMd,
      extensions: [
        history(),
        drawSelection(),
        search({ top: true }),
        EditorView.lineWrapping,
        markdownShortcuts,
        keymap.of([...searchKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        markdown({ base: markdownLanguage, extensions: [GFM] }),
        cmPlaceholder(
          '开始写作... 输入 / 呼出斜杠命令菜单 · 点「表格」可视化生成表格 · Cmd/Ctrl+V 粘贴截图'
        ),
        themeCompRef.current.of(themeExt),
        EditorView.editable.of(!note.isDeleted),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeContentRef.current(update.state.doc.toString())
          }
          // Detect slash command trigger (/ at start of line or after space)
          if (update.docChanged || update.selectionSet) {
            const sel = update.state.selection.main
            if (!sel.empty) {
              setSlashMenu(null)
              return
            }
            const line = update.state.doc.lineAt(sel.head)
            const beforeCursor = line.text.slice(0, sel.head - line.from)
            const match = /(?:^|\s)(\/[^\s/]{0,20})$/.exec(beforeCursor)
            if (match) {
              const slashStr = match[1]
              const slashStart = sel.head - slashStr.length
              const coords = update.view.coordsAtPos(sel.head)
              if (coords) {
                const clampedX = Math.min(coords.left, window.innerWidth - 280)
                const clampedY =
                  coords.bottom + 280 > window.innerHeight ? coords.top - 270 : coords.bottom + 6
                setSlashMenu((prev) => ({
                  from: slashStart,
                  query: slashStr.slice(1),
                  x: Math.max(12, clampedX),
                  y: Math.max(48, clampedY),
                  activeIdx: prev && prev.from === slashStart ? prev.activeIdx : 0
                }))
              }
            } else {
              setSlashMenu(null)
            }
          }
        }),
        EditorView.domEventHandlers({
          keydown: (event, view) => {
            const menu = slashMenuRef.current
            if (!menu) return false
            const q = menu.query.trim().toLowerCase()
            const list = q
              ? slashCommands.filter(
                  (c) =>
                    c.label.toLowerCase().includes(q) ||
                    c.keywords.toLowerCase().includes(q) ||
                    c.desc.toLowerCase().includes(q)
                )
              : slashCommands
            if (list.length === 0) {
              if (event.key === 'Escape') setSlashMenu(null)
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
            const items = event.clipboardData?.items
            if (!items) return false
            const imgFiles: File[] = []
            for (const item of Array.from(items)) {
              if (item.kind === 'file' && item.type.startsWith('image/')) {
                const file = item.getAsFile()
                if (file) imgFiles.push(file)
              }
            }
            if (imgFiles.length > 0) {
              event.preventDefault()
              void handleInsertImageFiles(imgFiles)
              return true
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

    const view = new EditorView({
      state,
      parent: cmContainerRef.current
    })
    cmViewRef.current = view

    const onScroll = () => syncPreviewToEditorScroll(view)
    view.scrollDOM.addEventListener('scroll', onScroll, { passive: true })

    return () => {
      view.scrollDOM.removeEventListener('scroll', onScroll)
      view.destroy()
      cmViewRef.current = null
    }
  }, [note?.id, note?.isDeleted, viewMode, isDark])

  // Sync external content changes into CodeMirror cleanly
  useEffect(() => {
    const view = cmViewRef.current
    if (!view || !note) return
    const currentDoc = view.state.doc.toString()
    if (currentDoc !== note.contentMd) {
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: note.contentMd }
      })
    }
  }, [note?.contentMd])

  const handlePreviewClick = async (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement

    // 1. Interactive task list checkbox
    if (
      target.tagName === 'INPUT' &&
      target.getAttribute('type') === 'checkbox' &&
      note &&
      !note.isDeleted
    ) {
      const idxAttr = target.getAttribute('data-task-index')
      if (idxAttr !== null) {
        const idx = parseInt(idxAttr, 10)
        if (!Number.isNaN(idx)) {
          const updated = toggleTaskCheckboxInMarkdown(note.contentMd, idx)
          onChangeContent(updated)
        }
      }
      return
    }

    // 2. Code block one-click copy button
    const copyBtn = target.closest<HTMLButtonElement>('.code-copy-btn')
    if (copyBtn) {
      const encoded = copyBtn.getAttribute('data-copy-code')
      if (encoded) {
        await navigator.clipboard.writeText(decodeURIComponent(encoded))
        const prev = copyBtn.textContent
        copyBtn.textContent = '已复制 ✓'
        copyBtn.classList.add('copied')
        setTimeout(() => {
          copyBtn.textContent = prev || '复制'
          copyBtn.classList.remove('copied')
        }, 1600)
      }
      return
    }

    // 3. WikiLink [[Note Title]] navigation
    const wikiEl = target.closest<HTMLAnchorElement>('.md-wikilink')
    if (wikiEl) {
      e.preventDefault()
      const title = wikiEl.getAttribute('data-wikilink')
      if (title) {
        await onOpenWikiLink(title)
      }
      return
    }

    // 4. Image click -> Lightbox zoom preview
    if (target.tagName === 'IMG' && target.classList.contains('md-zoomable-img')) {
      const src = target.getAttribute('src')
      if (src) setLightboxSrc(src)
    }
  }

  const handleCopyRichText = async () => {
    if (!note) return
    await window.api.writeRichClipboard(previewHtml, note.contentMd)
    onToast('已复制为富文本格式（可直接粘贴到飞书、微信、邮件等）')
  }

  const handleSubmitTag = async () => {
    if (!note) return
    const trimmed = tagInput.trim()
    if (trimmed) {
      await onAddTag(note.id, trimmed)
    }
    setTagInput('')
    setAddingTag(false)
  }

  const editorFontClass =
    fontStyle === 'serif'
      ? 'editor-font-serif'
      : fontStyle === 'mono'
        ? 'editor-font-mono'
        : 'editor-font-sans'

  const readingMinutes = note ? Math.max(1, Math.ceil((note.wordCount || 1) / 350)) : 1

  if (!note) {
    return (
      <main className="flex-1 h-full flex flex-col items-center justify-center bg-[#fcfcfd] dark:bg-[#0d1117] text-slate-400 select-none">
        <div className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-slate-800/60 flex items-center justify-center mb-4">
          <Sparkles className="w-7 h-7 text-indigo-400/70" />
        </div>
        <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
          选择一篇笔记开始阅读或创作
        </p>
        <p className="mt-1.5 text-xs text-slate-400">
          拖入 .docx / .doc / .md 即可导入 · 按 Cmd/Ctrl + N 新建笔记
        </p>
      </main>
    )
  }

  return (
    <main className="flex-1 min-w-0 h-full flex flex-col bg-white dark:bg-[#0d1117] relative">
      {/* Deleted / Trash Banner */}
      {note.isDeleted && (
        <div className="px-6 py-2 bg-rose-50/90 dark:bg-rose-950/50 border-b border-rose-200/80 dark:border-rose-900 flex items-center justify-between text-xs text-rose-700 dark:text-rose-300">
          <span>该笔记位于回收站中（只读状态）</span>
          <button
            onClick={() => void onRestoreNote(note.id)}
            className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-medium flex items-center gap-1.5 shadow-sm"
          >
            <RotateCcw className="w-3 h-3" />
            恢复此笔记
          </button>
        </div>
      )}

      {/* Conflict Copy Banner */}
      {note.isConflictCopy && !note.isDeleted && (
        <div className="px-6 py-2.5 bg-amber-50/90 dark:bg-amber-950/50 border-b border-amber-200/80 dark:border-amber-900 flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
            <span>
              多设备并发修改同一篇笔记时，SQLite 行级合并引擎为您自动保留了此<strong>冲突副本</strong>，原笔记已保留最新版本。
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => void onResolveConflict(note.id, 'keep_as_normal')}
              className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/50 font-medium flex items-center gap-1"
            >
              <Check className="w-3 h-3" />
              转为普通笔记
            </button>
            <button
              onClick={() => void onResolveConflict(note.id, 'delete')}
              className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" />
              删除副本
            </button>
          </div>
        </div>
      )}

      {/* Editorial Note Header */}
      <div
        className={`pt-5 pb-3 border-b border-slate-100 dark:border-slate-800/70 transition-all ${
          zenMode ? 'max-w-3xl w-full mx-auto px-6' : 'px-7'
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <input
            type="text"
            disabled={note.isDeleted}
            value={note.title}
            onChange={(e) => onChangeTitle(e.target.value)}
            placeholder="输入笔记标题..."
            className="flex-1 min-w-0 text-[22px] font-bold tracking-tight bg-transparent text-slate-900 dark:text-slate-50 placeholder:text-slate-300 dark:placeholder:text-slate-700 focus:outline-none select-text"
          />

          {/* Quick Note Meta Actions */}
          {!note.isDeleted && (
            <div className="flex items-center gap-1 shrink-0 pt-1">
              <button
                title={note.isPinned ? '取消置顶' : '置顶笔记'}
                onClick={() => onTogglePin(note)}
                className={`p-1.5 rounded-lg transition-colors ${
                  note.isPinned
                    ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
                    : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                <Pin className={`w-3.5 h-3.5 ${note.isPinned ? 'fill-current' : ''}`} />
              </button>
              <button
                title={note.isFavorite ? '取消收藏' : '加入收藏夹'}
                onClick={() => onToggleFavorite(note)}
                className={`p-1.5 rounded-lg transition-colors ${
                  note.isFavorite
                    ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-500'
                    : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${note.isFavorite ? 'fill-current' : ''}`} />
              </button>
              <button
                title="查看与恢复此笔记的历史版本快照"
                onClick={onOpenHistory}
                className="px-2 py-1 rounded-lg text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors flex items-center gap-1"
              >
                <History className="w-3.5 h-3.5" />
                历史
              </button>
              <button
                title="复制为富文本（可直接粘贴至飞书/微信/邮件）"
                onClick={() => void handleCopyRichText()}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                title="创建此笔记副本"
                onClick={() => void onDuplicateNote(note.id)}
                className="px-2 py-1 rounded-lg text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
              >
                副本
              </button>
            </div>
          )}
        </div>

        <div className="mt-2.5 flex items-center flex-wrap gap-2 text-xs">
          {/* Folder Pill */}
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100/90 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300">
            <FolderIcon className="w-3 h-3 text-slate-400" />
            <select
              disabled={note.isDeleted}
              value={note.folderId || ''}
              onChange={(e) => onChangeFolder(e.target.value || null)}
              className="bg-transparent focus:outline-none text-[11.5px] font-medium cursor-pointer"
            >
              <option value="">根目录</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>

          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 px-1">
            <Clock className="w-3 h-3" />
            {formatRelativeTime(note.updatedAt)}
          </span>

          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 px-1">
            <BookOpen className="w-3 h-3" />约 {readingMinutes} 分钟阅读
          </span>

          <span className="text-slate-200 dark:text-slate-700">|</span>

          {/* Tags */}
          {note.tags.map((tag) => (
            <span
              key={tag.id}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-50/90 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 text-[11.5px] font-medium border border-indigo-100/80 dark:border-indigo-900/50"
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: tag.color || '#6366f1' }}
              />
              <span>{tag.name}</span>
              {!note.isDeleted && (
                <button
                  onClick={() => void onRemoveTag(note.id, tag.id)}
                  className="hover:text-rose-500 ml-0.5"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </span>
          ))}

          {!note.isDeleted &&
            (addingTag ? (
              <input
                autoFocus
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onBlur={() => void handleSubmitTag()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSubmitTag()
                  if (e.key === 'Escape') {
                    setAddingTag(false)
                    setTagInput('')
                  }
                }}
                placeholder="标签回车..."
                className="w-24 px-2.5 py-0.5 text-[11.5px] rounded-full border border-indigo-500 bg-white dark:bg-slate-900 focus:outline-none select-text"
              />
            ) : (
              <button
                onClick={() => setAddingTag(true)}
                className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11.5px] text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <Plus className="w-3 h-3" />
                标签
              </button>
            ))}
        </div>
      </div>

      {/* Sleek Single-Row Studio Toolbar — explicit relative z-30 so popovers NEVER clip behind panes! */}
      <div className="relative z-30 h-10 shrink-0 px-3.5 border-b border-slate-200/70 dark:border-slate-800/80 flex items-center justify-between gap-2 bg-[#fafbfc] dark:bg-[#11151e]">
        <div className="flex items-center gap-0.5 min-w-0">
          {viewMode !== 'preview' && !note.isDeleted && (
            <>
              <ToolbarBtn
                title="撤销 (Cmd/Ctrl + Z)"
                onClick={() => {
                  if (cmViewRef.current) {
                    undo(cmViewRef.current)
                    cmViewRef.current.focus()
                  }
                }}
              >
                <Undo2 className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn
                title="重做 (Cmd/Ctrl + Shift + Z)"
                onClick={() => {
                  if (cmViewRef.current) {
                    redo(cmViewRef.current)
                    cmViewRef.current.focus()
                  }
                }}
              >
                <Redo2 className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <div className="w-px h-3.5 bg-slate-200 dark:bg-slate-700/80 mx-1 shrink-0" />
              <ToolbarBtn title="一级标题 (# )" onClick={() => insertLinePrefix('# ')}>
                <Heading1 className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn title="二级标题 (## )" onClick={() => insertLinePrefix('## ')}>
                <Heading2 className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn title="三级标题 (### )" onClick={() => insertLinePrefix('### ')}>
                <Heading3 className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <div className="w-px h-3.5 bg-slate-200 dark:bg-slate-700/80 mx-1 shrink-0" />
              <ToolbarBtn
                title="加粗 (Cmd/Ctrl + B)"
                onClick={() => insertSnippet('**', '**', '加粗文本')}
              >
                <Bold className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn
                title="斜体 (Cmd/Ctrl + I)"
                onClick={() => insertSnippet('*', '*', '斜体文本')}
              >
                <Italic className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn
                title="下划线 (<u>文本</u>)"
                onClick={() => insertSnippet('<u>', '</u>', '下划线文本')}
              >
                <Underline className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn
                title="高亮荧光 (Cmd/Ctrl + Shift + H)"
                onClick={() => insertSnippet('==', '==', '高亮重点')}
              >
                <Highlighter className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn
                title="删除线 (Cmd/Ctrl + Shift + X)"
                onClick={() => insertSnippet('~~', '~~', '删除线')}
              >
                <Strikethrough className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn
                title="行内代码 (Cmd/Ctrl + E)"
                onClick={() => insertSnippet('`', '`', 'code')}
              >
                <Code className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <div className="w-px h-3.5 bg-slate-200 dark:bg-slate-700/80 mx-1 shrink-0 hidden md:block" />
              <ToolbarBtn title="引用块 (> )" onClick={() => insertLinePrefix('> ')}>
                <Quote className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn title="无序列表 (- )" onClick={() => insertLinePrefix('- ')}>
                <List className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn title="有序列表 (1. )" onClick={() => insertLinePrefix('1. ')}>
                <ListOrdered className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <ToolbarBtn title="任务待办清单 (Cmd/Ctrl + L)" onClick={() => insertLinePrefix('- [ ] ')}>
                <CheckSquare className="w-3.5 h-3.5" />
              </ToolbarBtn>
              <div className="w-px h-3.5 bg-slate-200 dark:bg-slate-700/80 mx-1 shrink-0" />
              <ToolbarBtn
                title="可视化表格编辑器（像 Excel 一样填格生成表格）"
                label="表格"
                onClick={() => setTableModalOpen(true)}
              >
                <TableIcon className="w-3.5 h-3.5 text-indigo-500" />
              </ToolbarBtn>
              <ToolbarBtn
                title="插入本地图片（也支持 Cmd/Ctrl + V 直接粘贴截图）"
                label="图片"
                onClick={() => void handlePickImageButton()}
              >
                <ImageIcon className="w-3.5 h-3.5 text-emerald-500" />
              </ToolbarBtn>

              {/* Grouped "+ 插入" Popover so toolbar NEVER wraps or overflows! */}
              <div className="relative">
                <button
                  type="button"
                  title="插入高级块（代码块 / 提示框 / 数学公式 / Mermaid 流程图 / 折叠块 / 超链接）"
                  onClick={(e) => {
                    e.stopPropagation()
                    setInsertMenuOpen((v) => !v)
                    setTypoMenuOpen(false)
                  }}
                  className={`px-2 py-1 rounded-lg text-[11.5px] font-medium flex items-center gap-1 transition-colors ${
                    insertMenuOpen
                      ? 'bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5 text-violet-500" />
                  <span className="hidden lg:inline">插入</span>
                  <ChevronDown className="w-3 h-3 opacity-60" />
                </button>
                {insertMenuOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute left-0 top-full mt-2 w-60 max-h-[70vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#161b26] shadow-[0_16px_40px_-8px_rgba(15,23,42,0.22)] dark:shadow-[0_18px_44px_rgba(0,0,0,0.65)] ring-1 ring-slate-900/8 dark:ring-white/10 p-1.5 z-40 text-xs space-y-0.5"
                  >
                    <InsertMenuItem
                      icon={FileCode}
                      iconColor="text-sky-500"
                      label="代码块"
                      desc="语法高亮 + 一键复制"
                      onClick={() => {
                        setInsertMenuOpen(false)
                        insertSnippet('\n```ts\n', '\n```\n', '// code')
                      }}
                    />
                    <InsertMenuItem
                      icon={MessageSquareQuote}
                      iconColor="text-emerald-500"
                      label="彩色提示框 (Callout)"
                      desc="重点提示 / 警告卡片"
                      onClick={() => {
                        setInsertMenuOpen(false)
                        insertSnippet('\n> [!TIP]\n> ', '\n', '在这里输入重点提示内容')
                      }}
                    />
                    <InsertMenuItem
                      icon={Sigma}
                      iconColor="text-indigo-500"
                      label="LaTeX 数学公式"
                      desc="离线 KaTeX 高清公式"
                      onClick={() => {
                        setInsertMenuOpen(false)
                        insertSnippet('\n$$\n', '\n$$\n', 'E = mc^2')
                      }}
                    />
                    <InsertMenuItem
                      icon={GitFork}
                      iconColor="text-violet-500"
                      label="Mermaid 流程图"
                      desc="流程图 / 时序图 / 架构图"
                      onClick={() => {
                        setInsertMenuOpen(false)
                        insertSnippet(
                          '\n```mermaid\nflowchart LR\n    A["开始"] --> B["处理"] --> C["完成"]\n```\n'
                        )
                      }}
                    />
                    <InsertMenuItem
                      icon={ChevronsUpDown}
                      iconColor="text-amber-500"
                      label="折叠详情块"
                      desc="点击展开收纳长内容"
                      onClick={() => {
                        setInsertMenuOpen(false)
                        insertSnippet(
                          '\n<details>\n<summary>点击展开详情</summary>\n\n',
                          '\n\n</details>\n',
                          '在这里输入需要折叠的内容...'
                        )
                      }}
                    />
                    <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                    <InsertMenuItem
                      icon={LinkIcon}
                      iconColor="text-blue-500"
                      label="超链接"
                      desc="[文字](https://)"
                      onClick={() => {
                        setInsertMenuOpen(false)
                        insertSnippet('[', '](https://)', '链接文字')
                      }}
                    />
                    <InsertMenuItem
                      icon={FileSymlink}
                      iconColor="text-indigo-500"
                      label="双链笔记"
                      desc="[[关联笔记标题]]"
                      onClick={() => {
                        setInsertMenuOpen(false)
                        insertSnippet('[[', ']]', '笔记标题')
                      }}
                    />
                    <InsertMenuItem
                      icon={Calendar}
                      iconColor="text-slate-500"
                      label="当前日期时间"
                      desc="插入此刻时间戳"
                      onClick={() => {
                        setInsertMenuOpen(false)
                        const d = new Date()
                        const pad = (n: number) => String(n).padStart(2, '0')
                        insertSnippet(
                          `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
                        )
                      }}
                    />
                  </div>
                )}
              </div>

              <ToolbarBtn
                title="文内查找与替换 (Cmd/Ctrl + F)"
                onClick={() => {
                  if (cmViewRef.current) openSearchPanel(cmViewRef.current)
                }}
              >
                <Search className="w-3.5 h-3.5" />
              </ToolbarBtn>
            </>
          )}
        </div>

        {/* Right Controls: Typography + View Mode Segmented Pill + Outline + Zen Mode */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="relative">
            <button
              title="阅读与编辑排版设置（字体风格 / 字号）"
              onClick={(e) => {
                e.stopPropagation()
                setTypoMenuOpen((v) => !v)
                setInsertMenuOpen(false)
              }}
              className={`p-1.5 rounded-lg transition-colors ${
                typoMenuOpen
                  ? 'bg-indigo-100 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-300'
                  : 'text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              <Type className="w-3.5 h-3.5" />
            </button>
            {typoMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-full mt-2 w-60 p-4 rounded-2xl bg-white dark:bg-[#161b26] shadow-[0_16px_40px_-8px_rgba(15,23,42,0.22)] dark:shadow-[0_18px_44px_rgba(0,0,0,0.65)] ring-1 ring-slate-900/8 dark:ring-white/10 z-40 space-y-3.5 text-xs"
              >
                <div>
                  <div className="text-[11px] font-medium text-slate-400 mb-2">字体风格</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        ['sans', '无衬线'],
                        ['serif', '优雅衬线'],
                        ['mono', '等宽']
                      ] as Array<[EditorFontStyle, string]>
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        onClick={() => setFontStyle(id)}
                        className={`py-1.5 rounded-lg font-medium transition-all ${
                          fontStyle === id
                            ? 'bg-indigo-600 text-white shadow-sm'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1.5">
                    <span>正文大小</span>
                    <span className="font-mono font-medium text-slate-600 dark:text-slate-300">
                      {fontSize}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={13}
                    max={19}
                    value={fontSize}
                    onChange={(e) => setFontSize(Number(e.target.value))}
                    className="w-full accent-indigo-600"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="inline-flex rounded-lg bg-slate-200/75 dark:bg-slate-800/90 p-0.5 text-xs">
            <button
              title="纯源码编辑"
              onClick={() => setViewMode('edit')}
              className={`px-2 py-1 rounded-md flex items-center gap-1 transition-all ${
                viewMode === 'edit'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm font-medium'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <PencilLine className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">编辑</span>
            </button>
            <button
              title="分屏同步滚动预览"
              onClick={() => setViewMode('split')}
              className={`px-2 py-1 rounded-md flex items-center gap-1 transition-all ${
                viewMode === 'split'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm font-medium'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">分屏</span>
            </button>
            <button
              title="纯阅读模式"
              onClick={() => setViewMode('preview')}
              className={`px-2 py-1 rounded-md flex items-center gap-1 transition-all ${
                viewMode === 'preview'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm font-medium'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">阅读</span>
            </button>
          </div>

          <button
            title="文档大纲与反向链接"
            onClick={() => setShowOutline((v) => !v)}
            className={`relative p-1.5 rounded-lg transition-colors ${
              showOutline
                ? 'bg-indigo-100 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-300'
                : 'text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            <ListTree className="w-3.5 h-3.5" />
            {backlinks.length > 0 && !showOutline && (
              <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-indigo-500" />
            )}
          </button>

          <button
            title={zenMode ? '退出专注模式 (Cmd/Ctrl + \\)' : '专注模式 (Cmd/Ctrl + \\)'}
            onClick={onToggleZenMode}
            className={`p-1.5 rounded-lg transition-colors ${
              zenMode
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            {zenMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Main Editor + Preview + Outline/Backlinks Area — strictly z-10 below toolbar (z-30) */}
      <div
        className={`relative z-10 flex-1 min-h-0 flex overflow-hidden ${editorFontClass}`}
        style={{ ['--mv-font-size' as string]: `${fontSize}px` }}
      >
        {viewMode !== 'preview' && (
          <div
            ref={cmContainerRef}
            className={`h-full min-w-0 overflow-hidden select-text ${
              viewMode === 'split'
                ? 'flex-1 basis-1/2 border-r border-slate-200/70 dark:border-slate-800/80'
                : zenMode
                  ? 'flex-1 max-w-3xl mx-auto w-full'
                  : 'flex-1'
            }`}
          />
        )}

        {viewMode !== 'edit' && (
          <div
            ref={previewRef}
            onClick={(e) => void handlePreviewClick(e)}
            className={`h-full min-w-0 overflow-y-auto px-8 py-6 pb-32 scroll-smooth ${
              viewMode === 'split' ? 'flex-1 basis-1/2 bg-[#fafbfc] dark:bg-[#0b0e14]' : 'flex-1'
            }`}
          >
            {!note.contentMd.trim() ? (
              <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center max-w-sm mx-auto space-y-4 select-none">
                <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-500 flex items-center justify-center">
                  <Sparkles className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                    在左侧开始书写，右侧将实时优雅排版
                  </div>
                  <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                    输入 <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">/</code> 呼出快捷命令，或直接点击下方按钮快速开始
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    onClick={onOpenTemplates}
                    className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-indigo-400 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 shadow-sm transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-violet-500" />
                    从模板开始
                  </button>
                  <button
                    onClick={() => setTableModalOpen(true)}
                    className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-indigo-400 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 shadow-sm transition-colors"
                  >
                    <TableIcon className="w-3.5 h-3.5 text-indigo-500" />
                    可视化表格
                  </button>
                  <button
                    onClick={onOpenHelp}
                    className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-indigo-400 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 shadow-sm transition-colors"
                  >
                    <HelpCircle className="w-3.5 h-3.5 text-emerald-500" />
                    语法速查
                  </button>
                </div>
              </div>
            ) : (
              <article
                className="markdown-preview max-w-[740px] mx-auto"
                dangerouslySetInnerHTML={{ __html: previewHtml }}
              />
            )}
          </div>
        )}

        {showOutline && (
          <aside className="w-56 shrink-0 h-full overflow-y-auto border-l border-slate-200/70 dark:border-slate-800/80 bg-[#f8f9fb] dark:bg-[#11151e] p-4 space-y-6">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2.5">
                文档大纲
              </div>
              {headings.length === 0 ? (
                <div className="text-xs text-slate-400">暂无标题（输入 # 创建）</div>
              ) : (
                <div className="space-y-0.5">
                  {headings.map((h) => (
                    <button
                      key={h.id}
                      onClick={() => {
                        const el = previewRef.current?.querySelector(`#${h.id}`)
                        el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                        if (cmViewRef.current) {
                          const line = cmViewRef.current.state.doc.line(
                            Math.min(h.line + 1, cmViewRef.current.state.doc.lines)
                          )
                          cmViewRef.current.dispatch({
                            selection: { anchor: line.from },
                            effects: EditorView.scrollIntoView(line.from, { y: 'start' })
                          })
                        }
                      }}
                      style={{ paddingLeft: `${(h.level - 1) * 10 + 6}px` }}
                      className="w-full text-left text-xs py-1.5 pr-2 rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 truncate block transition-colors"
                    >
                      {h.text}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-slate-200/70 dark:border-slate-800 pt-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2.5 flex items-center justify-between">
                <span>反向链接</span>
                <span className="font-mono text-[10px]">{backlinks.length}</span>
              </div>
              {backlinks.length === 0 ? (
                <div className="text-xs text-slate-400 leading-relaxed">
                  其他笔记中使用 <code className="text-[11px]">[[{note.title}]]</code> 即可建立双链关联
                </div>
              ) : (
                <div className="space-y-1.5">
                  {backlinks.map((bl) => (
                    <button
                      key={bl.id}
                      onClick={() => onSelectNote(bl.id)}
                      className="w-full text-left p-2 rounded-lg bg-white dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-800 hover:border-indigo-400 transition-colors"
                    >
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                        {bl.title}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                        {bl.summary || '点击跳转查看'}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Slash Command Floating Popover */}
      {slashMenu && filteredSlashCommands.length > 0 && (
        <div
          style={{ left: `${slashMenu.x}px`, top: `${slashMenu.y}px` }}
          className="fixed z-50 w-64 max-h-64 overflow-y-auto rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-2xl border border-slate-200/90 dark:border-slate-700/80 p-1.5"
        >
          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex justify-between">
            <span>插入块</span>
            <span>↑↓ 选择 · ↵ 确认</span>
          </div>
          {filteredSlashCommands.map((cmd, idx) => {
            const Icon = cmd.icon
            const active = idx === Math.min(slashMenu.activeIdx, filteredSlashCommands.length - 1)
            return (
              <button
                key={cmd.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault()
                  executeSlashCommand(cmd)
                }}
                onMouseEnter={() =>
                  setSlashMenu((prev) => (prev ? { ...prev, activeIdx: idx } : null))
                }
                className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <div
                  className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium truncate">{cmd.label}</div>
                  <div
                    className={`text-[10.5px] truncate ${
                      active ? 'text-indigo-100' : 'text-slate-400'
                    }`}
                  >
                    {cmd.desc}
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      )}

      {/* Visual Table Builder Modal */}
      <TableBuilderModal
        open={tableModalOpen}
        onClose={() => setTableModalOpen(false)}
        onInsert={(mdTable) => {
          const view = cmViewRef.current
          if (view) {
            const { from, to } = view.state.selection.main
            view.dispatch({
              changes: { from, to, insert: mdTable },
              selection: { anchor: from + mdTable.length }
            })
            view.focus()
          } else if (note) {
            onChangeContent(`${note.contentMd}${mdTable}`)
          }
        }}
      />

      {/* Fullscreen Image Lightbox */}
      {lightboxSrc && (
        <div
          onClick={() => setLightboxSrc(null)}
          className="fixed inset-0 z-[60] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-8 cursor-zoom-out"
        >
          <button
            onClick={() => setLightboxSrc(null)}
            className="absolute top-5 right-5 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxSrc}
            alt="放大预览"
            onClick={(e) => e.stopPropagation()}
            className="max-w-[92vw] max-h-[88vh] rounded-xl shadow-2xl object-contain cursor-default"
          />
        </div>
      )}
    </main>
  )
}

const ToolbarBtn: React.FC<{
  title: string
  label?: string
  onClick: () => void
  children: React.ReactNode
}> = ({ title, label, onClick, children }) => (
  <button
    type="button"
    title={title}
    onClick={onClick}
    className={`shrink-0 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors flex items-center gap-1 ${
      label ? 'px-2 py-1 text-[11.5px] font-medium' : 'p-1.5'
    }`}
  >
    {children}
    {label && <span className="hidden xl:inline">{label}</span>}
  </button>
)

const InsertMenuItem: React.FC<{
  icon: React.FC<{ className?: string }>
  iconColor: string
  label: string
  desc: string
  onClick: () => void
}> = ({ icon: Icon, iconColor, label, desc, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full px-2.5 py-2 rounded-xl text-left hover:bg-slate-100 dark:hover:bg-slate-800/80 flex items-center gap-2.5 transition-colors"
  >
    <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
      <Icon className={`w-3.5 h-3.5 ${iconColor}`} />
    </div>
    <div className="min-w-0 flex-1">
      <div className="font-medium text-slate-800 dark:text-slate-100 truncate">{label}</div>
      <div className="text-[10.5px] text-slate-400 truncate">{desc}</div>
    </div>
  </button>
)

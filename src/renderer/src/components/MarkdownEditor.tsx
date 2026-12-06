import React, { useEffect, useMemo, useRef, useState } from 'react'
import { EditorState, Compartment } from '@codemirror/state'
import { EditorView, keymap, placeholder as cmPlaceholder, drawSelection } from '@codemirror/view'
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  undo,
  redo
} from '@codemirror/commands'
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
  Star,
  Pin,
  History,
  Undo2,
  Redo2,
  ChevronsUpDown,
  HelpCircle,
  Share,
  MoreHorizontal,
  FileText,
  FileType2,
  Printer,
  FileCode2,
  FileSpreadsheet,
  FileArchive,
  Database,
  PanelLeft
} from 'lucide-react'
import type { Folder, Note, NoteSummary, SyncStatus, VaultStats } from '@shared/types'
import {
  renderMarkdownWithToc,
  renderMermaidBlocksInContainer,
  toggleTaskCheckboxInMarkdown
} from '../utils/markdown'
import { formatBytes, formatRelativeTime } from '../utils/format'
import { TableBuilderModal } from './TableBuilderModal'

export type EditorViewMode = 'split' | 'edit' | 'preview'
export type EditorFontStyle = 'sans' | 'serif' | 'mono'

interface MarkdownEditorProps {
  note: Note | null
  folders: Folder[]
  backlinks: NoteSummary[]
  stats: VaultStats | null
  syncStatus: SyncStatus
  saving: boolean
  isMac: boolean
  isDark: boolean
  zenMode: boolean
  onToggleZenMode: () => void
  onChangeTitle: (title: string) => void
  onChangeContent: (contentMd: string) => void
  onChangeFolder: (folderId: string | null) => void
  onTogglePin: (note: Note) => void
  onToggleFavorite: (note: Note) => void
  onDuplicateNote: (noteId: string) => Promise<void>
  onDeleteNote: (noteId: string) => Promise<void>
  onAddTag: (noteId: string, tagName: string) => Promise<void>
  onRemoveTag: (noteId: string, tagId: string) => Promise<void>
  onResolveConflict: (noteId: string, action: 'keep_as_normal' | 'delete') => Promise<void>
  onRestoreNote: (noteId: string) => Promise<void>
  onOpenWikiLink: (title: string) => Promise<void>
  onOpenHistory: () => void
  onOpenTemplates: () => void
  onOpenHelp: () => void
  onOpenSettings: () => void
  onSyncNow: () => void
  onExportNote: (format: 'md' | 'md_zip' | 'docx' | 'html' | 'pdf' | 'txt' | 'csv') => void
  onExportVaultZip: () => void
  onExportSqliteBackup: () => void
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
  { tag: lezerTags.heading, color: '#1d1d1f', fontWeight: '700' },
  { tag: lezerTags.strong, color: '#1d1d1f', fontWeight: '700' },
  { tag: lezerTags.emphasis, color: '#3a3a3c', fontStyle: 'italic' },
  { tag: lezerTags.strikethrough, textDecoration: 'line-through', color: '#8e8e93' },
  { tag: lezerTags.link, color: '#007AFF' },
  { tag: lezerTags.url, color: '#007AFF' },
  { tag: lezerTags.monospace, color: '#c41a68', backgroundColor: 'rgba(0,0,0,0.04)' },
  { tag: lezerTags.quote, color: '#6e6e73', fontStyle: 'italic' },
  { tag: lezerTags.processingInstruction, color: '#aeaeb2' },
  { tag: lezerTags.meta, color: '#aeaeb2' }
])

const darkHighlightStyle = HighlightStyle.define([
  { tag: lezerTags.heading, color: '#f5f5f7', fontWeight: '700' },
  { tag: lezerTags.strong, color: '#ffffff', fontWeight: '700' },
  { tag: lezerTags.emphasis, color: '#d1d1d6', fontStyle: 'italic' },
  { tag: lezerTags.strikethrough, textDecoration: 'line-through', color: '#636366' },
  { tag: lezerTags.link, color: '#0A84FF' },
  { tag: lezerTags.url, color: '#0A84FF' },
  { tag: lezerTags.monospace, color: '#ff69b4' },
  { tag: lezerTags.quote, color: '#98989d', fontStyle: 'italic' },
  { tag: lezerTags.processingInstruction, color: '#48484a' },
  { tag: lezerTags.meta, color: '#48484a' }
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
  stats,
  syncStatus,
  saving,
  isMac,
  isDark,
  zenMode,
  onToggleZenMode,
  onChangeTitle,
  onChangeContent,
  onChangeFolder,
  onTogglePin,
  onToggleFavorite,
  onDuplicateNote,
  onDeleteNote,
  onAddTag,
  onRemoveTag,
  onResolveConflict,
  onRestoreNote,
  onOpenWikiLink,
  onOpenHistory,
  onOpenTemplates,
  onOpenHelp,
  onOpenSettings,
  onSyncNow,
  onExportNote,
  onExportVaultZip,
  onExportSqliteBackup,
  onSelectNote,
  onToast
}) => {
  const [viewMode, setViewMode] = useState<EditorViewMode>('split')
  const [showFormatBar, setShowFormatBar] = useState<boolean>(
    () => localStorage.getItem('mv:formatBar') !== '0'
  )
  const [showOutline, setShowOutline] = useState(false)
  const [addingTag, setAddingTag] = useState(false)
  const [tagInput, setTagInput] = useState('')
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const [tableModalOpen, setTableModalOpen] = useState(false)

  // Clean popovers anchored in z-30 unified header
  const [insertMenuOpen, setInsertMenuOpen] = useState(false)
  const [shareMenuOpen, setShareMenuOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)

  const [fontStyle, setFontStyle] = useState<EditorFontStyle>(
    () => (localStorage.getItem('mv:fontStyle') as EditorFontStyle) || 'sans'
  )
  const [fontSize, setFontSize] = useState<number>(
    () => Number(localStorage.getItem('mv:fontSize')) || 15
  )

  // Floating selection bubble (Craft / Notion / Medium style)
  const [selectionBubble, setSelectionBubble] = useState<{ x: number; y: number } | null>(null)

  // Slash command floating menu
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

  onChangeContentRef.current = onChangeContent
  onToastRef.current = onToast

  const {
    html: previewHtml,
    headings,
    hasMermaid
  } = useMemo(() => renderMarkdownWithToc(note?.contentMd || ''), [note?.contentMd])

  // Render Mermaid diagrams dynamically ONLY when note contains ```mermaid
  useEffect(() => {
    if (!hasMermaid || viewMode === 'edit' || !previewRef.current) return
    const timer = setTimeout(() => {
      if (previewRef.current) {
        void renderMermaidBlocksInContainer(previewRef.current, isDark)
      }
    }, 80)
    return () => clearTimeout(timer)
  }, [previewHtml, hasMermaid, isDark, viewMode])

  useEffect(() => {
    const closeMenus = () => {
      setInsertMenuOpen(false)
      setShareMenuOpen(false)
      setMoreMenuOpen(false)
    }
    window.addEventListener('click', closeMenus)
    return () => window.removeEventListener('click', closeMenus)
  }, [])

  useEffect(() => {
    if (!lightboxSrc) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxSrc(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightboxSrc])

  useEffect(() => {
    localStorage.setItem('mv:fontStyle', fontStyle)
    localStorage.setItem('mv:fontSize', String(fontSize))
    localStorage.setItem('mv:formatBar', showFormatBar ? '1' : '0')
  }, [fontStyle, fontSize, showFormatBar])

  const insertSnippet = (before: string, after = '', placeholderText = '') => {
    const view = cmViewRef.current
    if (!view) return
    wrapSelection(view, before, after, placeholderText)
    setSelectionBubble(null)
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
    setSelectionBubble(null)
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
      onToastRef.current(`已保存 ${inserts.length} 张图片至本地 assets/`)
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
        label: '待办清单',
        keywords: 'todo task checkbox 待办 清单',
        desc: '预览区可直接勾选',
        icon: CheckSquare,
        action: (v, f, t) =>
          v.dispatch({
            changes: { from: f, to: t, insert: '- [ ] ' },
            selection: { anchor: f + 6 }
          })
      },
      {
        id: 'table',
        label: '可视化表格',
        keywords: 'table grid 表格',
        desc: '打开可视化填格表格器',
        icon: TableIcon,
        action: (v, f, t) => {
          v.dispatch({ changes: { from: f, to: t, insert: '' } })
          setTableModalOpen(true)
        }
      },
      {
        id: 'code',
        label: '代码块',
        keywords: 'code fence 代码',
        desc: '语法高亮 + 一键复制',
        icon: FileCode,
        action: (v, f, t) => {
          const tpl = '```ts\n\n```'
          v.dispatch({ changes: { from: f, to: t, insert: tpl }, selection: { anchor: f + 6 } })
        }
      },
      {
        id: 'callout',
        label: '提示卡片 (Callout)',
        keywords: 'callout tip note warning 提示 警示',
        desc: '突出重点说明与提醒',
        icon: MessageSquareQuote,
        action: (v, f, t) => {
          const tpl = '> [!TIP]\n> 在这里输入重点提示'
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
        desc: '离线 KaTeX 渲染公式',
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
        desc: '流程图 / 时序图 / 架构图',
        icon: GitFork,
        action: (v, f, t) => {
          const tpl = '```mermaid\nflowchart LR\n    A["开始"] --> B["完成"]\n```'
          v.dispatch({ changes: { from: f, to: t, insert: tpl }, selection: { anchor: f + tpl.length } })
        }
      },
      {
        id: 'details',
        label: '折叠详情块',
        keywords: 'details collapse toggle 折叠 收纳',
        desc: '点击展开收纳长文本',
        icon: ChevronsUpDown,
        action: (v, f, t) => {
          const tpl = '<details>\n<summary>点击展开详情</summary>\n\n在这里输入内容...\n\n</details>'
          v.dispatch({ changes: { from: f, to: t, insert: tpl }, selection: { anchor: f + 39 } })
        }
      },
      {
        id: 'wikilink',
        label: '双链笔记',
        keywords: 'wikilink link 双链 关联',
        desc: '[[关联笔记标题]]',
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
        desc: '自动去重存至 assets/',
        icon: ImageIcon,
        action: (_v, f, t) => {
          void handlePickImageButton(f, t)
        }
      },
      {
        id: 'date',
        label: '当前日期时间',
        keywords: 'date time today now 日期 时间',
        desc: '插入此刻时间戳',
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

  const syncPreviewToEditorScroll = (view: EditorView) => {
    const previewEl = previewRef.current
    if (!previewEl) return

    const scroller = view.scrollDOM
    const maxEditorScroll = scroller.scrollHeight - scroller.clientHeight
    if (maxEditorScroll <= 0) return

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

  // Mount CodeMirror 6 with GFM extension + floating selection format bubble + slash menu
  useEffect(() => {
    if (!note || viewMode === 'preview' || !cmContainerRef.current) {
      if (cmViewRef.current) {
        cmViewRef.current.destroy()
        cmViewRef.current = null
      }
      setSlashMenu(null)
      setSelectionBubble(null)
      return
    }

    const themeExt = isDark
      ? [
          EditorView.theme(
            {
              '&': { color: '#e5e5ea' },
              '.cm-cursor': { borderLeftColor: '#0A84FF', borderLeftWidth: '2px' },
              '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
                backgroundColor: 'rgba(10, 132, 255, 0.34)'
              }
            },
            { dark: true }
          ),
          syntaxHighlighting(darkHighlightStyle)
        ]
      : [
          EditorView.theme({
            '&': { color: '#1d1d1f' },
            '.cm-cursor': { borderLeftColor: '#007AFF', borderLeftWidth: '2px' },
            '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
              backgroundColor: 'rgba(0, 122, 255, 0.16)'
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
        cmPlaceholder('开始书写... 选中文字可弹出快捷格式条 · 输入 / 插入块 · Cmd/Ctrl+V 粘贴截图'),
        themeCompRef.current.of(themeExt),
        EditorView.editable.of(!note.isDeleted),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeContentRef.current(update.state.doc.toString())
          }

          if (update.docChanged || update.selectionSet) {
            const sel = update.state.selection.main

            // 1. Floating Selection Format Bubble when text is highlighted
            if (!sel.empty && !note.isDeleted) {
              setSlashMenu(null)
              const startCoords = update.view.coordsAtPos(sel.from)
              const endCoords = update.view.coordsAtPos(sel.to)
              if (startCoords && endCoords) {
                const centerX = (startCoords.left + endCoords.right) / 2
                const clampedX = Math.max(150, Math.min(window.innerWidth - 150, centerX))
                const topY = startCoords.top > 110 ? startCoords.top - 44 : endCoords.bottom + 8
                setSelectionBubble({ x: clampedX, y: topY })
              }
              return
            } else {
              setSelectionBubble(null)
            }

            // 2. Slash Command Menu when typing /
            const line = update.state.doc.lineAt(sel.head)
            const beforeCursor = line.text.slice(0, sel.head - line.from)
            const match = /(?:^|\s)(\/[^\s/]{0,20})$/.exec(beforeCursor)
            if (match && !note.isDeleted) {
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
                  y: Math.max(56, clampedY),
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

    const onScroll = () => {
      setSelectionBubble(null)
      syncPreviewToEditorScroll(view)
    }
    view.scrollDOM.addEventListener('scroll', onScroll, { passive: true })

    return () => {
      view.scrollDOM.removeEventListener('scroll', onScroll)
      view.destroy()
      cmViewRef.current = null
    }
  }, [note?.id, note?.isDeleted, viewMode, isDark])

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

    const wikiEl = target.closest<HTMLAnchorElement>('.md-wikilink')
    if (wikiEl) {
      e.preventDefault()
      const title = wikiEl.getAttribute('data-wikilink')
      if (title) await onOpenWikiLink(title)
      return
    }

    if (target.tagName === 'IMG' && target.classList.contains('md-zoomable-img')) {
      const src = target.getAttribute('src')
      if (src) setLightboxSrc(src)
    }
  }

  const handleCopyRichText = async () => {
    if (!note) return
    await window.api.writeRichClipboard(previewHtml, note.contentMd)
    onToast('已复制为富文本格式（可直接粘贴到飞书、微信、邮件）')
  }

  const handleSubmitTag = async () => {
    if (!note) return
    const trimmed = tagInput.trim()
    if (trimmed) await onAddTag(note.id, trimmed)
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
      <main className="flex-1 h-full flex flex-col bg-white dark:bg-[#161618] select-none">
        <div
          className={`h-[52px] shrink-0 titlebar-drag border-b border-black/[0.06] dark:border-white/[0.06] flex items-center ${
            zenMode && isMac ? 'pl-[82px] pr-4' : 'px-4'
          }`}
        >
          {zenMode && (
            <button
              onClick={onToggleZenMode}
              title="退出专注模式 (Cmd/Ctrl + \)"
              className="titlebar-no-drag px-2.5 py-1 rounded-lg bg-black/[0.05] dark:bg-white/[0.08] hover:bg-black/[0.09] text-[12px] font-medium text-[#1d1d1f] dark:text-[#e5e5ea] flex items-center gap-1.5"
            >
              <PanelLeft className="w-3.5 h-3.5" />
              <span>返回</span>
            </button>
          )}
        </div>
        <div className="flex-1 flex flex-col items-center justify-center text-[#86868b] space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-black/[0.04] dark:bg-white/[0.06] flex items-center justify-center">
            <Sparkles className="w-6 h-6 text-[#86868b]" />
          </div>
          <div className="text-center">
            <p className="text-[14px] font-medium text-[#1d1d1f] dark:text-[#e5e5ea]">
              选择一篇笔记开始写作或阅读
            </p>
            <p className="mt-1 text-[12px] text-[#86868b]">
              支持拖入 Word / Excel / PDF / HTML / Markdown 文件直接导入
            </p>
          </div>
          <div className="flex items-center gap-2.5 pt-1">
            <button
              onClick={onOpenTemplates}
              className="px-3.5 py-1.5 rounded-lg bg-[#007AFF] hover:bg-[#0066d6] text-white text-[12.5px] font-medium transition-colors"
            >
              从模板新建
            </button>
            <button
              onClick={onOpenHelp}
              className="px-3.5 py-1.5 rounded-lg bg-black/[0.05] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.12] text-[#1d1d1f] dark:text-[#e5e5ea] text-[12.5px] font-medium transition-colors"
            >
              查看新手指南
            </button>
          </div>
        </div>
      </main>
    )
  }

  return (
    <main className="flex-1 min-w-0 h-full flex flex-col bg-white dark:bg-[#161618] relative">
      {/* ==================== ONE Unified 52px Apple HIG Editor Toolbar ==================== */}
      <header
        className={`relative z-30 h-[52px] shrink-0 titlebar-drag border-b border-black/[0.06] dark:border-white/[0.06] flex items-center justify-between gap-2 bg-white dark:bg-[#161618] ${
          zenMode && isMac ? 'pl-[82px] pr-4' : 'px-4'
        }`}
      >
        {/* Left: Minimal Apple Format Controls (Monochrome calm neutral icons!) */}
        <div className="flex items-center gap-1 titlebar-no-drag">
          {zenMode && (
            <button
              onClick={onToggleZenMode}
              title="退出专注模式 (Cmd/Ctrl + \)"
              className="mr-1 px-2.5 py-1 rounded-lg bg-black/[0.05] dark:bg-white/[0.08] hover:bg-black/[0.09] text-[12px] font-medium text-[#1d1d1f] dark:text-[#e5e5ea] flex items-center gap-1.5"
            >
              <PanelLeft className="w-3.5 h-3.5" />
              <span>返回</span>
            </button>
          )}

          {viewMode !== 'preview' && !note.isDeleted && (
            <>
              <button
                type="button"
                title={showFormatBar ? '收起格式栏' : '展开格式栏 (Aa)'}
                onClick={() => setShowFormatBar((v) => !v)}
                className={`px-2 py-1 rounded-[7px] text-[13px] font-semibold tracking-tight transition-colors ${
                  showFormatBar
                    ? 'bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#0A84FF]'
                    : 'text-[#515154] dark:text-[#aeaeb2] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                }`}
              >
                Aa
              </button>

              <button
                type="button"
                title="可视化表格编辑器"
                onClick={() => setTableModalOpen(true)}
                className="p-1.5 rounded-[7px] text-[#515154] dark:text-[#aeaeb2] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] hover:text-[#1d1d1f] dark:hover:text-white transition-colors"
              >
                <TableIcon className="w-[16px] h-[16px]" />
              </button>

              <button
                type="button"
                title="插入本地图片 (或直接 Cmd/Ctrl+V 粘贴截图)"
                onClick={() => void handlePickImageButton()}
                className="p-1.5 rounded-[7px] text-[#515154] dark:text-[#aeaeb2] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] hover:text-[#1d1d1f] dark:hover:text-white transition-colors"
              >
                <ImageIcon className="w-[16px] h-[16px]" />
              </button>

              {/* Grouped + Insert Popover */}
              <div className="relative">
                <button
                  type="button"
                  title="插入高级块（代码块 / 提示框 / 数学公式 / Mermaid 流程图 / 折叠块 / 双链）"
                  onClick={(e) => {
                    e.stopPropagation()
                    setInsertMenuOpen((v) => !v)
                    setShareMenuOpen(false)
                    setMoreMenuOpen(false)
                  }}
                  className={`p-1.5 rounded-[7px] transition-colors ${
                    insertMenuOpen
                      ? 'bg-black/[0.08] dark:bg-white/[0.12] text-[#1d1d1f] dark:text-white'
                      : 'text-[#515154] dark:text-[#aeaeb2] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <Plus className="w-[16px] h-[16px]" />
                </button>

                {insertMenuOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute left-0 top-full mt-2 w-60 max-h-[70vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#2c2c2e] shadow-[0_14px_38px_rgba(0,0,0,0.18)] dark:shadow-[0_18px_44px_rgba(0,0,0,0.65)] ring-1 ring-black/[0.08] dark:ring-white/[0.12] p-1.5 z-50 text-[12.5px] space-y-0.5"
                  >
                    <AppleMenuItem
                      icon={FileCode}
                      label="代码块"
                      hint="语法高亮"
                      onClick={() => {
                        setInsertMenuOpen(false)
                        insertSnippet('\n```ts\n', '\n```\n', '// code')
                      }}
                    />
                    <AppleMenuItem
                      icon={MessageSquareQuote}
                      label="彩色提示框"
                      hint="Callout"
                      onClick={() => {
                        setInsertMenuOpen(false)
                        insertSnippet('\n> [!TIP]\n> ', '\n', '在这里输入重点提示')
                      }}
                    />
                    <AppleMenuItem
                      icon={Sigma}
                      label="LaTeX 数学公式"
                      hint="KaTeX"
                      onClick={() => {
                        setInsertMenuOpen(false)
                        insertSnippet('\n$$\n', '\n$$\n', 'E = mc^2')
                      }}
                    />
                    <AppleMenuItem
                      icon={GitFork}
                      label="Mermaid 流程图"
                      hint="图表"
                      onClick={() => {
                        setInsertMenuOpen(false)
                        insertSnippet(
                          '\n```mermaid\nflowchart LR\n    A["开始"] --> B["完成"]\n```\n'
                        )
                      }}
                    />
                    <AppleMenuItem
                      icon={ChevronsUpDown}
                      label="折叠详情块"
                      hint="收纳"
                      onClick={() => {
                        setInsertMenuOpen(false)
                        insertSnippet(
                          '\n<details>\n<summary>点击展开详情</summary>\n\n',
                          '\n\n</details>\n',
                          '在这里输入折叠内容...'
                        )
                      }}
                    />
                    <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />
                    <AppleMenuItem
                      icon={LinkIcon}
                      label="超链接"
                      onClick={() => {
                        setInsertMenuOpen(false)
                        insertSnippet('[', '](https://)', '链接文字')
                      }}
                    />
                    <AppleMenuItem
                      icon={FileSymlink}
                      label="双链笔记"
                      hint="[[笔记]]"
                      onClick={() => {
                        setInsertMenuOpen(false)
                        insertSnippet('[[', ']]', '笔记标题')
                      }}
                    />
                    <AppleMenuItem
                      icon={Calendar}
                      label="当前日期时间"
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
            </>
          )}
        </div>

        {/* Center/Right: Clean Apple Segmented Mode Control + Share/Export + Outline + More */}
        <div className="flex items-center gap-1.5 titlebar-no-drag">
          {/* Apple Segmented Control */}
          <div className="inline-flex rounded-[8px] bg-black/[0.055] dark:bg-white/[0.08] p-[2px] text-[12px]">
            {(
              [
                ['edit', '写作'],
                ['split', '双栏'],
                ['preview', '阅读']
              ] as Array<[EditorViewMode, string]>
            ).map(([mode, label]) => (
              <button
                key={mode}
                onClick={() => setViewMode(mode)}
                className={`px-2.5 py-[3px] rounded-[6px] transition-all ${
                  viewMode === mode
                    ? 'bg-white dark:bg-[#3a3a3c] text-[#1d1d1f] dark:text-white shadow-[0_1px_2px_rgba(0,0,0,0.12)] font-medium'
                    : 'text-[#6e6e73] dark:text-[#98989d] hover:text-[#1d1d1f] dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Share / Export Popover */}
          <div className="relative">
            <button
              title="导出与分享 (Markdown / Word / PDF / HTML / Excel CSV / 富文本)"
              onClick={(e) => {
                e.stopPropagation()
                setShareMenuOpen((v) => !v)
                setInsertMenuOpen(false)
                setMoreMenuOpen(false)
              }}
              className={`p-1.5 rounded-[7px] transition-colors ${
                shareMenuOpen
                  ? 'bg-black/[0.08] dark:bg-white/[0.12] text-[#1d1d1f] dark:text-white'
                  : 'text-[#515154] dark:text-[#aeaeb2] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
              }`}
            >
              <Share className="w-[15px] h-[15px]" />
            </button>
            {shareMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-full mt-2 w-60 max-h-[75vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#2c2c2e] shadow-[0_14px_38px_rgba(0,0,0,0.18)] dark:shadow-[0_18px_44px_rgba(0,0,0,0.65)] ring-1 ring-black/[0.08] dark:ring-white/[0.12] p-1.5 z-50 text-[12.5px] space-y-0.5"
              >
                <div className="px-2.5 py-1 text-[10.5px] font-medium text-[#86868b]">导出与分享</div>
                <AppleMenuItem
                  icon={Copy}
                  label="复制为富文本"
                  hint="飞书/微信"
                  onClick={() => {
                    setShareMenuOpen(false)
                    void handleCopyRichText()
                  }}
                />
                <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />
                <AppleMenuItem
                  icon={FileText}
                  label="导出 Markdown (.md)"
                  onClick={() => {
                    setShareMenuOpen(false)
                    onExportNote('md')
                  }}
                />
                <AppleMenuItem
                  icon={FileType2}
                  label="导出 Word (.docx)"
                  onClick={() => {
                    setShareMenuOpen(false)
                    onExportNote('docx')
                  }}
                />
                <AppleMenuItem
                  icon={Printer}
                  label="导出 PDF (.pdf)"
                  onClick={() => {
                    setShareMenuOpen(false)
                    onExportNote('pdf')
                  }}
                />
                <AppleMenuItem
                  icon={FileCode2}
                  label="导出单文件 HTML"
                  onClick={() => {
                    setShareMenuOpen(false)
                    onExportNote('html')
                  }}
                />
                <AppleMenuItem
                  icon={FileSpreadsheet}
                  label="提取表格为 Excel (.csv)"
                  onClick={() => {
                    setShareMenuOpen(false)
                    onExportNote('csv')
                  }}
                />
                <AppleMenuItem
                  icon={FileText}
                  label="导出纯文本 (.txt)"
                  onClick={() => {
                    setShareMenuOpen(false)
                    onExportNote('txt')
                  }}
                />
                <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />
                <AppleMenuItem
                  icon={FileArchive}
                  label="打包导出全部笔记 (.zip)"
                  onClick={() => {
                    setShareMenuOpen(false)
                    onExportVaultZip()
                  }}
                />
                <AppleMenuItem
                  icon={Database}
                  label="导出 SQLite 完整备份"
                  onClick={() => {
                    setShareMenuOpen(false)
                    onExportSqliteBackup()
                  }}
                />
              </div>
            )}
          </div>

          {/* Outline / Backlinks Drawer Button */}
          <button
            title="文档大纲与反向链接"
            onClick={() => setShowOutline((v) => !v)}
            className={`relative p-1.5 rounded-[7px] transition-colors ${
              showOutline
                ? 'bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#0A84FF]'
                : 'text-[#515154] dark:text-[#aeaeb2] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
            }`}
          >
            <ListTree className="w-[15px] h-[15px]" />
            {backlinks.length > 0 && !showOutline && (
              <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#007AFF]" />
            )}
          </button>

          {/* More (...) Popover: History, Typography, Pin, Star, Zen, Find, Duplicate, Trash */}
          <div className="relative">
            <button
              title="更多操作（历史版本 / 字体字号 / 专注模式 / 收藏置顶）"
              onClick={(e) => {
                e.stopPropagation()
                setMoreMenuOpen((v) => !v)
                setInsertMenuOpen(false)
                setShareMenuOpen(false)
              }}
              className={`p-1.5 rounded-[7px] transition-colors ${
                moreMenuOpen
                  ? 'bg-black/[0.08] dark:bg-white/[0.12] text-[#1d1d1f] dark:text-white'
                  : 'text-[#515154] dark:text-[#aeaeb2] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
              }`}
            >
              <MoreHorizontal className="w-[16px] h-[16px]" />
            </button>

            {moreMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-full mt-2 w-64 max-h-[80vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#2c2c2e] shadow-[0_14px_38px_rgba(0,0,0,0.18)] dark:shadow-[0_18px_44px_rgba(0,0,0,0.65)] ring-1 ring-black/[0.08] dark:ring-white/[0.12] p-2 z-50 text-[12.5px] space-y-1"
              >
                {/* Inline Apple Typography Controls */}
                <div className="px-2 py-1.5 space-y-2.5">
                  <div className="text-[11px] font-medium text-[#86868b]">排版外观</div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        ['sans', '无衬线'],
                        ['serif', '衬线体'],
                        ['mono', '等宽体']
                      ] as Array<[EditorFontStyle, string]>
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        onClick={() => setFontStyle(id)}
                        className={`py-1 rounded-md text-[11.5px] font-medium transition-colors ${
                          fontStyle === id
                            ? 'bg-[#007AFF] text-white'
                            : 'bg-black/[0.05] dark:bg-white/[0.08] text-[#1d1d1f] dark:text-[#e5e5ea]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-[#86868b] shrink-0">字号</span>
                    <input
                      type="range"
                      min={13}
                      max={19}
                      value={fontSize}
                      onChange={(e) => setFontSize(Number(e.target.value))}
                      className="flex-1 accent-[#007AFF]"
                    />
                    <span className="text-[11px] font-mono text-[#6e6e73] dark:text-[#aeaeb2] w-8 text-right">
                      {fontSize}px
                    </span>
                  </div>
                </div>

                <div className="border-t border-black/[0.06] dark:border-white/[0.08] my-1" />

                <AppleMenuItem
                  icon={History}
                  label="历史版本时光机"
                  onClick={() => {
                    setMoreMenuOpen(false)
                    onOpenHistory()
                  }}
                />
                {viewMode !== 'preview' && !note.isDeleted && (
                  <AppleMenuItem
                    icon={Search}
                    label="文内查找与替换"
                    hint={isMac ? '⌘F' : 'Ctrl+F'}
                    onClick={() => {
                      setMoreMenuOpen(false)
                      if (cmViewRef.current) openSearchPanel(cmViewRef.current)
                    }}
                  />
                )}
                <AppleMenuItem
                  icon={zenMode ? Minimize2 : Maximize2}
                  label={zenMode ? '退出专注模式' : '进入专注模式'}
                  hint={isMac ? '⌘\\' : 'Ctrl+\\'}
                  onClick={() => {
                    setMoreMenuOpen(false)
                    onToggleZenMode()
                  }}
                />

                {!note.isDeleted && (
                  <>
                    <div className="border-t border-black/[0.06] dark:border-white/[0.08] my-1" />
                    <AppleMenuItem
                      icon={Pin}
                      label={note.isPinned ? '取消置顶' : '置顶此笔记'}
                      onClick={() => {
                        setMoreMenuOpen(false)
                        onTogglePin(note)
                      }}
                    />
                    <AppleMenuItem
                      icon={Star}
                      label={note.isFavorite ? '取消收藏' : '加入收藏夹'}
                      onClick={() => {
                        setMoreMenuOpen(false)
                        onToggleFavorite(note)
                      }}
                    />
                    <AppleMenuItem
                      icon={Copy}
                      label="创建笔记副本"
                      onClick={() => {
                        setMoreMenuOpen(false)
                        void onDuplicateNote(note.id)
                      }}
                    />
                    <div className="border-t border-black/[0.06] dark:border-white/[0.08] my-1" />
                    <button
                      onClick={() => {
                        setMoreMenuOpen(false)
                        void onDeleteNote(note.id)
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-[#FF3B30] hover:bg-[#FF3B30] hover:text-white flex items-center gap-2.5 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>移到废纸篓</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Collapsible Minimal Format Strip (Apple Notes "Aa" style) */}
      {showFormatBar && viewMode !== 'preview' && !note.isDeleted && (
        <div className="relative z-20 h-9 shrink-0 px-4 border-b border-black/[0.05] dark:border-white/[0.06] bg-[#fafafa] dark:bg-[#1c1c1e]/70 flex items-center gap-0.5 overflow-x-auto">
          <FmtBtn
            title="撤销 (Cmd/Ctrl + Z)"
            onClick={() => {
              if (cmViewRef.current) {
                undo(cmViewRef.current)
                cmViewRef.current.focus()
              }
            }}
          >
            <Undo2 className="w-3.5 h-3.5" />
          </FmtBtn>
          <FmtBtn
            title="重做 (Cmd/Ctrl + Shift + Z)"
            onClick={() => {
              if (cmViewRef.current) {
                redo(cmViewRef.current)
                cmViewRef.current.focus()
              }
            }}
          >
            <Redo2 className="w-3.5 h-3.5" />
          </FmtBtn>
          <div className="w-px h-3.5 bg-black/[0.08] dark:bg-white/[0.1] mx-1.5 shrink-0" />
          <FmtBtn title="一级标题" onClick={() => insertLinePrefix('# ')}>
            <Heading1 className="w-3.5 h-3.5" />
          </FmtBtn>
          <FmtBtn title="二级标题" onClick={() => insertLinePrefix('## ')}>
            <Heading2 className="w-3.5 h-3.5" />
          </FmtBtn>
          <FmtBtn title="三级标题" onClick={() => insertLinePrefix('### ')}>
            <Heading3 className="w-3.5 h-3.5" />
          </FmtBtn>
          <div className="w-px h-3.5 bg-black/[0.08] dark:bg-white/[0.1] mx-1.5 shrink-0" />
          <FmtBtn title="加粗 (Cmd/Ctrl + B)" onClick={() => insertSnippet('**', '**', '加粗')}>
            <Bold className="w-3.5 h-3.5" />
          </FmtBtn>
          <FmtBtn title="斜体 (Cmd/Ctrl + I)" onClick={() => insertSnippet('*', '*', '斜体')}>
            <Italic className="w-3.5 h-3.5" />
          </FmtBtn>
          <FmtBtn title="下划线" onClick={() => insertSnippet('<u>', '</u>', '下划线')}>
            <Underline className="w-3.5 h-3.5" />
          </FmtBtn>
          <FmtBtn title="荧光高亮 (Cmd/Ctrl + Shift + H)" onClick={() => insertSnippet('==', '==', '高亮')}>
            <Highlighter className="w-3.5 h-3.5" />
          </FmtBtn>
          <FmtBtn title="删除线" onClick={() => insertSnippet('~~', '~~', '删除线')}>
            <Strikethrough className="w-3.5 h-3.5" />
          </FmtBtn>
          <FmtBtn title="行内代码 (Cmd/Ctrl + E)" onClick={() => insertSnippet('`', '`', 'code')}>
            <Code className="w-3.5 h-3.5" />
          </FmtBtn>
          <div className="w-px h-3.5 bg-black/[0.08] dark:bg-white/[0.1] mx-1.5 shrink-0" />
          <FmtBtn title="引用" onClick={() => insertLinePrefix('> ')}>
            <Quote className="w-3.5 h-3.5" />
          </FmtBtn>
          <FmtBtn title="无序列表" onClick={() => insertLinePrefix('- ')}>
            <List className="w-3.5 h-3.5" />
          </FmtBtn>
          <FmtBtn title="有序列表" onClick={() => insertLinePrefix('1. ')}>
            <ListOrdered className="w-3.5 h-3.5" />
          </FmtBtn>
          <FmtBtn title="待办清单 (Cmd/Ctrl + L)" onClick={() => insertLinePrefix('- [ ] ')}>
            <CheckSquare className="w-3.5 h-3.5" />
          </FmtBtn>
          <div className="w-px h-3.5 bg-black/[0.08] dark:bg-white/[0.1] mx-1.5 shrink-0" />
          <FmtBtn
            title="文内查找与替换 (Cmd/Ctrl + F)"
            onClick={() => {
              if (cmViewRef.current) openSearchPanel(cmViewRef.current)
            }}
          >
            <Search className="w-3.5 h-3.5" />
          </FmtBtn>
        </div>
      )}

      {/* Trash / Conflict Status Banners (Only rendered when applicable) */}
      {note.isDeleted && (
        <div className="relative z-10 px-6 py-2 bg-[#FF3B30]/10 border-b border-[#FF3B30]/20 flex items-center justify-between text-[12px] text-[#c41e16] dark:text-[#ff6961]">
          <span>此笔记位于废纸篓中（只读）</span>
          <button
            onClick={() => void onRestoreNote(note.id)}
            className="px-3 py-1 rounded-lg bg-[#FF3B30] hover:bg-[#d72f25] text-white font-medium flex items-center gap-1"
          >
            <RotateCcw className="w-3 h-3" />
            放回原处
          </button>
        </div>
      )}

      {note.isConflictCopy && !note.isDeleted && (
        <div className="relative z-10 px-6 py-2 bg-[#FF9F0A]/12 border-b border-[#FF9F0A]/25 flex items-center justify-between gap-3 text-[12px] text-[#995700] dark:text-[#FFD60A]">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="truncate">
              多端同时编辑同一笔记时自动保留的<strong>冲突副本</strong>，原笔记已保留最新版本。
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => void onResolveConflict(note.id, 'keep_as_normal')}
              className="px-2.5 py-1 rounded-md bg-white/80 dark:bg-white/10 hover:bg-white text-[11.5px] font-medium flex items-center gap-1"
            >
              <Check className="w-3 h-3" />
              转为普通笔记
            </button>
            <button
              onClick={() => void onResolveConflict(note.id, 'delete')}
              className="px-2.5 py-1 rounded-md bg-[#FF9F0A] hover:bg-[#e08900] text-white text-[11.5px] font-medium"
            >
              删除副本
            </button>
          </div>
        </div>
      )}

      {/* Calm Editorial Title & Subtle Metadata */}
      <div
        className={`relative z-10 pt-6 pb-3.5 border-b border-black/[0.05] dark:border-white/[0.06] ${
          zenMode ? 'max-w-3xl w-full mx-auto px-8' : 'px-8'
        }`}
      >
        <input
          type="text"
          disabled={note.isDeleted}
          value={note.title}
          onChange={(e) => onChangeTitle(e.target.value)}
          placeholder="无标题笔记"
          className="w-full text-[25px] leading-snug font-bold tracking-[-0.02em] bg-transparent text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#c7c7cc] dark:placeholder:text-[#48484a] focus:outline-none select-text"
        />

        <div className="mt-2 flex items-center flex-wrap gap-2 text-[11.5px] text-[#86868b]">
          <label className="inline-flex items-center gap-1 hover:text-[#1d1d1f] dark:hover:text-[#e5e5ea] transition-colors cursor-pointer">
            <FolderIcon className="w-3 h-3" />
            <select
              disabled={note.isDeleted}
              value={note.folderId || ''}
              onChange={(e) => onChangeFolder(e.target.value || null)}
              className="bg-transparent focus:outline-none cursor-pointer"
            >
              <option value="">根目录</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>

          <span className="opacity-40">·</span>
          <span>更新于 {formatRelativeTime(note.updatedAt)}</span>
          <span className="opacity-40">·</span>
          <span>约 {readingMinutes} 分钟阅读</span>

          {note.tags.length > 0 && <span className="opacity-40">·</span>}

          {note.tags.map((tag) => (
            <span
              key={tag.id}
              className="inline-flex items-center gap-1 px-2 py-[1px] rounded-full bg-black/[0.045] dark:bg-white/[0.08] text-[#515154] dark:text-[#d1d1d6] text-[11px]"
            >
              <span>#{tag.name}</span>
              {!note.isDeleted && (
                <button
                  onClick={() => void onRemoveTag(note.id, tag.id)}
                  className="hover:text-[#FF3B30]"
                >
                  <X className="w-2.5 h-2.5" />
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
                placeholder="标签回车"
                className="w-20 px-2 py-[1px] text-[11px] rounded-full border border-[#007AFF] bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-white focus:outline-none select-text"
              />
            ) : (
              <button
                onClick={() => setAddingTag(true)}
                className="inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded-full text-[11px] text-[#86868b] hover:text-[#007AFF] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors"
              >
                <Plus className="w-2.5 h-2.5" />
                <span>标签</span>
              </button>
            ))}
        </div>
      </div>

      {/* Main Editor + Preview + Outline Workspace */}
      <div
        className={`relative z-10 flex-1 min-h-0 flex overflow-hidden ${editorFontClass}`}
        style={{ ['--mv-font-size' as string]: `${fontSize}px` }}
      >
        {viewMode !== 'preview' && (
          <div
            ref={cmContainerRef}
            className={`h-full min-w-0 overflow-hidden select-text bg-white dark:bg-[#161618] ${
              viewMode === 'split'
                ? 'flex-1 basis-1/2 border-r border-black/[0.06] dark:border-white/[0.06]'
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
            className={`h-full min-w-0 overflow-y-auto px-9 py-7 pb-32 scroll-smooth ${
              viewMode === 'split'
                ? 'flex-1 basis-1/2 bg-[#fafafa] dark:bg-[#111113]'
                : 'flex-1 bg-white dark:bg-[#161618]'
            }`}
          >
            {!note.contentMd.trim() ? (
              <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center max-w-xs mx-auto space-y-4 select-none">
                <p className="text-[13px] text-[#86868b] leading-relaxed">
                  在左侧输入文字，此处实时优雅呈现。
                  <br />
                  选中文字会自动弹出格式条，输入 <code>/</code> 可插入高级块。
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    onClick={onOpenTemplates}
                    className="px-3 py-1.5 rounded-lg bg-black/[0.045] dark:bg-white/[0.07] hover:bg-black/[0.08] text-[12px] font-medium text-[#1d1d1f] dark:text-[#e5e5ea] transition-colors"
                  >
                    使用模板
                  </button>
                  <button
                    onClick={() => setTableModalOpen(true)}
                    className="px-3 py-1.5 rounded-lg bg-black/[0.045] dark:bg-white/[0.07] hover:bg-black/[0.08] text-[12px] font-medium text-[#1d1d1f] dark:text-[#e5e5ea] transition-colors"
                  >
                    插入表格
                  </button>
                  <button
                    onClick={onOpenHelp}
                    className="px-3 py-1.5 rounded-lg bg-black/[0.045] dark:bg-white/[0.07] hover:bg-black/[0.08] text-[12px] font-medium text-[#1d1d1f] dark:text-[#e5e5ea] flex items-center gap-1 transition-colors"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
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
          <aside className="w-56 shrink-0 h-full overflow-y-auto border-l border-black/[0.07] dark:border-white/[0.07] bg-[#fafafa] dark:bg-[#1c1c1e] p-4 space-y-6">
            <div>
              <div className="text-[11px] font-semibold text-[#86868b] tracking-wide mb-2.5">
                文档大纲
              </div>
              {headings.length === 0 ? (
                <div className="text-[12px] text-[#86868b]">暂无标题（输入 # 创建）</div>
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
                      className="w-full text-left text-[12px] py-1.5 pr-2 rounded-md hover:bg-black/[0.05] dark:hover:bg-white/[0.07] text-[#3a3a3c] dark:text-[#d1d1d6] truncate block transition-colors"
                    >
                      {h.text}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-black/[0.07] dark:border-white/[0.07] pt-4">
              <div className="text-[11px] font-semibold text-[#86868b] tracking-wide mb-2.5 flex items-center justify-between">
                <span>反向链接</span>
                <span className="font-mono text-[10.5px]">{backlinks.length}</span>
              </div>
              {backlinks.length === 0 ? (
                <div className="text-[11.5px] text-[#86868b] leading-relaxed">
                  在其他笔记中写 <code>[[{note.title}]]</code> 即可建立双链。
                </div>
              ) : (
                <div className="space-y-1.5">
                  {backlinks.map((bl) => (
                    <button
                      key={bl.id}
                      onClick={() => onSelectNote(bl.id)}
                      className="w-full text-left p-2 rounded-lg bg-white dark:bg-[#2c2c2e] ring-1 ring-black/[0.06] dark:ring-white/[0.08] hover:ring-[#007AFF] transition-all"
                    >
                      <div className="text-[12px] font-medium text-[#1d1d1f] dark:text-white truncate">
                        {bl.title}
                      </div>
                      <div className="text-[11px] text-[#86868b] truncate mt-0.5">
                        {bl.summary || '点击跳转'}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Whisper-Quiet Apple Micro Footer */}
      <footer className="h-7 shrink-0 px-5 border-t border-black/[0.05] dark:border-white/[0.06] bg-white dark:bg-[#161618] flex items-center justify-between text-[11px] text-[#86868b]">
        <div className="flex items-center gap-2.5">
          <span className="tabular-nums">{note.wordCount.toLocaleString()} 字</span>
          <span>·</span>
          <span>{saving ? '正在保存...' : '已自动保存'}</span>
        </div>
        <div className="flex items-center gap-3">
          {stats && (
            <button
              onClick={onOpenSettings}
              className="hover:text-[#1d1d1f] dark:hover:text-white transition-colors"
            >
              SQLite {formatBytes(stats.snapshotDbBytes || stats.workingDbBytes)}
            </button>
          )}
          <button
            onClick={syncStatus.state === 'unconfigured' ? onOpenSettings : onSyncNow}
            className="hover:text-[#007AFF] transition-colors"
          >
            {syncStatus.state === 'syncing'
              ? '正在同步至 Git...'
              : syncStatus.state === 'synced'
                ? `Git 已同步 (${formatRelativeTime(syncStatus.lastSyncedAt)})`
                : syncStatus.state === 'pending'
                  ? '有更改待同步 · 点击同步'
                  : syncStatus.state === 'error'
                    ? '同步异常 · 点击查看'
                    : '绑定 Gitee / GitHub 同步'}
          </button>
        </div>
      </footer>

      {/* Floating Selection Format Bubble (Apple/Craft/Medium style!) */}
      {selectionBubble && !slashMenu && (
        <div
          style={{
            left: `${selectionBubble.x}px`,
            top: `${selectionBubble.y}px`,
            transform: 'translateX(-50%)'
          }}
          onMouseDown={(e) => e.preventDefault()}
          className="fixed z-50 px-1.5 py-1 rounded-xl bg-[#1d1d1f]/95 dark:bg-[#2c2c2e]/95 backdrop-blur-md text-white shadow-[0_10px_30px_rgba(0,0,0,0.28)] ring-1 ring-white/15 flex items-center gap-0.5"
        >
          <BubbleBtn title="二级标题" onClick={() => insertLinePrefix('## ')}>
            <span className="text-[11px] font-bold px-1">H2</span>
          </BubbleBtn>
          <div className="w-px h-3.5 bg-white/15 mx-0.5" />
          <BubbleBtn title="加粗 (⌘B)" onClick={() => insertSnippet('**', '**')}>
            <Bold className="w-3.5 h-3.5" />
          </BubbleBtn>
          <BubbleBtn title="斜体 (⌘I)" onClick={() => insertSnippet('*', '*')}>
            <Italic className="w-3.5 h-3.5" />
          </BubbleBtn>
          <BubbleBtn title="下划线" onClick={() => insertSnippet('<u>', '</u>')}>
            <Underline className="w-3.5 h-3.5" />
          </BubbleBtn>
          <BubbleBtn title="删除线" onClick={() => insertSnippet('~~', '~~')}>
            <Strikethrough className="w-3.5 h-3.5" />
          </BubbleBtn>
          <BubbleBtn title="高亮" onClick={() => insertSnippet('==', '==')}>
            <Highlighter className="w-3.5 h-3.5 text-[#FFD60A]" />
          </BubbleBtn>
          <BubbleBtn title="行内代码" onClick={() => insertSnippet('`', '`')}>
            <Code className="w-3.5 h-3.5" />
          </BubbleBtn>
          <BubbleBtn title="转为链接" onClick={() => insertSnippet('[', '](https://)')}>
            <LinkIcon className="w-3.5 h-3.5" />
          </BubbleBtn>
        </div>
      )}

      {/* Slash Command Floating Menu */}
      {slashMenu && filteredSlashCommands.length > 0 && (
        <div
          style={{ left: `${slashMenu.x}px`, top: `${slashMenu.y}px` }}
          className="fixed z-50 w-64 max-h-64 overflow-y-auto rounded-2xl bg-white/95 dark:bg-[#2c2c2e]/95 backdrop-blur-xl shadow-[0_14px_38px_rgba(0,0,0,0.2)] ring-1 ring-black/[0.08] dark:ring-white/[0.12] p-1.5"
        >
          <div className="px-2.5 py-1 text-[10px] font-medium text-[#86868b] flex justify-between">
            <span>插入块</span>
            <span>↑↓ · ↵</span>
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
                    ? 'bg-[#007AFF] text-white'
                    : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-white' : 'text-[#6e6e73] dark:text-[#98989d]'}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-medium truncate">{cmd.label}</div>
                  <div
                    className={`text-[10.5px] truncate ${
                      active ? 'text-white/80' : 'text-[#86868b]'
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
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-md flex items-center justify-center p-8 cursor-zoom-out"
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

const FmtBtn: React.FC<{
  title: string
  onClick: () => void
  children: React.ReactNode
}> = ({ title, onClick, children }) => (
  <button
    type="button"
    title={title}
    onClick={onClick}
    className="shrink-0 p-1.5 rounded-[6px] text-[#515154] dark:text-[#aeaeb2] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] hover:text-[#1d1d1f] dark:hover:text-white transition-colors"
  >
    {children}
  </button>
)

const BubbleBtn: React.FC<{
  title: string
  onClick: () => void
  children: React.ReactNode
}> = ({ title, onClick, children }) => (
  <button
    type="button"
    title={title}
    onClick={onClick}
    className="p-1.5 rounded-lg hover:bg-white/15 transition-colors flex items-center justify-center"
  >
    {children}
  </button>
)

const AppleMenuItem: React.FC<{
  icon: React.FC<{ className?: string }>
  label: string
  hint?: string
  onClick: () => void
}> = ({ icon: Icon, label, hint, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full px-2.5 py-1.5 rounded-lg text-left text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-[#007AFF] hover:text-white flex items-center gap-2.5 transition-colors group"
  >
    <Icon className="w-3.5 h-3.5 shrink-0 opacity-70 group-hover:opacity-100" />
    <span className="flex-1 truncate">{label}</span>
    {hint && (
      <span className="text-[10.5px] opacity-55 group-hover:opacity-90 font-mono">{hint}</span>
    )}
  </button>
)

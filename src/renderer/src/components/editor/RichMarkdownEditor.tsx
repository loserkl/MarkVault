import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react'
import { createPortal } from 'react-dom'
import { useEditor, EditorContent } from '@tiptap/react'
import {
  Heading1,
  Heading2,
  Heading3,
  FileCode,
  Table as TableIcon,
  CheckSquare,
  List,
  ListOrdered,
  MessageSquareQuote,
  Quote,
  Image as ImageIcon,
  Sigma,
  GitFork,
  ChevronsUpDown,
  Minus,
  Calendar,
  ExternalLink,
  Link2Off,
  Pencil,
  Check,
  X,
  Search,
  Plus,
  Trash2
} from 'lucide-react'
import type { Note } from '@shared/types'
import {
  type CalloutKind,
  looksLikeMarkdown,
  markdownToTiptapHtml,
  resolveVaultAssetUrl,
  serializeProseMirrorDocToMarkdown
} from './markdownBridge'
import { createRichEditorExtensions } from './richExtensions'
import { SelectionBubble } from './SelectionBubble'

export interface ActiveFormatState {
  h1: boolean
  h2: boolean
  h3: boolean
  bold: boolean
  italic: boolean
  underline: boolean
  highlight: boolean
  strike: boolean
  code: boolean
  blockquote: boolean
  bulletList: boolean
  orderedList: boolean
  taskList: boolean
}

export const EMPTY_FORMAT_STATE: ActiveFormatState = {
  h1: false,
  h2: false,
  h3: false,
  bold: false,
  italic: false,
  underline: false,
  highlight: false,
  strike: false,
  code: false,
  blockquote: false,
  bulletList: false,
  orderedList: false,
  taskList: false
}

export interface RichEditorHandle {
  focus: () => void
  undo: () => void
  redo: () => void
  toggleHeading: (level: 1 | 2 | 3) => void
  toggleBold: () => void
  toggleItalic: () => void
  toggleUnderline: () => void
  toggleHighlight: () => void
  toggleStrike: () => void
  toggleCode: () => void
  toggleBlockquote: () => void
  toggleBulletList: () => void
  toggleOrderedList: () => void
  toggleTaskList: () => void
  insertCodeBlock: (lang?: string) => void
  insertTable: (rows?: number, cols?: number) => void
  insertMarkdownBlock: (md: string) => void
  insertImage: (relPath: string, alt: string) => void
  insertCallout: (kind?: CalloutKind) => void
  insertMathBlock: () => void
  insertMermaidBlock: () => void
  insertDetailsBlock: () => void
  insertHorizontalRule: () => void
  insertText: (text: string) => void
  openLinkPrompt: () => void
  openWikiLinkPrompt: () => void
  openFind: () => void
  jumpToHeadingIndex: (index: number) => void
}

interface RichMarkdownEditorProps {
  note: Note
  isDark: boolean
  onChangeContent: (contentMd: string) => void
  onOpenWikiLink: (title: string) => void
  onOpenImageLightbox: (src: string) => void
  onPickImage: () => void
  onOpenTableModal: () => void
  onActiveFormatChange?: (state: ActiveFormatState) => void
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

interface RichSlashItem {
  id: string
  label: string
  desc: string
  keywords: string
  icon: React.ReactNode
  run: () => void
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const res = String(reader.result || '')
      resolve(res.includes(',') ? res.split(',')[1] : res)
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export const RichMarkdownEditor = forwardRef<RichEditorHandle, RichMarkdownEditorProps>(
  (
    {
      note,
      isDark,
      onChangeContent,
      onOpenWikiLink,
      onOpenImageLightbox,
      onPickImage,
      onOpenTableModal,
      onActiveFormatChange,
      onToast
    },
    ref
  ) => {
    const onChangeRef = useRef(onChangeContent)
    const onWikiRef = useRef(onOpenWikiLink)
    const onLightboxRef = useRef(onOpenImageLightbox)
    const onToastRef = useRef(onToast)
    const onFormatChangeRef = useRef(onActiveFormatChange)
    const isDarkRef = useRef(isDark)

    onChangeRef.current = onChangeContent
    onWikiRef.current = onOpenWikiLink
    onLightboxRef.current = onOpenImageLightbox
    onToastRef.current = onToast
    onFormatChangeRef.current = onActiveFormatChange
    isDarkRef.current = isDark

    const loadedNoteIdRef = useRef<string | null>(null)
    const lastEmittedMdRef = useRef<string>(note.contentMd)
    const editorWrapRef = useRef<HTMLDivElement | null>(null)

    const [bubblePos, setBubblePos] = useState<{ x: number; y: number } | null>(null)
    const [activeFormat, setActiveFormat] = useState<ActiveFormatState>(EMPTY_FORMAT_STATE)
    const [slashMenu, setSlashMenu] = useState<{
      from: number
      to: number
      query: string
      x: number
      y: number
      activeIdx: number
    } | null>(null)
    const slashMenuRef = useRef(slashMenu)
    slashMenuRef.current = slashMenu

    const [tableToolbarPos, setTableToolbarPos] = useState<{ x: number; y: number } | null>(null)
    const [linkPopover, setLinkPopover] = useState<{
      x: number
      y: number
      href: string
      editing: boolean
    } | null>(null)
    const [linkInput, setLinkInput] = useState('')
    const [wikiPromptOpen, setWikiPromptOpen] = useState(false)
    const [wikiInput, setWikiInput] = useState('')
    const [findOpen, setFindOpen] = useState(false)
    const [findQuery, setFindQuery] = useState('')
    const findInputRef = useRef<HTMLInputElement | null>(null)

    const extensions = useMemo(
      () =>
        createRichEditorExtensions({
          onOpenWikiLink: (title) => onWikiRef.current(title),
          onOpenImageLightbox: (src) => onLightboxRef.current(src),
          getIsDark: () => isDarkRef.current
        }),
      []
    )

    const uploadAndInsertImages = useCallback(
      async (
        files: File[],
        insertFn: (relPath: string, alt: string) => void
      ) => {
        const imgs = files.filter((f) => f.type.startsWith('image/'))
        if (imgs.length === 0) return
        let count = 0
        for (const file of imgs) {
          try {
            const b64 = await readFileAsBase64(file)
            const name = file.name || `paste-${Date.now()}.png`
            const att = await window.api.saveAttachmentBuffer(b64, name, file.type)
            insertFn(att.relPath, name)
            count++
          } catch (err) {
            onToastRef.current(
              `保存图片失败：${err instanceof Error ? err.message : String(err)}`,
              'error'
            )
          }
        }
        if (count > 0) {
          onToastRef.current(`已插入 ${count} 张图片`, 'success')
        }
      },
      []
    )

    const editor = useEditor({
      extensions,
      content: markdownToTiptapHtml(note.contentMd),
      editable: !note.isDeleted,
      editorProps: {
        attributes: {
          class: 'mv-rich-prosemirror focus:outline-none',
          spellcheck: 'false'
        },
        handlePaste: (view, event) => {
          const dt = event.clipboardData
          if (!dt) return false

          // 1. Image paste -> save directly to vault assets/
          const files = Array.from(dt.files).filter((f) => f.type.startsWith('image/'))
          if (files.length > 0) {
            event.preventDefault()
            void uploadAndInsertImages(files, (relPath, alt) => {
              editor
                ?.chain()
                .focus()
                .setImage({
                  src: resolveVaultAssetUrl(relPath),
                  alt
                })
                .updateAttributes('image', { rawSrc: relPath })
                .run()
            })
            return true
          }

          // 2. Smart Markdown paste (outside code blocks) -> convert directly to rich nodes
          const html = dt.getData('text/html')
          const text = dt.getData('text/plain')
          const inCodeBlock = view.state.selection.$from.parent.type.name === 'codeBlock'
          if (!html && text && !inCodeBlock && looksLikeMarkdown(text)) {
            event.preventDefault()
            editor?.commands.insertContent(markdownToTiptapHtml(text))
            return true
          }
          return false
        },
        handleDrop: (_view, event, _slice, moved) => {
          if (moved || !event.dataTransfer) return false
          const files = Array.from(event.dataTransfer.files).filter((f) =>
            f.type.startsWith('image/')
          )
          if (files.length === 0) return false
          event.preventDefault()
          void uploadAndInsertImages(files, (relPath, alt) => {
            editor
              ?.chain()
              .focus()
              .setImage({
                src: resolveVaultAssetUrl(relPath),
                alt
              })
              .updateAttributes('image', { rawSrc: relPath })
              .run()
          })
          return true
        },
        handleClick: (_view, _pos, event) => {
          const target = event.target as HTMLElement | null
          const linkEl = target?.closest<HTMLAnchorElement>('a.mv-rich-link')
          if (linkEl) {
            const href = linkEl.getAttribute('href') || ''
            if ((event.metaKey || event.ctrlKey) && /^https?:\/\//i.test(href)) {
              event.preventDefault()
              window.open(href, '_blank')
              return true
            }
            const rect = linkEl.getBoundingClientRect()
            setLinkInput(href)
            setLinkPopover({
              x: Math.max(160, Math.min(window.innerWidth - 160, rect.left + rect.width / 2)),
              y: rect.bottom + 8,
              href,
              editing: false
            })
            return true
          }
          setLinkPopover(null)
          return false
        }
      },
      onUpdate: ({ editor: ed }) => {
        const md = serializeProseMirrorDocToMarkdown(ed.state.doc)
        if (md !== lastEmittedMdRef.current) {
          lastEmittedMdRef.current = md
          onChangeRef.current(md)
        }
      }
    })

    // Sync active format state, selection bubble, slash command menu, and floating table toolbar
    const updateUiOverlays = useCallback(() => {
      if (!editor || editor.isDestroyed) return

      const fmt: ActiveFormatState = {
        h1: editor.isActive('heading', { level: 1 }),
        h2: editor.isActive('heading', { level: 2 }),
        h3: editor.isActive('heading', { level: 3 }),
        bold: editor.isActive('bold'),
        italic: editor.isActive('italic'),
        underline: editor.isActive('underline'),
        highlight: editor.isActive('highlight'),
        strike: editor.isActive('strike'),
        code: editor.isActive('code'),
        blockquote: editor.isActive('blockquote'),
        bulletList: editor.isActive('bulletList'),
        orderedList: editor.isActive('orderedList'),
        taskList: editor.isActive('taskList')
      }
      setActiveFormat(fmt)
      onFormatChangeRef.current?.(fmt)

      const { state, view } = editor
      const { from, to, empty, $from } = state.selection

      // Table floating toolbar
      if (editor.isEditable && editor.isActive('table')) {
        try {
          const domAt = view.domAtPos(from)
          const el =
            domAt.node.nodeType === 1
              ? (domAt.node as HTMLElement)
              : domAt.node.parentElement
          const tableEl = el?.closest('table')
          if (tableEl) {
            const rect = tableEl.getBoundingClientRect()
            const topY = Math.max(60, rect.top - 40)
            const centerX = Math.max(200, Math.min(window.innerWidth - 200, rect.left + rect.width / 2))
            setTableToolbarPos({ x: centerX, y: topY })
          } else {
            setTableToolbarPos(null)
          }
        } catch {
          setTableToolbarPos(null)
        }
      } else {
        setTableToolbarPos(null)
      }

      // Selection Bubble (only for non-empty text selection outside code blocks)
      const inCodeBlock = editor.isActive('codeBlock')
      if (!empty && editor.isEditable && !inCodeBlock) {
        setSlashMenu(null)
        try {
          const startCoords = view.coordsAtPos(from)
          const endCoords = view.coordsAtPos(to)
          const centerX = (startCoords.left + endCoords.right) / 2
          const clampedX = Math.max(170, Math.min(window.innerWidth - 170, centerX))
          const topY = startCoords.top > 110 ? startCoords.top - 44 : endCoords.bottom + 8
          setBubblePos({ x: clampedX, y: topY })
        } catch {
          setBubblePos(null)
        }
        return
      }
      setBubblePos(null)

      // Slash Command detection (/...)
      if (empty && editor.isEditable && !inCodeBlock && $from.parent.isTextblock) {
        const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc')
        const match = /(?:^|\s)(\/[^\s/]{0,20})$/.exec(textBefore)
        if (match) {
          const slashStr = match[1]
          const slashFrom = from - slashStr.length
          try {
            const coords = view.coordsAtPos(from)
            const clampedX = Math.min(coords.left, window.innerWidth - 280)
            const clampedY =
              coords.bottom + 280 > window.innerHeight ? coords.top - 270 : coords.bottom + 6
            setSlashMenu((prev) => ({
              from: slashFrom,
              to: from,
              query: slashStr.slice(1),
              x: Math.max(12, clampedX),
              y: Math.max(56, clampedY),
              activeIdx: prev && prev.from === slashFrom ? prev.activeIdx : 0
            }))
            return
          } catch {
            // ignore coords error
          }
        }
      }
      setSlashMenu(null)
    }, [editor])

    useEffect(() => {
      if (!editor) return
      editor.on('selectionUpdate', updateUiOverlays)
      editor.on('transaction', updateUiOverlays)
      return () => {
        editor.off('selectionUpdate', updateUiOverlays)
        editor.off('transaction', updateUiOverlays)
      }
    }, [editor, updateUiOverlays])

    // Sync note changes (switching notes or external reload / returning from source mode)
    useEffect(() => {
      if (!editor || editor.isDestroyed) return
      editor.setEditable(!note.isDeleted)

      const noteChanged = loadedNoteIdRef.current !== note.id
      const externalMdChanged = note.contentMd !== lastEmittedMdRef.current
      if (noteChanged || externalMdChanged) {
        loadedNoteIdRef.current = note.id
        lastEmittedMdRef.current = note.contentMd
        editor.commands.setContent(markdownToTiptapHtml(note.contentMd), { emitUpdate: false })
        setSlashMenu(null)
        setBubblePos(null)
        setLinkPopover(null)
      }
    }, [editor, note.id, note.contentMd, note.isDeleted])

    // Global editor shortcuts (Mod+Shift+C code block, Mod+Shift+H highlight, Mod+F find)
    useEffect(() => {
      if (!editor) return
      const onKeyDown = (e: KeyboardEvent) => {
        const mod = e.metaKey || e.ctrlKey
        if (mod && e.key.toLowerCase() === 'f') {
          e.preventDefault()
          setFindOpen(true)
          setTimeout(() => findInputRef.current?.focus(), 20)
          return
        }
        if (mod && e.shiftKey && e.key.toLowerCase() === 'c' && editor.isEditable) {
          e.preventDefault()
          editor.chain().focus().setCodeBlock({ language: 'ts' }).run()
          return
        }
        if (mod && e.shiftKey && e.key.toLowerCase() === 'h' && editor.isEditable) {
          e.preventDefault()
          editor.chain().focus().toggleHighlight().run()
          return
        }
        if (mod && e.key.toLowerCase() === 'l' && !e.shiftKey && editor.isEditable) {
          e.preventDefault()
          editor.chain().focus().toggleTaskList().run()
        }
      }
      const el = editorWrapRef.current
      el?.addEventListener('keydown', onKeyDown)
      return () => el?.removeEventListener('keydown', onKeyDown)
    }, [editor])

    // Slash commands list
    const slashItems = useMemo<RichSlashItem[]>(() => {
      if (!editor) return []
      const nowStr = () => {
        const d = new Date()
        const pad = (n: number) => String(n).padStart(2, '0')
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
      }
      return [
        {
          id: 'h1',
          label: '一级标题',
          desc: '大号文档主标题',
          keywords: 'h1 heading biaoti 标题 一级',
          icon: <Heading1 className="w-4 h-4" strokeWidth={1.75} />,
          run: () => editor.chain().focus().toggleHeading({ level: 1 }).run()
        },
        {
          id: 'h2',
          label: '二级标题',
          desc: '章节小标题',
          keywords: 'h2 heading biaoti 标题 二级',
          icon: <Heading2 className="w-4 h-4" strokeWidth={1.75} />,
          run: () => editor.chain().focus().toggleHeading({ level: 2 }).run()
        },
        {
          id: 'h3',
          label: '三级标题',
          desc: '子段落标题',
          keywords: 'h3 heading biaoti 标题 三级',
          icon: <Heading3 className="w-4 h-4" strokeWidth={1.75} />,
          run: () => editor.chain().focus().toggleHeading({ level: 3 }).run()
        },
        {
          id: 'code',
          label: '代码块',
          desc: '支持语言切换、一键复制与语法高亮',
          keywords: 'code daima 代码 编程',
          icon: <FileCode className="w-4 h-4" strokeWidth={1.75} />,
          run: () => editor.chain().focus().setCodeBlock({ language: 'ts' }).run()
        },
        {
          id: 'table',
          label: '表格',
          desc: '直接点单元格输入，支持增删行列',
          keywords: 'table biaoge 表格 矩阵',
          icon: <TableIcon className="w-4 h-4" strokeWidth={1.75} />,
          run: () =>
            editor
              .chain()
              .focus()
              .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
              .run()
        },
        {
          id: 'todo',
          label: '待办清单',
          desc: '可点击勾选的任务项',
          keywords: 'todo task daiban 待办 清单',
          icon: <CheckSquare className="w-4 h-4" strokeWidth={1.75} />,
          run: () => editor.chain().focus().toggleTaskList().run()
        },
        {
          id: 'ul',
          label: '无序列表',
          desc: '项目符号列表',
          keywords: 'list bullet liebiao 列表',
          icon: <List className="w-4 h-4" strokeWidth={1.75} />,
          run: () => editor.chain().focus().toggleBulletList().run()
        },
        {
          id: 'ol',
          label: '有序列表',
          desc: '数字编号步骤列表',
          keywords: 'ordered number youxu 有序 编号',
          icon: <ListOrdered className="w-4 h-4" strokeWidth={1.75} />,
          run: () => editor.chain().focus().toggleOrderedList().run()
        },
        {
          id: 'callout',
          label: '提示卡片',
          desc: '醒目的说明/提示/警告卡片',
          keywords: 'callout tip note tishi 提示 卡片',
          icon: <MessageSquareQuote className="w-4 h-4" strokeWidth={1.75} />,
          run: () =>
            editor
              .chain()
              .focus()
              .insertContent({
                type: 'callout',
                attrs: { kind: 'tip' },
                content: [{ type: 'paragraph' }]
              })
              .run()
        },
        {
          id: 'quote',
          label: '引用块',
          desc: '摘录段落或备注说明',
          keywords: 'quote yinyong 引用',
          icon: <Quote className="w-4 h-4" strokeWidth={1.75} />,
          run: () => editor.chain().focus().toggleBlockquote().run()
        },
        {
          id: 'image',
          label: '插入图片',
          desc: '从本地选择图片，支持粘贴截图',
          keywords: 'image img tupian 图片 截图',
          icon: <ImageIcon className="w-4 h-4" strokeWidth={1.75} />,
          run: () => onPickImage()
        },
        {
          id: 'math',
          label: '数学公式',
          desc: '可视化 KaTeX 公式卡片',
          keywords: 'math latex gongshi 公式 数学',
          icon: <Sigma className="w-4 h-4" strokeWidth={1.75} />,
          run: () =>
            editor
              .chain()
              .focus()
              .insertContent({ type: 'mathBlock', attrs: { latex: '' } })
              .run()
        },
        {
          id: 'mermaid',
          label: 'Mermaid 流程图',
          desc: '可视化流程图与架构图',
          keywords: 'mermaid diagram liucheng 流程图 图表',
          icon: <GitFork className="w-4 h-4" strokeWidth={1.75} />,
          run: () =>
            editor
              .chain()
              .focus()
              .insertContent({
                type: 'mermaidBlock',
                attrs: { code: 'flowchart LR\n    A["开始"] --> B["处理"] --> C["完成"]' }
              })
              .run()
        },
        {
          id: 'details',
          label: '折叠详情块',
          desc: '可点击展开/收起的折叠面板',
          keywords: 'details toggle zhedie 折叠 详情',
          icon: <ChevronsUpDown className="w-4 h-4" strokeWidth={1.75} />,
          run: () =>
            editor
              .chain()
              .focus()
              .insertContent({
                type: 'detailsBlock',
                attrs: { summary: '点击展开详情' },
                content: [{ type: 'paragraph' }]
              })
              .run()
        },
        {
          id: 'hr',
          label: '分割线',
          desc: '插入水平分割线',
          keywords: 'hr divider fengexian 分割线',
          icon: <Minus className="w-4 h-4" strokeWidth={1.75} />,
          run: () => editor.chain().focus().setHorizontalRule().run()
        },
        {
          id: 'date',
          label: '当前日期时间',
          desc: '插入当前时间戳',
          keywords: 'date time riqi 日期 时间',
          icon: <Calendar className="w-4 h-4" strokeWidth={1.75} />,
          run: () => editor.chain().focus().insertContent(nowStr()).run()
        }
      ]
    }, [editor, onPickImage])

    const filteredSlashItems = useMemo(() => {
      if (!slashMenu) return []
      const q = slashMenu.query.trim().toLowerCase()
      if (!q) return slashItems
      return slashItems.filter(
        (c) =>
          c.label.toLowerCase().includes(q) ||
          c.keywords.toLowerCase().includes(q) ||
          c.desc.toLowerCase().includes(q)
      )
    }, [slashMenu, slashItems])

    const filteredSlashRef = useRef(filteredSlashItems)
    filteredSlashRef.current = filteredSlashItems

    const executeSlashItem = useCallback(
      (item: RichSlashItem) => {
        const menu = slashMenuRef.current
        if (!editor || !menu) return
        editor.chain().focus().deleteRange({ from: menu.from, to: menu.to }).run()
        setSlashMenu(null)
        item.run()
      },
      [editor]
    )

    // Keyboard navigation for Slash Menu
    useEffect(() => {
      if (!slashMenu) return
      const onKey = (e: KeyboardEvent) => {
        const list = filteredSlashRef.current
        if (list.length === 0) {
          if (e.key === 'Escape') setSlashMenu(null)
          return
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault()
          e.stopPropagation()
          setSlashMenu((prev) =>
            prev ? { ...prev, activeIdx: (prev.activeIdx + 1) % list.length } : null
          )
        } else if (e.key === 'ArrowUp') {
          e.preventDefault()
          e.stopPropagation()
          setSlashMenu((prev) =>
            prev
              ? { ...prev, activeIdx: (prev.activeIdx - 1 + list.length) % list.length }
              : null
          )
        } else if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault()
          e.stopPropagation()
          const chosen = list[Math.min(slashMenuRef.current?.activeIdx ?? 0, list.length - 1)]
          if (chosen) executeSlashItem(chosen)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          setSlashMenu(null)
        }
      }
      window.addEventListener('keydown', onKey, true)
      return () => window.removeEventListener('keydown', onKey, true)
    }, [Boolean(slashMenu), executeSlashItem])

    const openLinkEditor = useCallback(() => {
      if (!editor) return
      const existingHref = String(editor.getAttributes('link').href || '')
      setLinkInput(existingHref || 'https://')
      try {
        const coords = editor.view.coordsAtPos(editor.state.selection.from)
        setLinkPopover({
          x: Math.max(170, Math.min(window.innerWidth - 170, coords.left)),
          y: coords.bottom + 10,
          href: existingHref,
          editing: true
        })
      } catch {
        setLinkPopover({
          x: window.innerWidth / 2,
          y: 140,
          href: existingHref,
          editing: true
        })
      }
    }, [editor])

    useImperativeHandle(
      ref,
      () => ({
        focus: () => editor?.commands.focus(),
        undo: () => editor?.chain().focus().undo().run(),
        redo: () => editor?.chain().focus().redo().run(),
        toggleHeading: (level) => editor?.chain().focus().toggleHeading({ level }).run(),
        toggleBold: () => editor?.chain().focus().toggleBold().run(),
        toggleItalic: () => editor?.chain().focus().toggleItalic().run(),
        toggleUnderline: () => editor?.chain().focus().toggleUnderline().run(),
        toggleHighlight: () => editor?.chain().focus().toggleHighlight().run(),
        toggleStrike: () => editor?.chain().focus().toggleStrike().run(),
        toggleCode: () => editor?.chain().focus().toggleCode().run(),
        toggleBlockquote: () => editor?.chain().focus().toggleBlockquote().run(),
        toggleBulletList: () => editor?.chain().focus().toggleBulletList().run(),
        toggleOrderedList: () => editor?.chain().focus().toggleOrderedList().run(),
        toggleTaskList: () => editor?.chain().focus().toggleTaskList().run(),
        insertCodeBlock: (lang = 'ts') =>
          editor?.chain().focus().setCodeBlock({ language: lang }).run(),
        insertTable: (rows = 3, cols = 3) =>
          editor?.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run(),
        insertMarkdownBlock: (md) => {
          editor?.chain().focus().insertContent(markdownToTiptapHtml(md)).run()
        },
        insertImage: (relPath, alt) => {
          editor
            ?.chain()
            .focus()
            .setImage({ src: resolveVaultAssetUrl(relPath), alt })
            .updateAttributes('image', { rawSrc: relPath })
            .run()
        },
        insertCallout: (kind = 'tip') =>
          editor
            ?.chain()
            .focus()
            .insertContent({
              type: 'callout',
              attrs: { kind },
              content: [{ type: 'paragraph' }]
            })
            .run(),
        insertMathBlock: () =>
          editor
            ?.chain()
            .focus()
            .insertContent({ type: 'mathBlock', attrs: { latex: '' } })
            .run(),
        insertMermaidBlock: () =>
          editor
            ?.chain()
            .focus()
            .insertContent({
              type: 'mermaidBlock',
              attrs: { code: 'flowchart LR\n    A["开始"] --> B["完成"]' }
            })
            .run(),
        insertDetailsBlock: () =>
          editor
            ?.chain()
            .focus()
            .insertContent({
              type: 'detailsBlock',
              attrs: { summary: '点击展开详情' },
              content: [{ type: 'paragraph' }]
            })
            .run(),
        insertHorizontalRule: () => editor?.chain().focus().setHorizontalRule().run(),
        insertText: (text) => editor?.chain().focus().insertContent(text).run(),
        openLinkPrompt: openLinkEditor,
        openWikiLinkPrompt: () => {
          setWikiInput('')
          setWikiPromptOpen(true)
        },
        openFind: () => {
          setFindOpen(true)
          setTimeout(() => findInputRef.current?.focus(), 20)
        },
        jumpToHeadingIndex: (index) => {
          const headings = editorWrapRef.current?.querySelectorAll<HTMLElement>(
            '.mv-rich-prosemirror h1, .mv-rich-prosemirror h2, .mv-rich-prosemirror h3, .mv-rich-prosemirror h4, .mv-rich-prosemirror h5, .mv-rich-prosemirror h6'
          )
          const target = headings?.[index]
          if (target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }
        }
      }),
      [editor, openLinkEditor]
    )

    const applyLink = () => {
      if (!editor) return
      const url = linkInput.trim()
      if (!url) {
        editor.chain().focus().extendMarkRange('link').unsetLink().run()
      } else {
        const finalUrl = /^https?:\/\/|^mailto:/i.test(url) ? url : `https://${url}`
        if (editor.state.selection.empty && !editor.isActive('link')) {
          editor
            .chain()
            .focus()
            .insertContent(`<a href="${finalUrl}">${finalUrl}</a>`)
            .run()
        } else {
          editor.chain().focus().extendMarkRange('link').setLink({ href: finalUrl }).run()
        }
      }
      setLinkPopover(null)
    }

    const runFind = (backwards = false) => {
      const q = findQuery.trim()
      if (!q) return
      // Native browser incremental find highlights and scrolls right to the match in Electron
      ;(window as unknown as { find?: (...args: unknown[]) => boolean }).find?.(
        q,
        false,
        backwards,
        true,
        false,
        false,
        false
      )
    }

    return (
      <div
        ref={editorWrapRef}
        onClick={(e) => {
          // Clicking empty canvas below text focuses editor cleanly at end
          if (e.target === e.currentTarget && editor && !note.isDeleted) {
            editor.commands.focus('end')
          }
        }}
        className="mv-rich-scroll flex-1 min-w-0 h-full overflow-y-auto bg-window relative cursor-text"
      >
        {/* Clean Floating Find Bar (Cmd+F) */}
        {findOpen && (
          <div className="sticky top-3 z-20 flex justify-end px-6 pointer-events-none">
            <div className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-popover backdrop-blur-md border border-separator-strong shadow-popover">
              <Search className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
              <input
                ref={findInputRef}
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    runFind(e.shiftKey)
                  } else if (e.key === 'Escape') {
                    setFindOpen(false)
                    editor?.commands.focus()
                  }
                }}
                placeholder="在当前笔记中查找…"
                className="w-44 text-footnote bg-transparent text-primary placeholder:text-tertiary focus:outline-none select-text"
              />
              <button
                type="button"
                onClick={() => runFind(true)}
                className="px-1.5 py-0.5 rounded-sm text-caption text-secondary hover:bg-subtle hover:text-primary"
              >
                上一个
              </button>
              <button
                type="button"
                onClick={() => runFind(false)}
                className="px-1.5 py-0.5 rounded-sm text-caption text-secondary hover:bg-subtle hover:text-primary"
              >
                下一个
              </button>
              <button
                type="button"
                aria-label="关闭查找"
                onClick={() => {
                  setFindOpen(false)
                  editor?.commands.focus()
                }}
                className="p-0.5 rounded-sm text-secondary hover:bg-subtle hover:text-primary"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </div>
          </div>
        )}

        {/* Centered Apple Reading/Writing Canvas */}
        <div className="max-w-[760px] w-full mx-auto px-8 pt-6 pb-40">
          <EditorContent editor={editor} />
        </div>

        {/* Floating Selection Formatting Bubble */}
        <SelectionBubble
          position={slashMenu || linkPopover ? null : bubblePos}
          active={activeFormat}
          onToggleHeading={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
          onToggleBold={() => editor?.chain().focus().toggleBold().run()}
          onToggleItalic={() => editor?.chain().focus().toggleItalic().run()}
          onToggleUnderline={() => editor?.chain().focus().toggleUnderline().run()}
          onToggleStrike={() => editor?.chain().focus().toggleStrike().run()}
          onToggleHighlight={() => editor?.chain().focus().toggleHighlight().run()}
          onToggleCode={() => editor?.chain().focus().toggleCode().run()}
          onOpenLink={openLinkEditor}
        />

        {/* Floating Visual Table Controls when cursor is inside a table */}
        {tableToolbarPos &&
          editor &&
          createPortal(
            <div
              style={{
                left: `${tableToolbarPos.x}px`,
                top: `${tableToolbarPos.y}px`,
                transform: 'translateX(-50%)'
              }}
              onMouseDown={(e) => e.preventDefault()}
              className="fixed z-[80] px-1.5 py-1 rounded-lg bg-popover backdrop-blur-md border border-separator-strong shadow-popover flex items-center gap-0.5 text-caption select-none mv-animate-in"
            >
              <button
                type="button"
                onClick={() => editor.chain().focus().addRowBefore().run()}
                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-sm text-secondary hover:bg-subtle hover:text-primary"
              >
                <Plus className="w-3 h-3" strokeWidth={2} />
                <span>上行</span>
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().addRowAfter().run()}
                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-sm text-secondary hover:bg-subtle hover:text-primary"
              >
                <Plus className="w-3 h-3" strokeWidth={2} />
                <span>下行</span>
              </button>
              <div className="w-px h-3.5 bg-separator mx-0.5" />
              <button
                type="button"
                onClick={() => editor.chain().focus().addColumnBefore().run()}
                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-sm text-secondary hover:bg-subtle hover:text-primary"
              >
                <Plus className="w-3 h-3" strokeWidth={2} />
                <span>左列</span>
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().addColumnAfter().run()}
                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-sm text-secondary hover:bg-subtle hover:text-primary"
              >
                <Plus className="w-3 h-3" strokeWidth={2} />
                <span>右列</span>
              </button>
              <div className="w-px h-3.5 bg-separator mx-0.5" />
              <button
                type="button"
                onClick={() => editor.chain().focus().deleteRow().run()}
                className="px-2 py-1 rounded-sm text-secondary hover:bg-danger-soft hover:text-danger"
              >
                删行
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().deleteColumn().run()}
                className="px-2 py-1 rounded-sm text-secondary hover:bg-danger-soft hover:text-danger"
              >
                删列
              </button>
              <button
                type="button"
                aria-label="删除表格"
                onClick={() => editor.chain().focus().deleteTable().run()}
                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-sm text-danger hover:bg-danger-soft"
              >
                <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                <span>删表</span>
              </button>
              <div className="w-px h-3.5 bg-separator mx-0.5" />
              <button
                type="button"
                onClick={onOpenTableModal}
                className="px-2 py-1 rounded-sm text-accent hover:bg-accent-soft font-medium"
              >
                新建表格
              </button>
            </div>,
            document.body
          )}

        {/* Slash Command Menu Portal */}
        {slashMenu &&
          filteredSlashItems.length > 0 &&
          createPortal(
            <div
              style={{ left: `${slashMenu.x}px`, top: `${slashMenu.y}px` }}
              onMouseDown={(e) => e.preventDefault()}
              className="fixed z-[85] w-64 max-h-72 overflow-y-auto rounded-lg bg-popover backdrop-blur-md border border-separator-strong shadow-popover p-1 mv-animate-in"
            >
              <div className="px-2 py-1 text-caption font-medium text-secondary flex items-center justify-between">
                <span>插入内容块</span>
                <span className="font-mono text-tertiary">↑↓ · ↵</span>
              </div>
              {filteredSlashItems.map((cmd, idx) => {
                const isActive = idx === slashMenu.activeIdx
                return (
                  <button
                    key={cmd.id}
                    type="button"
                    onMouseEnter={() =>
                      setSlashMenu((prev) => (prev ? { ...prev, activeIdx: idx } : null))
                    }
                    onClick={() => executeSlashItem(cmd)}
                    className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-md text-left transition-colors ${
                      isActive ? 'bg-accent text-on-accent' : 'text-primary hover:bg-subtle'
                    }`}
                  >
                    <span
                      className={`w-7 h-7 rounded-sm flex items-center justify-center shrink-0 ${
                        isActive ? 'bg-on-accent/15 text-on-accent' : 'bg-subtle text-secondary'
                      }`}
                    >
                      {cmd.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-body font-medium truncate">{cmd.label}</span>
                      <span
                        className={`block text-caption truncate ${
                          isActive ? 'text-on-accent/80' : 'text-secondary'
                        }`}
                      >
                        {cmd.desc}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>,
            document.body
          )}

        {/* Inline Link Popover */}
        {linkPopover &&
          createPortal(
            <div
              style={{
                left: `${linkPopover.x}px`,
                top: `${linkPopover.y}px`,
                transform: 'translateX(-50%)'
              }}
              className="fixed z-[88] px-2.5 py-2 rounded-lg bg-popover backdrop-blur-md border border-separator-strong shadow-popover flex items-center gap-1.5 mv-animate-in"
            >
              {linkPopover.editing ? (
                <>
                  <input
                    autoFocus
                    value={linkInput}
                    onChange={(e) => setLinkInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        applyLink()
                      } else if (e.key === 'Escape') {
                        setLinkPopover(null)
                        editor?.commands.focus()
                      }
                    }}
                    placeholder="https://example.com"
                    className="w-56 h-7 px-2 rounded-sm border border-accent bg-window text-footnote text-primary focus:outline-none select-text"
                  />
                  <button
                    type="button"
                    aria-label="确认链接"
                    onClick={applyLink}
                    className="h-7 px-2 rounded-sm bg-accent text-on-accent text-caption font-medium inline-flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>确定</span>
                  </button>
                  <button
                    type="button"
                    aria-label="取消"
                    onClick={() => setLinkPopover(null)}
                    className="h-7 w-7 rounded-sm text-secondary hover:bg-subtle flex items-center justify-center"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                </>
              ) : (
                <>
                  <span className="max-w-[200px] truncate text-caption text-secondary">
                    {linkPopover.href}
                  </span>
                  {/^https?:\/\//i.test(linkPopover.href) && (
                    <button
                      type="button"
                      onClick={() => {
                        window.open(linkPopover.href, '_blank')
                        setLinkPopover(null)
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-sm text-caption text-accent hover:bg-accent-soft"
                    >
                      <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                      <span>打开</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setLinkPopover((p) => (p ? { ...p, editing: true } : null))
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-sm text-caption text-secondary hover:bg-subtle hover:text-primary"
                  >
                    <Pencil className="w-3 h-3" strokeWidth={1.75} />
                    <span>编辑</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      editor?.chain().focus().extendMarkRange('link').unsetLink().run()
                      setLinkPopover(null)
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-sm text-caption text-danger hover:bg-danger-soft"
                  >
                    <Link2Off className="w-3 h-3" strokeWidth={1.75} />
                    <span>移除</span>
                  </button>
                </>
              )}
            </div>,
            document.body
          )}

        {/* Inline WikiLink Prompt */}
        {wikiPromptOpen &&
          createPortal(
            <div
              onClick={() => setWikiPromptOpen(false)}
              className="fixed inset-0 z-[90] bg-overlay/40 flex items-center justify-center p-4"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-80 rounded-xl bg-popover backdrop-blur-md border border-separator-strong shadow-modal p-4 space-y-3 mv-animate-in"
              >
                <div className="text-headline text-primary">插入双链笔记</div>
                <input
                  autoFocus
                  value={wikiInput}
                  onChange={(e) => setWikiInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && wikiInput.trim()) {
                      e.preventDefault()
                      editor
                        ?.chain()
                        .focus()
                        .insertContent({ type: 'wikiLink', attrs: { title: wikiInput.trim() } })
                        .run()
                      setWikiPromptOpen(false)
                    } else if (e.key === 'Escape') {
                      setWikiPromptOpen(false)
                    }
                  }}
                  placeholder="输入目标笔记标题…"
                  className="w-full h-8 px-2.5 rounded-md border border-separator-strong bg-window text-body text-primary focus:outline-none focus:border-accent select-text"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setWikiPromptOpen(false)}
                    className="px-3 py-1 rounded-md text-footnote text-secondary hover:bg-subtle"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={!wikiInput.trim()}
                    onClick={() => {
                      if (!wikiInput.trim()) return
                      editor
                        ?.chain()
                        .focus()
                        .insertContent({ type: 'wikiLink', attrs: { title: wikiInput.trim() } })
                        .run()
                      setWikiPromptOpen(false)
                    }}
                    className="px-3 py-1 rounded-md bg-accent text-on-accent text-footnote font-medium disabled:opacity-40"
                  >
                    插入
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )}
      </div>
    )
  }
)
RichMarkdownEditor.displayName = 'RichMarkdownEditor'

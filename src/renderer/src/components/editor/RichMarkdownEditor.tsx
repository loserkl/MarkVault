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
import { EditorState, TextSelection } from '@tiptap/pm/state'
import {
  Heading1,
  Heading2,
  Heading3,
  FileCode,
  CornerDownLeft,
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
  Trash2,
  AlignLeft,
  AlignCenter,
  AlignRight,
  FileSymlink
} from 'lucide-react'
import type { Note, NoteSummary } from '@shared/types'
import { sanitizeNoteHtml } from '@shared/noteHtml'
import {
  type CalloutKind,
  looksLikeMarkdown,
  markdownToTiptapHtml,
  resolveVaultAssetUrl,
  serializeProseMirrorDocToMarkdown
} from './markdownBridge'
import {
  activeBlockFocusPluginKey,
  createRichEditorExtensions,
  EditorThemeContext,
  findHighlightPluginKey
} from './richExtensions'
import {
  focusOrAppendTrailingParagraph,
  focusViewWithoutScroll,
  getActiveTableColumnAlignment,
  handleContainerModEnter,
  insertContainerCard,
  setTableColumnAlignment
} from './blockKeymap'
import { usePresence } from '../../hooks/usePresence'
import { registerEditorContentFlusher } from './nodeViewDraft'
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
  getMarkdown: () => string
  replaceFullMarkdown: (md: string) => void
}

interface RichMarkdownEditorProps {
  note: Note
  isDark: boolean
  showFormatBar?: boolean
  typewriterMode?: boolean
  paragraphFocus?: boolean
  onDirty?: () => void
  onChangeContent: (contentMd: string) => void
  onOpenWikiLink: (title: string) => void
  onOpenImageLightbox: (src: string) => void
  onPickImage: () => void
  onOpenTableModal: () => void
  onActiveFormatChange?: (state: ActiveFormatState) => void
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

function sameActiveFormat(a: ActiveFormatState, b: ActiveFormatState): boolean {
  return (
    a.h1 === b.h1 &&
    a.h2 === b.h2 &&
    a.h3 === b.h3 &&
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.highlight === b.highlight &&
    a.strike === b.strike &&
    a.code === b.code &&
    a.blockquote === b.blockquote &&
    a.bulletList === b.bulletList &&
    a.orderedList === b.orderedList &&
    a.taskList === b.taskList
  )
}

function samePoint(
  a: { x: number; y: number } | null,
  b: { x: number; y: number } | null
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1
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
      showFormatBar = false,
      typewriterMode = false,
      paragraphFocus = false,
      onDirty,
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
    const onDirtyRef = useRef(onDirty)
    const onWikiRef = useRef(onOpenWikiLink)
    const onLightboxRef = useRef(onOpenImageLightbox)
    const onToastRef = useRef(onToast)
    const onFormatChangeRef = useRef(onActiveFormatChange)
    const showFormatBarRef = useRef(showFormatBar)
    const typewriterModeRef = useRef(typewriterMode)

    onChangeRef.current = onChangeContent
    onDirtyRef.current = onDirty
    onWikiRef.current = onOpenWikiLink
    onLightboxRef.current = onOpenImageLightbox
    onToastRef.current = onToast
    onFormatChangeRef.current = onActiveFormatChange
    showFormatBarRef.current = showFormatBar
    typewriterModeRef.current = typewriterMode

    // Initialize to current note so first mount never triggers duplicate setContent or spurious updates
    const loadedNoteIdRef = useRef<string>(note.id)
    const lastEmittedMdRef = useRef<string>(note.contentMd)
    const recentEmittedMdRef = useRef<Set<string>>(new Set([note.contentMd]))
    const syncingExternalRef = useRef<boolean>(false)
    const hasPendingSerializeRef = useRef<boolean>(false)
    const serializeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const isPointerDraggingRef = useRef<boolean>(false)
    const pointerDownInfoRef = useRef<{
      x: number
      y: number
      startedInEmptySpace: boolean
    } | null>(null)
    const paragraphFocusRef = useRef<boolean>(paragraphFocus)
    paragraphFocusRef.current = paragraphFocus
    const editorRef = useRef<ReturnType<typeof useEditor>>(null)
    const editorWrapRef = useRef<HTMLDivElement | null>(null)
    const canvasRef = useRef<HTMLDivElement | null>(null)
    const slashMenuElRef = useRef<HTMLDivElement | null>(null)
    const wikiMenuElRef = useRef<HTMLDivElement | null>(null)
    const linkPopoverElRef = useRef<HTMLDivElement | null>(null)

    const [bubblePos, setBubblePos] = useState<{ x: number; y: number } | null>(null)
    const bubblePosRef = useRef(bubblePos)
    bubblePosRef.current = bubblePos

    const [activeFormat, setActiveFormat] = useState<ActiveFormatState>(EMPTY_FORMAT_STATE)
    const lastFormatRef = useRef<ActiveFormatState>(EMPTY_FORMAT_STATE)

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

    const [wikiMenu, setWikiMenu] = useState<{
      from: number
      to: number
      query: string
      x: number
      y: number
      activeIdx: number
    } | null>(null)
    const wikiMenuRef = useRef(wikiMenu)
    wikiMenuRef.current = wikiMenu

    const [wikiCandidates, setWikiCandidates] = useState<NoteSummary[]>([])
    const wikiCandidatesLoadedAtRef = useRef<number>(0)

    const [tableToolbarPos, setTableToolbarPos] = useState<{ x: number; y: number } | null>(null)
    const tableToolbarPosRef = useRef(tableToolbarPos)
    tableToolbarPosRef.current = tableToolbarPos

    const [tableAlign, setTableAlign] = useState<'left' | 'center' | 'right' | null>(null)
    const tableAlignRef = useRef(tableAlign)
    tableAlignRef.current = tableAlign

    const [linkPopover, setLinkPopover] = useState<{
      x: number
      y: number
      href: string
      editing: boolean
      pos?: number
    } | null>(null)
    const linkPopoverRef = useRef(linkPopover)
    linkPopoverRef.current = linkPopover

    const [linkInput, setLinkInput] = useState('')
    const linkInputRef = useRef<HTMLInputElement | null>(null)
    const [wikiPromptOpen, setWikiPromptOpen] = useState(false)
    const [wikiInput, setWikiInput] = useState('')
    const [wikiPromptIdx, setWikiPromptIdx] = useState(0)

    useEffect(() => {
      if (!linkPopover?.editing) return
      const raf = requestAnimationFrame(() => {
        linkInputRef.current?.focus({ preventScroll: true })
        linkInputRef.current?.select()
      })
      return () => cancelAnimationFrame(raf)
    }, [linkPopover?.editing])

    const ensureWikiCandidates = useCallback(() => {
      // Refresh vault note list at most once every 5s when [[ menu or prompt opens
      if (Date.now() - wikiCandidatesLoadedAtRef.current < 5000) return
      wikiCandidatesLoadedAtRef.current = Date.now()
      void window.api
        ?.listNotes?.({ sortBy: 'updated_at', sortDir: 'desc' })
        .then((list) => {
          if (Array.isArray(list)) setWikiCandidates(list)
        })
        .catch(() => undefined)
    }, [])

    // Scoped ProseMirror Find state (never touches sidebar or deletes text)
    const [findOpen, setFindOpen] = useState(false)
    const [findQuery, setFindQuery] = useState('')
    const [findMatchInfo, setFindMatchInfo] = useState<{ current: number; total: number }>({
      current: 0,
      total: 0
    })
    const findInputRef = useRef<HTMLInputElement | null>(null)
    const findPresence = usePresence(findOpen, 145)

    useEffect(() => {
      if (!findOpen) return
      const raf = requestAnimationFrame(() => {
        findInputRef.current?.focus({ preventScroll: true })
        findInputRef.current?.select()
      })
      return () => cancelAnimationFrame(raf)
    }, [findOpen])

    const openFindBar = useCallback(() => {
      setFindOpen(true)
      findInputRef.current?.focus({ preventScroll: true })
      findInputRef.current?.select()
    }, [])

    const extensions = useMemo(
      () =>
        createRichEditorExtensions({
          onOpenWikiLink: (title) => onWikiRef.current(title),
          onOpenImageLightbox: (src) => onLightboxRef.current(src),
          onToast: (m, k) => onToastRef.current(m, k)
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

    const recordEmittedMd = useCallback((md: string) => {
      lastEmittedMdRef.current = md
      const set = recentEmittedMdRef.current
      set.add(md)
      if (set.size > 8) {
        const oldest = set.values().next().value
        if (oldest !== undefined) set.delete(oldest)
      }
    }, [])

    const flushSerializedMarkdown = useCallback(() => {
      if (serializeTimerRef.current) {
        clearTimeout(serializeTimerRef.current)
        serializeTimerRef.current = null
      }
      if (!hasPendingSerializeRef.current) return
      hasPendingSerializeRef.current = false
      const ed = editorRef.current
      if (!ed || ed.isDestroyed) return
      const md = serializeProseMirrorDocToMarkdown(ed.state.doc)
      if (md !== lastEmittedMdRef.current) {
        recordEmittedMd(md)
        onChangeRef.current(md)
      }
    }, [recordEmittedMd])

    useEffect(() => {
      const unregister = registerEditorContentFlusher(flushSerializedMarkdown)
      return () => {
        unregister()
        if (serializeTimerRef.current) {
          clearTimeout(serializeTimerRef.current)
          serializeTimerRef.current = null
        }
      }
    }, [flushSerializedMarkdown])

    // Capture initial HTML & editorProps ONCE with stable references!
    // CRITICAL (@tiptap/react v3): If `content` or `editorProps` changes reference on re-render,
    // Tiptap's EditorInstanceManager calls `editor.setOptions()` -> `view.setProps()` + `view.updateState()`
    // mid-selection, which cancels Chromium's active drag selection or snaps it back to collapsed!
    const initialHtml = useMemo(
      () => markdownToTiptapHtml(note.contentMd),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      []
    )

    const editorProps = useMemo(
      () => ({
        attributes: {
          class: 'mv-rich-prosemirror focus:outline-none',
          spellcheck: 'false'
        },
        transformPastedHTML: (html: string) => sanitizeNoteHtml(html, { vaultPreview: true }),
        handlePaste: (view: import('@tiptap/pm/view').EditorView, event: ClipboardEvent) => {
          const dt = event.clipboardData
          if (!dt) return false

          const files = Array.from(dt.files).filter((f) => f.type.startsWith('image/'))
          if (files.length > 0) {
            event.preventDefault()
            void uploadAndInsertImages(files, (relPath, alt) => {
              editorRef.current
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

          const html = dt.getData('text/html')
          const text = dt.getData('text/plain')
          const inCodeBlock = view.state.selection.$from.parent.type.name === 'codeBlock'
          if (!html && text && !inCodeBlock && looksLikeMarkdown(text)) {
            event.preventDefault()
            editorRef.current?.commands.insertContent(markdownToTiptapHtml(text))
            return true
          }
          return false
        },
        handleDrop: (
          _view: import('@tiptap/pm/view').EditorView,
          event: DragEvent,
          _slice: import('@tiptap/pm/model').Slice,
          moved: boolean
        ) => {
          if (moved || !event.dataTransfer) return false
          const files = Array.from(event.dataTransfer.files).filter((f) =>
            f.type.startsWith('image/')
          )
          if (files.length === 0) return false
          event.preventDefault()
          void uploadAndInsertImages(files, (relPath, alt) => {
            editorRef.current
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
        handleClick: (
          view: import('@tiptap/pm/view').EditorView,
          pos: number,
          event: MouseEvent
        ) => {
          // Never collapse a text range selection when a mouse drag finishes over a link!
          const domSel = window.getSelection()
          if (!view.state.selection.empty || (domSel && !domSel.isCollapsed)) {
            return false
          }
          const target = event.target as HTMLElement | null
          const linkEl = target?.closest<HTMLAnchorElement>('a.mv-rich-link')
          if (linkEl) {
            const href = linkEl.getAttribute('href') || ''
            if ((event.metaKey || event.ctrlKey) && /^(https?:\/\/|mailto:)/i.test(href)) {
              event.preventDefault()
              window.open(href, '_blank')
              return true
            }
            // Move selection directly onto the clicked link so Edit/Remove ALWAYS target this exact link!
            editorRef.current?.commands.setTextSelection(pos)
            const rect = linkEl.getBoundingClientRect()
            setLinkInput(href)
            setLinkPopover({
              x: Math.max(170, Math.min(window.innerWidth - 170, rect.left + rect.width / 2)),
              y: rect.bottom + 8,
              href,
              editing: false,
              pos
            })
            return true
          }
          setLinkPopover(null)
          return false
        }
      }),
      [uploadAndInsertImages]
    )

    const editor = useEditor({
      extensions,
      content: initialHtml,
      editable: !note.isDeleted,
      shouldRerenderOnTransaction: false,
      editorProps,
      onUpdate: () => {
        if (syncingExternalRef.current) return
        hasPendingSerializeRef.current = true
        onDirtyRef.current?.()
        if (serializeTimerRef.current) clearTimeout(serializeTimerRef.current)
        serializeTimerRef.current = setTimeout(flushSerializedMarkdown, 220)
      }
    })
    editorRef.current = editor

    const computeTableToolbarPos = useCallback((): { x: number; y: number } | null => {
      if (!editor || editor.isDestroyed || !editor.isEditable || !editor.isActive('table')) {
        return null
      }
      try {
        const { state, view } = editor
        if (!view.hasFocus()) return null
        const domAt = view.domAtPos(state.selection.from)
        const el =
          domAt.node.nodeType === 1
            ? (domAt.node as HTMLElement)
            : domAt.node.parentElement
        const tableEl = el?.closest('table')
        if (!tableEl) return null
        const rect = tableEl.getBoundingClientRect()
        if (rect.bottom < 56 || rect.top > window.innerHeight - 20) return null
        const topY = Math.max(60, rect.top - 40)
        const centerX = Math.max(
          220,
          Math.min(window.innerWidth - 220, rect.left + rect.width / 2)
        )
        return { x: centerX, y: topY }
      } catch {
        return null
      }
    }, [editor])

    // Sync active format state, selection bubble, slash menu, and floating table toolbar
    // Coalesced via rAF & equality-checked so typing/moving cursor never triggers needless React renders!
    const updateUiOverlays = useCallback(() => {
      if (!editor || editor.isDestroyed) return

      const { state, view } = editor
      const { from, to, empty, $from } = state.selection
      const focused = view.hasFocus()
      const dragging = isPointerDraggingRef.current
      const hasRangeSelection =
        focused && !dragging && state.selection instanceof TextSelection && !empty && editor.isEditable

      // While mouse button is held down during drag selection, NEVER pop up bubbles or churn React state!
      if (dragging) {
        if (bubblePosRef.current !== null) setBubblePos(null)
        if (slashMenuRef.current !== null) setSlashMenu(null)
        if (wikiMenuRef.current !== null) setWikiMenu(null)
        return
      }

      // Only pay for 13x editor.isActive() when FormatBar or SelectionBubble actually needs it!
      if (showFormatBarRef.current || hasRangeSelection) {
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
        if (!sameActiveFormat(lastFormatRef.current, fmt)) {
          lastFormatRef.current = fmt
          setActiveFormat(fmt)
          onFormatChangeRef.current?.(fmt)
        }
      }

      if (!focused) {
        if (bubblePosRef.current !== null) setBubblePos(null)
        if (slashMenuRef.current !== null) setSlashMenu(null)
        if (wikiMenuRef.current !== null) setWikiMenu(null)
        if (tableToolbarPosRef.current !== null) setTableToolbarPos(null)
        return
      }

      // Table floating toolbar + active column alignment
      const nextTablePos = computeTableToolbarPos()
      if (!samePoint(tableToolbarPosRef.current, nextTablePos)) {
        setTableToolbarPos(nextTablePos)
      }
      if (nextTablePos) {
        const nextAlign = getActiveTableColumnAlignment(editor)
        if (tableAlignRef.current !== nextAlign) {
          setTableAlign(nextAlign)
        }
      } else if (tableAlignRef.current !== null) {
        setTableAlign(null)
      }

      const inCodeBlock = $from.parent.type.name === 'codeBlock'
      if (hasRangeSelection && !inCodeBlock) {
        if (slashMenuRef.current !== null) setSlashMenu(null)
        if (wikiMenuRef.current !== null) setWikiMenu(null)
        try {
          const startCoords = view.coordsAtPos(from)
          const endCoords = view.coordsAtPos(to)
          const centerX = (startCoords.left + endCoords.right) / 2
          const clampedX = Math.max(170, Math.min(window.innerWidth - 170, centerX))
          const topY = startCoords.top > 110 ? startCoords.top - 44 : endCoords.bottom + 8
          const nextBubble = { x: clampedX, y: topY }
          if (!samePoint(bubblePosRef.current, nextBubble)) {
            setBubblePos(nextBubble)
          }
        } catch {
          if (bubblePosRef.current !== null) setBubblePos(null)
        }
        return
      }
      if (bubblePosRef.current !== null) setBubblePos(null)

      // Typewriter scrolling: smoothly keep the active caret comfortably near 42% viewport height
      if (typewriterModeRef.current && empty && editor.isEditable && !isPointerDraggingRef.current) {
        const wrap = editorWrapRef.current
        if (wrap) {
          try {
            const coords = view.coordsAtPos(from)
            const wrapRect = wrap.getBoundingClientRect()
            const desiredY = wrapRect.top + wrapRect.height * 0.42
            const delta = coords.top - desiredY
            if (Math.abs(delta) > 22) {
              const reduceMotion =
                typeof window !== 'undefined' &&
                window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
              wrap.scrollTo({
                top: Math.max(0, wrap.scrollTop + delta),
                behavior: reduceMotion ? 'auto' : 'smooth'
              })
            }
          } catch {
            // ignore coords errors on unmounted/hidden nodes
          }
        }
      }

      if (empty && editor.isEditable && !inCodeBlock && $from.parent.isTextblock) {
        const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc')

        // 1. Floating `[[` WikiLink autocomplete detector
        const wikiMatch = /\[\[([^\[\]\n]{0,40})$/.exec(textBefore)
        if (wikiMatch) {
          const triggerStr = wikiMatch[0]
          const wikiFrom = from - triggerStr.length
          if (slashMenuRef.current !== null) setSlashMenu(null)
          ensureWikiCandidates()
          try {
            const coords = view.coordsAtPos(from)
            const clampedX = Math.min(coords.left, window.innerWidth - 300)
            const clampedY =
              coords.bottom + 290 > window.innerHeight ? coords.top - 280 : coords.bottom + 6
            const nextQuery = wikiMatch[1]
            const nextX = Math.max(12, clampedX)
            const nextY = Math.max(56, clampedY)
            const prev = wikiMenuRef.current
            if (
              !prev ||
              prev.from !== wikiFrom ||
              prev.to !== from ||
              prev.query !== nextQuery ||
              Math.abs(prev.x - nextX) >= 1 ||
              Math.abs(prev.y - nextY) >= 1
            ) {
              setWikiMenu({
                from: wikiFrom,
                to: from,
                query: nextQuery,
                x: nextX,
                y: nextY,
                activeIdx: prev && prev.from === wikiFrom && prev.query === nextQuery ? prev.activeIdx : 0
              })
            }
            return
          } catch {
            // ignore coords error
          }
        }
        if (wikiMenuRef.current !== null) setWikiMenu(null)

        // 2. Floating `/` Slash command detector
        const match = /(?:^|\s)(\/[^\s/]{0,20})$/.exec(textBefore)
        if (match) {
          const slashStr = match[1]
          const slashFrom = from - slashStr.length
          try {
            const coords = view.coordsAtPos(from)
            const clampedX = Math.min(coords.left, window.innerWidth - 280)
            const clampedY =
              coords.bottom + 280 > window.innerHeight ? coords.top - 270 : coords.bottom + 6
            const nextQuery = slashStr.slice(1)
            const nextX = Math.max(12, clampedX)
            const nextY = Math.max(56, clampedY)
            const prev = slashMenuRef.current
            if (
              !prev ||
              prev.from !== slashFrom ||
              prev.to !== from ||
              prev.query !== nextQuery ||
              Math.abs(prev.x - nextX) >= 1 ||
              Math.abs(prev.y - nextY) >= 1
            ) {
              setSlashMenu({
                from: slashFrom,
                to: from,
                query: nextQuery,
                x: nextX,
                y: nextY,
                activeIdx: prev && prev.from === slashFrom ? prev.activeIdx : 0
              })
            }
            return
          } catch {
            // ignore coords error
          }
        }
      }
      if (slashMenuRef.current !== null) setSlashMenu(null)
      if (wikiMenuRef.current !== null) setWikiMenu(null)
    }, [editor, computeTableToolbarPos, ensureWikiCandidates])

    // Refresh format state immediately when user opens the FormatBar
    useEffect(() => {
      if (showFormatBar) updateUiOverlays()
    }, [showFormatBar, updateUiOverlays])

    // Sync paragraphFocus flag into ActiveBlockFocusExtension (zero decorations when off!)
    useEffect(() => {
      if (!editor || editor.isDestroyed || editor.view.isDestroyed) return
      editor.view.dispatch(
        editor.state.tr.setMeta(activeBlockFocusPluginKey, { enabled: paragraphFocus })
      )
    }, [editor, paragraphFocus])

    // Reveal SelectionBubble cleanly ONLY after mouse drag finishes (never mid-drag!)
    useEffect(() => {
      const onPointerEnd = () => {
        if (!isPointerDraggingRef.current) return
        isPointerDraggingRef.current = false
        requestAnimationFrame(() => {
          updateUiOverlays()
        })
      }
      window.addEventListener('mouseup', onPointerEnd, true)
      window.addEventListener('blur', onPointerEnd)
      return () => {
        window.removeEventListener('mouseup', onPointerEnd, true)
        window.removeEventListener('blur', onPointerEnd)
      }
    }, [updateUiOverlays])

    useEffect(() => {
      if (!editor) return
      let rafId: number | null = null
      const scheduleUpdate = () => {
        if (rafId !== null) return
        rafId = requestAnimationFrame(() => {
          rafId = null
          updateUiOverlays()
        })
      }
      const onTransaction = ({ transaction }: { transaction: import('@tiptap/pm/state').Transaction }) => {
        if (!transaction.docChanged && !transaction.selectionSet && !transaction.storedMarksSet) {
          return
        }
        scheduleUpdate()
      }
      editor.on('transaction', onTransaction)
      editor.on('focus', scheduleUpdate)
      editor.on('blur', scheduleUpdate)
      return () => {
        if (rafId !== null) cancelAnimationFrame(rafId)
        editor.off('transaction', onTransaction)
        editor.off('focus', scheduleUpdate)
        editor.off('blur', scheduleUpdate)
      }
    }, [editor, updateUiOverlays])

    // Sync note switch or external content changes in-place (reusing Tiptap Editor & Schema!)
    useEffect(() => {
      if (!editor || editor.isDestroyed) return

      const noteChanged = loadedNoteIdRef.current !== note.id
      const isRecentLocalEcho =
        !noteChanged &&
        (note.contentMd === lastEmittedMdRef.current ||
          recentEmittedMdRef.current.has(note.contentMd) ||
          hasPendingSerializeRef.current)
      const externalMdChanged = !noteChanged && !isRecentLocalEcho
      if (noteChanged || externalMdChanged) {
        if (serializeTimerRef.current) {
          clearTimeout(serializeTimerRef.current)
          serializeTimerRef.current = null
        }
        hasPendingSerializeRef.current = false
        syncingExternalRef.current = true
        try {
          loadedNoteIdRef.current = note.id
          recentEmittedMdRef.current = new Set([note.contentMd])
          lastEmittedMdRef.current = note.contentMd
          editor.commands.setContent(markdownToTiptapHtml(note.contentMd), { emitUpdate: false })
          if (noteChanged) {
            // Reset EditorState in-place so Undo history from the previous note is wiped
            // without destroying/recreating Tiptap Editor, Schema, or React extensions!
            const freshState = EditorState.create({
              doc: editor.state.doc,
              plugins: editor.state.plugins
            })
            editor.view.updateState(freshState)
            if (paragraphFocusRef.current) {
              editor.view.dispatch(
                editor.state.tr.setMeta(activeBlockFocusPluginKey, { enabled: true })
              )
            }
            if (editorWrapRef.current) {
              editorWrapRef.current.scrollTop = 0
            }
          }
          editor.setEditable(!note.isDeleted, false)
        } finally {
          syncingExternalRef.current = false
        }
        if (slashMenuRef.current !== null) setSlashMenu(null)
        if (wikiMenuRef.current !== null) setWikiMenu(null)
        if (bubblePosRef.current !== null) setBubblePos(null)
        if (linkPopoverRef.current !== null) setLinkPopover(null)
        if (tableToolbarPosRef.current !== null) setTableToolbarPos(null)
        if (noteChanged) {
          setFindOpen(false)
          setFindQuery('')
          setFindMatchInfo({ current: 0, total: 0 })
          setWikiPromptOpen(false)
        }
      } else if (editor.isEditable !== !note.isDeleted) {
        syncingExternalRef.current = true
        try {
          editor.setEditable(!note.isDeleted, false)
        } finally {
          syncingExternalRef.current = false
        }
      }
    }, [editor, note.id, note.contentMd, note.isDeleted])

    // Zero-overhead scroll handler: never runs editor.isActive() or React renders during normal scrolling!
    useEffect(() => {
      const wrap = editorWrapRef.current
      if (!wrap) return
      let tableRaf: number | null = null
      const onScroll = () => {
        if (bubblePosRef.current !== null) setBubblePos(null)
        if (slashMenuRef.current !== null) setSlashMenu(null)
        if (wikiMenuRef.current !== null) setWikiMenu(null)
        if (linkPopoverRef.current !== null) setLinkPopover(null)
        if (tableToolbarPosRef.current !== null && tableRaf === null) {
          tableRaf = requestAnimationFrame(() => {
            tableRaf = null
            const nextPos = computeTableToolbarPos()
            if (!samePoint(tableToolbarPosRef.current, nextPos)) {
              setTableToolbarPos(nextPos)
            }
          })
        }
      }
      wrap.addEventListener('scroll', onScroll, { passive: true })
      return () => {
        if (tableRaf !== null) cancelAnimationFrame(tableRaf)
        wrap.removeEventListener('scroll', onScroll)
      }
    }, [computeTableToolbarPos])

    // Dismiss SlashMenu, WikiMenu & LinkPopover on outside click / Escape
    useEffect(() => {
      if (!slashMenu && !wikiMenu && !linkPopover) return
      const onMouseDown = (e: MouseEvent) => {
        const target = e.target as Node | null
        if (slashMenu && slashMenuElRef.current && !slashMenuElRef.current.contains(target)) {
          setSlashMenu(null)
        }
        if (wikiMenu && wikiMenuElRef.current && !wikiMenuElRef.current.contains(target)) {
          setWikiMenu(null)
        }
        if (linkPopover && linkPopoverElRef.current && !linkPopoverElRef.current.contains(target)) {
          setLinkPopover(null)
        }
      }
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
          if (linkPopover) {
            e.preventDefault()
            setLinkPopover(null)
            editor?.commands.focus()
          }
        }
      }
      window.addEventListener('mousedown', onMouseDown, true)
      window.addEventListener('keydown', onKeyDown, true)
      return () => {
        window.removeEventListener('mousedown', onMouseDown, true)
        window.removeEventListener('keydown', onKeyDown, true)
      }
    }, [Boolean(slashMenu), Boolean(wikiMenu), Boolean(linkPopover), editor])

    // Window Escape handler for WikiLink prompt modal
    useEffect(() => {
      if (!wikiPromptOpen) return
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault()
          e.stopPropagation()
          setWikiPromptOpen(false)
        }
      }
      window.addEventListener('keydown', onKey, true)
      return () => window.removeEventListener('keydown', onKey, true)
    }, [wikiPromptOpen])

    // Window Cmd+F + scoped editor shortcuts (ignoring inputs/textareas inside NodeViews/FindBar!)
    useEffect(() => {
      if (!editor) return
      const onWindowKeyDown = (e: KeyboardEvent) => {
        const mod = e.metaKey || e.ctrlKey
        if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
          e.preventDefault()
          openFindBar()
        }
      }
      const onWrapKeyDown = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null
        if (target?.closest('input, textarea, select')) return
        const mod = e.metaKey || e.ctrlKey
        if (!mod || !editor.isEditable) return
        if (e.shiftKey && e.key.toLowerCase() === 'c') {
          e.preventDefault()
          editor.chain().focus().setCodeBlock().run()
        } else if (e.shiftKey && e.key.toLowerCase() === 'h') {
          e.preventDefault()
          editor.chain().focus().toggleHighlight().run()
        } else if (!e.shiftKey && e.key.toLowerCase() === 'l') {
          e.preventDefault()
          editor.chain().focus().toggleTaskList().run()
        }
      }
      window.addEventListener('keydown', onWindowKeyDown)
      const el = editorWrapRef.current
      el?.addEventListener('keydown', onWrapKeyDown)
      return () => {
        window.removeEventListener('keydown', onWindowKeyDown)
        el?.removeEventListener('keydown', onWrapKeyDown)
      }
    }, [editor, openFindBar])

    // ProseMirror Scoped Find controller (zero focus theft, zero deleted text)
    const dispatchFind = useCallback(
      (query: string, activeIndex: number, scrollToMatch = true) => {
        if (!editor || editor.isDestroyed) return
        const tr = editor.state.tr.setMeta(findHighlightPluginKey, { query, activeIndex })
        editor.view.dispatch(tr)
        const state = findHighlightPluginKey.getState(editor.state)
        const total = state?.matches.length ?? 0
        const current = total > 0 ? (state?.activeIndex ?? 0) + 1 : 0
        setFindMatchInfo({ current, total })

        if (scrollToMatch && total > 0 && state) {
          const active = state.matches[state.activeIndex]
          if (active) {
            try {
              const coords = editor.view.coordsAtPos(active.from)
              const wrap = editorWrapRef.current
              if (wrap) {
                const wrapRect = wrap.getBoundingClientRect()
                const targetTop = wrap.scrollTop + (coords.top - wrapRect.top) - wrapRect.height / 3
                wrap.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' })
              }
            } catch {
              // ignore
            }
          }
        }
      },
      [editor]
    )

    const closeFind = useCallback(() => {
      setFindOpen(false)
      setFindQuery('')
      setFindMatchInfo({ current: 0, total: 0 })
      dispatchFind('', 0, false)
      focusViewWithoutScroll(editor?.view)
    }, [dispatchFind, editor])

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
          desc: '自动语法高亮、一键格式化、行号与语言切换',
          keywords: 'code daima 代码 编程',
          icon: <FileCode className="w-4 h-4" strokeWidth={1.75} />,
          run: () => editor.chain().focus().setCodeBlock().run()
        },
        {
          id: 'table',
          label: '表格',
          desc: '直接点单元格输入，支持增删行列',
          keywords: 'table biaoge 表格 矩阵',
          icon: <TableIcon className="w-4 h-4" strokeWidth={1.75} />,
          run: () => {
            if (editor.isActive('table')) {
              const { $from } = editor.state.selection
              for (let d = $from.depth; d > 0; d--) {
                if ($from.node(d).type.name === 'table') {
                  editor
                    .chain()
                    .focus()
                    .setTextSelection($from.after(d))
                    .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                    .run()
                  return
                }
              }
            }
            editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
          }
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
          run: () => {
            insertContainerCard(editor, 'callout', { kind: 'tip' })
          }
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
          run: () => {
            insertContainerCard(editor, 'detailsBlock', { summary: '点击展开详情' })
          }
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

    // Keyboard navigation for Slash Menu (with CJK IME composition guard!)
    useEffect(() => {
      if (!slashMenu) return
      const onKey = (e: KeyboardEvent) => {
        if (e.isComposing || e.keyCode === 229) return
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

    // Ranked WikiLink autocomplete suggestions for both `[[` inline popup and modal prompt
    const computeWikiSuggestions = useCallback(
      (rawQuery: string): Array<{ title: string; summary: string; isNew?: boolean; id?: string }> => {
        const q = rawQuery.trim().toLowerCase()
        const others = wikiCandidates.filter((n) => n.id !== note.id && !n.isDeleted)
        const ranked = q
          ? others
              .map((n) => {
                const tl = n.title.toLowerCase()
                let score = 0
                if (tl === q) score = 100
                else if (tl.startsWith(q)) score = 70
                else if (tl.includes(q)) score = 45
                else if (n.tags.some((t) => t.name.toLowerCase().includes(q))) score = 25
                else if (n.summary.toLowerCase().includes(q)) score = 15
                return { note: n, score }
              })
              .filter((item) => item.score > 0)
              .sort((a, b) => b.score - a.score || b.note.updatedAt - a.note.updatedAt)
              .map((item) => item.note)
          : others

        const items: Array<{ title: string; summary: string; isNew?: boolean; id?: string }> =
          ranked.slice(0, 7).map((n) => ({
            id: n.id,
            title: n.title,
            summary: n.summary || '（空白笔记）'
          }))

        const exactExists = ranked.some((n) => n.title.trim().toLowerCase() === q)
        if (rawQuery.trim() && !exactExists) {
          items.push({
            title: rawQuery.trim(),
            summary: '新建并链接这篇双链笔记',
            isNew: true
          })
        }
        return items
      },
      [wikiCandidates, note.id]
    )

    const filteredWikiItems = useMemo(
      () => (wikiMenu ? computeWikiSuggestions(wikiMenu.query) : []),
      [wikiMenu, computeWikiSuggestions]
    )
    const filteredWikiRef = useRef(filteredWikiItems)
    filteredWikiRef.current = filteredWikiItems

    const promptWikiItems = useMemo(
      () => (wikiPromptOpen ? computeWikiSuggestions(wikiInput) : []),
      [wikiPromptOpen, wikiInput, computeWikiSuggestions]
    )

    const executeWikiItem = useCallback(
      (title: string) => {
        const menu = wikiMenuRef.current
        if (!editor || !menu) return
        const cleanTitle = title.trim()
        if (!cleanTitle) return
        // Consume optional trailing `]]` immediately after cursor if already typed
        let deleteTo = menu.to
        try {
          const afterText = editor.state.doc.textBetween(
            menu.to,
            Math.min(editor.state.doc.content.size, menu.to + 2),
            '',
            ''
          )
          if (afterText === ']]') deleteTo += 2
        } catch {
          // ignore
        }
        editor
          .chain()
          .focus()
          .deleteRange({ from: menu.from, to: deleteTo })
          .insertContent({ type: 'wikiLink', attrs: { title: cleanTitle } })
          .run()
        setWikiMenu(null)
      },
      [editor]
    )

    // Keyboard navigation for `[[` WikiLink Autocomplete (with CJK IME composition guard!)
    useEffect(() => {
      if (!wikiMenu) return
      const onKey = (e: KeyboardEvent) => {
        if (e.isComposing || e.keyCode === 229) return
        const list = filteredWikiRef.current
        if (list.length === 0) {
          if (e.key === 'Escape') setWikiMenu(null)
          return
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault()
          e.stopPropagation()
          setWikiMenu((prev) =>
            prev ? { ...prev, activeIdx: (prev.activeIdx + 1) % list.length } : null
          )
        } else if (e.key === 'ArrowUp') {
          e.preventDefault()
          e.stopPropagation()
          setWikiMenu((prev) =>
            prev
              ? { ...prev, activeIdx: (prev.activeIdx - 1 + list.length) % list.length }
              : null
          )
        } else if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault()
          e.stopPropagation()
          const chosen = list[Math.min(wikiMenuRef.current?.activeIdx ?? 0, list.length - 1)]
          if (chosen) executeWikiItem(chosen.title)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          setWikiMenu(null)
        }
      }
      window.addEventListener('keydown', onKey, true)
      return () => window.removeEventListener('keydown', onKey, true)
    }, [Boolean(wikiMenu), executeWikiItem])

    const openLinkEditor = useCallback(() => {
      if (!editor || !editor.isEditable) return
      const existingHref = String(editor.getAttributes('link').href || '')
      setLinkInput(existingHref || 'https://')
      try {
        const coords = editor.view.coordsAtPos(editor.state.selection.from)
        setLinkPopover({
          x: Math.max(170, Math.min(window.innerWidth - 170, coords.left)),
          y: coords.bottom + 10,
          href: existingHref,
          editing: true,
          pos: editor.state.selection.from
        })
      } catch {
        setLinkPopover({
          x: window.innerWidth / 2,
          y: 140,
          href: existingHref,
          editing: true,
          pos: editor.state.selection.from
        })
      }
    }, [editor])

    useImperativeHandle(
      ref,
      () => {
        const focusChain = () => {
          if (!editor) return null
          focusViewWithoutScroll(editor.view)
          return editor.chain().focus(null, { scrollIntoView: false })
        }
        return {
          focus: () => focusViewWithoutScroll(editor?.view),
          undo: () => focusChain()?.undo().run(),
          redo: () => focusChain()?.redo().run(),
          toggleHeading: (level) => focusChain()?.toggleHeading({ level }).run(),
          toggleBold: () => focusChain()?.toggleBold().run(),
          toggleItalic: () => focusChain()?.toggleItalic().run(),
          toggleUnderline: () => focusChain()?.toggleUnderline().run(),
          toggleHighlight: () => focusChain()?.toggleHighlight().run(),
          toggleStrike: () => focusChain()?.toggleStrike().run(),
          toggleCode: () => focusChain()?.toggleCode().run(),
          toggleBlockquote: () => focusChain()?.toggleBlockquote().run(),
          toggleBulletList: () => focusChain()?.toggleBulletList().run(),
          toggleOrderedList: () => focusChain()?.toggleOrderedList().run(),
          toggleTaskList: () => focusChain()?.toggleTaskList().run(),
          insertCodeBlock: (lang) =>
            lang
              ? focusChain()?.setCodeBlock({ language: lang }).run()
              : focusChain()?.setCodeBlock().run(),
          insertTable: (rows = 3, cols = 3) => {
            if (!editor) return
            if (editor.isActive('table')) {
              const { $from } = editor.state.selection
              for (let d = $from.depth; d > 0; d--) {
                if ($from.node(d).type.name === 'table') {
                  focusChain()
                    ?.setTextSelection($from.after(d))
                    .insertTable({ rows, cols, withHeaderRow: true })
                    .run()
                  return
                }
              }
            }
            focusChain()?.insertTable({ rows, cols, withHeaderRow: true }).run()
          },
          insertMarkdownBlock: (md) => {
            if (!editor) return
            const html = markdownToTiptapHtml(md)
            // Never nest a <table> inside an existing <td>; move right after enclosing table first!
            if (html.includes('<table') && editor.isActive('table')) {
              const { $from } = editor.state.selection
              for (let d = $from.depth; d > 0; d--) {
                if ($from.node(d).type.name === 'table') {
                  const after = $from.after(d)
                  focusChain()?.insertContentAt(after, html).run()
                  return
                }
              }
            }
            focusChain()?.insertContent(html).run()
          },
          insertImage: (relPath, alt) => {
            focusChain()
              ?.setImage({ src: resolveVaultAssetUrl(relPath), alt })
              .updateAttributes('image', { rawSrc: relPath })
              .run()
          },
          insertCallout: (kind = 'tip') => {
            if (editor) insertContainerCard(editor, 'callout', { kind })
          },
          insertMathBlock: () =>
            focusChain()?.insertContent({ type: 'mathBlock', attrs: { latex: '' } }).run(),
          insertMermaidBlock: () =>
            focusChain()
              ?.insertContent({
                type: 'mermaidBlock',
                attrs: { code: 'flowchart LR\n    A["开始"] --> B["处理"] --> C["完成"]' }
              })
              .run(),
          insertDetailsBlock: () => {
            if (editor) insertContainerCard(editor, 'detailsBlock', { summary: '点击展开详情' })
          },
          insertHorizontalRule: () => focusChain()?.setHorizontalRule().run(),
          insertText: (text) => focusChain()?.insertContent(text).run(),
          openLinkPrompt: openLinkEditor,
          openWikiLinkPrompt: () => {
            setWikiInput('')
            setWikiPromptIdx(0)
            ensureWikiCandidates()
            setWikiPromptOpen(true)
          },
          openFind: openFindBar,
          jumpToHeadingIndex: (index) => {
            const allHeadings = Array.from(
              editorWrapRef.current?.querySelectorAll<HTMLElement>(
                '.mv-rich-prosemirror h1, .mv-rich-prosemirror h2, .mv-rich-prosemirror h3, .mv-rich-prosemirror h4, .mv-rich-prosemirror h5, .mv-rich-prosemirror h6'
              ) || []
            ).filter((el) => Boolean(el.textContent?.trim()))
            const target = allHeadings[index]
            if (target) {
              target.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }
          },
          getMarkdown: () => {
            if (!editor || editor.isDestroyed) return lastEmittedMdRef.current
            return serializeProseMirrorDocToMarkdown(editor.state.doc)
          },
          replaceFullMarkdown: (md) => {
            if (!editor || editor.isDestroyed || !editor.isEditable) return
            // Uses an undoable ProseMirror transaction so the user can press Cmd+Z right after polish!
            editor.commands.setContent(markdownToTiptapHtml(md), { emitUpdate: true })
            flushSerializedMarkdown()
          }
        }
      },
      [editor, openFindBar, openLinkEditor, ensureWikiCandidates, flushSerializedMarkdown]
    )

    const applyLink = () => {
      if (!editor || !editor.isEditable) return
      const url = linkInput.trim()
      if (typeof linkPopover?.pos === 'number' && editor.state.selection.empty) {
        editor.commands.setTextSelection(linkPopover.pos)
      }
      if (!url) {
        editor.chain().focus().extendMarkRange('link').unsetLink().run()
      } else {
        const finalUrl = /^https?:\/\/|^mailto:/i.test(url) ? url : `https://${url}`
        if (editor.state.selection.empty && !editor.isActive('link')) {
          // Structured JSON insertion (zero HTML escaping/injection risks)
          editor
            .chain()
            .focus()
            .insertContent({
              type: 'text',
              text: finalUrl,
              marks: [{ type: 'link', attrs: { href: finalUrl } }]
            })
            .run()
        } else {
          editor.chain().focus().extendMarkRange('link').setLink({ href: finalUrl }).run()
        }
      }
      setLinkPopover(null)
    }

    const clampedSlashIdx =
      slashMenu && filteredSlashItems.length > 0
        ? Math.min(slashMenu.activeIdx, filteredSlashItems.length - 1)
        : 0

    const clampedWikiIdx =
      wikiMenu && filteredWikiItems.length > 0
        ? Math.min(wikiMenu.activeIdx, filteredWikiItems.length - 1)
        : 0

    return (
      <EditorThemeContext.Provider value={isDark}>
        <div
          ref={editorWrapRef}
          onMouseDown={(e) => {
            if (e.button === 0) {
              isPointerDraggingRef.current = true
              if (bubblePosRef.current !== null) setBubblePos(null)
            }
            const target = e.target as HTMLElement | null
            const pmRoot = editorWrapRef.current?.querySelector('.mv-rich-prosemirror')
            const isBlankContainer =
              target === editorWrapRef.current ||
              target === canvasRef.current ||
              target === pmRoot
            let startedInEmptySpace = false
            if (isBlankContainer) {
              const lastEl = pmRoot?.lastElementChild
              if (!lastEl) {
                startedInEmptySpace = true
              } else {
                const lastRect = lastEl.getBoundingClientRect()
                // Only treat clicks BELOW the last block as trailing empty space (never left/right margins beside content!)
                if (e.clientY > lastRect.bottom + 8) {
                  startedInEmptySpace = true
                }
              }
            }
            pointerDownInfoRef.current = {
              x: e.clientX,
              y: e.clientY,
              startedInEmptySpace
            }
          }}
          onClick={(e) => {
            const down = pointerDownInfoRef.current
            pointerDownInfoRef.current = null
            if (!editor || note.isDeleted) return

            // CRITICAL: Never collapse a finished drag selection when mouseup lands in padding/margins!
            if (!editor.state.selection.empty) return
            const domSel = window.getSelection()
            if (domSel && !domSel.isCollapsed) return
            if (down) {
              if (!down.startedInEmptySpace) return
              if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return
            }

            const target = e.target as HTMLElement | null
            const pmRoot = editorWrapRef.current?.querySelector('.mv-rich-prosemirror')
            if (
              target === editorWrapRef.current ||
              target === canvasRef.current ||
              target === pmRoot
            ) {
              const lastEl = pmRoot?.lastElementChild
              if (!lastEl || e.clientY > lastEl.getBoundingClientRect().bottom + 8) {
                focusOrAppendTrailingParagraph(editor)
              }
            }
          }}
          className={`mv-rich-scroll mv-thin-scroll select-text flex-1 min-w-0 h-full overflow-y-auto bg-window relative cursor-text ${
            paragraphFocus ? 'mv-focus-paragraph' : ''
          }`}
        >
          {/* Scoped ProseMirror Find Bar (0px flow height overlay — zero document layout jump!) */}
          {findPresence.present && (
            <div className="sticky top-3 h-0 overflow-visible z-[45] flex justify-end px-6 pointer-events-none">
              <div
                className={`pointer-events-auto self-start flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl mv-glass border border-separator-strong ${
                  findPresence.phase === 'closing' ? 'mv-animate-out' : 'mv-slide-down'
                }`}
              >
                <Search className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
                <input
                  ref={findInputRef}
                  value={findQuery}
                  onChange={(e) => {
                    const next = e.target.value
                    setFindQuery(next)
                    dispatchFind(next, 0, true)
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      if (findMatchInfo.total > 0) {
                        const delta = e.shiftKey ? -1 : 1
                        dispatchFind(findQuery, findMatchInfo.current - 1 + delta, true)
                      }
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      closeFind()
                    }
                  }}
                  placeholder="在当前笔记中查找…"
                  className="w-44 text-footnote bg-transparent text-primary placeholder:text-tertiary focus:outline-none select-text"
                />
                {findQuery.trim() && (
                  <span className="text-caption font-mono text-tertiary tabular-nums px-1">
                    {findMatchInfo.total > 0
                      ? `${findMatchInfo.current}/${findMatchInfo.total}`
                      : '0/0'}
                  </span>
                )}
                <button
                  type="button"
                  disabled={findMatchInfo.total === 0}
                  onClick={() => dispatchFind(findQuery, findMatchInfo.current - 2, true)}
                  className="px-1.5 py-0.5 rounded-sm text-caption text-secondary hover:bg-subtle hover:text-primary disabled:opacity-40"
                >
                  上一个
                </button>
                <button
                  type="button"
                  disabled={findMatchInfo.total === 0}
                  onClick={() => dispatchFind(findQuery, findMatchInfo.current, true)}
                  className="px-1.5 py-0.5 rounded-sm text-caption text-secondary hover:bg-subtle hover:text-primary disabled:opacity-40"
                >
                  下一个
                </button>
                <button
                  type="button"
                  aria-label="关闭查找"
                  onClick={closeFind}
                  className="p-0.5 rounded-sm text-secondary hover:bg-subtle hover:text-primary"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          )}

          {/* Centered Apple Reading/Writing Canvas */}
          <div
            ref={canvasRef}
            className={`max-w-[760px] w-full mx-auto px-8 pt-5 mv-note-enter ${
              typewriterMode ? 'pb-[48vh]' : 'pb-44'
            }`}
          >
            <EditorContent editor={editor} />
          </div>

          {/* Floating Selection Formatting Bubble (z-50: safely below modals z-70) */}
          <SelectionBubble
            position={slashMenu || wikiMenu || linkPopover ? null : bubblePos}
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

          {/* Floating Visual Table Controls (z-45: below modals z-70) */}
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
                className="fixed z-[45] px-1.5 py-1 rounded-xl mv-glass border border-separator-strong flex items-center gap-0.5 text-caption select-none mv-animate-in"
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
                  title="当前列左对齐"
                  aria-label="当前列左对齐"
                  onClick={() => {
                    const next = tableAlign === 'left' ? null : 'left'
                    setTableColumnAlignment(editor, next)
                    setTableAlign(next)
                  }}
                  className={`p-1 rounded-sm transition-colors ${
                    tableAlign === 'left'
                      ? 'bg-accent-soft text-accent'
                      : 'text-secondary hover:bg-subtle hover:text-primary'
                  }`}
                >
                  <AlignLeft className="w-3.5 h-3.5" strokeWidth={1.85} />
                </button>
                <button
                  type="button"
                  title="当前列居中对齐"
                  aria-label="当前列居中对齐"
                  onClick={() => {
                    const next = tableAlign === 'center' ? null : 'center'
                    setTableColumnAlignment(editor, next)
                    setTableAlign(next)
                  }}
                  className={`p-1 rounded-sm transition-colors ${
                    tableAlign === 'center'
                      ? 'bg-accent-soft text-accent'
                      : 'text-secondary hover:bg-subtle hover:text-primary'
                  }`}
                >
                  <AlignCenter className="w-3.5 h-3.5" strokeWidth={1.85} />
                </button>
                <button
                  type="button"
                  title="当前列右对齐"
                  aria-label="当前列右对齐"
                  onClick={() => {
                    const next = tableAlign === 'right' ? null : 'right'
                    setTableColumnAlignment(editor, next)
                    setTableAlign(next)
                  }}
                  className={`p-1 rounded-sm transition-colors ${
                    tableAlign === 'right'
                      ? 'bg-accent-soft text-accent'
                      : 'text-secondary hover:bg-subtle hover:text-primary'
                  }`}
                >
                  <AlignRight className="w-3.5 h-3.5" strokeWidth={1.85} />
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
                  aria-label="在表格后继续编辑"
                  title="在下方继续"
                  onClick={() => handleContainerModEnter(editor)}
                  className="p-1 rounded-sm text-secondary hover:bg-subtle hover:text-primary"
                >
                  <CornerDownLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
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

          {/* Slash Command Menu Portal (z-50) */}
          {slashMenu &&
            filteredSlashItems.length > 0 &&
            createPortal(
              <div
                ref={slashMenuElRef}
                style={{ left: `${slashMenu.x}px`, top: `${slashMenu.y}px` }}
                onMouseDown={(e) => e.preventDefault()}
                className="fixed z-[50] w-64 max-h-72 overflow-y-auto rounded-xl mv-glass border border-separator-strong p-1.5 mv-animate-in"
              >
                <div className="px-2 py-1 text-caption font-medium text-secondary flex items-center justify-between">
                  <span>插入内容块</span>
                  <span className="font-mono text-tertiary">↑↓ · ↵</span>
                </div>
                {filteredSlashItems.map((cmd, idx) => {
                  const isActive = idx === clampedSlashIdx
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

          {/* Floating `[[` WikiLink Autocomplete Menu Portal (z-51) */}
          {wikiMenu &&
            filteredWikiItems.length > 0 &&
            createPortal(
              <div
                ref={wikiMenuElRef}
                style={{ left: `${wikiMenu.x}px`, top: `${wikiMenu.y}px` }}
                onMouseDown={(e) => e.preventDefault()}
                className="fixed z-[51] w-72 max-h-72 overflow-y-auto rounded-xl mv-glass border border-separator-strong p-1.5 mv-animate-in"
              >
                <div className="px-2 py-1 text-caption font-medium text-secondary flex items-center justify-between">
                  <span className="inline-flex items-center gap-1">
                    <FileSymlink className="w-3 h-3 text-accent" strokeWidth={1.85} />
                    <span>双链引用笔记</span>
                  </span>
                  <span className="font-mono text-tertiary">↑↓ · ↵</span>
                </div>
                {filteredWikiItems.map((item, idx) => {
                  const isActive = idx === clampedWikiIdx
                  return (
                    <button
                      key={item.id ?? `new-${item.title}`}
                      type="button"
                      onMouseEnter={() =>
                        setWikiMenu((prev) => (prev ? { ...prev, activeIdx: idx } : null))
                      }
                      onClick={() => executeWikiItem(item.title)}
                      className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-md text-left transition-colors ${
                        isActive ? 'bg-accent text-on-accent' : 'text-primary hover:bg-subtle'
                      }`}
                    >
                      <span
                        className={`w-6 h-6 rounded-sm flex items-center justify-center shrink-0 ${
                          isActive
                            ? 'bg-on-accent/15 text-on-accent'
                            : item.isNew
                              ? 'bg-accent-soft text-accent'
                              : 'bg-subtle text-secondary'
                        }`}
                      >
                        {item.isNew ? (
                          <Plus className="w-3.5 h-3.5" strokeWidth={2} />
                        ) : (
                          <FileSymlink className="w-3.5 h-3.5" strokeWidth={1.75} />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-body font-medium truncate">
                          {item.isNew ? `创建「${item.title}」` : item.title}
                        </span>
                        <span
                          className={`block text-caption truncate ${
                            isActive ? 'text-on-accent/80' : 'text-secondary'
                          }`}
                        >
                          {item.summary}
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>,
              document.body
            )}

          {/* Inline Link Popover (z-52) */}
          {linkPopover &&
            createPortal(
              <div
                ref={linkPopoverElRef}
                style={{
                  left: `${linkPopover.x}px`,
                  top: `${linkPopover.y}px`,
                  transform: 'translateX(-50%)'
                }}
                className="fixed z-[52] px-2.5 py-2 rounded-xl mv-glass border border-separator-strong flex items-center gap-1.5 mv-animate-in"
              >
                {linkPopover.editing && editor?.isEditable ? (
                  <>
                    <input
                      ref={linkInputRef}
                      value={linkInput}
                      onChange={(e) => setLinkInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          applyLink()
                        } else if (e.key === 'Escape') {
                          e.preventDefault()
                          setLinkPopover(null)
                          focusViewWithoutScroll(editor?.view)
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
                    {/^(https?:\/\/|mailto:)/i.test(linkPopover.href) && (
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
                    {editor?.isEditable && (
                      <>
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
                            if (typeof linkPopover.pos === 'number') {
                              editor.commands.setTextSelection(linkPopover.pos)
                            }
                            editor.chain().focus().extendMarkRange('link').unsetLink().run()
                            setLinkPopover(null)
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-sm text-caption text-danger hover:bg-danger-soft"
                        >
                          <Link2Off className="w-3 h-3" strokeWidth={1.75} />
                          <span>移除</span>
                        </button>
                      </>
                    )}
                  </>
                )}
              </div>,
              document.body
            )}

          {/* Inline WikiLink Prompt with Live Suggestions (z-70) */}
          {wikiPromptOpen &&
            createPortal(
              <div
                onClick={() => setWikiPromptOpen(false)}
                className="fixed inset-0 z-[70] bg-overlay/40 backdrop-blur-sm flex items-center justify-center p-4"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="w-96 rounded-xl mv-glass border border-separator-strong shadow-modal p-4 space-y-3 mv-animate-in"
                >
                  <div className="flex items-center justify-between">
                    <div className="text-headline text-primary">插入双链笔记</div>
                    <span className="text-caption text-tertiary">支持正文输入 [[ 自动联想</span>
                  </div>
                  <input
                    autoFocus
                    value={wikiInput}
                    onChange={(e) => {
                      setWikiInput(e.target.value)
                      setWikiPromptIdx(0)
                    }}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                      if (e.key === 'ArrowDown' && promptWikiItems.length > 0) {
                        e.preventDefault()
                        setWikiPromptIdx((i) => (i + 1) % promptWikiItems.length)
                      } else if (e.key === 'ArrowUp' && promptWikiItems.length > 0) {
                        e.preventDefault()
                        setWikiPromptIdx((i) => (i - 1 + promptWikiItems.length) % promptWikiItems.length)
                      } else if (e.key === 'Enter') {
                        const chosen = promptWikiItems[wikiPromptIdx]?.title || wikiInput.trim()
                        if (chosen) {
                          e.preventDefault()
                          editor
                            ?.chain()
                            .focus()
                            .insertContent({ type: 'wikiLink', attrs: { title: chosen } })
                            .run()
                          setWikiPromptOpen(false)
                        }
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        setWikiPromptOpen(false)
                      }
                    }}
                    placeholder="搜索已有笔记或输入新标题…"
                    className="w-full h-9 px-2.5 rounded-md border border-separator-strong bg-window text-body text-primary focus:outline-none focus:border-accent select-text"
                  />
                  {promptWikiItems.length > 0 && (
                    <div className="max-h-52 overflow-y-auto space-y-0.5 rounded-lg border border-separator bg-window/70 p-1">
                      {promptWikiItems.map((item, idx) => {
                        const active = idx === Math.min(wikiPromptIdx, promptWikiItems.length - 1)
                        return (
                          <button
                            key={item.id ?? `prompt-new-${item.title}`}
                            type="button"
                            onMouseEnter={() => setWikiPromptIdx(idx)}
                            onClick={() => {
                              editor
                                ?.chain()
                                .focus()
                                .insertContent({ type: 'wikiLink', attrs: { title: item.title } })
                                .run()
                              setWikiPromptOpen(false)
                            }}
                            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left transition-colors ${
                              active ? 'bg-accent text-on-accent' : 'text-primary hover:bg-subtle'
                            }`}
                          >
                            <FileSymlink className="w-3.5 h-3.5 shrink-0 opacity-85" strokeWidth={1.75} />
                            <span className="min-w-0 flex-1">
                              <span className="block text-footnote font-medium truncate">
                                {item.isNew ? `新建双链「${item.title}」` : item.title}
                              </span>
                              <span
                                className={`block text-caption truncate ${
                                  active ? 'text-on-accent/80' : 'text-tertiary'
                                }`}
                              >
                                {item.summary}
                              </span>
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}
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
      </EditorThemeContext.Provider>
    )
  }
)
RichMarkdownEditor.displayName = 'RichMarkdownEditor'

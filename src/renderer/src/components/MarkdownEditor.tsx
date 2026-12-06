import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Folder as FolderIcon,
  Plus,
  X,
  AlertTriangle,
  RotateCcw,
  FileText,
  PanelLeft,
  GitCompare,
  Sparkles
} from 'lucide-react'
import type { Folder, Note, NoteSummary, PublishTheme, Tag } from '@shared/types'
import { polishMarkdownTypography } from '@shared/textPolish'
import { buildFolderHierarchy } from '../utils/folders'
import {
  extractHeadingsFromMarkdown,
  toggleTaskCheckboxInMarkdown
} from '../utils/markdownLight'
import { formatRelativeTime } from '../utils/format'
import { usePresence } from '../hooks/usePresence'
import {
  Button,
  DropdownSelect,
  IconButton,
  LazyPresence,
  SatinCollapse,
  SatinDrawer
} from '../ui'
import { EditorHeader, type EditorFontStyle, type EditorViewMode } from './editor/EditorHeader'
import { FormatBar } from './editor/FormatBar'
import { OutlinePanel, type TocHeading } from './editor/OutlinePanel'
import { EditorFooter } from './editor/EditorFooter'
import { commitFocusedNodeViewDraft } from './editor/nodeViewDraft'
import {
  EMPTY_FORMAT_STATE,
  RichMarkdownEditor,
  type ActiveFormatState,
  type RichEditorHandle,
  type SelectionAiPayload
} from './editor/RichMarkdownEditor'
import type { SplitCodeEditorHandle } from './editor/SplitCodeEditor'
import type { PreviewPaneHandle } from './editor/PreviewPane'
import type { AiSelectionContext } from './AiAssistantPanel'

const SplitCodeEditor = lazy(() => import('./editor/SplitCodeEditor'))
const PreviewPane = lazy(() => import('./editor/PreviewPane'))
const AiAssistantPanel = lazy(() => import('./AiAssistantPanel'))
const TableBuilderModal = lazy(() =>
  import('./TableBuilderModal').then((m) => ({ default: m.TableBuilderModal }))
)

export type { EditorViewMode, EditorFontStyle }

interface MarkdownEditorProps {
  note: Note | null
  folders: Folder[]
  allTags?: Tag[]
  backlinks: NoteSummary[]
  saving: boolean
  saveFailed: boolean
  onRetrySave: () => void
  isMac: boolean
  isDark: boolean
  sidebarCollapsed: boolean
  viewMode: EditorViewMode
  onViewModeChange: (mode: EditorViewMode) => void
  onToggleSidebar: () => void
  onDirty?: () => void
  onChangeTitle: (title: string) => void
  onChangeContent: (contentMd: string) => void
  onChangeFolder: (folderId: string | null) => void
  onTogglePin: (note: Note) => void
  onToggleFavorite: (note: Note) => void
  onDuplicateNote: (noteId: string) => Promise<void>
  onSaveAsTemplate?: (noteId: string) => Promise<void>
  onOpenNoteReminder?: () => void
  onDeleteNote: (noteId: string) => Promise<void>
  onAddTag: (noteId: string, tagName: string) => Promise<void>
  onRemoveTag: (noteId: string, tagId: string) => Promise<void>
  onSelectTag?: (tagId: string) => void
  onCopyWikiLink?: (title: string) => void
  onOpenConflictCompare: (copyId: string) => void
  onResolveConflict: (noteId: string, action: 'keep_as_normal' | 'delete') => Promise<void>
  onRestoreNote: (noteId: string) => Promise<void>
  onOpenWikiLink: (title: string) => Promise<void>
  onOpenHistory: () => void
  onCreateNote: () => void
  onOpenTemplates: () => void
  onExportNote: (format: 'md' | 'md_zip' | 'docx' | 'html' | 'pdf' | 'txt' | 'csv') => void
  onExportVaultZip: () => void
  onExportSqliteBackup: () => void
  onSelectNote: (noteId: string) => void
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
  showAiPanel?: boolean
  onToggleAiPanel?: () => void
  onOpenAiPanel?: () => void
  onOpenAiSettings?: () => void
  onCreateNoteFromAi?: (title: string, markdown: string) => Promise<void>
  tabsBar?: React.ReactNode
  focusTrigger?: number
}

export const MarkdownEditor: React.FC<MarkdownEditorProps> = ({
  note,
  folders,
  allTags = [],
  backlinks,
  saving,
  saveFailed,
  onRetrySave,
  isMac,
  isDark,
  sidebarCollapsed,
  viewMode,
  onViewModeChange,
  onToggleSidebar,
  onDirty,
  onChangeTitle,
  onChangeContent,
  onChangeFolder,
  onTogglePin,
  onToggleFavorite,
  onDuplicateNote,
  onSaveAsTemplate,
  onOpenNoteReminder,
  onDeleteNote,
  onAddTag,
  onRemoveTag,
  onSelectTag,
  onCopyWikiLink,
  onOpenConflictCompare,
  onResolveConflict,
  onRestoreNote,
  onOpenWikiLink,
  onOpenHistory,
  onCreateNote,
  onOpenTemplates,
  onExportNote,
  onExportVaultZip,
  onExportSqliteBackup,
  onSelectNote,
  onToast,
  showAiPanel = false,
  onToggleAiPanel,
  onOpenAiPanel,
  onOpenAiSettings,
  onCreateNoteFromAi,
  tabsBar,
  focusTrigger
}) => {
  // Format bar defaults to COLLAPSED per Apple HIG A3
  const [showFormatBar, setShowFormatBar] = useState<boolean>(
    () => localStorage.getItem('mv:formatBar') === '1'
  )
  const [showOutline, setShowOutline] = useState<boolean>(
    () => localStorage.getItem('mv:showOutline') === '1'
  )
  const [outlineEverOpened, setOutlineEverOpened] = useState<boolean>(
    () => localStorage.getItem('mv:showOutline') === '1'
  )
  const [outlineWidth, setOutlineWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('mv:outlineW'))
    return Number.isFinite(saved) && saved >= 200 && saved <= 420 ? saved : 272
  })
  const [draggingOutline, setDraggingOutline] = useState(false)
  const outlineDragRef = useRef<{ startX: number; startWidth: number }>({
    startX: 0,
    startWidth: 272
  })
  const [activeHeadingIdx, setActiveHeadingIdx] = useState(-1)
  const [addingTag, setAddingTag] = useState(false)
  const [tagInput, setTagInput] = useState('')
  const [tagHighlightIdx, setTagHighlightIdx] = useState(0)
  const [aiEverOpened, setAiEverOpened] = useState(Boolean(showAiPanel))
  const [aiSelectionRequest, setAiSelectionRequest] = useState<AiSelectionContext | null>(null)
  const aiSelectionSeqRef = useRef(0)
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const lastLightboxSrcRef = useRef<string | null>(null)
  if (lightboxSrc) lastLightboxSrcRef.current = lightboxSrc
  const lightboxPresence = usePresence(Boolean(lightboxSrc), 185)
  const [tableModalOpen, setTableModalOpen] = useState(false)
  const [activeFormat, setActiveFormat] = useState<ActiveFormatState>(EMPTY_FORMAT_STATE)
  const [richHeadingsState, setRichHeadingsState] = useState<{
    noteId: string
    items: TocHeading[]
  }>({ noteId: '', items: [] })
  const [previewHeadingsState, setPreviewHeadingsState] = useState<{
    noteId: string
    items: TocHeading[]
  }>({ noteId: '', items: [] })
  const [fontStyle, setFontStyle] = useState<EditorFontStyle>(
    () => (localStorage.getItem('mv:fontStyle') as EditorFontStyle) || 'sans'
  )
  const [fontSize, setFontSize] = useState<number>(
    () => Number(localStorage.getItem('mv:fontSize')) || 15
  )
  const [typewriterMode, setTypewriterMode] = useState<boolean>(
    () => localStorage.getItem('mv:typewriterMode') === '1'
  )
  const [paragraphFocus, setParagraphFocus] = useState<boolean>(
    () => localStorage.getItem('mv:paragraphFocus') === '1'
  )

  const richRef = useRef<RichEditorHandle | null>(null)
  const splitRef = useRef<SplitCodeEditorHandle | null>(null)
  const previewRef = useRef<HTMLDivElement | null>(null)
  const previewPaneRef = useRef<PreviewPaneHandle | null>(null)

  const isRichMode = viewMode === 'edit'

  useEffect(() => {
    if (showAiPanel) setAiEverOpened(true)
  }, [showAiPanel])

  useEffect(() => {
    if (showOutline) setOutlineEverOpened(true)
  }, [showOutline])

  const handleRichHeadingsChange = useCallback((noteId: string, items: TocHeading[]) => {
    setRichHeadingsState({ noteId, items })
  }, [])

  const handlePreviewHeadingsChange = useCallback((noteId: string, items: TocHeading[]) => {
    setPreviewHeadingsState({ noteId, items })
  }, [])

  useEffect(() => {
    setActiveHeadingIdx(-1)
    setAddingTag(false)
    setTagInput('')
  }, [note?.id])

  useEffect(() => {
    setActiveHeadingIdx(-1)
    if (viewMode === 'edit') {
      setPreviewHeadingsState({ noteId: '', items: [] })
    } else {
      setRichHeadingsState({ noteId: '', items: [] })
    }
  }, [viewMode])

  const handlePickImage = useCallback(
    async (replaceFrom?: number, replaceTo?: number) => {
      const atts = await window.api.pickAndSaveImages()
      if (!atts || atts.length === 0) return

      if (isRichMode && richRef.current) {
        for (const a of atts) {
          richRef.current.insertImage(a.relPath, a.originalName)
        }
        return
      }

      const mdLines = atts.map((a) => `![${a.originalName}](${a.relPath})`).join('\n')
      if (splitRef.current) {
        splitRef.current.insertTextAtCursor(mdLines, replaceFrom, replaceTo)
      } else if (note) {
        onChangeContent(`${note.contentMd}\n${mdLines}`)
      }
    },
    [isRichMode, note, onChangeContent]
  )

  useEffect(() => {
    if (!focusTrigger) return
    if (isRichMode) {
      richRef.current?.focus()
    } else {
      splitRef.current?.focus()
    }
  }, [focusTrigger, isRichMode])

  const headings = useMemo<TocHeading[]>(() => {
    if (!note || !outlineEverOpened) return []
    if (viewMode === 'edit') {
      if (richHeadingsState.noteId === note.id) return richHeadingsState.items
      return extractHeadingsFromMarkdown(note.contentMd || '')
    }
    if (previewHeadingsState.noteId === note.id) return previewHeadingsState.items
    return extractHeadingsFromMarkdown(note.contentMd || '')
  }, [
    note,
    outlineEverOpened,
    viewMode,
    richHeadingsState,
    previewHeadingsState
  ])

  const folderOptions = useMemo(() => {
    const hierarchy = buildFolderHierarchy(folders)
    return [
      { value: '', label: '根目录' },
      ...hierarchy.map((item) => ({
        value: item.folder.id,
        label: item.pathLabel
      }))
    ]
  }, [folders])

  const tagPickerOptions = useMemo(() => {
    if (!addingTag || !note) return [] as Array<{ kind: 'existing' | 'create'; name: string; count?: number }>
    const attachedLower = new Set(note.tags.map((t) => t.name.toLowerCase()))
    const q = tagInput.trim()
    const qLower = q.toLowerCase()
    const matches = allTags
      .filter((t) => !attachedLower.has(t.name.toLowerCase()) && (!qLower || t.name.toLowerCase().includes(qLower)))
      .slice(0, 8)
      .map((t) => ({ kind: 'existing' as const, name: t.name, count: t.noteCount }))

    const exactExists =
      qLower.length > 0 &&
      (attachedLower.has(qLower) || matches.some((m) => m.name.toLowerCase() === qLower))

    if (q.length > 0 && !exactExists) {
      return [{ kind: 'create' as const, name: q }, ...matches]
    }
    return matches
  }, [addingTag, allTags, note, tagInput])

  useEffect(() => {
    setTagHighlightIdx(0)
  }, [tagInput, addingTag])

  useEffect(() => {
    localStorage.setItem('mv:fontStyle', fontStyle)
    localStorage.setItem('mv:fontSize', String(fontSize))
    localStorage.setItem('mv:formatBar', showFormatBar ? '1' : '0')
    localStorage.setItem('mv:showOutline', showOutline ? '1' : '0')
    localStorage.setItem('mv:typewriterMode', typewriterMode ? '1' : '0')
    localStorage.setItem('mv:paragraphFocus', paragraphFocus ? '1' : '0')
  }, [fontStyle, fontSize, showFormatBar, showOutline, typewriterMode, paragraphFocus])

  useEffect(() => {
    if (!lightboxSrc) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxSrc(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightboxSrc])

  useEffect(() => {
    if (!draggingOutline) return
    let rafId: number | null = null
    let pendingWidth = outlineDragRef.current.startWidth
    const onMove = (e: MouseEvent) => {
      const delta = e.clientX - outlineDragRef.current.startX
      pendingWidth = Math.max(200, Math.min(420, Math.round(outlineDragRef.current.startWidth + delta)))
      if (rafId === null) {
        rafId = requestAnimationFrame(() => {
          rafId = null
          setOutlineWidth(pendingWidth)
        })
      }
    }
    const onUp = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      setOutlineWidth(pendingWidth)
      localStorage.setItem('mv:outlineW', String(pendingWidth))
      setDraggingOutline(false)
    }
    document.body.style.cursor = 'col-resize'
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
      document.body.style.cursor = ''
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [draggingOutline])

  const handleJumpHeading = useCallback(
    (h: TocHeading, idxOverride?: number) => {
      const idx = idxOverride ?? headings.findIndex((item) => item.id === h.id)
      if (idx >= 0) setActiveHeadingIdx(idx)
      if (isRichMode && idx >= 0) {
        richRef.current?.jumpToHeadingIndex(idx)
        return
      }
      if (idx >= 0 && previewPaneRef.current) {
        previewPaneRef.current.jumpToHeadingIndex(idx)
      } else {
        const el = previewRef.current?.querySelector(`#${h.id}`)
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
      if (viewMode === 'split') {
        splitRef.current?.jumpToLine(h.line)
      }
    },
    [headings, isRichMode, viewMode]
  )

  const handlePreviewClick = useCallback(
    async (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement

      // Never trigger link/image navigation if user just finished dragging a text selection
      const domSel = window.getSelection()
      if (domSel && !domSel.isCollapsed && domSel.toString().trim().length > 0) {
        return
      }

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
            onChangeContent(toggleTaskCheckboxInMarkdown(note.contentMd, idx))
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
          copyBtn.textContent = '已复制'
          copyBtn.classList.add('copied')
          setTimeout(() => {
            if (!copyBtn.isConnected) return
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

      // Intercept normal external links in Preview / Read mode so Electron never navigates away
      const anchorEl = target.closest<HTMLAnchorElement>('a[href]')
      if (anchorEl) {
        const href = anchorEl.getAttribute('href') || ''
        e.preventDefault()
        if (/^(https?:\/\/|mailto:)/i.test(href)) {
          window.open(href, '_blank')
        }
        return
      }

      if (target.tagName === 'IMG' && target.classList.contains('md-zoomable-img')) {
        const src = target.getAttribute('src')
        if (src) setLightboxSrc(src)
      }
    },
    [note, onChangeContent, onOpenWikiLink]
  )

  const handleCopyRichText = async (theme: PublishTheme = 'apple') => {
    if (!note) return
    commitFocusedNodeViewDraft()
    const liveMd = isRichMode && richRef.current ? richRef.current.getMarkdown() : note.contentMd
    const { renderMarkdownWithToc } = await import('../utils/markdown')
    const html = renderMarkdownWithToc(liveMd).html
    await window.api.writeStyledClipboard(html, liveMd, theme, note.title)
    const labelMap: Record<PublishTheme, string> = {
      apple: '已复制为富文本（Apple 极简排版）',
      wechat: '已复制到剪贴板（可直接粘贴到公众号 / 飞书）',
      editorial: '已复制为富文本（纸墨杂志排版）'
    }
    onToast(labelMap[theme], 'success')
  }

  const handlePolishTypography = () => {
    if (!note || note.isDeleted) return
    commitFocusedNodeViewDraft()
    const liveMd = isRichMode && richRef.current ? richRef.current.getMarkdown() : note.contentMd
    const res = polishMarkdownTypography(liveMd)
    if (res.changeCount === 0 || res.content === liveMd) {
      onToast('当前文档排版已很整洁，无需调整', 'info')
      return
    }
    if (isRichMode && richRef.current) {
      richRef.current.replaceFullMarkdown(res.content)
    } else {
      onChangeContent(res.content)
    }
    onToast(`已完成中英智能排版（优化 ${res.changeCount} 处间距与空行，支持 ⌘Z 撤销）`, 'success')
  }

  const handleSubmitTag = async (overrideName?: string) => {
    if (!note) return
    const trimmed = (overrideName ?? tagInput).trim()
    if (trimmed) await onAddTag(note.id, trimmed)
    setTagInput('')
    setAddingTag(false)
  }

  const formatNow = () => {
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }

  const editorFontClass =
    fontStyle === 'serif'
      ? 'editor-font-serif'
      : fontStyle === 'mono'
        ? 'editor-font-mono'
        : 'editor-font-sans'

  const handleInsertMarkdownFromAi = useCallback(
    (markdown: string) => {
      if (!note || note.isDeleted) return
      const block = `\n\n${markdown.trim()}\n\n`
      if (isRichMode && richRef.current) {
        richRef.current.insertMarkdownBlock(block)
      } else if (splitRef.current) {
        splitRef.current.insertTextAtCursor(block)
      } else {
        onChangeContent(`${note.contentMd.trimEnd()}${block}`)
      }
      onToast('已插入到当前笔记', 'success')
    },
    [isRichMode, note, onChangeContent, onToast]
  )

  const handleAskAiWithSelection = useCallback(
    (source: 'rich' | 'split', payload: SelectionAiPayload) => {
      if (!note) return
      aiSelectionSeqRef.current += 1
      setAiSelectionRequest({
        id: aiSelectionSeqRef.current,
        noteId: note.id,
        source,
        action: payload.action,
        text: payload.text,
        from: payload.from,
        to: payload.to
      })
      setAiEverOpened(true)
      if (onOpenAiPanel) {
        onOpenAiPanel()
      } else if (!showAiPanel) {
        onToggleAiPanel?.()
      }
    },
    [note, onOpenAiPanel, onToggleAiPanel, showAiPanel]
  )

  const handleReplaceSelectionFromAi = useCallback(
    (
      markdown: string,
      range: { noteId: string; source: 'rich' | 'split'; from: number; to: number }
    ) => {
      if (!note || note.isDeleted || note.id !== range.noteId) {
        handleInsertMarkdownFromAi(markdown)
        return
      }
      const trimmed = markdown.trim()
      if (range.source === 'rich' && isRichMode && richRef.current) {
        const ok = richRef.current.replaceRangeWithMarkdown(range.from, range.to, trimmed)
        if (ok) {
          setAiSelectionRequest(null)
          onToast('已替换选中段落（支持 ⌘Z 撤销）', 'success')
          return
        }
      } else if (range.source === 'split' && viewMode === 'split' && splitRef.current) {
        splitRef.current.insertTextAtCursor(trimmed, range.from, range.to)
        setAiSelectionRequest(null)
        onToast('已替换选中内容（支持 ⌘Z 撤销）', 'success')
        return
      }
      handleInsertMarkdownFromAi(markdown)
    },
    [handleInsertMarkdownFromAi, isRichMode, note, onToast, viewMode]
  )

  const renderAiDrawer = () => (
    <SatinDrawer open={Boolean(showAiPanel)} widthPx={360} side="right" unmountOnExit={false}>
      {aiEverOpened && (
        <Suspense fallback={<div className="w-[360px] h-full border-l border-separator bg-sidebar" />}>
          <AiAssistantPanel
            note={note}
            selectionRequest={aiSelectionRequest}
            onClearSelectionRequest={() => setAiSelectionRequest(null)}
            onClose={() => onToggleAiPanel?.()}
            onOpenSettings={() => onOpenAiSettings?.()}
            onInsertToNote={handleInsertMarkdownFromAi}
            onReplaceSelection={handleReplaceSelectionFromAi}
            onCreateNoteFromAi={async (title, md) => {
              if (onCreateNoteFromAi) {
                await onCreateNoteFromAi(title, md)
              }
            }}
            onToast={onToast}
          />
        </Suspense>
      )}
    </SatinDrawer>
  )

  const islandShellClass = sidebarCollapsed
    ? 'flex-1 min-w-0 h-full bg-window relative overflow-hidden'
    : 'flex-1 min-w-0 h-[calc(100%-16px)] my-2 mr-2 ml-0.5 rounded-[14px] border border-separator/85 mv-workspace-island relative overflow-hidden'

  if (!note) {
    return (
      <main className={`${islandShellClass} flex mv-ambient-hero`}>
        <div className="flex-1 min-w-0 h-full flex flex-col">
          <div
            className={`${sidebarCollapsed ? 'h-12' : 'h-10'} shrink-0 titlebar-drag border-b border-separator/50 flex items-center justify-between ${
              sidebarCollapsed && isMac ? 'pl-[78px] pr-3.5' : 'px-3.5'
            }`}
          >
            <div>
              {sidebarCollapsed && (
                <div className="titlebar-no-drag">
                  <IconButton label="展开侧边栏" shortcut="Mod+\\" onClick={onToggleSidebar}>
                    <PanelLeft className="w-4 h-4" strokeWidth={1.75} />
                  </IconButton>
                </div>
              )}
            </div>
            {onToggleAiPanel && (
              <div className="titlebar-no-drag">
                <IconButton
                  label="AI 写作助手"
                  shortcut="Mod+J"
                  active={showAiPanel}
                  onClick={onToggleAiPanel}
                >
                  <Sparkles className="w-4 h-4" strokeWidth={1.75} />
                </IconButton>
              </div>
            )}
          </div>
          {/* Luxury Minimalist Matte Card Centerpiece (Vercel / Linear / Editorial Craft) */}
          <div className="flex-1 flex flex-col items-center justify-center px-6 pb-10 select-none">
            <div className="flex flex-col items-center space-y-6 mv-sheet-in">
              {/* Tilted Matte Floating Card Emblem */}
              <div className="relative">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-8 rounded-full bg-accent/10 blur-3xl opacity-60"
                />
                <div className="relative w-44 h-28 rounded-2xl bg-elevated border border-separator-strong/90 shadow-modal mv-sheen p-4 flex flex-col justify-between -rotate-1 hover:rotate-0 transition-transform duration-300">
                  <div className="flex items-start justify-between">
                    <div className="w-8 h-5 rounded-md bg-subtle border border-separator-strong/60 flex items-center justify-center">
                      <FileText className="w-3 h-3 text-secondary" strokeWidth={1.8} />
                    </div>
                    <div className="flex flex-col gap-0.5 pt-0.5 opacity-45">
                      <span className="w-1 h-1 rounded-full bg-primary" />
                      <span className="w-1 h-1 rounded-full bg-primary" />
                      <span className="w-1 h-1 rounded-full bg-primary" />
                    </div>
                  </div>
                  <div className="flex items-end justify-between">
                    <div className="space-y-1.5 w-16">
                      <div className="h-1.5 rounded-full bg-subtle-hover w-12" />
                      <div className="h-1.5 rounded-full bg-subtle w-16" />
                    </div>
                    <span className="font-serif italic text-callout font-semibold tracking-tight text-primary/90">
                      Vault
                    </span>
                  </div>
                </div>
              </div>

              {/* Editorial Title + Hairline Tag */}
              <div className="text-center space-y-2">
                <div className="flex items-center justify-center gap-2">
                  <span className="text-title font-bold tracking-tight text-primary">
                    MARKVAULT{' '}
                    <span className="font-serif italic font-semibold tracking-normal">Notes</span>
                  </span>
                  <span className="px-1.5 py-0.5 rounded-sm border border-separator-strong text-caption text-tertiary">
                    本地优先
                  </span>
                </div>
                <p className="text-footnote text-tertiary">
                  选择一篇笔记继续写作，或直接拖入 Markdown / Word / PDF 文件
                </p>
              </div>

              {/* Restrained Monochrome Actions */}
              <div className="flex items-center gap-2.5 pt-1">
                <Button variant="primary" size="md" onClick={onCreateNote}>
                  新建笔记
                </Button>
                <Button variant="secondary" size="md" onClick={onOpenTemplates}>
                  从模板新建
                </Button>
                {onToggleAiPanel && (
                  <Button
                    variant="secondary"
                    size="md"
                    icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.85} />}
                    onClick={onToggleAiPanel}
                  >
                    AI 助手
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
        {renderAiDrawer()}
      </main>
    )
  }

  return (
    <main className={`${islandShellClass} flex flex-col`}>
      <EditorHeader
        note={note}
        isMac={isMac}
        sidebarCollapsed={sidebarCollapsed}
        viewMode={viewMode}
        showFormatBar={showFormatBar}
        showOutline={showOutline}
        showAiPanel={showAiPanel}
        backlinksCount={backlinks.length}
        fontStyle={fontStyle}
        fontSize={fontSize}
        typewriterMode={typewriterMode}
        paragraphFocus={paragraphFocus}
        onToggleSidebar={onToggleSidebar}
        onToggleFormatBar={() => setShowFormatBar((v) => !v)}
        onViewModeChange={onViewModeChange}
        onToggleOutline={() => {
          setShowOutline((v) => {
            const next = !v
            if (next) setOutlineEverOpened(true)
            return next
          })
        }}
        onToggleAiPanel={onToggleAiPanel}
        onFontStyleChange={setFontStyle}
        onFontSizeChange={setFontSize}
        onToggleTypewriter={() => {
          setTypewriterMode((v) => {
            const next = !v
            onToast(next ? '已开启打字机滚动（输入行保持视野居中）' : '已关闭打字机滚动', 'info')
            return next
          })
        }}
        onToggleParagraphFocus={() => {
          setParagraphFocus((v) => {
            const next = !v
            onToast(next ? '已开启段落聚焦（柔化非当前段落）' : '已关闭段落聚焦', 'info')
            return next
          })
        }}
        onPolishTypography={handlePolishTypography}
        onInsertCodeBlock={() => {
          if (isRichMode) richRef.current?.insertCodeBlock()
          else splitRef.current?.insertCodeBlock('ts')
        }}
        onOpenTableModal={() => setTableModalOpen(true)}
        onPickImage={() => void handlePickImage()}
        onInsertCallout={() => {
          if (isRichMode) richRef.current?.insertCallout('tip')
          else splitRef.current?.wrap('\n> [!TIP]\n> ', '\n', '输入重点提示')
        }}
        onInsertMathBlock={() => {
          if (isRichMode) richRef.current?.insertMathBlock()
          else splitRef.current?.wrap('\n$$\n', '\n$$\n', 'E = mc^2')
        }}
        onInsertMermaidBlock={() => {
          if (isRichMode) richRef.current?.insertMermaidBlock()
          else
            splitRef.current?.wrap(
              '\n```mermaid\nflowchart LR\n    A["开始"] --> B["完成"]\n```\n'
            )
        }}
        onInsertDetailsBlock={() => {
          if (isRichMode) richRef.current?.insertDetailsBlock()
          else
            splitRef.current?.wrap(
              '\n<details>\n<summary>点击展开详情</summary>\n\n',
              '\n\n</details>\n',
              '输入折叠内容…'
            )
        }}
        onInsertHorizontalRule={() => {
          if (isRichMode) richRef.current?.insertHorizontalRule()
          else splitRef.current?.wrap('\n---\n')
        }}
        onOpenLinkPrompt={() => {
          if (isRichMode) richRef.current?.openLinkPrompt()
          else splitRef.current?.wrap('[', '](https://)', '链接文字')
        }}
        onOpenWikiLinkPrompt={() => {
          if (isRichMode) richRef.current?.openWikiLinkPrompt()
          else splitRef.current?.wrap('[[', ']]', '笔记标题')
        }}
        onInsertTimestamp={() => {
          const ts = formatNow()
          if (isRichMode) richRef.current?.insertText(ts)
          else splitRef.current?.wrap(ts)
        }}
        onInsertToc={() => {
          commitFocusedNodeViewDraft()
          const items = extractHeadingsFromMarkdown(note.contentMd || '').filter(
            (h) => h.level >= 1 && h.level <= 4
          )
          if (items.length === 0) {
            onToast('当前文档还没有标题（# / ##），添加标题后再生成目录', 'info')
            return
          }
          const minLvl = Math.min(...items.map((h) => h.level))
          const tocLines = items.map(
            (h) => `${'  '.repeat(Math.max(0, h.level - minLvl))}- ${h.text}`
          )
          const tocBlock = `\n## 目录\n\n${tocLines.join('\n')}\n\n`
          if (isRichMode && richRef.current) {
            richRef.current.insertMarkdownBlock(tocBlock)
          } else if (splitRef.current) {
            splitRef.current.insertTextAtCursor(tocBlock)
          } else {
            onChangeContent(`${tocBlock}${note.contentMd}`)
          }
          onToast(`已生成 ${items.length} 项文档目录`, 'success')
        }}
        onCopyRichText={(theme) => void handleCopyRichText(theme)}
        onExportNote={onExportNote}
        onExportVaultZip={onExportVaultZip}
        onExportSqliteBackup={onExportSqliteBackup}
        onOpenHistory={onOpenHistory}
        onOpenFind={() => {
          if (isRichMode) richRef.current?.openFind()
          else splitRef.current?.openFind()
        }}
        onTogglePin={() => onTogglePin(note)}
        onToggleFavorite={() => onToggleFavorite(note)}
        onDuplicateNote={() => void onDuplicateNote(note.id)}
        onSaveAsTemplate={onSaveAsTemplate ? () => void onSaveAsTemplate(note.id) : undefined}
        onOpenNoteReminder={onOpenNoteReminder}
        onDeleteNote={() => void onDeleteNote(note.id)}
      />

      {tabsBar}

      {/* Main Workspace: Left Outline Drawer | Center Document Column | Right AI Drawer */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <SatinDrawer
          open={showOutline}
          widthPx={outlineWidth}
          side="left"
          dragging={draggingOutline}
          unmountOnExit={false}
        >
          {outlineEverOpened && (
            <OutlinePanel
              noteId={note.id}
              noteTitle={note.title}
              headings={headings}
              activeHeadingIndex={activeHeadingIdx}
              backlinks={backlinks}
              onJumpHeading={handleJumpHeading}
              onSelectNote={onSelectNote}
              onClose={() => setShowOutline(false)}
              onCopyWikiLink={
                onCopyWikiLink
                  ? () => onCopyWikiLink(note.title || '无标题笔记')
                  : undefined
              }
            />
          )}
        </SatinDrawer>

        {showOutline && (
          <div
            title="拖拽调整大纲宽度"
            onMouseDown={(e) => {
              e.preventDefault()
              outlineDragRef.current = { startX: e.clientX, startWidth: outlineWidth }
              setDraggingOutline(true)
            }}
            className={`pane-resizer ${draggingOutline ? 'dragging' : ''}`}
          />
        )}

        <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
          <SatinCollapse
            open={showFormatBar && viewMode !== 'preview' && !note.isDeleted}
            unmountOnExit
            className="shrink-0"
          >
            <FormatBar
              active={isRichMode ? activeFormat : undefined}
              onUndo={() => {
                if (isRichMode) richRef.current?.undo()
                else splitRef.current?.undo()
              }}
              onRedo={() => {
                if (isRichMode) richRef.current?.redo()
                else splitRef.current?.redo()
              }}
              onToggleHeading={(lvl) => {
                if (isRichMode) richRef.current?.toggleHeading(lvl)
                else splitRef.current?.linePrefix(`${'#'.repeat(lvl)} `)
              }}
              onToggleBold={() => {
                if (isRichMode) richRef.current?.toggleBold()
                else splitRef.current?.wrap('**', '**', '加粗')
              }}
              onToggleItalic={() => {
                if (isRichMode) richRef.current?.toggleItalic()
                else splitRef.current?.wrap('*', '*', '斜体')
              }}
              onToggleUnderline={() => {
                if (isRichMode) richRef.current?.toggleUnderline()
                else splitRef.current?.wrap('<u>', '</u>', '下划线')
              }}
              onToggleHighlight={() => {
                if (isRichMode) richRef.current?.toggleHighlight()
                else splitRef.current?.wrap('==', '==', '高亮')
              }}
              onToggleStrike={() => {
                if (isRichMode) richRef.current?.toggleStrike()
                else splitRef.current?.wrap('~~', '~~', '删除线')
              }}
              onToggleCode={() => {
                if (isRichMode) richRef.current?.toggleCode()
                else splitRef.current?.wrap('`', '`', 'code')
              }}
              onToggleBlockquote={() => {
                if (isRichMode) richRef.current?.toggleBlockquote()
                else splitRef.current?.linePrefix('> ')
              }}
              onToggleBulletList={() => {
                if (isRichMode) richRef.current?.toggleBulletList()
                else splitRef.current?.linePrefix('- ')
              }}
              onToggleOrderedList={() => {
                if (isRichMode) richRef.current?.toggleOrderedList()
                else splitRef.current?.linePrefix('1. ')
              }}
              onToggleTaskList={() => {
                if (isRichMode) richRef.current?.toggleTaskList()
                else splitRef.current?.linePrefix('- [ ] ')
              }}
            />
          </SatinCollapse>
          {note.isDeleted && (
            <div className="px-6 py-2 bg-danger-soft border-b border-separator flex items-center justify-between gap-3 text-footnote text-danger mv-slide-down">
              <span>此笔记位于废纸篓中（只读）</span>
              <Button
                variant="destructive"
                size="sm"
                icon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => void onRestoreNote(note.id)}
              >
                放回原处
              </Button>
            </div>
          )}

          {note.isConflictCopy && !note.isDeleted && (
            <div className="px-6 py-2 bg-warning-soft border-b border-separator flex items-center justify-between gap-3 text-footnote text-primary mv-slide-down">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-warning shrink-0" strokeWidth={1.75} />
                <span className="truncate">多端同时编辑产生的冲突副本，可与原笔记对比处理</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  variant="primary"
                  size="sm"
                  icon={<GitCompare className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => onOpenConflictCompare(note.id)}
                >
                  对比
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void onResolveConflict(note.id, 'keep_as_normal')}
                >
                  保留为独立笔记
                </Button>
              </div>
            </div>
          )}

          {/* Clean Borderless Editorial Title & Pill Metadata Strip */}
          <div className="shrink-0">
            <div
              className={
                viewMode === 'split'
                  ? 'px-8 pt-6 pb-2.5'
                  : 'max-w-[760px] w-full mx-auto px-8 pt-7 pb-2.5'
              }
            >
              <input
                type="text"
                disabled={note.isDeleted}
                value={note.title}
                onChange={(e) => onChangeTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if (isRichMode) richRef.current?.focus()
                    else splitRef.current?.focus()
                  }
                }}
                placeholder="无标题笔记"
                className="w-full text-[28px] font-bold leading-[1.24] tracking-[-0.028em] bg-transparent text-primary placeholder:text-tertiary/65 focus:outline-none select-text"
              />

              <div className="mt-2.5 flex items-center flex-wrap gap-1.5 text-caption text-secondary">
                <DropdownSelect
                  ariaLabel="选择所属文件夹"
                  disabled={note.isDeleted}
                  value={note.folderId || ''}
                  options={folderOptions}
                  searchable={folders.length >= 6}
                  searchPlaceholder="搜索文件夹…"
                  leadingIcon={<FolderIcon className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  size="xs"
                  variant="ghost"
                  menuWidthClass="w-60"
                  className="-ml-1.5 rounded-full bg-subtle/60 hover:bg-subtle px-2"
                  onChange={(val) => onChangeFolder(val || null)}
                />

                <span className="px-2 py-0.5 rounded-full bg-subtle/50 text-tertiary tabular-nums">
                  {formatRelativeTime(note.updatedAt)}编辑
                </span>

                {note.tags.map((tag) => (
                  <span
                    key={tag.id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-subtle/75 border border-separator/60 text-secondary text-caption hover:border-separator-strong transition-colors"
                  >
                    {onSelectTag ? (
                      <button
                        type="button"
                        title={`按标签 #${tag.name} 筛选侧边栏`}
                        onClick={() => onSelectTag(tag.id)}
                        className="inline-flex items-center gap-0.5 hover:text-accent transition-colors"
                      >
                        <span className="text-tertiary">#</span>
                        <span>{tag.name}</span>
                      </button>
                    ) : (
                      <>
                        <span className="text-tertiary">#</span>
                        <span>{tag.name}</span>
                      </>
                    )}
                    {!note.isDeleted && (
                      <button
                        type="button"
                        aria-label={`移除标签 ${tag.name}`}
                        onClick={() => void onRemoveTag(note.id, tag.id)}
                        className="text-tertiary hover:text-danger transition-colors"
                      >
                        <X className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                    )}
                  </span>
                ))}

                {!note.isDeleted &&
                  (addingTag ? (
                    <div className="relative inline-flex items-center">
                      <input
                        autoFocus
                        value={tagInput}
                        onChange={(e) => setTagInput(e.target.value)}
                        onBlur={() => void handleSubmitTag()}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return
                          if (e.key === 'ArrowDown' && tagPickerOptions.length > 0) {
                            e.preventDefault()
                            setTagHighlightIdx((i) => (i + 1) % tagPickerOptions.length)
                            return
                          }
                          if (e.key === 'ArrowUp' && tagPickerOptions.length > 0) {
                            e.preventDefault()
                            setTagHighlightIdx(
                              (i) => (i - 1 + tagPickerOptions.length) % tagPickerOptions.length
                            )
                            return
                          }
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            const chosen = tagPickerOptions[tagHighlightIdx]
                            if (chosen) {
                              void handleSubmitTag(chosen.name)
                            } else {
                              void handleSubmitTag()
                            }
                            return
                          }
                          if (e.key === 'Escape') {
                            e.preventDefault()
                            setAddingTag(false)
                            setTagInput('')
                          }
                        }}
                        placeholder="选择或新建标签"
                        className="w-28 px-2 py-0.5 text-caption rounded-[5px] border border-accent bg-window text-primary focus:outline-none focus:ring-2 focus:ring-accent/20 select-text"
                      />
                      {tagPickerOptions.length > 0 && (
                        <div
                          role="listbox"
                          aria-label="已有标签建议"
                          className="absolute left-0 top-full mt-1.5 z-40 w-48 max-h-52 overflow-y-auto mv-thin-scroll p-1 rounded-xl bg-elevated/98 backdrop-blur-xl border border-separator-strong shadow-popover space-y-0.5"
                        >
                          {tagPickerOptions.map((opt, idx) => {
                            const active = idx === tagHighlightIdx
                            return (
                              <button
                                key={`${opt.kind}:${opt.name}`}
                                type="button"
                                role="option"
                                aria-selected={active}
                                onMouseDown={(e) => e.preventDefault()}
                                onMouseEnter={() => setTagHighlightIdx(idx)}
                                onClick={() => void handleSubmitTag(opt.name)}
                                className={`w-full h-7 px-2 rounded-lg text-left text-caption flex items-center justify-between gap-2 transition-colors ${
                                  active
                                    ? 'bg-accent-soft text-accent font-medium'
                                    : 'text-primary hover:bg-subtle'
                                }`}
                              >
                                <span className="truncate flex items-center gap-1 min-w-0">
                                  {opt.kind === 'create' ? (
                                    <>
                                      <Plus className="w-3 h-3 shrink-0" strokeWidth={2} />
                                      <span className="truncate">创建 #{opt.name}</span>
                                    </>
                                  ) : (
                                    <>
                                      <span className="text-tertiary">#</span>
                                      <span className="truncate">{opt.name}</span>
                                    </>
                                  )}
                                </span>
                                {typeof opt.count === 'number' && opt.count > 0 && (
                                  <span className="text-caption font-mono text-tertiary tabular-nums shrink-0">
                                    {opt.count}
                                  </span>
                                )}
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAddingTag(true)}
                      className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-caption text-tertiary hover:text-accent hover:bg-subtle/80 transition-colors"
                    >
                      <Plus className="w-3 h-3" strokeWidth={1.85} />
                      <span>标签</span>
                    </button>
                  ))}
              </div>
            </div>
          </div>

          {/* Editor Canvas */}
          <div
            className={`flex-1 min-h-0 flex overflow-hidden ${editorFontClass}`}
            style={{ ['--mv-font-size' as string]: `${fontSize}px` }}
          >
            {viewMode === 'edit' && (
              <RichMarkdownEditor
                ref={richRef}
                note={note}
                isDark={isDark}
                showFormatBar={showFormatBar}
                typewriterMode={typewriterMode}
                paragraphFocus={paragraphFocus}
                trackActiveHeading={showOutline}
                onActiveHeadingChange={setActiveHeadingIdx}
                onHeadingsChange={handleRichHeadingsChange}
                onDirty={onDirty}
                onChangeContent={onChangeContent}
                onOpenWikiLink={(title) => void onOpenWikiLink(title)}
                onOpenImageLightbox={(src) => setLightboxSrc(src)}
                onPickImage={() => void handlePickImage()}
                onOpenTableModal={() => setTableModalOpen(true)}
                onActiveFormatChange={setActiveFormat}
                onAskAiWithSelection={(payload) => handleAskAiWithSelection('rich', payload)}
                onToast={onToast}
              />
            )}

            {viewMode === 'split' && (
              <Suspense fallback={<div className="flex-1 basis-1/2 bg-window border-r border-separator" />}>
                <SplitCodeEditor
                  ref={splitRef}
                  note={note}
                  isDark={isDark}
                  previewRef={previewRef}
                  onOpenTableModal={() => setTableModalOpen(true)}
                  onPickImage={(f, t) => void handlePickImage(f, t)}
                  onChangeContent={onChangeContent}
                  onAskAiWithSelection={(payload) => handleAskAiWithSelection('split', payload)}
                  onToast={onToast}
                />
              </Suspense>
            )}

            {viewMode !== 'edit' && (
              <Suspense
                fallback={
                  <div
                    className={`h-full flex-1 ${viewMode === 'split' ? 'basis-1/2 bg-list' : 'bg-window'}`}
                  />
                }
              >
                <PreviewPane
                  ref={previewPaneRef}
                  note={note}
                  isDark={isDark}
                  isSplit={viewMode === 'split'}
                  previewRef={previewRef}
                  trackActiveHeading={showOutline}
                  onActiveHeadingChange={setActiveHeadingIdx}
                  onClick={(e) => void handlePreviewClick(e)}
                  onOpenTemplates={onOpenTemplates}
                  onOpenTableModal={() => setTableModalOpen(true)}
                  onHeadingsChange={handlePreviewHeadingsChange}
                />
              </Suspense>
            )}
          </div>
        </div>

        {renderAiDrawer()}
      </div>

      <EditorFooter
        wordCount={note.wordCount}
        contentMd={note.contentMd}
        saving={saving}
        saveFailed={saveFailed}
        onRetrySave={onRetrySave}
        sidebarCollapsed={sidebarCollapsed}
        typewriterMode={viewMode === 'edit' && typewriterMode}
        paragraphFocus={viewMode === 'edit' && paragraphFocus}
        onToggleSidebar={onToggleSidebar}
        onToggleTypewriter={() => setTypewriterMode((v) => !v)}
        onToggleParagraphFocus={() => setParagraphFocus((v) => !v)}
        onOpenNoteReminder={!note.isDeleted ? onOpenNoteReminder : undefined}
      />

      <LazyPresence open={tableModalOpen}>
        <Suspense fallback={null}>
          <TableBuilderModal
            open={tableModalOpen}
            onClose={() => setTableModalOpen(false)}
            onInsert={(mdTable) => {
              if (isRichMode && richRef.current) {
                richRef.current.insertMarkdownBlock(mdTable)
                return
              }
              if (splitRef.current) {
                splitRef.current.insertTextAtCursor(mdTable)
              } else {
                onChangeContent(`${note.contentMd}${mdTable}`)
              }
            }}
          />
        </Suspense>
      </LazyPresence>

      {lightboxPresence.present &&
        lastLightboxSrcRef.current &&
        createPortal(
          <div
            onClick={() => setLightboxSrc(null)}
            className={`fixed inset-0 z-[90] bg-overlay backdrop-blur-md flex items-center justify-center p-8 cursor-zoom-out ${
              lightboxPresence.phase === 'closing' ? 'mv-backdrop-out' : 'mv-backdrop-in'
            }`}
          >
            <div className="absolute top-4 right-4">
              <IconButton label="关闭预览" shortcut="Esc" onClick={() => setLightboxSrc(null)}>
                <X className="w-5 h-5" strokeWidth={1.75} />
              </IconButton>
            </div>
            <img
              src={lastLightboxSrcRef.current}
              alt="图片预览"
              onClick={(e) => e.stopPropagation()}
              className={`max-w-[92vw] max-h-[88vh] rounded-2xl shadow-modal ring-1 ring-white/15 object-contain cursor-default ${
                lightboxPresence.phase === 'closing' ? 'mv-sheet-out' : 'mv-sheet-in'
              }`}
            />
          </div>,
          document.body
        )}
    </main>
  )
}

import { FeatureBoundary } from '../ui/FeatureBoundary'
/**
 * Markdown 编辑器主容器：双模编辑（富文本/分屏源码）、标题元数据与右侧大纲/AI 检查器。
 * 作者：Xuesong Tang
 */
import { isPageGuidePreparing } from '../ui/PageGuide'
import { TagPill } from '../ui'
import React, { lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Folder as FolderIcon,
  Plus,
  AlertTriangle,
  RotateCcw,
  NotebookPen,
  Focus,
  AlignVerticalJustifyCenter,
  Minimize2,
  GitCompare,
  Sparkles
} from 'lucide-react'
import type {
  Folder,
  InstalledPluginRecord,
  Note,
  NoteLockStatus,
  NoteSummary,
  PublishTheme,
  Tag
} from '@shared/types'
import type { WebhookChannel } from '@shared/webhook'
import { CONTENT_ZOOM, usePref } from '../utils/prefs'
import { shortcut } from '../data/shortcuts'
import { resolveTagColor } from '../utils/tagColor'
import { BootSplashReady } from '../utils/bootSplash'
import { polishMarkdownTypography } from '@shared/textPolish'
import type { HeadingNumberingMode } from '@shared/headingNumbering'
import {
  deriveExtractedNoteTitle,
  extractSectionRangeFromMarkdown
} from '@shared/noteExtract'
import { sanitizeReminderPrefillTitle } from './editor/taskListActions'
import { buildFolderHierarchy } from '../utils/folders'
import { findMatchingHeadingIndex } from '@shared/wikiLinks'
import {
  extractFencedCodeAtSourceLine,
  extractHeadingsFromMarkdown,
  toggleTaskCheckboxInMarkdown
} from '../utils/markdownLight'
import type { SectionMoveDirection } from '../utils/sectionMove'
import { formatRelativeTime } from '../utils/format'
import { copyTextToClipboard } from '../utils/clipboardWrite'
import {
  Button,
  CloseButton,
  formatShortcut,
  Sheet,
  DropdownSelect,
  IconButton,
  LaunchLoadingOverlay,
  LazyPresence,
  SatinDrawer
} from '../ui'
import { ContentZoomControls } from './ContentZoomControls'
import { MainWindowMaximizeButton } from './MainWindowMaximizeButton'
import { EditorHeader, type EditorViewMode } from './editor/EditorHeader'
import { LockedNoteView } from './NoteLockModals'
import { PluginToolbarMenu } from './editor/PluginToolbarMenu'
import { FormatBar } from './editor/FormatBar'
import type { TocHeading } from './editor/OutlinePanel'
import type { SlashRecipe } from './editor/slashCommands'
import { InspectorPanel } from './editor/InspectorPanel'
import { EditorFooter } from './editor/EditorFooter'
import { commitFocusedNodeViewDraft, registerEditorContentFlusher } from './editor/nodeViewDraft'
import type {
  ActiveFormatState,
  EditorCursorAnchor,
  RichEditorHandle,
  SaveSelectionSnippetPayload,
  SelectionAiPayload,
  SelectionPluginPayload,
  TableEditRequest
} from './editor/RichMarkdownEditor'
import {
  SaveSnippetModal,
  SnippetPickerModal,
  suggestSnippetName,
  type SnippetItem
} from './editor/SnippetPickerModal'
import type { SelectionPluginOption } from './editor/SelectionBubble'
import type { SplitCodeEditorHandle } from './editor/SplitCodeEditor'
import type { MermaidLightboxPayload } from './editor/MermaidLightboxModal'

const EMPTY_FORMAT_STATE: ActiveFormatState = {
  h1: false,
  h2: false,
  h3: false,
  h4: false,
  bold: false,
  italic: false,
  underline: false,
  highlight: false,
  strike: false,
  code: false,
  link: false,
  canUndo: false,
  canRedo: false,
  blockquote: false,
  bulletList: false,
  orderedList: false,
  taskList: false
}

const codeCopyTimers = new WeakMap<HTMLButtonElement, number>()
import type { PreviewPaneHandle } from './editor/PreviewPane'
import type { PluginToAiHandoffPayload } from '@shared/workbenchTypes'
import type { AiSelectionContext } from './AiAssistantPanel'
import {
  extractSectionMarkdownByHeadingIndex,
  verifyAiReplacementPreflight,
  type AiReplaceOutcome,
  type AiReplacementTarget,
  type EditorCursorContextSnapshot
} from '../utils/aiContext'

// Lazy-load Tiptap / lowlight RichMarkdownEditor so WelcomeScreen, HomeDashboard & Split-only sessions skip ~750 KB JS!
const loadRich = () => import('./editor/RichMarkdownEditor').then((m) => ({ default: m.RichMarkdownEditor }))
const loadSplit = () => import('./editor/SplitCodeEditor')
const loadPreview = () => import('./editor/PreviewPane')
const MermaidLightboxModal = lazy(() =>
  import('./editor/MermaidLightboxModal').then((m) => ({ default: m.MermaidLightboxModal }))
)
const RichMarkdownEditor = lazy(loadRich)
const SplitCodeEditor = lazy(loadSplit)
const PreviewPane = lazy(loadPreview)

// Begin only the requested mode while the save barrier and note IPC are in flight.
// A speculative failure must not cancel a save. React.lazy owns actual render errors.
export function preloadEditor(mode: EditorViewMode): void {
  if (mode === 'edit') void loadRich().catch(() => undefined)
  else {
    if (mode === 'split') void loadSplit().catch(() => undefined)
    void loadPreview().catch(() => undefined)
  }
}

const AiAssistantPanel = lazy(() => import('./AiAssistantPanel'))
const InlineAiBar = lazy(() =>
  import('./ai/InlineAiBar').then((m) => ({ default: m.InlineAiBar }))
)
const AiTitleTagSuggestionBar = lazy(() =>
  import('./ai/AiTitleTagSuggestionBar').then((m) => ({ default: m.AiTitleTagSuggestionBar }))
)
const AiRelatedNotesPanel = lazy(() =>
  import('./ai/AiRelatedNotesPanel').then((m) => ({ default: m.AiRelatedNotesPanel }))
)
const TableBuilderModal = lazy(() =>
  import('./TableBuilderModal').then((m) => ({ default: m.TableBuilderModal }))
)
const SecretDocumentEditor = lazy(() =>
  import('./SecretDocumentEditor').then((m) => ({ default: m.SecretDocumentEditor }))
)
const NoteReferencePane = lazy(() =>
  import('./editor/NoteReferencePane').then((m) => ({ default: m.NoteReferencePane }))
)

export type { EditorViewMode }

export interface MarkdownEditorHandle {
  insertMarkdown: (markdown: string) => boolean
  getSelectedText: () => string | null
  captureScrollRatio: () => void
  openInlineAi: (initialCapabilityId?: string) => boolean
}

interface MarkdownEditorProps {
  workspaceVisible?: boolean
  emptyView?: React.ReactNode
  focusMode?: boolean
  onToggleFocus?: () => void
  syncControl?: React.ReactNode
  note: Note | null
  folders: Folder[]
  allTags?: Tag[]
  backlinks: NoteSummary[]
  saving: boolean
  saveFailed: boolean
  onRetrySave: () => void
  isDark: boolean
  sidebarCollapsed: boolean
  viewMode: EditorViewMode
  onViewModeChange: (mode: EditorViewMode) => void
  onToggleSidebar: () => void
  onDirty?: () => void
  onClean?: () => void
  onChangeTitle: (title: string, noteId?: string) => void
  onChangeContent: (contentMd: string, noteId?: string) => void
  onChangeFolder: (folderId: string | null) => void
  onMoveNotePicker?: (note: Note, anchor: HTMLElement) => void
  onTogglePin: (note: Note) => void
  onToggleFavorite: (note: Note) => void
  lockStatus?: NoteLockStatus
  onUnlockNotes?: (password: string) => Promise<boolean>
  onToggleLock?: (note: Note) => void
  onToggleSecret?: (note: Note) => void
  onRelockSession?: () => void
  onDuplicateNote: (noteId: string) => Promise<void>
  onSaveAsTemplate?: (noteId: string) => Promise<void>
  onExtractToNewNote?: (params: {
    folderId: string | null
    title: string
    contentMd: string
  }) => Promise<Note | null>
  onOpenNoteReminder?: (prefillTitle?: string) => void
  onDeleteNote: (noteId: string) => Promise<void>
  onAddTag: (noteId: string, tagName: string) => Promise<void>
  onRemoveTag: (noteId: string, tagId: string) => Promise<void>
  onSelectTag?: (tagId: string) => void
  onCopyWikiLink?: (title: string) => void
  onCopyNoteFile?: (noteId: string) => Promise<void>
  onLocateNoteInTree?: (noteId: string) => void
  onOpenConflictCompare: (copyId: string) => void
  onResolveConflict: (noteId: string, action: 'keep_as_normal' | 'delete') => Promise<void>
  onRestoreNote: (noteId: string) => Promise<void>
  onOpenWikiLink: (title: string) => Promise<void>
  onOpenHistory: () => void
  onCreateNote: () => void
  onOpenTemplates: () => void
  onExportNote: (format: 'md' | 'md_zip' | 'docx' | 'html' | 'encrypted_html' | 'pdf' | 'txt' | 'csv') => void
  onExportVaultZip: () => void
  onExportSqliteBackup: () => void
  onSelectNote: (noteId: string, headingPath?: string) => void
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
  showAiPanel?: boolean
  onToggleAiPanel?: () => void
  onOpenAiPanel?: () => void
  onOpenAiSettings?: () => void
  onOpenNotificationSettings?: () => void
  onCreateNoteFromAi?: (title: string, markdown: string) => Promise<void | boolean>
  requestedAiConversation?: { id: string; seq: number } | null
  onConsumeRequestedAiConversation?: () => void
  pluginAiHandoff?: PluginToAiHandoffPayload | null
  onClearPluginAiHandoff?: () => void
  externalAiPromptRequest?: {
    id: number
    prompt: string
    label?: string
    enableKb?: boolean
    imageDataUrl?: string
    capabilityId?: string
    initialAssistantReply?: string
  } | null
  onClearExternalAiPromptRequest?: () => void
  plugins?: InstalledPluginRecord[]
  onOpenPlugin?: (pluginId: string) => void
  onOpenPluginWithSelection?: (pluginId: string, text: string) => void
  onOpenPluginCenter?: () => void
  onInstallPluginFromFile?: () => void
  editorHandleRef?: React.MutableRefObject<MarkdownEditorHandle | null>
  tabsBar?: React.ReactNode
  focusTrigger?: number
  titleFocusTrigger?: number
  pendingHeadingJump?: { noteId: string; heading: string; citation?: boolean; seq: number } | null
  onConsumeHeadingJump?: () => void
  referenceNote?: Note | null
  onCloseReferenceNote?: () => void
  onOpenReferenceInMain?: (noteId: string) => void
  onNavigateReferenceWikiLink?: (title: string, openInMain: boolean) => void
}

const NoteTitleInput = React.memo(function NoteTitleInput({
  noteId,
  title,
  disabled,
  readOnly = false,
  inputRef,
  onChangeTitle,
  onEnter
}: {
  noteId: string
  title: string
  disabled: boolean
  readOnly?: boolean
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  onChangeTitle: (value: string, noteId?: string) => void
  onEnter: () => void
}) {
  const [localTitle, setLocalTitle] = useState(title)
  const localTitleRef = useRef(title)
  localTitleRef.current = localTitle
  const lastEmittedRef = useRef(title)
  const ownedNoteIdRef = useRef(noteId)
  const timerRef = useRef<number | null>(null)
  const onChangeRef = useRef(onChangeTitle)
  onChangeRef.current = onChangeTitle

  const flushTitle = useCallback((value: string) => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (value !== lastEmittedRef.current) {
      lastEmittedRef.current = value
      onChangeRef.current(value, ownedNoteIdRef.current)
    }
  }, [])

  // Sync external title updates (note switch, undo, git reload) before first paint without clobbering active typing
  useLayoutEffect(() => {
    if (ownedNoteIdRef.current !== noteId) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
      ownedNoteIdRef.current = noteId
      lastEmittedRef.current = title
      localTitleRef.current = title
      setLocalTitle(title)
    } else if (title !== lastEmittedRef.current) {
      lastEmittedRef.current = title
      localTitleRef.current = title
      setLocalTitle(title)
    }
  }, [noteId, title])

  // Register with global editor content flusher so keyboard note-switch, tab-close,
  // Cmd+Q, and background sync flush pending debounced title edits before saving.
  useEffect(() => {
    const unregister = registerEditorContentFlusher(() => {
      if (ownedNoteIdRef.current === noteId) {
        flushTitle(localTitleRef.current)
      }
    })
    return () => {
      unregister()
      if (ownedNoteIdRef.current === noteId && timerRef.current !== null) {
        flushTitle(localTitleRef.current)
      } else if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [noteId, flushTitle])

  const isTitleLocked = disabled || readOnly

  return (
    <textarea
      rows={1}
      ref={inputRef}
      aria-label="笔记标题"
      readOnly={isTitleLocked}
      tabIndex={isTitleLocked ? -1 : undefined}
      value={localTitle}
      onChange={(e) => {
        if (isTitleLocked) return
        const next = e.target.value.replace(/[\r\n]+/g, ' ')
        localTitleRef.current = next
        setLocalTitle(next)
        if (timerRef.current !== null) window.clearTimeout(timerRef.current)
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null
          lastEmittedRef.current = next
          onChangeRef.current(next, ownedNoteIdRef.current)
        }, 180)
      }}
      onBlur={(e) => {
        if (isTitleLocked) return
        flushTitle(e.currentTarget.value)
      }}
      onKeyDown={(e) => {
        if (isTitleLocked) return
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'Enter') {
          e.preventDefault()
          flushTitle(e.currentTarget.value)
          onEnter()
        }
      }}
      placeholder="无标题笔记"
      className={`mv-document-title block w-full resize-none bg-transparent placeholder:text-tertiary focus:outline-none select-text ${
        readOnly ? 'cursor-default' : ''
      }`}
    />
  )
})

export const MarkdownEditor: React.FC<MarkdownEditorProps> = React.memo(({
  workspaceVisible = true,
  emptyView,
  focusMode = false,
  onToggleFocus,
  syncControl,
  note,
  folders,
  allTags = [],
  backlinks,
  saving,
  saveFailed,
  onRetrySave,
  isDark,
  sidebarCollapsed,
  viewMode,
  onViewModeChange,
  onToggleSidebar,
  onDirty,
  onClean,
  onChangeTitle,
  onChangeContent,
  onChangeFolder,
  onMoveNotePicker,
  onTogglePin,
  onToggleFavorite,
  lockStatus,
  onUnlockNotes,
  onToggleLock,
  onToggleSecret,
  onRelockSession,
  onDuplicateNote,
  onSaveAsTemplate,
  onExtractToNewNote,
  onOpenNoteReminder,
  onDeleteNote,
  onAddTag,
  onRemoveTag,
  onSelectTag,
  onCopyWikiLink,
  onCopyNoteFile,
  onLocateNoteInTree,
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
  onOpenNotificationSettings,
  onCreateNoteFromAi,
  requestedAiConversation,
  onConsumeRequestedAiConversation,
  pluginAiHandoff,
  onClearPluginAiHandoff,
  externalAiPromptRequest,
  onClearExternalAiPromptRequest,
  plugins = [],
  onOpenPlugin,
  onOpenPluginWithSelection,
  onOpenPluginCenter,
  onInstallPluginFromFile,
  editorHandleRef,
  tabsBar,
  focusTrigger,
  titleFocusTrigger,
  pendingHeadingJump,
  onConsumeHeadingJump,
  referenceNote,
  onCloseReferenceNote,
  onOpenReferenceInMain,
  onNavigateReferenceWikiLink
}) => {
  // Keep the floating formatting controls visible unless explicitly collapsed.
  const [showFormatBar, setShowFormatBar] = usePref('formatBar')
  const [inspectorOpen, setInspectorOpen] = usePref('showInspector')
  const [formatBrushMode, setFormatBrushMode] = useState<'off' | 'once' | 'locked'>('off')
  const [inspectorTab] = usePref('inspectorTab')
  const showOutline = workspaceVisible && inspectorOpen && inspectorTab === 'outline'
  const [outlineEverOpened, setOutlineEverOpened] = useState(inspectorOpen)
  const [storedWidth, setOutlineWidth] = usePref('inspectorWidth')
  const [hasCustomWidth, setHasCustomWidth] = useState(
    () => localStorage.getItem('mv:inspectorWidth') !== null
  )
  const inspectorMaxWidth = inspectorTab === 'ai' ? 600 : 420
  const outlineWidth =
    inspectorTab === 'ai' && !hasCustomWidth ? 380 : Math.min(inspectorMaxWidth, storedWidth)
  const [draggingOutline, setDraggingOutline] = useState(false)
  const [inspectorBoundaryHit, setInspectorBoundaryHit] = useState<'min' | 'max' | null>(null)
  const inspectorBoundaryTimerRef = useRef<number | null>(null)
  useEffect(() => () => {
    if (inspectorBoundaryTimerRef.current !== null) window.clearTimeout(inspectorBoundaryTimerRef.current)
  }, [])
  const noteRef = useRef(note)
  noteRef.current = note
  const outlineDragRef = useRef<{ startX: number; startWidth: number }>({
    startX: 0,
    startWidth: 260
  })
  const [activeHeadingIdx, setActiveHeadingIdx] = useState(-1)
  const [addingTag, setAddingTag] = useState(false)
  const [tagInput, setTagInput] = useState('')
  const [tagHighlightIdx, setTagHighlightIdx] = useState(0)
  const [aiEverOpened, setAiEverOpened] = useState(Boolean(showAiPanel))
  const [aiSelectionRequest, setAiSelectionRequest] = useState<AiSelectionContext | null>(null)
  const [aiRecipeRequest, setAiRecipeRequest] = useState<{ id: number; noteId: string; recipe: 'continue' | 'summary' | 'tasks' } | null>(null)
  const [inlineAiState, setInlineAiState] = useState<{
    open: boolean
    noteId: string
    noteTitle: string
    mode: 'rich' | 'split'
    selectionText: string
    textBeforeCursor: string
    noteContentMd: string
    initialCapabilityId?: string
    selectionTarget?: AiReplacementTarget | null
  } | null>(null)
  const [localSidebarHandoff, setLocalSidebarHandoff] = useState<{
    id: number
    prompt: string
    label?: string
    initialAssistantReply?: string
  } | null>(null)
  const [aiFlags, setAiFlags] = useState<{ autoTitleTags: boolean; semanticIndex: boolean }>({
    autoTitleTags: false,
    semanticIndex: false
  })
  const [vaultNoteTitles, setVaultNoteTitles] = useState<string[]>([])
  const vaultNoteTitlesSigRef = useRef('')

  useEffect(() => {
    if (!workspaceVisible) return
    let alive = true
    const refreshTitles = () => {
      void window.api
        ?.listNotes?.({})
        .then((list) => {
          if (!alive || !Array.isArray(list)) return
          const titles: string[] = []
          for (const item of list) {
            if (!item || item.isDeleted) continue
            const t = typeof item.title === 'string' ? item.title.trim() : ''
            if (t) titles.push(t)
          }
          const sig = titles.join('\u0001')
          if (sig !== vaultNoteTitlesSigRef.current) {
            vaultNoteTitlesSigRef.current = sig
            setVaultNoteTitles(titles)
          }
        })
        .catch(() => undefined)
    }
    refreshTitles()
    const unsubReload = window.api?.onVaultReloaded?.(() => {
      refreshTitles()
    })
    return () => {
      alive = false
      unsubReload?.()
    }
  }, [workspaceVisible, note?.id, note?.title, folders, allTags, backlinks])
  useEffect(() => {
    if (!workspaceVisible) return
    let alive = true
    void window.api?.getAiConfig?.().then((cfg) => {
      if (alive && cfg?.features) {
        setAiFlags({
          autoTitleTags: Boolean(cfg.features.autoTitleTags),
          semanticIndex: Boolean(cfg.features.semanticIndex)
        })
      }
    }).catch(() => undefined)
    const unsub = window.api?.onAiConfigChanged?.((cfg) => {
      if (alive && cfg?.features) {
        setAiFlags({
          autoTitleTags: Boolean(cfg.features.autoTitleTags),
          semanticIndex: Boolean(cfg.features.semanticIndex)
        })
      }
    })
    return () => {
      alive = false
      unsub?.()
    }
  }, [workspaceVisible])

  useEffect(() => {
    if (showAiPanel) {
      setInlineAiState(null)
    }
  }, [showAiPanel])

  const openInlineAiBar = useCallback(
    (
      initialCapabilityId?: string,
      explicitSelection?: { text: string; target?: AiReplacementTarget | null }
    ): boolean => {
      const cur = noteRef.current
      if (!cur || cur.isDeleted || viewMode === 'preview') return false
      const locked = Boolean(
        cur.isLocked && (cur.lockedContentRedacted || !lockStatus?.sessionUnlocked)
      )
      if (locked) {
        onToast('当前笔记已加锁，请先解锁后再使用行内 AI', 'info')
        return false
      }
      const mode: 'rich' | 'split' = viewMode === 'edit' ? 'rich' : 'split'
      const cursorCtx =
        mode === 'rich'
          ? richRef.current?.getCursorContext() ?? null
          : splitRef.current?.getCursorContext() ?? null
      const selText =
        explicitSelection?.text ??
        (mode === 'rich' ? richRef.current?.getSelectedText() : splitRef.current?.getSelectedText()) ??
        ''
      setInlineAiState({
        open: true,
        noteId: cur.id,
        noteTitle: cur.title,
        mode,
        selectionText: selText,
        textBeforeCursor: cursorCtx?.textBeforeCursor ?? cur.contentMd,
        noteContentMd: cur.contentMd,
        initialCapabilityId,
        selectionTarget: explicitSelection?.target ?? null
      })
      return true
    },
    [lockStatus?.sessionUnlocked, onToast, viewMode]
  )

  const aiRecipeSeq = useRef(0)
  const handleAiRecipe = useCallback((recipe: SlashRecipe) => {
    if (!note || note.isDeleted) return
    if (recipe === 'inline') {
      openInlineAiBar()
      return
    }
    const inlineCapMap: Partial<Record<SlashRecipe, string>> = {
      outline: 'write.outline',
      translate: 'write.translate',
      table: 'write.to-table',
      flowchart: 'write.flowchart',
      mindmap: 'write.mindmap',
      critique: 'write.critique',
      flashcards: 'write.flashcards',
      brainstorm: 'write.brainstorm',
      meeting: 'write.meeting',
      weekly: 'write.weekly-report'
    }
    const mappedCap = inlineCapMap[recipe]
    if (mappedCap) {
      openInlineAiBar(mappedCap)
      return
    }
    setAiSelectionRequest(null)
    setAiRecipeRequest({ id: ++aiRecipeSeq.current, noteId: note.id, recipe: recipe as 'continue' | 'summary' | 'tasks' })
    onOpenAiPanel?.()
  }, [note?.id, note?.isDeleted, onOpenAiPanel, openInlineAiBar])
  const aiSelectionSeqRef = useRef(0)
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const lastLightboxSrcRef = useRef<string | null>(null)
  if (lightboxSrc) lastLightboxSrcRef.current = lightboxSrc
  const [mermaidLightbox, setMermaidLightbox] = useState<MermaidLightboxPayload | null>(null)
  const [tableModal, setTableModal] = useState<{ noteId: string; edit?: TableEditRequest } | null>(null)
  const tableModalOpen = !!tableModal && tableModal.noteId === note?.id && !note.isDeleted
  const openTableModal = useCallback(() => {
    const cur = noteRef.current
    if (cur && !cur.isDeleted) setTableModal({ noteId: cur.id })
  }, [])
  useEffect(() => {
    setTableModal((current) => current?.noteId === note?.id ? current : null)
    setMermaidLightbox(null)
  }, [note?.id])

  const [snippetSession, setSnippetSession] = useState<{
    mode: 'edit' | 'split'
    anchor: EditorCursorAnchor
  } | null>(null)
  const [saveSnippetDraft, setSaveSnippetDraft] = useState<{
    noteId: string
    contentMd: string
    suggestedName: string
  } | null>(null)
  const [savingSnippet, setSavingSnippet] = useState(false)

  const handleOpenSnippetPicker = useCallback(
    (mode: 'edit' | 'split', anchor: EditorCursorAnchor) => {
      const cur = noteRef.current
      if (!cur || cur.id !== anchor.noteId || cur.isDeleted) return
      if (cur.isLocked && (cur.lockedContentRedacted || !lockStatus?.sessionUnlocked)) {
        onToast('请先解锁当前笔记', 'info')
        return
      }
      setSnippetSession({ mode, anchor })
    },
    [lockStatus?.sessionUnlocked, onToast]
  )
  const handleOpenSnippetPickerRef = useRef(handleOpenSnippetPicker)
  handleOpenSnippetPickerRef.current = handleOpenSnippetPicker

  const handleOpenRichSnippetPicker = useCallback(
    (anchor: EditorCursorAnchor) => handleOpenSnippetPicker('edit', anchor),
    [handleOpenSnippetPicker]
  )
  const handleOpenSplitSnippetPicker = useCallback(
    (anchor: EditorCursorAnchor) => handleOpenSnippetPicker('split', anchor),
    [handleOpenSnippetPicker]
  )

  const handleCloseSnippetPicker = useCallback(() => {
    setSnippetSession((current) => {
      if (current) {
        const cur = noteRef.current
        if (cur && cur.id === current.anchor.noteId && viewModeRef.current === current.mode) {
          const anchor = current.anchor
          const mode = current.mode
          requestAnimationFrame(() => {
            if (mode === 'edit') richRef.current?.restoreCursorAnchor(anchor)
            else splitRef.current?.restoreCursorAnchor(anchor)
          })
        }
      }
      return null
    })
  }, [])

  const handlePickSnippet = useCallback(
    (snippet: SnippetItem) => {
      const session = snippetSession
      setSnippetSession(null)
      if (!session) return
      const cur = noteRef.current
      if (
        !cur ||
        cur.id !== session.anchor.noteId ||
        cur.isDeleted ||
        viewModeRef.current !== session.mode ||
        (cur.isLocked && (cur.lockedContentRedacted || !lockStatus?.sessionUnlocked))
      ) {
        onToast('当前笔记或视图已切换，已取消本次片段插入', 'info')
        return
      }
      const inserted =
        session.mode === 'edit'
          ? richRef.current?.insertMarkdownAtAnchor(session.anchor, snippet.contentMd)
          : splitRef.current?.insertMarkdownAtAnchor(session.anchor, snippet.contentMd)
      if (inserted) {
        onToast(`已插入片段「${snippet.name}」`, 'success')
      } else {
        onToast('原插入位置已失效，已取消本次片段插入', 'info')
      }
    },
    [snippetSession, lockStatus?.sessionUnlocked, onToast]
  )

  const handleSaveSelectionAsSnippet = useCallback(
    (payload: SaveSelectionSnippetPayload) => {
      const cur = noteRef.current
      if (!cur || cur.id !== payload.noteId || cur.isDeleted) return
      if (cur.isLocked) {
        onToast('已加锁笔记的内容受隐私保护，不能存为普通片段', 'info')
        return
      }
      const clean = payload.contentMd.trim()
      if (!clean) return
      setSaveSnippetDraft({
        noteId: payload.noteId,
        contentMd: clean,
        suggestedName: suggestSnippetName(clean)
      })
    },
    [onToast]
  )

  const handleConfirmSaveSnippet = useCallback(
    async (name: string) => {
      if (!saveSnippetDraft) return
      setSavingSnippet(true)
      try {
        await window.api.saveSnippetAsTemplate({
          name,
          contentMd: saveSnippetDraft.contentMd,
          sourceNoteId: saveSnippetDraft.noteId
        })
        setSaveSnippetDraft(null)
        onToast(`已存为片段「${name}」，输入 /片段 即可复用`, 'success')
      } catch (err) {
        onToast(err instanceof Error ? err.message : '保存片段失败', 'error')
      } finally {
        setSavingSnippet(false)
      }
    },
    [saveSnippetDraft, onToast]
  )

  useEffect(() => {
    const lockedRedacted = Boolean(
      note?.isLocked && (note.lockedContentRedacted || !lockStatus?.sessionUnlocked)
    )
    setSnippetSession((current) => {
      if (!current) return null
      if (
        !note ||
        note.id !== current.anchor.noteId ||
        note.isDeleted ||
        lockedRedacted ||
        viewMode !== current.mode
      ) {
        return null
      }
      return current
    })
    setSaveSnippetDraft((current) => {
      if (!current) return null
      if (note && note.id === current.noteId && note.isLocked) return null
      return current
    })
  }, [note?.id, note?.isDeleted, note?.isLocked, note?.lockedContentRedacted, lockStatus?.sessionUnlocked, viewMode])
  const [activeFormat, setActiveFormat] = useState<ActiveFormatState>(EMPTY_FORMAT_STATE)
  const [richHeadingsState, setRichHeadingsState] = useState<{
    noteId: string
    items: TocHeading[]
  }>({ noteId: '', items: [] })
  const [previewHeadingsState, setPreviewHeadingsState] = useState<{
    noteId: string
    items: TocHeading[]
  }>({ noteId: '', items: [] })
  const [fontStyle, setFontStyle] = usePref('fontStyle')
  const [fontSize, setFontSize] = usePref('fontSize')
  const [docZoom] = usePref('docZoom')
  const [typewriterMode, setTypewriterMode] = usePref('typewriterMode')
  const [paragraphFocus, setParagraphFocus] = usePref('paragraphFocus')

  const richRef = useRef<RichEditorHandle | null>(null)
  const splitRef = useRef<SplitCodeEditorHandle | null>(null)
  const previewRef = useRef<HTMLDivElement | null>(null)
  const previewPaneRef = useRef<PreviewPaneHandle | null>(null)
  const pendingScrollRatioRef = useRef<number | null>(null)

  const isRichMode = viewMode === 'edit'
  const usesRichSurface = viewMode === 'edit' || viewMode === 'preview'
  const isReadOnly = Boolean(note?.isDeleted || viewMode === 'preview')
  const viewModeRef = useRef<EditorViewMode>(viewMode)
  viewModeRef.current = viewMode
  const prevViewModeRef = useRef<EditorViewMode>(viewMode)

  const captureCurrentScrollRatio = useCallback(() => {
    let ratio = 0
    if (usesRichSurface && richRef.current) {
      ratio = richRef.current.getScrollRatio()
    } else if (viewMode === 'split' && splitRef.current) {
      ratio = splitRef.current.getScrollRatio()
    } else if (previewRef.current) {
      const el = previewRef.current
      const max = el.scrollHeight - el.clientHeight
      ratio = max > 0 ? Math.max(0, Math.min(1, el.scrollTop / max)) : 0
    }
    pendingScrollRatioRef.current = ratio > 0.01 ? ratio : null
  }, [usesRichSurface, viewMode])

  const handleViewModeChangeWithScroll = useCallback(
    (nextMode: EditorViewMode) => {
      if (nextMode === viewMode) return
      const switchingWithinRich =
        (viewMode === 'edit' && nextMode === 'preview') ||
        (viewMode === 'preview' && nextMode === 'edit')
      if (!switchingWithinRich) {
        captureCurrentScrollRatio()
      }
      onViewModeChange(nextMode)
    },
    [viewMode, captureCurrentScrollRatio, onViewModeChange]
  )

  const setContentScrollRatio = useCallback((ratio: number): boolean => {
    if (usesRichSurface) {
      if (!richRef.current) return false
      richRef.current.setScrollRatio(ratio)
      return true
    }
    if (viewMode === 'split') {
      if (!splitRef.current) return false
      splitRef.current.setScrollRatio(ratio)
    }
    if (previewPaneRef.current) {
      previewPaneRef.current.setScrollRatio(ratio)
      return true
    }
    const preview = previewRef.current
    if (preview) {
      preview.scrollTop = Math.round(Math.max(0, preview.scrollHeight - preview.clientHeight) * ratio)
      return true
    }
    return viewMode === 'split'
  }, [viewMode])

  useLayoutEffect(() => {
    const modeChanged = prevViewModeRef.current !== viewMode
    prevViewModeRef.current = viewMode
    const ratio = pendingScrollRatioRef.current
    const titleFocusPending = Boolean(titleFocusTrigger && handledTitleFocus.current !== titleFocusTrigger)
    const shouldRefocus =
      modeChanged &&
      !titleFocusPending &&
      (viewMode === 'edit' || viewMode === 'split') &&
      Boolean(note && !note.isDeleted)
    if (ratio === null && !shouldRefocus) return

    let tries = 0
    let timer = 0
    let raf = 0
    let scrollApplied = ratio === null
    let focusApplied = !shouldRefocus

    const apply = () => {
      tries++
      if (!scrollApplied && ratio !== null && setContentScrollRatio(ratio)) {
        pendingScrollRatioRef.current = null
        scrollApplied = true
      }
      const editor = viewMode === 'edit' ? richRef.current : splitRef.current
      if (!focusApplied && editor) {
        editor.focus()
        focusApplied = true
      }

      if (scrollApplied && focusApplied) return
      if (tries < 10) {
        timer = window.setTimeout(apply, 40)
      } else {
        pendingScrollRatioRef.current = null
      }
    }

    // Try synchronously before paint (eliminates 40ms scroll-top-0 jump when editor chunk is cached),
    // then confirm on next frame if still mounting
    apply()
    if (!scrollApplied || !focusApplied) {
      raf = requestAnimationFrame(apply)
    }
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
    }
  }, [viewMode, note?.id, note?.isDeleted, titleFocusTrigger, docZoom, setContentScrollRatio])

  const selectionPlugins = useMemo<SelectionPluginOption[]>(() => {
    const enabled = plugins.filter(
      (p) =>
        p.enabled &&
        p.manifest.kind !== 'web-tool' &&
        p.manifest.id !== 'builtin.screenshot-pin'
    )
    const ordered = [...enabled.filter((p) => p.pinned), ...enabled.filter((p) => !p.pinned)]
    return ordered.map((p) => ({
      id: p.manifest.id,
      label: p.manifest.shortName || p.manifest.name,
      icon: p.manifest.icon
    }))
  }, [plugins])

  const handlePluginWithSelection = useCallback(
    ({ pluginId, text }: SelectionPluginPayload) => {
      const cur = noteRef.current
      if (!cur || cur.isDeleted) return
      onOpenPluginWithSelection?.(pluginId, text)
    },
    [onOpenPluginWithSelection]
  )
  const handleOpenWikiLinkCb = useCallback((title: string) => void onOpenWikiLink(title), [onOpenWikiLink])
  const handleEditTable = useCallback((edit: TableEditRequest) => {
    const cur = noteRef.current
    if (cur) setTableModal({ noteId: cur.id, edit })
  }, [])

  useEffect(() => {
    if (!editorHandleRef) return
    editorHandleRef.current = {
      insertMarkdown: (markdown) => {
        const cur = noteRef.current
        if (!cur || cur.isDeleted) return false
        commitFocusedNodeViewDraft()
        if (isRichMode && richRef.current) {
          richRef.current.insertMarkdownBlock(markdown)
          return true
        }
        if (viewMode === 'split' && splitRef.current) {
          splitRef.current.insertTextAtCursor(markdown)
          return true
        }
        onChangeContent(`${cur.contentMd}${markdown}`)
        return true
      },
      getSelectedText: () => {
        const cur = noteRef.current
        if (!cur || cur.isDeleted) return null
        if (usesRichSurface) return richRef.current?.getSelectedText() ?? null
        if (viewMode === 'split') return splitRef.current?.getSelectedText() ?? null
        return null
      },
      captureScrollRatio: captureCurrentScrollRatio,
      openInlineAi: (initialCapabilityId?: string) => openInlineAiBar(initialCapabilityId)
    }
    return () => {
      editorHandleRef.current = null
    }
  }, [editorHandleRef, isRichMode, usesRichSurface, note?.id, note?.isDeleted, onChangeContent, viewMode, captureCurrentScrollRatio, openInlineAiBar])

  useEffect(() => {
    if (showAiPanel) {
      setAiEverOpened(true)
    }
  }, [showAiPanel])
  useEffect(() => {
    if (inspectorOpen) {
      setOutlineEverOpened(true)
      return
    }
    if (!outlineEverOpened && !aiEverOpened) {
      return
    }
    const timer = !aiEverOpened
      ? window.setTimeout(() => {
          setOutlineEverOpened(false)
        }, 45_000)
      : null
    const unsubTrim = window.api.onMemoryTrim?.(() => {
      setOutlineEverOpened(false)
      setAiEverOpened(false)
    })
    return () => {
      if (timer !== null) window.clearTimeout(timer)
      unsubTrim?.()
    }
  }, [inspectorOpen, outlineEverOpened, aiEverOpened])

  const handleRichHeadingsChange = useCallback((noteId: string, items: TocHeading[]) => {
    setRichHeadingsState((prev) => {
      if (
        prev.noteId === noteId &&
        prev.items.length === items.length &&
        prev.items.every(
          (h, i) => h.id === items[i].id && h.level === items[i].level && h.text === items[i].text
        )
      ) {
        return prev
      }
      return { noteId, items }
    })
  }, [])

  const handlePreviewHeadingsChange = useCallback((noteId: string, items: TocHeading[]) => {
    setPreviewHeadingsState((prev) => {
      if (
        prev.noteId === noteId &&
        prev.items.length === items.length &&
        prev.items.every(
          (h, i) => h.id === items[i].id && h.level === items[i].level && h.text === items[i].text
        )
      ) {
        return prev
      }
      return { noteId, items }
    })
  }, [])

  useEffect(() => {
    setActiveHeadingIdx(-1)
    setAddingTag(false)
    setTagInput('')
    setFormatBrushMode('off')
  }, [note?.id])

  useEffect(() => {
    setActiveHeadingIdx(-1)
    setFormatBrushMode('off')
    if (viewMode === 'edit') {
      setPreviewHeadingsState({ noteId: '', items: [] })
    } else {
      setRichHeadingsState({ noteId: '', items: [] })
    }
  }, [viewMode])

  const currentNoteIdRef = useRef(note?.id ?? null)
  currentNoteIdRef.current = note?.id ?? null

  const handlePickImage = useCallback(
    async (replaceFrom?: number, replaceTo?: number) => {
      const targetNoteId = currentNoteIdRef.current
      if (!targetNoteId) return
      const atts = await window.api.pickAndSaveImages()
      if (!atts || atts.length === 0) return
      if (currentNoteIdRef.current !== targetNoteId) return

      if (viewModeRef.current === 'edit' && richRef.current) {
        for (const a of atts) {
          richRef.current.insertImage(a.relPath, a.originalName)
        }
        return
      }

      const mdLines = atts.map((a) => `![${a.originalName}](${a.relPath})`).join('\n')
      if (splitRef.current) {
        splitRef.current.insertTextAtCursor(mdLines, replaceFrom, replaceTo)
      } else {
        const cur = noteRef.current
        if (cur && cur.id === targetNoteId) {
          onChangeContent(`${cur.contentMd}\n${mdLines}`)
        }
      }
    },
    [onChangeContent]
  )

  const titleRef = useRef<HTMLTextAreaElement>(null)
  const handledTitleFocus = useRef(0)
  const [richReadyVersion, setRichReadyVersion] = useState(0)
  const handleRichRef = useCallback((instance: RichEditorHandle | null) => {
    richRef.current = instance
    if (instance) setRichReadyVersion((v) => v + 1)
  }, [])
  useLayoutEffect(() => {
    if (!titleFocusTrigger || handledTitleFocus.current === titleFocusTrigger) return
    const focusTitle = () => {
      const input = titleRef.current ?? document.querySelector<HTMLTextAreaElement>('.mv-document-title')
      if (!input?.isConnected || input.disabled || !input.getClientRects().length) return false
      input.focus({ preventScroll: true })
      input.select()
      if (document.activeElement !== input) return false
      handledTitleFocus.current = titleFocusTrigger
      return true
    }
    if (focusTitle()) return
    const timeout = window.setTimeout(focusTitle, 180)
    return () => window.clearTimeout(timeout)
  }, [titleFocusTrigger, note?.id, viewMode, richReadyVersion])
  const handledEditorFocus = useRef(0)
  useEffect(() => {
    if (!focusTrigger || handledEditorFocus.current === focusTrigger) return
    if (!workspaceVisible || !note) return
    if (isRichMode) {
      if (!richRef.current) return
      handledEditorFocus.current = focusTrigger
      richRef.current.focus()
    } else if (viewMode === 'split') {
      if (!splitRef.current) return
      handledEditorFocus.current = focusTrigger
      splitRef.current.focus()
    }
  }, [focusTrigger, isRichMode, viewMode, workspaceVisible, note, richReadyVersion])

  const headings = useMemo<TocHeading[]>(() => {
    if (!note || !showOutline) return []
    if (usesRichSurface) {
      if (richHeadingsState.noteId === note.id) return richHeadingsState.items
      return extractHeadingsFromMarkdown(note.contentMd || '')
    }
    if (previewHeadingsState.noteId === note.id) return previewHeadingsState.items
    return extractHeadingsFromMarkdown(note.contentMd || '')
  }, [
    note,
    showOutline,
    usesRichSurface,
    richHeadingsState,
    previewHeadingsState
  ])
  const headingsRef = useRef(headings)
  headingsRef.current = headings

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
    if (!addingTag || !note) return [] as Array<{ kind: 'existing' | 'create'; name: string; color?: string | null; count?: number }>
    const attachedLower = new Set(note.tags.map((t) => t.name.toLowerCase()))
    const q = tagInput.trim()
    const qLower = q.toLowerCase()
    const matches = allTags
      .filter((t) => !attachedLower.has(t.name.toLowerCase()) && (!qLower || t.name.toLowerCase().includes(qLower)))
      .slice(0, 8)
      .map((t) => ({ kind: 'existing' as const, name: t.name, color: t.color, count: t.noteCount }))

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
    if (!draggingOutline) return
    let rafId: number | null = null
    let pendingWidth = outlineDragRef.current.startWidth
    const drawerEl = document.querySelector<HTMLElement>('.mv-editor-inspector')
    const drawerInnerEl = drawerEl?.querySelector<HTMLElement>('.mv-satin-drawer-inner') ?? null
    const onMove = (e: MouseEvent) => {
      const delta = outlineDragRef.current.startX - e.clientX
      pendingWidth = Math.max(
        220,
        Math.min(inspectorMaxWidth, Math.round(outlineDragRef.current.startWidth + delta))
      )
      if (rafId === null) {
        rafId = requestAnimationFrame(() => {
          rafId = null
          // Mutate drawer DOM width directly during drag -> 0 React re-renders at 60Hz!
          if (drawerEl) drawerEl.style.width = `${pendingWidth}px`
          if (drawerInnerEl) drawerInnerEl.style.width = `${pendingWidth}px`
        })
      }
    }
    const onUp = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      setHasCustomWidth(true)
      setOutlineWidth(pendingWidth)
      setDraggingOutline(false)
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('mousemove', onMove, { passive: true })
    window.addEventListener('mouseup', onUp)
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [draggingOutline, inspectorMaxWidth, setOutlineWidth])

  const handleJumpHeading = useCallback(
    (h: TocHeading, idxOverride?: number) => {
      const idx = idxOverride ?? headings.findIndex((item) => item.id === h.id)
      if (idx >= 0) setActiveHeadingIdx(idx)
      if (usesRichSurface && idx >= 0) {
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
    [headings, usesRichSurface, viewMode]
  )

  // Jump to a wiki link or AI citation once the target note is loaded and rendered.
  useEffect(() => {
    if (!pendingHeadingJump || !note || note.id !== pendingHeadingJump.noteId) return
    if (note.isLocked && (note.lockedContentRedacted || !lockStatus?.sessionUnlocked)) {
      onToast(`已打开「${note.title}」，解锁后可定位到章节「${pendingHeadingJump.heading}」`, 'info')
      onConsumeHeadingJump?.()
      return
    }
    const candidateHeadings =
      headings.length > 0 ? headings : extractHeadingsFromMarkdown(note.contentMd)
    const { heading, citation } = pendingHeadingJump
    let idx = -1
    if (citation) {
      // Match the entire path before falling back to the leaf for repeated section names.
      const stack: TocHeading[] = []
      idx = candidateHeadings.findIndex((h) => {
        while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop()
        stack.push(h)
        return stack.map((item) => item.text).join(' › ') === heading
      })
      if (idx < 0 && (heading === note.title || heading === '正文')) {
        onConsumeHeadingJump?.()
        return
      }
    }
    if (idx < 0) idx = findMatchingHeadingIndex(candidateHeadings, citation ? heading.split('›').pop()!.trim() : heading)
    if (idx < 0) {
      onToast(`已打开「${note.title}」，但未找到章节「${pendingHeadingJump.heading}」`, 'info')
      onConsumeHeadingJump?.()
      return
    }
    const targetHeading = candidateHeadings[idx]
    let cancelled = false
    const timer = window.setTimeout(() => {
      if (cancelled) return
      handleJumpHeading(targetHeading, idx)
      onConsumeHeadingJump?.()
    }, 90)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [
    pendingHeadingJump,
    note,
    headings,
    lockStatus?.sessionUnlocked,
    handleJumpHeading,
    onConsumeHeadingJump,
    onToast
  ])

  const handlePreviewClick = useCallback(
    async (e: React.MouseEvent<HTMLDivElement>) => {
      const rawTarget = e.target
      const target =
        rawTarget instanceof Element
          ? rawTarget
          : rawTarget instanceof Node
            ? rawTarget.parentElement
            : null
      if (!target) return
      const curNote = noteRef.current
      const curViewMode = viewModeRef.current

      // Never trigger link/image navigation if user just finished dragging a text selection
      const domSel = window.getSelection()
      if (domSel && !domSel.isCollapsed && domSel.toString().trim().length > 0) {
        return
      }

      if (
        target.tagName === 'INPUT' &&
        target.getAttribute('type') === 'checkbox' &&
        curNote &&
        !curNote.isDeleted
      ) {
        const idxAttr = target.getAttribute('data-task-index')
        if (idxAttr !== null) {
          const idx = parseInt(idxAttr, 10)
          if (!Number.isNaN(idx)) {
            commitFocusedNodeViewDraft()
            const liveMd =
              curViewMode === 'split' && splitRef.current
                ? splitRef.current.getMarkdown()
                : curNote.contentMd
            onChangeContent(toggleTaskCheckboxInMarkdown(liveMd, idx), curNote.id)
          }
        }
        return
      }

      const copyBtn = target.closest<HTMLButtonElement>('.code-copy-btn')
      if (copyBtn) {
        const encoded = copyBtn.getAttribute('data-copy-code')
        const codeCard = copyBtn.closest<HTMLElement>('.code-card')
        let rawCode: string | null = null
        if (encoded) {
          try {
            rawCode = decodeURIComponent(encoded)
          } catch {
            rawCode = null
          }
        } else {
          // For mega truncated preview cards (>15k lines / >1.5 MB), extract the full lossless fence body from live Markdown
          const sourceLineAttr = codeCard?.getAttribute('data-source-line')
          if (codeCard?.classList.contains('code-card-truncated') && sourceLineAttr !== null && sourceLineAttr !== undefined) {
            const sourceLine = Number(sourceLineAttr)
            if (Number.isInteger(sourceLine) && sourceLine >= 0) {
              const liveMd =
                curViewMode === 'split' && splitRef.current
                  ? splitRef.current.getMarkdown()
                  : (curNote?.contentMd ?? '')
              rawCode = extractFencedCodeAtSourceLine(liveMd, sourceLine)
            }
          }
          if (rawCode === null) {
            rawCode = codeCard?.querySelector('pre code')?.textContent ?? ''
          }
        }
        if (rawCode !== null) {
          try {
            const ok = await copyTextToClipboard(rawCode)
            if (!ok) {
              onToast('复制代码失败，请重试', 'error')
              return
            }
            const prevTimer = codeCopyTimers.get(copyBtn)
            if (prevTimer !== undefined) window.clearTimeout(prevTimer)
            copyBtn.textContent = '已复制'
            copyBtn.classList.add('copied')
            const timer = window.setTimeout(() => {
              codeCopyTimers.delete(copyBtn)
              if (!copyBtn.isConnected) return
              copyBtn.textContent = '复制'
              copyBtn.classList.remove('copied')
            }, 1600)
            codeCopyTimers.set(copyBtn, timer)
          } catch {
            onToast('复制代码失败，请重试', 'error')
          }
        }
        return
      }

      const wikiEl = target.closest<HTMLAnchorElement>('.md-wikilink, .md-autolink')
      if (wikiEl) {
        e.preventDefault()
        const title = wikiEl.getAttribute('data-wikilink')
        if (title) await onOpenWikiLink(title)
        return
      }

      // Intercept links in Preview / Read mode: jump smoothly for #anchor links, open externally for http/mailto
      const anchorEl = target.closest<HTMLAnchorElement>('a[href]')
      if (anchorEl) {
        const href = anchorEl.getAttribute('href') || ''
        e.preventDefault()
        if (href.startsWith('#')) {
          let targetSlug = href.slice(1)
          try {
            targetSlug = decodeURIComponent(targetSlug)
          } catch {
            // keep raw fragment
          }
          const curHeadings = headingsRef.current
          const idx = curHeadings.findIndex((h) => h.slug === targetSlug || h.id === targetSlug)
          if (idx >= 0) {
            handleJumpHeading(curHeadings[idx], idx)
            return
          }
          const container = previewRef.current
          if (container && targetSlug) {
            const nodes = container.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')
            for (let i = 0; i < nodes.length; i++) {
              const el = nodes[i]
              if (el.getAttribute('data-heading-slug') === targetSlug || el.id === targetSlug) {
                el.scrollIntoView({
                  behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
                    ? 'instant'
                    : 'smooth',
                  block: 'start'
                })
                return
              }
            }
          }
          return
        }
        if (/^(https?:\/\/|mailto:)/i.test(href)) {
          window.open(href, '_blank')
        }
        return
      }

      const mermaidBlock = target.closest<HTMLElement>('.mermaid-block.mermaid-rendered')
      if (mermaidBlock) {
        const svg = mermaidBlock.querySelector('svg')
        if (svg) {
          const encoded = mermaidBlock.getAttribute('data-mermaid') ?? ''
          let decoded = ''
          try {
            decoded = decodeURIComponent(encoded)
          } catch {
            decoded = encoded
          }
          setMermaidLightbox({
            code: decoded,
            svgHtml: svg.outerHTML,
            isDark,
            title: '流程图预览'
          })
          return
        }
      }

      if (target.tagName === 'IMG' && (target.classList.contains('md-zoomable-img') || Boolean(target.closest('.markdown-preview')))) {
        const src = target.getAttribute('src')
        if (src) setLightboxSrc(src)
      }
    },
    [handleJumpHeading, isDark, onChangeContent, onOpenWikiLink, onToast]
  )

  const handlePreviewClickEvent = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      void handlePreviewClick(e)
    },
    [handlePreviewClick]
  )

  const handleSplitPickImage = useCallback(
    (f?: number, t?: number) => {
      void handlePickImage(f, t)
    },
    [handlePickImage]
  )

  const handleClearAiSelectionRequest = useCallback(() => {
    setAiSelectionRequest(null)
  }, [])

  const handleOpenAiSettingsCb = useCallback(() => {
    onOpenAiSettings?.()
  }, [onOpenAiSettings])

  const [webhookChannels, setWebhookChannels] = useState<WebhookChannel[]>([])
  useEffect(() => {
    let active = true
    window.api
      .listWebhookChannels()
      .then((list) => {
        if (active) setWebhookChannels(list)
      })
      .catch(() => {
        if (active) setWebhookChannels([])
      })
    const unsub = window.api.onWebhookChannelsChanged((next) => {
      if (active) setWebhookChannels(next)
    })
    return () => {
      active = false
      unsub()
    }
  }, [])
  const enabledWebhookChannels = useMemo(
    () => webhookChannels.filter((c) => c.enabled && c.hasWebhookUrl),
    [webhookChannels]
  )

  const handleCreateNoteFromAiCb = useCallback(
    async (title: string, md: string) => onCreateNoteFromAi ? onCreateNoteFromAi(title, md) : false,
    [onCreateNoteFromAi]
  )

  const getLiveMarkdown = useCallback(() => {
    commitFocusedNodeViewDraft()
    const editor = viewMode === 'edit' ? richRef.current : viewMode === 'split' ? splitRef.current : null
    return editor?.getMarkdown() ?? noteRef.current?.contentMd ?? ''
  }, [viewMode])

  const handleCopyMarkdown = useCallback(async () => {
    try {
      const markdown = getLiveMarkdown()
      if (!markdown.trim()) {
        onToast('当前笔记还没有正文', 'info')
        return
      }
      const ok = await copyTextToClipboard(markdown)
      if (!ok) {
        onToast('复制 Markdown 正文失败，请重试', 'error')
        return
      }
      onToast('已复制 Markdown 正文', 'success')
    } catch {
      onToast('复制 Markdown 正文失败，请重试', 'error')
    }
  }, [getLiveMarkdown, onToast])

  const handleCopyRichText = useCallback(
    async (theme: PublishTheme = 'apple') => {
      const cur = noteRef.current
      if (!cur) return
      const liveMd = getLiveMarkdown()
      const [{ renderMarkdownWithToc }, { getLoadedKatex, loadKatex }] = await Promise.all([
        import('../utils/markdown'),
        import('../utils/katexLoader')
      ])
      let compiled = renderMarkdownWithToc(liveMd)
      if (compiled.hasMath && !getLoadedKatex()) {
        await loadKatex()
        compiled = renderMarkdownWithToc(liveMd)
      }
      let htmlForPublish = compiled.html
      if (compiled.hasMermaid || /class="mermaid-block"/i.test(htmlForPublish)) {
        const { renderNoteMermaidImagesToPngMap, replaceMermaidBlocksInHtmlWithPngs } = await import(
          '../utils/mermaidExport'
        )
        const pngMap = await renderNoteMermaidImagesToPngMap(liveMd, { scale: 2 })
        if (Object.keys(pngMap).length > 0) {
          htmlForPublish = replaceMermaidBlocksInHtmlWithPngs(htmlForPublish, pngMap)
        }
      }
      await window.api.writeStyledClipboard(htmlForPublish, liveMd, theme, cur.title)
      const labelMap: Record<PublishTheme, string> = {
        apple: '已复制为富文本（Apple 极简排版）',
        wechat: '已复制到剪贴板（可直接粘贴到公众号 / 飞书）',
        editorial: '已复制为富文本（纸墨杂志排版）'
      }
      onToast(labelMap[theme], 'success')
    },
    [getLiveMarkdown, onToast]
  )

  const handlePushToWebhookCb = useCallback(
    async (channelId: string) => {
      const cur = noteRef.current
      if (!cur || cur.isDeleted) return
      if (cur.isLocked) {
        onToast('已加锁的笔记不能直接推送到外部群机器人', 'error')
        return
      }
      const liveMd = getLiveMarkdown()
      try {
        const res = await window.api.pushNoteToWebhook(channelId, cur.id, {
          title: cur.title,
          markdown: liveMd
        })
        if (res.ok) {
          onToast(
            res.truncated
              ? `已推送到「${res.channelName}」（内容较长，已自动截断）`
              : `已推送到「${res.channelName}」`,
            'success'
          )
        } else {
          onToast(res.error || '推送失败，请检查机器人配置', 'error')
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        onToast(
          msg.replace(/^Error invoking remote method '[^']+':\s*/i, '').trim() || '推送失败',
          'error'
        )
      }
    },
    [getLiveMarkdown, onToast]
  )

  const handlePolishTypography = useCallback(() => {
    const cur = noteRef.current
    if (!cur || cur.isDeleted) return
    const liveMd = getLiveMarkdown()
    const res = polishMarkdownTypography(liveMd)
    if (res.changeCount === 0 || res.content === liveMd) {
      onToast('当前文档排版已很整洁，无需调整', 'info')
      return
    }
    if (isRichMode && richRef.current) {
      richRef.current.replaceFullMarkdown(res.content)
    } else {
      onChangeContent(res.content, cur.id)
    }
    onToast(`已完成中英智能排版（优化 ${res.changeCount} 处间距与空行，支持 ${formatShortcut('Mod+Z')} 撤销）`, 'success')
  }, [getLiveMarkdown, isRichMode, onChangeContent, onToast])

  const handleSubmitTag = useCallback(
    async (overrideName?: string) => {
      const cur = noteRef.current
      if (!cur) return
      const trimmed = (overrideName ?? tagInput).trim()
      if (trimmed) await onAddTag(cur.id, trimmed)
      setTagInput('')
      setAddingTag(false)
    },
    [onAddTag, tagInput]
  )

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
      const cur = noteRef.current
      if (!cur || cur.isDeleted) return
      const block = `\n\n${markdown.trim()}\n\n`
      if (isRichMode && richRef.current) {
        richRef.current.insertMarkdownBlock(block)
      } else if (splitRef.current) {
        splitRef.current.insertTextAtCursor(block)
      } else {
        onChangeContent(`${cur.contentMd.trimEnd()}${block}`)
      }
      onToast('已插入到当前笔记', 'success')
    },
    [isRichMode, onChangeContent, onToast]
  )

  const handleAppendMarkdownFromAi = useCallback(
    (markdown: string) => {
      const cur = noteRef.current
      if (!cur || cur.isDeleted) return
      const trimmed = markdown.trim()
      if (!trimmed) return
      const base = (
        isRichMode && richRef.current ? richRef.current.getMarkdown() : cur.contentMd
      ).trimEnd()
      const nextMd = base ? `${base}\n\n${trimmed}\n` : `${trimmed}\n`
      if (isRichMode && richRef.current) {
        richRef.current.replaceFullMarkdown(nextMd)
      } else {
        onChangeContent(nextMd, cur.id)
      }
      onToast(`已追加到当前笔记末尾（支持 ${formatShortcut('Mod+Z')} 撤销）`, 'success')
    },
    [isRichMode, onChangeContent, onToast]
  )

  const handleAskAiWithSelection = useCallback(
    (source: 'rich' | 'split', payload: SelectionAiPayload) => {
      const cur = noteRef.current
      if (!cur) return
      if (payload.action === 'more' || payload.action === 'flowchart') {
        openInlineAiBar(
          payload.action === 'flowchart' ? 'write.flowchart' : undefined,
          {
            text: payload.text,
            target: {
              noteId: cur.id,
              noteRevision: cur.revision,
              source,
              from: payload.from,
              to: payload.to,
              originalText: payload.text,
              rawOriginalText: payload.rawText ?? payload.text
            }
          }
        )
        return
      }
      aiSelectionSeqRef.current += 1
      setAiSelectionRequest({
        id: aiSelectionSeqRef.current,
        noteId: cur.id,
        noteRevision: cur.revision,
        source,
        action: payload.action,
        text: payload.text,
        rawText: payload.rawText ?? payload.text,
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
    [onOpenAiPanel, onToggleAiPanel, openInlineAiBar, showAiPanel]
  )
  const handleRichAskAiWithSelection = useCallback(
    (payload: SelectionAiPayload) => handleAskAiWithSelection('rich', payload),
    [handleAskAiWithSelection]
  )
  const handleSplitAskAiWithSelection = useCallback(
    (payload: SelectionAiPayload) => handleAskAiWithSelection('split', payload),
    [handleAskAiWithSelection]
  )
  const handlePickImageRich = useCallback(() => void handlePickImage(), [handlePickImage])

  const appliedAiMsgIdsRef = useRef<Set<string>>(new Set())
  const isAiNoteLocked = Boolean(
    note?.noteKind === 'secret' ||
    (note?.isLocked && (note.lockedContentRedacted || !lockStatus?.sessionUnlocked))
  )

  useEffect(() => {
    if (isAiNoteLocked) {
      setAiSelectionRequest(null)
    }
  }, [isAiNoteLocked])

  const handleGetEditorCursorContext = useCallback((): EditorCursorContextSnapshot | null => {
    if (isAiNoteLocked) return null
    if (isRichMode && richRef.current) return richRef.current.getCursorContext()
    if (viewMode === 'split' && splitRef.current) return splitRef.current.getCursorContext()
    return null
  }, [isAiNoteLocked, isRichMode, viewMode])

  const handleFocusEditorForSelection = useCallback(() => {
    if (isRichMode) richRef.current?.focus()
    else if (viewMode === 'split') splitRef.current?.focus()
  }, [isRichMode, viewMode])

  const handleReplaceSelectionFromAi = useCallback(
    (messageId: string, markdown: string, range: AiReplacementTarget): AiReplaceOutcome => {
      const cur = noteRef.current
      const activeMode: 'rich' | 'split' | 'preview' =
        viewMode === 'preview' ? 'preview' : isRichMode ? 'rich' : 'split'
      const liveSliceAtRange =
        activeMode === 'rich' && richRef.current
          ? richRef.current.getRangeText(range.from, range.to)
          : activeMode === 'split' && splitRef.current
            ? splitRef.current.getRangeText(range.from, range.to)
            : null

      const conflict = verifyAiReplacementPreflight({
        messageId,
        appliedMessageIds: appliedAiMsgIdsRef.current,
        activeNote: cur
          ? { id: cur.id, revision: cur.revision, isDeleted: cur.isDeleted, isLocked: cur.isLocked }
          : null,
        isLockedRedacted: isAiNoteLocked,
        activeMode,
        target: range,
        liveSliceAtRange
      })
      if (conflict) {
        onToast(conflict.message, conflict.status === 'already-applied' ? 'info' : 'error')
        return conflict
      }

      const trimmed = markdown.trim()
      if (!trimmed) {
        return { status: 'unavailable', message: '建议内容为空，未修改原文' }
      }
      if (range.source === 'rich' && isRichMode && richRef.current) {
        const ok = richRef.current.replaceRangeWithMarkdown(range.from, range.to, trimmed)
        if (ok) {
          appliedAiMsgIdsRef.current.add(messageId)
          setAiSelectionRequest(null)
          onToast(`已替换选中段落（支持 ${formatShortcut('Mod+Z')} 一次撤销）`, 'success')
          return { status: 'replaced' }
        }
      } else if (range.source === 'split' && viewMode === 'split' && splitRef.current) {
        splitRef.current.insertTextAtCursor(trimmed, range.from, range.to)
        appliedAiMsgIdsRef.current.add(messageId)
        setAiSelectionRequest(null)
        onToast(`已替换选中内容（支持 ${formatShortcut('Mod+Z')} 一次撤销）`, 'success')
        return { status: 'replaced' }
      }
      const fallbackMsg = '编辑器暂未就绪，原文未作任何改动'
      onToast(fallbackMsg, 'error')
      return { status: 'unavailable', message: fallbackMsg }
    },
    [isAiNoteLocked, isRichMode, onToast, viewMode]
  )

  const isRichModeRef = useRef(isRichMode)
  isRichModeRef.current = isRichMode
  const noteLatestRef = useRef(note)
  noteLatestRef.current = note
  const handleGetContentMd = useCallback(() => noteLatestRef.current?.contentMd ?? '', [])
  const handlePickImageRef = useRef(handlePickImage)
  handlePickImageRef.current = handlePickImage
  const onChangeContentRef = useRef(onChangeContent)
  onChangeContentRef.current = onChangeContent
  const onToastRef = useRef(onToast)
  onToastRef.current = onToast

  const formatBarHandlers = useMemo(
    () => ({
      onUndo: () => {
        if (isRichModeRef.current) richRef.current?.undo()
        else splitRef.current?.undo()
      },
      onRedo: () => {
        if (isRichModeRef.current) richRef.current?.redo()
        else splitRef.current?.redo()
      },
      onToggleHeading: (lvl: 0 | 1 | 2 | 3 | 4) => {
        if (isRichModeRef.current) richRef.current?.toggleHeading(lvl)
        else splitRef.current?.setHeadingLevel(lvl)
      },
      onToggleBold: () => {
        if (isRichModeRef.current) richRef.current?.toggleBold()
        else splitRef.current?.wrap('**', '**', '加粗')
      },
      onToggleItalic: () => {
        if (isRichModeRef.current) richRef.current?.toggleItalic()
        else splitRef.current?.wrap('*', '*', '斜体')
      },
      onToggleUnderline: () => {
        if (isRichModeRef.current) richRef.current?.toggleUnderline()
        else splitRef.current?.wrap('<u>', '</u>', '下划线')
      },
      onToggleHighlight: () => {
        if (isRichModeRef.current) richRef.current?.toggleHighlight()
        else splitRef.current?.wrap('==', '==', '高亮')
      },
      onSetTextColor: (color: string | null) => {
        if (isRichModeRef.current) richRef.current?.setTextColor(color)
        else splitRef.current?.applyColor({ fg: color })
      },
      onSetTextBg: (bg: string | null) => {
        if (isRichModeRef.current) richRef.current?.setTextBg(bg)
        else splitRef.current?.applyColor({ bg })
      },
      onToggleStrike: () => {
        if (isRichModeRef.current) richRef.current?.toggleStrike()
        else splitRef.current?.wrap('~~', '~~', '删除线')
      },
      onToggleCode: () => {
        if (isRichModeRef.current) richRef.current?.toggleCode()
        else splitRef.current?.wrap('`', '`', 'code')
      },
      onClearFormatting: () => {
        if (isRichModeRef.current) richRef.current?.clearFormatting()
        else splitRef.current?.clearFormatting()
      },
      onToggleFormatBrush: (lockContinuous?: boolean) => {
        if (isRichModeRef.current) richRef.current?.toggleFormatBrush(lockContinuous)
        else splitRef.current?.toggleFormatBrush(lockContinuous)
      },
      onToggleBlockquote: () => {
        if (isRichModeRef.current) richRef.current?.toggleBlockquote()
        else splitRef.current?.linePrefix('> ')
      },
      onToggleBulletList: () => {
        if (isRichModeRef.current) richRef.current?.toggleBulletList()
        else splitRef.current?.linePrefix('- ')
      },
      onToggleOrderedList: () => {
        if (isRichModeRef.current) richRef.current?.toggleOrderedList()
        else splitRef.current?.linePrefix('1. ')
      },
      onToggleTaskList: () => {
        if (isRichModeRef.current) richRef.current?.toggleTaskList()
        else splitRef.current?.linePrefix('- [ ] ')
      },
      onInsertCodeBlock: () => {
        if (isRichModeRef.current) richRef.current?.insertCodeBlock()
        else splitRef.current?.insertCodeBlock('ts')
      },
      onOpenTableModal: openTableModal,
      onPickImage: () => void handlePickImageRef.current(),
      onInsertCallout: () => {
        if (isRichModeRef.current) richRef.current?.insertCallout('tip')
        else splitRef.current?.wrap('\n> [!TIP]\n> ', '\n', '输入重点提示')
      },
      onInsertMathBlock: () => {
        if (isRichModeRef.current) richRef.current?.insertMathBlock()
        else splitRef.current?.wrap('\n$$\n', '\n$$\n', 'E = mc^2')
      },
      onInsertMermaidBlock: () => {
        if (isRichModeRef.current) richRef.current?.insertMermaidBlock()
        else
          splitRef.current?.wrap(
            '\n```mermaid\nflowchart LR\n    A["开始"] --> B["完成"]\n```\n'
          )
      },
      onInsertDetailsBlock: () => {
        if (isRichModeRef.current) richRef.current?.insertDetailsBlock()
        else
          splitRef.current?.wrap(
            '\n<details>\n<summary>点击展开详情</summary>\n\n',
            '\n\n</details>\n',
            '输入折叠内容…'
          )
      },
      onInsertHorizontalRule: () => {
        if (isRichModeRef.current) richRef.current?.insertHorizontalRule()
        else splitRef.current?.wrap('\n---\n')
      },
      onOpenLinkPrompt: () => {
        if (isRichModeRef.current) richRef.current?.openLinkPrompt()
        else splitRef.current?.wrap('[', '](https://)', '链接文字')
      },
      onOpenWikiLinkPrompt: () => {
        if (isRichModeRef.current) richRef.current?.openWikiLinkPrompt()
        else splitRef.current?.wrap('[[', ']]', '笔记标题')
      },
      onInsertTimestamp: () => {
        const ts = formatNow()
        if (isRichModeRef.current) richRef.current?.insertText(ts)
        else splitRef.current?.wrap(ts)
      },
      onOpenSnippetPicker: () => {
        const mode = isRichModeRef.current ? 'edit' : 'split'
        const anchor =
          mode === 'edit'
            ? richRef.current?.captureCursorAnchor()
            : splitRef.current?.captureCursorAnchor()
        if (anchor) {
          handleOpenSnippetPickerRef.current(mode, anchor)
        }
      },
      onInsertToc: () => {
        commitFocusedNodeViewDraft()
        const curNote = noteLatestRef.current
        if (!curNote || curNote.isDeleted) return
        const res =
          isRichModeRef.current && richRef.current
            ? richRef.current.insertOrUpdateToc('insert')
            : splitRef.current
              ? splitRef.current.insertOrUpdateToc('insert')
              : { status: 'no-headings' as const, count: 0 }
        if (res.status === 'inserted') {
          onToastRef.current(`已插入 ${res.count} 项可跳转目录`, 'success')
        } else if (res.status === 'updated') {
          onToastRef.current(`已更新目录（共 ${res.count} 项）`, 'success')
        } else if (res.status === 'no-headings') {
          onToastRef.current('当前文档还没有标题（# / ##），添加标题后再生成目录', 'info')
        }
      },
      onUpdateToc: () => {
        commitFocusedNodeViewDraft()
        const curNote = noteLatestRef.current
        if (!curNote || curNote.isDeleted) return
        const res =
          isRichModeRef.current && richRef.current
            ? richRef.current.insertOrUpdateToc('update')
            : splitRef.current
              ? splitRef.current.insertOrUpdateToc('update')
              : { status: 'not-in-toc' as const, count: 0 }
        if (res.status === 'updated') {
          onToastRef.current(`已更新目录（共 ${res.count} 项）`, 'success')
        } else if (res.status === 'not-in-toc') {
          onToastRef.current('请先将光标放在自动生成的目录内再更新，普通列表保持原样', 'info')
        } else if (res.status === 'no-headings') {
          onToastRef.current('当前文档还没有标题（# / ##），无法更新目录', 'info')
        }
      }
    }),
    [openTableModal]
  )

  const handleTitleEnter = useCallback(() => {
    if (viewMode === 'preview') {
      onViewModeChange('edit')
      requestAnimationFrame(() => richRef.current?.focus())
      return
    }
    if (isRichModeRef.current) richRef.current?.focus()
    else splitRef.current?.focus()
  }, [viewMode, onViewModeChange])

  const handleMoveSection = useCallback(
    (headingIndex: number, direction: SectionMoveDirection) => {
      commitFocusedNodeViewDraft()
      const cur = noteRef.current
      if (!cur || cur.isDeleted || viewModeRef.current === 'preview') return
      if (cur.isLocked && (cur.lockedContentRedacted || !lockStatus?.sessionUnlocked)) {
        return
      }
      const nextIdx =
        viewModeRef.current === 'edit'
          ? richRef.current?.moveSection(headingIndex, direction) ?? null
          : splitRef.current?.moveSection(headingIndex, direction) ?? null
      if (nextIdx !== null) {
        setActiveHeadingIdx(nextIdx)
      }
    },
    [lockStatus?.sessionUnlocked]
  )

  const handleNumberHeadings = useCallback(
    (mode: HeadingNumberingMode) => {
      const cur = noteLatestRef.current
      if (!cur || cur.isDeleted || viewModeRef.current === 'preview') return
      if (cur.isLocked && (cur.lockedContentRedacted || !lockStatus?.sessionUnlocked)) {
        return
      }
      const changed =
        viewModeRef.current === 'edit'
          ? (richRef.current?.applyHeadingNumbering(mode) ?? 0)
          : (splitRef.current?.applyHeadingNumbering(mode) ?? 0)
      if (changed === 0) {
        onToastRef.current(
          mode === 'apply' ? '当前标题编号已是最新' : '当前没有可清除的标题编号',
          'info'
        )
        return
      }
      onToastRef.current(
        mode === 'apply'
          ? `已为 ${changed} 个标题自动编号（支持 ${formatShortcut('Mod+Z')} 撤销）`
          : `已清除 ${changed} 个标题编号（支持 ${formatShortcut('Mod+Z')} 撤销）`,
        'success'
      )
    },
    [lockStatus?.sessionUnlocked]
  )

  const handleCreateReminderFromText = useCallback(
    (rawText: string) => {
      const cur = noteLatestRef.current
      if (!cur || cur.isDeleted || cur.noteKind === 'secret' || cur.isLocked || !onOpenNoteReminder) {
        return
      }
      const cleaned = sanitizeReminderPrefillTitle(rawText)
      if (!cleaned) return
      onOpenNoteReminder(cleaned)
    },
    [onOpenNoteReminder]
  )

  const handleExtractSectionToNote = useCallback(
    async (headingIndex: number, heading: TocHeading) => {
      const cur = noteLatestRef.current
      if (
        !cur ||
        cur.isDeleted ||
        cur.isLocked ||
        cur.noteKind === 'secret' ||
        viewModeRef.current === 'preview' ||
        !onExtractToNewNote
      ) {
        return
      }
      const range = extractSectionRangeFromMarkdown(getLiveMarkdown(), headingIndex)
      if (!range) {
        onToastRef.current('未找到对应章节内容', 'info')
        return
      }
      const title = deriveExtractedNoteTitle(
        range.bodyMd,
        heading.text || range.title,
        vaultNoteTitles
      )
      const created = await onExtractToNewNote({
        folderId: cur.folderId ?? null,
        title,
        contentMd: range.bodyMd
      })
      if (!created || noteLatestRef.current?.id !== cur.id) return
      const replaced =
        viewModeRef.current === 'edit'
          ? (richRef.current?.replaceSectionWithWikiLink(headingIndex, created.title) ?? false)
          : (splitRef.current?.replaceSectionWithWikiLink(headingIndex, created.title) ?? false)
      if (replaced) {
        onToastRef.current(
          `已提取为新笔记「${created.title}」并替换为双链（支持 ${formatShortcut('Mod+Z')} 撤销）`,
          'success'
        )
      }
    },
    [getLiveMarkdown, onExtractToNewNote, vaultNoteTitles]
  )

  const handleExtractSelectionToNote = useCallback(
    async (payload: { contentMd: string }): Promise<{ title: string } | null> => {
      const cur = noteLatestRef.current
      if (!cur || cur.isDeleted || cur.isLocked || cur.noteKind === 'secret' || !onExtractToNewNote) {
        return null
      }
      const trimmed = payload.contentMd.trim()
      if (!trimmed) return null
      const title = deriveExtractedNoteTitle(trimmed, undefined, vaultNoteTitles)
      const created = await onExtractToNewNote({
        folderId: cur.folderId ?? null,
        title,
        contentMd: trimmed
      })
      if (!created) return null
      onToastRef.current(
        `已提取为新笔记「${created.title}」并替换为双链（支持 ${formatShortcut('Mod+Z')} 撤销）`,
        'success'
      )
      return { title: created.title }
    },
    [onExtractToNewNote, vaultNoteTitles]
  )

  const handleCopySectionContent = useCallback(
    (headingIndex: number) => {
      const cur = noteLatestRef.current
      if (!cur) return
      if (cur.isLocked && (cur.lockedContentRedacted || !lockStatus?.sessionUnlocked)) return
      const sectionRes = extractSectionMarkdownByHeadingIndex(getLiveMarkdown(), headingIndex)
      if (!sectionRes?.markdown) {
        onToastRef.current('未找到对应章节内容', 'info')
        return
      }
      const headingTitle =
        headingsRef.current[headingIndex]?.text || sectionRes.title || '当前章节'
      void copyTextToClipboard(sectionRes.markdown).then((ok) => {
        onToastRef.current(
          ok ? `已复制「${headingTitle}」整节内容` : '复制章节内容失败',
          ok ? 'success' : 'error'
        )
      })
    },
    [getLiveMarkdown, lockStatus?.sessionUnlocked]
  )

  const handleCopySectionLink = useCallback((heading: TocHeading) => {
    const cur = noteLatestRef.current
    if (!cur || !heading) return
    const title = cur.title.trim() || '无标题笔记'
    const cleanHeading = heading.text.replace(/[\[\]|#^]/g, '').trim()
    const link = cleanHeading ? `[[${title}#${cleanHeading}]]` : `[[${title}]]`
    void copyTextToClipboard(link).then((ok) => {
      onToastRef.current(ok ? `已复制章节双链 ${link}` : '复制双链失败', ok ? 'success' : 'error')
    })
  }, [])

  const handleCloseInspector = useCallback(() => setInspectorOpen(false), [])
  const handleToggleFormatBar = useCallback(() => setShowFormatBar((v) => !v), [setShowFormatBar])
  const handleToggleOutline = useCallback(() => setInspectorOpen((v) => !v), [])
  const handleToggleTypewriterWithToast = useCallback(() => {
    setTypewriterMode((v) => {
      const next = !v
      onToast(next ? '已开启打字机滚动（输入行保持视野居中）' : '已关闭打字机滚动', 'info')
      return next
    })
  }, [setTypewriterMode, onToast])
  const handleToggleParagraphFocusWithToast = useCallback(() => {
    setParagraphFocus((v) => {
      const next = !v
      onToast(next ? '已开启段落聚焦（柔化非当前段落）' : '已关闭段落聚焦', 'info')
      return next
    })
  }, [setParagraphFocus, onToast])
  const handleToggleTypewriterQuiet = useCallback(() => setTypewriterMode((v) => !v), [setTypewriterMode])
  const handleToggleParagraphFocusQuiet = useCallback(() => setParagraphFocus((v) => !v), [setParagraphFocus])
  const handleCopyMarkdownCb = useCallback(() => { void handleCopyMarkdown() }, [handleCopyMarkdown])
  const handleCopyRichTextCb = useCallback((theme?: PublishTheme) => { void handleCopyRichText(theme) }, [handleCopyRichText])
  const handleOpenFindCb = useCallback(() => {
    if (usesRichSurface) richRef.current?.openFind()
    else splitRef.current?.openFind()
  }, [usesRichSurface])
  const handleJumpToEdgeCb = useCallback(
    (edge: 'start' | 'end') => setContentScrollRatio(edge === 'start' ? 0 : 1),
    [setContentScrollRatio]
  )
  const handleTogglePinCur = useCallback(() => {
    if (noteRef.current) onTogglePin(noteRef.current)
  }, [onTogglePin])
  const handleToggleFavoriteCur = useCallback(() => {
    if (noteRef.current) onToggleFavorite(noteRef.current)
  }, [onToggleFavorite])
  const handleToggleLockCur = useCallback(() => {
    if (noteRef.current && onToggleLock) onToggleLock(noteRef.current)
  }, [onToggleLock])
  const handleDuplicateNoteCur = useCallback(() => {
    if (noteRef.current) void onDuplicateNote(noteRef.current.id)
  }, [onDuplicateNote])
  const handleClearAiExternalPrompt = useCallback(() => {
    setLocalSidebarHandoff(null)
    onClearExternalAiPromptRequest?.()
  }, [onClearExternalAiPromptRequest])
  const handleToggleAiDrawerWidth = useCallback(() => {
    const next = outlineWidth >= 480 ? 380 : 560
    setHasCustomWidth(true)
    setOutlineWidth(next)
  }, [outlineWidth, setOutlineWidth])
  const handleOpenInlineAiFromHeader = useCallback(
    (capId?: string) => {
      openInlineAiBar(capId)
    },
    [openInlineAiBar]
  )
  const handleOpenAiBuilderFromHeader = useCallback(() => {
    void window.api?.openPluginWindow?.('center', { initialText: '__ai_builder__' })
  }, [])
  const handleSaveAsTemplateCur = useCallback(() => {
    if (noteRef.current && onSaveAsTemplate && !noteRef.current.isLocked) {
      void onSaveAsTemplate(noteRef.current.id)
    }
  }, [onSaveAsTemplate])
  const handleDeleteNoteCur = useCallback(() => {
    if (noteRef.current) void onDeleteNote(noteRef.current.id)
  }, [onDeleteNote])
  const handleCopyNoteLinkCur = useCallback(() => {
    if (noteRef.current && onCopyWikiLink) onCopyWikiLink(noteRef.current.title)
  }, [onCopyWikiLink])
  const handleCopyNoteFileCur = useCallback(() => {
    if (noteRef.current && onCopyNoteFile) void onCopyNoteFile(noteRef.current.id)
  }, [onCopyNoteFile])
  const handleLocateNoteCur = useCallback(() => {
    if (noteRef.current && onLocateNoteInTree) onLocateNoteInTree(noteRef.current.id)
  }, [onLocateNoteInTree])
  const handleMoveNotePickerCur = useCallback(
    (anchor: HTMLElement) => {
      if (noteRef.current && onMoveNotePicker) onMoveNotePicker(noteRef.current, anchor)
    },
    [onMoveNotePicker]
  )
  const handleAiAddTagCur = useCallback(
    (tagName: string) => {
      if (noteRef.current) void onAddTag(noteRef.current.id, tagName)
    },
    [onAddTag]
  )

  const renderInspector = () => (
    <>
      {inspectorOpen && (
        <div
          role="separator"
          aria-label="调整检查器宽度"
          aria-orientation="vertical"
          aria-valuemin={220}
          aria-valuemax={inspectorMaxWidth}
          aria-valuenow={outlineWidth}
          aria-valuetext={
            inspectorBoundaryHit === 'min'
              ? `${outlineWidth}px（已达最窄）`
              : inspectorBoundaryHit === 'max'
                ? `${outlineWidth}px（已达最宽）`
                : `${outlineWidth}px`
          }
          tabIndex={0}
          data-boundary-hit={inspectorBoundaryHit ? 'true' : undefined}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') {
              event.preventDefault()
              setHasCustomWidth(true)
              const raw =
                event.key === 'Home'
                  ? 220
                  : event.key === 'End'
                    ? inspectorMaxWidth
                    : outlineWidth + (event.key === 'ArrowLeft' ? 10 : -10)
              const next = Math.max(220, Math.min(inspectorMaxWidth, raw))
              setOutlineWidth(next)
              if (inspectorBoundaryTimerRef.current !== null) {
                window.clearTimeout(inspectorBoundaryTimerRef.current)
                inspectorBoundaryTimerRef.current = null
              }
              const boundary: 'min' | 'max' | null =
                raw <= 220 ? 'min' : raw >= inspectorMaxWidth ? 'max' : null
              if (boundary) {
                setInspectorBoundaryHit(boundary)
                inspectorBoundaryTimerRef.current = window.setTimeout(() => {
                  inspectorBoundaryTimerRef.current = null
                  setInspectorBoundaryHit(null)
                }, 280)
              } else {
                setInspectorBoundaryHit(null)
              }
            }
          }}
          onMouseDown={(event) => {
            event.preventDefault()
            outlineDragRef.current = { startX: event.clientX, startWidth: outlineWidth }
            setDraggingOutline(true)
          }}
          className={`pane-resizer mv-v3-inspector-resizer ${draggingOutline ? 'dragging' : ''}`}
        />
      )}
      <SatinDrawer open={inspectorOpen} widthPx={outlineWidth} side="right" dragging={draggingOutline} unmountOnExit={false} className="mv-editor-inspector mv-v3-inspector">
        {outlineEverOpened && (
          <InspectorPanel open={inspectorOpen} note={note} folders={folders} tags={allTags} headings={headings}
            activeHeadingIndex={activeHeadingIdx}
            canMoveSections={Boolean(
              note &&
                !note.isDeleted &&
                viewMode !== 'preview' &&
                !(note.isLocked && (note.lockedContentRedacted || !lockStatus?.sessionUnlocked))
            )}
            backlinks={backlinks} onJumpHeading={handleJumpHeading} onMoveSection={handleMoveSection}
            onCopySectionContent={handleCopySectionContent} onCopySectionLink={handleCopySectionLink}
            onExtractSectionToNote={
              note && !note.isLocked && note.noteKind !== 'secret' && onExtractToNewNote
                ? (idx, h) => void handleExtractSectionToNote(idx, h)
                : undefined
            }
            onNumberHeadings={handleNumberHeadings}
            onSelectNote={onSelectNote} onOpenWikiLink={onOpenWikiLink} onCopyWikiLink={onCopyWikiLink}
            onChangeFolder={onChangeFolder} onAddTag={onAddTag} onRemoveTag={onRemoveTag} onTogglePin={onTogglePin} onToggleFavorite={onToggleFavorite}
            onOpenHistory={onOpenHistory} onOpenReminder={onOpenNoteReminder ? () => onOpenNoteReminder() : undefined} onDuplicate={onDuplicateNote} onSaveTemplate={onSaveAsTemplate && !note?.isLocked ? onSaveAsTemplate : undefined} onDelete={onDeleteNote}
            onClose={handleCloseInspector}
            relatedNotes={
              aiFlags.semanticIndex && note ? (
                <React.Suspense fallback={null}>
                  <AiRelatedNotesPanel
                    noteId={note.id}
                    enabled={aiFlags.semanticIndex}
                    isLocked={isAiNoteLocked}
                    onSelectNote={onSelectNote}
                  />
                </React.Suspense>
              ) : null
            }
            ai={aiEverOpened || inspectorTab === 'ai' ? (
              <FeatureBoundary fallback={<LaunchLoadingOverlay title="正在打开 AI 助手" subtitle="" delayMs={180} compact />}>
                <AiAssistantPanel
                  open={inspectorOpen && inspectorTab === 'ai'}
                  note={note}
                  isNoteLocked={isAiNoteLocked}
                  selectionRequest={aiSelectionRequest}
                  recipeRequest={aiRecipeRequest}
                  externalPromptRequest={localSidebarHandoff ?? externalAiPromptRequest}
                  onClearExternalPromptRequest={handleClearAiExternalPrompt}
                  pluginHandoff={pluginAiHandoff}
                  onClearPluginHandoff={onClearPluginAiHandoff}
                  getCursorContext={handleGetEditorCursorContext}
                  onFocusEditor={handleFocusEditorForSelection}
                  onClearSelectionRequest={handleClearAiSelectionRequest}
                  onOpenSettings={handleOpenAiSettingsCb}
                  onInsertToNote={handleInsertMarkdownFromAi}
                  onAppendToNote={handleAppendMarkdownFromAi}
                  onReplaceSelection={handleReplaceSelectionFromAi}
                  onCreateNoteFromAi={handleCreateNoteFromAiCb}
                  onSelectNote={onSelectNote}
                  onAddTag={note ? handleAiAddTagCur : undefined}
                  isWideDrawer={outlineWidth >= 480}
                  onToggleDrawerWidth={handleToggleAiDrawerWidth}
                  requestedConversation={requestedAiConversation}
                  onConsumeRequestedConversation={onConsumeRequestedAiConversation}
                  onToast={onToast}
                />
              </FeatureBoundary>
            ) : null} />
        )}
      </SatinDrawer>
    </>
  )

  const mainShellRef = useRef<HTMLElement | null>(null)
  const toolbarElRef = useRef<HTMLElement | null>(null)
  const progressBarRef = useRef<HTMLSpanElement | null>(null)
  const scrollProgressRafRef = useRef<number | null>(null)
  const scrollMaxCacheRef = useRef(
    new WeakMap<HTMLElement, { maxScroll: number; clientHeight: number; measuredAt: number }>()
  )

  useEffect(() => {
    if (scrollProgressRafRef.current !== null) {
      window.cancelAnimationFrame(scrollProgressRafRef.current)
      scrollProgressRafRef.current = null
    }
    scrollMaxCacheRef.current = new WeakMap()
    const toolbarEl =
      toolbarElRef.current && toolbarElRef.current.isConnected
        ? toolbarElRef.current
        : mainShellRef.current?.querySelector<HTMLElement>('.mv-toolbar') ?? null
    toolbarElRef.current = toolbarEl
    if (toolbarEl && toolbarEl.dataset.scrolled !== 'false') {
      toolbarEl.dataset.scrolled = 'false'
    }
    if (progressBarRef.current) {
      progressBarRef.current.dataset.visible = 'false'
      progressBarRef.current.style.transform = 'scaleX(0)'
    }
  }, [note?.id, viewMode])

  useEffect(() => {
    return () => {
      if (scrollProgressRafRef.current !== null) {
        window.cancelAnimationFrame(scrollProgressRafRef.current)
      }
    }
  }, [])

  const handleCanvasScrollCapture = useCallback((event: React.UIEvent<HTMLDivElement>) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) {
      return
    }
    // In split mode, .mv-preview-scroll is slaved to .cm-scroller; ignore its secondary scroll
    // events so .mv-reading-progress-bar tracks .cm-scroller monotonically without oscillating.
    if (viewModeRef.current === 'split' && target.classList.contains('mv-preview-scroll')) {
      return
    }
    if (
      !target.classList.contains('mv-rich-scroll') &&
      !target.classList.contains('mv-preview-scroll') &&
      !target.classList.contains('cm-scroller')
    ) {
      return
    }
    if (scrollProgressRafRef.current !== null) {
      return
    }
    scrollProgressRafRef.current = window.requestAnimationFrame(() => {
      scrollProgressRafRef.current = null
      if (!target.isConnected) {
        return
      }
      const now = performance.now()
      const scrollTop = target.scrollTop
      const clientHeight = target.clientHeight
      let cached = scrollMaxCacheRef.current.get(target)
      if (!cached || cached.clientHeight !== clientHeight || now - cached.measuredAt > 180) {
        cached = {
          maxScroll: Math.max(0, target.scrollHeight - clientHeight),
          clientHeight,
          measuredAt: now
        }
        scrollMaxCacheRef.current.set(target, cached)
      }
      const maxScroll = cached.maxScroll
      const scrolled = scrollTop > 8 ? 'true' : 'false'
      let toolbarEl = toolbarElRef.current
      if (!toolbarEl || !toolbarEl.isConnected) {
        toolbarEl = mainShellRef.current?.querySelector<HTMLElement>('.mv-toolbar') ?? null
        toolbarElRef.current = toolbarEl
      }
      if (toolbarEl && toolbarEl.dataset.scrolled !== scrolled) {
        toolbarEl.dataset.scrolled = scrolled
      }
      const bar = progressBarRef.current
      if (bar) {
        if (maxScroll > 160 && scrollTop > 4) {
          const ratio = Math.max(0, Math.min(1, scrollTop / maxScroll))
          if (bar.dataset.visible !== 'true') {
            bar.dataset.visible = 'true'
          }
          bar.style.transform = `scaleX(${ratio.toFixed(4)})`
        } else if (bar.dataset.visible !== 'false') {
          bar.dataset.visible = 'false'
        }
      }
    })
  }, [])

  const autoTagContentMd = aiFlags.autoTitleTags && note && !note.isDeleted ? note.contentMd : ''
  // Stabilize relative time text ("刚刚" stays identical across 60s of autosaves!)
  // so documentHeading doesn't create a new React element and break RichMarkdownEditor's React.memo on every save.
  const updatedAtLabel = note ? formatRelativeTime(note.updatedAt) : ''

  // Memoize document heading so RichMarkdownEditor & PreviewPane React.memo are NOT broken on activeFormat/cursor/autosave updates
  const documentHeading = useMemo(() => {
    if (!note) return null
    return (
      <div className="shrink-0">
        <div className="mv-document-column mv-document-heading" data-split={viewMode === 'split'}>
          <NoteTitleInput
            noteId={note.id}
            title={note.title}
            disabled={note.isDeleted}
            readOnly={isReadOnly}
            inputRef={titleRef}
            onChangeTitle={onChangeTitle}
            onEnter={handleTitleEnter}
          />

          <div className="mv-document-meta mt-3 flex items-center flex-wrap gap-x-2 gap-y-1.5 text-footnote text-tertiary">
            <DropdownSelect
              ariaLabel="选择所属文件夹"
              readOnly={isReadOnly}
              value={note.folderId || ''}
              options={folderOptions}
              searchable={folders.length >= 6}
              searchPlaceholder="搜索文件夹…"
              leadingIcon={<FolderIcon className="w-3.5 h-3.5" strokeWidth={1.75} />}
              size="xs"
              variant="ghost"
              menuWidthClass="w-60"
              className="mv-document-folder rounded-md px-2"
              onChange={(val) => onChangeFolder(val || null)}
            />

            <span className="px-1 text-tertiary tabular-nums">
              {updatedAtLabel}编辑
            </span>

            {note.tags.map((tag) => (
              <TagPill key={tag.id} tag={tag}
                onSelect={onSelectTag ? () => onSelectTag(tag.id) : undefined}
                onRemove={!isReadOnly ? () => void onRemoveTag(note.id, tag.id) : undefined} />
            ))}

            {!isReadOnly &&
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
                    className="h-6 w-28 px-2 text-caption rounded-sm border border-accent bg-window text-primary focus:outline-none focus:ring-2 focus:ring-accent/20 select-text"
                  />
                  {tagPickerOptions.length > 0 && (
                    <div
                      role="listbox"
                      aria-label="已有标签建议"
                      className="absolute left-0 top-full mt-1.5 z-editor-popover w-52 max-h-52 overflow-y-auto mv-thin-scroll p-1 rounded-xl mv-glass border border-separator-strong space-y-0.5 mv-animate-in"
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
                            <span className="truncate flex items-center gap-1.5 min-w-0">
                              {opt.kind === 'create' ? (
                                <>
                                  <Plus className="w-3 h-3 shrink-0" strokeWidth={2} />
                                  <span className="truncate">创建「{opt.name}」</span>
                                </>
                              ) : (
                                <>
                                  <span
                                    className="mv-tag-dot shrink-0"
                                    style={{ background: resolveTagColor({ name: opt.name, color: opt.color }) }}
                                    aria-hidden="true"
                                  />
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
                <Button variant="plain" size="xs"
                  type="button"
                  onClick={() => setAddingTag(true)}
                >
                  <Plus className="w-3 h-3" strokeWidth={1.75} />
                  <span>标签</span>
                </Button>
              ))}
          </div>

          {aiFlags.autoTitleTags && !isReadOnly && (
            <React.Suspense fallback={null}>
              <AiTitleTagSuggestionBar
                enabled={aiFlags.autoTitleTags}
                noteId={note.id}
                noteTitle={note.title}
                contentMd={autoTagContentMd}
                existingTags={note.tags.map((t) => t.name)}
                isLocked={isAiNoteLocked}
                onApplyTitle={(nextTitle) => {
                  onChangeTitle(nextTitle, note.id)
                  onToast(`已采用标题「${nextTitle}」`, 'success')
                }}
                onApplyTag={(tagName) => {
                  void onAddTag(note.id, tagName)
                  onToast(`已添加标签 #${tagName}`, 'success')
                }}
              />
            </React.Suspense>
          )}
        </div>
      </div>
    )
  }, [
    note?.id,
    note?.title,
    autoTagContentMd,
    note?.isDeleted,
    isReadOnly,
    note?.folderId,
    updatedAtLabel,
    note?.tags,
    aiFlags.autoTitleTags,
    isAiNoteLocked,
    onAddTag,
    onToast,
    viewMode,
    folderOptions,
    folders.length,
    addingTag,
    tagInput,
    tagPickerOptions,
    tagHighlightIdx,
    onChangeTitle,
    handleTitleEnter,
    onChangeFolder,
    onSelectTag,
    onRemoveTag,
    handleSubmitTag
  ])

  const canRenderFormatBar = Boolean(note && showFormatBar && viewMode !== 'preview' && !note.isDeleted)
  const formatBar = useMemo(
    () =>
      canRenderFormatBar ? (
        <FormatBar
          active={isRichMode ? activeFormat : undefined}
          formatBrushMode={formatBrushMode}
          {...formatBarHandlers}
        />
      ) : null,
    [canRenderFormatBar, isRichMode, activeFormat, formatBrushMode, formatBarHandlers]
  )

  const documentShellClass = 'mv-document flex-1 min-w-0 h-full bg-window relative overflow-hidden'

  if (!note) {
    if (emptyView) {
      return <div className={`${documentShellClass} flex`}>{emptyView}{showAiPanel && renderInspector()}</div>
    }
    return (
      <main className={`${documentShellClass} flex flex-col`} data-page-guide-surface>
        <BootSplashReady ready={workspaceVisible} isPreparing={isPageGuidePreparing} />
        {tabsBar}
        <div className="flex-1 min-h-0 flex overflow-hidden relative">
        <div className="flex-1 min-w-0 h-full flex flex-col">
          <div className="mv-toolbar shrink-0 flex items-center justify-end px-3 gap-1">
            <div className="flex items-center gap-1 titlebar-no-drag">
              {onToggleAiPanel && (
                <IconButton
                  label="AI 对话"
                  shortcut={shortcut('ai')}
                  active={showAiPanel}
                  onClick={onToggleAiPanel}
                >
                  <Sparkles className="w-4 h-4" strokeWidth={1.75} />
                </IconButton>
              )}
              {onOpenPlugin && onOpenPluginCenter && (
                <PluginToolbarMenu
                  plugins={plugins}
                  onOpenPlugin={onOpenPlugin}
                  onOpenPluginCenter={onOpenPluginCenter}
                  onInstallPluginFromFile={onInstallPluginFromFile}
                />
              )}
            </div>
          </div>
          <div className="flex-1 flex flex-col items-center justify-center px-6 pb-10 select-none">
            <div className="flex flex-col items-center gap-4 mv-sheet-in">
              <div className="mv-brand-mark w-12 h-12 rounded-xl flex items-center justify-center" aria-hidden="true">
                <NotebookPen className="w-6 h-6" strokeWidth={1.75} />
              </div>
              <div className="text-center space-y-1.5">
                <h1 className="text-title tracking-tight text-primary">选择一篇笔记</h1>
                <p className="text-body text-secondary">
                  从侧栏打开，或拖入文档导入
                </p>
              </div>
              <div className="flex flex-wrap justify-center items-center gap-2 pt-1">
                <Button variant="primary" size="sm" onClick={() => onCreateNote()}>
                  新建笔记
                </Button>
                <Button variant="secondary" size="sm" onClick={onOpenTemplates}>
                  从模板新建
                </Button>
                {onToggleAiPanel && (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={onToggleAiPanel}
                  >
                    AI 助手
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
        {renderInspector()}
        </div>
      </main>
    )
  }

  const isLockedRedacted = Boolean(
    note.isLocked && (note.lockedContentRedacted || !lockStatus?.sessionUnlocked)
  )
  if (isLockedRedacted) {
    return (
      <main className={`${documentShellClass} flex flex-col`} data-page-guide-surface>
        <BootSplashReady ready={workspaceVisible} isPreparing={isPageGuidePreparing} />
        {tabsBar}
        <LockedNoteView
          noteId={note.id}
          title={note.title}
          hint={lockStatus?.hint}
          onUnlock={onUnlockNotes ?? (async () => false)}
        />
      </main>
    )
  }

  if (note.noteKind === 'secret') {
    return (
      <main className={`${documentShellClass} flex flex-col`} data-page-guide-surface>
        <BootSplashReady ready={workspaceVisible} isPreparing={isPageGuidePreparing} />
        {tabsBar}
        <React.Suspense fallback={null}>
          <SecretDocumentEditor
            note={note}
            sidebarCollapsed={sidebarCollapsed}
            onToggleSidebar={onToggleSidebar}
            onChangeTitle={(t, id) => onChangeTitle(t, id)}
            onChangeContent={(c, id) => onChangeContent(c, id)}
            onToggleLock={onToggleLock ? () => onToggleLock(note) : undefined}
            onConvertToStandard={onToggleSecret ? () => onToggleSecret(note) : undefined}
            onToast={onToast}
          />
        </React.Suspense>
      </main>
    )
  }

  const visibleReferenceNote =
    referenceNote &&
    !referenceNote.isDeleted &&
    referenceNote.noteKind !== 'secret' &&
    !(referenceNote.isLocked && (referenceNote.lockedContentRedacted || !lockStatus?.sessionUnlocked))
      ? referenceNote
      : null

  return (
    <main ref={mainShellRef} className={`${documentShellClass} flex flex-col`} data-page-guide-surface>
      {tabsBar}
      {focusMode && (
        <div className="mv-focus-strip titlebar-drag grid grid-cols-[1fr_auto_1fr] items-center px-3 text-footnote">
          <div className="titlebar-no-drag col-start-2 flex items-center gap-1.5">
            <Button size="xs" variant="plain" onClick={handleToggleParagraphFocusQuiet} pressed={paragraphFocus} icon={<Focus size={14} strokeWidth={1.75} />}>段落聚焦</Button>
            <Button size="xs" variant="plain" onClick={handleToggleTypewriterQuiet} pressed={typewriterMode} icon={<AlignVerticalJustifyCenter size={14} strokeWidth={1.75} />}>打字机滚动</Button>
            <Button size="xs" variant="plain" onClick={onToggleFocus} title="退出专注" shortcut="Mod+Shift+Enter" icon={<Minimize2 size={14} strokeWidth={1.75} />}>退出专注</Button>
          </div>
          <div className="mv-focus-strip-right titlebar-no-drag">
            <ContentZoomControls label="笔记内容缩放" preference="docZoom" onBeforeChange={captureCurrentScrollRatio} />
            <MainWindowMaximizeButton />
          </div>
        </div>
      )}
      <EditorHeader
        note={note}
        workspaceVisible={workspaceVisible}
        sidebarCollapsed={sidebarCollapsed}
        focusMode={focusMode}
        viewMode={viewMode}
        showFormatBar={showFormatBar}
        formatBar={formatBar}
        showOutline={inspectorOpen}
        showAiPanel={showAiPanel}
        plugins={plugins}
        backlinksCount={backlinks.length}
        fontStyle={fontStyle}
        fontSize={fontSize}
        typewriterMode={typewriterMode}
        paragraphFocus={paragraphFocus}
        onToggleSidebar={onToggleSidebar}
        onToggleFocus={onToggleFocus}
        onToggleFormatBar={handleToggleFormatBar}
        onViewModeChange={handleViewModeChangeWithScroll}
        onToggleOutline={handleToggleOutline}
        onToggleAiPanel={onToggleAiPanel}
        onOpenInlineAi={handleOpenInlineAiFromHeader}
        onOpenAiPluginBuilder={handleOpenAiBuilderFromHeader}
        onOpenPlugin={onOpenPlugin}
        onOpenPluginCenter={onOpenPluginCenter}
        onInstallPluginFromFile={onInstallPluginFromFile}
        onFontStyleChange={setFontStyle}
        onFontSizeChange={setFontSize}
        onToggleTypewriter={handleToggleTypewriterWithToast}
        onToggleParagraphFocus={handleToggleParagraphFocusWithToast}
        onPolishTypography={handlePolishTypography}
        onCopyMarkdown={handleCopyMarkdownCb}
        onCopyRichText={handleCopyRichTextCb}
        webhookChannels={enabledWebhookChannels}
        onPushToWebhook={handlePushToWebhookCb}
        onOpenWebhookSettings={onOpenNotificationSettings}
        onExportNote={onExportNote}
        onExportVaultZip={onExportVaultZip}
        onExportSqliteBackup={onExportSqliteBackup}
        onOpenHistory={onOpenHistory}
        onOpenFind={handleOpenFindCb}
        onJumpToEdge={handleJumpToEdgeCb}
        onTogglePin={handleTogglePinCur}
        onToggleFavorite={handleToggleFavoriteCur}
        lockSessionUnlocked={Boolean(lockStatus?.sessionUnlocked)}
        onToggleLock={onToggleLock ? handleToggleLockCur : undefined}
        onRelockSession={onRelockSession}
        onDuplicateNote={handleDuplicateNoteCur}
        onSaveAsTemplate={onSaveAsTemplate && !note.isLocked ? handleSaveAsTemplateCur : undefined}
        onOpenNoteReminder={onOpenNoteReminder}
        onDeleteNote={handleDeleteNoteCur}
        onCopyNoteLink={onCopyWikiLink ? handleCopyNoteLinkCur : undefined}
        onCopyNoteFile={onCopyNoteFile ? handleCopyNoteFileCur : undefined}
        onLocateNoteInTree={onLocateNoteInTree ? handleLocateNoteCur : undefined}
        onMoveNotePicker={onMoveNotePicker ? handleMoveNotePickerCur : undefined}
      />
      <div aria-hidden="true" className="mv-reading-progress">
        <span ref={progressBarRef} className="mv-reading-progress-bar" />
      </div>

      <div className="mv-editor-body flex-1 min-h-0 flex overflow-hidden relative">
        <div
          className="mv-document-center relative flex-1 min-w-0 h-full flex flex-col overflow-hidden"
          style={{ ['--mv-doc-zoom' as string]: docZoom / CONTENT_ZOOM.normal }}
        >
          {inlineAiState?.open && note && (
            <div className="px-4 shrink-0 z-20">
              <React.Suspense fallback={null}>
                <InlineAiBar
                  open={inlineAiState.open}
                  context={{
                    noteId: note.id,
                    noteTitle: note.title,
                    mode: isRichMode ? 'rich' : 'split',
                    selectionText: inlineAiState.selectionText,
                    textBeforeCursor: inlineAiState.textBeforeCursor,
                    noteContentMd: note.contentMd,
                    initialCapabilityId: inlineAiState.initialCapabilityId
                  }}
                  isLocked={isAiNoteLocked}
                  onClose={() => setInlineAiState(null)}
                  onAccept={(markdown, kind) => {
                    if (kind === 'replace' && inlineAiState.selectionTarget) {
                      const out = handleReplaceSelectionFromAi(
                        `inline-${Date.now()}`,
                        markdown,
                        inlineAiState.selectionTarget
                      )
                      return out.status === 'replaced'
                    }
                    handleInsertMarkdownFromAi(markdown)
                    return true
                  }}
                  onContinueInSidebar={(prompt, reply, label) => {
                    setLocalSidebarHandoff({
                      id: Date.now(),
                      prompt,
                      label,
                      initialAssistantReply: reply
                    })
                    setAiEverOpened(true)
                    onOpenAiPanel?.()
                  }}
                  onOpenSettings={handleOpenAiSettingsCb}
                  onToast={onToast}
                />
              </React.Suspense>
            </div>
          )}

          {note.isDeleted && (
            <div className="px-6 py-2 bg-danger-soft border-b border-separator flex items-center justify-between gap-3 text-footnote text-danger mv-slide-down">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                <span className="truncate">此笔记位于废纸篓中（只读）</span>
              </div>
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
                <span className="truncate">同步冲突副本，可与原笔记对比</span>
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

          {viewMode === 'split' && documentHeading}

          {/* Editor Canvas */}
          <div
            onScrollCapture={handleCanvasScrollCapture}
            className={`flex-1 min-h-0 flex overflow-hidden ${editorFontClass}`}
            style={{ ['--mv-font-size' as string]: `${fontSize}px` }}
          >
            <FeatureBoundary fallback={<LaunchLoadingOverlay title="正在打开笔记" subtitle="" delayMs={180} compact />}>
              <BootSplashReady ready={workspaceVisible} isPreparing={isPageGuidePreparing} />
              {viewMode !== 'split' && (
                <RichMarkdownEditor
                  ref={handleRichRef}
                  note={note}
                  isDark={isDark}
                  readOnly={viewMode === 'preview'}
                  showFormatBar={showFormatBar && viewMode === 'edit'}
                  heading={documentHeading}
                  noteTitles={vaultNoteTitles}
                  typewriterMode={typewriterMode}
                  paragraphFocus={paragraphFocus}
                  trackActiveHeading={showOutline}
                  onActiveHeadingChange={setActiveHeadingIdx}
                  onHeadingsChange={handleRichHeadingsChange}
                  onDirty={onDirty}
                  onClean={onClean}
                  onChangeContent={onChangeContent}
                  onOpenWikiLink={handleOpenWikiLinkCb}
                  onOpenImageLightbox={setLightboxSrc}
                  onOpenMermaidLightbox={setMermaidLightbox}
                  onPickImage={handlePickImageRich}
                  onOpenTableModal={openTableModal}
                  onEditTable={handleEditTable}
                  onActiveFormatChange={setActiveFormat}
                  onAiRecipe={handleAiRecipe}
                  onAskAiWithSelection={handleRichAskAiWithSelection}
                  selectionPlugins={selectionPlugins}
                  onPluginWithSelection={
                    onOpenPluginWithSelection ? handlePluginWithSelection : undefined
                  }
                  onOpenPluginCenter={onOpenPluginCenter}
                  onOpenSnippetPicker={handleOpenRichSnippetPicker}
                  onSaveSelectionAsSnippet={handleSaveSelectionAsSnippet}
                  onExtractSelectionToNote={onExtractToNewNote ? handleExtractSelectionToNote : undefined}
                  onCreateReminderFromText={onOpenNoteReminder ? handleCreateReminderFromText : undefined}
                  onFormatBrushModeChange={setFormatBrushMode}
                  onToast={onToast}
                />
              )}

              {viewMode === 'split' && (
                <SplitCodeEditor
                  ref={splitRef}
                  note={note}
                  previewRef={previewRef}
                  selectionPlugins={selectionPlugins}
                  onOpenTableModal={openTableModal}
                  onPickImage={handleSplitPickImage}
                  onChangeContent={onChangeContent}
                  onDirty={onDirty}
                  onClean={onClean}
                  onAiRecipe={handleAiRecipe}
                  onAskAiWithSelection={handleSplitAskAiWithSelection}
                  onPluginWithSelection={
                    onOpenPluginWithSelection ? handlePluginWithSelection : undefined
                  }
                  onOpenPluginCenter={onOpenPluginCenter}
                  onOpenSnippetPicker={handleOpenSplitSnippetPicker}
                  onSaveSelectionAsSnippet={handleSaveSelectionAsSnippet}
                  onExtractSelectionToNote={onExtractToNewNote ? handleExtractSelectionToNote : undefined}
                  onCreateReminderFromText={onOpenNoteReminder ? handleCreateReminderFromText : undefined}
                  onFormatBrushModeChange={setFormatBrushMode}
                  onToast={onToast}
                />
              )}

              {viewMode === 'split' && (
                <PreviewPane
                  ref={previewPaneRef}
                  note={note}
                  active={workspaceVisible}
                  isDark={isDark}
                  isSplit={true}
                  noteTitles={vaultNoteTitles}
                  previewRef={previewRef}
                  trackActiveHeading={showOutline}
                  onActiveHeadingChange={setActiveHeadingIdx}
                  onClick={handlePreviewClickEvent}
                  onOpenTemplates={onOpenTemplates}
                  onOpenTableModal={openTableModal}
                  onHeadingsChange={handlePreviewHeadingsChange}
                />
              )}
            </FeatureBoundary>
          </div>
        </div>

        {visibleReferenceNote &&
          onCloseReferenceNote &&
          onOpenReferenceInMain &&
          onNavigateReferenceWikiLink && (
            <FeatureBoundary fallback={null}>
              <React.Suspense fallback={null}>
                <NoteReferencePane
                  note={visibleReferenceNote}
                  isDark={isDark}
                  noteTitles={vaultNoteTitles}
                  fontClass={editorFontClass}
                  fontSize={fontSize}
                  docZoomScale={docZoom / CONTENT_ZOOM.normal}
                  onOpenInMain={onOpenReferenceInMain}
                  onNavigateWikiLink={onNavigateReferenceWikiLink}
                  onOpenImageLightbox={setLightboxSrc}
                  onOpenMermaidLightbox={setMermaidLightbox}
                  onClose={onCloseReferenceNote}
                />
              </React.Suspense>
            </FeatureBoundary>
          )}

        {renderInspector()}
      </div>

      {workspaceVisible && <EditorFooter
        noteId={note.id}
        focusMode={focusMode}
        onToggleFocus={onToggleFocus}
        syncControl={syncControl}
        wordCount={note.wordCount}
        getContentMd={handleGetContentMd}
        saving={saving}
        saveFailed={saveFailed}
        onRetrySave={onRetrySave}
        typewriterMode={viewMode === 'edit' && typewriterMode}
        paragraphFocus={viewMode === 'edit' && paragraphFocus}
        onToggleTypewriter={handleToggleTypewriterQuiet}
        onToggleParagraphFocus={handleToggleParagraphFocusQuiet}
        onOpenNoteReminder={!note.isDeleted ? onOpenNoteReminder : undefined}
      />}

      <LazyPresence open={tableModalOpen}>
        <FeatureBoundary>
          <TableBuilderModal
            open={tableModalOpen}
            initialMarkdown={tableModal?.edit?.markdown}
            onClose={() => setTableModal(null)}
            onInsert={(mdTable) => {
              if (!tableModalOpen) return false
              if (tableModal?.edit) return tableModal.edit.save(mdTable)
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
        </FeatureBoundary>
      </LazyPresence>

      <LazyPresence open={Boolean(snippetSession)}>
        <SnippetPickerModal
          open={Boolean(snippetSession)}
          onClose={handleCloseSnippetPicker}
          onPick={handlePickSnippet}
        />
      </LazyPresence>

      <LazyPresence open={Boolean(saveSnippetDraft)}>
        <SaveSnippetModal
          open={Boolean(saveSnippetDraft)}
          initialName={saveSnippetDraft?.suggestedName || '常用片段'}
          contentMd={saveSnippetDraft?.contentMd || ''}
          saving={savingSnippet}
          onClose={() => setSaveSnippetDraft(null)}
          onConfirm={(name) => void handleConfirmSaveSnippet(name)}
        />
      </LazyPresence>

      <Sheet open={!!lightboxSrc} title="图片预览" variant="lightbox" hideHeader onClose={() => setLightboxSrc(null)}>
        <div className="relative flex-1 min-h-0 flex items-center justify-center p-8 cursor-zoom-out" onClick={() => setLightboxSrc(null)}>
          <div className="absolute top-4 right-4 bg-hud border border-hud-text/15 shadow-popover rounded-lg p-0.5"><CloseButton label="关闭预览" className="text-hud-text hover:bg-hud-text/15 hover:text-hud-text" onClick={() => setLightboxSrc(null)} /></div>
          {lastLightboxSrcRef.current && <img src={lastLightboxSrcRef.current} alt="图片预览" onClick={(event) => event.stopPropagation()} className="max-w-full max-h-full rounded-xl shadow-modal object-contain cursor-default" />}
        </div>
      </Sheet>

      <LazyPresence open={Boolean(mermaidLightbox)}>
        <FeatureBoundary>
          <MermaidLightboxModal
            payload={mermaidLightbox}
            onClose={() => setMermaidLightbox(null)}
            onToast={onToast}
          />
        </FeatureBoundary>
      </LazyPresence>
    </main>
  )
})
MarkdownEditor.displayName = 'MarkdownEditor'

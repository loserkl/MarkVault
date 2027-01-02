/**
 * 基于 Tiptap / ProseMirror 的所见即所得（WYSIWYG）富文本 Markdown 编辑器核心组件。
 * 作者：Xuesong Tang
 */
import { IconButton } from '../../ui'
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { createPortal } from 'react-dom'
import { registerMemoryCache } from '../../utils/cacheRegistry'
import { ViewStateCache } from '../../utils/noteViewState'
import { DEFAULT_STARTER_FLOWCHART_CODE } from '../../utils/flowchartCodec'
import { Button, formatShortcut, hasOpenPortalMenu, isPageGuideTourOpen, Sheet, TextField, ToolbarGroup } from '../../ui'
import { isConfirmDialogOpen } from '../../hooks/useHotkeys'
import { useEditor, EditorContent } from '@tiptap/react'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { undoDepth, redoDepth } from '@tiptap/pm/history'
import { DOMParser as PmDOMParser } from '@tiptap/pm/model'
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
  Copy,
  Check,
  X,
  Search,
  Plus,
  Trash2,
  AlignLeft,
  AlignCenter,
  AlignRight,
  FileSymlink,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  WholeWord,
  Replace,
  BookmarkPlus,
  RefreshCw,
  ArrowDownRight,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Sparkles,
  Scale,
  BookMarked,
  ListChecks
} from 'lucide-react'
import { getPref, rememberPrefItem, usePref } from '../../utils/prefs'
import { isMarkdownFenceLanguage } from '@shared/markdownFence'
import { TablePasteBanner } from './TablePasteBanner'
import { PasteProgressOverlay } from './PasteProgressOverlay'
import { convertTabularPasteToMarkdown, detectTabularPaste } from '../../utils/smartTablePaste'
import {
  exceedsRichTableLimit,
  formatLargePasteSummary,
  inspectJsonPaste,
  inspectRawHtmlTableSize,
  LARGE_PLAIN_PASTE_MAX_CHARS,
  peekOversizedTabularPaste,
  processLargePasteAsync,
  RICH_TABLE_MAX_CELLS,
  RICH_TABLE_MAX_COLS,
  RICH_TABLE_MAX_ROWS,
  shouldFastPastePlainAsCodeBlock,
  shouldShowPasteProgress,
  yieldToMainThread,
  type LargePasteProgress
} from '../../utils/largePasteGuard'
import {
  extractIdeClipboardLanguage,
  hasRichClipboardStructure,
  isIdeCodeClipboard,
  isInternalProseMirrorClipboard,
  isRawMarkdownSourceClipboard,
  parseOfficeHtmlToMarkdown,
  resolveOfficePasteImages,
  shouldPreferImagePaste
} from '../../utils/officeRichPaste'
import {
  parseSinglePasteUrl,
  RICH_AUTO_PAIRS,
  RICH_CLOSING_PAIR_CHARS,
  RICH_SELECTION_WRAP_PAIRS
} from '../../utils/editorSmartInput'
import { polishMarkdownTypography } from '@shared/textPolish'
import {
  formatSavedSizeLabel,
  prepareImageFileForVaultUpload
} from '../../utils/imagePasteCompress'
import {
  computeHeadingPrefixes,
  stripHeadingNumberPrefix,
  type HeadingNumberingMode
} from '@shared/headingNumbering'
import type { Note, NoteHeadingsResponse, NoteSummary } from '@shared/types'
import { sanitizeNoteHtml } from '@shared/noteHtml'
import {
  type CalloutKind,
  looksLikeMarkdown,
  markdownToTiptapHtml,
  resolveVaultAssetUrl,
  serializeProseMirrorDocToMarkdown,
  serializeProseMirrorSelectionToMarkdown,
  serializeTable
} from './markdownBridge'
import { applyBatchedFindReplaceAll } from './findReplaceBatch'
import { createFindReplacer, resolveFindReplacement } from './findMatchEngine'
import { scrollFindMatchIntoView } from '../../utils/findScroll'
import {
  activeBlockFocusPluginKey,
  autoNoteLinkPluginKey,
  createRichEditorExtensions,
  EditorEditableContext,
  EditorNoteIdContext,
  EditorThemeContext,
  findHighlightPluginKey,
  unfoldHeadingEnclosingPos
} from './richExtensions'
import { compileAutoNoteLinkMatcher } from '@shared/autoNoteLinks'
import type { MermaidLightboxPayload } from './MermaidLightboxModal'
import {
  applyFormatBrush,
  applyScopedBlockFormat,
  applyTextBackground,
  applyTextColor,
  captureFormatBrush,
  clearInlineFormatting,
  computeSelectedTableCellsSummary,
  focusEditorWithoutScroll,
  focusOrAppendTrailingParagraph,
  focusViewWithoutScroll,
  getActiveTableCellBg,
  getActiveTableCellTextColor,
  getActiveTableColumnAlignment,
  getMountedEditorView,
  handleContainerModEnter,
  insertContainerCard,
  isTableCellSelection,
  moveTableColumn,
  moveTableRow,
  setAllTableCellsAlignment,
  setTableColumnAlignment,
  sortTableByActiveColumn,
  type FormatBrushPayload,
  type TableSelectionSummary
} from './blockKeymap'
import {
  copyTableAsCardImage,
  copyTableForSpreadsheet,
  extractActiveTableExportModel
} from '../../utils/tableShare'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { normalizeNoteColorValue } from '@shared/noteColors'
import { TextColorPopover } from './TextColorPopover'
import type { TocHeading } from '../../utils/markdownLight'
import {
  collectProseMirrorHeadings,
  createProseMirrorSectionMoveTransaction
} from '../../utils/proseMirrorSectionMove'
import type { SectionMoveDirection } from '../../utils/sectionMove'
import { buildAutoTocMarkdown } from '../../utils/toc'
import { usePresence } from '../../hooks/usePresence'
import { registerEditorContentFlusher } from './nodeViewDraft'
import { BlockHandle } from './BlockHandle'
import { SlashMenu, filterSlashGroups } from './SlashMenu'
import { WRITING_BLOCK_TEMPLATES, type SlashRecipe } from './slashCommands'
import type { EditorCursorContextSnapshot } from '../../utils/aiContext'
import { SelectionBubble, type SelectionAiAction, type SelectionPluginOption } from './SelectionBubble'

export interface SelectionAiPayload {
  action: SelectionAiAction
  text: string
  rawText?: string
  from: number
  to: number
}

export interface SelectionPluginPayload {
  pluginId: string
  text: string
}

export interface EditorCursorAnchor {
  noteId: string
  pos: number
  docRef: unknown
}

export interface SaveSelectionSnippetPayload {
  noteId: string
  contentMd: string
}

export interface TableEditRequest {
  markdown: string
  save: (markdown: string) => boolean
}

const richEditorViewStateCache = new ViewStateCache<{ scrollTop: number; anchor: number; head: number }>(50)

registerMemoryCache({
  id: 'rich-editor-view-state',
  label: '编辑器滚动与选区缓存',
  getStats: () => ({
    entries: richEditorViewStateCache.size,
    approxBytes: richEditorViewStateCache.size * 96
  }),
  trim: (mode) => {
    if (mode === 'gentle') {
      richEditorViewStateCache.trimTo(12)
    } else {
      richEditorViewStateCache.clear()
    }
  }
})

const TABLE_TOOLBAR_MAX_WIDTH = 980
const TABLE_ALIGNMENTS = [
  { value: 'left', label: '当前列左对齐', Icon: AlignLeft },
  { value: 'center', label: '当前列居中对齐', Icon: AlignCenter },
  { value: 'right', label: '当前列右对齐', Icon: AlignRight }
] as const

export interface ActiveFormatState {
  h1: boolean
  h2: boolean
  h3: boolean
  h4: boolean
  bold: boolean
  italic: boolean
  underline: boolean
  highlight: boolean
  strike: boolean
  code: boolean
  link: boolean
  canUndo: boolean
  canRedo: boolean
  blockquote: boolean
  bulletList: boolean
  orderedList: boolean
  taskList: boolean
  textColor?: string | null
  textBg?: string | null
  cellBg?: string | null
  inTableCellSelection?: boolean
}

const EMPTY_FIND_MATCH_INFO: {
  current: number
  total: number
  truncated?: boolean
  codeLine?: number
} = {
  current: 0,
  total: 0,
  truncated: false
}

function getActiveFindMatchCodeLine(
  doc: import('@tiptap/pm/model').Node,
  from: number
): number | undefined {
  try {
    const $from = doc.resolve(from)
    if ($from.parent.type.name !== 'codeBlock') return undefined
    const before = doc.textBetween($from.start(), from, '\n', '\n')
    let line = 1
    for (let i = 0; i < before.length; i++) {
      if (before.charCodeAt(i) === 10) line++
    }
    return line
  } catch {
    return undefined
  }
}

export const EMPTY_FORMAT_STATE: ActiveFormatState = {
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
  taskList: false,
  textColor: null,
  textBg: null,
  cellBg: null,
  inTableCellSelection: false
}

export interface RichEditorHandle {
  focus: () => void
  undo: () => void
  redo: () => void
  toggleHeading: (level: 0 | 1 | 2 | 3 | 4) => void
  toggleBold: () => void
  toggleItalic: () => void
  toggleUnderline: () => void
  toggleHighlight: () => void
  setTextColor: (color: string | null) => void
  setTextBg: (bg: string | null) => void
  toggleStrike: () => void
  toggleCode: () => void
  clearFormatting: () => void
  toggleFormatBrush: (lockContinuous?: boolean) => void
  toggleBlockquote: () => void
  toggleBulletList: () => void
  toggleOrderedList: () => void
  toggleTaskList: () => void
  insertCodeBlock: (lang?: string) => void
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
  openFind: (withReplace?: boolean) => void
  jumpToHeadingIndex: (index: number) => void
  getMarkdown: () => string
  getSelectedText: () => string | null
  getScrollRatio: () => number
  setScrollRatio: (ratio: number) => void
  replaceFullMarkdown: (md: string) => void
  replaceRangeWithMarkdown: (from: number, to: number, md: string) => boolean
  getRangeText: (from: number, to: number) => string | null
  getCursorContext: () => EditorCursorContextSnapshot | null
  captureCursorAnchor: () => EditorCursorAnchor | null
  restoreCursorAnchor: (anchor: EditorCursorAnchor) => boolean
  insertMarkdownAtAnchor: (anchor: EditorCursorAnchor, md: string) => boolean
  moveSection: (headingIndex: number, direction: SectionMoveDirection) => number | null
  replaceSectionWithWikiLink: (headingIndex: number, noteTitle: string) => boolean
  applyHeadingNumbering: (mode: HeadingNumberingMode) => number
  insertOrUpdateToc: (
    mode: 'insert' | 'update'
  ) => { status: 'inserted' | 'updated' | 'no-headings' | 'not-in-toc'; count: number }
  jumpToHeadingSlug: (slug: string) => boolean
}

interface RichMarkdownEditorProps {
  note: Note
  isDark: boolean
  readOnly?: boolean
  showFormatBar?: boolean
  heading?: React.ReactNode
  noteTitles?: readonly string[]
  typewriterMode?: boolean
  paragraphFocus?: boolean
  trackActiveHeading?: boolean
  selectionPlugins?: SelectionPluginOption[]
  onDirty?: () => void
  onClean?: () => void
  onChangeContent: (contentMd: string, noteId?: string) => void
  onOpenWikiLink: (title: string) => void
  onOpenImageLightbox: (src: string) => void
  onOpenMermaidLightbox?: (payload: MermaidLightboxPayload) => void
  onPickImage: () => void
  onOpenTableModal: () => void
  onEditTable: (request: TableEditRequest) => void
  onActiveFormatChange?: (state: ActiveFormatState) => void
  onActiveHeadingChange?: (index: number) => void
  onHeadingsChange?: (noteId: string, headings: TocHeading[]) => void
  onAiRecipe?: (recipe: SlashRecipe) => void
  onAskAiWithSelection?: (payload: SelectionAiPayload) => void
  onPluginWithSelection?: (payload: SelectionPluginPayload) => void
  onOpenPluginCenter?: () => void
  onOpenSnippetPicker?: (anchor: EditorCursorAnchor) => void
  onSaveSelectionAsSnippet?: (payload: SaveSelectionSnippetPayload) => void
  onExtractSelectionToNote?: (payload: { contentMd: string }) => Promise<{ title: string } | null>
  onCreateReminderFromText?: (text: string) => void
  onFormatBrushModeChange?: (mode: 'off' | 'once' | 'locked') => void
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

/** Compact dual-32-bit FNV-1a fingerprint so recentEmittedMdRef stores ~20 bytes instead of 8 full document copies. */
function fingerprintMarkdown(md: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b1
  for (let i = 0; i < md.length; i++) {
    const ch = md.charCodeAt(i)
    h1 ^= ch
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= ch
    h2 = Math.imul(h2, 0x85ebca6b)
  }
  return `${md.length}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`
}

/** Single-pass O(depth + marks) active format computation replacing 13 separate editor.isActive() calls per typed frame. */
function computeActiveFormatFast(state: import('@tiptap/pm/state').EditorState): ActiveFormatState {
  const { $from, empty } = state.selection
  let h1 = false
  let h2 = false
  let h3 = false
  let h4 = false
  let blockquote = false
  let bulletList = false
  let orderedList = false
  let taskList = false
  let inTable = false

  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d)
    const name = node.type.name
    if (name === 'heading') {
      const level = Number(node.attrs.level)
      if (level === 1) h1 = true
      else if (level === 2) h2 = true
      else if (level === 3) h3 = true
      else if (level === 4) h4 = true
    } else if (name === 'blockquote') {
      blockquote = true
    } else if (name === 'bulletList') {
      bulletList = true
    } else if (name === 'orderedList') {
      orderedList = true
    } else if (name === 'taskList') {
      taskList = true
    } else if (name === 'table') {
      inTable = true
    }
  }

  let bold = false
  let italic = false
  let underline = false
  let highlight = false
  let strike = false
  let code = false
  let link = false
  let textColor: string | null = null
  let textBg: string | null = null

  const inTableCellSelection = isTableCellSelection(state.selection)
  const marks = empty ? (state.storedMarks ?? $from.marks()) : $from.marks()
  for (let i = 0; i < marks.length; i++) {
    const mark = marks[i]
    const name = mark.type.name
    if (name === 'bold') bold = true
    else if (name === 'italic') italic = true
    else if (name === 'underline') underline = true
    else if (name === 'highlight') highlight = true
    else if (name === 'strike') strike = true
    else if (name === 'code') code = true
    else if (name === 'link') link = true
    else if (name === 'textColor') textColor = normalizeNoteColorValue(mark.attrs.color, 'fg')
    else if (name === 'textBg') textBg = normalizeNoteColorValue(mark.attrs.bg, 'bg')
  }

  const canUndo = undoDepth(state) > 0
  const canRedo = redoDepth(state) > 0

  const cellBg = inTable || inTableCellSelection ? getActiveTableCellBg(state) : null
  if (inTableCellSelection) {
    textColor = getActiveTableCellTextColor(state)
  }

  return {
    h1,
    h2,
    h3,
    h4,
    bold,
    italic,
    underline,
    highlight,
    strike,
    code,
    link,
    canUndo,
    canRedo,
    blockquote,
    bulletList,
    orderedList,
    taskList,
    textColor,
    textBg,
    cellBg,
    inTableCellSelection
  }
}

function collectLiveDocHeadings(doc: import('@tiptap/pm/model').Node): {
  headings: TocHeading[]
  positions: number[]
} {
  return collectProseMirrorHeadings(doc)
}

function sameTocHeadings(a: TocHeading[], b: TocHeading[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i].level !== b[i].level || a[i].text !== b[i].text || a[i].id !== b[i].id) {
      return false
    }
  }
  return true
}

function flashHeadingElement(el: HTMLElement): void {
  el.classList.remove('mv-heading-flash')
  // Trigger reflow so rapid repeated jumps replay the subtle arrival highlight cleanly
  void el.offsetWidth
  el.classList.add('mv-heading-flash')
  window.setTimeout(() => {
    el.classList.remove('mv-heading-flash')
  }, 850)
}

function sameActiveFormat(a: ActiveFormatState, b: ActiveFormatState): boolean {
  return (
    a.h1 === b.h1 &&
    a.h2 === b.h2 &&
    a.h3 === b.h3 &&
    a.h4 === b.h4 &&
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.highlight === b.highlight &&
    a.strike === b.strike &&
    a.code === b.code &&
    a.link === b.link &&
    a.canUndo === b.canUndo &&
    a.canRedo === b.canRedo &&
    a.blockquote === b.blockquote &&
    a.bulletList === b.bulletList &&
    a.orderedList === b.orderedList &&
    a.taskList === b.taskList &&
    (a.textColor ?? null) === (b.textColor ?? null) &&
    (a.textBg ?? null) === (b.textBg ?? null) &&
    (a.cellBg ?? null) === (b.cellBg ?? null) &&
    Boolean(a.inTableCellSelection) === Boolean(b.inTableCellSelection)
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
  runAtomic?: (slashRange: { from: number; to: number }) => void
}

export const RichMarkdownEditor = React.memo(forwardRef<RichEditorHandle, RichMarkdownEditorProps>(
  (
    {
      note,
      isDark,
      readOnly = false,
      showFormatBar = false,
      heading,
      noteTitles,
      typewriterMode = false,
      paragraphFocus = false,
      trackActiveHeading = false,
      selectionPlugins = [],
      onDirty,
      onClean,
      onChangeContent,
      onOpenWikiLink,
      onOpenImageLightbox,
      onOpenMermaidLightbox,
      onPickImage,
      onOpenTableModal,
      onEditTable,
      onActiveFormatChange,
      onActiveHeadingChange,
      onHeadingsChange,
      onAiRecipe,
      onAskAiWithSelection,
      onPluginWithSelection,
      onOpenPluginCenter,
      onOpenSnippetPicker,
      onSaveSelectionAsSnippet,
      onExtractSelectionToNote,
      onCreateReminderFromText,
      onFormatBrushModeChange,
      onToast
    },
    ref
  ) => {
    const canEdit = !note.isDeleted && !readOnly
    const canEditRef = useRef(canEdit)
    canEditRef.current = canEdit
    const onChangeRef = useRef(onChangeContent)
    const onDirtyRef = useRef(onDirty)
    const onCleanRef = useRef(onClean)
    const currentNoteIdRef = useRef(note.id)
    currentNoteIdRef.current = note.id
    const onWikiRef = useRef(onOpenWikiLink)
    const onLightboxRef = useRef(onOpenImageLightbox)
    const onMermaidLightboxRef = useRef(onOpenMermaidLightbox)
    const onToastRef = useRef(onToast)
    const onFormatChangeRef = useRef(onActiveFormatChange)
    const onActiveHeadingChangeRef = useRef(onActiveHeadingChange)
    const onHeadingsChangeRef = useRef(onHeadingsChange)
    const onAskAiWithSelectionRef = useRef(onAskAiWithSelection)
    const onPluginWithSelectionRef = useRef(onPluginWithSelection)
    onPluginWithSelectionRef.current = onPluginWithSelection
    const onOpenSnippetPickerRef = useRef(onOpenSnippetPicker)
    onOpenSnippetPickerRef.current = onOpenSnippetPicker
    const onSaveSelectionAsSnippetRef = useRef(onSaveSelectionAsSnippet)
    onSaveSelectionAsSnippetRef.current = onSaveSelectionAsSnippet
    const onFormatBrushModeChangeRef = useRef(onFormatBrushModeChange)
    onFormatBrushModeChangeRef.current = onFormatBrushModeChange
    const [formatBrushMode, setFormatBrushMode] = useState<'off' | 'once' | 'locked'>('off')
    const formatBrushModeRef = useRef<'off' | 'once' | 'locked'>('off')
    const formatBrushPayloadRef = useRef<FormatBrushPayload | null>(null)
    const updateFormatBrushMode = useCallback((nextMode: 'off' | 'once' | 'locked') => {
      formatBrushModeRef.current = nextMode
      if (nextMode === 'off') {
        formatBrushPayloadRef.current = null
      }
      setFormatBrushMode((prev) => (prev === nextMode ? prev : nextMode))
      onFormatBrushModeChangeRef.current?.(nextMode)
    }, [])
    const showFormatBarRef = useRef(showFormatBar)
    const typewriterModeRef = useRef(typewriterMode)
    const shouldTypewriterScrollRef = useRef(false)
    const trackActiveHeadingRef = useRef(trackActiveHeading)
    const lastActiveHeadingIdxRef = useRef<number>(-1)
    const lastEmittedHeadingsRef = useRef<{ noteId: string; items: TocHeading[] }>({
      noteId: '',
      items: []
    })
    const scrollSpyLockUntilRef = useRef<number>(0)

    onChangeRef.current = onChangeContent
    onDirtyRef.current = onDirty
    onCleanRef.current = onClean
    onWikiRef.current = onOpenWikiLink
    onLightboxRef.current = onOpenImageLightbox
    onMermaidLightboxRef.current = onOpenMermaidLightbox
    onToastRef.current = onToast
    onFormatChangeRef.current = onActiveFormatChange
    onActiveHeadingChangeRef.current = onActiveHeadingChange
    onHeadingsChangeRef.current = onHeadingsChange
    onAskAiWithSelectionRef.current = onAskAiWithSelection
    showFormatBarRef.current = showFormatBar
    typewriterModeRef.current = typewriterMode
    trackActiveHeadingRef.current = trackActiveHeading

    // Initialize to current note so first mount never triggers duplicate setContent or spurious updates
    const loadedNoteIdRef = useRef<string>(note.id)
    const lastKnownRevisionRef = useRef<number>(note.revision)
    const lastEmittedMdRef = useRef<string>(note.contentMd)
    const recentEmittedMdRef = useRef<Set<string>>(null as unknown as Set<string>)
    if (!recentEmittedMdRef.current) {
      recentEmittedMdRef.current = new Set([fingerprintMarkdown(note.contentMd)])
    }
    const tableToolbarElRef = useRef<HTMLDivElement | null>(null)
    const activeTableElRef = useRef<HTMLElement | null>(null)
    const cachedHeadingOffsetsRef = useRef<number[]>([])
    const outlineUpdateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const rebuildHeadingOffsetCacheRef = useRef<(positions?: number[]) => void>(() => undefined)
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
    const pendingFocusRef = useRef<boolean>(false)
    const pendingScrollRatioRef = useRef<number | null>(null)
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
      anchorTop?: number
      anchorBottom?: number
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
      anchorTop?: number
      anchorBottom?: number
      activeIdx: number
    } | null>(null)
    const wikiMenuRef = useRef(wikiMenu)
    wikiMenuRef.current = wikiMenu

    const [wikiCandidates, setWikiCandidates] = useState<NoteSummary[]>([])
    const wikiCandidatesLoadedAtRef = useRef<number>(0)
    const sectionHeadingsCacheRef = useRef<
      Map<string, { data: NoteHeadingsResponse | null; fetchedAt: number }>
    >(new Map())
    const [activeSectionHeadings, setActiveSectionHeadings] = useState<{
      queryKey: string
      data: NoteHeadingsResponse | null
    } | null>(null)

    const [tableToolbarPos, setTableToolbarPos] = useState<{ x: number; y: number } | null>(null)
    const tableToolbarPosRef = useRef(tableToolbarPos)
    tableToolbarPosRef.current = tableToolbarPos
    const [tablePasteBanner, setTablePasteBanner] = useState<{
      noteId: string
      from: number
      to: number
      rawText: string
      rows: number
      cols: number
      hasHeader: boolean
      x: number
      y: number
      docRef: unknown
    } | null>(null)
    const tablePasteBannerRef = useRef(tablePasteBanner)
    tablePasteBannerRef.current = tablePasteBanner

    const [pasteProgress, setPasteProgress] = useState<LargePasteProgress | null>(null)
    const pasteAbortRef = useRef<AbortController | null>(null)
    const pasteDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    const cancelActiveLargePaste = useCallback((notify = false) => {
      if (pasteDismissTimerRef.current) {
        clearTimeout(pasteDismissTimerRef.current)
        pasteDismissTimerRef.current = null
      }
      if (pasteAbortRef.current) {
        pasteAbortRef.current.abort()
        pasteAbortRef.current = null
        setPasteProgress(null)
        if (notify) {
          onToastRef.current('已取消粘贴', 'info')
        }
      } else {
        setPasteProgress(null)
      }
    }, [])

    useEffect(() => {
      return () => {
        if (findDebounceTimerRef.current) {
          clearTimeout(findDebounceTimerRef.current)
          findDebounceTimerRef.current = null
        }
        if (pasteDismissTimerRef.current) {
          clearTimeout(pasteDismissTimerRef.current)
          pasteDismissTimerRef.current = null
        }
        if (pasteAbortRef.current) {
          pasteAbortRef.current.abort()
          pasteAbortRef.current = null
        }
      }
    }, [])

    const lastDocEditAtRef = useRef(0)
    const largeDocAttrRef = useRef<boolean | null>(null)
    const spellcheckPrefRef = useRef(false)

    const syncLargeDocDomAttrs = useCallback(
      (view: import('@tiptap/pm/view').EditorView | null, spellcheckPref: boolean) => {
        if (!view) return
        const doc = view.state.doc
        const isLarge = doc.content.size > 30_000 || doc.childCount > 120
        if (largeDocAttrRef.current !== isLarge) {
          largeDocAttrRef.current = isLarge
          if (isLarge) {
            view.dom.dataset.largeDoc = 'true'
          } else {
            delete view.dom.dataset.largeDoc
          }
        }
        // 超 5 万字文档自动临时禁用 Chromium 原生整篇 spellcheck，避免打字时触发全篇拼写扫描卡顿
        const effectiveSpellcheck = spellcheckPref && doc.content.size <= 50_000
        if (view.dom.spellcheck !== effectiveSpellcheck) {
          view.dom.spellcheck = effectiveSpellcheck
        }
      },
      []
    )

    const startAsyncLargePaste = useCallback(
      (params: {
        text: string
        html?: string
        reason: 'large-table' | 'large-text' | 'large-code' | 'large-json'
        wrapAsCodeBlock: boolean
        language?: string
        formatJson?: boolean
      }) => {
        cancelActiveLargePaste(false)
        const controller = new AbortController()
        pasteAbortRef.current = controller
        const startNoteId = loadedNoteIdRef.current
        const showProgress = shouldShowPasteProgress({
          text: params.text,
          html: params.html,
          formatJson: params.formatJson
        })

        void processLargePasteAsync({
          text: params.text,
          html: params.html,
          reason: params.reason,
          formatJson: params.formatJson,
          signal: controller.signal,
          onProgress: showProgress
            ? (p) => {
                if (pasteAbortRef.current === controller) {
                  setPasteProgress(p)
                }
              }
            : undefined
        }).then(async (res) => {
          if (pasteAbortRef.current !== controller) return
          if (res.cancelled || !res.normalizedText) {
            pasteAbortRef.current = null
            setPasteProgress(null)
            return
          }
          if (showProgress) {
            // 让浏览器先绘制 "88% 正在写入笔记…" 再执行单次原子写入
            await yieldToMainThread()
            if (pasteAbortRef.current !== controller || controller.signal.aborted) {
              setPasteProgress(null)
              return
            }
          }

          const ed = editorRef.current
          const liveView = ed && !ed.isDestroyed ? getMountedEditorView(ed) : null
          if (!ed || !liveView || loadedNoteIdRef.current !== startNoteId) {
            pasteAbortRef.current = null
            setPasteProgress(null)
            return
          }

          const { state } = liveView
          const { from, to } = state.selection
          const currentlyInCodeBlock = state.selection.$from.parent.type.name === 'codeBlock'

          try {
            if (!params.wrapAsCodeBlock || currentlyInCodeBlock) {
              liveView.dispatch(
                state.tr
                  .insertText(res.normalizedText, from, to)
                  .setMeta('preventAutolink', true)
                  .scrollIntoView()
              )
            } else {
              const codeBlockType = state.schema.nodes.codeBlock
              if (codeBlockType) {
                const lang = params.language || 'text'
                const node = codeBlockType.create(
                  { language: lang },
                  state.schema.text(res.normalizedText)
                )
                liveView.dispatch(
                  state.tr
                    .replaceSelectionWith(node)
                    .setMeta('preventAutolink', true)
                    .scrollIntoView()
                )
              } else {
                liveView.dispatch(
                  state.tr
                    .insertText(res.normalizedText, from, to)
                    .setMeta('preventAutolink', true)
                    .scrollIntoView()
                )
              }
            }
          } catch {
            liveView.dispatch(
              state.tr
                .insertText(res.normalizedText, from, to)
                .setMeta('preventAutolink', true)
                .scrollIntoView()
            )
          }

          pasteAbortRef.current = null
          if (showProgress) {
            setPasteProgress({
              phase: 'done',
              percent: 100,
              processedRows: res.rows,
              totalRows: res.rows,
              cols: res.cols > 1 ? res.cols : undefined,
              label: '粘贴完成',
              cancellable: false
            })
            pasteDismissTimerRef.current = setTimeout(() => {
              pasteDismissTimerRef.current = null
              setPasteProgress(null)
            }, 700)
          }
          onToastRef.current(
            formatLargePasteSummary(res.rows, res.cols, params.reason, Boolean(params.formatJson)),
            'info'
          )
        })
      },
      [cancelActiveLargePaste]
    )

    const [tableAlign, setTableAlign] = useState<'left' | 'center' | 'right' | null>(null)
    const tableAlignRef = useRef(tableAlign)
    tableAlignRef.current = tableAlign
    const [tableSummary, setTableSummary] = useState<TableSelectionSummary | null>(null)
    const tableSummaryRef = useRef<TableSelectionSummary | null>(null)
    tableSummaryRef.current = tableSummary

    const [linkPopover, setLinkPopover] = useState<{
      x: number
      y: number
      anchorTop?: number
      anchorBottom?: number
      href: string
      editing: boolean
      pos?: number
      inAutoToc?: boolean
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

    // Scoped ProseMirror Find & Replace state (never touches sidebar or steals focus unexpectedly)
    const [findOpen, setFindOpen] = useState(false)
    const [replaceOpen, setReplaceOpen] = useState(false)
    const [findQuery, setFindQuery] = useState('')
    const [replaceQuery, setReplaceQuery] = useState('')
    const [findCaseSensitive, setFindCaseSensitive] = useState(false)
    const [findWholeWord, setFindWholeWord] = useState(false)
    const [findUseRegex, setFindUseRegex] = useState(false)
    const [findMatchInfo, setFindMatchInfo] = useState<{
      current: number
      total: number
      truncated?: boolean
      codeLine?: number
      regexError?: string | null
    }>(EMPTY_FIND_MATCH_INFO)
    const findInputRef = useRef<HTMLInputElement | null>(null)
    const findBarRef = useRef<HTMLDivElement | null>(null)
    const findDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const replaceInputRef = useRef<HTMLInputElement | null>(null)
    const findQueryRef = useRef(findQuery)
    findQueryRef.current = findQuery
    const findCaseRef = useRef(findCaseSensitive)
    findCaseRef.current = findCaseSensitive
    const findWholeWordRef = useRef(findWholeWord)
    findWholeWordRef.current = findWholeWord
    const findUseRegexRef = useRef(findUseRegex)
    findUseRegexRef.current = findUseRegex
    const findMatchInfoRef = useRef(findMatchInfo)
    findMatchInfoRef.current = findMatchInfo
    const openLinkEditorRef = useRef<() => void>(() => {})
    const jumpToHeadingSlugRef = useRef<(slug: string) => boolean>(() => false)
    const runRichTocRef = useRef<
      (
        mode: 'insert' | 'update',
        slashRange?: { from: number; to: number }
      ) => { status: 'inserted' | 'updated' | 'no-headings' | 'not-in-toc'; count: number }
    >(() => ({ status: 'no-headings', count: 0 }))
    const findPresence = usePresence(findOpen, 145)

    useEffect(() => {
      if (!findOpen) return
      const raf = requestAnimationFrame(() => {
        findInputRef.current?.focus({ preventScroll: true })
        findInputRef.current?.select()
      })
      return () => cancelAnimationFrame(raf)
    }, [findOpen])

    const dispatchFindRef = useRef<
      (
        query: string,
        activeIndex: number,
        scrollToMatch?: boolean,
        caseSensitive?: boolean,
        wholeWord?: boolean,
        nearestFromPos?: number,
        useRegex?: boolean
      ) => void
    >(() => {})

    const resolveNearestFindPos = useCallback((): number | undefined => {
      const ed = editorRef.current
      const view = ed && !ed.isDestroyed ? getMountedEditorView(ed) : null
      const wrap = editorWrapRef.current
      if (!ed || !view || !wrap) return undefined
      try {
        const wrapRect = wrap.getBoundingClientRect()
        const selCoords = view.coordsAtPos(ed.state.selection.from)
        if (selCoords.top >= wrapRect.top && selCoords.bottom <= wrapRect.bottom) {
          return ed.state.selection.from
        }
        const atTop = view.posAtCoords({
          left: wrapRect.left + Math.min(180, wrapRect.width / 2),
          top: wrapRect.top + 88
        })
        return atTop?.pos
      } catch {
        return undefined
      }
    }, [])

    const openFindBar = useCallback((withReplace = false) => {
      const ed = editorRef.current
      let prefill = ''
      if (ed && !ed.isDestroyed && !ed.state.selection.empty) {
        const selected = ed.state.doc.textBetween(
          ed.state.selection.from,
          ed.state.selection.to,
          ' ',
          ' '
        )
        if (selected.length > 0 && selected.length <= 80 && !selected.includes('\n')) {
          prefill = selected
        }
      }
      setFindOpen(true)
      if (withReplace && ed?.isEditable) {
        setReplaceOpen(true)
      }
      if (prefill) {
        setFindQuery(prefill)
        dispatchFindRef.current(
          prefill,
          0,
          true,
          findCaseRef.current,
          findWholeWordRef.current,
          resolveNearestFindPos()
        )
      } else if (findQueryRef.current) {
        const curIdx = ed && !ed.isDestroyed ? (findHighlightPluginKey.getState(ed.state)?.activeIndex ?? 0) : 0
        dispatchFindRef.current(
          findQueryRef.current,
          curIdx,
          false,
          findCaseRef.current,
          findWholeWordRef.current
        )
      }
      requestAnimationFrame(() => {
        findInputRef.current?.focus({ preventScroll: true })
        findInputRef.current?.select()
      })
    }, [resolveNearestFindPos])

    const autoLinkMatcher = useMemo(
      () => compileAutoNoteLinkMatcher(noteTitles ?? [], note.title),
      [noteTitles, note.title]
    )
    const autoLinkMatcherRef = useRef(autoLinkMatcher)
    autoLinkMatcherRef.current = autoLinkMatcher

    const extensions = useMemo(
      () =>
        createRichEditorExtensions({
          onOpenWikiLink: (title) => onWikiRef.current(title),
          onOpenImageLightbox: (src) => onLightboxRef.current(src),
          onOpenMermaidLightbox: (payload) => onMermaidLightboxRef.current?.(payload),
          onToast: (m, k) => onToastRef.current(m, k),
          getAutoNoteLinkMatcher: () => autoLinkMatcherRef.current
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
        const startNoteId = loadedNoteIdRef.current
        const compressEnabled = getPref('compressLargeImages')
        let count = 0
        let totalSavedBytes = 0
        for (const file of imgs) {
          try {
            const prepared = await prepareImageFileForVaultUpload(file, compressEnabled)
            const att = await window.api.saveAttachmentBuffer(
              prepared.base64,
              prepared.name,
              prepared.mime
            )
            if (loadedNoteIdRef.current !== startNoteId || !editorRef.current || editorRef.current.isDestroyed) {
              return
            }
            insertFn(att.relPath, prepared.name)
            count++
            totalSavedBytes += prepared.savedBytes
          } catch (err) {
            onToastRef.current(
              `保存图片失败：${err instanceof Error ? err.message : String(err)}`,
              'error'
            )
          }
        }
        if (count > 0) {
          onToastRef.current(
            totalSavedBytes > 0
              ? `已插入 ${count} 张图片（已压缩节省 ${formatSavedSizeLabel(totalSavedBytes)}）`
              : `已插入 ${count} 张图片`,
            'success'
          )
        }
      },
      []
    )

    const recordEmittedMd = useCallback((md: string) => {
      lastEmittedMdRef.current = md
      const fp = fingerprintMarkdown(md)
      const set = recentEmittedMdRef.current
      set.add(fp)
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
      // Guard against cross-note overwrite if flush fires while switching notes
      if (loadedNoteIdRef.current !== currentNoteIdRef.current) return
      const ed = editorRef.current
      if (!ed || ed.isDestroyed) return
      const md = serializeProseMirrorDocToMarkdown(ed.state.doc)
      if (md !== lastEmittedMdRef.current) {
        recordEmittedMd(md)
        onChangeRef.current(md, loadedNoteIdRef.current)
      } else {
        onCleanRef.current?.()
      }
    }, [recordEmittedMd])

    useEffect(() => {
      const unregister = registerEditorContentFlusher(flushSerializedMarkdown)
      return () => {
        // Flush any pending debounced markdown edits on unmount so rapid mode/note switches never lose keystrokes.
        flushSerializedMarkdown()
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
          class: 'mv-rich-prosemirror focus:outline-none'
        },
        scrollThreshold: { top: 64, bottom: 72, left: 0, right: 0 },
        scrollMargin: { top: 72, bottom: 84, left: 0, right: 0 },
        handleTextInput: (view: import('@tiptap/pm/view').EditorView, from: number, to: number, text: string) => {
          if (!getPref('autoPair') || view.composing || view.state.selection.$from.parent.type.spec.code) return false
          if (from !== to) {
            if (text.length !== 1 || view.state.selection.$from.parent !== view.state.selection.$to.parent) {
              return false
            }
            if (text === '`') {
              editorRef.current?.commands.toggleCode()
              return true
            }
            const wrapClose = RICH_SELECTION_WRAP_PAIRS[text]
            if (!wrapClose) return false
            const tr = view.state.tr.insertText(wrapClose, to, to).insertText(text, from, from)
            tr.setSelection(TextSelection.create(tr.doc, from + text.length, to + text.length))
            view.dispatch(tr)
            return true
          }
          const next = view.state.doc.textBetween(to, to + 1 > view.state.doc.content.size ? to : to + 1)
          const prev = from > 0 ? view.state.doc.textBetween(from - 1, from) : ''
          const pair = RICH_AUTO_PAIRS[text]
          if (text === '[' && prev === '[' && next === ']') {
            view.dispatch(view.state.tr.insertText('[', from, to + 1))
            return true
          }
          if (next === text && RICH_CLOSING_PAIR_CHARS.has(text)) {
            view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, to + 1)))
            return true
          }
          if (!pair) return false
          const transaction = view.state.tr.insertText(text + pair, from, to)
          view.dispatch(transaction.setSelection(TextSelection.create(transaction.doc, from + text.length)))
          return true
        },
        transformPastedHTML: (html: string) => sanitizeNoteHtml(html, { vaultPreview: true }),
        handlePaste: (view: import('@tiptap/pm/view').EditorView, event: ClipboardEvent) => {
          const dt = event.clipboardData
          if (!dt) return false

          const html = dt.getData('text/html')
          const text = dt.getData('text/plain')
          const files = Array.from(dt.files).filter((f) => f.type.startsWith('image/'))
          if (shouldPreferImagePaste({ hasImageFiles: files.length > 0, html, plain: text })) {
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

          const inCodeBlock = view.state.selection.$from.parent.type.name === 'codeBlock'
          const { from: selFrom, to: selTo, empty: selEmpty } = view.state.selection
          const pasteUrl = !selEmpty && !inCodeBlock && text ? parseSinglePasteUrl(text) : null
          if (pasteUrl && view.state.selection.$from.parent === view.state.selection.$to.parent) {
            const selectedPlain = view.state.doc.textBetween(selFrom, selTo, '\n', '').trim()
            if (selectedPlain && !parseSinglePasteUrl(selectedPlain)) {
              event.preventDefault()
              editorRef.current?.chain().focus().setLink({ href: pasteUrl }).run()
              return true
            }
          }

          const dtTypes = Array.from(dt.types || [])
          const ideLanguage = extractIdeClipboardLanguage(dt)
          const inTableCell = Boolean(editorRef.current?.isActive('table'))
          const isInternalPm = isInternalProseMirrorClipboard(html)

          // 代码块内粘贴：压缩 JSON（自动流式换行避免单行百万像素卡死 Blink）或超大代码（分片展示进度条）
          if (inCodeBlock && text) {
            const jsonInside = inspectJsonPaste(text)
            if (jsonInside?.needsFormat || shouldShowPasteProgress({ text, formatJson: Boolean(jsonInside?.needsFormat) })) {
              event.preventDefault()
              startAsyncLargePaste({
                text,
                reason: jsonInside ? 'large-json' : 'large-code',
                wrapAsCodeBlock: false,
                formatJson: Boolean(jsonInside?.needsFormat)
              })
              return true
            }
          }

          // O(1) 零 DOM 极速预检：超大 HTML 表格（Navicat/Excel/WPS/DataGrip 万行结果集）立刻接管，绝不进入 DOMParser 或 ProseMirror 默认 HTML 表格解析
          if (html && !inCodeBlock && !isInternalPm && hasRichClipboardStructure(html)) {
            const htmlTableEst = inspectRawHtmlTableSize(html, {
              maxRows: RICH_TABLE_MAX_ROWS,
              maxCols: RICH_TABLE_MAX_COLS,
              maxCells: RICH_TABLE_MAX_CELLS,
              earlyExit: true
            })
            if (htmlTableEst.exceedsRichLimit) {
              event.preventDefault()
              startAsyncLargePaste({
                text,
                html,
                reason: 'large-table',
                wrapAsCodeBlock: true,
                language: 'text'
              })
              return true
            }
          }

          // O(1) 极速预检：超大 TSV / JSON（含压缩单行 JSON 自动流式换行）/ 超大 Markdown 管道表格 / 超长批量数据
          if (!inCodeBlock && text && !isInternalPm) {
            const oversizedTsv = peekOversizedTabularPaste(text)
            if (oversizedTsv) {
              event.preventDefault()
              startAsyncLargePaste({
                text,
                reason: 'large-table',
                wrapAsCodeBlock: true,
                language: 'text'
              })
              return true
            }

            const jsonPaste = inspectJsonPaste(text)
            if (jsonPaste) {
              event.preventDefault()
              startAsyncLargePaste({
                text,
                reason: 'large-json',
                wrapAsCodeBlock: true,
                language: 'json',
                formatJson: jsonPaste.needsFormat
              })
              return true
            }

            const plainLarge = shouldFastPastePlainAsCodeBlock(text)
            const skipCodeBlockForIdeMarkdown =
              isMarkdownFenceLanguage(ideLanguage) &&
              plainLarge.reason !== 'large-table' &&
              text.length < LARGE_PLAIN_PASTE_MAX_CHARS
            if (plainLarge.fastPaste && !skipCodeBlockForIdeMarkdown) {
              const safeIdeLang =
                html &&
                isIdeCodeClipboard({ html, types: dtTypes }) &&
                ideLanguage &&
                /^[a-z0-9_+#.-]+$/i.test(ideLanguage) &&
                ideLanguage !== 'plaintext' &&
                !isMarkdownFenceLanguage(ideLanguage)
                  ? ideLanguage
                  : 'text'
              event.preventDefault()
              startAsyncLargePaste({
                text,
                reason:
                  plainLarge.reason === 'large-table'
                    ? 'large-table'
                    : safeIdeLang !== 'text'
                      ? 'large-code'
                      : 'large-text',
                wrapAsCodeBlock: true,
                language: safeIdeLang
              })
              return true
            }
          }

          // Raw Markdown source copied from VS Code / Antigravity / IntelliJ / GitHub Raw / Chat / Plain text:
          // parse directly as rich Markdown blocks instead of trapping inside <pre> or pasting literal `#` syntax.
          const hasMarkdownTable = /^\s*\|.*\|\s*$/m.test(text)
          if (
            !inCodeBlock &&
            text &&
            !(inTableCell && hasMarkdownTable) &&
            !isInternalPm &&
            isRawMarkdownSourceClipboard({
              html,
              plain: text,
              types: dtTypes,
              ideLanguage,
              looksLikeMarkdown
            })
          ) {
            event.preventDefault()
            const converted = markdownToTiptapHtml(text).trim()
            const singlePara = !text.includes('\n') ? /^<p>([\s\S]*?)<\/p>$/.exec(converted) : null
            editorRef.current?.commands.insertContent(singlePara ? singlePara[1] : converted)
            return true
          }

          // Non-Markdown code pasted from VS Code / IntelliJ / IDEs: keep clean code instead of mangling styled spans
          if (html && isIdeCodeClipboard({ html, types: dtTypes })) {
            if (text) {
              event.preventDefault()
              if (inCodeBlock) {
                view.dispatch(view.state.tr.insertText(text, selFrom, selTo))
              } else {
                const escHtml = (s: string) =>
                  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                const safeLang =
                  ideLanguage &&
                  /^[a-z0-9_+#.-]+$/i.test(ideLanguage) &&
                  ideLanguage !== 'plaintext' &&
                  !isMarkdownFenceLanguage(ideLanguage)
                    ? ` class="language-${ideLanguage}"`
                    : ''
                const codeHtml = text.includes('\n')
                  ? `<pre><code${safeLang}>${escHtml(text.replace(/\r\n?/g, '\n'))}</code></pre>`
                  : escHtml(text)
                editorRef.current?.commands.insertContent(codeHtml)
              }
              return true
            }
          }

          // Rich HTML from Word / Excel / WPS / Numbers / Google Docs / Feishu / Web
          if (
            html &&
            !inCodeBlock &&
            !isInternalPm &&
            hasRichClipboardStructure(html)
          ) {
            const parsed = parseOfficeHtmlToMarkdown(html, {
              inTableCell,
              maxTableRows: RICH_TABLE_MAX_ROWS,
              maxTableColumns: RICH_TABLE_MAX_COLS,
              maxTableCells: RICH_TABLE_MAX_CELLS
            })
            if (parsed?.oversizedTable) {
              event.preventDefault()
              startAsyncLargePaste({
                text,
                html,
                reason: 'large-table',
                wrapAsCodeBlock: true,
                language: 'text'
              })
              return true
            }
            if (parsed && parsed.markdown) {
              event.preventDefault()
              const insertParsedMarkdown = (md: string) => {
                const ed = editorRef.current
                if (!ed || ed.isDestroyed) return
                const converted = markdownToTiptapHtml(md).trim()
                const singlePara = !md.includes('\n') ? /^<p>([\s\S]*?)<\/p>$/.exec(converted) : null
                ed.commands.insertContent(singlePara ? singlePara[1] : converted)
              }
              if (parsed.images.length > 0) {
                const startNoteId = loadedNoteIdRef.current
                void resolveOfficePasteImages(parsed.markdown, parsed.images, (b64, name, mime) =>
                  window.api.saveAttachmentBuffer(b64, name, mime)
                ).then(({ markdown: resolvedMd, savedCount }) => {
                  if (loadedNoteIdRef.current !== startNoteId) return
                  if (resolvedMd) insertParsedMarkdown(resolvedMd)
                  if (savedCount > 0) {
                    onToastRef.current(`已导入 ${savedCount} 张文档内嵌图片`, 'success')
                  }
                })
              } else {
                insertParsedMarkdown(parsed.markdown)
              }
              return true
            }
          }

          const hasHtmlTable = Boolean(html && /<table[\s>]/i.test(html))
          if (!hasHtmlTable && !inCodeBlock && !inTableCell && text) {
            const tabular = detectTabularPaste(text)
            if (tabular && (tabular.oversized || exceedsRichTableLimit(tabular.rows, tabular.cols))) {
              event.preventDefault()
              startAsyncLargePaste({
                text,
                reason: 'large-table',
                wrapAsCodeBlock: true,
                language: 'text'
              })
              return true
            }
            if (tabular) {
              event.preventDefault()
              const ed = editorRef.current
              if (!ed) return false
              const pasteFrom = view.state.selection.from
              const escHtml = (s: string) =>
                s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
              const plainHtml = text
                .replace(/\r\n?/g, '\n')
                .split('\n')
                .map((line) => `<p>${escHtml(line)}</p>`)
                .join('')
              ed.commands.insertContent(plainHtml)
              const pasteTo = view.state.selection.to
              const nextDoc = view.state.doc
              let x = Math.round(window.innerWidth / 2)
              let y = 100
              try {
                const coords = view.coordsAtPos(pasteFrom)
                x = Math.round(coords.left + 120)
                y = Math.round(coords.top > 110 ? coords.top - 44 : coords.bottom + 8)
              } catch {
                // fallback to default coords
              }
              setTablePasteBanner({
                noteId: loadedNoteIdRef.current,
                from: pasteFrom,
                to: pasteTo,
                rawText: text,
                rows: tabular.rows,
                cols: tabular.cols,
                hasHeader: true,
                x,
                y,
                docRef: nextDoc
              })
              return true
            }
          }
          const polished =
            !html &&
            text &&
            text.length < LARGE_PLAIN_PASTE_MAX_CHARS &&
            !inCodeBlock &&
            getPref('pasteTypography')
              ? polishMarkdownTypography(text).content
              : text
          if (!html && polished && !inCodeBlock && (polished !== text || looksLikeMarkdown(polished))) {
            event.preventDefault()
            const converted = markdownToTiptapHtml(polished).trim()
            const singlePara = !polished.includes('\n') ? /^<p>([\s\S]*?)<\/p>$/.exec(converted) : null
            editorRef.current?.commands.insertContent(singlePara ? singlePara[1] : converted)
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
            if ((event.metaKey || event.ctrlKey) && href.startsWith('#')) {
              event.preventDefault()
              let decoded = href.slice(1)
              try {
                decoded = decodeURIComponent(decoded)
              } catch {
                // keep raw fragment
              }
              if (jumpToHeadingSlugRef.current(decoded)) {
                setLinkPopover(null)
              }
              return true
            }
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
              anchorTop: rect.top,
              anchorBottom: rect.bottom,
              href,
              editing: false,
              pos,
              inAutoToc: Boolean(linkEl.closest('[data-type="mv-toc"]'))
            })
            return true
          }
          setLinkPopover(null)
          return false
        }
      }),
      [uploadAndInsertImages, startAsyncLargePaste]
    )

    const [spellcheck] = usePref('spellcheck')
    spellcheckPrefRef.current = spellcheck
    const editor = useEditor({
      extensions,
      content: initialHtml,
      editable: canEdit,
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
      editorProps,
      onUpdate: ({ editor: ed, transaction }) => {
        if (syncingExternalRef.current) return
        lastDocEditAtRef.current = performance.now()
        const liveView = getMountedEditorView(ed)
        if (liveView) {
          syncLargeDocDomAttrs(liveView, spellcheckPrefRef.current)
        }
        if (tablePasteBannerRef.current && tablePasteBannerRef.current.docRef !== ed.state.doc) {
          setTablePasteBanner(null)
        }
        hasPendingSerializeRef.current = true
        onDirtyRef.current?.()
        const docSize = ed.state.doc.content.size
        if (trackActiveHeadingRef.current && onHeadingsChangeRef.current) {
          // Skip full-document heading scan when editing plain text inside a non-heading block
          // and top-level block count did not change.
          const prevDoc = transaction.before
          const nextDoc = ed.state.doc
          const parentName = ed.state.selection.$from.parent.type.name
          const headingLikelyTouched =
            prevDoc.childCount !== nextDoc.childCount ||
            parentName === 'heading' ||
            transaction.steps.length > 1
          if (headingLikelyTouched) {
            if (outlineUpdateTimerRef.current) clearTimeout(outlineUpdateTimerRef.current)
            const outlineDelay = docSize > 30_000 ? 700 : 160
            outlineUpdateTimerRef.current = setTimeout(() => {
              outlineUpdateTimerRef.current = null
              if (ed.isDestroyed || !trackActiveHeadingRef.current || !onHeadingsChangeRef.current) return
              const { headings, positions } = collectLiveDocHeadings(ed.state.doc)
              const noteId = loadedNoteIdRef.current
              const prev = lastEmittedHeadingsRef.current
              if (prev.noteId !== noteId || !sameTocHeadings(prev.items, headings)) {
                lastEmittedHeadingsRef.current = { noteId, items: headings }
                onHeadingsChangeRef.current(noteId, headings)
              }
              rebuildHeadingOffsetCacheRef.current(positions)
            }, outlineDelay)
          }
        }
        if (serializeTimerRef.current) clearTimeout(serializeTimerRef.current)
        const serializeDelay = docSize > 150_000 ? 1200 : docSize > 40_000 ? 800 : 320
        serializeTimerRef.current = setTimeout(flushSerializedMarkdown, serializeDelay)
      }
    })
    editorRef.current = editor

    useEffect(() => {
      const view = getMountedEditorView(editor)
      if (!editor || editor.isDestroyed || !view) return
      view.dispatch(
        editor.state.tr
          .setMeta(autoNoteLinkPluginKey, { refresh: true })
          .setMeta('addToHistory', false)
      )
    }, [editor, autoLinkMatcher.signature, note.id])

    const openTableEditor = () => {
      if (!editor || editor.isDestroyed || !editor.isEditable) return
      const { $from } = editor.state.selection
      for (let depth = $from.depth; depth > 0; depth--) {
        const table = $from.node(depth)
        if (table.type.name !== 'table') continue
        const from = $from.before(depth)
        const noteId = loadedNoteIdRef.current
        onEditTable({
          markdown: serializeTable(table),
          save: (markdown) => {
            if (editor.isDestroyed || !editor.isEditable || loadedNoteIdRef.current !== noteId ||
                from >= editor.state.doc.content.size || !editor.state.doc.nodeAt(from)?.eq(table)) return false
            return editor.chain().focus(null, { scrollIntoView: false })
              .insertContentAt({ from, to: from + table.nodeSize }, markdownToTiptapHtml(markdown))
              .run()
          }
        })
        return
      }
    }

    const computeTableToolbarPos = useCallback((): { x: number; y: number } | null => {
      const view = getMountedEditorView(editor)
      if (!editor || !view || !editor.isEditable || !editor.isActive('table')) {
        return null
      }
      try {
        const { state } = editor
        if (!view.hasFocus()) return null
        const domAt = view.domAtPos(state.selection.from)
        const el =
          domAt.node.nodeType === 1
            ? (domAt.node as HTMLElement)
            : domAt.node.parentElement
        const tableEl = el?.closest('table')
        if (!tableEl) return null
        const rect = tableEl.getBoundingClientRect()
        const wrapper = tableEl.closest('.tableWrapper')?.getBoundingClientRect() ?? rect
        const visibleTop = Math.max(rect.top, wrapper.top)
        const visibleBottom = Math.min(rect.bottom, wrapper.bottom)
        const safeTop = (editorWrapRef.current?.getBoundingClientRect().top ?? 56) + 8
        if (visibleBottom < safeTop || visibleTop > window.innerHeight - 20) return null
        const toolbarH = tableToolbarElRef.current?.offsetHeight || 36
        const toolbarW = tableToolbarElRef.current?.offsetWidth || TABLE_TOOLBAR_MAX_WIDTH
        const topY = Math.max(safeTop, visibleTop - toolbarH - 8)
        const visibleLeft = Math.max(rect.left, wrapper.left, 0)
        const visibleRight = Math.min(rect.right, wrapper.right, window.innerWidth)
        if (visibleRight <= visibleLeft) return null
        const margin = Math.min(toolbarW / 2 + 12, window.innerWidth / 2)
        const centerX = Math.max(margin, Math.min(window.innerWidth - margin, (visibleLeft + visibleRight) / 2))
        return { x: centerX, y: topY }
      } catch {
        return null
      }
    }, [editor])

    // Sync active format state, selection bubble, slash menu, and floating table toolbar
    // Coalesced via rAF & equality-checked so typing/moving cursor never triggers needless React renders!
    const updateUiOverlays = useCallback(() => {
      const view = getMountedEditorView(editor)
      if (!editor || !view || view.composing) return

      const { state } = editor
      const { from, to, empty, $from } = state.selection
      const focused = view.hasFocus()
      const dragging = isPointerDraggingRef.current
      const hasRangeSelection =
        focused && !dragging && state.selection instanceof TextSelection && !empty && editor.isEditable
      const hasCellSelection =
        focused && !dragging && isTableCellSelection(state.selection) && editor.isEditable

      // While mouse button is held down during drag selection, NEVER pop up bubbles or churn React state!
      if (dragging) {
        if (bubblePosRef.current !== null) setBubblePos(null)
        if (slashMenuRef.current !== null) setSlashMenu(null)
        if (wikiMenuRef.current !== null) setWikiMenu(null)
        return
      }

      // Single-pass O(depth + marks) active format check (replaces 13x editor.isActive() calls per typed frame)
      if (showFormatBarRef.current || hasRangeSelection || hasCellSelection || activeTableElRef.current !== null) {
        const fmt = computeActiveFormatFast(state)
        if (!sameActiveFormat(lastFormatRef.current, fmt)) {
          lastFormatRef.current = fmt
          setActiveFormat(fmt)
          onFormatChangeRef.current?.(fmt)
        }
      }

      if (!focused) {
        // Keep Bubble/TableToolbar mounted while an embedded native color picker dialog is open.
        if (document.querySelector('[data-mv-color-popover="open"]')) {
          return
        }
        activeTableElRef.current = null
        if (bubblePosRef.current !== null) setBubblePos(null)
        if (slashMenuRef.current !== null) setSlashMenu(null)
        if (wikiMenuRef.current !== null) setWikiMenu(null)
        if (tableToolbarPosRef.current !== null) setTableToolbarPos(null)
        return
      }

      // Table floating toolbar: check if caret is inside a table in O(depth) BEFORE calling getBoundingClientRect()
      let insideTable = false
      for (let d = $from.depth; d > 0; d--) {
        if ($from.node(d).type.name === 'table') {
          insideTable = true
          break
        }
      }
      if (!insideTable || !editor.isEditable) {
        activeTableElRef.current = null
        if (tableToolbarPosRef.current !== null) setTableToolbarPos(null)
        if (tableAlignRef.current !== null) setTableAlign(null)
        if (tableSummaryRef.current !== null) setTableSummary(null)
      } else {
        const domAt = view.domAtPos(from)
        const el = domAt.node.nodeType === 1 ? (domAt.node as HTMLElement) : domAt.node.parentElement
        const curTableEl = el?.closest('table') ?? null
        // Skip expensive getBoundingClientRect() on every character typed inside the exact same table!
        if (curTableEl !== activeTableElRef.current || tableToolbarPosRef.current === null) {
          activeTableElRef.current = curTableEl
          const nextTablePos = computeTableToolbarPos()
          if (!samePoint(tableToolbarPosRef.current, nextTablePos)) {
            setTableToolbarPos(nextTablePos)
          }
        }
        const nextAlign = getActiveTableColumnAlignment(editor)
        if (tableAlignRef.current !== nextAlign) {
          setTableAlign(nextAlign)
        }
        const nextSummary = hasCellSelection ? computeSelectedTableCellsSummary(state) : null
        const prevSummary = tableSummaryRef.current
        if (
          (prevSummary === null) !== (nextSummary === null) ||
          (prevSummary &&
            nextSummary &&
            (prevSummary.cellCount !== nextSummary.cellCount ||
              prevSummary.numericCount !== nextSummary.numericCount ||
              prevSummary.sum !== nextSummary.sum))
        ) {
          setTableSummary(nextSummary)
        }
      }

      const inCodeBlock = $from.parent.type.name === 'codeBlock'
      if (hasRangeSelection && !inCodeBlock && canEditRef.current && editor.isEditable) {
        if (slashMenuRef.current !== null) setSlashMenu(null)
        if (wikiMenuRef.current !== null) setWikiMenu(null)
        try {
          const startCoords = view.coordsAtPos(from)
          const endCoords = view.coordsAtPos(to)
          const centerX = (startCoords.left + endCoords.right) / 2
          const clampedX = Math.max(170, Math.min(window.innerWidth - 170, centerX))
          const safeTop = (editorWrapRef.current?.getBoundingClientRect().top ?? 76) + 8
          const topY = startCoords.top - 48 >= safeTop ? startCoords.top - 44 : endCoords.bottom + 8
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

      // Typewriter scrolling: keep the active caret near 42% viewport height ONLY on keyboard edits
      // without stacking overlapping smooth-scroll animations that rubber-band during fast typing.
      const shouldCenterCaret = shouldTypewriterScrollRef.current
      shouldTypewriterScrollRef.current = false
      if (
        shouldCenterCaret &&
        typewriterModeRef.current &&
        empty &&
        editor.isEditable &&
        !isPointerDraggingRef.current
      ) {
        const wrap = editorWrapRef.current
        if (wrap) {
          try {
            const coords = view.coordsAtPos(from)
            const wrapRect = wrap.getBoundingClientRect()
            const desiredY = wrapRect.top + wrapRect.height * 0.42
            const delta = coords.top - desiredY
            if (Math.abs(delta) > 26) {
              wrap.scrollTop = Math.max(0, Math.round(wrap.scrollTop + delta))
            }
          } catch {
            // ignore coords errors on unmounted/hidden nodes
          }
        }
      }

      if (empty && editor.isEditable && !inCodeBlock && $from.parent.isTextblock) {
        const sliceStart = Math.max(0, $from.parentOffset - 68)
        const textBefore = $from.parent.textBetween(sliceStart, $from.parentOffset, undefined, '\ufffc')

        // 1. Floating `[[` WikiLink autocomplete detector (supports `[[Note#Section` too!)
        const wikiMatch = textBefore.includes('[[') ? /\[\[([^\[\]\n]{0,64})$/.exec(textBefore) : null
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
                anchorTop: coords.top,
                anchorBottom: coords.bottom,
                activeIdx: prev && prev.from === wikiFrom && prev.query === nextQuery ? prev.activeIdx : 0
              })
            }
            return
          } catch {
            // ignore coords error
          }
        }
        if (wikiMenuRef.current !== null) setWikiMenu(null)

        // 2. Floating `/` Slash command detector (fast char check before regex)
        const match = textBefore.includes('/') ? /(?:^|\s)(\/[^\s/]{0,20})$/.exec(textBefore) : null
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
                anchorTop: coords.top,
                anchorBottom: coords.bottom,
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

    useLayoutEffect(() => {
      if (!tableToolbarPos) return
      const next = computeTableToolbarPos()
      if (next && (Math.abs(next.x - tableToolbarPos.x) > 1 || Math.abs(next.y - tableToolbarPos.y) > 1)) {
        setTableToolbarPos(next)
      }
    }, [Boolean(tableToolbarPos), Boolean(tableSummary), computeTableToolbarPos])

    // Sync spellcheck, large-doc containment & pending scroll/focus synchronously BEFORE paint
    useLayoutEffect(() => {
      const view = getMountedEditorView(editor)
      if (!view) return
      largeDocAttrRef.current = null
      syncLargeDocDomAttrs(view, spellcheck)
      if (pendingScrollRatioRef.current !== null) {
        const ratio = pendingScrollRatioRef.current
        pendingScrollRatioRef.current = null
        const el = editorWrapRef.current
        if (el) {
          const max = el.scrollHeight - el.clientHeight
          if (max > 0) el.scrollTop = Math.round(max * ratio)
        }
      }
      if (pendingFocusRef.current) {
        pendingFocusRef.current = false
        focusViewWithoutScroll(view)
      }
    }, [editor, spellcheck, syncLargeDocDomAttrs])

    useEffect(() => {
      if (showFormatBar) updateUiOverlays()
    }, [showFormatBar, updateUiOverlays])

    // Sync paragraphFocus flag into ActiveBlockFocusExtension (zero decorations when off!)
    useEffect(() => {
      const view = getMountedEditorView(editor)
      if (!editor || !view) return
      view.dispatch(
        editor.state.tr.setMeta(activeBlockFocusPluginKey, { enabled: paragraphFocus })
      )
    }, [editor, paragraphFocus])

    // Reveal SelectionBubble cleanly ONLY after mouse drag finishes (never mid-drag!)
    useEffect(() => {
      const onPointerEnd = () => {
        if (!isPointerDraggingRef.current) return
        isPointerDraggingRef.current = false
        requestAnimationFrame(() => {
          const ed = editorRef.current
          if (
            formatBrushModeRef.current !== 'off' &&
            formatBrushPayloadRef.current &&
            ed &&
            !ed.isDestroyed &&
            ed.isEditable
          ) {
            if (applyFormatBrush(ed, formatBrushPayloadRef.current)) {
              if (formatBrushModeRef.current === 'once') {
                updateFormatBrushMode('off')
              }
              if (bubblePosRef.current !== null) setBubblePos(null)
              return
            }
          }
          updateUiOverlays()
        })
      }
      window.addEventListener('mouseup', onPointerEnd, true)
      window.addEventListener('blur', onPointerEnd)
      return () => {
        window.removeEventListener('mouseup', onPointerEnd, true)
        window.removeEventListener('blur', onPointerEnd)
      }
    }, [updateFormatBrushMode, updateUiOverlays])

    useEffect(() => {
      if (formatBrushMode === 'off') return
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return
        if (e.key !== 'Escape') return
        if (
          document.activeElement?.closest('[data-hotkey-recording="true"]') ||
          document.querySelector('[data-hotkey-recording="true"]') ||
          isConfirmDialogOpen() ||
          hasOpenPortalMenu() ||
          isPageGuideTourOpen() ||
          document.querySelector(
            '[aria-modal="true"]:not([inert]), [role="dialog"], [role="alertdialog"], [data-portal-menu="true"]'
          )
        ) {
          return
        }
        e.preventDefault()
        e.stopPropagation()
        updateFormatBrushMode('off')
      }
      window.addEventListener('keydown', onKeyDown, true)
      return () => window.removeEventListener('keydown', onKeyDown, true)
    }, [formatBrushMode, updateFormatBrushMode])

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
        if (transaction.getMeta(findHighlightPluginKey)) {
          const st = findHighlightPluginKey.getState(editor.state)
          const total = st?.matches.length ?? 0
          const current = total > 0 ? (st?.activeIndex ?? 0) + 1 : 0
          const truncated = Boolean(st?.truncated)
          const active = total > 0 && st ? st.matches[st.activeIndex] : undefined
          const codeLine = active ? getActiveFindMatchCodeLine(editor.state.doc, active.from) : undefined
          setFindMatchInfo((prev) =>
            prev.current === current &&
            prev.total === total &&
            Boolean(prev.truncated) === truncated &&
            prev.codeLine === codeLine
              ? prev
              : { current, total, truncated, codeLine }
          )
        }
        if (!transaction.docChanged && !transaction.selectionSet && !transaction.storedMarksSet) {
          return
        }
        if (transaction.docChanged && editor.isFocused && !isPointerDraggingRef.current) {
          shouldTypewriterScrollRef.current = true
        }
        scheduleUpdate()
      }
      editor.on('transaction', onTransaction)
      editor.on('focus', scheduleUpdate)
      editor.on('blur', scheduleUpdate)
      return () => {
        if (rafId !== null) {
          cancelAnimationFrame(rafId)
        }
        editor.off('transaction', onTransaction)
        editor.off('focus', scheduleUpdate)
        editor.off('blur', scheduleUpdate)
      }
    }, [editor, updateUiOverlays])

    const noteSwitchRevealCleanupRef = useRef<(() => void) | null>(null)

    useEffect(() => () => {
      noteSwitchRevealCleanupRef.current?.()
      noteSwitchRevealCleanupRef.current = null
    }, [])

    // Sync note switch or external content changes BEFORE paint (zero stale-body frame, single ProseMirror update!)
    useLayoutEffect(() => {
      if (!editor || editor.isDestroyed) {
        return
      }

      const noteChanged = loadedNoteIdRef.current !== note.id
      if (noteChanged) {
        shouldTypewriterScrollRef.current = false
      }
      // Detect external reverts (e.g. Version History restore / conflict resolution / remote pull)
      // where revision changed AND contentMd differs from our last emitted markdown — even if
      // the restored content matches an older fingerprint in recentEmittedMdRef!
      const externalRevisionChanged =
        !noteChanged &&
        note.revision !== lastKnownRevisionRef.current &&
        note.contentMd !== lastEmittedMdRef.current
      const isRecentLocalEcho =
        !noteChanged &&
        !externalRevisionChanged &&
        (note.contentMd === lastEmittedMdRef.current ||
          hasPendingSerializeRef.current ||
          recentEmittedMdRef.current.has(fingerprintMarkdown(note.contentMd)))
      const externalMdChanged = !noteChanged && !isRecentLocalEcho
      if (!hasPendingSerializeRef.current || externalRevisionChanged) {
        lastKnownRevisionRef.current = note.revision
      }
      if (noteChanged || externalMdChanged) {
        if (serializeTimerRef.current) {
          clearTimeout(serializeTimerRef.current)
          serializeTimerRef.current = null
        }
        hasPendingSerializeRef.current = false
        syncingExternalRef.current = true
        try {
          if (noteChanged && loadedNoteIdRef.current) {
            richEditorViewStateCache.set(loadedNoteIdRef.current, {
              scrollTop: editorWrapRef.current?.scrollTop ?? 0,
              anchor: editor.state.selection.anchor,
              head: editor.state.selection.head
            })
          }
          loadedNoteIdRef.current = note.id
          recentEmittedMdRef.current = new Set([fingerprintMarkdown(note.contentMd)])
          lastEmittedMdRef.current = note.contentMd

          const view = getMountedEditorView(editor)
          if (noteChanged && view) {
            // Single-pass parse + fresh EditorState (wipes previous note's undo history & runs code highlight ONCE)
            const tempEl = document.createElement('div')
            tempEl.innerHTML = markdownToTiptapHtml(note.contentMd)
            const nextDoc = PmDOMParser.fromSchema(editor.schema).parse(tempEl)
            const remembered = richEditorViewStateCache.get(note.id)
            const limit = nextDoc.content.size
            const nextSelection = remembered
              ? TextSelection.between(
                  nextDoc.resolve(Math.min(remembered.anchor, limit)),
                  nextDoc.resolve(Math.min(remembered.head, limit))
                )
              : undefined
            const freshState = EditorState.create({
              doc: nextDoc,
              selection: nextSelection,
              plugins: editor.state.plugins
            })
            view.updateState(freshState)
            if (paragraphFocusRef.current) {
              view.dispatch(
                editor.state.tr.setMeta(activeBlockFocusPluginKey, { enabled: true })
              )
            }
            if (editorWrapRef.current) {
              editorWrapRef.current.scrollTop = remembered?.scrollTop ?? 0
            }
            // Hold the switched canvas for 1 frame while React NodeViews (Mermaid/Code cards) commit
            // their real/cached heights, re-lock remembered scrollTop, then fade in cleanly (0 jump).
            noteSwitchRevealCleanupRef.current?.()
            noteSwitchRevealCleanupRef.current = null
            const canvasEl = canvasRef.current
            const wrapEl = editorWrapRef.current
            const targetScrollTop = remembered?.scrollTop ?? 0
            if (canvasEl && wrapEl) {
              let revealed = false
              let userScrolled = false
              let raf1Id: number | null = null
              let raf2Id: number | null = null
              let fallbackTimer: ReturnType<typeof setTimeout> | null = null
              let clearTransitionTimer: ReturnType<typeof setTimeout> | null = null
              const onUserInteract = () => {
                userScrolled = true
              }
              const reducedMotion =
                typeof window !== 'undefined' &&
                window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

              canvasEl.style.transition = 'none'
              canvasEl.style.opacity = '0'
              wrapEl.addEventListener('wheel', onUserInteract, { passive: true, once: true })
              wrapEl.addEventListener('pointerdown', onUserInteract, { passive: true, once: true })

              const recalibrateScroll = () => {
                if (!userScrolled && Math.abs(wrapEl.scrollTop - targetScrollTop) > 1) {
                  wrapEl.scrollTop = targetScrollTop
                }
              }

              const finishReveal = () => {
                if (revealed) return
                revealed = true
                if (raf1Id !== null) {
                  cancelAnimationFrame(raf1Id)
                  raf1Id = null
                }
                if (raf2Id !== null) {
                  cancelAnimationFrame(raf2Id)
                  raf2Id = null
                }
                if (fallbackTimer !== null) {
                  clearTimeout(fallbackTimer)
                  fallbackTimer = null
                }
                wrapEl.removeEventListener('wheel', onUserInteract)
                wrapEl.removeEventListener('pointerdown', onUserInteract)
                recalibrateScroll()
                if (reducedMotion) {
                  canvasEl.style.transition = ''
                  canvasEl.style.opacity = ''
                } else {
                  canvasEl.style.transition = 'opacity 110ms var(--mv-ease-out)'
                  canvasEl.style.opacity = '1'
                  clearTransitionTimer = setTimeout(() => {
                    clearTransitionTimer = null
                    canvasEl.style.transition = ''
                    canvasEl.style.opacity = ''
                  }, 140)
                }
              }

              raf1Id = requestAnimationFrame(() => {
                raf1Id = null
                recalibrateScroll()
                raf2Id = requestAnimationFrame(finishReveal)
              })
              fallbackTimer = setTimeout(finishReveal, 90)

              noteSwitchRevealCleanupRef.current = () => {
                revealed = true
                if (raf1Id !== null) cancelAnimationFrame(raf1Id)
                if (raf2Id !== null) cancelAnimationFrame(raf2Id)
                if (fallbackTimer !== null) clearTimeout(fallbackTimer)
                if (clearTransitionTimer !== null) clearTimeout(clearTransitionTimer)
                wrapEl.removeEventListener('wheel', onUserInteract)
                wrapEl.removeEventListener('pointerdown', onUserInteract)
                canvasEl.style.transition = ''
                canvasEl.style.opacity = ''
              }
            }
          } else {
            editor.commands.setContent(markdownToTiptapHtml(note.contentMd), { emitUpdate: false })
          }
          if (editor.isEditable !== canEdit) {
            editor.setEditable(canEdit, false)
          }
          largeDocAttrRef.current = null
          syncLargeDocDomAttrs(getMountedEditorView(editor), spellcheckPrefRef.current)
        } finally {
          syncingExternalRef.current = false
        }
        if (slashMenuRef.current !== null) setSlashMenu(null)
        if (wikiMenuRef.current !== null) setWikiMenu(null)
        if (bubblePosRef.current !== null) setBubblePos(null)
        if (linkPopoverRef.current !== null) setLinkPopover(null)
        if (tableToolbarPosRef.current !== null) setTableToolbarPos(null)
        if (tablePasteBannerRef.current !== null) setTablePasteBanner(null)
        if (noteChanged) {
          if (findDebounceTimerRef.current) {
            clearTimeout(findDebounceTimerRef.current)
            findDebounceTimerRef.current = null
          }
          cancelActiveLargePaste(false)
          setFindOpen((prev) => (prev ? false : prev))
          setReplaceOpen((prev) => (prev ? false : prev))
          setFindQuery((prev) => (prev === '' ? prev : ''))
          setReplaceQuery((prev) => (prev === '' ? prev : ''))
          setFindMatchInfo((prev) =>
            prev.current === 0 && prev.total === 0 && !prev.truncated && prev.codeLine === undefined
              ? prev
              : EMPTY_FIND_MATCH_INFO
          )
          setWikiPromptOpen((prev) => (prev ? false : prev))
          if (formatBrushModeRef.current !== 'off') updateFormatBrushMode('off')
          lastActiveHeadingIdxRef.current = -1
        }
        if (trackActiveHeadingRef.current && onHeadingsChangeRef.current) {
          const { headings } = collectLiveDocHeadings(editor.state.doc)
          lastEmittedHeadingsRef.current = { noteId: note.id, items: headings }
          onHeadingsChangeRef.current(note.id, headings)
        }
      } else if (editor.isEditable !== canEdit) {
        syncingExternalRef.current = true
        try {
          editor.setEditable(canEdit, false)
        } finally {
          syncingExternalRef.current = false
        }
        if (!canEdit) {
          if (slashMenuRef.current !== null) setSlashMenu(null)
          if (wikiMenuRef.current !== null) setWikiMenu(null)
          if (bubblePosRef.current !== null) setBubblePos(null)
          if (tableToolbarPosRef.current !== null) setTableToolbarPos(null)
          if (tablePasteBannerRef.current !== null) setTablePasteBanner(null)
          setReplaceOpen((prev) => (prev ? false : prev))
          if (formatBrushModeRef.current !== 'off') updateFormatBrushMode('off')
        }
      }
    }, [editor, note.id, note.contentMd, note.revision, canEdit, updateFormatBrushMode])

    const resolveHeadingDomElements = useCallback((providedPositions?: number[]): HTMLElement[] => {
      const ed = editorRef.current
      const view = getMountedEditorView(ed)
      if (!ed || !view) return []
      const positions = providedPositions ?? collectLiveDocHeadings(ed.state.doc).positions
      const els: HTMLElement[] = []
      for (const pos of positions) {
        const dom = view.nodeDOM(pos)
        if (dom instanceof HTMLElement) {
          els.push(dom)
        }
      }
      if (els.length === positions.length && els.length > 0) return els
      return Array.from(
        editorWrapRef.current?.querySelectorAll<HTMLElement>(
          '.mv-rich-prosemirror h1, .mv-rich-prosemirror h2, .mv-rich-prosemirror h3, .mv-rich-prosemirror h4, .mv-rich-prosemirror h5, .mv-rich-prosemirror h6'
        ) || []
      ).filter((el) => !el.closest('[data-type="mv-toc"]') && Boolean(el.textContent?.trim()))
    }, [])

    const rebuildHeadingOffsetCache = useCallback((positions?: number[]) => {
      const wrapEl = editorWrapRef.current
      if (!wrapEl) {
        cachedHeadingOffsetsRef.current = []
        return
      }
      const allHeadings = resolveHeadingDomElements(positions)
      if (allHeadings.length === 0) {
        cachedHeadingOffsetsRef.current = []
        return
      }
      const wrapRectTop = wrapEl.getBoundingClientRect().top
      const scrollTop = wrapEl.scrollTop
      const offsets: number[] = new Array(allHeadings.length)
      for (let i = 0; i < allHeadings.length; i++) {
        const el = allHeadings[i]
        offsets[i] = el.classList.contains('mv-folded-block')
          ? i > 0
            ? offsets[i - 1]
            : 0
          : el.getBoundingClientRect().top - wrapRectTop + scrollTop
      }
      cachedHeadingOffsetsRef.current = offsets
    }, [resolveHeadingDomElements])
    rebuildHeadingOffsetCacheRef.current = rebuildHeadingOffsetCache

    const updateActiveHeadingFromScroll = useCallback((forceActiveSync = false) => {
      const wrapEl = editorWrapRef.current
      if (!wrapEl || !trackActiveHeadingRef.current || !onActiveHeadingChangeRef.current) return
      if (!forceActiveSync && performance.now() < scrollSpyLockUntilRef.current) return

      const offsets = cachedHeadingOffsetsRef.current
      if (offsets.length === 0) {
        if (forceActiveSync || lastActiveHeadingIdxRef.current !== -1) {
          lastActiveHeadingIdxRef.current = -1
          onActiveHeadingChangeRef.current(-1)
        }
        return
      }
      const scrollTop = wrapEl.scrollTop
      const atBottom = scrollTop + wrapEl.clientHeight >= wrapEl.scrollHeight - 4
      let activeIdx = 0
      if (atBottom && scrollTop > 0) {
        activeIdx = offsets.length - 1
      } else {
        // O(log H) binary search over cached heading offsets — ZERO doc walk & ZERO getBoundingClientRect per scroll frame!
        const threshold = scrollTop + 84
        let lo = 0
        let hi = offsets.length - 1
        while (lo <= hi) {
          const mid = (lo + hi) >>> 1
          if (offsets[mid] <= threshold) {
            activeIdx = mid
            lo = mid + 1
          } else {
            hi = mid - 1
          }
        }
      }
      if (forceActiveSync || lastActiveHeadingIdxRef.current !== activeIdx) {
        lastActiveHeadingIdxRef.current = activeIdx
        onActiveHeadingChangeRef.current(activeIdx)
      }
    }, [])

    const syncLiveOutlineAndActiveHeading = useCallback(
      (forceActiveSync = false) => {
        const ed = editorRef.current
        const wrapEl = editorWrapRef.current
        if (!ed || ed.isDestroyed || !wrapEl) return
        let positions: number[] | undefined
        if (trackActiveHeadingRef.current && onHeadingsChangeRef.current) {
          const outline = collectLiveDocHeadings(ed.state.doc)
          const { headings } = outline
          positions = outline.positions
          const noteId = loadedNoteIdRef.current
          const prev = lastEmittedHeadingsRef.current
          if (prev.noteId !== noteId || !sameTocHeadings(prev.items, headings)) {
            lastEmittedHeadingsRef.current = { noteId, items: headings }
            onHeadingsChangeRef.current(noteId, headings)
          }
        }
        rebuildHeadingOffsetCache(positions)
        updateActiveHeadingFromScroll(forceActiveSync)
      },
      [rebuildHeadingOffsetCache, updateActiveHeadingFromScroll]
    )

    // Immediately sync live headings & active section when Outline opens, note switches, or viewport resizes
    useEffect(() => {
      if (!trackActiveHeading || !editor || editor.isDestroyed) {
        if (outlineUpdateTimerRef.current) {
          clearTimeout(outlineUpdateTimerRef.current)
          outlineUpdateTimerRef.current = null
        }
        cachedHeadingOffsetsRef.current = []
        return
      }
      const wrapEl = editorWrapRef.current
      const raf = requestAnimationFrame(() => {
        syncLiveOutlineAndActiveHeading(true)
      })
      let layoutTimer: number | null = null
      const scheduleHeadingCacheRebuild = () => {
        if (layoutTimer !== null) window.clearTimeout(layoutTimer)
        // A pending edit refresh already updates offsets; coalesce rapid layout changes.
        if (outlineUpdateTimerRef.current) {
          layoutTimer = null
          return
        }
        const docSize = editor.state.doc.content.size
        const isLarge = docSize > 30_000
        const delayMs = isLarge ? 750 : 80
        layoutTimer = window.setTimeout(() => {
          layoutTimer = null
          if (isLarge && performance.now() - lastDocEditAtRef.current < 600) {
            scheduleHeadingCacheRebuild()
            return
          }
          rebuildHeadingOffsetCache()
          updateActiveHeadingFromScroll(false)
        }, delayMs)
      }
      const ro = wrapEl ? new ResizeObserver(scheduleHeadingCacheRebuild) : null
      if (wrapEl && ro) {
        ro.observe(wrapEl)
        const content = getMountedEditorView(editor)?.dom
        if (content) ro.observe(content)
      }
      return () => {
        cancelAnimationFrame(raf)
        if (layoutTimer !== null) window.clearTimeout(layoutTimer)
        ro?.disconnect()
      }
    }, [trackActiveHeading, editor, note.id, syncLiveOutlineAndActiveHeading, rebuildHeadingOffsetCache, updateActiveHeadingFromScroll])

    // Zero-overhead scroll handler: hides floating table toolbar during scroll (zero 120fps React re-renders!)
    // and uses O(log H) cached offset binary search for outline scroll-spy!
    useEffect(() => {
      const wrap = editorWrapRef.current
      if (!wrap) return
      let headingRaf: number | null = null
      let tableRestoreTimer: number | null = null
      const unlockScrollSpy = () => {
        scrollSpyLockUntilRef.current = 0
      }
      const onScroll = () => {
        if (bubblePosRef.current !== null) setBubblePos(null)
        if (slashMenuRef.current !== null) setSlashMenu(null)
        if (wikiMenuRef.current !== null) setWikiMenu(null)
        if (linkPopoverRef.current !== null) setLinkPopover(null)
        if (tableToolbarPosRef.current !== null || activeTableElRef.current !== null) {
          if (tableToolbarElRef.current) {
            tableToolbarElRef.current.style.opacity = '0'
            tableToolbarElRef.current.style.pointerEvents = 'none'
          }
          if (tableRestoreTimer !== null) window.clearTimeout(tableRestoreTimer)
          tableRestoreTimer = window.setTimeout(() => {
            tableRestoreTimer = null
            const nextPos = computeTableToolbarPos()
            if (!samePoint(tableToolbarPosRef.current, nextPos)) {
              setTableToolbarPos(nextPos)
            }
            if (tableToolbarElRef.current && nextPos) {
              tableToolbarElRef.current.style.opacity = '1'
              tableToolbarElRef.current.style.pointerEvents = 'auto'
            }
          }, 120)
        }
        if (trackActiveHeadingRef.current && onActiveHeadingChangeRef.current && headingRaf === null) {
          headingRaf = requestAnimationFrame(() => {
            headingRaf = null
            updateActiveHeadingFromScroll(false)
          })
        }
      }
      const ro = new ResizeObserver(() => {
        if (activeTableElRef.current === null && tableToolbarPosRef.current === null) return
        const nextPos = computeTableToolbarPos()
        if (!samePoint(tableToolbarPosRef.current, nextPos)) {
          setTableToolbarPos(nextPos)
        }
      })
      ro.observe(wrap)
      wrap.addEventListener('scroll', onScroll, { passive: true })
      wrap.addEventListener('wheel', unlockScrollSpy, { passive: true })
      wrap.addEventListener('touchstart', unlockScrollSpy, { passive: true })
      wrap.addEventListener('pointerdown', unlockScrollSpy, { passive: true })
      return () => {
        ro.disconnect()
        if (tableRestoreTimer !== null) window.clearTimeout(tableRestoreTimer)
        if (headingRaf !== null) cancelAnimationFrame(headingRaf)
        if (outlineUpdateTimerRef.current) {
          clearTimeout(outlineUpdateTimerRef.current)
          outlineUpdateTimerRef.current = null
        }
        wrap.removeEventListener('scroll', onScroll)
        wrap.removeEventListener('wheel', unlockScrollSpy)
        wrap.removeEventListener('touchstart', unlockScrollSpy)
        wrap.removeEventListener('pointerdown', unlockScrollSpy)
      }
    }, [computeTableToolbarPos, updateActiveHeadingFromScroll])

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
            e.stopPropagation()
            setLinkPopover(null)
            focusEditorWithoutScroll(editor)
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

    // Window Cmd+F / Replace + scoped editor shortcuts (ignoring inputs/textareas inside NodeViews/FindBar!)
    useEffect(() => {
      if (!editor) return
      const onWindowKeyDown = (e: KeyboardEvent) => {
        // Check modifiers & key FIRST to avoid forced getClientRects() layout reflow + DOM query on EVERY keystroke!
        const mod = e.metaKey || e.ctrlKey
        if (!mod) return
        const key = e.key.toLowerCase()
        const isKeyF = key === 'f' || e.code === 'KeyF'
        const isKeyH = key === 'h' || e.code === 'KeyH'
        if (!isKeyF && !isKeyH) return
        if (
          document.activeElement?.closest('[data-hotkey-recording="true"]') ||
          !editorWrapRef.current?.getClientRects().length ||
          document.querySelector('[role="dialog"][aria-modal="true"]:not([inert])')
        )
          return
        if (mod && !e.shiftKey && !e.altKey && isKeyF) {
          e.preventDefault()
          openFindBar(false)
        } else if (
          (mod && e.altKey && !e.shiftKey && isKeyF) ||
          (e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && isKeyH)
        ) {
          e.preventDefault()
          openFindBar(true)
        }
      }
      const onWrapKeyDown = (e: KeyboardEvent) => {
        const mod = e.metaKey || e.ctrlKey
        if (!mod || editor.isDestroyed || !editor.isEditable || !getMountedEditorView(editor)) return
        if (document.activeElement?.closest('[data-hotkey-recording="true"]')) return
        const target = e.target as HTMLElement | null
        if (target?.closest('input, textarea, select')) return
        const key = e.key.toLowerCase()
        if (e.shiftKey && (key === 'c' || e.code === 'KeyC')) {
          e.preventDefault()
          editor.chain().focus().setCodeBlock().run()
        } else if (e.shiftKey && (key === 'h' || e.code === 'KeyH')) {
          e.preventDefault()
          editor.chain().focus().toggleHighlight().run()
        } else if (e.shiftKey && (key === 'k' || e.code === 'KeyK')) {
          e.preventDefault()
          openLinkEditorRef.current()
        } else if (e.shiftKey && (key === 'x' || e.code === 'KeyX')) {
          e.preventDefault()
          editor.chain().focus().toggleStrike().run()
        } else if (!e.shiftKey && (key === 'l' || e.code === 'KeyL')) {
          e.preventDefault()
          applyScopedBlockFormat(editor, 'taskList')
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

    // ProseMirror Scoped Find & Replace controller (zero focus theft, inner-first isolated scrolling, atomic undoable replacement)
    const dispatchFind = useCallback(
      (
        query: string,
        activeIndex: number,
        scrollToMatch = true,
        caseSensitive = findCaseRef.current,
        wholeWord = findWholeWordRef.current,
        nearestFromPos?: number,
        useRegex = findUseRegexRef.current
      ) => {
        const view = getMountedEditorView(editor)
        if (!editor || !view) return
        const tr = editor.state.tr.setMeta(findHighlightPluginKey, {
          query,
          activeIndex,
          caseSensitive,
          wholeWord,
          useRegex,
          nearestFromPos
        })
        view.dispatch(tr)
        const state = findHighlightPluginKey.getState(editor.state)
        const total = state?.matches.length ?? 0
        const current = total > 0 ? (state?.activeIndex ?? 0) + 1 : 0
        const active = total > 0 && state ? state.matches[state.activeIndex] : undefined
        const codeLine = active ? getActiveFindMatchCodeLine(editor.state.doc, active.from) : undefined
        setFindMatchInfo({
          current,
          total,
          truncated: Boolean(state?.truncated),
          codeLine,
          regexError: state?.regexError ?? null
        })

        if (scrollToMatch && active) {
          try {
            unfoldHeadingEnclosingPos(view, active.from)
            const wrap = editorWrapRef.current
            if (wrap) {
              const matchEl = wrap.querySelector<HTMLElement>('.mv-find-match-active')
              const fallbackCoords = matchEl ? null : view.coordsAtPos(active.from)
              scrollFindMatchIntoView({
                outer: wrap,
                matchEl,
                fallbackCoords,
                findBarEl: findBarRef.current,
                reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches
              })
            }
          } catch {
            // ignore
          }
        }
      },
      [editor]
    )
    dispatchFindRef.current = dispatchFind

    const flushPendingFindIfNeeded = useCallback(() => {
      if (findDebounceTimerRef.current) {
        clearTimeout(findDebounceTimerRef.current)
        findDebounceTimerRef.current = null
        dispatchFind(
          findQueryRef.current,
          0,
          false,
          findCaseRef.current,
          findWholeWordRef.current,
          resolveNearestFindPos()
        )
      }
    }, [dispatchFind, resolveNearestFindPos])

    const handleReplaceCurrent = useCallback(() => {
      const view = getMountedEditorView(editor)
      if (!editor || !view || !editor.isEditable) return
      flushPendingFindIfNeeded()
      const state = findHighlightPluginKey.getState(editor.state)
      if (!state || state.regexError || state.matches.length === 0) return
      const active = state.matches[state.activeIndex]
      if (!active) return
      const nextIdx = state.activeIndex
      const matchedText = editor.state.doc.textBetween(active.from, active.to, '\n', ' ')
      const replacement = resolveFindReplacement(
        matchedText,
        replaceQuery,
        findUseRegexRef.current,
        findCaseRef.current,
        findQueryRef.current
      )
      const tr = editor.state.tr
        .insertText(replacement, active.from, active.to)
        .setMeta('preventAutolink', true)
      view.dispatch(tr)
      dispatchFind(findQueryRef.current, nextIdx, true, findCaseRef.current, findWholeWordRef.current)
    }, [editor, replaceQuery, dispatchFind, flushPendingFindIfNeeded])

    const handleReplaceAll = useCallback(() => {
      const view = getMountedEditorView(editor)
      if (!editor || !view || !editor.isEditable) return
      flushPendingFindIfNeeded()
      const state = findHighlightPluginKey.getState(editor.state)
      if (!state || state.regexError || state.matches.length === 0) return
      const count = state.matches.length
      const tr = editor.state.tr.setMeta('preventAutolink', true)
      const useRegex = findUseRegexRef.current
      const replacer = useRegex
        ? createFindReplacer(findQueryRef.current, replaceQuery, true, findCaseRef.current)
        : replaceQuery
      applyBatchedFindReplaceAll(
        tr,
        editor.state.doc,
        editor.state.schema,
        state.matches,
        replacer
      )
      view.dispatch(tr)
      dispatchFind(findQueryRef.current, 0, false, findCaseRef.current, findWholeWordRef.current)
      onToastRef.current(
        `已替换 ${count.toLocaleString('zh-CN')} 处匹配（支持 ${formatShortcut('Mod+Z')} 撤销）`,
        'success'
      )
    }, [editor, replaceQuery, dispatchFind, flushPendingFindIfNeeded])

    const closeFind = useCallback(() => {
      if (findDebounceTimerRef.current) {
        clearTimeout(findDebounceTimerRef.current)
        findDebounceTimerRef.current = null
      }
      setFindOpen(false)
      setReplaceOpen(false)
      setFindQuery('')
      setFindMatchInfo(EMPTY_FIND_MATCH_INFO)
      dispatchFind('', 0, false)
      focusEditorWithoutScroll(editor)
    }, [dispatchFind, editor])

    // Allow Escape / Cmd+G / F3 anywhere in the editor while FindBar is open
    useEffect(() => {
      if (!findOpen) return
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return
        if (
          hasOpenPortalMenu() ||
          slashMenuRef.current ||
          wikiMenuRef.current ||
          linkPopoverRef.current ||
          document.querySelector('[aria-modal="true"]:not([inert])')
        ) {
          return
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          closeFind()
          return
        }
        const mod = e.metaKey || e.ctrlKey
        const isNextPrev =
          e.key === 'F3' || (mod && !e.altKey && (e.key.toLowerCase() === 'g' || e.code === 'KeyG'))
        if (isNextPrev && findQueryRef.current.trim()) {
          e.preventDefault()
          e.stopPropagation()
          if (findDebounceTimerRef.current) {
            clearTimeout(findDebounceTimerRef.current)
            findDebounceTimerRef.current = null
            dispatchFind(
              findQueryRef.current,
              0,
              true,
              findCaseRef.current,
              findWholeWordRef.current,
              resolveNearestFindPos()
            )
            return
          }
          const info = findMatchInfoRef.current
          if (info.total > 0) {
            const delta = e.shiftKey ? -1 : 1
            dispatchFind(findQueryRef.current, info.current - 1 + delta, true)
          }
        }
      }
      window.addEventListener('keydown', onKeyDown, true)
      return () => window.removeEventListener('keydown', onKeyDown, true)
    }, [findOpen, closeFind, dispatchFind, resolveNearestFindPos])

    // Slash commands list
    const slashItems = useMemo<RichSlashItem[]>(() => {
      if (!editor) return []
      const nowStr = () => {
        const d = new Date()
        const pad = (n: number) => String(n).padStart(2, '0')
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
      }
      return [
        { id: 'paragraph', label: '正文', desc: '普通文本段落', keywords: 'paragraph text', icon: <AlignLeft size={16}/>, run: () => { editor.chain().focus().setParagraph().run() } },
        { id: 'wikilink', label: '双链笔记', desc: '关联仓库中的其他笔记', keywords: 'wiki link', icon: <FileSymlink size={16}/>, run: () => {
          ensureWikiCandidates(); setWikiInput(''); setWikiPromptIdx(0); setWikiPromptOpen(true)
        } },
        ...(onOpenSnippetPicker
          ? [
              {
                id: 'snippet',
                label: '插入片段',
                desc: '搜索内置与我的模板并插入光标处',
                keywords: 'snippet template pianduan 片段 模板 常用段落',
                icon: <BookmarkPlus className="w-4 h-4" strokeWidth={1.75} />,
                run: () => {
                  if (!editor || editor.isDestroyed) return
                  onOpenSnippetPickerRef.current?.({
                    noteId: loadedNoteIdRef.current,
                    pos: editor.state.selection.from,
                    docRef: editor.state.doc
                  })
                }
              }
            ]
          : []),
        {
          id: 'toc',
          label: '目录 TOC',
          desc: '生成可跳转、可更新的分级目录',
          keywords: 'toc 目录 插入目录 mulu',
          icon: <List className="w-4 h-4" strokeWidth={1.75} />,
          run: () => {},
          runAtomic: (slashRange) => {
            const res = runRichTocRef.current('insert', slashRange)
            if (res.status === 'inserted') {
              onToastRef.current(`已插入 ${res.count} 项可跳转目录`, 'success')
            } else if (res.status === 'updated') {
              onToastRef.current(`已更新目录（共 ${res.count} 项）`, 'success')
            } else if (res.status === 'no-headings') {
              onToastRef.current('当前文档还没有标题（# / ##），添加标题后再生成目录', 'info')
            }
          }
        },
        {
          id: 'toc-update',
          label: '更新目录',
          desc: '更新光标所在的自动生成目录',
          keywords: 'toc update 更新目录 刷新目录 gengxinmulu',
          icon: <RefreshCw className="w-4 h-4" strokeWidth={1.75} />,
          run: () => {},
          runAtomic: (slashRange) => {
            const res = runRichTocRef.current('update', slashRange)
            if (res.status === 'updated') {
              onToastRef.current(`已更新目录（共 ${res.count} 项）`, 'success')
            } else if (res.status === 'not-in-toc') {
              onToastRef.current('请先将光标放在自动生成的目录内再更新，普通列表保持原样', 'info')
            } else if (res.status === 'no-headings') {
              onToastRef.current('当前文档还没有标题（# / ##），无法更新目录', 'info')
            }
          }
        },
        ...((onAiRecipe ? [
          { id: 'inline', label: 'AI 行内写作', desc: '在光标处唤出自由 AI 指令条' },
          { id: 'continue', label: 'AI 续写', desc: '顺着前文自然续写下一段' },
          { id: 'summary', label: 'AI 总结上文', desc: '提炼一句话总览与核心要点' },
          { id: 'outline', label: 'AI 生成大纲', desc: '梳理层级结构框架' },
          { id: 'translate', label: 'AI 翻译', desc: '中英信达互译' },
          { id: 'table', label: 'AI 转表格', desc: '把零散要点整理为 Markdown 表格' },
          { id: 'tasks', label: 'AI 提取待办', desc: '提取可一键转提醒的待办清单' },
          { id: 'flowchart', label: 'AI 生成流程图', desc: '一句话生成可视化流程图' },
          { id: 'mindmap', label: 'AI 生成思维导图', desc: '提炼层级结构为 Mermaid 导图' },
          { id: 'critique', label: 'AI 深度批判评审', desc: '找出逻辑漏洞与可执行改进建议' },
          { id: 'flashcards', label: 'AI 知识闪卡', desc: '转为 Q&A 记忆闪卡与自测题' },
          { id: 'brainstorm', label: 'AI 头脑风暴', desc: '发散 8–10 个多维度创意方案' },
          { id: 'meeting', label: 'AI 会议纪要', desc: '整理结论、要点与行动项' },
          { id: 'weekly', label: '七日总结', desc: '汇总本周完成、推进中与下周计划' }
        ] : []) as Array<{ id: SlashRecipe; label: string; desc: string }>).map(({ id, label, desc }) => ({
          id: `ai-${id}`, label, desc, keywords: 'ai 智能', icon: <Sparkles size={16}/>, run: () => onAiRecipe?.(id)
        })),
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
          desc: '语法高亮与格式化代码块',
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
                  setAllTableCellsAlignment(editor, 'center')
                  return
                }
              }
            }
            editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
            setAllTableCellsAlignment(editor, 'center')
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
          id: 'decision',
          label: '决策卡',
          desc: '记录结论、依据、负责人与复核日期',
          keywords: 'decision adr jc juece 决策 结论 评审',
          icon: <Scale className="w-4 h-4" strokeWidth={1.75} />,
          run: () => {
            editor
              .chain()
              .focus()
              .insertContent(markdownToTiptapHtml(WRITING_BLOCK_TEMPLATES.decision).trim())
              .run()
          }
        },
        {
          id: 'excerpt',
          label: '摘录卡',
          desc: '保存原文引用、来源出处与个人批注',
          keywords: 'excerpt quote zl zhailu 摘录 书摘 批注 出处',
          icon: <BookMarked className="w-4 h-4" strokeWidth={1.75} />,
          run: () => {
            editor
              .chain()
              .focus()
              .insertContent(markdownToTiptapHtml(WRITING_BLOCK_TEMPLATES.excerpt).trim())
              .run()
          }
        },
        {
          id: 'steps',
          label: '操作步骤',
          desc: '插入带编号的步骤列表，支持图片与代码',
          keywords: 'steps guide bz buzhou 步骤 流程 操作 手册',
          icon: <ListChecks className="w-4 h-4" strokeWidth={1.75} />,
          run: () => {
            editor
              .chain()
              .focus()
              .insertContent(markdownToTiptapHtml(WRITING_BLOCK_TEMPLATES.steps).trim())
              .run()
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
          label: '流程图',
          desc: '可视化拖拽编排步骤与分支（支持 Mermaid）',
          keywords: 'mermaid diagram liucheng flowchart 流程图 图表',
          icon: <GitFork className="w-4 h-4" strokeWidth={1.75} />,
          run: () =>
            editor
              .chain()
              .focus()
              .insertContent({
                type: 'mermaidBlock',
                attrs: { code: DEFAULT_STARTER_FLOWCHART_CODE }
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
    }, [editor, onPickImage, onAiRecipe, onOpenSnippetPicker, ensureWikiCandidates])

    const slashGroups = useMemo(() => slashMenu ? filterSlashGroups(slashItems, slashMenu.query) : [], [slashMenu, slashItems])
    const filteredSlashItems = useMemo(() => slashGroups.flatMap((group) => group.commands), [slashGroups])

    const filteredSlashRef = useRef(filteredSlashItems)
    filteredSlashRef.current = filteredSlashItems

    const executeSlashItem = useCallback(
      (item: RichSlashItem) => {
        const menu = slashMenuRef.current
        if (!editor || editor.isDestroyed || !getMountedEditorView(editor) || !menu) return
        rememberPrefItem('recentSlash', item.id, 3)
        const docSize = editor.state.doc.content.size
        const from = Math.max(0, Math.min(menu.from, docSize))
        const to = Math.max(from, Math.min(menu.to, docSize))
        setSlashMenu(null)
        if (item.runAtomic) {
          item.runAtomic({ from, to })
          return
        }
        editor.chain().focus().deleteRange({ from, to }).run()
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
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setSlashMenu(null) }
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
          e.stopPropagation()
          setSlashMenu(null)
        }
      }
      window.addEventListener('keydown', onKey, true)
      return () => window.removeEventListener('keydown', onKey, true)
    }, [Boolean(slashMenu), executeSlashItem])

    const activeWikiQuery = wikiMenu ? wikiMenu.query : wikiPromptOpen ? wikiInput : ''
    const activeSectionNoteKey = useMemo(() => {
      const hashIdx = activeWikiQuery.indexOf('#')
      if (hashIdx <= 0) return null
      const notePart = activeWikiQuery.slice(0, hashIdx).trim()
      return notePart ? notePart.toLowerCase() : null
    }, [activeWikiQuery])

    useEffect(() => {
      if (!activeSectionNoteKey) {
        setActiveSectionHeadings(null)
        return
      }
      const notePart = activeWikiQuery.slice(0, activeWikiQuery.indexOf('#')).trim()
      const cached = sectionHeadingsCacheRef.current.get(activeSectionNoteKey)
      if (cached && Date.now() - cached.fetchedAt < 10_000) {
        setActiveSectionHeadings({ queryKey: activeSectionNoteKey, data: cached.data })
        return
      }
      let cancelled = false
      void window.api
        ?.getNoteHeadingsByTitle?.(notePart)
        .then((res) => {
          if (cancelled) return
          sectionHeadingsCacheRef.current.set(activeSectionNoteKey, {
            data: res ?? null,
            fetchedAt: Date.now()
          })
          setActiveSectionHeadings({ queryKey: activeSectionNoteKey, data: res ?? null })
        })
        .catch(() => {
          if (!cancelled) setActiveSectionHeadings({ queryKey: activeSectionNoteKey, data: null })
        })
      return () => {
        cancelled = true
      }
    }, [activeSectionNoteKey, activeWikiQuery])

    // Ranked WikiLink autocomplete suggestions for both `[[` inline popup and modal prompt
    // Supports `[[Note#Section` heading picker while preserving legacy note titles containing `#`.
    const computeWikiSuggestions = useCallback(
      (
        rawQuery: string
      ): Array<{
        title: string
        displayLabel?: string
        summary: string
        isNew?: boolean
        isSection?: boolean
        id?: string
      }> => {
        const trimmedRaw = rawQuery.trim()
        const q = trimmedRaw.toLowerCase()
        const others = wikiCandidates.filter((n) => n.id !== note.id && !n.isDeleted)

        const hashIdx = rawQuery.indexOf('#')
        const hasExactLegacyMatch =
          hashIdx > 0 && wikiCandidates.some((n) => !n.isDeleted && n.title.toLowerCase() === q)

        if (hashIdx > 0 && !hasExactLegacyMatch) {
          const notePart = rawQuery.slice(0, hashIdx).trim()
          const headingPart = rawQuery.slice(hashIdx + 1).trim().toLowerCase()
          const key = notePart.toLowerCase()
          const resolved =
            activeSectionHeadings?.queryKey === key
              ? activeSectionHeadings.data
              : sectionHeadingsCacheRef.current.get(key)?.data ?? null

          if (resolved) {
            if (resolved.isLocked && resolved.headings.length === 0) {
              return [
                {
                  id: `locked-${resolved.noteId}`,
                  title: resolved.title,
                  displayLabel: resolved.title,
                  summary: '笔记已锁定，解锁后可选择章节（回车链接整篇笔记）'
                }
              ]
            }
            const matching = resolved.headings.filter((h) => {
              if (!headingPart) return true
              return (
                h.text.toLowerCase().includes(headingPart) ||
                h.path.toLowerCase().includes(headingPart) ||
                h.slug.toLowerCase().includes(headingPart)
              )
            })
            if (matching.length > 0) {
              return matching.slice(0, 8).map((h) => ({
                id: `${resolved.noteId}#${h.slug}`,
                title: `${resolved.title}#${h.slug}`,
                displayLabel: h.text,
                summary: h.path !== h.text ? `H${h.level} · ${h.path}` : `H${h.level} · ${resolved.title}`,
                isSection: true
              }))
            }
            return [
              {
                id: resolved.noteId,
                title: resolved.title,
                displayLabel: resolved.title,
                summary:
                  resolved.headings.length === 0
                    ? '该笔记暂无标题，回车链接整篇笔记'
                    : '未匹配到该章节，回车链接整篇笔记'
              }
            ]
          }
          // Target note not found yet — never suggest creating a bogus `Note#Section` note
          return notePart
            ? [
                {
                  title: notePart,
                  displayLabel: notePart,
                  summary: '未找到该笔记，回车创建并链接整篇笔记',
                  isNew: true
                }
              ]
            : []
        }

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

        const items: Array<{
          title: string
          displayLabel?: string
          summary: string
          isNew?: boolean
          isSection?: boolean
          id?: string
        }> = ranked.slice(0, 7).map((n) => ({
          id: n.id,
          title: n.title,
          summary: n.summary || '（空白笔记）'
        }))

        if (trimmedRaw) {
          items.push({
            title: trimmedRaw,
            summary: '新建并链接这篇双链笔记',
            isNew: true
          })
        }
        return items
      },
      [wikiCandidates, note.id, activeSectionHeadings]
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
        if (!editor || editor.isDestroyed || !getMountedEditorView(editor) || !menu) return
        const cleanTitle = title.trim()
        if (!cleanTitle) return
        // Consume optional trailing `]]` immediately after cursor if already typed
        const docSize = editor.state.doc.content.size
        const from = Math.max(0, Math.min(menu.from, docSize))
        let deleteTo = Math.max(from, Math.min(menu.to, docSize))
        try {
          const afterText = editor.state.doc.textBetween(
            deleteTo,
            Math.min(docSize, deleteTo + 2),
            '',
            ''
          )
          if (afterText === ']]') deleteTo = Math.min(docSize, deleteTo + 2)
        } catch {
          // ignore
        }
        editor
          .chain()
          .focus()
          .deleteRange({ from, to: deleteTo })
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
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            setWikiMenu(null)
          }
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
          e.stopPropagation()
          setWikiMenu(null)
        }
      }
      window.addEventListener('keydown', onKey, true)
      return () => window.removeEventListener('keydown', onKey, true)
    }, [Boolean(wikiMenu), executeWikiItem])

    const openLinkEditor = useCallback(() => {
      const view = getMountedEditorView(editor)
      if (!editor || !view || !editor.isEditable) return
      const existingHref = String(editor.getAttributes('link').href || '')
      setLinkInput(existingHref || 'https://')
      try {
        const coords = view.coordsAtPos(editor.state.selection.from)
        setLinkPopover({
          x: Math.max(170, Math.min(window.innerWidth - 170, coords.left)),
          y: coords.bottom + 10,
          anchorTop: coords.top,
          anchorBottom: coords.bottom,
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
    openLinkEditorRef.current = openLinkEditor

    const runRichToc = useCallback(
      (
        mode: 'insert' | 'update',
        slashRange?: { from: number; to: number }
      ): { status: 'inserted' | 'updated' | 'no-headings' | 'not-in-toc'; count: number } => {
        const view = getMountedEditorView(editor)
        if (!editor || editor.isDestroyed || !editor.isEditable || !view) {
          return { status: 'no-headings', count: 0 }
        }
        const { state } = editor
        const checkPos = slashRange ? slashRange.from : state.selection.from
        const $pos = state.doc.resolve(Math.max(0, Math.min(checkPos, state.doc.content.size)))

        let enclosingToc: {
          from: number
          to: number
          node: import('@tiptap/pm/model').Node
        } | null = null
        for (let d = $pos.depth; d > 0; d--) {
          const n = $pos.node(d)
          if (n.type.name === 'autoTocBlock') {
            enclosingToc = { from: $pos.before(d), to: $pos.after(d), node: n }
            break
          }
        }

        const headings = collectLiveDocHeadings(state.doc).headings
        if (mode === 'update' || enclosingToc) {
          if (!enclosingToc) {
            if (slashRange && slashRange.to > slashRange.from) {
              editor.chain().focus().deleteRange(slashRange).run()
            }
            return { status: 'not-in-toc', count: 0 }
          }
          if (headings.length === 0) {
            if (slashRange && slashRange.to > slashRange.from) {
              editor.chain().focus().deleteRange(slashRange).run()
            }
            return { status: 'no-headings', count: 0 }
          }
          let headingLine = '## 目录'
          const firstChild = enclosingToc.node.firstChild
          if (firstChild && firstChild.type.name === 'heading') {
            const lvl = Math.max(1, Math.min(6, Number(firstChild.attrs.level) || 2))
            const txt = firstChild.textContent.trim()
            if (txt) headingLine = `${'#'.repeat(lvl)} ${txt}`
          }
          const tocMd = buildAutoTocMarkdown(headings, { headingLine })
          const html = markdownToTiptapHtml(tocMd)
          const tempEl = document.createElement('div')
          tempEl.innerHTML = html
          const parsedSlice = PmDOMParser.fromSchema(editor.schema).parseSlice(tempEl)
          const tr = state.tr.replaceRange(enclosingToc.from, enclosingToc.to, parsedSlice)
          const nextPos = Math.min(enclosingToc.from + parsedSlice.content.size, tr.doc.content.size)
          tr.setSelection(TextSelection.near(tr.doc.resolve(nextPos), -1))
          view.dispatch(tr)
          focusViewWithoutScroll(view)
          flushSerializedMarkdown()
          return { status: 'updated', count: headings.length }
        }

        if (headings.length === 0) {
          if (slashRange && slashRange.to > slashRange.from) {
            editor.chain().focus().deleteRange(slashRange).run()
          }
          return { status: 'no-headings', count: 0 }
        }

        const tocMd = buildAutoTocMarkdown(headings)
        const html = markdownToTiptapHtml(tocMd)
        const tempEl = document.createElement('div')
        tempEl.innerHTML = html
        const parsedNode = PmDOMParser.fromSchema(editor.schema).parse(tempEl).firstChild
        if (!parsedNode) return { status: 'no-headings', count: 0 }

        // Determine atomic replacement range (if inside table, insert right after table)
        let replaceFrom = slashRange ? slashRange.from : state.selection.from
        let replaceTo = slashRange ? slashRange.to : state.selection.to
        for (let d = $pos.depth; d > 0; d--) {
          if ($pos.node(d).type.name === 'table') {
            replaceFrom = $pos.after(d)
            replaceTo = replaceFrom
            break
          }
        }
        // If replacing an entire empty paragraph (or a paragraph that only held `/目录`), replace that block cleanly
        if (
          $pos.depth === 1 &&
          $pos.parent.type.name === 'paragraph' &&
          replaceFrom === $pos.start(1) &&
          replaceTo === $pos.end(1)
        ) {
          replaceFrom = $pos.before(1)
          replaceTo = $pos.after(1)
        }
        const tr = state.tr.replaceRangeWith(replaceFrom, replaceTo, parsedNode)
        const afterPos = Math.min(replaceFrom + parsedNode.nodeSize, tr.doc.content.size)
        tr.setSelection(TextSelection.near(tr.doc.resolve(afterPos), -1))
        view.dispatch(tr)
        focusViewWithoutScroll(view)
        flushSerializedMarkdown()
        return { status: 'inserted', count: headings.length }
      },
      [editor, flushSerializedMarkdown]
    )
    runRichTocRef.current = runRichToc

    const jumpToHeadingByIndex = useCallback(
      (index: number) => {
        const wrap = editorWrapRef.current
        if (!wrap) return
        const allHeadings = resolveHeadingDomElements()
        const target = allHeadings[index]
        if (!target) return
        if (target.classList.contains('mv-folded-block')) {
          const view = getMountedEditorView(editor)
          if (view) {
            try {
              const pos = view.posAtDOM(target, 0)
              unfoldHeadingEnclosingPos(view, pos)
            } catch {
              // ignore unmounted pos lookup
            }
          }
        }
        scrollSpyLockUntilRef.current = performance.now() + 1150
        lastActiveHeadingIdxRef.current = index
        onActiveHeadingChangeRef.current?.(index)
        const targetTop = Math.max(
          0,
          wrap.scrollTop + (target.getBoundingClientRect().top - wrap.getBoundingClientRect().top) - 24
        )
        wrap.scrollTo({
          top: targetTop,
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
            ? 'instant'
            : 'smooth'
        })
        flashHeadingElement(target)
      },
      [resolveHeadingDomElements]
    )

    const jumpToHeadingSlug = useCallback(
      (slug: string): boolean => {
        if (!editor || editor.isDestroyed) return false
        const targetSlug = slug.trim()
        if (!targetSlug) return false
        const { headings } = collectLiveDocHeadings(editor.state.doc)
        const idx = headings.findIndex((h) => h.slug === targetSlug || h.id === targetSlug)
        if (idx < 0) return false
        jumpToHeadingByIndex(idx)
        return true
      },
      [editor, jumpToHeadingByIndex]
    )
    jumpToHeadingSlugRef.current = jumpToHeadingSlug

    const toggleFormatBrush = useCallback(
      (lockContinuous = false) => {
        if (!editor || editor.isDestroyed || !editor.isEditable) return
        isPointerDraggingRef.current = false
        if (lockContinuous) {
          if (!formatBrushPayloadRef.current || formatBrushModeRef.current === 'off') {
            formatBrushPayloadRef.current = captureFormatBrush(editor.state)
          }
          if (bubblePosRef.current !== null) setBubblePos(null)
          updateFormatBrushMode('locked')
          onToastRef.current?.('已锁定连续格式刷（按 Esc 或再次点击格式刷退出）', 'info')
          return
        }
        if (formatBrushModeRef.current !== 'off') {
          updateFormatBrushMode('off')
          return
        }
        formatBrushPayloadRef.current = captureFormatBrush(editor.state)
        if (bubblePosRef.current !== null) setBubblePos(null)
        updateFormatBrushMode('once')
        onToastRef.current?.('格式刷已就绪：框选目标文字或点击单元格即可套用（双击可连续刷）', 'info')
      },
      [editor, updateFormatBrushMode]
    )

    useEffect(() => {
      if (!canEdit && formatBrushModeRef.current !== 'off') {
        updateFormatBrushMode('off')
      }
    }, [canEdit, updateFormatBrushMode])

    useImperativeHandle(
      ref,
      () => {
        const focusChain = () => {
          const view = getMountedEditorView(editor)
          if (!editor || !view) return null
          focusViewWithoutScroll(view)
          return editor.chain().focus(null, { scrollIntoView: false })
        }
        return {
          focus: () => {
            const view = getMountedEditorView(editor)
            if (view) {
              pendingFocusRef.current = false
              focusViewWithoutScroll(view)
            } else {
              pendingFocusRef.current = true
            }
          },
          undo: () => focusChain()?.undo().run(),
          redo: () => focusChain()?.redo().run(),
          toggleHeading: (level) =>
            applyScopedBlockFormat(
              editor,
              level === 0 ? 'paragraph' : level === 1 ? 'h1' : level === 2 ? 'h2' : level === 3 ? 'h3' : 'h4'
            ),
          toggleBold: () => focusChain()?.toggleBold().run(),
          toggleItalic: () => focusChain()?.toggleItalic().run(),
          toggleUnderline: () => focusChain()?.toggleUnderline().run(),
          toggleHighlight: () => focusChain()?.toggleHighlight().run(),
          setTextColor: (color) => { if (editor) applyTextColor(editor, color) },
          setTextBg: (bg) => { if (editor) applyTextBackground(editor, bg) },
          toggleStrike: () => focusChain()?.toggleStrike().run(),
          toggleCode: () => focusChain()?.toggleCode().run(),
          clearFormatting: () => { if (editor) clearInlineFormatting(editor) },
          toggleFormatBrush,
          toggleBlockquote: () => applyScopedBlockFormat(editor, 'blockquote'),
          toggleBulletList: () => applyScopedBlockFormat(editor, 'bulletList'),
          toggleOrderedList: () => applyScopedBlockFormat(editor, 'orderedList'),
          toggleTaskList: () => applyScopedBlockFormat(editor, 'taskList'),
          insertCodeBlock: (lang) => {
            const safeLang = lang && !isMarkdownFenceLanguage(lang) ? lang : undefined
            return safeLang
              ? focusChain()?.setCodeBlock({ language: safeLang }).run()
              : focusChain()?.setCodeBlock().run()
          },
          insertMarkdownBlock: (md) => {
            if (!editor || editor.isDestroyed || !getMountedEditorView(editor)) return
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
                attrs: { code: DEFAULT_STARTER_FLOWCHART_CODE }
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
          jumpToHeadingIndex: jumpToHeadingByIndex,
          jumpToHeadingSlug,
          insertOrUpdateToc: (mode) => runRichToc(mode),
          getMarkdown: () => {
            if (!editor || editor.isDestroyed) return lastEmittedMdRef.current
            return serializeProseMirrorDocToMarkdown(editor.state.doc)
          },
          getSelectedText: () => {
            if (!editor || editor.isDestroyed) return null
            const { from, to, empty } = editor.state.selection
            if (empty) return null
            const text = editor.state.doc.textBetween(from, to, '\n', ' ').trim()
            return text || null
          },
          getScrollRatio: () => {
            const el = editorWrapRef.current
            if (!el) return 0
            const max = el.scrollHeight - el.clientHeight
            return max > 0 ? Math.max(0, Math.min(1, el.scrollTop / max)) : 0
          },
          setScrollRatio: (ratio) => {
            const clamped = Math.max(0, Math.min(1, ratio))
            if (!getMountedEditorView(editor)) {
              pendingScrollRatioRef.current = clamped
              return
            }
            const el = editorWrapRef.current
            if (!el) return
            pendingScrollRatioRef.current = null
            const max = el.scrollHeight - el.clientHeight
            if (max > 0) el.scrollTop = Math.round(max * clamped)
          },
          replaceFullMarkdown: (md) => {
            if (!editor || editor.isDestroyed || !editor.isEditable || !getMountedEditorView(editor)) return
            // Uses an undoable ProseMirror transaction so the user can press Cmd+Z right after polish!
            editor.commands.setContent(markdownToTiptapHtml(md), { emitUpdate: true })
            flushSerializedMarkdown()
          },
          replaceRangeWithMarkdown: (from, to, md) => {
            if (!editor || editor.isDestroyed || !editor.isEditable || !getMountedEditorView(editor)) return false
            const docSize = editor.state.doc.content.size
            if (from < 0 || to > docSize || from >= to) return false
            const trimmed = md.trim()
            if (!trimmed) return false
            const $from = editor.state.doc.resolve(from)
            const $to = editor.state.doc.resolve(to)
            const isInsideSingleBlock = $from.sameParent($to)
            if ($from.parent.type.name === 'codeBlock' && isInsideSingleBlock) {
              focusEditorWithoutScroll(editor)
              editor
                .chain()
                .focus(null, { scrollIntoView: false })
                .insertContentAt({ from, to }, trimmed)
                .run()
              flushSerializedMarkdown()
              return true
            }
            // If replacement is single-paragraph plain/inline markdown, avoid wrapping unnecessary extra block breaks
            const html = markdownToTiptapHtml(trimmed)
            const singleParagraphMatch = /^<p>([\s\S]*?)<\/p>$/.exec(html.trim())
            const contentToInsert =
              isInsideSingleBlock && singleParagraphMatch ? singleParagraphMatch[1] : html
            focusEditorWithoutScroll(editor)
            editor
              .chain()
              .focus(null, { scrollIntoView: false })
              .insertContentAt({ from, to }, contentToInsert)
              .run()
            flushSerializedMarkdown()
            return true
          },
          getRangeText: (from, to) => {
            if (!editor || editor.isDestroyed || !getMountedEditorView(editor)) return null
            const docSize = editor.state.doc.content.size
            if (from < 0 || to > docSize || from >= to) return null
            return editor.state.doc.textBetween(from, to, '\n', ' ')
          },
          getCursorContext: () => {
            if (!editor || editor.isDestroyed || !getMountedEditorView(editor)) return null
            const { doc, selection } = editor.state
            const pos = selection.from
            const textBeforeCursor = doc.textBetween(0, pos, '\n', ' ')
            // Walk top-level blocks to locate the enclosing heading section around cursor
            const blocks: Array<{ start: number; end: number; headingLevel: number | null; text: string }> = []
            doc.forEach((node, offset) => {
              const start = offset
              const end = offset + node.nodeSize
              const headingLevel = node.type.name === 'heading' ? Number(node.attrs?.level || 1) : null
              blocks.push({ start, end, headingLevel, text: node.textContent })
            })
            let curIdx = blocks.findIndex((b) => pos >= b.start && pos <= b.end)
            if (curIdx < 0) curIdx = Math.max(0, blocks.length - 1)
            let secStartIdx = 0
            let secLevel = 0
            let secTitle: string | null = null
            for (let i = curIdx; i >= 0; i--) {
              if (blocks[i].headingLevel !== null) {
                secStartIdx = i
                secLevel = blocks[i].headingLevel!
                secTitle = blocks[i].text.trim() || null
                break
              }
            }
            let secEndIdx = blocks.length - 1
            if (secLevel > 0) {
              for (let i = secStartIdx + 1; i < blocks.length; i++) {
                if (blocks[i].headingLevel !== null && blocks[i].headingLevel! <= secLevel) {
                  secEndIdx = i - 1
                  break
                }
              }
            }
            const sectionText =
              blocks.length > 0
                ? doc.textBetween(blocks[secStartIdx].start, blocks[secEndIdx].end, '\n', ' ').trim()
                : ''
            return {
              offset: textBeforeCursor.length,
              textBeforeCursor,
              sectionTitle: secTitle,
              sectionText: sectionText || null
            }
          },
          captureCursorAnchor: () => {
            if (!editor || editor.isDestroyed || !getMountedEditorView(editor)) return null
            return {
              noteId: loadedNoteIdRef.current,
              pos: editor.state.selection.from,
              docRef: editor.state.doc
            }
          },
          restoreCursorAnchor: (anchor) => {
            const view = getMountedEditorView(editor)
            if (!editor || editor.isDestroyed || !view) return false
            if (loadedNoteIdRef.current !== anchor.noteId || anchor.docRef !== editor.state.doc) {
              return false
            }
            const clampedPos = Math.max(0, Math.min(anchor.pos, editor.state.doc.content.size))
            focusViewWithoutScroll(view)
            editor.chain().focus(null, { scrollIntoView: false }).setTextSelection(clampedPos).run()
            return true
          },
          insertMarkdownAtAnchor: (anchor, md) => {
            const view = getMountedEditorView(editor)
            if (!editor || editor.isDestroyed || !editor.isEditable || !view) return false
            if (loadedNoteIdRef.current !== anchor.noteId || anchor.docRef !== editor.state.doc) {
              return false
            }
            const docSize = editor.state.doc.content.size
            if (anchor.pos < 0 || anchor.pos > docSize) return false
            const trimmed = md.trim()
            if (!trimmed) return false
            const html = markdownToTiptapHtml(trimmed)
            const $pos = editor.state.doc.resolve(anchor.pos)
            // Never nest a <table> inside an existing <td>; insert right after enclosing table
            if (html.includes('<table')) {
              for (let d = $pos.depth; d > 0; d--) {
                if ($pos.node(d).type.name === 'table') {
                  const after = $pos.after(d)
                  focusViewWithoutScroll(view)
                  editor.chain().focus(null, { scrollIntoView: true }).insertContentAt(after, html).run()
                  flushSerializedMarkdown()
                  return true
                }
              }
            }
            const singleParagraphMatch = /^<p>([\s\S]*?)<\/p>$/.exec(html.trim())
            const isEmptyParagraph =
              $pos.parent.type.name === 'paragraph' && $pos.parent.content.size === 0 && $pos.depth === 1
            focusViewWithoutScroll(view)
            if (isEmptyParagraph && !singleParagraphMatch) {
              editor
                .chain()
                .focus(null, { scrollIntoView: true })
                .insertContentAt({ from: $pos.before($pos.depth), to: $pos.after($pos.depth) }, html)
                .run()
            } else {
              const contentToInsert =
                $pos.parent.type.name === 'paragraph' && $pos.parent.content.size > 0 && singleParagraphMatch
                  ? singleParagraphMatch[1]
                  : html
              editor
                .chain()
                .focus(null, { scrollIntoView: true })
                .insertContentAt(anchor.pos, contentToInsert)
                .run()
            }
            flushSerializedMarkdown()
            return true
          },
          moveSection: (headingIndex, direction) => {
            const view = getMountedEditorView(editor)
            if (!editor || editor.isDestroyed || !editor.isEditable || !view) return null
            const result = createProseMirrorSectionMoveTransaction(
              editor.state,
              headingIndex,
              direction
            )
            if (!result) return null
            view.dispatch(result.tr)
            flushSerializedMarkdown()
            const { headings: nextHeadings, positions: nextPositions } = collectLiveDocHeadings(
              editor.state.doc
            )
            lastEmittedHeadingsRef.current = {
              noteId: loadedNoteIdRef.current,
              items: nextHeadings
            }
            onHeadingsChangeRef.current?.(loadedNoteIdRef.current, nextHeadings)
            scrollSpyLockUntilRef.current = performance.now() + 1150
            lastActiveHeadingIdxRef.current = result.movedHeadingIndex
            onActiveHeadingChangeRef.current?.(result.movedHeadingIndex)
            focusViewWithoutScroll(view)
            requestAnimationFrame(() => {
              rebuildHeadingOffsetCacheRef.current(nextPositions)
              const allHeadings = resolveHeadingDomElements(nextPositions)
              const target = allHeadings[result.movedHeadingIndex]
              const wrap = editorWrapRef.current
              if (target && wrap) {
                const targetTop = Math.max(
                  0,
                  wrap.scrollTop +
                    (target.getBoundingClientRect().top - wrap.getBoundingClientRect().top) -
                    24
                )
                wrap.scrollTo({
                  top: targetTop,
                  behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
                    ? 'instant'
                    : 'smooth'
                })
                flashHeadingElement(target)
              }
            })
            return result.movedHeadingIndex
          },
          replaceSectionWithWikiLink: (headingIndex, noteTitle) => {
            const view = getMountedEditorView(editor)
            if (!editor || editor.isDestroyed || !editor.isEditable || !view) return false
            const { doc, schema } = editor.state
            const wikiLinkType = schema.nodes.wikiLink
            const paragraphType = schema.nodes.paragraph
            if (!wikiLinkType || !paragraphType) return false

            let seen = 0
            let startPos = -1
            let targetLevel = 0
            let endPos = doc.content.size

            doc.forEach((child, offset) => {
              if (child.type.name === 'heading') {
                const level = Number(child.attrs.level) || 1
                if (startPos === -1) {
                  if (seen === headingIndex) {
                    startPos = offset
                    targetLevel = level
                  }
                  seen += 1
                } else if (endPos === doc.content.size && level <= targetLevel) {
                  endPos = offset
                }
              }
            })

            if (startPos === -1) return false
            const replacement = paragraphType.create(null, wikiLinkType.create({ title: noteTitle }))
            const tr = editor.state.tr.replaceWith(startPos, endPos, replacement)
            view.dispatch(tr)
            flushSerializedMarkdown()
            const { headings: nextHeadings, positions: nextPositions } = collectLiveDocHeadings(
              editor.state.doc
            )
            lastEmittedHeadingsRef.current = {
              noteId: loadedNoteIdRef.current,
              items: nextHeadings
            }
            onHeadingsChangeRef.current?.(loadedNoteIdRef.current, nextHeadings)
            requestAnimationFrame(() => {
              rebuildHeadingOffsetCacheRef.current(nextPositions)
            })
            return true
          },
          applyHeadingNumbering: (mode) => {
            const view = getMountedEditorView(editor)
            if (!editor || editor.isDestroyed || !editor.isEditable || !view) return 0
            const { doc, schema } = editor.state
            const items: Array<{
              pos: number
              level: number
              fullText: string
              firstText: string
            }> = []
            doc.descendants((n, pos) => {
              if (n.type.name === 'heading') {
                const firstChild = n.firstChild
                items.push({
                  pos,
                  level: Number(n.attrs.level) || 1,
                  fullText: n.textContent,
                  firstText: firstChild?.isText && firstChild.text ? firstChild.text : ''
                })
                return false
              }
              return true
            })
            if (items.length === 0) return 0
            const prefixes =
              mode === 'apply' ? computeHeadingPrefixes(items.map((h) => h.level)) : null
            const tr = editor.state.tr
            let changed = 0
            for (let i = items.length - 1; i >= 0; i--) {
              const item = items[i]
              const start = item.pos + 1
              const { prefixLength: fullPrefixLen } = stripHeadingNumberPrefix(item.fullText)
              // Only strip within the first text node so trailing inline marks (bold/code/link) stay untouched
              const replaceLen =
                fullPrefixLen > 0 && fullPrefixLen <= item.firstText.length ? fullPrefixLen : 0
              const currentPrefix = item.firstText.slice(0, replaceLen)
              const nextPrefix = mode === 'apply' ? prefixes![i] : ''
              if (currentPrefix === nextPrefix) continue
              if (nextPrefix) {
                tr.replaceWith(start, start + replaceLen, schema.text(nextPrefix))
              } else if (replaceLen > 0) {
                tr.delete(start, start + replaceLen)
              }
              changed += 1
            }
            if (changed === 0) return 0
            view.dispatch(tr)
            flushSerializedMarkdown()
            const { headings: nextHeadings, positions: nextPositions } = collectLiveDocHeadings(
              editor.state.doc
            )
            lastEmittedHeadingsRef.current = {
              noteId: loadedNoteIdRef.current,
              items: nextHeadings
            }
            onHeadingsChangeRef.current?.(loadedNoteIdRef.current, nextHeadings)
            requestAnimationFrame(() => {
              rebuildHeadingOffsetCacheRef.current(nextPositions)
            })
            return changed
          }
        }
      },
      [
        editor,
        openFindBar,
        openLinkEditor,
        ensureWikiCandidates,
        flushSerializedMarkdown,
        resolveHeadingDomElements,
        jumpToHeadingByIndex,
        jumpToHeadingSlug,
        runRichToc
      ]
    )

    const applyLink = () => {
      if (!editor || editor.isDestroyed || !editor.isEditable || !getMountedEditorView(editor)) return
      const url = linkInput.trim()
      if (typeof linkPopover?.pos === 'number' && editor.state.selection.empty) {
        const clampedPos = Math.max(0, Math.min(linkPopover.pos, editor.state.doc.content.size))
        editor.commands.setTextSelection(clampedPos)
      }
      if (!url) {
        editor.chain().focus().extendMarkRange('link').unsetLink().run()
      } else {
        const finalUrl = /^(?:https?:\/\/|mailto:|#)/i.test(url) ? url : `https://${url}`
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

    const clampedWikiIdx =
      wikiMenu && filteredWikiItems.length > 0
        ? Math.min(wikiMenu.activeIdx, filteredWikiItems.length - 1)
        : 0

    // Measure actual WikiLinkMenu dimensions before paint so it flips cleanly above caret & keeps active item visible
    useLayoutEffect(() => {
      const el = wikiMenuElRef.current
      if (!wikiMenu || !el) return
      const margin = 8
      const width = el.offsetWidth || 288
      const height = el.offsetHeight || 220
      const left = Math.round(Math.max(margin, Math.min(wikiMenu.x, window.innerWidth - width - margin)))
      let top: number
      if (wikiMenu.anchorTop !== undefined && wikiMenu.anchorBottom !== undefined) {
        const spaceBelow = window.innerHeight - wikiMenu.anchorBottom - margin
        const spaceAbove = wikiMenu.anchorTop - margin
        if (spaceBelow >= height + 6 || spaceBelow >= spaceAbove) {
          top = Math.min(window.innerHeight - height - margin, wikiMenu.anchorBottom + 6)
        } else {
          top = Math.max(margin, wikiMenu.anchorTop - height - 6)
        }
      } else {
        top = Math.max(margin, Math.min(wikiMenu.y, window.innerHeight - height - margin))
      }
      el.style.left = `${left}px`
      el.style.top = `${Math.round(Math.max(margin, top))}px`
      el.style.visibility = 'visible'
      el.querySelector<HTMLElement>('[data-wiki-active="true"]')?.scrollIntoView({ block: 'nearest' })
    }, [wikiMenu, filteredWikiItems.length, clampedWikiIdx])

    // Measure actual LinkPopover dimensions before paint so it never clips off edges or covers the link
    useLayoutEffect(() => {
      const el = linkPopoverElRef.current
      if (!linkPopover || !el) return
      const margin = 12
      const width = el.offsetWidth || 320
      const height = el.offsetHeight || 44
      const half = width / 2
      const left = Math.round(
        Math.max(half + margin, Math.min(linkPopover.x, window.innerWidth - half - margin))
      )
      let top: number
      if (linkPopover.anchorTop !== undefined && linkPopover.anchorBottom !== undefined) {
        if (linkPopover.anchorBottom + height + margin > window.innerHeight && linkPopover.anchorTop - height - 8 >= margin) {
          top = linkPopover.anchorTop - height - 8
        } else {
          top = Math.min(window.innerHeight - height - margin, linkPopover.anchorBottom + 8)
        }
      } else {
        top = Math.max(margin, Math.min(linkPopover.y, window.innerHeight - height - margin))
      }
      el.style.left = `${left}px`
      el.style.top = `${Math.round(Math.max(margin, top))}px`
      el.style.visibility = 'visible'
    }, [linkPopover])

    return (
      <EditorThemeContext.Provider value={isDark}>
        <EditorNoteIdContext.Provider value={note.id}>
        <EditorEditableContext.Provider value={canEdit}>
        <div
          ref={editorWrapRef}
          data-readonly={readOnly ? 'true' : undefined}
          onMouseDown={(e) => {
            // Ignore synthetic events bubbling from React portals (SelectionBubble, TableToolbar, SlashMenu, etc.)
            const targetNode = e.target as Node | null
            if (!targetNode || !editorWrapRef.current?.contains(targetNode)) return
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
          onClickCapture={(event) => {
            if (!editor?.isEditable || event.detail === 0) return
            const target = event.target as HTMLElement
            if (target.closest('.mv-rich-prosemirror input[type="checkbox"]')) {
              requestAnimationFrame(() => {
                focusEditorWithoutScroll(editor)
              })
            }
          }}
          onClick={(e) => {
            const targetNode = e.target as Node | null
            if (!targetNode || !editorWrapRef.current?.contains(targetNode)) return
            const down = pointerDownInfoRef.current
            pointerDownInfoRef.current = null
            if (!editor || !canEdit) return

            // Only fire when a clean click (<= 4px movement) both started AND ended in trailing empty space.
            // This preserves drag selections ending in margins while allowing clicks below trailing atom blocks or active selections.
            if (!down || !down.startedInEmptySpace || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) {
              return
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
          className={`mv-rich-scroll mv-thin-scroll select-text flex-1 min-w-0 h-full overflow-y-auto bg-window relative ${
            formatBrushMode !== 'off' ? 'cursor-copy' : canEdit ? 'cursor-text' : 'cursor-default'
          } ${
            paragraphFocus ? 'mv-focus-paragraph' : ''
          }`}
        >
          {heading}

          {/* Scoped ProseMirror Find & Replace Bar (0px flow height overlay — zero document layout jump!) */}
          {findPresence.present && (
            <div className="mv-find-row sticky h-0 overflow-visible z-editor-popover flex justify-end px-6 pointer-events-none">
              <div
                ref={findBarRef}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                className={`mv-find-bar max-w-[calc(100%-24px)] pointer-events-auto self-start flex flex-col gap-1.5 px-2 py-1.5 rounded-xl mv-glass border border-separator-strong ${
                  findPresence.phase === 'closing' ? 'mv-animate-out' : 'mv-slide-down'
                }`}
              >
                <div className="flex items-center gap-1">
                  {editor && canEdit && (
                    <IconButton size="xs"
                      type="button"

                      label={replaceOpen ? '收起替换栏' : '展开替换栏'}
                      onClick={() => {
                        setReplaceOpen((v) => {
                          const next = !v
                          if (next) {
                            requestAnimationFrame(() => replaceInputRef.current?.focus())
                          }
                          return next
                        })
                      }}
                      className="shrink-0"
                    >
                      <ChevronRight
                        className="w-3.5 h-3.5 mv-chevron"
                        data-open={replaceOpen}
                        strokeWidth={2}
                      />
                    </IconButton>
                  )}
                  <div className="flex items-center gap-1.5 h-6 px-2 rounded-md bg-subtle/80 border border-separator/80 focus-within:border-accent focus-within:bg-window transition-colors">
                    <Search className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
                    <input
                      ref={findInputRef}
                      value={findQuery}
                      onChange={(e) => {
                        const next = e.target.value
                        setFindQuery(next)
                        if (findDebounceTimerRef.current) {
                          clearTimeout(findDebounceTimerRef.current)
                          findDebounceTimerRef.current = null
                        }
                        const nearest = resolveNearestFindPos()
                        const docSize = editor?.state.doc.content.size ?? 0
                        if (docSize > 30_000 && next.trim().length > 0) {
                          findDebounceTimerRef.current = setTimeout(() => {
                            findDebounceTimerRef.current = null
                            dispatchFind(next, 0, true, findCaseRef.current, findWholeWordRef.current, nearest)
                          }, 120)
                        } else {
                          dispatchFind(next, 0, true, findCaseRef.current, findWholeWordRef.current, nearest)
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          if (findDebounceTimerRef.current) {
                            clearTimeout(findDebounceTimerRef.current)
                            findDebounceTimerRef.current = null
                            dispatchFind(
                              findQuery,
                              0,
                              true,
                              findCaseRef.current,
                              findWholeWordRef.current,
                              resolveNearestFindPos()
                            )
                            return
                          }
                          if (findMatchInfo.total > 0) {
                            const delta = e.shiftKey ? -1 : 1
                            dispatchFind(findQuery, findMatchInfo.current - 1 + delta, true)
                          }
                        } else if (e.key === 'Escape') {
                          e.preventDefault()
                          closeFind()
                        }
                      }}
                      placeholder="查找…"
                      aria-label="在当前笔记中查找"
                      className="w-36 text-footnote bg-transparent text-primary placeholder:text-tertiary focus:outline-none select-text"
                    />
                    {findQuery && (
                      <IconButton
                        size="xs"
                        type="button"
                        label="清空查找"
                        className="w-4 h-4 -mr-0.5"
                        onClick={() => {
                          if (findDebounceTimerRef.current) {
                            clearTimeout(findDebounceTimerRef.current)
                            findDebounceTimerRef.current = null
                          }
                          setFindQuery('')
                          dispatchFind('', 0, false)
                          findInputRef.current?.focus({ preventScroll: true })
                        }}
                      >
                        <X className="w-3 h-3" strokeWidth={2} />
                      </IconButton>
                    )}
                  </div>
                  <Button variant="plain" size="xs"
                    type="button"
                    pressed={findCaseSensitive}
                    title={findCaseSensitive ? '区分大小写：已开启' : '区分大小写：已关闭'}
                    aria-label="区分大小写"
                    onClick={() => {
                      if (findDebounceTimerRef.current) {
                        clearTimeout(findDebounceTimerRef.current)
                        findDebounceTimerRef.current = null
                      }
                      const next = !findCaseSensitive
                      setFindCaseSensitive(next)
                      dispatchFind(findQuery, 0, true, next, findWholeWordRef.current, resolveNearestFindPos())
                    }}
                    className="px-1.5 font-mono font-semibold"
                  >
                    Aa
                  </Button>
                  <IconButton
                    size="xs"
                    type="button"
                    active={findWholeWord}
                    label={findWholeWord ? '全词匹配：已开启' : '全词匹配：已关闭'}
                    onClick={() => {
                      if (findDebounceTimerRef.current) {
                        clearTimeout(findDebounceTimerRef.current)
                        findDebounceTimerRef.current = null
                      }
                      const next = !findWholeWord
                      setFindWholeWord(next)
                      dispatchFind(findQuery, 0, true, findCaseRef.current, next, resolveNearestFindPos())
                    }}
                  >
                    <WholeWord className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                  <Button
                    variant="plain"
                    size="xs"
                    type="button"
                    pressed={findUseRegex}
                    title={
                      findUseRegex
                        ? '正则表达式：已开启（支持 $1 / $2 分组替换）'
                        : '使用正则表达式'
                    }
                    aria-label="使用正则表达式"
                    onClick={() => {
                      if (findDebounceTimerRef.current) {
                        clearTimeout(findDebounceTimerRef.current)
                        findDebounceTimerRef.current = null
                      }
                      const next = !findUseRegex
                      setFindUseRegex(next)
                      dispatchFind(
                        findQuery,
                        0,
                        true,
                        findCaseRef.current,
                        findWholeWordRef.current,
                        resolveNearestFindPos(),
                        next
                      )
                    }}
                    className="px-1.5 font-mono font-semibold"
                  >
                    .*
                  </Button>
                  {(findUseRegex ? findQuery.length > 0 : findQuery.trim().length > 0) && (
                    <span
                      title={
                        findMatchInfo.regexError
                          ? findMatchInfo.regexError
                          : findMatchInfo.codeLine
                            ? `当前匹配位于代码块第 ${findMatchInfo.codeLine} 行`
                            : undefined
                      }
                      className={`text-caption font-mono tabular-nums px-1 whitespace-nowrap ${
                        findMatchInfo.total > 0 && !findMatchInfo.regexError
                          ? 'text-secondary'
                          : 'text-danger'
                      }`}
                    >
                      {findMatchInfo.regexError
                        ? '正则有误'
                        : findMatchInfo.total > 0
                          ? `${findMatchInfo.current}/${findMatchInfo.total}${findMatchInfo.truncated ? '+' : ''}${
                              findMatchInfo.codeLine ? ` · L${findMatchInfo.codeLine}` : ''
                            }`
                          : '无结果'}
                    </span>
                  )}
                  <span className="h-3.5 w-px bg-separator mx-0.5 shrink-0" aria-hidden="true" />
                  <IconButton size="xs"
                    type="button"
                    label="上一个匹配"
                    shortcut="Shift+Enter"
                    disabled={findMatchInfo.total === 0}
                    onClick={() => {
                      if (findDebounceTimerRef.current) {
                        clearTimeout(findDebounceTimerRef.current)
                        findDebounceTimerRef.current = null
                        dispatchFind(
                          findQuery,
                          0,
                          true,
                          findCaseRef.current,
                          findWholeWordRef.current,
                          resolveNearestFindPos()
                        )
                        return
                      }
                      dispatchFind(findQuery, findMatchInfo.current - 2, true)
                    }}
                  >
                    <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                  </IconButton>
                  <IconButton size="xs"
                    type="button"
                    label="下一个匹配"
                    shortcut="Enter"
                    disabled={findMatchInfo.total === 0}
                    onClick={() => {
                      if (findDebounceTimerRef.current) {
                        clearTimeout(findDebounceTimerRef.current)
                        findDebounceTimerRef.current = null
                        dispatchFind(
                          findQuery,
                          0,
                          true,
                          findCaseRef.current,
                          findWholeWordRef.current,
                          resolveNearestFindPos()
                        )
                        return
                      }
                      dispatchFind(findQuery, findMatchInfo.current, true)
                    }}
                  >
                    <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                  </IconButton>
                  <IconButton size="xs"
                    type="button"
                    label="关闭查找"
                    shortcut="Esc"
                    onClick={closeFind}
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                </div>

                {replaceOpen && editor && canEdit && (
                  <div className="flex items-center gap-1.5 pl-7 pt-1 border-t border-hairline mv-slide-down">
                    <div className="flex items-center gap-1.5 h-6 px-2 rounded-md bg-subtle/80 border border-separator/80 focus-within:border-accent focus-within:bg-window transition-colors">
                      <Replace className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
                      <input
                        ref={replaceInputRef}
                        value={replaceQuery}
                        onChange={(e) => setReplaceQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            if (e.metaKey || e.ctrlKey) handleReplaceAll()
                            else handleReplaceCurrent()
                          } else if (e.key === 'Escape') {
                            e.preventDefault()
                            closeFind()
                          }
                        }}
                        placeholder="替换为…"
                        aria-label="替换为"
                        className="w-36 text-footnote bg-transparent text-primary placeholder:text-tertiary focus:outline-none select-text"
                      />
                    </div>
                    <Button variant="secondary" size="xs"
                      type="button"
                      disabled={findMatchInfo.total === 0}
                      onClick={handleReplaceCurrent}
                    >
                      替换
                    </Button>
                    <Button variant="secondary" size="xs"
                      type="button"
                      disabled={findMatchInfo.total === 0}
                      onClick={handleReplaceAll}
                    >
                      全部替换
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Centered Apple Reading/Writing Canvas */}
          <div
            ref={canvasRef}
            className={`mv-document-column mv-document-content ${
              typewriterMode ? 'pb-[48vh]' : 'pb-[120px]'
            }`}
          >
            <EditorContent editor={editor} />
          </div>

          {/* Floating Selection Formatting Bubble (z-50: safely below modals z-70) */}
          {canEdit && (
          <SelectionBubble
            position={slashMenu || wikiMenu || linkPopover || formatBrushMode !== 'off' ? null : bubblePos}
            active={activeFormat}
            plugins={selectionPlugins}
            onToggleHeading={() => applyScopedBlockFormat(editor, 'h2')}
            onToggleBold={() => { focusEditorWithoutScroll(editor); editor?.chain().focus(null, { scrollIntoView: false }).toggleBold().run() }}
            onToggleItalic={() => { focusEditorWithoutScroll(editor); editor?.chain().focus(null, { scrollIntoView: false }).toggleItalic().run() }}
            onToggleUnderline={() => { focusEditorWithoutScroll(editor); editor?.chain().focus(null, { scrollIntoView: false }).toggleUnderline().run() }}
            onToggleStrike={() => { focusEditorWithoutScroll(editor); editor?.chain().focus(null, { scrollIntoView: false }).toggleStrike().run() }}
            onToggleHighlight={() => { focusEditorWithoutScroll(editor); editor?.chain().focus(null, { scrollIntoView: false }).toggleHighlight().run() }}
            onSetTextColor={(color) => { if (editor) applyTextColor(editor, color) }}
            onSetTextBg={(bg) => { if (editor) applyTextBackground(editor, bg) }}
            onToggleCode={() => { focusEditorWithoutScroll(editor); editor?.chain().focus(null, { scrollIntoView: false }).toggleCode().run() }}
            onClearFormatting={() => { if (editor) clearInlineFormatting(editor) }}
            formatBrushActive={formatBrushMode !== 'off'}
            onToggleFormatBrush={toggleFormatBrush}
            onOpenLink={openLinkEditor}
            onSaveSnippet={
              onSaveSelectionAsSnippet && !note.isDeleted && !note.isLocked
                ? () => {
                    if (!editor || editor.isDestroyed) return
                    const { from, to, empty } = editor.state.selection
                    if (empty) return
                    const md = serializeProseMirrorSelectionToMarkdown(editor.state.doc, from, to)
                    if (!md) return
                    setBubblePos(null)
                    onSaveSelectionAsSnippetRef.current?.({
                      noteId: loadedNoteIdRef.current,
                      contentMd: md
                    })
                  }
                : undefined
            }
            onCreateReminder={
              onCreateReminderFromText && !note.isDeleted && !note.isLocked && note.noteKind !== 'secret'
                ? () => {
                    if (!editor || editor.isDestroyed) return
                    const { from, to, empty } = editor.state.selection
                    if (empty) return
                    const selectedText = editor.state.doc.textBetween(from, to, '\n', ' ').trim()
                    if (!selectedText) return
                    setBubblePos(null)
                    onCreateReminderFromText(selectedText)
                  }
                : undefined
            }
            onExtractToNote={
              onExtractSelectionToNote && !note.isDeleted && !note.isLocked && note.noteKind !== 'secret'
                ? () => {
                    if (!editor || editor.isDestroyed) return
                    const { from, to, empty } = editor.state.selection
                    if (empty) return
                    const selectedMd = serializeProseMirrorSelectionToMarkdown(editor.state.doc, from, to)
                    if (!selectedMd.trim()) return
                    const startNoteId = loadedNoteIdRef.current
                    const startDoc = editor.state.doc
                    setBubblePos(null)
                    void onExtractSelectionToNote({ contentMd: selectedMd }).then((created) => {
                      if (
                        !created ||
                        loadedNoteIdRef.current !== startNoteId ||
                        editor.isDestroyed ||
                        !editor.isEditable ||
                        editor.state.doc !== startDoc ||
                        to > editor.state.doc.content.size
                      ) {
                        return
                      }
                      editor
                        .chain()
                        .focus()
                        .insertContentAt(
                          { from, to },
                          { type: 'wikiLink', attrs: { title: created.title } }
                        )
                        .run()
                      flushSerializedMarkdown()
                    })
                  }
                : undefined
            }
            onOpenPluginCenter={onOpenPluginCenter}
            onPluginAction={
              onPluginWithSelection
                ? (pluginId) => {
                    if (!editor || editor.isDestroyed) return
                    const { from, to, empty } = editor.state.selection
                    if (empty) return
                    const selectedText = editor.state.doc.textBetween(from, to, '\n', ' ').trim()
                    if (!selectedText) return
                    setBubblePos(null)
                    onPluginWithSelectionRef.current?.({ pluginId, text: selectedText })
                  }
                : undefined
            }
            onAiAction={
              onAskAiWithSelection
                ? (action) => {
                    if (!editor || editor.isDestroyed) return
                    const { from, to, empty } = editor.state.selection
                    if (empty) return
                    const rawText = editor.state.doc.textBetween(from, to, '\n', ' ')
                    const selectedText = rawText.trim()
                    if (!selectedText) return
                    setBubblePos(null)
                    onAskAiWithSelectionRef.current?.({
                      action,
                      text: selectedText,
                      rawText,
                      from,
                      to
                    })
                  }
                : undefined
            }
          />
          )}

          {tableToolbarPos &&
            editor &&
            createPortal(
              <div
                ref={tableToolbarElRef}
                role="group"
                aria-label="表格操作"
                style={{
                  left: 0,
                  top: 0,
                  transform: `translate3d(${Math.round(tableToolbarPos.x)}px, ${Math.round(tableToolbarPos.y)}px, 0) translateX(-50%)`,
                  maxWidth: `min(${TABLE_TOOLBAR_MAX_WIDTH}px, calc(100vw - 24px))`
                }}
                onMouseDown={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                }}
                onClick={(e) => e.stopPropagation()}
                className="fixed z-editor-popover flex w-max flex-wrap items-center gap-x-1.5 gap-y-1 rounded-lg border border-separator-strong px-1.5 py-1 text-caption select-none mv-glass mv-animate-in"
              >
                <Button variant="secondary" size="xs" onClick={openTableEditor} icon={<TableIcon strokeWidth={1.75} />}>
                  编辑表格
                </Button>
                <ToolbarGroup className="border-l border-separator pl-1.5">
                  <Plus aria-hidden="true" size={12} strokeWidth={1.75} className="text-tertiary" />
                  <Button variant="plain" size="xs" title="在上方插入一行" tooltipSide="top" onClick={() => { focusEditorWithoutScroll(editor); editor.chain().focus(null, { scrollIntoView: false }).addRowBefore().run() }}>上行</Button>
                  <Button variant="plain" size="xs" title="在下方插入一行" tooltipSide="top" onClick={() => { focusEditorWithoutScroll(editor); editor.chain().focus(null, { scrollIntoView: false }).addRowAfter().run() }}>下行</Button>
                  <Button variant="plain" size="xs" title="在左侧插入一列" tooltipSide="top" onClick={() => { focusEditorWithoutScroll(editor); editor.chain().focus(null, { scrollIntoView: false }).addColumnBefore().run() }}>左列</Button>
                  <Button variant="plain" size="xs" title="在右侧插入一列" tooltipSide="top" onClick={() => { focusEditorWithoutScroll(editor); editor.chain().focus(null, { scrollIntoView: false }).addColumnAfter().run() }}>右列</Button>
                </ToolbarGroup>
                <ToolbarGroup className="border-l border-separator pl-1.5">
                  <IconButton
                    size="xs"
                    label="当前行上移"
                    tooltipSide="top"
                    onClick={() => {
                      if (!moveTableRow(editor, 'up')) {
                        onToastRef.current?.('当前行已在顶部或不支持移动（表头行固定在首行）', 'info')
                      }
                    }}
                  >
                    <ArrowUp strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    label="当前行下移"
                    tooltipSide="top"
                    onClick={() => {
                      if (!moveTableRow(editor, 'down')) {
                        onToastRef.current?.('当前行已在底部或表头行不可下移', 'info')
                      }
                    }}
                  >
                    <ArrowDown strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    label="当前列左移"
                    tooltipSide="top"
                    onClick={() => {
                      if (!moveTableColumn(editor, 'left')) {
                        onToastRef.current?.('当前列已在最左侧', 'info')
                      }
                    }}
                  >
                    <ArrowLeft strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    label="当前列右移"
                    tooltipSide="top"
                    onClick={() => {
                      if (!moveTableColumn(editor, 'right')) {
                        onToastRef.current?.('当前列已在最右侧', 'info')
                      }
                    }}
                  >
                    <ArrowRight strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    label="按当前列排序（自动识别数字/中文，总计行固定在底部）"
                    tooltipSide="top"
                    onClick={() => {
                      const dir = sortTableByActiveColumn(editor)
                      if (dir) {
                        onToastRef.current?.(
                          dir === 'asc' ? '已按当前列升序排列' : '已按当前列降序排列',
                          'success'
                        )
                      } else {
                        onToastRef.current?.('至少需要 2 行数据才可排序', 'info')
                      }
                    }}
                  >
                    <ArrowUpDown strokeWidth={1.75} />
                  </IconButton>
                </ToolbarGroup>
                <ToolbarGroup className="border-l border-separator pl-1.5">
                  {TABLE_ALIGNMENTS.map(({ value, label, Icon }) => (
                    <IconButton key={value} size="xs" label={label} tooltipSide="top" active={tableAlign === value} onClick={() => {
                      const next = tableAlign === value ? null : value
                      if (setTableColumnAlignment(editor, next)) setTableAlign(next)
                    }}>
                      <Icon strokeWidth={1.75} />
                    </IconButton>
                  ))}
                  <TextColorPopover
                    size="xs"
                    label="单元格文字与底色"
                    tooltipSide="top"
                    bgMode="cell"
                    activeFg={activeFormat.textColor}
                    activeBg={activeFormat.cellBg}
                    onSelectFg={(color) => applyTextColor(editor, color, { preferTableCell: true })}
                    onSelectBg={(bg) => applyTextBackground(editor, bg, { preferTableCell: true })}
                  />
                </ToolbarGroup>
                <ToolbarGroup className="border-l border-separator pl-1.5">
                  <IconButton
                    size="xs"
                    label="复制表格（可直接粘贴到 Excel / 飞书）"
                    tooltipSide="top"
                    onClick={() => {
                      const model = extractActiveTableExportModel(editor.state)
                      if (!model) return
                      void copyTableForSpreadsheet(model).then((ok) => {
                        onToastRef.current?.(
                          ok ? '已复制表格，可直接粘贴到 Excel / 飞书' : '复制表格失败',
                          ok ? 'success' : 'error'
                        )
                      })
                    }}
                  >
                    <Copy strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    label="复制表格为高清图片（可直接粘贴发微信）"
                    tooltipSide="top"
                    onClick={() => {
                      const model = extractActiveTableExportModel(editor.state)
                      if (!model) return
                      void copyTableAsCardImage(model).then((ok) => {
                        onToastRef.current?.(
                          ok ? '已复制表格高清卡片图，可直接粘贴发微信' : '生成表格图片失败',
                          ok ? 'success' : 'error'
                        )
                      })
                    }}
                  >
                    <ImageIcon strokeWidth={1.75} />
                  </IconButton>
                </ToolbarGroup>
                <ToolbarGroup className="border-l border-separator pl-1.5">
                  <Button variant="danger" size="xs" title="删除当前行" tooltipSide="top" onClick={() => { focusEditorWithoutScroll(editor); editor.chain().focus(null, { scrollIntoView: false }).deleteRow().run() }}>删行</Button>
                  <Button variant="danger" size="xs" title="删除当前列" tooltipSide="top" onClick={() => { focusEditorWithoutScroll(editor); editor.chain().focus(null, { scrollIntoView: false }).deleteColumn().run() }}>删列</Button>
                  <IconButton size="xs" label="删除表格" tooltipSide="top" danger onClick={() => { focusEditorWithoutScroll(editor); editor.chain().focus(null, { scrollIntoView: false }).deleteTable().run() }}>
                    <Trash2 strokeWidth={1.75} />
                  </IconButton>
                </ToolbarGroup>
                <ToolbarGroup className="border-l border-separator pl-1.5">
                  <IconButton size="xs" label="在表格后继续编辑" tooltipSide="top" onClick={() => handleContainerModEnter(editor)}>
                    <CornerDownLeft strokeWidth={1.75} />
                  </IconButton>
                  <IconButton size="xs" label="新建表格" tooltipSide="top" onClick={onOpenTableModal}>
                    <Plus strokeWidth={1.75} />
                  </IconButton>
                </ToolbarGroup>
                {tableSummary && (
                  <ToolbarGroup className="border-l border-separator pl-1.5">
                    <Button
                      variant="secondary"
                      size="xs"
                      type="button"
                      title={`已选 ${tableSummary.cellCount} 格（含 ${tableSummary.numericCount} 项数值）\n合计：${tableSummary.formattedSum} · 均值：${tableSummary.formattedAvg}\n点击复制合计`}
                      tooltipSide="top"
                      onClick={() => {
                        void copyTextToClipboard(tableSummary.formattedSum).then((ok) => {
                          if (ok) {
                            onToastRef.current?.(
                              `已复制合计：${tableSummary.formattedSum}（均值 ${tableSummary.formattedAvg} · ${tableSummary.numericCount} 项）`,
                              'success'
                            )
                          }
                        })
                      }}
                      className="font-mono text-accent tabular-nums"
                    >
                      <span>Σ {tableSummary.formattedSum}</span>
                    </Button>
                  </ToolbarGroup>
                )}
              </div>,
              document.body
            )}

          <BlockHandle
            editor={editor}
            editable={canEdit}
            disabled={!canEdit || Boolean(slashMenu || wikiMenu || linkPopover || bubblePos)}
            onCreateReminderFromText={
              canEdit && !note.isLocked && note.noteKind !== 'secret'
                ? onCreateReminderFromText
                : undefined
            }
          />
          <SlashMenu menu={slashMenu} groups={slashGroups} menuRef={slashMenuElRef}
            renderIcon={(command) => command.icon} onSelect={executeSlashItem}
            onHoverIdx={(index) => setSlashMenu((previous) => previous ? { ...previous, activeIdx: index } : null)} />

          {/* Floating `[[` WikiLink Autocomplete Menu Portal (z-51) */}
          {wikiMenu &&
            filteredWikiItems.length > 0 &&
            createPortal(
              <div
                ref={wikiMenuElRef}
                style={{
                  left: `${Math.max(8, Math.min(wikiMenu.x, window.innerWidth - 296))}px`,
                  top: `${Math.max(8, Math.min(wikiMenu.y, window.innerHeight - 296))}px`,
                  visibility: 'hidden'
                }}
                onMouseDown={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                }}
                onClick={(e) => e.stopPropagation()}
                className="mv-wiki-menu mv-thin-scroll fixed z-editor-popover w-72 max-h-72 overflow-y-auto rounded-xl mv-glass border border-separator-strong p-1.5 mv-animate-in"
              >
                <div className="px-2 py-1 text-caption font-medium text-secondary flex items-center justify-between">
                  <span className="inline-flex items-center gap-1">
                    <FileSymlink className="w-3 h-3 text-accent" strokeWidth={1.75} />
                    <span>{wikiMenu.query.includes('#') ? '选择目标章节' : '双链引用笔记（输入 # 选章节）'}</span>
                  </span>
                  <span className="font-mono text-tertiary">↑↓ · ↵</span>
                </div>
                {filteredWikiItems.map((item, idx) => {
                  const isActive = idx === clampedWikiIdx
                  return (
                    <button data-composite-row
                      data-wiki-active={isActive || undefined}
                      key={item.id ?? `new-${item.title}`}
                      type="button"
                      onMouseEnter={() =>
                        setWikiMenu((prev) => (prev ? { ...prev, activeIdx: idx } : null))
                      }
                      onClick={() => executeWikiItem(item.title)}
                      className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-md text-left transition-colors ${
                        isActive ? 'bg-selected text-primary' : 'text-primary hover:bg-subtle'
                      }`}
                    >
                      <span
                        className={`w-6 h-6 rounded-sm flex items-center justify-center shrink-0 transition-colors ${
                          isActive || item.isNew
                            ? 'bg-accent-soft text-accent'
                            : 'bg-subtle text-secondary'
                        }`}
                      >
                        {item.isNew ? (
                          <Plus className="w-3.5 h-3.5" strokeWidth={2} />
                        ) : item.isSection ? (
                          <span className="text-caption font-mono font-semibold">#</span>
                        ) : (
                          <FileSymlink className="w-3.5 h-3.5" strokeWidth={1.75} />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-body font-medium truncate">
                          {item.isNew
                            ? `+ 新建「${item.displayLabel ?? item.title}」`
                            : item.displayLabel ?? item.title}
                        </span>
                        <span className="block text-caption text-secondary truncate">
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
                  left: `${Math.max(168, Math.min(linkPopover.x, window.innerWidth - 168))}px`,
                  top: `${Math.max(8, Math.min(linkPopover.y, window.innerHeight - 60))}px`,
                  transform: 'translateX(-50%)',
                  visibility: 'hidden'
                }}
                className="mv-link-popover fixed z-editor-popover px-2.5 py-2 rounded-xl mv-glass border border-separator-strong flex items-center gap-1.5 mv-animate-in"
              >
                {linkPopover.editing && editor && canEdit ? (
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
                          focusEditorWithoutScroll(editor)
                        }
                      }}
                      placeholder="https://example.com"
                      className="w-56 h-7 px-2 rounded-sm border border-accent bg-window text-footnote text-primary focus:outline-none select-text"
                    />
                    <Button variant="primary" size="sm"
                      type="button"
                      aria-label="确认链接"
                      onClick={applyLink}
                    >
                      <Check className="w-3.5 h-3.5" strokeWidth={2} />
                      <span>确定</span>
                    </Button>
                    <IconButton size="sm"
                      type="button"
                      label="取消"
                      onClick={() => {
                        setLinkPopover(null)
                        focusEditorWithoutScroll(editor)
                      }}
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  </>
                ) : (
                  <>
                    <span className="max-w-[200px] truncate text-caption text-secondary">
                      {linkPopover.href}
                    </span>
                    {linkPopover.href.startsWith('#') && (
                      <Button variant="plain" size="xs"
                        type="button"
                        onClick={() => {
                          let raw = linkPopover.href.slice(1)
                          try {
                            raw = decodeURIComponent(raw)
                          } catch {
                            // keep raw
                          }
                          if (!jumpToHeadingSlug(raw)) {
                            onToastRef.current('未找到对应标题，可执行「更新目录」同步最新标题', 'info')
                          }
                          setLinkPopover(null)
                        }}
                      >
                        <ArrowDownRight className="w-3 h-3" strokeWidth={1.75} />
                        <span>跳转</span>
                      </Button>
                    )}
                    {linkPopover.inAutoToc && editor && canEdit && (
                      <Button variant="plain" size="xs"
                        type="button"
                        onClick={() => {
                          const res = runRichToc('update')
                          setLinkPopover(null)
                          if (res.status === 'updated') {
                            onToastRef.current(`已更新目录（共 ${res.count} 项）`, 'success')
                          } else if (res.status === 'no-headings') {
                            onToastRef.current('当前文档还没有标题（# / ##），无法更新目录', 'info')
                          }
                        }}
                      >
                        <RefreshCw className="w-3 h-3" strokeWidth={1.75} />
                        <span>更新目录</span>
                      </Button>
                    )}
                    {/^(https?:\/\/|mailto:)/i.test(linkPopover.href) && (
                      <Button variant="plain" size="xs"
                        type="button"
                        onClick={() => {
                          window.open(linkPopover.href, '_blank')
                          setLinkPopover(null)
                        }}
                      >
                        <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                        <span>打开</span>
                      </Button>
                    )}
                    {editor && canEdit && (
                      <>
                        <Button variant="plain" size="xs"
                          type="button"
                          onClick={() =>
                            setLinkPopover((p) => (p ? { ...p, editing: true } : null))
                          }
                        >
                          <Pencil className="w-3 h-3" strokeWidth={1.75} />
                          <span>编辑</span>
                        </Button>
                        <Button variant="danger" size="xs"
                          type="button"
                          onClick={() => {
                            if (editor.isDestroyed || !getMountedEditorView(editor)) return
                            if (typeof linkPopover.pos === 'number') {
                              const clampedPos = Math.max(0, Math.min(linkPopover.pos, editor.state.doc.content.size))
                              editor.commands.setTextSelection(clampedPos)
                            }
                            editor.chain().focus().extendMarkRange('link').unsetLink().run()
                            setLinkPopover(null)
                          }}
                        >
                          <Link2Off className="w-3 h-3" strokeWidth={1.75} />
                          <span>移除</span>
                        </Button>
                      </>
                    )}
                  </>
                )}
              </div>,
              document.body
            )}

          {/* Inline WikiLink Prompt with Live Suggestions (z-70) */}
          <Sheet open={wikiPromptOpen} title="插入双链笔记" size="sm" hideHeader onClose={() => { setWikiPromptOpen(false); focusEditorWithoutScroll(editor) }}>
                <div className="p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-headline text-primary">插入双链笔记</div>
                    <span className="text-caption text-tertiary">支持正文输入 [[ 自动联想</span>
                  </div>
                  <TextField
                    aria-label="双链笔记标题"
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
                        focusEditorWithoutScroll(editor)
                      }
                    }}
                    placeholder="搜索已有笔记或输入新标题…"
                  />
                  {promptWikiItems.length > 0 && (
                    <div className="max-h-52 overflow-y-auto space-y-0.5 rounded-lg border border-separator bg-window/70 p-1">
                      {promptWikiItems.map((item, idx) => {
                        const active = idx === Math.min(wikiPromptIdx, promptWikiItems.length - 1)
                        return (
                          <button data-composite-row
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
                              active ? 'bg-selected text-primary' : 'text-primary hover:bg-subtle'
                            }`}
                          >
                            <FileSymlink
                              className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-accent' : 'text-tertiary'}`}
                              strokeWidth={1.75}
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block text-footnote font-medium truncate">
                                {item.isNew
                                  ? `新建双链「${item.displayLabel ?? item.title}」`
                                  : item.isSection
                                    ? `# ${item.displayLabel ?? item.title}`
                                    : item.displayLabel ?? item.title}
                              </span>
                              <span className="block text-caption text-tertiary truncate">
                                {item.summary}
                              </span>
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="secondary"
                      onClick={() => { setWikiPromptOpen(false); focusEditorWithoutScroll(editor) }}
                    >
                      取消
                    </Button>
                    <Button
                      variant="primary"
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
                    >
                      插入
                    </Button>
                  </div>
                </div>
          </Sheet>
          <TablePasteBanner
            banner={tablePasteBanner}
            onToggleHeader={() =>
              setTablePasteBanner((prev) => (prev ? { ...prev, hasHeader: !prev.hasHeader } : null))
            }
            onConvert={() => {
              const banner = tablePasteBannerRef.current
              setTablePasteBanner(null)
              if (
                !editor ||
                !banner ||
                editor.isDestroyed ||
                loadedNoteIdRef.current !== banner.noteId ||
                editor.state.doc !== banner.docRef
              ) {
                return
              }
              if (exceedsRichTableLimit(banner.rows, banner.cols)) {
                onToastRef.current(
                  `表格超过富文本安全上限（${RICH_TABLE_MAX_ROWS} 行 / ${RICH_TABLE_MAX_CELLS} 单元格），已保留原文本防卡顿`,
                  'info'
                )
                return
              }
              try {
                const { markdown } = convertTabularPasteToMarkdown(
                  banner.rawText,
                  banner.hasHeader,
                  'tsv'
                )
                const tableHtml = markdownToTiptapHtml(markdown).trim()
                editor
                  .chain()
                  .focus()
                  .insertContentAt({ from: banner.from, to: banner.to }, tableHtml)
                  .run()
              } catch (err) {
                onToastRef.current(err instanceof Error ? err.message : '转换表格失败', 'error')
              }
            }}
            onDismiss={() => setTablePasteBanner(null)}
          />
          <PasteProgressOverlay
            progress={pasteProgress}
            onCancel={() => cancelActiveLargePaste(true)}
          />
        </div>
        </EditorEditableContext.Provider>
        </EditorNoteIdContext.Provider>
      </EditorThemeContext.Provider>
    )
  }
))
RichMarkdownEditor.displayName = 'RichMarkdownEditor'

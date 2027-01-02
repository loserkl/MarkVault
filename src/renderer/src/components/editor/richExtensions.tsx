import { Button, formatShortcut, IconButton } from '../../ui'
import { TagPill } from '../../ui'
import type { WikiLinkPreview } from '@shared/types'
import { formatWikiLinkDisplay, parseWikiLinkRaw } from '@shared/wikiLinks'
import type { CompiledAutoNoteLinkMatcher } from '@shared/autoNoteLinks'
import {
  CODE_BLOCK_BACKTICK_INPUT_REGEX,
  CODE_BLOCK_TILDE_INPUT_REGEX,
  isMarkdownFenceLanguage
} from '@shared/markdownFence'
import { fetchCachedFolders, fetchWikiPreview } from '../../utils/wikiPreviewCache'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import React, { createContext, lazy, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Mark, Node, Extension, mergeAttributes, nodeInputRule, textblockTypeInputRule } from '@tiptap/core'
import {
  normalizeNoteColorValue,
  resolveNoteBgColor,
  resolveNoteFgColor
} from '@shared/noteColors'
import { Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView as PmEditorView } from '@tiptap/pm/view'
import { computeFoldedBlocks, findHeadingSectionEndIndex } from '../../utils/headingFold'
import StarterKit from '@tiptap/starter-kit'
import Blockquote from '@tiptap/extension-blockquote'
import CodeBlock from '@tiptap/extension-code-block'
import HardBreak from '@tiptap/extension-hard-break'
import Highlight from '@tiptap/extension-highlight'
import Image from '@tiptap/extension-image'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import { NoteTable } from './noteTable'
import { Placeholder } from '@tiptap/extensions'
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps
} from '@tiptap/react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  FileCode2,
  FileSymlink,
  Info,
  Lightbulb,
  AlertCircle,
  AlertTriangle,
  OctagonAlert,
  Trash2,
  Maximize2,
  Minimize2,
  Pencil,
  PenTool,
  Wand2,
  WrapText,
  CornerDownLeft,
  Braces,
  Activity,
  AlignLeft,
  AlignCenter,
  AlignRight,
  ArrowLeftRight,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  ScanText,
  Sparkles,
  Workflow,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import { copyNoteImageToClipboard, ocrNoteImageOffline } from '../../utils/noteImageActions'
import { copyCodeBlockAsPng } from '../../utils/codeCardShare'
import { compileFindRegex, findMatchesInTextNode } from './findMatchEngine'
import type { NoteSummary } from '@shared/types'
import { formatRelativeTime } from '../../utils/format'
import { LARGE_CODE_BLOCK_CLAMP_LINES } from '../../utils/largePasteGuard'
import { getSyncFlowchartSvg, renderMermaidSvg } from '../../utils/mermaidRenderer'
import {
  copyMermaidDiagramAsPng,
  parseMermaidSvgDimensions,
  scopeMermaidSvgIds
} from '../../utils/mermaidExport'
import type { MermaidLightboxPayload } from './MermaidLightboxModal'
import { getLoadedKatex, loadKatex } from '../../utils/katexLoader'
import { DropdownSelect, SatinCollapse, type DropdownOption } from '../../ui'
import {
  computeAutoFlowLayout,
  DEFAULT_STARTER_FLOWCHART_CODE,
  parseMermaidFlowchart,
  serializeFlowchartToMermaid
} from '../../utils/flowchartCodec'
const FlowchartCanvasModal = lazy(() =>
  import('./FlowchartCanvasModal').then((m) => ({ default: m.FlowchartCanvasModal }))
)
const LazyImageAnnotateModal = lazy(() =>
  import('./ImageAnnotateModal').then((m) => ({ default: m.ImageAnnotateModal }))
)
import {
  CODE_LANGUAGES,
  detectCodeLanguage,
  normalizeCodeLanguage
} from './lowlightSetup'
import { createCodeHighlightPlugin } from './codeHighlightPlugin'
import { formatCode } from './codeFormatter'
import { useNodeViewDraftInput } from './nodeViewDraft'
import { continueAfterNode, getMountedEditorView, UnifiedBlockKeymapExtension } from './blockKeymap'
import { ActiveBlockFocusExtension, activeBlockFocusPluginKey } from './activeBlockFocus'

export { activeBlockFocusPluginKey }
import {
  type CalloutKind,
  resolveVaultAssetUrl,
  stripVaultAssetPrefix
} from './markdownBridge'

export const EditorThemeContext = createContext<boolean>(false)
export const EditorEditableContext = createContext<boolean>(true)
export const EditorNoteIdContext = createContext<string>('')

export interface RichEditorCallbacks {
  onOpenWikiLink: (title: string) => void
  onOpenImageLightbox: (src: string) => void
  onOpenMermaidLightbox?: (payload: MermaidLightboxPayload) => void
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
  getAutoNoteLinkMatcher?: () => CompiledAutoNoteLinkMatcher | null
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
  wholeWord: boolean
  useRegex: boolean
  regexError: string | null
  activeIndex: number
  matches: Array<{ from: number; to: number }>
  truncated: boolean
  decorations: DecorationSet
}

export const MAX_FIND_MATCHES = 10_000
const MAX_DECORATED_MATCHES = 500
const REGEX_SCAN_BUDGET_MS = 120

export const findHighlightPluginKey = new PluginKey<FindPluginState>('mvFindHighlight')

function buildWindowedFindDecorations(
  doc: import('@tiptap/pm/model').Node,
  matches: Array<{ from: number; to: number }>,
  activeIndex: number
): DecorationSet {
  if (matches.length === 0) return DecorationSet.empty
  const half = Math.floor(MAX_DECORATED_MATCHES / 2)
  let winStart = Math.max(0, activeIndex - half)
  const winEnd = Math.min(matches.length, winStart + MAX_DECORATED_MATCHES)
  if (winEnd - winStart < MAX_DECORATED_MATCHES) {
    winStart = Math.max(0, winEnd - MAX_DECORATED_MATCHES)
  }
  const decos: Decoration[] = []
  for (let i = winStart; i < winEnd; i++) {
    const m = matches[i]
    decos.push(
      Decoration.inline(m.from, m.to, {
        class: i === activeIndex ? 'mv-find-match mv-find-match-active' : 'mv-find-match'
      })
    )
  }
  return DecorationSet.create(doc, decos)
}

function resolveFindActiveIndex(
  matches: Array<{ from: number; to: number }>,
  requestedIndex: number,
  nearestFromPos?: number
): number {
  if (matches.length === 0) return 0
  if (typeof nearestFromPos === 'number' && Number.isFinite(nearestFromPos)) {
    for (let i = 0; i < matches.length; i++) {
      if (matches[i].from >= nearestFromPos) return i
    }
    return 0
  }
  return ((requestedIndex % matches.length) + matches.length) % matches.length
}

function computeFindState(
  doc: import('@tiptap/pm/model').Node,
  query: string,
  requestedIndex: number,
  caseSensitive = false,
  wholeWord = false,
  useRegex = false,
  nearestFromPos?: number
): FindPluginState {
  if (!query || (!useRegex && !query.trim())) {
    return {
      query: '',
      caseSensitive,
      wholeWord,
      useRegex,
      regexError: null,
      activeIndex: 0,
      matches: [],
      truncated: false,
      decorations: DecorationSet.empty
    }
  }

  let compiledRegex: RegExp | null = null
  if (useRegex) {
    const compiled = compileFindRegex(query, caseSensitive)
    if (compiled.error) {
      return {
        query,
        caseSensitive,
        wholeWord,
        useRegex,
        regexError: compiled.error,
        activeIndex: 0,
        matches: [],
        truncated: false,
        decorations: DecorationSet.empty
      }
    }
    compiledRegex = compiled.regex
  }

  const matches: Array<{ from: number; to: number }> = []
  let truncated = false
  const deadlineMs = useRegex ? performance.now() + REGEX_SCAN_BUDGET_MS : undefined

  doc.descendants((node, pos) => {
    if (truncated) return false
    if (!node.isText || !node.text) return true
    const remaining = MAX_FIND_MATCHES - matches.length
    if (remaining <= 0) {
      truncated = true
      return false
    }
    const found = findMatchesInTextNode(node.text, {
      query,
      caseSensitive,
      wholeWord,
      useRegex,
      compiledRegex,
      maxRemaining: remaining,
      deadlineMs
    })
    for (const r of found.ranges) {
      matches.push({ from: pos + r.start, to: pos + r.end })
    }
    if (found.truncated) {
      truncated = true
      return false
    }
    return true
  })

  const activeIndex = resolveFindActiveIndex(matches, requestedIndex, nearestFromPos)
  return {
    query,
    caseSensitive,
    wholeWord,
    useRegex,
    regexError: null,
    activeIndex,
    matches,
    truncated,
    decorations: buildWindowedFindDecorations(doc, matches, activeIndex)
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
            wholeWord: false,
            useRegex: false,
            regexError: null,
            activeIndex: 0,
            matches: [],
            truncated: false,
            decorations: DecorationSet.empty
          }),
          apply: (tr, prev, _oldState, newState) => {
            const meta = tr.getMeta(findHighlightPluginKey) as
              | {
                  query?: string
                  activeIndex?: number
                  caseSensitive?: boolean
                  wholeWord?: boolean
                  useRegex?: boolean
                  nearestFromPos?: number
                  refresh?: boolean
                }
              | undefined
            if (meta) {
              const nextQuery = meta.query !== undefined ? meta.query : prev.query
              const nextIndex = meta.activeIndex !== undefined ? meta.activeIndex : prev.activeIndex
              const nextCase =
                meta.caseSensitive !== undefined ? meta.caseSensitive : prev.caseSensitive
              const nextWhole =
                meta.wholeWord !== undefined ? meta.wholeWord : prev.wholeWord
              const nextRegex =
                meta.useRegex !== undefined ? meta.useRegex : prev.useRegex
              const canReuseMatches =
                !meta.refresh &&
                !tr.docChanged &&
                nextQuery === prev.query &&
                nextCase === prev.caseSensitive &&
                nextWhole === prev.wholeWord &&
                nextRegex === prev.useRegex &&
                !prev.regexError &&
                prev.matches.length > 0 &&
                (nextRegex ? nextQuery.length > 0 : nextQuery.trim().length > 0)
              if (canReuseMatches) {
                const activeIndex = resolveFindActiveIndex(
                  prev.matches,
                  nextIndex,
                  meta.nearestFromPos
                )
                return {
                  ...prev,
                  activeIndex,
                  decorations: buildWindowedFindDecorations(newState.doc, prev.matches, activeIndex)
                }
              }
              return computeFindState(
                newState.doc,
                nextQuery,
                nextIndex,
                nextCase,
                nextWhole,
                nextRegex,
                meta.nearestFromPos
              )
            }
            if (tr.docChanged && prev.query) {
              // Map existing highlights in O(1) while typing; view() debounces full re-scan
              return {
                ...prev,
                decorations: prev.decorations.map(tr.mapping, newState.doc),
                needsRefresh: true
              } as FindPluginState & { needsRefresh?: boolean }
            }
            return prev
          }
        },
        view() {
          let timer: number | null = null
          return {
            update(view) {
              const st = findHighlightPluginKey.getState(view.state) as
                | (FindPluginState & { needsRefresh?: boolean })
                | undefined
              if (!st?.needsRefresh || !st.query) return
              if (timer !== null) window.clearTimeout(timer)
              timer = window.setTimeout(() => {
                timer = null
                if (view.isDestroyed) return
                const cur = findHighlightPluginKey.getState(view.state) as
                  | (FindPluginState & { needsRefresh?: boolean })
                  | undefined
                if (!cur?.needsRefresh || !cur.query) return
                view.dispatch(
                  view.state.tr
                    .setMeta(findHighlightPluginKey, { refresh: true })
                    .setMeta('addToHistory', false)
                )
              }, 120)
            },
            destroy() {
              if (timer !== null) window.clearTimeout(timer)
            }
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

// ==================== 0b. Zero-Overhead Heading Section Folding ====================

interface HeadingFoldState {
  collapsedLevels: ReadonlyMap<number, number>
  decorations: DecorationSet
  childCount: number
}

type HeadingFoldMeta =
  | { type: 'toggle'; pos: number }
  | { type: 'fold'; pos: number }
  | { type: 'unfold'; pos: number }
  | { type: 'unfoldEnclosing'; pos: number }
  | { type: 'unfoldAll' }
  | { type: 'clear' }

const EMPTY_FOLD_LEVELS: ReadonlyMap<number, number> = new Map()
const EMPTY_HEADING_FOLD_STATE: HeadingFoldState = {
  collapsedLevels: EMPTY_FOLD_LEVELS,
  decorations: DecorationSet.empty,
  childCount: 0
}

export const headingFoldPluginKey = new PluginKey<HeadingFoldState>('mv-heading-fold')

function getHeadingLevelAtNode(node: { type: { name: string }; attrs?: Record<string, unknown> }): number | null {
  if (node.type.name !== 'heading') return null
  return Math.max(1, Math.min(6, Number(node.attrs?.level) || 1))
}

function buildHeadingFoldState(
  doc: import('@tiptap/pm/model').Node,
  collapsedPositions: ReadonlySet<number>,
  selection: { from: number; to: number } | null,
  skipAutoUnfoldPos: number | null = null
): HeadingFoldState {
  if (collapsedPositions.size === 0) return EMPTY_HEADING_FOLD_STATE

  const blocks: Array<{ pos: number; size: number; level: number | null }> = []
  const posToIndex = new Map<number, number>()
  doc.forEach((child, offset, index) => {
    const level = getHeadingLevelAtNode(child)
    blocks.push({ pos: offset, size: child.nodeSize, level })
    if (level !== null) posToIndex.set(offset, index)
  })

  const foldedIndices = new Set<number>()
  for (const pos of collapsedPositions) {
    const idx = posToIndex.get(pos)
    if (idx !== undefined) foldedIndices.add(idx)
  }
  if (foldedIndices.size === 0) return EMPTY_HEADING_FOLD_STATE

  let computed = computeFoldedBlocks(blocks, foldedIndices)

  // Auto-unfold any collapsed heading whose hidden body now contains the active selection
  // (e.g. keyboard navigation, outline jump, or Cmd+F), unless that heading was just folded manually.
  if (selection && computed.hiddenIndices.size > 0) {
    let removedAny = false
    for (const hIdx of Array.from(foldedIndices)) {
      if (skipAutoUnfoldPos !== null && blocks[hIdx].pos === skipAutoUnfoldPos) continue
      const endIdx = findHeadingSectionEndIndex(blocks, hIdx)
      if (endIdx <= hIdx + 1) continue
      const hiddenStart = blocks[hIdx + 1].pos
      const lastHidden = blocks[endIdx - 1]
      const hiddenEnd = lastHidden.pos + lastHidden.size
      if (
        (selection.from >= hiddenStart && selection.from < hiddenEnd) ||
        (selection.to > hiddenStart && selection.to <= hiddenEnd)
      ) {
        foldedIndices.delete(hIdx)
        removedAny = true
      }
    }
    if (removedAny) {
      if (foldedIndices.size === 0) return EMPTY_HEADING_FOLD_STATE
      computed = computeFoldedBlocks(blocks, foldedIndices)
    }
  }

  if (computed.hiddenCountByHeading.size === 0) return EMPTY_HEADING_FOLD_STATE

  const nextLevels = new Map<number, number>()
  const decos: Decoration[] = []

  for (const [hIdx, hiddenCount] of computed.hiddenCountByHeading) {
    const blk = blocks[hIdx]
    nextLevels.set(blk.pos, blk.level!)
    decos.push(
      Decoration.node(
        blk.pos,
        blk.pos + blk.size,
        {
          class: 'mv-heading-folded',
          'data-mv-fold-pill': `··· ${hiddenCount} 块`
        },
        { foldedHeading: true }
      )
    )
  }

  for (const idx of computed.hiddenIndices) {
    const blk = blocks[idx]
    decos.push(
      Decoration.node(blk.pos, blk.pos + blk.size, { class: 'mv-folded-block' }, { foldedBlock: true })
    )
  }

  return {
    collapsedLevels: nextLevels,
    decorations: DecorationSet.create(doc, decos),
    childCount: doc.childCount
  }
}

function getHeadingSectionByteRange(
  doc: import('@tiptap/pm/model').Node,
  headingPos: number
): { bodyStart: number; bodyEnd: number; headingEnd: number } | null {
  const blocks: Array<{ pos: number; size: number; level: number | null }> = []
  let targetIdx = -1
  doc.forEach((child, offset, index) => {
    const level = getHeadingLevelAtNode(child)
    blocks.push({ pos: offset, size: child.nodeSize, level })
    if (offset === headingPos && level !== null) targetIdx = index
  })
  if (targetIdx < 0) return null
  const endIdx = findHeadingSectionEndIndex(blocks, targetIdx)
  if (endIdx <= targetIdx + 1) return null
  const headingBlk = blocks[targetIdx]
  const lastBlk = blocks[endIdx - 1]
  return {
    headingEnd: headingBlk.pos + headingBlk.size,
    bodyStart: blocks[targetIdx + 1].pos,
    bodyEnd: lastBlk.pos + lastBlk.size
  }
}

export function toggleHeadingFoldAtPos(view: PmEditorView, headingPos: number): boolean {
  const { state } = view
  const foldState = headingFoldPluginKey.getState(state)
  const isCurrentlyFolded = Boolean(foldState?.collapsedLevels.has(headingPos))
  const tr = state.tr.setMeta('addToHistory', false)

  if (isCurrentlyFolded) {
    tr.setMeta(headingFoldPluginKey, { type: 'unfold', pos: headingPos } satisfies HeadingFoldMeta)
    view.dispatch(tr)
    return true
  }

  const range = getHeadingSectionByteRange(state.doc, headingPos)
  if (!range) return false

  // If the cursor is inside the section being folded, move it cleanly to the end of the heading
  // so it never stays hidden inside collapsed content.
  if (state.selection.from >= range.bodyStart && state.selection.from < range.bodyEnd) {
    const safePos = Math.max(headingPos + 1, range.headingEnd - 1)
    tr.setSelection(TextSelection.near(state.doc.resolve(safePos), -1))
  }
  tr.setMeta(headingFoldPluginKey, { type: 'fold', pos: headingPos } satisfies HeadingFoldMeta)
  view.dispatch(tr)
  return true
}

export function unfoldHeadingEnclosingPos(view: PmEditorView, targetPos: number): boolean {
  const foldState = headingFoldPluginKey.getState(view.state)
  if (!foldState || foldState.collapsedLevels.size === 0) return false
  const clamped = Math.max(0, Math.min(targetPos, view.state.doc.content.size))
  if (
    foldState.decorations.find(clamped, clamped, (spec) => spec?.foldedBlock === true).length === 0
  ) {
    return false
  }
  view.dispatch(
    view.state.tr
      .setMeta(headingFoldPluginKey, { type: 'unfoldEnclosing', pos: clamped } satisfies HeadingFoldMeta)
      .setMeta('addToHistory', false)
  )
  return true
}

export function clearAllHeadingFolds(view: PmEditorView): void {
  const foldState = headingFoldPluginKey.getState(view.state)
  if (!foldState || foldState.collapsedLevels.size === 0) return
  view.dispatch(
    view.state.tr
      .setMeta(headingFoldPluginKey, { type: 'clear' } satisfies HeadingFoldMeta)
      .setMeta('addToHistory', false)
  )
}

function isHeadingFoldToggleHit(headingEl: HTMLElement, event: MouseEvent): boolean {
  const rect = headingEl.getBoundingClientRect()
  if (event.clientX >= rect.left - 44 && event.clientX <= rect.left + 2) {
    return true
  }
  if (headingEl.classList.contains('mv-heading-folded') && headingEl.textContent?.trim()) {
    const range = document.createRange()
    range.selectNodeContents(headingEl)
    const textRect = range.getBoundingClientRect()
    if (event.clientX >= textRect.right + 2 && event.clientX <= textRect.right + 128) {
      return true
    }
  }
  return false
}

const HeadingFoldExtension = Extension.create({
  name: 'headingFold',
  addKeyboardShortcuts() {
    return {
      'Mod-Alt-[': () => {
        const view = this.editor.view
        const { state } = view
        const $from = state.selection.$from
        const targetBlockPos = $from.depth >= 1 ? $from.before(1) : 0
        let nearestHeadingPos = -1
        state.doc.forEach((child, offset) => {
          if (offset <= targetBlockPos && child.type.name === 'heading') {
            nearestHeadingPos = offset
          }
        })
        if (nearestHeadingPos < 0) return false
        return toggleHeadingFoldAtPos(view, nearestHeadingPos)
      },
      'Mod-Alt-]': () => {
        const view = this.editor.view
        const { state } = view
        const foldState = headingFoldPluginKey.getState(state)
        if (!foldState || foldState.collapsedLevels.size === 0) return false
        const $from = state.selection.$from
        if ($from.depth >= 1) {
          const blockPos = $from.before(1)
          if (foldState.collapsedLevels.has(blockPos)) {
            return toggleHeadingFoldAtPos(view, blockPos)
          }
        }
        return unfoldHeadingEnclosingPos(view, state.selection.from)
      }
    }
  },
  addProseMirrorPlugins() {
    return [
      new Plugin<HeadingFoldState>({
        key: headingFoldPluginKey,
        state: {
          init: () => EMPTY_HEADING_FOLD_STATE,
          apply(tr, prev, oldState, newState) {
            const meta = tr.getMeta(headingFoldPluginKey) as HeadingFoldMeta | undefined
            // Zero-overhead fast path when nothing is folded (99.9% of typing)
            if (!meta && prev.collapsedLevels.size === 0) return prev
            if (meta?.type === 'clear' || meta?.type === 'unfoldAll') {
              return prev.collapsedLevels.size === 0 ? prev : EMPTY_HEADING_FOLD_STATE
            }

            const mappedLevels = new Map<number, number>()
            let levelsStable = true
            for (const [oldPos, oldLevel] of prev.collapsedLevels) {
              const res = tr.mapping.mapResult(oldPos, 1)
              if (res.deleted) {
                levelsStable = false
                continue
              }
              const node = newState.doc.nodeAt(res.pos)
              const nextLevel = node ? getHeadingLevelAtNode(node) : null
              if (nextLevel === null || newState.doc.resolve(res.pos).depth !== 0) {
                levelsStable = false
                continue
              }
              if (nextLevel !== oldLevel) levelsStable = false
              mappedLevels.set(res.pos, nextLevel)
            }

            // Second fast path: typing inside an unfolded paragraph while other headings stay folded.
            // Maps existing DecorationSet in O(k) without walking the document.
            if (!meta && levelsStable && newState.doc.childCount === prev.childCount) {
              const oldTop = oldState.selection.$from.depth >= 1 ? oldState.selection.$from.node(1) : null
              const newTop = newState.selection.$from.depth >= 1 ? newState.selection.$from.node(1) : null
              const editingHeading =
                tr.docChanged && (oldTop?.type.name === 'heading' || newTop?.type.name === 'heading')
              if (!editingHeading) {
                const mappedDecos = tr.docChanged
                  ? prev.decorations.map(tr.mapping, newState.doc)
                  : prev.decorations
                const selHitsFolded =
                  mappedDecos.find(
                    newState.selection.from,
                    newState.selection.to,
                    (spec) => spec?.foldedBlock === true
                  ).length > 0
                if (!selHitsFolded) {
                  if (!tr.docChanged) return prev
                  return {
                    collapsedLevels: mappedLevels,
                    decorations: mappedDecos,
                    childCount: newState.doc.childCount
                  }
                }
              }
            }

            const nextSet = new Set<number>(mappedLevels.keys())
            let skipAutoUnfoldPos: number | null = null

            if (meta?.type === 'toggle') {
              if (nextSet.has(meta.pos)) {
                nextSet.delete(meta.pos)
              } else {
                nextSet.add(meta.pos)
                skipAutoUnfoldPos = meta.pos
              }
            } else if (meta?.type === 'fold') {
              nextSet.add(meta.pos)
              skipAutoUnfoldPos = meta.pos
            } else if (meta?.type === 'unfold') {
              nextSet.delete(meta.pos)
            } else if (meta?.type === 'unfoldEnclosing') {
              const blocks: Array<{ pos: number; size: number; level: number | null }> = []
              const posToIdx = new Map<number, number>()
              newState.doc.forEach((child, offset, index) => {
                const level = getHeadingLevelAtNode(child)
                blocks.push({ pos: offset, size: child.nodeSize, level })
                if (level !== null) posToIdx.set(offset, index)
              })
              for (const hPos of Array.from(nextSet)) {
                const hIdx = posToIdx.get(hPos)
                if (hIdx === undefined) continue
                const endIdx = findHeadingSectionEndIndex(blocks, hIdx)
                if (endIdx <= hIdx + 1) continue
                const hiddenStart = blocks[hIdx + 1].pos
                const lastHidden = blocks[endIdx - 1]
                const hiddenEnd = lastHidden.pos + lastHidden.size
                if (meta.pos >= hiddenStart && meta.pos < hiddenEnd) {
                  nextSet.delete(hPos)
                }
              }
            }

            return buildHeadingFoldState(
              newState.doc,
              nextSet,
              meta?.type === 'unfoldEnclosing' ? null : newState.selection,
              skipAutoUnfoldPos
            )
          }
        },
        props: {
          decorations(state) {
            return headingFoldPluginKey.getState(state)?.decorations ?? DecorationSet.empty
          },
          handleDOMEvents: {
            mousedown(view, event) {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                return false
              }
              const target = event.target as HTMLElement | null
              const headingEl = target?.closest?.('h1, h2, h3, h4, h5, h6') as HTMLElement | null
              if (!headingEl || headingEl.parentElement !== view.dom) return false
              if (!isHeadingFoldToggleHit(headingEl, event)) return false

              let rawPos: number
              try {
                rawPos = view.posAtDOM(headingEl, 0)
              } catch {
                return false
              }
              const clamped = Math.max(0, Math.min(rawPos, view.state.doc.content.size))
              const $pos = view.state.doc.resolve(clamped)
              const hPos = $pos.depth >= 1 ? $pos.before(1) : clamped
              if (view.state.doc.nodeAt(hPos)?.type.name !== 'heading') return false

              if (toggleHeadingFoldAtPos(view, hPos)) {
                event.preventDefault()
                return true
              }
              return false
            }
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

function looksLikeJsonCode(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    if (ch <= 32) {
      continue
    }
    return ch === 123 || ch === 91
  }
  return false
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
    const [copyingCard, setCopyingCard] = useState(false)
    const [copiedCard, setCopiedCard] = useState(false)
    const [formattedState, setFormattedState] = useState(false)
    const [wordWrap, setWordWrap] = useState(false)
    const [expanded, setExpanded] = useState(false)
    const [collapsed, setCollapsed] = useState(false)
    const [editingTitle, setEditingTitle] = useState(false)
    const [titleDraft, setTitleDraft] = useState('')
    const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const copiedCardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const formatTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const mountedRef = useRef(true)

    useEffect(() => {
      mountedRef.current = true
      return () => {
        mountedRef.current = false
        if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
        if (copiedCardTimerRef.current) clearTimeout(copiedCardTimerRef.current)
        if (formatTimerRef.current) clearTimeout(formatTimerRef.current)
      }
    }, [])

    const noteId = useContext(EditorNoteIdContext)
    const isEditable = useContext(EditorEditableContext)
    const isDark = useContext(EditorThemeContext)
    const rawLang = String(node.attrs.language || '').trim()
    const codeTitle = String(node.attrs.title || '').trim()
    const normalizedLang = normalizeCodeLanguage(rawLang)
    const codeText = node.textContent || ''

    const commitTitle = () => {
      const cleaned = titleDraft
        .replace(/[\r\n\t\0-\x1f\x7f"]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120)
      if (cleaned !== codeTitle) {
        updateAttributes({ title: cleaned || null })
      }
      setEditingTitle(false)
    }
    const titleInputRef = useNodeViewDraftInput<HTMLInputElement>(editingTitle, commitTitle)

    useEffect(() => {
      if (!editingTitle || !isEditable) return
      const raf = requestAnimationFrame(() => {
        titleInputRef.current?.focus({ preventScroll: true })
        titleInputRef.current?.select()
      })
      return () => cancelAnimationFrame(raf)
    }, [editingTitle, isEditable, titleInputRef])

    const handleCopyCard = async (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (copyingCard) return
      setCopyingCard(true)
      try {
        const displayLang =
          normalizedLang === 'auto' ? (detectedLang || 'text') : normalizedLang
        const ok = await copyCodeBlockAsPng({
          code: codeText,
          lang: displayLang,
          title: codeTitle,
          isDark
        })
        if (!mountedRef.current) return
        if (ok) {
          setCopiedCard(true)
          if (copiedCardTimerRef.current) clearTimeout(copiedCardTimerRef.current)
          copiedCardTimerRef.current = setTimeout(() => {
            if (mountedRef.current) setCopiedCard(false)
          }, 1500)
          onToast?.('已复制代码卡片图片到剪贴板', 'success')
        } else {
          onToast?.('复制代码图片失败，请重试', 'error')
        }
      } catch (err) {
        if (!mountedRef.current) return
        onToast?.(err instanceof Error ? err.message : '复制代码图片失败', 'error')
      } finally {
        if (mountedRef.current) setCopyingCard(false)
      }
    }
    const lineCount = countLinesFast(codeText)
    const bodyRef = useRef<HTMLDivElement | null>(null)
    const preRef = useRef<HTMLPreElement | null>(null)
    const [exceedsViewport, setExceedsViewport] = useState(false)
    const isLargeBlock = lineCount > LARGE_CODE_BLOCK_CLAMP_LINES

    // Only clamp & show an inner vertical scrollbar when header + code actually exceeds one full screen height.
    useLayoutEffect(() => {
      if (collapsed) {
        setExceedsViewport(false)
        return
      }
      if (isLargeBlock) {
        setExceedsViewport(true)
        return
      }
      if (lineCount < 14 && !wordWrap) {
        setExceedsViewport(false)
        return
      }
      const measure = () => {
        const bodyEl = bodyRef.current
        const preEl = preRef.current
        if (!bodyEl || !preEl) return
        const scrollEl = bodyEl.closest('.mv-rich-scroll') as HTMLElement | null
        const viewportH = scrollEl?.clientHeight || Math.max(400, window.innerHeight - 160)
        const headerH = bodyEl.previousElementSibling instanceof HTMLElement
          ? bodyEl.previousElementSibling.offsetHeight
          : 42
        setExceedsViewport(preEl.scrollHeight + headerH > viewportH)
      }
      measure()
      window.addEventListener('resize', measure, { passive: true })
      return () => window.removeEventListener('resize', measure)
    }, [collapsed, isLargeBlock, lineCount, wordWrap, codeText])

    const canClamp = isLargeBlock || exceedsViewport
    const canExpand = canClamp && lineCount <= 1_500
    const isClamped = canClamp && (!expanded || !canExpand)
    // 超 2,000 行大代码块隐藏左侧行号列（标题栏已展示精确行数），避免 Chromium 在 flex 容器中重复布局数十万字符的行号 DOM
    const showLineGutter = !wordWrap && lineCount <= 2_000

    const gutterLinesText = useMemo(() => {
      if (!showLineGutter) return ''
      const arr = new Array<string>(lineCount)
      for (let i = 0; i < lineCount; i++) arr[i] = String(i + 1)
      return arr.join('\n')
    }, [lineCount, showLineGutter])

    // Debounce 'auto' language detection so typing never runs 29-grammar highlightAuto synchronously in React render
    const [detectedLang, setDetectedLang] = useState<string | null>(null)
    useEffect(() => {
      setWordWrap(false)
      setExpanded(false)
      setCollapsed(false)
      setCopied(false)
      setCopiedCard(false)
      setEditingTitle(false)
      setDetectedLang(null)
    }, [noteId])

    // Auto-unfold if an in-page search (`Mod+F`) or selection jump places the caret inside this folded code block.
    useEffect(() => {
      if (!collapsed || !editor || editor.isDestroyed) return
      const checkSelectionInside = () => {
        const pos = typeof getPos === 'function' ? getPos() : undefined
        if (typeof pos !== 'number') return
        const { from, to } = editor.state.selection
        if (from > pos && to < pos + node.nodeSize) {
          setCollapsed(false)
        }
      }
      editor.on('selectionUpdate', checkSelectionInside)
      return () => {
        editor.off('selectionUpdate', checkSelectionInside)
      }
    }, [collapsed, editor, getPos, node.nodeSize])

    const collapsedPreview = useMemo(() => {
      if (!collapsed) return ''
      const first =
        codeText
          .split('\n')
          .find((line) => line.trim().length > 0)
          ?.trim() ?? ''
      return first.length > 56 ? `${first.slice(0, 56)}…` : first
    }, [collapsed, codeText])
    useEffect(() => {
      if (normalizedLang !== 'auto' || !codeText.trim()) {
        setDetectedLang(null)
        return
      }
      const timer = window.setTimeout(() => {
        const det = detectCodeLanguage(codeText)
        setDetectedLang(det !== 'auto' ? det : null)
      }, 280)
      return () => window.clearTimeout(timer)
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
      void copyTextToClipboard(codeText).then((ok) => {
        if (!ok) return
        setCopied(true)
        if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
        copiedTimerRef.current = setTimeout(() => setCopied(false), 1500)
      })
    }

    const handleFormat = (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (!isEditable) return
      if (codeText.length > 200_000) {
        onToast?.('内容较大，已跳过自动格式化以保持流畅', 'info')
        return
      }
      const pos = typeof getPos === 'function' ? getPos() : undefined
      if (typeof pos !== 'number') return

      const detectedNow = normalizedLang === 'auto' ? detectCodeLanguage(codeText) : null
      const effectiveLang =
        normalizedLang === 'auto'
          ? (detectedNow && detectedNow !== 'auto' ? detectedNow : 'text')
          : normalizedLang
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
      if (normalizedLang === 'auto' && detectedNow && detectedNow !== 'auto') {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, language: detectedNow })
      }
      const view = getMountedEditorView(editor)
      if (!view) return
      view.dispatch(tr)
      if (collapsed) setCollapsed(false)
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
      <NodeViewWrapper className="mv-rich-code-card group relative my-4 rounded-lg border overflow-hidden">
        {/* Clean Modern IDE Header Bar */}
        <div
          contentEditable={false}
          onMouseDown={(e) => e.preventDefault()}
          className={`mv-rich-code-header h-8 flex items-center justify-between gap-2 px-2.5 select-none ${
            collapsed ? '' : 'border-b'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <IconButton
              size="xs"
              type="button"
              label={collapsed ? '展开代码块' : '折叠代码块'}
              aria-expanded={!collapsed}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation()
                setCollapsed((v) => !v)
              }}
            >
              {collapsed ? (
                <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.75} />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
            </IconButton>
            <DropdownSelect
              ariaLabel="选择代码语言"
              readOnly={!isEditable}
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

            {editingTitle && isEditable ? (
              <input
                ref={titleInputRef}
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitTitle()
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    setEditingTitle(false)
                  }
                }}
                placeholder="文件名（如 index.ts）"
                aria-label="代码块文件名"
                className="w-36 h-5 px-1.5 rounded-sm border border-accent bg-window font-mono text-caption text-primary focus:outline-none select-text"
              />
            ) : codeTitle ? (
              isEditable ? (
                <Button
                  variant="plain"
                  size="xs"
                  type="button"
                  title="点击修改文件名（留空清除）"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation()
                    setTitleDraft(codeTitle)
                    setEditingTitle(true)
                  }}
                  className="px-1.5 h-5 rounded-sm bg-subtle text-caption font-mono text-secondary max-w-[220px] truncate shrink-0"
                >
                  <span className="truncate">{codeTitle}</span>
                </Button>
              ) : (
                <span className="inline-flex items-center px-1.5 h-5 rounded-sm bg-subtle text-caption font-mono text-secondary max-w-[220px] truncate shrink-0">
                  {codeTitle}
                </span>
              )
            ) : isEditable ? (
              <IconButton
                size="xs"
                type="button"
                label="设置代码块文件名"
                className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation()
                  setTitleDraft('')
                  setEditingTitle(true)
                }}
              >
                <FileCode2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            ) : null}

            <span
              className={`px-1.5 py-[1px] rounded-sm bg-subtle/80 text-caption font-mono text-tertiary tabular-nums shrink-0 transition-opacity duration-[var(--mv-dur-fast)] ${
                collapsed || copied || copiedCard || formattedState || isLargeBlock
                  ? 'opacity-100'
                  : 'hidden sm:inline opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
              }`}
            >
              {lineCount.toLocaleString('zh-CN')} 行
            </span>

            {collapsed && collapsedPreview && (
              <span
                onClick={(e) => {
                  e.stopPropagation()
                  setCollapsed(false)
                }}
                title="点击展开代码块"
                className="text-caption font-mono text-tertiary truncate cursor-pointer hover:text-secondary"
              >
                {collapsedPreview}
              </span>
            )}
          </div>

          <div
            className={`flex items-center gap-1 shrink-0 transition-opacity duration-[var(--mv-dur-fast)] ${
              collapsed || copied || copiedCard || formattedState || isLargeBlock
                ? 'opacity-100'
                : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
            }`}
          >
            {!collapsed && canExpand && (
              <Button
                variant="plain"
                size="xs"
                type="button"
                title={expanded ? '收起为滚动视口' : '展开全部行'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation()
                  setExpanded((v) => !v)
                }}
              >
                {expanded ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>收起</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>展开</span>
                  </>
                )}
              </Button>
            )}
            {(normalizedLang === 'json' ||
              normalizedLang === 'jsonc' ||
              normalizedLang === 'json5' ||
              (normalizedLang === 'auto' && looksLikeJsonCode(codeText))) && (
              <Button variant="secondary" size="xs"
                type="button"
                title="在 JSON 工具中打开交互式节点树"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation()
                  window.dispatchEvent(
                    new CustomEvent('mv:open-json-tool', {
                      detail: { text: codeText }
                    })
                  )
                }}
              >
                <Braces className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>节点树</span>
              </Button>
            )}
            {['sql', 'mysql', 'postgresql', 'sqlite', 'plsql'].includes(normalizedLang) && (
              <Button
                variant="secondary"
                size="xs"
                type="button"
                title="在 SQL 工作台中打开"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation()
                  window.dispatchEvent(
                    new CustomEvent('mv:open-sql-tool', {
                      detail: { text: codeText }
                    })
                  )
                }}
              >
                <Database className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>SQL 工具</span>
              </Button>
            )}

            {!collapsed && isEditable && (
              <Button
                variant="plain"
                size="xs"
                pressed={formattedState}
                type="button"
                title={`格式化代码 (${formatShortcut('Alt+Shift+F')})`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleFormat}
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
              </Button>
            )}

            {!collapsed && (
              <IconButton
                size="xs"
                type="button"
                active={wordWrap}
                label={wordWrap ? '关闭自动换行' : '开启自动换行'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation()
                  setWordWrap((v) => !v)
                }}
              >
                <WrapText className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}

            {!collapsed && (
              <Button
                variant={copiedCard ? 'primary' : 'plain'}
                size="xs"
                type="button"
                aria-label="复制代码为图片"
                title="生成 2x 高清代码卡片图片并复制到剪贴板（直发微信/飞书不折行）"
                disabled={copyingCard}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => void handleCopyCard(e)}
              >
                {copiedCard ? (
                  <>
                    <Check className="w-3.5 h-3.5 mv-check-pop" strokeWidth={2} />
                    <span>已转图</span>
                  </>
                ) : (
                  <>
                    <ImageIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>转图</span>
                  </>
                )}
              </Button>
            )}

            <Button
              variant={copied ? 'primary' : 'plain'}
              size="xs"
              type="button"
              aria-label="复制代码"
              title="复制代码"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleCopy}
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
            </Button>

            {isEditable && (
              <IconButton size="xs" danger
                type="button"

                label="删除代码块"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation()
                  deleteNode()
                }}
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}
          </div>
        </div>

        {/* Code Body: Single scroll surface on <pre> for compact blocks, or full-screen-height bounded scroll viewport when exceeding one screen */}
        <div
          ref={bodyRef}
          className={
            collapsed
              ? 'hidden'
              : `mv-rich-code-body flex items-stretch ${
                  isClamped
                    ? `mv-rich-code-body-clamped mv-thin-scroll ${wordWrap ? 'mv-rich-code-body-wrap' : ''}`
                    : 'overflow-hidden'
                }`
          }
        >
          {showLineGutter && (
            <div
              contentEditable={false}
              aria-hidden="true"
              onMouseDown={(e) => e.preventDefault()}
              style={{ whiteSpace: 'pre' }}
              className="mv-rich-code-gutter shrink-0 select-none text-right font-mono tabular-nums whitespace-pre"
            >
              {gutterLinesText}
            </div>
          )}

          <pre
            ref={preRef}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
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

        {/* Whisper-thin Hover-Only Exit Pill (opaque on hover/focus-visible so it never obscures typed code) */}
        {isEditable && !collapsed && (
          <Button variant="secondary" size="xs"
            type="button"
            contentEditable={false}
            data-custom-bg-solid="true"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleExitBelow}
            className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 absolute bottom-2 right-2.5 bg-elevated hover:bg-elevated hover:border-accent/50 shadow-card"
          >
            <CornerDownLeft className="w-3 h-3" strokeWidth={1.75} />
            <span>{formatShortcut('Mod+↵')} 跳出</span>
          </Button>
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
    addAttributes() {
      return {
        ...this.parent?.(),
        language: {
          default: this.options.defaultLanguage,
          parseHTML: (element: HTMLElement) => {
            const { languageClassPrefix } = this.options
            if (!languageClassPrefix) return null
            const classNames = [...(element.firstElementChild?.classList || [])]
            const language = classNames
              .filter((className) => className.startsWith(languageClassPrefix))
              .map((className) => className.replace(languageClassPrefix, ''))[0]
            if (!language || isMarkdownFenceLanguage(language)) {
              return null
            }
            return language
          },
          rendered: false
        },
        title: {
          default: null,
          parseHTML: (element: HTMLElement) =>
            element.getAttribute('data-title') ||
            element.firstElementChild?.getAttribute('data-title') ||
            null,
          renderHTML: (attrs: Record<string, unknown>) =>
            typeof attrs.title === 'string' && attrs.title.trim()
              ? { 'data-title': attrs.title.trim() }
              : {}
        }
      }
    },
    addInputRules() {
      return [
        textblockTypeInputRule({
          find: CODE_BLOCK_BACKTICK_INPUT_REGEX,
          type: this.type,
          getAttributes: (match) => ({
            language: match[1] ? match[1].toLowerCase() : null
          })
        }),
        textblockTypeInputRule({
          find: CODE_BLOCK_TILDE_INPUT_REGEX,
          type: this.type,
          getAttributes: (match) => ({
            language: match[1] ? match[1].toLowerCase() : null
          })
        })
      ]
    },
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
              if (node.textContent.length > 200_000) {
                onToast?.('内容较大，已跳过自动格式化以保持流畅', 'info')
                return true
              }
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
                const view = getMountedEditorView(this.editor)
                if (view) {
                  view.dispatch(tr)
                }
              }
              return true
            }
          }
          return false
        }
      }
    },
    addProseMirrorPlugins() {
      const vsCodePlugin = new Plugin({
        key: new PluginKey('codeBlockVSCodeHandler'),
        props: {
          handlePaste: (view, event) => {
            if (!event.clipboardData) return false
            if (this.editor.isActive(this.name)) return false
            const text = event.clipboardData.getData('text/plain')
            const vscode = event.clipboardData.getData('vscode-editor-data')
            if (!text || !vscode) return false
            let language: string | undefined
            try {
              const vscodeData = JSON.parse(vscode) as { mode?: unknown }
              if (typeof vscodeData?.mode === 'string') {
                language = vscodeData.mode.trim().toLowerCase()
              }
            } catch {
              return false
            }
            if (!language || isMarkdownFenceLanguage(language) || language === 'mdx') {
              return false
            }
            const { tr, schema } = view.state
            const textNode = schema.text(text.replace(/\r\n?/g, '\n'))
            tr.replaceSelectionWith(this.type.create({ language }, textNode))
            if (tr.selection.$from.parent.type !== this.type) {
              tr.setSelection(
                TextSelection.near(tr.doc.resolve(Math.max(0, tr.selection.from - 2)))
              )
            }
            tr.setMeta('paste', true)
            view.dispatch(tr)
            return true
          }
        }
      })
      return [vsCodePlugin, createCodeHighlightPlugin(this.name)]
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

const CalloutView: React.FC<NodeViewProps> = React.memo(({ node, updateAttributes, deleteNode, editor, getPos }) => {
  const kind = (CALLOUT_CONFIG[node.attrs.kind as CalloutKind]
    ? node.attrs.kind
    : 'note') as CalloutKind
  const isEditable = useContext(EditorEditableContext)

  return (
    <NodeViewWrapper
      className={`mv-rich-callout mv-rich-callout-${kind} group my-4 rounded-lg px-4 py-3 border border-separator`}
    >
      <div
        contentEditable={false}
        className="flex items-center justify-between gap-2 mb-1.5 select-none"
      >
        <div className="mv-rich-callout-title">
          <DropdownSelect
            ariaLabel="切换提示类型"
            readOnly={!isEditable}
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
            <IconButton size="xs"
              type="button"
              label="在提示卡片后继续编辑"

              onMouseDown={(e) => e.preventDefault()}
              onClick={() => continueAfterNode(editor, getPos())}
            >
              <CornerDownLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
            <IconButton size="xs" danger
              type="button"
              label="删除提示卡片"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation()
                deleteNode()
              }}
              className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
        )}
      </div>
      <NodeViewContent className="mv-rich-callout-body" />
    </NodeViewWrapper>
  )
})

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

const MathBlockView: React.FC<NodeViewProps> = React.memo(({ node, updateAttributes, deleteNode, editor, getPos }) => {
  const noteId = useContext(EditorNoteIdContext)
  const latex = String(node.attrs.latex || '')
  const [editing, setEditing] = useState(!latex.trim())
  const [draft, setDraft] = useState(latex)
  const finishing = useRef(false)
  const katexReady = useKatexReady()

  const isEditable = useContext(EditorEditableContext)

  useEffect(() => {
    setEditing(!latex.trim())
    setDraft(latex)
  }, [noteId])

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
      className="mv-rich-math-card group my-4 rounded-lg border border-separator bg-list overflow-hidden select-none"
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
          <div
            data-custom-bg-solid="true"
            className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 absolute top-2 right-2 flex items-center gap-0.5 rounded-md bg-elevated border border-separator shadow-floating-bar p-0.5 transition-opacity"
          >
            <Button variant="plain" size="xs"
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation()
                setEditing(true)
              }}
            >
              编辑公式
            </Button>
            <Button variant="danger" size="xs"
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation()
                deleteNode()
              }}
            >
              删除
            </Button>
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
            placeholder="输入 LaTeX 公式…"
            className="w-full px-2.5 py-1.5 rounded-md border border-separator-strong bg-list font-mono text-footnote text-primary focus:outline-none focus:border-accent select-text resize-none"
          />
          <div className="flex items-center justify-between">
            <span className="text-caption text-tertiary">{formatShortcut('Mod+↵')} 完成 · Esc 取消</span>
            <div className="flex items-center gap-1.5">
              <Button variant="danger" size="xs"
                type="button"
                onClick={() => deleteNode()}
              >
                删除
              </Button>
              <Button variant="primary" size="xs"
                type="button"
                onClick={() => finish(true)}
              >
                完成
              </Button>
            </div>
          </div>
        </div>
      </SatinCollapse>
    </NodeViewWrapper>
  )
})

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

const MathInlineView: React.FC<NodeViewProps> = React.memo(({ node, updateAttributes, editor, getPos }) => {
  const noteId = useContext(EditorNoteIdContext)
  const latex = String(node.attrs.latex || '')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(latex)
  const finishing = useRef(false)
  const katexReady = useKatexReady()

  const isEditable = useContext(EditorEditableContext)
  useEffect(() => {
    setEditing(false)
    setDraft(latex)
  }, [noteId])
  const save = () => {
    const value = draft.trim()
    if (value && value !== latex) updateAttributes({ latex: value })
  }
  const inputRef = useNodeViewDraftInput<HTMLInputElement>(editing, save)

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

  if (editing && isEditable) {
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
      {isEditable ? (
        <button
          type="button"
          data-composite-row
          aria-label={latex ? `编辑行内公式：${latex}` : '编辑行内公式'}
          onClick={() => {
            setDraft(latex)
            setEditing(true)
          }}
          className="mv-keyboard-focus inline-flex items-baseline rounded-sm px-1 py-0.5 select-none hover:bg-subtle"
        >
          <span dangerouslySetInnerHTML={{ __html: html }} />
        </button>
      ) : (
        <span className="px-1" dangerouslySetInnerHTML={{ __html: html }} />
      )}
    </NodeViewWrapper>
  )
})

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

// ==================== 4. Interactive Visual Flowchart Card (Workflow Canvas + Mermaid Source) ====================

const MERMAID_HEIGHT_CACHE_MAX = 60
const mermaidRenderedHeightCache = new Map<string, number>()

function rememberMermaidHeight(key: string, height: number): void {
  const px = Math.round(height)
  if (!Number.isFinite(px) || px < 64) return
  if (mermaidRenderedHeightCache.has(key)) mermaidRenderedHeightCache.delete(key)
  mermaidRenderedHeightCache.set(key, px)
  if (mermaidRenderedHeightCache.size > MERMAID_HEIGHT_CACHE_MAX) {
    const oldest = mermaidRenderedHeightCache.keys().next().value
    if (oldest !== undefined) mermaidRenderedHeightCache.delete(oldest)
  }
}

function createMermaidBlockView(
  onOpenMermaidLightbox?: (payload: MermaidLightboxPayload) => void,
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
): React.FC<NodeViewProps> {
  const MermaidBlockViewInner: React.FC<NodeViewProps> = React.memo(({
    node,
    updateAttributes,
    deleteNode,
    editor,
    getPos
  }) => {
  const noteId = useContext(EditorNoteIdContext)
  const isDark = useContext(EditorThemeContext)
  const code = String(node.attrs.code || '')
  const [editing, setEditing] = useState(!code.trim())
  const [canvasOpen, setCanvasOpen] = useState(false)
  const [flowAnim, setFlowAnim] = useState(true)
  const [draft, setDraft] = useState(code)
  const [zoom, setZoom] = useState(1)
  const cardScopeSuffixRef = useRef(`card-${Math.random().toString(36).slice(2, 8)}`)
  const initialCached = useMemo(() => {
    const raw = getSyncFlowchartSvg(code, isDark)
    return raw ? scopeMermaidSvgIds(raw, cardScopeSuffixRef.current) : ''
  }, [code, isDark])
  const [svgHtml, setSvgHtml] = useState<string>(initialCached)
  const [renderError, setRenderError] = useState<string | null>(null)
  const [loading, setLoading] = useState<boolean>(!initialCached && Boolean(code.trim()))
  const [copiedKind, setCopiedKind] = useState<'code' | 'png' | null>(null)
  const [copyingPng, setCopyingPng] = useState(false)

  const renderSeqRef = useRef(0)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const finishing = useRef(false)
  const editingRef = useRef(editing)
  editingRef.current = editing

  const isEditable = useContext(EditorEditableContext)
  const activeCode = editing ? draft : code
  const heightCacheKey = `${isDark ? 'd' : 'l'}\0${activeCode.trim()}`
  const cachedHeight = mermaidRenderedHeightCache.get(heightCacheKey)
  const parsedFlow = useMemo(() => parseMermaidFlowchart(activeCode), [activeCode])
  const svgDims = useMemo(
    () => (svgHtml ? parseMermaidSvgDimensions(svgHtml) : null),
    [svgHtml]
  )
  const cardHostRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const [canvasInnerWidth, setCanvasInnerWidth] = useState(0)
  const [hasBeenVisible, setHasBeenVisible] = useState(
    () => Boolean(initialCached) || typeof IntersectionObserver === 'undefined'
  )

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const measure = () => {
      const next = Math.max(0, el.clientWidth - 40)
      setCanvasInnerWidth((prev) => (Math.abs(prev - next) >= 2 ? next : prev))
      if (svgHtml) {
        const h = el.getBoundingClientRect().height
        if (h >= 64) rememberMermaidHeight(heightCacheKey, h)
      }
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [svgHtml, heightCacheKey])

  const baseDisplayWidth = useMemo(() => {
    if (!svgDims) return null
    return canvasInnerWidth > 0 ? Math.min(svgDims.width, canvasInnerWidth) : svgDims.width
  }, [svgDims, canvasInnerWidth])

  const openLightbox = () => {
    if (!svgHtml || !onOpenMermaidLightbox) return
    onOpenMermaidLightbox({
      code: activeCode,
      svgHtml,
      isDark,
      title: '流程图预览',
      onEdit: isEditable
        ? () => {
            if (parseMermaidFlowchart(code)) {
              setCanvasOpen(true)
            } else {
              setEditing(true)
            }
          }
        : undefined
    })
  }

  const handleCopyPng = async () => {
    if (!svgHtml || copyingPng) return
    setCopyingPng(true)
    try {
      const res = await copyMermaidDiagramAsPng({
        rawSvg: svgHtml,
        code: activeCode,
        isDark
      })
      if (res.ok) {
        flashCopied('png')
        onToast?.('已复制图片到剪贴板', 'success')
      } else {
        onToast?.(`复制图片失败：${res.error || '请重试'}`, 'error')
      }
    } finally {
      setCopyingPng(false)
    }
  }

  // Reset transient state synchronously on note switch so Note A's SVG never bleeds into Note B
  const prevNoteIdRef = useRef(noteId)
  useEffect(() => {
    if (prevNoteIdRef.current === noteId) return
    prevNoteIdRef.current = noteId
    const cached = getSyncFlowchartSvg(code, isDark)
    setEditing(!code.trim())
    setDraft(code)
    setZoom(1)
    setSvgHtml(cached ? scopeMermaidSvgIds(cached, cardScopeSuffixRef.current) : '')
    setRenderError(null)
    setLoading(!cached && Boolean(code.trim()))
    setCopiedKind(null)
    setCopyingPng(false)
  }, [noteId, code, isDark])

  useEffect(() => {
    if (hasBeenVisible || editing) return
    const el = cardHostRef.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setHasBeenVisible(true)
      return
    }
    const rect = el.getBoundingClientRect()
    if (rect.height > 0 && rect.top < window.innerHeight + 240 && rect.bottom > -240) {
      setHasBeenVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setHasBeenVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '240px 0px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasBeenVisible, editing])

  useEffect(() => {
    setDraft(code)
  }, [code])

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    }
  }, [])

  // Serialized, theme-reactive, visibility-gated Mermaid SVG rendering with sync cache fast-path & AbortController
  useEffect(() => {
    const syncSvg = activeCode.trim() ? getSyncFlowchartSvg(activeCode, isDark) : undefined
    if (syncSvg) {
      setSvgHtml(scopeMermaidSvgIds(syncSvg, cardScopeSuffixRef.current))
      setRenderError(null)
      setLoading(false)
      return
    }
    if (!hasBeenVisible && !editingRef.current) return
    const seq = ++renderSeqRef.current
    if (!activeCode.trim()) {
      setSvgHtml('')
      setRenderError(null)
      setLoading(false)
      return
    }

    const controller = new AbortController()
    const timer = setTimeout(() => {
      void renderMermaidSvg(activeCode, isDark, controller.signal).then((res) => {
        if (renderSeqRef.current !== seq || controller.signal.aborted) return
        setLoading(false)
        if (res.svg) {
          setSvgHtml(scopeMermaidSvgIds(res.svg, cardScopeSuffixRef.current))
          setRenderError(null)
        } else {
          if (!editingRef.current) setSvgHtml('')
          setRenderError(res.error || '无法解析图表语法，可切回可视化模式或检查连线')
        }
      })
    }, editingRef.current ? 180 : 16)

    return () => {
      renderSeqRef.current++
      controller.abort()
      clearTimeout(timer)
    }
  }, [activeCode, isDark, hasBeenVisible])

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

  const flashCopied = (kind: 'code' | 'png') => {
    setCopiedKind(kind)
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    copiedTimerRef.current = setTimeout(() => setCopiedKind(null), 1500)
  }

  const handleQuickFlipDirection = () => {
    if (!parsedFlow) return
    const nextDirection: 'TD' | 'LR' =
      parsedFlow.direction === 'LR' || parsedFlow.direction === 'RL' ? 'TD' : 'LR'
    const nextLaneOrientation: 'horizontal' | 'vertical' =
      nextDirection === 'LR' ? 'horizontal' : 'vertical'
    const updatedGraph = {
      ...parsedFlow,
      direction: nextDirection,
      subgraphs: parsedFlow.subgraphs?.map((sg) => ({
        ...sg,
        laneOrientation: nextLaneOrientation
      }))
    }
    const nextPositions = parsedFlow.positions ? computeAutoFlowLayout(updatedGraph) : undefined
    const nextCode = serializeFlowchartToMermaid({
      ...updatedGraph,
      ...(nextPositions ? { positions: nextPositions } : {})
    })
    setDraft(nextCode)
    if (!editing) updateAttributes({ code: nextCode })
  }

  const directionLabel = parsedFlow
    ? parsedFlow.direction === 'LR'
      ? '横向'
      : parsedFlow.direction === 'RL'
        ? '反向横'
        : parsedFlow.direction === 'BT'
          ? '自下而上'
          : '纵向'
    : ''

  return (
    <NodeViewWrapper
      ref={cardHostRef}
      contentEditable={false}
      className="mv-rich-mermaid-card group my-4 rounded-xl border border-separator bg-window shadow-xs overflow-hidden select-none"
    >
      <div
        onMouseDown={(e) => e.preventDefault()}
        className="h-9 flex items-center justify-between gap-2 px-3 border-b border-hairline bg-chrome"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Workflow className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span className="text-caption font-semibold text-primary truncate">流程图</span>
          {parsedFlow && (
            <span className="text-caption text-tertiary tabular-nums hidden sm:inline">
              {parsedFlow.nodes.length} 步
              {parsedFlow.subgraphs?.length ? ` · ${parsedFlow.subgraphs.length} 分组` : ''} ·{' '}
              {directionLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Calm hover-revealed secondary controls */}
          <div
            className={`flex items-center gap-0.5 transition-opacity duration-[var(--mv-dur-fast)] ${
              editing || copiedKind
                ? 'opacity-100'
                : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
            }`}
          >
            {parsedFlow && svgHtml && (
              <IconButton
                size="xs"
                type="button"
                active={flowAnim}
                label={flowAnim ? '暂停节点流转动效' : '开启节点流转动效'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setFlowAnim((v) => !v)}
              >
                <Activity className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}
            {isEditable && parsedFlow && (
              <IconButton
                size="xs"
                type="button"
                label={parsedFlow.direction === 'LR' ? '切换为纵向排列' : '切换为横向排列'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleQuickFlipDirection}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}
            {svgHtml && (
              <>
                <IconButton
                  size="xs"
                  type="button"
                  label="缩小预览"
                  disabled={zoom <= 0.5}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.15) * 100) / 100))}
                >
                  <ZoomOut className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                {zoom !== 1 && (
                  <Button
                    size="xs"
                    variant="plain"
                    type="button"
                    className="px-1 font-mono tabular-nums text-caption"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setZoom(1)}
                  >
                    {Math.round(zoom * 100)}%
                  </Button>
                )}
                <IconButton
                  size="xs"
                  type="button"
                  label="放大预览"
                  disabled={zoom >= 3}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.2) * 100) / 100))}
                >
                  <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                {onOpenMermaidLightbox && (
                  <IconButton
                    size="xs"
                    type="button"
                    label="大图查看"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={openLightbox}
                  >
                    <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                )}
                <Button
                  variant={copiedKind === 'png' ? 'primary' : 'plain'}
                  size="xs"
                  type="button"
                  disabled={copyingPng}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleCopyPng()}
                >
                  {copiedKind === 'png' ? (
                    <Check className="w-3 h-3 mv-check-pop" strokeWidth={2} />
                  ) : (
                    <ImageIcon className="w-3 h-3" strokeWidth={1.75} />
                  )}
                  <span>{copiedKind === 'png' ? '已复制图片' : copyingPng ? '复制中…' : '复制图片'}</span>
                </Button>
              </>
            )}
            <IconButton
              size="xs"
              type="button"
              label={copiedKind === 'code' ? '已复制源码' : '复制流程图源码'}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                void copyTextToClipboard(activeCode).then((ok) => {
                  if (ok) flashCopied('code')
                })
              }}
            >
              {copiedKind === 'code' ? (
                <Check className="w-3.5 h-3.5 text-success mv-check-pop" strokeWidth={2} />
              ) : (
                <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
            </IconButton>
          </div>

          {isEditable && (
            <>
              {(parsedFlow || !activeCode.trim()) && (
                <Button
                  variant={canvasOpen ? 'primary' : 'secondary'}
                  size="xs"
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!activeCode.trim()) {
                      setDraft(DEFAULT_STARTER_FLOWCHART_CODE)
                      updateAttributes({ code: DEFAULT_STARTER_FLOWCHART_CODE })
                    }
                    setEditing(false)
                    setCanvasOpen(true)
                  }}
                >
                  <Workflow className="w-3 h-3 text-accent" strokeWidth={1.75} />
                  <span>画布设计</span>
                </Button>
              )}
              <Button
                variant={editing ? 'primary' : 'plain'}
                size="xs"
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (editing) {
                    finish(true)
                  } else {
                    setEditing(true)
                  }
                }}
              >
                {editing ? (
                  <Check className="w-3 h-3" strokeWidth={2} />
                ) : (
                  <Pencil className="w-3 h-3" strokeWidth={1.75} />
                )}
                <span>{editing ? '完成源码' : '编辑源码'}</span>
              </Button>
              <IconButton
                size="xs"
                danger
                type="button"
                label="删除流程图"
                className={
                  editing
                    ? 'opacity-100'
                    : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity'
                }
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => deleteNode()}
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            </>
          )}
        </div>
      </div>

      {/* Rendered Diagram Canvas with subtle dot grid */}
      <div
        ref={canvasRef}
        onMouseDown={(e) => e.preventDefault()}
        style={!svgHtml && cachedHeight ? { minHeight: `${cachedHeight}px` } : undefined}
        className="mv-flow-canvas px-5 py-6 overflow-x-auto mv-thin-scroll"
      >
        {loading && !svgHtml ? (
          <div className="mermaid-loading min-h-[140px] flex items-center justify-center gap-2 text-footnote text-tertiary">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-accent shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>正在绘制流程图…</span>
          </div>
        ) : svgHtml ? (
          <div
            title={!editing && onOpenMermaidLightbox ? '点击放大查看流程图' : undefined}
            role={!editing && onOpenMermaidLightbox ? 'button' : undefined}
            tabIndex={!editing && onOpenMermaidLightbox ? 0 : undefined}
            aria-label={!editing && onOpenMermaidLightbox ? '点击放大查看流程图' : undefined}
            onClick={
              !editing && onOpenMermaidLightbox
                ? (e) => {
                    if (hasActiveDomTextSelection()) return
                    e.stopPropagation()
                    openLightbox()
                  }
                : undefined
            }
            onKeyDown={
              !editing && onOpenMermaidLightbox
                ? (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      openLightbox()
                    }
                  }
                : undefined
            }
            className={`mermaid-block mx-auto ${
              parsedFlow && flowAnim ? 'mv-mermaid-flow-anim' : ''
            } ${
              !editing && onOpenMermaidLightbox ? 'mv-mermaid-clickable' : ''
            } ${zoom !== 1 ? 'mv-mermaid-zoomed max-w-none' : 'w-full max-w-full'}`}
            style={
              zoom !== 1 && baseDisplayWidth
                ? { width: `${Math.max(120, Math.round(baseDisplayWidth * zoom))}px`, maxWidth: 'none' }
                : undefined
            }
            dangerouslySetInnerHTML={{ __html: svgHtml }}
          />
        ) : !renderError ? (
          <div className="mermaid-loading text-center py-6">
            点击右上角「画布设计」拖拽编排，或点击「编辑源码」粘贴 / 由 AI 生成 Mermaid 代码
          </div>
        ) : null}

        {renderError && (
          <pre className="mermaid-error mt-2">图表格式提示：{renderError}</pre>
        )}
      </div>

      <SatinCollapse open={editing && isEditable} unmountOnExit>
        <div className="border-t border-separator bg-window">
          <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-hairline bg-sidebar">
            <span className="text-caption font-medium text-secondary">
              Mermaid 源码（支持直接粘贴或交给 AI 生成）
            </span>
            <div className="flex items-center gap-2">
              {parsedFlow && (
                <Button
                  size="xs"
                  variant="secondary"
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (draft !== code) updateAttributes({ code: draft })
                    setEditing(false)
                    setCanvasOpen(true)
                  }}
                >
                  <Workflow className="w-3 h-3 text-accent" strokeWidth={1.75} />
                  <span>在画布中设计</span>
                </Button>
              )}
              <span className="text-caption text-tertiary hidden sm:inline">
                {formatShortcut('Mod+↵')} 完成 · Esc 取消
              </span>
            </div>
          </div>

          <div className="px-3.5 py-3 space-y-2">
            <textarea
              ref={inputRef}
              aria-label="Mermaid 图表源码"
              rows={7}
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
              placeholder={'flowchart LR\n  N1(["开始"]) --> N2["处理"] --> N3(["完成"])'}
              className="w-full px-3 py-2 rounded-lg border border-separator-strong bg-sidebar font-mono text-footnote text-primary focus:outline-none focus:border-accent select-text leading-relaxed"
            />
          </div>
        </div>
      </SatinCollapse>

      {canvasOpen && isEditable && (
        <Suspense fallback={null}>
          <FlowchartCanvasModal
            open={canvasOpen}
            code={activeCode.trim() ? activeCode : DEFAULT_STARTER_FLOWCHART_CODE}
            onSave={(nextCode) => {
              setDraft(nextCode)
              updateAttributes({ code: nextCode })
            }}
            onClose={() => setCanvasOpen(false)}
            onSwitchToSource={() => {
              setEditing(true)
            }}
          />
        </Suspense>
      )}
    </NodeViewWrapper>
  )
  })
  return MermaidBlockViewInner
}

export function createMermaidBlockExtension(
  onOpenMermaidLightbox?: (payload: MermaidLightboxPayload) => void,
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
) {
  return Node.create({
    name: 'mermaidBlock',
    group: 'block',
    atom: true,
    selectable: true,

    addAttributes() {
      return {
        code: {
          default: DEFAULT_STARTER_FLOWCHART_CODE,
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
      return ReactNodeViewRenderer(createMermaidBlockView(onOpenMermaidLightbox, onToast), {
        stopEvent: stopInteractiveNodeViewEvent
      })
    }
  })
}

export const MermaidBlockExtension = createMermaidBlockExtension()

// ==================== 5. Collapsible Details Block ====================

const DetailsBlockView: React.FC<NodeViewProps> = React.memo(({
  node,
  updateAttributes,
  editor,
  getPos
}) => {
  const noteId = useContext(EditorNoteIdContext)
  const [open, setOpen] = useState(true)
  const storedSummary =
    typeof node.attrs.summary === 'string' ? node.attrs.summary : '点击展开详情'
  const [titleDraft, setTitleDraft] = useState(storedSummary)
  const isEditable = useContext(EditorEditableContext)

  useEffect(() => {
    setOpen(true)
  }, [noteId])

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
    <NodeViewWrapper className="mv-rich-details my-4 rounded-lg border border-separator bg-list/70 overflow-hidden">
      <div
        contentEditable={false}
        className={`flex items-center gap-1.5 px-3 py-2 select-none ${
          open ? 'border-b border-separator/70' : ''
        }`}
      >
        <IconButton size="xs"
          type="button"
          label={open ? '收起详情' : '展开详情'}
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
        >
          <ChevronRight
            className="w-3.5 h-3.5 mv-chevron"
            data-open={open}
            strokeWidth={2}
          />
        </IconButton>
        <input
          readOnly={!isEditable}
          tabIndex={!isEditable ? -1 : undefined}
          value={titleDraft}
          placeholder="输入折叠标题…"
          onChange={(e) => {
            if (!isEditable) return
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
                  const view = getMountedEditorView(editor)
                  if (!view) return
                  const { state } = editor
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
          <IconButton size="xs"
            type="button"
            label="在折叠卡片后继续编辑"

            onMouseDown={(e) => e.preventDefault()}
            onClick={() => continueAfterNode(editor, getPos())}
          >
            <CornerDownLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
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
})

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
  const WikiLinkView: React.FC<NodeViewProps> = React.memo(({ node }) => {
    const rawTitle = String(node.attrs.title || '')
    const parsedTarget = parseWikiLinkRaw(rawTitle)
    const title = parsedTarget.rawTarget
    const displayTitle = formatWikiLinkDisplay(rawTitle)
    const chipRef = useRef<HTMLSpanElement | null>(null)
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const mountedRef = useRef(true)
    const [hoverCard, setHoverCard] = useState<{
      x: number
      y: number
      above: boolean
      loading: boolean
      preview: WikiLinkPreview | null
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

    useEffect(() => {
      if (!hoverCard) return
      const dismiss = () => clearHover()
      window.addEventListener('scroll', dismiss, true)
      window.addEventListener('wheel', dismiss, { passive: true })
      window.addEventListener('keydown', dismiss, true)
      return () => {
        window.removeEventListener('scroll', dismiss, true)
        window.removeEventListener('wheel', dismiss)
        window.removeEventListener('keydown', dismiss, true)
      }
    }, [Boolean(hoverCard)])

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
          if (preview?.folderId) void fetchCachedFolders().then((folders) => {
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
          className="inline-flex items-center gap-1 px-1.5 py-0.5 mx-0.5 rounded-sm bg-accent-soft text-accent text-footnote font-medium cursor-pointer hover:opacity-85 align-baseline select-none transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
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
                    <span className="text-headline font-semibold text-primary line-clamp-1">
                      {hoverCard.preview.title}
                    </span>
                    <span className="text-caption text-tertiary tabular-nums shrink-0">
                      {hoverCard.preview.wordCount} 字
                    </span>
                  </div>
                  {hoverCard.preview.sectionQuery && (
                    <div className="flex items-center gap-1.5 text-caption">
                      <span className="px-1.5 py-0.5 rounded-sm bg-accent-soft text-accent font-medium truncate">
                        # {hoverCard.preview.sectionPath || hoverCard.preview.sectionHeading || hoverCard.preview.sectionQuery}
                      </span>
                      {hoverCard.preview.sectionFound === false && (
                        <span className="text-warning shrink-0">章节未找到</span>
                      )}
                    </div>
                  )}
                  <p className="text-caption text-secondary leading-relaxed line-clamp-3">
                    {hoverCard.preview.sectionQuery
                      ? hoverCard.preview.isLocked && hoverCard.preview.sectionFound === undefined
                        ? '已锁定笔记，解锁后可预览该章节内容'
                        : hoverCard.preview.sectionFound === false
                          ? hoverCard.preview.summary || '目标章节可能已被改名或删除，点击将打开原笔记'
                          : hoverCard.preview.sectionSnippet || '（该章节暂无正文）'
                      : hoverCard.preview.summary || '（空白笔记）'}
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
                  <div className="border-t border-separator pt-2 text-caption text-tertiary">点击或按 ↵ 打开双链笔记</div>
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
  })
  return WikiLinkView
}

export const autoNoteLinkPluginKey = new PluginKey<{
  signature: string
  decorations: DecorationSet
  needsRefresh?: boolean
}>('mvAutoNoteLink')

const AUTO_LINK_SKIP_PARENTS = new Set([
  'codeBlock',
  'mathBlock',
  'mathInline',
  'mermaidBlock',
  'wikiLink',
  'autoTocBlock'
])
const MAX_AUTO_LINK_DECORATIONS = 600

function buildAutoNoteLinkDecorations(
  doc: import('@tiptap/pm/model').Node,
  matcher: CompiledAutoNoteLinkMatcher | null
): DecorationSet {
  if (!matcher || matcher.count === 0) return DecorationSet.empty
  const decos: Decoration[] = []
  doc.descendants((node, pos, parent) => {
    if (decos.length >= MAX_AUTO_LINK_DECORATIONS) return false
    if (AUTO_LINK_SKIP_PARENTS.has(node.type.name)) return false
    if (!node.isText || !node.text) return true
    if (parent && AUTO_LINK_SKIP_PARENTS.has(parent.type.name)) return false
    if (node.marks.some((m) => m.type.name === 'code' || m.type.name === 'link')) return false
    const remaining = MAX_AUTO_LINK_DECORATIONS - decos.length
    const hits = matcher.findMatches(node.text, Math.min(40, remaining))
    for (const hit of hits) {
      const from = pos + hit.start
      const to = pos + hit.end
      decos.push(
        Decoration.inline(from, to, {
          class: 'mv-autolink',
          'data-autolink-title': hit.title,
          title: `点击穿透到笔记：${hit.title}（按住 Option/Alt 点击可编辑文字）`
        })
      )
      if (decos.length >= MAX_AUTO_LINK_DECORATIONS) break
    }
    return false
  })
  return decos.length > 0 ? DecorationSet.create(doc, decos) : DecorationSet.empty
}

export function createAutoNoteLinkExtension(
  onOpenWikiLink: (title: string) => void,
  getMatcher?: () => CompiledAutoNoteLinkMatcher | null
) {
  return Extension.create({
    name: 'mvAutoNoteLink',
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: autoNoteLinkPluginKey,
          state: {
            init: (_config, state) => {
              const matcher = getMatcher?.() ?? null
              return {
                signature: matcher?.signature ?? '',
                decorations: buildAutoNoteLinkDecorations(state.doc, matcher)
              }
            },
            apply: (tr, prev, _oldState, newState) => {
              const meta = tr.getMeta(autoNoteLinkPluginKey) as { refresh?: boolean } | undefined
              if (meta?.refresh) {
                const matcher = getMatcher?.() ?? null
                return {
                  signature: matcher?.signature ?? '',
                  decorations: buildAutoNoteLinkDecorations(newState.doc, matcher)
                }
              }
              if (tr.docChanged) {
                const matcher = getMatcher?.() ?? null
                if (!matcher || matcher.count === 0) {
                  return { signature: '', decorations: DecorationSet.empty }
                }
                return {
                  signature: prev.signature,
                  decorations: prev.decorations.map(tr.mapping, newState.doc),
                  needsRefresh: true
                }
              }
              return prev
            }
          },
          view() {
            let timer: number | null = null
            return {
              update(view) {
                const st = autoNoteLinkPluginKey.getState(view.state)
                if (!st?.needsRefresh) return
                if (timer !== null) window.clearTimeout(timer)
                timer = window.setTimeout(() => {
                  timer = null
                  if (view.isDestroyed) return
                  const cur = autoNoteLinkPluginKey.getState(view.state)
                  if (!cur?.needsRefresh) return
                  view.dispatch(
                    view.state.tr
                      .setMeta(autoNoteLinkPluginKey, { refresh: true })
                      .setMeta('addToHistory', false)
                  )
                }, 140)
              },
              destroy() {
                if (timer !== null) window.clearTimeout(timer)
              }
            }
          },
          props: {
            decorations(state) {
              return autoNoteLinkPluginKey.getState(state)?.decorations ?? DecorationSet.empty
            },
            handleDOMEvents: {
              click(_view, event) {
                if (event.altKey || event.button !== 0) return false
                if (hasActiveDomTextSelection()) return false
                const rawTarget = event.target as globalThis.Node | null
                const targetEl =
                  rawTarget instanceof HTMLElement ? rawTarget : rawTarget?.parentElement ?? null
                const autoLinkEl = targetEl?.closest<HTMLElement>('.mv-autolink[data-autolink-title]')
                if (!autoLinkEl) return false
                const title = autoLinkEl.getAttribute('data-autolink-title')?.trim()
                if (!title) return false
                event.preventDefault()
                event.stopPropagation()
                onOpenWikiLink(title)
                return true
              }
            }
          }
        })
      ]
    }
  })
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
  onOpenImageLightbox: (src: string) => void,
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
): React.FC<NodeViewProps> => {
  const VaultImageView: React.FC<NodeViewProps> = React.memo(({
    editor,
    getPos,
    node,
    updateAttributes,
    deleteNode,
    selected
  }) => {
    const rawSrc = String(node.attrs.rawSrc || node.attrs.src || '')
    const resolvedSrc = resolveVaultAssetUrl(rawSrc)
    const rawAlt = String(node.attrs.alt || '')
    const widthAttr = sanitizeImageWidthAttr(
      typeof node.attrs.width === 'string' ? node.attrs.width : null
    )
    const activeWidth = widthAttr
    const noteId = useContext(EditorNoteIdContext)
    const alignment = ['left', 'center', 'right'].includes(node.attrs.alignment) ? node.attrs.alignment : null
    const isEditable = useContext(EditorEditableContext)

    const [editingCaption, setEditingCaption] = useState(false)
    const [annotating, setAnnotating] = useState(false)
    const [captionDraft, setCaptionDraft] = useState(rawAlt)
    const [dragWidthPct, setDragWidthPct] = useState<number | null>(null)
    const [copyingImg, setCopyingImg] = useState(false)
    const [copiedImg, setCopiedImg] = useState(false)
    const [ocrBusy, setOcrBusy] = useState(false)
    const [ocrResult, setOcrResult] = useState<string | null>(null)
    const resizeCleanupRef = useRef<(() => void) | null>(null)
    const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const mountedRef = useRef(true)

    useEffect(() => {
      mountedRef.current = true
      return () => {
        mountedRef.current = false
        resizeCleanupRef.current?.()
        if (copyResetTimerRef.current) clearTimeout(copyResetTimerRef.current)
      }
    }, [])

    const commitCaption = () => {
      const next = captionDraft.trim()
      updateAttributes({ alt: next })
      setEditingCaption(false)
    }
    const captionInputRef = useNodeViewDraftInput<HTMLInputElement>(editingCaption, commitCaption)

    useEffect(() => {
      setEditingCaption(false)
      setAnnotating(false)
      setDragWidthPct(null)
      setCopiedImg(false)
      setOcrBusy(false)
      setOcrResult(null)
      resizeCleanupRef.current?.()
    }, [noteId])

    const handleCopyImage = async (e: React.MouseEvent) => {
      e.stopPropagation()
      if (!resolvedSrc || copyingImg) return
      setCopyingImg(true)
      try {
        const ok = await copyNoteImageToClipboard(resolvedSrc)
        if (!mountedRef.current) return
        if (ok) {
          setCopiedImg(true)
          if (copyResetTimerRef.current) clearTimeout(copyResetTimerRef.current)
          copyResetTimerRef.current = setTimeout(() => {
            if (mountedRef.current) setCopiedImg(false)
          }, 1500)
          onToast?.('已复制图片到剪贴板', 'success')
        } else {
          onToast?.('复制图片失败，请重试', 'error')
        }
      } catch (err) {
        if (!mountedRef.current) return
        onToast?.(err instanceof Error ? err.message : '复制图片失败', 'error')
      } finally {
        if (mountedRef.current) setCopyingImg(false)
      }
    }

    const handleOfflineOcr = async (e: React.MouseEvent) => {
      e.stopPropagation()
      if (!resolvedSrc || ocrBusy) return
      setOcrBusy(true)
      try {
        const text = await ocrNoteImageOffline(resolvedSrc)
        if (!mountedRef.current) return
        if (!text) {
          setOcrResult(null)
          onToast?.('未在图片中识别到文字', 'info')
          return
        }
        setOcrResult(text)
        onToast?.(`离线 OCR 已提取 ${text.length} 字并复制到剪贴板`, 'success')
      } catch (err) {
        if (!mountedRef.current) return
        onToast?.(err instanceof Error ? err.message : '离线 OCR 识别失败', 'error')
      } finally {
        if (mountedRef.current) setOcrBusy(false)
      }
    }

    const handleInsertOcrBelow = (e: React.MouseEvent) => {
      e.stopPropagation()
      if (!isEditable || !ocrResult?.trim() || editor.isDestroyed) return
      const pos = typeof getPos === 'function' ? getPos() : undefined
      if (typeof pos !== 'number') return
      const { doc, schema } = editor.state
      const paragraphType = schema.nodes.paragraph
      if (!paragraphType) return
      const $pos = doc.resolve(pos)
      const insertPos = $pos.depth >= 1 ? $pos.after($pos.depth) : pos + node.nodeSize
      const lines = ocrResult.split('\n').filter((line) => line.trim().length > 0)
      if (lines.length === 0) return
      const nodes = lines.map((line) => paragraphType.create(null, schema.text(line)))
      const tr = editor.state.tr.insert(insertPos, nodes)
      editor.view.dispatch(tr)
      setOcrResult(null)
      onToast?.(`已将识别结果插入图片下方（支持 ${formatShortcut('Mod+Z')} 撤销）`, 'success')
    }

    useEffect(() => {
      if (!editingCaption) setCaptionDraft(rawAlt)
    }, [rawAlt, editingCaption])

    useEffect(() => {
      if (!editingCaption || !isEditable) return
      const raf = requestAnimationFrame(() => {
        captionInputRef.current?.focus({ preventScroll: true })
      })
      return () => cancelAnimationFrame(raf)
    }, [editingCaption, isEditable, captionInputRef])

    const showCaption = editingCaption || (rawAlt.trim().length > 0 && !isAutoImageFilename(rawAlt))
    const effectiveWidth = dragWidthPct !== null ? `${dragWidthPct}%` : widthAttr

    const handleResizeStart = (e: React.PointerEvent<HTMLSpanElement>) => {
      if (!isEditable || e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      resizeCleanupRef.current?.()
      const wrapEl = e.currentTarget.closest('.mv-rich-image-wrap') as HTMLElement | null
      if (!wrapEl) return
      const hostEl = (wrapEl.closest('.mv-rich-prosemirror') ?? wrapEl.parentElement) as HTMLElement | null
      let containerWidth = hostEl?.clientWidth ?? 680
      if (hostEl) {
        const cs = window.getComputedStyle(hostEl)
        const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)
        if (hostEl.clientWidth - pad > 120) containerWidth = hostEl.clientWidth - pad
      }
      const startWidthPx = wrapEl.getBoundingClientRect().width
      const startX = e.clientX
      let latestPct = Math.round(Math.max(20, Math.min(100, (startWidthPx / containerWidth) * 100)))
      setDragWidthPct(latestPct)

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX
        const deltaPx = alignment === 'center' ? dx * 2 : alignment === 'right' ? -dx : dx
        latestPct = Math.round(
          Math.max(20, Math.min(100, ((startWidthPx + deltaPx) / containerWidth) * 100))
        )
        setDragWidthPct(latestPct)
      }
      const onUp = () => {
        cleanup()
        setDragWidthPct(null)
        updateAttributes({ width: `${latestPct}%` })
      }
      const cleanup = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onUp)
        resizeCleanupRef.current = null
      }
      resizeCleanupRef.current = cleanup
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onUp)
    }

    return (
      <NodeViewWrapper
        as="span"
        contentEditable={false}
        style={effectiveWidth ? { width: effectiveWidth } : undefined}
        data-align={alignment || undefined}
        className={`mv-rich-image-wrap group relative inline-block max-w-full my-2 align-middle ${
          selected || dragWidthPct !== null ? 'ring-2 ring-accent rounded-xl' : ''
        }`}
      >
        <span className="relative block w-full">
          <img
            src={resolvedSrc}
            alt={rawAlt || '图片'}
            loading="lazy"
            decoding="async"
            onClick={(e) => {
              if (hasActiveDomTextSelection()) return
              e.preventDefault()
              onOpenImageLightbox(resolvedSrc)
            }}
            className={`${
              effectiveWidth ? 'w-full' : 'max-w-full'
            } max-h-[520px] rounded-xl border border-separator hover:border-separator-strong object-contain cursor-zoom-in block shadow-control transition-colors duration-[var(--mv-dur-base)]`}
          />
          {isEditable && (
            <span
              role="separator"
              aria-label="拖拽缩放图片（双击恢复原始大小）"
              title="拖拽自由缩放图片宽度 · 双击恢复原始大小"
              onMouseDown={(e) => e.preventDefault()}
              onPointerDown={handleResizeStart}
              onDoubleClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                resizeCleanupRef.current?.()
                setDragWidthPct(null)
                updateAttributes({ width: null })
              }}
              data-custom-bg-solid="true"
              className={`absolute bottom-1.5 right-1.5 w-4 h-4 rounded-md bg-elevated border border-separator-strong shadow-xs flex items-center justify-center cursor-nwse-resize transition-opacity ${
                selected || dragWidthPct !== null
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100'
              }`}
            >
              <span className="w-1.5 h-1.5 border-r-2 border-b-2 border-secondary" />
            </span>
          )}
          {dragWidthPct !== null && (
            <span
              data-custom-bg-solid="true"
              className="pointer-events-none absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-elevated border border-separator text-micro font-mono font-semibold text-accent tabular-nums shadow-xs"
            >
              {dragWidthPct}%
            </span>
          )}
        </span>
        <span
          onMouseDown={(e) => e.preventDefault()}
          className={`${
            selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100'
          } mv-image-tools absolute top-2 right-2 flex max-w-full flex-wrap justify-end items-center gap-1 transition-opacity`}
        >
          {isEditable && (
            <span className="inline-flex items-center p-0.5 rounded-md">
              {IMAGE_WIDTH_PRESETS.map(({ label, value: preset }) => (
                <Button variant="plain" size="xs"
                  key={label}
                  type="button"
                  aria-label={`图片宽度 ${label}`}
                  aria-pressed={activeWidth === preset}
                  title={`图片宽度 ${label}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    updateAttributes({ width: preset })
                  }}
                  className="px-1.5 h-6 rounded-sm text-caption tabular-nums"
                >
                  {label}
                </Button>
              ))}
            </span>
          )}
          {isEditable && (
            <span className="inline-flex items-center rounded-md p-0.5">
              {(['left', 'center', 'right'] as const).map((value, index) => {
                const AlignIcon = [AlignLeft, AlignCenter, AlignRight][index]
                return (
                  <Button
                    variant="plain"
                    size="xs"
                    key={value}
                    type="button"
                    aria-label={['图片左对齐', '图片居中', '图片右对齐'][index]}
                    aria-pressed={alignment === value}
                    className="h-6 w-6 px-0 rounded-sm"
                    onClick={(event) => {
                      event.stopPropagation()
                      updateAttributes({ alignment: alignment === value ? null : value })
                    }}
                  >
                    <AlignIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </Button>
                )
              })}
            </span>
          )}
          {resolvedSrc && (
            <span className="inline-flex items-center rounded-md p-0.5">
              <Button
                variant="plain"
                size="xs"
                type="button"
                aria-label="复制图片"
                title="复制图片到剪贴板（可直接粘贴到微信 / 飞书）"
                disabled={copyingImg}
                onClick={(event) => void handleCopyImage(event)}
              >
                {copiedImg ? (
                  <Check className="w-3 h-3 text-success" strokeWidth={2} />
                ) : (
                  <Copy className="w-3 h-3" strokeWidth={1.75} />
                )}
                <span>{copiedImg ? '已复制' : '复制'}</span>
              </Button>
              <Button
                variant="plain"
                size="xs"
                type="button"
                aria-label="离线 OCR 提取文字"
                title="本地离线提取图片文字并复制到剪贴板（不消耗 AI 额度）"
                disabled={ocrBusy}
                onClick={(event) => void handleOfflineOcr(event)}
              >
                {ocrBusy ? (
                  <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.75} />
                ) : (
                  <ScanText className="w-3 h-3" strokeWidth={1.75} />
                )}
                <span>{ocrBusy ? '识别中' : 'OCR'}</span>
              </Button>
            </span>
          )}
          {resolvedSrc && (
            <span className="inline-flex items-center rounded-md p-0.5">
              <Button
                variant="plain"
                size="xs"
                type="button"
                title="发送此图片给 AI 识图解读（将压缩至 1568px 并去除 EXIF）"
                onClick={(event) => {
                  event.stopPropagation()
                  window.dispatchEvent(
                    new CustomEvent('mv:ai-vision-ask', {
                      detail: {
                        imageDataUrl: resolvedSrc,
                        prompt: '请仔细观察这张图片并概括核心信息、文字与关键要点。',
                        label: 'AI 解读图片',
                        capabilityId: 'vision.describe'
                      }
                    })
                  )
                }}
              >
                <Sparkles className="w-3 h-3 text-accent" strokeWidth={1.75} />
                <span>解读</span>
              </Button>
              <Button
                variant="plain"
                size="xs"
                type="button"
                title="从图片中提取表格或清单为 Markdown"
                onClick={(event) => {
                  event.stopPropagation()
                  window.dispatchEvent(
                    new CustomEvent('mv:ai-vision-ask', {
                      detail: {
                        imageDataUrl: resolvedSrc,
                        prompt: '请识别图片中的表格或清单内容，还原为准确的 Markdown 表格或任务清单。',
                        label: '提取图片表格',
                        capabilityId: 'vision.extract-table'
                      }
                    })
                  )
                }}
              >
                <span>提表格</span>
              </Button>
            </span>
          )}
          {isEditable && /^assets\//.test(rawSrc) && !rawSrc.split('/').some((part) => part === '..' || part === '.') && !rawSrc.includes('\\') && (
            <IconButton
              size="xs"
              type="button"
              label="在文件管理器中显示图片"
              onClick={(event) => {
                event.stopPropagation()
                void window.api.getAppConfig().then((config) => config.currentVaultPath ? window.api.showItemInFolder(`${config.currentVaultPath}/${rawSrc}`) : false).catch(() => undefined)
              }}
            >
              <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          )}
          {isEditable && resolvedSrc && (
            <Button variant="plain" size="xs"
              type="button"
              aria-label="标注与打码图片"
              title="框选重点、画箭头、写说明或马赛克打码"
              onClick={(e) => {
                e.stopPropagation()
                setAnnotating(true)
              }}
              className="px-2 rounded-md text-caption"
            >
              <PenTool className="w-3 h-3" strokeWidth={1.75} />
              <span>标注</span>
            </Button>
          )}
          {isEditable && (
            <Button variant="plain" size="xs"
              type="button"
              aria-label="编辑图注"
              onClick={(e) => {
                e.stopPropagation()
                setCaptionDraft(isAutoImageFilename(rawAlt) ? '' : rawAlt)
                setEditingCaption(true)
              }}
              className="px-2 rounded-md text-caption"
            >
              <Pencil className="w-3 h-3" strokeWidth={1.75} />
              <span>图注</span>
            </Button>
          )}
          <Button variant="plain" size="xs"
            type="button"
            aria-label="放大图片"
            onClick={(e) => {
              e.stopPropagation()
              onOpenImageLightbox(resolvedSrc)
            }}
            className="px-2 rounded-md text-caption"
          >
            <Maximize2 className="w-3 h-3" strokeWidth={1.75} />
            <span>放大</span>
          </Button>
          {isEditable && (
            <Button variant="plain" size="xs"
              type="button"
              aria-label="删除图片"
              onClick={(e) => {
                e.stopPropagation()
                deleteNode()
              }}
              className="mv-image-tool-danger px-2 rounded-md text-caption"
            >
              <Trash2 className="w-3 h-3" strokeWidth={1.75} />
              <span>删除</span>
            </Button>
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
        {ocrResult && (
          <span
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="block mt-2 p-2.5 rounded-lg border border-separator bg-elevated text-left shadow-xs select-text"
          >
            <span className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-hairline">
              <span className="inline-flex items-center gap-1.5 text-caption font-medium text-secondary">
                <ScanText className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                <span>离线 OCR 识别结果（已复制）</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <Button
                  variant="plain"
                  size="xs"
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    void copyTextToClipboard(ocrResult).then((ok) => {
                      if (ok) onToast?.('已复制 OCR 文字', 'success')
                    })
                  }}
                >
                  <Copy className="w-3 h-3" strokeWidth={1.75} />
                  <span>复制文字</span>
                </Button>
                {isEditable && (
                  <Button
                    variant="secondary"
                    size="xs"
                    type="button"
                    onClick={handleInsertOcrBelow}
                  >
                    <span>插入下方</span>
                  </Button>
                )}
                <IconButton
                  size="xs"
                  type="button"
                  label="关闭 OCR 结果"
                  onClick={(e) => {
                    e.stopPropagation()
                    setOcrResult(null)
                  }}
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              </span>
            </span>
            <pre className="m-0 max-h-40 overflow-y-auto mv-thin-scroll whitespace-pre-wrap break-words font-sans text-footnote text-primary leading-relaxed">
              {ocrResult}
            </pre>
          </span>
        )}
        {annotating && isEditable && resolvedSrc && (
          <Suspense fallback={null}>
            <LazyImageAnnotateModal
              open={annotating}
              imageSrc={resolvedSrc}
              onClose={() => setAnnotating(false)}
              onSaveAnnotatedPng={async (base64Png) => {
                const baseName =
                  rawAlt && !isAutoImageFilename(rawAlt)
                    ? `${rawAlt.replace(/[\\/:*?"<>|]/g, '_')}-annotated.png`
                    : 'annotated-image.png'
                const saved = await window.api.saveAttachmentBuffer(base64Png, baseName, 'image/png')
                updateAttributes({
                  src: resolveVaultAssetUrl(saved.relPath),
                  rawSrc: saved.relPath
                })
                onToast?.(`已保存标注图片（支持 ${formatShortcut('Mod+Z')} 一次撤销）`, 'success')
              }}
            />
          </Suspense>
        )}
      </NodeViewWrapper>
    )
  })
  return VaultImageView
}

export function createVaultImageExtension(
  onOpenImageLightbox: (src: string) => void,
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
) {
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
      return ReactNodeViewRenderer(createVaultImageView(onOpenImageLightbox, onToast), {
        stopEvent: stopInteractiveNodeViewEvent
      })
    }
  }).configure({
    inline: true,
    allowBase64: true
  })
}

// ==================== 7b. Text Foreground & Background Color Marks ====================

export const TextColorExtension = Mark.create({
  name: 'textColor',
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el: HTMLElement) =>
          normalizeNoteColorValue(el.getAttribute('data-mv-color') || el.style.color, 'fg'),
        renderHTML: (attrs: Record<string, unknown>) => {
          const resolved = resolveNoteFgColor(attrs.color as string | null)
          if (!resolved) return {}
          return {
            ...(resolved.preset ? { 'data-mv-color': resolved.preset } : {}),
            style: `color: ${resolved.hex}`
          }
        }
      }
    }
  },
  parseHTML() {
    return [
      {
        tag: 'span',
        getAttrs: (el) => {
          if (!(el instanceof HTMLElement) || el.hasAttribute('data-type')) return false
          const color = normalizeNoteColorValue(
            el.getAttribute('data-mv-color') || el.style.color,
            'fg'
          )
          return color ? { color } : false
        }
      }
    ]
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes), 0]
  }
})

export const TextBgExtension = Mark.create({
  name: 'textBg',
  addAttributes() {
    return {
      bg: {
        default: null,
        parseHTML: (el: HTMLElement) =>
          normalizeNoteColorValue(el.getAttribute('data-mv-bg') || el.style.backgroundColor, 'bg'),
        renderHTML: (attrs: Record<string, unknown>) => {
          const resolved = resolveNoteBgColor(attrs.bg as string | null, 'text')
          if (!resolved) return {}
          return {
            class: 'mv-text-bg',
            ...(resolved.preset ? { 'data-mv-bg': resolved.preset } : {}),
            style: `background-color: ${resolved.hex}`
          }
        }
      }
    }
  },
  parseHTML() {
    return [
      {
        tag: 'span',
        getAttrs: (el) => {
          if (!(el instanceof HTMLElement) || el.hasAttribute('data-type')) return false
          const bg = normalizeNoteColorValue(
            el.getAttribute('data-mv-bg') || el.style.backgroundColor,
            'bg'
          )
          return bg ? { bg } : false
        }
      }
    ]
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes), 0]
  }
})

// ==================== 8. Aligned Table Cell & Header ====================

const textAlignAttr = {
  align: {
    default: null,
    parseHTML: () => null,
    renderHTML: () => ({})
  },
  textAlign: {
    default: null,
    parseHTML: (el: HTMLElement) => el.style.textAlign || el.getAttribute('align') || null,
    renderHTML: (attrs: Record<string, unknown>) =>
      attrs.textAlign ? { style: `text-align: ${String(attrs.textAlign)}` } : {}
  },
  cellBg: {
    default: null,
    parseHTML: (el: HTMLElement) =>
      normalizeNoteColorValue(el.getAttribute('data-mv-cell-bg') || el.style.backgroundColor, 'bg'),
    renderHTML: (attrs: Record<string, unknown>) => {
      const resolved = resolveNoteBgColor(attrs.cellBg as string | null, 'cell')
      if (!resolved) return {}
      return {
        'data-mv-cell-bg': resolved.preset ?? resolved.hex,
        style: `background-color: ${resolved.hex}`
      }
    }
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

/**
 * Roundtrip-safe auto-generated TOC container (`<!-- mv-toc:start --> ... <!-- mv-toc:end -->`).
 * Preserves editable rich content while distinguishing generated TOCs from hand-written lists.
 */
export const AutoTocBlockExtension = Node.create({
  name: 'autoTocBlock',
  group: 'block',
  content: 'block+',
  defining: true,
  parseHTML() {
    return [{ tag: 'div[data-type="mv-toc"]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'mv-toc',
        class: 'mv-auto-toc'
      }),
      0
    ]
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
    HeadingFoldExtension,
    Highlight.configure({ multicolor: false }),
    TextColorExtension,
    TextBgExtension,
    FindHighlightExtension,
    createCodeBlockCardExtension(callbacks.onToast),
    CalloutExtension,
    MathBlockExtension,
    MathInlineExtension,
    createMermaidBlockExtension(callbacks.onOpenMermaidLightbox, callbacks.onToast),
    DetailsBlockExtension,
    AutoTocBlockExtension,
    createWikiLinkExtension(callbacks.onOpenWikiLink),
    createAutoNoteLinkExtension(callbacks.onOpenWikiLink, callbacks.getAutoNoteLinkMatcher),
    createVaultImageExtension(callbacks.onOpenImageLightbox, callbacks.onToast),
    TaskList,
    TaskItem.configure({ nested: true }),
    Extension.create({
      name: 'readOnlyCheckboxGuard',
      addProseMirrorPlugins() {
        const syncCheckboxes = (view: { editable: boolean; dom: HTMLElement }) => {
          const readonly = !view.editable
          view.dom.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((cb) => {
            if (cb.disabled !== readonly) cb.disabled = readonly
            const targetTab = readonly ? -1 : 0
            if (cb.tabIndex !== targetTab) cb.tabIndex = targetTab
            if (readonly) cb.setAttribute('aria-disabled', 'true')
            else cb.removeAttribute('aria-disabled')
          })
        }
        return [
          new Plugin({
            key: new PluginKey('mvReadOnlyCheckboxGuard'),
            view(editorView) {
              syncCheckboxes(editorView)
              return {
                update(view) {
                  syncCheckboxes(view)
                }
              }
            }
          })
        ]
      }
    }),
    NoteTable,
    TableRow,
    AlignedTableHeader,
    AlignedTableCell,
    Placeholder.configure({
      placeholder: '开始写作，输入 / 插入内容…'
    })
  ]
}

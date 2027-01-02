/**
 * 基于 CodeMirror 6 的源码分屏 Markdown 编辑器组件。
 * 作者：Xuesong Tang
 */
import React, { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { EditorView } from '@codemirror/view'
import { hasOpenPortalMenu, isPageGuideTourOpen } from '../../ui'
import { isConfirmDialogOpen } from '../../hooks/useHotkeys'
import { undo, redo } from '@codemirror/commands'
import { openSearchPanel } from '@codemirror/search'
import type { Note } from '@shared/types'
import {
  applyColorToMarkdownSnippet,
  applyFormatBrushToMarkdown,
  extractFormatBrushFromMarkdown,
  stripInlineFormattingFromMarkdown,
  type MarkdownFormatBrushSpec
} from '@shared/noteColors'
import { findSectionAtOffset, type EditorCursorContextSnapshot } from '../../utils/aiContext'
import { SelectionBubble, type SelectionAiAction, type SelectionPluginOption } from './SelectionBubble'
import type {
  EditorCursorAnchor,
  SaveSelectionSnippetPayload,
  SelectionAiPayload,
  SelectionPluginPayload
} from './RichMarkdownEditor'
import { rememberPrefItem } from '../../utils/prefs'
import { SlashMenu, filterSlashGroups } from './SlashMenu'
import { createSlashCommands, type SlashCommandItem, type SlashRecipe } from './slashCommands'
import { insertCodeBlockAtCursor, useCodeMirror, wrapSelection } from './useCodeMirror'
import { TablePasteBanner } from './TablePasteBanner'
import { PasteProgressOverlay } from './PasteProgressOverlay'
import { convertTabularPasteToMarkdown } from '../../utils/smartTablePaste'
import { exceedsRichTableLimit, RICH_TABLE_MAX_CELLS, RICH_TABLE_MAX_ROWS } from '../../utils/largePasteGuard'
import { moveMarkdownSection, type SectionMoveDirection } from '../../utils/sectionMove'
import { extractHeadingsFromMarkdown } from '../../utils/markdownLight'
import {
  buildAutoTocMarkdown,
  findAutoTocBlockAtOffset,
  updateAutoTocInMarkdown
} from '../../utils/toc'
import {
  transformMarkdownHeadingNumbering,
  type HeadingNumberingMode
} from '@shared/headingNumbering'
import { extractSectionRangeFromMarkdown } from '@shared/noteExtract'

export interface SplitCodeEditorHandle {
  focus: () => void
  undo: () => void
  redo: () => void
  openFind: () => void
  wrap: (before: string, after?: string, placeholderText?: string) => void
  applyColor: (patch: { fg?: string | null; bg?: string | null }) => void
  clearFormatting: () => void
  toggleFormatBrush: (lockContinuous?: boolean) => void
  linePrefix: (prefix: string) => void
  setHeadingLevel: (level: 0 | 1 | 2 | 3 | 4) => void
  insertCodeBlock: (lang?: string) => void
  insertTextAtCursor: (text: string, replaceFrom?: number, replaceTo?: number) => void
  getRangeText: (from: number, to: number) => string | null
  getCursorContext: () => EditorCursorContextSnapshot | null
  getSelectedText: () => string | null
  getScrollRatio: () => number
  setScrollRatio: (ratio: number) => void
  jumpToLine: (lineZeroBased: number) => void
  getMarkdown: () => string
  captureCursorAnchor: () => EditorCursorAnchor | null
  restoreCursorAnchor: (anchor: EditorCursorAnchor) => boolean
  insertMarkdownAtAnchor: (anchor: EditorCursorAnchor, md: string) => boolean
  moveSection: (headingIndex: number, direction: SectionMoveDirection) => number | null
  replaceSectionWithWikiLink: (headingIndex: number, noteTitle: string) => boolean
  applyHeadingNumbering: (mode: HeadingNumberingMode) => number
  insertOrUpdateToc: (
    mode: 'insert' | 'update',
    replaceFrom?: number,
    replaceTo?: number
  ) => { status: 'inserted' | 'updated' | 'no-headings' | 'not-in-toc'; count: number }
}

interface SplitCodeEditorProps {
  note: Note
  previewRef: React.RefObject<HTMLDivElement | null>
  selectionPlugins?: SelectionPluginOption[]
  onOpenTableModal: () => void
  onPickImage: (replaceFrom?: number, replaceTo?: number) => void
  onChangeContent: (contentMd: string, noteId?: string) => void
  onDirty?: () => void
  onClean?: () => void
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

export const SplitCodeEditor = memo(forwardRef<SplitCodeEditorHandle, SplitCodeEditorProps>(
  (
    {
      note,
      previewRef,
      selectionPlugins = [],
      onOpenTableModal,
      onPickImage,
      onChangeContent,
      onDirty,
      onClean,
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
    const cmContainerRef = useRef<HTMLDivElement | null>(null)
    const slashMenuElRef = useRef<HTMLDivElement | null>(null)
    const onOpenTableModalRef = useRef(onOpenTableModal)
    onOpenTableModalRef.current = onOpenTableModal
    const onPickImageRef = useRef(onPickImage)
    onPickImageRef.current = onPickImage

    const aiRecipeRef = useRef(onAiRecipe)
    aiRecipeRef.current = onAiRecipe
    const noteIdRef = useRef(note.id)
    noteIdRef.current = note.id
    const noteContentRef = useRef(note.contentMd)
    noteContentRef.current = note.contentMd
    const noteDeletedRef = useRef(note.isDeleted)
    noteDeletedRef.current = note.isDeleted
    const onOpenSnippetPickerRef = useRef(onOpenSnippetPicker)
    onOpenSnippetPickerRef.current = onOpenSnippetPicker
    const runSplitTocRef = useRef<
      (
        mode: 'insert' | 'update',
        replaceFrom?: number,
        replaceTo?: number
      ) => { status: 'inserted' | 'updated' | 'no-headings' | 'not-in-toc'; count: number }
    >(() => ({ status: 'no-headings', count: 0 }))
    const onToastRef = useRef(onToast)
    onToastRef.current = onToast
    const onFormatBrushModeChangeRef = useRef(onFormatBrushModeChange)
    onFormatBrushModeChangeRef.current = onFormatBrushModeChange
    const [formatBrushMode, setFormatBrushMode] = useState<'off' | 'once' | 'locked'>('off')
    const formatBrushModeRef = useRef<'off' | 'once' | 'locked'>('off')
    const formatBrushPayloadRef = useRef<MarkdownFormatBrushSpec | null>(null)
    const isPointerSelectingRef = useRef(false)

    const updateFormatBrushMode = useCallback((nextMode: 'off' | 'once' | 'locked') => {
      formatBrushModeRef.current = nextMode
      isPointerSelectingRef.current = false
      if (nextMode === 'off') {
        formatBrushPayloadRef.current = null
      }
      setFormatBrushMode((prev) => (prev === nextMode ? prev : nextMode))
      onFormatBrushModeChangeRef.current?.(nextMode)
    }, [])
    const slashCommands = useMemo(
      () =>
        createSlashCommands({
          onOpenTableModal: () => onOpenTableModalRef.current(),
          onPickImage: (f, t) => onPickImageRef.current(f, t),
          onOpenSnippetPicker: () => {
            const view = viewRef.current
            if (!view) return
            onOpenSnippetPickerRef.current?.({
              noteId: noteIdRef.current,
              pos: view.state.selection.main.from,
              docRef: view.state.doc
            })
          },
          onInsertToc: (f, t) => {
            const res = runSplitTocRef.current('insert', f, t)
            if (res.status === 'inserted') {
              onToastRef.current(`已插入 ${res.count} 项可跳转目录`, 'success')
            } else if (res.status === 'updated') {
              onToastRef.current(`已更新目录（共 ${res.count} 项）`, 'success')
            } else if (res.status === 'no-headings') {
              onToastRef.current('当前文档还没有标题（# / ##），添加标题后再生成目录', 'info')
            }
          },
          onUpdateToc: (f, t) => {
            const res = runSplitTocRef.current('update', f, t)
            if (res.status === 'updated') {
              onToastRef.current(`已更新目录（共 ${res.count} 项）`, 'success')
            } else if (res.status === 'not-in-toc') {
              onToastRef.current('请先将光标放在自动生成的目录内再更新，普通列表保持原样', 'info')
            } else if (res.status === 'no-headings') {
              onToastRef.current('当前文档还没有标题（# / ##），无法更新目录', 'info')
            }
          },
          onAiRecipe: (recipe) => aiRecipeRef.current?.(recipe)
        }),
      []
    )

    const {
      viewRef,
      suppressSyncUntilRef,
      flushPendingEmitRef,
      selectionBubble,
      setSelectionBubble,
      slashMenu,
      setSlashMenu,
      tablePasteBanner,
      setTablePasteBanner,
      pasteProgress,
      cancelActiveLargePaste
    } = useCodeMirror({
      note,
      enabled: true,
      containerRef: cmContainerRef,
      previewRef,
      slashMenuElRef,
      slashCommands,
      onChangeContent,
      onDirty,
      onClean,
      onToast
    })

    const slashGroups = useMemo(() => slashMenu ? filterSlashGroups(slashCommands, slashMenu.query) : [], [slashMenu, slashCommands])

    const captureCurrentMarkdownBrush = useCallback((): MarkdownFormatBrushSpec => {
      const view = viewRef.current
      if (!view) return {}
      const { from, to } = view.state.selection.main
      if (from < to) {
        return extractFormatBrushFromMarkdown(view.state.sliceDoc(from, to))
      }
      const line = view.state.doc.lineAt(from)
      const col = from - line.from
      const patterns = [
        /<span\b[^>]*>[\s\S]*?<\/span>/gi,
        /\*\*[^\n*]+?\*\*|__[^\n_]+?__|~~[^\n~]+?~~|==[^\n=]+?==|<(?:u|ins|mark|strong|b|em|i|s|del)\b[^>]*>[\s\S]*?<\/(?:u|ins|mark|strong|b|em|i|s|del)>|`[^`\n]+`/gi,
        /(?:^|[^*])\*[^*\n]+\*(?!\*)/g
      ]
      let enclosing = ''
      for (const re of patterns) {
        let m: RegExpExecArray | null
        while ((m = re.exec(line.text)) !== null) {
          if (col >= m.index && col <= m.index + m[0].length) {
            enclosing += ` ${m[0]}`
          }
        }
      }
      return extractFormatBrushFromMarkdown(enclosing)
    }, [viewRef])

    const toggleFormatBrush = useCallback(
      (lockContinuous = false) => {
        if (noteDeletedRef.current) return
        if (lockContinuous) {
          if (!formatBrushPayloadRef.current || formatBrushModeRef.current === 'off') {
            formatBrushPayloadRef.current = captureCurrentMarkdownBrush()
          }
          setSelectionBubble(null)
          updateFormatBrushMode('locked')
          onToastRef.current('已锁定连续格式刷（按 Esc 或再次点击格式刷退出）', 'info')
          return
        }
        if (formatBrushModeRef.current !== 'off') {
          updateFormatBrushMode('off')
          return
        }
        formatBrushPayloadRef.current = captureCurrentMarkdownBrush()
        setSelectionBubble(null)
        updateFormatBrushMode('once')
        onToastRef.current('格式刷已就绪：框选目标源码文本即可套用（双击可连续刷）', 'info')
      },
      [captureCurrentMarkdownBrush, setSelectionBubble, updateFormatBrushMode]
    )

    useEffect(() => {
      if (formatBrushModeRef.current !== 'off') {
        updateFormatBrushMode('off')
      }
    }, [note.id, note.isDeleted, updateFormatBrushMode])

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
      const onMouseUp = () => {
        if (!isPointerSelectingRef.current) return
        isPointerSelectingRef.current = false
        requestAnimationFrame(() => {
          const view = viewRef.current
          if (!view || noteDeletedRef.current) return
          if (formatBrushModeRef.current === 'off' || !formatBrushPayloadRef.current) return
          const { from, to } = view.state.selection.main
          if (from >= to) return
          const selected = view.state.sliceDoc(from, to)
          const next = applyFormatBrushToMarkdown(selected, formatBrushPayloadRef.current)
          if (next !== selected) {
            view.dispatch({
              changes: { from, to, insert: next },
              selection: { anchor: from, head: from + next.length }
            })
            flushPendingEmitRef.current()
          }
          setSelectionBubble(null)
          if (formatBrushModeRef.current === 'once') {
            updateFormatBrushMode('off')
          }
        })
      }
      window.addEventListener('keydown', onKeyDown, true)
      window.addEventListener('mouseup', onMouseUp, true)
      return () => {
        window.removeEventListener('keydown', onKeyDown, true)
        window.removeEventListener('mouseup', onMouseUp, true)
      }
    }, [flushPendingEmitRef, formatBrushMode, setSelectionBubble, updateFormatBrushMode, viewRef])

    const cmWrap = (before: string, after = '', placeholderText = '') => {
      if (!viewRef.current) return
      wrapSelection(viewRef.current, before, after, placeholderText)
      setSelectionBubble(null)
    }

    const cmLinePrefix = (prefix: string) => {
      const view = viewRef.current
      if (!view) return
      const { from } = view.state.selection.main
      const line = view.state.doc.lineAt(from)
      view.dispatch({ changes: { from: line.from, to: line.from, insert: prefix } })
      view.focus()
      setSelectionBubble(null)
    }

    const executeSlashCommand = (cmd: SlashCommandItem) => {
      const view = viewRef.current
      if (!view || !slashMenu) return
      rememberPrefItem('recentSlash', cmd.id, 3)
      cmd.action(view, slashMenu.from, view.state.selection.main.head)
      setSlashMenu(null)
      if (cmd.id !== 'snippet' && cmd.id !== 'table') {
        view.focus()
      }
    }

    const runSplitToc = (
      mode: 'insert' | 'update',
      replaceFrom?: number,
      replaceTo?: number
    ): { status: 'inserted' | 'updated' | 'no-headings' | 'not-in-toc'; count: number } => {
      const view = viewRef.current
      if (!view || noteDeletedRef.current) return { status: 'no-headings', count: 0 }
      const currentMd = view.state.doc.toString()
      const selFrom = replaceFrom ?? view.state.selection.main.from
      const selTo = replaceTo ?? view.state.selection.main.to

      const enclosing = findAutoTocBlockAtOffset(currentMd, selFrom)
      if (mode === 'update' || enclosing) {
        if (!enclosing) {
          if (replaceFrom !== undefined && replaceTo !== undefined && replaceTo > replaceFrom) {
            view.dispatch({
              changes: { from: replaceFrom, to: replaceTo, insert: '' },
              selection: { anchor: replaceFrom }
            })
            flushPendingEmitRef.current()
          }
          return { status: 'not-in-toc', count: 0 }
        }
        const upd = updateAutoTocInMarkdown(currentMd, selFrom)
        if (upd.status !== 'updated') {
          if (replaceFrom !== undefined && replaceTo !== undefined && replaceTo > replaceFrom) {
            view.dispatch({
              changes: { from: replaceFrom, to: replaceTo, insert: '' },
              selection: { anchor: replaceFrom }
            })
            flushPendingEmitRef.current()
          }
          return { status: upd.status, count: 0 }
        }
        const nextAnchor = upd.range.from + upd.range.insert.length
        view.dispatch({
          changes: { from: upd.range.from, to: upd.range.to, insert: upd.range.insert },
          selection: { anchor: nextAnchor },
          effects: EditorView.scrollIntoView(nextAnchor)
        })
        view.focus()
        flushPendingEmitRef.current()
        return { status: 'updated', count: upd.count }
      }

      const headings = extractHeadingsFromMarkdown(currentMd)
      if (headings.length === 0) {
        if (replaceFrom !== undefined && replaceTo !== undefined && replaceTo > replaceFrom) {
          view.dispatch({
            changes: { from: replaceFrom, to: replaceTo, insert: '' },
            selection: { anchor: replaceFrom }
          })
          flushPendingEmitRef.current()
        }
        return { status: 'no-headings', count: 0 }
      }

      const tocBlock = buildAutoTocMarkdown(headings)
      const beforeChar = selFrom > 0 ? view.state.sliceDoc(selFrom - 1, selFrom) : ''
      const afterChar = selTo < view.state.doc.length ? view.state.sliceDoc(selTo, selTo + 1) : ''
      const prefix = selFrom > 0 && beforeChar !== '\n' ? '\n\n' : ''
      const suffix = selTo < view.state.doc.length && afterChar !== '\n' ? '\n\n' : '\n'
      const insert = `${prefix}${tocBlock}${suffix}`
      const anchor = selFrom + prefix.length + tocBlock.length
      view.dispatch({
        changes: { from: selFrom, to: selTo, insert },
        selection: { anchor },
        effects: EditorView.scrollIntoView(anchor)
      })
      view.focus()
      flushPendingEmitRef.current()
      return { status: 'inserted', count: headings.length }
    }
    runSplitTocRef.current = runSplitToc

    useImperativeHandle(
      ref,
      () => ({
        focus: () => viewRef.current?.focus(),
        undo: () => {
          if (viewRef.current) {
            undo(viewRef.current)
            viewRef.current.focus()
          }
        },
        redo: () => {
          if (viewRef.current) {
            redo(viewRef.current)
            viewRef.current.focus()
          }
        },
        openFind: () => {
          if (viewRef.current) openSearchPanel(viewRef.current)
        },
        wrap: (before, after = '', placeholderText = '') => cmWrap(before, after, placeholderText),
        applyColor: (patch) => {
          const view = viewRef.current
          if (!view) return
          const { from, to } = view.state.selection.main
          const selected = from === to ? '文字' : view.state.sliceDoc(from, to)
          const next = applyColorToMarkdownSnippet(selected, patch)
          if (next === selected && from !== to) return
          view.dispatch({
            changes: { from, to, insert: next },
            selection: { anchor: from, head: from + next.length }
          })
          view.focus()
        },
        clearFormatting: () => {
          const view = viewRef.current
          if (!view) return
          const { from, to } = view.state.selection.main
          if (from === to) {
            view.focus()
            return
          }
          const selected = view.state.sliceDoc(from, to)
          const next = stripInlineFormattingFromMarkdown(selected)
          if (next !== selected) {
            view.dispatch({
              changes: { from, to, insert: next },
              selection: { anchor: from, head: from + next.length }
            })
          }
          view.focus()
        },
        toggleFormatBrush: (lockContinuous) => toggleFormatBrush(lockContinuous),
        linePrefix: (prefix) => cmLinePrefix(prefix),
        setHeadingLevel: (level) => {
          const view = viewRef.current
          if (!view) return
          const line = view.state.doc.lineAt(view.state.selection.main.from)
          const match = line.text.match(/^(#{1,6})\s+/)
          if (level === 0) {
            if (!match) return
            view.dispatch({ changes: { from: line.from, to: line.from + match[0].length, insert: '' } })
          } else {
            const target = `${'#'.repeat(level)} `
            if (match && match[0] === target) {
              view.dispatch({ changes: { from: line.from, to: line.from + match[0].length, insert: '' } })
            } else {
              view.dispatch({
                changes: { from: line.from, to: line.from + (match ? match[0].length : 0), insert: target }
              })
            }
          }
          view.focus()
          setSelectionBubble(null)
        },
        insertCodeBlock: (lang = 'ts') => {
          if (viewRef.current) insertCodeBlockAtCursor(viewRef.current, lang)
        },
        insertTextAtCursor: (text, replaceFrom, replaceTo) => {
          const view = viewRef.current
          if (!view) return
          const from = replaceFrom ?? view.state.selection.main.from
          const to = replaceTo ?? view.state.selection.main.to
          view.dispatch({
            changes: { from, to, insert: text },
            selection: { anchor: from + text.length }
          })
          view.focus()
        },
        getRangeText: (from, to) => {
          const view = viewRef.current
          if (!view) return null
          if (from < 0 || to > view.state.doc.length || from >= to) return null
          return view.state.sliceDoc(from, to)
        },
        getCursorContext: () => {
          const view = viewRef.current
          if (!view) return null
          const offset = view.state.selection.main.from
          const fullMd = view.state.doc.toString()
          const section = findSectionAtOffset(fullMd, offset)
          return {
            offset,
            textBeforeCursor: fullMd.slice(0, offset),
            sectionTitle: section?.title ?? null,
            sectionText: section?.text ?? null
          }
        },
        getSelectedText: () => {
          const view = viewRef.current
          if (!view) return null
          const { from, to } = view.state.selection.main
          if (from === to) return null
          const text = view.state.sliceDoc(from, to).trim()
          return text || null
        },
        getScrollRatio: () => {
          const scroller = viewRef.current?.scrollDOM
          if (!scroller) return 0
          const max = scroller.scrollHeight - scroller.clientHeight
          return max > 0 ? Math.max(0, Math.min(1, scroller.scrollTop / max)) : 0
        },
        setScrollRatio: (ratio) => {
          const scroller = viewRef.current?.scrollDOM
          if (!scroller) return
          const clamped = Math.max(0, Math.min(1, ratio))
          suppressSyncUntilRef.current = performance.now() + 200
          const apply = () => {
            const max = scroller.scrollHeight - scroller.clientHeight
            if (max > 0) scroller.scrollTop = Math.round(max * clamped)
          }
          apply()
          requestAnimationFrame(apply)
        },
        jumpToLine: (lineZeroBased) => {
          const view = viewRef.current
          if (!view) return
          suppressSyncUntilRef.current = performance.now() + 450
          const line = view.state.doc.line(Math.min(lineZeroBased + 1, view.state.doc.lines))
          view.dispatch({
            selection: { anchor: line.from },
            effects: EditorView.scrollIntoView(line.from, { y: 'start' })
          })
        },
        getMarkdown: () => viewRef.current?.state.doc.toString() ?? noteContentRef.current,
        captureCursorAnchor: () => {
          const view = viewRef.current
          if (!view) return null
          return {
            noteId: noteIdRef.current,
            pos: view.state.selection.main.from,
            docRef: view.state.doc
          }
        },
        restoreCursorAnchor: (anchor) => {
          const view = viewRef.current
          if (!view) return false
          if (noteIdRef.current !== anchor.noteId || anchor.docRef !== view.state.doc) return false
          const pos = Math.max(0, Math.min(anchor.pos, view.state.doc.length))
          view.dispatch({
            selection: { anchor: pos },
            effects: EditorView.scrollIntoView(pos)
          })
          view.focus()
          return true
        },
        insertMarkdownAtAnchor: (anchor, md) => {
          const view = viewRef.current
          if (!view || noteDeletedRef.current) return false
          if (noteIdRef.current !== anchor.noteId || anchor.docRef !== view.state.doc) return false
          if (anchor.pos < 0 || anchor.pos > view.state.doc.length) return false
          const clean = md.trim()
          if (!clean) return false
          const line = view.state.doc.lineAt(anchor.pos)
          const beforeOnLine = view.state.sliceDoc(line.from, anchor.pos)
          const afterOnLine = view.state.sliceDoc(anchor.pos, line.to)
          const isMultiLine = clean.includes('\n')
          const prefix = isMultiLine && beforeOnLine.trim().length > 0 ? '\n\n' : ''
          const suffix = isMultiLine && afterOnLine.trim().length > 0 ? '\n\n' : ''
          const payload = `${prefix}${clean}${suffix}`
          const caretPos = anchor.pos + prefix.length + clean.length
          view.dispatch({
            changes: { from: anchor.pos, to: anchor.pos, insert: payload },
            selection: { anchor: caretPos },
            effects: EditorView.scrollIntoView(caretPos)
          })
          view.focus()
          flushPendingEmitRef.current()
          return true
        },
        moveSection: (headingIndex, direction) => {
          const view = viewRef.current
          if (!view || noteDeletedRef.current) return null
          const currentMd = view.state.doc.toString()
          const res = moveMarkdownSection(currentMd, headingIndex, direction)
          if (!res.changed) return null
          const from = view.state.doc.line(res.startLine + 1).from
          const to = view.state.doc.line(res.endLine).to
          const insert = res.replacementLines.join('\n')
          const relLine = res.movedHeadingLine - res.startLine
          let relOffset = 0
          for (let i = 0; i < relLine && i < res.replacementLines.length; i++) {
            relOffset += res.replacementLines[i].length + 1
          }
          const anchorPos = from + relOffset
          suppressSyncUntilRef.current = performance.now() + 450
          view.dispatch({
            changes: { from, to, insert },
            selection: { anchor: anchorPos },
            effects: EditorView.scrollIntoView(anchorPos, { y: 'start' })
          })
          view.focus()
          flushPendingEmitRef.current()
          return res.movedHeadingIndex
        },
        replaceSectionWithWikiLink: (headingIndex, noteTitle) => {
          const view = viewRef.current
          if (!view || noteDeletedRef.current) return false
          const doc = view.state.doc
          const range = extractSectionRangeFromMarkdown(doc.toString(), headingIndex)
          if (!range) return false
          const from = doc.line(range.startLine + 1).from
          const isEof = range.endLine >= doc.lines
          const to = isEof ? doc.length : doc.line(range.endLine + 1).from
          const insert = isEof ? `[[${noteTitle}]]` : `[[${noteTitle}]]\n\n`
          suppressSyncUntilRef.current = performance.now() + 450
          view.dispatch({
            changes: { from, to, insert },
            selection: { anchor: from + `[[${noteTitle}]]`.length }
          })
          view.focus()
          flushPendingEmitRef.current()
          return true
        },
        applyHeadingNumbering: (mode) => {
          const view = viewRef.current
          if (!view || noteDeletedRef.current) return 0
          const currentMd = view.state.doc.toString()
          const res = transformMarkdownHeadingNumbering(currentMd, mode)
          if (res.changed === 0) return 0
          suppressSyncUntilRef.current = performance.now() + 450
          view.dispatch({
            changes: { from: 0, to: currentMd.length, insert: res.markdown }
          })
          flushPendingEmitRef.current()
          return res.changed
        },
        insertOrUpdateToc: (mode, replaceFrom, replaceTo) =>
          runSplitTocRef.current(mode, replaceFrom, replaceTo)
      }),
      [toggleFormatBrush]
    )

    return (
      <>
        <div
          ref={cmContainerRef}
          onMouseDown={(e) => {
            if (e.button === 0 && formatBrushModeRef.current !== 'off') {
              isPointerSelectingRef.current = true
            }
          }}
          className={`h-full min-w-0 flex-1 basis-1/2 overflow-hidden select-text bg-window border-r border-separator ${
            formatBrushMode !== 'off' ? 'cursor-copy' : ''
          }`}
        />
        <SelectionBubble
          position={slashMenu || formatBrushMode !== 'off' ? null : selectionBubble}
          plugins={selectionPlugins}
          onLinePrefix={cmLinePrefix}
          onWrap={cmWrap}
          formatBrushActive={formatBrushMode !== 'off'}
          onToggleFormatBrush={toggleFormatBrush}
          onSetTextColor={(fg) => {
            const view = viewRef.current
            if (!view) return
            const { from, to } = view.state.selection.main
            if (from === to) return
            const selected = view.state.sliceDoc(from, to)
            const next = applyColorToMarkdownSnippet(selected, { fg })
            view.dispatch({
              changes: { from, to, insert: next },
              selection: { anchor: from, head: from + next.length }
            })
            view.focus()
          }}
          onSetTextBg={(bg) => {
            const view = viewRef.current
            if (!view) return
            const { from, to } = view.state.selection.main
            if (from === to) return
            const selected = view.state.sliceDoc(from, to)
            const next = applyColorToMarkdownSnippet(selected, { bg })
            view.dispatch({
              changes: { from, to, insert: next },
              selection: { anchor: from, head: from + next.length }
            })
            view.focus()
          }}
          onClearFormatting={() => {
            const view = viewRef.current
            if (!view) return
            const { from, to } = view.state.selection.main
            if (from === to) return
            const selected = view.state.sliceDoc(from, to)
            const next = stripInlineFormattingFromMarkdown(selected)
            if (next !== selected) {
              view.dispatch({
                changes: { from, to, insert: next },
                selection: { anchor: from, head: from + next.length }
              })
            }
            view.focus()
          }}
          onSaveSnippet={
            onSaveSelectionAsSnippet && !note.isDeleted && !note.isLocked
              ? () => {
                  const view = viewRef.current
                  if (!view) return
                  const { from, to } = view.state.selection.main
                  const md = view.state.sliceDoc(from, to).trim()
                  if (!md) return
                  setSelectionBubble(null)
                  onSaveSelectionAsSnippet({ noteId: note.id, contentMd: md })
                }
              : undefined
          }
          onCreateReminder={
            onCreateReminderFromText && !note.isDeleted && !note.isLocked && note.noteKind !== 'secret'
              ? () => {
                  const view = viewRef.current
                  if (!view) return
                  const { from, to } = view.state.selection.main
                  const text = view.state.sliceDoc(from, to).trim()
                  if (!text) return
                  setSelectionBubble(null)
                  onCreateReminderFromText(text)
                }
              : undefined
          }
          onExtractToNote={
            onExtractSelectionToNote && !note.isDeleted && !note.isLocked && note.noteKind !== 'secret'
              ? () => {
                  const view = viewRef.current
                  if (!view) return
                  const { from, to } = view.state.selection.main
                  const contentMd = view.state.sliceDoc(from, to).trim()
                  if (!contentMd) return
                  const startNoteId = noteIdRef.current
                  setSelectionBubble(null)
                  void onExtractSelectionToNote({ contentMd }).then((created) => {
                    const liveView = viewRef.current
                    if (
                      !created ||
                      !liveView ||
                      noteIdRef.current !== startNoteId ||
                      to > liveView.state.doc.length
                    ) {
                      return
                    }
                    const link = `[[${created.title}]]`
                    suppressSyncUntilRef.current = performance.now() + 450
                    liveView.dispatch({
                      changes: { from, to, insert: link },
                      selection: { anchor: from + link.length }
                    })
                    liveView.focus()
                    flushPendingEmitRef.current()
                  })
                }
              : undefined
          }
          onOpenPluginCenter={onOpenPluginCenter}
          onPluginAction={
            onPluginWithSelection
              ? (pluginId: string) => {
                  const view = viewRef.current
                  if (!view) return
                  const { from, to } = view.state.selection.main
                  const text = view.state.sliceDoc(from, to).trim()
                  if (!text) return
                  setSelectionBubble(null)
                  onPluginWithSelection({ pluginId, text })
                }
              : undefined
          }
          onAiAction={
            onAskAiWithSelection
              ? (action: SelectionAiAction) => {
                  const view = viewRef.current
                  if (!view) return
                  const { from, to } = view.state.selection.main
                  const rawText = view.state.sliceDoc(from, to)
                  const text = rawText.trim()
                  if (!text) return
                  setSelectionBubble(null)
                  onAskAiWithSelection({ action, text, rawText, from, to })
                }
              : undefined
          }
        />
        <SlashMenu
          menu={slashMenu}
          groups={slashGroups}
          menuRef={slashMenuElRef}
          renderIcon={(cmd) => <cmd.icon className="w-4 h-4" strokeWidth={1.75} />}
          onSelect={executeSlashCommand}
          onHoverIdx={(idx) =>
            setSlashMenu((prev) => (prev ? { ...prev, activeIdx: idx } : null))
          }
        />
        <TablePasteBanner
          banner={tablePasteBanner}
          onToggleHeader={() =>
            setTablePasteBanner((prev) => (prev ? { ...prev, hasHeader: !prev.hasHeader } : null))
          }
          onConvert={() => {
            const view = viewRef.current
            const banner = tablePasteBanner
            setTablePasteBanner(null)
            if (!view || !banner || view.state.doc !== banner.docRef) return
            if (exceedsRichTableLimit(banner.rows, banner.cols)) {
              onToastRef.current(
                `表格超过安全渲染上限（${RICH_TABLE_MAX_ROWS} 行 / ${RICH_TABLE_MAX_CELLS} 单元格），已保留原文本防卡顿`,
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
              const beforeChar = banner.from > 0 ? view.state.sliceDoc(banner.from - 1, banner.from) : ''
              const afterChar =
                banner.to < view.state.doc.length ? view.state.sliceDoc(banner.to, banner.to + 1) : ''
              const prefix = banner.from > 0 && beforeChar !== '\n' ? '\n\n' : ''
              const suffix = banner.to < view.state.doc.length && afterChar !== '\n' ? '\n\n' : ''
              const insert = `${prefix}${markdown}${suffix}`
              view.dispatch({
                changes: { from: banner.from, to: banner.to, insert },
                selection: { anchor: banner.from + insert.length }
              })
              view.focus()
              flushPendingEmitRef.current()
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
      </>
    )
  }
))
SplitCodeEditor.displayName = 'SplitCodeEditor'

export default SplitCodeEditor

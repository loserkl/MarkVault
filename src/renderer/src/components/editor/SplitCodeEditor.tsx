import React, { forwardRef, useImperativeHandle, useMemo, useRef } from 'react'
import { EditorView } from '@codemirror/view'
import { undo, redo } from '@codemirror/commands'
import { openSearchPanel } from '@codemirror/search'
import type { Note } from '@shared/types'
import { SelectionBubble, type SelectionAiAction } from './SelectionBubble'
import type { SelectionAiPayload } from './RichMarkdownEditor'
import { rememberPrefItem } from '../../utils/prefs'
import { SlashMenu, filterSlashGroups } from './SlashMenu'
import { createSlashCommands, type SlashCommandItem, type SlashRecipe } from './slashCommands'
import { insertCodeBlockAtCursor, useCodeMirror, wrapSelection } from './useCodeMirror'

export interface SplitCodeEditorHandle {
  focus: () => void
  undo: () => void
  redo: () => void
  openFind: () => void
  wrap: (before: string, after?: string, placeholderText?: string) => void
  linePrefix: (prefix: string) => void
  insertCodeBlock: (lang?: string) => void
  insertTextAtCursor: (text: string, replaceFrom?: number, replaceTo?: number) => void
  jumpToLine: (lineZeroBased: number) => void
}

interface SplitCodeEditorProps {
  note: Note
  isDark: boolean
  previewRef: React.RefObject<HTMLDivElement | null>
  onOpenTableModal: () => void
  onPickImage: (replaceFrom?: number, replaceTo?: number) => void
  onChangeContent: (contentMd: string) => void
  onAiRecipe?: (recipe: SlashRecipe) => void
  onAskAiWithSelection?: (payload: SelectionAiPayload) => void
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

export const SplitCodeEditor = forwardRef<SplitCodeEditorHandle, SplitCodeEditorProps>(
  (
    {
      note,
      isDark,
      previewRef,
      onOpenTableModal,
      onPickImage,
      onChangeContent,
      onAiRecipe,
      onAskAiWithSelection,
      onToast
    },
    ref
  ) => {
    const cmContainerRef = useRef<HTMLDivElement | null>(null)
    const onOpenTableModalRef = useRef(onOpenTableModal)
    onOpenTableModalRef.current = onOpenTableModal
    const onPickImageRef = useRef(onPickImage)
    onPickImageRef.current = onPickImage

    const aiRecipeRef = useRef(onAiRecipe)
    aiRecipeRef.current = onAiRecipe
    const slashCommands = useMemo(
      () =>
        createSlashCommands({
          onOpenTableModal: () => onOpenTableModalRef.current(),
          onPickImage: (f, t) => onPickImageRef.current(f, t),
          onAiRecipe: (recipe) => aiRecipeRef.current?.(recipe)
        }),
      []
    )

    const { viewRef, selectionBubble, setSelectionBubble, slashMenu, setSlashMenu } = useCodeMirror({
      note,
      enabled: true,
      livePreview: false,
      isDark,
      containerRef: cmContainerRef,
      previewRef,
      slashCommands,
      onChangeContent,
      onToast
    })

    const slashGroups = useMemo(() => slashMenu ? filterSlashGroups(slashCommands, slashMenu.query) : [], [slashMenu, slashCommands])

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
      view.focus()
    }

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
        linePrefix: (prefix) => cmLinePrefix(prefix),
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
        jumpToLine: (lineZeroBased) => {
          const view = viewRef.current
          if (!view) return
          const line = view.state.doc.line(Math.min(lineZeroBased + 1, view.state.doc.lines))
          view.dispatch({
            selection: { anchor: line.from },
            effects: EditorView.scrollIntoView(line.from, { y: 'start' })
          })
        }
      }),
      []
    )

    return (
      <>
        <div
          ref={cmContainerRef}
          className="h-full min-w-0 flex-1 basis-1/2 overflow-hidden select-text bg-window border-r border-separator"
        />
        <SelectionBubble
          position={slashMenu ? null : selectionBubble}
          onLinePrefix={cmLinePrefix}
          onWrap={cmWrap}
          onAiAction={
            onAskAiWithSelection
              ? (action: SelectionAiAction) => {
                  const view = viewRef.current
                  if (!view) return
                  const { from, to } = view.state.selection.main
                  const text = view.state.sliceDoc(from, to).trim()
                  if (!text) return
                  setSelectionBubble(null)
                  onAskAiWithSelection({ action, text, from, to })
                }
              : undefined
          }
        />
        <SlashMenu
          menu={slashMenu}
          groups={slashGroups}
          renderIcon={(cmd) => <cmd.icon className="w-4 h-4" strokeWidth={1.75} />}
          onSelect={executeSlashCommand}
          onHoverIdx={(idx) =>
            setSlashMenu((prev) => (prev ? { ...prev, activeIdx: idx } : null))
          }
        />
      </>
    )
  }
)
SplitCodeEditor.displayName = 'SplitCodeEditor'

export default SplitCodeEditor

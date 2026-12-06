import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { EditorView } from '@codemirror/view'
import { undo, redo } from '@codemirror/commands'
import { openSearchPanel } from '@codemirror/search'
import {
  Folder as FolderIcon,
  Plus,
  X,
  AlertTriangle,
  RotateCcw,
  FileText,
  PanelLeft,
  GitCompare
} from 'lucide-react'
import type { Folder, Note, NoteSummary } from '@shared/types'
import {
  extractHeadingsFromMarkdown,
  renderMarkdownWithToc,
  renderMermaidBlocksInContainer,
  toggleTaskCheckboxInMarkdown
} from '../utils/markdown'
import { formatRelativeTime } from '../utils/format'
import { Button, DropdownSelect, EmptyState, IconButton } from '../ui'
import { TableBuilderModal } from './TableBuilderModal'
import { EditorHeader, type EditorFontStyle, type EditorViewMode } from './editor/EditorHeader'
import { FormatBar } from './editor/FormatBar'
import { SelectionBubble } from './editor/SelectionBubble'
import { SlashMenu } from './editor/SlashMenu'
import { OutlinePanel, type TocHeading } from './editor/OutlinePanel'
import { EditorFooter } from './editor/EditorFooter'
import { createSlashCommands, type SlashCommandItem } from './editor/slashCommands'
import { insertCodeBlockAtCursor, useCodeMirror, wrapSelection } from './editor/useCodeMirror'
import {
  EMPTY_FORMAT_STATE,
  RichMarkdownEditor,
  type ActiveFormatState,
  type RichEditorHandle
} from './editor/RichMarkdownEditor'

export type { EditorViewMode, EditorFontStyle }

interface MarkdownEditorProps {
  note: Note | null
  folders: Folder[]
  backlinks: NoteSummary[]
  saving: boolean
  isMac: boolean
  isDark: boolean
  sidebarCollapsed: boolean
  viewMode: EditorViewMode
  onViewModeChange: (mode: EditorViewMode) => void
  onToggleSidebar: () => void
  onChangeTitle: (title: string) => void
  onChangeContent: (contentMd: string) => void
  onChangeFolder: (folderId: string | null) => void
  onTogglePin: (note: Note) => void
  onToggleFavorite: (note: Note) => void
  onDuplicateNote: (noteId: string) => Promise<void>
  onDeleteNote: (noteId: string) => Promise<void>
  onAddTag: (noteId: string, tagName: string) => Promise<void>
  onRemoveTag: (noteId: string, tagId: string) => Promise<void>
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
  focusTrigger?: number
}

export const MarkdownEditor: React.FC<MarkdownEditorProps> = ({
  note,
  folders,
  backlinks,
  saving,
  isMac,
  isDark,
  sidebarCollapsed,
  viewMode,
  onViewModeChange,
  onToggleSidebar,
  onChangeTitle,
  onChangeContent,
  onChangeFolder,
  onTogglePin,
  onToggleFavorite,
  onDuplicateNote,
  onDeleteNote,
  onAddTag,
  onRemoveTag,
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
  focusTrigger
}) => {
  // Format bar defaults to COLLAPSED per Apple HIG A3
  const [showFormatBar, setShowFormatBar] = useState<boolean>(
    () => localStorage.getItem('mv:formatBar') === '1'
  )
  const [showOutline, setShowOutline] = useState(false)
  const [addingTag, setAddingTag] = useState(false)
  const [tagInput, setTagInput] = useState('')
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const [tableModalOpen, setTableModalOpen] = useState(false)
  const [activeFormat, setActiveFormat] = useState<ActiveFormatState>(EMPTY_FORMAT_STATE)
  const [fontStyle, setFontStyle] = useState<EditorFontStyle>(
    () => (localStorage.getItem('mv:fontStyle') as EditorFontStyle) || 'sans'
  )
  const [fontSize, setFontSize] = useState<number>(
    () => Number(localStorage.getItem('mv:fontSize')) || 15
  )

  const richRef = useRef<RichEditorHandle | null>(null)
  const cmContainerRef = useRef<HTMLDivElement | null>(null)
  const previewRef = useRef<HTMLDivElement | null>(null)
  const viewRefHolder = useRef<EditorView | null>(null)

  const isRichMode = viewMode === 'edit'

  const handlePickImage = async (replaceFrom?: number, replaceTo?: number) => {
    const atts = await window.api.pickAndSaveImages()
    if (!atts || atts.length === 0) return

    if (isRichMode && richRef.current) {
      for (const a of atts) {
        richRef.current.insertImage(a.relPath, a.originalName)
      }
      return
    }

    const mdLines = atts.map((a) => `![${a.originalName}](${a.relPath})`).join('\n')
    const view = viewRefHolder.current
    if (view) {
      const from = replaceFrom ?? view.state.selection.main.from
      const to = replaceTo ?? view.state.selection.main.to
      view.dispatch({ changes: { from, to, insert: mdLines } })
      view.focus()
    } else if (note) {
      onChangeContent(`${note.contentMd}\n${mdLines}`)
    }
  }

  const slashCommands = useMemo(
    () =>
      createSlashCommands({
        onOpenTableModal: () => setTableModalOpen(true),
        onPickImage: (f, t) => void handlePickImage(f, t)
      }),
    []
  )

  // CodeMirror 6 is mounted ONLY in 'split' (源码) mode; default 'edit' (写作) uses RichMarkdownEditor
  const { viewRef, selectionBubble, setSelectionBubble, slashMenu, setSlashMenu } = useCodeMirror({
    note,
    enabled: viewMode === 'split',
    livePreview: false,
    isDark,
    containerRef: cmContainerRef,
    previewRef,
    slashCommands,
    onChangeContent,
    onToast
  })
  viewRefHolder.current = viewRef.current

  useEffect(() => {
    if (!focusTrigger) return
    if (isRichMode) {
      richRef.current?.focus()
    } else if (viewRef.current) {
      viewRef.current.focus()
    }
  }, [focusTrigger, isRichMode])

  // Only generate preview HTML when preview pane is mounted (split/preview mode),
  // saving per-keystroke HTML/hljs/KaTeX/DOM allocations in WYSIWYG 写作 mode!
  const previewResult = useMemo(
    () => (viewMode === 'edit' ? null : renderMarkdownWithToc(note?.contentMd || '')),
    [note?.contentMd, viewMode]
  )
  const previewHtml = previewResult?.html ?? ''
  const hasMermaid = previewResult?.hasMermaid ?? false
  const headings = useMemo<TocHeading[]>(() => {
    if (viewMode !== 'edit') return previewResult?.headings ?? []
    return showOutline ? extractHeadingsFromMarkdown(note?.contentMd || '') : []
  }, [viewMode, previewResult, showOutline, note?.contentMd])

  useEffect(() => {
    if (!hasMermaid || viewMode === 'edit' || !previewRef.current) return
    const timer = setTimeout(() => {
      if (previewRef.current) void renderMermaidBlocksInContainer(previewRef.current, isDark)
    }, 80)
    return () => clearTimeout(timer)
  }, [previewHtml, hasMermaid, isDark, viewMode])

  useEffect(() => {
    localStorage.setItem('mv:fontStyle', fontStyle)
    localStorage.setItem('mv:fontSize', String(fontSize))
    localStorage.setItem('mv:formatBar', showFormatBar ? '1' : '0')
  }, [fontStyle, fontSize, showFormatBar])

  useEffect(() => {
    if (!lightboxSrc) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxSrc(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightboxSrc])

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

  // Raw CodeMirror helpers (used when in 'split' 源码 mode)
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
    cmd.action(view, slashMenu.from, view.state.selection.main.head)
    setSlashMenu(null)
    view.focus()
  }

  const handleJumpHeading = (h: TocHeading) => {
    const idx = headings.findIndex((item) => item.id === h.id)
    if (isRichMode && idx >= 0) {
      richRef.current?.jumpToHeadingIndex(idx)
      return
    }
    const el = previewRef.current?.querySelector(`#${h.id}`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    const view = viewRef.current
    if (view) {
      const line = view.state.doc.line(Math.min(h.line + 1, view.state.doc.lines))
      view.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: 'start' })
      })
    }
  }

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
  }

  const handleCopyRichText = async () => {
    if (!note) return
    const html = previewHtml || renderMarkdownWithToc(note.contentMd).html
    await window.api.writeRichClipboard(html, note.contentMd)
    onToast('已复制为富文本', 'success')
  }

  const handleSubmitTag = async () => {
    if (!note) return
    const trimmed = tagInput.trim()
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

  if (!note) {
    return (
      <main className="flex-1 h-full flex flex-col bg-window">
        <div
          className={`h-[52px] shrink-0 titlebar-drag border-b border-separator flex items-center ${
            sidebarCollapsed && isMac ? 'pl-20 pr-4' : 'px-4'
          }`}
        >
          {sidebarCollapsed && (
            <div className="titlebar-no-drag">
              <IconButton label="展开侧边栏" shortcut="Mod+\\" onClick={onToggleSidebar}>
                <PanelLeft className="w-4 h-4" strokeWidth={1.75} />
              </IconButton>
            </div>
          )}
        </div>
        <EmptyState
          icon={<FileText className="w-10 h-10" strokeWidth={1.5} />}
          title="选择一篇笔记开始写作"
          description="也可直接拖入 Word、Excel、PDF 或 Markdown 文件"
          actions={
            <>
              <Button variant="primary" size="sm" onClick={onCreateNote}>
                新建笔记
              </Button>
              <Button variant="secondary" size="sm" onClick={onOpenTemplates}>
                从模板新建
              </Button>
            </>
          }
        />
      </main>
    )
  }

  return (
    <main className="flex-1 min-w-0 h-full flex flex-col bg-window relative">
      <EditorHeader
        note={note}
        isMac={isMac}
        sidebarCollapsed={sidebarCollapsed}
        viewMode={viewMode}
        showFormatBar={showFormatBar}
        showOutline={showOutline}
        backlinksCount={backlinks.length}
        fontStyle={fontStyle}
        fontSize={fontSize}
        onToggleSidebar={onToggleSidebar}
        onToggleFormatBar={() => setShowFormatBar((v) => !v)}
        onViewModeChange={onViewModeChange}
        onToggleOutline={() => setShowOutline((v) => !v)}
        onFontStyleChange={setFontStyle}
        onFontSizeChange={setFontSize}
        onInsertCodeBlock={() => {
          if (isRichMode) {
            richRef.current?.insertCodeBlock()
          } else if (viewRef.current) {
            insertCodeBlockAtCursor(viewRef.current, 'ts')
          }
        }}
        onOpenTableModal={() => setTableModalOpen(true)}
        onPickImage={() => void handlePickImage()}
        onInsertCallout={() => {
          if (isRichMode) richRef.current?.insertCallout('tip')
          else cmWrap('\n> [!TIP]\n> ', '\n', '输入重点提示')
        }}
        onInsertMathBlock={() => {
          if (isRichMode) richRef.current?.insertMathBlock()
          else cmWrap('\n$$\n', '\n$$\n', 'E = mc^2')
        }}
        onInsertMermaidBlock={() => {
          if (isRichMode) richRef.current?.insertMermaidBlock()
          else cmWrap('\n```mermaid\nflowchart LR\n    A["开始"] --> B["完成"]\n```\n')
        }}
        onInsertDetailsBlock={() => {
          if (isRichMode) richRef.current?.insertDetailsBlock()
          else
            cmWrap(
              '\n<details>\n<summary>点击展开详情</summary>\n\n',
              '\n\n</details>\n',
              '输入折叠内容…'
            )
        }}
        onInsertHorizontalRule={() => {
          if (isRichMode) richRef.current?.insertHorizontalRule()
          else cmWrap('\n---\n')
        }}
        onOpenLinkPrompt={() => {
          if (isRichMode) richRef.current?.openLinkPrompt()
          else cmWrap('[', '](https://)', '链接文字')
        }}
        onOpenWikiLinkPrompt={() => {
          if (isRichMode) richRef.current?.openWikiLinkPrompt()
          else cmWrap('[[', ']]', '笔记标题')
        }}
        onInsertTimestamp={() => {
          const ts = formatNow()
          if (isRichMode) richRef.current?.insertText(ts)
          else cmWrap(ts)
        }}
        onCopyRichText={() => void handleCopyRichText()}
        onExportNote={onExportNote}
        onExportVaultZip={onExportVaultZip}
        onExportSqliteBackup={onExportSqliteBackup}
        onOpenHistory={onOpenHistory}
        onOpenFind={() => {
          if (isRichMode) richRef.current?.openFind()
          else if (viewRef.current) openSearchPanel(viewRef.current)
        }}
        onTogglePin={() => onTogglePin(note)}
        onToggleFavorite={() => onToggleFavorite(note)}
        onDuplicateNote={() => void onDuplicateNote(note.id)}
        onDeleteNote={() => void onDeleteNote(note.id)}
      />

      {showFormatBar && viewMode !== 'preview' && !note.isDeleted && (
        <FormatBar
          active={isRichMode ? activeFormat : undefined}
          onUndo={() => {
            if (isRichMode) richRef.current?.undo()
            else if (viewRef.current) {
              undo(viewRef.current)
              viewRef.current.focus()
            }
          }}
          onRedo={() => {
            if (isRichMode) richRef.current?.redo()
            else if (viewRef.current) {
              redo(viewRef.current)
              viewRef.current.focus()
            }
          }}
          onToggleHeading={(lvl) => {
            if (isRichMode) richRef.current?.toggleHeading(lvl)
            else cmLinePrefix(`${'#'.repeat(lvl)} `)
          }}
          onToggleBold={() => {
            if (isRichMode) richRef.current?.toggleBold()
            else cmWrap('**', '**', '加粗')
          }}
          onToggleItalic={() => {
            if (isRichMode) richRef.current?.toggleItalic()
            else cmWrap('*', '*', '斜体')
          }}
          onToggleUnderline={() => {
            if (isRichMode) richRef.current?.toggleUnderline()
            else cmWrap('<u>', '</u>', '下划线')
          }}
          onToggleHighlight={() => {
            if (isRichMode) richRef.current?.toggleHighlight()
            else cmWrap('==', '==', '高亮')
          }}
          onToggleStrike={() => {
            if (isRichMode) richRef.current?.toggleStrike()
            else cmWrap('~~', '~~', '删除线')
          }}
          onToggleCode={() => {
            if (isRichMode) richRef.current?.toggleCode()
            else cmWrap('`', '`', 'code')
          }}
          onToggleBlockquote={() => {
            if (isRichMode) richRef.current?.toggleBlockquote()
            else cmLinePrefix('> ')
          }}
          onToggleBulletList={() => {
            if (isRichMode) richRef.current?.toggleBulletList()
            else cmLinePrefix('- ')
          }}
          onToggleOrderedList={() => {
            if (isRichMode) richRef.current?.toggleOrderedList()
            else cmLinePrefix('1. ')
          }}
          onToggleTaskList={() => {
            if (isRichMode) richRef.current?.toggleTaskList()
            else cmLinePrefix('- [ ] ')
          }}
        />
      )}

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

      {/* Editorial Title & Single-Line Metadata */}
      <div className="pt-6 pb-4 border-b border-separator">
        <div
          className={
            viewMode === 'split' ? 'px-8' : 'max-w-[760px] w-full mx-auto px-8'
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
                else viewRef.current?.focus()
              }
            }}
            placeholder="无标题笔记"
            className="w-full text-doc-title tracking-tight bg-transparent text-primary placeholder:text-tertiary focus:outline-none select-text"
          />

          <div className="mt-2 flex items-center flex-wrap gap-2 text-caption text-secondary">
            <DropdownSelect
              ariaLabel="选择所属文件夹"
              disabled={note.isDeleted}
              value={note.folderId || ''}
              options={[
                { value: '', label: '根目录' },
                ...folders.map((f) => ({ value: f.id, label: f.name }))
              ]}
              leadingIcon={<FolderIcon className="w-3.5 h-3.5" strokeWidth={1.75} />}
              size="xs"
              variant="ghost"
              menuWidthClass="w-48"
              className="-ml-2"
              onChange={(val) => onChangeFolder(val || null)}
            />

            <span className="text-tertiary">·</span>
            <span>{formatRelativeTime(note.updatedAt)}编辑</span>

            {note.tags.length > 0 && <span className="text-tertiary">·</span>}

            {note.tags.map((tag) => (
              <span
                key={tag.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-subtle text-secondary text-caption"
              >
                <span>#{tag.name}</span>
                {!note.isDeleted && (
                  <button
                    type="button"
                    aria-label={`移除标签 ${tag.name}`}
                    onClick={() => void onRemoveTag(note.id, tag.id)}
                    className="hover:text-danger"
                  >
                    <X className="w-3 h-3" strokeWidth={1.75} />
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
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Enter') void handleSubmitTag()
                    if (e.key === 'Escape') {
                      setAddingTag(false)
                      setTagInput('')
                    }
                  }}
                  placeholder="输入标签"
                  className="w-20 px-2 py-0.5 text-caption rounded-full border border-accent bg-window text-primary focus:outline-none select-text"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingTag(true)}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-caption text-secondary hover:text-accent hover:bg-subtle transition-colors"
                >
                  <Plus className="w-3 h-3" strokeWidth={1.75} />
                  <span>标签</span>
                </button>
              ))}
          </div>
        </div>
      </div>

      {/* Main Workspace */}
      <div
        className={`flex-1 min-h-0 flex overflow-hidden ${editorFontClass}`}
        style={{ ['--mv-font-size' as string]: `${fontSize}px` }}
      >
        {viewMode === 'edit' && (
          <RichMarkdownEditor
            key={`${note.id}:${note.isDeleted ? 'ro' : 'rw'}`}
            ref={richRef}
            note={note}
            isDark={isDark}
            onChangeContent={onChangeContent}
            onOpenWikiLink={(title) => void onOpenWikiLink(title)}
            onOpenImageLightbox={(src) => setLightboxSrc(src)}
            onPickImage={() => void handlePickImage()}
            onOpenTableModal={() => setTableModalOpen(true)}
            onActiveFormatChange={setActiveFormat}
            onToast={onToast}
          />
        )}

        {viewMode === 'split' && (
          <div
            ref={cmContainerRef}
            className="h-full min-w-0 flex-1 basis-1/2 overflow-hidden select-text bg-window border-r border-separator"
          />
        )}

        {viewMode !== 'edit' && (
          <div
            ref={previewRef}
            onClick={(e) => void handlePreviewClick(e)}
            className={`h-full min-w-0 overflow-y-auto px-8 py-6 pb-32 scroll-smooth ${
              viewMode === 'split' ? 'flex-1 basis-1/2 bg-list' : 'flex-1 bg-window'
            }`}
          >
            {!note.contentMd.trim() ? (
              <EmptyState
                compact
                icon={<FileText className="w-8 h-8" strokeWidth={1.5} />}
                title="实时预览"
                description="选中文字可快速格式化，输入 / 插入内容块"
                actions={
                  !note.isDeleted ? (
                    <>
                      <Button variant="secondary" size="sm" onClick={onOpenTemplates}>
                        从模板新建
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => setTableModalOpen(true)}>
                        插入表格
                      </Button>
                    </>
                  ) : undefined
                }
              />
            ) : (
              <article
                key={note.id}
                className="markdown-preview max-w-[740px] mx-auto mv-note-enter"
                dangerouslySetInnerHTML={{ __html: previewHtml }}
              />
            )}
          </div>
        )}

        {showOutline && (
          <OutlinePanel
            noteTitle={note.title}
            headings={headings}
            backlinks={backlinks}
            onJumpHeading={handleJumpHeading}
            onSelectNote={onSelectNote}
          />
        )}
      </div>

      <EditorFooter wordCount={note.wordCount} saving={saving} />

      {/* CodeMirror-only overlays (when in 'split' 源码 mode) */}
      {viewMode === 'split' && (
        <>
          <SelectionBubble
            position={slashMenu ? null : selectionBubble}
            onLinePrefix={cmLinePrefix}
            onWrap={cmWrap}
          />
          <SlashMenu
            menu={slashMenu}
            commands={filteredSlashCommands}
            onSelect={executeSlashCommand}
            onHoverIdx={(idx) =>
              setSlashMenu((prev) => (prev ? { ...prev, activeIdx: idx } : null))
            }
          />
        </>
      )}

      <TableBuilderModal
        open={tableModalOpen}
        onClose={() => setTableModalOpen(false)}
        onInsert={(mdTable) => {
          if (isRichMode && richRef.current) {
            richRef.current.insertMarkdownBlock(mdTable)
            return
          }
          const view = viewRef.current
          if (view) {
            const { from, to } = view.state.selection.main
            view.dispatch({
              changes: { from, to, insert: mdTable },
              selection: { anchor: from + mdTable.length }
            })
            view.focus()
          } else {
            onChangeContent(`${note.contentMd}${mdTable}`)
          }
        }}
      />

      {lightboxSrc &&
        createPortal(
          <div
            onClick={() => setLightboxSrc(null)}
            className="fixed inset-0 z-[90] bg-overlay backdrop-blur-md flex items-center justify-center p-8 cursor-zoom-out mv-backdrop-in"
          >
            <div className="absolute top-4 right-4">
              <IconButton label="关闭预览" shortcut="Esc" onClick={() => setLightboxSrc(null)}>
                <X className="w-5 h-5" strokeWidth={1.75} />
              </IconButton>
            </div>
            <img
              src={lightboxSrc}
              alt="图片预览"
              onClick={(e) => e.stopPropagation()}
              className="max-w-[92vw] max-h-[88vh] rounded-lg shadow-modal object-contain cursor-default mv-sheet-in"
            />
          </div>,
          document.body
        )}
    </main>
  )
}

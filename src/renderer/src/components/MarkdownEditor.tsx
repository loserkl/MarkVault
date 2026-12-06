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
  GitCompare
} from 'lucide-react'
import type { Folder, Note, NoteSummary } from '@shared/types'
import {
  extractHeadingsFromMarkdown,
  toggleTaskCheckboxInMarkdown
} from '../utils/markdownLight'
import { formatRelativeTime } from '../utils/format'
import { Button, DropdownSelect, EmptyState, IconButton } from '../ui'
import { EditorHeader, type EditorFontStyle, type EditorViewMode } from './editor/EditorHeader'
import { FormatBar } from './editor/FormatBar'
import { OutlinePanel, type TocHeading } from './editor/OutlinePanel'
import { EditorFooter } from './editor/EditorFooter'
import { commitFocusedNodeViewDraft } from './editor/nodeViewDraft'
import {
  EMPTY_FORMAT_STATE,
  RichMarkdownEditor,
  type ActiveFormatState,
  type RichEditorHandle
} from './editor/RichMarkdownEditor'
import type { SplitCodeEditorHandle } from './editor/SplitCodeEditor'

const SplitCodeEditor = lazy(() => import('./editor/SplitCodeEditor'))
const PreviewPane = lazy(() => import('./editor/PreviewPane'))
const TableBuilderModal = lazy(() =>
  import('./TableBuilderModal').then((m) => ({ default: m.TableBuilderModal }))
)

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
  onDirty?: () => void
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
  onDirty,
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
  const [previewHeadings, setPreviewHeadings] = useState<TocHeading[]>([])
  const [fontStyle, setFontStyle] = useState<EditorFontStyle>(
    () => (localStorage.getItem('mv:fontStyle') as EditorFontStyle) || 'sans'
  )
  const [fontSize, setFontSize] = useState<number>(
    () => Number(localStorage.getItem('mv:fontSize')) || 15
  )

  const richRef = useRef<RichEditorHandle | null>(null)
  const splitRef = useRef<SplitCodeEditorHandle | null>(null)
  const previewRef = useRef<HTMLDivElement | null>(null)

  const isRichMode = viewMode === 'edit'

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
    if (viewMode !== 'edit') return previewHeadings
    return showOutline ? extractHeadingsFromMarkdown(note?.contentMd || '') : []
  }, [viewMode, previewHeadings, showOutline, note?.contentMd])

  const folderOptions = useMemo(
    () => [{ value: '', label: '根目录' }, ...folders.map((f) => ({ value: f.id, label: f.name }))],
    [folders]
  )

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

  const handleJumpHeading = useCallback(
    (h: TocHeading) => {
      const idx = headings.findIndex((item) => item.id === h.id)
      if (isRichMode && idx >= 0) {
        richRef.current?.jumpToHeadingIndex(idx)
        return
      }
      const el = previewRef.current?.querySelector(`#${h.id}`)
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      splitRef.current?.jumpToLine(h.line)
    },
    [headings, isRichMode]
  )

  const handlePreviewClick = useCallback(
    async (e: React.MouseEvent<HTMLDivElement>) => {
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
    },
    [note, onChangeContent, onOpenWikiLink]
  )

  const handleCopyRichText = async () => {
    if (!note) return
    commitFocusedNodeViewDraft()
    const { renderMarkdownWithToc } = await import('../utils/markdown')
    const html = renderMarkdownWithToc(note.contentMd).html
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
          className={`h-12 shrink-0 titlebar-drag border-b border-separator flex items-center ${
            sidebarCollapsed && isMac ? 'pl-[78px] pr-3.5' : 'px-3.5'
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
        onCopyRichText={() => void handleCopyRichText()}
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
        onDeleteNote={() => void onDeleteNote(note.id)}
      />

      {showFormatBar && viewMode !== 'preview' && !note.isDeleted && (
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

      {/* Editorial Title & Single-Line Metadata (soft document-width divider instead of hard full-bleed bar) */}
      <div className="shrink-0">
        <div
          className={
            viewMode === 'split'
              ? 'px-8 pt-6 pb-3.5 border-b border-separator/80'
              : 'max-w-[760px] w-full mx-auto px-8 pt-7 pb-4 border-b border-separator/75'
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
            className="w-full text-doc-title leading-[1.28] tracking-[-0.024em] bg-transparent text-primary placeholder:text-tertiary/70 focus:outline-none select-text"
          />

          <div className="mt-2.5 flex items-center flex-wrap gap-1.5 text-caption text-secondary">
            <DropdownSelect
              ariaLabel="选择所属文件夹"
              disabled={note.isDeleted}
              value={note.folderId || ''}
              options={folderOptions}
              leadingIcon={<FolderIcon className="w-3.5 h-3.5" strokeWidth={1.75} />}
              size="xs"
              variant="ghost"
              menuWidthClass="w-48"
              className="-ml-2"
              onChange={(val) => onChangeFolder(val || null)}
            />

            <span className="text-tertiary/60">·</span>
            <span className="text-tertiary tabular-nums">{formatRelativeTime(note.updatedAt)}编辑</span>

            {note.tags.length > 0 && <span className="text-tertiary/60">·</span>}

            {note.tags.map((tag) => (
              <span
                key={tag.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-subtle border border-separator/80 text-secondary text-caption hover:border-separator-strong transition-colors"
              >
                <span>#{tag.name}</span>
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
                  className="w-24 px-2.5 py-0.5 text-caption rounded-full border border-accent bg-window text-primary focus:outline-none focus:ring-2 focus:ring-accent/20 select-text"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingTag(true)}
                  className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-caption text-tertiary hover:text-accent hover:bg-accent-soft transition-colors"
                >
                  <Plus className="w-3 h-3" strokeWidth={1.85} />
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
            ref={richRef}
            note={note}
            isDark={isDark}
            showFormatBar={showFormatBar}
            onDirty={onDirty}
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
          <Suspense fallback={<div className="flex-1 basis-1/2 bg-window border-r border-separator" />}>
            <SplitCodeEditor
              ref={splitRef}
              note={note}
              isDark={isDark}
              previewRef={previewRef}
              onOpenTableModal={() => setTableModalOpen(true)}
              onPickImage={(f, t) => void handlePickImage(f, t)}
              onChangeContent={onChangeContent}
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
              note={note}
              isDark={isDark}
              isSplit={viewMode === 'split'}
              previewRef={previewRef}
              onClick={(e) => void handlePreviewClick(e)}
              onOpenTemplates={onOpenTemplates}
              onOpenTableModal={() => setTableModalOpen(true)}
              onHeadingsChange={setPreviewHeadings}
            />
          </Suspense>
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

      {tableModalOpen && (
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
      )}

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

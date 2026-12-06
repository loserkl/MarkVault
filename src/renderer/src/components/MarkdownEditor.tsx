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
import type { Folder, Note, NoteSummary, PublishTheme } from '@shared/types'
import { polishMarkdownTypography } from '@shared/textPolish'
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
  type RichEditorHandle
} from './editor/RichMarkdownEditor'
import type { SplitCodeEditorHandle } from './editor/SplitCodeEditor'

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
  onSaveAsTemplate?: (noteId: string) => Promise<void>
  onOpenNoteReminder?: () => void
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
  showAiPanel?: boolean
  onToggleAiPanel?: () => void
  onOpenAiSettings?: () => void
  onCreateNoteFromAi?: (title: string, markdown: string) => Promise<void>
  tabsBar?: React.ReactNode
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
  onSaveAsTemplate,
  onOpenNoteReminder,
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
  showAiPanel = false,
  onToggleAiPanel,
  onOpenAiSettings,
  onCreateNoteFromAi,
  tabsBar,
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
  const lastLightboxSrcRef = useRef<string | null>(null)
  if (lightboxSrc) lastLightboxSrcRef.current = lightboxSrc
  const lightboxPresence = usePresence(Boolean(lightboxSrc), 185)
  const [tableModalOpen, setTableModalOpen] = useState(false)
  const [activeFormat, setActiveFormat] = useState<ActiveFormatState>(EMPTY_FORMAT_STATE)
  const [previewHeadings, setPreviewHeadings] = useState<TocHeading[]>([])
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
    localStorage.setItem('mv:typewriterMode', typewriterMode ? '1' : '0')
    localStorage.setItem('mv:paragraphFocus', paragraphFocus ? '1' : '0')
  }, [fontStyle, fontSize, showFormatBar, typewriterMode, paragraphFocus])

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

  const renderAiDrawer = () => (
    <SatinDrawer open={Boolean(showAiPanel)} widthPx={360} side="right">
      <Suspense fallback={<div className="w-[360px] h-full border-l border-separator bg-sidebar" />}>
        <AiAssistantPanel
          note={note}
          onClose={() => onToggleAiPanel?.()}
          onOpenSettings={() => onOpenAiSettings?.()}
          onInsertToNote={handleInsertMarkdownFromAi}
          onCreateNoteFromAi={async (title, md) => {
            if (onCreateNoteFromAi) {
              await onCreateNoteFromAi(title, md)
            }
          }}
          onToast={onToast}
        />
      </Suspense>
    </SatinDrawer>
  )

  if (!note) {
    return (
      <main className="flex-1 h-full flex bg-window mv-ambient-hero overflow-hidden">
        <div className="flex-1 min-w-0 h-full flex flex-col">
          <div
            className={`h-12 shrink-0 titlebar-drag border-b border-separator flex items-center justify-between ${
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
    <main className="flex-1 min-w-0 h-full flex flex-col bg-window relative">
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
        onToggleOutline={() => setShowOutline((v) => !v)}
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
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] bg-subtle/80 border border-separator/75 text-secondary text-caption hover:border-separator-strong transition-colors"
              >
                <span className="text-tertiary">#</span>
                <span>{tag.name}</span>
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
                  className="w-24 px-2 py-0.5 text-caption rounded-[5px] border border-accent bg-window text-primary focus:outline-none focus:ring-2 focus:ring-accent/20 select-text"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingTag(true)}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-[5px] text-caption text-tertiary hover:text-accent hover:bg-subtle transition-colors"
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
            typewriterMode={typewriterMode}
            paragraphFocus={paragraphFocus}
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

        <SatinDrawer open={showOutline} widthPx={240} side="right">
          <OutlinePanel
            noteTitle={note.title}
            headings={headings}
            backlinks={backlinks}
            onJumpHeading={handleJumpHeading}
            onSelectNote={onSelectNote}
          />
        </SatinDrawer>

        {renderAiDrawer()}
      </div>

      <EditorFooter
        wordCount={note.wordCount}
        contentMd={note.contentMd}
        saving={saving}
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

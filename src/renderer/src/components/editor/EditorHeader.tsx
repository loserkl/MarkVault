import React, { useRef, useState } from 'react'
import {
  Table as TableIcon,
  Image as ImageIcon,
  Plus,
  ListTree,
  Share,
  MoreHorizontal,
  PanelLeft,
  FileCode,
  MessageSquareQuote,
  Sigma,
  GitFork,
  ChevronsUpDown,
  Link as LinkIcon,
  FileSymlink,
  Calendar,
  Copy,
  FileText,
  FileType2,
  Printer,
  FileCode2,
  FileSpreadsheet,
  FileArchive,
  Database,
  History,
  Search,
  Maximize2,
  Minimize2,
  Pin,
  Star,
  Trash2,
  Minus,
  BookmarkPlus,
  BellPlus,
  ListOrdered,
  Sparkles,
  Focus,
  AlignVerticalJustifyCenter,
  BookOpen,
  MessageCircle
} from 'lucide-react'
import type { Note, PublishTheme } from '@shared/types'
import {
  IconButton,
  MenuItem,
  MenuSection,
  MenuSeparator,
  PortalMenu,
  SegmentedControl
} from '../../ui'

export type EditorViewMode = 'edit' | 'split' | 'preview'
export type EditorFontStyle = 'sans' | 'serif' | 'mono'

interface EditorHeaderProps {
  note: Note
  isMac: boolean
  sidebarCollapsed: boolean
  viewMode: EditorViewMode
  showFormatBar: boolean
  showOutline: boolean
  showAiPanel?: boolean
  backlinksCount: number
  fontStyle: EditorFontStyle
  fontSize: number
  typewriterMode?: boolean
  paragraphFocus?: boolean
  onToggleSidebar: () => void
  onToggleFormatBar: () => void
  onViewModeChange: (mode: EditorViewMode) => void
  onToggleOutline: () => void
  onToggleAiPanel?: () => void
  onFontStyleChange: (style: EditorFontStyle) => void
  onFontSizeChange: (size: number) => void
  onToggleTypewriter?: () => void
  onToggleParagraphFocus?: () => void
  onPolishTypography?: () => void
  onInsertCodeBlock: () => void
  onOpenTableModal: () => void
  onPickImage: () => void
  onInsertCallout: () => void
  onInsertMathBlock: () => void
  onInsertMermaidBlock: () => void
  onInsertDetailsBlock: () => void
  onInsertHorizontalRule: () => void
  onOpenLinkPrompt: () => void
  onOpenWikiLinkPrompt: () => void
  onInsertTimestamp: () => void
  onInsertToc?: () => void
  onCopyRichText: (theme?: PublishTheme) => void
  onExportNote: (format: 'md' | 'md_zip' | 'docx' | 'html' | 'pdf' | 'txt' | 'csv') => void
  onExportVaultZip: () => void
  onExportSqliteBackup: () => void
  onOpenHistory: () => void
  onOpenFind: () => void
  onTogglePin: () => void
  onToggleFavorite: () => void
  onDuplicateNote: () => void
  onSaveAsTemplate?: () => void
  onOpenNoteReminder?: () => void
  onDeleteNote: () => void
}

export const EditorHeader: React.FC<EditorHeaderProps> = React.memo(({
  note,
  isMac,
  sidebarCollapsed,
  viewMode,
  showFormatBar,
  showOutline,
  showAiPanel = false,
  backlinksCount,
  fontStyle,
  fontSize,
  typewriterMode = false,
  paragraphFocus = false,
  onToggleSidebar,
  onToggleFormatBar,
  onViewModeChange,
  onToggleOutline,
  onToggleAiPanel,
  onFontStyleChange,
  onFontSizeChange,
  onToggleTypewriter,
  onToggleParagraphFocus,
  onPolishTypography,
  onInsertCodeBlock,
  onOpenTableModal,
  onPickImage,
  onInsertCallout,
  onInsertMathBlock,
  onInsertMermaidBlock,
  onInsertDetailsBlock,
  onInsertHorizontalRule,
  onOpenLinkPrompt,
  onOpenWikiLinkPrompt,
  onInsertTimestamp,
  onInsertToc,
  onCopyRichText,
  onExportNote,
  onExportVaultZip,
  onExportSqliteBackup,
  onOpenHistory,
  onOpenFind,
  onTogglePin,
  onToggleFavorite,
  onDuplicateNote,
  onSaveAsTemplate,
  onOpenNoteReminder,
  onDeleteNote
}) => {
  const [openMenu, setOpenMenu] = useState<'insert' | 'share' | 'more' | null>(null)
  const insertBtnRef = useRef<HTMLButtonElement | null>(null)
  const shareBtnRef = useRef<HTMLButtonElement | null>(null)
  const moreBtnRef = useRef<HTMLButtonElement | null>(null)

  const canEdit = viewMode !== 'preview' && !note.isDeleted

  return (
    <header
      className={`${
        sidebarCollapsed ? 'h-12' : 'h-10'
      } shrink-0 titlebar-drag border-b border-separator/55 flex items-center justify-between gap-2 bg-window/85 backdrop-blur-md overflow-hidden ${
        sidebarCollapsed && isMac ? 'pl-[78px] pr-3.5' : 'px-3.5'
      }`}
    >
      {/* Left: Expand Sidebar (when collapsed) + Outline Toggle + Format & Quick Insert Controls */}
      <div
        onMouseDown={(e) => e.preventDefault()}
        className="flex items-center gap-0.5 min-w-0 overflow-x-auto mv-thin-scroll titlebar-no-drag"
      >
        {sidebarCollapsed && (
          <IconButton label="展开侧边栏" shortcut="Mod+\\" onClick={onToggleSidebar}>
            <PanelLeft className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
        )}

        <div className="relative shrink-0">
          <IconButton label="文档目录与反向链接" active={showOutline} onClick={onToggleOutline}>
            <ListTree className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          {backlinksCount > 0 && !showOutline && (
            <span className="pointer-events-none absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-accent ring-2 ring-window" />
          )}
        </div>

        {canEdit && (
          <>
            <IconButton
              label={showFormatBar ? '收起格式栏' : '展开格式栏'}
              active={showFormatBar}
              onClick={onToggleFormatBar}
            >
              <span className="text-[12.5px] font-semibold tracking-tight">Aa</span>
            </IconButton>

            <div className="w-px h-3.5 bg-separator/75 mx-1 shrink-0" />

            <IconButton label="插入代码块" shortcut="Mod+Shift+C" onClick={onInsertCodeBlock}>
              <FileCode className="w-4 h-4" strokeWidth={1.75} />
            </IconButton>

            <IconButton label="插入表格" onClick={onOpenTableModal}>
              <TableIcon className="w-4 h-4" strokeWidth={1.75} />
            </IconButton>

            <IconButton label="插入图片" onClick={onPickImage}>
              <ImageIcon className="w-4 h-4" strokeWidth={1.75} />
            </IconButton>

            <IconButton
              ref={insertBtnRef}
              label="插入更多内容块"
              active={openMenu === 'insert'}
              onClick={() => setOpenMenu((m) => (m === 'insert' ? null : 'insert'))}
            >
              <Plus className="w-4 h-4" strokeWidth={1.75} />
            </IconButton>
          </>
        )}
      </div>

      {/* Right: Segmented Mode + AI Pill + Favorite + Share + More */}
      <div
        onMouseDown={(e) => e.preventDefault()}
        className="flex items-center gap-1.5 shrink-0 titlebar-no-drag"
      >
        <SegmentedControl<EditorViewMode>
          value={viewMode}
          onChange={onViewModeChange}
          options={[
            { value: 'edit', label: '写作' },
            { value: 'split', label: '源码' },
            { value: 'preview', label: '阅读' }
          ]}
        />

        <div className="flex items-center gap-0.5 pl-0.5">
          {onToggleAiPanel && (
            <button
              type="button"
              title="AI 写作助手 (⌘J)"
              aria-label="AI 写作助手"
              onClick={onToggleAiPanel}
              className={`h-7 px-2.5 rounded-[8px] inline-flex items-center gap-1 text-caption font-medium transition-all duration-150 active:scale-[0.95] mr-0.5 ${
                showAiPanel
                  ? 'bg-accent-soft text-accent ring-1 ring-accent/25'
                  : 'bg-subtle/75 text-secondary hover:bg-accent-soft/80 hover:text-accent'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" strokeWidth={1.85} />
              <span>AI</span>
            </button>
          )}

          {!note.isDeleted && (
            <IconButton
              label={note.isFavorite ? '取消收藏' : '加入收藏夹'}
              active={note.isFavorite}
              onClick={onToggleFavorite}
            >
              <Star
                className={`w-4 h-4 transition-colors ${
                  note.isFavorite ? 'fill-warning text-warning' : ''
                }`}
                strokeWidth={1.75}
              />
            </IconButton>
          )}

          <IconButton
            ref={shareBtnRef}
            label="导出与分享"
            active={openMenu === 'share'}
            onClick={() => setOpenMenu((m) => (m === 'share' ? null : 'share'))}
          >
            <Share className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>

          <IconButton
            ref={moreBtnRef}
            label="更多操作"
            active={openMenu === 'more'}
            onClick={() => setOpenMenu((m) => (m === 'more' ? null : 'more'))}
          >
            <MoreHorizontal className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
        </div>
      </div>

      {/* Portal: Insert Block Menu */}
      <PortalMenu
        open={openMenu === 'insert'}
        anchorEl={insertBtnRef.current}
        align="left"
        widthClass="w-56"
        onClose={() => setOpenMenu(null)}
      >
        <MenuSection title="插入内容块" />
        <MenuItem
          icon={<FileCode className="w-4 h-4" strokeWidth={1.75} />}
          label="代码块"
          shortcut="Mod+Shift+C"
          onSelect={onInsertCodeBlock}
        />
        <MenuItem
          icon={<MessageSquareQuote className="w-4 h-4" strokeWidth={1.75} />}
          label="提示卡片"
          onSelect={onInsertCallout}
        />
        <MenuItem
          icon={<Sigma className="w-4 h-4" strokeWidth={1.75} />}
          label="数学公式"
          onSelect={onInsertMathBlock}
        />
        <MenuItem
          icon={<GitFork className="w-4 h-4" strokeWidth={1.75} />}
          label="Mermaid 流程图"
          onSelect={onInsertMermaidBlock}
        />
        <MenuItem
          icon={<ChevronsUpDown className="w-4 h-4" strokeWidth={1.75} />}
          label="折叠详情块"
          onSelect={onInsertDetailsBlock}
        />
        <MenuItem
          icon={<Minus className="w-4 h-4" strokeWidth={1.75} />}
          label="分割线"
          onSelect={onInsertHorizontalRule}
        />
        <MenuSeparator />
        <MenuItem
          icon={<LinkIcon className="w-4 h-4" strokeWidth={1.75} />}
          label="超链接"
          onSelect={onOpenLinkPrompt}
        />
        <MenuItem
          icon={<FileSymlink className="w-4 h-4" strokeWidth={1.75} />}
          label="双链笔记"
          onSelect={onOpenWikiLinkPrompt}
        />
        <MenuItem
          icon={<Calendar className="w-4 h-4" strokeWidth={1.75} />}
          label="当前日期时间"
          onSelect={onInsertTimestamp}
        />
        {onInsertToc && (
          <MenuItem
            icon={<ListOrdered className="w-4 h-4" strokeWidth={1.75} />}
            label="一键生成文档目录 (TOC)"
            onSelect={onInsertToc}
          />
        )}
      </PortalMenu>

      {/* Portal: Share & Export Menu */}
      <PortalMenu
        open={openMenu === 'share'}
        anchorEl={shareBtnRef.current}
        align="right"
        widthClass="w-60"
        onClose={() => setOpenMenu(null)}
      >
        <MenuSection title="一键富文本复制" />
        <MenuItem
          icon={<Copy className="w-4 h-4" strokeWidth={1.75} />}
          label="复制为富文本（Apple 极简）"
          onSelect={() => onCopyRichText('apple')}
        />
        <MenuItem
          icon={<MessageCircle className="w-4 h-4" strokeWidth={1.75} />}
          label="复制到公众号 / 飞书"
          onSelect={() => onCopyRichText('wechat')}
        />
        <MenuItem
          icon={<BookOpen className="w-4 h-4" strokeWidth={1.75} />}
          label="复制为纸墨杂志风"
          onSelect={() => onCopyRichText('editorial')}
        />
        <MenuSeparator />
        <MenuSection title="导出文件" />
        <MenuItem
          icon={<FileText className="w-4 h-4" strokeWidth={1.75} />}
          label="导出 Markdown (.md)"
          onSelect={() => onExportNote('md')}
        />
        <MenuItem
          icon={<FileType2 className="w-4 h-4" strokeWidth={1.75} />}
          label="导出 Word (.docx)"
          onSelect={() => onExportNote('docx')}
        />
        <MenuItem
          icon={<Printer className="w-4 h-4" strokeWidth={1.75} />}
          label="导出 PDF (.pdf)"
          onSelect={() => onExportNote('pdf')}
        />
        <MenuItem
          icon={<FileCode2 className="w-4 h-4" strokeWidth={1.75} />}
          label="导出单文件 HTML"
          onSelect={() => onExportNote('html')}
        />
        <MenuItem
          icon={<FileSpreadsheet className="w-4 h-4" strokeWidth={1.75} />}
          label="导出表格为 CSV"
          onSelect={() => onExportNote('csv')}
        />
        <MenuItem
          icon={<FileText className="w-4 h-4" strokeWidth={1.75} />}
          label="导出纯文本 (.txt)"
          onSelect={() => onExportNote('txt')}
        />
        <MenuSeparator />
        <MenuItem
          icon={<FileArchive className="w-4 h-4" strokeWidth={1.75} />}
          label="导出全部笔记 (.zip)"
          onSelect={onExportVaultZip}
        />
        <MenuItem
          icon={<Database className="w-4 h-4" strokeWidth={1.75} />}
          label="导出 SQLite 备份"
          onSelect={onExportSqliteBackup}
        />
      </PortalMenu>

      {/* Portal: More Actions & Typography Menu */}
      <PortalMenu
        open={openMenu === 'more'}
        anchorEl={moreBtnRef.current}
        align="right"
        widthClass="w-64"
        onClose={() => setOpenMenu(null)}
      >
        <div className="px-2 py-2 space-y-2">
          <div className="text-caption font-medium text-secondary">排版样式</div>
          <SegmentedControl<EditorFontStyle>
            fullWidth
            value={fontStyle}
            onChange={onFontStyleChange}
            options={[
              { value: 'sans', label: '无衬线' },
              { value: 'serif', label: '衬线体' },
              { value: 'mono', label: '等宽体' }
            ]}
          />
          <div className="flex items-center gap-2 pt-1">
            <span className="text-caption text-secondary shrink-0">字号</span>
            <input
              type="range"
              min={13}
              max={19}
              value={fontSize}
              onChange={(e) => onFontSizeChange(Number(e.target.value))}
              className="flex-1 accent-accent"
            />
            <span className="text-caption font-mono text-secondary w-8 text-right tabular-nums">
              {fontSize}px
            </span>
          </div>
        </div>
        <MenuSeparator />
        {canEdit && (
          <>
            <MenuSection title="写作辅助" />
            {onPolishTypography && (
              <MenuItem
                icon={<Sparkles className="w-4 h-4" strokeWidth={1.75} />}
                label="一键中英智能排版"
                onSelect={onPolishTypography}
              />
            )}
            {viewMode === 'edit' && onToggleTypewriter && (
              <MenuItem
                icon={<AlignVerticalJustifyCenter className="w-4 h-4" strokeWidth={1.75} />}
                label="打字机滚动"
                checked={typewriterMode}
                onSelect={onToggleTypewriter}
              />
            )}
            {viewMode === 'edit' && onToggleParagraphFocus && (
              <MenuItem
                icon={<Focus className="w-4 h-4" strokeWidth={1.75} />}
                label="段落聚焦"
                checked={paragraphFocus}
                onSelect={onToggleParagraphFocus}
              />
            )}
            <MenuSeparator />
          </>
        )}
        <MenuItem
          icon={<History className="w-4 h-4" strokeWidth={1.75} />}
          label="历史版本"
          onSelect={onOpenHistory}
        />
        {canEdit && (
          <MenuItem
            icon={<Search className="w-4 h-4" strokeWidth={1.75} />}
            label="查找与替换"
            shortcut="Mod+F"
            onSelect={onOpenFind}
          />
        )}
        <MenuItem
          icon={
            sidebarCollapsed ? (
              <Minimize2 className="w-4 h-4" strokeWidth={1.75} />
            ) : (
              <Maximize2 className="w-4 h-4" strokeWidth={1.75} />
            )
          }
          label={sidebarCollapsed ? '显示侧边栏' : '专注模式'}
          shortcut="Mod+\\"
          onSelect={onToggleSidebar}
        />
        {!note.isDeleted && (
          <>
            <MenuSeparator />
            <MenuItem
              icon={<Pin className="w-4 h-4" strokeWidth={1.75} />}
              label={note.isPinned ? '取消置顶' : '置顶笔记'}
              onSelect={onTogglePin}
            />
            <MenuItem
              icon={<Star className="w-4 h-4" strokeWidth={1.75} />}
              label={note.isFavorite ? '取消收藏' : '加入收藏夹'}
              onSelect={onToggleFavorite}
            />
            <MenuItem
              icon={<Copy className="w-4 h-4" strokeWidth={1.75} />}
              label="创建副本"
              onSelect={onDuplicateNote}
            />
            {onSaveAsTemplate && (
              <MenuItem
                icon={<BookmarkPlus className="w-4 h-4" strokeWidth={1.75} />}
                label="存为我的模板"
                onSelect={onSaveAsTemplate}
              />
            )}
            {onOpenNoteReminder && (
              <MenuItem
                icon={<BellPlus className="w-4 h-4" strokeWidth={1.75} />}
                label="为此笔记设提醒"
                onSelect={onOpenNoteReminder}
              />
            )}
            <MenuSeparator />
            <MenuItem
              icon={<Trash2 className="w-4 h-4" strokeWidth={1.75} />}
              label="移到废纸篓"
              danger
              onSelect={onDeleteNote}
            />
          </>
        )}
      </PortalMenu>
    </header>
  )
})
EditorHeader.displayName = 'EditorHeader'

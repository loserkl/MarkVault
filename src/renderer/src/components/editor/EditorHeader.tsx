import React, { useRef, useState } from 'react'
import {
  Table as TableIcon,
  Image as ImageIcon,
  Plus,
  ListTree,
  Share,
  MoreHorizontal,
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
import type { InstalledPluginRecord, Note, PublishTheme } from '@shared/types'
import {
  IconButton,
  MenuItem,
  MenuSection,
  MenuSeparator,
  PortalMenu,
  SegmentedControl
} from '../../ui'
import { PluginToolbarMenu } from './PluginToolbarMenu'

export type EditorViewMode = 'edit' | 'split' | 'preview'
export type EditorFontStyle = 'sans' | 'serif' | 'mono'

interface EditorHeaderProps {
  note: Note
  sidebarCollapsed: boolean
  viewMode: EditorViewMode
  showFormatBar: boolean
  showOutline: boolean
  showAiPanel?: boolean
  plugins?: InstalledPluginRecord[]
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
  onOpenPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onInstallPluginFromFile?: () => void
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
  sidebarCollapsed,
  viewMode,
  showFormatBar,
  showOutline,
  showAiPanel = false,
  plugins = [],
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
  onOpenPlugin,
  onOpenPluginCenter,
  onInstallPluginFromFile,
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
    <header className="mv-toolbar shrink-0">
      <div onMouseDown={(e) => e.preventDefault()} className="mv-editor-mode">
        <SegmentedControl<EditorViewMode>
          label="编辑视图"
          value={viewMode}
          onChange={onViewModeChange}
          options={[
            { value: 'edit', label: '写作' },
            { value: 'split', label: '源码' },
            { value: 'preview', label: '阅读' }
          ]}
        />
      </div>

      {canEdit && (
        <div onMouseDown={(e) => e.preventDefault()} className="mv-editor-insert">
          <IconButton
            label={showFormatBar ? '收起格式栏' : '展开格式栏'}
            active={showFormatBar}
            aria-expanded={showFormatBar}
            className="mv-format-toggle mv-editor-action"
            onClick={onToggleFormatBar}
          >
            <span className="text-[12.5px] font-semibold tracking-tight">Aa</span>
            <span className="mv-editor-action-label">格式</span>
          </IconButton>
          <IconButton
            ref={insertBtnRef}
            label="插入更多内容块"
            active={openMenu === 'insert'}
            aria-expanded={openMenu === 'insert'}
            className="mv-editor-action"
            onClick={() => setOpenMenu((m) => (m === 'insert' ? null : 'insert'))}
          >
            <Plus className="w-4 h-4" strokeWidth={1.75} />
            <span className="mv-editor-action-label">插入</span>
          </IconButton>
          <span aria-hidden="true" className="mv-editor-action-divider" />
          <IconButton label="插入表格" onClick={onOpenTableModal}>
            <TableIcon className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          <IconButton label="插入图片" onClick={onPickImage}>
            <ImageIcon className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          <IconButton label="插入代码块" shortcut="Mod+Shift+C" onClick={onInsertCodeBlock}>
            <FileCode className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
        </div>
      )}

      <div onMouseDown={(e) => e.preventDefault()} className="mv-toolbar-actions">
        <div className="mv-editor-inspection-actions">
          <div className="relative shrink-0">
            <IconButton label="文档目录与反向链接" active={showOutline} aria-expanded={showOutline} className="mv-editor-action" onClick={onToggleOutline}>
              <ListTree className="w-4 h-4" strokeWidth={1.75} />
              <span className="mv-editor-action-label">大纲</span>
            </IconButton>
            {backlinksCount > 0 && !showOutline && (
              <span className="pointer-events-none absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-accent ring-2 ring-window" />
            )}
          </div>
          {onToggleAiPanel && (
            <IconButton label="AI 写作助手" shortcut="Mod+J" className="mv-editor-action" active={showAiPanel} aria-expanded={showAiPanel} onClick={onToggleAiPanel}>
              <Sparkles className="w-4 h-4" strokeWidth={1.85} />
              <span>AI</span>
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
        <span aria-hidden="true" className="mv-editor-action-divider" />
        {!note.isDeleted && (
          <IconButton label={note.isFavorite ? '取消收藏' : '加入收藏夹'} active={note.isFavorite} onClick={onToggleFavorite}>
            <Star className={`w-4 h-4 ${note.isFavorite ? 'fill-warning text-warning' : ''}`} strokeWidth={1.75} />
          </IconButton>
        )}
        <IconButton
          ref={shareBtnRef}
          label="导出与分享"
          active={openMenu === 'share'}
          aria-expanded={openMenu === 'share'}
          className="mv-editor-action"
          onClick={() => setOpenMenu((m) => (m === 'share' ? null : 'share'))}
        >
          <Share className="w-4 h-4" strokeWidth={1.75} />
          <span className="mv-editor-action-label">导出</span>
        </IconButton>
        <IconButton
          ref={moreBtnRef}
          label="更多操作"
          active={openMenu === 'more'}
          aria-expanded={openMenu === 'more'}
          onClick={() => setOpenMenu((m) => (m === 'more' ? null : 'more'))}
        >
          <MoreHorizontal className="w-4 h-4" strokeWidth={1.75} />
        </IconButton>
      </div>

      {/* Portal: Insert Block Menu */}
      <PortalMenu
        open={openMenu === 'insert'}
        anchorEl={insertBtnRef.current}
        align="left"
        widthClass="w-56"
        onClose={() => setOpenMenu(null)}
      >
        <MenuSection title="内容与媒体" />
        <MenuItem icon={<TableIcon className="w-4 h-4" strokeWidth={1.75} />} label="表格" onSelect={onOpenTableModal} />
        <MenuItem icon={<ImageIcon className="w-4 h-4" strokeWidth={1.75} />} label="图片" onSelect={onPickImage} />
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
        <MenuSection title="链接与引用" />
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
        <MenuSeparator />
        <MenuSection title="文档结构" />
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

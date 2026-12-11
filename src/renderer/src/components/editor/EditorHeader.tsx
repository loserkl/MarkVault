// 工具栏鼠标按下时保留编辑器选区，格式化命令才能作用于原文字。
import { EDITOR_GUIDES } from '../../data/pageGuides'
import { PageGuide } from '../../ui/PageGuide'
import { ContentZoomControls } from '../ContentZoomControls'
import { NoteMenuItems } from '../NoteMenu'
import { Slider } from '../../ui'
import { shortcut } from '../../data/shortcuts'
import React, { useRef, useState } from 'react'
import {
  PanelLeft,
  PanelLeftClose,
  PanelRight,
  Camera,
  Share,
  MoreHorizontal,
  Copy,
  ArrowUpToLine,
  ArrowDownToLine,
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
  Star,
  Sparkles,
  Focus,
  AlignVerticalJustifyCenter,
  BookOpen,
  MessageCircle,
  Lock,
  LockOpen
} from 'lucide-react'
import type { InstalledPluginRecord, Note, PublishTheme } from '@shared/types'
import {
  IconButton,
  MenuItem,
  MenuSection,
  MenuSeparator,
  PortalMenu,
  SegmentedControl,
  useToast
} from '../../ui'
import { PluginToolbarMenu } from './PluginToolbarMenu'

export type EditorViewMode = 'edit' | 'split' | 'preview'
export type EditorFontStyle = 'sans' | 'serif' | 'mono'

interface EditorHeaderProps {
  note: Note
  workspaceVisible?: boolean
  sidebarCollapsed: boolean
  focusMode?: boolean
  viewMode: EditorViewMode
  showFormatBar: boolean
  showOutline: boolean
  showAiPanel?: boolean
  plugins?: InstalledPluginRecord[]
  backlinksCount: number
  fontStyle: EditorFontStyle
  fontSize: number
  docZoom: number
  typewriterMode?: boolean
  paragraphFocus?: boolean
  onToggleSidebar: () => void
  onToggleFocus?: () => void
  onToggleFormatBar: () => void
  onViewModeChange: (mode: EditorViewMode) => void
  onToggleOutline: () => void
  onToggleAiPanel?: () => void
  onOpenPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onInstallPluginFromFile?: () => void
  onFontStyleChange: (style: EditorFontStyle) => void
  onFontSizeChange: (size: number) => void
  onDocZoomChange: (zoom: number) => void
  onToggleTypewriter?: () => void
  onToggleParagraphFocus?: () => void
  onPolishTypography?: () => void
  onCopyMarkdown: () => void
  onCopyRichText: (theme?: PublishTheme) => void
  onExportNote: (format: 'md' | 'md_zip' | 'docx' | 'html' | 'pdf' | 'txt' | 'csv') => void
  onExportVaultZip: () => void
  onExportSqliteBackup: () => void
  onOpenHistory: () => void
  onOpenFind: () => void
  onJumpToEdge: (edge: 'start' | 'end') => void
  onTogglePin: () => void
  onToggleFavorite: () => void
  lockSessionUnlocked?: boolean
  onToggleLock?: () => void
  onRelockSession?: () => void
  onDuplicateNote: () => void
  onSaveAsTemplate?: () => void
  onOpenNoteReminder?: () => void
  onDeleteNote: () => void
  onCopyNoteLink?: () => void
  onMoveNotePicker?: (anchor: HTMLElement) => void
}

export const EditorHeader: React.FC<EditorHeaderProps> = React.memo(({
  note,
  workspaceVisible = true,
  sidebarCollapsed,
  focusMode = false,
  viewMode,
  showFormatBar,
  showOutline,
  showAiPanel = false,
  plugins = [],
  backlinksCount,
  fontStyle,
  fontSize,
  docZoom,
  typewriterMode = false,
  paragraphFocus = false,
  onToggleSidebar,
  onToggleFocus,
  onToggleFormatBar,
  onViewModeChange,
  onToggleOutline,
  onToggleAiPanel,
  onOpenPlugin,
  onOpenPluginCenter,
  onInstallPluginFromFile,
  onFontStyleChange,
  onFontSizeChange,
  onDocZoomChange,
  onToggleTypewriter,
  onToggleParagraphFocus,
  onPolishTypography,
  onCopyMarkdown,
  onCopyRichText,
  onExportNote,
  onExportVaultZip,
  onExportSqliteBackup,
  onOpenHistory,
  onOpenFind,
  onJumpToEdge,
  onTogglePin,
  onToggleFavorite,
  lockSessionUnlocked = false,
  onToggleLock,
  onRelockSession,
  onDuplicateNote,
  onSaveAsTemplate,
  onOpenNoteReminder,
  onDeleteNote,
  onCopyNoteLink,
  onMoveNotePicker
}) => {
  const toast = useToast()
  const [openMenu, setOpenMenu] = useState<'share' | 'more' | null>(null)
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

      <div onMouseDown={(e) => e.preventDefault()} className="mv-toolbar-actions">
        <div className="mv-editor-inspection-actions">
          <div className="relative shrink-0">
            <IconButton label="检查器" shortcut={shortcut('inspector')} active={showOutline} aria-expanded={showOutline} className="mv-editor-action" onClick={onToggleOutline}>
              <PanelRight className="w-4 h-4" strokeWidth={1.75} />
              <span className="mv-editor-action-label">检查器</span>
            </IconButton>
            {backlinksCount > 0 && !showOutline && (
              <span className="pointer-events-none absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-accent ring-2 ring-chrome" />
            )}
          </div>
          {onToggleAiPanel && (
            <IconButton label="AI 写作助手" shortcut={shortcut('ai')} className="mv-editor-action" active={showAiPanel} aria-expanded={showAiPanel} onClick={onToggleAiPanel}>
              <Sparkles className="w-4 h-4" strokeWidth={1.75} />
              <span className="mv-editor-action-label">AI</span>
            </IconButton>
          )}
          {onOpenPlugin && onOpenPluginCenter && (
            <>
              {plugins.some((p) => p.manifest.id === 'builtin.screenshot-pin' && p.enabled) && (
                <IconButton
                  label="区域截图（右键管理贴图）"
                  shortcut={shortcut('screenshotPin')}
                  className="mv-editor-action"
                  onClick={() => {
                    void window.api
                      .startInteractiveCapture({ restoreMainAfter: false })
                      .then((res) => {
                        if (res && !res.started && res.error) toast({ kind: 'error', message: res.error })
                      })
                      .catch((err) => {
                        toast({
                          kind: 'error',
                          message: err instanceof Error ? err.message : '启动区域截图失败'
                        })
                      })
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    onOpenPlugin('builtin.screenshot-pin:manager')
                  }}
                >
                  <Camera className="w-4 h-4" strokeWidth={1.75} />
                  <span className="mv-editor-action-label">截图</span>
                </IconButton>
              )}
              <PluginToolbarMenu
                plugins={plugins}
                onOpenPlugin={onOpenPlugin}
                onOpenPluginCenter={onOpenPluginCenter}
                onInstallPluginFromFile={onInstallPluginFromFile}
              />
            </>
          )}
        </div>
        <span aria-hidden="true" className="mv-editor-action-divider" />
        <PageGuide guide={EDITOR_GUIDES[viewMode]} active={workspaceVisible && !focusMode && !note.isDeleted} />
        {!note.isDeleted && (
          <IconButton
            label={note.isFavorite ? '取消收藏' : '加入收藏夹'}
            aria-pressed={note.isFavorite}
            className={note.isFavorite ? 'text-warning hover:bg-warning-soft' : undefined}
            onClick={onToggleFavorite}
          >
            <Star className={`w-4 h-4 ${note.isFavorite ? 'fill-warning text-warning' : ''}`} strokeWidth={1.75} />
          </IconButton>
        )}
        {!note.isDeleted && (note.isLocked && lockSessionUnlocked && onRelockSession ? (
          <IconButton
            label="立即重新上锁"
            active
            onClick={onRelockSession}
          >
            <LockOpen className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
        ) : !note.isLocked && onToggleLock ? (
          <IconButton
            label="锁定笔记"
            onClick={onToggleLock}
          >
            <Lock className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
        ) : null)}
      </div>
      <div onMouseDown={(e) => e.preventDefault()} className="mv-editor-primary-actions">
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
        <ContentZoomControls label="笔记内容缩放" value={docZoom} onChange={onDocZoomChange} />
      </div>

      {/* Portal: Share & Export Menu */}
      <PortalMenu
        open={openMenu === 'share'}
        anchorEl={shareBtnRef.current}
        align="right"
        widthClass="w-60"
        onClose={() => setOpenMenu(null)}
      >
        <MenuSection title="复制笔记" />
        <MenuItem
          icon={<FileCode2 className="w-4 h-4" strokeWidth={1.75} />}
          label="复制 Markdown 正文"
          onSelect={onCopyMarkdown}
        />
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
        {canEdit && (
          <>
            <MenuItem
              label={showFormatBar ? '收起格式栏' : '展开格式栏'}
              icon={<span className="font-semibold text-footnote">Aa</span>}
              checked={showFormatBar}
              onSelect={onToggleFormatBar}
            />
            <MenuSeparator />
          </>
        )}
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
            <Slider

              min={13}
              max={19}
              value={fontSize}
              onChange={(e) => onFontSizeChange(Number(e.target.value))}
              className="flex-1"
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
            shortcut={shortcut('find')}
            onSelect={onOpenFind}
          />
        )}
        <MenuItem
          icon={<ArrowUpToLine className="w-4 h-4" strokeWidth={1.75} />}
          label="跳到笔记开头"
          onSelect={() => onJumpToEdge('start')}
        />
        <MenuItem
          icon={<ArrowDownToLine className="w-4 h-4" strokeWidth={1.75} />}
          label="跳到笔记末尾"
          onSelect={() => onJumpToEdge('end')}
        />
        <MenuItem
          icon={
            sidebarCollapsed ? (
              <PanelLeft className="w-4 h-4" strokeWidth={1.75} />
            ) : (
              <PanelLeftClose className="w-4 h-4" strokeWidth={1.75} />
            )
          }
          label={sidebarCollapsed ? '展开笔记列表' : '收起笔记列表'}
          shortcut={shortcut('list')}
          onSelect={onToggleSidebar}
        />
        {onToggleFocus && (
          <MenuItem
            icon={
              focusMode ? (
                <Minimize2 className="w-4 h-4" strokeWidth={1.75} />
              ) : (
                <Maximize2 className="w-4 h-4" strokeWidth={1.75} />
              )
            }
            label={focusMode ? '退出专注模式' : '进入专注模式'}
            shortcut={shortcut('focus')}
            checked={focusMode}
            onSelect={onToggleFocus}
          />
        )}
        {!note.isDeleted && <>
          <MenuSeparator />
          <NoteMenuItems note={note} context={{
            pin: onTogglePin,
            favorite: onToggleFavorite,
            toggleLock: onToggleLock,
            relock: note.isLocked && lockSessionUnlocked ? onRelockSession : undefined,
            copyLink: onCopyNoteLink,
            duplicate: onDuplicateNote, saveTemplate: onSaveAsTemplate, remind: onOpenNoteReminder,
            move: onMoveNotePicker ? () => { if (moreBtnRef.current) onMoveNotePicker(moreBtnRef.current) } : undefined,
            remove: onDeleteNote
          }} />
        </>}
      </PortalMenu>
    </header>
  )
})
EditorHeader.displayName = 'EditorHeader'

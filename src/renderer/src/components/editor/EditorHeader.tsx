// 工具栏鼠标按下时保留编辑器选区，格式化命令才能作用于原文字。
import { NoteMenuItems } from '../NoteMenu'
import { Button, Slider, Switch } from '../../ui'
import { shortcut } from '../../data/shortcuts'
import { usePref, type DOC_WIDTHS, type LINE_HEIGHTS, type PARA_SPACINGS } from '../../utils/prefs'
import React, { useRef, useState } from 'react'
import {
  PanelLeftOpen,
  PanelLeftClose,
  PanelRight,
  Share,
  MoreHorizontal,
  Copy,
  ClipboardCopy,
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
  Sparkles,
  Focus,
  AlignVerticalJustifyCenter,
  BookOpen,
  MessageCircle,
  Lock,
  LockOpen,
  Send,
  Type
} from 'lucide-react'
import type { InstalledPluginRecord, Note, PublishTheme } from '@shared/types'
import { WEBHOOK_PROVIDERS, type WebhookChannel } from '@shared/webhook'
import {
  IconButton,
  MenuItem,
  MenuSection,
  MenuSeparator,
  Popover,
  PortalMenu,
  SegmentedControl
} from '../../ui'
import { AiToolbarMenu } from './AiToolbarMenu'
import { PluginToolbarMenu } from './PluginToolbarMenu'

export type EditorViewMode = 'edit' | 'split' | 'preview'
export type EditorFontStyle = 'sans' | 'serif' | 'mono'

type DocWidthOption = (typeof DOC_WIDTHS)[number]
type LineHeightOption = (typeof LINE_HEIGHTS)[number]
type ParaSpacingOption = (typeof PARA_SPACINGS)[number]

/**
 * Mounted lazily only while the `Aa` typography popover is open.
 * Updating lineHeight / paraSpacing / docWidth / firstLineIndent writes CSS dataset variables
 * directly on :root without causing the editor document tree to re-render.
 */
const TypographyPopoverContent: React.FC<{
  fontStyle: EditorFontStyle
  fontSize: number
  onFontStyleChange: (style: EditorFontStyle) => void
  onFontSizeChange: (size: number) => void
}> = React.memo(({ fontStyle, fontSize, onFontStyleChange, onFontSizeChange }) => {
  const [lineHeight, setLineHeight] = usePref('lineHeight')
  const [paraSpacing, setParaSpacing] = usePref('paraSpacing')
  const [docWidth, setDocWidth] = usePref('docWidth')
  const [firstLineIndent, setFirstLineIndent] = usePref('firstLineIndent')

  const isCustomized =
    fontStyle !== 'sans' ||
    fontSize !== 15 ||
    lineHeight !== '1.75' ||
    paraSpacing !== 'standard' ||
    docWidth !== 'wide' ||
    firstLineIndent

  const handleReset = () => {
    onFontStyleChange('sans')
    onFontSizeChange(15)
    setLineHeight('1.75')
    setParaSpacing('standard')
    setDocWidth('wide')
    setFirstLineIndent(false)
  }

  return (
    <div className="px-2.5 py-2 space-y-2.5">
      <div className="flex min-h-6 items-center justify-between">
        <span className="text-caption font-medium text-secondary">排版样式</span>
        {isCustomized && (
          <Button variant="plain" size="xs" onClick={handleReset}>
            恢复默认
          </Button>
        )}
      </div>

      <SegmentedControl<EditorFontStyle>
        fullWidth
        label="正文字体"
        value={fontStyle}
        onChange={onFontStyleChange}
        options={[
          { value: 'sans', label: '无衬线' },
          { value: 'serif', label: '衬线体' },
          { value: 'mono', label: '等宽体' }
        ]}
      />

      <div className="flex items-center gap-2">
        <span className="text-caption text-secondary shrink-0 w-7">字号</span>
        <Slider
          aria-label="正文字号"
          min={13}
          max={20}
          value={fontSize}
          onChange={(e) => onFontSizeChange(Number(e.target.value))}
          className="flex-1"
        />
        <span className="text-caption font-mono text-secondary w-9 text-right tabular-nums">
          {fontSize}px
        </span>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-caption text-secondary">行距</span>
          <span className="text-caption font-mono text-tertiary tabular-nums">{lineHeight}</span>
        </div>
        <SegmentedControl<LineHeightOption>
          fullWidth
          size="sm"
          label="行距"
          value={lineHeight}
          onChange={setLineHeight}
          options={[
            { value: '1.45', label: '1.45' },
            { value: '1.6', label: '1.6' },
            { value: '1.75', label: '1.75' },
            { value: '1.9', label: '1.9' },
            { value: '2.1', label: '2.1' }
          ]}
        />
      </div>

      <div className="space-y-1">
        <span className="text-caption text-secondary block">段距</span>
        <SegmentedControl<ParaSpacingOption>
          fullWidth
          size="sm"
          label="段落间距"
          value={paraSpacing}
          onChange={setParaSpacing}
          options={[
            { value: 'compact', label: '紧凑' },
            { value: 'standard', label: '标准' },
            { value: 'loose', label: '宽松' }
          ]}
        />
      </div>

      <div className="space-y-1">
        <span className="text-caption text-secondary block">版心宽度</span>
        <SegmentedControl<DocWidthOption>
          fullWidth
          size="sm"
          label="正文宽度"
          value={docWidth}
          onChange={setDocWidth}
          options={[
            { value: 'narrow', label: '窄' },
            { value: 'standard', label: '标准' },
            { value: 'wide', label: '宽' },
            { value: 'full', label: '全宽' }
          ]}
        />
      </div>

      <label className="flex items-center justify-between pt-1.5 border-t border-separator cursor-pointer select-none">
        <span className="text-caption text-secondary">中文首行缩进</span>
        <Switch ariaLabel="中文首行缩进" checked={firstLineIndent} onChange={setFirstLineIndent} />
      </label>
    </div>
  )
})
TypographyPopoverContent.displayName = 'TypographyPopoverContent'

interface EditorHeaderProps {
  note: Note
  workspaceVisible?: boolean
  sidebarCollapsed: boolean
  focusMode?: boolean
  viewMode: EditorViewMode
  showFormatBar: boolean
  formatBar?: React.ReactNode
  showOutline: boolean
  showAiPanel?: boolean
  plugins?: InstalledPluginRecord[]
  backlinksCount: number
  fontStyle: EditorFontStyle
  fontSize: number
  typewriterMode?: boolean
  paragraphFocus?: boolean
  onToggleSidebar: () => void
  onToggleFocus?: () => void
  onToggleFormatBar: () => void
  onViewModeChange: (mode: EditorViewMode) => void
  onToggleOutline: () => void
  onToggleAiPanel?: () => void
  onOpenInlineAi?: (capabilityId?: string) => void
  onOpenAiPluginBuilder?: () => void
  onOpenPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onInstallPluginFromFile?: () => void
  onFontStyleChange: (style: EditorFontStyle) => void
  onFontSizeChange: (size: number) => void
  onToggleTypewriter?: () => void
  onToggleParagraphFocus?: () => void
  onPolishTypography?: () => void
  onCopyMarkdown: () => void
  onCopyRichText: (theme?: PublishTheme) => void
  webhookChannels?: WebhookChannel[]
  onPushToWebhook?: (channelId: string) => void
  onOpenWebhookSettings?: () => void
  onExportNote: (format: 'md' | 'md_zip' | 'docx' | 'html' | 'encrypted_html' | 'pdf' | 'txt' | 'csv') => void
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
  onCopyNoteFile?: () => void
  onLocateNoteInTree?: () => void
  onMoveNotePicker?: (anchor: HTMLElement) => void
}

export const EditorHeader: React.FC<EditorHeaderProps> = React.memo(({
  note,
  workspaceVisible = true,
  sidebarCollapsed,
  focusMode = false,
  viewMode,
  showFormatBar,
  formatBar,
  showOutline,
  showAiPanel = false,
  plugins = [],
  backlinksCount,
  fontStyle,
  fontSize,
  typewriterMode = false,
  paragraphFocus = false,
  onToggleSidebar,
  onToggleFocus,
  onToggleFormatBar,
  onViewModeChange,
  onToggleOutline,
  onToggleAiPanel,
  onOpenInlineAi,
  onOpenAiPluginBuilder,
  onOpenPlugin,
  onOpenPluginCenter,
  onInstallPluginFromFile,
  onFontStyleChange,
  onFontSizeChange,
  onToggleTypewriter,
  onToggleParagraphFocus,
  onPolishTypography,
  onCopyMarkdown,
  onCopyRichText,
  webhookChannels = [],
  onPushToWebhook,
  onOpenWebhookSettings,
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
  onCopyNoteFile,
  onLocateNoteInTree,
  onMoveNotePicker
}) => {
  const [openMenu, setOpenMenu] = useState<'typography' | 'share' | 'more' | null>(null)
  const typographyBtnRef = useRef<HTMLButtonElement | null>(null)
  const shareBtnRef = useRef<HTMLButtonElement | null>(null)
  const moreBtnRef = useRef<HTMLButtonElement | null>(null)

  const canEdit = viewMode !== 'preview' && !note.isDeleted

  return (
    <header className="mv-toolbar shrink-0" data-has-format-bar={Boolean(formatBar) || undefined}>
      <div onMouseDown={(e) => e.preventDefault()} className="mv-editor-mode">
        <SegmentedControl<EditorViewMode>
          size="sm"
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

      {formatBar && <div className="mv-toolbar-format">{formatBar}</div>}

      <div role="group" aria-label="笔记工具" onMouseDown={(e) => e.preventDefault()} className="mv-toolbar-actions">
        <div className="mv-editor-inspection-actions">
          <IconButton label={canEdit ? '查找与替换' : '页内查找'} shortcut={shortcut('find')} onClick={onOpenFind}>
            <Search className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          {onToggleAiPanel && (
            <AiToolbarMenu
              showAiPanel={showAiPanel}
              canInlineAi={!note.isDeleted && viewMode !== 'preview'}
              plugins={plugins}
              onOpenInlineAi={onOpenInlineAi}
              onToggleAiPanel={onToggleAiPanel}
              onOpenPlugin={onOpenPlugin}
              onOpenAiPluginBuilder={onOpenAiPluginBuilder}
            />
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
      </div>
      <div role="group" aria-label="笔记操作" onMouseDown={(e) => e.preventDefault()} className="mv-editor-primary-actions">
        {!note.isDeleted && note.isLocked && lockSessionUnlocked && onRelockSession && (
          <IconButton label="立即重新上锁" active onClick={onRelockSession}>
            <LockOpen className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
        )}
        <IconButton
          ref={typographyBtnRef}
          label="排版与行距"
          active={openMenu === 'typography'}
          aria-expanded={openMenu === 'typography'}
          onClick={() => setOpenMenu((m) => (m === 'typography' ? null : 'typography'))}
        >
          <span className="text-footnote font-semibold tracking-tight leading-none">Aa</span>
        </IconButton>
        <IconButton
          ref={shareBtnRef}
          label="导出与分享"
          active={openMenu === 'share'}
          aria-expanded={openMenu === 'share'}
          onClick={() => setOpenMenu((m) => (m === 'share' ? null : 'share'))}
        >
          <Share className="w-4 h-4" strokeWidth={1.75} />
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
        <div className="relative shrink-0">
          <IconButton label="右侧检查器" shortcut={shortcut('inspector')} active={showOutline} aria-expanded={showOutline} onClick={onToggleOutline}>
            <PanelRight className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          {backlinksCount > 0 && !showOutline && (
            <span className="pointer-events-none absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-accent ring-2 ring-window" />
          )}
        </div>
      </div>

      {/* Portal: Instant Typography Panel */}
      <Popover
        label="排版与行距"
        open={openMenu === 'typography'}
        anchorEl={typographyBtnRef.current}
        align="right"
        widthClass="w-72"
        onClose={() => setOpenMenu(null)}
      >
        {openMenu === 'typography' && (
          <TypographyPopoverContent
            fontStyle={fontStyle}
            fontSize={fontSize}
            onFontStyleChange={onFontStyleChange}
            onFontSizeChange={onFontSizeChange}
          />
        )}
      </Popover>

      {/* Portal: Share & Export Menu */}
      <PortalMenu
        open={openMenu === 'share'}
        anchorEl={shareBtnRef.current}
        align="right"
        widthClass="w-60"
        onClose={() => setOpenMenu(null)}
      >
        <MenuSection title="复制笔记" />
        {onCopyNoteFile && !note.isDeleted && (
          <MenuItem
            icon={<ClipboardCopy className="w-4 h-4" strokeWidth={1.75} />}
            label="复制 MD 文件（可直接发送）"
            onSelect={onCopyNoteFile}
          />
        )}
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
        {(onPushToWebhook || onOpenWebhookSettings) && !note.isDeleted && (
          <>
            <MenuSeparator />
            <MenuSection title="推送到群机器人" />
            {webhookChannels.length > 0 && onPushToWebhook ? (
              webhookChannels.map((ch) => (
                <MenuItem
                  key={ch.id}
                  disabled={Boolean(note.isLocked)}
                  icon={<Send className="w-4 h-4" strokeWidth={1.75} />}
                  label={`${WEBHOOK_PROVIDERS[ch.provider].shortLabel} · ${ch.name}`}
                  onSelect={() => onPushToWebhook(ch.id)}
                />
              ))
            ) : (
              onOpenWebhookSettings && (
                <MenuItem
                  icon={<Send className="w-4 h-4" strokeWidth={1.75} />}
                  label="配置飞书 / 钉钉 / 企业微信…"
                  onSelect={onOpenWebhookSettings}
                />
              )
            )}
          </>
        )}
        <MenuSeparator />
        <MenuSection title="导出当前笔记" />
        <MenuItem
          icon={<FileText className="w-4 h-4" strokeWidth={1.75} />}
          label="导出 Markdown (.md)"
          onSelect={() => onExportNote('md')}
        />
        <MenuItem
          icon={<FileArchive className="w-4 h-4" strokeWidth={1.75} />}
          label="导出 Markdown 打包 (含图片 .zip)"
          onSelect={() => onExportNote('md_zip')}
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
          icon={<Lock className="w-4 h-4" strokeWidth={1.75} />}
          label="导出加密 HTML（口令保护）"
          onSelect={() => onExportNote('encrypted_html')}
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
        <MenuSection title="整库备份" />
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

      {/* Portal: More Actions Menu */}
      <PortalMenu
        open={openMenu === 'more'}
        anchorEl={moreBtnRef.current}
        align="right"
        widthClass="w-60"
        onClose={() => setOpenMenu(null)}
      >
        {canEdit && (
          <>
            <MenuItem
              label={showFormatBar ? '收起格式栏' : '展开格式栏'}
              icon={<Type className="w-4 h-4" strokeWidth={1.75} />}
              checked={showFormatBar}
              onSelect={onToggleFormatBar}
            />
            <MenuSeparator />
          </>
        )}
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
              <PanelLeftOpen className="w-4 h-4" strokeWidth={1.75} />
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
            locateInTree: onLocateNoteInTree,
            pin: onTogglePin,
            favorite: onToggleFavorite,
            toggleLock: onToggleLock,
            relock: note.isLocked && lockSessionUnlocked ? onRelockSession : undefined,
            copyLink: onCopyNoteLink,
            copyFile: onCopyNoteFile,
            duplicate: onDuplicateNote, saveTemplate: onSaveAsTemplate, remind: onOpenNoteReminder,
            move: onMoveNotePicker ? () => { if (moreBtnRef.current) onMoveNotePicker(moreBtnRef.current) } : undefined,
            remove: onDeleteNote
          }} />
        </>}
      </PortalMenu>
    </header>
  )
}, (prev, next) => {
  const keys = Object.keys(next) as Array<keyof EditorHeaderProps>
  if (keys.length !== Object.keys(prev).length) return false
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]
    if (k === 'note') {
      const a = prev.note
      const b = next.note
      if (
        a !== b &&
        (a.id !== b.id ||
          a.title !== b.title ||
          a.isDeleted !== b.isDeleted ||
          a.isLocked !== b.isLocked ||
          a.isPinned !== b.isPinned ||
          a.isFavorite !== b.isFavorite)
      ) {
        return false
      }
      continue
    }
    if (!Object.is(prev[k], next[k])) return false
  }
  return true
})
EditorHeader.displayName = 'EditorHeader'

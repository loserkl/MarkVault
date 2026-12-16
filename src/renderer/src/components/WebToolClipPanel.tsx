import React from 'react'
import {
  Copy,
  FileInput,
  FilePlus2,
  FileText,
  Link2,
  Loader2,
  RefreshCw,
  Scissors,
  X
} from 'lucide-react'
import { Button, IconButton, SegmentedControl } from '../ui'

export type WebToolSaveTab = 'clip' | 'link'

export interface WebToolClipPanelProps {
  tab: WebToolSaveTab
  isLocalHtml: boolean
  isDevDocs: boolean
  isHomepage: boolean
  hasActiveNote: boolean
  activeNoteTitle: string | null
  canCreateNote: boolean
  saving: boolean
  // Link tab state
  saveTitle: string
  saveUrl: string
  saveVersion: string
  saveError: string
  // Clip tab state
  clipMode: 'article' | 'selection'
  clipTitle: string
  clipMarkdown: string
  clipCharCount: number
  clipTruncated: boolean
  clipLoading: boolean
  clipError: string
  // Handlers
  onTabChange: (tab: WebToolSaveTab) => void
  onSaveTitleChange: (value: string) => void
  onSaveUrlChange: (value: string) => void
  onSaveVersionChange: (value: string) => void
  onCopyLink: () => void
  onInsertLink: () => void
  onCreateNoteWithLink: () => void
  onClipModeChange: (mode: 'article' | 'selection') => void
  onClipTitleChange: (value: string) => void
  onClipMarkdownChange: (value: string) => void
  onReclip: () => void
  onCopyClip: () => void
  onInsertClip: () => void
  onCreateNoteWithClip: () => void
  onClose: () => void
}

export const WebToolClipPanel: React.FC<WebToolClipPanelProps> = ({
  tab,
  isLocalHtml,
  isDevDocs,
  isHomepage,
  hasActiveNote,
  activeNoteTitle,
  canCreateNote,
  saving,
  saveTitle,
  saveUrl,
  saveVersion,
  saveError,
  clipMode,
  clipTitle,
  clipMarkdown,
  clipCharCount,
  clipTruncated,
  clipLoading,
  clipError,
  onTabChange,
  onSaveTitleChange,
  onSaveUrlChange,
  onSaveVersionChange,
  onCopyLink,
  onInsertLink,
  onCreateNoteWithLink,
  onClipModeChange,
  onClipTitleChange,
  onClipMarkdownChange,
  onReclip,
  onCopyClip,
  onInsertClip,
  onCreateNoteWithClip,
  onClose
}) => {
  const targetNoteLabel = activeNoteTitle ? `插入《${activeNoteTitle}》` : '插入笔记'
  const clipReady = !clipLoading && !clipError && clipMarkdown.trim().length > 0

  return (
    <div
      data-web-tool-clip-panel
      className="shrink-0 border-b border-separator bg-list/70 dark:bg-sidebar/60 px-3 py-2.5 space-y-2 text-caption"
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2.5 flex-wrap">
          <SegmentedControl<WebToolSaveTab>
            size="sm"
            label="保存方式"
            value={tab}
            options={[
              {
                value: 'clip',
                label: '剪藏正文',
                icon: <Scissors className="w-3 h-3" strokeWidth={1.75} />
              },
              {
                value: 'link',
                label: isDevDocs ? '保存文档条目' : isLocalHtml ? '保存本地引用' : '保存页面链接',
                icon: <Link2 className="w-3 h-3" strokeWidth={1.75} />
              }
            ]}
            onChange={onTabChange}
          />
          {tab === 'clip' && (
            <div className="flex items-center gap-1">
              <Button
                size="xs"
                variant={clipMode === 'article' ? 'primary' : 'secondary'}
                icon={<FileText className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => onClipModeChange('article')}
              >
                整页正文
              </Button>
              <Button
                size="xs"
                variant={clipMode === 'selection' ? 'primary' : 'secondary'}
                icon={<Scissors className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => onClipModeChange('selection')}
              >
                仅选中区域
              </Button>
              <IconButton
                size="xs"
                disabled={clipLoading}
                label="重新从当前网页提取正文"
                onClick={onReclip}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${clipLoading ? 'animate-spin' : ''}`} strokeWidth={1.75} />
              </IconButton>
            </div>
          )}
        </div>
        <IconButton size="xs" label="关闭保存与剪藏面板" onClick={onClose}>
          <X className="w-3.5 h-3.5" strokeWidth={1.75} />
        </IconButton>
      </div>

      {tab === 'clip' ? (
        <div className="space-y-2">
          {clipError && (
            <div className="rounded-md border border-danger/40 bg-danger-soft/60 px-2.5 py-1.5 text-danger">
              {clipError}
            </div>
          )}
          <div className="flex items-center gap-2 flex-wrap">
            <label className="flex-1 min-w-48 flex items-center gap-1.5">
              <span className="text-secondary shrink-0">笔记标题</span>
              <input
                type="text"
                value={clipTitle}
                onChange={(e) => onClipTitleChange(e.target.value)}
                placeholder="输入剪藏笔记标题…"
                className="flex-1 min-w-0 h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent select-text"
              />
            </label>
            {clipReady && (
              <span className="text-micro font-mono text-tertiary tabular-nums shrink-0">
                约 {clipCharCount.toLocaleString()} 字{clipTruncated ? '（已自动截断）' : ''}
              </span>
            )}
          </div>
          {clipLoading ? (
            <div className="h-28 rounded-md border border-separator bg-window flex items-center justify-center gap-2 text-secondary">
              <Loader2 className="w-4 h-4 animate-spin text-accent" strokeWidth={2} />
              <span>正在提取网页正文并转为 Markdown…</span>
            </div>
          ) : (
            <textarea
              value={clipMarkdown}
              onChange={(e) => onClipMarkdownChange(e.target.value)}
              rows={5}
              placeholder="提取到的 Markdown 正文会显示在这里，可直接编辑后保存…"
              aria-label="剪藏 Markdown 预览"
              className="w-full rounded-md border border-separator bg-window px-2.5 py-1.5 font-mono text-micro text-primary leading-relaxed focus:outline-none focus:border-accent resize-y select-text"
            />
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <span className="text-tertiary truncate">
              目标：
              {hasActiveNote
                ? activeNoteTitle
                  ? `《${activeNoteTitle}》`
                  : '当前笔记'
                : '主窗口当前无解锁笔记（可复制或新建笔记）'}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="xs"
                variant="secondary"
                disabled={!clipReady}
                icon={<Copy className="w-3 h-3" strokeWidth={1.75} />}
                onClick={onCopyClip}
              >
                复制 Markdown
              </Button>
              {canCreateNote && (
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={!clipReady || saving}
                  icon={<FilePlus2 className="w-3 h-3" strokeWidth={1.75} />}
                  onClick={onCreateNoteWithClip}
                >
                  另存为新笔记
                </Button>
              )}
              <Button
                size="xs"
                variant="primary"
                disabled={!clipReady || !hasActiveNote || saving}
                title={
                  hasActiveNote
                    ? `将剪藏正文插入${activeNoteTitle ? `《${activeNoteTitle}》` : '当前笔记'}`
                    : '请先在主窗口打开或解锁一篇笔记'
                }
                icon={<FileInput className="w-3 h-3" strokeWidth={1.75} />}
                onClick={onInsertClip}
              >
                {saving ? '保存中…' : targetNoteLabel}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {isHomepage && (
            <div className="rounded-md border border-warning/40 bg-warning-soft/60 px-2.5 py-1.5 text-warning">
              当前地址仍停留在站点首页，可手动粘贴具体条目链接，或仅作为「参考站点来源」保存（不会标为具体条目直达）。
            </div>
          )}
          {saveError && (
            <div className="rounded-md border border-danger/40 bg-danger-soft/60 px-2.5 py-1.5 text-danger">
              {saveError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 min-w-0">
              <span className="text-secondary">条目名称（可编辑）</span>
              <input
                type="text"
                value={saveTitle}
                onChange={(e) => onSaveTitleChange(e.target.value)}
                placeholder="输入文档标题…"
                className="h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent select-text"
              />
            </label>
            <label className="flex flex-col gap-1 min-w-0">
              <span className="text-secondary">页面地址（含锚点片段）</span>
              <input
                type="text"
                value={saveUrl}
                onChange={(e) => onSaveUrlChange(e.target.value)}
                placeholder="https://…"
                className="h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent select-text"
              />
            </label>
          </div>
          {isDevDocs && (
            <label className="flex items-center gap-2">
              <span className="text-secondary shrink-0">文档版本（可选，留空表示不标版本）：</span>
              <input
                type="text"
                value={saveVersion}
                onChange={(e) => onSaveVersionChange(e.target.value)}
                placeholder="例如 React 19 / PostgreSQL 16"
                className="w-56 max-w-full h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent select-text"
              />
            </label>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <span className="text-tertiary truncate">
              目标：
              {hasActiveNote
                ? activeNoteTitle
                  ? `《${activeNoteTitle}》`
                  : '当前笔记'
                : '主窗口当前无解锁笔记（可复制或新建笔记）'}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="xs"
                variant="secondary"
                icon={<Copy className="w-3 h-3" strokeWidth={1.75} />}
                onClick={onCopyLink}
              >
                复制链接
              </Button>
              {canCreateNote && (
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={saving}
                  icon={<FilePlus2 className="w-3 h-3" strokeWidth={1.75} />}
                  onClick={onCreateNoteWithLink}
                >
                  另存为新笔记
                </Button>
              )}
              <Button
                size="xs"
                variant="primary"
                disabled={!hasActiveNote || saving}
                title={
                  hasActiveNote
                    ? `保存到${activeNoteTitle ? `《${activeNoteTitle}》` : '当前笔记'}`
                    : '请先在主窗口打开或解锁一篇笔记'
                }
                icon={<FileInput className="w-3 h-3" strokeWidth={1.75} />}
                onClick={onInsertLink}
              >
                {saving ? '保存中…' : targetNoteLabel}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

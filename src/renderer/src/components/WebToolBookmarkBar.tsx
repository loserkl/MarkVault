import React, { useEffect, useRef } from 'react'
import { Bookmark, Check, Pencil, Star, Trash2, X } from 'lucide-react'
import type { WebToolBookmarkItem } from '@shared/workbenchTypes'
import { isSameBookmarkUrl } from '@shared/webToolEnhancements'
import { Button, IconButton } from '../ui'

export interface WebToolBookmarkBarProps {
  bookmarks: WebToolBookmarkItem[]
  currentUrl: string
  editorOpen: boolean
  editingId: string | null
  draftTitle: string
  draftUrl: string
  draftError: string
  onDraftTitleChange: (value: string) => void
  onDraftUrlChange: (value: string) => void
  onSaveDraft: () => void
  onDeleteBookmark: (bookmarkId: string) => void
  onNavigateBookmark: (url: string) => void
  onOpenBookmarkInNewTab?: (url: string) => void
  onEditBookmark: (bookmark: WebToolBookmarkItem) => void
  onCloseEditor: () => void
}

export const WebToolBookmarkBar: React.FC<WebToolBookmarkBarProps> = ({
  bookmarks,
  currentUrl,
  editorOpen,
  editingId,
  draftTitle,
  draftUrl,
  draftError,
  onDraftTitleChange,
  onDraftUrlChange,
  onSaveDraft,
  onDeleteBookmark,
  onNavigateBookmark,
  onOpenBookmarkInNewTab,
  onEditBookmark,
  onCloseEditor
}) => {
  const titleInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!editorOpen) return
    const input = titleInputRef.current
    if (!input) return
    input.focus({ preventScroll: true })
    input.select()
  }, [editorOpen, editingId])

  if (bookmarks.length === 0 && !editorOpen) return null

  return (
    <div
      data-web-tool-bookmarks
      className="shrink-0 border-b border-separator/70 bg-list/40 dark:bg-sidebar/30 px-3 py-1 space-y-1.5 text-caption"
    >
      {bookmarks.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
          <span className="inline-flex items-center gap-1 text-micro text-tertiary shrink-0">
            <Bookmark className="w-3 h-3" strokeWidth={1.75} />
            子书签：
          </span>
          {bookmarks.map((item) => {
            const isActive = isSameBookmarkUrl(currentUrl, item.url)
            return (
              <div
                key={item.id}
                className={`group inline-flex items-center rounded-full border text-micro shrink-0 transition-colors ${
                  isActive
                    ? 'border-accent/60 bg-accent-soft text-accent'
                    : 'border-separator/80 bg-window text-secondary hover:border-separator-strong hover:text-primary'
                }`}
              >
                <button
                  type="button"
                  data-composite-row
                  title={
                    onOpenBookmarkInNewTab
                      ? `${item.title}\n${item.url}\n（⌘/Ctrl+点击 或 中键在新标签打开）`
                      : `${item.title}\n${item.url}`
                  }
                  onClick={(e) => {
                    if ((e.metaKey || e.ctrlKey) && onOpenBookmarkInNewTab) {
                      e.preventDefault()
                      onOpenBookmarkInNewTab(item.url)
                      return
                    }
                    onNavigateBookmark(item.url)
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1 && onOpenBookmarkInNewTab) {
                      e.preventDefault()
                      onOpenBookmarkInNewTab(item.url)
                    }
                  }}
                  className="inline-flex items-center gap-1 h-5 pl-2 pr-1.5 max-w-44 truncate focus:outline-none"
                >
                  <Star
                    className={`w-2.5 h-2.5 shrink-0 ${isActive ? 'fill-current text-accent' : 'text-warning'}`}
                    strokeWidth={1.75}
                  />
                  <span className="truncate">{item.title}</span>
                </button>
                <IconButton
                  size="xs"
                  nativeTooltip
                  label="编辑书签"
                  aria-label={`编辑书签 ${item.title}`}
                  onClick={() => onEditBookmark(item)}
                  className="w-5 h-5 text-tertiary hover:text-primary hover:bg-transparent opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                >
                  <Pencil className="w-2.5 h-2.5" strokeWidth={1.75} />
                </IconButton>
                <IconButton
                  size="xs"
                  nativeTooltip
                  danger
                  label="移除书签"
                  aria-label={`删除书签 ${item.title}`}
                  onClick={() => onDeleteBookmark(item.id)}
                  className="w-5 h-5 mr-0.5 text-tertiary hover:text-danger hover:bg-transparent opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                >
                  <X className="w-2.5 h-2.5" strokeWidth={1.75} />
                </IconButton>
              </div>
            )
          })}
        </div>
      )}

      {editorOpen && (
        <form
          data-web-tool-bookmark-editor
          className="rounded-md border border-separator bg-window/90 px-2.5 py-2 space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            onSaveDraft()
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-primary">
              {editingId ? '编辑子页面书签' : '收藏当前页为子书签'}
            </span>
            <IconButton size="xs" label="关闭书签编辑" onClick={onCloseEditor}>
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
          {draftError && (
            <div className="text-micro text-danger">{draftError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            <input
              ref={titleInputRef}
              type="text"
              value={draftTitle}
              maxLength={48}
              onChange={(e) => onDraftTitleChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  onCloseEditor()
                }
              }}
              placeholder="书签简称，如：订单管理 / 报错日志"
              aria-label="书签名称"
              className="h-7 px-2 rounded-md border border-separator bg-window text-primary placeholder:text-tertiary focus:outline-none focus:border-accent select-text"
            />
            <input
              type="text"
              value={draftUrl}
              onChange={(e) => onDraftUrlChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  onCloseEditor()
                }
              }}
              placeholder="https://…"
              aria-label="书签网址"
              className="h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary placeholder:text-tertiary focus:outline-none focus:border-accent select-text"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <div>
              {editingId && (
                <Button
                  type="button"
                  size="xs"
                  variant="plain"
                  icon={<Trash2 className="w-3 h-3 text-danger" strokeWidth={1.75} />}
                  onClick={() => {
                    onDeleteBookmark(editingId)
                    onCloseEditor()
                  }}
                >
                  移除书签
                </Button>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <Button type="button" size="xs" variant="plain" onClick={onCloseEditor}>
                取消
              </Button>
              <Button
                type="submit"
                size="xs"
                variant="primary"
                icon={<Check className="w-3 h-3" strokeWidth={2} />}
              >
                保存书签
              </Button>
            </div>
          </div>
        </form>
      )}
    </div>
  )
}

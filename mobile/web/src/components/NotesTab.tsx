import React, { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Check,
  Folder as FolderIcon,
  Lock,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Star,
  Tag as TagIcon,
  X
} from 'lucide-react'
import type { Folder, NoteSummary, SearchResult, SyncStatus, Tag } from '@shared/types'
import { api, isDirectMode } from '../lib/api'
import { offlineDb } from '../lib/offlineDb'
import { BottomSheet } from './BottomSheet'

interface NotesTabProps {
  folders: Folder[]
  tags: Tag[]
  syncStatus: SyncStatus | null
  online: boolean
  refreshTick: number
  onOpenNote: (noteId: string) => void
  onCreateNote: () => void
  onTriggerSync: () => Promise<void>
  syncingNow: boolean
}

function formatRelativeTime(ts: number): string {
  const diff = Date.now() - ts
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  const d = new Date(ts)
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
}

export const NotesTab: React.FC<NotesTabProps> = ({
  folders,
  tags,
  syncStatus,
  online,
  refreshTick,
  onOpenNote,
  onCreateNote,
  onTriggerSync,
  syncingNow
}) => {
  const [searchText, setSearchText] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [quickFilter, setQuickFilter] = useState<'all' | 'pinned' | 'favorites' | 'conflicts'>('all')
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null)
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null)
  const [folderSheetOpen, setFolderSheetOpen] = useState(false)
  const [tagSheetOpen, setTagSheetOpen] = useState(false)

  const [notes, setNotes] = useState<NoteSummary[]>([])
  const [snippets, setSnippets] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [fromCache, setFromCache] = useState(false)

  const folderMap = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders])
  const conflictCount = syncStatus?.conflictCount ?? 0

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchText.trim()), 200)
    return () => clearTimeout(timer)
  }, [searchText])

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      setLoading(true)
      try {
        const res = await api.listNotes({
          search: debouncedSearch || undefined,
          folderId: selectedFolderId,
          tagId: selectedTagId,
          pinnedOnly: quickFilter === 'pinned',
          favoritesOnly: quickFilter === 'favorites',
          conflictsOnly: quickFilter === 'conflicts',
          limit: 250
        })
        if (cancelled) return
        setFromCache(false)
        if (res.mode === 'search') {
          const map: Record<string, string> = {}
          const list = res.results.map((r: SearchResult) => {
            map[r.note.id] = r.snippet
            return r.note
          })
          setNotes(list)
          setSnippets(map)
        } else {
          setNotes(res.notes)
          setSnippets({})
          if (!isDirectMode() && !debouncedSearch && !selectedFolderId && !selectedTagId && quickFilter === 'all') {
            offlineDb.saveNotesList(res.notes)
            // Warm offline cache for top 10 unlocked recent notes in background (server mode only)
            const recentUnlocked = res.notes.filter((n) => !n.isLocked).slice(0, 10)
            for (const item of recentUnlocked) {
              const cached = await offlineDb.getNoteBody(item.id)
              if (!cached || cached.updatedAt < item.updatedAt) {
                api
                  .getNote(item.id)
                  .then((full) => offlineDb.saveNoteBody(full.note))
                  .catch(() => {})
              }
            }
          }
        }
      } catch {
        if (cancelled) return
        const cached = await offlineDb.getNotesList()
        const q = debouncedSearch.toLowerCase()
        const filtered = cached.filter((n) => {
          if (quickFilter === 'pinned' && !n.isPinned) return false
          if (quickFilter === 'favorites' && !n.isFavorite) return false
          if (quickFilter === 'conflicts' && !n.isConflictCopy) return false
          if (selectedFolderId === '__uncategorized__' && n.folderId !== null) return false
          if (selectedFolderId && selectedFolderId !== '__uncategorized__' && n.folderId !== selectedFolderId) {
            return false
          }
          if (selectedTagId && !n.tags.some((t) => t.id === selectedTagId)) return false
          if (q) {
            return (
              n.title.toLowerCase().includes(q) ||
              n.summary.toLowerCase().includes(q) ||
              n.tags.some((t) => t.name.toLowerCase().includes(q))
            )
          }
          return true
        })
        setNotes(filtered)
        setSnippets({})
        setFromCache(true)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [debouncedSearch, quickFilter, selectedFolderId, selectedTagId, refreshTick, online])

  const selectedFolderName = useMemo(() => {
    if (!selectedFolderId) return '文件夹'
    if (selectedFolderId === '__uncategorized__') return '未分类'
    return folderMap.get(selectedFolderId)?.name || '文件夹'
  }, [selectedFolderId, folderMap])

  const selectedTagName = useMemo(() => {
    if (!selectedTagId) return '标签'
    return tags.find((t) => t.id === selectedTagId)?.name || '标签'
  }, [selectedTagId, tags])

  const syncDotColor =
    !online
      ? 'var(--mv-warning)'
      : syncStatus?.state === 'error' || syncStatus?.state === 'blocked'
        ? 'var(--mv-danger)'
        : syncStatus?.state === 'syncing'
          ? 'var(--mv-accent)'
          : syncStatus?.state === 'unconfigured'
            ? 'var(--mv-text-muted)'
            : 'var(--mv-success)'

  return (
    <>
      <header className="mv-topbar">
        <div className="mv-topbar-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h1 className="mv-title">笔记</h1>
            <span className="mv-pill" style={{ gap: 5 }}>
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: syncDotColor
                }}
              />
              {fromCache ? '离线缓存' : `${notes.length} 篇`}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className="mv-icon-btn"
              onClick={onTriggerSync}
              disabled={syncingNow || !online}
              aria-label="立即同步"
              title="立即同步"
            >
              <RefreshCw size={18} className={syncingNow ? 'mv-spin' : ''} />
            </button>
            <button
              type="button"
              className="mv-icon-btn accent"
              onClick={onCreateNote}
              aria-label="新建笔记"
              title="新建笔记"
            >
              <Plus size={20} />
            </button>
          </div>
        </div>

        <div className="mv-search-box">
          <Search size={16} style={{ color: 'var(--mv-text-muted)', flexShrink: 0 }} />
          <input
            type="search"
            placeholder="全文搜索标题、正文或标签..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
          {searchText && (
            <button
              type="button"
              onClick={() => setSearchText('')}
              style={{ color: 'var(--mv-text-muted)', display: 'flex' }}
              aria-label="清空搜索"
            >
              <X size={16} />
            </button>
          )}
        </div>

        <div className="mv-chips">
          <button
            type="button"
            className={`mv-chip ${quickFilter === 'all' && !selectedFolderId && !selectedTagId ? 'active' : ''}`}
            onClick={() => {
              setQuickFilter('all')
              setSelectedFolderId(null)
              setSelectedTagId(null)
            }}
          >
            全部
          </button>
          <button
            type="button"
            className={`mv-chip ${quickFilter === 'pinned' ? 'active' : ''}`}
            onClick={() => setQuickFilter(quickFilter === 'pinned' ? 'all' : 'pinned')}
          >
            <Pin size={13} /> 置顶
          </button>
          <button
            type="button"
            className={`mv-chip ${quickFilter === 'favorites' ? 'active' : ''}`}
            onClick={() => setQuickFilter(quickFilter === 'favorites' ? 'all' : 'favorites')}
          >
            <Star size={13} /> 收藏
          </button>
          <button
            type="button"
            className={`mv-chip ${selectedFolderId ? 'active' : ''}`}
            onClick={() => setFolderSheetOpen(true)}
          >
            <FolderIcon size={13} /> {selectedFolderName}
          </button>
          <button
            type="button"
            className={`mv-chip ${selectedTagId ? 'active' : ''}`}
            onClick={() => setTagSheetOpen(true)}
          >
            <TagIcon size={13} /> {selectedTagName}
          </button>
          {conflictCount > 0 && (
            <button
              type="button"
              className={`mv-chip ${quickFilter === 'conflicts' ? 'active' : ''}`}
              onClick={() => setQuickFilter(quickFilter === 'conflicts' ? 'all' : 'conflicts')}
            >
              <AlertTriangle size={13} /> 冲突 ({conflictCount})
            </button>
          )}
        </div>
      </header>

      <main className="mv-scroll">
        {loading && notes.length === 0 ? (
          <div className="mv-empty">正在加载笔记...</div>
        ) : notes.length === 0 ? (
          <div className="mv-empty">
            <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--mv-text)', marginBottom: 6 }}>
              {debouncedSearch ? '没有找到匹配的笔记' : '还没有笔记'}
            </div>
            <div style={{ fontSize: 13.5, lineHeight: 1.6 }}>
              {debouncedSearch
                ? '换个关键词试试，或清空筛选条件'
                : '可以点右上角 + 新建笔记，或在「设置」里绑定桌面端 Git 笔记库'}
            </div>
          </div>
        ) : (
          notes.map((note) => {
            const folder = note.folderId ? folderMap.get(note.folderId) : null
            const preview = snippets[note.id] || note.summary
            return (
              <button
                key={note.id}
                type="button"
                className="mv-note-card"
                onClick={() => onOpenNote(note.id)}
              >
                <div className="mv-note-title">
                  {note.isPinned && <Pin size={14} style={{ color: 'var(--mv-accent)', flexShrink: 0 }} />}
                  {note.isFavorite && <Star size={14} style={{ color: 'var(--mv-warning)', flexShrink: 0 }} />}
                  {note.isLocked && <Lock size={14} style={{ color: 'var(--mv-text-muted)', flexShrink: 0 }} />}
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {note.title || '未命名笔记'}
                  </span>
                </div>
                {preview && <div className="mv-note-summary">{preview}</div>}
                <div className="mv-note-meta">
                  <span>{formatRelativeTime(note.updatedAt)}</span>
                  <span>{note.wordCount} 字</span>
                  {folder && <span className="mv-pill">{folder.name}</span>}
                  {note.isConflictCopy && <span className="mv-pill warning">冲突副本</span>}
                  {note.tags.slice(0, 2).map((t) => (
                    <span key={t.id} className="mv-pill accent">
                      #{t.name}
                    </span>
                  ))}
                </div>
              </button>
            )
          })
        )}
      </main>

      <BottomSheet
        open={folderSheetOpen}
        title="按文件夹筛选"
        onClose={() => setFolderSheetOpen(false)}
      >
        <button
          type="button"
          className={`mv-list-row ${!selectedFolderId ? 'active' : ''}`}
          onClick={() => {
            setSelectedFolderId(null)
            setFolderSheetOpen(false)
          }}
        >
          <span>全部文件夹</span>
          {!selectedFolderId && <Check size={16} />}
        </button>
        <button
          type="button"
          className={`mv-list-row ${selectedFolderId === '__uncategorized__' ? 'active' : ''}`}
          onClick={() => {
            setSelectedFolderId('__uncategorized__')
            setFolderSheetOpen(false)
          }}
        >
          <span>未分类笔记</span>
          {selectedFolderId === '__uncategorized__' && <Check size={16} />}
        </button>
        {folders.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`mv-list-row ${selectedFolderId === f.id ? 'active' : ''}`}
            onClick={() => {
              setSelectedFolderId(f.id)
              setFolderSheetOpen(false)
            }}
          >
            <span>{f.name}</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--mv-text-muted)', fontSize: 13 }}>
              {f.noteCount ?? 0}
              {selectedFolderId === f.id && <Check size={16} />}
            </span>
          </button>
        ))}
      </BottomSheet>

      <BottomSheet open={tagSheetOpen} title="按标签筛选" onClose={() => setTagSheetOpen(false)}>
        <button
          type="button"
          className={`mv-list-row ${!selectedTagId ? 'active' : ''}`}
          onClick={() => {
            setSelectedTagId(null)
            setTagSheetOpen(false)
          }}
        >
          <span>全部标签</span>
          {!selectedTagId && <Check size={16} />}
        </button>
        {tags.length === 0 ? (
          <div style={{ padding: 20, textAlign: 'center', color: 'var(--mv-text-muted)', fontSize: 13.5 }}>
            暂无标签
          </div>
        ) : (
          tags.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`mv-list-row ${selectedTagId === t.id ? 'active' : ''}`}
              onClick={() => {
                setSelectedTagId(t.id)
                setTagSheetOpen(false)
              }}
            >
              <span>#{t.name}</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--mv-text-muted)', fontSize: 13 }}>
                {t.noteCount ?? 0}
                {selectedTagId === t.id && <Check size={16} />}
              </span>
            </button>
          ))
        )}
      </BottomSheet>
    </>
  )
}

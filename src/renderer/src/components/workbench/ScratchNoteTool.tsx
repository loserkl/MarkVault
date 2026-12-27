// 随手记直接读写当前笔记仓库的「随手记」目录，与主软件和 Git 同步完全一致；未打开仓库时降级到本机草稿。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckSquare, Clock, Eraser, ExternalLink, Plus, RefreshCw, StickyNote, Trash2 } from 'lucide-react'
import { Button, IconButton } from '../../ui'
import { SplitPane } from './SplitPane'
import {
  PaneHeader,
  PasteClipboardButton,
  TextResultActions,
  useCopyFeedback,
  useUndoableClear,
  WorkbenchLayout,
  workbenchFlushProseEditorClass,
  type WorkbenchToolProps
} from './WorkbenchLayout'

interface ScratchPadItem {
  id: string
  noteId: string | null
  title: string
  content: string
  wordCount?: number
  updatedAt: number
  loaded: boolean
}

const SCRATCH_FOLDER_NAME = '随手记'
const LEGACY_STORAGE_KEY = 'mv:everyday:scratch-notes:v1'
const MIGRATED_PREFIX = 'mv:everyday:scratch-notes:migrated:'

function deriveScratchTitle(content: string, fallback = '未命名便签'): string {
  return (
    content
      .split(/\r?\n/)
      .map((line) => line.replace(/^#+\s*/, '').trim())
      .find(Boolean)
      ?.slice(0, 24) || fallback
  )
}

function loadLegacyLocalPads(): ScratchPadItem[] {
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Array<{
        id?: string
        title?: string
        content?: string
        updatedAt?: number
      }>
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((item, idx) => ({
          id: item.id || `pad-local-${idx}`,
          noteId: null,
          title: item.title || '未命名便签',
          content: item.content ?? '',
          updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
          loaded: true
        }))
      }
    }
  } catch {
    // ignore storage errors
  }
  return [createEmptyDraftPad()]
}

function createEmptyDraftPad(title = '今日便签'): ScratchPadItem {
  return {
    id: `draft-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    noteId: null,
    title,
    content: '',
    updatedAt: Date.now(),
    loaded: true
  }
}

function formatStamp(ts: number): string {
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

export default function ScratchNoteTool(tool: WorkbenchToolProps) {
  const [vaultPath, setVaultPath] = useState<string | null>(null)
  const [pads, setPads] = useState<ScratchPadItem[]>(() => [createEmptyDraftPad()])
  const [activeId, setActiveId] = useState<string>(() => pads[0]?.id ?? '')
  const [savedAt, setSavedAt] = useState<number>(Date.now())
  const [syncing, setSyncing] = useState<boolean>(false)
  const [failedPadErrors, setFailedPadErrors] = useState<Record<string, string>>({})
  // Isolate unsaved pending edits by source vaultPath so fast vault switch A -> B NEVER leaks A's draft into B!
  const vaultStashRef = useRef<Map<string, ScratchPadItem[]>>(new Map())
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const folderIdRef = useRef<string | null>(null)
  const vaultPathRef = useRef<string | null>(null)
  const padsRef = useRef<ScratchPadItem[]>(pads)
  padsRef.current = pads
  const activeIdRef = useRef<string>(activeId)
  activeIdRef.current = activeId
  const dirtyPadIdsRef = useRef<Set<string>>(new Set())
  const saveTimerRef = useRef<number | null>(null)
  const persistInFlightRef = useRef<Promise<void> | null>(null)
  const mountedRef = useRef(true)

  const activePad = useMemo(
    () => pads.find((p) => p.id === activeId) ?? pads[0],
    [pads, activeId]
  )

  const ensureScratchFolderId = useCallback(async (): Promise<string | null> => {
    if (!vaultPathRef.current) return null
    if (folderIdRef.current) return folderIdRef.current
    const folders = await window.api.listFolders()
    const existing = folders.find(
      (f) => !f.isDeleted && f.parentId === null && f.name === SCRATCH_FOLDER_NAME
    )
    if (existing) {
      folderIdRef.current = existing.id
      return existing.id
    }
    const created = await window.api.createFolder(SCRATCH_FOLDER_NAME, null)
    folderIdRef.current = created.id
    return created.id
  }, [])

  const loadNoteContentIntoPad = useCallback(async (noteId: string) => {
    try {
      const full = await window.api.getNote(noteId)
      if (!mountedRef.current || !full) return
      setPads((prev) =>
        prev.map((p) => {
          if (p.noteId !== noteId) return p
          // Never overwrite unsaved local typing
          if (dirtyPadIdsRef.current.has(p.id)) return { ...p, loaded: true }
          return {
            ...p,
            title: full.title || '未命名便签',
            content: full.contentMd,
            updatedAt: full.updatedAt,
            loaded: true
          }
        })
      )
    } catch {
      // ignore read failure
    }
  }, [])

  const persistPadNow = useCallback(
    async (padId: string): Promise<string | null> => {
      const target = padsRef.current.find((p) => p.id === padId)
      if (!target) return null
      dirtyPadIdsRef.current.delete(padId)

      const targetVault = vaultPathRef.current
      if (!targetVault) {
        try {
          const snapshot = padsRef.current.slice(0, 30).map((p) => ({
            id: p.id,
            title: p.title,
            content: p.content,
            updatedAt: p.updatedAt
          }))
          localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(snapshot))
          if (mountedRef.current) {
            setSavedAt(Date.now())
            setFailedPadErrors((prev) => {
              if (!prev[padId]) return prev
              const next = { ...prev }
              delete next[padId]
              return next
            })
          }
        } catch {
          // ignore quota error
        }
        return null
      }

      try {
        if (target.noteId) {
          const updated = await window.api.updateNote(target.noteId, {
            title: target.title || '未命名便签',
            contentMd: target.content
          })
          if (mountedRef.current) {
            setSavedAt(updated.updatedAt || Date.now())
            setFailedPadErrors((prev) => {
              if (!prev[padId]) return prev
              const next = { ...prev }
              delete next[padId]
              return next
            })
          }
          return updated.id
        }

        if (!target.content.trim()) return null

        const folderId = await ensureScratchFolderId()
        if (!folderId) return null
        const created = await window.api.createNote({
          folderId,
          title: target.title || deriveScratchTitle(target.content),
          contentMd: target.content
        })
        if (mountedRef.current) {
          const typedDuringCreate = dirtyPadIdsRef.current.has(padId)
          if (typedDuringCreate) {
            dirtyPadIdsRef.current.delete(padId)
            dirtyPadIdsRef.current.add(created.id)
          }
          const remapPad = (p: ScratchPadItem): ScratchPadItem =>
            p.id === padId
              ? {
                  ...p,
                  id: created.id,
                  noteId: created.id,
                  title: typedDuringCreate ? p.title : created.title,
                  updatedAt: typedDuringCreate ? p.updatedAt : created.updatedAt,
                  loaded: true
                }
              : p
          // Update refs synchronously so pass 2 of flushPendingSaves finds created.id immediately
          padsRef.current = padsRef.current.map(remapPad)
          setPads((prev) => prev.map(remapPad))
          if (activeIdRef.current === padId) {
            activeIdRef.current = created.id
            setActiveId(created.id)
          }
          setSavedAt(created.updatedAt || Date.now())
          setFailedPadErrors((prev) => {
            if (!prev[padId]) return prev
            const next = { ...prev }
            delete next[padId]
            return next
          })
        }
        return created.id
      } catch (err) {
        // Re-mark dirty and record per-pad error so user can retry without creating a duplicate note
        dirtyPadIdsRef.current.add(padId)
        const msg = err instanceof Error ? err.message : String(err)
        if (mountedRef.current) {
          setFailedPadErrors((prev) => ({ ...prev, [padId]: msg }))
        }
        throw err
      }
    },
    [ensureScratchFolderId]
  )

  const flushPendingSaves = useCallback(async (): Promise<void> => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const ids = Array.from(dirtyPadIdsRef.current)
    if (ids.length === 0) return
    const run = async () => {
      if (mountedRef.current) setSyncing(true)
      try {
        let passes = 0
        while (dirtyPadIdsRef.current.size > 0 && passes < 4) {
          passes++
          const batch = Array.from(dirtyPadIdsRef.current)
          for (const id of batch) {
            await persistPadNow(id)
          }
        }
      } catch (err) {
        tool.onToast?.(`保存随手记失败：${err instanceof Error ? err.message : String(err)}`, 'error')
      } finally {
        if (mountedRef.current) setSyncing(false)
      }
    }
    const promise = (persistInFlightRef.current ?? Promise.resolve()).then(run)
    persistInFlightRef.current = promise
    await promise
  }, [persistPadNow, tool])

  const scheduleSave = useCallback(
    (padId: string) => {
      dirtyPadIdsRef.current.add(padId)
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current)
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null
        void flushPendingSaves()
      }, 300)
    },
    [flushPendingSaves]
  )

  const syncFromVault = useCallback(async () => {
    try {
      const stats = await window.api.getVaultStats()
      if (!mountedRef.current) return
      const prevVault = vaultPathRef.current
      const nextVault = stats?.vaultPath ?? null
      const vaultChanged = prevVault !== nextVault
      if (vaultChanged) {
        // Stash any unsaved dirty pads under the exact source vault so switching A -> B never leaks A's text into B
        if (prevVault && dirtyPadIdsRef.current.size > 0) {
          const dirtyPads = padsRef.current.filter((p) => dirtyPadIdsRef.current.has(p.id))
          if (dirtyPads.length > 0) {
            vaultStashRef.current.set(prevVault, dirtyPads)
          }
          dirtyPadIdsRef.current.clear()
        }
        folderIdRef.current = null
        setFailedPadErrors({})
      }
      vaultPathRef.current = nextVault
      setVaultPath(nextVault)

      if (!nextVault) {
        const localPads = loadLegacyLocalPads()
        setPads(localPads)
        setActiveId((cur) => (localPads.some((p) => p.id === cur) ? cur : localPads[0].id))
        return
      }

      const folders = await window.api.listFolders()
      if (!mountedRef.current) return
      let folder = folders.find(
        (f) => !f.isDeleted && f.parentId === null && f.name === SCRATCH_FOLDER_NAME
      )
      folderIdRef.current = folder?.id ?? null

      // Lossless one-time migration of legacy localStorage scratch pads into the main vault
      const migratedKey = `${MIGRATED_PREFIX}${nextVault}`
      if (localStorage.getItem(migratedKey) !== '1') {
        const legacyNonEmpty = loadLegacyLocalPads().filter((p) => p.content.trim().length > 0)
        if (legacyNonEmpty.length > 0) {
          if (!folder) {
            folder = await window.api.createFolder(SCRATCH_FOLDER_NAME, null)
            folderIdRef.current = folder.id
          }
          for (const legacy of [...legacyNonEmpty].reverse()) {
            await window.api.createNote({
              folderId: folder.id,
              title: legacy.title || deriveScratchTitle(legacy.content),
              contentMd: legacy.content
            })
          }
          try {
            localStorage.removeItem(LEGACY_STORAGE_KEY)
          } catch {
            // ignore
          }
          tool.onToast?.(`已将 ${legacyNonEmpty.length} 条旧便签迁移至主笔记库「随手记」`, 'success')
        }
        try {
          localStorage.setItem(migratedKey, '1')
        } catch {
          // ignore
        }
      }

      if (!folder) {
        const existingDrafts = padsRef.current.filter((p) => p.noteId === null)
        const nextPads = existingDrafts.length > 0 ? existingDrafts : [createEmptyDraftPad()]
        setPads(nextPads)
        setActiveId((cur) => (nextPads.some((p) => p.id === cur) ? cur : nextPads[0].id))
        return
      }

      const summaries = await window.api.listNotes({
        folderId: folder.id,
        sortBy: 'updated_at',
        sortDir: 'desc',
        limit: 60
      })
      if (!mountedRef.current) return

      const prevById = new Map(padsRef.current.map((p) => [p.id, p]))
      // Restore stashed dirty edits belonging strictly to nextVault (never from another vault!)
      const stashedForThisVault = vaultStashRef.current.get(nextVault) ?? []
      if (stashedForThisVault.length > 0) {
        vaultStashRef.current.delete(nextVault)
        for (const sp of stashedForThisVault) {
          prevById.set(sp.id, sp)
          dirtyPadIdsRef.current.add(sp.id)
        }
      }
      const unsavedDrafts = vaultChanged
        ? stashedForThisVault.filter((p) => p.noteId === null && p.content.trim().length > 0)
        : padsRef.current.filter(
            (p) => p.noteId === null && (p.content.trim().length > 0 || dirtyPadIdsRef.current.has(p.id))
          )
      const mapped: ScratchPadItem[] = summaries
        .filter((s) => !s.isLocked)
        .map((s) => {
          const prev = prevById.get(s.id)
          const isDirty = prev ? dirtyPadIdsRef.current.has(prev.id) : false
          return {
            id: s.id,
            noteId: s.id,
            title: isDirty && prev ? prev.title : s.title || '未命名便签',
            content: prev && (isDirty || prev.updatedAt === s.updatedAt) ? prev.content : s.summary || '',
            wordCount: isDirty && prev ? undefined : s.wordCount,
            updatedAt: isDirty && prev ? prev.updatedAt : s.updatedAt,
            loaded: Boolean(prev && prev.loaded && (isDirty || prev.updatedAt === s.updatedAt))
          }
        })

      const merged =
        unsavedDrafts.length > 0 || mapped.length > 0
          ? [...unsavedDrafts, ...mapped]
          : [createEmptyDraftPad()]
      setPads(merged)
      const nextActive = merged.some((p) => p.id === activeIdRef.current)
        ? activeIdRef.current
        : merged[0].id
      setActiveId(nextActive)

      const activeItem = merged.find((p) => p.id === nextActive)
      if (activeItem?.noteId && !activeItem.loaded) {
        void loadNoteContentIntoPad(activeItem.noteId)
      }
    } catch {
      // Fallback gracefully if vault stats IPC isn't ready
    }
  }, [loadNoteContentIntoPad, tool])

  useEffect(() => {
    mountedRef.current = true
    void syncFromVault()
    const stopVault = window.api.onVaultReloaded?.(() => {
      void syncFromVault()
    })
    return () => {
      mountedRef.current = false
      stopVault?.()
      void flushPendingSaves()
    }
  }, [flushPendingSaves, syncFromVault])

  // Lazy-load full content when switching to a vault pad whose content hasn't been fetched yet
  useEffect(() => {
    if (activePad?.noteId && !activePad.loaded) {
      void loadNoteContentIntoPad(activePad.noteId)
    }
  }, [activePad?.id, activePad?.noteId, activePad?.loaded, loadNoteContentIntoPad])

  const selectPad = async (nextId: string) => {
    if (nextId === activeId) return
    await flushPendingSaves()
    setActiveId(nextId)
  }

  const updateActiveContent = (nextContent: string) => {
    if (!activePad) return
    const nextTitle = deriveScratchTitle(nextContent, '未命名便签')
    const now = Date.now()
    setPads((prev) =>
      prev.map((p) =>
        p.id === activePad.id
          ? { ...p, content: nextContent, title: nextTitle, updatedAt: now, loaded: true }
          : p
      )
    )
    scheduleSave(activePad.id)
  }

  const addPad = async () => {
    await flushPendingSaves()
    const next = createEmptyDraftPad(`便签 ${padsRef.current.length + 1}`)
    setPads((prev) => [next, ...prev].slice(0, 60))
    setActiveId(next.id)
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const deletePad = async (pad: ScratchPadItem) => {
    dirtyPadIdsRef.current.delete(pad.id)
    if (pad.noteId) {
      try {
        await window.api.deleteNote(pad.noteId)
        tool.onToast?.('已移至废纸篓', 'info')
      } catch (err) {
        tool.onToast?.(`删除便签失败：${err instanceof Error ? err.message : String(err)}`, 'error')
        return
      }
    }
    const filtered = padsRef.current.filter((p) => p.id !== pad.id)
    const nextList = filtered.length === 0 ? [createEmptyDraftPad()] : filtered
    padsRef.current = nextList
    setPads(nextList)
    if (activeIdRef.current === pad.id || filtered.length === 0) {
      activeIdRef.current = nextList[0].id
      setActiveId(nextList[0].id)
    }
    if (!vaultPathRef.current) {
      try {
        localStorage.setItem(
          LEGACY_STORAGE_KEY,
          JSON.stringify(
            nextList.slice(0, 30).map((p) => ({
              id: p.id,
              title: p.title,
              content: p.content,
              updatedAt: p.updatedAt
            }))
          )
        )
      } catch {
        // ignore quota error
      }
    }
  }

  const openActiveInMain = async () => {
    if (!activePad) return
    await flushPendingSaves()
    const latest = padsRef.current.find((p) => p.id === activeIdRef.current) ?? activePad
    const noteId = latest.noteId ?? (latest.content.trim() ? await persistPadNow(latest.id) : null)
    if (noteId) {
      await window.api.showMainWindow(noteId)
    } else {
      await window.api.showMainWindow()
    }
  }

  const insertSnippet = (snippet: string) => {
    const el = textareaRef.current
    const cur = activePad?.content ?? ''
    if (!el) {
      updateActiveContent(cur ? `${cur}\n${snippet}` : snippet)
      return
    }
    const start = el.selectionStart
    const end = el.selectionEnd
    const next = `${cur.slice(0, start)}${snippet}${cur.slice(end)}`
    updateActiveContent(next)
    requestAnimationFrame(() => {
      el.focus()
      el.selectionStart = el.selectionEnd = start + snippet.length
    })
  }

  const { copyText } = useCopyFeedback(tool.onToast)
  const { clearWithUndo, undoButton } = useUndoableClear(
    activePad?.content ?? '',
    updateActiveContent,
    tool.onToast
  )

  const stats = useMemo(() => {
    const text = activePad?.content ?? ''
    const chars = text.replace(/\s/g, '').length
    const lines = text ? text.split(/\r?\n/).length : 0
    return { chars, lines }
  }, [activePad?.content])

  const vaultDisplayName = useMemo(() => {
    if (!vaultPath) return '本机草稿'
    const clean = vaultPath.replace(/[\\/]+$/, '')
    const base = clean.split(/[\\/]/).pop() || clean
    return `${base} / ${SCRATCH_FOLDER_NAME}`
  }, [vaultPath])

  const activeSaveError = activePad ? failedPadErrors[activePad.id] : undefined

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="随手记"
      subtitle={`存储目标：${vaultDisplayName}`}
      icon={<StickyNote className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onCopyResult={() => {
        if (activePad?.content) void copyText(activePad.content, 'pad', '已复制当前便签')
      }}
      toolbar={
        <div className="w-full flex flex-wrap items-center gap-2">
          <Button
            size="xs"
            variant="primary"
            icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => void addPad()}
          >
            新建便签
          </Button>
          <Button
            size="xs"
            variant="secondary"
            icon={<Clock className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => insertSnippet(`[${formatStamp(Date.now())}] `)}
          >
            插入时间
          </Button>
          <Button
            size="xs"
            variant="secondary"
            icon={<CheckSquare className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => insertSnippet('- [ ] ')}
          >
            插入待办
          </Button>
          {vaultPath && (
            <Button
              size="xs"
              variant="secondary"
              icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />}
              disabled={!activePad?.noteId && !activePad?.content.trim()}
              onClick={() => void openActiveInMain()}
            >
              在主软件打开
            </Button>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-1">
            <PasteClipboardButton
              label="粘贴追加"
              title="将剪贴板内容粘贴到当前光标位置"
              onPaste={(text) => insertSnippet(text)}
              onToast={tool.onToast}
            />
            {undoButton}
            <Button
              size="xs"
              variant="plain"
              icon={<Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />}
              disabled={!activePad?.content}
              onClick={clearWithUndo}
            >
              清空当前页
            </Button>
          </div>
        </div>
      }
      statusBar={
        <span className="truncate">
          {stats.chars} 字 · {stats.lines} 行 ·{' '}
          {activeSaveError
            ? `保存失败（${activeSaveError}），尚未写入 ${vaultDisplayName}`
            : dirtyPadIdsRef.current.size > 0 || syncing
              ? `正在同步至 ${vaultDisplayName}…`
              : `已存至 ${vaultDisplayName} (${formatStamp(savedAt)})`}
        </span>
      }
      actions={
        <>
          {activePad && activeSaveError && (
            <Button
              size="sm"
              variant="secondary"
              icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void flushPendingSaves()}
            >
              重试保存此条
            </Button>
          )}
          <TextResultActions
            compact
            text={activePad?.content ?? ''}
            title={activePad?.title || '随手记'}
            tool={tool}
            language=""
            disabled={!activePad?.content.trim()}
            copyLabel="复制内容"
          />
        </>
      }
    >
      <SplitPane
        storageKey="mv:split:scratch-note"
        defaultRatio={28}
        minRatio={20}
        maxRatio={45}
        minFirstPx={200}
        minSecondPx={240}
        first={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-sidebar/30">
            <PaneHeader title="便签列表" badge={`${pads.length} 页`} />
            <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-2 space-y-1">
              {pads.map((pad) => {
                const isActive = pad.id === activePad?.id
                return (
                  <div
                    key={pad.id}
                    onClick={() => void selectPad(pad.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        void selectPad(pad.id)
                      }
                    }}
                    className={`group relative flex items-start px-2.5 py-2 rounded-lg cursor-pointer border transition-colors ${
                      isActive
                        ? 'bg-window border-accent/40 shadow-xs text-primary'
                        : 'border-transparent hover:bg-subtle-hover/60 text-secondary'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-footnote font-medium truncate">{pad.title}</div>
                      <div className="text-caption text-tertiary truncate mt-0.5">
                        {formatStamp(pad.updatedAt)} ·{' '}
                        {pad.loaded
                          ? pad.content.replace(/\s/g, '').length
                          : (pad.wordCount ?? pad.content.replace(/\s/g, '').length)}{' '}
                        字
                      </div>
                    </div>
                    <div className="absolute right-1.5 top-1.5 flex items-center rounded-md bg-window/95 border border-separator/80 shadow-xs opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto transition-opacity">
                      <IconButton
                        size="xs"
                        label={pad.noteId ? '移至废纸篓' : pads.length > 1 ? '删除便签' : '清空内容'}
                        danger
                        onClick={(e) => {
                          e.stopPropagation()
                          void deletePad(pad)
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        }
        second={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-window">
            <PaneHeader title={activePad?.title || '便签'} badge={`${stats.chars} 字`} />
            <textarea
              ref={textareaRef}
              readOnly={!activePad?.loaded}
              value={activePad?.content ?? ''}
              onChange={(e) => {
                if (activePad?.loaded) updateActiveContent(e.target.value)
              }}
              placeholder="随手记点什么…"
              className={workbenchFlushProseEditorClass}
            />
          </div>
        }
      />
    </WorkbenchLayout>
  )
}

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Note, NoteSummary, RecoveryDraftEntry, VaultReloadPayload } from '@shared/types'
import { useToast } from '../ui'
import { commitFocusedNodeViewDraft } from '../components/editor/nodeViewDraft'
import { AutosaveQueue } from '../utils/autosaveQueue'
import { LocalRecoveryDraftStore } from '../utils/autosaveDraftStore'

interface UseNoteAutosaveParams {
  vaultPath?: string | null
  onAfterSave: () => Promise<void>
  onNoteSaved?: (saved: Note) => void
  onOpenConflictCopy: (conflictCopyId: string) => void
}

export function useNoteAutosave({
  vaultPath = null,
  onAfterSave,
  onNoteSaved,
  onOpenConflictCopy
}: UseNoteAutosaveParams) {
  const toast = useToast()
  const [activeNote, setActiveNoteState] = useState<Note | null>(null)
  const [pendingNoteId, setPendingNoteId] = useState<string | null>(null)
  const [backlinks, setBacklinks] = useState<NoteSummary[]>([])
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)

  const vaultPathRef = useRef<string | null>(vaultPath)
  vaultPathRef.current = vaultPath
  const activeNoteRef = useRef<Note | null>(null)
  activeNoteRef.current = activeNote
  const savingRef = useRef(false)
  const savingIndicatorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const selectSeqRef = useRef(0)
  const backlinksSeqRef = useRef(0)

  const onAfterSaveRef = useRef(onAfterSave)
  onAfterSaveRef.current = onAfterSave
  const onNoteSavedRef = useRef(onNoteSaved)
  onNoteSavedRef.current = onNoteSaved
  const onOpenConflictCopyRef = useRef(onOpenConflictCopy)
  onOpenConflictCopyRef.current = onOpenConflictCopy
  const toastRef = useRef(toast)
  toastRef.current = toast

  const setSavingState = useCallback((next: boolean) => {
    if (savingIndicatorTimerRef.current) {
      clearTimeout(savingIndicatorTimerRef.current)
      savingIndicatorTimerRef.current = null
    }
    if (savingRef.current !== next) {
      savingRef.current = next
      setSaving(next)
    }
  }, [])

  const scheduleDelayedSavingIndicator = useCallback(() => {
    if (savingRef.current || savingIndicatorTimerRef.current) {
      return
    }
    // Local SQLite saves finish in ~2ms; delay visual spinner by 450ms so typing never
    // triggers 2x whole-app re-renders or flashes yellow "保存中…" every 500ms.
    savingIndicatorTimerRef.current = setTimeout(() => {
      savingIndicatorTimerRef.current = null
      if (queueRef.current?.isInFlight() && !savingRef.current) {
        savingRef.current = true
        setSaving(true)
      }
    }, 450)
  }, [])

  const refreshBacklinks = useCallback(async (noteId: string | null) => {
    const seq = ++backlinksSeqRef.current
    if (!noteId) {
      setBacklinks((prev) => (prev.length === 0 ? prev : []))
      return
    }
    try {
      const bl = await window.api.getBacklinks(noteId)
      if (seq === backlinksSeqRef.current) {
        setBacklinks((prev) => (prev.length === 0 && bl.length === 0 ? prev : bl))
      }
    } catch {
      if (seq === backlinksSeqRef.current) {
        setBacklinks((prev) => (prev.length === 0 ? prev : []))
      }
    }
  }, [])

  const refreshBacklinksRef = useRef(refreshBacklinks)
  refreshBacklinksRef.current = refreshBacklinks

  const queueRef = useRef<AutosaveQueue | null>(null)
  if (!queueRef.current) {
    queueRef.current = new AutosaveQueue({
      updateNoteChecked: (noteId, patch, baseRevision) =>
        window.api.updateNoteChecked(noteId, patch, baseRevision),
      draftStore: new LocalRecoveryDraftStore(),
      getVaultPath: () => vaultPathRef.current,
      persistDiskDraft: (entry) => {
        void window.api.saveRecoveryDraft?.(entry).catch(() => undefined)
      },
      removeDiskDraft: (noteId) => {
        void window.api.removeRecoveryDraft?.(noteId).catch(() => undefined)
      },
      onSavingStart: () => {
        scheduleDelayedSavingIndicator()
      },
      onSavingEnd: () => {
        setSavingState(false)
      },
      onSaveFailedChange: (failed) => {
        setSaveFailed((prev) => (prev === failed ? prev : failed))
      },
      onSaveError: (err) => {
        toastRef.current({
          kind: 'error',
          message: `保存失败，草稿已保留至本地恢复区：${err instanceof Error ? err.message : String(err)}`
        })
      },
      onRefreshError: (err) => {
        toastRef.current({
          kind: 'error',
          message: `刷新笔记时出错：${err instanceof Error ? err.message : String(err)}`
        })
      },
      onConflict: async ({ res, transferredToCopy, transferredTitle, transferredContentMd }) => {
        if (activeNoteRef.current?.id === res.note.id) {
          const nextActive = transferredToCopy
            ? {
                ...res.conflictCopy,
                title: transferredTitle ?? res.conflictCopy.title,
                contentMd: transferredContentMd ?? res.conflictCopy.contentMd
              }
            : res.note
          activeNoteRef.current = nextActive
          setActiveNoteState(nextActive)
        }
        await onAfterSaveRef.current()
        toastRef.current({
          kind: 'info',
          message: transferredToCopy
            ? '此笔记已在其他设备更新，你的最新修改已自动转存到冲突副本'
            : '此笔记已在其他设备更新，你的修改已另存为冲突副本',
          action: {
            label: '查看',
            onClick: () => onOpenConflictCopyRef.current(res.conflictCopyId)
          },
          durationMs: 6000
        })
      },
      onSaved: async (res) => {
        const saved = res.note
        if (res.updatedWikiLinkNoteIds && res.updatedWikiLinkNoteIds.length > 0) {
          toastRef.current({
            kind: 'info',
            message: `已同步更新 ${res.updatedWikiLinkNoteIds.length} 篇笔记中的双链引用`
          })
          void refreshBacklinksRef.current(saved.id)
        }

        // Synchronously advance activeNoteRef.current.revision BEFORE React's next render
        // so edits arriving immediately after IPC resolution never queue a stale baseRevision.
        if (activeNoteRef.current && activeNoteRef.current.id === saved.id) {
          activeNoteRef.current = {
            ...activeNoteRef.current,
            summary: saved.summary,
            wordCount: saved.wordCount,
            updatedAt: saved.updatedAt,
            revision: saved.revision
          }
        }

        setActiveNoteState((prev) =>
          prev && prev.id === saved.id
            ? prev.summary === saved.summary &&
              prev.wordCount === saved.wordCount &&
              prev.updatedAt === saved.updatedAt &&
              prev.revision === saved.revision
              ? prev
              : {
                  ...prev,
                  summary: saved.summary,
                  wordCount: saved.wordCount,
                  updatedAt: saved.updatedAt,
                  revision: saved.revision
                }
            : prev
        )
        if (onNoteSavedRef.current) {
          onNoteSavedRef.current(saved)
        } else {
          await onAfterSaveRef.current()
        }
      }
    })
  }

  const cancelPendingSelect = useCallback(() => {
    selectSeqRef.current++
    setPendingNoteId(null)
  }, [])

  // Safe setter that synchronously updates activeNoteRef and invalidates any stale in-flight selectNote()
  const setActiveNote = useCallback<React.Dispatch<React.SetStateAction<Note | null>>>(
    (action) => {
      selectSeqRef.current++
      setPendingNoteId(null)
      if (typeof action === 'function') {
        setActiveNoteState((prev) => {
          const next = action(prev)
          activeNoteRef.current = next
          return next
        })
      } else {
        activeNoteRef.current = action
        setActiveNoteState(action)
      }
    },
    []
  )

  const markDirty = useCallback(() => {
    // Kept for editor dirty lifecycle compatibility without forcing immediate whole-app re-render
  }, [])

  const markClean = useCallback(() => {
    const queue = queueRef.current
    if (queue && !queue.hasPending() && !queue.isInFlight()) {
      setSavingState(false)
    }
  }, [setSavingState])

  useEffect(() => {
    const noteId = activeNote?.id ?? null
    if (!noteId) {
      void refreshBacklinks(null)
      return
    }
    // Defer SQLite FTS5 backlink scan briefly so rapid tab/arrow note switching skips intermediate queries
    const timer = window.setTimeout(() => {
      void refreshBacklinks(noteId)
    }, 150)
    return () => {
      window.clearTimeout(timer)
      backlinksSeqRef.current++
    }
  }, [activeNote?.id, refreshBacklinks])

  const hasPendingSave = useCallback(() => {
    const queue = queueRef.current
    return Boolean(queue && (queue.hasPending() || queue.isInFlight()))
  }, [])

  const drainPendingSaves = useCallback(() => {
    return queueRef.current!.drain()
  }, [])

  const scheduleSave = useCallback(
    (note: Note, nextTitle: string, nextContentMd: string) => {
      queueRef.current!.schedule(note, nextTitle, nextContentMd)
    },
    []
  )

  const handleChangeTitle = useCallback(
    (title: string, targetNoteId?: string) => {
      const curr = activeNoteRef.current
      if (!curr || curr.isDeleted || curr.lockedContentRedacted) return
      if (targetNoteId && curr.id !== targetNoteId) return
      const next = { ...curr, title }
      activeNoteRef.current = next
      setActiveNoteState(next)
      scheduleSave(curr, title, curr.contentMd)
    },
    [scheduleSave]
  )

  const handleChangeContent = useCallback(
    (contentMd: string, targetNoteId?: string) => {
      const curr = activeNoteRef.current
      if (!curr || curr.isDeleted || curr.lockedContentRedacted) return
      if (targetNoteId && curr.id !== targetNoteId) return
      const next = { ...curr, contentMd }
      activeNoteRef.current = next
      setActiveNoteState(next)
      scheduleSave(curr, curr.title, contentMd)
    },
    [scheduleSave]
  )

  const discardPendingForNote = useCallback((noteId?: string) => {
    queueRef.current!.discard(noteId)
  }, [])

  const flushPendingSave = useCallback(() => {
    commitFocusedNodeViewDraft()
    return drainPendingSaves()
  }, [drainPendingSaves])

  const clearRecoveryDraftEverywhere = useCallback((noteId: string) => {
    queueRef.current?.getDraftStore().remove(noteId)
    void window.api.removeRecoveryDraft?.(noteId).catch(() => undefined)
  }, [])

  // Auto-recover any unsaved drafts left behind after a crash, lock-screen, or failed quit flush
  useEffect(() => {
    if (!vaultPath) return
    let cancelled = false
    const recoverDrafts = async () => {
      const queue = queueRef.current
      if (!queue) return
      const merged = new Map<string, { draft: RecoveryDraftEntry; fromDisk: boolean }>()
      for (const localDraft of queue.getDraftStore().list()) {
        // Never touch or purge drafts belonging to a different vault
        if (localDraft.vaultPath && localDraft.vaultPath !== vaultPath) continue
        merged.set(localDraft.noteId, { draft: localDraft, fromDisk: false })
      }
      try {
        const diskDrafts = (await window.api.listRecoveryDrafts?.()) ?? []
        for (const diskDraft of diskDrafts) {
          const prev = merged.get(diskDraft.noteId)
          if (!prev || diskDraft.savedAt > prev.draft.savedAt) {
            merged.set(diskDraft.noteId, { draft: diskDraft, fromDisk: true })
          }
        }
      } catch {
        // ignore disk draft read failure
      }

      if (cancelled || merged.size === 0) return

      let recoveredCount = 0
      let conflictCount = 0
      let firstConflictCopyId: string | null = null

      for (const { draft, fromDisk } of merged.values()) {
        if (cancelled) return
        if (queue.hasPending(draft.noteId)) continue
        try {
          const loaded = await window.api.getNote(draft.noteId)
          if (!loaded) {
            if (fromDisk || draft.vaultPath === vaultPath) {
              clearRecoveryDraftEverywhere(draft.noteId)
            }
            continue
          }
          if (loaded.isDeleted || loaded.lockedContentRedacted || loaded.noteKind === 'secret') {
            clearRecoveryDraftEverywhere(draft.noteId)
            continue
          }
          if (loaded.title === draft.title && loaded.contentMd === draft.contentMd) {
            clearRecoveryDraftEverywhere(draft.noteId)
            continue
          }
          const res = await window.api.updateNoteChecked(
            draft.noteId,
            { title: draft.title, contentMd: draft.contentMd },
            draft.baseRevision
          )
          clearRecoveryDraftEverywhere(draft.noteId)
          if (res.status === 'ok') {
            recoveredCount++
            if (activeNoteRef.current?.id === res.note.id && !queue.hasPending(res.note.id)) {
              activeNoteRef.current = res.note
              setActiveNoteState(res.note)
            }
          } else {
            conflictCount++
            if (!firstConflictCopyId) firstConflictCopyId = res.conflictCopyId
          }
        } catch {
          // Keep draft intact if database is temporarily unavailable
        }
      }

      if (cancelled) return
      if (recoveredCount > 0 || conflictCount > 0) {
        await onAfterSaveRef.current().catch(() => undefined)
        if (conflictCount > 0 && firstConflictCopyId) {
          const targetId = firstConflictCopyId
          toastRef.current({
            kind: 'info',
            message: `已自动恢复 ${recoveredCount + conflictCount} 份未保存草稿（其中 ${conflictCount} 份已存为冲突副本）`,
            action: {
              label: '查看',
              onClick: () => onOpenConflictCopyRef.current(targetId)
            },
            durationMs: 7000
          })
        } else if (recoveredCount > 0) {
          toastRef.current({
            kind: 'info',
            message: `已自动恢复上次未保存的 ${recoveredCount} 份笔记草稿`,
            durationMs: 5000
          })
        }
      }
    }

    void recoverDrafts()
    return () => {
      cancelled = true
    }
  }, [vaultPath, clearRecoveryDraftEverywhere])

  const selectNote = useCallback(
    async (id: string, onBeforeCommit?: (loaded: Note) => void) => {
      const seq = ++selectSeqRef.current
      const isDifferentNote = activeNoteRef.current?.id !== id
      setPendingNoteId(activeNoteRef.current?.id === id ? null : id)
      try {
        let flushOk = true
        let loaded: Note | null = null
        if (isDifferentNote) {
          const [flushed, fetched] = await Promise.all([
            flushPendingSave(),
            window.api.getNote(id)
          ])
          flushOk = flushed
          loaded = fetched
        } else {
          flushOk = await flushPendingSave()
          if (flushOk && selectSeqRef.current === seq) {
            loaded = await window.api.getNote(id)
          }
        }
        if (!flushOk || selectSeqRef.current !== seq) {
          if (selectSeqRef.current === seq) {
            setPendingNoteId(null)
          }
          return false
        }
        if (!loaded) {
          setPendingNoteId(null)
          toast({ kind: 'info', message: '这篇笔记已不存在' })
          return false
        }
        // Flush any late edits typed into the previous note while getNote() was in flight
        commitFocusedNodeViewDraft()
        if (queueRef.current!.hasPending() && loaded.id !== activeNoteRef.current?.id) {
          void drainPendingSaves()
        }

        // Check for a locally persisted recovery draft for this note before rendering
        let finalNote = loaded
        const draft = queueRef.current!.getDraftStore().get(loaded.id)
        if (draft && !loaded.isDeleted && !loaded.lockedContentRedacted) {
          if (draft.title === loaded.title && draft.contentMd === loaded.contentMd) {
            clearRecoveryDraftEverywhere(loaded.id)
          } else if (loaded.revision === draft.baseRevision) {
            finalNote = { ...loaded, title: draft.title, contentMd: draft.contentMd }
            queueRef.current!.schedule(loaded, draft.title, draft.contentMd)
            toast({ kind: 'info', message: '已恢复上次未保存的笔记草稿' })
          }
        }

        activeNoteRef.current = finalNote
        setPendingNoteId(null)
        onBeforeCommit?.(finalNote)
        setActiveNoteState(finalNote)
        return true
      } catch (err) {
        if (selectSeqRef.current === seq) {
          setPendingNoteId(null)
          toast({ kind: 'error', message: `打开笔记失败：${err instanceof Error ? err.message : String(err)}` })
        }
        return false
      }
    },
    [clearRecoveryDraftEverywhere, drainPendingSaves, flushPendingSave, toast]
  )

  // Flush on window blur, persist drafts on beforeunload/pagehide, and reply with accurate ack status on sync:flush-request
  useEffect(() => {
    const onBlur = () => void flushPendingSave()
    const onPersistBeforeUnload = () => {
      commitFocusedNodeViewDraft()
      queueRef.current?.persistPendingDraftsNow()
    }
    window.addEventListener('blur', onBlur)
    window.addEventListener('beforeunload', onPersistBeforeUnload)
    window.addEventListener('pagehide', onPersistBeforeUnload)
    const unsubFlush = window.api.onSyncFlushRequest((requestId) => {
      commitFocusedNodeViewDraft()
      void queueRef.current!.flushForAck().then((ack) => {
        window.api.ackSyncFlush(requestId, ack)
      })
    })
    return () => {
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('beforeunload', onPersistBeforeUnload)
      window.removeEventListener('pagehide', onPersistBeforeUnload)
      unsubFlush()
    }
  }, [flushPendingSave])

  useEffect(() => () => {
    queueRef.current?.dispose()
    if (savingIndicatorTimerRef.current) {
      clearTimeout(savingIndicatorTimerRef.current)
      savingIndicatorTimerRef.current = null
    }
  }, [])

  // Refresh active note safely on vault:reloaded without clobbering unsaved edits
  const handleVaultReloaded = useCallback(
    async (payload?: VaultReloadPayload) => {
      const curr = activeNoteRef.current
      if (!curr) return
      const changedIds = payload?.changedNoteIds
      if (changedIds && changedIds.length > 0 && !changedIds.includes(curr.id)) {
        await refreshBacklinks(curr.id)
        return
      }
      commitFocusedNodeViewDraft()
      const queue = queueRef.current!
      if (queue.hasPending(curr.id) || queue.isInFlight()) {
        if (!(await drainPendingSaves())) return
      }
      const fresh = await window.api.getNote(curr.id)
      // Never clobber fresh typing that started while getNote() was in-flight
      if (activeNoteRef.current?.id !== curr.id) return
      if (!queue.hasPending(curr.id) && !queue.isInFlight()) {
        activeNoteRef.current = fresh
        setActiveNoteState(fresh)
      }
      await refreshBacklinks(fresh?.id ?? null)
    },
    [drainPendingSaves, refreshBacklinks]
  )

  return {
    activeNote,
    pendingNoteId,
    setActiveNote,
    backlinks,
    saving,
    saveFailed,
    markDirty,
    markClean,
    cancelPendingSelect,
    hasPendingSave,
    flushPendingSave,
    discardPendingForNote,
    selectNote,
    handleChangeTitle,
    handleChangeContent,
    handleVaultReloaded
  }
}

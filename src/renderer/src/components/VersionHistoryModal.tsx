import { PAGE_GUIDES } from '../data/pageGuides'
import React, { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { History, RotateCcw, Save, Clock, FileText, CheckCircle2 } from 'lucide-react'
import type { NoteVersion } from '@shared/types'
import { computeVersionDiff } from '@shared/versionDiff'
import { formatDateTime } from '../utils/format'
import { Button, EmptyState, SegmentedControl, Sheet, useConfirm, useDelayedLoading } from '../ui'
import { SplitPane } from './workbench/SplitPane'

interface VersionHistoryModalProps {
  open: boolean
  noteId: string | null
  noteTitle: string
  currentContentMd?: string
  onBeforeSnapshot?: () => Promise<boolean>
  onClose: () => void
  onRestored: (noteId: string) => Promise<void>
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

type VersionMetaItem = Omit<NoteVersion, 'contentMd'> & { contentMd?: string }
const DIFF_PAGE_SIZE = 400

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({
  open,
  noteId,
  noteTitle,
  currentContentMd,
  onBeforeSnapshot,
  onClose,
  onRestored,
  onToast
}) => {
  const confirm = useConfirm()
  const [versions, setVersions] = useState<VersionMetaItem[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [selectedFull, setSelectedFull] = useState<NoteVersion | null>(null)
  const [loadingVersion, setLoadingVersion] = useState(false)
  const [versionLoadFailed, setVersionLoadFailed] = useState(false)
  const [diffRenderLimit, setDiffRenderLimit] = useState(DIFF_PAGE_SIZE)
  const [viewMode, setViewMode] = useState<'diff' | 'snapshot'>('diff')
  const [loading, setLoading] = useState(() => Boolean(open && noteId))
  const showListLoading = useDelayedLoading(loading)
  const showVersionLoading = useDelayedLoading(loadingVersion)
  const [restoring, setRestoring] = useState(false)
  const [snapshotting, setSnapshotting] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const loadSeq = useRef(0)
  const versionDetailSeq = useRef(0)

  const loadVersions = useCallback(async () => {
    if (!noteId) return
    const seq = ++loadSeq.current
    setLoading(true)
    setLoadFailed(false)
    setSelectedFull(null)
    try {
      // Load lightweight version metadata (<10 KB IPC) instead of all 50 full content_md snapshots (10-30 MB)
      const list = window.api.listNoteVersionsMeta
        ? await window.api.listNoteVersionsMeta(noteId)
        : await window.api.listNoteVersions(noteId)
      if (loadSeq.current !== seq) return
      setVersions(list)
      setSelectedId(list[0]?.id ?? null)
    } catch {
      if (loadSeq.current === seq) setLoadFailed(true)
    } finally {
      if (loadSeq.current === seq) setLoading(false)
    }
  }, [noteId])

  useLayoutEffect(() => {
    if (open && noteId) {
      setLoading(true)
      setLoadFailed(false)
    }
  }, [open, noteId])

  useEffect(() => {
    if (open && noteId) {
      void loadVersions()
    }
    return () => {
      loadSeq.current++
      versionDetailSeq.current++
    }
  }, [open, noteId, loadVersions])

  const selectedMeta = !loading && !loadFailed
    ? versions.find((v) => v.noteId === noteId && v.id === selectedId) ?? null
    : null

  const loadSelectedVersion = useCallback(
    (meta: VersionMetaItem | null) => {
      if (!open || !meta) {
        setSelectedFull(null)
        setLoadingVersion(false)
        setVersionLoadFailed(false)
        return
      }
      if (meta.contentMd !== undefined) {
        setSelectedFull(meta as NoteVersion)
        setLoadingVersion(false)
        setVersionLoadFailed(false)
        return
      }
      const seq = ++versionDetailSeq.current
      setLoadingVersion(true)
      setVersionLoadFailed(false)
      void window.api
        .getNoteVersion(meta.id)
        .then((detail) => {
          if (versionDetailSeq.current === seq) {
            if (detail) setSelectedFull(detail)
            setVersionLoadFailed(!detail)
            setLoadingVersion(false)
          }
        })
        .catch(() => {
          if (versionDetailSeq.current === seq) {
            setVersionLoadFailed(true)
            setLoadingVersion(false)
          }
        })
    },
    [open]
  )

  // Fetch full contentMd lazily ONLY for the currently selected snapshot
  useEffect(() => {
    loadSelectedVersion(selectedMeta)
  }, [loadSelectedVersion, selectedMeta])

  useEffect(() => {
    setDiffRenderLimit(DIFF_PAGE_SIZE)
  }, [selectedId, viewMode])

  const selected = selectedMeta
  const selectedContentMd =
    selectedFull && selectedFull.id === selectedMeta?.id
      ? selectedFull.contentMd
      : selectedMeta?.contentMd !== undefined
        ? selectedMeta.contentMd
        : selectedFull?.contentMd
  const isVersionContentStale =
    Boolean(selectedMeta && selectedMeta.contentMd === undefined && selectedFull?.id !== selectedMeta.id)
  const canDiff = currentContentMd !== undefined
  const activeMode: 'diff' | 'snapshot' = canDiff ? viewMode : 'snapshot'
  const deferredSelectedMd = useDeferredValue(selectedContentMd)
  const deferredCurrentMd = useDeferredValue(currentContentMd)
  const isLargeVersion = (selectedContentMd?.length ?? 0) + (currentContentMd?.length ?? 0) > 40_000
  const diffOldMd = isLargeVersion ? deferredSelectedMd : selectedContentMd
  const diffNewMd = isLargeVersion ? deferredCurrentMd : currentContentMd

  const diffResult = useMemo(() => {
    if (!selected || diffOldMd === undefined || !canDiff || activeMode !== 'diff') return null
    return computeVersionDiff(diffOldMd, diffNewMd || '')
  }, [selected, diffOldMd, canDiff, activeMode, diffNewMd])

  const snapshotLines = useMemo(() => {
    if (activeMode !== 'snapshot' || !selectedContentMd) return []
    return selectedContentMd.split('\n')
  }, [activeMode, selectedContentMd])

  const handleSaveManual = async () => {
    if (!noteId || snapshotting || restoring) return
    setSnapshotting(true)
    try {
      if ((await onBeforeSnapshot?.()) === false) return
      await window.api.saveNoteVersion(noteId, '手动快照')
      await loadVersions()
      onToast('已保存当前快照', 'success')
    } catch (err) {
      onToast(`保存快照失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setSnapshotting(false)
    }
  }

  const handleRestore = async (ver: VersionMetaItem) => {
    if (!noteId || restoring || snapshotting || ver.noteId !== noteId) return
    const ok = await confirm({
      title: '恢复此历史版本？',
      message: `将把「${noteTitle}」恢复到 ${formatDateTime(ver.createdAt)} 的内容。恢复前会自动保留当前版本快照。`,
      confirmText: '恢复此版本'
    })
    if (!ok) return

    setRestoring(true)
    try {
      if ((await onBeforeSnapshot?.()) === false) return
      await window.api.restoreNoteVersion(noteId, ver.id)
      await onRestored(noteId)
      onToast('已恢复选定版本', 'success')
      onClose()
    } catch (err) {
      onToast(`恢复历史版本失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setRestoring(false)
    }
  }

  return (
    <Sheet
      open={open && Boolean(noteId)}
      title={`历史版本 · ${noteTitle}`}
      pageGuide={PAGE_GUIDES.history}
      icon={<History className="w-4 h-4" strokeWidth={1.75} />}
      size="lg"
      heightClass="h-[600px] max-h-[86vh]"
      headerExtra={
        <Button
          variant="secondary"
          size="sm"
          disabled={restoring}
          loading={snapshotting}
          icon={<Save className="w-3.5 h-3.5" strokeWidth={1.75} />}
          onClick={() => void handleSaveManual()}
        >
          保存快照
        </Button>
      }
      onClose={onClose}
    >
      <SplitPane
        storageKey="mv:split:version-history"
        defaultRatio={32}
        minRatio={22}
        maxRatio={48}
        minFirstPx={190}
        minSecondPx={260}
        stackBelowPx={560}
        first={
          <div data-guide-target="history-list" className="flex-1 min-h-0 bg-sidebar overflow-y-auto mv-thin-scroll p-2 space-y-1">
            {loading ? (
              showListLoading ? (
                <div className="p-6 text-center text-footnote text-secondary">加载中…</div>
              ) : (
                <div className="p-6 min-h-[80px]" aria-busy="true" />
              )
            ) : loadFailed ? (
              <div className="space-y-2 p-4 text-center text-footnote text-secondary">
                <p role="status">历史版本加载失败</p>
                <Button size="sm" variant="secondary" onClick={() => void loadVersions()}>重试</Button>
              </div>
            ) : versions.length === 0 ? (
              <EmptyState
                compact
                icon={<History className="w-7 h-7" strokeWidth={1.75} />}
                title="暂无历史快照"
                description="编辑时会自动保存版本"
              />
            ) : (
              versions.map((v, idx) => (
                <button data-composite-row
                  key={v.id}
                  type="button"
                  onClick={() => setSelectedId(v.id)}
                  className={`mv-keyboard-focus w-full text-left p-2.5 rounded-lg border transition-colors ${
                    selected?.id === v.id
                      ? 'bg-accent-soft/40 border-accent/40 shadow-xs'
                      : 'border-transparent hover:bg-subtle'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-caption font-medium px-1.5 py-0.5 rounded-sm truncate ${
                        idx === 0
                          ? 'bg-accent-soft text-accent'
                          : 'bg-subtle text-secondary'
                      }`}
                    >
                      {idx === 0 ? '最新 · ' : ''}
                      {v.reason}
                    </span>
                    <span className="text-caption text-secondary tabular-nums shrink-0">
                      {v.wordCount} 字
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-1 text-caption text-secondary tabular-nums">
                    <Clock className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{formatDateTime(v.createdAt)}</span>
                  </div>
                </button>
              ))
            )}
          </div>
        }
        second={
          <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-window overflow-hidden">
            {selected ? (
              <>
                <div className="px-4 py-3 border-b border-separator flex flex-wrap items-center justify-between gap-2.5 bg-chrome">
                  <div className="min-w-0 flex-1">
                    <div className="text-body font-semibold text-primary truncate">
                      {selected.title}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-caption text-secondary flex-wrap">
                      <span className="tabular-nums">
                        保存于 {formatDateTime(selected.createdAt)} · {selected.wordCount} 字
                      </span>
                      {diffResult && (
                        diffResult.hasChanges ? (
                          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                            <span className="px-1.5 py-px rounded-sm bg-success-soft text-success font-medium">
                              +{diffResult.addedLines}
                            </span>
                            <span className="px-1.5 py-px rounded-sm bg-danger-soft text-danger font-medium">
                              -{diffResult.removedLines}
                            </span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-success font-medium">
                            <CheckCircle2 className="w-3 h-3" strokeWidth={2} />
                            <span>与当前一致</span>
                          </span>
                        )
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {canDiff && (
                      <SegmentedControl<'diff' | 'snapshot'>
                        size="sm"
                        value={activeMode}
                        onChange={setViewMode}
                        options={[
                          { value: 'diff', label: '与当前对比' },
                          { value: 'snapshot', label: '快照原文' }
                        ]}
                      />
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      data-guide-target="history-controls"
                      loading={restoring}
                      disabled={snapshotting}
                      icon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => void handleRestore(selected)}
                    >
                      恢复此版本
                    </Button>
                  </div>
                </div>

              {activeMode === 'diff' && selected.title !== noteTitle && (
                <div className="px-5 py-2 border-b border-separator bg-subtle/60 text-caption flex items-center gap-2 flex-wrap">
                  <span className="text-tertiary font-medium">标题变化</span>
                  <span className="px-1.5 py-0.5 rounded-sm bg-danger-soft text-danger line-through">
                    {selected.title}
                  </span>
                  <span className="text-tertiary">→</span>
                  <span className="px-1.5 py-0.5 rounded-sm bg-success-soft text-success font-medium">
                    {noteTitle}
                  </span>
                </div>
              )}

              <div className="relative flex-1 overflow-y-auto mv-thin-scroll">
                {showVersionLoading && (
                  <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] overflow-hidden z-10" aria-hidden="true">
                    <div className="mv-progress-indeterminate h-full w-2/5 rounded-full bg-accent/80" />
                  </div>
                )}
                {versionLoadFailed ? (
                  <div className="p-8 text-center space-y-2">
                    <div className="text-footnote text-danger">读取该版本正文失败</div>
                    <Button variant="secondary" size="xs" onClick={() => loadSelectedVersion(selectedMeta)}>
                      重新加载
                    </Button>
                  </div>
                ) : selectedContentMd === undefined ? (
                  showVersionLoading ? (
                    <div className="p-8 text-center text-footnote text-secondary">正在加载版本内容…</div>
                  ) : (
                    <div className="p-8 min-h-[120px]" aria-busy="true" />
                  )
                ) : activeMode === 'diff' && !diffResult ? (
                  <div className="p-8 text-center text-footnote text-secondary">正在计算版本对比…</div>
                ) : activeMode === 'diff' && diffResult ? (
                  diffResult.rows.length === 0 ? (
                    <div className="p-8 text-center text-footnote text-tertiary">（空白内容）</div>
                  ) : (
                    <div
                      key="diff"
                      className={`mv-fade-in py-2 font-mono text-body leading-[1.68] select-text transition-opacity duration-150 ${
                        isVersionContentStale ? 'opacity-55' : ''
                      }`}
                    >
                      {diffResult.rows.slice(0, diffRenderLimit).map((row, idx) => {
                        const rowCls =
                          row.kind === 'added'
                            ? 'bg-success-soft/75 text-primary'
                            : row.kind === 'removed'
                              ? 'bg-danger-soft/75 text-primary'
                              : 'text-secondary'
                        const signCls =
                          row.kind === 'added'
                            ? 'text-success font-semibold'
                            : row.kind === 'removed'
                              ? 'text-danger font-semibold'
                              : 'text-tertiary/40'
                        const sign = row.kind === 'added' ? '+' : row.kind === 'removed' ? '-' : ' '
                        return (
                          <div
                            key={idx}
                            className={`flex items-start px-3 py-0.5 ${rowCls}`}
                          >
                            <span className="w-9 shrink-0 pr-2 text-right text-caption text-tertiary tabular-nums select-none">
                              {row.oldLineNo ?? ''}
                            </span>
                            <span className="w-9 shrink-0 pr-2 mr-2 border-r border-hairline text-right text-caption text-tertiary tabular-nums select-none">
                              {row.newLineNo ?? ''}
                            </span>
                            <span className={`w-4 shrink-0 text-center select-none ${signCls}`}>
                              {sign}
                            </span>
                            <span className="flex-1 min-w-0 whitespace-pre-wrap break-words">
                              {row.text || ' '}
                            </span>
                          </div>
                        )
                      })}
                      {diffResult.rows.length > diffRenderLimit && (
                        <div className="px-4 py-3 flex justify-center">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setDiffRenderLimit((n) => n + DIFF_PAGE_SIZE)}
                          >
                            加载更多对比行（已显示 {diffRenderLimit} / {diffResult.rows.length} 行）
                          </Button>
                        </div>
                      )}
                    </div>
                  )
                ) : (
                  <div
                    key="snapshot"
                    className={`mv-fade-in p-5 transition-opacity duration-150 ${
                      isVersionContentStale ? 'opacity-55' : ''
                    }`}
                  >
                    <pre className="text-footnote font-mono leading-relaxed text-primary whitespace-pre-wrap break-words select-text">
                      {snapshotLines.length > 0
                        ? snapshotLines.slice(0, diffRenderLimit).join('\n')
                        : '（空白内容）'}
                    </pre>
                    {snapshotLines.length > diffRenderLimit && (
                      <div className="pt-4 flex justify-center">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setDiffRenderLimit((n) => n + DIFF_PAGE_SIZE)}
                        >
                          加载更多原文（已显示 {diffRenderLimit.toLocaleString('zh-CN')} / {snapshotLines.length.toLocaleString('zh-CN')} 行）
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          ) : loading ? (
            <div className="flex-1 flex items-center justify-center text-footnote text-secondary">
              正在加载历史版本…
            </div>
          ) : (
            <EmptyState
              compact
              icon={<FileText className="w-8 h-8" strokeWidth={1.75} />}
              title="选择历史版本查看内容"
            />
          )}
          </div>
        }
      />
    </Sheet>
  )
}

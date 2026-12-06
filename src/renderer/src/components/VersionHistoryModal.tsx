import React, { useEffect, useMemo, useState } from 'react'
import { History, RotateCcw, Save, Clock, FileText, CheckCircle2 } from 'lucide-react'
import type { NoteVersion } from '@shared/types'
import { computeVersionDiff } from '@shared/versionDiff'
import { formatDateTime } from '../utils/format'
import { Button, EmptyState, SegmentedControl, Sheet, useConfirm } from '../ui'

interface VersionHistoryModalProps {
  open: boolean
  noteId: string | null
  noteTitle: string
  currentContentMd?: string
  onBeforeSnapshot?: () => Promise<void>
  onClose: () => void
  onRestored: (noteId: string) => Promise<void>
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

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
  const [versions, setVersions] = useState<NoteVersion[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [viewMode, setViewMode] = useState<'diff' | 'snapshot'>('diff')
  const [loading, setLoading] = useState(false)
  const [restoring, setRestoring] = useState(false)

  const loadVersions = async () => {
    if (!noteId) return
    setLoading(true)
    try {
      const list = await window.api.listNoteVersions(noteId)
      setVersions(list)
      if (list.length > 0) setSelectedId(list[0].id)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (open && noteId) {
      void loadVersions()
    }
  }, [open, noteId])

  const selected = versions.find((v) => v.id === selectedId) || versions[0] || null
  const canDiff = currentContentMd !== undefined
  const activeMode: 'diff' | 'snapshot' = canDiff ? viewMode : 'snapshot'

  const diffResult = useMemo(() => {
    if (!selected || !canDiff || activeMode !== 'diff') return null
    return computeVersionDiff(selected.contentMd, currentContentMd || '')
  }, [selected, canDiff, activeMode, currentContentMd])

  const handleSaveManual = async () => {
    if (!noteId) return
    await onBeforeSnapshot?.()
    await window.api.saveNoteVersion(noteId, '手动快照')
    await loadVersions()
    onToast('已保存当前快照', 'success')
  }

  const handleRestore = async (ver: NoteVersion) => {
    if (!noteId) return
    const ok = await confirm({
      title: '恢复此历史版本？',
      message: `将把「${noteTitle}」恢复到 ${formatDateTime(ver.createdAt)} 的内容。恢复前会自动保留当前版本快照。`,
      confirmText: '恢复此版本'
    })
    if (!ok) return

    setRestoring(true)
    try {
      await window.api.restoreNoteVersion(noteId, ver.id)
      await onRestored(noteId)
      onToast('已恢复选定版本', 'success')
      onClose()
    } finally {
      setRestoring(false)
    }
  }

  return (
    <Sheet
      open={open && Boolean(noteId)}
      title={`历史版本 · ${noteTitle}`}
      icon={<History className="w-4 h-4" strokeWidth={1.75} />}
      widthClass="max-w-4xl"
      heightClass="h-[600px] max-h-[86vh]"
      headerExtra={
        <Button
          variant="secondary"
          size="sm"
          icon={<Save className="w-3.5 h-3.5" strokeWidth={1.75} />}
          onClick={() => void handleSaveManual()}
        >
          保存快照
        </Button>
      }
      onClose={onClose}
    >
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="w-64 shrink-0 border-r border-separator bg-sidebar overflow-y-auto p-2 space-y-1">
          {loading ? (
            <div className="p-6 text-center text-footnote text-secondary">加载中…</div>
          ) : versions.length === 0 ? (
            <EmptyState
              compact
              icon={<History className="w-7 h-7" strokeWidth={1.5} />}
              title="暂无历史快照"
              description="编辑时会自动保存版本"
            />
          ) : (
            versions.map((v, idx) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setSelectedId(v.id)}
                className={`w-full text-left p-2.5 rounded-md border transition-colors ${
                  selected?.id === v.id
                    ? 'bg-elevated border-accent'
                    : 'border-transparent hover:bg-subtle'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-caption font-medium px-1.5 py-0.5 rounded-sm bg-accent-soft text-accent truncate">
                    {idx === 0 ? '最新 · ' : ''}
                    {v.reason}
                  </span>
                  <span className="text-caption text-secondary tabular-nums shrink-0">
                    {v.wordCount} 字
                  </span>
                </div>
                <div className="mt-1.5 flex items-center gap-1 text-caption text-secondary tabular-nums">
                  <Clock className="w-3 h-3" strokeWidth={1.75} />
                  <span>{formatDateTime(v.createdAt)}</span>
                </div>
              </button>
            ))
          )}
        </div>

        <div className="flex-1 min-w-0 flex flex-col bg-window">
          {selected ? (
            <>
              <div className="px-5 py-3 border-b border-separator flex items-center justify-between gap-3 bg-list">
                <div className="min-w-0">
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
                          <span className="px-1.5 py-0.25 rounded-sm bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 font-medium">
                            +{diffResult.addedLines}
                          </span>
                          <span className="px-1.5 py-0.25 rounded-sm bg-rose-500/12 text-rose-700 dark:text-rose-300 font-medium">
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
                <div className="flex items-center gap-2 shrink-0">
                  {canDiff && (
                    <SegmentedControl<'diff' | 'snapshot'>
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
                    loading={restoring}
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
                  <span className="px-1.5 py-0.5 rounded-sm bg-rose-500/12 text-rose-700 dark:text-rose-300 line-through">
                    {selected.title}
                  </span>
                  <span className="text-tertiary">→</span>
                  <span className="px-1.5 py-0.5 rounded-sm bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 font-medium">
                    {noteTitle}
                  </span>
                </div>
              )}

              <div className="flex-1 overflow-y-auto mv-thin-scroll">
                {activeMode === 'diff' && diffResult ? (
                  diffResult.rows.length === 0 ? (
                    <div className="p-8 text-center text-footnote text-tertiary">（空白内容）</div>
                  ) : (
                    <div className="py-2 font-mono text-[12.5px] leading-[1.68] select-text">
                      {diffResult.rows.map((row, idx) => {
                        const rowCls =
                          row.kind === 'added'
                            ? 'bg-emerald-500/12 text-emerald-900 dark:text-emerald-200'
                            : row.kind === 'removed'
                              ? 'bg-rose-500/12 text-rose-900 dark:text-rose-200'
                              : 'text-secondary'
                        const signCls =
                          row.kind === 'added'
                            ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                            : row.kind === 'removed'
                              ? 'text-rose-600 dark:text-rose-400 font-semibold'
                              : 'text-tertiary/40'
                        const sign = row.kind === 'added' ? '+' : row.kind === 'removed' ? '-' : ' '
                        return (
                          <div
                            key={idx}
                            className={`flex items-start px-3 py-0.5 ${rowCls}`}
                          >
                            <span className="w-9 shrink-0 pr-2 text-right text-[11px] text-tertiary/65 tabular-nums select-none">
                              {row.oldLineNo ?? ''}
                            </span>
                            <span className="w-9 shrink-0 pr-2 text-right text-[11px] text-tertiary/65 tabular-nums select-none">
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
                    </div>
                  )
                ) : (
                  <div className="p-5">
                    <pre className="text-footnote font-mono leading-relaxed text-primary whitespace-pre-wrap break-words select-text">
                      {selected.contentMd || '（空白内容）'}
                    </pre>
                  </div>
                )}
              </div>
            </>
          ) : (
            <EmptyState
              compact
              icon={<FileText className="w-8 h-8" strokeWidth={1.5} />}
              title="选择历史版本查看内容"
            />
          )}
        </div>
      </div>
    </Sheet>
  )
}

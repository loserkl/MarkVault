// 并排展示冲突笔记和副本，用户确认后才写入结果。
import { PAGE_GUIDES } from '../data/pageGuides'
import React, { useEffect, useMemo, useState } from 'react'
import { diffLines } from 'diff'
import { GitCompare, FileText } from 'lucide-react'
import type { ConflictPair, ConflictResolution, Note } from '@shared/types'
import { formatDateTime } from '../utils/format'
import { Button, EmptyState, Sheet, useConfirm } from '../ui'

interface ConflictResolveSheetProps {
  open: boolean
  copyId: string | null
  onClose: () => void
  onResolved: (resultingNote: Note | null, resolution: ConflictResolution) => Promise<void>
}

export const ConflictResolveSheet: React.FC<ConflictResolveSheetProps> = ({
  open,
  copyId,
  onClose,
  onResolved
}) => {
  const confirm = useConfirm()
  const [pair, setPair] = useState<ConflictPair | null>(null)
  const [loading, setLoading] = useState(() => Boolean(open && copyId))
  const [resolving, setResolving] = useState(false)

  useEffect(() => {
    if (!open || !copyId) {
      setPair(null)
      return
    }
    let active = true
    setPair(null)
    setLoading(true)
    void window.api
      .getConflictPair(copyId)
      .then((res) => {
        if (active) setPair(res)
      })
      .catch(() => {
        if (active) setPair(null)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [open, copyId])

  const diffBlocks = useMemo(() => {
    if (!pair) return []
    const origText = pair.original?.contentMd || ''
    const copyText = pair.copy.contentMd || ''
    return diffLines(origText, copyText)
  }, [pair])

  const handleResolve = async (resolution: ConflictResolution) => {
    if (!copyId || !pair) return
    if (resolution === 'keep_original') {
      const ok = await confirm({
        title: '保留原笔记并删除冲突副本？',
        message: '冲突副本会移到废纸篓，操作前已留存历史版本。',
        confirmText: '保留原笔记',
        destructive: true
      })
      if (!ok) return
    } else if (resolution === 'use_copy') {
      const ok = await confirm({
        title: '用冲突副本替换原笔记？',
        message: '原内容将存为历史版本，随时可回退',
        confirmText: '替换原笔记'
      })
      if (!ok) return
    }

    setResolving(true)
    try {
      const nextNote = await window.api.resolveConflictPair(copyId, resolution)
      await onResolved(nextNote, resolution)
      onClose()
    } catch {
      // Keep sheet open so user can retry if resolution failed
    } finally {
      setResolving(false)
    }
  }

  return (
    <Sheet
      open={open && Boolean(copyId)}
      title="冲突对比"
      pageGuide={PAGE_GUIDES.conflict}
      subtitle={
        (pair?.original ? pair.original.title : pair?.copy.title) ?? '对比原文与冲突副本并选择保留方式'
      }
      icon={<GitCompare className="w-4 h-4" strokeWidth={1.75} />}
      size="xl"
      heightClass="h-[min(660px,84vh)]"
      onClose={onClose}
      footer={
        pair ? (
          <div className="w-full flex items-center justify-between gap-3">
            <span className="text-caption text-secondary">
              覆盖前自动保留历史版本
            </span>
            <div data-guide-target="conflict-actions" className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                loading={resolving}
                onClick={() => void handleResolve('keep_both')}
              >
                两者都保留
              </Button>
              {pair.original && (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={resolving}
                    onClick={() => void handleResolve('keep_original')}
                  >
                    保留原笔记
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={resolving}
                    onClick={() => void handleResolve('use_copy')}
                  >
                    用副本替换原笔记
                  </Button>
                </>
              )}
            </div>
          </div>
        ) : undefined
      }
    >
      {loading ? (
        <div className="flex-1 flex items-center justify-center text-footnote text-secondary">
          加载对比内容…
        </div>
      ) : !pair ? (
        <EmptyState
          compact
          icon={<FileText className="w-8 h-8" strokeWidth={1.75} />}
          title="未找到冲突副本"
        />
      ) : (
        <div data-guide-target="conflict-content" className="flex-1 min-h-0 grid mv-sheet-grid-2 divide-y sm:divide-y-0 sm:divide-x divide-separator overflow-hidden">
          {/* Left: Original Note */}
          <div className="flex flex-col min-h-0 bg-window">
            <div className="px-4 py-2.5 bg-sidebar border-b border-separator flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-body font-semibold text-primary truncate">
                  原笔记{pair.original ? ` · ${pair.original.title}` : '（已不存在）'}
                </div>
                {pair.original && (
                  <div className="text-caption text-secondary tabular-nums">
                    {formatDateTime(pair.original.updatedAt)} · {pair.original.updatedBy || '未知设备'}
                  </div>
                )}
              </div>
              <span className="text-caption px-2 py-0.5 rounded-sm bg-danger-soft text-danger shrink-0">
                删除/差异
              </span>
            </div>
            <div className="flex-1 overflow-y-auto mv-thin-scroll p-4 font-mono text-footnote leading-relaxed select-text">
              {diffBlocks.map((part, idx) => {
                if (part.added) return null
                return (
                  <pre
                    key={idx}
                    className={`whitespace-pre-wrap break-words px-2 py-0.5 rounded-sm ${
                      part.removed ? 'bg-danger-soft text-danger' : 'text-primary'
                    }`}
                  >
                    {part.value}
                  </pre>
                )
              })}
            </div>
          </div>

          {/* Right: Conflict Copy */}
          <div className="flex flex-col min-h-0 bg-window">
            <div className="px-4 py-2.5 bg-sidebar border-b border-separator flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-body font-semibold text-primary truncate">
                  冲突副本 · {pair.copy.title}
                </div>
                <div className="text-caption text-secondary tabular-nums">
                  {formatDateTime(pair.copy.updatedAt)} · {pair.copy.updatedBy || '未知设备'}
                </div>
              </div>
              <span className="text-caption px-2 py-0.5 rounded-sm bg-success-soft text-success shrink-0">
                新增/修改
              </span>
            </div>
            <div className="flex-1 overflow-y-auto mv-thin-scroll p-4 font-mono text-footnote leading-relaxed select-text">
              {diffBlocks.map((part, idx) => {
                if (part.removed) return null
                return (
                  <pre
                    key={idx}
                    className={`whitespace-pre-wrap break-words px-2 py-0.5 rounded-sm ${
                      part.added ? 'bg-success-soft text-success' : 'text-primary'
                    }`}
                  >
                    {part.value}
                  </pre>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </Sheet>
  )
}

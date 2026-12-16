import { IconButton, Button } from '../ui'
import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  FileArchive,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  X
} from 'lucide-react'
import type { ImportProgress } from '@shared/types'

interface ImportProgressCardProps {
  progress: ImportProgress | null
  onDismiss: () => void
}

export const ImportProgressCard: React.FC<ImportProgressCardProps> = React.memo(
  ({ progress, onDismiss }) => {
    const [hovered, setHovered] = useState(false)
    const [warningsExpanded, setWarningsExpanded] = useState(false)

    // Collapse warning drawer whenever a new import job starts
    useEffect(() => {
      setWarningsExpanded(false)
    }, [progress?.jobId])

    const isFinished = progress?.phase === 'done' || progress?.phase === 'error'
    const hasWarnings = (progress?.warningsCount ?? 0) > 0

    // Auto-dismiss after completion unless user is hovering or inspecting warnings
    useEffect(() => {
      if (!progress || !isFinished || hovered || warningsExpanded) return
      const delayMs = progress.phase === 'error' || hasWarnings ? 7500 : 3500
      const timer = setTimeout(onDismiss, delayMs)
      return () => clearTimeout(timer)
    }, [progress, isFinished, hovered, warningsExpanded, hasWarnings, onDismiss])

    if (!progress) return null

    const isError = progress.phase === 'error'
    const isEmptyWithWarnings =
      progress.phase === 'done' && progress.importedNotes === 0 && hasWarnings
    const isSuccess = progress.phase === 'done' && progress.importedNotes > 0
    const isActive = !isFinished
    const skippedDuplicates = progress.skippedDuplicates ?? 0

    const summaryParts: string[] = []
    if (progress.importedFolders > 0) summaryParts.push(`${progress.importedFolders} 个文件夹`)
    if (progress.importedNotes > 0) summaryParts.push(`${progress.importedNotes} 篇笔记`)
    if (progress.extractedImages > 0) summaryParts.push(`${progress.extractedImages} 张图片`)

    const barColorClass = isError
      ? 'bg-danger'
      : isEmptyWithWarnings
        ? 'bg-warning'
        : isSuccess
          ? 'bg-success'
          : 'bg-accent'

    const warningsList = progress.warnings ?? []

    return createPortal(
      <div
        role="status"
        aria-live="polite"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        className="fixed bottom-5 right-5 z-toast w-[356px] max-w-[calc(100vw-2rem)] pointer-events-auto"
      >
        <div
          key={progress.jobId}
          className="mv-glass rounded-xl border border-separator-strong p-4 mv-toast-in"
        >
          {/* Header: Status Icon · Stage Label · Percentage / Close */}
          <div className="flex items-center gap-2 min-w-0">
            {isActive ? (
              <Loader2 className="w-4 h-4 text-accent animate-spin shrink-0" strokeWidth={2} />
            ) : isError ? (
              <AlertCircle
                className="w-4 h-4 text-danger shrink-0 mv-check-pop"
                strokeWidth={2}
              />
            ) : isEmptyWithWarnings ? (
              <AlertTriangle
                className="w-4 h-4 text-warning shrink-0 mv-check-pop"
                strokeWidth={2}
              />
            ) : (
              <CheckCircle2
                className="w-4 h-4 text-success shrink-0 mv-check-pop"
                strokeWidth={2}
              />
            )}

            <span className="text-footnote font-semibold text-primary truncate flex-1">
              {progress.label}
            </span>

            {isActive ? (
              <span className="text-caption font-medium tabular-nums text-secondary shrink-0">
                {progress.percent === null ? '准备中' : `${progress.percent}%`}
              </span>
            ) : (
              <IconButton size="xs"
                type="button"
                label="关闭导入提示"
                onClick={onDismiss}
                className="shrink-0"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}
          </div>

          {/* Progress Track */}
          <div className="mt-2.5 h-1.5 w-full rounded-full bg-subtle overflow-hidden">
            {isActive && progress.percent === null ? (
              <div className="h-full rounded-full bg-accent mv-progress-indeterminate" />
            ) : (
              <div
                style={{
                  transform: `scaleX(${Math.max(isActive ? 0.04 : 1, Math.min(1, (progress.percent ?? 100) / 100))})`
                }}
                className={`h-full w-full origin-left transition-[transform,background-color] duration-[var(--mv-dur-fast)] ease-out ${barColorClass}`}
              />
            )}
          </div>

          {/* Current File / Completion Summary */}
          <div className="mt-2 text-caption text-secondary leading-snug">
            {isActive ? (
              <div className="flex items-center gap-1.5 min-w-0">
                {progress.phase === 'extracting' && (
                  <FileArchive className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
                )}
                {progress.total > 0 && (
                  <span className="tabular-nums text-tertiary shrink-0">
                    {progress.completed}/{progress.total}
                  </span>
                )}
                <span className="truncate">
                  {progress.currentItem || '处理中…'}
                </span>
              </div>
            ) : isError ? (
              progress.errorMessage && <p className="text-danger break-words">{progress.errorMessage}</p>
            ) : isSuccess ? (
              <p className="text-primary">
                已导入 {summaryParts.join('、')}
              </p>
            ) : warningsList.length > 0 && skippedDuplicates === 0 ? (
              <p className="text-primary break-words">{warningsList[0]}</p>
            ) : skippedDuplicates === 0 ? <p>没有可导入的文档</p> : null}
            {progress.phase === 'done' && skippedDuplicates > 0 && (
              <p>已忽略 {skippedDuplicates} 个重复项（标题与内容一致）</p>
            )}
          </div>

          {/* Live Counters Row while active */}
          {isActive &&
            (progress.importedNotes > 0 ||
              progress.importedFolders > 0 ||
              progress.extractedImages > 0 ||
              progress.warningsCount > 0) && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-caption tabular-nums">
                {progress.importedFolders > 0 && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-subtle text-secondary">
                    <FolderOpen className="w-3 h-3" strokeWidth={1.75} />
                    {progress.importedFolders} 文件夹
                  </span>
                )}
                {progress.importedNotes > 0 && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-subtle text-secondary">
                    {progress.importedNotes} 篇笔记
                  </span>
                )}
                {progress.extractedImages > 0 && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-subtle text-secondary">
                    <ImageIcon className="w-3 h-3" strokeWidth={1.75} />
                    {progress.extractedImages} 图片
                  </span>
                )}
                {progress.warningsCount > 0 && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-warning-soft text-warning">
                    跳过 {progress.warningsCount}
                  </span>
                )}
              </div>
            )}

          {/* Expandable Warnings Detail when finished with skipped items */}
          {progress.phase === 'done' &&
            warningsList.length > 0 &&
            (progress.importedNotes > 0 || skippedDuplicates > 0 || warningsList.length > 1) && (
              <div className="mt-2 pt-2 border-t border-separator">
                <Button variant="plain" size="xs"
                  type="button"
                  onClick={() => setWarningsExpanded((v) => !v)}
                  className="w-full justify-between"
                >
                  <span className="inline-flex items-center gap-1 font-medium">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span>{warningsList.length} 条导入提示</span>
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-[var(--mv-dur-fast)] ${
                      warningsExpanded ? 'rotate-180' : ''
                    }`}
                    strokeWidth={1.75}
                  />
                </Button>
                {warningsExpanded && (
                  <ul className="mt-1.5 max-h-32 overflow-y-auto space-y-1 pr-1 text-caption text-secondary mv-thin-scroll">
                    {warningsList.map((w, i) => (
                      <li key={i} className="break-words leading-relaxed">
                        • {w}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
        </div>
      </div>,
      document.body
    )
  }
)

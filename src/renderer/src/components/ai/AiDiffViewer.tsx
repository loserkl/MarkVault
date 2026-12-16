import React, { useMemo, useState } from 'react'
import { Check, Columns2, CornerDownLeft, Replace, Rows2, X } from 'lucide-react'
import { computeAiInlineDiff, computeAiSideBySideDiff } from '@shared/aiTextDiff'
import { Button, IconButton } from '../../ui'

interface AiDiffViewerProps {
  originalText: string
  suggestedText: string
  allowSideBySide?: boolean
  applied?: boolean
  confirmLabel?: string
  onConfirmApply?: () => void
  secondaryLabel?: string
  onSecondaryApply?: () => void
  onClose?: () => void
}

export const AiDiffViewer: React.FC<AiDiffViewerProps> = React.memo(
  ({
    originalText,
    suggestedText,
    allowSideBySide = false,
    applied = false,
    confirmLabel,
    onConfirmApply,
    secondaryLabel,
    onSecondaryApply,
    onClose
  }) => {
    const [mode, setMode] = useState<'inline' | 'split'>('inline')
    const inlineDiff = useMemo(
      () => computeAiInlineDiff(originalText, suggestedText),
      [originalText, suggestedText]
    )
    const splitRows = useMemo(
      () => (mode === 'split' ? computeAiSideBySideDiff(originalText, suggestedText) : []),
      [mode, originalText, suggestedText]
    )

    return (
      <div className="rounded-xl border border-separator/90 bg-elevated shadow-xs overflow-hidden text-caption select-text">
        <div className="px-3 py-2 border-b border-hairline bg-subtle/40 flex items-center justify-between gap-2 select-none">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-semibold text-primary">差异预览</span>
            {inlineDiff.hasChanges ? (
              <span className="inline-flex items-center gap-1.5 tabular-nums text-micro">
                <span className="text-success font-medium">+{inlineDiff.addedChars}</span>
                <span className="text-danger font-medium">-{inlineDiff.removedChars}</span>
                <span className="text-tertiary">字</span>
              </span>
            ) : (
              <span className="text-micro text-tertiary">与原文一致</span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {allowSideBySide && (
              <>
                <Button
                  type="button"
                  size="xs"
                  variant={mode === 'inline' ? 'secondary' : 'plain'}
                  onClick={() => setMode('inline')}
                  icon={<Rows2 className="w-3 h-3" strokeWidth={1.75} />}
                >
                  行内
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant={mode === 'split' ? 'secondary' : 'plain'}
                  onClick={() => setMode('split')}
                  icon={<Columns2 className="w-3 h-3" strokeWidth={1.75} />}
                >
                  并排
                </Button>
              </>
            )}
            {onClose && (
              <IconButton size="xs" label="收起差异预览" onClick={onClose}>
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}
          </div>
        </div>

        {mode === 'split' && allowSideBySide ? (
          <div className="grid grid-cols-2 divide-x divide-hairline max-h-72 overflow-y-auto mv-thin-scroll font-sans">
            <div className="min-w-0">
              <div className="px-3 py-1.5 bg-danger-soft/25 text-danger text-micro font-medium border-b border-hairline">
                原文（{originalText.length.toLocaleString()} 字）
              </div>
              <div className="divide-y divide-hairline/60">
                {splitRows.map((row, idx) => (
                  <div
                    key={idx}
                    className={`px-3 py-1 whitespace-pre-wrap break-words leading-relaxed min-h-6 ${
                      row.leftKind === 'removed'
                        ? 'bg-danger-soft/50 text-primary'
                        : row.leftKind === 'empty'
                          ? 'bg-subtle/40 text-tertiary'
                          : 'text-secondary'
                    }`}
                  >
                    {row.leftText || '\u00A0'}
                  </div>
                ))}
              </div>
            </div>
            <div className="min-w-0">
              <div className="px-3 py-1.5 bg-success-soft/25 text-success text-micro font-medium border-b border-hairline">
                建议（{suggestedText.length.toLocaleString()} 字）
              </div>
              <div className="divide-y divide-hairline/60">
                {splitRows.map((row, idx) => (
                  <div
                    key={idx}
                    className={`px-3 py-1 whitespace-pre-wrap break-words leading-relaxed min-h-6 ${
                      row.rightKind === 'added'
                        ? 'bg-success-soft/50 text-primary'
                        : row.rightKind === 'empty'
                          ? 'bg-subtle/40 text-tertiary'
                          : 'text-secondary'
                    }`}
                  >
                    {row.rightText || '\u00A0'}
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="p-3.5 max-h-64 overflow-y-auto mv-thin-scroll whitespace-pre-wrap break-words leading-relaxed text-footnote text-primary">
            {inlineDiff.segments.map((seg, i) => {
              if (seg.kind === 'removed') {
                return (
                  <del
                    key={i}
                    className="bg-danger-soft text-danger line-through decoration-danger/70 px-0.5 rounded-sm"
                  >
                    {seg.text}
                  </del>
                )
              }
              if (seg.kind === 'added') {
                return (
                  <ins
                    key={i}
                    className="bg-success-soft text-success no-underline font-medium px-0.5 rounded-sm"
                  >
                    {seg.text}
                  </ins>
                )
              }
              return <React.Fragment key={i}>{seg.text}</React.Fragment>
            })}
          </div>
        )}

        {(onConfirmApply || onSecondaryApply) && (
          <div className="px-3 py-2 border-t border-hairline bg-subtle/25 flex items-center justify-end gap-1.5 select-none">
            {onSecondaryApply && (
              <Button
                type="button"
                size="xs"
                variant="plain"
                onClick={onSecondaryApply}
                icon={<CornerDownLeft className="w-3 h-3" strokeWidth={1.75} />}
              >
                {secondaryLabel || '插入光标处'}
              </Button>
            )}
            {onConfirmApply && (
              <Button
                type="button"
                size="xs"
                variant={applied ? 'plain' : 'primary'}
                disabled={applied}
                onClick={onConfirmApply}
                icon={
                  applied ? (
                    <Check className="w-3 h-3 text-success" strokeWidth={2} />
                  ) : (
                    <Replace className="w-3 h-3" strokeWidth={1.75} />
                  )
                }
              >
                {applied ? '已应用' : confirmLabel || '确认应用'}
              </Button>
            )}
          </div>
        )}
      </div>
    )
  }
)
AiDiffViewer.displayName = 'AiDiffViewer'

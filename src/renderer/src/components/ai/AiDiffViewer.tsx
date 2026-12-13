import React, { useMemo, useState } from 'react'
import { Columns2, Rows2 } from 'lucide-react'
import { computeAiInlineDiff, computeAiSideBySideDiff } from '@shared/aiTextDiff'
import { Button } from '../../ui'

interface AiDiffViewerProps {
  originalText: string
  suggestedText: string
  allowSideBySide?: boolean
}

export const AiDiffViewer: React.FC<AiDiffViewerProps> = React.memo(
  ({ originalText, suggestedText, allowSideBySide = false }) => {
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
      <div className="rounded-xl border border-separator/80 bg-window overflow-hidden text-caption select-text">
        <div className="px-3 py-1.5 border-b border-separator/70 bg-chrome/60 flex items-center justify-between gap-2 select-none">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-medium text-primary">差异对照</span>
            {inlineDiff.hasChanges ? (
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <span className="text-success font-medium">+{inlineDiff.addedChars}</span>
                <span className="text-danger font-medium">-{inlineDiff.removedChars}</span>
                <span className="text-tertiary">字</span>
              </span>
            ) : (
              <span className="text-tertiary">与原文完全一致</span>
            )}
          </div>
          {allowSideBySide && (
            <div className="flex items-center gap-1 shrink-0">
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
            </div>
          )}
        </div>

        {mode === 'split' && allowSideBySide ? (
          <div className="grid grid-cols-2 divide-x divide-separator/70 max-h-72 overflow-y-auto mv-thin-scroll font-sans">
            <div className="min-w-0">
              <div className="px-2.5 py-1 bg-danger-soft/30 text-danger font-medium border-b border-separator/60">
                原文（{originalText.length.toLocaleString()} 字）
              </div>
              <div className="divide-y divide-separator/30">
                {splitRows.map((row, idx) => (
                  <div
                    key={idx}
                    className={`px-2.5 py-1 whitespace-pre-wrap break-words leading-relaxed min-h-6 ${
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
              <div className="px-2.5 py-1 bg-success-soft/30 text-success font-medium border-b border-separator/60">
                建议（{suggestedText.length.toLocaleString()} 字）
              </div>
              <div className="divide-y divide-separator/30">
                {splitRows.map((row, idx) => (
                  <div
                    key={idx}
                    className={`px-2.5 py-1 whitespace-pre-wrap break-words leading-relaxed min-h-6 ${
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
          <div className="p-3 max-h-60 overflow-y-auto mv-thin-scroll whitespace-pre-wrap break-words leading-relaxed text-footnote text-primary">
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
      </div>
    )
  }
)
AiDiffViewer.displayName = 'AiDiffViewer'

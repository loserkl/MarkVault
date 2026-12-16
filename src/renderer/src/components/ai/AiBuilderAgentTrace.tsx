import React, { useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  Braces,
  Check,
  ChevronRight,
  Code2,
  Copy,
  FileCode2
} from 'lucide-react'
import { extractBuilderTrace } from '../../services/ai/aiBuilderTrace'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { Button, IconButton } from '../../ui'

interface AiBuilderAgentTraceProps {
  raw: string
  streaming: boolean
  reasoning?: string
  elapsedMs?: number
  streamStartAt?: number | null
  continuationHop?: number
  parsedOk?: boolean
  parsedName?: string
  parseError?: string
  defaultStepsExpanded?: boolean
  defaultCodeExpanded?: boolean
  onInspectConfig?: () => void
  onCopySuccess?: (msg: string) => void
}

const TAIL_WINDOW_LINES = 8

export const AiBuilderAgentTrace: React.FC<AiBuilderAgentTraceProps> = React.memo(
  ({
    raw,
    streaming,
    reasoning,
    elapsedMs,
    streamStartAt,
    continuationHop = 0,
    parsedOk,
    parsedName,
    parseError,
    defaultStepsExpanded,
    defaultCodeExpanded = false,
    onInspectConfig,
    onCopySuccess
  }) => {
    const [liveElapsedMs, setLiveElapsedMs] = useState(0)
    useEffect(() => {
      if (!streaming || !streamStartAt) {
        setLiveElapsedMs(0)
        return
      }
      setLiveElapsedMs(Math.max(0, Date.now() - streamStartAt))
      const timer = window.setInterval(() => {
        setLiveElapsedMs(Math.max(0, Date.now() - streamStartAt))
      }, 250)
      return () => window.clearInterval(timer)
    }, [streaming, streamStartAt])

    const effectiveElapsedMs = streaming && streamStartAt ? liveElapsedMs : elapsedMs

    const trace = useMemo(
      () =>
        extractBuilderTrace({
          raw,
          streaming,
          reasoning,
          continuationHop,
          parsedOk,
          parsedName,
          parseError,
          elapsedMs: effectiveElapsedMs
        }),
      [
        continuationHop,
        effectiveElapsedMs,
        parseError,
        parsedName,
        parsedOk,
        raw,
        reasoning,
        streaming
      ]
    )

    const [stepsOverride, setStepsOverride] = useState<boolean | null>(null)
    const [artifactExpanded, setArtifactExpanded] = useState<Record<string, boolean>>({})
    const [copiedId, setCopiedId] = useState<string | null>(null)

    const stepsExpanded =
      stepsOverride !== null
        ? stepsOverride
        : defaultStepsExpanded !== undefined
          ? defaultStepsExpanded
          : streaming

    const hasError = trace.steps.some((s) => s.status === 'error')

    const handleCopyCode = async (id: string, filename: string, code: string) => {
      if (!code.trim()) return
      const ok = await copyTextToClipboard(code)
      if (ok) {
        setCopiedId(id)
        window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600)
        onCopySuccess?.(`已复制 ${filename}`)
      }
    }

    if (trace.steps.length === 0 && trace.artifacts.length === 0) return null

    return (
      <div className="space-y-2">
        {/* Lightweight Codex Agent Step Timeline */}
        <div className="space-y-1">
          <button
            type="button"
            data-composite-row
            onClick={() => setStepsOverride(!stepsExpanded)}
            aria-expanded={stepsExpanded}
            className="inline-flex items-center gap-1.5 text-caption font-medium text-secondary hover:text-primary transition-colors text-left"
          >
            {streaming ? (
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot shrink-0"
              />
            ) : hasError ? (
              <AlertCircle className="w-3.5 h-3.5 text-danger shrink-0" strokeWidth={1.75} />
            ) : (
              <Check className="w-3.5 h-3.5 text-success shrink-0" strokeWidth={2} />
            )}
            <span className="truncate">{trace.activeSummary}</span>
            <ChevronRight
              className="mv-chevron w-3.5 h-3.5 text-tertiary shrink-0"
              data-open={stepsExpanded ? 'true' : undefined}
              strokeWidth={1.75}
            />
          </button>

          <div className="mv-accordion" data-open={stepsExpanded ? 'true' : 'false'}>
            <div className="mv-accordion-inner">
              <div className="border-l border-hairline ml-1.5 pl-3 py-0.5 space-y-1">
                {trace.steps.map((step) => (
                  <div
                    key={step.id}
                    className="flex items-baseline gap-2 text-caption leading-snug min-w-0"
                  >
                    <span className="inline-flex items-center justify-center w-3 h-3 shrink-0 translate-y-px">
                      {step.status === 'running' ? (
                        <span
                          aria-hidden="true"
                          className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot"
                        />
                      ) : step.status === 'error' ? (
                        <AlertCircle className="w-3 h-3 text-danger" strokeWidth={1.75} />
                      ) : (
                        <Check className="w-3 h-3 text-success" strokeWidth={2} />
                      )}
                    </span>
                    <span
                      className={`shrink-0 ${
                        step.status === 'running'
                          ? 'text-primary font-medium'
                          : step.status === 'error'
                            ? 'text-danger font-medium'
                            : 'text-secondary'
                      }`}
                    >
                      {step.label}
                    </span>
                    {step.detail && (
                      <span className="text-micro font-mono text-tertiary truncate">
                        {step.detail}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Unified Collapsible File Artifact Group */}
        {trace.artifacts.length > 0 && (
          <div className="mv-builder-artifact-card rounded-xl overflow-hidden divide-y divide-hairline">
            {trace.artifacts.map((art, idx) => {
              const explicit = artifactExpanded[art.id]
              // While streaming an active unclosed artifact, show live lightweight tail unless user collapsed;
              // once complete, stay compact by default unless expanded by user or defaultCodeExpanded.
              const isLiveTail = Boolean(streaming && !art.complete && explicit !== false)
              const isFullExpanded = explicit !== undefined ? explicit : defaultCodeExpanded
              const showBody = isLiveTail || isFullExpanded
              const allLines = art.code.split('\n')
              const skippedCount = Math.max(0, allLines.length - TAIL_WINDOW_LINES)
              const displayedCode =
                isLiveTail && !isFullExpanded
                  ? allLines.slice(-TAIL_WINDOW_LINES).join('\n')
                  : art.code
              const isPrimaryArtifact =
                art.language === 'html' ||
                (idx === trace.artifacts.length - 1 && !trace.artifacts.some((a) => a.language === 'html'))

              return (
                <div key={art.id} className="min-w-0">
                  <div className="mv-builder-artifact-head px-2.5 py-1.5 flex items-center justify-between gap-2 min-w-0">
                    <button
                      type="button"
                      data-composite-row
                      onClick={() =>
                        setArtifactExpanded((prev) => ({
                          ...prev,
                          [art.id]: !isFullExpanded
                        }))
                      }
                      aria-expanded={showBody}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left py-0.5"
                    >
                      {art.language === 'json' ? (
                        <Braces className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
                      ) : art.language === 'html' ? (
                        <FileCode2 className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
                      ) : (
                        <Code2 className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
                      )}
                      <span className="font-mono text-caption font-medium text-primary truncate">
                        {art.filename}
                      </span>
                      {streaming && !art.complete && (
                        <span
                          aria-hidden="true"
                          className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot shrink-0"
                        />
                      )}
                      <span className="text-micro text-tertiary tabular-nums shrink-0">
                        {art.lines} 行 · {(Math.max(1, art.bytes) / 1024).toFixed(1)} KB
                      </span>
                      <ChevronRight
                        className="mv-chevron w-3 h-3 text-tertiary shrink-0"
                        data-open={showBody ? 'true' : undefined}
                        strokeWidth={1.75}
                      />
                    </button>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <IconButton
                        size="xs"
                        label={copiedId === art.id ? `已复制 ${art.filename}` : `复制 ${art.filename}`}
                        onClick={() => void handleCopyCode(art.id, art.filename, art.code)}
                      >
                        {copiedId === art.id ? (
                          <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                        ) : (
                          <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                        )}
                      </IconButton>
                      {art.complete && isPrimaryArtifact && onInspectConfig && (
                        <Button
                          size="xs"
                          variant="plain"
                          className="text-secondary hover:text-primary"
                          onClick={onInspectConfig}
                        >
                          查看源码
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="mv-accordion" data-open={showBody ? 'true' : 'false'}>
                    <div className="mv-accordion-inner">
                      <div className="border-t border-hairline bg-window/70">
                        {isLiveTail && !isFullExpanded && skippedCount > 0 && (
                          <div className="px-3 py-1 border-b border-hairline bg-subtle/40 text-micro font-mono text-tertiary">
                            … 已写入前 {skippedCount} 行
                          </div>
                        )}
                        <pre className="max-h-72 overflow-auto mv-thin-scroll px-3 py-2 text-micro font-mono text-primary leading-relaxed select-text whitespace-pre">
                          {showBody ? displayedCode : ''}
                        </pre>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    )
  }
)
AiBuilderAgentTrace.displayName = 'AiBuilderAgentTrace'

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
  thinkingMs?: number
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
    thinkingMs,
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
    const [reasoningOpen, setReasoningOpen] = useState(false)
    const [artifactExpanded, setArtifactExpanded] = useState<Record<string, boolean>>({})
    const [copiedId, setCopiedId] = useState<string | null>(null)

    const stepsExpanded =
      stepsOverride !== null
        ? stepsOverride
        : defaultStepsExpanded !== undefined
          ? defaultStepsExpanded
          : false

    const hasError = trace.steps.some((s) => s.status === 'error')
    const completedStepCount = trace.steps.filter((s) => s.status === 'done').length
    const trimmedReasoning = reasoning?.trim() ?? ''
    const thinkSecLabel =
      typeof thinkingMs === 'number' && thinkingMs >= 100
        ? ` ${(thinkingMs / 1000).toFixed(1)}s`
        : ''

    const handleCopyCode = async (id: string, filename: string, code: string) => {
      if (!code.trim()) return
      const ok = await copyTextToClipboard(code)
      if (ok) {
        setCopiedId(id)
        window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600)
        onCopySuccess?.(`已复制 ${filename}`)
      }
    }

    if (trace.steps.length === 0 && trace.artifacts.length === 0 && !trimmedReasoning) return null

    return (
      <div className="space-y-2">
        {/* Frameless Codex-style Agent Timeline Disclosure */}
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => setStepsOverride(!stepsExpanded)}
            aria-expanded={stepsExpanded}
            className="w-full py-0.5 flex items-center justify-between gap-2 text-caption text-tertiary hover:text-primary transition-colors text-left"
          >
            <span className="flex items-center gap-2 min-w-0 flex-1">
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
              <span className="font-medium text-secondary truncate tabular-nums">
                {trace.activeSummary}
              </span>
            </span>
            <span className="flex items-center gap-1.5 shrink-0">
              <span className="text-micro font-mono text-tertiary tabular-nums">
                {completedStepCount}/{trace.steps.length}
              </span>
              <ChevronRight
                className="mv-chevron w-3 h-3 text-tertiary shrink-0"
                data-open={stepsExpanded ? 'true' : undefined}
                strokeWidth={1.75}
              />
            </span>
          </button>

          <div className="mv-accordion" data-open={stepsExpanded ? 'true' : 'false'}>
            <div className="mv-accordion-inner">
              <div className="border-l border-hairline ml-1 pl-3 py-0.5 space-y-1">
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

                {trimmedReasoning && (
                  <div className="pt-0.5">
                    <button
                      type="button"
                      onClick={() => setReasoningOpen((v) => !v)}
                      aria-expanded={reasoningOpen}
                      className="inline-flex items-center gap-1 text-micro text-tertiary hover:text-primary transition-colors"
                    >
                      <span>
                        {reasoningOpen ? '收起思考过程' : `查看思考过程${thinkSecLabel} (${trimmedReasoning.length.toLocaleString()} 字)`}
                      </span>
                      <ChevronRight
                        className="mv-chevron w-3 h-3"
                        data-open={reasoningOpen ? 'true' : undefined}
                        strokeWidth={1.75}
                      />
                    </button>
                    <div className="mv-accordion" data-open={reasoningOpen ? 'true' : 'false'}>
                      <div className="mv-accordion-inner">
                        <div className="mt-1 border-l-2 border-hairline pl-2.5 py-0.5 text-micro text-tertiary leading-relaxed whitespace-pre-wrap break-words max-h-48 overflow-y-auto mv-thin-scroll select-text">
                          {trimmedReasoning}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Compact Flat File Artifact Group — never auto-expands/collapses during streaming */}
        {trace.artifacts.length > 0 && (
          <div className="mv-builder-artifact-card rounded-lg overflow-hidden divide-y divide-hairline">
            {trace.artifacts.map((art, idx) => {
              const explicit = artifactExpanded[art.id]
              const isExpanded = explicit !== undefined ? explicit : defaultCodeExpanded
              const isLiveTail = Boolean(streaming && !art.complete && isExpanded)
              const allLines = isExpanded ? art.code.split('\n') : []
              const skippedCount = isLiveTail ? Math.max(0, allLines.length - TAIL_WINDOW_LINES) : 0
              const displayedCode = isExpanded
                ? isLiveTail
                  ? allLines.slice(-TAIL_WINDOW_LINES).join('\n')
                  : art.code
                : ''
              const isPrimaryArtifact =
                art.language === 'html' ||
                (idx === trace.artifacts.length - 1 && !trace.artifacts.some((a) => a.language === 'html'))

              return (
                <div key={art.id} className="min-w-0">
                  <div className="mv-builder-artifact-head px-2.5 py-1 flex items-center justify-between gap-2 min-w-0">
                    <button
                      type="button"
                      data-composite-row
                      onClick={() =>
                        setArtifactExpanded((prev) => ({
                          ...prev,
                          [art.id]: !isExpanded
                        }))
                      }
                      aria-expanded={isExpanded}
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
                      <span className="text-micro font-mono text-tertiary tabular-nums shrink-0">
                        +{art.lines} 行 · {(Math.max(1, art.bytes) / 1024).toFixed(1)} KB
                      </span>
                      <ChevronRight
                        className="mv-chevron w-3 h-3 text-tertiary shrink-0"
                        data-open={isExpanded ? 'true' : undefined}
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

                  <div className="mv-accordion" data-open={isExpanded ? 'true' : 'false'}>
                    <div className="mv-accordion-inner">
                      <div className="border-t border-hairline bg-subtle/40">
                        {isLiveTail && skippedCount > 0 && (
                          <div className="px-3 py-1 border-b border-hairline bg-subtle/60 text-micro font-mono text-tertiary tabular-nums">
                            … 实时写入中，已跳过前 {skippedCount} 行
                          </div>
                        )}
                        <pre
                          className={`${
                            isLiveTail ? 'h-44' : 'max-h-72'
                          } overflow-auto mv-thin-scroll px-3 py-2 text-micro font-mono text-primary leading-relaxed select-text whitespace-pre`}
                        >
                          {displayedCode}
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

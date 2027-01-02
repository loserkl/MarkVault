import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { useStoredBool } from '../../utils/prefs'
import {
  AlertTriangle,
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileInput,
  FileText,
  FileUp,
  Layers,
  Pencil,
  Regex,
  Sparkles,
  WrapText,
  X
} from 'lucide-react'
import { buildLogEventExcerpt } from '@shared/waveDBuiltinHelpers'
import {
  Button,
  Checkbox,
  FilterChip,
  hasOpenPortalMenu,
  IconButton,
  isPageGuideTourOpen,
  SearchField,
  SegmentedControl,
  Select
} from '../../ui'
import { isConfirmDialogOpen, isHotkeyRecordingActive } from '../../hooks/useHotkeys'
import {
  aggregateLogErrors,
  filterLogAdvanced,
  LOG_FILE_LIMIT,
  parseLog,
  scanLogFile,
  type LogLevel,
  type LogLine,
  type StreamLogResult
} from '../../utils/workbenchAnalysis'
import {
  CodeBlockViewer,
  downloadLocalFile,
  formatByteCount,
  formatWorkbenchError,
  PasteClipboardButton,
  sendWorkbenchTextToAi,
  TextResultActions,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  useInitialToolText,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const LEVELS: LogLevel[] = ['ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE', 'OTHER']
const PAGE_SIZE = 150

const SAMPLE_LOGS = [
  '2026-12-09 10:12:01.104 INFO  [main] Server started on :8080 (env=prod)',
  '2026-12-09 10:12:04.221 DEBUG [http-1] {"level":"DEBUG","reqId":"req-8821","path":"/api/orders","ms":18}',
  '2026-12-09 10:12:12.402 WARN  [pool-3] Connection pool usage at 86% (active=43, max=50)',
  '2026-12-09 10:12:15.890 ERROR [http-4] Failed to charge order_id=981203: timeout after 5000ms',
  '    at PaymentClient.charge (PaymentClient.java:142)',
  '    at OrderService.checkout (OrderService.java:89)',
  'Caused by: java.net.SocketTimeoutException: Read timed out',
  '2026-12-09 10:12:18.009 INFO  [http-4] Retry #1 queued for order_id=981203',
  '2026-12-09 10:12:24.113 ERROR [http-7] {"level":"ERROR","service":"billing","orderId":981209,"err":"Upstream 502 Bad Gateway","retryable":true}',
  '2026-12-09 10:12:28.550 ERROR [http-2] Failed to charge order_id=981215: timeout after 5000ms',
  '    at PaymentClient.charge (PaymentClient.java:142)',
  '2026-12-09 10:12:30.900 WARN  [pool-3] Connection pool usage at 92% (active=46, max=50)',
  '2026-12-09 10:12:35.012 INFO  [health] Heartbeat OK · heap=312MB'
].join('\n')

function levelChipClass(level: LogLevel): string {
  switch (level) {
    case 'ERROR':
      return 'text-danger bg-danger-soft'
    case 'WARN':
      return 'text-warning bg-warning-soft'
    case 'INFO':
      return 'text-accent bg-accent-soft'
    default:
      return 'text-secondary bg-subtle'
  }
}

function tryExtractJson(text: string): string | null {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed = JSON.parse(text.slice(start, end + 1))
    return JSON.stringify(parsed, null, 2)
  } catch {
    return null
  }
}

function renderHighlightedLine(text: string, query: string, isRegex: boolean, caseSensitive: boolean): React.ReactNode {
  const q = query.trim()
  if (!q) return text
  try {
    const re = isRegex
      ? new RegExp(q, caseSensitive ? 'g' : 'gi')
      : new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi')
    const nodes: React.ReactNode[] = []
    let lastIndex = 0
    let match: RegExpExecArray | null
    let guard = 0
    while ((match = re.exec(text)) !== null && guard++ < 60) {
      if (match[0].length === 0) {
        re.lastIndex++
        continue
      }
      if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index))
      nodes.push(
        <mark key={match.index} className="bg-accent-soft text-accent px-0.5 rounded-sm font-medium">
          {match[0]}
        </mark>
      )
      lastIndex = match.index + match[0].length
    }
    if (lastIndex < text.length) nodes.push(text.slice(lastIndex))
    return nodes.length ? nodes : text
  } catch {
    return text
  }
}

export default function LogAnalyzerTool(tool: WorkbenchToolProps) {
  const [sourceText, setSourceText] = useState('')
  useInitialToolText(tool.initialText, setSourceText)
  const [parsedLines, setParsedLines] = useState<LogLine[]>([])
  const [sourceOpen, setSourceOpen] = useStoredBool('mv:logAnalyzer:sourceOpen', true)
  const consumedHandoffIdRef = useRef<string | null>(null)

  useEffect(() => {
    const handoff = tool.handoff
    if (!handoff || handoff.kind !== 'text-transfer') return
    if (handoff.id === consumedHandoffIdRef.current) return
    consumedHandoffIdRef.current = handoff.id
    tool.onConsumeHandoff?.(handoff.id)
    setStreamFile(null)
    setStreamResult(null)
    setSourceText(handoff.text)
    parseRawText(handoff.text)
    setSourceOpen(false)
  }, [tool.handoff, tool.onConsumeHandoff])

  // Large file streaming mode
  const [streamFile, setStreamFile] = useState<File | null>(null)
  const [streamResult, setStreamResult] = useState<StreamLogResult | null>(null)
  const [scanning, setScanning] = useState(false)
  const [progress, setProgress] = useState(0)
  const abortRef = useRef<AbortController | null>(null)

  // Filter & display controls
  const [selectedLevels, setSelectedLevels] = useState<Set<LogLevel>>(() => new Set())
  const [query, setQuery] = useState('')
  const [exclude, setExclude] = useState('')
  const [useRegex, setUseRegex] = useState(false)
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [exceptionsOnly, setExceptionsOnly] = useState(false)
  const [contextLines, setContextLines] = useState(0)
  const [wrap, setWrap] = useState(false)
  const [viewTab, setViewTab] = useState<'stream' | 'clusters'>('stream')
  const [page, setPage] = useState(0)
  const [selectedRow, setSelectedRow] = useState<LogLine | null>(null)
  const [excerptEventRow, setExcerptEventRow] = useState<LogLine | null>(null)
  const [excerptCtxLines, setExcerptCtxLines] = useState(2)
  const [excerptDraft, setExcerptDraft] = useState('')
  const [errorJumpIdx, setErrorJumpIdx] = useState(-1)
  const [error, setError] = useState('')

  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const listScrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => () => abortRef.current?.abort(), [])

  const parseRawText = (raw: string) => {
    setError('')
    setStreamFile(null)
    setStreamResult(null)
    try {
      const next = parseLog(raw)
      setParsedLines(next)
      setPage(0)
      setSelectedRow(null)
      setErrorJumpIdx(-1)
      if (next.length > 0) setSourceOpen(false)
    } catch (err) {
      setError(formatWorkbenchError(err, '解析日志失败'))
    }
  }

  const runFileScan = async (file: File, targetPage = 0) => {
    if (file.size > LOG_FILE_LIMIT) {
      setError('日志文件超过 200 MiB 上限，请分段分析')
      return
    }
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setScanning(true)
    setProgress(0)
    setError('')
    try {
      const singleLevel: LogLevel | 'ALL' =
        selectedLevels.size === 1 ? [...selectedLevels][0] : 'ALL'
      const res = await scanLogFile(file, {
        level: singleLevel,
        query,
        exceptionsOnly,
        page: targetPage,
        pageSize: PAGE_SIZE,
        signal: controller.signal,
        onProgress: setProgress
      })
      setStreamResult(res)
      setPage(res.page)
      setSourceOpen(false)
    } catch (err) {
      if (!controller.signal.aborted) setError(formatWorkbenchError(err, '读取大文件失败'))
    } finally {
      if (abortRef.current === controller) setScanning(false)
    }
  }

  const handleOpenFile = (file: File) => {
    setStreamFile(file)
    setParsedLines([])
    setSelectedRow(null)
    void runFileScan(file, 0)
  }

  const counts = useMemo<Partial<Record<LogLevel, number>>>(() => {
    if (streamFile) return streamResult?.counts ?? {}
    const c: Partial<Record<LogLevel, number>> = {}
    for (const line of parsedLines) c[line.level] = (c[line.level] ?? 0) + 1
    return c
  }, [streamFile, streamResult, parsedLines])

  const totalCount = streamFile ? (streamResult?.total ?? 0) : parsedLines.length

  const deferredQuery = useDeferredValue(query)
  const deferredExclude = useDeferredValue(exclude)
  const effectiveQuery = parsedLines.length > 5_000 ? deferredQuery : query
  const effectiveExclude = parsedLines.length > 5_000 ? deferredExclude : exclude

  const filtered = useMemo(() => {
    if (streamFile) {
      return {
        rows: (streamResult?.rows ?? []) as Array<LogLine & { isContext?: boolean }>,
        directMatchCount: streamResult?.matched ?? 0,
        regexError: undefined as string | undefined
      }
    }
    return filterLogAdvanced(parsedLines, {
      levels: selectedLevels.size > 0 ? selectedLevels : null,
      query: effectiveQuery,
      exclude: effectiveExclude,
      regex: useRegex,
      caseSensitive,
      exceptionsOnly,
      contextLines
    })
  }, [streamFile, streamResult, parsedLines, selectedLevels, effectiveQuery, effectiveExclude, useRegex, caseSensitive, exceptionsOnly, contextLines])

  const clusters = useMemo(
    () => (streamFile ? [] : aggregateLogErrors(parsedLines)),
    [streamFile, parsedLines]
  )

  const totalPages = Math.max(1, Math.ceil((streamFile ? (streamResult?.matched ?? 0) : filtered.rows.length) / PAGE_SIZE))
  const safePage = Math.min(page, totalPages - 1)
  const excerptBase = useMemo(() => {
    if (!excerptEventRow) return null
    const pool = streamFile ? (streamResult?.rows ?? []) : parsedLines
    // Slice ONLY the ±context window around targetLineNo instead of mapping & regex-scanning all 100k+ log lines
    const windowRadius = Math.max(1, excerptCtxLines) + 2
    let windowed = pool
    if (pool.length > windowRadius * 2 + 16) {
      const targetIdx = pool.findIndex((l) => l.number === excerptEventRow.number)
      if (targetIdx >= 0) {
        windowed = pool.slice(Math.max(0, targetIdx - windowRadius), Math.min(pool.length, targetIdx + windowRadius + 1))
      }
    }
    const mapped = windowed.map((l) => {
      const tsMatch = /^\s*(?:\[)?(\d{4}[-/]\d{2}[-/]\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})?)/.exec(l.text)
      return {
        lineNo: l.number,
        level: l.level,
        timestamp: tsMatch?.[1],
        raw: l.text
      }
    })
    return buildLogEventExcerpt({
      allLines: mapped,
      targetLineNo: excerptEventRow.number,
      contextCount: excerptCtxLines,
      sourceLabel: streamFile ? streamFile.name : undefined,
      coverageNote: streamFile
        ? `大文件流式切片（当前页第 ${(streamResult?.page ?? 0) + 1} 页，共加载 ${pool.length} 行）`
        : undefined
    })
  }, [excerptEventRow, excerptCtxLines, parsedLines, streamFile, streamResult])

  useEffect(() => {
    if (excerptBase) setExcerptDraft(excerptBase.markdown)
  }, [excerptBase])

  const visibleRows = useMemo(
    () => (streamFile ? filtered.rows : filtered.rows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)),
    [streamFile, filtered.rows, safePage]
  )

  const errorRowPositions = useMemo(() => {
    const idxs: number[] = []
    filtered.rows.forEach((row, i) => {
      if (row.level === 'ERROR' && !row.isContext) idxs.push(i)
    })
    return idxs
  }, [filtered.rows])

  const jumpToError = (delta: 1 | -1) => {
    if (!errorRowPositions.length) return
    if (viewTab !== 'stream') setViewTab('stream')
    const nextPos =
      errorJumpIdx < 0
        ? delta > 0
          ? 0
          : errorRowPositions.length - 1
        : (errorJumpIdx + delta + errorRowPositions.length) % errorRowPositions.length
    setErrorJumpIdx(nextPos)
    const targetRowIdx = errorRowPositions[nextPos]
    const targetPage = Math.floor(targetRowIdx / PAGE_SIZE)
    setPage(targetPage)
    const row = filtered.rows[targetRowIdx]
    if (row) setSelectedRow(row)
    requestAnimationFrame(() => {
      const el = listScrollRef.current?.querySelector(`[data-log-line="${row?.number}"]`) as HTMLElement | null
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
  }

  const toggleLevel = (lvl: LogLevel) => {
    setSelectedLevels((prev) => {
      const next = new Set(prev)
      if (next.has(lvl)) next.delete(lvl)
      else next.add(lvl)
      return next
    })
    setPage(0)
  }

  const exportText = useMemo(() => {
    if (streamFile) return streamResult?.output ?? ''
    if (viewTab === 'clusters') {
      return clusters
        .map((c) => `[${c.level} ×${c.count}] (L${c.firstLine}–L${c.lastLine}) ${c.signature}`)
        .join('\n')
    }
    return filtered.rows.map((r) => r.text).join('\n')
  }, [streamFile, streamResult, viewTab, clusters, filtered.rows])

  const selectedJsonPretty = useMemo(
    () => (selectedRow ? tryExtractJson(selectedRow.text) : null),
    [selectedRow]
  )

  const errorPct = totalCount ? Math.round(((counts.ERROR ?? 0) / totalCount) * 100) : 0
  const warnPct = totalCount ? Math.round(((counts.WARN ?? 0) / totalCount) * 100) : 0

  // Layered Escape: capture phase so row detail drawer closes BEFORE Sheet closes the whole workbench
  useEffect(() => {
    if (!selectedRow) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        isConfirmDialogOpen() ||
        hasOpenPortalMenu() ||
        isPageGuideTourOpen() ||
        isHotkeyRecordingActive()
      ) {
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setSelectedRow(null)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [selectedRow])

  useEffect(() => {
    setErrorJumpIdx(-1)
  }, [query, exclude, selectedLevels, useRegex, caseSensitive, exceptionsOnly, contextLines, streamFile])

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="日志分析"
      subtitle="多级别筛选、正则排查、异常聚类与 200MB 流式解析"
      icon={<FileText className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onPrimary={() => {
        if (streamFile) void runFileScan(streamFile, 0)
        else if (sourceOpen) parseRawText(sourceText)
      }}
      onFind={() => searchInputRef.current?.focus()}
      headerActions={
        <SegmentedControl<'stream' | 'clusters'>
          size="sm"
          value={viewTab}
          onChange={setViewTab}
          options={[
            { value: 'stream', label: '日志流' },
            { value: 'clusters', label: `异常聚合 (${clusters.length})` }
          ]}
        />
      }
      toolbar={
        <div className="w-full space-y-2">
          {/* Row 1: Source summary + search + power flags */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex-1 min-w-[200px] flex items-center gap-1.5">
              <SearchField
                ref={searchInputRef}
                controlSize="sm"
                value={query}
                onValueChange={(val) => {
                  setQuery(val)
                  setPage(0)
                }}
                placeholder={useRegex ? '正则筛选日志（如 timeout|502）…' : '搜索关键词…'}
                className="flex-1"
              />
              {!streamFile && (
                <>
                  <IconButton
                    size="sm"
                    active={useRegex}
                    label="启用正则表达式"
                    onClick={() => setUseRegex((v) => !v)}
                  >
                    <Regex className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                  <Button
                    size="sm"
                    variant={caseSensitive ? 'primary' : 'secondary'}
                    onClick={() => setCaseSensitive((v) => !v)}
                    title="区分大小写"
                    className="px-2"
                  >
                    Aa
                  </Button>
                </>
              )}
            </div>

            {!streamFile && (
              <input
                type="text"
                value={exclude}
                onChange={(e) => {
                  setExclude(e.target.value)
                  setPage(0)
                }}
                placeholder="排除关键词…"
                className="w-32 h-7 px-2.5 rounded-md border border-separator-strong bg-window text-footnote text-primary placeholder:text-tertiary focus:outline-none focus:border-accent"
              />
            )}

            {!streamFile && (
              <Select
                controlSize="sm"
                className="w-[116px]"
                ariaLabel="上下文行数"
                value={String(contextLines)}
                onChange={(e) => setContextLines(Number(e.target.value))}
              >
                <option value="0">上下文 ±0</option>
                <option value="2">上下文 ±2</option>
                <option value="5">上下文 ±5</option>
              </Select>
            )}

            <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
              <Checkbox
                checked={exceptionsOnly}
                onChange={(e) => {
                  setExceptionsOnly(e.target.checked)
                  setPage(0)
                }}
              />
              <span>仅异常与堆栈</span>
            </label>

            <IconButton size="sm" active={wrap} label="切换日志换行" onClick={() => setWrap((v) => !v)}>
              <WrapText className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>

            {streamFile && (
              <Button size="sm" variant="primary" disabled={scanning} onClick={() => void runFileScan(streamFile, 0)}>
                {scanning ? `扫描 ${progress}%` : '应用筛选'}
              </Button>
            )}
          </div>

          {/* Row 2: Multi-level FilterChips + ERROR jump + Source actions */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 flex-wrap">
              <FilterChip
                active={selectedLevels.size === 0}
                onClick={() => {
                  setSelectedLevels(new Set())
                  setPage(0)
                }}
                count={totalCount}
              >
                全部
              </FilterChip>
              {LEVELS.map((lvl) => (
                <FilterChip
                  key={lvl}
                  active={selectedLevels.has(lvl)}
                  count={counts[lvl] ?? 0}
                  onClick={() => toggleLevel(lvl)}
                >
                  {lvl}
                </FilterChip>
              ))}
              {!streamFile && errorRowPositions.length > 0 && (
                <div className="inline-flex items-center gap-0.5 ml-1 pl-1.5 border-l border-separator">
                  <span className="text-caption text-danger tabular-nums mr-0.5">
                    ERR {errorJumpIdx >= 0 ? `${errorJumpIdx + 1}/` : ''}
                    {errorRowPositions.length}
                  </span>
                  <IconButton size="xs" label="上一条 ERROR" onClick={() => jumpToError(-1)}>
                    <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                  </IconButton>
                  <IconButton size="xs" label="下一条 ERROR" onClick={() => jumpToError(1)}>
                    <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                  </IconButton>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                size="xs"
                variant="secondary"
                icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => fileInputRef.current?.click()}
              >
                打开文件
              </Button>
              <Button
                size="xs"
                variant="secondary"
                icon={<Sparkles className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => {
                  setSourceText(SAMPLE_LOGS)
                  parseRawText(SAMPLE_LOGS)
                }}
              >
                载入示例
              </Button>
              <Button
                size="xs"
                variant={sourceOpen ? 'primary' : 'secondary'}
                icon={<Pencil className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => setSourceOpen((v) => !v)}
              >
                {sourceOpen ? '收起输入' : '编辑源日志'}
              </Button>
            </div>
          </div>

          {totalCount > 0 && (errorPct > 0 || warnPct > 0) && (
            <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden flex" title={`ERROR ${errorPct}% · WARN ${warnPct}%`}>
              {errorPct > 0 && <div className="h-full bg-danger" style={{ width: `${Math.max(2, errorPct)}%` }} />}
              {warnPct > 0 && <div className="h-full bg-warning" style={{ width: `${Math.max(2, warnPct)}%` }} />}
              <div className="h-full flex-1 bg-accent/25" />
            </div>
          )}
        </div>
      }
      statusBar={
        <>
          <span>
            {streamFile
              ? `${streamFile.name} (${formatByteCount(streamFile.size)})`
              : `共 ${totalCount.toLocaleString()} 行`}
          </span>
          <span className="opacity-40">·</span>
          <span>匹配 {filtered.directMatchCount.toLocaleString()} 行</span>
          {totalPages > 1 && (
            <>
              <span className="opacity-40">·</span>
              <div className="inline-flex items-center gap-1">
                <Button
                  size="xs"
                  variant="plain"
                  disabled={safePage === 0 || scanning}
                  onClick={() => {
                    const next = Math.max(0, safePage - 1)
                    setPage(next)
                    if (streamFile) void runFileScan(streamFile, next)
                  }}
                >
                  上一页
                </Button>
                <span>
                  {safePage + 1}/{totalPages}
                </span>
                <Button
                  size="xs"
                  variant="plain"
                  disabled={safePage >= totalPages - 1 || scanning}
                  onClick={() => {
                    const next = Math.min(totalPages - 1, safePage + 1)
                    setPage(next)
                    if (streamFile) void runFileScan(streamFile, next)
                  }}
                >
                  下一页
                </Button>
              </div>
            </>
          )}
        </>
      }
      actions={
        <>
          <Button
            size="sm"
            variant="secondary"
            disabled={!exportText.trim()}
            icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() =>
              void sendWorkbenchTextToAi({
                sourcePluginId: tool.pluginId,
                sourceLabel: '日志分析筛选结果',
                taskPreset: 'log-diagnose',
                instruction:
                  '请诊断下方日志中的异常根因与关键报错链路，列出可能原因并给出具体排查步骤和修复建议。',
                itemLabel: `筛选日志（${filtered.rows.length} 行）`,
                text: exportText,
                onToast: tool.onToast
              })
            }
          >
            AI 诊断
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!exportText}
            icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() =>
              downloadLocalFile(new Blob([exportText], { type: 'text/plain;charset=utf-8' }), 'filtered.log')
            }
          >
            下载 .log
          </Button>
          <TextResultActions compact text={exportText} title="日志筛选结果" language="text" tool={tool} />
        </>
      }
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".log,.txt,.jsonl,.out"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) handleOpenFile(f)
        }}
      />

      <WorkbenchErrorBanner
        error={error || (filtered.regexError ? `正则语法错误：${filtered.regexError}` : '')}
        onDismiss={() => setError('')}
      />

      {/* Collapsible paste input panel */}
      {sourceOpen && (
        <div
          className="shrink-0 border-b border-separator bg-window flex flex-col"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            const f = e.dataTransfer.files?.[0]
            if (f) handleOpenFile(f)
          }}
        >
          <textarea
            className="h-36 w-full resize-none bg-[var(--mv-code-card-bg)] px-3.5 py-2.5 text-footnote font-mono leading-relaxed text-primary focus:outline-none select-text mv-thin-scroll"
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            placeholder="粘贴日志或拖入 .log 文件…"
            spellCheck={false}
          />
          <div className="px-3 py-1.5 border-t border-separator/60 bg-list/40 flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 truncate text-caption text-tertiary">支持 Ctrl/⌘+Enter 一键解析并全屏展示日志流</span>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <PasteClipboardButton
                label="粘贴并解析"
                title="从剪贴板粘贴日志文本并立即解析"
                variant="secondary"
                onPaste={(text) => {
                  setSourceText(text)
                  parseRawText(text)
                }}
                onToast={tool.onToast}
              />
              <Button
                size="xs"
                variant="secondary"
                onClick={() => {
                  setSourceText('')
                  setParsedLines([])
                  setStreamFile(null)
                  setStreamResult(null)
                }}
              >
                清空
              </Button>
              <Button size="xs" variant="primary" disabled={!sourceText.trim()} onClick={() => parseRawText(sourceText)}>
                解析日志
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Main full-height viewer */}
        <div
          className="relative flex-1 min-h-0 flex overflow-hidden"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) e.preventDefault()
          }}
          onDrop={(e) => {
            const f = e.dataTransfer.files?.[0]
            if (f) {
              e.preventDefault()
              handleOpenFile(f)
            }
          }}
        >
        {viewTab === 'clusters' ? (
          <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3 space-y-2 bg-window">
            {clusters.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-caption text-tertiary gap-2">
                <Layers className="w-6 h-6 opacity-45" strokeWidth={1.75} />
                <p>{streamFile ? '流式大文件暂仅支持日志流视图' : '暂无 ERROR / WARN 异常聚类'}</p>
              </div>
            ) : (
              clusters.map((cluster, idx) => (
                <div
                  key={idx}
                  data-composite-row
                  onClick={() => {
                    const escaped = cluster.signature
                      .slice(0, 64)
                      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                      .replace(/<uuid>/g, '[0-9a-fA-F-]+')
                      .replace(/<num>/g, '\\d+')
                      .replace(/<hex>/g, '[0-9a-fA-F]+')
                      .replace(/<ip>/g, '\\d+\\.\\d+\\.\\d+\\.\\d+')
                      .trim()
                    setQuery(escaped)
                    setUseRegex(true)
                    setViewTab('stream')
                    setPage(0)
                  }}
                  className="rounded-lg border border-separator bg-elevated/60 hover:border-accent/40 p-3 cursor-pointer transition-colors duration-[var(--mv-dur-fast)] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`px-1.5 py-0.5 rounded-md text-caption font-semibold shrink-0 ${levelChipClass(cluster.level)}`}>
                        {cluster.level}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-full bg-danger-soft text-danger text-caption font-semibold tabular-nums shrink-0">
                        ×{cluster.count}
                      </span>
                      <span className="text-footnote font-mono text-primary truncate">{cluster.signature}</span>
                    </div>
                    <span className="text-caption text-tertiary shrink-0 tabular-nums">
                      L{cluster.firstLine}
                      {cluster.lastLine !== cluster.firstLine ? `–L${cluster.lastLine}` : ''}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          <div ref={listScrollRef} className="flex-1 min-h-0 overflow-auto mv-thin-scroll bg-[var(--mv-code-card-bg)] select-text">
            {visibleRows.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-caption text-tertiary gap-3 p-6">
                <AlertTriangle className="w-6 h-6 opacity-40" strokeWidth={1.75} />
                <p>{totalCount === 0 ? '请粘贴日志、载入示例或直接拖入 .log 文件（最高 200 MiB）' : '当前筛选条件没有匹配的日志行'}</p>
                {totalCount === 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button
                      size="xs"
                      variant="primary"
                      onClick={() => {
                        setSourceText(SAMPLE_LOGS)
                        parseRawText(SAMPLE_LOGS)
                      }}
                    >
                      载入示例日志
                    </Button>
                    <Button size="xs" variant="secondary" onClick={() => setSourceOpen(true)}>
                      粘贴日志文本
                    </Button>
                    <Button size="xs" variant="secondary" onClick={() => fileInputRef.current?.click()}>
                      打开 .log 文件
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-1 font-mono text-footnote leading-[21px]">
                {visibleRows.map((row) => {
                  const active = selectedRow?.number === row.number
                  const tint =
                    row.level === 'ERROR'
                      ? 'bg-danger-soft/40'
                      : row.level === 'WARN'
                        ? 'bg-warning-soft/40'
                        : ''
                  return (
                    <div
                      key={row.number}
                      data-log-line={row.number}
                      onClick={() => setSelectedRow(active ? null : row)}
                      className={`flex items-start gap-2 px-3 py-0.5 cursor-pointer border-l-2 transition-colors duration-[var(--mv-dur-fast)] ${
                        wrap ? '' : 'min-w-max'
                      } ${
                        active
                          ? 'border-accent bg-accent-soft/50'
                          : row.level === 'ERROR'
                            ? `border-danger/60 ${tint} hover:bg-danger-soft/60`
                            : row.level === 'WARN'
                              ? `border-warning/60 ${tint} hover:bg-warning-soft/50`
                              : 'border-transparent hover:bg-subtle-hover/50'
                      } ${row.isContext ? 'opacity-60' : ''}`}
                    >
                      <span className="w-11 shrink-0 text-right text-caption text-tertiary select-none tabular-nums">
                        {row.number}
                      </span>
                      <span
                        className={`w-12 shrink-0 text-center rounded-sm text-caption font-semibold select-none ${levelChipClass(row.level)}`}
                      >
                        {row.level}
                      </span>
                      <span
                        className={`flex-1 min-w-0 text-primary ${
                          wrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
                        }`}
                      >
                        {renderHighlightedLine(row.text, query, useRegex, caseSensitive)}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* Click-to-inspect Row Detail Side Panel (pretty-prints JSONL or full line) */}
        {selectedRow && viewTab === 'stream' && (
          <aside className="mv-log-detail-aside w-80 shrink-0 border-l border-separator bg-window flex flex-col overflow-hidden">
            <div className="h-9 shrink-0 px-3 border-b border-separator/70 bg-list/40 flex items-center justify-between gap-2 overflow-hidden">
              <div className="flex items-center gap-1.5 min-w-0 text-caption font-semibold text-secondary">
                <span className="truncate">第 {selectedRow.number} 行详情</span>
                <span className={`shrink-0 whitespace-nowrap px-1.5 py-0.5 rounded-sm text-caption ${levelChipClass(selectedRow.level)}`}>
                  {selectedRow.level}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  size="xs"
                  variant={excerptEventRow?.number === selectedRow.number ? 'primary' : 'secondary'}
                  icon={<BookmarkPlus className="w-3 h-3" strokeWidth={1.75} />}
                  onClick={() =>
                    setExcerptEventRow((prev) => (prev?.number === selectedRow.number ? null : selectedRow))
                  }
                >
                  摘录此事件
                </Button>
                <IconButton
                  size="xs"
                  label="复制该行"
                  onClick={() =>
                    void copyTextToClipboard(selectedJsonPretty ?? selectedRow.text).then((ok) =>
                      tool.onToast(ok ? '已复制该行内容' : '复制失败', ok ? 'success' : 'error')
                    )
                  }
                >
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <IconButton
                  size="xs"
                  label="关闭详情"
                  onClick={() => {
                    setSelectedRow(null)
                    setExcerptEventRow(null)
                  }}
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              </div>
            </div>
            {excerptEventRow && excerptBase && (
              <div className="shrink-0 border-b border-accent/30 bg-accent-soft/40 p-2.5 space-y-2 text-caption">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="font-semibold text-primary">
                    事件摘录 L{excerptBase.fromLine}–L{excerptBase.toLine}
                  </span>
                  <Select
                    controlSize="sm"
                    className="w-24"
                    ariaLabel="摘录上下文行数"
                    value={String(excerptCtxLines)}
                    onChange={(e) => setExcerptCtxLines(Number(e.target.value))}
                  >
                    <option value="0">仅该行</option>
                    <option value="2">前后 2 行</option>
                    <option value="5">前后 5 行</option>
                    <option value="10">前后 10 行</option>
                  </Select>
                </div>
                <div className="text-tertiary">
                  时间：{excerptBase.timestamp}
                  {streamFile ? ' · 来源为已加载大文件片段' : ''}
                </div>
                <textarea
                  rows={5}
                  value={excerptDraft}
                  onChange={(e) => setExcerptDraft(e.target.value)}
                  className="w-full p-2 rounded-md border border-separator bg-window font-mono text-caption text-primary resize-none focus:outline-none focus:border-accent"
                />
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() =>
                      void copyTextToClipboard(excerptDraft).then((ok) =>
                        tool.onToast(ok ? '已复制事件摘录' : '复制失败', ok ? 'success' : 'error')
                      )
                    }
                  >
                    复制
                  </Button>
                  <Button
                    size="xs"
                    variant="primary"
                    disabled={!tool.hasActiveNote || !excerptDraft.trim()}
                    icon={<FileInput className="w-3 h-3" strokeWidth={1.75} />}
                    onClick={() => void tool.onInsertToNote(excerptDraft)}
                  >
                    {tool.activeNoteTitle ? `插入《${tool.activeNoteTitle}》` : '插入笔记'}
                  </Button>
                </div>
              </div>
            )}
            {selectedJsonPretty ? (
              <CodeBlockViewer code={selectedJsonPretty} language="json" wrap />
            ) : (
              <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll p-3 font-mono text-footnote text-primary whitespace-pre-wrap break-all select-text">
                {selectedRow.text}
              </div>
            )}
          </aside>
        )}
      </div>
    </WorkbenchLayout>
  )
}

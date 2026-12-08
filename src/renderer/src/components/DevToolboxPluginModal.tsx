import { Checkbox } from '../ui'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { diffLines } from 'diff'
import {
  ArrowLeftRight,
  Check,
  Clock,
  Copy,
  FileDiff,
  FileText,
  Regex,
  Replace
} from 'lucide-react'
import type { InstalledPluginRecord } from '@shared/types'
import { Button, SegmentedControl, PluginSheet } from '../ui'
import { unicodeDecodeJson, unicodeEncodeJson } from '../utils/jsonTool'
import { base64ToUtf8, utf8ToBase64 } from '../utils/pluginRuntime'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'

type ToolboxTab = 'timestamp' | 'codec' | 'regex' | 'diff'
type CodecKind = 'url' | 'base64' | 'unicode' | 'html'

interface DevToolboxPluginModalProps {
  open: boolean
  initialText?: string | null
  plugins?: InstalledPluginRecord[]
  hasActiveNote?: boolean
  canReplaceSelection?: boolean
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onInsertToNote?: (markdownBlock: string) => void
  onReplaceSelection?: (text: string) => void
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function formatLocalDateTime(date: Date, withMs = false): string {
  const base = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(
    date.getHours()
  )}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
  return withMs ? `${base}.${String(date.getMilliseconds()).padStart(3, '0')}` : base
}

function parseTimestampToken(raw: string): Date | null {
  const s = raw.trim()
  if (!s) return null
  if (/^-?\d{10}$/.test(s)) {
    const d = new Date(Number(s) * 1000)
    return Number.isNaN(d.getTime()) ? null : d
  }
  if (/^-?\d{13}$/.test(s)) {
    const d = new Date(Number(s))
    return Number.isNaN(d.getTime()) ? null : d
  }
  // Support "YYYY-MM-DD HH:mm:ss" cleanly across engines
  const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(s) ? s.replace(/\s+/, 'T') : s
  const d = new Date(normalized)
  return Number.isNaN(d.getTime()) ? null : d
}

function escapeHtmlEntities(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function unescapeHtmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

const REGEX_PRESETS: Array<{ label: string; pattern: string; flags: string }> = [
  { label: '单据编号', pattern: '\\b[A-Za-z]{1,6}[-_]?\\d{4,}\\b', flags: 'g' },
  { label: 'IPv4 地址', pattern: '\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b', flags: 'g' },
  { label: '日期时间', pattern: '\\d{4}-\\d{2}-\\d{2}(?:[ T]\\d{2}:\\d{2}:\\d{2})?', flags: 'g' },
  { label: 'URL 链接', pattern: 'https?://[^\\s"\'<>]+', flags: 'gi' },
  { label: '邮箱', pattern: '[\\w.+-]+@[\\w-]+\\.[\\w.-]+', flags: 'gi' },
  { label: '手机号', pattern: '(?<!\\d)1[3-9]\\d{9}(?!\\d)', flags: 'g' },
  { label: '中文字符', pattern: '[\\u4e00-\\u9fa5]+', flags: 'g' }
]

const DIFF_PAGE_LINES = 500

/** Isolated 1 Hz live clock strip so ticking never re-renders the rest of DevToolboxPluginModal. */
const LiveClockStrip = React.memo(function LiveClockStrip({
  active,
  copiedId,
  onCopy
}: {
  active: boolean
  copiedId: string | null
  onCopy: (text: string, label: string, key: string) => void
}) {
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    if (!active) return
    let timer: number | null = null
    const sync = () => {
      if (timer !== null) {
        window.clearInterval(timer)
        timer = null
      }
      if (document.hidden) return
      setNowMs(Date.now())
      timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      if (timer !== null) window.clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [active])

  const nowSec = String(Math.floor(nowMs / 1000))
  const nowMsStr = String(nowMs)
  const nowReadable = formatLocalDateTime(new Date(nowMs))

  return (
    <div className="flex items-center gap-2.5 flex-wrap text-caption">
      <span className="font-semibold text-secondary">当前时间:</span>
      <Button
        variant="secondary"
        size="sm"
        type="button"
        onClick={() => onCopy(nowSec, '秒级时间戳', 'now-sec')}
        className="font-mono"
        title="点击复制 10 位秒级时间戳"
      >
        {nowSec} <span className="text-tertiary text-caption">秒</span>
        {copiedId === 'now-sec' && <span className="ml-1 text-success">✓</span>}
      </Button>
      <Button
        variant="secondary"
        size="sm"
        type="button"
        onClick={() => onCopy(nowMsStr, '毫秒时间戳', 'now-ms')}
        className="font-mono"
        title="点击复制 13 位毫秒时间戳"
      >
        {nowMsStr} <span className="text-tertiary text-caption">毫秒</span>
        {copiedId === 'now-ms' && <span className="ml-1 text-success">✓</span>}
      </Button>
      <Button
        variant="secondary"
        size="sm"
        type="button"
        onClick={() => onCopy(nowReadable, '格式化日期', 'now-date')}
        className="font-mono"
        title="点击复制当前日期时间"
      >
        {nowReadable}
        {copiedId === 'now-date' && <span className="ml-1 text-success">✓</span>}
      </Button>
    </div>
  )
})

export const DevToolboxPluginModal: React.FC<DevToolboxPluginModalProps> = ({
  open,
  initialText,
  plugins,
  hasActiveNote = false,
  canReplaceSelection = false,
  onClose,
  onSwitchPlugin,
  onOpenPluginCenter,
  onInsertToNote,
  onReplaceSelection,
  onToast
}) => {
  const [tab, setTab] = useState<ToolboxTab>('timestamp')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [diffRenderLimit, setDiffRenderLimit] = useState(DIFF_PAGE_LINES)
  const copyTimerRef = useRef<number | null>(null)

  // 1. Timestamp state
  const [tsInput, setTsInput] = useState(() => `${Math.floor(Date.now() / 1000)}\n${formatLocalDateTime(new Date())}`)
  const [tsOutputOnlyValue, setTsOutputOnlyValue] = useState(false)

  // 2. Codec state
  const [codecKind, setCodecKind] = useState<CodecKind>('url')
  const [codecInput, setCodecInput] = useState('')
  const [codecOutput, setCodecOutput] = useState('')
  const [codecError, setCodecError] = useState<string | null>(null)

  // 3. Regex state
  const [regexPattern, setRegexPattern] = useState('\\b[A-Za-z]{1,6}[-_]?\\d{4,}\\b')
  const [regexFlags, setRegexFlags] = useState('g')
  const [regexDedupe, setRegexDedupe] = useState(true)
  const [regexSample, setRegexSample] = useState(
    '2026-12-07 02:10:05 [INFO] 同步成功 billNo=SO20261207001, ref=PO20261207009\n2026-12-07 02:10:08 [WARN] 重复单号 SO20261207001 已忽略'
  )

  // 4. Diff state
  const [diffLeft, setDiffLeft] = useState('{\n  "env": "staging",\n  "timeout": 3000,\n  "retry": 2\n}')
  const [diffRight, setDiffRight] = useState('{\n  "env": "production",\n  "timeout": 5000,\n  "retry": 2,\n  "strict": true\n}')

  // Smartly route incoming selected text to the best-matching sub-tool tab
  useEffect(() => {
    if (!open || !initialText) return
    const trimmed = initialText.trim()
    if (!trimmed) return
    const firstLine = trimmed.split('\n')[0].trim()
    if (
      /^-?\d{10}(?:\d{3})?$/.test(firstLine) ||
      /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/.test(firstLine)
    ) {
      setTab('timestamp')
      setTsInput(trimmed)
      return
    }
    if (/%[0-9A-Fa-f]{2}/.test(trimmed)) {
      setTab('codec')
      setCodecKind('url')
      setCodecInput(trimmed)
      setCodecError(null)
      try {
        setCodecOutput(decodeURIComponent(trimmed))
      } catch {
        setCodecOutput('')
      }
      return
    }
    if (/\\u[0-9A-Fa-f]{4}/.test(trimmed)) {
      setTab('codec')
      setCodecKind('unicode')
      setCodecInput(trimmed)
      setCodecError(null)
      setCodecOutput(unicodeDecodeJson(trimmed))
      return
    }
    setTab('codec')
    setCodecInput(trimmed)
    setCodecOutput('')
    setCodecError(null)
    setRegexSample(trimmed)
  }, [open, initialText])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  const copyText = useCallback(
    async (text: string, label: string, key: string) => {
      if (!text) return
      try {
        await navigator.clipboard.writeText(text)
        setCopiedId(key)
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null
          setCopiedId((prev) => (prev === key ? null : prev))
        }, 1300)
        onToast?.(`已复制${label}`, 'success')
      } catch {
        onToast?.('复制失败', 'error')
      }
    },
    [onToast]
  )

  // Batch timestamp conversion (computed ONLY when timestamp tab is active)
  const tsRows = useMemo(() => {
    if (tab !== 'timestamp') return []
    const lines = tsInput.replace(/\r\n/g, '\n').split('\n')
    return lines
      .map((raw) => raw.trim())
      .filter(Boolean)
      .map((token) => {
        const isNumericTs = /^-?\d{10}(?:\d{3})?$/.test(token)
        const d = parseTimestampToken(token)
        if (!d) {
          return { input: token, ok: false as const, out: '无法识别的时间格式' }
        }
        if (isNumericTs) {
          return {
            input: token,
            ok: true as const,
            out: formatLocalDateTime(d, token.length === 13),
            iso: d.toISOString()
          }
        }
        return {
          input: token,
          ok: true as const,
          out: `${Math.floor(d.getTime() / 1000)} (ms: ${d.getTime()})`,
          sec: String(Math.floor(d.getTime() / 1000))
        }
      })
  }, [tab, tsInput])

  const tsBatchText = useMemo(
    () =>
      tab !== 'timestamp'
        ? ''
        : tsRows
            .map((r) => {
              if (!r.ok) return `${r.input} => [无效]`
              const primary = 'sec' in r && tsOutputOnlyValue ? r.sec : r.out
              return tsOutputOnlyValue ? primary : `${r.input}  =>  ${r.out}`
            })
            .join('\n'),
    [tab, tsRows, tsOutputOnlyValue]
  )

  const runCodec = useCallback(
    (mode: 'encode' | 'decode') => {
      setCodecError(null)
      if (!codecInput) {
        setCodecOutput('')
        return
      }
      try {
        let out = ''
        if (codecKind === 'url') {
          out = mode === 'encode' ? encodeURIComponent(codecInput) : decodeURIComponent(codecInput)
        } else if (codecKind === 'base64') {
          out = mode === 'encode' ? utf8ToBase64(codecInput) : base64ToUtf8(codecInput)
        } else if (codecKind === 'unicode') {
          out = mode === 'encode' ? unicodeEncodeJson(codecInput) : unicodeDecodeJson(codecInput)
        } else {
          out = mode === 'encode' ? escapeHtmlEntities(codecInput) : unescapeHtmlEntities(codecInput)
        }
        setCodecOutput(out)
      } catch (err) {
        setCodecError(err instanceof Error ? err.message : String(err))
      }
    },
    [codecInput, codecKind]
  )

  const regexResult = useMemo(() => {
    if (tab !== 'regex' || !regexPattern) {
      return { ok: true as const, matches: [] as string[], totalRaw: 0, error: '' }
    }
    try {
      const safeFlags = regexFlags.includes('g') ? regexFlags : `${regexFlags}g`
      const re = new RegExp(regexPattern, safeFlags)
      const list: string[] = []
      let m: RegExpExecArray | null
      let guard = 0
      const deadline = performance.now() + 80
      while ((m = re.exec(regexSample)) !== null && guard < 5000) {
        guard++
        if ((guard & 63) === 0 && performance.now() > deadline) {
          return {
            ok: false as const,
            matches: [] as string[],
            totalRaw: 0,
            error: '正则匹配耗时过长（已中断以防卡顿，请精简表达式）'
          }
        }
        list.push(m[0])
        if (m[0].length === 0) re.lastIndex++
      }
      const finalList = regexDedupe ? Array.from(new Set(list)) : list
      return { ok: true as const, matches: finalList, totalRaw: list.length, error: '' }
    } catch (err) {
      return {
        ok: false as const,
        matches: [] as string[],
        totalRaw: 0,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }, [tab, regexPattern, regexFlags, regexSample, regexDedupe])

  const diffParts = useMemo(
    () => (tab === 'diff' ? diffLines(diffLeft, diffRight) : []),
    [tab, diffLeft, diffRight]
  )
  useEffect(() => {
    setDiffRenderLimit(DIFF_PAGE_LINES)
  }, [diffLeft, diffRight, tab])

  const diffStats = useMemo(() => {
    let added = 0
    let removed = 0
    for (const part of diffParts) {
      const count = part.count ?? 0
      if (part.added) added += count
      else if (part.removed) removed += count
    }
    return { added, removed }
  }, [diffParts])

  const diffFlatRows = useMemo(() => {
    if (tab !== 'diff') return [] as Array<{ kind: 'add' | 'del' | 'ctx'; text: string }>
    const rows: Array<{ kind: 'add' | 'del' | 'ctx'; text: string }> = []
    for (const part of diffParts) {
      const kind: 'add' | 'del' | 'ctx' = part.added ? 'add' : part.removed ? 'del' : 'ctx'
      const lines = part.value.replace(/\n$/, '').split('\n')
      for (const l of lines) rows.push({ kind, text: l })
    }
    return rows
  }, [tab, diffParts])

  const unifiedDiffText = useMemo(
    () =>
      tab !== 'diff'
        ? ''
        : diffFlatRows
            .map((r) => `${r.kind === 'add' ? '+ ' : r.kind === 'del' ? '- ' : '  '}${r.text}`)
            .join('\n'),
    [tab, diffFlatRows]
  )

  const headerExtra = (
    <div className="flex items-center gap-2">
      <PluginQuickSwitcher
        plugins={plugins}
        activeId="builtin.dev-toolbox"
        onSwitchPlugin={onSwitchPlugin}
        onOpenPluginCenter={onOpenPluginCenter}
      />
      <SegmentedControl<ToolboxTab>
        value={tab}
        onChange={setTab}
        options={[
          { value: 'timestamp', label: '时间戳' },
          { value: 'codec', label: '编解码' },
          { value: 'regex', label: '正则提取' },
          { value: 'diff', label: '文本 Diff' }
        ]}
      />
    </div>
  )

  return (
    <PluginSheet
      pluginId="builtin.dev-toolbox"
      onPrimary={() => {
        const activeOutput =
          tab === 'timestamp'
            ? tsBatchText
            : tab === 'codec'
              ? codecOutput
              : tab === 'regex'
                ? regexResult.matches.join('\n')
                : unifiedDiffText
        if (canReplaceSelection && onReplaceSelection && activeOutput) {
          onReplaceSelection(activeOutput)
          onClose()
          return
        }
        if (tab === 'codec') runCodec('encode')
        else if (tab === 'timestamp') void copyText(tsBatchText, '全部转换结果', 'ts-all')
        else if (tab === 'regex') void copyText(regexResult.matches.join('\n'), '正则提取结果', 'regex-copy')
        else void copyText(unifiedDiffText, 'Diff 差异文本', 'diff-copy')
      }}
      open={open}
      title="开发工具箱"
      subtitle="时间戳批量转换 · URL/Base64/Unicode 编解码 · 正则测试提取 · 文本 Diff"
      icon={<Clock className="w-4 h-4 text-accent" strokeWidth={2} />}
      closeOnBackdrop={false}
      preventEscInEditable
      maximizable
      headerExtra={headerExtra}
      onClose={onClose}
    >
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden select-none">
        {/* TAB 1: Timestamp */}
        {tab === 'timestamp' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Live Current Clock Strip (isolated component so 1 Hz tick never re-renders rest of modal) */}
            <div className="shrink-0 px-5 py-3 border-b border-separator/70 bg-list/40 dark:bg-sidebar/30 flex items-center justify-between gap-3 flex-wrap">
              <LiveClockStrip
                active={open && tab === 'timestamp'}
                copiedId={copiedId}
                onCopy={(text, label, key) => void copyText(text, label, key)}
              />

              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer">
                  <Checkbox

                    checked={tsOutputOnlyValue}
                    onChange={(e) => setTsOutputOnlyValue(e.target.checked)}
                  />
                  <span>仅输出转换值（方便贴回 Excel）</span>
                </label>
                {canReplaceSelection && onReplaceSelection && (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!tsBatchText}
                    icon={<Replace className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => {
                      onReplaceSelection(tsBatchText)
                      onClose()
                    }}
                  >
                    替换选中
                  </Button>
                )}
                <Button
                  variant={canReplaceSelection && onReplaceSelection ? 'secondary' : 'primary'}
                  size="sm"
                  disabled={!tsBatchText}
                  icon={copiedId === 'ts-all' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  onClick={() => void copyText(tsBatchText, '全部转换结果', 'ts-all')}
                >
                  复制结果
                </Button>
              </div>
            </div>

            <div className="flex-1 min-h-0 flex overflow-hidden">
              <div className="w-[45%] h-full border-r border-separator/70 flex flex-col">
                <div className="h-8 px-4 border-b border-separator/50 flex items-center justify-between text-caption text-secondary">
                  <span className="font-semibold">批量输入（每行一条时间戳或日期）</span>
                  <Button variant="link" size="sm"
                    type="button"
                    onClick={() => {
                      const d = new Date()
                      setTsInput(`${Math.floor(d.getTime() / 1000)}\n${d.getTime()}\n${formatLocalDateTime(d)}`)
                    }}
                  >
                    填入当前
                  </Button>
                </div>
                <textarea
                  value={tsInput}
                  onChange={(e) => setTsInput(e.target.value)}
                  spellCheck={false}
                  placeholder={'支持混合批量粘贴：\n1733500000\n1733500000123\n2026-12-07 02:20:00'}
                  className="flex-1 w-full p-3.5 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[22px] text-primary resize-none focus:outline-none select-text"
                />
              </div>

              <div className="flex-1 h-full flex flex-col">
                <div className="h-8 px-4 border-b border-separator/50 flex items-center justify-between text-caption text-secondary">
                  <span className="font-semibold">实时转换结果（共 {tsRows.length} 条）</span>
                </div>
                <textarea
                  readOnly
                  value={tsBatchText}
                  spellCheck={false}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 w-full p-3.5 bg-window font-mono text-body leading-[22px] text-primary resize-none focus:outline-none select-text"
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Codec */}
        {tab === 'codec' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="shrink-0 px-5 py-2.5 border-b border-separator/70 bg-list/40 dark:bg-sidebar/30 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5">
                {(
                  [
                    { id: 'url', label: 'URL 编解码' },
                    { id: 'base64', label: 'Base64 (UTF-8)' },
                    { id: 'unicode', label: 'Unicode (\\uXXXX)' },
                    { id: 'html', label: 'HTML 实体' }
                  ] as Array<{ id: CodecKind; label: string }>
                ).map((item) => (
                  <Button variant="plain" size="sm"
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setCodecKind(item.id)
                      setCodecError(null)
                    }}
                    className={`h-7 px-3 rounded-md text-caption font-medium transition-colors ${
                      codecKind === item.id
                        ? 'bg-ink text-on-ink shadow-card'
                        : 'bg-window dark:bg-elevated border border-separator/75 text-secondary hover:text-primary'
                    }`}
                  >
                    {item.label}
                  </Button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <Button variant="primary" size="sm" onClick={() => runCodec('encode')}>
                  编码 (Encode)
                </Button>
                <Button variant="secondary" size="sm" onClick={() => runCodec('decode')}>
                  解码 (Decode)
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!codecOutput}
                  icon={<ArrowLeftRight className="w-3.5 h-3.5" />}
                  onClick={() => {
                    setCodecInput(codecOutput)
                    setCodecOutput('')
                  }}
                >
                  互换
                </Button>
                {canReplaceSelection && onReplaceSelection && (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!codecOutput}
                    icon={<Replace className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => {
                      onReplaceSelection(codecOutput)
                      onClose()
                    }}
                  >
                    替换选中
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!codecOutput}
                  icon={<Copy className="w-3.5 h-3.5" />}
                  onClick={() => void copyText(codecOutput, '编解码结果', 'codec-out')}
                >
                  复制结果
                </Button>
              </div>
            </div>

            <div className="flex-1 min-h-0 flex overflow-hidden">
              <div className="w-1/2 h-full border-r border-separator/70 flex flex-col">
                <div className="h-8 px-4 border-b border-separator/50 flex items-center text-caption font-semibold text-secondary">
                  原始输入
                </div>
                <textarea
                  value={codecInput}
                  onChange={(e) => setCodecInput(e.target.value)}
                  spellCheck={false}
                  placeholder="输入待编码或待解码的文本…"
                  className="flex-1 w-full p-3.5 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[22px] text-primary resize-none focus:outline-none select-text"
                />
              </div>
              <div className="w-1/2 h-full flex flex-col">
                <div className="h-8 px-4 border-b border-separator/50 flex items-center justify-between text-caption text-secondary">
                  <span className="font-semibold">转换输出</span>
                  {codecError && <span className="text-danger">{codecError}</span>}
                </div>
                <textarea
                  readOnly
                  value={codecOutput}
                  spellCheck={false}
                  onFocus={(e) => e.currentTarget.select()}
                  placeholder="点击上方「编码」或「解码」查看结果…"
                  className="flex-1 w-full p-3.5 bg-window font-mono text-body leading-[22px] text-primary resize-none focus:outline-none select-text"
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: Regex Tester & Extractor */}
        {tab === 'regex' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="shrink-0 px-5 py-2.5 border-b border-separator/70 bg-list/40 dark:bg-sidebar/30 space-y-2">
              <div className="flex items-center gap-2">
                <div className="flex-1 flex items-center h-8 rounded-lg bg-window dark:bg-elevated border border-separator-strong/80 focus-within:border-accent px-2.5 gap-1.5">
                  <Regex className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={2} />
                  <span className="font-mono text-tertiary">/</span>
                  <input
                    type="text"
                    value={regexPattern}
                    onChange={(e) => setRegexPattern(e.target.value)}
                    placeholder="输入正则表达式…"
                    className="flex-1 min-w-0 bg-transparent font-mono text-body text-primary focus:outline-none select-text"
                  />
                  <span className="font-mono text-tertiary">/</span>
                  <input
                    type="text"
                    value={regexFlags}
                    onChange={(e) => setRegexFlags(e.target.value)}
                    className="w-12 bg-transparent font-mono text-body text-accent focus:outline-none select-text"
                    title="正则标志，如 g / gi / gm"
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer shrink-0">
                  <Checkbox

                    checked={regexDedupe}
                    onChange={(e) => setRegexDedupe(e.target.checked)}
                  />
                  <span>提取去重</span>
                </label>
                {canReplaceSelection && onReplaceSelection && (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!regexResult.ok || regexResult.matches.length === 0}
                    icon={<Replace className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => {
                      onReplaceSelection(regexResult.matches.join('\n'))
                      onClose()
                    }}
                  >
                    替换选中
                  </Button>
                )}
                <Button
                  variant={canReplaceSelection && onReplaceSelection ? 'secondary' : 'primary'}
                  size="sm"
                  disabled={!regexResult.ok || regexResult.matches.length === 0}
                  icon={<Copy className="w-3.5 h-3.5" />}
                  onClick={() =>
                    void copyText(regexResult.matches.join('\n'), '提取结果', 'regex-copy')
                  }
                >
                  复制提取 ({regexResult.matches.length})
                </Button>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap text-caption">
                <span className="text-tertiary">常用预设:</span>
                {REGEX_PRESETS.map((p) => (
                  <Button variant="secondary" size="sm"
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setRegexPattern(p.pattern)
                      setRegexFlags(p.flags)
                    }}
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="flex-1 min-h-0 flex overflow-hidden">
              <div className="w-[56%] h-full border-r border-separator/70 flex flex-col">
                <div className="h-8 px-4 border-b border-separator/50 flex items-center justify-between text-caption text-secondary">
                  <span className="font-semibold">待匹配源文本</span>
                  {!regexResult.ok && <span className="text-danger">{regexResult.error}</span>}
                </div>
                <textarea
                  value={regexSample}
                  onChange={(e) => setRegexSample(e.target.value)}
                  spellCheck={false}
                  className="flex-1 w-full p-3.5 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[22px] text-primary resize-none focus:outline-none select-text"
                />
              </div>

              <div className="flex-1 h-full flex flex-col">
                <div className="h-8 px-4 border-b border-separator/50 flex items-center justify-between text-caption text-secondary">
                  <span className="font-semibold">
                    批量提取结果（每行一条，共 {regexResult.matches.length} 条）
                  </span>
                </div>
                <textarea
                  readOnly
                  value={regexResult.matches.join('\n')}
                  spellCheck={false}
                  onFocus={(e) => e.currentTarget.select()}
                  placeholder="没有匹配项…"
                  className="flex-1 w-full p-3.5 bg-window font-mono text-body leading-[22px] text-primary resize-none focus:outline-none select-text"
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: Text Diff */}
        {tab === 'diff' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="shrink-0 px-5 py-2 border-b border-separator/70 bg-list/40 dark:bg-sidebar/30 flex items-center justify-between gap-2 text-caption">
              <div className="flex items-center gap-2">
                <FileDiff className="w-4 h-4 text-accent" strokeWidth={1.75} />
                <span className="px-2 py-0.5 rounded-full bg-success-soft text-success font-mono font-medium">
                  +{diffStats.added} 新增行
                </span>
                <span className="px-2 py-0.5 rounded-full bg-danger-soft text-danger font-mono font-medium">
                  -{diffStats.removed} 删除行
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Copy className="w-3.5 h-3.5" />}
                  onClick={() => void copyText(unifiedDiffText, ' Diff 差异文本', 'diff-copy')}
                >
                  复制 Diff
                </Button>
                {hasActiveNote && onInsertToNote && (
                  <Button
                    variant="primary"
                    size="sm"
                    icon={<FileText className="w-3.5 h-3.5" />}
                    onClick={() => {
                      onInsertToNote(`\n\`\`\`diff\n${unifiedDiffText}\n\`\`\`\n`)
                      onClose()
                    }}
                  >
                    插入笔记
                  </Button>
                )}
              </div>
            </div>

            <div className="h-[42%] shrink-0 flex border-b border-separator/70">
              <div className="w-1/2 h-full border-r border-separator/70 flex flex-col">
                <div className="h-7 px-3.5 border-b border-separator/50 flex items-center text-caption font-semibold text-secondary">
                  原文本 (Old)
                </div>
                <textarea
                  value={diffLeft}
                  onChange={(e) => setDiffLeft(e.target.value)}
                  spellCheck={false}
                  className="flex-1 w-full p-3 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[20px] text-primary resize-none focus:outline-none select-text"
                />
              </div>
              <div className="w-1/2 h-full flex flex-col">
                <div className="h-7 px-3.5 border-b border-separator/50 flex items-center text-caption font-semibold text-secondary">
                  新文本 (New)
                </div>
                <textarea
                  value={diffRight}
                  onChange={(e) => setDiffRight(e.target.value)}
                  spellCheck={false}
                  className="flex-1 w-full p-3 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[20px] text-primary resize-none focus:outline-none select-text"
                />
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll p-3 bg-window font-mono text-body leading-[21px] select-text">
              {diffFlatRows.slice(0, diffRenderLimit).map((row, idx) => {
                const rowCls =
                  row.kind === 'add'
                    ? 'bg-success-soft/75 text-primary'
                    : row.kind === 'del'
                      ? 'bg-danger-soft/75 text-primary'
                      : 'text-secondary'
                const marker = row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' '
                const markerCls =
                  row.kind === 'add'
                    ? 'text-success font-bold'
                    : row.kind === 'del'
                      ? 'text-danger font-bold'
                      : 'text-tertiary'
                return (
                  <div key={idx} className={`px-2.5 rounded-sm flex gap-2 ${rowCls}`}>
                    <span className={`w-3 shrink-0 select-none ${markerCls}`}>{marker}</span>
                    <span className="whitespace-pre-wrap break-all">{row.text || ' '}</span>
                  </div>
                )
              })}
              {diffFlatRows.length > diffRenderLimit && (
                <div className="pt-3 flex justify-center">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setDiffRenderLimit((n) => n + DIFF_PAGE_LINES)}
                  >
                    展开更多差异行（已显示 {diffRenderLimit} / {diffFlatRows.length} 行）
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </PluginSheet>
  )
}

import React, { useCallback, useContext, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { diffLines } from 'diff'
import {
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  FileDiff,
  FileText,
  Regex,
  Trash2
} from 'lucide-react'
import type { InstalledPluginRecord } from '@shared/types'
import type { PluginHandoffPayload } from '@shared/workbenchTypes'
import { Button, Checkbox, IconButton, PluginSheet, SegmentedControl, StandalonePluginContext } from '../ui'
import { unicodeDecodeJson, unicodeEncodeJson } from '../utils/jsonTool'
import { base64ToUtf8, utf8ToBase64 } from '../utils/pluginRuntime'
import { copyTextToClipboard } from '../utils/clipboardWrite'
import { useStoredBool } from '../utils/prefs'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'
import { SplitPane } from './workbench/SplitPane'

type ToolboxTab = 'timestamp' | 'codec' | 'regex' | 'diff'
type CodecKind = 'url' | 'base64' | 'unicode' | 'html' | 'jwt' | 'query'

function decodeJwtToken(raw: string): string {
  const parts = raw.trim().replace(/^Bearer\s+/i, '').split('.')
  if (parts.length < 2) throw new Error('JWT 需要包含至少两段以 . 分隔的 Base64URL 字符串')
  const decodePart = (seg: string) => {
    const b64 = seg.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(seg.length / 4) * 4, '=')
    return JSON.parse(base64ToUtf8(b64))
  }
  const header = decodePart(parts[0])
  const payload = decodePart(parts[1])
  const meta: Record<string, unknown> = { header, payload }
  if (typeof payload?.exp === 'number') {
    const expDate = new Date(payload.exp * 1000)
    meta.expiresAt = `${formatLocalDateTime(expDate)} (${expDate.getTime() < Date.now() ? '已过期' : '有效'})`
  }
  if (typeof payload?.iat === 'number') {
    meta.issuedAt = formatLocalDateTime(new Date(payload.iat * 1000))
  }
  return JSON.stringify(meta, null, 2)
}

function parseUrlQueryParams(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const qs = trimmed.includes('?') ? trimmed.slice(trimmed.indexOf('?') + 1).split('#')[0] : trimmed
  const params = new URLSearchParams(qs)
  const obj: Record<string, string | string[]> = Object.create(null)
  for (const [k, v] of params.entries()) {
    if (Object.hasOwn(obj, k)) {
      const prev = obj[k]
      obj[k] = Array.isArray(prev) ? [...prev, v] : [prev, v]
    } else {
      obj[k] = v
    }
  }
  return JSON.stringify(obj, null, 2)
}

interface DevToolboxPluginModalProps {
  open: boolean
  initialText?: string | null
  plugins?: InstalledPluginRecord[]
  hasActiveNote?: boolean
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginWithHandoff?: (targetId: string, payload: PluginHandoffPayload) => Promise<boolean>
  onOpenPluginCenter?: () => void
  onInsertToNote?: (markdownBlock: string) => void | Promise<boolean | void>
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

const NUMERIC_TS_SEC_RE = /^-?\d{9,10}$/
const NUMERIC_TS_MS_RE = /^-?\d{13}$/

function parseTimestampToken(raw: string): Date | null {
  const s = raw.trim()
  if (!s) return null
  if (NUMERIC_TS_SEC_RE.test(s)) {
    const d = new Date(Number(s) * 1000)
    return Number.isNaN(d.getTime()) ? null : d
  }
  if (NUMERIC_TS_MS_RE.test(s)) {
    const d = new Date(Number(s))
    return Number.isNaN(d.getTime()) ? null : d
  }
  // Reject partial/non-timestamp pure digits (e.g. "1", "1735") so mid-typing never emits bogus years
  if (/^-?\d+$/.test(s)) return null
  // Support "YYYY-MM-DD HH:mm:ss" cleanly across engines
  const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(s) ? s.replace(/\s+/, 'T') : s
  const d = new Date(normalized)
  return Number.isNaN(d.getTime()) ? null : d
}

function formatCodecError(kind: CodecKind, err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  if (kind === 'base64') return 'Base64 格式无效，请检查字符或末尾填充位 (=)'
  if (kind === 'url') return 'URL 编码无效（存在不完整或非法的 % 转义）'
  return raw || '编解码失败'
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
  onClose,
  onSwitchPlugin,
  onOpenPluginWithHandoff,
  onOpenPluginCenter,
  onInsertToNote,
  onToast
}) => {
  const standaloneCtx = useContext(StandalonePluginContext)
  const [regexHandoffBlocked, setRegexHandoffBlocked] = useState<'disabled' | 'uninstalled' | null>(null)
  const [tab, setTab] = useState<ToolboxTab>(() => {
    try {
      const saved = localStorage.getItem('mv:devtoolbox:tab') as ToolboxTab | null
      return saved && ['timestamp', 'codec', 'regex', 'diff'].includes(saved) ? saved : 'timestamp'
    } catch {
      return 'timestamp'
    }
  })
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [diffRenderLimit, setDiffRenderLimit] = useState(DIFF_PAGE_LINES)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    try {
      localStorage.setItem('mv:devtoolbox:tab', tab)
    } catch {
      // ignore
    }
  }, [tab])

  // 1. Timestamp state
  const [tsInput, setTsInput] = useState(() => `${Math.floor(Date.now() / 1000)}\n${formatLocalDateTime(new Date())}`)
  const [debouncedTsInput, setDebouncedTsInput] = useState(tsInput)
  const [tsOutputOnlyValue, setTsOutputOnlyValue] = useState(false)

  // 2. Codec state
  const [codecKind, setCodecKind] = useState<CodecKind>('url')
  const [codecDir, setCodecDir] = useState<'encode' | 'decode'>('decode')
  const [codecInput, setCodecInput] = useState('')
  const [codecOutput, setCodecOutput] = useState('')
  const [codecError, setCodecError] = useState<string | null>(null)

  // 3. Regex state
  const [regexPattern, setRegexPattern] = useState('\\b[A-Za-z]{1,6}[-_]?\\d{4,}\\b')
  const [regexFlags, setRegexFlags] = useState('g')
  const [regexDedupe, setRegexDedupe] = useState(true)
  const [regexReplaceWith, setRegexReplaceWith] = useState('')
  const [regexMode, setRegexMode] = useState<'extract' | 'replace'>('extract')
  const [regexSample, setRegexSample] = useState(
    '2026-12-07 02:10:05 [INFO] 同步成功 billNo=SO20261207001, ref=PO20261207009\n2026-12-07 02:10:08 [WARN] 重复单号 SO20261207001 已忽略'
  )
  const [debouncedRegex, setDebouncedRegex] = useState({
    pattern: '\\b[A-Za-z]{1,6}[-_]?\\d{4,}\\b',
    flags: 'g',
    sample:
      '2026-12-07 02:10:05 [INFO] 同步成功 billNo=SO20261207001, ref=PO20261207009\n2026-12-07 02:10:08 [WARN] 重复单号 SO20261207001 已忽略'
  })

  // 4. Diff state
  const [diffLeft, setDiffLeft] = useState('{\n  "env": "staging",\n  "timeout": 3000,\n  "retry": 2\n}')
  const [diffRight, setDiffRight] = useState('{\n  "env": "production",\n  "timeout": 5000,\n  "retry": 2,\n  "strict": true\n}')
  const [diffIgnoreWs, setDiffIgnoreWs] = useState(false)
  const [diffInputsOpen, setDiffInputsOpen] = useStoredBool('mv:devToolbox:diffInputsOpen', true)
  const deferredDiffLeft = useDeferredValue(diffLeft)
  const deferredDiffRight = useDeferredValue(diffRight)

  useEffect(() => {
    if (!tsInput.trim()) {
      setDebouncedTsInput('')
      return
    }
    const timer = window.setTimeout(() => setDebouncedTsInput(tsInput), 180)
    return () => window.clearTimeout(timer)
  }, [tsInput])

  useEffect(() => {
    if (!regexPattern) {
      setDebouncedRegex({ pattern: '', flags: regexFlags, sample: regexSample })
      return
    }
    const timer = window.setTimeout(() => {
      setDebouncedRegex({ pattern: regexPattern, flags: regexFlags, sample: regexSample })
    }, 220)
    return () => window.clearTimeout(timer)
  }, [regexPattern, regexFlags, regexSample])

  // Smartly route incoming selected text to the best-matching sub-tool tab
  useEffect(() => {
    if (!open || !initialText) return
    const trimmed = initialText.trim()
    if (!trimmed) return
    const firstLine = trimmed.split('\n')[0].trim()
    if (
      NUMERIC_TS_SEC_RE.test(firstLine) ||
      NUMERIC_TS_MS_RE.test(firstLine) ||
      /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/.test(firstLine)
    ) {
      setTab('timestamp')
      setTsInput(trimmed)
      setDebouncedTsInput(trimmed)
      return
    }
    if (/%[0-9A-Fa-f]{2}/.test(trimmed)) {
      setTab('codec')
      setCodecKind('url')
      setCodecDir('decode')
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
      setCodecDir('decode')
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
    async (text: string, label: string, key: string, announce = false) => {
      if (!text) return
      try {
        const ok = await copyTextToClipboard(text)
        if (!ok) {
          onToast?.('复制失败', 'error')
          return
        }
        setCopiedId(key)
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null
          setCopiedId((prev) => (prev === key ? null : prev))
        }, 1300)
        if (announce) onToast?.(`已复制${label}`, 'success')
      } catch {
        onToast?.('复制失败', 'error')
      }
    },
    [onToast]
  )

  // Batch timestamp conversion (computed ONLY when timestamp tab is active)
  const tsRows = useMemo(() => {
    if (tab !== 'timestamp') return []
    const lines = debouncedTsInput.replace(/\r\n/g, '\n').split('\n')
    return lines
      .map((raw) => raw.trim())
      .filter(Boolean)
      .map((token) => {
        const isSec = NUMERIC_TS_SEC_RE.test(token)
        const isMs = NUMERIC_TS_MS_RE.test(token)
        const d = parseTimestampToken(token)
        if (!d) {
          return { input: token, ok: false as const, out: '无法识别的时间格式' }
        }
        if (isSec || isMs) {
          return {
            input: token,
            ok: true as const,
            out: formatLocalDateTime(d, isMs),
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
  }, [tab, debouncedTsInput])

  const hasValidTsRows = useMemo(() => tsRows.some((r) => r.ok), [tsRows])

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
      setCodecDir(mode)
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
        } else if (codecKind === 'jwt') {
          out = decodeJwtToken(codecInput)
        } else if (codecKind === 'query') {
          out = parseUrlQueryParams(codecInput)
        } else {
          out = mode === 'encode' ? escapeHtmlEntities(codecInput) : unescapeHtmlEntities(codecInput)
        }
        setCodecOutput(out)
      } catch (err) {
        setCodecOutput('')
        setCodecError(
          codecKind === 'jwt' || codecKind === 'query'
            ? err instanceof Error
              ? err.message
              : '解析失败'
            : formatCodecError(codecKind, err)
        )
      }
    },
    [codecInput, codecKind]
  )

  // Live auto-transform in Codec tab
  useEffect(() => {
    if (tab !== 'codec') return
    if (!codecInput) {
      setCodecOutput('')
      setCodecError(null)
      return
    }
    const timer = window.setTimeout(() => runCodec(codecDir), 140)
    return () => window.clearTimeout(timer)
  }, [tab, codecInput, codecKind, codecDir, runCodec])

  const regexResult = useMemo(() => {
    if (tab !== 'regex' || !debouncedRegex.pattern) {
      return { ok: true as const, matches: [] as string[], totalRaw: 0, error: '' }
    }
    try {
      const safeFlags = debouncedRegex.flags.includes('g')
        ? debouncedRegex.flags
        : `${debouncedRegex.flags}g`
      const re = new RegExp(debouncedRegex.pattern, safeFlags)
      const list: string[] = []
      let m: RegExpExecArray | null
      let guard = 0
      const deadline = performance.now() + 80
      while ((m = re.exec(debouncedRegex.sample)) !== null && guard < 5000) {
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
  }, [tab, debouncedRegex, regexDedupe])

  const regexReplacedText = useMemo(() => {
    if (tab !== 'regex' || regexMode !== 'replace' || !debouncedRegex.pattern || !regexResult.ok) return ''
    try {
      const safeFlags = debouncedRegex.flags.includes('g')
        ? debouncedRegex.flags
        : `${debouncedRegex.flags}g`
      return debouncedRegex.sample.replace(new RegExp(debouncedRegex.pattern, safeFlags), regexReplaceWith)
    } catch {
      return ''
    }
  }, [tab, regexMode, debouncedRegex, regexResult.ok, regexReplaceWith])

  const diffParts = useMemo(
    () =>
      tab === 'diff' && (deferredDiffLeft || deferredDiffRight)
        ? diffLines(deferredDiffLeft, deferredDiffRight, { ignoreWhitespace: diffIgnoreWs })
        : [],
    [tab, deferredDiffLeft, deferredDiffRight, diffIgnoreWs]
  )
  useEffect(() => {
    setDiffRenderLimit(DIFF_PAGE_LINES)
  }, [deferredDiffLeft, deferredDiffRight, tab])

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

  const hasDiffContent = Boolean(diffLeft || diffRight)

  const handleInsertDiff = async () => {
    if (!unifiedDiffText || !onInsertToNote) return
    const ok = await onInsertToNote(`\n\`\`\`diff\n${unifiedDiffText}\n\`\`\`\n`)
    if (ok !== false && !standaloneCtx?.standalone) onClose()
  }

  useEffect(() => {
    if (!open) return
    const tabs: ToolboxTab[] = ['timestamp', 'codec', 'regex', 'diff']
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key >= '1' && e.key <= '4') {
        e.preventDefault()
        setTab(tabs[Number(e.key) - 1])
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  const headerExtra = (
    <div className="flex items-center gap-1.5 min-w-0">
      <PluginQuickSwitcher
        plugins={plugins}
        activeId="builtin.dev-toolbox"
        compact
        onSwitchPlugin={onSwitchPlugin}
        onOpenPluginCenter={onOpenPluginCenter}
      />
      <SegmentedControl<ToolboxTab>
        size="sm"
        label="开发工具箱功能切换"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'timestamp', label: '时间戳' },
          { value: 'codec', label: '编解码' },
          { value: 'regex', label: '正则' },
          { value: 'diff', label: 'Diff' }
        ]}
      />
    </div>
  )

  return (
    <PluginSheet
      pluginId="builtin.dev-toolbox"
      onPrimary={() => {
        if (tab === 'codec' && codecOutput) void copyText(codecOutput, '编解码结果', 'codec-out', true)
        else if (tab === 'timestamp' && hasValidTsRows) void copyText(tsBatchText, '全部转换结果', 'ts-all', true)
        else if (tab === 'regex') {
          const output = regexMode === 'replace' ? regexReplacedText : regexResult.matches.join('\n')
          if (output) void copyText(output, regexMode === 'replace' ? '替换结果' : '正则提取结果', 'regex-copy', true)
        } else if (tab === 'diff' && unifiedDiffText) void copyText(unifiedDiffText, 'Diff 差异文本', 'diff-copy', true)
      }}
      open={open}
      title="开发工具箱"
      icon={<Clock className="w-4 h-4 text-accent" strokeWidth={2} />}
      closeOnBackdrop={false}
      maximizable
      headerExtra={headerExtra}
      onClose={onClose}
    >
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden select-none">
        {/* TAB 1: Timestamp */}
        {tab === 'timestamp' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Live Current Clock Strip (isolated component so 1 Hz tick never re-renders rest of modal) */}
            <div className="mv-plugin-toolbar shrink-0 px-4 py-2 flex items-center justify-between gap-2.5 flex-wrap">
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
                  <span>仅输出转换值</span>
                </label>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!hasValidTsRows}
                  icon={copiedId === 'ts-all' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  onClick={() => void copyText(tsBatchText, '全部转换结果', 'ts-all')}
                >
                  {copiedId === 'ts-all' ? '已复制' : '复制结果'}
                </Button>
              </div>
            </div>

            <SplitPane
              storageKey="mv:split:dev:ts"
              defaultRatio={44}
              first={
                <div className="flex-1 min-w-0 h-full flex flex-col bg-window">
                  <div className="mv-plugin-pane-header h-[36px] shrink-0 px-3.5 flex items-center justify-between gap-2 text-caption text-secondary overflow-hidden">
                    <span className="font-semibold min-w-0 truncate">批量输入（每行一条）</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        variant="plain"
                        size="xs"
                        type="button"
                        onClick={() => {
                          const d = new Date()
                          const todayZero = new Date(d.getFullYear(), d.getMonth(), d.getDate())
                          const next = `${Math.floor(d.getTime() / 1000)}\n${d.getTime()}\n${formatLocalDateTime(todayZero)}\n${formatLocalDateTime(new Date(d.getTime() + 86400_000))}`
                          setTsInput(next)
                          setDebouncedTsInput(next)
                        }}
                      >
                        常用时间
                      </Button>
                      {tsInput && (
                        <IconButton
                          size="xs"
                          label="清空输入"
                          onClick={() => {
                            setTsInput('')
                            setDebouncedTsInput('')
                          }}
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </IconButton>
                      )}
                    </div>
                  </div>
                  <textarea
                    value={tsInput}
                    onChange={(e) => setTsInput(e.target.value)}
                    spellCheck={false}
                    placeholder="每行输入 10/13 位时间戳或标准日期…"
                    className="flex-1 min-h-0 w-full p-3.5 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[22px] text-primary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text"
                  />
                </div>
              }
              second={
                <div className="flex-1 min-w-0 h-full flex flex-col bg-window">
                  <div className="mv-plugin-pane-header h-[36px] shrink-0 px-3.5 flex items-center justify-between gap-2 text-caption text-secondary overflow-hidden">
                    <span className="font-semibold min-w-0 truncate">实时转换结果（共 {tsRows.length} 条 · 点击任意项复制）</span>
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3 space-y-2">
                    {tsRows.length === 0 ? (
                      <div className="py-12 text-center text-caption text-tertiary">
                        在左侧输入 10/13 位时间戳或日期，实时转换本地时间与 UTC/ISO-8601
                      </div>
                    ) : (
                      tsRows.map((row, idx) => (
                        <div
                          key={`${row.input}-${idx}`}
                          className={`rounded-lg border px-3 py-2 text-caption font-mono space-y-1 ${
                            row.ok ? 'border-separator bg-elevated/40' : 'border-danger/30 bg-danger-soft/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-tertiary truncate">{row.input}</span>
                            {row.ok && (
                              <Button
                                variant="plain"
                                size="xs"
                                onClick={() => {
                                  const cleanVal = /^\d+\s*\(ms:\s*\d+\)$/.test(row.out)
                                    ? row.out.split(' ')[0]
                                    : row.out
                                  void copyText(cleanVal, '转换值', `ts-row-${idx}`)
                                }}
                                className="px-1.5 py-0.5 rounded-md bg-subtle hover:bg-subtle-hover text-primary font-mono"
                              >
                                {copiedId === `ts-row-${idx}` ? '✓ 已复制' : row.out}
                              </Button>
                            )}
                          </div>
                          {row.ok && 'iso' in row && row.iso && (
                            <div className="flex items-center justify-between gap-2 text-tertiary">
                              <span>ISO-8601 (UTC)</span>
                              <button
                                type="button"
                                onClick={() => void copyText(row.iso!, 'ISO 时间', `ts-iso-${idx}`)}
                                className="hover:text-accent transition-colors"
                              >
                                {copiedId === `ts-iso-${idx}` ? '✓ 已复制' : row.iso}
                              </button>
                            </div>
                          )}
                          {!row.ok && <div className="text-danger">{row.out}</div>}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              }
            />
          </div>
        )}

        {/* TAB 2: Codec */}
        {tab === 'codec' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="mv-plugin-toolbar shrink-0 px-4 py-2 flex items-center justify-between gap-2 flex-wrap">
              <SegmentedControl<CodecKind>
                value={codecKind}
                onChange={(next) => {
                  setCodecKind(next)
                  setCodecError(null)
                }}
                options={[
                  { value: 'url', label: 'URL' },
                  { value: 'base64', label: 'Base64' },
                  { value: 'unicode', label: 'Unicode' },
                  { value: 'html', label: 'HTML' },
                  { value: 'jwt', label: 'JWT 解码' },
                  { value: 'query', label: 'URL 参数' }
                ]}
              />

              <div className="flex items-center gap-1.5 flex-wrap">
                {codecKind !== 'jwt' && codecKind !== 'query' && (
                  <SegmentedControl<'encode' | 'decode'>
                    value={codecDir}
                    onChange={(d) => runCodec(d)}
                    options={[
                      { value: 'encode', label: '编码' },
                      { value: 'decode', label: '解码' }
                    ]}
                  />
                )}
                {codecKind !== 'jwt' && codecKind !== 'query' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!codecOutput}
                    icon={<ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => {
                      setCodecInput(codecOutput)
                      setCodecDir((d) => (d === 'encode' ? 'decode' : 'encode'))
                      setCodecError(null)
                    }}
                  >
                    互换
                  </Button>
                )}
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!codecOutput}
                  icon={copiedId === 'codec-out' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  onClick={() => void copyText(codecOutput, '编解码结果', 'codec-out')}
                >
                  {copiedId === 'codec-out' ? '已复制' : '复制结果'}
                </Button>
              </div>
            </div>

            <SplitPane
              storageKey="mv:split:dev:codec"
              defaultRatio={50}
              first={
                <div className="flex-1 min-w-0 h-full flex flex-col bg-window">
                  <div className="mv-plugin-pane-header h-[36px] shrink-0 px-3.5 flex items-center justify-between gap-2 text-caption font-semibold text-secondary overflow-hidden">
                    <span className="min-w-0 truncate">原始输入（实时自动转换）</span>
                    {codecInput && (
                      <IconButton
                        size="xs"
                        label="清空输入"
                        onClick={() => {
                          setCodecInput('')
                          setCodecOutput('')
                          setCodecError(null)
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    )}
                  </div>
                  <textarea
                    value={codecInput}
                    onChange={(e) => {
                      setCodecInput(e.target.value)
                      setCodecError(null)
                    }}
                    spellCheck={false}
                    placeholder={
                      codecKind === 'jwt'
                        ? '粘贴 JWT Token (eyJhbGciOi...) 实时解析 Header / Payload / 过期时间…'
                        : codecKind === 'query'
                          ? '粘贴完整 URL 或 a=1&b=2 查询串解析为 JSON…'
                          : '输入待编码或待解码的文本…'
                    }
                    className="flex-1 min-h-0 w-full p-3.5 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[22px] text-primary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text"
                  />
                </div>
              }
              second={
                <div className="flex-1 min-w-0 h-full flex flex-col bg-window">
                  <div className="mv-plugin-pane-header h-[36px] shrink-0 px-3.5 flex items-center justify-between gap-2 text-caption text-secondary overflow-hidden">
                    <span className="font-semibold shrink-0 whitespace-nowrap">转换输出</span>
                    {codecError && (
                      <span title={codecError} className="text-danger min-w-0 truncate">
                        {codecError}
                      </span>
                    )}
                  </div>
                  <textarea
                    readOnly
                    value={codecOutput}
                    spellCheck={false}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label="转换结果"
                    className="flex-1 min-h-0 w-full p-3.5 bg-window font-mono text-body leading-[22px] text-primary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text"
                  />
                </div>
              }
            />
          </div>
        )}

        {/* TAB 3: Regex Tester & Extractor */}
        {tab === 'regex' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="mv-plugin-toolbar shrink-0 px-4 py-2 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex-1 min-w-[200px] flex items-center h-8 rounded-lg bg-window dark:bg-elevated border border-separator-strong/80 focus-within:border-accent px-2.5 gap-1.5">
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
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => {
                    const targetPlugin = plugins?.find((p) => p.manifest.id === 'builtin.regex-lab')
                    if (!targetPlugin) {
                      setRegexHandoffBlocked('uninstalled')
                      onToast?.('「正则实验室」尚未安装，不会自动新建空白页；可先复制当前正则或前往插件中心安装', 'info')
                      return
                    }
                    if (!targetPlugin.enabled) {
                      setRegexHandoffBlocked('disabled')
                      onToast?.('「正则实验室」当前已停用，不会自动强制启用；可先去插件中心启用或复制当前正则', 'info')
                      return
                    }
                    setRegexHandoffBlocked(null)
                    const payload: PluginHandoffPayload = {
                      id: `regex-handoff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      kind: 'regex-lab-transfer',
                      sourcePluginId: 'builtin.dev-toolbox',
                      pattern: regexPattern,
                      flags: regexFlags,
                      sampleText: regexSample,
                      createdAt: Date.now()
                    }
                    if (onOpenPluginWithHandoff) {
                      void onOpenPluginWithHandoff('builtin.regex-lab', payload).then((ok) => {
                        if (ok) {
                          onToast?.('已携带当前正则与测试文本打开正则实验室（原输入已保留）', 'success')
                        } else {
                          onToast?.('打开正则实验室失败，当前输入已保留', 'error')
                        }
                      })
                    } else if (onSwitchPlugin) {
                      onSwitchPlugin('builtin.regex-lab')
                    }
                  }}
                >
                  在正则实验室继续
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={
                    !regexResult.ok ||
                    (regexMode === 'replace' ? !regexSample : regexResult.matches.length === 0)
                  }
                  icon={copiedId === 'regex-copy' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  onClick={() =>
                    void copyText(
                      regexMode === 'replace' ? regexReplacedText : regexResult.matches.join('\n'),
                      regexMode === 'replace' ? '替换结果' : '提取结果',
                      'regex-copy'
                    )
                  }
                >
                  {copiedId === 'regex-copy'
                    ? '已复制'
                    : regexMode === 'replace'
                      ? '复制替换结果'
                      : `复制提取 (${regexResult.matches.length})`}
                </Button>
              </div>

              {regexHandoffBlocked && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-warning-soft/70 border border-warning/30 text-caption text-primary">
                  <span>
                    「正则实验室」当前{regexHandoffBlocked === 'disabled' ? '已停用' : '未安装'}，原输入已完整保留。
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void copyText(`/${regexPattern}/${regexFlags}`, '当前正则', 'regex-pat-fallback')}
                    >
                      复制当前正则
                    </Button>
                    {onOpenPluginCenter && (
                      <Button size="xs" variant="primary" onClick={onOpenPluginCenter}>
                        打开插件中心
                      </Button>
                    )}
                    <Button size="xs" variant="plain" onClick={() => setRegexHandoffBlocked(null)}>
                      知道了
                    </Button>
                  </div>
                </div>
              )}

              {!regexResult.ok && (
                <div className="text-caption text-danger truncate" title={regexResult.error}>
                  正则语法错误：{regexResult.error}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 flex-wrap text-caption">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-tertiary">预设:</span>
                  {REGEX_PRESETS.map((p) => (
                    <Button
                      variant="secondary"
                      size="xs"
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setRegexPattern(p.pattern)
                        setRegexFlags(p.flags)
                        setDebouncedRegex({ pattern: p.pattern, flags: p.flags, sample: regexSample })
                      }}
                    >
                      {p.label}
                    </Button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <SegmentedControl<'extract' | 'replace'>
                    size="sm"
                    value={regexMode}
                    onChange={setRegexMode}
                    options={[
                      { value: 'extract', label: '批量提取' },
                      { value: 'replace', label: '正则替换' }
                    ]}
                  />
                  {regexMode === 'replace' && (
                    <input
                      type="text"
                      value={regexReplaceWith}
                      onChange={(e) => setRegexReplaceWith(e.target.value)}
                      placeholder="替换为（支持 $1, $&）…"
                      className="w-44 h-7 px-2 rounded-md border border-separator-strong bg-window font-mono text-caption text-primary focus:outline-none focus:border-accent select-text"
                    />
                  )}
                </div>
              </div>
            </div>

            <SplitPane
              storageKey="mv:split:dev:regex"
              defaultRatio={54}
              first={
                <div className="flex-1 min-w-0 h-full flex flex-col bg-window">
                  <div className="mv-plugin-pane-header h-[36px] shrink-0 px-3.5 flex items-center justify-between gap-2 text-caption text-secondary overflow-hidden">
                    <span className="font-semibold min-w-0 truncate">待匹配源文本</span>
                    {regexSample && (
                      <IconButton
                        size="xs"
                        label="清空源文本"
                        onClick={() => {
                          setRegexSample('')
                          setDebouncedRegex((cur) => ({ ...cur, sample: '' }))
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    )}
                  </div>
                  <textarea
                    value={regexSample}
                    onChange={(e) => setRegexSample(e.target.value)}
                    spellCheck={false}
                    className="flex-1 min-h-0 w-full p-3.5 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[22px] text-primary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text"
                  />
                </div>
              }
              second={
                <div className="flex-1 min-w-0 h-full flex flex-col bg-window">
                  <div className="mv-plugin-pane-header h-[36px] shrink-0 px-3.5 flex items-center justify-between gap-2 text-caption text-secondary overflow-hidden">
                    <span className="font-semibold min-w-0 truncate">
                      {regexMode === 'replace'
                        ? `替换结果预览（命中 ${regexResult.totalRaw} 处）`
                        : `批量提取（去重 ${regexResult.matches.length} / 共命中 ${regexResult.totalRaw} 处）`}
                    </span>
                  </div>
                  <textarea
                    readOnly
                    value={regexMode === 'replace' ? regexReplacedText : regexResult.matches.join('\n')}
                    spellCheck={false}
                    onFocus={(e) => e.currentTarget.select()}
                    placeholder={regexMode === 'replace' ? '输入替换文本查看结果…' : '没有匹配项…'}
                    className="flex-1 min-h-0 w-full p-3.5 bg-window font-mono text-body leading-[22px] text-primary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text"
                  />
                </div>
              }
            />
          </div>
        )}

        {/* TAB 4: Text Diff */}
        {tab === 'diff' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="mv-plugin-toolbar shrink-0 px-4 py-2 flex items-center justify-between gap-2 flex-wrap text-caption">
              <div className="flex items-center gap-2 flex-wrap">
                <FileDiff className="w-4 h-4 text-accent" strokeWidth={1.75} />
                <span className="shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full bg-success-soft text-success font-mono font-medium">
                  +{diffStats.added} 新增行
                </span>
                <span className="shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full bg-danger-soft text-danger font-mono font-medium">
                  -{diffStats.removed} 删除行
                </span>
                <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 cursor-pointer text-secondary ml-1">
                  <Checkbox checked={diffIgnoreWs} onChange={(e) => setDiffIgnoreWs(e.target.checked)} />
                  <span>忽略空白</span>
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => {
                    setDiffLeft(diffRight)
                    setDiffRight(diffLeft)
                  }}
                >
                  交换
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={diffInputsOpen ? <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.75} /> : <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => setDiffInputsOpen((v) => !v)}
                >
                  {diffInputsOpen ? '折叠输入' : '展开输入'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!hasDiffContent}
                  icon={copiedId === 'diff-copy' ? <Check className="w-3.5 h-3.5" strokeWidth={2} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => void copyText(unifiedDiffText, 'Diff 差异文本', 'diff-copy')}
                >
                  {copiedId === 'diff-copy' ? '已复制' : '复制 Diff'}
                </Button>
                {hasActiveNote && onInsertToNote && (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!hasDiffContent}
                    icon={<FileText className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => void handleInsertDiff()}
                  >
                    插入笔记
                  </Button>
                )}
              </div>
            </div>

            <SplitPane
              storageKey="mv:split:dev:diffv"
              direction="vertical"
              defaultRatio={42}
              mode={diffInputsOpen ? 'split' : 'second'}
              first={
                <SplitPane
                  storageKey="mv:split:dev:diffh"
                  defaultRatio={50}
                  first={
                    <div className="flex-1 min-w-0 h-full flex flex-col bg-window">
                      <div className="mv-plugin-pane-header h-[36px] shrink-0 px-3.5 flex items-center justify-between gap-2 text-caption font-semibold text-secondary overflow-hidden">
                        <span className="min-w-0 truncate">原文本 (Old)</span>
                        {diffLeft && (
                          <IconButton size="xs" label="清空原文本" onClick={() => setDiffLeft('')}>
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                          </IconButton>
                        )}
                      </div>
                      <textarea
                        value={diffLeft}
                        onChange={(e) => setDiffLeft(e.target.value)}
                        spellCheck={false}
                        className="flex-1 min-h-0 w-full p-3 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[20px] text-primary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text"
                      />
                    </div>
                  }
                  second={
                    <div className="flex-1 min-w-0 h-full flex flex-col bg-window">
                      <div className="mv-plugin-pane-header h-[36px] shrink-0 px-3.5 flex items-center justify-between gap-2 text-caption font-semibold text-secondary overflow-hidden">
                        <span className="min-w-0 truncate">新文本 (New)</span>
                        {diffRight && (
                          <IconButton size="xs" label="清空新文本" onClick={() => setDiffRight('')}>
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                          </IconButton>
                        )}
                      </div>
                      <textarea
                        value={diffRight}
                        onChange={(e) => setDiffRight(e.target.value)}
                        spellCheck={false}
                        className="flex-1 min-h-0 w-full p-3 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[20px] text-primary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text"
                      />
                    </div>
                  }
                />
              }
              second={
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
              }
            />
          </div>
        )}
      </div>
    </PluginSheet>
  )
}

import React, { useCallback, useContext, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownAZ,
  ArrowLeftRight,
  ArrowLeftToLine,
  Check,
  ClipboardPaste,
  Copy,
  Database,
  FilePlus2,
  FileText,
  ListChecks,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  WrapText
} from 'lucide-react'
import type { InstalledPluginRecord } from '@shared/types'
import { buildSqlEscapeAuditRows } from '@shared/waveEBuiltinHelpers'
import { Button, Checkbox, formatShortcut, IconButton, PluginSheet, Popover, Select, StandalonePluginContext } from '../ui'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'
import { SplitPane } from './workbench/SplitPane'
import { copyTextToClipboard, readTextFromClipboard } from '../utils/clipboardWrite'
import {
  DEFAULT_SQL_ESCAPE_OPTIONS,
  reverseExtractSqlIn,
  transformColumnToSql,
  type SqlEscapeOptions,
  type SqlEscapePreset,
  type SqlFilterMode,
  type SqlLikeMatchMode,
  type SqlQuoteEscapeStyle,
  type SqlSortMode,
  type SqlSplitMode
} from '../utils/sqlEscapeTool'

interface SqlEscapePluginModalProps {
  open: boolean
  initialText?: string | null
  plugins?: InstalledPluginRecord[]
  hasActiveNote?: boolean
  canCreateNote?: boolean
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onInsertToNote?: (markdownBlock: string) => void | Promise<boolean | void>
  onCreateNoteWithText?: (title: string, markdownBlock: string) => void | Promise<boolean | void>
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}

const DRAFT_KEY = 'mv:sqlEscape:draft'
const OPTS_KEY = 'mv:sqlEscape:options'
const AUTO_COPY_KEY = 'mv:sqlEscape:autoCopyOnPaste'

const SAMPLE_EXCEL_COLUMN = `SO20261207001
SO20261207002
SO20261207002
O'Brien-003
  SO20261207004\x20\x20

SO20261207005`

const PRESETS: Array<{ id: SqlEscapePreset; label: string; hint: string }> = [
  { id: 'sql-in-str', label: "IN ('字符')", hint: "('A', 'B', 'C')" },
  { id: 'where-in-str', label: 'WHERE IN', hint: "WHERE bill_no IN ('A', 'B')" },
  { id: 'sql-in-num', label: 'IN (数值)', hint: '(101, 102, 103)' },
  { id: 'where-in-num', label: 'WHERE 数值', hint: 'WHERE id IN (101, 102)' },
  { id: 'dedupe-lines', label: '仅去重', hint: '清洗去重，每行一条，可直接贴回 Excel' },
  { id: 'duplicates-only', label: '仅重复项', hint: '仅提取出现 2 次及以上的重复值' },
  { id: 'where-like', label: 'OR LIKE', hint: "WHERE (col LIKE '%A%' OR col LIKE '%B%')" },
  { id: 'sql-values', label: 'VALUES', hint: "('A'), ('B')" },
  { id: 'union-select', label: 'UNION', hint: "SELECT 'A' UNION ALL ..." },
  { id: 'comma-plain', label: '逗号拼接', hint: 'A,B,C' },
  { id: 'json-array', label: 'JSON', hint: '["A", "B"]' },
  { id: 'sql-template', label: '模板', hint: '按行模板批量生成（支持 {v} / {raw} / {i}）' },
  { id: 'custom', label: '自定义', hint: '自定义引号与前后缀' }
]

const QUICK_TEMPLATES: Array<{ label: string; pattern: string }> = [
  { label: 'UPDATE', pattern: "UPDATE orders SET status = 1 WHERE bill_no = '{v}';" },
  { label: 'DELETE', pattern: "DELETE FROM orders WHERE bill_no = '{v}';" },
  { label: '序号列表', pattern: '{i}. {raw}' }
]

export const SqlEscapePluginModal: React.FC<SqlEscapePluginModalProps> = ({
  open,
  initialText,
  plugins,
  hasActiveNote = false,
  canCreateNote,
  onClose,
  onSwitchPlugin,
  onOpenPluginCenter,
  onInsertToNote,
  onCreateNoteWithText,
  onToast
}) => {
  const standaloneCtx = useContext(StandalonePluginContext)
  const [rawInput, setRawInput] = useState<string>(() => {
    try {
      return localStorage.getItem(DRAFT_KEY) ?? ''
    } catch {
      return ''
    }
  })

  const [autoCopyOnPaste, setAutoCopyOnPaste] = useState<boolean>(() => {
    try {
      return localStorage.getItem(AUTO_COPY_KEY) === '1'
    } catch {
      return false
    }
  })

  const [options, setOptions] = useState<SqlEscapeOptions>(() => {
    try {
      const saved = localStorage.getItem(OPTS_KEY)
      if (saved) {
        return { ...DEFAULT_SQL_ESCAPE_OPTIONS, ...(JSON.parse(saved) as Partial<SqlEscapeOptions>) }
      }
    } catch {
      // ignore
    }
    return DEFAULT_SQL_ESCAPE_OPTIONS
  })

  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [copiedBatches, setCopiedBatches] = useState<Set<number>>(() => new Set())
  const [wrapOutput, setWrapOutput] = useState(true)
  const [showAudit, setShowAudit] = useState(false)
  const [prevInputUndo, setPrevInputUndo] = useState<string | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const advancedBtnRef = useRef<HTMLButtonElement | null>(null)
  const copyTimerRef = useRef<number | null>(null)
  const autoCopyTimerRef = useRef<number | null>(null)
  const autoCopySeqRef = useRef(0)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
      if (autoCopyTimerRef.current) window.clearTimeout(autoCopyTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!open || !initialText) return
    setRawInput(initialText)
  }, [open, initialText])

  const latestRawInputRef = useRef(rawInput)
  latestRawInputRef.current = rawInput

  const flushDraft = useCallback(() => {
    try {
      const text = latestRawInputRef.current
      if (text.length <= 512 * 1024) localStorage.setItem(DRAFT_KEY, text)
    } catch {
      // ignore
    }
  }, [])

  // True 400ms debounced draft save (never writes synchronously on every keystroke)
  useEffect(() => {
    const timer = window.setTimeout(flushDraft, 400)
    return () => {
      window.clearTimeout(timer)
    }
  }, [rawInput, flushDraft])

  // Flush latest draft on modal close, standalone hide, or unmount
  const standaloneVisible = standaloneCtx?.visible ?? true
  useEffect(() => {
    if (!open || !standaloneVisible) {
      flushDraft()
      return
    }
    return () => {
      flushDraft()
    }
  }, [open, standaloneVisible, flushDraft])

  useEffect(() => {
    try {
      localStorage.setItem(OPTS_KEY, JSON.stringify(options))
      localStorage.setItem(AUTO_COPY_KEY, autoCopyOnPaste ? '1' : '0')
    } catch {
      // ignore
    }
  }, [options, autoCopyOnPaste])

  const patchOptions = useCallback((patch: Partial<SqlEscapeOptions>) => {
    setOptions((prev) => ({ ...prev, ...patch }))
  }, [])

  const deferredRawInput = useDeferredValue(rawInput)
  const result = useMemo(
    () => transformColumnToSql(deferredRawInput, options),
    [deferredRawInput, options]
  )

  const auditRows = useMemo(
    () =>
      showAudit
        ? buildSqlEscapeAuditRows(deferredRawInput, {
            columnIndex: options.columnIndex >= result.detectedColumns ? 0 : options.columnIndex,
            trim: options.trim,
            stripOuterQuotes: options.stripOuterQuotes,
            ignoreEmpty: options.ignoreEmpty,
            dedupe: options.dedupe,
            skipFirstLineHeader: options.skipHeaderRow,
            quoteChar: options.preset === 'custom' ? options.customQuote : "'",
            quoteEscape: options.quoteEscapeStyle === 'backslash' ? 'backslash' : 'double',
            numericMode: options.preset === 'sql-in-num' || options.preset === 'where-in-num'
          })
        : [],
    [showAudit, deferredRawInput, options, result.detectedColumns]
  )

  useEffect(() => {
    setCopiedBatches(new Set())
  }, [rawInput, options])

  const copyNextBatch = async () => {
    if (result.batches.length <= 1) return
    let nextIdx = -1
    for (let i = 0; i < result.batches.length; i++) {
      if (!copiedBatches.has(i)) {
        nextIdx = i
        break
      }
    }
    const restarting = nextIdx < 0
    if (restarting) nextIdx = 0
    const ok = await copyText(
      result.batches[nextIdx],
      restarting ? `第 1/${result.batches.length} 批（已开始新一轮）` : `第 ${nextIdx + 1}/${result.batches.length} 批`,
      `batch-${nextIdx}`
    )
    if (!ok) return
    setCopiedBatches((prev) => {
      const next = restarting ? new Set<number>() : new Set(prev)
      next.add(nextIdx)
      return next
    })
  }

  const applyInputTransform = (fn: (s: string) => string, label: string) => {
    if (!rawInput.trim()) return
    setPrevInputUndo(rawInput)
    setRawInput(fn(rawInput))
    onToast?.(`已${label}`, 'info')
  }

  const copyText = useCallback(
    async (text: string, label: string, key: string): Promise<boolean> => {
      if (!text) return false
      try {
        const ok = await copyTextToClipboard(text)
        if (!ok) {
          onToast?.('复制失败，请重试', 'error')
          return false
        }
        setCopiedKey(key)
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1400)
        onToast?.(`已复制${label}`, 'success')
        return true
      } catch {
        onToast?.('复制失败', 'error')
        return false
      }
    },
    [onToast]
  )

  const handlePasteClipboard = useCallback(async () => {
    try {
      const text = await readTextFromClipboard()
      if (!text.trim()) {
        onToast?.('剪贴板为空', 'info')
        return
      }
      setPrevInputUndo(latestRawInputRef.current)
      setRawInput(text)
      if (autoCopyOnPaste) {
        const converted = transformColumnToSql(text, options)
        if (converted.output) {
          const ok = await copyTextToClipboard(converted.output)
          if (ok) {
            setCopiedKey('main')
            if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
            copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1400)
            onToast?.(`已转换 ${converted.items.length} 条并自动复制 SQL 结果`, 'success')
            return
          }
          onToast?.('自动复制失败，请手动复制转换结果', 'error')
          return
        }
      }
      onToast?.('已从剪贴板粘贴并实时转换', 'success')
    } catch {
      onToast?.(`读取剪贴板失败，请直接在左侧按 ${formatShortcut('Mod+V')} 粘贴`, 'error')
    }
  }, [autoCopyOnPaste, options, onToast])

  const handleReverse = useCallback(() => {
    const target = rawInput.trim() || result.output.trim()
    if (!target) return
    const extracted = reverseExtractSqlIn(target)
    if (extracted.items.length === 0) {
      onToast?.('未识别出可提取的列表内容', 'info')
      return
    }
    setPrevInputUndo(rawInput)
    setRawInput(extracted.text)
    onToast?.(`已反解析提取 ${extracted.items.length} 条记录（每行一条，可直接贴回 Excel）`, 'success')
  }, [rawInput, result.output, onToast])

  const handleApplyOutputToInput = useCallback(() => {
    if (!result.output.trim()) return
    setPrevInputUndo(rawInput)
    if (options.preset === 'duplicates-only') {
      setRawInput(result.items.join('\n'))
      patchOptions({ preset: 'sql-in-str' })
      onToast?.(`已将 ${result.items.length} 个重复项填回左侧`, 'success')
    } else {
      setRawInput(result.output)
      onToast?.('已将转换结果填回左侧', 'info')
    }
  }, [rawInput, result.output, result.items, options.preset, patchOptions, onToast])

  const outputLang =
    options.preset === 'json-array'
      ? 'json'
      : options.preset === 'comma-plain' ||
          options.preset === 'custom' ||
          options.preset === 'dedupe-lines' ||
          options.preset === 'duplicates-only'
        ? 'text'
        : 'sql'

  const needsColumnName =
    options.preset === 'where-in-str' ||
    options.preset === 'where-in-num' ||
    options.preset === 'where-like' ||
    options.preset === 'union-select'

  const isWhereIn = options.preset === 'where-in-str' || options.preset === 'where-in-num'
  const isNumericPreset = options.preset === 'sql-in-num' || options.preset === 'where-in-num'

  const usesQuotes =
    options.preset === 'sql-in-str' ||
    options.preset === 'where-in-str' ||
    options.preset === 'where-like' ||
    options.preset === 'sql-values' ||
    options.preset === 'union-select' ||
    options.preset === 'sql-template' ||
    options.preset === 'custom'

  const hasActiveAdvanced =
    options.caseInsensitiveDedupe ||
    options.onlyNumeric ||
    options.sortMode !== 'none' ||
    (options.filterMode !== 'none' && options.filterKeyword.trim().length > 0)

  const effectiveColumnIndex =
    options.columnIndex >= result.detectedColumns ? 0 : options.columnIndex

  const handleInsert = async () => {
    if (!result.output || !onInsertToNote) return
    const ok = await onInsertToNote(`\n\`\`\`${outputLang}\n${result.output}\n\`\`\`\n`)
    if (ok !== false && !standaloneCtx?.standalone) onClose()
  }

  const handleCreateNote = async () => {
    if (!result.output || !onCreateNoteWithText) return
    const ok = await onCreateNoteWithText(
      `SQL IN 转义 (${result.items.length} 条)`,
      `\`\`\`${outputLang}\n${result.output}\n\`\`\`\n`
    )
    if (ok !== false && !standaloneCtx?.standalone) onClose()
  }

  return (
    <PluginSheet
      pluginId="builtin.sql-escape"
      onPrimary={() => {
        if (!result.output) return
        void copyText(result.output, '转换结果', 'main')
      }}
      open={open}
      title="SQL IN / 列转义工具"
      icon={<Database className="w-4 h-4 text-accent" strokeWidth={2} />}
      closeOnBackdrop={false}
      preventEscInEditable
      maximizable
      headerExtra={
        <PluginQuickSwitcher
          plugins={plugins}
          activeId="builtin.sql-escape"
          onSwitchPlugin={onSwitchPlugin}
          onOpenPluginCenter={onOpenPluginCenter}
        />
      }
      onClose={onClose}
    >
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden select-none">
        {/* Preset Selector Strip */}
        <div className="mv-plugin-toolbar shrink-0 px-4 py-2.5 space-y-2">
          <div className="flex items-center gap-1 flex-wrap">
            {PRESETS.map((p) => {
              const active = options.preset === p.id
              return (
                <Button variant="plain" size="sm"
                  key={p.id}
                  type="button"
                  title={p.hint}
                  onClick={() =>
                    patchOptions(p.id === 'dedupe-lines' ? { preset: p.id, dedupe: true } : { preset: p.id })
                  }
                  className={`h-7 px-2 rounded-md text-caption font-medium transition-[color,background-color,border-color,box-shadow,transform,opacity] active:scale-[0.97] ${
                    active
                      ? 'bg-ink hover:bg-ink-hover text-on-ink hover:text-on-ink shadow-card'
                      : 'bg-window/80 dark:bg-elevated/70 border border-separator/70 text-secondary hover:text-primary hover:border-separator-strong'
                  }`}
                >
                  {p.label}
                </Button>
              )
            })}
          </div>

          {/* Compact Tier 2: High-frequency inline controls + Advanced Options Popover */}
          <div className="flex items-center gap-2.5 flex-wrap text-caption text-secondary">
            {options.preset !== 'duplicates-only' ? (
              <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 cursor-pointer hover:text-primary">
                <Checkbox
                  checked={options.dedupe}
                  onChange={(e) => patchOptions({ dedupe: e.target.checked })}
                />
                <span>去重</span>
              </label>
            ) : (
              <label
                title="以 Tab 分隔附带出现次数，贴回 Excel 自动拆成「值 / 次数」两列"
                className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 cursor-pointer hover:text-primary"
              >
                <Checkbox
                  checked={options.showDuplicateCount}
                  onChange={(e) => patchOptions({ showDuplicateCount: e.target.checked })}
                />
                <span>附带次数</span>
              </label>
            )}

            <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 cursor-pointer hover:text-primary">
              <Checkbox
                checked={options.skipHeaderRow}
                onChange={(e) => patchOptions({ skipHeaderRow: e.target.checked })}
              />
              <span>跳过表头</span>
            </label>

            <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5">
              <span className="text-tertiary">分批:</span>
              <Select
                controlSize="sm"
                className="w-[104px]"
                value={options.chunkSize}
                onChange={(e) => patchOptions({ chunkSize: Number(e.target.value) })}
              >
                <option value={0}>不分批</option>
                <option value={200}>每 200 条</option>
                <option value={500}>每 500 条</option>
                <option value={1000}>每 1000 条</option>
              </Select>
            </label>

            {needsColumnName && (
              <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5">
                <span className="text-tertiary">字段名:</span>
                <input
                  type="text"
                  value={options.columnName}
                  onChange={(e) => patchOptions({ columnName: e.target.value })}
                  placeholder="bill_no"
                  className="w-24 h-7 px-2 rounded-md bg-window dark:bg-elevated border border-separator-strong/80 font-mono text-caption text-primary focus:outline-none focus:border-accent select-text"
                />
              </label>
            )}

            {isWhereIn && (
              <label
                title="生成 NOT IN 条件（多分批时自动使用 AND 连接）"
                className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 cursor-pointer hover:text-primary"
              >
                <Checkbox
                  checked={options.negateIn}
                  onChange={(e) => patchOptions({ negateIn: e.target.checked })}
                />
                <span className={options.negateIn ? 'text-accent font-medium' : ''}>NOT IN</span>
              </label>
            )}

            {options.preset === 'where-like' && (
              <Select
                controlSize="sm"
                className="w-[98px]"
                value={options.likeMatchMode}
                onChange={(e) => patchOptions({ likeMatchMode: e.target.value as SqlLikeMatchMode })}
              >
                <option value="contains">包含 %v%</option>
                <option value="prefix">前缀 v%</option>
                <option value="suffix">后缀 %v</option>
              </Select>
            )}

            <label
              title={`粘贴 Excel 列后自动将生成结果写入剪贴板，直接 ${formatShortcut('Mod+V')} 使用`}
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 cursor-pointer hover:text-primary"
            >
              <Checkbox
                checked={autoCopyOnPaste}
                onChange={(e) => setAutoCopyOnPaste(e.target.checked)}
              />
              <span className={autoCopyOnPaste ? 'text-accent font-medium' : ''}>
                粘贴即复制
              </span>
            </label>

            <div className="ml-auto flex items-center gap-1.5 shrink-0">
              <Button
                ref={advancedBtnRef}
                size="sm"
                variant={advancedOpen || hasActiveAdvanced ? 'primary' : 'secondary'}
                icon={<SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => setAdvancedOpen((v) => !v)}
              >
                {hasActiveAdvanced ? '格式选项 · 已启用' : '格式选项'}
              </Button>
              <span className="h-4 w-px bg-separator/80 mx-0.5 shrink-0" aria-hidden="true" />
              <Button
                variant="secondary"
                size="sm"
                icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => void handlePasteClipboard()}
              >
                粘贴 Excel
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={!result.output}
                icon={
                  copiedKey === 'main' ? (
                    <Check className="w-3.5 h-3.5" strokeWidth={2} />
                  ) : (
                    <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )
                }
                onClick={() => void copyText(result.output, '转换结果', 'main')}
              >
                {copiedKey === 'main' ? '已复制' : '复制结果'}
              </Button>
              {hasActiveNote && onInsertToNote && (
                <IconButton
                  label="以代码块插入当前笔记"
                  disabled={!result.output}
                  onClick={() => void handleInsert()}
                >
                  <FileText className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              )}
              {(canCreateNote ?? hasActiveNote) && onCreateNoteWithText && (
                <IconButton
                  label="另存为新笔记"
                  disabled={!result.output}
                  onClick={() => void handleCreateNote()}
                >
                  <FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              )}
            </div>

            <Popover
              label="格式选项"
              open={advancedOpen}
              anchorEl={advancedBtnRef.current}
              align="right"
              widthClass="w-80"
              onClose={() => setAdvancedOpen(false)}
            >
              <div className="p-3 space-y-2.5 text-caption text-secondary">
                <div className="font-semibold text-primary">清洗与筛选</div>
                <div className="grid grid-cols-2 gap-y-2 gap-x-2">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <Checkbox checked={options.trim} onChange={(e) => patchOptions({ trim: e.target.checked })} />
                    <span>去除首尾空格</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <Checkbox
                      checked={options.stripOuterQuotes}
                      onChange={(e) => patchOptions({ stripOuterQuotes: e.target.checked })}
                    />
                    <span>清理原有引号</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <Checkbox
                      checked={options.caseInsensitiveDedupe}
                      onChange={(e) => patchOptions({ caseInsensitiveDedupe: e.target.checked })}
                    />
                    <span>忽略大小写去重</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <Checkbox
                      checked={options.onlyNumeric}
                      onChange={(e) => patchOptions({ onlyNumeric: e.target.checked })}
                    />
                    <span>仅保留有效数值</span>
                  </label>
                </div>

                <div className="space-y-1.5 pt-1 border-t border-separator/70">
                  <div className="text-tertiary">关键词筛选</div>
                  <div className="flex items-center gap-1.5">
                    <Select
                      controlSize="sm"
                      className="w-[84px] shrink-0"
                      value={options.filterMode}
                      onChange={(e) => patchOptions({ filterMode: e.target.value as SqlFilterMode })}
                    >
                      <option value="none">不筛选</option>
                      <option value="include">仅包含</option>
                      <option value="exclude">排除含</option>
                    </Select>
                    <input
                      type="text"
                      value={options.filterKeyword}
                      disabled={options.filterMode === 'none'}
                      onChange={(e) => patchOptions({ filterKeyword: e.target.value })}
                      placeholder={options.filterMode === 'none' ? '选择模式后输入' : '输入关键词…'}
                      className="flex-1 min-w-0 h-7 px-2 rounded-md bg-window dark:bg-elevated border border-separator-strong/80 font-mono text-caption text-primary disabled:opacity-50 focus:outline-none focus:border-accent select-text"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1 border-t border-separator/70">
                  <Select
                    label="输出排序"
                    controlSize="sm"
                    value={options.sortMode}
                    onChange={(e) => patchOptions({ sortMode: e.target.value as SqlSortMode })}
                  >
                    <option value="none">保持原序</option>
                    <option value="asc">自然升序</option>
                    <option value="desc">自然降序</option>
                  </Select>
                  <Select
                    label="分隔方式"
                    controlSize="sm"
                    value={options.splitMode}
                    onChange={(e) => patchOptions({ splitMode: e.target.value as SqlSplitMode })}
                  >
                    <option value="auto">自动识别</option>
                    <option value="newline">仅按换行</option>
                    <option value="comma">按逗号/分号</option>
                    <option value="tab">按 Tab</option>
                    <option value="whitespace">按任意空白</option>
                  </Select>
                  <Select
                    label="排版换行"
                    controlSize="sm"
                    value={options.itemsPerLine}
                    onChange={(e) => patchOptions({ itemsPerLine: Number(e.target.value) })}
                  >
                    <option value={0}>紧凑单行</option>
                    <option value={5}>每 5 条换行</option>
                    <option value={10}>每 10 条换行</option>
                  </Select>
                  {usesQuotes && (
                    <Select
                      label="单引号转义"
                      controlSize="sm"
                      value={options.quoteEscapeStyle}
                      onChange={(e) => patchOptions({ quoteEscapeStyle: e.target.value as SqlQuoteEscapeStyle })}
                    >
                      <option value="double">标准 SQL (&apos;&apos;)</option>
                      <option value="backslash">MySQL (\&apos;)</option>
                      <option value="none">不转义</option>
                    </Select>
                  )}
                </div>
              </div>
            </Popover>
          </div>

          {/* Line Template Row */}
          {options.preset === 'sql-template' && (
            <div className="pt-1 flex items-center gap-2 flex-wrap text-caption">
              <span className="text-tertiary shrink-0">模板:</span>
              <input
                type="text"
                value={options.templatePattern}
                onChange={(e) => patchOptions({ templatePattern: e.target.value })}
                placeholder="UPDATE orders SET status = 1 WHERE bill_no = '{v}';"
                className="flex-1 min-w-[240px] h-7 px-2 rounded-md bg-window dark:bg-elevated border border-separator-strong/80 font-mono text-caption text-primary focus:outline-none focus:border-accent select-text"
              />
              <div className="flex items-center gap-1 shrink-0">
                {QUICK_TEMPLATES.map((tpl) => (
                  <Button
                    key={tpl.label}
                    variant="secondary"
                    size="xs"
                    onClick={() => patchOptions({ templatePattern: tpl.pattern })}
                  >
                    {tpl.label}
                  </Button>
                ))}
              </div>
              <span className="text-tertiary shrink-0">{'{v} 转义 · {raw} 原值 · {i} 序号'}</span>
            </div>
          )}

          {/* Custom Format Row */}
          {options.preset === 'custom' && (
            <div className="pt-1 flex items-center gap-2.5 flex-wrap text-caption">
              <label className="inline-flex items-center gap-1">
                <span className="text-tertiary">引号:</span>
                <input
                  type="text"
                  value={options.customQuote}
                  onChange={(e) => patchOptions({ customQuote: e.target.value })}
                  className="w-12 h-6 px-1.5 rounded-md bg-window dark:bg-elevated border border-separator/80 font-mono text-primary focus:outline-none focus:border-accent select-text"
                />
              </label>
              <label className="inline-flex items-center gap-1">
                <span className="text-tertiary">分隔符:</span>
                <input
                  type="text"
                  value={options.customSeparator}
                  onChange={(e) => patchOptions({ customSeparator: e.target.value })}
                  className="w-16 h-6 px-1.5 rounded-md bg-window dark:bg-elevated border border-separator/80 font-mono text-primary focus:outline-none focus:border-accent select-text"
                />
              </label>
              <label className="inline-flex items-center gap-1">
                <span className="text-tertiary">前缀:</span>
                <input
                  type="text"
                  value={options.customPrefix}
                  onChange={(e) => patchOptions({ customPrefix: e.target.value })}
                  className="w-24 h-6 px-1.5 rounded-md bg-window dark:bg-elevated border border-separator/80 font-mono text-primary focus:outline-none focus:border-accent select-text"
                />
              </label>
              <label className="inline-flex items-center gap-1">
                <span className="text-tertiary">后缀:</span>
                <input
                  type="text"
                  value={options.customSuffix}
                  onChange={(e) => patchOptions({ customSuffix: e.target.value })}
                  className="w-24 h-6 px-1.5 rounded-md bg-window dark:bg-elevated border border-separator/80 font-mono text-primary focus:outline-none focus:border-accent select-text"
                />
              </label>
            </div>
          )}
        </div>

        {/* Resizable Dual Pane: Excel/Raw Input (Left) -> Ready-to-Run SQL Output (Right) */}
        <SplitPane
          storageKey="mv:split:sqlescape"
          defaultRatio={44}
          first={
            <div className="flex-1 min-w-0 min-h-0 h-full flex flex-col overflow-hidden bg-window">
              <div className="mv-plugin-pane-header h-9 shrink-0 px-3 flex items-center justify-between gap-2 overflow-hidden text-caption">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span className="font-semibold text-secondary truncate">Excel / 原始数据列</span>
                  {result.detectedColumns > 1 && (
                    <Select
                      controlSize="sm"
                      className="w-[100px] shrink-0"
                      value={effectiveColumnIndex}
                      onChange={(e) => patchOptions({ columnIndex: Number(e.target.value) })}
                      title="检测到从 Excel 复制了多列，选择要提取哪一列"
                    >
                      {Array.from({ length: Math.min(result.detectedColumns, 12) }, (_, idx) => (
                        <option key={idx} value={idx}>
                          仅第 {idx + 1} 列
                        </option>
                      ))}
                      <option value={-1}>全部 {result.detectedColumns} 列</option>
                    </Select>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {rawInput.trim() && (
                    <>
                      <IconButton
                        size="xs"
                        label="按自然顺序升序排列各行"
                        onClick={() =>
                          applyInputTransform(
                            (s) =>
                              s
                                .split(/\r?\n/)
                                .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
                                .join('\n'),
                            '自然升序排序'
                          )
                        }
                      >
                        <ArrowDownAZ className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                      <Button
                        variant="plain"
                        size="xs"
                        title="全部转为大写"
                        onClick={() => applyInputTransform((s) => s.toUpperCase(), '转为大写')}
                      >
                        AA
                      </Button>
                      <Button
                        variant="plain"
                        size="xs"
                        title="全部转为小写"
                        onClick={() => applyInputTransform((s) => s.toLowerCase(), '转为小写')}
                      >
                        aa
                      </Button>
                    </>
                  )}
                  <Button
                    variant={showAudit ? 'primary' : 'plain'}
                    size="xs"
                    type="button"
                    disabled={!rawInput.trim()}
                    onClick={() => setShowAudit((v) => !v)}
                    title="逐行核对提取列、去重与跳过原因"
                  >
                    <ListChecks className="w-3 h-3" strokeWidth={1.75} />
                    <span>输入核对</span>
                  </Button>
                  <Button
                    variant="plain"
                    size="xs"
                    type="button"
                    disabled={!rawInput.trim() && !result.output.trim()}
                    onClick={handleReverse}
                    title="把 ('A','B') 反向提取成每行一条，方便贴回 Excel"
                  >
                    <ArrowLeftRight className="w-3 h-3" strokeWidth={2} />
                    <span>反解析</span>
                  </Button>
                  {prevInputUndo !== null && (
                    <IconButton
                      size="xs"
                      label="撤销上次变更"
                      onClick={() => {
                        setRawInput(prevInputUndo)
                        setPrevInputUndo(null)
                      }}
                    >
                      <Undo2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  )}
                  {!rawInput.trim() ? (
                    <Button variant="link" size="sm" type="button" onClick={() => setRawInput(SAMPLE_EXCEL_COLUMN)}>
                      加载示例
                    </Button>
                  ) : (
                    <IconButton
                      size="xs"
                      danger
                      type="button"
                      onClick={() => {
                        setPrevInputUndo(rawInput)
                        setRawInput('')
                      }}
                      label="清空输入"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  )}
                </div>
              </div>

              <textarea
                data-initial-focus=""
                value={rawInput}
                onChange={(e) => setRawInput(e.target.value)}
                onPaste={(e) => {
                  if (!autoCopyOnPaste) return
                  const pasted = e.clipboardData?.getData('text')
                  if (!pasted) return
                  const el = e.currentTarget
                  const nextRaw =
                    rawInput.slice(0, el.selectionStart) + pasted + rawInput.slice(el.selectionEnd)
                  const converted = transformColumnToSql(nextRaw, options)
                  if (converted.output) {
                    const seq = ++autoCopySeqRef.current
                    if (autoCopyTimerRef.current) window.clearTimeout(autoCopyTimerRef.current)
                    // Defer briefly so Windows/Chromium finishes releasing the native paste clipboard handle
                    autoCopyTimerRef.current = window.setTimeout(() => {
                      autoCopyTimerRef.current = null
                      void copyTextToClipboard(converted.output).then((ok) => {
                        if (seq !== autoCopySeqRef.current) return
                        if (ok) {
                          setCopiedKey('main')
                          if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
                          copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1400)
                          onToast?.(`已转换 ${converted.items.length} 条并自动复制 SQL 结果`, 'success')
                        } else {
                          onToast?.('自动复制失败，请手动复制转换结果', 'error')
                        }
                      })
                    }, 25)
                  }
                }}
                spellCheck={false}
                placeholder="粘贴数据列（每行一条）…"
                className="flex-1 min-h-0 w-full p-3.5 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[21px] text-primary placeholder:text-tertiary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text"
              />

              {showAudit && auditRows.length > 0 && (
                <div className="shrink-0 max-h-48 overflow-y-auto mv-thin-scroll border-t border-separator/70 bg-list/40 px-3 py-2 space-y-1 text-caption">
                  <div className="flex items-center justify-between text-secondary font-semibold pb-1">
                    <span>输入核对明细（共 {auditRows.length} 行，前 200 行）</span>
                    <span className="text-tertiary font-normal">保留前导零与引号转义</span>
                  </div>
                  {auditRows.slice(0, 200).map((row) => (
                    <div
                      key={row.lineNo}
                      className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-window/80 border border-separator/50 font-mono"
                    >
                      <span className="text-tertiary shrink-0 w-10">L{row.lineNo}</span>
                      <span className="text-tertiary shrink-0">{row.pickedColumn}</span>
                      <span className="truncate flex-1 text-primary" title={row.formattedPreview || row.rawLine}>
                        {row.status === 'included' ? row.formattedPreview : row.rawLine || '(空行)'}
                      </span>
                      <span
                        className={`shrink-0 px-1.5 py-0.5 rounded-sm ${
                          row.status === 'included'
                            ? 'bg-success-soft text-success'
                            : 'bg-warning-soft text-warning'
                        }`}
                      >
                        {row.status === 'included' ? '纳入' : `跳过·${row.skipReason}`}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="mv-plugin-statusbar h-8 shrink-0 px-3 flex items-center justify-between gap-2 text-caption text-tertiary tabular-nums overflow-hidden">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="min-w-0 truncate">
                    {options.preset === 'duplicates-only'
                      ? `重复值 ${result.items.length.toLocaleString()} 个（原 ${result.rawCount.toLocaleString()} 条，多余 ${result.removedDuplicates} 条）`
                      : `有效 ${result.items.length.toLocaleString()} 条${
                          result.removedDuplicates > 0
                            ? `（原 ${result.rawCount.toLocaleString()} 条，已去重 ${result.removedDuplicates} 条）`
                            : ''
                        }`}
                    {result.filteredOutCount > 0 ? ` · 已筛除 ${result.filteredOutCount} 条` : ''}
                  </span>
                  {result.duplicateEntries.length > 0 && options.preset !== 'duplicates-only' && (
                    <Button
                      variant="link"
                      size="xs"
                      className="h-5 px-1 shrink-0"
                      onClick={() => patchOptions({ preset: 'duplicates-only' })}
                    >
                      看重复({result.duplicateEntries.length})
                    </Button>
                  )}
                  {isNumericPreset && result.invalidNumericCount > 0 && !options.onlyNumeric && (
                    <Button
                      variant="danger"
                      size="xs"
                      className="h-5 px-1.5 shrink-0"
                      onClick={() => patchOptions({ onlyNumeric: true })}
                    >
                      剔除 {result.invalidNumericCount} 条非数值
                    </Button>
                  )}
                </div>
                {result.detectedColumns > 1 && <span className="shrink-0 whitespace-nowrap">检测到 {result.detectedColumns} 列 TSV</span>}
              </div>
            </div>
          }
          second={
            <div className="flex-1 min-w-0 min-h-0 h-full flex flex-col overflow-hidden bg-window">
              <div className="mv-plugin-pane-header h-9 shrink-0 px-3.5 flex items-center justify-between gap-2 text-caption">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-semibold text-secondary shrink-0">转换结果</span>
                  {result.batches.length > 1 && (
                    <span className="px-1.5 py-[1px] rounded-full bg-accent-soft text-accent text-caption font-medium tabular-nums shrink-0">
                      {copiedBatches.size}/{result.batches.length} 批已复制
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 min-w-0">
                  {result.batches.length > 1 && (
                    <>
                      <Button size="xs" variant="primary" onClick={() => void copyNextBatch()} className="shrink-0">
                        复制下一批
                      </Button>
                      <div className="flex items-center gap-1 overflow-x-auto mv-thin-scroll">
                        {result.batches.slice(0, 24).map((batch, idx) => {
                          const done = copiedBatches.has(idx)
                          return (
                            <Button
                              variant="plain"
                              size="sm"
                              key={idx}
                              type="button"
                              onClick={async () => {
                                const ok = await copyText(batch, `第 ${idx + 1} 批`, `batch-${idx}`)
                                if (ok) setCopiedBatches((prev) => new Set(prev).add(idx))
                              }}
                              className={`h-6 px-2 rounded-md text-caption font-medium shrink-0 transition-colors ${
                                copiedKey === `batch-${idx}` || done
                                  ? 'bg-success-soft text-success'
                                  : 'bg-subtle text-secondary hover:text-primary hover:bg-subtle-hover'
                              }`}
                            >
                              {done ? `✓ #${idx + 1}` : `#${idx + 1}`}
                            </Button>
                          )
                        })}
                        {result.batches.length > 24 && (
                          <span className="text-caption text-tertiary shrink-0 px-1">
                            +{result.batches.length - 24} 批
                          </span>
                        )}
                      </div>
                    </>
                  )}
                  <IconButton
                    size="xs"
                    label="将结果填回左侧继续处理"
                    disabled={!result.output}
                    onClick={handleApplyOutputToInput}
                  >
                    <ArrowLeftToLine className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    active={wrapOutput}
                    label="切换结果自动换行"
                    onClick={() => setWrapOutput((v) => !v)}
                  >
                    <WrapText className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                </div>
              </div>

              {result.output ? (
                <textarea
                  readOnly
                  value={result.output}
                  spellCheck={false}
                  onFocus={(e) => e.currentTarget.select()}
                  className={`flex-1 min-h-0 w-full p-3.5 bg-window font-mono text-body leading-[22px] text-primary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text ${
                    wrapOutput ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
                  }`}
                />
              ) : rawInput.trim() ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center px-6 space-y-2 text-tertiary">
                  <Sparkles className="w-6 h-6 opacity-55" strokeWidth={1.75} />
                  <div className="text-footnote text-secondary">
                    {options.preset === 'duplicates-only' ? '未发现重复项' : '当前筛选条件下暂无有效输出'}
                  </div>
                  <div className="text-caption text-tertiary">
                    {options.preset === 'duplicates-only'
                      ? `已检查 ${result.rawCount} 条有效记录，全部唯一`
                      : '可检查“跳过表头”、关键词筛选或选中的列是否为空'}
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-center px-6 space-y-2.5 text-tertiary">
                  <Database className="w-7 h-7 opacity-40" strokeWidth={1.75} />
                  <div className="text-footnote text-secondary">粘贴 Excel 列或单号列表，立即生成可执行 SQL IN 条件</div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setRawInput(SAMPLE_EXCEL_COLUMN)}
                  >
                    试试示例数据
                  </Button>
                </div>
              )}

              <div className="mv-plugin-statusbar h-8 shrink-0 px-3 flex items-center justify-between gap-2 text-caption text-tertiary tabular-nums overflow-hidden">
                <span className="shrink-0 whitespace-nowrap">{result.output.length.toLocaleString()} 字符</span>
                <span className="min-w-0 truncate">点击右侧结果区自动全选</span>
              </div>
            </div>
          }
        />
      </div>
    </PluginSheet>
  )
}

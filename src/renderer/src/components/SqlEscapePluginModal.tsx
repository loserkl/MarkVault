import { Checkbox, Select } from '../ui'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  Check,
  ClipboardPaste,
  Copy,
  Database,
  FilePlus2,
  FileText,
  Replace,
  Sparkles,
  Trash2
} from 'lucide-react'
import type { InstalledPluginRecord } from '@shared/types'
import { Button, formatShortcut, IconButton, PluginSheet } from '../ui'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'
import {
  DEFAULT_SQL_ESCAPE_OPTIONS,
  reverseExtractSqlIn,
  transformColumnToSql,
  type SqlEscapeOptions,
  type SqlEscapePreset,
  type SqlQuoteEscapeStyle,
  type SqlSplitMode
} from '../utils/sqlEscapeTool'

interface SqlEscapePluginModalProps {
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
  onCreateNoteWithText?: (title: string, markdownBlock: string) => void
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
  { id: 'sql-in-str', label: "SQL IN ('字符串')", hint: "('A', 'B', 'C')" },
  { id: 'where-in-str', label: 'WHERE col IN', hint: "WHERE bill_no IN ('A', 'B')" },
  { id: 'sql-in-num', label: 'SQL IN (数值)', hint: '(101, 102, 103)' },
  { id: 'where-in-num', label: 'WHERE 数值 IN', hint: 'WHERE id IN (101, 102)' },
  { id: 'sql-values', label: 'VALUES 列表', hint: "('A'), ('B')" },
  { id: 'union-select', label: 'UNION SELECT', hint: "SELECT 'A' UNION ALL ..." },
  { id: 'comma-plain', label: '逗号拼接', hint: 'A,B,C' },
  { id: 'json-array', label: 'JSON 数组', hint: '["A", "B"]' },
  { id: 'custom', label: '自定义', hint: '自定义引号与前后缀' }
]

export const SqlEscapePluginModal: React.FC<SqlEscapePluginModalProps> = ({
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
  onCreateNoteWithText,
  onToast
}) => {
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
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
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

  // Flush latest draft on modal close or unmount
  useEffect(() => {
    if (!open) {
      flushDraft()
      return
    }
    return () => {
      flushDraft()
    }
  }, [open, flushDraft])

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

  const result = useMemo(() => transformColumnToSql(rawInput, options), [rawInput, options])

  const copyText = useCallback(
    async (text: string, label: string, key: string) => {
      if (!text) return
      try {
        await navigator.clipboard.writeText(text)
        setCopiedKey(key)
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1400)
        onToast?.(`已复制${label}`, 'success')
      } catch {
        onToast?.('复制失败', 'error')
      }
    },
    [onToast]
  )

  const handlePasteClipboard = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text.trim()) {
        onToast?.('剪贴板为空', 'info')
        return
      }
      setRawInput(text)
      if (autoCopyOnPaste) {
        const converted = transformColumnToSql(text, options)
        if (converted.output) {
          await navigator.clipboard.writeText(converted.output)
          setCopiedKey('main')
          if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
          copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1400)
          onToast?.(`已转换 ${converted.items.length} 条并自动复制 SQL 结果`, 'success')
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
    setRawInput(extracted.text)
    onToast?.(`已反解析提取 ${extracted.items.length} 条记录（每行一条，可直接贴回 Excel）`, 'success')
  }, [rawInput, result.output, onToast])

  const outputLang =
    options.preset === 'json-array'
      ? 'json'
      : options.preset === 'comma-plain' || options.preset === 'custom'
        ? 'text'
        : 'sql'

  const needsColumnName =
    options.preset === 'where-in-str' ||
    options.preset === 'where-in-num' ||
    options.preset === 'union-select'

  const usesQuotes =
    options.preset === 'sql-in-str' ||
    options.preset === 'where-in-str' ||
    options.preset === 'sql-values' ||
    options.preset === 'union-select' ||
    options.preset === 'custom'

  return (
    <PluginSheet
      pluginId="builtin.sql-escape"
      onPrimary={() => {
        if (!result.output) return
        if (canReplaceSelection && onReplaceSelection) {
          onReplaceSelection(result.output)
          onClose()
          return
        }
        void copyText(result.output, '转换结果', 'main')
      }}
      open={open}
      title="SQL IN / 列转义工具"
      subtitle="从 Excel / TXT 复制一列数据，一键转为可执行 SQL IN、去重、转义单引号与分批查询"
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
        <div className="shrink-0 px-4 py-2.5 border-b border-separator/70 bg-list/40 dark:bg-sidebar/30 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1 flex-wrap">
              {PRESETS.map((p) => {
                const active = options.preset === p.id
                return (
                  <Button variant="plain" size="sm"
                    key={p.id}
                    type="button"
                    title={p.hint}
                    onClick={() => patchOptions({ preset: p.id })}
                    className={`h-7 px-2.5 rounded-md text-caption font-medium transition-[color,background-color,border-color,box-shadow,transform,opacity] active:scale-[0.97] ${
                      active
                        ? 'bg-ink text-on-ink shadow-card'
                        : 'bg-window/80 dark:bg-elevated/70 border border-separator/70 text-secondary hover:text-primary hover:border-separator-strong'
                    }`}
                  >
                    {p.label}
                  </Button>
                )
              })}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                variant="secondary"
                size="sm"
                icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => void handlePasteClipboard()}
              >
                粘贴 Excel
              </Button>
              {canReplaceSelection && onReplaceSelection && (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!result.output}
                  icon={<Replace className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => {
                    onReplaceSelection(result.output)
                    onClose()
                  }}
                >
                  替换选中
                </Button>
              )}
              <Button
                variant={canReplaceSelection && onReplaceSelection ? 'secondary' : 'primary'}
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
                  onClick={() => {
                    onInsertToNote(`\n\`\`\`${outputLang}\n${result.output}\n\`\`\`\n`)
                    onClose()
                  }}
                >
                  <FileText className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              )}
              {onCreateNoteWithText && (
                <IconButton
                  label="另存为新笔记"
                  disabled={!result.output}
                  onClick={() => {
                    onCreateNoteWithText(
                      `SQL IN 转义 (${result.items.length} 条)`,
                      `\`\`\`${outputLang}\n${result.output}\n\`\`\`\n`
                    )
                    onClose()
                  }}
                >
                  <FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              )}
            </div>
          </div>

          {/* Fine-Grained Cleaning, Column, Escaping & Batching Controls */}
          <div className="flex items-center gap-3 flex-wrap text-caption text-secondary">
            <label className="inline-flex items-center gap-1.5 cursor-pointer hover:text-primary">
              <Checkbox

                checked={options.dedupe}
                onChange={(e) => patchOptions({ dedupe: e.target.checked })}
              />
              <span>去重</span>
            </label>

            <label className="inline-flex items-center gap-1.5 cursor-pointer hover:text-primary">
              <Checkbox

                checked={options.trim}
                onChange={(e) => patchOptions({ trim: e.target.checked })}
              />
              <span>去首尾空格</span>
            </label>

            <label className="inline-flex items-center gap-1.5 cursor-pointer hover:text-primary">
              <Checkbox

                checked={options.skipHeaderRow}
                onChange={(e) => patchOptions({ skipHeaderRow: e.target.checked })}
              />
              <span>跳过首行表头</span>
            </label>

            <label className="inline-flex items-center gap-1.5 cursor-pointer hover:text-primary">
              <Checkbox

                checked={options.stripOuterQuotes}
                onChange={(e) => patchOptions({ stripOuterQuotes: e.target.checked })}
              />
              <span>清理原引号</span>
            </label>

            <div className="w-px h-3.5 bg-separator" />

            <label className="inline-flex items-center gap-1.5">
              <span className="text-tertiary">分隔:</span>
              <Select controlSize="sm"
                value={options.splitMode}
                onChange={(e) => patchOptions({ splitMode: e.target.value as SqlSplitMode })}

              >
                <option value="auto">自动识别</option>
                <option value="newline">仅按换行</option>
                <option value="comma">按逗号/分号</option>
                <option value="tab">按 Tab</option>
                <option value="whitespace">按任意空白</option>
              </Select>
            </label>

            {usesQuotes && (
              <label className="inline-flex items-center gap-1.5">
                <span className="text-tertiary">单引号转义:</span>
                <Select controlSize="sm"
                  value={options.quoteEscapeStyle}
                  onChange={(e) =>
                    patchOptions({ quoteEscapeStyle: e.target.value as SqlQuoteEscapeStyle })
                  }

                >
                  <option value="double">标准 SQL (&apos;&apos;)</option>
                  <option value="backslash">MySQL (\&apos;)</option>
                  <option value="none">不转义</option>
                </Select>
              </label>
            )}

            <label className="inline-flex items-center gap-1.5">
              <span className="text-tertiary">分批(Oracle/大批量):</span>
              <Select controlSize="sm"
                value={options.chunkSize}
                onChange={(e) => patchOptions({ chunkSize: Number(e.target.value) })}

              >
                <option value={0}>不分批</option>
                <option value={200}>每 200 条</option>
                <option value={500}>每 500 条</option>
                <option value={1000}>每 1000 条</option>
              </Select>
            </label>

            <label className="inline-flex items-center gap-1.5">
              <span className="text-tertiary">排版:</span>
              <Select controlSize="sm"
                value={options.itemsPerLine}
                onChange={(e) => patchOptions({ itemsPerLine: Number(e.target.value) })}

              >
                <option value={0}>紧凑单行</option>
                <option value={5}>每 5 条换行</option>
                <option value={10}>每 10 条换行</option>
              </Select>
            </label>

            {needsColumnName && (
              <label className="inline-flex items-center gap-1.5">
                <span className="text-tertiary">字段名:</span>
                <input
                  type="text"
                  value={options.columnName}
                  onChange={(e) => patchOptions({ columnName: e.target.value })}
                  placeholder="bill_no"
                  className="w-28 h-6 px-2 rounded-md bg-window dark:bg-elevated border border-separator/80 font-mono text-caption text-primary focus:outline-none focus:border-accent select-text"
                />
              </label>
            )}

            <label
              title={`粘贴 Excel 列后自动将生成的 SQL 结果写入剪贴板，直接 ${formatShortcut('Mod+V')} 到数据库工具`}
              className="inline-flex items-center gap-1.5 cursor-pointer hover:text-primary"
            >
              <Checkbox

                checked={autoCopyOnPaste}
                onChange={(e) => setAutoCopyOnPaste(e.target.checked)}
              />
              <span className={autoCopyOnPaste ? 'text-accent font-medium' : ''}>
                粘贴即自动复制结果
              </span>
            </label>
          </div>

          {/* Custom Format Row */}
          {options.preset === 'custom' && (
            <div className="pt-1 flex items-center gap-2.5 flex-wrap text-caption">
              <label className="inline-flex items-center gap-1">
                <span className="text-tertiary">引号:</span>
                <input
                  type="text"
                  value={options.customQuote}
                  onChange={(e) => patchOptions({ customQuote: e.target.value })}
                  className="w-12 h-6 px-1.5 rounded-md bg-window border border-separator/80 font-mono text-primary select-text"
                />
              </label>
              <label className="inline-flex items-center gap-1">
                <span className="text-tertiary">分隔符:</span>
                <input
                  type="text"
                  value={options.customSeparator}
                  onChange={(e) => patchOptions({ customSeparator: e.target.value })}
                  className="w-16 h-6 px-1.5 rounded-md bg-window border border-separator/80 font-mono text-primary select-text"
                />
              </label>
              <label className="inline-flex items-center gap-1">
                <span className="text-tertiary">前缀:</span>
                <input
                  type="text"
                  value={options.customPrefix}
                  onChange={(e) => patchOptions({ customPrefix: e.target.value })}
                  className="w-24 h-6 px-1.5 rounded-md bg-window border border-separator/80 font-mono text-primary select-text"
                />
              </label>
              <label className="inline-flex items-center gap-1">
                <span className="text-tertiary">后缀:</span>
                <input
                  type="text"
                  value={options.customSuffix}
                  onChange={(e) => patchOptions({ customSuffix: e.target.value })}
                  className="w-24 h-6 px-1.5 rounded-md bg-window border border-separator/80 font-mono text-primary select-text"
                />
              </label>
            </div>
          )}
        </div>

        {/* Dual Pane: Excel/Raw Input (Left) -> Ready-to-Run SQL Output (Right) */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Pane: Input */}
          <div className="w-[44%] min-w-0 h-full border-r border-separator/70 flex flex-col bg-window">
            <div className="h-9 shrink-0 px-3.5 border-b border-separator/60 flex items-center justify-between gap-2 text-caption">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-semibold text-secondary">Excel / 原始数据列</span>
                {result.detectedColumns > 1 && (
                  <Select controlSize="sm"
                    value={options.columnIndex}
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

              <div className="flex items-center gap-1.5 shrink-0">
                <Button variant="plain" size="xs"
                  type="button"
                  onClick={handleReverse}
                  title="把 ('A','B') 反向提取成每行一条，方便贴回 Excel"
                >
                  <ArrowLeftRight className="w-3 h-3" strokeWidth={2} />
                  <span>反解析</span>
                </Button>
                {!rawInput.trim() ? (
                  <Button variant="link" size="sm"
                    type="button"
                    onClick={() => setRawInput(SAMPLE_EXCEL_COLUMN)}
                  >
                    加载示例
                  </Button>
                ) : (
                  <IconButton size="xs" danger
                    type="button"
                    onClick={() => setRawInput('')}
                    label="清空输入"
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                )}
              </div>
            </div>

            <textarea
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
                  void navigator.clipboard
                    .writeText(converted.output)
                    .then(() => {
                      setCopiedKey('main')
                      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
                      copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1400)
                      onToast?.(`已转换 ${converted.items.length} 条并自动复制 SQL 结果`, 'success')
                    })
                    .catch(() => undefined)
                }
              }}
              spellCheck={false}
              placeholder={'直接从 Excel 复制一列单号 / ID 粘贴到这里…\n\n例如：\nSO20261207001\nSO20261207002\nSO20261207003\n\n• 自动去重、去首尾空白、转义内部单引号\n• 支持复制多列 Excel 时指定提取第 N 列\n• 超过 1000 条可一键自动分批拆分 IN 子句'}
              className="flex-1 min-h-0 w-full p-3.5 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[21px] text-primary placeholder:text-tertiary/70 resize-none focus:outline-none overflow-auto mv-thin-scroll select-text"
            />

            <div className="h-8 shrink-0 px-3.5 border-t border-separator/60 flex items-center justify-between text-caption text-tertiary tabular-nums">
              <span>
                有效 {result.items.length.toLocaleString()} 条
                {result.removedDuplicates > 0
                  ? `（原 ${result.rawCount.toLocaleString()} 条，已去重 ${result.removedDuplicates} 条）`
                  : ''}
              </span>
              {result.detectedColumns > 1 && <span>检测到 {result.detectedColumns} 列 TSV</span>}
            </div>
          </div>

          {/* Right Pane: SQL Output */}
          <div className="flex-1 min-w-0 h-full flex flex-col bg-window">
            <div className="h-9 shrink-0 px-3.5 border-b border-separator/60 flex items-center justify-between gap-2 text-caption">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-semibold text-secondary">转换结果</span>
                {result.batches.length > 1 && (
                  <span className="px-1.5 py-[1px] rounded-full bg-accent-soft text-accent text-caption font-medium tabular-nums">
                    已拆分为 {result.batches.length} 批
                  </span>
                )}
              </div>

              {result.batches.length > 1 && (
                <div className="flex items-center gap-1 overflow-x-auto mv-thin-scroll">
                  {result.batches.slice(0, 24).map((batch, idx) => (
                    <Button variant="plain" size="sm"
                      key={idx}
                      type="button"
                      onClick={() => void copyText(batch, `第 ${idx + 1} 批`, `batch-${idx}`)}
                      className={`h-6 px-2 rounded-md text-caption font-medium shrink-0 transition-colors ${
                        copiedKey === `batch-${idx}`
                          ? 'bg-success-soft text-success'
                          : 'bg-subtle text-secondary hover:text-primary hover:bg-subtle-hover'
                      }`}
                    >
                      {copiedKey === `batch-${idx}` ? `已复制 #${idx + 1}` : `复制第 ${idx + 1} 批`}
                    </Button>
                  ))}
                  {result.batches.length > 24 && (
                    <span className="px-1.5 text-caption text-tertiary shrink-0">
                      …共 {result.batches.length} 批
                    </span>
                  )}
                </div>
              )}
            </div>

            {result.output ? (
              <textarea
                readOnly
                value={result.output}
                spellCheck={false}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 min-h-0 w-full p-3.5 bg-window font-mono text-body leading-[22px] text-primary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text"
              />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-6 space-y-2.5 text-tertiary">
                <Sparkles className="w-6 h-6 opacity-55" strokeWidth={1.75} />
                <div className="text-footnote text-secondary">粘贴左侧数据后，这里即时生成可执行 SQL</div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setRawInput(SAMPLE_EXCEL_COLUMN)}
                >
                  试试示例数据
                </Button>
              </div>
            )}

            <div className="h-8 shrink-0 px-3.5 border-t border-separator/60 flex items-center justify-between text-caption text-tertiary tabular-nums">
              <span>{result.output.length.toLocaleString()} 字符</span>
              <span>点击右侧结果区自动全选</span>
            </div>
          </div>
        </div>
      </div>
    </PluginSheet>
  )
}

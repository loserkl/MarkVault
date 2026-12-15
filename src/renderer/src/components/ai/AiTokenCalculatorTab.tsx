import React, { useDeferredValue, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Calculator,
  ChevronDown,
  Coins,
  Download,
  Gauge,
  Plus,
  RefreshCw,
  Trash2,
  Wand2
} from 'lucide-react'
import type { AiConfig, AiModelPricing, AiUsageSummary, NoteSummary } from '@shared/types'
import {
  analyzeTextTokens,
  DEFAULT_AI_MODEL_PRICING,
  estimateCostWithDefaults,
  formatTokenCount,
  getModelContextWindow,
  simulateMultiTurnTokens,
  USD_TO_CNY_DEFAULT
} from '@shared/ai/tokens'
import { aiClient } from '../../services/ai/aiClient'
import { formatDateTime } from '../../utils/format'
import {
  Button,
  IconButton,
  Popover,
  SearchField,
  SegmentedControl,
  TextField,
  useConfirm
} from '../../ui'

interface AiTokenCalculatorTabProps {
  aiConfig: AiConfig | null
  usage: AiUsageSummary | null
  usageDays: number
  loadingUsage: boolean
  onUsageDaysChange: (days: number) => void
  onRefreshUsage: () => void
  onConfigUpdated: (next: AiConfig) => void
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

type CurrencyMode = 'both' | 'usd' | 'cny'

const CAPABILITY_LABELS: Record<string, string> = {
  chat: '自由对话',
  'write.polish': '润色文采',
  'write.concise': '精简提炼',
  'write.translate': '中英翻译',
  'write.continue': '续写灵感',
  'write.summary': '提炼摘要',
  'write.flowchart': 'AI 流程图',
  'write.ghost': '幽灵补全',
  'write.title-tags-auto': '标题标签建议',
  'kb.ask': '知识库问答',
  'kb.embed': '知识库向量化',
  'daily.review': '今日回顾',
  'daily.weekly': '七日周报',
  'agent.workspace': '助手操作',
  'plugin.ai-builder': 'AI 造插件',
  'plugin.ai-builder-test': '扩展试跑'
}

const SURFACE_LABELS: Record<string, string> = {
  panel: '右侧 AI 助手',
  inline: '编辑器行内',
  'ai-plugin-runner': 'AI 扩展运行台',
  'plugin-builder': 'AI 造插件工坊',
  home: '工作台快问',
  index: '知识库索引',
  daily: '日报周报'
}

const SAMPLE_ESTIMATE_TEXT = `# MarkVault 本地知识库季度回顾

本季度团队重点推进了三项核心能力落地：
1. 引入多模型路由体系，支持将「幽灵补全 / 标题建议」分流至高性价比小模型，主力深度对话与方案评审则路由至推理模型。
2. 构建端到端本地扩展工坊，支持通过自然语言对话直接生成纯白本地工具与结构化 AI 助手，并提供版本快照与 .mvext.json 一键分享包。
3. 所有笔记本与会话均本地优先存储，加锁隐私笔记默认严格隔离在 AI 读取与检索范围之外。

下一步计划评估各模型的上下文窗口利用率、多轮追问膨胀系数以及月度费用预算控制。`

const BENCHMARK_MODELS = [
  'deepseek-chat',
  'deepseek-reasoner',
  'gpt-4o-mini',
  'gpt-4o',
  'gpt-5',
  'claude-3-5-haiku',
  'claude-sonnet-4',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'qwen-plus',
  'qwen-max',
  'ollama:qwen3:8b'
]

function formatCapabilityLabel(cap: string): string {
  if (CAPABILITY_LABELS[cap]) return CAPABILITY_LABELS[cap]
  if (cap.startsWith('plugin.ai:')) return 'AI 扩展运行'
  return cap
}

function formatSurfaceLabel(surface: string): string {
  return SURFACE_LABELS[surface] || surface
}

function formatCurrencyValue(usd: number, mode: CurrencyMode, rate: number): string {
  if (!Number.isFinite(usd) || usd <= 0) {
    return mode === 'cny' ? '¥0.00' : '$0.00'
  }
  const cny = usd * rate
  const usdStr = `$${usd >= 1 ? usd.toFixed(2) : usd >= 0.01 ? usd.toFixed(3) : usd.toFixed(4)}`
  const cnyStr = `¥${cny >= 1 ? cny.toFixed(2) : cny >= 0.01 ? cny.toFixed(3) : cny.toFixed(4)}`
  if (mode === 'usd') return usdStr
  if (mode === 'cny') return cnyStr
  return `${usdStr} · ${cnyStr}`
}

function formatDurationMs(ms: number | undefined): string {
  if (!ms || ms <= 0) return '—'
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`
  return `${Math.round(ms)}ms`
}

function csvEscape(value: string | number): string {
  const s = String(value)
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

function downloadCsvFile(filename: string, content: string): void {
  const blob = new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function pricingSourceLabel(source: 'custom' | 'builtin' | 'local' | 'unknown'): string {
  if (source === 'custom') return '自定义单价'
  if (source === 'local') return '本机免费'
  if (source === 'builtin') return '参考价'
  return '未定价'
}

export const AiTokenCalculatorTab: React.FC<AiTokenCalculatorTabProps> = ({
  aiConfig,
  usage,
  usageDays,
  loadingUsage,
  onUsageDaysChange,
  onRefreshUsage,
  onConfigUpdated,
  onToast
}) => {
  const confirm = useConfirm()
  const [currencyMode, setCurrencyMode] = useState<CurrencyMode>('both')
  const [usdRateDraft, setUsdRateDraft] = useState(String(USD_TO_CNY_DEFAULT))
  const [budgetDraft, setBudgetDraft] = useState(
    aiConfig?.features?.monthlyBudgetUsd ? String(aiConfig.features.monthlyBudgetUsd) : ''
  )
  const [recentOpen, setRecentOpen] = useState(false)
  const [hoveredDay, setHoveredDay] = useState<{
    date: string
    requests: number
    promptTokens: number
    completionTokens: number
    totalTokens: number
    estimatedCostUsd: number
  } | null>(null)

  // Calculator state
  const [calcText, setCalcText] = useState(SAMPLE_ESTIMATE_TEXT)
  const [outputPerTurn, setOutputPerTurn] = useState('1200')
  const [calcTurns, setCalcTurns] = useState('1')
  const [dailyCalls, setDailyCalls] = useState('10')

  // Note loader popover inside Calculator
  const [notePickerOpen, setNotePickerOpen] = useState(false)
  const [notePickerAnchor, setNotePickerAnchor] = useState<HTMLElement | null>(null)
  const [noteQuery, setNoteQuery] = useState('')
  const [noteResults, setNoteResults] = useState<NoteSummary[]>([])
  const [loadingNotes, setLoadingNotes] = useState(false)

  // Custom pricing editor state
  const [priceModelDraft, setPriceModelDraft] = useState('')
  const [priceInDraft, setPriceInDraft] = useState('')
  const [priceOutDraft, setPriceOutDraft] = useState('')

  useEffect(() => {
    setBudgetDraft(
      aiConfig?.features?.monthlyBudgetUsd ? String(aiConfig.features.monthlyBudgetUsd) : ''
    )
  }, [aiConfig?.features?.monthlyBudgetUsd])

  useEffect(() => {
    if (!notePickerOpen) return
    let alive = true
    setLoadingNotes(true)
    const timer = window.setTimeout(() => {
      const q = noteQuery.trim()
      const load = async () => {
        try {
          if (!q && window.api?.listNotes) {
            const list = await window.api.listNotes({
              sortBy: 'updated_at',
              sortDir: 'desc',
              limit: 20
            })
            if (alive) setNoteResults(list.filter((n) => !n.isLocked && !n.isDeleted))
          } else if (q && window.api?.searchNotes) {
            const hits = await window.api.searchNotes(q, { limit: 20 })
            if (alive) {
              setNoteResults(hits.map((h) => h.note).filter((n) => !n.isLocked && !n.isDeleted))
            }
          }
        } catch {
          if (alive) setNoteResults([])
        } finally {
          if (alive) setLoadingNotes(false)
        }
      }
      void load()
    }, 120)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [notePickerOpen, noteQuery])

  const usdRate = useMemo(() => {
    const n = Number(usdRateDraft)
    return Number.isFinite(n) && n > 0 ? n : USD_TO_CNY_DEFAULT
  }, [usdRateDraft])

  const customPricing = aiConfig?.features?.modelPricing

  const configuredModels = useMemo(() => {
    const set = new Set<string>()
    if (aiConfig?.model?.trim()) set.add(aiConfig.model.trim())
    for (const p of aiConfig?.profiles ?? []) {
      if (p.model?.trim()) set.add(p.model.trim())
      for (const m of p.savedModels ?? []) {
        if (m?.trim()) set.add(m.trim())
      }
    }
    return set
  }, [aiConfig?.model, aiConfig?.profiles])

  // Real usage metrics
  const totalReq = usage?.totalRequests ?? 0
  const failedReq = usage?.failedRequests ?? 0
  const successRate =
    totalReq > 0 ? Math.round(((totalReq - failedReq) / totalReq) * 1000) / 10 : 100
  const totalPromptTok = usage?.totalPromptTokens ?? 0
  const totalCompletionTok = usage?.totalCompletionTokens ?? 0
  const totalTok = usage?.totalTokens ?? 0
  const promptPct = totalTok > 0 ? Math.round((totalPromptTok / totalTok) * 100) : 50
  const monthlyBudget = aiConfig?.features?.monthlyBudgetUsd
  const totalCostUsd = usage?.estimatedCostUsd ?? 0
  const budgetPct =
    monthlyBudget && monthlyBudget > 0 ? Math.min(100, Math.round((totalCostUsd / monthlyBudget) * 100)) : 0
  const budgetExceeded = Boolean(monthlyBudget && totalCostUsd > monthlyBudget)

  const dailySeries = useMemo(() => (usage?.byDay ?? []).slice(-30), [usage?.byDay])
  const maxDayTokens = useMemo(
    () => Math.max(1, ...dailySeries.map((d) => d.totalTokens)),
    [dailySeries]
  )

  // Interactive calculator computation (deferred so typing stays 60fps even on huge notes)
  const deferredCalcText = useDeferredValue(calcText)
  const textStats = useMemo(() => analyzeTextTokens(deferredCalcText), [deferredCalcText])
  const parsedOutPerTurn = Math.max(50, Number(outputPerTurn) || 0)
  const parsedTurns = Math.max(1, Math.min(50, Number(calcTurns) || 1))
  const parsedDailyCalls = Math.max(1, Math.min(5000, Number(dailyCalls) || 1))

  const simulation = useMemo(
    () =>
      simulateMultiTurnTokens({
        inputTokens: textStats.tokens,
        outputTokensPerTurn: parsedOutPerTurn,
        turns: parsedTurns
      }),
    [parsedOutPerTurn, parsedTurns, textStats.tokens]
  )

  const comparisonRows = useMemo(() => {
    const names = Array.from(
      new Set([...Array.from(configuredModels), ...BENCHMARK_MODELS])
    )
    return names
      .map((model) => {
        const est = estimateCostWithDefaults(
          model,
          simulation.totalPromptTokens,
          simulation.totalCompletionTokens,
          customPricing
        )
        const ctxWindow = getModelContextWindow(model)
        const ctxPct = Math.round((simulation.peakContextTokens / ctxWindow) * 100)
        const dailyUsd = est.costUsd * parsedDailyCalls
        const monthlyUsd = dailyUsd * 30
        const isConfiguredModel = configuredModels.has(model)
        return {
          model,
          isConfiguredModel,
          source: est.source,
          ctxWindow,
          ctxPct,
          overflow: simulation.peakContextTokens > ctxWindow,
          singleUsd: est.costUsd,
          dailyUsd,
          monthlyUsd
        }
      })
      .sort((a, b) => {
        if (a.isConfiguredModel !== b.isConfiguredModel) {
          return a.isConfiguredModel ? -1 : 1
        }
        return a.singleUsd - b.singleUsd
      })
  }, [configuredModels, customPricing, parsedDailyCalls, simulation])

  const handleSaveBudget = async () => {
    if (!window.api?.updateAiConfig) return
    const val = Number(budgetDraft)
    const next = await window.api.updateAiConfig({
      features: {
        monthlyBudgetUsd: Number.isFinite(val) && val > 0 ? val : undefined
      }
    })
    onConfigUpdated(next)
    onToast?.(
      Number.isFinite(val) && val > 0 ? `已设置月度预算 $${val}` : '已取消月度预算限制',
      'success'
    )
  }

  const handleExportCsv = () => {
    if (!usage) return
    const lines: string[] = [
      '类型,日期或模型,功能或输入Tokens,输出Tokens,总Tokens,预估费用USD,预估费用CNY'
    ]
    for (const m of usage.byModel) {
      lines.push(
        [
          '按模型汇总',
          m.model,
          m.promptTokens,
          m.completionTokens,
          m.totalTokens,
          m.estimatedCostUsd.toFixed(6),
          (m.estimatedCostUsd * usdRate).toFixed(4)
        ]
          .map(csvEscape)
          .join(',')
      )
    }
    for (const d of usage.byDay ?? []) {
      lines.push(
        [
          '每日统计',
          d.date,
          d.promptTokens,
          d.completionTokens,
          d.totalTokens,
          d.estimatedCostUsd.toFixed(6),
          (d.estimatedCostUsd * usdRate).toFixed(4)
        ]
          .map(csvEscape)
          .join(',')
      )
    }
    for (const e of usage.recentEntries ?? []) {
      const c = estimateCostWithDefaults(e.model, e.promptTokens, e.completionTokens, customPricing).costUsd
      lines.push(
        [
          formatDateTime(e.ts),
          e.model,
          `${formatCapabilityLabel(e.capability)} (入 ${e.promptTokens})`,
          e.completionTokens,
          e.totalTokens,
          c.toFixed(6),
          (c * usdRate).toFixed(4)
        ]
          .map(csvEscape)
          .join(',')
      )
    }
    downloadCsvFile(`markvault-ai-usage-${usageDays}d.csv`, lines.join('\n'))
    onToast?.('已导出 Token 统计 CSV 报表', 'success')
  }

  const handleClearUsage = async () => {
    const ok = await confirm({
      title: '清空本地 AI 用量账本？',
      message: '将删除 `.local/ai-usage-*.jsonl` 中保存的所有调用记录，不影响笔记或模型配置，且无法恢复。',
      confirmText: '确认清空',
      cancelText: '取消',
      destructive: true
    })
    if (!ok) return
    await aiClient.clearUsage()
    onRefreshUsage()
    onToast?.('已清空本地 Token 用量记录', 'success')
  }

  const handleSaveCustomPrice = async (e: React.FormEvent) => {
    e.preventDefault()
    const key = priceModelDraft.trim()
    const inVal = Number(priceInDraft)
    const outVal = Number(priceOutDraft)
    if (!key) {
      onToast?.('请输入模型名称或匹配前缀', 'info')
      return
    }
    if (!Number.isFinite(inVal) || inVal < 0 || !Number.isFinite(outVal) || outVal < 0) {
      onToast?.('请输入有效的每百万 Token 单价（非负数字）', 'error')
      return
    }
    const nextPricing: Record<string, AiModelPricing> = {
      ...(customPricing ?? {}),
      [key]: { inputPerMillion: inVal, outputPerMillion: outVal }
    }
    const updated = await window.api.updateAiConfig({
      features: { modelPricing: nextPricing }
    })
    onConfigUpdated(updated)
    setPriceModelDraft('')
    setPriceInDraft('')
    setPriceOutDraft('')
    onRefreshUsage()
    onToast?.(`已保存模型「${key}」自定义单价`, 'success')
  }

  const handleDeleteCustomPrice = async (modelKey: string) => {
    const nextPricing: Record<string, AiModelPricing> = { ...(customPricing ?? {}) }
    delete nextPricing[modelKey]
    const updated = await window.api.updateAiConfig({
      features: { modelPricing: nextPricing }
    })
    onConfigUpdated(updated)
    onRefreshUsage()
    onToast?.(`已移除「${modelKey}」自定义单价`, 'info')
  }

  const handleLoadNoteForCalc = async (summary: NoteSummary) => {
    if (summary.isLocked) return
    try {
      const note = await window.api?.getNote?.(summary.id)
      if (!note || note.isLocked) {
        onToast?.('无法读取该笔记（可能已加密）', 'info')
        return
      }
      setCalcText(note.contentMd || note.title || '')
      setNotePickerOpen(false)
      onToast?.(`已载入《${note.title || '无标题笔记'}》到计算器`, 'success')
    } catch {
      onToast?.('读取笔记内容失败', 'error')
    }
  }

  const quickPriceCandidates = useMemo(() => {
    const list = new Set<string>(Array.from(configuredModels))
    for (const m of usage?.byModel ?? []) {
      if (m.model) list.add(m.model)
    }
    return Array.from(list).slice(0, 8)
  }, [configuredModels, usage?.byModel])

  const customPricingEntries = useMemo(
    () => Object.entries(customPricing ?? {}),
    [customPricing]
  )

  return (
    <div className="space-y-5">
      {/* Section A: Real Usage Analytics */}
      <section className="mv-codex-stage rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} />
              <h2 className="text-headline font-semibold text-primary">Token 真实消耗账本</h2>
              {budgetExceeded && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-warning-soft text-warning text-micro font-medium">
                  <AlertTriangle className="w-3 h-3" strokeWidth={2} />
                  已超月度预算
                </span>
              )}
            </div>
            <p className="text-caption text-tertiary">
              本地账本实时统计输入/输出 Tokens、调用分布与参考/自定义价格估算（不同步云端）
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl<'7' | '30' | '90' | '365'>
              size="sm"
              value={String(usageDays) as '7' | '30' | '90' | '365'}
              onChange={(v) => onUsageDaysChange(Number(v))}
              options={[
                { value: '7', label: '7 天' },
                { value: '30', label: '30 天' },
                { value: '90', label: '90 天' },
                { value: '365', label: '全年' }
              ]}
            />
            <SegmentedControl<CurrencyMode>
              size="sm"
              value={currencyMode}
              onChange={setCurrencyMode}
              options={[
                { value: 'both', label: '双币' },
                { value: 'usd', label: 'USD' },
                { value: 'cny', label: 'CNY' }
              ]}
            />
            <Button
              size="xs"
              variant="plain"
              loading={loadingUsage}
              icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={onRefreshUsage}
            >
              刷新
            </Button>
            <Button
              size="xs"
              variant="secondary"
              disabled={!usage || usage.totalRequests === 0}
              icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={handleExportCsv}
            >
              导出 CSV
            </Button>
            {usage && usage.totalRequests > 0 && (
              <Button
                size="xs"
                variant="danger"
                icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => void handleClearUsage()}
              >
                清空记录
              </Button>
            )}
          </div>
        </div>

        {/* 4 Summary KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-hairline bg-subtle/40 px-4 py-3 space-y-1">
            <div className="text-caption text-tertiary">总调用次数</div>
            <div className="text-title font-semibold text-primary tabular-nums">
              {totalReq.toLocaleString()}
            </div>
            <div className="text-micro text-tertiary tabular-nums">
              成功率 {successRate}%{failedReq > 0 ? ` · ${failedReq} 次失败` : ''}
            </div>
          </div>

          <div className="rounded-xl border border-hairline bg-subtle/40 px-4 py-3 space-y-1.5">
            <div className="text-caption text-tertiary">累计 Token 消耗</div>
            <div className="text-title font-semibold text-primary tabular-nums">
              {formatTokenCount(totalTok)}
            </div>
            <div className="space-y-1">
              <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden flex">
                <div
                  className="h-full bg-accent"
                  style={{ width: `${promptPct}%` }}
                />
                <div
                  className="h-full bg-ink/60"
                  style={{ width: `${100 - promptPct}%` }}
                />
              </div>
              <div className="text-micro text-tertiary tabular-nums">
                入 {formatTokenCount(totalPromptTok)} · 出 {formatTokenCount(totalCompletionTok)}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-hairline bg-subtle/40 px-4 py-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption text-tertiary">预估累计费用</span>
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  value={budgetDraft}
                  onChange={(e) => setBudgetDraft(e.target.value)}
                  onBlur={() => void handleSaveBudget()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveBudget()
                  }}
                  aria-label="月度预算美元上限"
                  placeholder="预算$"
                  className="mv-field w-14 h-5 px-1.5 rounded-sm border border-separator bg-window text-micro text-primary text-right tabular-nums focus:outline-none focus:border-accent"
                />
              </div>
            </div>
            <div className="text-title font-semibold text-primary tabular-nums truncate">
              {formatCurrencyValue(totalCostUsd, currencyMode, usdRate)}
            </div>
            {monthlyBudget && monthlyBudget > 0 ? (
              <div className="space-y-1">
                <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden">
                  <div
                    className={`h-full ${budgetExceeded ? 'bg-danger' : 'bg-success'}`}
                    style={{ width: `${budgetPct}%` }}
                  />
                </div>
                <div className="text-micro text-tertiary tabular-nums">
                  已用月度预算 ${monthlyBudget} 的 {budgetPct}%
                </div>
              </div>
            ) : (
              <div className="text-micro text-tertiary">支持输入 USD 月度预算上限</div>
            )}
          </div>

          <div className="rounded-xl border border-hairline bg-subtle/40 px-4 py-3 space-y-1">
            <div className="text-caption text-tertiary">平均响应耗时</div>
            <div className="text-title font-semibold text-primary tabular-nums">
              {formatDurationMs(usage?.avgElapsedMs)}
            </div>
            <div className="text-micro text-tertiary tabular-nums">
              覆盖 {usage?.byModel.length ?? 0} 个模型 · {usage?.bySurface?.length ?? 0} 个入口
            </div>
          </div>
        </div>

        {/* Daily Token Trend Bar Chart */}
        {dailySeries.length > 0 && (
          <div className="rounded-xl border border-hairline bg-window p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-caption">
              <span className="font-medium text-secondary">每日消耗趋势</span>
              <span className="text-micro text-tertiary tabular-nums truncate">
                {hoveredDay
                  ? `${hoveredDay.date} · ${hoveredDay.requests} 次 · 入 ${formatTokenCount(hoveredDay.promptTokens)} / 出 ${formatTokenCount(hoveredDay.completionTokens)} · ${formatCurrencyValue(hoveredDay.estimatedCostUsd, currencyMode, usdRate)}`
                  : `最近 ${dailySeries.length} 个活跃日`}
              </span>
            </div>
            <div
              onMouseLeave={() => setHoveredDay(null)}
              className="h-24 flex items-end gap-1 pt-2"
            >
              {dailySeries.map((day) => {
                const heightPct = Math.max(8, Math.round((day.totalTokens / maxDayTokens) * 100))
                const isHovered = hoveredDay?.date === day.date
                return (
                  <div
                    key={day.date}
                    onMouseEnter={() => setHoveredDay(day)}
                    className="flex-1 min-w-0 h-full flex flex-col justify-end items-center group cursor-default"
                  >
                    <div
                      className={`w-full max-w-6 rounded-t-sm transition-colors ${
                        isHovered ? 'bg-accent' : 'bg-accent/60 group-hover:bg-accent'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                )
              })}
            </div>
            <div className="flex items-center justify-between text-micro text-tertiary tabular-nums">
              <span>{dailySeries[0]?.date}</span>
              <span>{dailySeries[dailySeries.length - 1]?.date}</span>
            </div>
          </div>
        )}

        {/* By-Model & By-Capability/Surface Breakdown */}
        {totalReq > 0 ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-hairline bg-window overflow-hidden">
              <div className="px-3.5 py-2 border-b border-hairline text-caption font-semibold text-secondary">
                按模型统计
              </div>
              <div className="divide-y divide-hairline">
                {(usage?.byModel ?? []).map((m) => {
                  const info = estimateCostWithDefaults(
                    m.model,
                    m.promptTokens,
                    m.completionTokens,
                    customPricing
                  )
                  const sharePct = totalTok > 0 ? Math.round((m.totalTokens / totalTok) * 100) : 0
                  return (
                    <div key={m.model} className="px-3.5 py-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono text-caption font-medium text-primary truncate">
                            {m.model}
                          </span>
                          <span className="px-1.5 py-px rounded-sm bg-subtle text-micro text-tertiary shrink-0">
                            {pricingSourceLabel(info.source)}
                          </span>
                        </div>
                        <span className="text-caption font-medium text-primary tabular-nums shrink-0">
                          {formatCurrencyValue(m.estimatedCostUsd, currencyMode, usdRate)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-micro text-tertiary tabular-nums">
                        <span>
                          {m.requests} 次 · 入 {formatTokenCount(m.promptTokens)} / 出{' '}
                          {formatTokenCount(m.completionTokens)}
                        </span>
                        <span>
                          {formatTokenCount(m.totalTokens)} ({sharePct}%)
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="rounded-xl border border-hairline bg-window p-3.5 space-y-3">
              <div className="text-caption font-semibold text-secondary">按功能与使用入口</div>
              <div className="space-y-2">
                {(usage?.byCapability ?? []).slice(0, 7).map((c) => {
                  const pct = totalTok > 0 ? Math.max(4, Math.round((c.totalTokens / totalTok) * 100)) : 0
                  return (
                    <div key={c.capability} className="space-y-1">
                      <div className="flex items-center justify-between text-caption">
                        <span className="text-primary">{formatCapabilityLabel(c.capability)}</span>
                        <span className="text-tertiary tabular-nums">
                          {c.requests} 次 · {formatTokenCount(c.totalTokens)}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-subtle overflow-hidden">
                        <div className="h-full bg-ink/70" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  )
                })}
              </div>
              {(usage?.bySurface?.length ?? 0) > 0 && (
                <div className="pt-2 border-t border-hairline flex flex-wrap gap-1.5">
                  {usage!.bySurface!.map((s) => (
                    <span
                      key={s.surface}
                      className="px-2 py-0.5 rounded-full bg-subtle text-micro text-secondary tabular-nums"
                    >
                      {formatSurfaceLabel(s.surface)} · {s.requests} 次
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-hairline bg-subtle/30 px-4 py-6 text-center text-caption text-tertiary">
            近 {usageDays} 天暂无 AI 调用账本记录；开始对话或运行 AI 扩展后将自动记录真实消耗。
          </div>
        )}

        {/* Collapsible Recent Ledger Entries */}
        {(usage?.recentEntries?.length ?? 0) > 0 && (
          <div className="rounded-xl border border-hairline bg-window overflow-hidden">
            <button
              type="button"
              data-composite-row
              onClick={() => setRecentOpen((v) => !v)}
              className="w-full px-3.5 py-2 flex items-center justify-between text-caption font-medium text-secondary hover:bg-subtle/50 transition-colors"
            >
              <span>最近调用明细（{usage!.recentEntries!.length} 条）</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${recentOpen ? 'rotate-180' : ''}`}
                strokeWidth={1.75}
              />
            </button>
            {recentOpen && (
              <div className="border-t border-hairline divide-y divide-hairline max-h-64 overflow-y-auto mv-thin-scroll">
                {usage!.recentEntries!.slice(0, 20).map((entry, i) => {
                  const est = estimateCostWithDefaults(
                    entry.model,
                    entry.promptTokens,
                    entry.completionTokens,
                    customPricing
                  ).costUsd
                  return (
                    <div
                      key={`${entry.ts}-${i}`}
                      className="px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-micro tabular-nums"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          aria-hidden="true"
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            entry.ok ? 'bg-success' : 'bg-danger'
                          }`}
                        />
                        <span className="text-tertiary">{formatDateTime(entry.ts)}</span>
                        <span className="text-primary font-medium truncate">
                          {formatCapabilityLabel(entry.capability)}
                        </span>
                        <span className="font-mono text-secondary truncate">{entry.model}</span>
                      </div>
                      <div className="flex items-center gap-2.5 text-tertiary shrink-0">
                        <span>
                          入 {entry.promptTokens} / 出 {entry.completionTokens}
                        </span>
                        <span>{formatDurationMs(entry.elapsedMs)}</span>
                        <span className="text-primary font-medium">
                          {formatCurrencyValue(est, currencyMode, usdRate)}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Section B: Interactive Token & Multi-Model Cost Calculator */}
      <section className="mv-codex-stage rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Calculator className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} />
              <h2 className="text-headline font-semibold text-primary">Token 估算与多模型费用计算器</h2>
            </div>
            <p className="text-caption text-tertiary">
              粘贴文本或直接载入笔记，实时估算上下文大小、多轮对话膨胀量及各模型单次/日/月费用对比
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-micro text-tertiary">USD→CNY 汇率</span>
            <input
              type="text"
              value={usdRateDraft}
              onChange={(e) => setUsdRateDraft(e.target.value)}
              aria-label="美元兑换人民币汇率"
              className="mv-field w-16 h-6 px-2 rounded-md border border-separator bg-window text-caption text-primary text-right tabular-nums focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Text Input & Simulation Parameters */}
          <div className="lg:col-span-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-caption font-semibold text-secondary">输入样本文本</span>
              <div className="flex items-center gap-1">
                <Button
                  size="xs"
                  variant="secondary"
                  icon={<BookOpen className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={(e) => {
                    setNotePickerAnchor(e.currentTarget)
                    setNotePickerOpen((v) => !v)
                  }}
                >
                  载入笔记计算
                </Button>
                <Button
                  size="xs"
                  variant="plain"
                  icon={<Wand2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => setCalcText(SAMPLE_ESTIMATE_TEXT)}
                >
                  示例
                </Button>
                {calcText && (
                  <Button
                    size="xs"
                    variant="plain"
                    onClick={() => setCalcText('')}
                  >
                    清空
                  </Button>
                )}
              </div>
            </div>

            <textarea
              rows={7}
              value={calcText}
              onChange={(e) => setCalcText(e.target.value)}
              placeholder="在此粘贴任意笔记正文、代码、系统提示词或合同文档，即时计算 Token 与费用…"
              className="w-full resize-none rounded-xl border border-separator bg-window px-3 py-2.5 text-caption text-primary placeholder:text-tertiary leading-relaxed focus:outline-none focus:border-accent/60 select-text mv-thin-scroll"
            />

            {/* Live text stats bar */}
            <div className="rounded-xl bg-subtle/50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-micro tabular-nums">
              <div className="flex flex-wrap items-center gap-2 text-tertiary">
                <span>{textStats.chars} 字符</span>
                <span>·</span>
                <span>{textStats.cjkChars} 中文</span>
                <span>·</span>
                <span>{textStats.latinWords} 英文词</span>
                <span>·</span>
                <span>{textStats.lines} 行</span>
              </div>
              <span className="font-semibold text-accent">
                估算输入 {formatTokenCount(textStats.tokens)} tok
              </span>
            </div>

            {/* Scenario parameters */}
            <div className="rounded-xl border border-hairline bg-window p-3 space-y-2.5">
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label className="text-micro font-medium text-secondary block">
                    单轮输出 Tokens
                  </label>
                  <TextField
                    controlSize="sm"
                    value={outputPerTurn}
                    onChange={(e) => setOutputPerTurn(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-micro font-medium text-secondary block">
                    对话轮数
                  </label>
                  <TextField
                    controlSize="sm"
                    value={calcTurns}
                    onChange={(e) => setCalcTurns(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-micro font-medium text-secondary block">
                    每天执行次数
                  </label>
                  <TextField
                    controlSize="sm"
                    value={dailyCalls}
                    onChange={(e) => setDailyCalls(e.target.value)}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-hairline text-micro text-tertiary tabular-nums">
                <span>
                  {parsedTurns > 1
                    ? `${parsedTurns} 轮累计：入 ${formatTokenCount(simulation.totalPromptTokens)} · 出 ${formatTokenCount(simulation.totalCompletionTokens)}`
                    : `单轮总计：入 ${formatTokenCount(simulation.totalPromptTokens)} · 出 ${formatTokenCount(simulation.totalCompletionTokens)}`}
                </span>
                <span className="font-medium text-primary">
                  峰值上下文 {formatTokenCount(simulation.peakContextTokens)} tok
                </span>
              </div>
            </div>
          </div>

          {/* Right: Multi-Model Cost & Context Comparison Table */}
          <div className="lg:col-span-7 rounded-xl border border-hairline bg-window overflow-hidden flex flex-col">
            <div className="px-3.5 py-2 border-b border-hairline flex items-center justify-between gap-2 text-caption">
              <span className="font-semibold text-secondary flex items-center gap-1.5">
                <Gauge className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                <span>主流模型与已配档案费用对比</span>
              </span>
              <span className="text-micro text-tertiary tabular-nums">
                合计 {formatTokenCount(simulation.totalTokens)} tok / 次 · {parsedDailyCalls} 次/天
              </span>
            </div>
            <div className="flex-1 min-h-0 overflow-x-auto mv-thin-scroll">
              <table className="w-full text-left border-collapse text-caption">
                <thead className="sticky top-0 z-10 bg-chrome/90 backdrop-blur-sm">
                  <tr className="border-b border-separator text-micro text-tertiary">
                    <th className="py-2 px-3 font-medium">模型</th>
                    <th className="py-2 px-2 font-medium text-right">窗口占用</th>
                    <th className="py-2 px-2 font-medium text-right">单次费用</th>
                    <th className="py-2 px-2 font-medium text-right">日预估</th>
                    <th className="py-2 px-3 font-medium text-right">30天月费</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline tabular-nums">
                  {comparisonRows.map((row) => (
                    <tr key={row.model} className="hover:bg-subtle/40 transition-colors">
                      <td className="py-2 px-3">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono text-caption font-medium text-primary truncate">
                            {row.model}
                          </span>
                          {row.isConfiguredModel && (
                            <span className="px-1.5 py-px rounded-sm bg-accent-soft text-accent text-micro shrink-0">
                              已配
                            </span>
                          )}
                          {row.source === 'custom' && (
                            <span className="px-1.5 py-px rounded-sm bg-subtle text-secondary text-micro shrink-0">
                              自定义价
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <span className="w-10 h-1 rounded-full bg-subtle overflow-hidden shrink-0">
                            <span
                              className={`block h-full rounded-full ${
                                row.overflow
                                  ? 'bg-danger'
                                  : row.ctxPct >= 75
                                    ? 'bg-warning'
                                    : 'bg-accent'
                              }`}
                              style={{ width: `${Math.max(4, Math.min(100, row.ctxPct))}%` }}
                            />
                          </span>
                          <span
                            className={`inline-flex items-center px-1.5 py-px rounded-sm text-micro ${
                              row.overflow
                                ? 'bg-danger-soft text-danger font-medium'
                                : row.ctxPct >= 75
                                  ? 'bg-warning-soft text-warning font-medium'
                                  : 'text-tertiary'
                            }`}
                          >
                            {row.overflow ? '超窗' : `${Math.max(1, row.ctxPct)}%`} /{' '}
                            {formatTokenCount(row.ctxWindow)}
                          </span>
                        </div>
                      </td>
                      <td className="py-2 px-2 text-right text-secondary">
                        {row.source === 'local'
                          ? '本机免费'
                          : formatCurrencyValue(row.singleUsd, currencyMode, usdRate)}
                      </td>
                      <td className="py-2 px-2 text-right text-secondary">
                        {row.source === 'local'
                          ? '$0'
                          : formatCurrencyValue(row.dailyUsd, currencyMode, usdRate)}
                      </td>
                      <td className="py-2 px-3 text-right font-medium text-primary">
                        {row.source === 'local'
                          ? '$0'
                          : formatCurrencyValue(row.monthlyUsd, currencyMode, usdRate)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* Section C: Custom Model Pricing Overrides */}
      <section className="mv-codex-stage rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Coins className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} />
              <h2 className="text-footnote font-semibold text-primary">自定义模型单价配置（USD / 百万 Tokens）</h2>
            </div>
            <p className="text-micro text-tertiary">
              中转站、私有部署或特殊折扣模型可在此覆盖内置参考价，保存后实时更新账本与计算器
            </p>
          </div>
        </div>

        {quickPriceCandidates.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-micro text-tertiary">快速填入已配/用过模型：</span>
            {quickPriceCandidates.map((m) => (
              <button
                key={m}
                type="button"
                data-composite-row
                onClick={() => {
                  const builtin = Object.entries(DEFAULT_AI_MODEL_PRICING).find(([k]) =>
                    m.toLowerCase().includes(k.toLowerCase())
                  )?.[1]
                  const existing = customPricing?.[m]
                  setPriceModelDraft(m)
                  setPriceInDraft(String(existing?.inputPerMillion ?? builtin?.inputPerMillion ?? 0.5))
                  setPriceOutDraft(String(existing?.outputPerMillion ?? builtin?.outputPerMillion ?? 2.0))
                }}
                className="mv-codex-starter px-2 py-0.5 rounded-full text-micro text-secondary hover:text-primary font-mono"
              >
                + {m}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={(e) => void handleSaveCustomPrice(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
          <div className="sm:col-span-5 space-y-1">
            <label className="text-micro text-secondary block">模型名称或匹配前缀</label>
            <TextField
              controlSize="sm"
              placeholder="例如 deepseek-chat 或 gpt-5"
              value={priceModelDraft}
              onChange={(e) => setPriceModelDraft(e.target.value)}
            />
          </div>
          <div className="sm:col-span-3 space-y-1">
            <label className="text-micro text-secondary block">输入 $/1M Tokens</label>
            <TextField
              controlSize="sm"
              placeholder="0.27"
              value={priceInDraft}
              onChange={(e) => setPriceInDraft(e.target.value)}
            />
          </div>
          <div className="sm:col-span-3 space-y-1">
            <label className="text-micro text-secondary block">输出 $/1M Tokens</label>
            <TextField
              controlSize="sm"
              placeholder="1.10"
              value={priceOutDraft}
              onChange={(e) => setPriceOutDraft(e.target.value)}
            />
          </div>
          <div className="sm:col-span-1">
            <Button
              type="submit"
              size="sm"
              variant="primary"
              className="w-full"
              icon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
            >
              保存
            </Button>
          </div>
        </form>

        {customPricingEntries.length > 0 && (
          <div className="rounded-xl border border-hairline bg-window divide-y divide-hairline">
            {customPricingEntries.map(([modelKey, p]) => (
              <div
                key={modelKey}
                className="px-3.5 py-2 flex items-center justify-between gap-2 text-caption"
              >
                <span className="font-mono font-medium text-primary truncate">{modelKey}</span>
                <div className="flex items-center gap-3 shrink-0 tabular-nums">
                  <span className="text-tertiary">
                    入 ${p.inputPerMillion}/M · 出 ${p.outputPerMillion}/M
                  </span>
                  <IconButton
                    size="xs"
                    label={`移除 ${modelKey} 单价`}
                    onClick={() => void handleDeleteCustomPrice(modelKey)}
                  >
                    <Trash2 className="w-3.5 h-3.5 text-danger" strokeWidth={1.75} />
                  </IconButton>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Note Picker Popover for Calculator */}
      <Popover
        open={notePickerOpen}
        anchorEl={notePickerAnchor}
        align="left"
        widthClass="w-80"
        label="选择笔记载入计算"
        onClose={() => setNotePickerOpen(false)}
      >
        <div className="p-2.5 space-y-2">
          <SearchField
            value={noteQuery}
            onValueChange={setNoteQuery}
            placeholder="搜索未加密笔记…"
            aria-label="搜索要计算 Token 的笔记"
            className="h-7 text-caption"
          />
          <div className="max-h-60 overflow-y-auto mv-thin-scroll space-y-1">
            {loadingNotes ? (
              <div className="py-4 text-center text-caption text-tertiary">正在读取笔记列表…</div>
            ) : noteResults.length === 0 ? (
              <div className="py-4 text-center text-caption text-tertiary">暂无可用笔记</div>
            ) : (
              noteResults.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  data-composite-row
                  onClick={() => void handleLoadNoteForCalc(n)}
                  className="w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-subtle/70 transition-colors space-y-0.5"
                >
                  <div className="text-caption font-medium text-primary truncate">
                    {n.title || '无标题笔记'}
                  </div>
                  {n.summary && <div className="text-micro text-tertiary truncate">{n.summary}</div>}
                </button>
              ))
            )}
          </div>
        </div>
      </Popover>
    </div>
  )
}

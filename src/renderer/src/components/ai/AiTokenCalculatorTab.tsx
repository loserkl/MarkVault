import React, { useDeferredValue, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  Calculator,
  ChevronDown,
  Download,
  MoreHorizontal,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2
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
  EmptyState,
  IconButton,
  MenuItem,
  MenuSeparator,
  Popover,
  PortalMenu,
  SearchField,
  SegmentedControl,
  Sheet,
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
  'write.chat': '自由对话',
  'write.polish': '润色文采',
  'write.concise': '精简提炼',
  'write.translate': '中英翻译',
  'write.continue': '续写灵感',
  'write.summary': '提炼摘要',
  'write.meeting': '会议纪要',
  'write.explain': '深度解读',
  'write.tasks': '提取待办',
  'write.outline': '生成大纲',
  'write.expand': '扩写细化',
  'write.rewrite': '重写改写',
  'write.mindmap': '思维导图',
  'write.sequence': '时序图',
  'write.critique': '批判审校',
  'write.feynman': '费曼讲解',
  'write.brainstorm': '头脑风暴',
  'write.flashcards': '记忆闪卡',
  'write.social-post': '社媒文案',
  'write.email': '专业邮件',
  'write.code-explain': '代码解读',
  'write.sql-gen': 'SQL 生成',
  'write.compare-notes': '多篇对比',
  'write.flowchart': '流程图',
  'write.ghost': '幽灵补全',
  'write.title-tags-auto': '标题与标签建议',
  'kb.ask': '知识库问答',
  'kb.embed': '知识库索引',
  'daily.review': '今日回顾',
  'daily.weekly': '七日总结',
  'agent.workspace': '笔记操作',
  'plugin.ai-builder': '制作工具',
  'plugin.ai-builder-test': '工具试跑'
}

const SAMPLE_ESTIMATE_TEXT = `# 季度项目复盘示例

本季度完成了三项重点工作：
1. 引入多模型路由，将轻量润色与标题建议分流至性价比模型，复杂分析交由推理模型处理。
2. 支持按需制作本地单页工具，并提供版本回溯与一键分享包导出。
3. 笔记与历史对话本地优先保存，加锁隐私笔记默认不参与检索与上下文读取。

下一步将评估各模型的上下文占用与月度费用预算。`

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
  if (cap.startsWith('plugin.ai:')) return '自定义工具'
  return cap
}

function formatUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return '$0.00'
  return `$${usd >= 1 ? usd.toFixed(2) : usd >= 0.01 ? usd.toFixed(3) : usd.toFixed(4)}`
}

function formatCny(usd: number, rate: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return '¥0.00'
  const cny = usd * rate
  return `¥${cny >= 1 ? cny.toFixed(2) : cny >= 0.01 ? cny.toFixed(3) : cny.toFixed(4)}`
}

function formatCurrencyValue(usd: number, mode: CurrencyMode, rate: number): string {
  if (mode === 'cny') return formatCny(usd, rate)
  if (mode === 'usd') return formatUsd(usd)
  if (!Number.isFinite(usd) || usd <= 0) return '$0.00'
  return `${formatUsd(usd)} · ${formatCny(usd, rate)}`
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
  if (source === 'custom') return '自定义价'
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
  const [estimatorOpen, setEstimatorOpen] = useState(false)
  const [pricingOpen, setPricingOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const [moreMenuAnchor, setMoreMenuAnchor] = useState<HTMLElement | null>(null)
  const [hoveredDay, setHoveredDay] = useState<{
    date: string
    requests: number
    promptTokens: number
    completionTokens: number
    totalTokens: number
    estimatedCostUsd: number
  } | null>(null)

  // Calculator state (inside on-demand Sheet)
  const [calcText, setCalcText] = useState(SAMPLE_ESTIMATE_TEXT)
  const [outputPerTurn, setOutputPerTurn] = useState('1200')
  const [calcTurns, setCalcTurns] = useState('1')
  const [dailyCalls, setDailyCalls] = useState('10')

  // Note loader popover inside Calculator Sheet
  const [notePickerOpen, setNotePickerOpen] = useState(false)
  const [notePickerAnchor, setNotePickerAnchor] = useState<HTMLElement | null>(null)
  const [noteQuery, setNoteQuery] = useState('')
  const [noteResults, setNoteResults] = useState<NoteSummary[]>([])
  const [loadingNotes, setLoadingNotes] = useState(false)

  // Custom pricing editor state (inside Budget & Pricing Sheet)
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
    monthlyBudget && monthlyBudget > 0
      ? Math.min(100, Math.round((totalCostUsd / monthlyBudget) * 100))
      : 0
  const budgetExceeded = Boolean(monthlyBudget && totalCostUsd > monthlyBudget)

  const dailySeries = useMemo(() => (usage?.byDay ?? []).slice(-30), [usage?.byDay])
  const useRequestsFallback = totalTok === 0 && totalReq > 0
  const maxDayMetric = useMemo(
    () =>
      Math.max(
        1,
        ...dailySeries.map((d) => (useRequestsFallback ? d.requests : d.totalTokens))
      ),
    [dailySeries, useRequestsFallback]
  )

  // Aggregate capabilities by display label so multiple plugin.ai:* or chat aliases never duplicate
  const aggregatedCapabilities = useMemo(() => {
    const map = new Map<string, { label: string; requests: number; totalTokens: number }>()
    for (const c of usage?.byCapability ?? []) {
      const label = formatCapabilityLabel(c.capability)
      const existing = map.get(label)
      if (existing) {
        existing.requests += c.requests
        existing.totalTokens += c.totalTokens
      } else {
        map.set(label, {
          label,
          requests: c.requests,
          totalTokens: c.totalTokens
        })
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (useRequestsFallback) return b.requests - a.requests
      if (b.totalTokens !== a.totalTokens) return b.totalTokens - a.totalTokens
      return b.requests - a.requests
    })
  }, [usage?.byCapability, useRequestsFallback])

  const firstUnpricedModel = useMemo(() => {
    for (const m of usage?.byModel ?? []) {
      const info = estimateCostWithDefaults(
        m.model,
        m.promptTokens,
        m.completionTokens,
        customPricing
      )
      if (info.source === 'unknown') return m.model
    }
    return null
  }, [customPricing, usage?.byModel])

  // Interactive calculator computation (only active when estimator Sheet is open)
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

  const prefillModelPrice = (modelName: string) => {
    const builtin = Object.entries(DEFAULT_AI_MODEL_PRICING).find(([k]) =>
      modelName.toLowerCase().includes(k.toLowerCase())
    )?.[1]
    const existing = customPricing?.[modelName]
    setPriceModelDraft(modelName)
    setPriceInDraft(String(existing?.inputPerMillion ?? builtin?.inputPerMillion ?? 0.5))
    setPriceOutDraft(String(existing?.outputPerMillion ?? builtin?.outputPerMillion ?? 2.0))
  }

  const handleSaveBudget = async () => {
    if (!window.api?.updateAiConfig) return
    const val = Number(budgetDraft)
    const next = await window.api.updateAiConfig({
      features: {
        monthlyBudgetUsd: Number.isFinite(val) && val > 0 ? val : undefined
      }
    })
    onConfigUpdated(next)
  }

  const handleExportCsv = () => {
    if (!usage) return
    const lines: string[] = [
      '类型,日期或模型,用途或输入Tokens,输出Tokens,总Tokens,预估费用USD,预估费用CNY'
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
      const c = estimateCostWithDefaults(
        e.model,
        e.promptTokens,
        e.completionTokens,
        customPricing
      ).costUsd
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
  }

  const handleClearUsage = async () => {
    const ok = await confirm({
      title: '清空本地用量记录？',
      message: '将删除本地保存的所有调用记录，不影响笔记或模型配置，且无法恢复。',
      confirmText: '确认清空',
      cancelText: '取消',
      destructive: true
    })
    if (!ok) return
    await aiClient.clearUsage()
    onRefreshUsage()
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
  }

  const handleDeleteCustomPrice = async (modelKey: string) => {
    const nextPricing: Record<string, AiModelPricing> = { ...(customPricing ?? {}) }
    delete nextPricing[modelKey]
    const updated = await window.api.updateAiConfig({
      features: { modelPricing: nextPricing }
    })
    onConfigUpdated(updated)
    onRefreshUsage()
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

  const primaryCostText =
    currencyMode === 'cny' ? formatCny(totalCostUsd, usdRate) : formatUsd(totalCostUsd)

  return (
    <div className="max-w-5xl mx-auto px-6 py-6 space-y-5">
      {/* Calm Single-Row Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <h2 className="text-headline font-semibold text-primary">用量概览</h2>
          {budgetExceeded && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-warning-soft text-warning text-micro font-medium">
              <AlertTriangle className="w-3 h-3" strokeWidth={2} />
              已超月度预算
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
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
          <Button
            size="xs"
            variant="secondary"
            icon={<Calculator className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => setEstimatorOpen(true)}
          >
            费用估算
          </Button>
          <IconButton
            size="sm"
            label="更多操作"
            onClick={(e) => {
              setMoreMenuAnchor(e.currentTarget)
              setMoreMenuOpen((v) => !v)
            }}
          >
            <MoreHorizontal className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
        </div>
      </div>

      {/* Single Authoritative 4-Card KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="mv-card px-5 py-4 flex flex-col justify-between gap-2">
          <div className="text-caption text-tertiary">调用次数</div>
          <div className="text-title font-semibold tracking-[-0.02em] text-primary tabular-nums">
            {totalReq.toLocaleString()}
          </div>
          <div className="text-micro text-tertiary tabular-nums">
            {totalReq > 0
              ? `成功率 ${successRate}%${failedReq > 0 ? ` · ${failedReq} 次失败` : ''}`
              : `近 ${usageDays} 天无记录`}
          </div>
        </div>

        <div className="mv-card px-5 py-4 flex flex-col justify-between gap-2">
          <div className="text-caption text-tertiary">累计 Tokens</div>
          <div
            className={`text-title font-semibold tracking-[-0.02em] tabular-nums ${
              useRequestsFallback ? 'text-tertiary' : 'text-primary'
            }`}
          >
            {useRequestsFallback ? '—' : formatTokenCount(totalTok)}
          </div>
          {useRequestsFallback ? (
            <div className="text-micro text-tertiary">接口未返回 Token 用量</div>
          ) : (
            <div className="space-y-1.5">
              <div className="h-1 w-full rounded-full bg-subtle overflow-hidden flex">
                <div className="h-full bg-ink/80" style={{ width: `${promptPct}%` }} />
                <div className="h-full bg-ink/30" style={{ width: `${100 - promptPct}%` }} />
              </div>
              <div className="text-micro text-tertiary tabular-nums">
                入 {formatTokenCount(totalPromptTok)} · 出 {formatTokenCount(totalCompletionTok)}
              </div>
            </div>
          )}
        </div>

        <div className="mv-card px-5 py-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-caption text-tertiary">预估费用</span>
            <button
              type="button"
              data-composite-row
              onClick={() => setPricingOpen(true)}
              className="text-micro text-tertiary hover:text-primary transition-colors"
            >
              {monthlyBudget && monthlyBudget > 0 ? `预算 $${monthlyBudget}` : '设预算'}
            </button>
          </div>
          <div className="text-title font-semibold tracking-[-0.02em] text-primary tabular-nums truncate">
            {primaryCostText}
          </div>
          {monthlyBudget && monthlyBudget > 0 ? (
            <div className="space-y-1.5">
              <div className="h-1 w-full rounded-full bg-subtle overflow-hidden">
                <div
                  className={`h-full ${budgetExceeded ? 'bg-danger' : 'bg-ink/80'}`}
                  style={{ width: `${budgetPct}%` }}
                />
              </div>
              <div className="text-micro text-tertiary tabular-nums">
                已用 {budgetPct}%
                {currencyMode === 'both' ? ` · 约 ${formatCny(totalCostUsd, usdRate)}` : ''}
              </div>
            </div>
          ) : (
            <div className="text-micro text-tertiary tabular-nums">
              {currencyMode === 'both' ? `约 ${formatCny(totalCostUsd, usdRate)}` : '按本地记录估算'}
            </div>
          )}
        </div>

        <div className="mv-card px-5 py-4 flex flex-col justify-between gap-2">
          <div className="text-caption text-tertiary">平均耗时</div>
          <div className="text-title font-semibold tracking-[-0.02em] text-primary tabular-nums">
            {formatDurationMs(usage?.avgElapsedMs)}
          </div>
          <div className="text-micro text-tertiary tabular-nums">
            {(usage?.byModel.length ?? 0) > 0
              ? `使用 ${usage?.byModel.length} 个模型`
              : '仅本地统计'}
          </div>
        </div>
      </div>

      {/* Main Analytics: Spacious Daily Trend + Balanced 2-Column Breakdown */}
      {totalReq > 0 ? (
        <>
          {dailySeries.length > 0 && (
            <section className="mv-card p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-footnote font-semibold text-primary">
                  {useRequestsFallback ? '每日调用趋势' : '每日 Token 趋势'}
                </h3>
                <span className="text-caption text-tertiary tabular-nums truncate">
                  {hoveredDay
                    ? `${hoveredDay.date} · ${hoveredDay.requests} 次${
                        hoveredDay.totalTokens > 0
                          ? ` · ${formatTokenCount(hoveredDay.totalTokens)} tok`
                          : ''
                      }`
                    : `近 ${dailySeries.length} 个活跃日`}
                </span>
              </div>

              <div
                onMouseLeave={() => setHoveredDay(null)}
                className="h-36 flex items-end justify-around gap-3 pt-4 pb-1 border-b border-hairline"
              >
                {dailySeries.map((day) => {
                  const metric = useRequestsFallback ? day.requests : day.totalTokens
                  const heightPct =
                    metric > 0 ? Math.max(12, Math.round((metric / maxDayMetric) * 100)) : 5
                  const isHovered = hoveredDay?.date === day.date
                  const showInlineMeta = dailySeries.length <= 12
                  return (
                    <div
                      key={day.date}
                      onMouseEnter={() => setHoveredDay(day)}
                      className="flex-1 min-w-0 h-full flex flex-col justify-end items-center gap-1.5 group cursor-default"
                    >
                      {showInlineMeta && (
                        <span
                          className={`text-micro tabular-nums transition-colors ${
                            isHovered ? 'text-primary font-medium' : 'text-tertiary'
                          }`}
                        >
                          {useRequestsFallback
                            ? `${day.requests}`
                            : formatTokenCount(day.totalTokens)}
                        </span>
                      )}
                      <div
                        className={`w-full ${
                          dailySeries.length <= 6 ? 'max-w-10' : 'max-w-6'
                        } rounded-t-md transition-colors ${
                          isHovered ? 'bg-accent/80' : 'bg-ink/70 group-hover:bg-accent/80'
                        }`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                  )
                })}
              </div>

              {dailySeries.length <= 12 ? (
                <div className="flex items-center justify-around gap-3 text-micro text-tertiary tabular-nums">
                  {dailySeries.map((day) => (
                    <span key={day.date} className="flex-1 text-center truncate">
                      {day.date.slice(5)}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="flex items-center justify-between text-micro text-tertiary tabular-nums">
                  <span>{dailySeries[0]?.date}</span>
                  <span>{dailySeries[dailySeries.length - 1]?.date}</span>
                </div>
              )}
            </section>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Left Card: By Model */}
            <section className="mv-card p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-baseline gap-2">
                  <h3 className="text-footnote font-semibold text-primary">按模型</h3>
                  <span className="text-micro text-tertiary tabular-nums">
                    {usage?.byModel.length ?? 0} 个
                  </span>
                </div>
                {firstUnpricedModel && (
                  <button
                    type="button"
                    data-composite-row
                    onClick={() => {
                      prefillModelPrice(firstUnpricedModel)
                      setPricingOpen(true)
                    }}
                    className="text-micro text-accent hover:underline"
                  >
                    补全单价
                  </button>
                )}
              </div>

              <div className="space-y-3.5">
                {(usage?.byModel ?? []).map((m) => {
                  const info = estimateCostWithDefaults(
                    m.model,
                    m.promptTokens,
                    m.completionTokens,
                    customPricing
                  )
                  const sharePct = useRequestsFallback
                    ? totalReq > 0
                      ? Math.round((m.requests / totalReq) * 100)
                      : 0
                    : totalTok > 0
                      ? Math.round((m.totalTokens / totalTok) * 100)
                      : 0
                  return (
                    <div key={m.model} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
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
                      <div className="h-1.5 rounded-full bg-subtle overflow-hidden">
                        <div
                          className="h-full rounded-full bg-ink/70"
                          style={{ width: `${Math.max(4, sharePct)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2 text-micro text-tertiary tabular-nums">
                        <span>
                          {m.requests} 次
                          {m.totalTokens > 0
                            ? ` · 入 ${formatTokenCount(m.promptTokens)} / 出 ${formatTokenCount(m.completionTokens)}`
                            : ''}
                        </span>
                        <span>
                          {useRequestsFallback
                            ? `${sharePct}%`
                            : `${formatTokenCount(m.totalTokens)} · ${sharePct}%`}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>

            {/* Right Card: By Purpose (Aggregated — Zero Duplicate Labels) */}
            <section className="mv-card p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-footnote font-semibold text-primary">按用途</h3>
                <span className="text-micro text-tertiary">
                  {useRequestsFallback ? '按调用占比' : '按 Token 占比'}
                </span>
              </div>

              <div className="space-y-3.5">
                {aggregatedCapabilities.slice(0, 6).map((c) => {
                  const pct = useRequestsFallback
                    ? totalReq > 0
                      ? Math.round((c.requests / totalReq) * 100)
                      : 0
                    : totalTok > 0
                      ? Math.round((c.totalTokens / totalTok) * 100)
                      : 0
                  return (
                    <div key={c.label} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-caption">
                        <span className="text-primary font-medium truncate">{c.label}</span>
                        <span className="text-tertiary tabular-nums shrink-0">
                          {c.requests} 次
                          {c.totalTokens > 0
                            ? ` · ${formatTokenCount(c.totalTokens)}`
                            : ` · ${pct}%`}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-subtle overflow-hidden">
                        <div
                          className="h-full rounded-full bg-ink/70"
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          </div>
        </>
      ) : (
        <div className="mv-card py-12 px-6">
          <EmptyState
            compact
            icon={<Calculator className="w-5 h-5" strokeWidth={1.75} />}
            title={`近 ${usageDays} 天暂无调用记录`}
            description="在笔记对话或工具中使用 AI 后，调用次数与估算费用会自动汇总在这里。"
          />
        </div>
      )}

      {/* Collapsible Recent Ledger Card */}
      {(usage?.recentEntries?.length ?? 0) > 0 && (
        <section className="mv-card overflow-hidden">
          <button
            type="button"
            data-composite-row
            onClick={() => setRecentOpen((v) => !v)}
            className="w-full px-5 py-3.5 flex items-center justify-between text-footnote font-medium text-primary hover:bg-subtle/40 transition-colors"
          >
            <span>最近调用明细（{usage!.recentEntries!.length}）</span>
            <ChevronDown
              className={`w-4 h-4 text-tertiary transition-transform ${recentOpen ? 'rotate-180' : ''}`}
              strokeWidth={1.75}
            />
          </button>
          {recentOpen && (
            <div className="border-t border-hairline divide-y divide-hairline max-h-72 overflow-y-auto mv-thin-scroll">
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
                    className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-caption tabular-nums hover:bg-subtle/30"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        aria-hidden="true"
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          entry.ok ? 'bg-success' : 'bg-danger'
                        }`}
                      />
                      <span className="text-micro text-tertiary">{formatDateTime(entry.ts)}</span>
                      <span className="text-primary font-medium truncate">
                        {formatCapabilityLabel(entry.capability)}
                      </span>
                      <span className="font-mono text-micro text-secondary truncate">
                        {entry.model}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-micro text-tertiary shrink-0">
                      {entry.totalTokens > 0 && (
                        <span>
                          入 {entry.promptTokens} / 出 {entry.completionTokens}
                        </span>
                      )}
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
        </section>
      )}

      {/* Overflow Actions Menu */}
      <PortalMenu
        open={moreMenuOpen}
        anchorEl={moreMenuAnchor}
        align="right"
        dialogLabel="用量统计操作菜单"
        onClose={() => setMoreMenuOpen(false)}
      >
        <MenuItem
          icon={<SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />}
          label="预算与单价设置…"
          onSelect={() => setPricingOpen(true)}
        />
        <MenuItem
          icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
          label={loadingUsage ? '正在刷新…' : '刷新统计'}
          disabled={loadingUsage}
          onSelect={onRefreshUsage}
        />
        <MenuItem
          icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
          label="导出 CSV 报表"
          disabled={!usage || usage.totalRequests === 0}
          onSelect={handleExportCsv}
        />
        {usage && usage.totalRequests > 0 && (
          <>
            <MenuSeparator />
            <MenuItem
              danger
              icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="清空本地记录"
              onSelect={() => void handleClearUsage()}
            />
          </>
        )}
      </PortalMenu>

      {/* On-Demand Cost Estimator Sheet */}
      <Sheet
        open={estimatorOpen}
        onClose={() => setEstimatorOpen(false)}
        size="xl"
        title="费用估算"
        subtitle="粘贴文本或载入笔记，对比各模型的上下文占比与预估费用"
      >
        <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Text Input & Parameters */}
          <div className="lg:col-span-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-caption font-medium text-secondary">样本文本</span>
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
                  载入笔记
                </Button>
                <Button
                  size="xs"
                  variant="plain"
                  onClick={() => setCalcText(SAMPLE_ESTIMATE_TEXT)}
                >
                  示例
                </Button>
                {calcText && (
                  <Button size="xs" variant="plain" onClick={() => setCalcText('')}>
                    清空
                  </Button>
                )}
              </div>
            </div>

            <textarea
              rows={8}
              value={calcText}
              onChange={(e) => setCalcText(e.target.value)}
              placeholder="粘贴文本、代码或提示词，实时估算 Token 与费用…"
              className="w-full resize-none rounded-lg border border-separator bg-window px-3 py-2.5 text-caption text-primary placeholder:text-tertiary leading-relaxed focus:outline-none focus:border-accent/60 select-text mv-thin-scroll"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-micro tabular-nums text-tertiary">
              <span>
                {textStats.chars} 字 · {textStats.cjkChars} 中文 · {textStats.lines} 行
              </span>
              <span className="font-semibold text-primary">
                约 {formatTokenCount(textStats.tokens)} tok
              </span>
            </div>

            <div className="pt-3 border-t border-hairline space-y-2.5">
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label className="text-micro text-tertiary block">输出 Tokens</label>
                  <TextField
                    controlSize="sm"
                    value={outputPerTurn}
                    onChange={(e) => setOutputPerTurn(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-micro text-tertiary block">对话轮数</label>
                  <TextField
                    controlSize="sm"
                    value={calcTurns}
                    onChange={(e) => setCalcTurns(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-micro text-tertiary block">每天次数</label>
                  <TextField
                    controlSize="sm"
                    value={dailyCalls}
                    onChange={(e) => setDailyCalls(e.target.value)}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-micro text-tertiary tabular-nums">
                <span>
                  入 {formatTokenCount(simulation.totalPromptTokens)} · 出{' '}
                  {formatTokenCount(simulation.totalCompletionTokens)}
                </span>
                <span className="text-primary font-medium">
                  峰值上下文 {formatTokenCount(simulation.peakContextTokens)} tok
                </span>
              </div>
            </div>
          </div>

          {/* Right: Model Cost Comparison Table */}
          <div className="lg:col-span-7 rounded-xl border border-hairline bg-window overflow-hidden flex flex-col">
            <div className="px-4 py-2.5 border-b border-hairline bg-subtle/40 flex items-center justify-between gap-2 text-caption">
              <span className="font-medium text-secondary">模型费用对比</span>
              <span className="text-micro text-tertiary tabular-nums">
                {formatTokenCount(simulation.totalTokens)} tok / 次 · {parsedDailyCalls} 次/天
              </span>
            </div>
            <div className="flex-1 min-h-0 max-h-96 overflow-auto mv-thin-scroll">
              <table className="w-full text-left border-collapse text-caption">
                <thead>
                  <tr className="border-b border-hairline text-micro text-tertiary">
                    <th className="py-2 px-3.5 font-medium">模型</th>
                    <th className="py-2 px-2.5 font-medium text-right">上下文</th>
                    <th className="py-2 px-2.5 font-medium text-right">单次</th>
                    <th className="py-2 px-3.5 font-medium text-right">30 天</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline tabular-nums">
                  {comparisonRows.map((row) => (
                    <tr key={row.model} className="hover:bg-subtle/40 transition-colors">
                      <td className="py-2 px-3.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono text-caption font-medium text-primary truncate">
                            {row.model}
                          </span>
                          {row.isConfiguredModel && (
                            <span className="px-1.5 py-px rounded-sm bg-subtle text-primary text-micro font-medium shrink-0">
                              已配
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2 px-2.5 text-right">
                        <span
                          className={`text-micro ${
                            row.overflow
                              ? 'text-danger font-medium'
                              : row.ctxPct >= 75
                                ? 'text-warning font-medium'
                                : 'text-tertiary'
                          }`}
                        >
                          {row.overflow ? '超窗' : `${Math.max(1, row.ctxPct)}%`} /{' '}
                          {formatTokenCount(row.ctxWindow)}
                        </span>
                      </td>
                      <td className="py-2 px-2.5 text-right text-secondary">
                        {row.source === 'local'
                          ? '免费'
                          : formatCurrencyValue(row.singleUsd, currencyMode, usdRate)}
                      </td>
                      <td className="py-2 px-3.5 text-right font-medium text-primary">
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
      </Sheet>

      {/* On-Demand Budget & Custom Pricing Sheet */}
      <Sheet
        open={pricingOpen}
        onClose={() => setPricingOpen(false)}
        size="md"
        title="预算与单价设置"
        subtitle="配置月度预算上限、显示币种和自定义模型单价"
      >
        <div className="p-5 space-y-5">
          {/* Budget & Currency */}
          <div className="space-y-3">
            <h3 className="text-footnote font-semibold text-primary">预算与币种</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-micro text-tertiary block">月度预算上限 (USD)</label>
                <div className="flex items-center gap-2">
                  <TextField
                    controlSize="sm"
                    placeholder="不限制"
                    value={budgetDraft}
                    onChange={(e) => setBudgetDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSaveBudget()
                    }}
                  />
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => void handleSaveBudget()}
                  >
                    应用
                  </Button>
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-micro text-tertiary block">美元汇率 (USD → CNY)</label>
                <TextField
                  controlSize="sm"
                  value={usdRateDraft}
                  onChange={(e) => setUsdRateDraft(e.target.value)}
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-caption text-secondary">费用显示币种</span>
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
            </div>
          </div>

          {/* Custom Model Pricing */}
          <div className="pt-4 border-t border-hairline space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-footnote font-semibold text-primary">自定义模型单价</h3>
              <span className="text-micro text-tertiary">USD / 百万 Tokens</span>
            </div>

            {quickPriceCandidates.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {quickPriceCandidates.map((m) => (
                  <Button
                    key={m}
                    size="xs"
                    variant="plain"
                    className="font-mono text-tertiary hover:text-primary"
                    onClick={() => prefillModelPrice(m)}
                  >
                    + {m}
                  </Button>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => void handleSaveCustomPrice(e)}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
            >
              <div className="sm:col-span-5 space-y-1">
                <label className="text-micro text-tertiary block">模型名称或前缀</label>
                <TextField
                  controlSize="sm"
                  placeholder="如 gpt-5 / deepseek-chat"
                  value={priceModelDraft}
                  onChange={(e) => setPriceModelDraft(e.target.value)}
                />
              </div>
              <div className="sm:col-span-3 space-y-1">
                <label className="text-micro text-tertiary block">输入 $/1M</label>
                <TextField
                  controlSize="sm"
                  placeholder="0.27"
                  value={priceInDraft}
                  onChange={(e) => setPriceInDraft(e.target.value)}
                />
              </div>
              <div className="sm:col-span-3 space-y-1">
                <label className="text-micro text-tertiary block">输出 $/1M</label>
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
                />
              </div>
            </form>

            {customPricingEntries.length > 0 && (
              <div className="border-t border-hairline divide-y divide-hairline">
                {customPricingEntries.map(([modelKey, p]) => (
                  <div
                    key={modelKey}
                    className="py-2 flex items-center justify-between gap-2 text-caption"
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
          </div>
        </div>
      </Sheet>

      {/* Note Picker Popover for Estimator Sheet */}
      <Popover
        open={notePickerOpen}
        anchorEl={notePickerAnchor}
        align="left"
        widthClass="w-80"
        label="选择笔记载入估算"
        onClose={() => setNotePickerOpen(false)}
      >
        <div className="p-2.5 space-y-2">
          <SearchField
            value={noteQuery}
            onValueChange={setNoteQuery}
            placeholder="搜索未加密笔记…"
            aria-label="搜索要估算 Token 的笔记"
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
                  {n.summary && (
                    <div className="text-micro text-tertiary truncate">{n.summary}</div>
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      </Popover>
    </div>
  )
}

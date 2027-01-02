import React, { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  BarChart3,
  ChevronDown,
  Clock,
  Cpu,
  Download,
  MoreHorizontal,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Wallet
} from 'lucide-react'
import type { AiConfig, AiModelPricing, AiUsageSummary } from '@shared/types'
import {
  DEFAULT_AI_MODEL_PRICING,
  estimateCostWithDefaults,
  formatTokenCount,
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
  PortalMenu,
  SegmentedControl,
  Select,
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

interface TimelineDayPoint {
  date: string
  requests: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
  estimatedCostUsd: number
}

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
  'write.chart-svg': '数据图表',
  'write.deep-research': '深度综述',
  'media.generate-image': 'AI 生图',
  'media.svg-diagram': 'SVG 矢量图',
  'vision.ask': '带图提问',
  'vision.ocr-markdown': '图片转文档',
  'kb.ask': '知识库问答',
  'kb.embed': '知识库索引',
  'daily.review': '今日回顾',
  'daily.weekly': '七日总结',
  'agent.workspace': '笔记操作',
  'plugin.ai-builder': '制作工具',
  'plugin.ai-builder-test': '工具试跑'
}

function formatCapabilityLabel(cap: string): string {
  if (CAPABILITY_LABELS[cap]) return CAPABILITY_LABELS[cap]
  if (cap.startsWith('plugin.ai:')) return '自定义工具'
  return cap
}

function formatLocalYmd(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function parseYmd(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  if (!m) return null
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

function buildTimelineSeries(
  byDay: TimelineDayPoint[],
  usageDays: number
): TimelineDayPoint[] {
  if (byDay.length === 0) return []
  const byDateMap = new Map<string, TimelineDayPoint>()
  for (const d of byDay) {
    byDateMap.set(d.date, d)
  }

  const slotCount = usageDays <= 7 ? 7 : byDay.length > 14 ? Math.min(30, byDay.length) : 14
  if (byDay.length >= slotCount) {
    return byDay.slice(-slotCount)
  }

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const lastRecorded = parseYmd(byDay[byDay.length - 1].date)
  const anchor = lastRecorded && lastRecorded.getTime() > today.getTime() ? lastRecorded : today

  const series: TimelineDayPoint[] = []
  for (let offset = slotCount - 1; offset >= 0; offset--) {
    const dt = new Date(anchor)
    dt.setDate(anchor.getDate() - offset)
    const key = formatLocalYmd(dt)
    series.push(
      byDateMap.get(key) ?? {
        date: key,
        requests: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0
      }
    )
  }
  return series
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
  if (source === 'builtin') return '官方参考价'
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
  const [recentExpanded, setRecentExpanded] = useState(false)
  const [pricingOpen, setPricingOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const [moreMenuAnchor, setMoreMenuAnchor] = useState<HTMLElement | null>(null)
  const [hoveredDay, setHoveredDay] = useState<TimelineDayPoint | null>(null)

  // Custom pricing editor state (inside Budget & Pricing Sheet)
  const [priceModelDraft, setPriceModelDraft] = useState('')
  const [priceInDraft, setPriceInDraft] = useState('')
  const [priceOutDraft, setPriceOutDraft] = useState('')

  useEffect(() => {
    setBudgetDraft(
      aiConfig?.features?.monthlyBudgetUsd ? String(aiConfig.features.monthlyBudgetUsd) : ''
    )
  }, [aiConfig?.features?.monthlyBudgetUsd])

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
  const monthCostUsd = usage?.monthToDateCostUsd ?? 0
  const budgetPct =
    monthlyBudget && monthlyBudget > 0
      ? Math.round((monthCostUsd / monthlyBudget) * 100)
      : 0
  const budgetExceeded = Boolean(monthlyBudget && monthCostUsd > monthlyBudget)

  const activeDayCount = (usage?.byDay ?? []).filter((d) => d.requests > 0).length
  const timelineSeries = useMemo(
    () => buildTimelineSeries(usage?.byDay ?? [], usageDays),
    [usage?.byDay, usageDays]
  )
  const useRequestsFallback = totalTok === 0 && totalReq > 0
  // Only plot chart by tokens when every active day has token counts (avoids erasing older 0-token days)
  const chartByTokens =
    !useRequestsFallback &&
    timelineSeries.filter((d) => d.requests > 0).every((d) => d.totalTokens > 0)
  const maxDayMetric = useMemo(
    () =>
      Math.max(
        1,
        ...timelineSeries.map((d) => (chartByTokens ? d.totalTokens : d.requests))
      ),
    [timelineSeries, chartByTokens]
  )

  const peakDay = useMemo(() => {
    let best: TimelineDayPoint | null = null
    let bestVal = 0
    for (const d of timelineSeries) {
      const val = chartByTokens ? d.totalTokens : d.requests
      if (val > bestVal) {
        bestVal = val
        best = d
      }
    }
    return best
  }, [timelineSeries, chartByTokens])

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
    const items = Array.from(map.values())
    const allHaveTokens = !useRequestsFallback && items.every((item) => item.totalTokens > 0)
    return items.sort((a, b) => {
      if (!allHaveTokens) return b.requests - a.requests
      if (b.totalTokens !== a.totalTokens) return b.totalTokens - a.totalTokens
      return b.requests - a.requests
    })
  }, [usage?.byCapability, useRequestsFallback])

  const capBarsByTokens =
    !useRequestsFallback &&
    aggregatedCapabilities.length > 0 &&
    aggregatedCapabilities.every((c) => c.totalTokens > 0)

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

  const recentEntries = usage?.recentEntries ?? []
  const visibleRecentEntries = recentExpanded ? recentEntries.slice(0, 20) : recentEntries.slice(0, 5)

  return (
    <div className="w-full px-6 py-5 space-y-4">
      {/* Crisp Full-Width Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <h2 className="text-headline font-semibold text-primary">用量概览</h2>
          <span className="text-micro text-tertiary tabular-nums">
            近 {usageDays} 天 · 仅本地统计
          </span>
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

      {/* 4-Column Tactile KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="mv-card px-5 py-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-caption font-medium text-tertiary">调用次数</span>
            <span className="w-6 h-6 rounded-md bg-subtle/80 text-secondary inline-flex items-center justify-center shrink-0">
              <Activity className="w-3.5 h-3.5" strokeWidth={1.75} />
            </span>
          </div>
          <div className="text-display font-semibold tracking-[-0.02em] text-primary tabular-nums">
            {totalReq.toLocaleString()}
          </div>
          {totalReq > 0 ? (
            <div className="space-y-1.5">
              <div className="h-1 w-full rounded-full bg-subtle overflow-hidden flex">
                <div className="h-full bg-success/80" style={{ width: `${successRate}%` }} />
                {failedReq > 0 && (
                  <div className="h-full bg-danger/70" style={{ width: `${100 - successRate}%` }} />
                )}
              </div>
              <div className="text-micro text-tertiary tabular-nums">
                成功率 {successRate}%{failedReq > 0 ? ` · ${failedReq} 次失败` : ''}
              </div>
            </div>
          ) : (
            <div className="text-micro text-tertiary">近 {usageDays} 天暂无调用</div>
          )}
        </div>

        <div className="mv-card px-5 py-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-caption font-medium text-tertiary">累计 Tokens</span>
            <span className="w-6 h-6 rounded-md bg-subtle/80 text-secondary inline-flex items-center justify-center shrink-0">
              <Cpu className="w-3.5 h-3.5" strokeWidth={1.75} />
            </span>
          </div>
          <div
            className={`text-display font-semibold tracking-[-0.02em] tabular-nums ${
              useRequestsFallback ? 'text-tertiary' : 'text-primary'
            }`}
          >
            {useRequestsFallback ? '—' : formatTokenCount(totalTok)}
          </div>
          {useRequestsFallback ? (
            <div className="text-micro text-tertiary">历史记录未含 Token · 新对话起自动统计</div>
          ) : (
            <div className="space-y-1.5">
              <div className="h-1 w-full rounded-full bg-subtle overflow-hidden flex">
                <div className="h-full bg-accent/80" style={{ width: `${promptPct}%` }} />
                <div className="h-full bg-accent/30" style={{ width: `${100 - promptPct}%` }} />
              </div>
              <div className="text-micro text-tertiary tabular-nums">
                入 {formatTokenCount(totalPromptTok)} · 出 {formatTokenCount(totalCompletionTok)}
              </div>
            </div>
          )}
        </div>

        <div className="mv-card px-5 py-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-caption font-medium text-tertiary">预估费用</span>
            <button
              type="button"
              data-composite-row
              onClick={() => setPricingOpen(true)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-subtle/80 text-micro text-secondary hover:text-primary hover:bg-subtle transition-colors"
            >
              <Wallet className="w-3 h-3" strokeWidth={1.75} />
              <span>预算与单价</span>
            </button>
          </div>
          <div className="text-display font-semibold tracking-[-0.02em] text-primary tabular-nums truncate">
            {primaryCostText}
          </div>
          {monthlyBudget && monthlyBudget > 0 ? (
            <div className="space-y-1.5">
              <div className="h-1 w-full rounded-full bg-subtle overflow-hidden">
                <div
                  className={`h-full ${budgetExceeded ? 'bg-danger' : 'bg-accent/80'}`}
                  style={{ width: `${Math.min(100, budgetPct)}%` }}
                />
              </div>
              <div className="text-micro text-tertiary tabular-nums">
                本月预算已用 {budgetPct}%
                {currencyMode === 'both' ? ` · 约 ${formatCny(totalCostUsd, usdRate)}` : ''}
              </div>
            </div>
          ) : (
            <div className="text-micro text-tertiary tabular-nums">
              {currencyMode === 'both' ? `约 ${formatCny(totalCostUsd, usdRate)}` : '按本地记录估算'}
            </div>
          )}
        </div>

        <div className="mv-card px-5 py-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-caption font-medium text-tertiary">平均耗时</span>
            <span className="w-6 h-6 rounded-md bg-subtle/80 text-secondary inline-flex items-center justify-center shrink-0">
              <Clock className="w-3.5 h-3.5" strokeWidth={1.75} />
            </span>
          </div>
          <div className="text-display font-semibold tracking-[-0.02em] text-primary tabular-nums">
            {formatDurationMs(usage?.avgElapsedMs)}
          </div>
          <div className="text-micro text-tertiary tabular-nums">
            {(usage?.byModel.length ?? 0) > 0
              ? `${usage?.byModel.length} 个模型 · ${activeDayCount} 个活跃日`
              : '等待首次调用'}
          </div>
        </div>
      </div>

      {/* Main 12-Column Asymmetric Bento Analytics Row (Zero Wasted Voids) */}
      {totalReq > 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Left 7 Cols: Continuous Calendar Timeline Chart */}
          <section className="lg:col-span-7 mv-card p-5 flex flex-col justify-between gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h3 className="text-callout font-semibold text-primary">
                  {chartByTokens ? '每日 Token 趋势' : '每日调用趋势'}
                </h3>
                <div className="text-micro text-tertiary tabular-nums">
                  {hoveredDay
                    ? `${hoveredDay.date} · ${hoveredDay.requests} 次调用${
                        hoveredDay.totalTokens > 0
                          ? ` · ${formatTokenCount(hoveredDay.totalTokens)} tok`
                          : ''
                      }`
                    : `近 ${timelineSeries.length} 天时间线 · ${activeDayCount} 天有调用`}
                </div>
              </div>
              {peakDay && (
                <div className="px-2.5 py-1 rounded-lg bg-subtle/70 text-micro text-secondary tabular-nums">
                  峰值{' '}
                  <span className="font-semibold text-primary">
                    {chartByTokens
                      ? formatTokenCount(peakDay.totalTokens)
                      : `${peakDay.requests} 次`}
                  </span>{' '}
                  <span className="text-tertiary">({peakDay.date.slice(5)})</span>
                </div>
              )}
            </div>

            <div className="relative flex-1 min-h-56 flex flex-col justify-end">
              {/* Subtle Horizontal Y-Axis Reference Lines */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-3 bottom-7 flex flex-col justify-between"
              >
                <div className="flex items-center gap-2">
                  <span className="w-8 text-right text-micro text-tertiary/70 tabular-nums shrink-0">
                    {chartByTokens ? formatTokenCount(maxDayMetric) : maxDayMetric}
                  </span>
                  <div className="flex-1 border-t border-hairline" />
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-8 text-right text-micro text-tertiary/70 tabular-nums shrink-0">
                    {chartByTokens
                      ? formatTokenCount(Math.round(maxDayMetric / 2))
                      : Math.round(maxDayMetric / 2)}
                  </span>
                  <div className="flex-1 border-t border-hairline" />
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-8 text-right text-micro text-tertiary/70 tabular-nums shrink-0">
                    0
                  </span>
                  <div className="flex-1 border-t border-separator/80" />
                </div>
              </div>

              {/* Timeline Bars */}
              <div
                onMouseLeave={() => setHoveredDay(null)}
                className="relative z-10 pl-10 h-52 flex items-end gap-1.5 pt-6 pb-0.5"
              >
                {timelineSeries.map((day) => {
                  const metric = chartByTokens ? day.totalTokens : day.requests
                  const hasValue = metric > 0
                  const heightPct = hasValue
                    ? Math.max(10, Math.round((metric / maxDayMetric) * 100))
                    : 0
                  const isHovered = hoveredDay?.date === day.date
                  const isPeak = peakDay?.date === day.date
                  return (
                    <div
                      key={day.date}
                      onMouseEnter={() => setHoveredDay(day)}
                      className="flex-1 min-w-0 h-full flex flex-col justify-end items-center gap-1 group cursor-default"
                    >
                      {hasValue && (
                        <span
                          className={`text-micro tabular-nums transition-colors ${
                            isHovered || isPeak
                              ? 'text-primary font-semibold'
                              : 'text-tertiary'
                          }`}
                        >
                          {chartByTokens
                            ? formatTokenCount(day.totalTokens)
                            : `${day.requests}`}
                        </span>
                      )}
                      {hasValue ? (
                        <div
                          className={`w-full max-w-8 rounded-t-md transition-colors ${
                            isHovered
                              ? 'bg-accent'
                              : isPeak
                                ? 'bg-accent/80 group-hover:bg-accent'
                                : 'bg-accent/50 group-hover:bg-accent/80'
                          }`}
                          style={{ height: `${heightPct}%` }}
                        />
                      ) : (
                        <div
                          className={`w-full max-w-6 h-1 rounded-full transition-colors ${
                            isHovered ? 'bg-separator-strong' : 'bg-subtle'
                          }`}
                        />
                      )}
                    </div>
                  )
                })}
              </div>

              {/* Timeline X-Axis Labels */}
              <div className="pl-10 pt-2 flex items-center gap-1.5 text-micro text-tertiary tabular-nums">
                {timelineSeries.map((day, idx) => {
                  const showLabel =
                    timelineSeries.length <= 14 ||
                    idx === 0 ||
                    idx === timelineSeries.length - 1 ||
                    idx % 5 === 0
                  const hasValue = (chartByTokens ? day.totalTokens : day.requests) > 0
                  return (
                    <span
                      key={day.date}
                      className={`flex-1 text-center truncate ${
                        hoveredDay?.date === day.date || hasValue
                          ? 'text-secondary font-medium'
                          : 'text-tertiary/70'
                      }`}
                    >
                      {showLabel ? day.date.slice(5) : ''}
                    </span>
                  )
                })}
              </div>
            </div>

            {/* Compact Analytics Footer Strip */}
            <div className="pt-3 border-t border-hairline flex flex-wrap items-center justify-between gap-2 text-micro text-tertiary tabular-nums">
              <span>
                活跃日均{' '}
                <span className="text-secondary font-medium">
                  {activeDayCount > 0
                    ? chartByTokens
                      ? `${formatTokenCount(Math.round(totalTok / activeDayCount))} tok`
                      : `${Math.round((totalReq / activeDayCount) * 10) / 10} 次`
                    : '—'}
                </span>
              </span>
              <span>
                区间总计{' '}
                <span className="text-secondary font-medium">
                  {totalReq} 次{totalTok > 0 ? ` · ${formatTokenCount(totalTok)} tok` : ''}
                </span>
              </span>
            </div>
          </section>

          {/* Right 5 Cols: Compact Stacked Breakdown (Models + Purpose) */}
          <div className="lg:col-span-5 flex flex-col gap-4">
            {/* Compact Model Card — Fits Content Tightly, Zero Empty Void */}
            <section className="mv-card p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-baseline gap-2">
                  <h3 className="text-callout font-semibold text-primary">按模型</h3>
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
                    className="text-micro text-accent font-medium hover:underline"
                  >
                    补全单价
                  </button>
                )}
              </div>

              <div className="space-y-3">
                {(usage?.byModel ?? []).slice(0, 4).map((m, idx) => {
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
                          className={`h-full rounded-full ${idx === 0 ? 'bg-accent/80' : 'bg-ink/60'}`}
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

            {/* Purpose Breakdown Card — Fills Remaining Height Naturally */}
            <section className="mv-card p-5 space-y-3.5 flex-1 flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-callout font-semibold text-primary">按用途</h3>
                <span className="text-micro text-tertiary">
                  {capBarsByTokens ? '按 Token 占比' : '按调用占比'}
                </span>
              </div>

              <div className="space-y-3 flex-1">
                {aggregatedCapabilities.slice(0, 6).map((c, idx) => {
                  const pct = capBarsByTokens
                    ? totalTok > 0
                      ? Math.round((c.totalTokens / totalTok) * 100)
                      : 0
                    : totalReq > 0
                      ? Math.round((c.requests / totalReq) * 100)
                      : 0
                  return (
                    <div key={c.label} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-caption">
                        <span className="text-primary font-medium truncate">{c.label}</span>
                        <span className="text-tertiary tabular-nums shrink-0">
                          {c.requests} 次
                          {c.totalTokens > 0
                            ? ` · ${formatTokenCount(c.totalTokens)} tok`
                            : ` · ${pct}%`}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-subtle overflow-hidden">
                        <div
                          className={`h-full rounded-full ${idx === 0 ? 'bg-accent/80' : 'bg-ink/50'}`}
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          </div>
        </div>
      ) : (
        <div className="mv-card py-14 px-6">
          <EmptyState
            compact
            icon={<BarChart3 className="w-5 h-5" strokeWidth={1.75} />}
            title={`近 ${usageDays} 天暂无调用记录`}
            description="在笔记对话或工具中使用 AI 后，调用次数、趋势与费用会自动汇总在这里。"
          />
        </div>
      )}

      {/* Clean Full-Width Recent Calls Table Card (Latest 5 Visible, Expandable) */}
      {recentEntries.length > 0 && (
        <section className="mv-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-hairline flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <h3 className="text-callout font-semibold text-primary">最近调用</h3>
              <span className="text-micro text-tertiary tabular-nums">
                共 {recentEntries.length} 条
              </span>
            </div>
            {recentEntries.length > 5 && (
              <Button
                size="xs"
                variant="plain"
                onClick={() => setRecentExpanded((v) => !v)}
              >
                <span>{recentExpanded ? '收起' : `查看全部 ${Math.min(20, recentEntries.length)} 条`}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${recentExpanded ? 'rotate-180' : ''}`}
                  strokeWidth={1.75}
                />
              </Button>
            )}
          </div>

          <div className="overflow-x-auto mv-thin-scroll">
            <table className="w-full text-left border-collapse text-caption">
              <thead>
                <tr className="border-b border-hairline text-micro text-tertiary bg-subtle/30">
                  <th className="py-2 pl-5 pr-3 font-medium">时间</th>
                  <th className="py-2 px-3 font-medium">用途</th>
                  <th className="py-2 px-3 font-medium">模型</th>
                  <th className="py-2 px-3 font-medium text-right">Tokens</th>
                  <th className="py-2 px-3 font-medium text-right">耗时</th>
                  <th className="py-2 pl-3 pr-5 font-medium text-right">费用</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline tabular-nums">
                {visibleRecentEntries.map((entry, i) => {
                  const est = estimateCostWithDefaults(
                    entry.model,
                    entry.promptTokens,
                    entry.completionTokens,
                    customPricing
                  ).costUsd
                  return (
                    <tr
                      key={`${entry.ts}-${i}`}
                      className="hover:bg-subtle/30 transition-colors"
                    >
                      <td className="py-2.5 pl-5 pr-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span
                            aria-hidden="true"
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              entry.ok ? 'bg-success' : 'bg-danger'
                            }`}
                          />
                          <span className="text-micro text-tertiary">
                            {formatDateTime(entry.ts)}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-medium text-primary whitespace-nowrap">
                        {formatCapabilityLabel(entry.capability)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-micro text-secondary whitespace-nowrap">
                        {entry.model}
                      </td>
                      <td className="py-2.5 px-3 text-right text-micro text-tertiary whitespace-nowrap">
                        {entry.totalTokens > 0
                          ? `${formatTokenCount(entry.promptTokens)} / ${formatTokenCount(entry.completionTokens)}`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right text-micro text-tertiary whitespace-nowrap">
                        {formatDurationMs(entry.elapsedMs)}
                      </td>
                      <td className="py-2.5 pl-3 pr-5 text-right font-medium text-primary whitespace-nowrap">
                        {formatCurrencyValue(est, currencyMode, usdRate)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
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
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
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
              <span className="text-micro text-tertiary">
                官方模型已内置单价 · 别名可一键套用官方价
              </span>
            </div>

            <div className="space-y-1">
              <label className="text-micro text-tertiary block">按官方模型套用参考单价</label>
              <Select
                controlSize="sm"
                value=""
                onChange={(e) => {
                  const key = e.target.value
                  const entry = key ? DEFAULT_AI_MODEL_PRICING[key] : undefined
                  if (!entry) return
                  if (!priceModelDraft.trim()) setPriceModelDraft(key)
                  setPriceInDraft(String(entry.inputPerMillion))
                  setPriceOutDraft(String(entry.outputPerMillion))
                }}
              >
                <option value="">选择官方模型以填充单价（USD / 1M Tokens）…</option>
                {Object.entries(DEFAULT_AI_MODEL_PRICING).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.provider} · {v.label}（入 ${v.inputPerMillion} / 出 ${v.outputPerMillion}）
                  </option>
                ))}
              </Select>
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
    </div>
  )
}

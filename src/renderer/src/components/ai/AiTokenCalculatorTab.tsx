import React, { useDeferredValue, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  Download,
  Plus,
  RefreshCw,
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
  const useRequestsFallback = totalTok === 0 && totalReq > 0
  const maxDayMetric = useMemo(
    () =>
      Math.max(
        1,
        ...dailySeries.map((d) => (useRequestsFallback ? d.requests : d.totalTokens))
      ),
    [dailySeries, useRequestsFallback]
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
    <div className="w-full bg-window">
      {/* Section A: Flat Edge-to-Edge Usage Ledger */}
      <section className="border-b border-hairline">
        <div className="px-6 py-3.5 border-b border-hairline flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2 className="text-headline font-semibold text-primary">用量账本</h2>
            <span className="text-caption text-tertiary hidden sm:inline">仅本地记录</span>
            {budgetExceeded && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-warning-soft text-warning text-micro font-medium">
                <AlertTriangle className="w-3 h-3" strokeWidth={2} />
                已超预算
              </span>
            )}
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
                variant="plain"
                className="text-danger hover:text-danger"
                icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => void handleClearUsage()}
              >
                清空
              </Button>
            )}
          </div>
        </div>

        {/* Flush Hairline-Divided KPI Band (Zero Nested Boxes) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-hairline border-b border-hairline">
          <div className="px-6 py-4 space-y-1">
            <div className="text-caption text-tertiary">调用次数</div>
            <div className="text-title font-semibold tracking-[-0.02em] text-primary tabular-nums">
              {totalReq.toLocaleString()}
            </div>
            <div className="text-micro text-tertiary tabular-nums">
              成功率 {successRate}%{failedReq > 0 ? ` · ${failedReq} 次失败` : ''}
            </div>
          </div>

          <div className="px-6 py-4 space-y-1.5">
            <div className="text-caption text-tertiary">累计 Tokens</div>
            <div className="text-title font-semibold tracking-[-0.02em] text-primary tabular-nums">
              {formatTokenCount(totalTok)}
            </div>
            {useRequestsFallback ? (
              <div className="text-micro text-tertiary">接口未回传 usage · 按调用统计</div>
            ) : (
              <div className="space-y-1">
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

          <div className="px-6 py-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption text-tertiary">预估费用</span>
              <input
                type="text"
                value={budgetDraft}
                onChange={(e) => setBudgetDraft(e.target.value)}
                onBlur={() => void handleSaveBudget()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSaveBudget()
                }}
                aria-label="月度预算美元上限"
                placeholder="预算 $"
                className="mv-field w-14 h-5 px-1.5 rounded-sm border border-separator bg-window text-micro text-primary text-right tabular-nums focus:outline-none focus:border-accent"
              />
            </div>
            <div className="text-title font-semibold tracking-[-0.02em] text-primary tabular-nums truncate">
              {formatCurrencyValue(totalCostUsd, currencyMode, usdRate)}
            </div>
            {monthlyBudget && monthlyBudget > 0 ? (
              <div className="space-y-1">
                <div className="h-1 w-full rounded-full bg-subtle overflow-hidden">
                  <div
                    className={`h-full ${budgetExceeded ? 'bg-danger' : 'bg-ink/80'}`}
                    style={{ width: `${budgetPct}%` }}
                  />
                </div>
                <div className="text-micro text-tertiary tabular-nums">
                  月度预算 ${monthlyBudget} · 已用 {budgetPct}%
                </div>
              </div>
            ) : (
              <div className="text-micro text-tertiary">输入上限可开启预算提醒</div>
            )}
          </div>

          <div className="px-6 py-4 space-y-1">
            <div className="text-caption text-tertiary">平均耗时</div>
            <div className="text-title font-semibold tracking-[-0.02em] text-primary tabular-nums">
              {formatDurationMs(usage?.avgElapsedMs)}
            </div>
            <div className="text-micro text-tertiary tabular-nums">
              {usage?.byModel.length ?? 0} 个模型 · {usage?.bySurface?.length ?? 0} 个入口
            </div>
          </div>
        </div>

        {/* Full-Width Hairline-Split Analytics Row */}
        {totalReq > 0 ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-hairline">
            {dailySeries.length > 0 && (
              <div className="lg:col-span-2 xl:col-span-5 px-6 py-4 flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between gap-2 text-caption">
                  <span className="font-semibold text-primary">
                    {useRequestsFallback ? '每日调用' : '每日消耗'}
                  </span>
                  <span className="text-micro text-tertiary tabular-nums truncate">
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
                  className="relative h-36 flex items-end justify-around gap-2 pt-5 pb-1 border-b border-hairline"
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-hairline"
                  />
                  {dailySeries.map((day) => {
                    const metric = useRequestsFallback ? day.requests : day.totalTokens
                    const heightPct =
                      metric > 0 ? Math.max(14, Math.round((metric / maxDayMetric) * 100)) : 6
                    const isHovered = hoveredDay?.date === day.date
                    const showInlineMeta = dailySeries.length <= 10
                    return (
                      <div
                        key={day.date}
                        onMouseEnter={() => setHoveredDay(day)}
                        className="relative z-10 flex-1 min-w-0 h-full flex flex-col justify-end items-center gap-1 group cursor-default"
                      >
                        {showInlineMeta && (
                          <span
                            className={`text-micro tabular-nums transition-colors ${
                              isHovered ? 'text-primary font-medium' : 'text-tertiary'
                            }`}
                          >
                            {useRequestsFallback ? `${day.requests}` : formatTokenCount(day.totalTokens)}
                          </span>
                        )}
                        <div
                          className={`w-full ${
                            dailySeries.length <= 5 ? 'max-w-12' : 'max-w-7'
                          } rounded-t-sm transition-colors ${
                            isHovered ? 'bg-ink' : 'bg-ink/70 group-hover:bg-ink'
                          }`}
                          style={{ height: `${heightPct}%` }}
                        />
                      </div>
                    )
                  })}
                </div>

                {dailySeries.length <= 10 ? (
                  <div className="flex items-center justify-around gap-2 text-micro text-tertiary tabular-nums">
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
              </div>
            )}

            <div className="xl:col-span-3 px-6 py-4 flex flex-col gap-3">
              <div className="flex items-center justify-between text-caption">
                <span className="font-semibold text-primary">按模型</span>
                <span className="text-micro text-tertiary tabular-nums">
                  {usage?.byModel.length ?? 0} 个
                </span>
              </div>
              <div className="divide-y divide-hairline">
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
                    <div key={m.model} className="py-2.5 first:pt-0 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono text-caption font-medium text-primary truncate">
                            {m.model}
                          </span>
                          <span className="text-micro text-tertiary shrink-0">
                            {pricingSourceLabel(info.source)}
                          </span>
                        </div>
                        <span className="text-caption font-medium text-primary tabular-nums shrink-0">
                          {formatCurrencyValue(m.estimatedCostUsd, currencyMode, usdRate)}
                        </span>
                      </div>
                      <div className="h-1 rounded-full bg-subtle overflow-hidden">
                        <div
                          className="h-full bg-ink/70"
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
                            : `${formatTokenCount(m.totalTokens)} (${sharePct}%)`}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="xl:col-span-4 px-6 py-4 flex flex-col justify-between gap-3">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-caption">
                  <span className="font-semibold text-primary">按功能</span>
                  <span className="text-micro text-tertiary tabular-nums">
                    {useRequestsFallback ? '调用占比' : 'Token 占比'}
                  </span>
                </div>
                <div className="space-y-2.5">
                  {(usage?.byCapability ?? []).slice(0, 6).map((c) => {
                    const pct = useRequestsFallback
                      ? totalReq > 0
                        ? Math.max(4, Math.round((c.requests / totalReq) * 100))
                        : 0
                      : totalTok > 0
                        ? Math.max(4, Math.round((c.totalTokens / totalTok) * 100))
                        : 0
                    return (
                      <div key={c.capability} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-caption">
                          <span className="text-primary truncate">
                            {formatCapabilityLabel(c.capability)}
                          </span>
                          <span className="text-tertiary tabular-nums shrink-0">
                            {c.requests} 次
                            {c.totalTokens > 0
                              ? ` · ${formatTokenCount(c.totalTokens)}`
                              : ` · ${pct}%`}
                          </span>
                        </div>
                        <div className="h-1 rounded-full bg-subtle overflow-hidden">
                          <div
                            className="h-full bg-ink/70"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
              {(usage?.bySurface?.length ?? 0) > 0 && (
                <div className="pt-2.5 border-t border-hairline flex flex-wrap items-center gap-x-3 gap-y-1 text-micro text-tertiary tabular-nums">
                  {usage!.bySurface!.map((s) => (
                    <span key={s.surface}>
                      {formatSurfaceLabel(s.surface)} {s.requests} 次
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="px-6 py-8 text-center text-caption text-tertiary">
            近 {usageDays} 天暂无调用记录
          </div>
        )}

        {/* Flush Collapsible Ledger Entries */}
        {(usage?.recentEntries?.length ?? 0) > 0 && (
          <div className="border-t border-hairline">
            <button
              type="button"
              data-composite-row
              onClick={() => setRecentOpen((v) => !v)}
              className="w-full px-6 py-2.5 flex items-center justify-between text-caption font-medium text-secondary hover:bg-subtle/40 transition-colors"
            >
              <span>最近调用明细（{usage!.recentEntries!.length}）</span>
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
                      className="px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-micro tabular-nums hover:bg-subtle/30"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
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
                      <div className="flex items-center gap-3 text-tertiary shrink-0">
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

      {/* Section B: Flat Edge-to-Edge Cost Calculator */}
      <section className="px-6 py-5 border-b border-hairline space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-headline font-semibold text-primary">费用估算</h2>
          <div className="flex items-center gap-2">
            <span className="text-micro text-tertiary">USD→CNY</span>
            <input
              type="text"
              value={usdRateDraft}
              onChange={(e) => setUsdRateDraft(e.target.value)}
              aria-label="美元兑换人民币汇率"
              className="mv-field w-16 h-6 px-2 rounded-md border border-separator bg-window text-caption text-primary text-right tabular-nums focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Text Input & Simulation Parameters */}
          <div className="lg:col-span-4 space-y-3">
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

            <div className="pt-2 border-t border-hairline space-y-2.5">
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
                  <label className="text-micro text-tertiary block">轮数</label>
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
                  峰值 {formatTokenCount(simulation.peakContextTokens)} tok
                </span>
              </div>
            </div>
          </div>

          {/* Right: Clean Hairline Model Cost Comparison Table */}
          <div className="lg:col-span-8 rounded-lg border border-hairline bg-window overflow-hidden flex flex-col">
            <div className="px-3.5 py-2 border-b border-hairline bg-subtle/40 flex items-center justify-between gap-2 text-caption">
              <span className="font-medium text-secondary">模型费用对比</span>
              <span className="text-micro text-tertiary tabular-nums">
                {formatTokenCount(simulation.totalTokens)} tok / 次 · {parsedDailyCalls} 次/天
              </span>
            </div>
            <div className="flex-1 min-h-0 overflow-x-auto mv-thin-scroll">
              <table className="w-full text-left border-collapse text-caption">
                <thead>
                  <tr className="border-b border-hairline text-micro text-tertiary">
                    <th className="py-2 px-3.5 font-medium">模型</th>
                    <th className="py-2 px-2.5 font-medium text-right">上下文</th>
                    <th className="py-2 px-2.5 font-medium text-right">单次</th>
                    <th className="py-2 px-2.5 font-medium text-right">日估</th>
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
                          {row.source === 'custom' && (
                            <span className="text-micro text-tertiary shrink-0">自定义</span>
                          )}
                        </div>
                      </td>
                      <td className="py-2 px-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <span className="w-10 h-1 rounded-full bg-subtle overflow-hidden shrink-0">
                            <span
                              className={`block h-full rounded-full ${
                                row.overflow
                                  ? 'bg-danger'
                                  : row.ctxPct >= 75
                                    ? 'bg-warning'
                                    : 'bg-ink/60'
                              }`}
                              style={{ width: `${Math.max(4, Math.min(100, row.ctxPct))}%` }}
                            />
                          </span>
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
                        </div>
                      </td>
                      <td className="py-2 px-2.5 text-right text-secondary">
                        {row.source === 'local'
                          ? '免费'
                          : formatCurrencyValue(row.singleUsd, currencyMode, usdRate)}
                      </td>
                      <td className="py-2 px-2.5 text-right text-secondary">
                        {row.source === 'local'
                          ? '$0'
                          : formatCurrencyValue(row.dailyUsd, currencyMode, usdRate)}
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
      </section>

      {/* Section C: Flat Custom Model Pricing */}
      <section className="px-6 py-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-footnote font-semibold text-primary">自定义单价</h2>
            <span className="text-micro text-tertiary">USD / 百万 Tokens · 覆盖内置参考价</span>
          </div>
          {quickPriceCandidates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {quickPriceCandidates.map((m) => (
                <Button
                  key={m}
                  size="xs"
                  variant="plain"
                  className="font-mono text-tertiary hover:text-primary"
                  onClick={() => {
                    const builtin = Object.entries(DEFAULT_AI_MODEL_PRICING).find(([k]) =>
                      m.toLowerCase().includes(k.toLowerCase())
                    )?.[1]
                    const existing = customPricing?.[m]
                    setPriceModelDraft(m)
                    setPriceInDraft(String(existing?.inputPerMillion ?? builtin?.inputPerMillion ?? 0.5))
                    setPriceOutDraft(String(existing?.outputPerMillion ?? builtin?.outputPerMillion ?? 2.0))
                  }}
                >
                  + {m}
                </Button>
              ))}
            </div>
          )}
        </div>

        <form onSubmit={(e) => void handleSaveCustomPrice(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
          <div className="sm:col-span-5 space-y-1">
            <label className="text-micro text-tertiary block">模型名称或前缀</label>
            <TextField
              controlSize="sm"
              placeholder="如 deepseek-chat / gpt-5"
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
            >
              保存
            </Button>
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

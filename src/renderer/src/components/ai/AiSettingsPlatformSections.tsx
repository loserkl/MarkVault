import React, { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  Bot,
  Cpu,
  Database,
  Pause,
  Play,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  Zap
} from 'lucide-react'
import type {
  AiConfig,
  AiFeatureFlags,
  AiIndexStatus,
  AiModelTier,
  AiRoutingConfig,
  AiUsageSummary
} from '../../../../shared/types'
import { formatTokenCount } from '../../../../shared/ai/tokens'
import { aiClient, isAiConfigured } from '../../services/ai/aiClient'
import { Button, DropdownSelect, Switch, TextField } from '../../ui'

interface AiSettingsPlatformSectionsProps {
  aiConfig: AiConfig
  section?: 'all' | 'capabilities' | 'privacy'
  onConfigUpdated: (next: AiConfig) => void
  onOpenAiHub?: (tab?: 'overview' | 'tokens') => void
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

const TIER_ROWS: Array<{
  tier: AiModelTier
  label: string
  hint: string
}> = [
  { tier: 'main', label: '主力对话', hint: '侧栏问答、内联改写、知识库回答、周报与流程图' },
  { tier: 'fast', label: '快速模型', hint: '幽灵补全、精简/翻译、标题标签建议、提醒解析兜底' },
  { tier: 'reasoning', label: '深度推理', hint: '方案评审、SQL 优化、日志根因诊断' },
  { tier: 'vision', label: '多模态识图', hint: '截图问 AI、OCR 原图识别、正文图片提取表格' },
  { tier: 'embedding', label: '向量模型', hint: '语义知识库切块向量化与相关笔记推荐' }
]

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
  'agent.workspace': '助手操作'
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB'
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export const AiSettingsPlatformSections: React.FC<AiSettingsPlatformSectionsProps> = ({
  aiConfig,
  section = 'all',
  onConfigUpdated,
  onOpenAiHub,
  onToast
}) => {
  const configured = isAiConfigured(aiConfig)
  const features: AiFeatureFlags = aiConfig.features ?? {
    inlineGhost: false,
    inlineGhostDailyCap: 300,
    autoTitleTags: false,
    semanticIndex: false,
    agentTools: false,
    localOnly: false,
    redactSensitive: true,
    allowLocalOffline: false
  }

  const [detectingLocal, setDetectingLocal] = useState(false)
  const [localMsg, setLocalMsg] = useState<string | null>(null)
  const [usage, setUsage] = useState<AiUsageSummary | null>(null)
  const [indexStatus, setIndexStatus] = useState<AiIndexStatus | null>(null)
  const [indexConsent, setIndexConsent] = useState<{
    noteCount: number
    estimatedTokens: number
    estimatedCostUsd: number
    model: string
    endpointLabel: string
    isLocal: boolean
  } | null>(null)
  const [indexBusy, setIndexBusy] = useState(false)
  const [budgetDraft, setBudgetDraft] = useState(
    features.monthlyBudgetUsd ? String(features.monthlyBudgetUsd) : ''
  )

  useEffect(() => {
    setBudgetDraft(features.monthlyBudgetUsd ? String(features.monthlyBudgetUsd) : '')
  }, [features.monthlyBudgetUsd])

  useEffect(() => {
    let cancelled = false
    void aiClient.getUsageSummary(30).then((s) => {
      if (!cancelled) setUsage(s)
    })
    void aiClient.getIndexStatus().then((st) => {
      if (!cancelled) setIndexStatus(st)
    })
    const unsub = window.api?.onAiIndexStatusChanged?.((st) => {
      if (!cancelled) setIndexStatus(st)
    })
    return () => {
      cancelled = true
      unsub?.()
    }
  }, [])

  const modelChoices = useMemo(() => {
    const profiles = aiConfig.profiles ?? []
    const opts: Array<{ value: string; label: string }> = [
      { value: '__inherit__', label: '跟随主力模型' }
    ]
    for (const p of profiles) {
      const models = Array.from(
        new Set([p.model, ...(p.savedModels ?? [])].filter((m) => Boolean(m?.trim())))
      )
      for (const m of models) {
        opts.push({
          value: `${p.id}::${m}`,
          label: `${p.name} · ${m}`
        })
      }
    }
    return opts
  }, [aiConfig.profiles])

  const patchFeatures = async (patch: Partial<AiFeatureFlags>) => {
    const next = await window.api.updateAiConfig({ features: patch })
    onConfigUpdated(next)
  }

  const handleTierChange = async (tier: AiModelTier, encoded: string) => {
    const nextRouting: AiRoutingConfig = { ...(aiConfig.routing ?? {}) }
    if (encoded === '__inherit__') {
      if (tier !== 'main') delete nextRouting[tier]
    } else {
      const sep = encoded.indexOf('::')
      if (sep > 0) {
        const profileId = encoded.slice(0, sep)
        const model = encoded.slice(sep + 2)
        nextRouting[tier] = { profileId, model }
      }
    }
    const next = await window.api.updateAiConfig({ routing: nextRouting })
    onConfigUpdated(next)
  }

  const handleDetectLocalOllama = async () => {
    setDetectingLocal(true)
    setLocalMsg(null)
    try {
      const res = await aiClient.detectLocal()
      setLocalMsg(res.message)
      if (res.ok && res.models.length > 0) {
        const existingLocal = (aiConfig.profiles ?? []).find((p) => p.provider === 'ollama')
        const firstModel = res.models[0].id
        const updated = await window.api.upsertAiProfile({
          id: existingLocal?.id,
          name: existingLocal?.name || '本地 Ollama',
          provider: 'ollama',
          baseUrl: res.baseUrl,
          model: existingLocal?.model || firstModel,
          savedModels: res.models.slice(0, 12).map((m) => m.id),
          activate: !configured
        })
        onConfigUpdated(updated)
        onToast?.(`已自动配置本地 Ollama（${res.models.length} 个模型）`, 'success')
      }
    } finally {
      setDetectingLocal(false)
    }
  }

  const handleToggleSemanticIndex = async (enabled: boolean) => {
    if (!enabled) {
      await window.api.pauseAiIndex?.()
      await patchFeatures({ semanticIndex: false })
      setIndexConsent(null)
      const st = await aiClient.getIndexStatus()
      setIndexStatus(st)
      return
    }
    const est = await window.api.estimateAiIndex?.()
    if (est) {
      setIndexConsent(est)
    }
  }

  const handleConfirmEnableIndex = async () => {
    setIndexBusy(true)
    try {
      await patchFeatures({ semanticIndex: true })
      setIndexConsent(null)
      const st = await window.api.startAiIndex?.({ rebuild: false })
      if (st) setIndexStatus(st)
      onToast?.('语义知识库索引已开启并在后台分批构建', 'success')
    } finally {
      setIndexBusy(false)
    }
  }

  const budgetExceeded = Boolean(
    features.monthlyBudgetUsd &&
      usage &&
      usage.estimatedCostUsd > features.monthlyBudgetUsd
  )

  const showLocal = section === 'all'
  const showCapabilities = section === 'all' || section === 'capabilities'
  const showPrivacy = section === 'all' || section === 'privacy'

  return (
    <div className="space-y-4">
      {/* 1. Quick Start & Local Detection (only when rendered standalone) */}
      {showLocal && (
        <section id="mv-ai-sec-local" className="rounded-xl border border-separator bg-window overflow-hidden">
          <div className="px-4 py-2.5 border-b border-hairline bg-sidebar/60 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-accent" strokeWidth={1.75} />
              <span className="text-footnote font-semibold text-primary">
                {configured ? '本机模型检测' : '快速开始 · 1 分钟接通 AI'}
              </span>
            </div>
            <Button
              type="button"
              size="xs"
              variant="secondary"
              loading={detectingLocal}
              icon={<Cpu className="w-3.5 h-3.5 text-success" strokeWidth={1.75} />}
              onClick={() => void handleDetectLocalOllama()}
            >
              检测本机 Ollama
            </Button>
          </div>
          {localMsg && (
            <div className="px-4 py-2.5 text-caption text-primary bg-subtle/40">{localMsg}</div>
          )}
        </section>
      )}

      {/* 2. Model Routing */}
      {showCapabilities && (
        <section id="mv-ai-sec-routing" className="rounded-xl border border-separator bg-window overflow-hidden">
          <div className="px-4 py-2.5 border-b border-hairline bg-sidebar/60 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-accent" strokeWidth={1.75} />
              <span className="text-footnote font-semibold text-primary">模型分工</span>
            </div>
            <span className="text-caption text-tertiary">未指定档位自动回落主力模型</span>
          </div>
          <div className="divide-y divide-hairline">
            {TIER_ROWS.map((row) => {
              const ref = aiConfig.routing?.[row.tier]
              const currentVal = ref ? `${ref.profileId}::${ref.model}` : '__inherit__'
              const safeVal = modelChoices.some((o) => o.value === currentVal)
                ? currentVal
                : '__inherit__'
              return (
                <div
                  key={row.tier}
                  className="px-4 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-body font-medium text-primary">{row.label}</div>
                    <div className="text-caption text-tertiary">{row.hint}</div>
                  </div>
                  <DropdownSelect
                    size="sm"
                    ariaLabel={`${row.label}模型`}
                    className="w-56 shrink-0"
                    value={safeVal}
                    options={row.tier === 'main' ? modelChoices.slice(1) : modelChoices}
                    onChange={(val) => void handleTierChange(row.tier, val)}
                  />
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* 3. Feature Toggles (all default OFF, concise 1-line copy) */}
      {showCapabilities && (
        <section id="mv-ai-sec-features" className="rounded-xl border border-separator bg-window overflow-hidden">
          <div className="px-4 py-2.5 border-b border-hairline bg-sidebar/60 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-accent" strokeWidth={1.75} />
              <span className="text-footnote font-semibold text-primary">AI 功能开关</span>
            </div>
            <span className="text-caption text-tertiary">按需开启 · 关闭零占用</span>
          </div>
          <div className="divide-y divide-hairline">
            <div className="px-4 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-body font-medium text-primary">正文幽灵补全</div>
                <div className="text-caption text-tertiary">
                  输入停顿自动预测续写，按 Tab 接受（加锁笔记不触发）
                </div>
              </div>
              <Switch
                checked={features.inlineGhost}
                aria-label="开启正文幽灵补全"
                onChange={(checked) => void patchFeatures({ inlineGhost: checked })}
              />
            </div>

            {features.inlineGhost && (
              <div className="px-4 py-2 bg-sidebar/40 flex items-center justify-between gap-3">
                <span className="text-caption text-secondary">每日补全调用上限</span>
                <div className="w-28">
                  <TextField
                    controlSize="sm"
                    type="number"
                    min={10}
                    max={2000}
                    value={String(features.inlineGhostDailyCap)}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (Number.isFinite(n) && n >= 10) {
                        void patchFeatures({ inlineGhostDailyCap: Math.round(n) })
                      }
                    }}
                  />
                </div>
              </div>
            )}

            <div className="px-4 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-body font-medium text-primary">自动标题与标签建议</div>
                <div className="text-caption text-tertiary">
                  新笔记满 200 字后生成候选标题与标签，仅点击采用
                </div>
              </div>
              <Switch
                checked={features.autoTitleTags}
                aria-label="开启自动标题与标签建议"
                onChange={(checked) => void patchFeatures({ autoTitleTags: checked })}
              />
            </div>

            <div className="px-4 py-2.5 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-body font-medium text-primary">语义知识库索引</div>
                  <div className="text-caption text-tertiary">
                    本地向量混合检索与相关笔记推荐（空闲自动释放）
                  </div>
                </div>
                <Switch
                  checked={features.semanticIndex}
                  aria-label="开启语义知识库索引"
                  onChange={(checked) => void handleToggleSemanticIndex(checked)}
                />
              </div>

              {indexConsent && !features.semanticIndex && (
                <div className="rounded-lg border border-accent/40 bg-accent-soft/40 p-3 space-y-2 text-caption">
                  <div className="font-semibold text-primary">开启前确认</div>
                  <p className="text-secondary leading-relaxed">
                    将把 <strong className="text-primary">{indexConsent.noteCount}</strong> 篇未加锁笔记（约{' '}
                    <strong className="text-primary">{formatTokenCount(indexConsent.estimatedTokens)} tokens</strong>
                    {indexConsent.estimatedCostUsd > 0
                      ? `，预估 $${indexConsent.estimatedCostUsd.toFixed(4)}`
                      : ''}
                    ）发送至 <strong className="text-primary">{indexConsent.endpointLabel}</strong> 建索引。
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      size="xs"
                      variant="plain"
                      onClick={() => setIndexConsent(null)}
                    >
                      取消
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="primary"
                      loading={indexBusy}
                      onClick={() => void handleConfirmEnableIndex()}
                    >
                      确认构建
                    </Button>
                  </div>
                </div>
              )}

              {features.semanticIndex && indexStatus && (
                <div className="rounded-lg border border-separator bg-sidebar/50 p-2.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-caption">
                    <div className="flex items-center gap-1.5 text-primary font-medium">
                      <Database className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                      <span>
                        已索引 {indexStatus.indexedNotes}/{indexStatus.totalNotes} 篇 ·{' '}
                        {indexStatus.totalChunks} 块 · {formatBytes(indexStatus.dbSizeBytes)}
                      </span>
                    </div>
                    <span className="text-tertiary">
                      {indexStatus.state === 'indexing'
                        ? '构建中…'
                        : indexStatus.state === 'paused'
                          ? '已暂停'
                          : indexStatus.state === 'error'
                            ? `异常：${indexStatus.error || '未知错误'}`
                            : '就绪'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {indexStatus.state === 'indexing' ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        icon={<Pause className="w-3 h-3" strokeWidth={1.75} />}
                        onClick={() => void window.api.pauseAiIndex?.().then(setIndexStatus)}
                      >
                        暂停
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        icon={<Play className="w-3 h-3" strokeWidth={1.75} />}
                        onClick={() =>
                          void window.api.startAiIndex?.({ rebuild: false }).then(setIndexStatus)
                        }
                      >
                        增量更新
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="xs"
                      variant="plain"
                      icon={<RefreshCw className="w-3 h-3" strokeWidth={1.75} />}
                      onClick={() =>
                        void window.api.startAiIndex?.({ rebuild: true }).then(setIndexStatus)
                      }
                    >
                      全量重建
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="plain"
                      icon={<Trash2 className="w-3 h-3 text-danger" strokeWidth={1.75} />}
                      onClick={() => void window.api.clearAiIndex?.().then(setIndexStatus)}
                    >
                      清空索引
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <div className="px-4 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-body font-medium text-primary">助手工作台操作（工具调用）</div>
                <div className="text-caption text-tertiary">
                  允许助手查阅笔记/目录/提醒，写入前先展示确认卡片且可撤销
                </div>
              </div>
              <Switch
                checked={features.agentTools}
                aria-label="开启助手工作台操作"
                onChange={(checked) => void patchFeatures({ agentTools: checked })}
              />
            </div>
          </div>
        </section>
      )}

      {/* 4. Privacy & 30-Day Usage */}
      {showPrivacy && (
        <section id="mv-ai-sec-privacy" className="rounded-xl border border-separator bg-window overflow-hidden">
          <div className="px-4 py-2.5 border-b border-hairline bg-sidebar/60 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-accent" strokeWidth={1.75} />
              <span className="text-footnote font-semibold text-primary">隐私保护与用量统计</span>
            </div>
            {budgetExceeded && (
              <span className="px-2 py-0.5 rounded-full bg-warning-soft text-warning text-caption font-medium">
                已超月度预算
              </span>
            )}
          </div>

          <div className="divide-y divide-hairline">
            <div className="px-4 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-body font-medium text-primary">仅使用本机模型</div>
                <div className="text-caption text-tertiary">
                  拦截所有远端 API，仅保留本机与局域网服务
                </div>
              </div>
              <Switch
                checked={features.localOnly}
                aria-label="仅使用本机模型"
                onChange={(checked) => void patchFeatures({ localOnly: checked })}
              />
            </div>

            <div className="px-4 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-body font-medium text-primary">严格离线时放行本机环回</div>
                <div className="text-caption text-tertiary">
                  严格离线模式下允许连接 127.0.0.1 本地模型
                </div>
              </div>
              <Switch
                checked={features.allowLocalOffline}
                aria-label="严格离线时允许本机模型"
                onChange={(checked) => void patchFeatures({ allowLocalOffline: checked })}
              />
            </div>

            <div className="px-4 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-body font-medium text-primary">发送至远端前自动脱敏</div>
                <div className="text-caption text-tertiary">
                  自动遮蔽 API Key、私钥、令牌、口令与身份证号
                </div>
              </div>
              <Switch
                checked={features.redactSensitive}
                aria-label="发送前自动脱敏"
                onChange={(checked) => void patchFeatures({ redactSensitive: checked })}
              />
            </div>

            <div className="px-4 py-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-caption font-semibold text-secondary">
                  <Activity className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                  <span>近 30 天用量</span>
                  {onOpenAiHub && (
                    <Button
                      type="button"
                      size="xs"
                      variant="link"
                      onClick={() => onOpenAiHub('tokens')}
                    >
                      打开完整 Token 计算与 AI 中心 →
                    </Button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-caption text-tertiary">月度预算 (USD)</span>
                  <div className="w-24">
                    <TextField
                      controlSize="sm"
                      placeholder="不限"
                      value={budgetDraft}
                      onChange={(e) => setBudgetDraft(e.target.value)}
                      onBlur={() => {
                        const val = Number(budgetDraft)
                        void patchFeatures({
                          monthlyBudgetUsd: Number.isFinite(val) && val > 0 ? val : undefined
                        })
                      }}
                    />
                  </div>
                </div>
              </div>

              {usage && usage.totalRequests > 0 ? (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-lg border border-separator bg-sidebar/50 px-3 py-2">
                      <div className="text-caption text-tertiary">总请求</div>
                      <div className="text-title font-semibold text-primary tabular-nums mt-0.5">
                        {usage.totalRequests}
                      </div>
                    </div>
                    <div className="rounded-lg border border-separator bg-sidebar/50 px-3 py-2">
                      <div className="text-caption text-tertiary">累计 Tokens</div>
                      <div className="text-title font-semibold text-primary tabular-nums mt-0.5">
                        {formatTokenCount(usage.totalTokens)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-separator bg-sidebar/50 px-3 py-2">
                      <div className="text-caption text-tertiary">预估费用</div>
                      <div className="text-title font-semibold text-primary tabular-nums mt-0.5">
                        {usage.estimatedCostUsd > 0 ? `$${usage.estimatedCostUsd.toFixed(3)}` : '未定价'}
                      </div>
                    </div>
                  </div>

                  {usage.byModel.length > 0 && (
                    <div className="rounded-lg border border-separator divide-y divide-hairline text-caption">
                      {usage.byModel.slice(0, 5).map((m) => (
                        <div key={m.model} className="px-3 py-1.5 flex items-center justify-between gap-2">
                          <span className="font-mono text-primary truncate">{m.model}</span>
                          <span className="text-tertiary tabular-nums shrink-0">
                            {m.requests} 次 · {formatTokenCount(m.totalTokens)} tok
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {usage.byCapability.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {usage.byCapability.slice(0, 6).map((c) => (
                        <span
                          key={c.capability}
                          className="px-2 py-0.5 rounded-full bg-subtle text-caption text-secondary tabular-nums"
                        >
                          {CAPABILITY_LABELS[c.capability] || c.capability} · {c.requests}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-caption text-tertiary py-1">
                  近 30 天暂无调用记录（统计仅本地保存）。
                </div>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  )
}

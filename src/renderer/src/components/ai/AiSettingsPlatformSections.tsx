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
  AiRoutingConfig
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
  { tier: 'fast', label: '快速模型', hint: '输入补全、翻译润色与标题标签建议' },
  { tier: 'reasoning', label: '深度推理', hint: '方案评审、SQL 优化、日志根因诊断' },
  { tier: 'vision', label: '多模态识图', hint: '截图问 AI、OCR 原图识别、正文图片提取表格' },
  { tier: 'image', label: 'AI 生图', hint: '配图与封面生成' },
  { tier: 'embedding', label: '向量模型', hint: '语义知识库切块向量化与相关笔记推荐' }
]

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

  useEffect(() => {
    let cancelled = false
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
    try {
      const next = await window.api.updateAiConfig({ features: patch })
      onConfigUpdated(next)
    } catch (err) {
      onToast?.(`更新 AI 功能配置失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const handleTierChange = async (tier: AiModelTier, encoded: string) => {
    const patchRouting: AiRoutingConfig = {}
    if (encoded === '__inherit__') {
      if (tier !== 'main') {
        patchRouting[tier] = undefined
      }
    } else {
      const sep = encoded.indexOf('::')
      if (sep > 0) {
        const profileId = encoded.slice(0, sep)
        const model = encoded.slice(sep + 2)
        patchRouting[tier] = { profileId, model }
      }
    }
    try {
      const next = await window.api.updateAiConfig({ routing: patchRouting })
      onConfigUpdated(next)
    } catch (err) {
      onToast?.(`更新模型分工失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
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
    } catch (err) {
      onToast?.(`检测本机 Ollama 失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setDetectingLocal(false)
    }
  }

  const handleToggleSemanticIndex = async (enabled: boolean) => {
    try {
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
    } catch (err) {
      onToast?.(`切换语义知识库索引失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const handleConfirmEnableIndex = async () => {
    setIndexBusy(true)
    try {
      const next = await window.api.updateAiConfig({ features: { semanticIndex: true } })
      onConfigUpdated(next)
      setIndexConsent(null)
      const st = await window.api.startAiIndex?.({ rebuild: false })
      if (st) setIndexStatus(st)
      onToast?.('语义知识库索引已开启并在后台分批构建', 'success')
    } catch (err) {
      onToast?.(`开启语义知识库索引失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setIndexBusy(false)
    }
  }

  const runIndexAction = async (label: string, fn: () => Promise<AiIndexStatus | undefined>) => {
    try {
      const st = await fn()
      if (st) setIndexStatus(st)
    } catch (err) {
      onToast?.(`${label}失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const showLocal = section === 'all'
  const showCapabilities = section === 'all' || section === 'capabilities'
  const showPrivacy = section === 'all' || section === 'privacy'

  return (
    <div className="space-y-4">
      {/* 1. Quick Start & Local Detection (only when rendered standalone) */}
      {showLocal && (
        <section id="mv-ai-sec-local" className="mv-settings-group overflow-hidden">
          <div className="px-4 py-2.5 border-b border-hairline flex items-center justify-between gap-2">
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
        <section id="mv-ai-sec-routing" className="mv-settings-group overflow-hidden">
          <div className="px-4 py-2.5 border-b border-hairline flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-accent" strokeWidth={1.75} />
              <span className="text-footnote font-semibold text-primary">模型分工</span>
            </div>
            <span className="text-caption text-tertiary">未指定档位自动回落主力模型</span>
          </div>
          <div className="divide-y divide-hairline">
            {TIER_ROWS.map((row) => {
              const ref = aiConfig.routing?.[row.tier]
              const fallbackMainVal =
                row.tier === 'main' && aiConfig.activeProfileId && aiConfig.model
                  ? `${aiConfig.activeProfileId}::${aiConfig.model}`
                  : '__inherit__'
              const currentVal = ref ? `${ref.profileId}::${ref.model}` : fallbackMainVal
              const rowOptions = row.tier === 'main' ? modelChoices.slice(1) : modelChoices
              const safeVal = rowOptions.some((o) => o.value === currentVal)
                ? currentVal
                : row.tier === 'main'
                  ? ''
                  : '__inherit__'
              return (
                <div
                  key={row.tier}
                  className="min-h-[48px] px-4 py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-body font-medium text-primary">{row.label}</div>
                    <div className="text-caption text-tertiary">{row.hint}</div>
                  </div>
                  <DropdownSelect
                    size="sm"
                    ariaLabel={`${row.label}模型`}
                    className="w-64 shrink-0"
                    value={safeVal}
                    options={rowOptions}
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
        <section id="mv-ai-sec-features" className="mv-settings-group overflow-hidden">
          <div className="px-4 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-accent" strokeWidth={1.75} />
              <span className="text-footnote font-semibold text-primary">AI 功能开关</span>
            </div>
            <span className="text-caption text-tertiary">默认关闭，按需开启</span>
          </div>
          <div className="divide-y divide-hairline">
            <label className="min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 cursor-pointer select-none hover:bg-subtle/60 transition-colors">
              <div className="min-w-0">
                <div className="text-body font-medium text-primary">正文幽灵补全</div>
                <div className="text-caption text-tertiary">
                  输入停顿时给出续写建议，按 Tab 采纳
                </div>
              </div>
              <Switch
                checked={features.inlineGhost}
                ariaLabel="开启正文幽灵补全"
                onChange={(checked) => void patchFeatures({ inlineGhost: checked })}
              />
            </label>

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

            <label className="min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 cursor-pointer select-none hover:bg-subtle/60 transition-colors">
              <div className="min-w-0">
                <div className="text-body font-medium text-primary">自动标题与标签建议</div>
                <div className="text-caption text-tertiary">
                  笔记满 200 字后生成标题与标签建议
                </div>
              </div>
              <Switch
                checked={features.autoTitleTags}
                ariaLabel="开启自动标题与标签建议"
                onChange={(checked) => void patchFeatures({ autoTitleTags: checked })}
              />
            </label>

            <div className="min-h-[48px] px-4 py-3 space-y-2.5">
              <label className="flex items-center justify-between gap-3 cursor-pointer select-none">
                <div className="min-w-0">
                  <div className="text-body font-medium text-primary">语义知识库索引</div>
                  <div className="text-caption text-tertiary">
                    启用语义检索与相关笔记推荐
                  </div>
                </div>
                <Switch
                  checked={features.semanticIndex}
                  ariaLabel="开启语义知识库索引"
                  onChange={(checked) => void handleToggleSemanticIndex(checked)}
                />
              </label>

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
                        onClick={() => void runIndexAction('暂停索引', () => window.api.pauseAiIndex?.() ?? Promise.resolve(undefined))}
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
                          void runIndexAction('增量更新索引', () => window.api.startAiIndex?.({ rebuild: false }) ?? Promise.resolve(undefined))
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
                        void runIndexAction('全量重建索引', () => window.api.startAiIndex?.({ rebuild: true }) ?? Promise.resolve(undefined))
                      }
                    >
                      全量重建
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="plain"
                      icon={<Trash2 className="w-3 h-3 text-danger" strokeWidth={1.75} />}
                      onClick={() =>
                        void runIndexAction('清空索引', () => window.api.clearAiIndex?.() ?? Promise.resolve(undefined))
                      }
                    >
                      清空索引
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <label className="min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 cursor-pointer select-none hover:bg-subtle/60 transition-colors">
              <div className="min-w-0">
                <div className="text-body font-medium text-primary">助手工作台操作</div>
                <div className="text-caption text-tertiary">
                  允许助手查阅笔记与提醒，修改前需确认
                </div>
              </div>
              <Switch
                checked={features.agentTools}
                ariaLabel="开启助手工作台操作"
                onChange={(checked) => void patchFeatures({ agentTools: checked })}
              />
            </label>
          </div>
        </section>
      )}

      {/* 4. Privacy & Usage Hub Link (usage & budget consolidated solely in AI Hub) */}
      {showPrivacy && (
        <section id="mv-ai-sec-privacy" className="mv-settings-group overflow-hidden">
          <div className="px-4 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-accent" strokeWidth={1.75} />
              <span className="text-footnote font-semibold text-primary">隐私与安全</span>
            </div>
          </div>

          <div className="divide-y divide-hairline">
            <label className="min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 cursor-pointer select-none hover:bg-subtle/60 transition-colors">
              <div className="min-w-0">
                <div className="text-body font-medium text-primary">仅使用本地模型</div>
                <div className="text-caption text-tertiary">
                  只连接这台电脑或局域网中的模型
                </div>
              </div>
              <Switch
                checked={features.localOnly}
                ariaLabel="仅使用本地模型"
                onChange={(checked) => void patchFeatures({ localOnly: checked })}
              />
            </label>

            <label className="min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 cursor-pointer select-none hover:bg-subtle/60 transition-colors">
              <div className="min-w-0">
                <div className="text-body font-medium text-primary">离线模式允许本机模型</div>
                <div className="text-caption text-tertiary">
                  严格离线模式下允许连接本机模型（127.0.0.1）
                </div>
              </div>
              <Switch
                checked={features.allowLocalOffline}
                ariaLabel="严格离线时允许本机模型"
                onChange={(checked) => void patchFeatures({ allowLocalOffline: checked })}
              />
            </label>

            <label className="min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 cursor-pointer select-none hover:bg-subtle/60 transition-colors">
              <div className="min-w-0">
                <div className="text-body font-medium text-primary">发送至远端前自动脱敏</div>
                <div className="text-caption text-tertiary">
                  自动遮蔽 API Key、私钥、令牌、口令与身份证号
                </div>
              </div>
              <Switch
                checked={features.redactSensitive}
                ariaLabel="发送前自动脱敏"
                onChange={(checked) => void patchFeatures({ redactSensitive: checked })}
              />
            </label>

            {onOpenAiHub && (
              <div className="min-h-[48px] px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <Activity className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
                  <div className="min-w-0">
                    <div className="text-body font-medium text-primary">用量统计与月度预算</div>
                    <div className="text-caption text-tertiary">
                      在 AI 中心的「用量与费用」中查看
                    </div>
                  </div>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  onClick={() => onOpenAiHub('tokens')}
                >
                  前往查看
                </Button>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  )
}

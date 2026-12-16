import React, { useMemo, useRef, useState } from 'react'
import {
  Brain,
  Check,
  ChevronDown,
  Cpu,
  Eye,
  Globe,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Shield,
  X
} from 'lucide-react'
import type { AiConfig, AiProfile, AiReasoningEffort } from '@shared/types'
import {
  AI_MODEL_CAPABILITY_LABELS,
  getAiProviderPreset,
  inferModelMeta,
  type AiModelCapability
} from '@shared/aiPresets'
import { isLocalAiEndpoint } from '../../utils/aiContext'
import { Button, MenuItem, MenuSection, MenuSeparator, PortalMenu } from '../../ui'

export type AiComposerStylePreset = 'concise' | 'balanced' | 'creative'

interface AiModelSwitcherProps {
  aiConfig: AiConfig | null
  isConfigured: boolean
  disabled?: boolean
  variant?: 'header' | 'composer'
  sessionProfileId?: string | null
  sessionModel?: string | null
  reasoningEffort?: AiReasoningEffort
  onReasoningEffortChange?: (val: AiReasoningEffort) => void
  stylePreset?: AiComposerStylePreset
  onStylePresetChange?: (val: AiComposerStylePreset) => void
  onSelectProfileModel: (profileId: string, model?: string) => void
  onSetAsDefault?: (profileId: string, model?: string) => void
  onOpenSettings: () => void
}

function getProfileHost(baseUrl: string): string {
  try {
    return new URL(baseUrl.trim()).host
  } catch {
    return ''
  }
}

function renderCapBadge(cap: AiModelCapability) {
  if (cap === 'reasoning') {
    return (
      <span
        key={cap}
        className="inline-flex items-center gap-0.5 px-1 py-px rounded-sm bg-accent-soft text-accent text-micro shrink-0"
      >
        <Brain className="w-2.5 h-2.5" strokeWidth={2} />
        <span>{AI_MODEL_CAPABILITY_LABELS[cap]}</span>
      </span>
    )
  }
  if (cap === 'vision') {
    return (
      <span
        key={cap}
        className="inline-flex items-center gap-0.5 px-1 py-px rounded-sm bg-success-soft text-success text-micro shrink-0"
      >
        <Eye className="w-2.5 h-2.5" strokeWidth={2} />
        <span>{AI_MODEL_CAPABILITY_LABELS[cap]}</span>
      </span>
    )
  }
  return (
    <span
      key={cap}
      className="px-1 py-px rounded-sm bg-subtle text-tertiary text-micro shrink-0"
    >
      {AI_MODEL_CAPABILITY_LABELS[cap]}
    </span>
  )
}

const REASONING_OPTIONS: ReadonlyArray<{ value: AiReasoningEffort; label: string }> = [
  { value: 'auto', label: '自动' },
  { value: 'low', label: '轻' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '深' }
]

const STYLE_PRESET_OPTIONS: ReadonlyArray<{ value: AiComposerStylePreset; label: string }> = [
  { value: 'concise', label: '精简' },
  { value: 'balanced', label: '平衡' },
  { value: 'creative', label: '创意' }
]

export const AiModelSwitcher: React.FC<AiModelSwitcherProps> = React.memo(
  ({
    aiConfig,
    isConfigured,
    disabled = false,
    variant = 'header',
    sessionProfileId,
    sessionModel,
    reasoningEffort,
    onReasoningEffortChange,
    stylePreset,
    onStylePresetChange,
    onSelectProfileModel,
    onSetAsDefault,
    onOpenSettings
  }) => {
    const [open, setOpen] = useState(false)
    const [searchQuery, setSearchQuery] = useState('')
    const [refreshing, setRefreshing] = useState(false)
    const [fetchedExtraByProfile, setFetchedExtraByProfile] = useState<Record<string, string[]>>({})
    const triggerRef = useRef<HTMLButtonElement | null>(null)

    const profiles: AiProfile[] = aiConfig?.profiles ?? []
    const localOnly = Boolean(aiConfig?.features?.localOnly)
    const defaultProfileId = aiConfig?.activeProfileId ?? profiles[0]?.id
    const effectiveProfileId = sessionProfileId || defaultProfileId
    const effectiveProfile =
      profiles.find((p) => p.id === effectiveProfileId) ??
      profiles.find((p) => p.id === defaultProfileId) ??
      profiles[0]
    const activeModel =
      sessionModel?.trim() || effectiveProfile?.model?.trim() || aiConfig?.model?.trim() || ''
    const isLocal = isLocalAiEndpoint(effectiveProfile?.baseUrl ?? aiConfig?.baseUrl)
    const activeMeta = useMemo(
      () => (activeModel ? inferModelMeta(activeModel, isLocal) : null),
      [activeModel, isLocal]
    )
    const isSessionOverridden = Boolean(
      effectiveProfileId &&
        (effectiveProfileId !== defaultProfileId ||
          (activeModel && activeModel !== (aiConfig?.model?.trim() || '')))
    )

    const showInlineControls = Boolean(onReasoningEffortChange || onStylePresetChange)

    const profileGroups = useMemo(() => {
      const q = searchQuery.trim().toLowerCase()
      return profiles.map((profile) => {
        const local = isLocalAiEndpoint(profile.baseUrl)
        const blockedByLocalOnly = localOnly && !local
        const host = getProfileHost(profile.baseUrl)
        const preset = getAiProviderPreset(profile.provider)
        const saved = [profile.model, ...(profile.savedModels ?? [])].filter((m) =>
          Boolean(m?.trim())
        )
        const fetched = fetchedExtraByProfile[profile.id] ?? []
        const recommended =
          profile.provider === 'custom' ? [] : preset.recommendedModels.map((r) => r.id)
        const allIds = Array.from(new Set([...saved, ...fetched, ...recommended]))
        const filtered = q
          ? allIds.filter(
              (id) =>
                id.toLowerCase().includes(q) ||
                profile.name.toLowerCase().includes(q) ||
                (inferModelMeta(id, local).note || '').toLowerCase().includes(q)
            )
          : allIds
        return {
          profile,
          local,
          blockedByLocalOnly,
          sectionTitle: host
            ? `${profile.name} · ${local ? '本地' : host}`
            : profile.name,
          models: filtered,
          totalCount: allIds.length
        }
      })
    }, [profiles, localOnly, searchQuery, fetchedExtraByProfile])

    const totalModelCount = useMemo(
      () => profileGroups.reduce((sum, g) => sum + g.totalCount, 0),
      [profileGroups]
    )

    const handleTriggerClick = () => {
      if (!isConfigured && profiles.length <= 1) {
        onOpenSettings()
        return
      }
      setSearchQuery('')
      setOpen((prev) => !prev)
    }

    const handleRefreshActiveProfileModels = async () => {
      if (!effectiveProfile || refreshing) return
      setRefreshing(true)
      try {
        const res = await window.api.fetchAiModels({
          baseUrl: effectiveProfile.baseUrl,
          profileId: effectiveProfile.id,
          provider: effectiveProfile.provider
        })
        if (res.ok && res.models.length > 0) {
          setFetchedExtraByProfile((prev) => ({
            ...prev,
            [effectiveProfile.id]: res.models.slice(0, 24).map((m) => m.id)
          }))
        }
      } catch {
        // silent fallback
      } finally {
        setRefreshing(false)
      }
    }

    const isComposer = variant === 'composer'

    return (
      <>
        {isComposer ? (
          <>
            <button
              ref={triggerRef}
              type="button"
              data-composite-row
              disabled={disabled}
              onClick={handleTriggerClick}
              aria-label="切换模型"
              aria-expanded={open}
              title={
                activeModel
                  ? `${activeModel}${activeMeta?.note ? ` · ${activeMeta.note}` : ''}`
                  : '配置 AI 模型'
              }
              className={`mv-keyboard-focus inline-flex items-center gap-1.5 h-7 px-2 rounded-lg text-caption font-medium max-w-[200px] min-w-0 transition-colors disabled:opacity-40 ${
                isConfigured
                  ? 'text-secondary hover:text-primary hover:bg-subtle/80'
                  : 'bg-accent-soft text-accent hover:bg-accent/15'
              }`}
            >
              {isConfigured ? (
                <span
                  aria-hidden="true"
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    isLocal ? 'bg-success' : 'bg-accent'
                  }`}
                />
              ) : (
                <Settings2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span className="truncate">{isConfigured ? activeModel : '配置模型'}</span>
              {(isConfigured || profiles.length > 1) && (
                <ChevronDown
                  className="w-3 h-3 opacity-60 shrink-0"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              )}
            </button>

            {onStylePresetChange && (
              <div
                role="group"
                aria-label="回答风格"
                title="回答风格"
                className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-subtle/80 shrink-0"
              >
                <span className="pl-1.5 pr-1 text-micro text-tertiary select-none">风格</span>
                {STYLE_PRESET_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    data-composite-row
                    disabled={disabled}
                    onClick={() => onStylePresetChange(opt.value)}
                    className={`px-1.5 py-0.5 rounded-md text-micro font-medium transition-colors disabled:opacity-40 ${
                      stylePreset === opt.value
                        ? 'bg-elevated text-primary shadow-xs'
                        : 'text-tertiary hover:text-primary'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            {onReasoningEffortChange && (
              <div
                role="group"
                aria-label="推理深度"
                title="推理深度"
                className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-subtle/80 shrink-0"
              >
                <span className="pl-1.5 pr-1 text-micro text-tertiary select-none">推理</span>
                {REASONING_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    data-composite-row
                    disabled={disabled}
                    onClick={() => onReasoningEffortChange(opt.value)}
                    className={`px-1.5 py-0.5 rounded-md text-micro font-medium transition-colors disabled:opacity-40 ${
                      reasoningEffort === opt.value
                        ? 'bg-elevated text-primary shadow-xs'
                        : 'text-tertiary hover:text-primary'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <Button
            ref={triggerRef}
            variant={isConfigured ? 'plain' : 'primary'}
            size="sm"
            type="button"
            disabled={disabled}
            onClick={handleTriggerClick}
            aria-label="切换或配置 AI 模型"
            aria-expanded={open}
            title={
              activeModel
                ? `${activeModel}${activeMeta?.note ? ` · ${activeMeta.note}` : ''}`
                : '配置 AI 模型'
            }
            className="max-w-full justify-start"
          >
            {isConfigured ? (
              <span
                aria-hidden="true"
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isLocal ? 'bg-success' : 'bg-accent'
                }`}
              />
            ) : (
              <Settings2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span className="truncate">{isConfigured ? activeModel : '配置模型'}</span>
            {isConfigured && activeMeta?.capabilities.includes('reasoning') && (
              <Brain className="w-3 h-3 text-accent shrink-0" strokeWidth={1.75} aria-hidden="true" />
            )}
            {(isConfigured || profiles.length > 1) && (
              <ChevronDown className="w-3 h-3 opacity-70 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            )}
          </Button>
        )}

        <PortalMenu
          open={open}
          anchorEl={triggerRef.current}
          align="left"
          widthClass="w-80"
          onClose={() => setOpen(false)}
        >
          {localOnly && (
            <>
              <div className="px-2.5 py-1.5 flex items-center gap-1.5 text-caption text-success bg-success-soft/40 rounded-lg">
                <Shield className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <span>已启用「仅本机模型」</span>
              </div>
              <MenuSeparator />
            </>
          )}

          {totalModelCount >= 5 && (
            <div className="px-1.5 pt-1 pb-1.5">
              <div className="flex items-center gap-1.5 px-2 h-7 rounded-lg border border-separator bg-window focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15 transition-[border-color,box-shadow]">
                <Search className="w-3 h-3 text-tertiary shrink-0" strokeWidth={1.75} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索模型…"
                  className="flex-1 min-w-0 bg-transparent text-caption text-primary placeholder:text-tertiary focus:outline-none select-text"
                />
                {searchQuery && (
                  <button
                    type="button"
                    data-composite-row
                    aria-label="清除搜索"
                    onClick={() => setSearchQuery('')}
                    className="p-0.5 text-tertiary hover:text-primary transition-colors shrink-0"
                  >
                    <X className="w-3 h-3" strokeWidth={2} />
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="max-h-60 overflow-y-auto mv-thin-scroll">
            {profileGroups.map((group, pIdx) => {
              if (searchQuery.trim() && group.models.length === 0) return null
              const { profile, local, blockedByLocalOnly, sectionTitle, models } = group
              return (
                <React.Fragment key={profile.id}>
                  {pIdx > 0 && <MenuSeparator />}
                  <MenuSection
                    title={blockedByLocalOnly ? `${sectionTitle}（已拦截）` : sectionTitle}
                  />
                  {models.length > 0 ? (
                    models.slice(0, 18).map((modelId) => {
                      const isCurrent =
                        profile.id === effectiveProfileId && modelId === activeModel
                      const meta = inferModelMeta(modelId, local)
                      const visibleCaps = meta.capabilities
                        .filter((c) => c === 'reasoning' || c === 'vision')
                        .slice(0, 2)
                      return (
                        <button
                          key={`${profile.id}:${modelId}`}
                          type="button"
                          role="menuitem"
                          disabled={blockedByLocalOnly}
                          title={meta.note || modelId}
                          onClick={() => {
                            onSelectProfileModel(profile.id, modelId)
                            setOpen(false)
                          }}
                          className={`mv-menu-row w-full text-left flex items-center gap-2 select-none disabled:opacity-40 disabled:pointer-events-none ${
                            isCurrent
                              ? 'text-accent font-medium hover:bg-subtle focus-visible:bg-subtle'
                              : 'text-primary hover:bg-subtle focus-visible:bg-subtle'
                          }`}
                        >
                          <span className="mv-menu-icon shrink-0">
                            {local ? (
                              <Cpu className="w-3.5 h-3.5 text-success" strokeWidth={1.75} />
                            ) : (
                              <Globe className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                            )}
                          </span>
                          <span className="flex-1 min-w-0">
                            <span className="block truncate">{modelId}</span>
                            {meta.note && (
                              <span className="block truncate text-micro text-tertiary font-normal">
                                {meta.note}
                              </span>
                            )}
                          </span>
                          <span className="flex items-center gap-1 shrink-0">
                            {visibleCaps.map(renderCapBadge)}
                            {meta.contextLabel && !visibleCaps.length && (
                              <span className="px-1 py-px rounded-sm bg-subtle text-tertiary text-micro font-mono">
                                {meta.contextLabel}
                              </span>
                            )}
                            {isCurrent && <Check className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={2} />}
                          </span>
                        </button>
                      )
                    })
                  ) : (
                    <MenuItem
                      disabled={blockedByLocalOnly}
                      icon={<Settings2 className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />}
                      label={`${profile.name}（未填模型名）`}
                      checked={profile.id === effectiveProfileId}
                      onSelect={() => {
                        onSelectProfileModel(profile.id)
                        setOpen(false)
                      }}
                    />
                  )}
                </React.Fragment>
              )
            })}
            {searchQuery.trim() && profileGroups.every((g) => g.models.length === 0) && (
              <div className="px-3 py-4 text-center text-caption text-tertiary">
                未找到匹配的模型
              </div>
            )}
          </div>

          {!isComposer && showInlineControls && (
            <>
              <MenuSeparator />
              <div className="px-2 py-2 space-y-2">
                {onStylePresetChange && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-micro text-tertiary shrink-0">回答风格</span>
                    <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-subtle/80">
                      {STYLE_PRESET_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          data-composite-row
                          onClick={() => onStylePresetChange(opt.value)}
                          className={`px-2 py-0.5 rounded-md text-micro font-medium transition-colors ${
                            stylePreset === opt.value
                              ? 'bg-elevated text-primary shadow-xs'
                              : 'text-tertiary hover:text-primary'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {onReasoningEffortChange && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-micro text-tertiary shrink-0">推理深度</span>
                    <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-subtle/80">
                      {REASONING_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          data-composite-row
                          onClick={() => onReasoningEffortChange(opt.value)}
                          className={`px-2 py-0.5 rounded-md text-micro font-medium transition-colors ${
                            reasoningEffort === opt.value
                              ? 'bg-elevated text-primary shadow-xs'
                              : 'text-tertiary hover:text-primary'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          <MenuSeparator />
          {effectiveProfile && (!localOnly || isLocal) && (
            <button
              type="button"
              role="menuitem"
              disabled={refreshing}
              onClick={() => void handleRefreshActiveProfileModels()}
              className="mv-menu-row w-full text-left flex items-center gap-2 text-secondary hover:bg-subtle focus-visible:bg-subtle disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${refreshing ? 'animate-spin text-accent' : ''}`}
                strokeWidth={1.75}
              />
              <span className="flex-1 truncate">
                {refreshing ? '正在拉取最新模型…' : `刷新「${effectiveProfile.name}」列表`}
              </span>
            </button>
          )}
          {isSessionOverridden && onSetAsDefault && effectiveProfileId && (
            <MenuItem
              icon={<Check className="w-3.5 h-3.5 text-accent" strokeWidth={2} />}
              label={`将 ${activeModel || '当前模型'} 设为默认`}
              onSelect={() => {
                onSetAsDefault(effectiveProfileId, activeModel || undefined)
                setOpen(false)
              }}
            />
          )}
          <MenuItem
            icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label="管理模型与密钥…"
            onSelect={() => {
              setOpen(false)
              onOpenSettings()
            }}
          />
        </PortalMenu>
      </>
    )
  }
)
AiModelSwitcher.displayName = 'AiModelSwitcher'

import React, { useRef, useState } from 'react'
import { Check, ChevronDown, Cpu, Globe, Plus, Settings2, Shield } from 'lucide-react'
import type { AiConfig, AiProfile } from '@shared/types'
import { isLocalAiEndpoint } from '../../utils/aiContext'
import { Button, MenuItem, MenuSection, MenuSeparator, PortalMenu } from '../../ui'

interface AiModelSwitcherProps {
  aiConfig: AiConfig | null
  isConfigured: boolean
  disabled?: boolean
  sessionProfileId?: string | null
  sessionModel?: string | null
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

export const AiModelSwitcher: React.FC<AiModelSwitcherProps> = React.memo(
  ({
    aiConfig,
    isConfigured,
    disabled = false,
    sessionProfileId,
    sessionModel,
    onSelectProfileModel,
    onSetAsDefault,
    onOpenSettings
  }) => {
    const [open, setOpen] = useState(false)
    const triggerRef = useRef<HTMLButtonElement | null>(null)

    const profiles: AiProfile[] = aiConfig?.profiles ?? []
    const localOnly = Boolean(aiConfig?.features?.localOnly)
    const defaultProfileId = aiConfig?.activeProfileId ?? profiles[0]?.id
    const effectiveProfileId = sessionProfileId || defaultProfileId
    const effectiveProfile =
      profiles.find((p) => p.id === effectiveProfileId) ??
      profiles.find((p) => p.id === defaultProfileId) ??
      profiles[0]
    const activeModel = (sessionModel?.trim() || effectiveProfile?.model?.trim() || aiConfig?.model?.trim() || '')
    const isLocal = isLocalAiEndpoint(effectiveProfile?.baseUrl ?? aiConfig?.baseUrl)
    const isSessionOverridden = Boolean(
      effectiveProfileId &&
        (effectiveProfileId !== defaultProfileId ||
          (activeModel && activeModel !== (aiConfig?.model?.trim() || '')))
    )

    const handleTriggerClick = () => {
      if (!isConfigured && profiles.length <= 1) {
        onOpenSettings()
        return
      }
      setOpen((prev) => !prev)
    }

    return (
      <>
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
              ? `${activeModel}（点击切换当前会话模型，不影响全局默认）`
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
          {(isConfigured || profiles.length > 1) && (
            <ChevronDown className="w-3 h-3 opacity-70 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          )}
        </Button>

        <PortalMenu
          open={open}
          anchorEl={triggerRef.current}
          align="left"
          widthClass="w-72"
          onClose={() => setOpen(false)}
        >
          {localOnly && (
            <>
              <div className="px-2.5 py-1.5 flex items-center gap-1.5 text-caption text-success bg-success-soft/40">
                <Shield className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <span>已启用「仅本机模型」，远端档案已锁定</span>
              </div>
              <MenuSeparator />
            </>
          )}

          {profiles.map((profile, pIdx) => {
            const local = isLocalAiEndpoint(profile.baseUrl)
            const blockedByLocalOnly = localOnly && !local
            const host = getProfileHost(profile.baseUrl)
            const modelList = Array.from(
              new Set([profile.model, ...(profile.savedModels ?? [])].filter((m) => Boolean(m?.trim())))
            )
            const sectionTitle = host
              ? `${profile.name} · ${local ? '本地' : host}`
              : profile.name

            return (
              <React.Fragment key={profile.id}>
                {pIdx > 0 && <MenuSeparator />}
                <MenuSection title={blockedByLocalOnly ? `${sectionTitle}（已拦截）` : sectionTitle} />
                {modelList.length > 0 ? (
                  modelList.slice(0, 12).map((modelId) => {
                    const isCurrent =
                      profile.id === effectiveProfileId && modelId === activeModel
                    return (
                      <MenuItem
                        key={`${profile.id}:${modelId}`}
                        disabled={blockedByLocalOnly}
                        icon={
                          local ? (
                            <Cpu className="w-3.5 h-3.5 text-success" strokeWidth={1.75} />
                          ) : (
                            <Globe className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                          )
                        }
                        label={modelId}
                        checked={isCurrent}
                        onSelect={() => {
                          onSelectProfileModel(profile.id, modelId)
                          setOpen(false)
                        }}
                      />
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

          <MenuSeparator />
          {isSessionOverridden && onSetAsDefault && effectiveProfileId && (
            <MenuItem
              icon={<Check className="w-3.5 h-3.5 text-accent" strokeWidth={2} />}
              label={`将 ${activeModel || '当前模型'} 设为全局默认`}
              onSelect={() => {
                onSetAsDefault(effectiveProfileId, activeModel || undefined)
                setOpen(false)
              }}
            />
          )}
          <MenuItem
            icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label="管理模型与分工设置…"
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

import React, { useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  Feather,
  FileText,
  GitFork,
  Languages,
  Layers,
  ListChecks,
  PanelRight,
  Plus,
  ShieldCheck,
  Sparkles,
  Wand2,
  Workflow
} from 'lucide-react'
import type { InstalledPluginRecord } from '@shared/types'
import { shortcut } from '../../data/shortcuts'
import { Button, MenuItem, MenuSection, MenuSeparator, PortalMenu, Tooltip } from '../../ui'
import { PluginIcon } from '../PluginIcon'

interface AiToolbarMenuProps {
  showAiPanel?: boolean
  canInlineAi?: boolean
  plugins?: InstalledPluginRecord[]
  onOpenInlineAi?: (capabilityId?: string) => void
  onToggleAiPanel: () => void
  onOpenPlugin?: (pluginId: string) => void
  onOpenAiPluginBuilder?: () => void
}

export const AiToolbarMenu: React.FC<AiToolbarMenuProps> = React.memo(
  ({
    showAiPanel = false,
    canInlineAi = true,
    plugins = [],
    onOpenInlineAi,
    onToggleAiPanel,
    onOpenPlugin,
    onOpenAiPluginBuilder
  }) => {
    const [open, setOpen] = useState(false)
    const btnRef = useRef<HTMLButtonElement | null>(null)

    const aiExtensions = useMemo(
      () =>
        plugins.filter(
          (p) =>
            p.enabled &&
            (p.manifest.kind === 'ai-tool' || Boolean(p.manifest.aiAppGenerated))
        ),
      [plugins]
    )

    const runInline = (capabilityId?: string) => {
      setOpen(false)
      if (canInlineAi && onOpenInlineAi) {
        onOpenInlineAi(capabilityId)
      } else {
        onToggleAiPanel()
      }
    }

    return (
      <>
        <Tooltip label="AI 写作与扩展菜单" shortcut={shortcut('ai')}>
          <Button
            variant="plain"
            size="sm"
            ref={btnRef}
            type="button"
            aria-label="AI 写作菜单"
            aria-expanded={open}
            data-active={open || showAiPanel || undefined}
            onClick={() => setOpen((v) => !v)}
            className={`mv-ai-toolbar-trigger mv-editor-action h-7 px-2 rounded-md inline-flex items-center gap-1 text-caption font-medium transition-[color,transform,opacity] duration-[var(--mv-dur-fast)] active:scale-[0.97] shrink-0 ${
              open || showAiPanel ? 'text-accent' : 'text-secondary hover:text-primary'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
            <span className="mv-editor-action-label">AI</span>
            <ChevronDown
              className={`w-3 h-3 opacity-70 transition-transform duration-[var(--mv-dur-fast)] ${
                open ? 'rotate-180' : ''
              }`}
              strokeWidth={2}
            />
          </Button>
        </Tooltip>

        <PortalMenu
          open={open}
          anchorEl={btnRef.current}
          align="right"
          widthClass="w-60"
          onClose={() => setOpen(false)}
        >
          <MenuSection title="AI 写作入口" />
          {canInlineAi && onOpenInlineAi && (
            <MenuItem
              icon={<Wand2 className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />}
              label="行内 AI 写作"
              shortcut={shortcut('ai')}
              onSelect={() => runInline()}
            />
          )}
          <MenuItem
            icon={<PanelRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label={showAiPanel ? '关闭 AI 侧栏' : '打开 AI 侧栏对话'}
            shortcut={shortcut('aiSidebar')}
            onSelect={() => {
              setOpen(false)
              onToggleAiPanel()
            }}
          />

          {canInlineAi && onOpenInlineAi && (
            <>
              <MenuSeparator />
              <MenuSection title="当前笔记快捷能力" />
              <MenuItem
                icon={<Feather className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="润色文采"
                onSelect={() => runInline('write.polish')}
              />
              <MenuItem
                icon={<FileText className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="提炼核心摘要"
                onSelect={() => runInline('write.summary')}
              />
              <MenuItem
                icon={<Workflow className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="生成可视化流程图"
                onSelect={() => runInline('write.flowchart')}
              />
              <MenuItem
                icon={<GitFork className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="生成思维导图"
                onSelect={() => runInline('write.mindmap')}
              />
              <MenuItem
                icon={<ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="深度批判评审"
                onSelect={() => runInline('write.critique')}
              />
              <MenuItem
                icon={<Layers className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="提炼知识闪卡"
                onSelect={() => runInline('write.flashcards')}
              />
              <MenuItem
                icon={<Languages className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="中英雅译"
                onSelect={() => runInline('write.translate')}
              />
              <MenuItem
                icon={<ListChecks className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="提取待办清单"
                onSelect={() => runInline('write.to-checklist')}
              />
            </>
          )}

          {aiExtensions.length > 0 && onOpenPlugin && (
            <>
              <MenuSeparator />
              <MenuSection title={`我的 AI 扩展 (${aiExtensions.length})`} />
              {aiExtensions.slice(0, 8).map((rec) => (
                <MenuItem
                  key={rec.manifest.id}
                  icon={<PluginIcon icon={rec.manifest.icon} />}
                  label={rec.manifest.name}
                  onSelect={() => {
                    setOpen(false)
                    onOpenPlugin(rec.manifest.id)
                  }}
                />
              ))}
            </>
          )}

          {onOpenAiPluginBuilder && (
            <>
              <MenuSeparator />
              <MenuItem
                icon={<Plus className="w-3.5 h-3.5 text-accent" strokeWidth={2} />}
                label="AI 对话新建扩展插件…"
                onSelect={() => {
                  setOpen(false)
                  onOpenAiPluginBuilder()
                }}
              />
            </>
          )}
        </PortalMenu>
      </>
    )
  }
)
AiToolbarMenu.displayName = 'AiToolbarMenu'

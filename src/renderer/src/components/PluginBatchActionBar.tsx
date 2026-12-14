import React, { useRef, useState } from 'react'
import {
  CheckSquare,
  ChevronDown,
  FolderCog,
  Keyboard,
  Minus,
  Pin,
  PinOff,
  Power,
  Square,
  Tag,
  Trash2,
  X
} from 'lucide-react'
import type {
  InstalledPluginRecord,
  PluginBatchAction,
  PluginCustomCategory
} from '@shared/types'
import {
  Button,
  MenuItem,
  MenuSection,
  MenuSeparator,
  PortalMenu,
  useConfirm
} from '../ui'

interface PluginBatchActionBarProps {
  selectedPlugins: InstalledPluginRecord[]
  totalVisibleCount: number
  allVisibleSelected: boolean
  customCategories: readonly PluginCustomCategory[]
  activeCustomCategory?: PluginCustomCategory | null
  showEnableAction?: boolean
  busy?: boolean
  className?: string
  onToggleSelectAll: () => void
  onBatchAction: (action: PluginBatchAction) => Promise<void>
  onManageCategories?: () => void
  onExit: () => void
}

export const PluginBatchActionBar: React.FC<PluginBatchActionBarProps> = ({
  selectedPlugins,
  totalVisibleCount,
  allVisibleSelected,
  customCategories,
  activeCustomCategory,
  showEnableAction = false,
  busy = false,
  className = '',
  onToggleSelectAll,
  onBatchAction,
  onManageCategories,
  onExit
}) => {
  const confirm = useConfirm()
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false)
  const [shortcutMenuOpen, setShortcutMenuOpen] = useState(false)
  const categoryBtnRef = useRef<HTMLButtonElement>(null)
  const shortcutBtnRef = useRef<HTMLButtonElement>(null)

  const count = selectedPlugins.length
  const hasSelection = count > 0
  const allPinned = hasSelection && selectedPlugins.every((p) => p.pinned)
  const anyDisabled = selectedPlugins.some((p) => !p.enabled)
  const anyEnabled = selectedPlugins.some((p) => p.enabled)
  const uninstallable = selectedPlugins.filter((p) => !p.builtin)
  const builtinSelectedCount = count - uninstallable.length

  const handleBatchUninstall = async () => {
    if (uninstallable.length === 0 || busy) return
    const previewNames = uninstallable
      .slice(0, 4)
      .map((p) => `「${p.manifest.name}」`)
      .join('、')
    const suffix = uninstallable.length > 4 ? ` 等 ${uninstallable.length} 个插件` : ''
    const skippedHint =
      builtinSelectedCount > 0 ? `（已自动跳过 ${builtinSelectedCount} 个内置插件）` : ''
    const ok = await confirm({
      title: `确认批量卸载 ${uninstallable.length} 个插件？`,
      message: `将从本地插件目录移除 ${previewNames}${suffix}${skippedHint}，不会影响已有笔记内容。`,
      confirmText: `卸载 ${uninstallable.length} 个插件`,
      destructive: true
    })
    if (!ok) return
    await onBatchAction({ type: 'uninstall' })
  }

  return (
    <div
      role="region"
      aria-label="插件批量操作栏"
      data-plugin-batch-bar
      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/40 bg-accent-soft/60 px-3 py-1.5 ${className}`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <Button
          size="xs"
          variant="secondary"
          disabled={totalVisibleCount === 0 || busy}
          icon={
            allVisibleSelected ? (
              <CheckSquare className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
            ) : (
              <Square className="w-3.5 h-3.5" strokeWidth={1.75} />
            )
          }
          onClick={onToggleSelectAll}
        >
          {allVisibleSelected ? '取消全选' : '全选当前'}
        </Button>
        <span className="text-caption font-medium text-primary tabular-nums whitespace-nowrap">
          已选 <span className="font-semibold text-accent">{count}</span> / {totalVisibleCount}
        </span>
        <span className="hidden xl:inline text-caption text-tertiary">
          点击勾选 · Shift 连选 · Esc 退出
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="xs"
          variant="secondary"
          disabled={!hasSelection || busy}
          icon={
            allPinned ? (
              <PinOff className="w-3.5 h-3.5" strokeWidth={1.75} />
            ) : (
              <Pin className="w-3.5 h-3.5" strokeWidth={1.75} />
            )
          }
          onClick={() => void onBatchAction({ type: allPinned ? 'unpin' : 'pin' })}
        >
          {allPinned ? '取消固定' : '固定'}
        </Button>

        <Button
          ref={categoryBtnRef}
          size="xs"
          variant="secondary"
          disabled={!hasSelection || busy}
          icon={<Tag className="w-3.5 h-3.5" strokeWidth={1.75} />}
          onClick={() => setCategoryMenuOpen((v) => !v)}
        >
          <span>归类</span>
          <ChevronDown className="w-3 h-3 opacity-70" strokeWidth={1.75} />
        </Button>

        <Button
          ref={shortcutBtnRef}
          size="xs"
          variant="secondary"
          disabled={!hasSelection || busy}
          icon={<Keyboard className="w-3.5 h-3.5" strokeWidth={1.75} />}
          onClick={() => setShortcutMenuOpen((v) => !v)}
        >
          <span>二次快捷键</span>
          <ChevronDown className="w-3 h-3 opacity-70" strokeWidth={1.75} />
        </Button>

        {showEnableAction && anyDisabled && (
          <Button
            size="xs"
            variant="secondary"
            disabled={!hasSelection || busy}
            icon={<Power className="w-3.5 h-3.5 text-success" strokeWidth={1.75} />}
            onClick={() => void onBatchAction({ type: 'enable' })}
          >
            启用
          </Button>
        )}

        {(!showEnableAction || anyEnabled) && (
          <Button
            size="xs"
            variant="secondary"
            disabled={!hasSelection || busy}
            icon={<Power className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => void onBatchAction({ type: 'disable' })}
          >
            停用
          </Button>
        )}

        <Button
          size="xs"
          variant="danger"
          disabled={uninstallable.length === 0 || busy}
          title={
            uninstallable.length === 0
              ? '所选插件均为核心内置插件，不支持卸载（可停用）'
              : builtinSelectedCount > 0
                ? `将卸载 ${uninstallable.length} 个扩展插件，自动跳过 ${builtinSelectedCount} 个内置插件`
                : `卸载已选的 ${uninstallable.length} 个插件`
          }
          icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
          onClick={() => void handleBatchUninstall()}
        >
          卸载{uninstallable.length > 0 ? ` (${uninstallable.length})` : ''}
        </Button>

        <Button size="xs" variant="plain" onClick={onExit}>
          完成
        </Button>
      </div>

      <PortalMenu
        open={categoryMenuOpen}
        anchorEl={categoryBtnRef.current}
        align="right"
        widthClass="w-52"
        onClose={() => setCategoryMenuOpen(false)}
      >
        {activeCustomCategory && (
          <>
            <MenuItem
              danger
              icon={<X size={14} strokeWidth={1.75} />}
              label={`移出「${activeCustomCategory.name}」`}
              onSelect={() => {
                setCategoryMenuOpen(false)
                void onBatchAction({
                  type: 'remove-category',
                  categoryId: activeCustomCategory.id
                })
              }}
            />
            <MenuSeparator />
          </>
        )}
        <MenuSection title="自定义分类" />
        {customCategories.length === 0 ? (
          <div className="px-2.5 py-1.5 text-caption text-tertiary">暂无自定义分类</div>
        ) : (
          customCategories.map((cat) => {
            const allIn =
              hasSelection && selectedPlugins.every((p) => p.customCategories?.includes(cat.id))
            return (
              <MenuItem
                key={cat.id}
                icon={<Tag size={14} strokeWidth={1.75} />}
                label={allIn ? `移出「${cat.name}」` : `加入「${cat.name}」`}
                checked={allIn}
                onSelect={() => {
                  setCategoryMenuOpen(false)
                  void onBatchAction({
                    type: allIn ? 'remove-category' : 'add-category',
                    categoryId: cat.id
                  })
                }}
              />
            )
          })
        )}
        {onManageCategories && (
          <>
            <MenuSeparator />
            <MenuItem
              icon={<FolderCog size={14} strokeWidth={1.75} />}
              label="新建 / 管理分类…"
              onSelect={() => {
                setCategoryMenuOpen(false)
                onManageCategories()
              }}
            />
          </>
        )}
      </PortalMenu>

      <PortalMenu
        open={shortcutMenuOpen}
        anchorEl={shortcutBtnRef.current}
        align="right"
        widthClass="w-48"
        onClose={() => setShortcutMenuOpen(false)}
      >
        <MenuSection title="批量设置二次按快捷键" />
        <MenuItem
          icon={<X size={14} strokeWidth={1.75} />}
          label="关闭插件"
          onSelect={() => {
            setShortcutMenuOpen(false)
            void onBatchAction({ type: 'set-repeat-behavior', behavior: 'close' })
          }}
        />
        <MenuItem
          icon={<Minus size={14} strokeWidth={1.75} />}
          label="最小化窗口"
          onSelect={() => {
            setShortcutMenuOpen(false)
            void onBatchAction({ type: 'set-repeat-behavior', behavior: 'minimize' })
          }}
        />
      </PortalMenu>
    </div>
  )
}

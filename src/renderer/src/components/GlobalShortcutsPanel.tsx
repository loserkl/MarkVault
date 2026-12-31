import React, { useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Globe,
  Keyboard,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Zap
} from 'lucide-react'
import type {
  GlobalShortcutEntry,
  GlobalShortcutId,
  GlobalShortcutPrefix,
  GlobalShortcutsState
} from '@shared/types'
import { isPluginShortcutId } from '@shared/pluginShortcuts'
import { Button, Kbd, Switch, Tooltip, formatShortcut } from '../ui'
import { keyboardEventToAccelerator, mouseEventToAccelerator } from '../utils/hotkeyAccelerator'

const SYSTEM_SHORTCUT_IDS = new Set<GlobalShortcutId>(['toggleWidget', 'quickSearch', 'newNote'])

interface GlobalShortcutsPanelProps {
  state: GlobalShortcutsState
  onStateChange: (state: GlobalShortcutsState) => void
  compact?: boolean
  query?: string
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
  onOpenSettings?: () => void
}

const PREFIX_OPTIONS: Array<{
  prefix: GlobalShortcutPrefix
  macLabel: string
  winLabel: string
  hint: string
  winHint?: string
  macOnly?: boolean
}> = [
  { prefix: 'Control+Alt', macLabel: '⌃⌥', winLabel: 'Ctrl+Alt', hint: '推荐零冲突', winHint: '默认推荐' },
  { prefix: 'Command+Control', macLabel: '⌃⌘', winLabel: 'Ctrl+Win', hint: 'macOS 高优先级', macOnly: true },
  { prefix: 'Control+Shift', macLabel: '⌃⇧', winLabel: 'Ctrl+Shift', hint: '单手组合' },
  { prefix: 'Alt+Shift', macLabel: '⌥⇧', winLabel: 'Alt+Shift', hint: '默认组合', winHint: '经典组合' },
  { prefix: 'Command+Shift', macLabel: '⌘⇧', winLabel: 'Ctrl+Shift', hint: '同菜单键(抢前台)', macOnly: true }
]

export function useGlobalShortcuts(active: boolean) {
  const [state, setState] = useState<GlobalShortcutsState | null>()

  useEffect(() => {
    if (!active) return
    let snapshotPending = true
    const unsubscribe = window.api.onGlobalShortcutsChanged((next) => {
      snapshotPending = false
      setState(next)
    })
    // 实时更新优先，避免较晚返回的初始快照覆盖当前状态。
    void window.api.getGlobalShortcuts().then(
      (next) => { if (snapshotPending) setState(next) },
      () => { if (snapshotPending) setState(null) }
    )
    return () => {
      snapshotPending = false
      unsubscribe()
    }
  }, [active])

  return [state, setState] as const
}

export const GlobalShortcutsPanel: React.FC<GlobalShortcutsPanelProps> = ({
  state,
  onStateChange,
  compact = false,
  query = '',
  onToast,
  onOpenSettings
}) => {
  const [recordingId, setRecordingId] = useState<GlobalShortcutId | null>(null)
  const [busyId, setBusyId] = useState<GlobalShortcutId | null>(null)
  const [reclaiming, setReclaiming] = useState(false)
  const [diagActive, setDiagActive] = useState(false)
  const [diagText, setDiagText] = useState<string>('')

  // Pause OS-level global shortcuts while recording so pressing an already-bound combo is captured cleanly
  useEffect(() => {
    if (!recordingId) return
    void window.api.setGlobalShortcutsPaused(true).catch(() => undefined)
    const isMac = state.platform === 'darwin'
    const commitAccel = (accel: string) => {
      const targetId = recordingId
      setRecordingId(null)
      setBusyId(targetId)
      void window.api
        .setGlobalShortcutsPaused(false)
        .catch(() => undefined)
        .then(() => window.api.updateGlobalShortcut(targetId, { accelerator: accel, enabled: true }))
        .then((next) => {
          onStateChange(next)
          const updated = next.items.find((i) => i.id === targetId)
          if (updated?.registered) {
            onToast?.(`「${updated.label}」已更新为 ${formatShortcut(updated.accelerator, isMac)}`, 'success')
          } else if (updated?.error) {
            onToast?.(`${updated.label}：${updated.error}`, 'error')
          }
        })
        .catch((err) => {
          onToast?.(err instanceof Error ? err.message : String(err), 'error')
        })
        .finally(() => {
          setBusyId(null)
        })
    }
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape' || event.code === 'Escape') {
        setRecordingId(null)
        return
      }
      if (
        (event.key === 'Backspace' || event.key === 'Delete') &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        isPluginShortcutId(recordingId)
      ) {
        const targetId = recordingId
        setRecordingId(null)
        setBusyId(targetId)
        void window.api
          .setGlobalShortcutsPaused(false)
          .catch(() => undefined)
          .then(() => window.api.updateGlobalShortcut(targetId, { accelerator: '', enabled: false }))
          .then((next) => {
            onStateChange(next)
          })
          .catch((err) => {
            onToast?.(err instanceof Error ? err.message : String(err), 'error')
          })
          .finally(() => {
            setBusyId(null)
          })
        return
      }
      const accel = keyboardEventToAccelerator(event, isMac)
      if (!accel) return
      commitAccel(accel)
    }
    const onMouseCapture = (event: MouseEvent) => {
      const accel = mouseEventToAccelerator(event, isMac)
      if (!accel) return
      event.preventDefault()
      event.stopPropagation()
      commitAccel(accel)
    }
    const onBlur = () => setRecordingId(null)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('mousedown', onMouseCapture, true)
    window.addEventListener('auxclick', onMouseCapture, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('mousedown', onMouseCapture, true)
      window.removeEventListener('auxclick', onMouseCapture, true)
      window.removeEventListener('blur', onBlur)
      void window.api.setGlobalShortcutsPaused(false).catch(() => undefined)
    }
  }, [recordingId, state.platform, onStateChange, onToast])

  // Live key diagnostic mode: shows exact modifiers & physical code received by Electron
  useEffect(() => {
    if (!diagActive) return
    void window.api.setGlobalShortcutsPaused(true).catch(() => undefined)
    const isMacEnv = state.platform === 'darwin'
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.code === 'Escape' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        setDiagActive(false)
        return
      }
      const mods: string[] = []
      if (event.metaKey) mods.push(isMacEnv ? '⌘ Command' : 'Win')
      if (event.ctrlKey) mods.push(isMacEnv ? '⌃ Control' : 'Ctrl')
      if (event.altKey) mods.push(isMacEnv ? '⌥ Option' : 'Alt')
      if (event.shiftKey) mods.push(isMacEnv ? '⇧ Shift' : 'Shift')
      const base = `${mods.length ? `${mods.join(' + ')} + ` : ''}${event.key} (${event.code})`
      const upArrowHint =
        event.code === 'ArrowUp' && (event.metaKey || event.ctrlKey)
          ? ' — 注意：菜单里的 ⇧ 是 Shift 键，不是方向键 ↑'
          : ''
      setDiagText(`已收到按键：${base}${upArrowHint}`)
    }
    const onMouseDiag = (event: MouseEvent) => {
      const accel = mouseEventToAccelerator(event, isMacEnv)
      if (!accel) return
      event.preventDefault()
      event.stopPropagation()
      setDiagText(`已收到鼠标按键：${formatShortcut(accel, isMacEnv)} (${accel})`)
    }
    const onBlur = () => setDiagActive(false)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('mousedown', onMouseDiag, true)
    window.addEventListener('auxclick', onMouseDiag, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('mousedown', onMouseDiag, true)
      window.removeEventListener('auxclick', onMouseDiag, true)
      window.removeEventListener('blur', onBlur)
      void window.api.setGlobalShortcutsPaused(false).catch(() => undefined)
    }
  }, [diagActive, state.platform])

  const isMac = state.platform === 'darwin'
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const matchesQuery = (item: GlobalShortcutEntry) =>
    !normalizedQuery ||
    [item.label, item.description, item.accelerator, item.accelerator ? formatShortcut(item.accelerator, isMac) : ''].some(
      (val) => val.toLocaleLowerCase().includes(normalizedQuery)
    )
  const filteredItems = state.items.filter(matchesQuery)
  const compactItems = filteredItems.filter((item) => item.accelerator.trim().length > 0)
  const systemItems = filteredItems.filter((item) => SYSTEM_SHORTCUT_IDS.has(item.id))
  const pluginItems = filteredItems
    .filter((item) => !SYSTEM_SHORTCUT_IDS.has(item.id))
    .sort((a, b) => {
      const aBound = a.accelerator.trim().length > 0 ? 1 : 0
      const bBound = b.accelerator.trim().length > 0 ? 1 : 0
      if (aBound !== bBound) return bBound - aBound
      const aEnabled = a.enabled ? 1 : 0
      const bEnabled = b.enabled ? 1 : 0
      return bEnabled - aEnabled
    })
  const totalPluginItems = state.items.filter((item) => !SYSTEM_SHORTCUT_IDS.has(item.id))
  const boundPluginCount = totalPluginItems.filter((item) => item.accelerator.trim().length > 0).length

  if (compact && normalizedQuery && compactItems.length === 0) return null
  if (!compact && normalizedQuery && filteredItems.length === 0) return null

  const activeCount = state.items.filter((i) => i.enabled && i.registered).length
  const issueCount = state.items.filter((i) => i.enabled && !i.registered).length
  const visiblePrefixes = PREFIX_OPTIONS.filter((opt) => !opt.macOnly || isMac)
  const activeSharedPrefix = (() => {
    const enabledItems = state.items.filter((i) => i.enabled)
    if (enabledItems.length === 0) return null
    const matched = visiblePrefixes.find((opt) =>
      enabledItems.every((item) => item.accelerator.startsWith(`${opt.prefix}+`))
    )
    return matched?.prefix ?? null
  })()

  const handleToggleEnabled = async (id: GlobalShortcutId, enabled: boolean) => {
    setBusyId(id)
    try {
      const next = await window.api.updateGlobalShortcut(id, { enabled })
      onStateChange(next)
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyId(null)
    }
  }

  const handleToggleHighPriority = async (enabled: boolean) => {
    try {
      const next = await window.api.setGlobalShortcutsHighPriority(enabled)
      onStateChange(next)
      if (enabled && next.engine === 'event-tap') {
        onToast?.('最高优先级引擎 (CGEventTap) 已开启，优先于 IDE/输入法/微信', 'success')
      } else if (enabled && !next.accessibilityTrusted) {
        onToast?.('请点击下方「授权辅助功能」完成授权后即可启用最高优先级引擎', 'info')
      } else {
        onToast?.('已切换回标准全局热键引擎', 'info')
      }
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  const handleRequestAccessibility = async () => {
    try {
      const next = await window.api.requestAccessibilityPermission()
      onStateChange(next)
      if (next.accessibilityTrusted) {
        const reclaimed = await window.api.reclaimGlobalShortcuts()
        onStateChange(reclaimed)
        onToast?.('已检测到辅助功能授权，最高优先级引擎已激活', 'success')
      } else {
        onToast?.('已打开系统「辅助功能」设置，请勾选 MarkVault 后回到本窗口即可自动生效', 'info')
      }
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  const handleReclaim = async () => {
    setReclaiming(true)
    try {
      const next = await window.api.reclaimGlobalShortcuts()
      onStateChange(next)
      onToast?.(
        next.engine === 'event-tap'
          ? '已重新将 CGEventTap 置顶抢占至事件链首位'
          : '已重新注册并刷新全部全局快捷键',
        'success'
      )
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setReclaiming(false)
    }
  }

  const handleApplyPrefix = async (prefix: GlobalShortcutPrefix) => {
    setRecordingId(null)
    try {
      const next = await window.api.applyGlobalShortcutPrefix(prefix)
      onStateChange(next)
      const okCount = next.items.filter((i) => i.enabled && i.registered).length
      const enabledCount = next.items.filter((i) => i.enabled).length
      onToast?.(
        okCount === enabledCount
          ? `已切换全部全局热键前缀为 ${formatShortcut(`${prefix}+`, isMac).replace(/\+$/, '')}`
          : `已切换前缀，${okCount}/${enabledCount} 项已生效，请检查标红项`,
        okCount === enabledCount ? 'success' : 'info'
      )
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  const handleReset = async () => {
    setRecordingId(null)
    try {
      const next = await window.api.resetGlobalShortcuts()
      onStateChange(next)
      onToast?.('已恢复系统全局快捷键默认方案', 'success')
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  const handleTest = async (id: GlobalShortcutId, label: string) => {
    try {
      await window.api.triggerGlobalShortcut(id)
    } catch (err) {
      onToast?.(`测试「${label}」失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  if (compact) {
    return (
      <section className="mb-4">
        <div data-guide-target="global-shortcuts" className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Globe size={13} strokeWidth={1.75} className="text-accent" />
            <h3 className="text-caption font-semibold text-primary">
              全局快捷键（任意应用可用）
            </h3>
            <span className="rounded-md bg-success-soft px-1.5 py-0.5 text-caption text-success">
              {activeCount}/{state.items.filter((i) => i.enabled).length} 已生效
            </span>
            {state.engine === 'event-tap' && (
              <span className="rounded-md bg-accent-soft px-1.5 py-0.5 text-caption text-accent">
                最高优先级 CGEventTap
              </span>
            )}
          </div>
          {onOpenSettings && (
            <Button variant="link" size="xs" onClick={onOpenSettings}>
              优先级 / 自定义
            </Button>
          )}
        </div>
        <dl className="mv-card grid gap-x-4 px-3 mv-sheet-grid-2">
          {compactItems.map((item) => (
            <div key={item.id} className="flex min-h-8 items-center justify-between gap-2 border-b border-separator/75 py-1 text-footnote last:border-b-0 sm:[&:nth-last-child(2):nth-child(odd)]:border-b-0">
              <dt className="flex min-w-0 items-center gap-1.5 truncate">
                <span className="truncate text-primary">{item.label}</span>
                {!item.enabled && <span className="shrink-0 text-caption text-tertiary">已关</span>}
                {item.enabled && !item.registered && (
                  <span className="shrink-0 text-caption text-warning">冲突</span>
                )}
              </dt>
              <dd className="shrink-0">
                <Kbd keys={item.accelerator} isMac={isMac} />
              </dd>
            </div>
          ))}
        </dl>
      </section>
    )
  }

  return (
    <section className="mb-6 space-y-5">
      {/* Unified Header matching SettingsGroup grammar */}
      <div className="space-y-2">
        <div
          data-guide-target="global-shortcuts"
          data-guide-section="全局快捷键"
          className="px-1 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-caption font-semibold text-secondary tracking-wide">全局快捷键</span>
            <span className="text-caption text-tertiary">后台运行时可在任意应用中呼出</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-caption">
            <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 font-medium text-success tabular-nums">
              <CheckCircle2 size={12} strokeWidth={1.75} />
              {activeCount} 项已生效
            </span>
            {issueCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 font-medium text-warning tabular-nums">
                <AlertTriangle size={12} strokeWidth={1.75} />
                {issueCount} 项冲突
              </span>
            )}
            <Button
              variant="plain"
              size="xs"
              icon={<RotateCcw size={12} strokeWidth={1.75} />}
              onClick={() => void handleReset()}
            >
              恢复默认
            </Button>
          </div>
        </div>

        {/* Single unified Settings card: Engine + Prefix + Key Diagnostic (zero nested boxes) */}
        <div className="mv-settings-group overflow-hidden">
          {isMac && state.highPrioritySupported && (
            <>
              <div className="min-h-[52px] px-4 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div className="min-w-0 flex-1 basis-[220px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-body font-medium text-primary">
                      系统最高优先级引擎（CGEventTap）
                    </span>
                    {state.engine === 'event-tap' ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-caption font-medium text-success">
                        <Zap size={11} strokeWidth={2} />
                        高优先级运行中
                      </span>
                    ) : state.highPriorityEnabled && !state.accessibilityTrusted ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 text-caption font-medium text-warning">
                        待授权辅助功能
                      </span>
                    ) : (
                      <span className="rounded-full bg-subtle px-2 py-0.5 text-caption text-tertiary">
                        标准引擎
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-footnote text-tertiary">
                    优先响应全局热键，避免被其他应用拦截
                    {state.lastTriggered
                      ? ` · 最近触发：${state.lastTriggered.label}（${new Date(state.lastTriggered.at).toLocaleTimeString()}）`
                      : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2.5">
                  <Button
                    variant="secondary"
                    size="xs"
                    disabled={reclaiming}
                    icon={<RefreshCw size={12} strokeWidth={1.75} />}
                    onClick={() => void handleReclaim()}
                  >
                    {reclaiming ? '重抢中…' : '重新抢占'}
                  </Button>
                  <Switch
                    ariaLabel="启用 macOS 最高优先级快捷键引擎"
                    checked={state.highPriorityEnabled}
                    onChange={(checked) => void handleToggleHighPriority(checked)}
                  />
                </div>
              </div>

              {state.highPriorityEnabled && !state.accessibilityTrusted && (
                <div className="bg-warning-soft/50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-footnote text-secondary min-w-0">
                    <ShieldCheck size={14} strokeWidth={1.75} className="text-warning shrink-0" />
                    <span>
                      在系统「辅助功能」中勾选 <strong className="font-semibold text-primary">MarkVault</strong> 即可启用
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      variant="primary"
                      size="xs"
                      icon={<ShieldCheck size={12} strokeWidth={1.75} />}
                      onClick={() => void handleRequestAccessibility()}
                    >
                      去授权
                    </Button>
                    <Button variant="secondary" size="xs" onClick={() => void handleReclaim()}>
                      重新检测
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}

          {/* Compact single-line prefix switcher row */}
          <div className="min-h-[52px] px-4 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1 basis-[180px]">
              <div className="text-body font-medium text-primary">一键切换前缀</div>
              <p className="mt-0.5 text-footnote text-tertiary">
                {isMac ? '批量替换全部全局热键前缀（⇧ 为 Shift，推荐 ⌃⌥）' : '批量替换全部全局热键前缀（推荐 Ctrl+Alt）'}
              </p>
            </div>
            <div
              role="group"
              aria-label="一键切换前缀"
              className="inline-flex shrink-0 flex-wrap items-center gap-1 rounded-lg border border-separator bg-chrome p-0.5"
            >
              {visiblePrefixes.map((opt) => {
                const active = activeSharedPrefix === opt.prefix
                const shortLabel = isMac ? opt.macLabel : opt.winLabel
                const hintLabel = isMac ? opt.hint : (opt.winHint ?? opt.hint)
                return (
                  <Tooltip key={opt.prefix} label={`${shortLabel} · ${hintLabel}`}>
                    <button
                      type="button"
                      data-composite-row
                      aria-pressed={active}
                      onClick={() => void handleApplyPrefix(opt.prefix)}
                      className={`mv-keyboard-focus h-7 rounded-md px-2.5 text-caption font-medium tabular-nums transition-colors ${
                        active
                          ? 'bg-elevated text-accent shadow-xs border border-separator'
                          : 'border border-transparent text-secondary hover:bg-subtle hover:text-primary'
                      }`}
                    >
                      {shortLabel}
                    </button>
                  </Tooltip>
                )
              })}
            </div>
          </div>

          {/* Inline key diagnostic row inside the same settings group */}
          <div
            data-hotkey-recording={diagActive ? 'true' : undefined}
            className="min-h-[48px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
          >
            <div className="min-w-0 flex-1 basis-[200px]">
              <div className="text-body font-medium text-primary">按键拦截排查</div>
              <p className={`mt-0.5 text-footnote ${diagActive ? 'text-accent' : 'text-tertiary'}`}>
                {diagActive
                  ? diagText || '请按下组合键实时检测（按 Esc 结束）…'
                  : diagText || '实时检查系统收到的按键，排查热键冲突或拦截'}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {!isMac && (
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={reclaiming}
                  icon={<RefreshCw size={12} strokeWidth={1.75} />}
                  onClick={() => void handleReclaim()}
                >
                  重新抢占
                </Button>
              )}
              <Button
                variant={diagActive ? 'primary' : 'secondary'}
                size="xs"
                icon={<Keyboard size={12} strokeWidth={1.75} />}
                onClick={() => {
                  setRecordingId(null)
                  setDiagActive((v) => !v)
                }}
              >
                {diagActive ? '停止检测' : '检测按键'}
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Global Shortcuts Binding List */}
      {(() => {
        const renderShortcutRow = (item: GlobalShortcutEntry) => {
          const isRecording = recordingId === item.id
          const hasBinding = item.accelerator.trim().length > 0
          return (
            <div
              key={item.id}
              data-hotkey-recording={isRecording ? 'true' : undefined}
              className="min-h-[52px] px-4 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 transition-colors hover:bg-subtle"
            >
              <div className="min-w-0 flex-1 basis-[200px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                      !hasBinding
                        ? 'bg-tertiary/30'
                        : !item.enabled
                          ? 'bg-tertiary/40'
                          : item.registered
                            ? 'bg-success'
                            : 'bg-warning'
                    }`}
                  />
                  <span className="text-body font-medium text-primary">{item.label}</span>
                  {!hasBinding ? (
                    <span className="rounded-full bg-subtle px-2 py-0.5 text-caption text-tertiary">
                      未设置
                    </span>
                  ) : !item.enabled ? (
                    <span className="rounded-full bg-subtle px-2 py-0.5 text-caption text-tertiary">
                      已关闭
                    </span>
                  ) : !item.registered ? (
                    <span className="rounded-full bg-warning-soft px-2 py-0.5 text-caption font-medium text-warning">
                      {item.error || '被占用'}
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 pl-3.5 text-footnote text-tertiary">{item.description}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  variant={isRecording ? 'primary' : 'secondary'}
                  size="xs"
                  disabled={busyId === item.id}
                  icon={<Keyboard size={12} strokeWidth={1.75} />}
                  className={!isRecording && !hasBinding ? 'text-secondary' : undefined}
                  onClick={() => setRecordingId(isRecording ? null : item.id)}
                >
                  {isRecording
                    ? isPluginShortcutId(item.id) && hasBinding
                      ? '请按下组合键（Backspace 清除）'
                      : '请按下组合键（Esc 取消）'
                    : hasBinding
                      ? formatShortcut(item.accelerator, isMac)
                      : '录制快捷键'}
                </Button>
                <Button
                  variant="plain"
                  size="xs"
                  title={`立即测试触发「${item.label}」`}
                  icon={<Play size={12} strokeWidth={1.75} />}
                  onClick={() => void handleTest(item.id, item.label)}
                >
                  测试
                </Button>
                <Switch
                  ariaLabel={`启用${item.label}全局快捷键`}
                  checked={item.enabled}
                  disabled={busyId === item.id}
                  onChange={(checked) => {
                    if (checked && !hasBinding) {
                      setRecordingId(item.id)
                      return
                    }
                    void handleToggleEnabled(item.id, checked)
                  }}
                />
              </div>
            </div>
          )
        }

        return (
          <>
            {systemItems.length > 0 && (
              <div className="space-y-2">
                <div className="px-1 flex items-center justify-between gap-2">
                  <span className="text-caption font-semibold text-secondary tracking-wide">系统快捷键</span>
                  <span className="text-caption text-tertiary">点击右侧键帽即可录制新组合</span>
                </div>
                <div className="mv-settings-group overflow-hidden">
                  {systemItems.map(renderShortcutRow)}
                </div>
              </div>
            )}

            {pluginItems.length > 0 && (
              <div className="space-y-2">
                <div className="px-1 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-caption font-semibold text-secondary tracking-wide">
                      已启用插件快捷键
                    </span>
                    <span className="text-caption text-tertiary tabular-nums">
                      已绑定 {boundPluginCount}/{totalPluginItems.length}
                    </span>
                  </div>
                  <span className="text-caption text-tertiary">
                    仅展示插件中心已启用的插件，录制时按 Backspace 可清除
                  </span>
                </div>
                <div className="mv-settings-group overflow-hidden">
                  {pluginItems.map(renderShortcutRow)}
                </div>
              </div>
            )}
          </>
        )
      })()}
    </section>
  )
}

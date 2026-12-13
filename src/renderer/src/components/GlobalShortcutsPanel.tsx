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
  GlobalShortcutId,
  GlobalShortcutPrefix,
  GlobalShortcutsState
} from '@shared/types'
import { Button, Kbd, Switch, formatShortcut } from '../ui'
import { keyboardEventToAccelerator } from '../utils/hotkeyAccelerator'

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
  macOnly?: boolean
}> = [
  { prefix: 'Control+Alt', macLabel: '⌃⌥', winLabel: 'Ctrl+Alt', hint: '推荐零冲突' },
  { prefix: 'Command+Control', macLabel: '⌃⌘', winLabel: 'Ctrl+Win', hint: 'macOS 高优先级', macOnly: true },
  { prefix: 'Control+Shift', macLabel: '⌃⇧', winLabel: 'Ctrl+Shift', hint: '单手组合' },
  { prefix: 'Alt+Shift', macLabel: '⌥⇧', winLabel: 'Alt+Shift', hint: '默认组合' },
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
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape' || event.code === 'Escape') {
        setRecordingId(null)
        return
      }
      const accel = keyboardEventToAccelerator(event, isMac)
      if (!accel) return
      const targetId = recordingId
      setRecordingId(null)
      setBusyId(targetId)
      void window.api
        .updateGlobalShortcut(targetId, { accelerator: accel, enabled: true })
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
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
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
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      void window.api.setGlobalShortcutsPaused(false).catch(() => undefined)
    }
  }, [diagActive, state.platform])

  const isMac = state.platform === 'darwin'
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const filteredItems = normalizedQuery
    ? state.items.filter((item) =>
        [item.label, item.description, item.accelerator, formatShortcut(item.accelerator, isMac)].some(
          (val) => val.toLocaleLowerCase().includes(normalizedQuery)
        )
      )
    : state.items

  if (normalizedQuery && filteredItems.length === 0) return null

  const activeCount = state.items.filter((i) => i.enabled && i.registered).length
  const issueCount = state.items.filter((i) => i.enabled && !i.registered).length
  const visiblePrefixes = PREFIX_OPTIONS.filter((opt) => !opt.macOnly || isMac)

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
          {filteredItems.map((item) => (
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
    <section className="mb-5 space-y-3">
      <div
        data-guide-target="global-shortcuts"
        data-guide-section="全局快捷键"
        className="flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex items-center gap-2">
          <Globe size={15} strokeWidth={1.75} className="text-accent" />
          <div>
            <h3 className="text-callout font-semibold text-primary">
              全局快捷键
            </h3>
            <p className="text-caption text-tertiary">
              后台运行时可在任意应用中呼出
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-caption">
          <span className="inline-flex items-center gap-1 rounded-md bg-success-soft px-2 py-0.5 text-success">
            <CheckCircle2 size={12} strokeWidth={1.75} />
            {activeCount} 项已生效
          </span>
          {issueCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md bg-warning-soft px-2 py-0.5 text-warning">
              <AlertTriangle size={12} strokeWidth={1.75} />
              {issueCount} 项冲突
            </span>
          )}
        </div>
      </div>

      {/* macOS High-Priority CGEventTap Engine Card */}
      {isMac && state.highPrioritySupported && (
        <div className="rounded-lg border border-separator bg-subtle px-3.5 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {state.engine === 'event-tap' ? (
                <Zap size={14} strokeWidth={1.75} className="text-success shrink-0" />
              ) : (
                <ShieldCheck size={14} strokeWidth={1.75} className="text-warning shrink-0" />
              )}
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-footnote font-medium text-primary">
                    系统最高优先级引擎（CGEventTap）
                  </span>
                  {state.engine === 'event-tap' ? (
                    <span className="rounded-md bg-success-soft px-1.5 py-0.5 text-caption text-success">
                      运行中 · 高优先级
                    </span>
                  ) : state.highPriorityEnabled && !state.accessibilityTrusted ? (
                    <span className="rounded-md bg-warning-soft px-1.5 py-0.5 text-caption text-warning">
                      等待辅助功能授权
                    </span>
                  ) : (
                    <span className="rounded-md bg-elevated px-1.5 py-0.5 text-caption text-tertiary">
                      标准引擎
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-caption text-tertiary">
                  优先响应全局热键，避免被其他应用拦截
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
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

          {state.lastTriggered && (
            <p className="text-caption text-secondary">
              最近一次全局触发：<strong>{state.lastTriggered.label}</strong>（
              {state.lastTriggered.engine === 'event-tap' ? 'CGEventTap 最高优先级' : '标准全局引擎'} ·{' '}
              {new Date(state.lastTriggered.at).toLocaleTimeString()}）
            </p>
          )}

          {state.highPriorityEnabled && !state.accessibilityTrusted && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-separator bg-window px-3 py-2">
              <span className="text-caption text-secondary">
                在「辅助功能」中勾选 <strong>MarkVault</strong> 即可启用
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="primary"
                  size="xs"
                  icon={<ShieldCheck size={12} strokeWidth={1.75} />}
                  onClick={() => void handleRequestAccessibility()}
                >
                  去授权辅助功能
                </Button>
                <Button variant="secondary" size="xs" onClick={() => void handleReclaim()}>
                  已授权，立即检测
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-separator bg-subtle px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-caption text-secondary">一键切换前缀：</span>
          {visiblePrefixes.map((opt) => (
            <Button
              key={opt.prefix}
              variant="secondary"
              size="xs"
              title={opt.hint}
              onClick={() => void handleApplyPrefix(opt.prefix)}
            >
              {isMac ? opt.macLabel : opt.winLabel} · {opt.hint}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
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
            variant="plain"
            size="xs"
            icon={<RotateCcw size={12} strokeWidth={1.75} />}
            onClick={() => void handleReset()}
          >
            恢复默认
          </Button>
        </div>
      </div>

      {isMac && (
        <p className="text-caption text-tertiary">
          <Kbd keys="Shift+" isMac /> 为 Shift 键；推荐使用 <Kbd keys="Control+Alt+" isMac /> 减少热键冲突
        </p>
      )}

      <div
        data-hotkey-recording={diagActive ? 'true' : undefined}
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-separator bg-subtle px-3 py-2"
      >
        <div className="min-w-0 flex-1 text-caption text-secondary">
          {diagActive
            ? diagText || '请按下组合键检测（Esc 结束）…'
            : diagText || '点击「检测按键」排查热键拦截'}
        </div>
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

      <div className="mv-card divide-y divide-separator">
        {filteredItems.map((item) => {
          const isRecording = recordingId === item.id
          return (
            <div
              key={item.id}
              data-hotkey-recording={isRecording ? 'true' : undefined}
              className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-footnote font-medium text-primary">{item.label}</span>
                  {!item.enabled ? (
                    <span className="rounded-md bg-subtle px-1.5 py-0.5 text-caption text-tertiary">
                      已关闭
                    </span>
                  ) : item.registered ? (
                    <span className="rounded-md bg-success-soft px-1.5 py-0.5 text-caption text-success">
                      {state.engine === 'event-tap' ? '已生效 · 最高优先级' : '已生效'}
                    </span>
                  ) : (
                    <span className="rounded-md bg-warning-soft px-1.5 py-0.5 text-caption text-warning">
                      {item.error || '被占用'}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-caption text-tertiary">{item.description}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  variant={isRecording ? 'primary' : 'secondary'}
                  size="xs"
                  disabled={busyId === item.id}
                  icon={<Keyboard size={12} strokeWidth={1.75} />}
                  onClick={() => setRecordingId(isRecording ? null : item.id)}
                >
                  {isRecording ? '请按下组合键（Esc 取消）' : formatShortcut(item.accelerator, isMac)}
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
                  onChange={(checked) => void handleToggleEnabled(item.id, checked)}
                />
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

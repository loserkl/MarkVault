import React, { useEffect, useState } from 'react'
import { CheckCircle2, ChevronRight, RefreshCw, TriangleAlert } from 'lucide-react'
import type { SyncLog, SyncPhase, SyncStatus } from '@shared/types'
import { formatDateTime, formatRelativeTime } from '../utils/format'
import { Button, Popover, Tooltip, Kbd, useToast } from '../ui'
import { shortcut } from '../data/shortcuts'

interface SyncStatusPillProps {
  status: SyncStatus
  compact?: boolean
  onSyncNow: () => Promise<{ ok: boolean; message: string } | undefined>
  onResumeSync: () => void
  onOpenSyncSettings: (highlightIssue?: boolean) => void
  onOpenSyncLogs: () => void
  onOpenConflicts?: () => void
}

function phaseLabel(phase?: SyncPhase): string {
  switch (phase) {
    case 'preflight':
    case 'snapshot':
    case 'commit': return '准备快照…'
    case 'fetch': return '正在拉取…'
    case 'integrate': return '正在合并…'
    case 'push': return '正在上传…'
    default: return '正在同步…'
  }
}

function formatCountdown(targetMs: number | null, nowMs: number): string {
  if (!targetMs) return '稍后重试'
  const seconds = Math.max(1, Math.ceil((targetMs - nowMs) / 1000))
  return seconds < 60 ? `${seconds} 秒后重试` : `${Math.ceil(seconds / 60)} 分钟后重试`
}

export const SyncStatusPill = React.memo(function SyncStatusPill({ status, compact = false, onSyncNow, onResumeSync, onOpenSyncSettings, onOpenSyncLogs, onOpenConflicts }: SyncStatusPillProps) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const [nowMs, setNowMs] = useState(Date.now())
  const [logs, setLogs] = useState<SyncLog[]>([])
  const [remote, setRemote] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)
  const sync = async () => {
    if (syncing) return
    setSyncing(true); setResult(null)
    try { setResult(await onSyncNow() ?? { ok: false, message: '请先保存当前笔记' }) }
    catch (error) { setResult({ ok: false, message: String(error) }) }
    finally { setSyncing(false) }
  }
  const [failed, setFailed] = useState(false)
  const toast = useToast()

  useEffect(() => {
    if (!status.lastSyncedAt && status.state !== 'backoff') return
    const intervalMs = status.state === 'backoff' ? 10_000 : 60_000
    const tick = () => { if (!document.hidden) setNowMs(Date.now()) }
    const timer = window.setInterval(tick, intervalMs)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [status.lastSyncedAt, status.state])
  useEffect(() => {
    if (!anchor) return
    let current = true
    setFailed(false)
    void Promise.all([window.api.listSyncLogs(), window.api.getGitConfig()]).then(([entries, config]) => {
      if (!current) return
      setLogs(entries.slice().sort((a, b) => b.syncedAt - a.syncedAt).slice(0, 5))
      const url = config.remoteUrl
      try {
        const parsed = new URL(url)
        setRemote(parsed.hostname ? parsed.hostname + parsed.pathname : '')
      } catch {
        const ssh = /^(?:[^@/]+@)?([^:/]+):(.+)$/.exec(url)
        setRemote(ssh ? `${ssh[1]}/${ssh[2]}` : '')
      }
    }).catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [anchor, status.lastAttemptAt, status.lastSyncedAt])

  const label = status.state === 'unconfigured' ? '尚未配置同步'
    : status.state === 'syncing' ? phaseLabel(status.phase)
    : status.state === 'offline' ? '离线'
    : status.state === 'backoff' ? formatCountdown(status.nextRetryAt, nowMs)
    : ['blocked', 'error'].includes(status.state) ? '需要处理'
    : status.state === 'paused' ? '已暂停'
    : status.state === 'pending' ? '有未同步的更改'
    : status.lastSyncedAt ? `已同步 · ${formatRelativeTime(status.lastSyncedAt)}` : '已就绪'
  const dot = status.state === 'syncing' ? 'bg-accent mv-pulse-dot'
    : ['blocked', 'error', 'paused'].includes(status.state) ? 'bg-danger'
    : ['pending', 'backoff'].includes(status.state) ? 'bg-warning'
    : ['synced', 'idle'].includes(status.state) ? 'bg-success' : 'bg-tertiary'
  const closeAnd = (action: () => void) => {
    setAnchor(null)
    action()
  }
  return <>
    <Tooltip label={label} side={compact ? 'right' : 'top'}>
      <Button variant="plain" size="xs" type="button" aria-label={`同步状态：${label}`} aria-expanded={!!anchor}
        className={compact ? 'mv-rail-sync mv-keyboard-focus titlebar-no-drag' : 'mv-keyboard-focus flex h-6 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-caption hover:bg-subtle'}
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}>
        {status.state === 'syncing' && !compact ? <RefreshCw size={12} className="shrink-0 animate-spin text-accent"/> : <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`}/>}
        {!compact && <span className="mv-sync-label truncate">{label}</span>}
        {compact && <span className="mv-rail-label">{label}</span>}
      </Button>
    </Tooltip>
    <Popover label="同步中心" open={!!anchor} anchorEl={anchor} align="right" placement={compact ? 'right-start' : 'bottom'} widthClass="w-[320px] max-w-[calc(100vw-16px)]" onClose={() => setAnchor(null)}>
      <div className="space-y-3 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-body font-semibold"><span className={`h-2 w-2 shrink-0 rounded-full ${dot}`}/><span className="truncate">{label}</span></span>
          <Button size="sm" variant="primary" loading={syncing || status.state === 'syncing'} onClick={() => status.state === 'unconfigured' ? closeAnd(() => onOpenSyncSettings(false)) : void sync()}>{status.state === 'unconfigured' ? '去设置' : '立即同步'}</Button>
        </div>
        {result && <div role="status" className={`flex items-center justify-between gap-1 rounded-md p-2 text-caption ${result.ok ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'}`}><span>{result.message}</span>{!result.ok && <Button variant="link" onClick={() => void sync()}>重试</Button>}</div>}
        {status.conflictCount > 0 && <Button variant="danger" size="xs" type="button" className="w-full text-left" onClick={() => closeAnd(() => onOpenConflicts ? onOpenConflicts() : onOpenSyncSettings(true))}><TriangleAlert size={14}/><span className="flex-1">有 {status.conflictCount} 个同步冲突 · 去处理</span><ChevronRight size={13}/></Button>}
        <div className="space-y-1 text-caption text-tertiary">
          <p>上次同步：{status.lastSyncedAt ? formatDateTime(status.lastSyncedAt) : '尚未同步'}</p>
          {remote && <p className="break-all">远程：{remote} · {status.currentBranch}</p>}
          <p>本机：{status.pendingChanges ? '有未同步的改动' : '无待提交改动'}</p>
          {(status.ahead > 0 || status.behind > 0) && <p>待推送 {status.ahead} 个提交 · 远端新增 {status.behind}</p>}
          {status.nextSyncAt && status.state !== 'paused' && status.state !== 'blocked' && <p>下次同步：{formatDateTime(status.nextSyncAt)}</p>}
        </div>
        {status.lastError && <p className="break-words rounded-lg bg-danger-soft p-2 text-caption text-danger">{status.lastError}</p>}
        <div className="border-t border-separator pt-2">
          <h3 className="mb-2 font-semibold text-body">最近记录</h3>
          {failed ? <p className="text-caption text-danger">无法读取同步记录</p> : logs.length ? logs.map((log) => (
            <div key={log.id} className="flex items-start gap-1.5 py-1 text-caption">
              {log.status === 'error' || log.conflictCount ? <TriangleAlert size={13} className="mt-0.5 shrink-0 text-warning"/> : <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-success"/>}
              <span className="shrink-0 text-tertiary">{formatDateTime(log.syncedAt).slice(11, 16)}</span>
              <span className="min-w-0 flex-1 line-clamp-2 text-secondary">{log.message}</span>
            </div>
          )) : <p className="text-caption text-tertiary">暂无同步记录</p>}
        </div>
        <div className="flex flex-wrap items-center gap-1 border-t border-separator pt-2">
          {status.state !== 'unconfigured' && <Button size="sm" variant="plain" onClick={() => {
            if (status.state === 'paused') closeAnd(onResumeSync)
            else closeAnd(() => void window.api.pauseSync().catch((error) => toast({kind:'error',message:`暂停同步失败：${String(error)}，请重试`})))
          }}>{status.state === 'paused' ? '恢复同步' : '暂停同步'}</Button>}
          <Button size="sm" variant="plain" onClick={() => closeAnd(onOpenSyncLogs)}>查看同步日志</Button>
          <Button size="sm" variant="plain" onClick={() => closeAnd(() => onOpenSyncSettings(status.state === 'blocked'))}>同步设置</Button>
          <Kbd keys={shortcut('sync')}/>
        </div>
      </div>
    </Popover>
  </>
})

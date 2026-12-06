import React from 'react'
import {
  RefreshCw,
  Cloud,
  CloudOff,
  CheckCircle2,
  AlertCircle,
  Clock,
  Database,
  AlertTriangle
} from 'lucide-react'
import type { SyncStatus, VaultStats } from '@shared/types'
import { formatBytes, formatRelativeTime } from '../utils/format'

interface StatusBarProps {
  wordCount: number
  syncStatus: SyncStatus
  stats: VaultStats | null
  saving: boolean
  onSyncNow: () => void
  onOpenSyncSettings: () => void
  onOpenConflicts: () => void
}

export const StatusBar: React.FC<StatusBarProps> = ({
  wordCount,
  syncStatus,
  stats,
  saving,
  onSyncNow,
  onOpenSyncSettings,
  onOpenConflicts
}) => {
  const renderSyncBadge = () => {
    if (syncStatus.state === 'syncing') {
      return (
        <span className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400">
          <RefreshCw className="w-3 h-3 animate-spin" />
          正在同步 SQLite 至 Git...
        </span>
      )
    }
    if (syncStatus.state === 'unconfigured') {
      return (
        <button
          onClick={onOpenSyncSettings}
          className="flex items-center gap-1.5 text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
        >
          <CloudOff className="w-3 h-3" />
          未配置远程 Git（点击绑定 Gitee / GitHub）
        </button>
      )
    }
    if (syncStatus.state === 'error') {
      return (
        <button
          onClick={onOpenSyncSettings}
          title={syncStatus.lastError || ''}
          className="flex items-center gap-1.5 text-rose-600 dark:text-rose-400 hover:underline max-w-xs truncate"
        >
          <AlertCircle className="w-3 h-3 shrink-0" />
          <span className="truncate">同步失败: {syncStatus.lastError}</span>
        </button>
      )
    }
    if (syncStatus.state === 'pending') {
      return (
        <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
          <Clock className="w-3 h-3" />
          有待同步更改 · 上次: {formatRelativeTime(syncStatus.lastSyncedAt)}
        </span>
      )
    }
    if (syncStatus.state === 'synced') {
      return (
        <button
          onClick={onOpenSyncSettings}
          className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 hover:underline"
        >
          <CheckCircle2 className="w-3 h-3" />
          Git 已同步 ({formatRelativeTime(syncStatus.lastSyncedAt)})
        </button>
      )
    }
    return (
      <button
        onClick={onOpenSyncSettings}
        className="flex items-center gap-1.5 text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
      >
        <Cloud className="w-3 h-3" />
        分支: {syncStatus.currentBranch}
      </button>
    )
  }

  return (
    <footer className="h-7 shrink-0 px-3.5 bg-[#f6f7f9] dark:bg-[#11151e] border-t border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
      <div className="flex items-center gap-3 min-w-0">
        <span className="tabular-nums font-medium">{wordCount.toLocaleString()} 字</span>
        {saving && <span className="text-indigo-500">保存中...</span>}
        {stats && (
          <button
            onClick={onOpenSyncSettings}
            title="查看仓库存储空间与 SQLite 状态"
            className="hidden sm:flex items-center gap-1 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
          >
            <Database className="w-3 h-3" />
            <span>SQLite: {formatBytes(stats.snapshotDbBytes || stats.workingDbBytes)}</span>
          </button>
        )}
        {syncStatus.conflictCount > 0 && (
          <button
            onClick={onOpenConflicts}
            className="flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium hover:underline"
          >
            <AlertTriangle className="w-3 h-3" />
            {syncStatus.conflictCount} 份冲突副本待处理
          </button>
        )}
      </div>

      <div className="flex items-center gap-2.5 min-w-0">
        {renderSyncBadge()}
        <button
          onClick={onSyncNow}
          disabled={syncStatus.state === 'syncing'}
          title="立即生成 SQLite 快照并同步至 Git (Cmd/Ctrl + Shift + S)"
          className="px-2.5 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white text-slate-700 dark:text-slate-200 disabled:opacity-50 flex items-center gap-1 transition-colors font-medium"
        >
          <RefreshCw className={`w-3 h-3 ${syncStatus.state === 'syncing' ? 'animate-spin' : ''}`} />
          同步
        </button>
      </div>
    </footer>
  )
}

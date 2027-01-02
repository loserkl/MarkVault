import React, { useState } from 'react'
import {
  AppWindow,
  Clock,
  Download,
  FileText,
  FolderOpen,
  HardDrive,
  Home,
  Monitor,
  NotebookPen,
  RefreshCw,
  Trash2,
  Upload
} from 'lucide-react'
import {
  formatBytes,
  formatPercent,
  type DiskQuickLocation,
  type DiskScanProgress,
  type DiskSizeMetric,
  type DiskVolumeInfo
} from '@shared/diskAnalyzer'
import { Button, IconButton, useDelayedLoading } from '../../../ui'
import { formatRelativeTime } from '../../../utils/format'

export interface RecentDiskScan {
  path: string
  name: string
  sizeBytes: number
  diskSizeBytes?: number
  scannedAt: number
}

interface DiskHomeOverviewProps {
  volumes: DiskVolumeInfo[]
  quickLocations: DiskQuickLocation[]
  recentScans: RecentDiskScan[]
  metric: DiskSizeMetric
  isMac?: boolean
  loading: boolean
  activeWorkspace?: {
    path: string
    scanning: boolean
    progress: DiskScanProgress | null
  } | null
  onReturnToWorkspace?: () => void
  onCancelScan?: () => void
  onScanPath: (targetPath: string) => void
  onChooseDirectory: () => void
  onRefresh: () => void
  onClearRecent: () => void
}

function quickLocationIcon(kind: DiskQuickLocation['kind']) {
  switch (kind) {
    case 'home':
      return <Home className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} />
    case 'downloads':
      return <Download className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} />
    case 'desktop':
      return <Monitor className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} />
    case 'documents':
      return <FileText className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} />
    case 'vault':
      return <NotebookPen className="w-4 h-4 text-important shrink-0" strokeWidth={1.75} />
    case 'applications':
      return <AppWindow className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} />
  }
}

export const DiskHomeOverview: React.FC<DiskHomeOverviewProps> = ({
  volumes,
  quickLocations,
  recentScans,
  metric,
  isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform),
  loading,
  activeWorkspace,
  onReturnToWorkspace,
  onCancelScan,
  onScanPath,
  onChooseDirectory,
  onRefresh,
  onClearRecent
}) => {
  const [dragOver, setDragOver] = useState(false)
  const showLoading = useDelayedLoading(loading)

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files ?? [])
    if (files.length === 0) return
    const firstPath = window.api?.getPathForFile?.(files[0])
    if (firstPath) {
      onScanPath(firstPath)
    }
  }

  return (
    <div
      data-guide-target="disk-target-picker"
      onDragOver={(e) => {
        e.preventDefault()
        if (!dragOver) setDragOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false)
        }
      }}
      onDrop={handleDrop}
      className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-5 space-y-6 relative"
    >
      {dragOver && (
        <div className="absolute inset-3 z-20 rounded-xl border-2 border-dashed border-accent bg-accent-soft/95 flex flex-col items-center justify-center gap-2 pointer-events-none">
          <Upload className="w-8 h-8 text-accent" strokeWidth={1.75} />
          <div className="text-headline text-primary">释放以立即分析此文件夹</div>
          <div className="text-caption text-secondary">支持任意本地磁盘或目录</div>
        </div>
      )}

      {/* Active scan or existing workspace quick return banner */}
      {activeWorkspace && onReturnToWorkspace && (
        <div className="rounded-xl border border-accent/30 bg-accent-soft/60 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {activeWorkspace.scanning ? (
              <RefreshCw className="w-4 h-4 text-accent animate-spin shrink-0" strokeWidth={2} />
            ) : (
              <HardDrive className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} />
            )}
            <div className="min-w-0">
              <div className="text-footnote font-medium text-primary truncate">
                {activeWorkspace.scanning
                  ? `后台正在扫描：${activeWorkspace.path}`
                  : `已有分析结果：${activeWorkspace.path}`}
              </div>
              {activeWorkspace.scanning && activeWorkspace.progress && (
                <div className="text-caption text-secondary tabular-nums">
                  已发现 {activeWorkspace.progress.scannedFiles.toLocaleString()} 文件 ·{' '}
                  {formatBytes(
                    metric === 'allocated'
                      ? activeWorkspace.progress.scannedDiskBytes
                      : activeWorkspace.progress.scannedBytes
                  )}
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {activeWorkspace.scanning && onCancelScan && (
              <Button size="xs" variant="secondary" onClick={onCancelScan}>
                取消扫描
              </Button>
            )}
            <Button size="xs" variant="primary" onClick={onReturnToWorkspace}>
              {activeWorkspace.scanning ? '查看扫描进度' : '返回当前分析'}
            </Button>
          </div>
        </div>
      )}

      {/* Hero header & custom directory picker */}
      <div className="rounded-xl border border-separator bg-elevated p-4 flex flex-wrap items-center justify-between gap-4 shadow-card">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-accent-soft text-accent flex items-center justify-center shrink-0">
            <HardDrive className="w-5 h-5" strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <div className="text-headline text-primary">选择磁盘卷或文件夹开始空间分析</div>
            <div className="text-caption text-secondary mt-0.5">
              支持旭日图、矩形树图、大文件排行与清理篮暂存，安全移至{isMac ? '废纸篓' : '回收站'}或彻底释放空间
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            size="sm"
            variant="secondary"
            icon={<RefreshCw className={`w-3.5 h-3.5 ${showLoading ? 'animate-spin' : ''}`} strokeWidth={1.75} />}
            onClick={onRefresh}
            disabled={loading}
          >
            刷新卷
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={onChooseDirectory}
          >
            选择任意目录…
          </Button>
        </div>
      </div>

      {/* Mounted Volumes Grid */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-callout text-primary">本地磁盘卷</h2>
          <span className="text-caption text-tertiary tabular-nums">
            共检测到 {volumes.length} 个挂载卷
          </span>
        </div>
        {volumes.length === 0 ? (
          loading ? (
            showLoading ? (
              <div className="rounded-xl border border-separator bg-elevated p-5 text-center text-caption text-tertiary">
                正在读取磁盘卷信息…
              </div>
            ) : null
          ) : (
            <div className="rounded-xl border border-separator bg-elevated p-5 text-center text-caption text-tertiary">
              未检测到可分析的本地磁盘卷，请点击右上角「选择任意目录…」
            </div>
          )
        ) : (
          <div className="grid grid-cols-1 min-[720px]:grid-cols-2 min-[1060px]:grid-cols-3 gap-3">
            {volumes.map((vol) => {
              const ratio = vol.totalBytes > 0 ? vol.usedBytes / vol.totalBytes : 0
              const pct = Math.min(100, Math.max(0, ratio * 100))
              const barColor =
                pct >= 92 ? 'bg-danger' : pct >= 80 ? 'bg-warning' : 'bg-accent'
              const pctBadgeClass =
                pct >= 92
                  ? 'bg-danger-soft text-danger'
                  : pct >= 80
                    ? 'bg-warning-soft text-warning'
                    : 'bg-accent-soft text-accent'

              return (
                <div
                  key={vol.id}
                  className="rounded-xl border border-separator bg-elevated p-4 flex flex-col gap-3 shadow-card hover:border-separator-strong transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-callout text-primary truncate" title={vol.name}>
                          {vol.name}
                        </span>
                        {vol.isSystem && (
                          <span className="px-1.5 py-0.5 rounded-sm bg-subtle text-tertiary text-micro shrink-0">
                            系统卷
                          </span>
                        )}
                      </div>
                      <div className="text-caption text-tertiary font-mono truncate mt-0.5" title={vol.mountPath}>
                        {vol.mountPath}
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-caption font-medium tabular-nums shrink-0 ${pctBadgeClass}`}>
                      {formatPercent(vol.usedBytes, vol.totalBytes)}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <div className="h-2 w-full rounded-full bg-subtle overflow-hidden">
                      <div
                        className={`h-full w-full origin-left transition-transform duration-[var(--mv-dur-base)] ${barColor}`}
                        style={{ transform: `scaleX(${Math.max(0, Math.min(1, pct / 100))})` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-caption text-secondary tabular-nums">
                      <span>
                        已用 {formatBytes(vol.usedBytes)} / {formatBytes(vol.totalBytes)}
                      </span>
                      <span className="text-tertiary">剩余 {formatBytes(vol.availableBytes)}</span>
                    </div>
                  </div>

                  <div className="pt-0.5 flex justify-end">
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => onScanPath(vol.mountPath)}
                    >
                      扫描此卷
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* Quick Locations */}
      {quickLocations.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-callout text-primary">常用目录快速扫描</h2>
            <span className="text-caption text-tertiary">也可将文件夹直接拖入窗口</span>
          </div>
          <div className="grid grid-cols-2 min-[760px]:grid-cols-3 gap-2.5">
            {quickLocations.map((loc) => (
              <button
                key={loc.id}
                type="button"
                data-composite-row
                onClick={() => onScanPath(loc.path)}
                className="group text-left rounded-xl border border-separator bg-elevated hover:bg-subtle hover:border-separator-strong px-3.5 py-3 flex items-center gap-3 transition-colors"
              >
                <div className="w-8 h-8 rounded-lg bg-subtle group-hover:bg-window flex items-center justify-center shrink-0">
                  {quickLocationIcon(loc.kind)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-body font-medium text-primary truncate">{loc.label}</div>
                  <div className="text-caption text-tertiary font-mono truncate" title={loc.path}>
                    {loc.path}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Recent Scans */}
      {recentScans.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-callout text-primary flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-tertiary" strokeWidth={1.75} />
              最近扫描记录
            </h2>
            <IconButton size="xs" label="清空最近记录" onClick={onClearRecent}>
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
          <div className="rounded-xl border border-separator bg-elevated divide-y divide-separator overflow-hidden">
            {recentScans.map((item) => (
              <button
                key={item.path}
                type="button"
                data-composite-row
                onClick={() => onScanPath(item.path)}
                className="w-full text-left px-3.5 py-2.5 hover:bg-subtle flex items-center justify-between gap-3 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-body font-medium text-primary truncate">{item.name}</div>
                  <div className="text-caption text-tertiary font-mono truncate" title={item.path}>
                    {item.path}
                  </div>
                </div>
                <div className="text-right shrink-0 tabular-nums">
                  <div className="text-footnote font-medium text-primary">
                    {formatBytes(
                      metric === 'allocated' && typeof item.diskSizeBytes === 'number'
                        ? item.diskSizeBytes
                        : item.sizeBytes
                    )}
                  </div>
                  <div className="text-micro text-tertiary">{formatRelativeTime(item.scannedAt)}</div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

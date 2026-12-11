import { MANAGEMENT_GUIDES } from '../data/pageGuides'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  BellPlus,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Cpu,
  Database,
  FileText,
  Flame,
  FolderOpen,
  Globe,
  HardDrive,
  Hash,
  Keyboard,
  LayoutDashboard,
  Pin,
  Play,
  Puzzle,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp
} from 'lucide-react'
import type {
  AppMemoryStats,
  Folder,
  GlobalShortcutsState,
  HealthCheckReport,
  HeatmapDay,
  InstalledPluginRecord,
  NoteSummary,
  NoteTaskItem,
  SyncLog,
  SyncStatus,
  Tag,
  VaultInsights,
  VaultStats
} from '@shared/types'
import {
  Button,
  Checkbox,
  EmptyState,
  IconButton,
  Kbd,
  SegmentedControl,
  Sheet,
  Switch
} from '../ui'
import { formatBytes, formatDateTime, formatRelativeTime } from '../utils/format'
import { MemoryMonitorCard } from './MemoryMonitorCard'
import { PluginIcon } from './PluginIcon'

export type VisualManagementTab = 'memory' | 'storage' | 'insights' | 'extensions'

interface VisualManagementModalProps {
  open: boolean
  initialTab?: VisualManagementTab
  isMac: boolean
  folders: Folder[]
  tags: Tag[]
  notes: NoteSummary[]
  plugins: InstalledPluginRecord[]
  syncStatus: SyncStatus
  onClose: () => void
  onOpenNote: (noteId: string) => void
  onSelectFolder: (folderId: string | null) => void
  onSelectTag: (tagId: string) => void
  onOpenPlugin: (pluginId: string) => void
  onTogglePluginEnabled: (pluginId: string, enabled: boolean) => Promise<void>
  onTogglePluginPinned: (pluginId: string, pinned: boolean) => Promise<void>
  onOpenPluginCenter: () => void
  onSyncNow: () => Promise<{ ok: boolean; message: string } | undefined>
  onPauseSync: () => Promise<void>
  onResumeSync: () => Promise<void>
  onOpenSettings: (
    tab?: 'general' | 'appearance' | 'ai' | 'sync' | 'storage' | 'about',
    highlightIssue?: boolean
  ) => void
  onOpenVaultInOs: () => void
  onStatsRefresh: () => Promise<void>
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

function formatMb(bytes: number): string {
  const mb = Math.max(0, bytes) / (1024 * 1024)
  return mb >= 100 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`
}

function formatGb(bytes: number): string {
  const gb = Math.max(0, bytes) / (1024 * 1024 * 1024)
  return gb >= 10 ? `${gb.toFixed(1)} GB` : `${gb.toFixed(2)} GB`
}

function heatCellClass(count: number): string {
  if (count <= 0) return 'bg-subtle border-separator/50'
  if (count === 1) return 'bg-accent/25 border-accent/20'
  if (count === 2) return 'bg-accent/50 border-accent/30'
  if (count <= 4) return 'bg-accent/75 border-accent/40'
  return 'bg-accent border-accent'
}

export const VisualManagementModal: React.FC<VisualManagementModalProps> = ({
  open,
  initialTab = 'memory',
  isMac,
  folders,
  tags,
  notes,
  plugins,
  syncStatus,
  onClose,
  onOpenNote,
  onSelectFolder,
  onSelectTag,
  onOpenPlugin,
  onTogglePluginEnabled,
  onTogglePluginPinned,
  onOpenPluginCenter,
  onSyncNow,
  onPauseSync,
  onResumeSync,
  onOpenSettings,
  onOpenVaultInOs,
  onStatsRefresh,
  onToast
}) => {
  const [tab, setTab] = useState<VisualManagementTab>(initialTab)

  // Tab 1: Memory
  const [memoryStats, setMemoryStats] = useState<AppMemoryStats | null>(null)

  // Tab 2: Storage & Health
  const [vaultStats, setVaultStats] = useState<VaultStats | null>(null)
  const [health, setHealth] = useState<HealthCheckReport | null>(null)
  const [storageBusy, setStorageBusy] = useState(false)

  // Tab 3: Insights & Tasks
  const [insights, setInsights] = useState<VaultInsights | null>(null)
  const [selectedDay, setSelectedDay] = useState<HeatmapDay | null>(null)
  const [tasks, setTasks] = useState<NoteTaskItem[]>([])
  const [taskFilter, setTaskFilter] = useState('')
  const [includeDoneTasks, setIncludeDoneTasks] = useState(false)
  const [insightsLoading, setInsightsLoading] = useState(false)

  // Tab 4: Extensions, Shortcuts & Sync
  const [shortcuts, setShortcuts] = useState<GlobalShortcutsState | null>(null)
  const [syncLogs, setSyncLogs] = useState<SyncLog[]>([])
  const [syncBusy, setSyncBusy] = useState(false)
  const [reclaimingShortcuts, setReclaimingShortcuts] = useState(false)
  const [pluginBusyId, setPluginBusyId] = useState<string | null>(null)

  useLayoutEffect(() => {
    if (open) setTab(initialTab)
  }, [open, initialTab])

  const loadStorageData = useCallback(async () => {
    try {
      const st = await window.api.getVaultStats()
      setVaultStats(st)
    } catch {
      // ignore if vault closed
    }
  }, [])

  const loadInsightsData = useCallback(async () => {
    setInsightsLoading(true)
    try {
      const [ins, taskList] = await Promise.all([
        window.api.getVaultInsights(112),
        window.api.listNoteTasks({ includeDone: includeDoneTasks, limit: 200 })
      ])
      setInsights(ins)
      setTasks(taskList)
      if (ins && ins.heatmap.length > 0) {
        setSelectedDay((prev) => {
          if (prev) {
            const fresh = ins.heatmap.find((d) => d.dateKey === prev.dateKey)
            if (fresh) return fresh
          }
          const latestActive = [...ins.heatmap].reverse().find((d) => d.count > 0)
          return latestActive || ins.heatmap[ins.heatmap.length - 1]
        })
      }
    } finally {
      setInsightsLoading(false)
    }
  }, [includeDoneTasks])

  const loadExtensionsData = useCallback(async () => {
    try {
      const [sc, logs] = await Promise.all([
        window.api.getGlobalShortcuts(),
        window.api.listSyncLogs()
      ])
      setShortcuts(sc)
      setSyncLogs(logs.slice().sort((a, b) => b.syncedAt - a.syncedAt).slice(0, 6))
    } catch {
      // ignore transient error
    }
  }, [])

  // Fetch ONLY the active tab's data on demand so idle tabs stay zero-cost
  useEffect(() => {
    if (!open) return
    if (tab === 'storage') {
      void loadStorageData()
    } else if (tab === 'insights') {
      void loadInsightsData()
    } else if (tab === 'extensions') {
      void loadExtensionsData()
    }
  }, [open, tab, loadStorageData, loadInsightsData, loadExtensionsData])

  // Folder & tag distributions computed from active in-memory summaries (0 extra SQL)
  const folderDistribution = useMemo(() => {
    const activeNotes = notes.filter((n) => !n.isDeleted)
    const countMap = new Map<string | null, number>()
    for (const n of activeNotes) {
      const key = n.folderId ?? null
      countMap.set(key, (countMap.get(key) ?? 0) + 1)
    }
    const nameMap = new Map<string, string>()
    for (const f of folders) nameMap.set(f.id, f.name)

    const items: Array<{ id: string | null; name: string; count: number }> = []
    for (const [fid, count] of countMap.entries()) {
      items.push({
        id: fid,
        name: fid ? nameMap.get(fid) ?? '未命名目录' : '根目录 / 未分类',
        count
      })
    }
    items.sort((a, b) => b.count - a.count)
    return {
      total: Math.max(1, activeNotes.length),
      items: items.slice(0, 8)
    }
  }, [folders, notes])

  const tagDistribution = useMemo(() => {
    const sorted = tags
      .filter((t) => (t.noteCount ?? 0) > 0)
      .slice()
      .sort((a, b) => (b.noteCount ?? 0) - (a.noteCount ?? 0))
      .slice(0, 10)
    const maxCount = Math.max(1, sorted[0]?.noteCount ?? 1)
    return { maxCount, items: sorted }
  }, [tags])

  const storageSegments = useMemo(() => {
    if (!vaultStats) return []
    const workingBytes = vaultStats.workingDbBytes || 0
    const snapshotBytes = vaultStats.snapshotDbBytes || 0
    const gitBytes = vaultStats.gitBytes || 0
    const orphanBytes = vaultStats.orphanAttachmentBytes || 0
    const activeAssetBytes = Math.max(0, (vaultStats.assetsBytes || 0) - orphanBytes)
    const total = Math.max(1, workingBytes + snapshotBytes + activeAssetBytes + orphanBytes + gitBytes)
    return [
      { id: 'db', label: '主数据库', bytes: workingBytes, dotClass: 'bg-accent', barClass: 'bg-accent', pct: (workingBytes / total) * 100 },
      { id: 'assets', label: '图片与附件', bytes: activeAssetBytes, dotClass: 'bg-success', barClass: 'bg-success', pct: (activeAssetBytes / total) * 100 },
      { id: 'git', label: 'Git 版本库', bytes: gitBytes, dotClass: 'bg-warning', barClass: 'bg-warning', pct: (gitBytes / total) * 100 },
      { id: 'snapshot', label: '同步快照库', bytes: snapshotBytes, dotClass: 'bg-tertiary', barClass: 'bg-tertiary/60', pct: (snapshotBytes / total) * 100 },
      ...(orphanBytes > 0
        ? [{ id: 'orphan', label: '孤儿冗余附件', bytes: orphanBytes, dotClass: 'bg-danger', barClass: 'bg-danger', pct: (orphanBytes / total) * 100 }]
        : [])
    ]
  }, [vaultStats])

  const totalStorageBytes = useMemo(
    () => storageSegments.reduce((acc, s) => acc + s.bytes, 0),
    [storageSegments]
  )

  const weeks = useMemo<HeatmapDay[][]>(() => {
    if (!insights) return []
    const cols: HeatmapDay[][] = []
    for (let i = 0; i < insights.heatmap.length; i += 7) {
      cols.push(insights.heatmap.slice(i, i + 7))
    }
    return cols
  }, [insights])

  const filteredTasks = useMemo(() => {
    const q = taskFilter.trim().toLowerCase()
    if (!q) return tasks
    return tasks.filter(
      (t) => t.text.toLowerCase().includes(q) || t.noteTitle.toLowerCase().includes(q)
    )
  }, [tasks, taskFilter])

  const openTaskCount = useMemo(() => tasks.filter((t) => !t.checked).length, [tasks])

  const handleRunHealthCheck = async () => {
    setStorageBusy(true)
    try {
      const report = await window.api.runHealthCheck()
      setHealth(report)
      onToast(
        report.workingDbOk && report.searchDbOk && report.missingAssetPaths.length === 0
          ? '仓库健康巡检通过，所有数据与索引完好'
          : '巡检完成，请查看下方异常项提示',
        report.workingDbOk && report.searchDbOk ? 'success' : 'error'
      )
    } catch (err) {
      onToast(`巡检失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setStorageBusy(false)
    }
  }

  const handleCreateBackup = async () => {
    setStorageBusy(true)
    try {
      const b = await window.api.createLocalBackup()
      onToast(`已创建本地快照备份（${formatBytes(b.sizeBytes)}）`, 'success')
      await loadStorageData()
      await onStatsRefresh()
    } catch (err) {
      onToast(`创建备份失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setStorageBusy(false)
    }
  }

  const handleCleanupOrphans = async () => {
    setStorageBusy(true)
    try {
      const res = await window.api.cleanupOrphanAttachments()
      onToast(
        res.removedFiles > 0
          ? `已清理 ${res.removedFiles} 个孤儿附件，释放 ${formatBytes(res.freedBytes)}`
          : '当前没有需要清理的孤儿附件',
        'success'
      )
      await loadStorageData()
      await onStatsRefresh()
    } catch (err) {
      onToast(`清理失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setStorageBusy(false)
    }
  }

  const handleToggleTask = async (task: NoteTaskItem) => {
    const updated = await window.api.toggleNoteTaskLine(task.noteId, task.lineIndex)
    if (!updated) {
      onToast('该行内容已变更，已刷新待办列表', 'info')
    } else {
      onToast(task.checked ? '已标为未完成' : '已完成并写回原笔记', 'success')
    }
    await loadInsightsData()
  }

  const handleTurnTaskIntoReminder = async (task: NoteTaskItem) => {
    await window.api.createReminder({
      title: task.text.slice(0, 80),
      detail: `来自笔记《${task.noteTitle}》`,
      noteId: task.noteId,
      remindAt: Date.now() + 30 * 60_000,
      repeatRule: 'none',
      priority: 0
    })
    onToast('已创建 30 分钟后提醒并关联原笔记', 'success')
  }

  const handleSyncNowClick = async () => {
    if (syncBusy) return
    setSyncBusy(true)
    try {
      const res = await onSyncNow()
      if (res) onToast(res.message, res.ok ? 'success' : 'error')
      await loadExtensionsData()
    } finally {
      setSyncBusy(false)
    }
  }

  const handleReclaimShortcuts = async () => {
    if (reclaimingShortcuts) return
    setReclaimingShortcuts(true)
    try {
      const next = await window.api.reclaimGlobalShortcuts()
      setShortcuts(next)
      onToast('已重新抢占并刷新全部全局快捷键', 'success')
    } catch (err) {
      onToast(`刷新热键失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setReclaimingShortcuts(false)
    }
  }

  const osUsedPct =
    memoryStats && memoryStats.osTotalBytes > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(((memoryStats.osTotalBytes - memoryStats.osFreeBytes) / memoryStats.osTotalBytes) * 100)
          )
        )
      : 0

  const enabledPluginCount = plugins.filter((p) => p.enabled).length
  const activeShortcutCount = shortcuts?.items.filter((i) => i.enabled && i.registered).length ?? 0
  const enabledShortcutCount = shortcuts?.items.filter((i) => i.enabled).length ?? 0

  const syncTone =
    syncStatus.state === 'syncing'
      ? { dot: 'bg-accent mv-pulse-dot', label: '同步中', badge: 'bg-accent-soft text-accent' }
      : syncStatus.state === 'blocked' || syncStatus.state === 'error' || syncStatus.state === 'paused'
        ? { dot: 'bg-danger', label: syncStatus.state === 'paused' ? '已暂停' : '需要处理', badge: 'bg-danger-soft text-danger' }
        : syncStatus.state === 'pending' || syncStatus.state === 'backoff'
          ? { dot: 'bg-warning', label: '待同步', badge: 'bg-warning-soft text-warning' }
          : syncStatus.state === 'unconfigured'
            ? { dot: 'bg-tertiary', label: '未配置', badge: 'bg-subtle text-tertiary' }
            : { dot: 'bg-success', label: '已同步', badge: 'bg-success-soft text-success' }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="可视化管理中心"
      pageGuide={MANAGEMENT_GUIDES[tab]}
      subtitle="内存、存储、写作与扩展总览"
      icon={<LayoutDashboard className="w-4 h-4" strokeWidth={1.75} />}
      size="xl"
      heightClass="h-[min(660px,84vh)]"
      headerExtra={
        <SegmentedControl<VisualManagementTab>
          label="可视化管理模块"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'memory', label: '内存与进程' },
            { value: 'storage', label: '存储与健康' },
            { value: 'insights', label: '写作与待办' },
            { value: 'extensions', label: '插件与同步' }
          ]}
        />
      }
    >
      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll bg-list/60 p-4 sm:p-5 space-y-4">
        {/* ==================== TAB 1: MEMORY & PROCESSES ==================== */}
        {tab === 'memory' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div data-guide-target="main-memory-summary" className="mv-card p-3 space-y-1">
                <div className="flex items-center justify-between text-footnote text-tertiary">
                  <span>应用工作集</span>
                  <Cpu className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                </div>
                <div className="text-headline font-semibold text-primary tabular-nums">
                  {memoryStats ? formatMb(memoryStats.totalWorkingSetBytes) : '读取中…'}
                </div>
                <div className="text-caption text-tertiary tabular-nums">
                  主进程 V8 堆 {memoryStats ? formatMb(memoryStats.mainHeapUsedBytes) : '—'}
                </div>
              </div>

              <div className="mv-card p-3 space-y-1.5">
                <div className="flex items-center justify-between text-footnote text-tertiary">
                  <span>系统内存余量</span>
                  <span className="tabular-nums text-caption">
                    {memoryStats && memoryStats.osTotalBytes > 0 ? `${100 - osUsedPct}% 可用` : '—'}
                  </span>
                </div>
                <div className="text-headline font-semibold text-primary tabular-nums">
                  {memoryStats && memoryStats.osTotalBytes > 0
                    ? formatGb(memoryStats.osFreeBytes)
                    : '—'}
                </div>
                <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-[width] duration-[var(--mv-dur-base)] ${
                      memoryStats?.osPressure === 'critical'
                        ? 'bg-danger'
                        : memoryStats?.osPressure === 'low'
                          ? 'bg-warning'
                          : 'bg-success'
                    }`}
                    style={{ width: `${osUsedPct}%` }}
                  />
                </div>
              </div>

              <div className="mv-card p-3 space-y-1">
                <div className="flex items-center justify-between text-footnote text-tertiary">
                  <span>活跃进程与窗口</span>
                  <Sparkles className="w-3.5 h-3.5 text-success" strokeWidth={1.75} />
                </div>
                <div className="text-headline font-semibold text-primary tabular-nums">
                  {memoryStats ? `${memoryStats.processCount} / ${memoryStats.windowCount}` : '—'}
                </div>
                <div className="text-caption text-tertiary tabular-nums">
                  {memoryStats
                    ? `${memoryStats.activePinCount} 贴图 · ${memoryStats.screenshotHistoryCount} 截图缓存`
                    : '进程 / 窗口'}
                </div>
              </div>

              <div className="mv-card p-3 space-y-1">
                <div className="flex items-center justify-between text-footnote text-tertiary">
                  <span>自动优化策略</span>
                  <ShieldCheck className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                </div>
                <div className="text-headline font-semibold text-primary">
                  {memoryStats?.policy === 'eco'
                    ? '省内存'
                    : memoryStats?.policy === 'performance'
                      ? '性能优先'
                      : '均衡模式'}
                </div>
                <div className="text-caption text-tertiary tabular-nums">
                  累计自动回收 {memoryStats?.autoTrimCount ?? 0} 次
                </div>
              </div>
            </div>

            <div className="mv-card overflow-hidden">
              <MemoryMonitorCard
                livePolling={open && tab === 'memory'}
                initialStats={memoryStats}
                onStatsChange={setMemoryStats}
                onToast={onToast}
              />
            </div>
          </div>
        )}

        {/* ==================== TAB 2: STORAGE & VAULT HEALTH ==================== */}
        {tab === 'storage' && (
          <div className="space-y-4">
            {/* Storage KPI & Visual Stacked Bar */}
            <div className="mv-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div data-guide-target="storage-overview">
                  <div className="flex items-center gap-2">
                    <HardDrive className="w-4 h-4 text-accent" strokeWidth={1.75} />
                    <span className="text-callout font-semibold text-primary">
                      仓库存储分布 · {formatBytes(totalStorageBytes)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-caption text-tertiary tabular-nums">
                    {vaultStats
                      ? `${vaultStats.noteCount} 篇笔记 · ${vaultStats.folderCount} 目录 · ${vaultStats.tagCount} 标签 · ${vaultStats.attachmentCount} 附件 · 废纸篓 ${vaultStats.trashCount}`
                      : '正在扫描仓库统计…'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="xs"
                    loading={storageBusy}
                    data-guide-target="storage-actions"
                    icon={<ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => void handleRunHealthCheck()}
                  >
                    健康巡检
                  </Button>
                  <Button
                    variant="secondary"
                    size="xs"
                    loading={storageBusy}
                    icon={<Database className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => void handleCreateBackup()}
                  >
                    立即备份
                  </Button>
                  <Button
                    variant="secondary"
                    size="xs"
                    loading={storageBusy}
                    disabled={!vaultStats || vaultStats.orphanAttachmentCount === 0}
                    icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => void handleCleanupOrphans()}
                  >
                    清理孤儿附件
                    {vaultStats && vaultStats.orphanAttachmentCount > 0
                      ? ` (${vaultStats.orphanAttachmentCount})`
                      : ''}
                  </Button>
                  <Button
                    variant="plain"
                    size="xs"
                    icon={<FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={onOpenVaultInOs}
                  >
                    打开目录
                  </Button>
                </div>
              </div>

              {storageSegments.length > 0 && (
                <>
                  <div
                    className="h-3 w-full rounded-full bg-subtle overflow-hidden flex gap-0.5 p-0.5"
                    role="img"
                    aria-label="仓库存储空间分布条"
                  >
                    {storageSegments.map((seg) => (
                      <div
                        key={seg.id}
                        style={{ width: `${Math.max(seg.bytes > 0 ? 3 : 0, seg.pct).toFixed(2)}%` }}
                        title={`${seg.label}：${formatBytes(seg.bytes)} (${Math.round(seg.pct)}%)`}
                        className={`h-full rounded-full transition-[width] duration-[var(--mv-dur-base)] ${seg.barClass}`}
                      />
                    ))}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2">
                    {storageSegments.map((seg) => (
                      <div
                        key={seg.id}
                        className="px-2.5 py-1.5 rounded-lg bg-subtle/70 border border-separator/60"
                      >
                        <div className="flex items-center gap-1.5 text-caption text-secondary truncate">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${seg.dotClass}`} />
                          <span className="truncate">{seg.label}</span>
                        </div>
                        <div className="mt-0.5 flex items-baseline justify-between tabular-nums">
                          <span className="text-footnote font-semibold text-primary">
                            {formatBytes(seg.bytes)}
                          </span>
                          <span className="text-caption text-tertiary">{Math.round(seg.pct)}%</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {/* Health Check Status Lights */}
              {health && (
                <div className="pt-2 border-t border-separator/60 grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { label: '主库 SQLite', ok: health.workingDbOk, detail: health.workingDbDetail },
                    { label: '同步快照库', ok: health.snapshotDbOk, detail: health.snapshotDbDetail },
                    { label: 'FTS5 搜索索引', ok: health.searchDbOk, detail: health.searchDbDetail },
                    {
                      label: '本地附件引用',
                      ok: health.missingAssetPaths.length === 0,
                      detail:
                        health.missingAssetPaths.length === 0
                          ? '无缺失图片'
                          : `缺失 ${health.missingAssetPaths.length} 个文件`
                    }
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-subtle/60 border border-separator/50"
                    >
                      {item.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" strokeWidth={2} />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 text-danger shrink-0" strokeWidth={2} />
                      )}
                      <div className="min-w-0">
                        <div className="text-caption font-medium text-primary truncate">
                          {item.label}
                        </div>
                        <div className="text-caption text-tertiary truncate">{item.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Folder & Tag Visual Bar Charts */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="mv-card p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-callout font-semibold text-primary">
                    <FolderOpen className="w-4 h-4 text-accent" strokeWidth={1.75} />
                    目录笔记分布（点击跳转）
                  </span>
                  <span className="text-caption text-tertiary tabular-nums">
                    Top {folderDistribution.items.length}
                  </span>
                </div>
                {folderDistribution.items.length === 0 ? (
                  <p className="text-caption text-tertiary py-4 text-center">暂无笔记目录数据</p>
                ) : (
                  <div className="space-y-2">
                    {folderDistribution.items.map((item) => {
                      const pct = Math.max(4, Math.round((item.count / folderDistribution.total) * 100))
                      return (
                        <button
                          key={item.id ?? '__root__'}
                          type="button"
                          data-composite-row
                          onClick={() => {
                            onSelectFolder(item.id)
                            onClose()
                          }}
                          className="mv-keyboard-focus w-full text-left group rounded-lg px-2 py-1 hover:bg-subtle transition-colors space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-caption">
                            <span className="font-medium text-primary truncate group-hover:text-accent">
                              {item.name}
                            </span>
                            <span className="text-tertiary tabular-nums shrink-0">
                              {item.count} 篇 · {Math.round((item.count / folderDistribution.total) * 100)}%
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden">
                            <div
                              className="h-full rounded-full bg-accent/80 group-hover:bg-accent transition-[width] duration-[var(--mv-dur-base)]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="mv-card p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-callout font-semibold text-primary">
                    <Hash className="w-4 h-4 text-success" strokeWidth={1.75} />
                    高频标签分布（点击筛选）
                  </span>
                  <span className="text-caption text-tertiary tabular-nums">
                    共 {tags.filter((t) => (t.noteCount ?? 0) > 0).length} 个活跃标签
                  </span>
                </div>
                {tagDistribution.items.length === 0 ? (
                  <p className="text-caption text-tertiary py-4 text-center">暂无活跃标签</p>
                ) : (
                  <div className="space-y-2">
                    {tagDistribution.items.map((tag) => {
                      const count = tag.noteCount ?? 0
                      const pct = Math.max(6, Math.round((count / tagDistribution.maxCount) * 100))
                      return (
                        <button
                          key={tag.id}
                          type="button"
                          data-composite-row
                          onClick={() => {
                            onSelectTag(tag.id)
                            onClose()
                          }}
                          className="mv-keyboard-focus w-full text-left group rounded-lg px-2 py-1 hover:bg-subtle transition-colors space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-caption">
                            <span className="font-medium text-primary truncate group-hover:text-accent">
                              #{tag.name}
                            </span>
                            <span className="text-tertiary tabular-nums shrink-0">{count} 篇</span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden">
                            <div
                              className="h-full rounded-full bg-success/80 group-hover:bg-success transition-[width] duration-[var(--mv-dur-base)]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ==================== TAB 3: WRITING INSIGHTS & TASKS ==================== */}
        {tab === 'insights' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="mv-card p-3 space-y-1">
                <div className="flex items-center justify-between text-footnote text-tertiary">
                  <span>累计字数</span>
                  <TrendingUp className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                </div>
                <div className="text-headline font-semibold text-primary tabular-nums">
                  {insights ? insights.totalWords.toLocaleString() : '—'}
                </div>
                <div className="text-caption text-tertiary tabular-nums">
                  共 {insights?.totalNotes ?? 0} 篇有效笔记
                </div>
              </div>

              <div className="mv-card p-3 space-y-1">
                <div className="flex items-center justify-between text-footnote text-tertiary">
                  <span>连续写作</span>
                  <Flame className="w-3.5 h-3.5 text-warning" strokeWidth={1.75} />
                </div>
                <div className="text-headline font-semibold text-primary tabular-nums">
                  {insights ? `${insights.currentStreak} 天` : '—'}
                </div>
                <div className="text-caption text-tertiary tabular-nums">
                  近 16 周活跃 {insights?.activeDays ?? 0} 天 · 最长 {insights?.longestStreak ?? 0} 天
                </div>
              </div>

              <div className="mv-card p-3 space-y-1">
                <div className="flex items-center justify-between text-footnote text-tertiary">
                  <span>本周写作产出</span>
                  <Activity className="w-3.5 h-3.5 text-success" strokeWidth={1.75} />
                </div>
                <div className="text-headline font-semibold text-primary tabular-nums">
                  {insights ? `${insights.notesThisWeek} 篇` : '—'}
                </div>
                <div className="text-caption text-tertiary tabular-nums">
                  本周累计 {(insights?.wordsThisWeek ?? 0).toLocaleString()} 字
                </div>
              </div>

              <div className="mv-card p-3 space-y-1">
                <div className="flex items-center justify-between text-footnote text-tertiary">
                  <span>未完成待办</span>
                  <CheckSquare className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                </div>
                <div className="text-headline font-semibold text-primary tabular-nums">
                  {openTaskCount}
                </div>
                <div className="text-caption text-tertiary">跨全部笔记实时聚合</div>
              </div>
            </div>

            {/* 16-Week Writing Heatmap */}
            <div data-guide-target="management-heatmap" className="mv-card p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-callout font-semibold text-primary">
                  <Calendar className="w-4 h-4 text-accent" strokeWidth={1.75} />
                  近 16 周写作活跃热力图
                </span>
                <div className="flex items-center gap-1 text-caption text-tertiary">
                  <span>少</span>
                  {[0, 1, 2, 3, 5].map((lvl) => (
                    <span key={lvl} className={`w-2.5 h-2.5 rounded-sm border ${heatCellClass(lvl)}`} />
                  ))}
                  <span>多</span>
                </div>
              </div>

              {weeks.length > 0 ? (
                <div className="overflow-x-auto mv-thin-scroll pb-1">
                  <div className="inline-flex gap-1">
                    {weeks.map((col, colIdx) => (
                      <div key={colIdx} className="flex flex-col gap-1">
                        {col.map((day) => {
                          const isSelected = selectedDay?.dateKey === day.dateKey
                          return (
                            <button
                              key={day.dateKey}
                              type="button"
                              data-composite-row
                              title={`${day.dateKey} · ${day.count} 篇笔记 · ${day.words} 字`}
                              onClick={() => setSelectedDay(day)}
                              className={`w-3.5 h-3.5 rounded-sm border transition-transform hover:scale-110 ${heatCellClass(day.count)} ${
                                isSelected ? 'ring-2 ring-accent ring-offset-1 ring-offset-elevated' : ''
                              }`}
                            />
                          )
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="py-4 text-center text-caption text-tertiary">
                  {insightsLoading ? '正在统计写作热力图…' : '暂无写作记录'}
                </div>
              )}

              {selectedDay && (
                <div className="pt-2 border-t border-separator/60 flex flex-wrap items-center justify-between gap-2 text-caption">
                  <span className="text-secondary tabular-nums">
                    <strong>{selectedDay.dateKey}</strong>：{selectedDay.count} 篇笔记 ·{' '}
                    {selectedDay.words.toLocaleString()} 字
                  </span>
                  {selectedDay.notes.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {selectedDay.notes.slice(0, 5).map((n) => (
                        <Button
                          key={n.id}
                          variant="secondary"
                          size="xs"
                          icon={<FileText className="w-3 h-3" strokeWidth={1.75} />}
                          onClick={() => {
                            onOpenNote(n.id)
                            onClose()
                          }}
                        >
                          {n.title || '无标题'}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Cross-Note Task Aggregator */}
            <div className="mv-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-callout font-semibold text-primary">
                  <CheckSquare className="w-4 h-4 text-accent" strokeWidth={1.75} />
                  跨笔记待办清单
                </span>
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-tertiary absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      value={taskFilter}
                      onChange={(e) => setTaskFilter(e.target.value)}
                      placeholder="筛选待办或笔记…"
                      className="h-7 pl-7 pr-2.5 w-44 rounded-md bg-subtle border border-separator/70 text-caption text-primary focus:outline-none focus:border-accent select-text"
                    />
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer">
                    <Checkbox
                      checked={includeDoneTasks}
                      onChange={(e) => setIncludeDoneTasks(e.target.checked)}
                      aria-label="显示已完成待办"
                    />
                    <span>含已完成</span>
                  </label>
                </div>
              </div>

              {filteredTasks.length === 0 ? (
                <EmptyState
                  compact
                  icon={<CheckSquare className="w-7 h-7" strokeWidth={1.75} />}
                  title="没有匹配的待办"
                  description="在笔记中写 - [ ] 即可自动汇总"
                />
              ) : (
                <div className="divide-y divide-separator/60 max-h-60 overflow-y-auto mv-thin-scroll">
                  {filteredTasks.slice(0, 60).map((task) => (
                    <div
                      key={`${task.noteId}:${task.lineIndex}`}
                      className="py-1.5 flex items-center gap-2 text-footnote"
                    >
                      <Checkbox
                        checked={task.checked}
                        aria-label={`切换待办 ${task.text}`}
                        onChange={() => void handleToggleTask(task)}
                      />
                      <span
                        className={`flex-1 min-w-0 truncate ${
                          task.checked ? 'line-through text-tertiary' : 'text-primary'
                        }`}
                      >
                        {task.text}
                      </span>
                      <Button
                        variant="plain"
                        size="xs"
                        className="max-w-[160px] min-w-0"
                        onClick={() => {
                          onOpenNote(task.noteId)
                          onClose()
                        }}
                      >
                        <span className="truncate">{task.noteTitle}</span>
                      </Button>
                      {!task.checked && (
                        <Button
                          variant="plain"
                          size="xs"
                          title="转为 30 分钟后桌面提醒"
                          icon={<BellPlus className="w-3.5 h-3.5" strokeWidth={1.75} />}
                          onClick={() => void handleTurnTaskIntoReminder(task)}
                        >
                          提醒
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB 4: PLUGINS, SHORTCUTS & SYNC ==================== */}
        {tab === 'extensions' && (
          <div className="space-y-4">
            {/* Git Sync Status & Timeline */}
            <div className="mv-card p-4 space-y-3">
              <div data-guide-target="management-sync" className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Globe className="w-4 h-4 text-accent" strokeWidth={1.75} />
                  <span className="text-callout font-semibold text-primary">Git 云端同步状态</span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-caption font-medium ${syncTone.badge}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${syncTone.dot}`} />
                    {syncTone.label}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="primary"
                    size="xs"
                    loading={syncBusy || syncStatus.state === 'syncing'}
                    onClick={() => void handleSyncNowClick()}
                  >
                    立即同步
                  </Button>
                  {syncStatus.state !== 'unconfigured' && (
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() =>
                        void (syncStatus.state === 'paused' ? onResumeSync() : onPauseSync())
                      }
                    >
                      {syncStatus.state === 'paused' ? '恢复同步' : '暂停同步'}
                    </Button>
                  )}
                  <Button
                    variant="plain"
                    size="xs"
                    onClick={() => {
                      onClose()
                      onOpenSettings('sync', syncStatus.state === 'blocked')
                    }}
                  >
                    同步设置
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-tertiary tabular-nums">
                <span>分支：{syncStatus.currentBranch || 'main'}</span>
                <span>
                  上次同步：
                  {syncStatus.lastSyncedAt ? formatRelativeTime(syncStatus.lastSyncedAt) : '尚未同步'}
                </span>
                <span>待推送：{syncStatus.ahead}</span>
                <span>远端新增：{syncStatus.behind}</span>
                {syncStatus.conflictCount > 0 && (
                  <span className="text-danger font-medium">
                    冲突副本：{syncStatus.conflictCount}
                  </span>
                )}
              </div>

              {syncLogs.length > 0 && (
                <div className="pt-2 border-t border-separator/60 space-y-1">
                  {syncLogs.slice(0, 4).map((log) => (
                    <div key={log.id} className="flex items-center gap-2 text-caption">
                      {log.status === 'error' || log.conflictCount ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" />
                      )}
                      <span className="text-tertiary tabular-nums shrink-0">
                        {formatDateTime(log.syncedAt).slice(5, 16)}
                      </span>
                      <span className="text-secondary truncate flex-1">{log.message}</span>
                      <span className="text-caption text-tertiary tabular-nums shrink-0">
                        {log.durationMs}ms
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Installed Plugins Visual Grid */}
            <div className="mv-card p-4 space-y-3">
              <div data-guide-target="management-plugin-list" className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Puzzle className="w-4 h-4 text-accent" strokeWidth={1.75} />
                  <span className="text-callout font-semibold text-primary">
                    插件运行态管理（{enabledPluginCount}/{plugins.length} 已启用）
                  </span>
                </div>
                <Button
                  variant="secondary"
                  size="xs"
                  icon={<Puzzle className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => {
                    onClose()
                    onOpenPluginCenter()
                  }}
                >
                  打开插件市场与管理
                </Button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {plugins.map((rec) => {
                  const busy = pluginBusyId === rec.manifest.id
                  return (
                    <div
                      key={rec.manifest.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-subtle/60 border border-separator/60"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-7 h-7 rounded-lg bg-window border border-separator/60 flex items-center justify-center shrink-0 text-accent">
                          <PluginIcon icon={rec.manifest.icon} className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-footnote font-medium text-primary truncate">
                              {rec.manifest.name}
                            </span>
                            {rec.builtin && (
                              <span className="px-1 py-0.5 rounded-sm bg-accent-soft text-accent text-caption shrink-0">
                                内置
                              </span>
                            )}
                          </div>
                          <div className="text-caption text-tertiary truncate">
                            {rec.manifest.description}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {rec.enabled && (
                          <Button
                            variant="plain"
                            size="xs"
                            title="运行插件"
                            icon={<Play className="w-3 h-3" strokeWidth={1.75} />}
                            onClick={() => {
                              onClose()
                              onOpenPlugin(
                                rec.manifest.id === 'builtin.screenshot-pin'
                                  ? 'builtin.screenshot-pin:manager'
                                  : rec.manifest.id
                              )
                            }}
                          >
                            打开
                          </Button>
                        )}
                        <IconButton
                          size="xs"
                          active={rec.pinned}
                          disabled={busy || !rec.enabled}
                          label={rec.pinned ? '取消置顶到快捷工具' : '置顶到快捷工具'}
                          onClick={async () => {
                            setPluginBusyId(rec.manifest.id)
                            try {
                              await onTogglePluginPinned(rec.manifest.id, !rec.pinned)
                            } finally {
                              setPluginBusyId(null)
                            }
                          }}
                        >
                          <Pin className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </IconButton>
                        <Switch
                          ariaLabel={`启用插件 ${rec.manifest.name}`}
                          checked={rec.enabled}
                          disabled={busy}
                          onChange={async (checked) => {
                            setPluginBusyId(rec.manifest.id)
                            try {
                              await onTogglePluginEnabled(rec.manifest.id, checked)
                            } finally {
                              setPluginBusyId(null)
                            }
                          }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Global Shortcuts Matrix */}
            {shortcuts && (
              <div className="mv-card p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Keyboard className="w-4 h-4 text-accent" strokeWidth={1.75} />
                    <span className="text-callout font-semibold text-primary">
                      系统全局热键矩阵（{activeShortcutCount}/{enabledShortcutCount} 已生效）
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-sm text-caption font-medium ${
                        shortcuts.engine === 'event-tap'
                          ? 'bg-success-soft text-success'
                          : 'bg-subtle text-tertiary'
                      }`}
                    >
                      {shortcuts.engine === 'event-tap' ? 'CGEventTap 最高优先级' : '标准全局引擎'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="xs"
                      loading={reclaimingShortcuts}
                      icon={<RefreshCw className="w-3 h-3" strokeWidth={1.75} />}
                      onClick={() => void handleReclaimShortcuts()}
                    >
                      重新抢占
                    </Button>
                    <Button
                      variant="plain"
                      size="xs"
                      onClick={() => {
                        onClose()
                        onOpenSettings('general', false)
                      }}
                    >
                      自定义热键
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {shortcuts.items.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-subtle/60 border border-separator/50 text-caption"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            !item.enabled
                              ? 'bg-tertiary'
                              : item.registered
                                ? 'bg-success'
                                : 'bg-warning'
                          }`}
                        />
                        <span className="truncate text-primary">{item.label}</span>
                      </div>
                      <Kbd keys={item.accelerator} isMac={isMac} />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Sheet>
  )
}

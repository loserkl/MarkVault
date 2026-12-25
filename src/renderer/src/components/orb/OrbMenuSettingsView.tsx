/**
 * 快捷工作台内嵌设置页：
 * 管理已添加的系统应用（支持快捷键设置、排序后移除）、懒加载搜索本机应用并一键添加，
 * 以及手动选择任意应用与恢复默认窗口大小。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AppWindow,
  FolderOpen,
  Keyboard,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2
} from 'lucide-react'
import {
  ORB_DEFAULT_OPACITY,
  ORB_DEFAULT_SIZE,
  ORB_MAX_OPACITY,
  ORB_MAX_SIZE,
  ORB_MIN_OPACITY,
  ORB_MIN_SIZE,
  clampOrbOpacity,
  type FloatingOrbStatus,
  type OrbExternalApp,
  type OrbMenuData,
  type OrbSystemAppCandidate
} from '@shared/floatingOrb'
import { Button, IconButton, Kbd, SearchField, Slider } from '../../ui'
import type { OrbShortcutModalTarget } from './OrbShortcutModal'

let cachedSystemAppCandidates: OrbSystemAppCandidate[] | null = null

export function OrbMenuSettingsView({
  status,
  externalApps,
  appIcons,
  isMac,
  onRequestIcon,
  onDataUpdated,
  onOpenShortcut
}: {
  status?: FloatingOrbStatus | null
  externalApps: OrbExternalApp[]
  appIcons: Record<string, string>
  isMac: boolean
  onRequestIcon: (appPath: string) => void
  onDataUpdated: (fresh: OrbMenuData) => void
  onOpenShortcut: (target: OrbShortcutModalTarget) => void
}) {
  const [candidates, setCandidates] = useState<OrbSystemAppCandidate[]>(
    () => cachedSystemAppCandidates ?? []
  )
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [busyPath, setBusyPath] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [visibleLimit, setVisibleLimit] = useState(24)
  const scrollContainerRef = useRef<HTMLDivElement>(null)

  const loadCandidates = useCallback((forceRefresh = false) => {
    if (!forceRefresh && cachedSystemAppCandidates) {
      setCandidates(cachedSystemAppCandidates)
      return
    }
    setLoading(true)
    setError('')
    window.api
      .orbListSystemApps(forceRefresh)
      .then((list) => {
        cachedSystemAppCandidates = list
        setCandidates(list)
      })
      .catch(() => {
        setError('读取系统应用列表失败，可尝试手动选择')
      })
      .finally(() => {
        setLoading(false)
      })
  }, [])

  useEffect(() => {
    loadCandidates(false)
  }, [loadCandidates])

  useEffect(() => {
    for (const app of externalApps) {
      if (!appIcons[app.path]) onRequestIcon(app.path)
    }
  }, [appIcons, externalApps, onRequestIcon])

  const addedPaths = useMemo(
    () => new Set(externalApps.map((item) => item.path)),
    [externalApps]
  )

  const filteredCandidates = useMemo(() => {
    const trimmed = search.trim().toLowerCase()
    const base = trimmed
      ? candidates.filter(
          (item) =>
            item.name.toLowerCase().includes(trimmed) ||
            item.path.toLowerCase().includes(trimmed)
        )
      : candidates
    return base.slice(0, 60)
  }, [candidates, search])

  useEffect(() => {
    setVisibleLimit(24)
  }, [search])

  useEffect(() => {
    // Only request icons for visible candidates; main process deduplicates & throttles concurrency.
    for (const item of filteredCandidates.slice(0, visibleLimit)) {
      onRequestIcon(item.path)
    }
  }, [filteredCandidates, onRequestIcon, visibleLimit])

  // If the resized window fits all items without scrolling, expand visibleLimit so icons still load.
  useEffect(() => {
    const el = scrollContainerRef.current
    if (!el || visibleLimit >= filteredCandidates.length) return
    const raf = window.requestAnimationFrame(() => {
      if (el.scrollHeight <= el.clientHeight + 80) {
        setVisibleLimit((prev) => Math.min(filteredCandidates.length, prev + 24))
      }
    })
    return () => window.cancelAnimationFrame(raf)
  }, [filteredCandidates.length, visibleLimit])

  const handleAdd = useCallback(
    async (item: OrbSystemAppCandidate) => {
      setBusyPath(item.path)
      setError('')
      try {
        const fresh = await window.api.orbAddExternalApp({ name: item.name, path: item.path })
        onDataUpdated(fresh)
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '')
            : '添加失败'
        )
      } finally {
        setBusyPath(null)
      }
    },
    [onDataUpdated]
  )

  const handlePickManual = useCallback(async () => {
    setError('')
    try {
      const fresh = await window.api.orbPickExternalApp()
      onDataUpdated(fresh)
    } catch {
      setError('选择应用失败')
    }
  }, [onDataUpdated])

  const handleRemove = useCallback(
    async (id: string) => {
      setError('')
      try {
        const fresh = await window.api.orbRemoveExternalApp(id)
        onDataUpdated(fresh)
      } catch {
        setError('移除系统应用失败，请重试')
      }
    },
    [onDataUpdated]
  )

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      <div
        ref={scrollContainerRef}
        onScroll={(event) => {
          const el = event.currentTarget
          if (visibleLimit < filteredCandidates.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 160) {
            setVisibleLimit((prev) => Math.min(filteredCandidates.length, prev + 24))
          }
        }}
        className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-2.5 py-2 flex flex-col gap-3"
      >
        {/* Orb appearance: opacity & size */}
        <section className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-micro font-semibold text-secondary">悬浮球外观</span>
            <span className="text-micro text-tertiary">右键悬浮球可隐藏</span>
          </div>
          <div className="rounded-lg border border-separator/80 bg-window/90 px-2.5 py-2 flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <span className="w-11 shrink-0 text-caption text-secondary">透明度</span>
              <Slider
                aria-label="悬浮球透明度"
                className="flex-1"
                min={Math.round(ORB_MIN_OPACITY * 100)}
                max={Math.round(ORB_MAX_OPACITY * 100)}
                step={5}
                value={Math.round(clampOrbOpacity(status?.opacity ?? ORB_DEFAULT_OPACITY) * 100)}
                onChange={(e) => {
                  void window.api.updateOrbPrefs({ opacity: Number(e.target.value) / 100 })
                }}
              />
              <span className="w-9 text-right text-caption font-medium text-primary tabular-nums shrink-0">
                {Math.round(clampOrbOpacity(status?.opacity ?? ORB_DEFAULT_OPACITY) * 100)}%
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-11 shrink-0 text-caption text-secondary">大小</span>
              <Slider
                aria-label="悬浮球大小"
                className="flex-1"
                min={ORB_MIN_SIZE}
                max={ORB_MAX_SIZE}
                step={2}
                value={status?.size ?? ORB_DEFAULT_SIZE}
                onChange={(e) => {
                  void window.api.updateOrbPrefs({ size: Number(e.target.value) })
                }}
              />
              <span className="w-9 text-right text-caption font-medium text-primary tabular-nums shrink-0">
                {status?.size ?? ORB_DEFAULT_SIZE}px
              </span>
            </div>
          </div>
        </section>

        {/* Added system apps */}
        <section className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-micro font-semibold text-secondary">
              已添加到面板（{externalApps.length}）
            </span>
            <span className="text-micro text-tertiary">点击快捷键按钮可直接绑定</span>
          </div>
          {externalApps.length === 0 ? (
            <div className="rounded-lg border border-dashed border-separator bg-window/50 px-3 py-2.5 text-center text-caption text-tertiary">
              尚未添加系统应用，可在下方列表一键加入
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {externalApps.map((item) => {
                const icon = appIcons[item.path]
                return (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-separator/80 bg-window/90 px-2 py-1.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-6 h-6 flex items-center justify-center shrink-0 overflow-hidden">
                        {icon ? (
                          <img src={icon} alt="" className="w-5 h-5 object-contain" />
                        ) : (
                          <AppWindow className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                        )}
                      </span>
                      <span className="text-caption font-medium text-primary truncate">
                        {item.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        data-composite-row="true"
                        onClick={() =>
                          onOpenShortcut({
                            kind: 'external',
                            id: item.id,
                            label: item.name,
                            currentShortcut: item.shortcut
                          })
                        }
                        title={item.shortcut ? '修改全局快捷键' : '设置全局快捷键'}
                        className="h-6 px-1.5 rounded-md border border-separator bg-subtle/70 hover:bg-subtle-hover text-micro text-secondary hover:text-primary inline-flex items-center gap-1 cursor-pointer transition-[background-color,color] duration-100"
                      >
                        {item.shortcut ? (
                          <Kbd keys={item.shortcut} isMac={isMac} />
                        ) : (
                          <>
                            <Keyboard className="w-3 h-3" strokeWidth={1.75} />
                            <span>设快捷键</span>
                          </>
                        )}
                      </button>
                      <IconButton
                        size="xs"
                        danger
                        nativeTooltip
                        label={`移除 ${item.name}`}
                        onClick={() => void handleRemove(item.id)}
                      >
                        <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                      </IconButton>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* System app picker */}
        <section className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <span className="text-micro font-semibold text-secondary">
              添加系统应用（{candidates.length}）
            </span>
            <IconButton
              size="xs"
              nativeTooltip
              label="重新扫描系统应用"
              onClick={() => loadCandidates(true)}
            >
              <RefreshCw
                className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`}
                strokeWidth={1.75}
              />
            </IconButton>
          </div>
          <SearchField
            controlSize="sm"
            value={search}
            onValueChange={setSearch}
            placeholder="筛选本机应用…"
            aria-label="筛选系统应用"
            className="h-7 text-caption"
          />
          {error && <p className="text-micro text-danger px-0.5">{error}</p>}
          {loading && candidates.length === 0 ? (
            <div className="py-5 text-center text-caption text-tertiary">正在扫描系统应用…</div>
          ) : filteredCandidates.length === 0 ? (
            <div className="py-4 text-center text-caption text-tertiary">未找到匹配的系统应用</div>
          ) : (
            <div className="flex flex-col gap-1">
              {filteredCandidates.map((item) => {
                const added = addedPaths.has(item.path)
                const icon = appIcons[item.path]
                return (
                  <div
                    key={item.path}
                    className="flex items-center justify-between gap-2 rounded-lg border border-separator/70 bg-window/75 hover:bg-subtle/60 px-2 py-1"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-6 h-6 flex items-center justify-center shrink-0 overflow-hidden">
                        {icon ? (
                          <img src={icon} alt="" className="w-5 h-5 object-contain" />
                        ) : (
                          <AppWindow className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
                        )}
                      </span>
                      <span className="text-caption text-primary truncate">{item.name}</span>
                    </div>
                    <Button
                      size="xs"
                      variant={added ? 'plain' : 'secondary'}
                      disabled={added || busyPath === item.path}
                      onClick={() => void handleAdd(item)}
                    >
                      {added ? (
                        '已添加'
                      ) : (
                        <>
                          <Plus className="w-3 h-3" strokeWidth={2} />
                          <span>添加</span>
                        </>
                      )}
                    </Button>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </div>

      {/* Settings footer */}
      <div className="h-[36px] px-2.5 border-t border-separator/80 bg-chrome/70 shrink-0 flex items-center justify-between gap-2">
        <Button size="xs" variant="secondary" onClick={() => void handlePickManual()}>
          <FolderOpen className="w-3 h-3" strokeWidth={1.75} />
          <span>手动选择应用…</span>
        </Button>
        <Button
          size="xs"
          variant="plain"
          onClick={() => void window.api.orbMenuResetSize()}
        >
          <RotateCcw className="w-3 h-3" strokeWidth={1.75} />
          <span>恢复默认大小</span>
        </Button>
      </div>
    </div>
  )
}

/**
 * 悬浮球左键正方形快捷面板：
 * 列表最前放置「笔记主软件」与「待办提醒」两个核心入口（带到期角标），
 * 紧随其后展示全部已启用插件（置顶优先），支持快速搜索、方向键选择与滚轮浏览；
 * 底部保留新建待办、截图、专注与悬浮球常用开关，右键仍保留完整原生菜单。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  BookOpen,
  Camera,
  EyeOff,
  ListPlus,
  Magnet,
  Pause,
  Pin,
  Puzzle,
  Timer
} from 'lucide-react'
import owlOrbUrl from '../../assets/owl-orb.png'
import type { FloatingOrbStatus, OrbMenuAction, OrbMenuPluginItem } from '@shared/floatingOrb'
import { PluginIcon } from '../PluginIcon'
import { CloseButton, IconButton, SearchField } from '../../ui'

const GRID_COLUMNS = 5

type CoreGridItem = {
  kind: 'core'
  key: 'core:main' | 'core:reminders'
  name: string
  description: string
  action: 'main' | 'widget'
  keywords: string[]
  badgeCount?: number
}

type PluginGridItem = {
  kind: 'plugin'
  key: string
  plugin: OrbMenuPluginItem
}

type GridItem = CoreGridItem | PluginGridItem

export function OrbPluginMenuWindow() {
  const [plugins, setPlugins] = useState<OrbMenuPluginItem[]>([])
  const [status, setStatus] = useState<FloatingOrbStatus | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)

  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const tileRefs = useRef<Array<HTMLButtonElement | null>>([])

  const applySnapshot = useCallback(
    (data: { plugins: OrbMenuPluginItem[]; status: FloatingOrbStatus }, resetView: boolean) => {
      setPlugins(data.plugins)
      setStatus(data.status)
      setLoaded(true)
      if (resetView) {
        setQuery('')
        setActiveIndex(0)
        if (listRef.current) listRef.current.scrollTop = 0
        window.requestAnimationFrame(() => searchRef.current?.focus())
      }
    },
    []
  )

  const refreshData = useCallback(() => {
    window.api
      .getOrbMenuData()
      .then((data) => applySnapshot(data, false))
      .catch(() => {
        setLoaded(true)
      })
  }, [applySnapshot])

  useEffect(() => {
    refreshData()
    const unsubStatus = window.api.onOrbStatusChanged((next) => {
      setStatus(next)
    })
    const unsubData = window.api.onOrbMenuData((data) => {
      applySnapshot(data, true)
    })
    const onFocus = () => {
      searchRef.current?.focus()
    }
    window.addEventListener('focus', onFocus)
    const raf = window.requestAnimationFrame(() => searchRef.current?.focus())
    return () => {
      window.cancelAnimationFrame(raf)
      window.removeEventListener('focus', onFocus)
      unsubStatus()
      unsubData()
    }
  }, [applySnapshot, refreshData])

  const dueCount = status?.dueCount ?? 0
  const pendingCount = status?.pendingCount ?? 0

  const coreEntries = useMemo<CoreGridItem[]>(() => {
    const reminderDesc =
      dueCount > 0
        ? `${dueCount} 项提醒已到期 · 点击打开桌面待办小工具`
        : pendingCount > 0
          ? `${pendingCount} 项待办 · 点击打开桌面待办小工具`
          : '打开桌面待办与提醒小工具'
    return [
      {
        kind: 'core',
        key: 'core:main',
        name: '笔记主软件',
        description: '打开 MarkVault 主窗口',
        action: 'main',
        keywords: ['笔记', '主软件', '主窗口', 'note', 'main', 'markvault']
      },
      {
        kind: 'core',
        key: 'core:reminders',
        name: '待办提醒',
        description: reminderDesc,
        action: 'widget',
        keywords: ['提醒', '待办', '闹钟', '小工具', 'todo', 'reminder', 'widget'],
        badgeCount: dueCount
      }
    ]
  }, [dueCount, pendingCount])

  const gridItems = useMemo<GridItem[]>(() => {
    const trimmed = query.trim().toLowerCase()
    const matchedCores: GridItem[] = coreEntries
      .filter((entry) => {
        if (!trimmed) return true
        return (
          entry.name.toLowerCase().includes(trimmed) ||
          entry.description.toLowerCase().includes(trimmed) ||
          entry.keywords.some((kw) => kw.includes(trimmed))
        )
      })
      .map((entry) => entry)
    const matchedPlugins: GridItem[] = plugins
      .filter((item) => {
        if (!trimmed) return true
        return (
          item.name.toLowerCase().includes(trimmed) ||
          item.fullName.toLowerCase().includes(trimmed) ||
          item.description.toLowerCase().includes(trimmed) ||
          item.category.toLowerCase().includes(trimmed) ||
          item.id.toLowerCase().includes(trimmed)
        )
      })
      .map((plugin) => ({ kind: 'plugin', key: plugin.id, plugin }))
    return [...matchedCores, ...matchedPlugins]
  }, [coreEntries, plugins, query])

  const matchedPluginCount = useMemo(
    () => gridItems.filter((item) => item.kind === 'plugin').length,
    [gridItems]
  )

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  useEffect(() => {
    if (activeIndex >= gridItems.length) {
      setActiveIndex(Math.max(0, gridItems.length - 1))
    }
  }, [activeIndex, gridItems.length])

  useEffect(() => {
    const el = tileRefs.current[activeIndex]
    if (el) {
      el.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIndex])

  const handleLaunch = useCallback((pluginId: string) => {
    void window.api.orbLaunchPlugin(pluginId)
  }, [])

  const handleAction = useCallback((action: OrbMenuAction) => {
    void window.api.orbMenuAction(action)
  }, [])

  const handleActivateItem = useCallback(
    (item: GridItem) => {
      if (item.kind === 'core') {
        handleAction(item.action)
      } else {
        handleLaunch(item.plugin.id)
      }
    },
    [handleAction, handleLaunch]
  )

  const handleClose = useCallback(() => {
    void window.api.closeOrbMenu()
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if (event.key === 'Escape') {
        if (event.defaultPrevented || query.length > 0) return
        event.preventDefault()
        handleClose()
        return
      }
      if (gridItems.length === 0) return
      if (event.key === 'Enter') {
        const target = event.target as HTMLElement | null
        if (target?.tagName === 'BUTTON' && target.dataset.compositeRow !== 'true') return
        const chosen = gridItems[activeIndex] ?? gridItems[0]
        if (chosen) {
          event.preventDefault()
          handleActivateItem(chosen)
        }
        return
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        setActiveIndex((prev) => Math.min(gridItems.length - 1, prev + 1))
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        setActiveIndex((prev) => Math.max(0, prev - 1))
      } else if (event.key === 'ArrowDown') {
        event.preventDefault()
        setActiveIndex((prev) => Math.min(gridItems.length - 1, prev + GRID_COLUMNS))
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        setActiveIndex((prev) => Math.max(0, prev - GRID_COLUMNS))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeIndex, gridItems, handleActivateItem, handleClose, query.length])

  const focusRunning = Boolean(status?.focusActive && !status?.focusPaused)

  return (
    <div
      className="h-full w-full p-2 bg-transparent select-none overflow-hidden"
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="mv-orb-menu-card h-full w-full rounded-xl border border-separator-strong/90 bg-elevated/95 flex flex-col overflow-hidden">
        {/* Header */}
        <header className="h-[34px] px-2.5 flex items-center justify-between gap-2 border-b border-separator/80 bg-chrome/70 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <img
              src={owlOrbUrl}
              alt=""
              draggable={false}
              className="w-4 h-4 rounded-full object-cover border border-separator shrink-0"
            />
            <span className="text-footnote font-semibold text-primary truncate">快捷工作台</span>
            <span
              title={`已启用 ${matchedPluginCount} 个插件`}
              className="text-micro font-medium text-tertiary bg-subtle px-1.5 py-0.5 rounded-full tabular-nums shrink-0"
            >
              {matchedPluginCount} 插件
            </span>
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            <IconButton
              size="xs"
              label="插件中心"
              onClick={() => handleAction('plugin-center')}
            >
              <Puzzle className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
            <CloseButton size="xs" label="关闭面板" onClick={handleClose} />
          </div>
        </header>

        {/* Search */}
        <div className="px-2.5 pt-1.5 pb-1 shrink-0">
          <SearchField
            ref={searchRef}
            controlSize="sm"
            value={query}
            onValueChange={setQuery}
            placeholder="搜索笔记、提醒或插件，回车打开…"
            aria-label="搜索快捷入口或插件"
            className="h-7 text-caption"
          />
        </div>

        {/* Scrollable Square Tile Grid */}
        <div
          ref={listRef}
          className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-2.5 pt-1 pb-2"
          role="listbox"
          aria-label="快捷入口与已启用插件列表"
        >
          {!loaded ? (
            <div className="h-full flex items-center justify-center text-caption text-tertiary">
              正在加载…
            </div>
          ) : gridItems.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center gap-1.5 text-center px-4">
              <Puzzle className="w-5 h-5 text-tertiary" strokeWidth={1.75} />
              <span className="text-caption text-secondary">未找到匹配的入口或插件</span>
            </div>
          ) : (
            <div className="grid grid-cols-5 gap-1.5">
              {gridItems.map((entry, idx) => {
                const isActive = idx === activeIndex
                if (entry.kind === 'core') {
                  const isReminders = entry.key === 'core:reminders'
                  const badgeCount = entry.badgeCount ?? 0
                  return (
                    <button
                      key={entry.key}
                      ref={(node) => {
                        tileRefs.current[idx] = node
                      }}
                      type="button"
                      data-composite-row="true"
                      role="option"
                      aria-selected={isActive}
                      title={`${entry.name}\n${entry.description}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleActivateItem(entry)}
                      className={`group relative aspect-square w-full min-w-0 p-1 rounded-lg border flex flex-col items-center justify-center gap-1 text-center cursor-pointer outline-none transition-[background-color,border-color,transform] duration-100 active:scale-95 ${
                        isActive
                          ? 'bg-accent-soft/60 border-accent/40'
                          : 'bg-window/90 border-separator-strong/80 hover:bg-subtle/90 hover:border-separator-strong'
                      }`}
                    >
                      {isReminders && badgeCount > 0 && (
                        <span
                          aria-label={`${badgeCount} 项提醒已到期`}
                          className="absolute top-0.5 right-0.5 min-w-[14px] h-3.5 px-1 rounded-full bg-danger text-on-danger text-micro font-semibold leading-none flex items-center justify-center tabular-nums"
                        >
                          {badgeCount > 99 ? '99+' : badgeCount}
                        </span>
                      )}
                      <span
                        aria-hidden="true"
                        className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 transition-[transform] duration-100 group-hover:scale-105 ${
                          isReminders
                            ? badgeCount > 0
                              ? 'bg-danger-soft text-danger border border-danger/20'
                              : 'bg-warning-soft text-warning border border-warning/20'
                            : 'bg-accent-soft text-accent border border-accent/20'
                        }`}
                      >
                        {isReminders ? (
                          <Bell className="w-3.5 h-3.5" strokeWidth={1.75} />
                        ) : (
                          <BookOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
                        )}
                      </span>
                      <span className="text-micro font-semibold text-primary leading-tight line-clamp-2 w-full break-words">
                        {entry.name}
                      </span>
                    </button>
                  )
                }

                const item = entry.plugin
                return (
                  <button
                    key={entry.key}
                    ref={(node) => {
                      tileRefs.current[idx] = node
                    }}
                    type="button"
                    data-composite-row="true"
                    role="option"
                    aria-selected={isActive}
                    title={
                      item.description
                        ? `${item.fullName}\n${item.description}`
                        : item.fullName
                    }
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => handleActivateItem(entry)}
                    className={`group relative aspect-square w-full min-w-0 p-1 rounded-lg border flex flex-col items-center justify-center gap-1 text-center cursor-pointer outline-none transition-[background-color,border-color,transform] duration-100 active:scale-95 ${
                      isActive
                        ? 'bg-accent-soft/60 border-accent/40'
                        : 'bg-window/80 border-separator/80 hover:bg-subtle/90 hover:border-separator-strong'
                    }`}
                  >
                    {item.pinned && (
                      <Pin
                        aria-hidden="true"
                        className="absolute top-0.5 right-0.5 w-2 h-2 text-tertiary/80"
                        strokeWidth={1.75}
                      />
                    )}
                    <span
                      aria-hidden="true"
                      data-category={item.category}
                      className="mv-orb-plugin-icon w-7 h-7 rounded-md flex items-center justify-center shrink-0 transition-[transform] duration-100 group-hover:scale-105"
                    >
                      <PluginIcon icon={item.icon} className="w-3.5 h-3.5" colored={false} />
                    </span>
                    <span className="text-micro font-medium text-primary leading-tight line-clamp-2 w-full break-words">
                      {item.name}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Compact Utility Bar */}
        <footer className="h-[36px] px-2 flex items-center justify-between gap-1 border-t border-separator/80 bg-chrome/70 shrink-0">
          <div className="flex items-center gap-0.5">
            <IconButton
              size="sm"
              tooltipSide="top"
              label="快速新建待办"
              onClick={() => handleAction('quick-add')}
            >
              <ListPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
            <IconButton
              size="sm"
              tooltipSide="top"
              label="立即截图"
              onClick={() => handleAction('capture')}
            >
              <Camera className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
            <IconButton
              size="sm"
              tooltipSide="top"
              active={focusRunning}
              label={
                focusRunning
                  ? '暂停专注计时'
                  : status?.focusActive
                    ? '继续专注计时'
                    : '开始 25 分钟专注'
              }
              onClick={() => handleAction('focus')}
            >
              {focusRunning ? (
                <Pause className="w-3.5 h-3.5" strokeWidth={1.75} />
              ) : (
                <Timer className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
            </IconButton>
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              data-composite-row="true"
              title="点击切换悬浮球大小"
              aria-label={`悬浮球大小 ${status?.size ?? 40} 像素，点击切换`}
              onClick={() => handleAction('cycle-size')}
              className="h-6 px-1.5 rounded-md text-micro font-medium text-secondary hover:text-primary hover:bg-subtle tabular-nums cursor-pointer transition-[background-color,color] duration-100"
            >
              {status?.size ?? 40}px
            </button>
            <IconButton
              size="sm"
              tooltipSide="top"
              active={Boolean(status?.autoDockEdge)}
              aria-pressed={Boolean(status?.autoDockEdge)}
              label={status?.autoDockEdge ? '关闭贴边自动隐藏' : '开启贴边自动隐藏'}
              onClick={() => handleAction('toggle-dock')}
            >
              <Magnet className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
            <IconButton
              size="sm"
              tooltipSide="top"
              active={Boolean(status?.alwaysOnTop)}
              aria-pressed={Boolean(status?.alwaysOnTop)}
              label={status?.alwaysOnTop ? '取消始终置顶' : '开启始终置顶'}
              onClick={() => handleAction('toggle-pin')}
            >
              <Pin className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
            <IconButton
              size="sm"
              tooltipSide="top"
              danger
              label="隐藏悬浮球"
              onClick={() => handleAction('hide-orb')}
            >
              <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
        </footer>
      </div>
    </div>
  )
}

export default OrbPluginMenuWindow

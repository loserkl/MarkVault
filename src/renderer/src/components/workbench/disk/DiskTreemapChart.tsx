import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  computeSquarifiedTreemap,
  formatBytes,
  formatPercent,
  getNodeSize,
  type DiskSizeMetric,
  type DiskTreeNode,
  type TreemapTile
} from '@shared/diskAnalyzer'

interface DiskTreemapChartProps {
  focusNode: DiskTreeNode
  metric: DiskSizeMetric
  isDark: boolean
  hoveredPath: string | null
  selectedPath: string | null
  onHoverPath: (path: string | null) => void
  onSelectNode: (node: DiskTreeNode) => void
  onDrillDown: (node: DiskTreeNode) => void
  onContextMenu: (node: DiskTreeNode, x: number, y: number) => void
}

export const DiskTreemapChart: React.FC<DiskTreemapChartProps> = ({
  focusNode,
  metric,
  isDark,
  hoveredPath,
  selectedPath,
  onHoverPath,
  onSelectNode,
  onDrillDown,
  onContextMenu
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })
  const [tooltip, setTooltip] = useState<{ tile: TreemapTile; x: number; y: number } | null>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () => {
      const rect = el.getBoundingClientRect()
      setSize((prev) =>
        Math.abs(prev.w - rect.width) < 1 && Math.abs(prev.h - rect.height) < 1
          ? prev
          : { w: rect.width, h: rect.height }
      )
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const focusTotal = getNodeSize(focusNode, metric)

  const tiles = useMemo(() => {
    if (size.w < 24 || size.h < 24) return []
    return computeSquarifiedTreemap(focusNode.children ?? [], metric, size.w, size.h, {
      maxItems: 64,
      minAreaPx: 64,
      isDark,
      includeSubTiles: true
    })
  }, [focusNode.children, metric, size.w, size.h, isDark])

  return (
    <div className="flex-1 min-h-0 flex flex-col p-3 gap-2 select-none overflow-hidden">
      <div
        ref={containerRef}
        className="relative flex-1 min-h-0 w-full rounded-xl overflow-hidden bg-subtle border border-separator"
        onMouseLeave={() => {
          onHoverPath(null)
          setTooltip(null)
        }}
      >
        {tiles.length === 0 ? (
          <div className="w-full h-full flex items-center justify-center text-caption text-tertiary">
            当前目录下暂无可展示的占用项
          </div>
        ) : (
          tiles.map((tile) => {
            const isHovered =
              !tile.isFoldedOther && hoveredPath !== null && tile.node.path === hoveredPath
            const isSelected =
              !tile.isFoldedOther && selectedPath !== null && tile.node.path === selectedPath
            const showHeader = tile.w >= 64 && tile.h >= 34
            const showSize = tile.w >= 72 && tile.h >= 46
            const hasSub = Boolean(tile.subTiles && tile.subTiles.length > 0)

            return (
              <div
                key={tile.id}
                role="button"
                tabIndex={tile.isFoldedOther ? -1 : 0}
                onMouseEnter={(e) => {
                  if (!tile.isFoldedOther) onHoverPath(tile.node.path)
                  const rect = containerRef.current?.getBoundingClientRect()
                  if (rect) {
                    setTooltip({
                      tile,
                      x: e.clientX - rect.left,
                      y: e.clientY - rect.top
                    })
                  }
                }}
                onMouseMove={(e) => {
                  const rect = containerRef.current?.getBoundingClientRect()
                  if (rect) {
                    setTooltip({
                      tile,
                      x: e.clientX - rect.left,
                      y: e.clientY - rect.top
                    })
                  }
                }}
                onClick={() => {
                  if (tile.isFoldedOther) return
                  onSelectNode(tile.node)
                }}
                onDoubleClick={() => {
                  if (!tile.isFoldedOther && tile.node.kind === 'dir') {
                    onDrillDown(tile.node)
                  }
                }}
                onContextMenu={(e) => {
                  if (tile.isFoldedOther) return
                  e.preventDefault()
                  e.stopPropagation()
                  onContextMenu(tile.node, e.clientX, e.clientY)
                }}
                style={{
                  left: `${tile.x}px`,
                  top: `${tile.y}px`,
                  width: `${Math.max(1, tile.w)}px`,
                  height: `${Math.max(1, tile.h)}px`,
                  backgroundColor: tile.color,
                  borderColor: isSelected
                    ? 'var(--mv-text-primary)'
                    : isHovered
                      ? 'var(--mv-text-on-accent)'
                      : 'var(--mv-bg-window)'
                }}
                className={`absolute border transition-opacity overflow-hidden ${
                  tile.isFoldedOther ? 'cursor-default opacity-80' : 'cursor-pointer'
                } ${isHovered ? 'brightness-105 z-10' : ''} ${isSelected ? 'ring-1 ring-inset ring-on-accent/80 z-10' : ''}`}
              >
                {showHeader && (
                  <div className="px-1.5 py-1 text-on-accent drop-shadow-[0_1px_1px_rgba(0,0,0,0.45)] pointer-events-none leading-tight">
                    <div className="text-micro font-semibold truncate">{tile.node.name}</div>
                    {showSize && !hasSub && (
                      <div className="text-micro opacity-90 tabular-nums truncate">
                        {formatBytes(tile.value)} · {formatPercent(tile.value, focusTotal)}
                      </div>
                    )}
                  </div>
                )}

                {hasSub &&
                  tile.subTiles!.map((sub) => {
                    const showSubLabel = sub.w >= 54 && sub.h >= 24
                    return (
                      <div
                        key={sub.id}
                        style={{
                          left: `${sub.x - tile.x}px`,
                          top: `${sub.y - tile.y}px`,
                          width: `${Math.max(1, sub.w)}px`,
                          height: `${Math.max(1, sub.h)}px`,
                          backgroundColor: sub.color,
                          borderColor: 'color-mix(in srgb, var(--mv-bg-window) 65%, transparent)'
                        }}
                        className="absolute border pointer-events-none overflow-hidden"
                      >
                        {showSubLabel && (
                          <div className="px-1 py-0.5 text-micro text-on-accent/95 truncate drop-shadow-[0_1px_1px_rgba(0,0,0,0.5)]">
                            {sub.node.name}
                          </div>
                        )}
                      </div>
                    )
                  })}
              </div>
            )
          })
        )}

        {tooltip && (
          <div
            className="pointer-events-none absolute z-30 max-w-[240px] rounded-lg bg-hud text-hud-text px-2.5 py-1.5 shadow-popover text-caption space-y-0.5"
            style={{
              left: `${Math.min(Math.max(8, tooltip.x + 12), Math.max(8, size.w - 248))}px`,
              top: `${Math.min(Math.max(8, tooltip.y + 12), Math.max(8, size.h - 68))}px`
            }}
          >
            <div className="font-semibold truncate">{tooltip.tile.node.name}</div>
            <div className="tabular-nums opacity-90">
              {formatBytes(tooltip.tile.value)} · 占当前 {formatPercent(tooltip.tile.value, focusTotal)}
            </div>
            {tooltip.tile.node.kind === 'dir' && !tooltip.tile.isFoldedOther && (
              <div className="text-micro opacity-75">
                {tooltip.tile.node.fileCount.toLocaleString()} 文件 · 双击进入
              </div>
            )}
          </div>
        )}
      </div>
      <div className="text-caption text-tertiary flex items-center justify-between px-0.5">
        <span>单击高亮定位 · 双击文件夹下钻 · 右键更多操作</span>
        <span className="tabular-nums">展示 {tiles.length} 个区块</span>
      </div>
    </div>
  )
}

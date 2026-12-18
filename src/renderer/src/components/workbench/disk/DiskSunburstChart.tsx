import React, { useMemo } from 'react'
import { RefreshCw } from 'lucide-react'
import {
  computeSunburstArcs,
  formatBytes,
  formatPercent,
  getNodeSize,
  type DiskSizeMetric,
  type DiskTreeNode,
  type SunburstArc
} from '@shared/diskAnalyzer'
import { Button } from '../../../ui'

interface DiskSunburstChartProps {
  focusNode: DiskTreeNode
  rootTotalSize: number
  metric: DiskSizeMetric
  isDark: boolean
  canGoUp: boolean
  hoveredPath: string | null
  selectedPath: string | null
  onHoverPath: (path: string | null) => void
  onSelectNode: (node: DiskTreeNode) => void
  onDrillDown: (node: DiskTreeNode) => void
  onGoUp: () => void
  onRescanFocus?: () => void
  onContextMenu: (node: DiskTreeNode, x: number, y: number) => void
}

function polarToCartesian(cx: number, cy: number, r: number, angleRad: number): { x: number; y: number } {
  return {
    x: cx + r * Math.cos(angleRad),
    y: cy + r * Math.sin(angleRad)
  }
}

function describeAnnularSector(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startAngle: number,
  endAngle: number
): string {
  const span = endAngle - startAngle
  if (span >= Math.PI * 2 - 0.0005) {
    // Full ring split into two 180-degree arcs so SVG path renders cleanly
    const mid = startAngle + Math.PI
    return (
      describeAnnularSector(cx, cy, innerR, outerR, startAngle, mid) +
      ' ' +
      describeAnnularSector(cx, cy, innerR, outerR, mid, endAngle - 0.0002)
    )
  }

  const p1 = polarToCartesian(cx, cy, outerR, startAngle)
  const p2 = polarToCartesian(cx, cy, outerR, endAngle)
  const p3 = polarToCartesian(cx, cy, innerR, endAngle)
  const p4 = polarToCartesian(cx, cy, innerR, startAngle)
  const largeArc = span > Math.PI ? 1 : 0

  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${outerR.toFixed(2)} ${outerR.toFixed(2)} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${innerR.toFixed(2)} ${innerR.toFixed(2)} 0 ${largeArc} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    'Z'
  ].join(' ')
}

function isRelatedPath(arcPath: string, targetPath: string): boolean {
  if (!targetPath) return false
  if (arcPath === targetPath) return true
  const aNorm = arcPath.replaceAll('\\', '/')
  const tNorm = targetPath.replaceAll('\\', '/')
  if (aNorm === tNorm) return true
  const aPrefix = aNorm.endsWith('/') ? aNorm : `${aNorm}/`
  const tPrefix = tNorm.endsWith('/') ? tNorm : `${tNorm}/`
  return tNorm.startsWith(aPrefix) || aNorm.startsWith(tPrefix)
}

function truncateCenterLabel(name: string, max = 14): string {
  if (!name) return ''
  return name.length > max ? `${name.slice(0, max - 1)}…` : name
}

export const DiskSunburstChart: React.FC<DiskSunburstChartProps> = ({
  focusNode,
  rootTotalSize,
  metric,
  isDark,
  canGoUp,
  hoveredPath,
  selectedPath,
  onHoverPath,
  onSelectNode,
  onDrillDown,
  onGoUp,
  onRescanFocus,
  onContextMenu
}) => {
  const arcs = useMemo(
    () =>
      computeSunburstArcs(focusNode, metric, {
        maxDepth: 4,
        innerRadius: 72,
        ringWidth: 31,
        ringGap: 2,
        minAngleRad: 0.024,
        isDark
      }),
    [focusNode, metric, isDark]
  )

  const focusSize = getNodeSize(focusNode, metric)

  const hoveredArc = useMemo<SunburstArc | null>(() => {
    if (!hoveredPath) return null
    return arcs.find((a) => a.path === hoveredPath) ?? null
  }, [arcs, hoveredPath])

  const topLegend = useMemo(() => {
    return arcs
      .filter((a) => a.depth === 0)
      .slice(0, 6)
  }, [arcs])

  const centerTitle = hoveredArc ? hoveredArc.name : focusNode.name || focusNode.path
  const centerSize = hoveredArc
    ? metric === 'allocated'
      ? hoveredArc.diskSize
      : hoveredArc.size
    : focusSize
  const centerSub = hoveredArc
    ? `占当前 ${formatPercent(centerSize, focusSize)}${
        rootTotalSize > 0 && rootTotalSize !== focusSize
          ? ` · 占总 ${formatPercent(centerSize, rootTotalSize)}`
          : ''
      }`
    : `${focusNode.fileCount.toLocaleString()} 文件 · ${focusNode.dirCount.toLocaleString()} 目录`

  const isTruncatedLeaf = Boolean(focusNode.truncatedChildren && (!focusNode.children || focusNode.children.length === 0))

  return (
    <div className="flex-1 min-h-0 flex flex-col items-center justify-between p-4 select-none overflow-hidden">
      <div className="relative flex-1 w-full min-h-0 flex items-center justify-center">
        {isTruncatedLeaf ? (
          <div className="max-w-xs text-center space-y-3 px-4">
            <div className="text-headline text-primary truncate" title={focusNode.name}>
              {focusNode.name || focusNode.path}
            </div>
            <div className="text-title text-primary tabular-nums">{formatBytes(focusSize)}</div>
            <div className="text-caption text-secondary">
              包含 {focusNode.fileCount.toLocaleString()} 个文件 · {focusNode.dirCount.toLocaleString()} 个目录。
              该深层子目录明细已折叠以节省内存。
            </div>
            {onRescanFocus && (
              <div className="pt-1 flex items-center justify-center gap-2">
                {canGoUp && (
                  <Button size="xs" variant="secondary" onClick={onGoUp}>
                    返回上级
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="primary"
                  icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={onRescanFocus}
                >
                  深入扫描此目录
                </Button>
              </div>
            )}
          </div>
        ) : (
        <svg
          viewBox="0 0 420 420"
          className="w-full h-full max-w-[390px] max-h-[390px]"
          role="img"
          aria-label="磁盘空间旭日图"
          onMouseLeave={() => onHoverPath(null)}
        >
          {/* Subtle guide rings when directory is empty */}
          {arcs.length === 0 && (
            <circle
              cx={210}
              cy={210}
              r={108}
              fill="none"
              stroke="var(--mv-separator)"
              strokeDasharray="4 4"
              style={{ strokeWidth: 24 }}
            />
          )}

          {arcs.map((arc) => {
            const related = hoveredPath ? isRelatedPath(arc.path, hoveredPath) : false
            const isSelected = selectedPath && arc.path === selectedPath
            const opacity = hoveredPath ? (related ? 1 : 0.42) : 0.96
            const d = describeAnnularSector(210, 210, arc.innerR, arc.outerR, arc.startAngle, arc.endAngle)
            const canDrill = !arc.isFoldedOther && arc.node.kind === 'dir'

            return (
              <path
                key={arc.id}
                d={d}
                fill={arc.color}
                opacity={opacity}
                stroke={isSelected ? 'var(--mv-text-primary)' : 'var(--mv-bg-window)'}
                style={{ strokeWidth: isSelected ? 1.8 : 1.1 }}
                className={canDrill ? 'cursor-pointer transition-opacity duration-150' : 'cursor-default transition-opacity duration-150'}
                onMouseEnter={() => onHoverPath(arc.path)}
                onClick={() => {
                  if (arc.isFoldedOther) return
                  if (arc.node.kind === 'dir') {
                    onDrillDown(arc.node)
                  } else {
                    onSelectNode(arc.node)
                  }
                }}
                onContextMenu={(e) => {
                  if (arc.isFoldedOther) return
                  e.preventDefault()
                  e.stopPropagation()
                  onContextMenu(arc.node, e.clientX, e.clientY)
                }}
              />
            )
          })}

          {/* Center hub */}
          <g>
            <circle
              cx={210}
              cy={210}
              r={64}
              fill="var(--mv-bg-elevated)"
              stroke="var(--mv-separator)"
              style={{ strokeWidth: 1 }}
              className={canGoUp ? 'cursor-pointer' : 'cursor-default'}
              onClick={() => {
                if (canGoUp) onGoUp()
              }}
            />
            <text
              x={210}
              y={191}
              textAnchor="middle"
              fontSize={11}
              className="fill-[var(--mv-text-secondary)] font-medium pointer-events-none"
            >
              {truncateCenterLabel(centerTitle, 14)}
            </text>
            <text
              x={210}
              y={214}
              textAnchor="middle"
              fontSize={18}
              className="fill-[var(--mv-text-primary)] font-bold pointer-events-none"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {formatBytes(centerSize)}
            </text>
            <text
              x={210}
              y={232}
              textAnchor="middle"
              fontSize={10}
              className="fill-[var(--mv-text-tertiary)] pointer-events-none"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {truncateCenterLabel(centerSub, 20)}
            </text>
            {canGoUp && !hoveredArc && (
              <text
                x={210}
                y={249}
                textAnchor="middle"
                fontSize={10}
                className="fill-[var(--mv-fill-accent)] font-medium pointer-events-none"
              >
                点击返回上级
              </text>
            )}
          </g>
        </svg>
        )}
      </div>

      {/* Micro legend */}
      {topLegend.length > 0 && (
        <div className="w-full pt-2 border-t border-separator flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1.5">
          {topLegend.map((item) => {
            const val = metric === 'allocated' ? item.diskSize : item.size
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => onHoverPath(item.path)}
                onMouseLeave={() => onHoverPath(null)}
                onClick={() => {
                  if (!item.isFoldedOther && item.node.kind === 'dir') {
                    onDrillDown(item.node)
                  } else if (!item.isFoldedOther) {
                    onSelectNode(item.node)
                  }
                }}
                className="inline-flex items-center gap-1.5 text-caption text-secondary hover:text-primary transition-colors max-w-[140px]"
                title={`${item.name} · ${formatBytes(val)} (${formatPercent(val, focusSize)})`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: item.color }}
                />
                <span className="truncate">{item.name}</span>
                <span className="text-tertiary tabular-nums shrink-0">
                  {formatPercent(val, focusSize)}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

import React, { useMemo } from 'react'
import {
  DISK_CATEGORY_META,
  formatBytes,
  formatPercent,
  type DiskCategoryStat,
  type DiskFileCategory,
  type DiskSizeMetric
} from '@shared/diskAnalyzer'
import { Button } from '../../../ui'

interface DiskCategoryViewProps {
  categories: DiskCategoryStat[]
  metric: DiskSizeMetric
  isDark: boolean
  activeCategory: DiskFileCategory | null
  scopeLabel?: string
  isPartialSubtree?: boolean
  onRescanScope?: () => void
  onSelectCategory: (category: DiskFileCategory | null) => void
}

export const DiskCategoryView: React.FC<DiskCategoryViewProps> = ({
  categories,
  metric,
  isDark,
  activeCategory,
  scopeLabel,
  isPartialSubtree = false,
  onRescanScope,
  onSelectCategory
}) => {
  const sortedCategories = useMemo(
    () =>
      [...categories].sort((a, b) =>
        metric === 'allocated'
          ? b.diskBytes - a.diskBytes || b.bytes - a.bytes
          : b.bytes - a.bytes || b.diskBytes - a.diskBytes
      ),
    [categories, metric]
  )

  const totalBytes = sortedCategories.reduce(
    (sum, item) => sum + (metric === 'allocated' ? item.diskBytes : item.bytes),
    0
  )

  return (
    <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-4">
      <div className="rounded-xl border border-separator bg-elevated p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-callout text-primary truncate">
              按文件类型占用分布{scopeLabel ? ` · ${scopeLabel}` : ''}
            </div>
            <div className="text-caption text-tertiary">
              点击任意分类可在右侧筛选该类型的最大文件
            </div>
          </div>
          {activeCategory && (
            <button
              type="button"
              onClick={() => onSelectCategory(null)}
              className="text-caption text-accent hover:underline shrink-0"
            >
              清除筛选
            </button>
          )}
        </div>

        {isPartialSubtree && (
          <div className="rounded-lg bg-subtle px-2.5 py-1.5 flex items-center justify-between gap-2 text-caption text-secondary">
            <span>当前子目录含折叠项，仅汇总已展开明细；深入扫描可查看完整分类</span>
            {onRescanScope && (
              <Button size="xs" variant="secondary" onClick={onRescanScope}>
                深入扫描
              </Button>
            )}
          </div>
        )}

        {/* Stacked proportional capacity bar */}
        <div className="h-3.5 w-full rounded-full bg-subtle overflow-hidden flex">
          {sortedCategories.map((cat) => {
            const val = metric === 'allocated' ? cat.diskBytes : cat.bytes
            if (val <= 0 || totalBytes <= 0) return null
            const pct = (val / totalBytes) * 100
            const meta = DISK_CATEGORY_META[cat.category]
            const color = isDark ? meta.darkColor : meta.lightColor
            return (
              <div
                key={cat.category}
                title={`${meta.label}: ${formatBytes(val)} (${formatPercent(val, totalBytes)})`}
                onClick={() =>
                  onSelectCategory(activeCategory === cat.category ? null : cat.category)
                }
                style={{ width: `${pct}%`, backgroundColor: color }}
                className={`h-full cursor-pointer transition-opacity ${
                  activeCategory && activeCategory !== cat.category ? 'opacity-40' : 'opacity-100'
                }`}
              />
            )
          })}
        </div>
      </div>

      {/* Category breakdown rows */}
      <div className="space-y-2">
        {sortedCategories.length === 0 ? (
          <div className="rounded-xl border border-separator bg-elevated p-6 text-center text-caption text-tertiary">
            当前范围内没有可统计的文件类型
          </div>
        ) : (
          sortedCategories.map((cat) => {
            const val = metric === 'allocated' ? cat.diskBytes : cat.bytes
            const pct = totalBytes > 0 ? (val / totalBytes) * 100 : 0
            const meta = DISK_CATEGORY_META[cat.category]
            const color = isDark ? meta.darkColor : meta.lightColor
            const selected = activeCategory === cat.category

            return (
              <button
                key={cat.category}
                type="button"
                data-composite-row
                onClick={() => onSelectCategory(selected ? null : cat.category)}
                className={`w-full text-left rounded-xl border p-3 transition-colors space-y-2 ${
                  selected
                    ? 'border-accent bg-selected'
                    : 'border-separator bg-elevated hover:bg-subtle'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: color }}
                    />
                    <div className="min-w-0">
                      <div className="text-body font-medium text-primary flex items-center gap-2">
                        <span>{meta.label}</span>
                        <span className="text-caption text-tertiary tabular-nums">
                          {cat.count.toLocaleString()} 个文件
                        </span>
                      </div>
                      <div className="text-caption text-tertiary truncate">{meta.description}</div>
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <div className="text-body font-semibold text-primary">{formatBytes(val)}</div>
                    <div className="text-caption text-tertiary">{formatPercent(val, totalBytes)}</div>
                  </div>
                </div>
                <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden">
                  <div
                    className="h-full w-full origin-left transition-transform duration-[var(--mv-dur-base)]"
                    style={{
                      transform: `scaleX(${Math.min(1, Math.max(0.005, pct / 100))})`,
                      backgroundColor: color
                    }}
                  />
                </div>
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}

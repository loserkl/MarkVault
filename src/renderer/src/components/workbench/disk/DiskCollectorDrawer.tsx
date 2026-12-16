import React, { useState } from 'react'
import { ChevronDown, ChevronUp, File, Folder, Trash2, X } from 'lucide-react'
import { formatBytes, type DiskSizeMetric, type DiskStagedItem } from '@shared/diskAnalyzer'
import { Button, IconButton } from '../../../ui'

interface DiskCollectorDrawerProps {
  items: DiskStagedItem[]
  metric: DiskSizeMetric
  trashLabel: string
  busy: boolean
  onRemoveItem: (path: string) => void
  onClear: () => void
  onTrashAll: () => void
  onPermanentDeleteAll: () => void
}

export const DiskCollectorDrawer: React.FC<DiskCollectorDrawerProps> = ({
  items,
  metric,
  trashLabel,
  busy,
  onRemoveItem,
  onClear,
  onTrashAll,
  onPermanentDeleteAll
}) => {
  const [expanded, setExpanded] = useState(false)

  if (items.length === 0) return null

  const totalBytes = items.reduce(
    (sum, item) => sum + (metric === 'allocated' ? item.diskSize : item.size),
    0
  )

  return (
    <div
      data-guide-target="disk-collector"
      className="shrink-0 border-t border-separator bg-elevated/95 backdrop-blur-sm"
    >
      {expanded && (
        <div className="max-h-56 overflow-y-auto mv-thin-scroll border-b border-separator divide-y divide-separator">
          {items.map((item) => {
            const sz = metric === 'allocated' ? item.diskSize : item.size
            return (
              <div
                key={item.path}
                className="px-4 py-2 flex items-center justify-between gap-3 hover:bg-subtle/70"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {item.kind === 'dir' ? (
                    <Folder className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} />
                  ) : (
                    <File className="w-4 h-4 text-secondary shrink-0" strokeWidth={1.75} />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-body text-primary font-medium truncate">{item.name}</div>
                    <div className="text-caption text-tertiary font-mono truncate" title={item.path}>
                      {item.path}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-footnote text-secondary tabular-nums">{formatBytes(sz)}</span>
                  <IconButton
                    size="xs"
                    label={`从清理篮移除 ${item.name}`}
                    disabled={busy}
                    onClick={() => onRemoveItem(item.path)}
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            data-composite-row
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-body font-medium text-primary hover:bg-subtle transition-colors"
          >
            <span className="px-1.5 py-0.5 rounded-full bg-accent-soft text-accent text-caption font-semibold tabular-nums">
              {items.length}
            </span>
            <span>清理篮待处理</span>
            <span className="text-secondary tabular-nums">· 共 {formatBytes(totalBytes)}</span>
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
            ) : (
              <ChevronUp className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
            )}
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button size="xs" variant="plain" disabled={busy} onClick={onClear}>
            清空
          </Button>
          <Button
            size="xs"
            variant="danger"
            disabled={busy}
            onClick={onPermanentDeleteAll}
          >
            彻底删除…
          </Button>
          <Button
            size="xs"
            variant="primary"
            icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
            disabled={busy}
            onClick={onTrashAll}
          >
            移至{trashLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}

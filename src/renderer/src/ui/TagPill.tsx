// 徽标共用标签色，可按场景启用筛选或移除。
import type { CSSProperties } from 'react'
import { X } from 'lucide-react'
import { resolveTagColor } from '../utils/tagColor'

export function TagPill({ tag, onRemove, onSelect }: {
  tag: { name: string; color?: string | null }
  onRemove?: () => void
  onSelect?: () => void
}) {
  return (
    <span className="mv-tag-pill" style={{ '--tag-color': resolveTagColor(tag) } as CSSProperties}>
      <span className="mv-tag-dot" aria-hidden="true" />
      {onSelect ? (
        <button
          type="button"
          className="mv-keyboard-focus min-w-0 truncate rounded-full hover:opacity-80 transition-opacity"
          onClick={onSelect}
          aria-label={`按标签 ${tag.name} 筛选`}
        >
          {tag.name}
        </button>
      ) : (
        <span className="truncate">{tag.name}</span>
      )}
      {onRemove && (
        <button
          type="button"
          className="mv-keyboard-focus inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full -mr-1 opacity-70 hover:opacity-100 hover:bg-subtle-hover transition-colors"
          aria-label={`移除标签 ${tag.name}`}
          onClick={onRemove}
        >
          <X size={10} strokeWidth={2} />
        </button>
      )}
    </span>
  )
}

import type { CSSProperties } from 'react'
import { X } from 'lucide-react'
import { resolveTagColor } from '../utils/tagColor'

export function TagPill({ tag, onRemove }: {
  tag: { name: string; color?: string | null }
  onRemove?: () => void
}) {
  return (
    <span className="mv-tag-pill" style={{ '--tag-color': resolveTagColor(tag) } as CSSProperties}>
      <span className="mv-tag-dot" aria-hidden="true" />
      <span className="truncate">{tag.name}</span>
      {onRemove && (
        <button type="button" className="mv-keyboard-focus shrink-0 rounded" aria-label={`移除标签 ${tag.name}`} onClick={onRemove}>
          <X size={11} />
        </button>
      )}
    </span>
  )
}

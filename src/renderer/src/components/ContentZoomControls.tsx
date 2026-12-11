// 共享缩放控件，鼠标操作时保留笔记选区。
// 作者：Xuesong Tang
import { ZoomIn, ZoomOut } from 'lucide-react'
import { Button, IconButton } from '../ui'
import { CONTENT_ZOOM } from '../utils/prefs'

interface ContentZoomControlsProps {
  label: string
  value: number
  onChange: (value: number) => void
}

export function ContentZoomControls({ label, value, onChange }: ContentZoomControlsProps) {
  const { min, max, step, normal } = CONTENT_ZOOM

  return (
    <div className="mv-content-zoom" role="group" aria-label={label} onMouseDown={(event) => event.preventDefault()}>
      <IconButton
        label="缩小内容"
        size="xs"
        nativeTooltip
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - step))}
      >
        <ZoomOut size={15} strokeWidth={1.75} aria-hidden="true" />
      </IconButton>
      <Button
        variant="plain"
        size="xs"
        className="mv-content-zoom-value px-1"
        title="恢复 100% 缩放"
        aria-label={`恢复 100% 缩放（当前 ${value}%）`}
        onClick={() => onChange(normal)}
      >
        {value}%
      </Button>
      <IconButton
        label="放大内容"
        size="xs"
        nativeTooltip
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + step))}
      >
        <ZoomIn size={15} strokeWidth={1.75} aria-hidden="true" />
      </IconButton>
    </div>
  )
}

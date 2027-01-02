// 共享缩放控件，鼠标操作时保留笔记选区。
// 作者：Xuesong Tang
import { Minus, Plus } from 'lucide-react'
import { Button, IconButton } from '../ui'
import { CONTENT_ZOOM, usePref } from '../utils/prefs'

interface ContentZoomControlsProps {
  label: string
  preference: 'homeZoom' | 'docZoom'
  onBeforeChange?: () => void
}

export function ContentZoomControls({ label, preference, onBeforeChange }: ContentZoomControlsProps) {
  const [value, setValue] = usePref(preference)
  const { min, max, step, normal } = CONTENT_ZOOM

  function changeZoom(next: number) {
    if (next === value) return
    onBeforeChange?.()
    setValue(next)
  }

  return (
    <div
      className="mv-content-zoom titlebar-no-drag"
      role="group"
      aria-label={label}
      data-zoomed={value !== normal || undefined}
      onMouseDown={(event) => event.preventDefault()}
    >
      <IconButton
        label="缩小内容"
        size="xs"
        className="w-5 h-5"
        disabled={value <= min}
        onClick={() => changeZoom(Math.max(min, value - step))}
      >
        <Minus size={12} strokeWidth={1.75} aria-hidden="true" />
      </IconButton>
      <Button
        variant="plain"
        size="xs"
        tooltipSide="bottom"
        className="mv-content-zoom-value h-5 px-0 text-micro"
        title="恢复 100% 缩放"
        aria-label={`恢复 100% 缩放（当前 ${value}%）`}
        onClick={() => changeZoom(normal)}
      >
        {value}%
      </Button>
      <IconButton
        label="放大内容"
        size="xs"
        className="w-5 h-5"
        disabled={value >= max}
        onClick={() => changeZoom(Math.min(max, value + step))}
      >
        <Plus size={12} strokeWidth={1.75} aria-hidden="true" />
      </IconButton>
    </div>
  )
}

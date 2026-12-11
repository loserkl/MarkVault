// 按当前显示器工作区限制窗口尺寸和坐标。
interface Size {
  width: number
  height: number
}

interface Bounds extends Size {
  x: number
  y: number
}

export function fitWindowToWorkArea(
  area: Bounds,
  preferred: Size,
  minimum: Size,
  margin = 0
) {
  const minWidth = Math.min(minimum.width, area.width)
  const minHeight = Math.min(minimum.height, area.height)
  const width = Math.max(minWidth, Math.min(preferred.width, area.width - margin))
  const height = Math.max(minHeight, Math.min(preferred.height, area.height - margin))
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
    minWidth,
    minHeight
  }
}

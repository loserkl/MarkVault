import {
  backgrounds,
  checkImage,
  edgePalette,
  frameSize,
  shellColors,
  type BeautyStyle
} from '@shared/screenshotBeautifierPresets'

export async function previewImage(blob: Blob) {
  if (blob.size > 20 * 1024 * 1024) throw new Error('图片超过 20 MiB')
  const size = await window.api.beautifySize(new Uint8Array(await blob.slice(0, 1024 * 1024).arrayBuffer()))
  if (!size) throw new Error('请使用可识别的 PNG、JPEG 或 WebP 图片')
  checkImage(size.width, size.height, blob.size)
  const original = await createImageBitmap(blob)
  const { width, height } = original
  try {
    checkImage(width, height, blob.size)
    const f = Math.min(1, 1600 / Math.max(width, height))
    const sample = document.createElement('canvas')
    sample.width = sample.height = 64
    const ctx = sample.getContext('2d')!
    ctx.drawImage(original, 0, 0, 64, 64)
    const palette = edgePalette(ctx.getImageData(0, 0, 64, 64).data, 64, 64)
    sample.width = sample.height = 0
    const bitmap = await createImageBitmap(original, {
      resizeWidth: Math.max(1, Math.round(width * f)),
      resizeHeight: Math.max(1, Math.round(height * f)),
      resizeQuality: 'high'
    })
    return { width, height, palette, bitmap, blob }
  } finally {
    original.close()
  }
}
export type PreviewImage = Awaited<ReturnType<typeof previewImage>>
export function paintBeauty(
  canvas: HTMLCanvasElement,
  photo: PreviewImage,
  s: BeautyStyle,
  scale = 0,
  source = photo.bitmap,
  opaque = false
) {
  const { width: w, height: h, palette } = photo
  const { width, height, innerW, innerH, bar, x, y, cropW, cropH } = frameSize(w, h, s)
  const k = scale || Math.min(1, 1600 / Math.max(width, height))
  if (width * height * k * k > 80e6 || Math.max(width, height) * k > 24576)
    throw new Error('画布过大，请调低倍率或选择自适应')
  canvas.width = Math.max(1, Math.round(width * k))
  canvas.height = Math.max(1, Math.round(height * k))
  const c = canvas.getContext('2d')!
  c.scale(k, k)
  if (s.bg !== -2 || opaque) {
    c.fillStyle = s.bg === -1 ? s.color : shellColors[0]
    if (s.bg >= 0 || s.bg === -3) {
      const colors = s.bg === -3 ? palette : backgrounds[s.bg]
      const g = c.createLinearGradient(0, 0, width, height)
      g.addColorStop(0, colors[1])
      g.addColorStop(1, colors[2])
      c.fillStyle = g
    }
    c.fillRect(0, 0, width, height)
  }
  c.save()
  c.beginPath()
  c.roundRect(x, y, innerW, innerH, s.radius)
  c.fillStyle = palette[0]
  for (const blur of [54, 14]) {
    c.shadowColor = 'rgba(0,0,0,' + s.shadow / 210 + ')'
    c.shadowOffsetY = blur * 0.35 * k
    c.shadowBlur = blur * k
    c.fill()
  }
  c.shadowColor = 'transparent'
  c.clip()
  if (bar) {
    c.fillStyle = shellColors[s.shell - 1]
    c.fillRect(x, y, innerW, bar)
    if (innerW > 84)
      for (let i = 0; i < 3; i++) {
        c.fillStyle = shellColors[i + 2]
        c.beginPath()
        c.arc(x + 20 + i * 20, y + 20, 6, 0, Math.PI * 2)
        c.fill()
      }
    c.fillStyle = shellColors[2 - s.shell]
    c.font = '14px system-ui'
    c.textAlign = 'center'
    if (innerW > 172) c.fillText(s.title, width / 2, y + 25, innerW - 164)
  }
  // The preview bitmap may be downsampled. Use the same normalized crop for export.
  const sw = (source.width * cropW) / w
  const sh = (source.height * cropH) / h
  c.drawImage(
    source,
    (source.width - sw) / 2,
    (source.height - sh) / 2,
    sw,
    sh,
    x + s.inset,
    y + bar + s.inset,
    cropW,
    cropH
  )
  if (s.shell === 3) {
    c.beginPath()
    c.roundRect(x, y, innerW, innerH, s.radius)
    c.lineWidth = 10
    c.strokeStyle = shellColors[5]
    c.stroke()
  }
  c.restore()
  if (s.watermark) {
    const size = Math.max(12, Math.round(Math.min(cropW, cropH) / 34))
    c.textAlign = s.left ? 'left' : 'right'
    c.font = '500 ' + size + 'px system-ui'
    c.fillStyle = shellColors[0]
    c.shadowColor = shellColors[6]
    c.shadowBlur = 4 * k
    c.fillText(s.watermark, s.left ? size : width - size, height - size, width * 0.7)
  }
}

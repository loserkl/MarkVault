export function imageUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',')
  const mime = dataUrl.slice(5, comma).replace(';base64', '')
  const binary = atob(dataUrl.slice(comma + 1))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

async function decodeBitmap(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob)
  } catch {
    throw new Error('无法解析该图片文件，请使用 PNG、JPG、WebP 等常见图片格式')
  }
}

export async function imageFileToPng(file: Blob, maxDimension = 3200): Promise<string> {
  if (!file.size || file.size > 20 * 1024 * 1024) throw new Error('请选择 20 MB 以内的图片')
  const bitmap = await decodeBitmap(file)
  const canvas = document.createElement('canvas')
  try {
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法读取图片')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const result = canvas.toDataURL('image/png')
    if (result.length <= 13 * 1024 * 1024) return result
    // Composite over white before JPEG fallback so transparent PNGs never turn solid black
    context.globalCompositeOperation = 'destination-over'
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.92)
  } finally {
    bitmap.close()
    canvas.width = 0
    canvas.height = 0
  }
}

export async function imageData(
  dataUrl: string,
  maxDimension = 2048,
  tone: 'light' | 'dark' = 'light'
): Promise<ImageData> {
  const blob = imageUrlToBlob(dataUrl)
  const bitmap = await decodeBitmap(blob)
  const canvas = document.createElement('canvas')
  try {
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('无法读取图片')
    // Fill opaque background first so jsQR (which ignores alpha) decodes transparent PNG QR codes cleanly
    context.fillStyle = tone === 'dark' ? '#000000' : '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return context.getImageData(0, 0, canvas.width, canvas.height)
  } finally {
    bitmap.close()
    canvas.width = canvas.height = 0
  }
}

export async function rotateImageDataUrl(dataUrl: string, degrees: 90 | -90 | 180): Promise<string> {
  const blob = imageUrlToBlob(dataUrl)
  const bitmap = await decodeBitmap(blob)
  const canvas = document.createElement('canvas')
  try {
    const swap = degrees === 90 || degrees === -90
    canvas.width = swap ? bitmap.height : bitmap.width
    canvas.height = swap ? bitmap.width : bitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法旋转图片')
    ctx.translate(canvas.width / 2, canvas.height / 2)
    ctx.rotate((degrees * Math.PI) / 180)
    ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2)
    const png = canvas.toDataURL('image/png')
    return png.length <= 13 * 1024 * 1024 ? png : canvas.toDataURL('image/jpeg', 0.92)
  } finally {
    bitmap.close()
    canvas.width = canvas.height = 0
  }
}

export async function cropImageDataUrl(
  dataUrl: string,
  rect: { x: number; y: number; width: number; height: number }
): Promise<string> {
  const blob = imageUrlToBlob(dataUrl)
  const bitmap = await decodeBitmap(blob)
  const canvas = document.createElement('canvas')
  try {
    const sx = Math.max(0, Math.round(rect.x * bitmap.width))
    const sy = Math.max(0, Math.round(rect.y * bitmap.height))
    const sw = Math.max(8, Math.min(bitmap.width - sx, Math.round(rect.width * bitmap.width)))
    const sh = Math.max(8, Math.min(bitmap.height - sy, Math.round(rect.height * bitmap.height)))
    canvas.width = sw
    canvas.height = sh
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法裁剪图片')
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh)
    return canvas.toDataURL('image/png')
  } finally {
    bitmap.close()
    canvas.width = canvas.height = 0
  }
}

export interface QrColorPreset {
  id: string
  label: string
  dark: string
  light: string
}

export const QR_COLOR_PRESETS: QrColorPreset[] = [
  { id: 'classic', label: '经典黑白', dark: '#111827', light: '#ffffff' },
  { id: 'indigo', label: '深蓝商务', dark: '#1e3a8a', light: '#f8fafc' },
  { id: 'emerald', label: '翡翠青绿', dark: '#065f46', light: '#f0fdf4' },
  { id: 'burgundy', label: '酒红暖白', dark: '#881337', light: '#fff1f2' },
  { id: 'slate', label: '石墨极简', dark: '#334155', light: '#ffffff' },
  { id: 'dark', label: '暗夜高亮', dark: '#f8fafc', light: '#0f172a' }
]

export async function renderStyledQrAssets(options: {
  text: string
  size: number
  margin: number
  level: 'L' | 'M' | 'Q' | 'H'
  dark: string
  light: string
  transparentBg: boolean
  logoDataUrl?: string
  monogram?: string
  caption?: string
}): Promise<{ png: string; svg: string }> {
  const { default: QR } = await import('qrcode')
  const hasCenterBadge = Boolean(options.logoDataUrl || options.monogram?.trim())
  const effectiveLevel = hasCenterBadge ? 'H' : options.level
  const captionText = options.caption?.trim() ?? ''
  const captionHeight = captionText ? Math.max(36, Math.round(options.size * 0.11)) : 0
  const bgColor = options.transparentBg ? '#00000000' : options.light

  const qrCanvas = document.createElement('canvas')
  const [svg] = await Promise.all([
    QR.toString(options.text, {
      type: 'svg',
      margin: options.margin,
      errorCorrectionLevel: effectiveLevel,
      color: { dark: options.dark, light: bgColor }
    }),
    QR.toCanvas(qrCanvas, options.text, {
      width: options.size,
      margin: options.margin,
      errorCorrectionLevel: effectiveLevel,
      color: { dark: options.dark, light: bgColor }
    })
  ])

  const out = document.createElement('canvas')
  out.width = qrCanvas.width
  out.height = qrCanvas.height + captionHeight
  const ctx = out.getContext('2d')
  if (!ctx) throw new Error('无法创建二维码画布')
  try {
    if (!options.transparentBg) {
      ctx.fillStyle = options.light
      ctx.fillRect(0, 0, out.width, out.height)
    }
    ctx.drawImage(qrCanvas, 0, 0)

    if (hasCenterBadge) {
      const badgeSize = Math.round(qrCanvas.width * 0.21)
      const bx = Math.round((qrCanvas.width - badgeSize) / 2)
      const by = Math.round((qrCanvas.height - badgeSize) / 2)
      const radius = Math.round(badgeSize * 0.22)
      const pad = Math.round(badgeSize * 0.1)

      ctx.save()
      ctx.beginPath()
      ctx.roundRect(bx - pad, by - pad, badgeSize + pad * 2, badgeSize + pad * 2, radius + 3)
      ctx.fillStyle = options.transparentBg ? '#ffffff' : options.light
      ctx.fill()
      ctx.restore()

      if (options.logoDataUrl) {
        const img = new Image()
        img.src = options.logoDataUrl
        await img.decode()
        ctx.save()
        ctx.beginPath()
        ctx.roundRect(bx, by, badgeSize, badgeSize, radius)
        ctx.clip()
        ctx.drawImage(img, bx, by, badgeSize, badgeSize)
        ctx.restore()
      } else if (options.monogram?.trim()) {
        const badgeText = options.monogram.trim().slice(0, 3)
        ctx.save()
        ctx.beginPath()
        ctx.roundRect(bx, by, badgeSize, badgeSize, radius)
        ctx.fillStyle = options.dark
        ctx.fill()
        ctx.fillStyle = options.transparentBg ? '#ffffff' : options.light
        ctx.font = `700 ${Math.round(badgeSize * (badgeText.length > 2 ? 0.36 : 0.48))}px -apple-system, BlinkMacSystemFont, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(badgeText, bx + badgeSize / 2, by + badgeSize / 2 + 1)
        ctx.restore()
      }
    }

    if (captionText) {
      ctx.fillStyle = options.dark
      ctx.font = `600 ${Math.max(14, Math.round(options.size * 0.042))}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(captionText, out.width / 2, qrCanvas.height + captionHeight / 2 - 2, out.width - 24)
    }
    return { png: out.toDataURL('image/png'), svg }
  } finally {
    qrCanvas.width = qrCanvas.height = 0
    out.width = out.height = 0
  }
}

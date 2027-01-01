/**
 * Optional client-side compression for oversized pasted/dropped images (>1.5 MB).
 * Strictly preserves GIF/SVG untouched and only substitutes WebP when smaller than original bytes.
 */

export const LARGE_IMAGE_COMPRESS_THRESHOLD_BYTES = Math.round(1.5 * 1024 * 1024)
export const LARGE_IMAGE_MAX_DIM = 2400
export const LARGE_IMAGE_WEBP_QUALITY = 0.86

const COMPRESSIBLE_MIME_RE = /^image\/(png|jpeg|jpg|webp|bmp)$/i

export function shouldCompressImageAttachment(
  byteSize: number,
  mimeType: string,
  enabled: boolean
): boolean {
  if (!enabled) return false
  if (!Number.isFinite(byteSize) || byteSize <= LARGE_IMAGE_COMPRESS_THRESHOLD_BYTES) return false
  return COMPRESSIBLE_MIME_RE.test((mimeType || '').trim())
}

export function replaceImageExtension(fileName: string, nextExt: string): string {
  const cleanExt = nextExt.startsWith('.') ? nextExt : `.${nextExt}`
  const trimmed = (fileName || '').trim()
  if (!trimmed) return `image${cleanExt}`
  const dotIdx = trimmed.lastIndexOf('.')
  if (dotIdx > 0 && dotIdx < trimmed.length - 1) {
    return `${trimmed.slice(0, dotIdx)}${cleanExt}`
  }
  return `${trimmed}${cleanExt}`
}

export function estimateBase64ByteLength(b64: string): number {
  const clean = (b64 || '').replace(/\s+/g, '')
  if (!clean) return 0
  let padding = 0
  if (clean.endsWith('==')) padding = 2
  else if (clean.endsWith('=')) padding = 1
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding)
}

export function formatSavedSizeLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB'
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'))
    reader.readAsDataURL(blob)
  })
}

export interface PreparedVaultImageUpload {
  base64: string
  name: string
  mime: string
  compressed: boolean
  savedBytes: number
}

export async function prepareImageFileForVaultUpload(
  file: File,
  enabled: boolean
): Promise<PreparedVaultImageUpload> {
  const origName = file.name || `paste-${Date.now()}.png`
  const origMime = file.type || 'image/png'
  const origBase64 = await readBlobAsBase64(file)

  if (!shouldCompressImageAttachment(file.size, origMime, enabled)) {
    return {
      base64: origBase64,
      name: origName,
      mime: origMime,
      compressed: false,
      savedBytes: 0
    }
  }

  if (typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') {
    return {
      base64: origBase64,
      name: origName,
      mime: origMime,
      compressed: false,
      savedBytes: 0
    }
  }

  const objectUrl = URL.createObjectURL(file)
  const canvas = document.createElement('canvas')
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new window.Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('decode failed'))
      el.src = objectUrl
    })
    const natW = Math.max(1, img.naturalWidth || img.width)
    const natH = Math.max(1, img.naturalHeight || img.height)
    const longest = Math.max(natW, natH)
    const scale = longest > LARGE_IMAGE_MAX_DIM ? LARGE_IMAGE_MAX_DIM / longest : 1
    const targetW = Math.max(1, Math.round(natW * scale))
    const targetH = Math.max(1, Math.round(natH * scale))

    canvas.width = targetW
    canvas.height = targetH
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return {
        base64: origBase64,
        name: origName,
        mime: origMime,
        compressed: false,
        savedBytes: 0
      }
    }
    ctx.drawImage(img, 0, 0, targetW, targetH)
    const webpDataUrl = canvas.toDataURL('image/webp', LARGE_IMAGE_WEBP_QUALITY)
    const comma = webpDataUrl.indexOf(',')
    if (!webpDataUrl.startsWith('data:image/webp;base64,') || comma < 0) {
      return {
        base64: origBase64,
        name: origName,
        mime: origMime,
        compressed: false,
        savedBytes: 0
      }
    }
    const webpBase64 = webpDataUrl.slice(comma + 1)
    const origBytes = estimateBase64ByteLength(origBase64)
    const webpBytes = estimateBase64ByteLength(webpBase64)
    if (webpBytes > 0 && webpBytes < origBytes) {
      return {
        base64: webpBase64,
        name: replaceImageExtension(origName, '.webp'),
        mime: 'image/webp',
        compressed: true,
        savedBytes: origBytes - webpBytes
      }
    }
    return {
      base64: origBase64,
      name: origName,
      mime: origMime,
      compressed: false,
      savedBytes: 0
    }
  } catch {
    return {
      base64: origBase64,
      name: origName,
      mime: origMime,
      compressed: false,
      savedBytes: 0
    }
  } finally {
    canvas.width = 0
    canvas.height = 0
    URL.revokeObjectURL(objectUrl)
  }
}

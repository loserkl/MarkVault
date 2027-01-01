import { copyTextToClipboard } from './clipboardWrite'

export const MAX_IMAGE_EXPORT_DIM = 8192

export function resolveScaledImageDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxDim = MAX_IMAGE_EXPORT_DIM
): { width: number; height: number } {
  const w = Math.max(1, Math.round(naturalWidth || 0))
  const h = Math.max(1, Math.round(naturalHeight || 0))
  const longest = Math.max(w, h)
  if (longest <= maxDim) return { width: w, height: h }
  const ratio = maxDim / longest
  return {
    width: Math.max(1, Math.round(w * ratio)),
    height: Math.max(1, Math.round(h * ratio))
  }
}

export function formatOcrTextForNote(res: { text?: string; table?: string } | null | undefined): string {
  if (!res) return ''
  const raw = (res.text || '').trim() || (res.table || '').trim()
  if (!raw) return ''
  return raw.replace(/\r\n?/g, '\n').trim()
}

export function loadImageToPngDataUrl(src: string): Promise<string> {
  const trimmed = src.trim()
  if (!trimmed) {
    return Promise.reject(new Error('图片地址为空'))
  }
  if (/^data:image\/png;base64,/i.test(trimmed)) {
    return Promise.resolve(trimmed)
  }
  return new Promise<string>((resolve, reject) => {
    const img = new window.Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      const { width, height } = resolveScaledImageDimensions(
        img.naturalWidth || img.width,
        img.naturalHeight || img.height
      )
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        canvas.width = 0
        canvas.height = 0
        reject(new Error('无法初始化图片画布'))
        return
      }
      try {
        ctx.drawImage(img, 0, 0, width, height)
        const dataUrl = canvas.toDataURL('image/png')
        resolve(dataUrl)
      } catch {
        reject(new Error('该外链图片受跨域限制，无法直接读取像素'))
      } finally {
        canvas.width = 0
        canvas.height = 0
      }
    }
    img.onerror = () => {
      reject(new Error('图片加载失败，请确认图片文件存在'))
    }
    img.src = trimmed
  })
}

export async function copyNoteImageToClipboard(src: string): Promise<boolean> {
  if (typeof window === 'undefined' || typeof window.api?.writeClipboardImage !== 'function') {
    return false
  }
  const dataUrl = await loadImageToPngDataUrl(src)
  return window.api.writeClipboardImage(dataUrl)
}

export async function ocrNoteImageOffline(src: string): Promise<string> {
  if (typeof window === 'undefined') {
    throw new Error('当前环境暂不支持本地离线 OCR')
  }
  const hasAiOcr = typeof window.api?.recognizeAiImage === 'function'
  const hasWorkbenchOcr = typeof window.api?.workbenchOcr === 'function'
  if (!hasAiOcr && !hasWorkbenchOcr) {
    throw new Error('当前环境暂不支持本地离线 OCR')
  }
  const dataUrl = await loadImageToPngDataUrl(src)
  // Main workspace must use `ai:ocr` because `workbench:ocr` is restricted to the standalone OCR plugin window.
  const response = hasAiOcr
    ? await window.api.recognizeAiImage(dataUrl)
    : await window.api.workbenchOcr(dataUrl, 'auto')
  const text = formatOcrTextForNote(response)
  if (text) {
    await copyTextToClipboard(text).catch(() => false)
  }
  return text
}

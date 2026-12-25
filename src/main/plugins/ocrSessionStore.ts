import fs from 'node:fs'
import path from 'node:path'

const SAFE_OCR_KEY_RE = /^[A-Za-z0-9_-]{3,80}$/
const DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/
const MAX_OCR_BLOB_DATAURL_CHARS = 15 * 1024 * 1024

/**
 * Session-scoped verified disk backing store for OCR history source images.
 * OCR helper deletes its temporary input image immediately after recognition, so the renderer
 * uses this store to confirm an independent readable backing file exists before evicting
 * in-memory full-resolution dataUrls. Cleaned up on app quit or explicit session clear.
 */
export class OcrSessionStore {
  private readonly blobDir: string
  private readonly files = new Map<string, { filePath: string; ext: 'png' | 'jpg' | 'webp'; byteLength: number }>()
  private seq = 0

  constructor(userDataDir: string) {
    this.blobDir = path.join(userDataDir, 'ocr-session-blobs')
    this.clearAllSync()
  }

  private resolvePath(key: string, ext: 'png' | 'jpg' | 'webp'): string | null {
    if (!SAFE_OCR_KEY_RE.test(key)) return null
    return path.join(this.blobDir, `${key}.${ext}`)
  }

  private verifyReadableSync(filePath: string, expectedBytes?: number): { ok: boolean; byteLength: number } {
    let fd: number | null = null
    try {
      const stat = fs.statSync(filePath)
      if (!stat.isFile() || stat.size <= 0) return { ok: false, byteLength: 0 }
      if (typeof expectedBytes === 'number' && expectedBytes > 0 && stat.size !== expectedBytes) {
        return { ok: false, byteLength: 0 }
      }
      fd = fs.openSync(filePath, 'r')
      const probe = Buffer.allocUnsafe(Math.min(16, stat.size))
      const read = fs.readSync(fd, probe, 0, probe.length, 0)
      if (read <= 0) return { ok: false, byteLength: 0 }
      return { ok: true, byteLength: stat.size }
    } catch {
      return { ok: false, byteLength: 0 }
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd)
        } catch {
          // ignore close error
        }
      }
    }
  }

  putImageDataUrl(key: string, dataUrl: string): { ok: boolean; bytes: number } {
    if (typeof key !== 'string' || !SAFE_OCR_KEY_RE.test(key)) {
      return { ok: false, bytes: 0 }
    }
    if (typeof dataUrl !== 'string' || dataUrl.length > MAX_OCR_BLOB_DATAURL_CHARS) {
      return { ok: false, bytes: 0 }
    }
    const match = DATA_URL_RE.exec(dataUrl)
    if (!match) {
      return { ok: false, bytes: 0 }
    }
    const ext: 'png' | 'jpg' | 'webp' =
      match[1] === 'jpeg' ? 'jpg' : match[1] === 'webp' ? 'webp' : 'png'
    const filePath = this.resolvePath(key, ext)
    if (!filePath) return { ok: false, bytes: 0 }

    const existing = this.files.get(key)
    if (existing && existing.ext === ext) {
      const check = this.verifyReadableSync(existing.filePath, existing.byteLength)
      if (check.ok) {
        return { ok: true, bytes: check.byteLength }
      }
    }

    const buf = Buffer.from(match[2], 'base64')
    if (buf.length === 0) return { ok: false, bytes: 0 }
    const tmpPath = `${filePath}.${process.pid}.${++this.seq}.tmp`
    try {
      fs.mkdirSync(this.blobDir, { recursive: true })
      fs.writeFileSync(tmpPath, buf)
      fs.renameSync(tmpPath, filePath)
      const verified = this.verifyReadableSync(filePath, buf.length)
      if (!verified.ok) {
        return { ok: false, bytes: 0 }
      }
      if (existing && existing.filePath !== filePath) {
        try {
          fs.unlinkSync(existing.filePath)
        } catch {
          // ignore stale ext cleanup
        }
      }
      this.files.set(key, { filePath, ext, byteLength: verified.byteLength })
      return { ok: true, bytes: verified.byteLength }
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath)
      } catch {
        // ignore temp cleanup
      }
      return { ok: false, bytes: 0 }
    }
  }

  verifyReadable(key: string): boolean {
    if (typeof key !== 'string' || !SAFE_OCR_KEY_RE.test(key)) return false
    const meta = this.files.get(key)
    if (!meta) return false
    const check = this.verifyReadableSync(meta.filePath, meta.byteLength)
    if (!check.ok) {
      this.files.delete(key)
      return false
    }
    return true
  }

  async getImageDataUrl(key: string): Promise<string | null> {
    if (typeof key !== 'string' || !SAFE_OCR_KEY_RE.test(key)) return null
    const meta = this.files.get(key)
    if (!meta) return null
    try {
      const buf = await fs.promises.readFile(meta.filePath)
      if (buf.length === 0) return null
      const mime = meta.ext === 'jpg' ? 'image/jpeg' : meta.ext === 'webp' ? 'image/webp' : 'image/png'
      return `data:${mime};base64,${buf.toString('base64')}`
    } catch {
      this.files.delete(key)
      return null
    }
  }

  deleteKeys(keys: readonly string[]): void {
    for (const key of keys) {
      if (typeof key !== 'string') continue
      const meta = this.files.get(key)
      if (!meta) continue
      this.files.delete(key)
      try {
        if (fs.existsSync(meta.filePath)) fs.unlinkSync(meta.filePath)
      } catch {
        // ignore unlink race
      }
    }
  }

  getDiskBytes(): number {
    let total = 0
    for (const meta of this.files.values()) {
      total += meta.byteLength
    }
    return total
  }

  clearAllSync(): void {
    this.files.clear()
    try {
      if (!fs.existsSync(this.blobDir)) return
      for (const name of fs.readdirSync(this.blobDir)) {
        try {
          fs.unlinkSync(path.join(this.blobDir, name))
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }
}

import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { clipboard, nativeImage } from 'electron'

const MAX_RAW_IMAGE_BYTES = 30 * 1024 * 1024

export const IMAGE_MIME_CANDIDATES = [
  'image/png',
  'image/jpeg',
  'image/tiff',
  'image/webp',
  'image/bmp',
  'image/gif'
] as const

export const MAC_OS_IMAGE_FORMATS = [
  'electron application/osclipboard;format="public.png"',
  'electron application/osclipboard;format="public.tiff"',
  'electron application/osclipboard;format="public.jpeg"',
  'electron application/osclipboard;format="public.webp"',
  'electron application/osclipboard;format="public.heic"',
  'electron application/osclipboard;format="com.compuserve.gif"',
  'electron application/osclipboard;format="Apple PNG pasteboard type"',
  'electron application/osclipboard;format="NeXT TIFF v4.0 pasteboard type"'
] as const

const IMAGE_FILE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|tiff?|heic)$/i
const DIRECT_IMAGE_FORMAT_RE = /^(?:image\/|electron application\/osclipboard;format="(?:public\.(?:png|tiff|jpeg|webp|heic)|com\.compuserve\.gif|Apple PNG pasteboard type|NeXT TIFF v4\.0 pasteboard type)")$/i

export type ClipboardImageReadResult =
  | { status: 'unchanged'; quickSignature?: string }
  | { status: 'image'; raw: Buffer; rawFp: string; img: Electron.NativeImage; quickSignature?: string }
  | { status: 'none' }

export function hashImageBuffer(buf: Buffer): string {
  return createHash('sha256').update('i:').update(buf).digest('hex')
}

const SAMPLE_SLICE_BYTES = 2048
const SAMPLE_SLICE_COUNT = 8

/**
 * Compute a lightweight <=16KB multi-offset signature of a clipboard image Blob so idle polling
 * short-circuits unchanged 20MB+ Retina images without copying or hashing the full buffer.
 */
async function computeFastBlobSignature(mimeType: string, blob: Blob): Promise<string> {
  const total = blob.size
  const hash = createHash('sha256').update(`q:${mimeType}:${total}:`)
  if (total <= SAMPLE_SLICE_BYTES * SAMPLE_SLICE_COUNT) {
    hash.update(Buffer.from(await blob.arrayBuffer()))
    return hash.digest('hex')
  }
  const maxStart = total - SAMPLE_SLICE_BYTES
  for (let i = 0; i < SAMPLE_SLICE_COUNT; i++) {
    const offset = Math.floor((maxStart * i) / (SAMPLE_SLICE_COUNT - 1))
    const chunk = await blob.slice(offset, offset + SAMPLE_SLICE_BYTES).arrayBuffer()
    hash.update(Buffer.from(chunk))
  }
  return hash.digest('hex')
}

const FAST_IMAGE_FORMAT_SET = new Set<string>([
  ...IMAGE_MIME_CANDIDATES,
  ...MAC_OS_IMAGE_FORMATS,
  'text/uri-list'
])

type ClipboardWithOptionalFormats = Electron.Clipboard & {
  availableFormats?: () => string[]
}

export function getAvailableClipboardFormatsFast(): string[] | null {
  const maybeAvailableFormats = (clipboard as ClipboardWithOptionalFormats).availableFormats
  if (typeof maybeAvailableFormats !== 'function') {
    return null
  }
  try {
    const formats = maybeAvailableFormats.call(clipboard)
    return Array.isArray(formats) ? formats : null
  } catch {
    return null
  }
}

export function formatsMayCarryClipboardImage(formats: readonly string[]): boolean {
  for (const fmt of formats) {
    if (FAST_IMAGE_FORMAT_SET.has(fmt) || fmt.startsWith('image/') || scoreImageType(fmt) >= 0) {
      return true
    }
  }
  return false
}

export function clipboardItemsHaveMime(
  items: readonly Electron.ClipboardItem[],
  mime: string
): boolean {
  for (const item of items) {
    if (item.types.includes(mime)) {
      return true
    }
  }
  return false
}

export function clipboardItemsMayCarryImage(items: readonly Electron.ClipboardItem[]): boolean {
  for (const item of items) {
    if (formatsMayCarryClipboardImage(item.types)) {
      return true
    }
  }
  return false
}

export async function hasSystemClipboardImage(): Promise<boolean> {
  const fastFormats = getAvailableClipboardFormatsFast()
  if (fastFormats !== null) {
    return formatsMayCarryClipboardImage(fastFormats)
  }
  if (typeof clipboard.read === 'function') {
    try {
      const items = await clipboard.read()
      return items.some((item) => formatsMayCarryClipboardImage(item.types))
    } catch {
      // fall back to per-MIME has() probes below
    }
  }
  for (const mime of IMAGE_MIME_CANDIDATES) {
    try {
      if (await clipboard.has(mime)) {
        return true
      }
    } catch {
      // ignore unsupported mime query
    }
  }
  if (process.platform === 'darwin') {
    for (const rawFmt of MAC_OS_IMAGE_FORMATS) {
      try {
        if (await clipboard.has(rawFmt)) {
          return true
        }
      } catch {
        // ignore
      }
    }
  }
  try {
    if (await clipboard.has('text/uri-list')) {
      return true
    }
  } catch {
    // ignore
  }
  return false
}

function scoreImageType(type: string): number {
  if (type === 'image/png') return 0
  if (type === 'image/jpeg') return 1
  if (type.startsWith('image/') && type !== 'image/tiff') return 2
  if (/public\.png|Apple PNG/i.test(type)) return 3
  if (/public\.jpeg/i.test(type)) return 4
  if (type === 'image/tiff' || /public\.tiff|NeXT TIFF/i.test(type)) return 5
  if (/public\.(?:webp|heic)|com\.compuserve\.gif/i.test(type)) return 6
  return -1
}

function getOrderedImageTypes(types: readonly string[]): string[] {
  return types
    .filter((t) => DIRECT_IMAGE_FORMAT_RE.test(t) || scoreImageType(t) >= 0)
    .sort((a, b) => scoreImageType(a) - scoreImageType(b))
}

function extractSingleImageFileInfo(
  uriText: string
): { filePath: string; quickSignature: string } | null {
  const lines = uriText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
  if (lines.length !== 1) {
    return null
  }
  const candidate = lines[0]
  if (!candidate.toLowerCase().startsWith('file://')) {
    return null
  }
  try {
    const filePath = fileURLToPath(candidate)
    if (!IMAGE_FILE_EXT_RE.test(filePath)) {
      return null
    }
    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_RAW_IMAGE_BYTES) {
      return null
    }
    return {
      filePath,
      quickSignature: `file:${filePath}:${stat.size}:${Math.floor(stat.mtimeMs)}`
    }
  } catch {
    return null
  }
}

/**
 * Convert macOS native TIFF/HEIC/WebP bytes to PNG via built-in `/usr/bin/sips`
 * when Chromium's `nativeImage.createFromBuffer` cannot decode the raw format directly.
 */
async function convertBufferToPngMac(raw: Buffer): Promise<Buffer | null> {
  if (process.platform !== 'darwin' || raw.length === 0 || raw.length > MAX_RAW_IMAGE_BYTES) {
    return null
  }
  const token = randomUUID()
  const tmpIn = path.join(os.tmpdir(), `mv-clip-in-${token}`)
  const tmpOut = path.join(os.tmpdir(), `mv-clip-out-${token}.png`)
  try {
    await fs.promises.writeFile(tmpIn, raw)
    await new Promise<void>((resolve, reject) => {
      execFile(
        '/usr/bin/sips',
        ['-s', 'format', 'png', tmpIn, '--out', tmpOut],
        { timeout: 3000 },
        (err) => (err ? reject(err) : resolve())
      )
    })
    const pngBuf = await fs.promises.readFile(tmpOut)
    return pngBuf.length > 0 ? pngBuf : null
  } catch {
    return null
  } finally {
    await fs.promises.unlink(tmpIn).catch(() => undefined)
    await fs.promises.unlink(tmpOut).catch(() => undefined)
  }
}

async function decodeBufferToNativeImage(raw: Buffer): Promise<Electron.NativeImage | null> {
  const direct = nativeImage.createFromBuffer(raw)
  if (!direct.isEmpty()) {
    return direct
  }
  const converted = await convertBufferToPngMac(raw)
  if (!converted) {
    return null
  }
  const decoded = nativeImage.createFromBuffer(converted)
  return decoded.isEmpty() ? null : decoded
}

/**
 * Robustly read an image from Electron 45's system clipboard across macOS/Windows/Linux:
 * 1) Standard `image/png`, `image/jpeg`, `image/*` MIME types;
 * 2) Local image `file://` URI in `text/uri-list` (WeChat / QQ / Snipaste / PixPin / Finder);
 * 3) Raw macOS pasteboard buffers (`NeXT TIFF v4.0 pasteboard type`, `public.tiff`, `public.heic`)
 *    decoded via `/usr/bin/sips` when `nativeImage.createFromBuffer` returns empty.
 */
export async function readSystemClipboardImage(
  skipFingerprint?: string,
  skipQuickSignature?: string,
  preloadedItems?: Electron.ClipboardItem[],
  allowLocalFileUri = true
): Promise<ClipboardImageReadResult> {
  const items = preloadedItems ?? (await clipboard.read())
  for (const item of items) {
    // 1. Try direct fast-path PNG/JPEG/image/* types first (before TIFF fallback)
    const orderedTypes = getOrderedImageTypes(item.types)
    const fastTypes = orderedTypes.filter((t) => scoreImageType(t) <= 4)
    const fallbackTypes = orderedTypes.filter((t) => scoreImageType(t) >= 5)

    for (const mimeType of fastTypes) {
      try {
        const blob = await item.getType(mimeType)
        if (!(blob instanceof Blob) || blob.size === 0 || blob.size > MAX_RAW_IMAGE_BYTES) {
          continue
        }
        const quickSignature = await computeFastBlobSignature(mimeType, blob)
        if (skipQuickSignature && quickSignature === skipQuickSignature) {
          return { status: 'unchanged', quickSignature }
        }
        const raw = Buffer.from(await blob.arrayBuffer())
        const rawFp = hashImageBuffer(raw)
        if (skipFingerprint && rawFp === skipFingerprint) {
          return { status: 'unchanged', quickSignature }
        }
        const img = await decodeBufferToNativeImage(raw)
        if (img) {
          return { status: 'image', raw, rawFp, img, quickSignature }
        }
      } catch {
        // try next candidate
      }
    }

    // 2. Check single local image file URI (WeChat / DingTalk / Snipaste / Finder) — 0 subprocesses for PNG/JPG
    if (allowLocalFileUri && item.types.includes('text/uri-list')) {
      try {
        const blob = await item.getType('text/uri-list')
        if (blob instanceof Blob && blob.size > 0 && blob.size < 16_384) {
          const uriText = await blob.text()
          const fileInfo = extractSingleImageFileInfo(uriText)
          if (fileInfo) {
            if (skipQuickSignature && fileInfo.quickSignature === skipQuickSignature) {
              return { status: 'unchanged', quickSignature: fileInfo.quickSignature }
            }
            const raw = await fs.promises.readFile(fileInfo.filePath)
            if (raw.length > 0 && raw.length <= MAX_RAW_IMAGE_BYTES) {
              const rawFp = hashImageBuffer(raw)
              if (skipFingerprint && rawFp === skipFingerprint) {
                return { status: 'unchanged', quickSignature: fileInfo.quickSignature }
              }
              const img = await decodeBufferToNativeImage(raw)
              if (img) {
                return {
                  status: 'image',
                  raw,
                  rawFp,
                  img,
                  quickSignature: fileInfo.quickSignature
                }
              }
            }
          }
        }
      } catch {
        // fall through to raw TIFF/HEIC buffers
      }
    }

    // 3. Fallback to macOS raw TIFF / HEIC / WebP pasteboard buffers (decoded via sips if needed)
    for (const mimeType of fallbackTypes) {
      try {
        const blob = await item.getType(mimeType)
        if (!(blob instanceof Blob) || blob.size === 0 || blob.size > MAX_RAW_IMAGE_BYTES) {
          continue
        }
        const quickSignature = await computeFastBlobSignature(mimeType, blob)
        if (skipQuickSignature && quickSignature === skipQuickSignature) {
          return { status: 'unchanged', quickSignature }
        }
        const raw = Buffer.from(await blob.arrayBuffer())
        const rawFp = hashImageBuffer(raw)
        if (skipFingerprint && rawFp === skipFingerprint) {
          return { status: 'unchanged', quickSignature }
        }
        const img = await decodeBufferToNativeImage(raw)
        if (img) {
          return { status: 'image', raw, rawFp, img, quickSignature }
        }
      } catch {
        // try next fallback format
      }
    }
  }
  return { status: 'none' }
}

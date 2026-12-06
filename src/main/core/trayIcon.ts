import zlib from 'zlib'
import { nativeImage, type NativeImage } from 'electron'

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0 // filter: None
    const rowStart = y * width * 4
    raw.set(rgba.subarray(rowStart, rowStart + width * 4), y * (width * 4 + 1) + 1)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const vx = bx - ax
  const vy = by - ay
  const wx = px - ax
  const wy = py - ay
  const c1 = vx * wx + vy * wy
  if (c1 <= 0) return Math.hypot(px - ax, py - ay)
  const c2 = vx * vx + vy * vy
  if (c2 <= c1) return Math.hypot(px - bx, py - by)
  const t = c1 / c2
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy))
}

function sdRoundedBox(px: number, py: number, cx: number, cy: number, hx: number, hy: number, r: number): number {
  const dx = Math.abs(px - cx) - hx + r
  const dy = Math.abs(py - cy) - hy + r
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r
}

function renderMarkVaultIconPng(size: number, isMac: boolean): Buffer {
  const rgba = new Uint8Array(size * size * 4)
  const s = size / 36

  // Crisp rounded badge frame + bold folded "M" glyph for instant menu-bar recognition
  const strokes: Array<[number, number, number, number]> = [
    [9.2 * s, 25.2 * s, 9.2 * s, 11.2 * s],
    [9.2 * s, 11.2 * s, 18.0 * s, 20.4 * s],
    [18.0 * s, 20.4 * s, 26.8 * s, 11.2 * s],
    [26.8 * s, 11.2 * s, 26.8 * s, 25.2 * s]
  ]
  const strokeRadius = 1.95 * s
  const borderHalf = 14.8 * s
  const borderCorner = 4.6 * s
  const borderStroke = 1.15 * s

  // On macOS template images use black + alpha; on Windows use crisp brand sapphire
  const r = isMac ? 0 : 26
  const g = isMac ? 0 : 140
  const b = isMac ? 0 : 255

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5
      const py = y + 0.5

      // Outer subtle rounded-square frame
      const boxSdf = sdRoundedBox(px, py, 18 * s, 18 * s, borderHalf, borderHalf, borderCorner)
      const frameDist = Math.abs(boxSdf) - borderStroke

      // Inner geometric folded "M"
      let minStroke = Infinity
      for (const [ax, ay, bx, by] of strokes) {
        const d = distToSegment(px, py, ax, ay, bx, by)
        if (d < minStroke) minStroke = d
      }
      const mDist = minStroke - strokeRadius

      const d = Math.min(frameDist, mDist)
      if (d < 0.75) {
        const alpha = Math.max(0, Math.min(1, 0.75 - d))
        const idx = (y * size + x) * 4
        rgba[idx] = r
        rgba[idx + 1] = g
        rgba[idx + 2] = b
        rgba[idx + 3] = Math.round(alpha * 255)
      }
    }
  }

  return encodeRgbaPng(size, size, rgba)
}

/**
 * Generates an anti-aliased multi-scale (@1x 18pt + @2x 36px) crisp MarkVault menu-bar/tray icon
 * in memory (zero external asset path fragility across macOS app.asar & Windows builds).
 * On macOS it is marked as a template image so it adapts automatically to Light/Dark Menu Bar.
 */
export function createMarkVaultTrayIcon(): NativeImage {
  const isMac = process.platform === 'darwin'
  const img = nativeImage.createEmpty()
  img.addRepresentation({
    scaleFactor: 1,
    width: 18,
    height: 18,
    buffer: renderMarkVaultIconPng(18, isMac)
  })
  img.addRepresentation({
    scaleFactor: 2,
    width: 36,
    height: 36,
    buffer: renderMarkVaultIconPng(36, isMac)
  })
  if (isMac) {
    img.setTemplateImage(true)
  }
  return img
}

export function parseImageDimensions(buf: Buffer, mime: string): { width: number; height: number } | null {
  try {
    // PNG: IHDR width/height at offsets 16..23
    if (
      buf.length >= 24 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    ) {
      const width = buf.readUInt32BE(16)
      const height = buf.readUInt32BE(20)
      if (width > 0 && height > 0) return { width, height }
    }

    // GIF: logical screen width/height at offsets 6..9
    if (buf.length >= 10 && buf.subarray(0, 4).toString('ascii') === 'GIF8') {
      const width = buf.readUInt16LE(6)
      const height = buf.readUInt16LE(8)
      if (width > 0 && height > 0) return { width, height }
    }

    // BMP: DIB header width/height at offsets 18..25
    if (buf.length >= 26 && buf[0] === 0x42 && buf[1] === 0x4d) {
      const width = Math.abs(buf.readInt32LE(18))
      const height = Math.abs(buf.readInt32LE(22))
      if (width > 0 && height > 0) return { width, height }
    }

    // JPEG: scan SOF0..SOF15 (excluding DHT 0xC4, JPG 0xC8, DAC 0xCC)
    if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let offset = 2
      while (offset + 9 < buf.length) {
        if (buf[offset] !== 0xff) {
          offset++
          continue
        }
        while (offset < buf.length && buf[offset] === 0xff) offset++
        if (offset >= buf.length) break
        const marker = buf[offset++]
        if (marker === 0xd9 || marker === 0xda) break
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
        if (offset + 2 > buf.length) break
        const segLen = buf.readUInt16BE(offset)
        if (segLen < 2 || offset + segLen > buf.length) break
        if (
          marker >= 0xc0 &&
          marker <= 0xcf &&
          marker !== 0xc4 &&
          marker !== 0xc8 &&
          marker !== 0xcc &&
          offset + 7 <= buf.length
        ) {
          const height = buf.readUInt16BE(offset + 3)
          const width = buf.readUInt16BE(offset + 5)
          if (width > 0 && height > 0) return { width, height }
        }
        offset += segLen
      }
    }

    // WebP: RIFF....WEBP (VP8, VP8L, VP8X)
    if (
      buf.length >= 30 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      const chunk = buf.subarray(12, 16).toString('ascii')
      if (chunk === 'VP8 ' && buf.length >= 30) {
        const width = buf.readUInt16LE(26) & 0x3fff
        const height = buf.readUInt16LE(28) & 0x3fff
        if (width > 0 && height > 0) return { width, height }
      } else if (chunk === 'VP8L' && buf.length >= 25) {
        const bits = buf.readUInt32LE(21)
        const width = (bits & 0x3fff) + 1
        const height = ((bits >> 14) & 0x3fff) + 1
        if (width > 0 && height > 0) return { width, height }
      } else if (chunk === 'VP8X' && buf.length >= 30) {
        const width = 1 + buf.readUIntLE(24, 3)
        const height = 1 + buf.readUIntLE(27, 3)
        if (width > 0 && height > 0) return { width, height }
      }
    }

    // SVG: viewBox or width/height attributes
    if (mime === 'image/svg+xml') {
      const head = buf.subarray(0, 2048).toString('utf8')
      const svgOpen = /<svg\b[^>]*>/i.exec(head)?.[0] || ''
      const vbMatch = /\bviewBox\s*=\s*["']\s*[-+]?[\d.]+\s+[-+]?[\d.]+\s+([\d.]+)\s+([\d.]+)\s*["']/i.exec(svgOpen)
      const wMatch = /\bwidth\s*=\s*["']\s*([\d.]+)/i.exec(svgOpen)
      const hMatch = /\bheight\s*=\s*["']\s*([\d.]+)/i.exec(svgOpen)
      const width = wMatch ? Number(wMatch[1]) : vbMatch ? Number(vbMatch[1]) : 0
      const height = hMatch ? Number(hMatch[1]) : vbMatch ? Number(vbMatch[2]) : 0
      if (width > 0 && height > 0) return { width: Math.round(width), height: Math.round(height) }
    }
  } catch {
    // ignore malformed headers
  }
  return null
}

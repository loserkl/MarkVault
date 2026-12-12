import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_DIR_SIGNATURE = 0x02014b50
const LOCAL_HEADER_SIGNATURE = 0x04034b50

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

export interface ZipInputEntry {
  name: string
  data: Buffer
}

/**
 * Creates a standard cross-platform ZIP buffer (Deflate level 9) using only Node built-in zlib.
 */
export function createZipBuffer(entries: readonly ZipInputEntry[]): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const normName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!normName || normName.includes('..') || normName.includes('\0')) {
      throw new Error(`Invalid ZIP entry name: ${entry.name}`)
    }
    const nameBuf = Buffer.from(normName, 'utf8')
    const raw = entry.data
    const checksum = crc32(raw)
    const deflated = zlib.deflateRawSync(raw, { level: 9 })
    const useDeflate = deflated.length < raw.length
    const payload = useDeflate ? deflated : raw
    const method = useDeflate ? 8 : 0

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(LOCAL_HEADER_SIGNATURE, 0)
    localHeader.writeUInt16LE(20, 4) // version needed
    localHeader.writeUInt16LE(0x0800, 6) // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(0, 10) // mod time
    localHeader.writeUInt16LE(0, 12) // mod date
    localHeader.writeUInt32LE(checksum, 14)
    localHeader.writeUInt32LE(payload.length, 18)
    localHeader.writeUInt32LE(raw.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28) // extra len

    localParts.push(localHeader, nameBuf, payload)

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(CENTRAL_DIR_SIGNATURE, 0)
    centralHeader.writeUInt16LE(20, 4) // version made by
    centralHeader.writeUInt16LE(20, 6) // version needed
    centralHeader.writeUInt16LE(0x0800, 8) // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(checksum, 16)
    centralHeader.writeUInt32LE(payload.length, 20)
    centralHeader.writeUInt32LE(raw.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30) // extra len
    centralHeader.writeUInt16LE(0, 32) // comment len
    centralHeader.writeUInt16LE(0, 34) // disk start
    centralHeader.writeUInt16LE(0, 36) // internal attrs
    centralHeader.writeUInt32LE(0, 38) // external attrs
    centralHeader.writeUInt32LE(offset, 42)

    centralParts.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + payload.length
  }

  const centralDirBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(EOCD_SIGNATURE, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDirBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDirBuf, eocd])
}

function assertSafeRelativeEntryPath(rawName: string): string {
  if (!rawName || rawName.includes('\0') || rawName.includes('\\')) {
    throw new Error(`Unsafe ZIP entry path: ${rawName}`)
  }
  if (rawName.startsWith('/') || /^[a-zA-Z]:/.test(rawName)) {
    throw new Error(`Absolute ZIP entry path rejected: ${rawName}`)
  }
  const normalized = path.posix.normalize(rawName)
  if (
    normalized === '.' ||
    normalized === '..' ||
    normalized.startsWith('../') ||
    normalized.includes('/../')
  ) {
    throw new Error(`Path traversal in ZIP entry rejected: ${rawName}`)
  }
  return normalized
}

/**
 * Safely extracts a ZIP buffer into `destDir` with strict Zip-Slip checks, CRC-32 verification,
 * and zip-bomb size/count caps. Uses zero third-party dependencies.
 */
export function extractZipBufferSafely(
  zipBuffer: Buffer,
  destDir: string,
  options?: { maxFiles?: number; maxTotalBytes?: number }
): string[] {
  const maxFiles = options?.maxFiles ?? 4096
  const maxTotalBytes = options?.maxTotalBytes ?? 128 * 1024 * 1024

  if (zipBuffer.length < 22) {
    throw new Error('更新包不是有效的 ZIP 文件（文件过小）')
  }

  // Locate End-Of-Central-Directory (EOCD) scanning backward from end (max 64KB comment)
  const minEocdOffset = Math.max(0, zipBuffer.length - 22 - 65535)
  let eocdOffset = -1
  for (let i = zipBuffer.length - 22; i >= minEocdOffset; i--) {
    if (zipBuffer.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) {
    throw new Error('更新包格式损坏（未找到 ZIP 目录尾）')
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10)
  const centralDirSize = zipBuffer.readUInt32LE(eocdOffset + 12)
  const centralDirOffset = zipBuffer.readUInt32LE(eocdOffset + 16)

  if (totalEntries > maxFiles) {
    throw new Error(`更新包文件数量超出安全上限 (${totalEntries})`)
  }
  if (centralDirOffset + centralDirSize > eocdOffset) {
    throw new Error('更新包目录索引越界')
  }

  const resolvedRoot = path.resolve(destDir)
  fs.mkdirSync(resolvedRoot, { recursive: true })

  const extractedFiles: string[] = []
  let totalWritten = 0
  let ptr = centralDirOffset

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > centralDirOffset + centralDirSize) {
      throw new Error('更新包中央目录记录损坏')
    }
    if (zipBuffer.readUInt32LE(ptr) !== CENTRAL_DIR_SIGNATURE) {
      throw new Error('更新包中央目录签名无效')
    }

    const method = zipBuffer.readUInt16LE(ptr + 10)
    const expectedCrc = zipBuffer.readUInt32LE(ptr + 16)
    const compressedSize = zipBuffer.readUInt32LE(ptr + 20)
    const uncompressedSize = zipBuffer.readUInt32LE(ptr + 24)
    const nameLen = zipBuffer.readUInt16LE(ptr + 28)
    const extraLen = zipBuffer.readUInt16LE(ptr + 30)
    const commentLen = zipBuffer.readUInt16LE(ptr + 32)
    const externalAttrs = zipBuffer.readUInt32LE(ptr + 38)
    const localHeaderOffset = zipBuffer.readUInt32LE(ptr + 42)

    const rawName = zipBuffer.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8')
    ptr += 46 + nameLen + extraLen + commentLen

    // Reject UNIX symlinks embedded inside ZIP
    const unixMode = (externalAttrs >>> 16) & 0xffff
    if ((unixMode & 0o170000) === 0o120000) {
      throw new Error(`更新包包含不允许的符号链接: ${rawName}`)
    }

    if (rawName.endsWith('/')) {
      continue
    }

    const safeRel = assertSafeRelativeEntryPath(rawName)
    const targetPath = path.resolve(resolvedRoot, safeRel)
    if (targetPath !== resolvedRoot && !targetPath.startsWith(`${resolvedRoot}${path.sep}`)) {
      throw new Error(`ZIP 解压目标越界: ${rawName}`)
    }

    if (localHeaderOffset + 30 > zipBuffer.length) {
      throw new Error(`更新包本地文件头越界: ${safeRel}`)
    }
    if (zipBuffer.readUInt32LE(localHeaderOffset) !== LOCAL_HEADER_SIGNATURE) {
      throw new Error(`更新包本地文件头签名无效: ${safeRel}`)
    }
    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26)
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + compressedSize
    if (dataEnd > zipBuffer.length) {
      throw new Error(`更新包数据段越界: ${safeRel}`)
    }

    const compressedData = zipBuffer.subarray(dataStart, dataEnd)
    let plainData: Buffer
    if (method === 0) {
      plainData = Buffer.from(compressedData)
    } else if (method === 8) {
      plainData = zlib.inflateRawSync(compressedData, { maxOutputLength: maxTotalBytes - totalWritten })
    } else {
      throw new Error(`更新包使用了不支持的压缩方式 (${method}): ${safeRel}`)
    }

    if (plainData.length !== uncompressedSize) {
      throw new Error(`更新包文件大小校验失败: ${safeRel}`)
    }
    if (crc32(plainData) !== expectedCrc) {
      throw new Error(`更新包 CRC-32 校验失败: ${safeRel}`)
    }

    totalWritten += plainData.length
    if (totalWritten > maxTotalBytes) {
      throw new Error('更新包解压体积超出安全上限')
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
    fs.writeFileSync(targetPath, plainData)
    extractedFiles.push(safeRel)
  }

  return extractedFiles
}

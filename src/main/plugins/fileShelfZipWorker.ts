import fs from 'node:fs'
import path from 'node:path'
import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import { sanitizeFileName } from '../core/pathUtils'
import { createZipBuffer } from '../core/zipArchive'
import { checkShelfZip } from '../../shared/fileShelf'

interface Entry {
  file: string
  name: string
  stat: fs.Stats
}

function readEntry({ file, stat }: Entry): Buffer {
  if (stat.isDirectory()) return Buffer.alloc(0)
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  try {
    const current = fs.fstatSync(fd)
    if (!current.isFile() || current.size !== stat.size || current.dev !== stat.dev || current.ino !== stat.ino) {
      throw new Error('文件已变化，请重新打包')
    }
    const data = Buffer.allocUnsafe(stat.size)
    for (let offset = 0; offset < data.length;) {
      const read = fs.readSync(fd, data, offset, data.length - offset, offset)
      if (!read) throw new Error('文件已变化，请重新打包')
      offset += read
    }
    if (fs.fstatSync(fd).size !== stat.size) throw new Error('文件已变化，请重新打包')
    return data
  } finally {
    fs.closeSync(fd)
  }
}

/** Preflight the entire tree before allocating or reading any file content. */
export function writeShelfZip(paths: string[], tmp: string, destination?: string): void {
  if (!paths.length) throw new Error('请选择有效文件')
  const output = destination ? fs.lstatSync(destination, { throwIfNoEntry: false }) : undefined
  if (output && !output.isFile()) throw new Error('另存位置必须是普通文件')
  const entries: Entry[] = []
  const names = new Set<string>()
  let bytes = 0
  function visit(file: string, parent = '') {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() && !stat.isDirectory()) throw new Error('无法打包符号链接或特殊文件')
    if (output && output.dev === stat.dev && output.ino === stat.ino) throw new Error('不能覆盖待打包的文件')
    if (stat.isFile()) bytes += stat.size
    checkShelfZip(entries.length + 1, bytes)
    const base = sanitizeFileName(path.basename(file)).replace(/\.{2,}/g, '_')
    const ext = stat.isFile() ? path.extname(base) : ''
    const stem = base.slice(0, base.length - ext.length)
    let name = parent + base
    for (let i = 2; names.has(name.normalize().toLowerCase()); i++) name = parent + stem + ' (' + i + ')' + ext
    names.add(name.normalize().toLowerCase())
    if (stat.isDirectory()) name += '/'
    entries.push({ file, name, stat })
    if (!stat.isDirectory()) return
    const dir = fs.opendirSync(file)
    try {
      for (let item = dir.readSync(); item; item = dir.readSync()) visit(path.join(file, item.name), name)
    } finally {
      dir.closeSync()
    }
  }
  for (const file of paths) visit(file)
  const result = createZipBuffer(entries.map(entry => ({ name: entry.name, data: readEntry(entry) })))
  fs.writeFileSync(tmp, result, { mode: 0o600, flag: 'wx' })
}

function writeTextCardZip(pages: Uint8Array[], tmp: string): void {
  const result = createZipBuffer(pages.map((page, index) => ({
    name: String(index + 1).padStart(3, '0') + '.png',
    data: Buffer.from(page.buffer, page.byteOffset, page.byteLength)
  })))
  fs.writeFileSync(tmp, result, { flag: 'wx', mode: 0o600 })
}

if (!isMainThread && (workerData?.kind === 'file-shelf-zip' || workerData?.kind === 'text-card-zip')) {
  try {
    if (workerData.kind === 'text-card-zip') writeTextCardZip(workerData.pages, workerData.tmp)
    else writeShelfZip(workerData.paths, workerData.tmp, workerData.destination)
    parentPort!.postMessage({ ok: true })
  } catch (error) {
    parentPort!.postMessage({ ok: false, error: error instanceof Error ? error.message : '压缩失败' })
  }
}

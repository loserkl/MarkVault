import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { boxKinds, inferBoxKind, type BoxChange, type BoxGroup, type BoxInput, type BoxItem, type BoxState } from '../../shared/universalBox'
import { parseImageDimensions } from '../core/imageDimensions'
import { PluginJsonStore } from './pluginJsonStore'

const MiB = 1024 * 1024
const MAX_IMAGE = 20 * MiB
export const MAX_BOX_BACKUP = 128 * MiB
const BLOB = /^[a-f0-9]{64}\.(png|jpg|webp)$/
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const localFile = (p: string) => p.length <= 4096 && path.isAbsolute(p) && !p.includes('\0') && !/^[\\/]{2}/.test(p)

interface BoxData { boxes: BoxGroup[]; items: BoxItem[] }
interface BoxIndex extends BoxData {
  version: 1
  // A single inverse operation survives close, memory trim and restart. Unchanged images
  // and text are never duplicated in this record.
  undo?: { boxes: BoxGroup[]; restore: { position: number; item: BoxItem }[]; inserted: string[] }
}
interface BoxBackup extends BoxData { version: 1; images: Record<string, string> }

function checkedText(value: unknown, limit: number): string {
  if (typeof value !== 'string' || value.length > limit) throw new Error('收纳内容格式无效或过长')
  return value
}

function name(value: unknown) {
  const normalized = checkedText(value, 120).trim()
  if (!normalized) throw new Error('盒子名称不能为空')
  return normalized
}

function tags(values: unknown) {
  if (!Array.isArray(values) || values.length > 50) throw new Error('请检查标签数量')
  return [...new Set(values.map(v => checkedText(v, 80).trim()).filter(Boolean))]
}

function requireBox(boxes: BoxGroup[], id: string | null) {
  if (id !== null && !boxes.some(box => box.id === id)) throw new Error('盒子已不存在')
}

function fileMetadata(file: string) {
  if (!localFile(file)) throw new Error('仅支持本地绝对路径')
  try {
    const stat = fs.statSync(file)
    return { exists: stat.isFile() || stat.isDirectory(), size: stat.isFile() ? stat.size : 0 }
  } catch {
    return { exists: false }
  }
}

function references(index: BoxIndex) {
  const keys = new Set<string>()
  for (const item of index.items) if (item.blob) keys.add(item.blob)
  for (const { item } of index.undo?.restore ?? []) if (item.blob) keys.add(item.blob)
  return keys
}

function undoChange(index: BoxIndex): BoxData {
  if (!index.undo) throw new Error('没有可撤销的操作')
  const removed = new Set([...index.undo.inserted, ...index.undo.restore.map(r => r.item.id)])
  const kept = index.items.filter(i => !removed.has(i.id))
  const restored: BoxItem[] = []
  let cursor = 0
  for (const { position, item } of index.undo.restore) {
    while (restored.length < position && cursor < kept.length) restored.push(kept[cursor++])
    restored.push(item)
  }
  return { boxes: index.undo.boxes, items: restored.concat(kept.slice(cursor)) }
}

function inverse(old: BoxData, next: BoxData): BoxIndex['undo'] {
  const oldIds = new Set(old.items.map(i => i.id))
  const current = new Map(next.items.map(i => [i.id, i]))
  return {
    boxes: old.boxes,
    inserted: next.items.filter(i => !oldIds.has(i.id)).map(i => i.id),
    restore: old.items.flatMap((item, position) => current.get(item.id) === item ? [] : [{ position, item }])
  }
}

export class UniversalBoxService {
  private readonly index: PluginJsonStore<BoxIndex>
  private readonly blobDir: string
  private readonly transfers: string

  constructor(root: string, private readonly thumbnail: (bytes: Buffer) => string) {
    this.index = new PluginJsonStore<BoxIndex>(root, 'universal-box/index', () => ({
      version: 1, boxes: [], items: []
    }), 48 * MiB)
    const dir = path.dirname(this.index.filePath)
    this.blobDir = path.join(dir, 'blobs')
    this.transfers = path.join(dir, 'transfers')
  }

  unload() { this.index.unload() }
  bytes() { return this.index.getApproxBytes() }

  private load() {
    const index = this.index.load()
    if (index?.version !== 1 || !Array.isArray(index.items) || !Array.isArray(index.boxes)) {
      throw new Error('无法读取收纳盒索引，原文件已保留')
    }
    return index
  }

  state(): BoxState {
    const index = this.load()
    return {
      boxes: index.boxes, canUndo: Boolean(index.undo),
      items: index.items.map(item => item.kind === 'file' ? { ...item, ...fileMetadata(item.value) } : item)
    }
  }

  private blobPath(key: string) {
    if (!BLOB.test(key)) throw new Error('原图索引无效')
    return path.join(this.blobDir, key)
  }

  private readBlob(key: string) {
    const file = this.blobPath(key)
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.size > MAX_IMAGE) throw new Error('原图文件无效')
    const data = fs.readFileSync(file)
    if (hash(data) !== key.slice(0, 64)) throw new Error('原图校验失败')
    return data
  }

  private dataUrl(key: string) {
    const format = path.extname(key).slice(1)
    return 'data:image/' + (format === 'jpg' ? 'jpeg' : format) + ';base64,' + this.readBlob(key).toString('base64')
  }

  private addImage(value: string, created: Set<string>) {
    const head = /^data:image\/(png|jpeg|webp);base64,/i.exec(value)
    if (!head || value.length > 28 * MiB) throw new Error('请使用不超过 20 MiB 的 PNG、JPEG 或 WebP 图片')
    const bytes = Buffer.from(value.slice(head[0].length), 'base64')
    const format = head[1].toLowerCase()
    const ext = format === 'jpeg' ? 'jpg' : format
    const magic = bytes.subarray(0, 4).toString('hex')
    const valid = ext === 'png' ? magic === '89504e47' : ext === 'jpg' ? magic.startsWith('ffd8ff') :
      magic === '52494646' && bytes.toString('ascii', 8, 12) === 'WEBP'
    const size = valid && parseImageDimensions(bytes, 'image/' + format)
    if (!size || bytes.length > MAX_IMAGE || Math.max(size.width, size.height) > 8192 || size.width * size.height > 16_000_000) {
      throw new Error('请检查图片格式、大小与尺寸（上限 20 MiB、1600 万像素、单边 8192）')
    }
    const thumbnail = this.thumbnail(bytes)
    const blob = hash(bytes) + '.' + ext
    const file = this.blobPath(blob)
    if (fs.existsSync(file)) {
      this.readBlob(blob)
    } else {
      fs.mkdirSync(this.blobDir, { recursive: true, mode: 0o700 })
      const tmp = file + '.tmp.' + randomUUID()
      try {
        fs.writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600 })
        fs.renameSync(tmp, file)
        created.add(blob)
      } finally { fs.rmSync(tmp, { force: true }) }
    }
    return { blob, size: bytes.length, thumbnail }
  }

  private prepare(input: BoxInput, boxes: BoxGroup[], created: Set<string>): BoxItem {
    const value = checkedText(input?.value, 28 * MiB)
    if (!value.trim()) throw new Error('收纳内容不能为空')
    const kind = input.kind ?? inferBoxKind(value)
    const boxId = input.boxId ?? null
    requireBox(boxes, boxId)
    if (!boxKinds.includes(kind) || (kind !== 'image' && value.length > 1_000_000)) throw new Error('收纳内容无效或过长')
    const item: BoxItem = {
      kind, boxId, id: randomUUID(), starred: false, createdAt: Date.now(), tags: tags(input.tags ?? []),
      title: checkedText(input.title ?? '', 500).trim(), value: kind === 'image' ? '' : value
    }
    switch (kind) {
      case 'file':
        Object.assign(item, fileMetadata(value))
        item.title ||= path.basename(value) || value
        break
      case 'image':
        Object.assign(item, this.addImage(value, created))
        item.title ||= '图片'
        break
      case 'url':
        if (inferBoxKind(value) !== 'url') throw new Error('请输入完整的 HTTP 或 HTTPS 地址')
        item.value = value.trim()
        item.domain = new URL(item.value).hostname
        item.title ||= item.domain
        break
      case 'color':
        if (inferBoxKind(value) !== 'color') throw new Error('请输入 HEX、RGB 或 HSL 色值')
        break
      case 'code':
        item.language = checkedText(input.language ?? '', 60).trim() || (/^(select|insert|delete|update|create)\b/i.test(value.trim()) ? 'SQL' : 'Text')
        break
    }
    item.title ||= value.trim().split('\n', 1)[0].slice(0, 80)
    return item
  }

  private mutate(index: BoxIndex, change: BoxChange, created: Set<string>): BoxData {
    const { boxes, items } = index
    switch (change.type) {
      case 'undo': return undoChange(index)
      case 'create-box':
      case 'rename-box': {
        const id = change.type === 'create-box' ? randomUUID() : change.id
        if (change.type === 'rename-box') requireBox(boxes, id)
        const label = name(change.name)
        if (boxes.some(b => b.id !== id && b.name === label)) throw new Error('盒子名称已存在')
        const box = { id, name: label }
        return { items, boxes: change.type === 'create-box' ? [...boxes, box] : boxes.map(b => b.id === id ? box : b) }
      }
      case 'delete-box':
        requireBox(boxes, change.id)
        return {
          boxes: boxes.filter(b => b.id !== change.id),
          items: items.map(i => i.boxId === change.id ? { ...i, boxId: null } : i)
        }
      case 'add': {
        if (!Array.isArray(change.items) || !change.items.length || change.items.length > 256) throw new Error('每批可收纳 1–256 项')
        const batch = change.items.map(item => this.prepare(item, boxes, created))
        return { boxes, items: batch.concat(items) }
      }
      case 'move':
      case 'delete': {
        if (!Array.isArray(change.ids) || !change.ids.length) throw new Error('请先选择收纳项')
        const ids = new Set(change.ids)
        if (items.filter(i => ids.has(i.id)).length !== ids.size) throw new Error('部分条目已不存在，请刷新')
        if (change.type === 'delete') return { boxes, items: items.filter(i => !ids.has(i.id)) }
        requireBox(boxes, change.boxId)
        return { boxes, items: items.map(i => ids.has(i.id) ? { ...i, boxId: change.boxId } : i) }
      }
      case 'star':
      case 'edit': {
        const item = this.item(change.id)
        let updated = { ...item }
        if (change.type === 'star') updated.starred = !item.starred
        else {
          updated.title = checkedText(change.title, 500).trim() || item.title
          updated.tags = tags(change.tags)
          if (item.kind !== 'image' && item.kind !== 'file') {
            const prepared = this.prepare({ ...updated, value: change.value ?? item.value, language: change.language ?? item.language }, boxes, created)
            updated = { ...prepared, id: item.id, createdAt: item.createdAt, starred: item.starred }
          }
        }
        return { boxes, items: items.map(i => i.id === item.id ? updated : i) }
      }
      default: throw new Error('不支持的收纳盒操作')
    }
  }

  private commit(change: (index: BoxIndex, created: Set<string>) => BoxData, undo = false) {
    const old = this.load()
    const before = references(old)
    const created = new Set<string>()
    let next: BoxIndex
    try {
      const data = change(old, created)
      if (data.items.length > 20_000 || data.boxes.length > 2000) throw new Error('单个收纳盒索引超过容量限制')
      next = { version: 1, ...data, undo: undo ? undefined : inverse(old, data) }
      this.index.save(next)
    } catch (err) {
      for (const key of created) if (!before.has(key)) this.removeBlob(key)
      throw err
    }
    // Only remove blobs previously owned by this index. A corrupt index backup may
    // still need other files in the directory, so never sweep the whole directory.
    const after = references(next)
    for (const key of before) if (!after.has(key)) this.removeBlob(key)
    return this.state()
  }

  private removeBlob(key: string) {
    try { fs.unlinkSync(this.blobPath(key)) } catch { /* Never roll back a committed index. */ }
  }

  apply(change: BoxChange) {
    return this.commit((index, created) => this.mutate(index, change, created), change.type === 'undo')
  }

  private item(id: string) {
    const item = this.load().items.find(i => i.id === id)
    if (!item) throw new Error('收纳项已不存在')
    return item
  }

  image(id: string) {
    const item = this.item(id)
    if (item.kind !== 'image' || !item.blob) throw new Error('请选择图片')
    return this.dataUrl(item.blob)
  }

  file(id: string) {
    const item = this.item(id)
    if (item.kind === 'file') {
      if (!fileMetadata(item.value).exists) throw new Error('文件已移动或无法访问')
      return { path: item.value, item }
    }
    if (item.kind !== 'image' || !item.blob) throw new Error('请选择图片或文件')
    // A native drag may MOVE its source. Never hand an external app the only original.
    this.cleanupTransfers()
    const source = this.blobPath(item.blob)
    if (!fs.lstatSync(source).isFile()) throw new Error('原图文件无效')
    fs.mkdirSync(this.transfers, { recursive: true, mode: 0o700 })
    const staged = path.join(this.transfers, randomUUID() + path.extname(source))
    fs.copyFileSync(source, staged, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
    return { path: staged, item }
  }

  cleanupTransfers(all = false) {
    UniversalBoxService.purgeTransfers(this.transfers, all)
  }

  static clearTemporaryFiles(root: string) {
    UniversalBoxService.purgeTransfers(path.join(root, 'plugin-data', 'universal-box', 'transfers'), true)
  }

  private static purgeTransfers(dir: string, all: boolean) {
    try {
      if (!fs.lstatSync(dir).isDirectory()) return
      const cutoff = Date.now() - 86400000
      for (const f of fs.readdirSync(dir)) {
        if (!/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(f)) continue
        const file = path.join(dir, f)
        if (all || fs.lstatSync(file).mtimeMs < cutoff) fs.unlinkSync(file)
      }
    } catch { /* No transfer files or already removed. */ }
  }

  exportJson() {
    const { items, boxes } = this.load()
    const backup: BoxBackup = { version: 1, boxes, items, images: {} }
    let bytes = Buffer.byteLength(JSON.stringify(backup))
    for (const item of items) {
      if (!item.blob || Object.hasOwn(backup.images, item.blob)) continue
      const image = this.dataUrl(item.blob)
      bytes += Buffer.byteLength(image) + item.blob.length + 8
      if (bytes > MAX_BOX_BACKUP) throw new Error('收纳盒备份超过 128 MiB')
      backup.images[item.blob] = image
    }
    return JSON.stringify(backup)
  }

  importJson(raw: string) {
    if (Buffer.byteLength(raw) > MAX_BOX_BACKUP) throw new Error('备份文件超过 128 MiB')
    const backup = JSON.parse(raw) as BoxBackup
    if (backup?.version !== 1 || !Array.isArray(backup.items) || !Array.isArray(backup.boxes) ||
        backup.items.length > 20_000 || backup.boxes.length > 2000) throw new Error('不支持的收纳盒备份')
    return this.commit((old, created) => {
      const boxes = [...old.boxes]
      const remap = new Map<string, string>()
      for (const incoming of backup.boxes) {
        const key = checkedText(incoming.id, 100)
        const label = name(incoming.name)
        if (!key || remap.has(key)) throw new Error('备份盒子编号重复或无效')
        const existing = boxes.find(b => b.name === label || b.id === key)
        if (!existing) boxes.push({ id: key, name: label })
        remap.set(key, existing?.id ?? key)
      }
      const ids = new Set(old.items.map(i => i.id))
      const batch: BoxItem[] = []
      let estimatedBytes = this.bytes()
      const images = new Map<string, Pick<BoxItem, 'blob' | 'thumbnail' | 'size'>>()
      for (const input of backup.items) {
        const id = checkedText(input.id, 100)
        if (!id || !boxKinds.includes(input.kind)) throw new Error('备份条目类型或编号无效')
        if (ids.has(id)) continue
        ids.add(id)
        const boxId = input.boxId && remap.get(input.boxId)
        if (input.boxId != null && !boxId) throw new Error('备份中存在未知盒子')
        let item: BoxItem
        if (input.kind === 'image') {
          const key = input.blob
          if (!key || !BLOB.test(key)) throw new Error('原图索引无效')
          if (!images.has(key)) {
            const image = this.addImage(checkedText(backup.images?.[key], 28 * MiB), created)
            if (image.blob !== key) throw new Error('备份原图校验失败')
            images.set(key, image)
          }
          item = { id, kind: 'image', value: '', title: checkedText(input.title, 500), tags: tags(input.tags),
            createdAt: Date.now(), starred: false, boxId: boxId ?? null, ...images.get(key) }
        } else {
          item = this.prepare({ ...input, boxId: boxId ?? null }, boxes, created)
        }
        item.id = id
        item.starred = input.starred === true
        item.createdAt = Number.isSafeInteger(input.createdAt) ? input.createdAt : Date.now()
        estimatedBytes += Buffer.byteLength(JSON.stringify(item))
        if (estimatedBytes > 48 * MiB) throw new Error('合并后的收纳盒索引超过 48 MiB')
        batch.push(item)
      }
      return { boxes, items: batch.concat(old.items) }
    })
  }
}

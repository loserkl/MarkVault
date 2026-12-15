import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { NativeImage } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FileShelfService } from '../src/main/plugins/fileShelfService'
import { writeShelfZip } from '../src/main/plugins/fileShelfZipWorker'
import { extractZipBufferSafely } from '../src/main/core/zipArchive'
import {
  checkShelfZip, groupShelfItems, shelfSummary, uniqueShelfPaths, SHELF_ZIP_BYTES, SHELF_STAGE_TTL
} from '../src/shared/fileShelf'

let root: string
let service: FileShelfService
const changed = vi.fn()
const image = { isEmpty: () => false, toDataURL: () => 'data:image/png;base64,AA==' } as NativeImage
const getIcon = vi.fn(async () => image)
const options = { getIcon, fallback: () => image, changed }
function makeFile(relative: string, text = 'hello') {
  const file = path.join(root, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
  return file
}

beforeEach(() => {
  vi.clearAllMocks()
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-shelf-'))
  service = new FileShelfService(root, options)
})
afterEach(() => {
  vi.restoreAllMocks()
  service.unload()
  vi.useRealTimers()
  fs.rmSync(root, { force: true, recursive: true })
})

describe('file shelf', () => {
  it('stores paths and metadata only, deduplicates and groups drops, checks missing files before drag', () => {
    const file = makeFile('a.txt')
    const folder = path.dirname(makeFile('d/f.txt'))
    const another = makeFile('b.txt')
    const read = vi.spyOn(fs, 'readFileSync')
    const [first, second] = service.addPaths([file, folder, file]).items
    const { items } = service.addPaths([another])
    expect(read).not.toHaveBeenCalled()
    expect(groupShelfItems(items).size).toBe(2)
    expect(shelfSummary(items)).toEqual({ files: 2, folders: 1, bytes: 10, missing: 0 })
    expect(uniqueShelfPaths(['C:/a', 'c:\\A'], true)).toEqual(['C:/a'])
    expect(() => service.addPaths(['relative'])).toThrow()
    expect(() => service.addPaths(['//host/file'])).toThrow()
    fs.unlinkSync(file)
    expect(service.paths([first.id, second.id, another])).toEqual([folder])
    expect(changed).toHaveBeenCalled()
    expect(shelfSummary(service.state().items).missing).toBe(1)
    expect(service.addPaths([folder]).items).toHaveLength(3)
    service.unload()
    expect(service.bytes()).toBe(0)
    expect(service.state().items).toHaveLength(3)
    expect(service.paths([first.id])).toEqual([])
  })

  it('only removes valid drag references and allows undo on cancellation', () => {
    const files = [makeFile('valid'), makeFile('deleted')]
    const ids = service.addPaths(files).items.map(item => item.id)
    fs.unlinkSync(files[1])
    const next = service.removeDragged(service.paths(ids))
    expect(next.items.map(i => i.path)).toEqual([files[1]])
    expect(next.items[0].exists).toBe(false)
    expect(service.undo().items).toHaveLength(2)
    expect(fs.readFileSync(files[0], 'utf8')).toBe('hello')
  })

  it('keeps at most 64 icons, drops memory on trim and ignores late results after unload', async () => {
    expect(service.bytes()).toBe(0)
    const files = Array.from({ length: 67 }, (_, n) => makeFile(n + '.txt'))
    service.addPaths(files)
    await vi.waitFor(() => expect(changed).toHaveBeenCalled())
    expect(service.state().items.filter(item => item.icon)).toHaveLength(64)
    expect(fs.readFileSync(path.join(root, 'plugin-data/file-shelf.json'), 'utf8')).not.toContain('base64')
    expect(service.trim()).toBeGreaterThan(0)
    expect(service.bytes()).toBe(0)
    changed.mockClear()
    service.state()
    service.unload()
    await new Promise(resolve => setImmediate(resolve))
    expect(changed).not.toHaveBeenCalled()
    expect(service.bytes()).toBe(0)
  })

  it('retains temporary items for 5 seconds after clear and restores them without losing later drops', () => {
    vi.useFakeTimers()
    const [staged] = service.stage('你好', 'text').items
    expect(staged.temporary).toBe(true)
    expect(service.clear().undoUntil).toBe(Date.now() + 5000)
    vi.advanceTimersByTime(4999)
    const file = makeFile('keep.txt')
    service.addPaths([file])
    expect(service.undo().items.map(item => item.path)).toEqual([file, staged.path])
    expect(fs.readFileSync(staged.path, 'utf8')).toBe('你好')
    service.clear()
    vi.advanceTimersByTime(5000)
    expect(service.undo().items).toEqual([])
    expect(fs.existsSync(staged.path)).toBe(false)
    expect(fs.readFileSync(file, 'utf8')).toBe('hello')
    service.unload()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('expires staged files after 24 h, clears temporary files at close and never unlinks user files', () => {
    vi.useFakeTimers()
    const keep = makeFile('keep.md')
    service.addPaths([keep])
    const [first] = service.stage('临时', 'text').items
    vi.advanceTimersByTime(SHELF_STAGE_TTL)
    expect(fs.existsSync(first.path)).toBe(false)
    expect(service.state().items.map(item => item.path)).toEqual([keep])
    const [second] = service.stage('拖出', 'text').items
    service.remove([second.id])
    expect(fs.existsSync(second.path)).toBe(true)
    const [third] = service.stage('关闭', 'text').items
    const external = makeFile('plugin-data/file-shelf-staging/user.txt')
    service.close()
    expect(service.bytes()).toBe(0)
    expect(fs.existsSync(second.path)).toBe(false)
    expect(fs.existsSync(third.path)).toBe(false)
    expect(fs.existsSync(external)).toBe(true)
    expect(service.state().items.map(item => item.path)).toEqual([keep])
    expect(fs.existsSync(keep)).toBe(true)
  })

  it('passes only explicit user selections into note attachments and rejects invalid image data', () => {
    const md = makeFile('a.md', '# 文档')
    service.addPaths([md])
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a3sAAAAASUVORK5CYII='
    const { items } = service.stage('data:image/png;base64,' + png, 'image')
    const payload = service.attachments(items.map(item => item.id))
    expect(payload.attachments).toHaveLength(1)
    expect(payload.attachments[0]).toMatchObject({ dataBase64: png, mimeType: 'image/png' })
    expect(payload.markdownTemplate).toContain(payload.attachments[0].placeholder)
    expect(payload.markdownTemplate).toContain('# 文档')
    expect(() => service.stage('data:image/png;base64,AA==', 'image')).toThrow()
    expect(() => service.attachments([md])).toThrow()
  })

  it('rejects excess size and count before reading even the first file', async () => {
    const file = makeFile('folder/huge.bin')
    fs.truncateSync(file, SHELF_ZIP_BYTES + 1)
    const [entry] = service.addPaths([file]).items
    await expect(service.zip([entry.id])).rejects.toThrow('200 MiB')
    const read = vi.spyOn(fs, 'readSync')
    expect(() => writeShelfZip([makeFile('a.txt'), path.dirname(file)], path.join(root, 'tmp'))).toThrow('200 MiB')
    expect(read).not.toHaveBeenCalled()
    expect(() => checkShelfZip(1025, 0)).toThrow('1024')
  })

  it('archives duplicate names and folders without overwriting input files', () => {
    const files = [makeFile('a/info.txt', '甲'), makeFile('b/info.txt', '乙'), path.dirname(makeFile('c/1.md', '丙'))]
    const archive = path.join(root, 'out.zip')
    expect(() => writeShelfZip(files, archive, files[0])).toThrow('覆盖')
    writeShelfZip(files, archive)
    const output = path.join(root, 'extracted')
    expect(extractZipBufferSafely(fs.readFileSync(archive), output)).toEqual(['info.txt', 'info (2).txt', 'c/1.md'])
    expect(fs.readFileSync(path.join(output, 'info (2).txt'), 'utf8')).toBe('乙')
    expect(fs.readFileSync(path.join(output, 'c/1.md'), 'utf8')).toBe('丙')
  })

  it.skipIf(process.platform === 'win32')('does not traverse symlinks in an archive or a staging directory', () => {
    const external = makeFile('outside.txt')
    const [item] = service.stage('暂存', 'text').items
    fs.unlinkSync(item.path)
    fs.symlinkSync(external, item.path)
    expect(() => writeShelfZip([path.dirname(item.path)], path.join(root, 'file.zip'))).toThrow('符号链接')
    FileShelfService.cleanStaging(root)
    expect(fs.lstatSync(item.path).isSymbolicLink()).toBe(true)
    expect(fs.readFileSync(external, 'utf8')).toBe('hello')
  })

  it('terminates in-flight ZIP jobs on disable without writing the destination or retaining temp files', async () => {
    const workerPath = makeFile('test-worker.cjs', 'setInterval(() => {}, 1000)')
    service = new FileShelfService(root, { ...options, workerPath })
    const [file] = service.addPaths([makeFile('input.txt')]).items
    const destination = path.join(root, 'target.zip')
    const job = service.zip([file.id], destination)
    service.unload()
    await expect(job).rejects.toThrow('中止')
    expect(service.bytes()).toBe(0)
    expect(fs.existsSync(destination)).toBe(false)
    expect(fs.readdirSync(root).filter(file => file.endsWith('.tmp'))).toEqual([])
  })
})

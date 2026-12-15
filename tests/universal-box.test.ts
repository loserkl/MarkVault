import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inferBoxKind } from '../src/shared/universalBox'
import { UniversalBoxService } from '../src/main/plugins/universalBoxService'
import { PluginJsonStore } from '../src/main/plugins/pluginJsonStore'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a3sAAAAASUVORK5CYII='
const thumbnail = vi.fn(() => 'data:image/jpeg;base64,AA==')
let root: string
let dir: string
let service: UniversalBoxService
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-box-test-'))
  dir = path.join(root, 'plugin-data', 'universal-box')
  service = new UniversalBoxService(root, thumbnail)
})
afterEach(() => {
  vi.restoreAllMocks()
  service.unload()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('universal box', () => {
  it.each([
    ['午后见', 'text'], ['https://example.org/a', 'url'], [png, 'image'],
    ['/home/user/1.txt', 'file'], ['C:\\temp\\例子.txt', 'file'],
    ['SELECT * FROM my_table', 'code'], ['npm run build', 'code'],
    ['#2c53b5', 'color'], ['rgb(110, 22, 0)', 'color'], ['hsl(120, 34%, 11%)', 'color']
  ])('classifies %s offline', (input, kind) => expect(inferBoxKind(input)).toBe(kind))

  it('creates, renames and removes boxes without losing items, preserving multi-move undo order', () => {
    const box = service.apply({ type: 'create-box', name: '工作' }).boxes[0]
    expect(service.apply({ type: 'rename-box', id: box.id, name: '工作日' }).boxes[0].name).toBe('工作日')
    const { items } = service.apply({ type: 'add', items: ['a', 'b', 'c'].map(value => ({ value })) })
    const ids = [items[0].id, items[2].id]
    const moved = service.apply({ type: 'move', ids, boxId: box.id })
    expect(moved.items.map(i => i.boxId)).toEqual([box.id, null, box.id])
    expect(service.apply({ type: 'undo' }).items).toEqual(items)
    service.apply({ type: 'move', ids, boxId: box.id })
    expect(service.apply({ type: 'delete-box', id: box.id }).items).toEqual(items)
    expect(service.apply({ type: 'undo' }).items).toEqual(moved.items)
    expect(service.apply({ type: 'delete', ids }).items).toEqual([items[1]])
    expect(service.apply({ type: 'undo' }).items).toEqual(moved.items)
  })

  it('stores image originals outside the index, protects duplicates and prunes only after a successful commit', () => {
    const { items } = service.apply({ type: 'add', items: [{ value: png }, { value: png }] })
    const index = path.join(dir, 'index.json')
    const blobs = path.join(dir, 'blobs')
    const original = path.join(blobs, items[0].blob!)
    expect(fs.readFileSync(index, 'utf8')).not.toContain(png)
    expect(fs.readdirSync(blobs)).toEqual([items[0].blob])
    service.apply({ type: 'delete', ids: [items[0].id] })
    service.apply({ type: 'star', id: items[1].id })
    expect(service.image(items[1].id)).toBe(png)
    service.apply({ type: 'delete', ids: [items[1].id] })
    service.unload()
    expect(service.apply({ type: 'undo' }).items).toHaveLength(1)
    service.apply({ type: 'delete', ids: [items[1].id] })
    vi.spyOn(PluginJsonStore.prototype, 'save').mockImplementationOnce(() => { throw new Error('模拟写入失败') })
    expect(() => service.apply({ type: 'create-box', name: '收纳' })).toThrow('模拟写入失败')
    expect(fs.existsSync(original)).toBe(true)
    const unlink = vi.spyOn(fs, 'unlinkSync')
    const save = vi.spyOn(PluginJsonStore.prototype, 'save')
    service.apply({ type: 'create-box', name: '收纳' })
    expect(unlink).toHaveBeenCalledWith(original)
    expect(save.mock.invocationCallOrder.at(-1)!).toBeLessThan(unlink.mock.invocationCallOrder[0])
    expect(fs.existsSync(original)).toBe(false)
  })

  it('keeps file references only and checks whether paths are still valid', () => {
    const file = path.join(root, 'sample.txt')
    fs.writeFileSync(file, 'private file contents')
    const { items: [item] } = service.apply({ type: 'add', items: [{ value: file }] })
    expect(item).toMatchObject({ title: 'sample.txt', value: file, kind: 'file', exists: true, size: 21 })
    expect(service.exportJson()).not.toContain('private file contents')
    expect(service.file(item.id).path).toBe(file)
    fs.unlinkSync(file)
    expect(service.state().items[0].exists).toBe(false)
    expect(() => service.file(item.id)).toThrow('文件已移动')
    expect(() => service.apply({ type: 'add', items: [{ kind: 'file', value: '../relative' }] })).toThrow()
  })

  it('uses a disposable drag copy so a move does not destroy the stored original', () => {
    const { items: [item] } = service.apply({ type: 'add', items: [{ value: png }] })
    const staged = service.file(item.id).path
    expect(path.dirname(staged)).toBe(path.join(dir, 'transfers'))
    fs.renameSync(staged, path.join(root, 'recipient.png'))
    expect(service.image(item.id)).toBe(png)
    const copy = service.file(item.id).path
    service.cleanupTransfers(true)
    expect(fs.existsSync(copy)).toBe(false)
    expect(service.image(item.id)).toBe(png)
  })

  it('round trips a portable JSON backup without overwriting local items; unload releases the index', () => {
    expect(service.bytes()).toBe(0)
    expect(fs.existsSync(dir)).toBe(false)
    const boxId = service.apply({ type: 'create-box', name: '项目' }).boxes[0].id
    const added = service.apply({ type: 'add', items: [
      { value: png, boxId }, { value: 'https://example.org/project', boxId }, { value: '#102030' }
    ] })
    expect(added.items[1].domain).toBe('example.org')
    const edited = service.apply({ type: 'edit', id: added.items[1].id, title: '项目', tags: ['链接'] })
    const backup = service.exportJson()
    expect(service.bytes()).toBeGreaterThan(0)
    service.unload()
    expect(service.bytes()).toBe(0)
    expect(service.state()).toEqual(edited)
    const imported = new UniversalBoxService(path.join(root, 'another'), thumbnail)
    imported.apply({ type: 'add', items: [{ value: '原有素材' }] })
    const result = imported.importJson(backup)
    expect(result.items.slice(0, 3)).toEqual(edited.items)
    expect(result.items[3].value).toBe('原有素材')
    expect(imported.image(edited.items[0].id)).toBe(png)
    expect(imported.importJson(backup).items).toHaveLength(4)
  })

  it('rejects invalid images and malicious blob references without touching unrelated files', () => {
    const before = service.apply({ type: 'add', items: [{ value: 'safe' }] })
    const key = '../outside.png'
    const raw = JSON.stringify({ version: 1, boxes: [], items: [{ id: 'bad', kind: 'image', blob: key }], images: { [key]: png } })
    expect(() => service.importJson(raw)).toThrow('原图索引无效')
    expect(() => service.apply({ type: 'add', items: [{ value: png }, { kind: 'image', value: 'data:image/png;base64,BQ==' }] })).toThrow()
    expect(fs.readdirSync(path.join(dir, 'blobs'))).toEqual([])
    expect(service.state()).toEqual(before)
    expect(() => service.apply({ type: 'add', items: [{ kind: 'url', value: 'javascript:alert(1)' }] })).toThrow()
  })
})

import { it, expect, vi } from 'vitest'
import fs, { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { arrangeSticky, toggleTask } from '../src/shared/stickyNotes'
import { StickyNotesService } from '../src/main/plugins/stickyNotesService'
it('preserves other lines and markdown when toggling', () => {
  const text = '原文\n- [ ] 任务\n'
  expect(toggleTask(toggleTask(text, 1), 1)).toBe(text)
  expect(toggleTask(text, 0)).toBe('- [x] ' + text)
})
const area = { x: -1280, y: 28, width: 1280, height: 760 }
it('arranges 8 notes safely on a secondary display', () => {
  const grid = arrangeSticky(area, 8)
  expect(grid).toHaveLength(8)
  for (const b of grid) {
    expect(b.x + b.width).toBeLessThanOrEqual(0)
    expect(b.y + b.height).toBeLessThanOrEqual(788)
    expect(b.y).toBeGreaterThanOrEqual(28)
  }
})
function options(destroy = vi.fn()) {
  return {
    create: () =>
      ({
        on: vi.fn(),
        once: vi.fn(),
        destroy,
        isDestroyed: () => false,
        setBounds: vi.fn(),
        setMinimumSize: vi.fn(),
        setResizable: vi.fn(),
        setAlwaysOnTop: vi.fn(),
        setOpacity: vi.fn()
      }) as unknown as Electron.BrowserWindow,
    changed: vi.fn(),
    area: () => area,
    failure: vi.fn()
  }
}
it('limits open windows, flushes dirty text on disable and frees every window', () => {
  const d = mkdtempSync(join(tmpdir(), 'sticky-'))
  const destroy = vi.fn()
  const opts = options(destroy)
  try {
    const s = new StickyNotesService(d, opts)
    for (let i = 0; i < 8; i++) s.act({ type: 'new' })
    expect(() => s.act({ type: 'new' })).toThrow('8')
    s.act({ type: 'update', id: s.state().notes[0].id, patch: { text: '最后几个字' } })
    s.disable()
    expect(s.bytes()).toBe(0)
    expect(destroy).toHaveBeenCalledTimes(8)
    expect(new StickyNotesService(d, opts).state().notes[0].text).toBe('最后几个字')
  } finally {
    rmSync(d, { recursive: true, force: true })
  }
})

it('recovers the last edit after a failed primary write without erasing the existing archive', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sticky-save-'))
  const file = join(dir, 'plugin-data', 'sticky-notes.json')
  const backup = join(dir, 'plugin-data', 'sticky-notes-recovery.json')
  const opts = options()
  try {
    const service = new StickyNotesService(dir, opts)
    service.act({ type: 'new', text: '旧便签' })
    service.act({ type: 'new', text: '最后' })
    const id = service.state().notes[0].id
    service.act({ type: 'update', id, patch: { text: '最后一笔' } })
    const previous = fs.readFileSync(file, 'utf8')
    const rename = fs.renameSync
    const fail = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === file) throw new Error('模拟主文件替换失败')
      rename(from, to)
    })
    service.disable()
    expect(opts.failure).toHaveBeenCalled()
    expect(service.count).toBe(0)
    expect(service.bytes()).toBe(0)
    expect(fs.readFileSync(file, 'utf8')).toBe(previous)
    const snapshot = fs.readFileSync(backup, 'utf8')
    fail.mockRestore()
    const restored = new StickyNotesService(dir, opts)
    expect(restored.state().notes.map(n => n.text)).toEqual(['最后一笔', '旧便签'])
    expect(fs.existsSync(backup)).toBe(false)
    restored.act({ type: 'update', id, patch: { text: '新的内容' } })
    restored.disable()
    fs.writeFileSync(backup, snapshot)
    const latest = new StickyNotesService(dir, opts)
    expect(latest.state().notes.map(n => n.text)).toEqual(['新的内容', '旧便签'])
    latest.disable()
  } finally {
    vi.restoreAllMocks()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('rejects an oversized combined UTF-8 archive before changing the note or opening another window', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sticky-size-'))
  try {
    const service = new StickyNotesService(dir, options())
    service.act({ type: 'new', text: '已保存' })
    const id = service.state().notes[0].id
    const text = '\u0001'.repeat(250000)
    for (let i = 0; i < 5; i++) service.act({ type: 'new', text })
    expect(() => service.act({ type: 'update', id, patch: { text } })).toThrow('总容量')
    expect(() => service.act({ type: 'new', text })).toThrow('总容量')
    expect(service.count).toBe(6)
    expect(service.state(id).notes[0].text).toBe('已保存')
    service.disable()
    const restored = new StickyNotesService(dir, options())
    expect(restored.state().notes).toHaveLength(6)
    expect(restored.state(id).notes[0].text).toBe('已保存')
    restored.disable()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

import { afterEach, describe, it, expect } from 'vitest'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import {
  layoutRect,
  layouts,
  mapDisplay,
  WindowUndo,
  recommendedBindings,
  type Rect
} from '../src/shared/windowManagerLayout'
import { WindowManagerService } from '../src/main/plugins/windowManagerService'
import { GlobalShortcutManager } from '../src/main/core/globalShortcutManager'

const area = { x: -1200, y: 80, width: 1200, height: 800 }
const other = { x: 0, y: 0, width: 600, height: 400 }
const cases: Record<keyof typeof layouts, number[]> = {
  'left-half': [0, 0, 600, 800],
  'right-half': [600, 0, 600, 800],
  'top-half': [0, 0, 1200, 400],
  'bottom-half': [0, 400, 1200, 400],
  'top-left': [0, 0, 600, 400],
  'top-right': [600, 0, 600, 400],
  'bottom-left': [0, 400, 600, 400],
  'bottom-right': [600, 400, 600, 400],
  'left-third': [0, 0, 400, 800],
  'center-third': [400, 0, 400, 800],
  'right-third': [800, 0, 400, 800],
  'left-two-thirds': [0, 0, 800, 800],
  'right-two-thirds': [400, 0, 800, 800],
  maximize: [0, 0, 1200, 800],
  center: [168, 72, 864, 656]
}
let root = ''
afterEach(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true })
  root = ''
})
describe('分屏与工作区', () => {
  for (const [name, [x, y, width, height]] of Object.entries(cases)) {
    it('在非零原点排布 ' + name, () => {
      expect(layoutRect(area, layouts[name as keyof typeof layouts])).toEqual({
        x: x - 1200,
        y: y + 80,
        width,
        height
      })
    })
  }
  it.each([0, 6, 10, 14])('间隙 %i 保持四周和中线一致', (gap) => {
    const a = layoutRect(area, layouts['left-half'], gap)
    const b = layoutRect(area, layouts['right-half'], gap)
    expect(b.x - a.x - a.width).toBe(gap)
    expect(a.x - area.x).toBe(gap)
    expect(b.x + b.width).toBe(area.x + area.width - gap)
    expect(b.height).toBe(800 - 2 * gap)
  })
  it('跨屏按比例，超界与小尺寸安全回收', () => {
    expect(mapDisplay({ x: -900, y: 280, width: 600, height: 400 }, area, other)).toEqual({
      x: 150,
      y: 100,
      width: 300,
      height: 200
    })
    expect(mapDisplay({ x: -1, y: 880, width: 10, height: 10 }, area, other, 10)).toEqual({
      x: 470,
      y: 310,
      width: 120,
      height: 80
    })
    expect(mapDisplay({ x: -1400, y: -50, width: 1800, height: 1000 }, area, other)).toEqual(other)
    expect(() => layoutRect(other, [0.5, 0, 0.6, 1])).toThrow()
  })
  it('每个窗口独立保存十步，且不引用可变矩形', () => {
    const undo = new WindowUndo()
    for (let i = 0; i < 12; i++) undo.push('one', { ...area, x: i })
    undo.push('two', other)
    for (let i = 11; i >= 2; i--) expect(undo.pop('one')?.x).toBe(i)
    expect(undo.pop('one')).toBeUndefined()
    expect(undo.pop('two')).toEqual(other)
    undo.clear()
    expect(undo.size).toBe(0)
  })
  it('默认无分屏键，启用时可回滚冲突且禁用后解除，持久化设置与撤销栈分离', async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-layout-'))
    const keys = new Map<string, () => void>(),
      fired: string[] = []
    const manager = new GlobalShortcutManager({
      userDataDir: root,
      platform: 'darwin',
      registerAccelerator: (key, fn) => {
        if (key === 'Alt+F12') return false
        keys.set(key, fn)
        return true
      },
      unregisterAccelerator: (key) => keys.delete(key),
      onTrigger: (id) => fired.push(id)
    })
    manager.registerAll()
    const count = keys.size
    let win: Rect = { ...area }
    const service = () =>
      new WindowManagerService({
        root,
        bin: '',
        trusted: () => false,
        permission: async () => {},
        bindings: (b) => manager.setLayoutBindings(b),
        displays: () => [
          { id: 1, workArea: area },
          { id: 2, workArea: other }
        ],
        display: (r) => (r.x < 0 ? { id: 1, workArea: area } : { id: 2, workArea: other }),
        own: (r) => (win = r ?? win),
        fromNative: (r) => r,
        toNative: (r) => r
      })
    const first = service()
    expect(first.bytes).toBe(0)
    expect((await first.state()).bindings).toEqual({})
    expect(keys.size).toBe(count)
    const custom = [{ name: '工作', ratio: [0, 0, 0.65, 1] }]
    await first.act({ type: 'settings', patch: { bindings: recommendedBindings, custom } })
    expect(keys.size).toBe(count + 7)
    for (const accel of ['Alt+Shift+K', 'Alt+F12'])
      await expect(first.act({ type: 'settings', patch: { bindings: { center: accel } } })).rejects.toThrow()
    keys.get('Control+Alt+Left')?.()
    expect(fired).toEqual(['plugin:layout.left-half'])
    await expect(first.act({ type: 'apply', key: 0, own: false })).rejects.toThrow()
    await first.act({ type: 'apply', key: 0, own: true })
    expect(win.width).toBe(780)
    await first.act({ type: 'apply', key: 'next-display', own: true })
    expect(win.width).toBe(390)
    await first.act({ type: 'apply', key: 'restore', own: true })
    expect(win.width).toBe(780)
    first.disable()
    expect(first.bytes).toBe(0)
    expect(keys.size).toBe(count)
    const next = service()
    next.restoreBindings()
    expect(keys.size).toBe(count + 7)
    expect((await next.state()).custom).toEqual(custom)
    await expect(next.act({ type: 'apply', key: 'restore', own: true })).rejects.toThrow('暂无复原记录')
    next.disable()
    manager.destroy()
  })
})

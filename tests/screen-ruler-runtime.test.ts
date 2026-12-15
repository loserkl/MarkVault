import { expect, it, vi } from 'vitest'
import { ScreenRulerService } from '../src/main/plugins/screenRulerService'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
it('destroys overlays, releases frame storage and rejects stale capture completions', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ruler-'))
  const bounds = { x: 0, y: 0, width: 1100, height: 800 }
  const destroy = vi.fn()
  const create = vi.fn(
    () =>
      ({
        getBounds: () => bounds,
        setAlwaysOnTop: vi.fn(),
        once: vi.fn(),
        on: vi.fn(),
        destroy,
        isDestroyed: () => false,
        webContents: { send: vi.fn() }
      }) as unknown as Electron.BrowserWindow
  )
  const service = new ScreenRulerService(root, {
    cursor: () => ({ x: 100, y: 100 }),
    create,
    display: () => ({ workArea: bounds, bounds, scaleFactor: 2 }) as Electron.Display,
    capture: async () => Buffer.alloc(256),
    notify: vi.fn()
  })
  try {
    await service.act({ type: 'open', mode: 'inspect' })
    const id = service.state().frameUrl!.split('/').at(-1)!
    expect(service.resource(id)?.buffer.length).toEqual(256)
    service.disable()
    expect(service.resource(id)).toBeUndefined()
    expect(service.bytes()).toBe(0)
    expect(destroy).toHaveBeenCalledOnce()
    const pending = service.act({ type: 'open', mode: 'inspect' })
    service.disable()
    await pending
    expect(create).toHaveBeenCalledOnce()
    expect(service.count).toBe(0)
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})

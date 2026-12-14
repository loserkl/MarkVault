import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ConfigStore } from '../src/main/core/configStore'

const ROOT = path.resolve(__dirname, '..')
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

describe('Web-Tool immediate close & opt-in keep-alive', () => {
  it('persists per-plugin webToolKeepAliveIds cleanly in ConfigStore across reloads', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-webtool-cfg-'))
    try {
      const store1 = new ConfigStore(dir)
      expect(store1.isWebToolKeepAlive('web.mi-e3')).toBe(false)
      expect(store1.getWebToolKeepAliveIds()).toEqual([])

      expect(store1.setWebToolKeepAlive('web.mi-e3', true)).toBe(true)
      expect(store1.isWebToolKeepAlive('web.mi-e3')).toBe(true)
      expect(store1.setWebToolKeepAlive('   ', true)).toBe(false)

      const store2 = new ConfigStore(dir)
      expect(store2.isWebToolKeepAlive('web.mi-e3')).toBe(true)
      expect(store2.getWebToolKeepAliveIds()).toEqual(['web.mi-e3'])

      expect(store2.setWebToolKeepAlive('web.mi-e3', false)).toBe(false)
      const store3 = new ConfigStore(dir)
      expect(store3.isWebToolKeepAlive('web.mi-e3')).toBe(false)
      expect(store3.getWebToolKeepAliveIds()).toEqual([])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('routes Web-Tool close paths through destroyStandalonePluginWindow unless keep-alive is enabled', () => {
    const mainSrc = read('src/main/index.ts')
    expect(mainSrc).toContain('function closeStandalonePluginWindow(')
    expect(mainSrc).toContain('if (isWebToolEntry(entry) && !isWebToolKeepAlive(entry.pluginId))')
    expect(mainSrc).toContain("input.shift && input.code === 'KeyW' && isWebToolEntry(entry)")
    expect(mainSrc).toContain("handle('web-tool:get-running'")
    expect(mainSrc).toContain("handle('web-tool:get-keep-alive'")
    expect(mainSrc).toContain("handle('web-tool:set-keep-alive'")
    expect(mainSrc).toContain("handle('web-tool:destroy'")
    expect(mainSrc).toContain("handle('web-tool:destroy-all'")
    // Never silently prewarm web-tool plugins in background
    expect(mainSrc).toContain('!isWebToolPlugin(id)')
  })

  it('wires keep-alive toggle, force-close button, Home running indicator, and MemoryMonitor bulk close', () => {
    const modalSrc = read('src/renderer/src/components/WebToolPluginModal.tsx')
    expect(modalSrc).toContain('data-web-tool-keep-alive')
    expect(modalSrc).toContain('data-web-tool-force-close')
    expect(modalSrc).toContain("closeLabel={keepAlive ? '隐藏到后台（保活中）' : '关闭并释放内存'}")

    const cardMenuSrc = read('src/renderer/src/components/PluginCardInteractions.tsx')
    expect(cardMenuSrc).toContain('彻底关闭网页（释放内存）')

    const homeBoardSrc = read('src/renderer/src/components/home/HomePluginBoard.tsx')
    expect(homeBoardSrc).toContain('mv-home-plugin-running-dot')
    expect(homeBoardSrc).toContain('useRunningWebTools')

    const memorySrc = read('src/renderer/src/components/MemoryMonitorCard.tsx')
    expect(memorySrc).toContain('destroyAllWebTools')
    expect(memorySrc).toContain('关闭在线 Web')
  })
})

// 校验慢启动时的遮罩交接，以及减少动态效果时的退出行为。
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { afterContentPaint } from '../src/renderer/src/utils/bootSplash'

afterEach(() => vi.unstubAllGlobals())

const bootScript = readFileSync(
  new URL('../src/renderer/public/boot-splash.js', import.meta.url),
  'utf8'
)

function boot(hash: string, reducedMotion = false) {
  const root = { dataset: {}, classList: { toggle: vi.fn() }, style: { setProperty: vi.fn() } }
  const splash = { remove: vi.fn(), classList: { add: vi.fn() }, addEventListener: vi.fn(), setAttribute: vi.fn() }
  const status = { textContent: '' }
  const retry = { hidden: true, disabled: false, addEventListener: vi.fn() }
  const elements: Record<string, unknown> = {
    'mv-boot-splash': splash,
    'mv-boot-sub': status,
    'mv-boot-title': { textContent: '' },
    'mv-boot-retry': retry
  }
  const window = {
    location: { hash, reload: vi.fn() },
    matchMedia: (query: string) => ({ matches: reducedMotion && query.includes('reduced-motion') }),
    setTimeout: vi.fn((_callback: () => void, _delay: number) => 1),
    clearTimeout: vi.fn(),
    __mvDismissBootSplash: undefined as (() => void) | undefined
  }
  runInNewContext(bootScript, {
    document: { documentElement: root, getElementById: (id: string) => elements[id] },
    window,
    URLSearchParams,
    performance: { now: () => 100 }
  })
  return { root, splash, status, retry, window }
}

describe('first-frame startup splash', () => {
  it('waits until the first guide is laid out and painted before uncovering startup', () => {
    const splash = { dataset: {} }
    vi.stubGlobal('document', { getElementById: () => splash })
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback))
    const start = performance.now()
    const advance = (elapsed: number) => frames.shift()?.(start + elapsed)
    const reveal = vi.fn()
    const isPreparing = vi.fn(() => true)

    afterContentPaint(isPreparing, reveal)
    expect(splash.dataset).toEqual({ contentReady: 'true' })
    advance(16)
    advance(32)
    expect(reveal).not.toHaveBeenCalled()

    isPreparing.mockReturnValue(false)
    advance(48)
    expect(reveal).not.toHaveBeenCalled()
    advance(64)
    expect(reveal).toHaveBeenCalledOnce()
  })

  it('covers the native workspace route and keeps covering slow loads until the renderer is ready', () => {
    const { root, splash, status, retry, window } = boot('#workspace?theme=mist&background=%23f8fbfe')
    expect(root.dataset).toMatchObject({ bootSplash: 'on', theme: 'mist' })
    expect(root.style.setProperty).toHaveBeenCalledWith('--mv-boot-bg', '#f8fbfe')
    expect(splash.remove).not.toHaveBeenCalled()
    const [onSlowLoad] = window.setTimeout.mock.calls[0]
    onSlowLoad()
    expect(status.textContent).toBe('加载时间比平时更长')
    expect(retry.hidden).toBe(false)
    expect(splash.remove).not.toHaveBeenCalled()

    window.__mvDismissBootSplash!()
    expect(splash.classList.add).toHaveBeenCalledWith('is-leaving')
    expect(splash.addEventListener).toHaveBeenCalledWith('transitionend', expect.any(Function), { once: true })
  })

  it.each([
    '#capture',
    '#widget?compact=true',
    '#alert',
    '#pin'
  ])('leaves the splash off for %s', (hash) => {
    const { root, splash, window } = boot(hash)
    expect(root.dataset).toMatchObject({ bootSplash: 'off' })
    expect(splash.remove).toHaveBeenCalledOnce()
    expect(window.setTimeout).not.toHaveBeenCalled()
  })

  it.each([
    '#plugin?id=builtin.json-workbench',
    '#plugin?id=builtin.clipboard-history',
    '#plugin?id=builtin.json-workbench&prewarm=1',
    '#plugin?id=__warm-standby__'
  ])('provides one launch surface and removes it before revealing %s', (hash) => {
    const { root, splash, window } = boot(hash)
    expect(root.dataset).toMatchObject({ bootSplash: 'on', plugin: 'true' })
    expect(splash.remove).not.toHaveBeenCalled()
    window.__mvDismissBootSplash!()
    expect(splash.remove).toHaveBeenCalledOnce()
    expect(splash.classList.add).not.toHaveBeenCalled()
  })

  it.each([
    '#plugin?id=builtin.json-workbench&prewarm=1',
    '#plugin?id=__warm-standby__'
  ])('never arms slow-load retry UI or infinite bar animation in hidden prewarm/standby shell %s', (hash) => {
    const { status, retry, window } = boot(hash)
    expect(window.setTimeout).not.toHaveBeenCalled()
    expect(retry.hidden).toBe(true)
    expect(status.textContent).toBe('正在加载插件…')

    const indexHtml = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8')
    expect(indexHtml).toMatch(/html\[data-plugin='true'\]\s*:is\([^)]*\.mv-boot-bar[^)]*\)\s*\{\s*animation:\s*none;/)
  })

  it('removes the splash immediately when reduced motion is enabled', () => {
    const { splash, window } = boot('#workspace', true)
    window.__mvDismissBootSplash!()
    expect(splash.remove).toHaveBeenCalledOnce()
    expect(splash.classList.add).not.toHaveBeenCalled()
  })
})

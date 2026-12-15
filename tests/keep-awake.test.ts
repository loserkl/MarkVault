import { afterEach, expect, it, vi } from 'vitest'
import { KeepAwakeService } from '../src/main/plugins/keepAwakeService'
import { awakeLabel, deadline } from '../src/shared/keepAwake'
import { PluginRuntimeRegistry } from '../src/main/plugins/pluginRuntimeRegistry'

afterEach(() => {
  vi.useRealTimers()
})
const request = { mode: 'prevent-display-sleep', duration: 15 } as const
function setup() {
  vi.useFakeTimers()
  let id = 0
  const off = vi.fn()
  const hooks = {
    start: vi.fn(() => id++),
    stop: vi.fn(),
    watch: vi.fn((_cb: () => void) => off),
    changed: vi.fn(),
    notify: vi.fn()
  }
  const service = new KeepAwakeService(hooks)
  service.start(request)
  return { hooks, off, service }
}
it('reuses blockers and replaces the old mode once', () => {
  const { service, hooks } = setup()
  service.start(request)
  service.start({ ...request, mode: 'prevent-app-suspension' })
  expect(hooks.start).toHaveBeenCalledTimes(2)
  expect(hooks.stop).toHaveBeenCalledWith(0)
  expect(hooks.watch).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(1)
})
it('expires on schedule and clears listeners', () => {
  const { service, off } = setup()
  expect(awakeLabel(service.state().until)).toBe('00:15:00')
  vi.advanceTimersByTime(900000)
  expect(service.state().active).toBe(false)
  expect(off).toHaveBeenCalledOnce()
})
it('only stops on battery with protection enabled', () => {
  const { service, hooks } = setup()
  const battery = hooks.watch.mock.calls[0][0]
  service.setPrefs(false)
  battery()
  expect(service.state().active).toBe(true)
  service.setPrefs(true)
  battery()
  expect(hooks.notify).toHaveBeenCalledOnce()
  expect(service.state().active).toBe(false)
})
it('releases locks and timers on disable', async () => {
  const { service, hooks, off } = setup()
  const registry = new PluginRuntimeRegistry()
  registry.register('awake', {
    onDisable: () => {
      service.stop()
    }
  })
  await registry.notifyDisabled('awake')
  expect(off).toHaveBeenCalledOnce()
  expect(hooks.stop).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})
it('handles tomorrow and rejects invalid input', () => {
  expect(deadline('00:01', new Date(2025, 11, 31, 23))).toBe(+new Date(2026, 0, 1, 0, 1))
  for (const bad of [0, 721, '24:00']) expect(() => deadline(bad)).toThrow()
})

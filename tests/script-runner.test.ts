import { afterEach, describe, expect, it } from 'vitest'
import { PluginScriptRunner } from '../src/main/plugins/scriptRunner'
import { OFFICIAL_PLUGIN_CATALOG } from '../src/renderer/src/utils/officialPluginCatalog'

describe('PluginScriptRunner (Worker-Thread Zero-Privilege Sandbox)', () => {
  let runner: PluginScriptRunner | null = null

  afterEach(async () => {
    if (runner) {
      await runner.dispose()
      runner = null
    }
  })

  it('executes all official catalog script plugins and reuses the single worker cleanly', async () => {
    runner = new PluginScriptRunner()
    const scripts = OFFICIAL_PLUGIN_CATALOG.filter((m) => m.kind === 'script' && m.scriptCode)
    expect(scripts.length).toBeGreaterThanOrEqual(4)

    for (const manifest of scripts) {
      const res = await runner.run(manifest.scriptCode!, manifest.sampleInput ?? 'sample', 1500)
      expect(res.ok).toBe(true)
      if (res.ok) {
        expect(res.output.trim().length).toBeGreaterThan(0)
      }
    }

    // Idle disposal reclaims the worker, and subsequent run re-spawns transparently
    expect(await runner.disposeIfIdle()).toBe(true)
    expect(await runner.disposeIfIdle()).toBe(false)

    const afterDispose = await runner.run(
      'function main(state) { state.postInfo("done"); state.text = state.text.toUpperCase(); }',
      'hello',
      1000
    )
    expect(afterDispose).toEqual({ ok: true, output: 'HELLO', info: 'done' })
  })

  it('blocks access to Node globals, network/fs, and host Function prototype escapes', async () => {
    runner = new PluginScriptRunner()

    const globalsCheck = await runner.run(
      'function main(state) { state.text = [typeof process, typeof require, typeof fetch, typeof Buffer, typeof global].join(","); }',
      '',
      1000
    )
    expect(globalsCheck).toEqual({
      ok: true,
      output: 'undefined,undefined,undefined,undefined,undefined',
      info: undefined
    })

    const escapeAttempt = await runner.run(
      'function main(state) { const fn = state.insert.constructor("return process"); state.text = String(fn()); }',
      'x',
      1000
    )
    expect(escapeAttempt.ok).toBe(false)

    const evalAttempt = await runner.run(
      'function main(state) { state.text = String(eval("1+1")); }',
      'x',
      1000
    )
    expect(evalAttempt.ok).toBe(false)
  })

  it('terminates infinite loops on timeout and supports immediate cancellation', async () => {
    runner = new PluginScriptRunner()

    const t0 = Date.now()
    const hung = await runner.run('function main() { while (true) {} }', 'hi', 120)
    const elapsed = Date.now() - t0
    expect(hung.ok).toBe(false)
    expect(elapsed).toBeLessThan(2000)

    // Runner recovers cleanly after a timed-out script
    const recovered = await runner.run('function transform(input) { return input + "!"; }', 'ok', 1000)
    expect(recovered).toEqual({ ok: true, output: 'ok!', info: undefined })

    // Cancellation supersedes and terminates an in-flight infinite loop immediately
    const inflight = runner.run('function main() { while (true) {} }', 'loop', 5000, 'req-1')
    expect(runner.cancel('req-1')).toBe(true)
    const cancelledRes = await inflight
    expect(cancelledRes.ok).toBe(false)
  })
})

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
      if (manifest.id === 'ext.password-gen') {
        expect(res.ok).toBe(false)
      } else {
        expect(res.ok).toBe(true)
        if (res.ok) {
          expect(res.output.trim().length).toBeGreaterThan(0)
        }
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

    // Rapid supersede race: terminating old worker must NOT reject the next worker's active job
    const slow1 = runner.run('function main() { while (true) {} }', 'a', 5000, 'req-a')
    const fast2 = runner.run('function main(s) { return s.text.toUpperCase(); }', 'ok-after-supersede', 1500, 'req-b')
    const [r1, r2] = await Promise.all([slow1, fast2])
    expect(r1.ok).toBe(false)
    expect(r2).toEqual({ ok: true, output: 'OK-AFTER-SUPERSEDE', info: undefined })
  })

  it('survives guest JSON.stringify hijack, hostile error getters, and top-level input/state declarations', async () => {
    runner = new PluginScriptRunner()

    const hijack = await runner.run(
      'JSON.stringify = () => undefined; Object.prototype.toJSON = () => { throw new Error("boom"); }; function main(s) { s.postInfo("safe"); return s.text + "!"; }',
      'hello',
      1000
    )
    expect(hijack).toEqual({ ok: true, output: 'hello!', info: 'safe' })

    const hostileThrow = await runner.run(
      'function main() { throw { get message() { throw new Error("hostile"); } }; }',
      'x',
      1000
    )
    expect(hostileThrow.ok).toBe(false)

    // Runner stays healthy after hostile throw and supports top-level `const input` / `const state`
    const lexical = await runner.run(
      'const input = "top"; const state = 42; function main(s) { return s.text + ":" + input + ":" + state; }',
      'ok',
      1000
    )
    expect(lexical).toEqual({ ok: true, output: 'ok:top:42', info: undefined })
  })
})

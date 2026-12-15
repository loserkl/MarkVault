'use strict'
// node scripts/test-desktop-tuning.cjs --mode=plugins --compare-ref=e289b10 --runs=3
// Only invoked from the tuning harness. All instrumentation lives in its temporary source copy.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { createHash } = require('node:crypto')

const optional = [
  'keep-awake',
  'life-progress',
  'text-card',
  'screenshot-beautifier',
  'smart-ledger',
  'universal-box',
  'window-manager',
  'file-shelf',
  'screen-ruler',
  'sticky-notes'
]
const slugs = [...optional, 'clipboard-history']
const ids = slugs.map((slug) => 'builtin.' + slug)

function runPluginComparison({
  tempRoot,
  candSrcDir,
  baseSrcDir,
  opts,
  buildIsolatedElectronApp,
  createIsolatedBundle,
  runElectronPhase
}) {
  assert(
    opts.compareRef === 'e289b10' && baseSrcDir && !opts.baseRef,
    'Use --compare-ref=e289b10 without --base-ref'
  )
  const entry = path.join(candSrcDir, 'src/main/index.ts')
  const src = fs.readFileSync(entry, 'utf8')
  const token = 'clipboardHooks: nativeClipboardHooks'
  assert.equal(src.split(token).length, 2, 'Clipboard isolation hook is missing')
  fs.writeFileSync(
    entry,
    src.replace(
      token,
      "clipboardHooks: {source: async () => 'Fixture', readFiles: async () => [], writeFiles: async () => {throw Error('blocked')}}"
    ) +
      `
    ;(globalThis as any).pluginProbe = {
      stats:()=>pluginRuntimeRegistry.getSnapshot(),
      win:(slug:string)=>standalonePluginWindows.get('builtin.'+slug)?.win,
      clip:()=>clipboardHistoryService,
      blocker:()=> (keepAwake as any)?.id
    }
  `
  )
  const baseline = buildIsolatedElectronApp(baseSrcDir, 'baseline')
  const candidate = buildIsolatedElectronApp(candSrcDir, 'candidate')
  const results = []
  for (let i = 0; i < opts.runs; i++) {
    const row = {}
    for (const label of i % 2 ? ['candidate', 'baseline'] : ['baseline', 'candidate']) {
      const bundle = createIsolatedBundle(tempRoot, label + '-data-' + i)
      const history = path.join(bundle.userDataDir, 'clipboard-history.json')
      const fixture = JSON.parse(fs.readFileSync(history, 'utf8'))
      fs.writeFileSync(history, JSON.stringify({ ...fixture, monitoring: true }))
      console.log('Plugin memory sample', i + 1, label)
      row[label] = runElectronPhase({
        tempRoot,
        build: label === 'baseline' ? baseline : candidate,
        bundle,
        phase: 'plugin_resources',
        payload: { baseline: label === 'baseline', full: i === opts.runs - 1 }
      })
    }
    results.push(row)
  }
  return results
}

// Compare like-for-like launches. Only the final pair continues into B/C.
function checkPluginBaseline(runs) {
  const median = (label, key) => {
    const values = runs.map((run) => run[label].A[key]).sort((a, b) => a - b)
    const mid = Math.floor(values.length / 2)
    return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2
  }
  for (const key of ['browserWindowCount', 'processCount', 'totalWorkingSetMiB']) {
    const before = median('baseline', key)
    const after = median('candidate', key)
    assert(after <= before, 'Fresh launch median increased for ' + key + ': ' + before + ' -> ' + after)
  }
}

async function measurePlugins({ payload, evalMain, userDataDir, waitFor, BrowserWindow, memory }) {
  const probe = globalThis.pluginProbe
  const api = (method, ...args) => evalMain((m, ...a) => window.api[m](...a), method, ...args)
  const summary = () => {
    const { windowUrls, ...metrics } = memory()
    if (!probe) return metrics
    const stats = probe.stats()
    return { ...metrics, runtime: Object.fromEntries(ids.map((id) => [id, stats[id]])) }
  }
  await delay(5000)
  const A = summary()
  if (payload.baseline) return { A }
  const serviceEntries = ['keepAwakeService', 'smartLedgerService', 'universalBoxService',
    'windowManagerService', 'fileShelfService', 'screenRulerService', 'stickyNotesService']
  const loaded = () => Object.keys(require.cache).filter(file => serviceEntries.includes(path.basename(file, '.js')))
  assert.equal(loaded().length, 0, 'Optional main services must not load on fresh start')
  const cold = { active: false, windowCount: 0, approxBytes: 0 }
  for (const slug of optional) assert.deepEqual(A.runtime['builtin.' + slug], cold, slug)
  const initial = await api('listPlugins')
  assert(!initial.some((p) => optional.includes(p.manifest.id.slice('builtin.'.length))))
  assert(probe.clip().timer || probe.clip().polling)
  if (!payload.full) return { A }

  const call = (slug, method, ...args) =>
    probe
      .win(slug)
      .webContents.executeJavaScript(
        'window.api[' + JSON.stringify(method) + '](...' + JSON.stringify(args) + ')',
        true
      )
  const open = async (slug) => {
    assert(await api('openPluginWindow', 'builtin.' + slug))
    const win = await waitFor('open ' + slug, () => probe.win(slug)?.isVisible() && probe.win(slug))
    await waitFor('render ' + slug, () => win.webContents.executeJavaScript('document.body.innerText.length>15'))
    // Keep the multi-window workload reproducible even if focus changes while
    // the test archives its extra sticky notes. Use the normal user-facing IPC.
    assert.equal(await call(slug, 'setPluginWindowPinned', true), true)
  }
  for (const slug of optional) await api('installPluginManifest', { id: 'builtin.' + slug })
  const { powerSaveBlocker } = require('electron')
  const sticky = (a) => call('sticky-notes', 'stickyAction', a)
  const count = () => BrowserWindow.getAllWindows().length
  const extra = {}
  let before, after
  for (const slug of slugs) {
    await open(slug)
    if (slug === 'keep-awake') await call(slug, 'startKeepAwake', { mode: 'prevent-display-sleep', duration: 10 })
    if (slug === 'smart-ledger')
      await call(slug, 'applyLedger', {
        upsert: [
          {
            id: 'taxi',
            date: '2026-12-14',
            direction: '支出',
            amountCents: 6850,
            account: '微信',
            category: '交通',
            tags: ['出差'],
            memo: '打车'
          }
        ]
      })
    if (slug === 'universal-box')
      await call(slug, 'boxApply', { type: 'add', items: [{ value: '周末去看展', title: '计划' }] })
    if (slug === 'file-shelf') {
      await call(slug, 'shelfAction', { type: 'dock' })
      await waitFor('floating shelf', () =>
        BrowserWindow.getAllWindows().some((w) => w.isVisible() && w.webContents.getURL().includes('#shelf'))
      )
    }
    if (slug === 'screen-ruler') {
      const act = (mode) => call(slug, 'rulerAction', mode)
      await act({ type: 'open', mode: 'bar' })
      const ruler = await waitFor('ruler', () =>
        BrowserWindow.getAllWindows().find((w) => w.isVisible() && w.webContents.getURL().includes('#ruler'))
      )
      before = count()
      await act({ type: 'close' })
      await waitFor('destroyed', () => ruler.isDestroyed())
      after = count()
      assert.equal(before - 1, after)
    }
    if (slug === 'sticky-notes') {
      let state
      for (let i = 1; i <= 8; i++) state = await sticky({ type: 'new', text: '临时便签 ' + i })
      assert.equal(state.openIds.length, 8)
      await assert.rejects(sticky({ type: 'new', text: '第九张' }), /8 张/)
      for (const id of state.openIds.slice(3)) await sticky({ type: 'archive', id })
      assert.equal((await call(slug, 'stickyState')).openIds.length, 3)
      extra.maxSticky = 8
    }
  }
  const collect = async () => ({
    notes: (await call('sticky-notes', 'stickyState')).notes,
    entries: (await call('smart-ledger', 'readLedger', 2026)).entries,
    box: (await call('universal-box', 'boxState')).items,
    history: (await call('clipboard-history', 'getClipboardHistoryState')).items
  })
  await delay(800)
  const data = await collect()
  assert.equal(data.history.length, 3)
  assert.equal(data.entries[0].amountCents, 6850)
  assert.equal(data.box.length, 1)
  assert.equal(data.notes.length, 8)
  const blocker = probe.blocker()
  assert(powerSaveBlocker.isStarted(blocker))
  assert.equal(loaded().length, serviceEntries.length)
  const B = summary()
  for (const id of ids) assert(B.runtime[id].active && B.runtime[id].windowCount > 0, id)
  for (const slug of slugs) assert(probe.win(slug)?.isVisible(), slug)
  assert.equal(B.runtime['builtin.sticky-notes'].windowCount, 4)
  assert.equal(B.runtime['builtin.file-shelf'].windowCount, 2)
  const hashes = () =>
    [
      'clipboard-history.json',
      'plugin-data/sticky-notes.json',
      'plugin-data/universal-box/index.json',
      'plugin-data/smart-ledger/year-2026.json'
    ].map((p) =>
      createHash('sha256')
        .update(fs.readFileSync(path.join(userDataDir, p)))
        .digest('hex')
    )
  const digest = hashes()
  const clip = probe.clip()
  assert.equal((await api('batchPluginAction', ids, { type: 'disable' })).affected, ids.length)
  assert(!powerSaveBlocker.isStarted(blocker))
  assert(!probe.clip() && !clip.timer && !clip.saveTimer && !clip.pauseTimer)
  assert.equal(clip.getMemoryStats().itemCount, 0)
  await delay(5000)
  const C = summary()
  for (const id of ids) assert.deepEqual(C.runtime[id], cold, id)
  assert(!BrowserWindow.getAllWindows().some((w) => /#(?:sticky|shelf|ruler)/.test(w.webContents.getURL())))
  assert.deepEqual(hashes(), digest)
  assert.equal((await api('batchPluginAction', ids, { type: 'enable' })).affected, ids.length)
  for (const slug of ['sticky-notes', 'smart-ledger', 'universal-box', 'clipboard-history']) await open(slug)
  assert.deepEqual(await collect(), data)
  await api('batchPluginAction', ids, { type: 'disable' })
  return {
    A,
    B,
    C,
    checks: {
      ...extra,
      rulerWindows: [before, after],
      blockerReleased: true,
      clipboardStopped: true,
      hashesPreserved: true,
      restored: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]))
    }
  }
}
module.exports = { runPluginComparison, measurePlugins, checkPluginBaseline }

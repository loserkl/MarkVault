const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const ENTRY = path.join(__dirname, '../out/main/index.js')

function countOccurrences(haystack, needle) {
  if (!needle) return 0
  let count = 0
  let idx = 0
  while ((idx = haystack.indexOf(needle, idx)) !== -1) {
    count++
    idx += needle.length
  }
  return count
}

function runPhase(phaseName, userData, stateFile) {
  const env = {
    ...process.env,
    MARKVAULT_SAVE_TEST_PROFILE: userData,
    MARKVAULT_SAVE_TEST_PHASE: phaseName,
    MARKVAULT_SAVE_TEST_STATE: stateFile
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  const result = spawnSync(require('electron'), [__filename], {
    env,
    stdio: 'inherit',
    timeout: 60_000
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`Electron save regression phase "${phaseName}" failed with exit code ${result.status}`)
  }
}

function runParent() {
  assert.ok(fs.existsSync(ENTRY), 'Run npm run build before running test-desktop-note-save.cjs.')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-note-save-test-'))
  try {
    const userData = path.join(root, 'profile')
    const vault = path.join(root, 'vault')
    const stateFile = path.join(root, 'state.json')
    fs.mkdirSync(userData)
    fs.mkdirSync(vault)
    fs.writeFileSync(
      path.join(userData, 'markvault-config.json'),
      JSON.stringify({
        currentVaultPath: vault,
        theme: 'light',
        windowBounds: { x: 100, y: 80, width: 1200, height: 780 }
      })
    )
    fs.writeFileSync(path.join(userData, 'clipboard-history.json'), JSON.stringify({ monitoring: false }))

    // Phase 1: Rich view typing + immediate switch + clean quit
    runPhase('write_rich', userData, stateFile)
    // Phase 2: Reopen app & verify Rich view saved, then run Source/Split view typing + immediate switch + clean quit
    runPhase('verify_rich_and_write_split', userData, stateFile)
    // Phase 3: Reopen app & verify Source/Split saved, then run CJK IME confirm + immediate 0ms switch in BOTH Rich & Split + clean quit
    runPhase('verify_split_and_write_ime', userData, stateFile)
    // Phase 4: Reopen app & verify BOTH CJK IME notes saved with zero duplication or drops!
    runPhase('verify_ime', userData, stateFile)

    const finalState = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    console.log('Desktop note-save regression PASSED (Rich + Split + CJK IME immediate-switch + full app reopen):')
    console.log(JSON.stringify(finalState.report, null, 2))
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

async function waitFor(label, getValue, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const v = await getValue()
    if (v) return v
    await delay(35)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

async function runElectron() {
  const { app, BrowserWindow, clipboard, globalShortcut, nativeImage } = require('electron')
  const profile = process.env.MARKVAULT_SAVE_TEST_PROFILE
  const phase = process.env.MARKVAULT_SAVE_TEST_PHASE
  const stateFile = process.env.MARKVAULT_SAVE_TEST_STATE
  assert.ok(profile && phase && stateFile)

  app.setName('MarkVault Save Regression')
  app.setPath('userData', profile)
  // Keep REAL win.show() and win.focus() so editor focus, blur, and IME events behave identically to production!
  app.on('browser-window-created', (_e, win) => {
    win.webContents.setBackgroundThrottling(false)
  })
  clipboard.readText = () => ''
  clipboard.readHTML = () => ''
  clipboard.readImage = () => nativeImage.createEmpty()
  clipboard.availableFormats = () => []
  clipboard.has = () => false
  globalShortcut.register = () => true

  require(ENTRY)
  await app.whenReady()

  const win = await waitFor('workspace window', () =>
    BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes('#workspace'))
  )
  const page = win.webContents
  const evalJs = (fn, ...args) => page.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true)
  const waitSelector = (sel, timeout = 8000) =>
    waitFor(sel, () => evalJs((s) => Boolean(document.querySelector(s)), sel), timeout)
  const dispatch = (method, params) => page.debugger.sendCommand(method, params)

  page.debugger.attach('1.3')
  await waitSelector('[aria-label="文件目录"]')

  const readState = () => (fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { report: {} })
  const saveState = (st) => fs.writeFileSync(stateFile, JSON.stringify(st, null, 2))

  async function realClickSelector(sel) {
    const pt = await waitFor(`bounds of ${sel}`, () =>
      evalJs((s) => {
        const el = document.querySelector(s)
        if (!el || el.closest('[inert]')) return null
        el.scrollIntoView({ block: 'nearest' })
        const r = el.getBoundingClientRect()
        if (r.width <= 0 || r.height <= 0) return null
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
      }, sel)
    )
    await dispatch('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y })
    await dispatch('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x: pt.x, y: pt.y })
    await dispatch('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: pt.x, y: pt.y })
  }

  async function openNoteAndWaitReady(noteId, expectedTitle) {
    await realClickSelector(`[data-note-id="${noteId}"]`)
    await waitFor(`active note "${expectedTitle}"`, () =>
      evalJs((title) => {
        const input = document.querySelector('textarea.mv-document-title')
        return Boolean(input && input.value === title)
      }, expectedTitle)
    )
  }

  async function ensureNoteListVisible() {
    await evalJs(() => {
      for (const id of ['home', 'library.all', 'library.tree', 'editor.empty']) {
        localStorage.setItem(`mv:pageGuideSeen:${id}`, '1')
      }
      document.querySelector('[aria-label="全部笔记"]')?.click()
    })
    await delay(250)
  }

  async function switchEditorMode(exactLabel) {
    await waitFor(`editor mode button ${exactLabel}`, () =>
      evalJs((label) => {
        const btn = [...document.querySelectorAll('button, [role="radio"], [role="tab"]')].find(
          (b) => (b.textContent || '').trim() === label
        )
        if (!btn) return false
        btn.click()
        return true
      }, exactLabel)
    )
    await delay(250)
  }

  async function focusRichAtEnd() {
    await waitSelector('.ProseMirror')
    await evalJs(() => {
      const pm = document.querySelector('.ProseMirror')
      pm.focus()
      const sel = window.getSelection()
      const range = document.createRange()
      range.selectNodeContents(pm)
      range.collapse(false)
      sel.removeAllRanges()
      sel.addRange(range)
    })
    await delay(80)
  }

  async function focusCodeMirrorAtEnd() {
    await waitSelector('.cm-content')
    await evalJs(() => {
      const cm = document.querySelector('.cm-content')
      cm.focus()
      const sel = window.getSelection()
      const range = document.createRange()
      range.selectNodeContents(cm)
      range.collapse(false)
      sel.removeAllRanges()
      sel.addRange(range)
    })
    await delay(80)
  }

  async function typeTextFast(text) {
    // Send individual real key/char events quickly (no waiting for 320ms/500ms autosave!)
    for (const ch of text) {
      await dispatch('Input.insertText', { text: ch })
    }
  }

  async function typeImeConfirmThenClickImmediately(pinyin, candidateText, nextNoteSelector) {
    // Measure target note click coords BEFORE typing so click happens 0ms after IME confirm!
    const targetPt = await waitFor(`coords for ${nextNoteSelector}`, () =>
      evalJs((s) => {
        const el = document.querySelector(s)
        if (!el) return null
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.height > 0 ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null
      }, nextNoteSelector)
    )
    // Simulate CJK IME composition -> candidate confirm -> immediate click B with ZERO wait!
    await dispatch('Input.imeSetComposition', { text: pinyin, selectionStart: pinyin.length, selectionEnd: pinyin.length })
    await dispatch('Input.imeSetComposition', { text: candidateText, selectionStart: candidateText.length, selectionEnd: candidateText.length })
    await dispatch('Input.insertText', { text: candidateText })
    // Immediately click Note B (no delay!)
    await dispatch('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x: targetPt.x, y: targetPt.y })
    await dispatch('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: targetPt.x, y: targetPt.y })
  }

  if (phase === 'write_rich') {
    const st = readState()
    const created = await evalJs(async () => {
      for (const id of ['home', 'library.all', 'library.tree', 'editor.empty']) {
        localStorage.setItem(`mv:pageGuideSeen:${id}`, '1')
      }
      const noteA = await window.api.createNote({ title: '写作保存笔记 A', contentMd: '写作初始段落。\n' })
      const noteB = await window.api.createNote({ title: '保护笔记 B - 写作', contentMd: 'B 独有内容_RICH_GUARD_901' })
      const noteC = await window.api.createNote({ title: '源码分栏笔记 C', contentMd: '源码初始段落。\n' })
      const noteD = await window.api.createNote({ title: '保护笔记 D - 分栏', contentMd: 'D 独有内容_SPLIT_GUARD_902' })
      const noteImeRich = await window.api.createNote({ title: 'IME 写作笔记 E', contentMd: 'IME 写作初始。' })
      const noteImeSplit = await window.api.createNote({ title: 'IME 分栏笔记 F', contentMd: 'IME 分栏初始。' })
      return { noteA, noteB, noteC, noteD, noteImeRich, noteImeSplit }
    })
    st.ids = {
      richA: created.noteA.id,
      richB: created.noteB.id,
      splitC: created.noteC.id,
      splitD: created.noteD.id,
      imeRichE: created.noteImeRich.id,
      imeSplitF: created.noteImeSplit.id
    }
    st.expected = {
      richTail: '这是写作视图最后一句_RICH_TAIL_777',
      richBTitle: '保护笔记 B - 写作',
      richBBody: 'B 独有内容_RICH_GUARD_901',
      splitTail: '这是源码分栏最后一句_SPLIT_TAIL_888',
      splitDTitle: '保护笔记 D - 分栏',
      splitDBody: 'D 独有内容_SPLIT_GUARD_902',
      imeRichTail: '中文候选词确认写作末句_IME_555',
      imeSplitTail: '中文候选词确认分栏末句_IME_666'
    }
    saveState(st)

    await ensureNoteListVisible()
    // Open A in Rich mode and wait for ready signal (title loaded)
    await openNoteAndWaitReady(st.ids.richA, '写作保存笔记 A')
    await switchEditorMode('写作')
    await focusRichAtEnd()

    // Measure Note B click point BEFORE typing so we click immediately after final char!
    const bPt = await waitFor('Note B coords', () =>
      evalJs((sel) => {
        const el = document.querySelector(sel)
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
      }, `[data-note-id="${st.ids.richB}"]`)
    )

    await typeTextFast(st.expected.richTail)
    // IMMEDIATELY click Note B without waiting for autosave!
    await dispatch('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x: bPt.x, y: bPt.y })
    await dispatch('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: bPt.x, y: bPt.y })
    await delay(150)
    // Clean quit!
    app.quit()
    return
  }

  if (phase === 'verify_rich_and_write_split') {
    const st = readState()
    const readBack = await evalJs(async (ids) => {
      const a = await window.api.getNote(ids.richA)
      const b = await window.api.getNote(ids.richB)
      return { a, b }
    }, st.ids)

    assert.equal(
      countOccurrences(readBack.a.contentMd, st.expected.richTail),
      1,
      `Rich mode Note A should contain unique tail exactly once. Got: ${JSON.stringify(readBack.a.contentMd)}`
    )
    assert.equal(readBack.b.title, st.expected.richBTitle)
    assert.equal(readBack.b.contentMd, st.expected.richBBody)
    st.report.richView = {
      passed: true,
      noteAId: st.ids.richA,
      tailOccurrences: 1,
      noteBIntact: true
    }
    saveState(st)

    // Now test Source/Split mode! ("源码" opens CodeMirror + PreviewPane split view)
    await ensureNoteListVisible()
    await openNoteAndWaitReady(st.ids.splitC, '源码分栏笔记 C')
    await switchEditorMode('源码')
    await waitSelector('.mv-preview-scroll')
    await focusCodeMirrorAtEnd()

    const dPt = await waitFor('Note D coords', () =>
      evalJs((sel) => {
        const el = document.querySelector(sel)
        if (!el) return null
        el.scrollIntoView({ block: 'nearest' })
        const r = el.getBoundingClientRect()
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
      }, `[data-note-id="${st.ids.splitD}"]`)
    )

    await typeTextFast(st.expected.splitTail)
    // IMMEDIATELY click Note D without waiting for autosave!
    await dispatch('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x: dPt.x, y: dPt.y })
    await dispatch('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: dPt.x, y: dPt.y })
    await delay(150)
    app.quit()
    return
  }

  if (phase === 'verify_split_and_write_ime') {
    const st = readState()
    const readBack = await evalJs(async (ids) => {
      const c = await window.api.getNote(ids.splitC)
      const d = await window.api.getNote(ids.splitD)
      return { c, d }
    }, st.ids)

    assert.equal(
      countOccurrences(readBack.c.contentMd, st.expected.splitTail),
      1,
      `Split mode Note C should contain unique tail exactly once. Got: ${JSON.stringify(readBack.c.contentMd)}`
    )
    assert.equal(readBack.d.title, st.expected.splitDTitle)
    assert.equal(readBack.d.contentMd, st.expected.splitDBody)
    st.report.splitView = {
      passed: true,
      noteCId: st.ids.splitC,
      tailOccurrences: 1,
      noteDIntact: true
    }
    saveState(st)

    // Test CJK IME confirm -> 0ms immediate switch in Rich mode!
    await ensureNoteListVisible()
    await openNoteAndWaitReady(st.ids.imeRichE, 'IME 写作笔记 E')
    await switchEditorMode('写作')
    await focusRichAtEnd()
    await typeImeConfirmThenClickImmediately('zhongwen', st.expected.imeRichTail, `[data-note-id="${st.ids.richB}"]`)
    await waitFor('switched to Note B after IME Rich', () =>
      evalJs(() => document.querySelector('textarea.mv-document-title')?.value === '保护笔记 B - 写作')
    )

    // Test CJK IME confirm -> 0ms immediate switch in Source/Split mode!
    await openNoteAndWaitReady(st.ids.imeSplitF, 'IME 分栏笔记 F')
    await switchEditorMode('源码')
    await focusCodeMirrorAtEnd()
    await typeImeConfirmThenClickImmediately('fenlan', st.expected.imeSplitTail, `[data-note-id="${st.ids.splitD}"]`)
    await waitFor('switched to Note D after IME Split', () =>
      evalJs(() => document.querySelector('textarea.mv-document-title')?.value === '保护笔记 D - 分栏')
    )
    app.quit()
    return
  }

  if (phase === 'verify_ime') {
    const st = readState()
    const readBack = await evalJs(async (ids) => {
      const e = await window.api.getNote(ids.imeRichE)
      const f = await window.api.getNote(ids.imeSplitF)
      const b = await window.api.getNote(ids.richB)
      const d = await window.api.getNote(ids.splitD)
      return { e, f, b, d }
    }, st.ids)

    assert.equal(
      countOccurrences(readBack.e.contentMd, st.expected.imeRichTail),
      1,
      `IME Rich Note E must contain confirmed phrase once (no drop/dup). Got: ${JSON.stringify(readBack.e.contentMd)}`
    )
    assert.equal(readBack.e.contentMd.includes('zhongwen'), false, `IME Rich Note E leaked pinyin: ${readBack.e.contentMd}`)
    assert.equal(
      countOccurrences(readBack.f.contentMd, st.expected.imeSplitTail),
      1,
      `IME Split Note F must contain confirmed phrase once (no drop/dup). Got: ${JSON.stringify(readBack.f.contentMd)}`
    )
    assert.equal(readBack.f.contentMd.includes('fenlan'), false, `IME Split Note F leaked pinyin: ${readBack.f.contentMd}`)
    assert.equal(readBack.b.contentMd, st.expected.richBBody)
    assert.equal(readBack.d.contentMd, st.expected.splitDBody)

    st.report.cjkImeImmediateSwitch = {
      passed: true,
      richImeNoteId: st.ids.imeRichE,
      richImeOccurrences: 1,
      splitImeNoteId: st.ids.imeSplitF,
      splitImeOccurrences: 1,
      guardNotesIntact: true
    }
    saveState(st)
    app.quit()
  }
}

if (!process.versions.electron) {
  runParent()
} else {
  runElectron().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}

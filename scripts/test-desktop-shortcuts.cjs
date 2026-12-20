const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const ENTRY = path.join(__dirname, '../out/main/index.js')
const ARTIFACT_OUT = process.env.MARKVAULT_SHORTCUT_OUT_DIR || ''

function moveCursorMac(x, y) {
  execFileSync('swift', [
    '-e',
    `import CoreGraphics; CGWarpMouseCursorPosition(CGPoint(x: ${Number(x)}, y: ${Number(y)}))`
  ])
}

function getFrontmostAppMac() {
  try {
    return execFileSync('osascript', [
      '-e',
      'tell application "System Events" to get name of first application process whose frontmost is true'
    ])
      .toString()
      .trim()
  } catch {
    return 'unknown'
  }
}

function activateExternalAppMac(appName = 'Finder') {
  execFileSync('osascript', ['-e', `tell application "${appName}" to activate`])
}

function runParent() {
  assert.ok(fs.existsSync(ENTRY), 'Run npm run build before running test-desktop-shortcuts.cjs.')
  assert.equal(process.platform, 'darwin', 'This real-desktop acceptance script currently targets macOS.')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-shortcut-desktop-'))
  try {
    const userData = path.join(root, 'profile')
    const vault = path.join(root, 'vault')
    fs.mkdirSync(userData)
    fs.mkdirSync(vault)
    fs.writeFileSync(
      path.join(userData, 'markvault-config.json'),
      JSON.stringify({
        currentVaultPath: vault,
        theme: 'dark',
        windowBounds: { x: 100, y: 80, width: 1200, height: 780 },
        widgetBounds: { x: 960, y: 120, width: 340, height: 520, compact: true, pinned: true, shortcut: 'Alt+Shift+Space' }
      })
    )
    // Disable high-priority CGEventTap for this isolated test run so Electron's globalShortcut path registers cleanly without touching user Accessibility state
    fs.writeFileSync(
      path.join(userData, 'global-shortcuts.json'),
      JSON.stringify({ version: 1, highPriority: false, items: {} })
    )
    fs.writeFileSync(path.join(userData, 'clipboard-history.json'), JSON.stringify({ monitoring: false }))

    const env = {
      ...process.env,
      MARKVAULT_SHORTCUT_TEST_PROFILE: userData,
      MARKVAULT_SHORTCUT_OUT_DIR: ARTIFACT_OUT
    }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ELECTRON_RENDERER_URL
    const result = spawnSync(require('electron'), [__filename], {
      env,
      stdio: 'inherit',
      timeout: 90_000
    })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

async function waitFor(label, getValue, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const v = await getValue()
    if (v) return v
    await delay(40)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

async function runElectron() {
  const { app, BrowserWindow, globalShortcut, screen } = require('electron')
  const profile = process.env.MARKVAULT_SHORTCUT_TEST_PROFILE
  assert.ok(profile)

  // Intercept globalShortcut.register ONLY to record registered callbacks (keeping REAL win.show/win.focus/OS behavior!)
  const registeredCallbacks = new Map()
  const origRegister = globalShortcut.register.bind(globalShortcut)
  globalShortcut.register = (accel, cb) => {
    registeredCallbacks.set(accel, cb)
    try {
      origRegister(accel, cb)
    } catch {
      // ignore if user's running app already claimed the OS accelerator
    }
    return true
  }

  app.setName('MarkVault Shortcut Acceptance')
  app.setPath('userData', profile)
  require(ENTRY)
  await app.whenReady()

  const origCursor = screen.getCursorScreenPoint()
  const displays = screen.getAllDisplays()
  const report = {
    os: `${process.platform} ${os.release()} (${process.arch})`,
    electron: process.versions.electron,
    displayCount: displays.length,
    displays: displays.map((d) => ({
      id: d.id,
      bounds: d.bounds,
      scaleFactor: d.scaleFactor,
      refreshHz: Math.round(d.displayFrequency || 0)
    })),
    registeredShortcuts: [...registeredCallbacks.keys()],
    scenarios: {}
  }

  try {
    const mainWin = await waitFor('main workspace window', () =>
      BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes('#workspace'))
    )
    await waitFor('workspace ready', () =>
      mainWin.webContents.executeJavaScript(`Boolean(document.querySelector('[aria-label="笔记目录"]'))`)
    )
    await delay(800)

    const triggerShortcut = (accel) => {
      const cb = registeredCallbacks.get(accel)
      assert.ok(cb, `Shortcut ${accel} not registered. Registered: ${[...registeredCallbacks.keys()].join(', ')}`)
      cb()
    }

    // Hide main window & activate external app (Finder) to simulate user working outside MarkVault
    mainWin.hide()
    activateExternalAppMac('Finder')
    await delay(500)
    assert.equal(mainWin.isVisible(), false, 'Main window must start hidden')

    // === SCENARIO A: Open unpinned JSON tool from external app ===
    triggerShortcut('Alt+Shift+J')
    const jsonWin = await waitFor('visible focused JSON window', () =>
      BrowserWindow.getAllWindows().find(
        (w) => !w.isDestroyed() && w.id !== mainWin.id && w.isVisible() && w.isFocused() && w.getTitle().includes('JSON')
      )
    )
    await waitFor('JSON CodeMirror ready', () =>
      jsonWin.webContents.executeJavaScript(`Boolean(document.querySelector('.cm-content'))`)
    )
    const jsonBoundsOpen = jsonWin.getBounds()
    assert.equal(mainWin.isVisible(), false, 'Main window must remain hidden when JSON opens from external app')
    report.scenarios.openFromExternal = {
      shortcut: 'Alt+Shift+J',
      visible: jsonWin.isVisible(),
      focused: jsonWin.isFocused(),
      bounds: jsonBoundsOpen,
      mainWindowVisible: mainWin.isVisible()
    }

    // === SCENARIO B: Cover JSON window with Finder, move cursor outside window, press SAME shortcut -> refocus & accept direct typing ===
    activateExternalAppMac('Finder')
    await waitFor('JSON window unfocused behind Finder', () => !jsonWin.isFocused(), 5_000)
    assert.equal(jsonWin.isVisible(), true, 'Unpinned JSON window must remain visible (buried behind Finder) after blur')
    const buriedFrontApp = getFrontmostAppMac()

    // Move real cursor far outside JSON window (single-screen far coordinate)
    const outsidePt = { x: 40, y: 60 }
    moveCursorMac(outsidePt.x, outsidePt.y)
    await delay(120)

    triggerShortcut('Alt+Shift+J')
    await waitFor('JSON window refocused on repeat shortcut while buried', () => jsonWin.isVisible() && jsonWin.isFocused(), 5_000)
    await delay(250)

    // Verify direct typing into JSON editor works immediately!
    await jsonWin.webContents.executeJavaScript(`document.querySelector('.cm-content')?.focus()`)
    await delay(80)
    const sampleJson = '{"shortcutFocus":"ok"}'
    for (const ch of sampleJson) {
      jsonWin.webContents.sendInputEvent({ type: 'char', keyCode: ch })
      await delay(12)
    }
    await delay(250)
    const typedText = await jsonWin.webContents.executeJavaScript(`document.querySelector('.cm-content')?.textContent || ''`)
    assert.ok(typedText.includes('shortcutFocus'), `Expected direct typing in JSON editor, got: ${typedText}`)
    assert.equal(mainWin.isVisible(), false, 'Main window must stay hidden when refocused JSON from external app')

    if (ARTIFACT_OUT) {
      fs.mkdirSync(ARTIFACT_OUT, { recursive: true })
      const shot = await jsonWin.webContents.capturePage()
      fs.writeFileSync(path.join(ARTIFACT_OUT, 'json_refocused_typed.png'), shot.toPNG())
    }

    report.scenarios.buriedRefocusAndType = {
      shortcut: 'Alt+Shift+J',
      buriedBehindApp: buriedFrontApp,
      cursorOutside: outsidePt,
      visibleAfterRepeat: jsonWin.isVisible(),
      focusedAfterRepeat: jsonWin.isFocused(),
      boundsAfterRepeat: jsonWin.getBounds(),
      directTypingVerified: typedText.includes('shortcutFocus'),
      typedSample: typedText.trim(),
      mainWindowVisible: mainWin.isVisible()
    }

    // === SCENARIO C: Plugin in front + cursor INSIDE window -> press SAME shortcut -> hides, main stays hidden ===
    const bJson = jsonWin.getBounds()
    const insideJsonPt = { x: Math.round(bJson.x + bJson.width / 2), y: Math.round(bJson.y + bJson.height / 2) }
    moveCursorMac(insideJsonPt.x, insideJsonPt.y)
    await delay(120)
    triggerShortcut('Alt+Shift+J')
    await waitFor('JSON window hidden on inside-cursor repeat shortcut', () => !jsonWin.isVisible(), 5_000)
    await delay(250)
    assert.equal(mainWin.isVisible(), false, 'Background main window must STAY HIDDEN after hiding JSON plugin')
    report.scenarios.hideWhenFocusedCursorInside = {
      shortcut: 'Alt+Shift+J',
      cursorInside: insideJsonPt,
      jsonVisibleAfterHide: jsonWin.isVisible(),
      mainWindowVisible: mainWin.isVisible()
    }

    // === SCENARIO D: Clipboard History 18px spawn offset + rapid repeat shortcut hide without moving mouse ===
    activateExternalAppMac('Finder')
    await delay(300)
    moveCursorMac(600, 260)
    await delay(120)
    const clipCursor = screen.getCursorScreenPoint()
    triggerShortcut('Alt+Shift+C')
    const clipWin = await waitFor('visible focused Clipboard History window', () =>
      BrowserWindow.getAllWindows().find(
        (w) => !w.isDestroyed() && w.id !== mainWin.id && w.isVisible() && w.isFocused() && w.getTitle().includes('剪贴板')
      )
    )
    const clipBounds = clipWin.getBounds()
    const spawnOffsetY = clipBounds.y - clipCursor.y
    assert.ok(
      Math.abs(spawnOffsetY - 18) <= 4,
      `Expected Clipboard History ~18px spawn Y offset below cursor ${clipCursor.y}, got bounds.y=${clipBounds.y} (offset=${spawnOffsetY})`
    )
    assert.equal(mainWin.isVisible(), false, 'Main window must remain hidden when opening Clipboard History')

    // Rapid repeat shortcut WITHOUT moving cursor (cursor sits 18px above top edge -> within 28px focusedCursorMargin!)
    await delay(200)
    triggerShortcut('Alt+Shift+C')
    await waitFor('Clipboard History hidden on repeat shortcut with 18px offset', () => !clipWin.isVisible(), 5_000)
    await delay(200)
    assert.equal(mainWin.isVisible(), false, 'Main window must remain hidden after hiding Clipboard History')
    report.scenarios.clipboard18pxOffset = {
      shortcut: 'Alt+Shift+C',
      cursor: clipCursor,
      bounds: clipBounds,
      spawnOffsetY,
      hiddenOnRepeatWithoutMovingCursor: !clipWin.isVisible(),
      mainWindowVisible: mainWin.isVisible()
    }

    // === SCENARIO E: Compact desktop widget first repeat shortcut EXPANDS before hiding ===
    activateExternalAppMac('Finder')
    await delay(300)
    triggerShortcut('Alt+Shift+Space')
    const widgetWin = await waitFor('visible desktop widget', () =>
      BrowserWindow.getAllWindows().find(
        (w) => !w.isDestroyed() && w.webContents.getURL().includes('#widget') && w.isVisible()
      )
    )
    await waitFor('widget collapse button ready', () =>
      widgetWin.webContents.executeJavaScript(`Boolean(document.querySelector('[aria-label="缩成迷你条"]'))`)
    )
    // Collapse widget into compact bar via its real UI button
    await widgetWin.webContents.executeJavaScript(`document.querySelector('[aria-label="缩成迷你条"]')?.click()`)
    await waitFor('widget collapsed to compact height <= 120', () => widgetWin.isVisible() && widgetWin.getBounds().height <= 120, 5_000)
    const compactBounds = widgetWin.getBounds()
    assert.ok(compactBounds.height <= 120, `Expected compact widget height <= 120, got ${compactBounds.height}`)

    // Move cursor inside compact widget & press SAME shortcut -> MUST expand first, NOT hide!
    const insideCompactPt = {
      x: Math.round(compactBounds.x + compactBounds.width / 2),
      y: Math.round(compactBounds.y + compactBounds.height / 2)
    }
    moveCursorMac(insideCompactPt.x, insideCompactPt.y)
    await delay(120)
    triggerShortcut('Alt+Shift+Space')
    await waitFor('compact widget expanded height > 300', () => widgetWin.isVisible() && widgetWin.getBounds().height > 300, 5_000)
    const expandedBounds = widgetWin.getBounds()
    assert.equal(widgetWin.isVisible(), true, 'Compact widget must expand on first repeat shortcut, not hide')

    // Move cursor inside expanded widget & press SAME shortcut a 2nd time -> NOW hides!
    const insideExpandedPt = {
      x: Math.round(expandedBounds.x + expandedBounds.width / 2),
      y: Math.round(expandedBounds.y + expandedBounds.height / 2)
    }
    moveCursorMac(insideExpandedPt.x, insideExpandedPt.y)
    await delay(120)
    triggerShortcut('Alt+Shift+Space')
    await waitFor('expanded widget hidden on second repeat shortcut', () => !widgetWin.isVisible(), 5_000)
    await delay(200)
    assert.equal(mainWin.isVisible(), false, 'Main window must remain hidden after widget hide')
    report.scenarios.compactWidgetExpandBeforeHide = {
      shortcut: 'Alt+Shift+Space',
      compactBounds,
      expandedBounds,
      expandedOnFirstRepeat: expandedBounds.height > 300,
      hiddenOnSecondRepeat: !widgetWin.isVisible(),
      mainWindowVisible: mainWin.isVisible()
    }

    if (ARTIFACT_OUT) {
      fs.writeFileSync(path.join(ARTIFACT_OUT, 'shortcuts_report.json'), JSON.stringify(report, null, 2))
    }
    console.log('Desktop global shortcut & window ergonomics acceptance PASSED:')
    console.log(JSON.stringify(report, null, 2))
  } finally {
    // Always restore user's original cursor position
    try {
      moveCursorMac(origCursor.x, origCursor.y)
    } catch {}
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

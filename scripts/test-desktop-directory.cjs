const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const entry = path.join(__dirname, '../out/main/index.js')

function run() {
  assert.ok(fs.existsSync(entry), 'Run npm run build before the desktop directory test.')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-directory-test-'))
  try {
    const userData = path.join(root, 'profile')
    const vault = path.join(root, 'vault')
    fs.mkdirSync(userData)
    fs.mkdirSync(vault)
    fs.writeFileSync(path.join(userData, 'markvault-config.json'), JSON.stringify({ currentVaultPath: vault }))
    fs.writeFileSync(path.join(userData, 'clipboard-history.json'), JSON.stringify({ monitoring: false }))
    const env = { ...process.env, MARKVAULT_DIRECTORY_TEST_PROFILE: userData }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ELECTRON_RENDERER_URL
    const result = spawnSync(require('electron'), [__filename], {
      env,
      stdio: 'inherit',
      timeout: 60_000
    })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

async function waitFor(label, getValue) {
  const deadline = Date.now() + 8_000
  while (Date.now() < deadline) {
    const result = await getValue()
    if (result) return result
    await delay(40)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

async function testDirectory(BrowserWindow) {
  const win = await waitFor('workspace window', () =>
    BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('#workspace'))
  )
  const page = win.webContents
  const evaluate = (fn, ...args) => page.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true)
  const exists = (selector) => waitFor(selector, () => evaluate((sel) => Boolean(document.querySelector(sel)), selector))
  const dispatch = (type, params) => page.debugger.sendCommand(type, params)

  page.debugger.attach()
  await dispatch('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
  })
  await exists('[aria-label="文件目录"]')
  const { parent, child } = await evaluate(async () => {
    const parent = await window.api.createFolder('笔记整理', null)
    const child = await window.api.createFolder('工作流', parent.id)
    await window.api.createNote({ folderId: child.id, title: '子目录笔记' })
    for (let index = 0; index < 112; index++) {
      await window.api.createNote({ folderId: parent.id, title: `测试笔记 ${index + 1}` })
    }
    // Exercise folder input with the introductory guides already viewed.
    for (const id of ['home', 'library.all', 'library.tree', 'editor.empty']) {
      localStorage.setItem(`mv:pageGuideSeen:${id}`, '1')
    }
    return { parent: parent.id, child: child.id }
  })
  const loaded = new Promise((resolve) => page.once('did-finish-load', resolve))
  page.reload()
  await loaded
  await exists('[aria-label="文件目录"]')
  await exists('.mv-home-list-row')
  await evaluate(() => document.querySelector('[aria-label="文件目录"]').click())

  const parentRow = `[data-folder-id="${parent}"]`
  const childRow = `[data-folder-id="${child}"]`
  const toggle = (row, expanded) => `${row} [data-folder-toggle][aria-expanded="${expanded}"]`

  async function clickAt(selector, text) {
    const bounds = await waitFor(text ?? selector, () => evaluate((sel, value) => {
      const row = document.querySelector(sel)
      const target = value ? [...(row?.querySelectorAll('span') ?? [])].find((el) => el.textContent.trim() === value) : row
      if (!target || target.closest('[inert]')) return false
      const rect = target.getBoundingClientRect()
      const x = rect.left + rect.width / 2
      const y = rect.top + rect.height / 2
      return row.contains(document.elementFromPoint(x, y)) && { x, y }
    }, selector, text ?? null))
    await dispatch('Input.dispatchMouseEvent', { type: 'mouseMoved', ...bounds })
    for (const type of ['mousePressed', 'mouseReleased']) {
      await dispatch('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...bounds })
    }
  }

  await exists(toggle(parentRow, true))
  await waitFor('113 count badge', () => evaluate(
    (sel) => [...(document.querySelector(sel)?.querySelectorAll('span') ?? [])].some((el) => el.textContent.trim() === '113'),
    parentRow
  ))
  await clickAt(parentRow, '笔记整理')
  await exists(toggle(parentRow, false))
  assert.equal(await evaluate((selector) => Boolean(document.querySelector(selector)), childRow), false)
  await clickAt(parentRow, '笔记整理')
  await exists(toggle(parentRow, true))

  await evaluate((selector) => document.querySelector(selector).focus(), toggle(childRow, true))
  for (const type of ['rawKeyDown', 'keyUp']) {
    await dispatch('Input.dispatchKeyEvent', { type, key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 })
  }
  await exists(toggle(childRow, false))
  await exists(toggle(parentRow, true))

  // Hover the parent folder row first so the right-edge quick actions become interactive.
  const hoverBounds = await waitFor('parent row hover target', () => evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return false
    const rect = el.getBoundingClientRect()
    return { x: rect.left + Math.min(48, rect.width / 3), y: rect.top + rect.height / 2 }
  }, parentRow))
  await dispatch('Input.dispatchMouseEvent', { type: 'mouseMoved', ...hoverBounds })
  await clickAt(`${parentRow} [aria-label="更多文件夹操作"]`)
  await exists('[role="menuitem"][aria-label="重命名文件夹"]')
  await exists(toggle(parentRow, true))
  console.log('Desktop directory regression passed (113 notes, keyboard focus, independent folder menu).')
}

if (!process.versions.electron) {
  run()
} else {
  const { app, BrowserWindow, clipboard, globalShortcut, nativeImage } = require('electron')
  const profile = process.env.MARKVAULT_DIRECTORY_TEST_PROFILE
  assert.ok(profile, 'Start the test with npm run test:desktop:directory.')
  app.setName('MarkVault Directory Test')
  app.setPath('userData', profile)
  app.on('browser-window-created', (_event, win) => {
    win.show = () => {}
    win.focus = () => {}
    win.webContents.setBackgroundThrottling(false)
  })
  clipboard.readText = () => ''
  clipboard.readHTML = () => ''
  clipboard.readImage = () => nativeImage.createEmpty()
  clipboard.availableFormats = () => []
  clipboard.has = () => false
  globalShortcut.register = () => true
  require(entry)
  app.whenReady().then(async () => {
    await app.dock?.hide()
    await testDirectory(BrowserWindow)
    app.quit()
  }).catch((error) => {
    console.error(error)
    app.exit(1)
  })
}

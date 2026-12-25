import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ConfigStore, type SecretCryptoAdapter } from '../src/main/core/configStore'
import { PluginStore } from '../src/main/plugins/pluginStore'
import {
  buildFillCredentialScript,
  buildInstallCredentialWatcherScript
} from '../src/main/plugins/webToolCredentialScripts'
import { PLUGIN_WORKBENCH_GUIDE } from '../src/renderer/src/data/pageGuides'

const ROOT = path.resolve(__dirname, '..')
const tempDirs: string[] = []

function makeTempDir(prefix = 'mv-wb-feat-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

const mockCrypto: SecretCryptoAdapter = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`ENC::${plain}`, 'utf8').toString('base64'),
  decrypt: (b64) => {
    const raw = Buffer.from(b64, 'base64').toString('utf8')
    if (!raw.startsWith('ENC::')) throw new Error('bad cipher')
    return raw.slice(5)
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('PluginStore custom categories & per-plugin repeat-shortcut behavior', () => {
  it('supports creating, renaming, deleting custom categories and assigning plugins across restarts', () => {
    const dir = makeTempDir('mv-cats-')
    const store1 = new PluginStore(dir)

    // Built-in reserved names are rejected
    expect(() => store1.createCustomCategory('开发')).toThrow(/默认分类名/)
    expect(() => store1.createCustomCategory('   ')).toThrow(/1-20/)

    const { category: erp } = store1.createCustomCategory('ERP / 内部系统')
    const { category: daily } = store1.createCustomCategory('日常高频')
    expect(() => store1.createCustomCategory('日常高频')).toThrow(/已存在/)

    // Assign single plugin to multiple custom categories
    store1.setPluginCustomCategories('builtin.json-workbench', [erp.id, daily.id])
    // Batch-assign plugins to a custom category
    store1.setCustomCategoryPlugins(daily.id, ['builtin.json-workbench', 'builtin.sql-escape'])

    // Rename category
    const renamed = store1.renameCustomCategory(erp.id, '企业系统')
    expect(renamed.find((c) => c.id === erp.id)?.name).toBe('企业系统')

    // Reload from disk
    const store2 = new PluginStore(dir)
    expect(store2.listCustomCategories().map((c) => c.name)).toEqual(['企业系统', '日常高频'])
    const jsonPlugin = store2.listPlugins().find((p) => p.manifest.id === 'builtin.json-workbench')!
    const sqlPlugin = store2.listPlugins().find((p) => p.manifest.id === 'builtin.sql-escape')!
    expect(jsonPlugin.customCategories).toEqual([erp.id, daily.id])
    expect(sqlPlugin.customCategories).toEqual([daily.id])

    // Deleting a custom category cleans memberships without removing plugins
    const afterDelete = store2.deleteCustomCategory(erp.id)
    expect(afterDelete.categories.map((c) => c.id)).toEqual([daily.id])
    expect(
      afterDelete.plugins.find((p) => p.manifest.id === 'builtin.json-workbench')?.customCategories
    ).toEqual([daily.id])
  })

  it('persists per-plugin repeatShortcutBehavior (close vs minimize) across reloads', () => {
    const dir = makeTempDir('mv-repeat-behavior-')
    const store1 = new PluginStore(dir)

    expect(store1.getRepeatShortcutBehavior('builtin.json-workbench')).toBe('close')
    store1.setPluginState('builtin.json-workbench', { repeatShortcutBehavior: 'minimize' })
    expect(store1.getRepeatShortcutBehavior('builtin.json-workbench')).toBe('minimize')

    const store2 = new PluginStore(dir)
    const reloaded = store2.listPlugins().find((p) => p.manifest.id === 'builtin.json-workbench')!
    expect(reloaded.repeatShortcutBehavior).toBe('minimize')
    expect(reloaded.enabled).toBe(true)
    expect(reloaded.pinned).toBe(true)

    store2.setPluginState('builtin.json-workbench', { repeatShortcutBehavior: 'close' })
    expect(new PluginStore(dir).getRepeatShortcutBehavior('builtin.json-workbench')).toBe('close')
  })
})

describe('ConfigStore OS-encrypted online web-tool credentials', () => {
  it('encrypts passwords on disk, enforces strict origin matching, supports multi-account & autofill', () => {
    const dir = makeTempDir('mv-web-creds-')
    const store1 = new ConfigStore(dir, mockCrypto)

    const { saved } = store1.upsertWebToolCredential({
      pluginId: 'custom.scm',
      origin: 'https://scm.example.com/login?next=/home',
      label: '生产账号',
      username: 'alice@example.com',
      password: 'SuperSecret!#123',
      autoFill: true
    })
    expect(saved.origin).toBe('https://scm.example.com')
    expect(saved.hasPassword).toBe(true)
    expect(saved.autoFill).toBe(true)

    // Disk file must NEVER contain plaintext password
    const rawDisk = fs.readFileSync(path.join(dir, 'markvault-config.json'), 'utf8')
    expect(rawDisk).not.toContain('SuperSecret!#123')

    // Reload from disk and verify decryption & strict origin isolation
    const store2 = new ConfigStore(dir, mockCrypto)
    expect(store2.listWebToolCredentials('custom.scm', 'https://scm.example.com')).toHaveLength(1)
    expect(store2.listWebToolCredentials('custom.scm', 'https://evil.example.com')).toHaveLength(0)

    const autoFill = store2.findAutoFillWebToolCredential('custom.scm', 'https://scm.example.com')
    expect(autoFill).toMatchObject({
      username: 'alice@example.com',
      password: 'SuperSecret!#123'
    })
    expect(store2.findAutoFillWebToolCredential('custom.scm', 'https://other.example.com')).toBeNull()

    expect(
      store2.hasMatchingWebToolCredential(
        'custom.scm',
        'https://scm.example.com',
        'alice@example.com',
        'SuperSecret!#123'
      )
    ).toEqual({ matched: true, existingId: saved.id })

    // Updating autoFill without passing password preserves encrypted password
    store2.upsertWebToolCredential({
      id: saved.id,
      pluginId: 'custom.scm',
      origin: 'https://scm.example.com',
      label: '主生产账号',
      username: 'alice@example.com',
      autoFill: false
    })
    expect(store2.findAutoFillWebToolCredential('custom.scm', 'https://scm.example.com')).toBeNull()
    expect(store2.getDecryptedWebToolCredential(saved.id)?.password).toBe('SuperSecret!#123')
    expect(store2.listWebToolCredentials('custom.scm', 'https://scm.example.com')[0]?.label).toBe('主生产账号')

    // Adding a second account with autoFill=true keeps autoFill mutually exclusive per (pluginId, origin)
    store2.upsertWebToolCredential({
      id: saved.id,
      pluginId: 'custom.scm',
      origin: 'https://scm.example.com',
      username: 'alice@example.com',
      autoFill: true
    })
    const { saved: second, credentials: afterSecond } = store2.upsertWebToolCredential({
      pluginId: 'custom.scm',
      origin: 'https://scm.example.com',
      label: '测试账号',
      username: 'bob@example.com',
      password: 'BobSecret#456',
      autoFill: true
    })
    expect(afterSecond.find((c) => c.id === second.id)?.autoFill).toBe(true)
    expect(afterSecond.find((c) => c.id === saved.id)?.autoFill).toBe(false)
    expect(store2.findAutoFillWebToolCredential('custom.scm', 'https://scm.example.com')?.username).toBe('bob@example.com')

    // Rejects non-HTTP(S) origins
    expect(() =>
      store2.upsertWebToolCredential({
        pluginId: 'custom.local',
        origin: 'file:///Users/demo/login.html',
        username: 'u',
        password: 'p'
      })
    ).toThrow(/http:\/\/ 或 https:\/\//)

    // Supports password-only credentials (empty username, e.g. local lock screen)
    const { saved: pwdOnly } = store2.upsertWebToolCredential({
      pluginId: 'custom.local-lock',
      origin: 'http://127.0.0.1:18790/',
      username: '',
      password: 'LockPassword!99',
      autoFill: true
    })
    expect(pwdOnly.username).toBe('')
    expect(store2.findAutoFillWebToolCredential('custom.local-lock', 'http://127.0.0.1:18790')?.password).toBe('LockPassword!99')
    expect(store2.getDecryptedWebToolCredentialDetailed(pwdOnly.id).ok).toBe(true)

    // Reports decrypt failure distinctly instead of generic null
    const badStore = new ConfigStore(dir, {
      isAvailable: () => true,
      encrypt: (p) => p,
      decrypt: () => { throw new Error('keychain locked') }
    })
    expect(badStore.getDecryptedWebToolCredentialDetailed(pwdOnly.id)).toMatchObject({
      ok: false,
      reason: 'decrypt-failed'
    })

    // Clear all credentials for plugin on uninstall also cleans keepAlive IDs
    store2.setWebToolKeepAlive('custom.scm', true)
    store2.clearWebToolCredentialsForPlugin('custom.scm')
    const afterClear = new ConfigStore(dir, mockCrypto)
    expect(afterClear.listWebToolCredentials('custom.scm')).toEqual([])
    expect(afterClear.isWebToolKeepAlive('custom.scm')).toBe(false)
  })

  it('refuses to persist passwords in plaintext when OS secure storage is unavailable', () => {
    const dir = makeTempDir('mv-web-creds-no-os-')
    const store = new ConfigStore(dir)
    expect(() =>
      store.upsertWebToolCredential({
        pluginId: 'custom.scm',
        origin: 'https://scm.example.com',
        username: 'alice',
        password: 'secret'
      })
    ).toThrow(/系统安全存储不可用/)
  })

  it('generates safely escaped isolated-world autofill & watcher scripts with SPA/framework/decoy guards', () => {
    const fill = buildFillCredentialScript('user"name', "p'w\\d\n</script>", true)
    expect(fill).toContain(JSON.stringify('user"name'))
    expect(fill).toContain(JSON.stringify("p'w\\d\n</script>"))
    expect(fill).toContain("execCommand('insertText'")
    expect(fill).toContain('InputEvent')
    expect(fill).toContain('__mvIsClippedToZero')
    expect(fill).toContain('different-user-typed')
    expect(fill).toContain('preventScroll: true')
    expect(() => new Function(fill)).not.toThrow()

    const watcher = buildInstallCredentialWatcherScript()
    expect(watcher).toContain('isNonSubmitControl')
    expect(() => new Function(watcher)).not.toThrow()

    const viewSrc = fs.readFileSync(path.join(ROOT, 'src/main/plugins/webToolView.ts'), 'utf8')
    expect(viewSrc).toContain('resetAutoFillState()')
    expect(viewSrc).toContain('this.lastInPageUrl')
    expect(viewSrc).toMatch(/did-finish-load'[\s\S]*?scheduleCredentialHooks/)

    const modalSrc = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/WebToolPluginModal.tsx'),
      'utf8'
    )
    expect(modalSrc).toContain('startEditCredential')
    expect(modalSrc).toContain('closeCredentialPanel')
    expect(modalSrc).toContain('hostEnhancementRef.current.credOpen')
  })
})

describe('Workbench 6-col layout, guide, Plugin Center Home button & wiring regressions', () => {
  it('configures 6-column workbench grid, non-autoStart workbench guide, Plugin Center Home button, and repeat-shortcut minimize wiring', () => {
    const css = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/home/HomePluginBoard.css'),
      'utf8'
    )
    expect(css).toContain('repeat(6, minmax(0, 1fr))')

    const board = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/home/HomePluginBoard.tsx'),
      'utf8'
    )
    expect(board).toContain('if (width >= 960) return 6')
    expect(board).toContain('PLUGIN_WORKBENCH_GUIDE')
    expect(board).toContain('text="操作指引"')
    expect(board).toContain('PluginCategoryManagerDialog')

    expect(PLUGIN_WORKBENCH_GUIDE.autoStart).toBeUndefined()
    expect(PLUGIN_WORKBENCH_GUIDE.items.length).toBeGreaterThanOrEqual(4)

    const center = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/PluginCenterModal.tsx'),
      'utf8'
    )
    expect(center).toContain('回到首页')
    expect(center).toContain('openHomeWindow')

    const menu = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/PluginCardInteractions.tsx'),
      'utf8'
    )
    expect(menu).toContain('二次按快捷键')
    expect(menu).toContain('最小化窗口')
    expect(menu).toContain('关闭插件')
    expect(menu).toContain('自定义分类')

    const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main/index.ts'), 'utf8')
    expect(mainSrc).toContain('function dismissStandalonePluginOnRepeatShortcut(')
    expect(mainSrc).toContain('function minimizeStandalonePluginWindow(')
    expect(mainSrc).toContain("handle('app:open-home'")
    expect(mainSrc).toContain("handle('web-tool:fill-credential'")

    const modalSrc = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/WebToolPluginModal.tsx'),
      'utf8'
    )
    expect(modalSrc).toContain('data-web-tool-credentials')
    expect(modalSrc).toContain('data-web-tool-credential-prompt')
  })

  it('supports atomic batch plugin actions (pin, enable/disable, repeat behavior, custom categories, safe uninstall)', () => {
    const dir = makeTempDir('mv-batch-')
    const store = new PluginStore(dir)
    const { category: work } = store.createCustomCategory('工作高频')

    // Install two external web-tool plugins alongside built-ins
    store.installManifest({
      id: 'custom.erp-a',
      name: 'ERP A',
      version: '1.0.0',
      author: 'test',
      description: 'ERP A',
      icon: 'sparkles',
      category: 'developer',
      kind: 'web-tool',
      webUrl: 'https://erp-a.example.com'
    })
    store.installManifest({
      id: 'custom.erp-b',
      name: 'ERP B',
      version: '1.0.0',
      author: 'test',
      description: 'ERP B',
      icon: 'sparkles',
      category: 'developer',
      kind: 'web-tool',
      webUrl: 'https://erp-b.example.com'
    })

    const targets = ['builtin.json-workbench', 'custom.erp-a', 'custom.erp-b']

    const unpinRes = store.batchPluginAction(targets, { type: 'unpin' })
    expect(unpinRes.affected).toBe(3)
    expect(unpinRes.plugins.filter((p) => targets.includes(p.manifest.id)).every((p) => !p.pinned)).toBe(true)

    const pinRes = store.batchPluginAction(targets, { type: 'pin' })
    expect(pinRes.affected).toBe(3)

    const behaviorRes = store.batchPluginAction(targets, {
      type: 'set-repeat-behavior',
      behavior: 'minimize'
    })
    expect(behaviorRes.affected).toBe(3)
    expect(store.getRepeatShortcutBehavior('custom.erp-a')).toBe('minimize')

    const addCatRes = store.batchPluginAction(targets, {
      type: 'add-category',
      categoryId: work.id
    })
    expect(addCatRes.affected).toBe(3)
    expect(
      store.listPlugins().find((p) => p.manifest.id === 'custom.erp-b')?.customCategories
    ).toEqual([work.id])

    const removeCatRes = store.batchPluginAction(['custom.erp-b'], {
      type: 'remove-category',
      categoryId: work.id
    })
    expect(removeCatRes.affected).toBe(1)
    expect(
      store.listPlugins().find((p) => p.manifest.id === 'custom.erp-b')?.customCategories
    ).toEqual([])

    const disableRes = store.batchPluginAction(['custom.erp-a', 'custom.erp-b'], { type: 'disable' })
    expect(disableRes.affected).toBe(2)
    expect(store.isPluginEnabled('custom.erp-a')).toBe(false)

    const enableRes = store.batchPluginAction(['custom.erp-a'], { type: 'enable' })
    expect(enableRes.affected).toBe(1)
    expect(store.isPluginEnabled('custom.erp-a')).toBe(true)

    // Batch uninstall must remove external plugins while safely skipping core built-ins
    const uninstallRes = store.batchPluginAction(targets, { type: 'uninstall' })
    expect(uninstallRes.affected).toBe(2)
    expect(uninstallRes.skipped).toBe(1)
    expect(uninstallRes.uninstalledIds?.sort()).toEqual(['custom.erp-a', 'custom.erp-b'])

    const reloaded = new PluginStore(dir).listPlugins()
    expect(reloaded.some((p) => p.manifest.id === 'builtin.json-workbench')).toBe(true)
    expect(reloaded.some((p) => p.manifest.id === 'custom.erp-a')).toBe(false)
    expect(reloaded.some((p) => p.manifest.id === 'custom.erp-b')).toBe(false)
  })

  it('wires workbench uninstall, batch selection in workbench & center, primary auto-focused market search, and folder search prefs', () => {
    const interactions = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/PluginCardInteractions.tsx'),
      'utf8'
    )
    expect(interactions).toContain('!plugin.builtin && onUninstallPlugin')
    expect(interactions).toContain('label="卸载插件"')

    const appSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/App.tsx'), 'utf8')
    expect(appSrc).toContain('onUninstallPlugin: handleUninstallPlugin')
    expect(appSrc).toContain('onBatchPluginAction: handleBatchPluginAction')

    const boardSrc = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/home/HomePluginBoard.tsx'),
      'utf8'
    )
    expect(boardSrc).toContain('PluginBatchActionBar')
    expect(boardSrc).toContain('aria-label="批量管理插件"')

    const centerSrc = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/PluginCenterModal.tsx'),
      'utf8'
    )
    expect(centerSrc).toContain('PluginBatchActionBar')
    expect(centerSrc).toContain('批量管理')
    expect(centerSrc).toContain('catalogSearchRef.current?.focus')
    // Primary market search must appear ABOVE the collapsible URL installer toggle
    const primarySearchIdx = centerSrc.indexOf('data-catalog-primary-search')
    const urlToggleIdx = centerSrc.indexOf('data-guide-target="catalog-url-toggle"')
    expect(primarySearchIdx).toBeGreaterThan(-1)
    expect(urlToggleIdx).toBeGreaterThan(primarySearchIdx)

    const folderSearchSrc = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/workbench/FolderSearchTool.tsx'),
      'utf8'
    )
    expect(folderSearchSrc).toContain('mv:folderSearch:lastDir')
    expect(folderSearchSrc).toContain('mv:folderSearch:rememberLastDir')
    expect(folderSearchSrc).toContain('mv:folderSearch:showFileSize')
    expect(folderSearchSrc).toContain('显示文件大小')
    expect(folderSearchSrc).toContain('记忆上次文件夹')
    expect(folderSearchSrc).toContain('prewarmFolderSearchScope')
  })

  it('enforces low-latency standalone plugin launch invariants (parallel cold boot, balanced hover prewarm, atomic standby switch, frame-0 WebTool layout)', () => {
    const rendererMainSrc = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/main.tsx'),
      'utf8'
    )
    expect(rendererMainSrc).not.toMatch(/getPluginWindowInitState|prefetchPluginInitState/)
    expect(rendererMainSrc).toContain('preloadPluginChunk(initialPluginId, initialPluginKind)')

    const hostSrc = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/StandalonePluginHost.tsx'),
      'utf8'
    )
    expect(hostSrc).toMatch(/useLayoutEffect\(\(\) => \{\s+const offSwitch = window\.api\.onPluginWindowSwitch/)
    expect(hostSrc).toContain('initRequest.current ??= window.api.getPluginWindowInitState()')
    expect(hostSrc).toContain('onPluginWindowPrewarmChunk')
    expect(hostSrc).toContain('if (typeof nextRevealRevision === \'number\')')
    expect(hostSrc).toContain('if (centerModule || !isPluginCenter) return')

    const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main/index.ts'), 'utf8')
    const opening = mainSrc.slice(mainSrc.indexOf('function openStandalonePluginWindow('), mainSrc.indexOf('function getCursorScreenPointSafe('))
    const claim = opening.slice(opening.indexOf('const standby ='), opening.indexOf('  reserveStandalonePluginSlot()'))
    expect(claim).toContain('if (standby && !standby.win.isDestroyed())')
    expect(claim).not.toContain('webContents.isLoading()')
    expect(claim).toMatch(/if \(standby\.standbyMounted\) \{[^}]*deliverStandalonePluginInitialText\(standby\)[^}]*deliverStandalonePluginHandoff\(standby\)[^}]*send\('plugin-window:switch', pluginId, standby\.revealRevision\)[^}]*deliverStandalonePluginEdit\(standby\)/)
    const intent = mainSrc.slice(mainSrc.indexOf('function prewarmPluginOnIntent('), mainSrc.indexOf('function refreshFrequentPluginWindows('))
    expect(intent).toContain("standby.win.webContents.send('plugin-window:prewarm-chunk', normalized, kind ?? null)")
    expect(intent).toMatch(/isWebToolPlugin\(normalized\)\) \{\s+return/)
    expect(intent.indexOf('isWebToolPlugin(normalized)')).toBeLessThan(intent.indexOf('plugin-window:prewarm-chunk'))
    expect(mainSrc).toContain("if (pluginKind) params.set('kind', pluginKind)")
    expect(mainSrc).toContain("manifest?.kind === 'web-tool' && manifest.aiAppGenerated ? 'offline-app' : manifest?.kind")
    const preload = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/pluginPreload.ts'), 'utf8')
    expect(preload).toMatch(/if \(kind === 'offline-app'\) \{\s+trigger\(import\('\.\/OfflineAppPluginModal'\)\)\s+return/)
    expect(preload).toMatch(/if \(kind === 'web-tool'\) \{\s+trigger\(import\('\.\/WebToolPluginModal'\)\)\s+return/)
    expect(mainSrc).toContain('setImmediate(() => recordPluginOpen(pluginId))')
    expect(mainSrc).toContain('scheduleStandbyShellReplenish(600)')

    const webToolModalSrc = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/WebToolPluginModal.tsx'),
      'utf8'
    )
    expect(webToolModalSrc).toContain(
      "document.body.querySelector('[data-page-guide], .mv-portal-menu, [aria-modal=\"true\"]')"
    )

    const cardInteractionsSrc = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/PluginCardInteractions.tsx'),
      'utf8'
    )
    expect(cardInteractionsSrc).toContain('onPointerDown(event)')
    expect(cardInteractionsSrc).toContain('prewarmNow(id)')
  })
})

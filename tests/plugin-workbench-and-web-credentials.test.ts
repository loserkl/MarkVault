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
      username: 'alice@example.com',
      autoFill: false
    })
    expect(store2.findAutoFillWebToolCredential('custom.scm', 'https://scm.example.com')).toBeNull()
    expect(store2.getDecryptedWebToolCredential(saved.id)?.password).toBe('SuperSecret!#123')

    // Rejects non-HTTP(S) origins
    expect(() =>
      store2.upsertWebToolCredential({
        pluginId: 'custom.local',
        origin: 'file:///Users/demo/login.html',
        username: 'u',
        password: 'p'
      })
    ).toThrow(/http:\/\/ 或 https:\/\//)

    // Clear all credentials for plugin on uninstall
    store2.clearWebToolCredentialsForPlugin('custom.scm')
    expect(new ConfigStore(dir, mockCrypto).listWebToolCredentials('custom.scm')).toEqual([])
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

  it('generates safely escaped isolated-world autofill & watcher scripts', () => {
    const fill = buildFillCredentialScript('user"name', "p'w\\d\n</script>", true)
    expect(fill).toContain(JSON.stringify('user"name'))
    expect(fill).toContain(JSON.stringify("p'w\\d\n</script>"))
    expect(() => new Function(fill)).not.toThrow()
    expect(() => new Function(buildInstallCredentialWatcherScript())).not.toThrow()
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
})

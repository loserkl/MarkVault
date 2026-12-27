import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WORKBENCH_PLUGIN_MANIFESTS } from '../src/shared/workbenchPlugins'
import {
  BUILTIN_PLUGIN_MANIFESTS,
  DEFAULT_INSTALLED_BUILTIN_IDS,
  normalizeRemotePluginUrl,
  parseBoopOrJsScriptToManifest,
  PluginStore,
  validateExternalManifest
} from '../src/main/plugins/pluginStore'
import {
  DEFAULT_SQL_ESCAPE_OPTIONS,
  reverseExtractSqlIn,
  transformColumnToSql
} from '../src/renderer/src/utils/sqlEscapeTool'
import {
  executeSandboxedScriptPlugin,
  executeTransformPlugin,
  OFFICIAL_PLUGIN_CATALOG
} from '../src/renderer/src/utils/pluginRuntime'
import { OPTIONAL_WORKBENCH_CATALOG } from '../src/renderer/src/utils/officialPluginCatalog'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-plugin-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Built-in SQL IN / Excel Column Escape Plugin', () => {
  it('converts copied Excel column to SQL IN string list with dedupe, trimming, and SQL single-quote escaping', () => {
    const excelPaste = "SO2026001\nSO2026002\n  SO2026002  \nO'Brien-003\n\nSO2026004"
    const res = transformColumnToSql(excelPaste, {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      preset: 'sql-in-str',
      dedupe: true,
      quoteEscapeStyle: 'double'
    })

    expect(res.rawCount).toBe(5)
    expect(res.removedDuplicates).toBe(1)
    expect(res.items).toEqual(['SO2026001', 'SO2026002', "O'Brien-003", 'SO2026004'])
    expect(res.output).toBe("('SO2026001', 'SO2026002', 'O''Brien-003', 'SO2026004')")
  })

  it('supports WHERE col IN with Oracle/MySQL batch chunking (OR split) and multi-column Excel TSV extraction', () => {
    const multiColExcel = [
      '单据编号\t仓库编码',
      'B001\tWH1',
      'B002\tWH2',
      'B003\tWH1',
      'B004\tWH3',
      'B005\tWH2'
    ].join('\n')

    const res = transformColumnToSql(multiColExcel, {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      preset: 'where-in-str',
      columnIndex: 0,
      skipHeaderRow: true,
      columnName: 'bill_no',
      chunkSize: 2
    })

    expect(res.detectedColumns).toBe(2)
    expect(res.items).toEqual(['B001', 'B002', 'B003', 'B004', 'B005'])
    expect(res.batches).toHaveLength(3)
    expect(res.output).toBe(
      "WHERE (\n  bill_no IN ('B001', 'B002')\n  OR bill_no IN ('B003', 'B004')\n  OR bill_no IN ('B005')\n)"
    )

    const col2 = transformColumnToSql(multiColExcel, {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      preset: 'sql-in-str',
      columnIndex: 1,
      skipHeaderRow: true,
      dedupe: true
    })
    expect(col2.items).toEqual(['WH1', 'WH2', 'WH3'])
    expect(col2.output).toBe("('WH1', 'WH2', 'WH3')")
  })

  it('supports numeric IN, MySQL backslash escaping, and reverse extraction back to Excel lines', () => {
    const nums = transformColumnToSql('1001\n1002\n1003', {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      preset: 'sql-in-num'
    })
    expect(nums.output).toBe('(1001, 1002, 1003)')

    const mysql = transformColumnToSql("A'B\\C", {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      preset: 'sql-in-str',
      quoteEscapeStyle: 'backslash'
    })
    expect(mysql.output).toBe("('A\\'B\\\\C')")

    const reversed = reverseExtractSqlIn("WHERE bill_no IN ('SO001', 'O''Brien', 'SO003')")
    expect(reversed.items).toEqual(['SO001', "O'Brien", 'SO003'])
    expect(reversed.text).toBe("SO001\nO'Brien\nSO003")
  })
})

describe('Local & Online Plugin System (PluginStore, Boop Compatibility, Web Tools & Sandboxed Execution)', () => {
  it.each([
    { id: 'builtin.link-extract', category: 'text', icon: 'code' },
    { id: 'builtin.task-filter', category: 'text', icon: 'table' },
    { id: 'builtin.keep-awake', category: 'format', icon: 'coffee' },
    { id: 'builtin.life-progress', category: 'format', icon: 'hourglass' },
    { id: 'builtin.text-card', category: 'text', icon: 'quote' },
    { id: 'builtin.screenshot-beautifier', category: 'format', icon: 'image-plus' },
    { id: 'builtin.smart-ledger', category: 'data', icon: 'wallet' },
    { id: 'builtin.universal-box', category: 'data', icon: 'package' },
    { id: 'builtin.sticky-notes', category: 'text', icon: 'sticky-note' },
    { id: 'builtin.file-shelf', category: 'format', icon: 'inbox' },
    { id: 'builtin.screen-ruler', category: 'format', icon: 'ruler' },
    { id: 'builtin.window-manager', category: 'format', icon: 'layout-grid' },
    { id: 'builtin.wifi-password', category: 'format', icon: 'wifi' },
    { id: 'builtin.disk-analyzer', category: 'data', icon: 'hard-drive' }
  ])('lists and installs $id from Plugin Center without changing existing plugins', ({ id, category, icon }) => {
    const dir = makeTempDir()
    const store = new PluginStore(dir)
    const manifest = OPTIONAL_WORKBENCH_CATALOG.find((plugin) => plugin.id === id)
    expect(manifest).toMatchObject({ id, kind: 'builtin-ui', category, icon })
    const initial = store.listPlugins()
    expect(initial.map((plugin) => plugin.manifest.id)).toEqual(DEFAULT_INSTALLED_BUILTIN_IDS)
    expect(store.getPluginManifest(id)).toBeUndefined()
    const { installed, plugins } = store.installManifest(manifest!)
    expect(installed).toMatchObject({ manifest: { id, category, icon }, enabled: true })
    expect(plugins).toEqual([...initial, installed])
    const reloaded = new PluginStore(dir)
    expect(reloaded.isPluginEnabled(id)).toBe(true)
    expect(reloaded.listPlugins()).toEqual(plugins)
    expect(reloaded.uninstallPlugin(id)).toEqual(initial)
    expect(new PluginStore(dir).listPlugins()).toEqual(initial)
  })

  it('ignores retired optional plugins in saved lists and usage without removing private data', () => {
    const dir = makeTempDir()
    const retired = 'builtin.retired-tool'
    const kept = 'builtin.life-progress'
    const plugins = path.join(dir, 'plugins')
    const data = path.join(dir, 'plugin-data', 'retired-tool.json')
    fs.mkdirSync(plugins)
    fs.mkdirSync(path.dirname(data))
    fs.writeFileSync(data, '{"events":[1]}')
    fs.writeFileSync(path.join(plugins, 'state.json'), JSON.stringify({
      version: 1,
      installedOptionalBuiltins: [retired, kept],
      states: { [retired]: { enabled: true, pinned: true } },
      order: [retired, kept]
    }))
    fs.writeFileSync(path.join(plugins, 'usage.json'), JSON.stringify({ [retired]: 100 }))
    const store = new PluginStore(dir)
    expect(store.listPlugins().map(p => p.manifest.id)).toEqual([kept, ...DEFAULT_INSTALLED_BUILTIN_IDS])
    expect(store.isPluginEnabled(retired)).toBe(false)
    expect(store.getPluginUsage().frequentPluginIds).not.toContain(retired)
    expect(fs.readFileSync(data, 'utf8')).toBe('{"events":[1]}')
  })

  it('ships with 5 core builtin plugins installed and pinned by default, supports optional workbench install/uninstall & registries', () => {
    const dir = makeTempDir()
    const store = new PluginStore(dir)

    const initial = store.listPlugins()
    expect(initial.map((p) => p.manifest.id)).toEqual([
      'builtin.json-workbench',
      'builtin.clipboard-history',
      'builtin.sql-escape',
      'builtin.screenshot-pin',
      'builtin.dev-toolbox'
    ])
    expect(initial).toHaveLength(DEFAULT_INSTALLED_BUILTIN_IDS.length)
    expect(initial.every((p) => p.builtin && p.enabled && p.pinned)).toBe(true)

    // Optional workbench plugins are not installed by default, and can be installed/uninstalled on demand
    const optInstall = store.installManifest(
      WORKBENCH_PLUGIN_MANIFESTS.find((m) => m.id === 'builtin.api-client')!
    )
    expect(optInstall.installed.builtin).toBe(false)
    expect(optInstall.plugins).toHaveLength(DEFAULT_INSTALLED_BUILTIN_IDS.length + 1)
    expect(new PluginStore(dir).listPlugins().some((p) => p.manifest.id === 'builtin.api-client')).toBe(true)
    expect(store.uninstallPlugin('builtin.api-client')).toHaveLength(DEFAULT_INSTALLED_BUILTIN_IDS.length)

    // Toggle builtin plugin off & persist across new PluginStore instance
    store.setPluginState('builtin.json-workbench', { enabled: false, pinned: false })
    const reloaded = new PluginStore(dir).listPlugins()
    const jsonRec = reloaded.find((p) => p.manifest.id === 'builtin.json-workbench')!
    expect(jsonRec.enabled).toBe(false)
    expect(jsonRec.pinned).toBe(false)

    // Install external .mvplugin.json from disk
    const pkgPath = path.join(dir, 'sample.mvplugin.json')
    fs.writeFileSync(
      pkgPath,
      JSON.stringify({
        id: 'ext.custom-in',
        name: '自定义单号转义',
        shortName: '自定义IN',
        version: '1.0.0',
        author: 'Tester',
        description: '测试本地插件文件安装',
        icon: 'database',
        category: 'data',
        kind: 'transform',
        steps: [
          { op: 'trimLines' },
          { op: 'filterEmptyLines' },
          { op: 'wrapEachLine', prefix: "'", suffix: "'" },
          { op: 'joinLines', separator: ',', chunkPrefix: '(', chunkSuffix: ')' }
        ]
      }),
      'utf8'
    )
    const { installed, plugins } = store.installFromFile(pkgPath)
    expect(installed.builtin).toBe(false)
    expect(plugins).toHaveLength(DEFAULT_INSTALLED_BUILTIN_IDS.length + 1)

    // Install a community Boop .js script directly from disk
    const boopPath = path.join(dir, 'ReverseLines.js')
    fs.writeFileSync(
      boopPath,
      `/**\n{\n  "api": 1,\n  "name": "倒序排列行",\n  "description": "Boop 社区脚本兼容测试"\n}\n**/\nfunction main(state) { state.text = state.text.split('\\n').reverse().join('\\n'); }`,
      'utf8'
    )
    const boopInstall = store.installFromFile(boopPath)
    expect(boopInstall.installed.manifest.kind).toBe('script')
    expect(boopInstall.installed.manifest.name).toBe('倒序排列行')
    expect(boopInstall.plugins).toHaveLength(DEFAULT_INSTALLED_BUILTIN_IDS.length + 2)

    // Manage remote plugin registries
    const regs = store.addRegistry('团队插件源', 'https://github.com/org/repo/blob/main/registry.json')
    expect(regs).toHaveLength(1)
    expect(regs[0].url).toBe('https://raw.githubusercontent.com/org/repo/main/registry.json')
    expect(store.removeRegistry(regs[0].id)).toHaveLength(0)

    // Core built-in plugins cannot be uninstalled
    expect(() => store.uninstallPlugin('builtin.json-workbench')).toThrow(/内置插件不可卸载/)

    // External plugins uninstall cleanly
    expect(store.uninstallPlugin('ext.custom-in')).toHaveLength(DEFAULT_INSTALLED_BUILTIN_IDS.length + 1)
  })

  it('persists relative plugin moves without changing legacy state or prewarm priority', () => {
    const dir = makeTempDir()
    const [json, clipboard, sql, screenshot, toolbox] = DEFAULT_INSTALLED_BUILTIN_IDS
    const registry = { id: 'team', name: '团队插件源', url: 'https://example.com/plugins.json', addedAt: 1 }
    fs.mkdirSync(path.join(dir, 'plugins'))
    fs.writeFileSync(path.join(dir, 'plugins/state.json'), JSON.stringify({
      version: 1, states: { [clipboard]: { enabled: true, pinned: false } }, registries: [registry]
    }))
    const store = new PluginStore(dir)
    expect(store.listPlugins().map(({ manifest }) => manifest.id)).toEqual(DEFAULT_INSTALLED_BUILTIN_IDS)

    store.movePlugin({ id: toolbox, targetId: json, position: 'before' })
    const expected = [toolbox, clipboard, sql, json, screenshot]
    const moved = store.movePlugin({ id: json, targetId: sql, position: 'after' })
    expect(moved.map(({ manifest }) => manifest.id)).toEqual(expected)
    expect(moved.find(({ manifest }) => manifest.id === clipboard)).toMatchObject({ enabled: true, pinned: false })
    expect(store.listRegistries()).toEqual([registry])
    expect(store.getPluginUsage().frequentPluginIds).toEqual(DEFAULT_INSTALLED_BUILTIN_IDS)

    const reloaded = new PluginStore(dir)
    reloaded.setPluginState(json, { enabled: false })
    expect(reloaded.listPlugins().map(({ manifest }) => manifest.id)).toEqual(expected)
    expect(new PluginStore(dir).setPluginState(json, { enabled: true }).map(({ manifest }) => manifest.id)).toEqual(expected)
  })

  it('ignores stale order entries and appends newly installed and reinstalled plugins', () => {
    const dir = makeTempDir()
    const [json, , sql] = DEFAULT_INSTALLED_BUILTIN_IDS
    const external = { id: 'ext.order-test', name: '排序测试', steps: [{ op: 'trimLines' }] }
    const optionalId = 'builtin.api-client'
    const store = new PluginStore(dir)
    store.installManifest({ id: optionalId })
    store.installManifest(external)

    const statePath = path.join(dir, 'plugins/state.json')
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8'))
    state.order = [external.id, 'ext.missing', optionalId, external.id, null, sql]
    fs.writeFileSync(statePath, JSON.stringify(state))
    const reopened = new PluginStore(dir)
    const others = DEFAULT_INSTALLED_BUILTIN_IDS.filter((id) => id !== sql)
    expect(reopened.listPlugins().map(({ manifest }) => manifest.id)).toEqual([external.id, optionalId, sql, ...others])

    reopened.movePlugin({ id: json, targetId: external.id, position: 'before' })
    reopened.uninstallPlugin(external.id)
    reopened.uninstallPlugin(optionalId)
    const kept = [json, sql, ...others.filter((id) => id !== json)]
    expect(reopened.installManifest({ id: optionalId }).plugins.map(({ manifest }) => manifest.id)).toEqual([...kept, optionalId])
    expect(reopened.installManifest(external).plugins.map(({ manifest }) => manifest.id)).toEqual([...kept, optionalId, external.id])
    expect(new PluginStore(dir).listPlugins().map(({ manifest }) => manifest.id)).toEqual([...kept, optionalId, external.id])
  })

  it('preserves the previous order after failed writes and rejects stale moves', () => {
    const dir = makeTempDir()
    const store = new PluginStore(dir)
    const [json, clipboard, , , toolbox] = DEFAULT_INSTALLED_BUILTIN_IDS
    const statePath = path.join(dir, 'plugins/state.json')
    expect(store.movePlugin({ id: json, targetId: clipboard, position: 'before' })).toEqual(store.listPlugins())
    expect(fs.existsSync(statePath)).toBe(false)
    expect(() => store.movePlugin({ id: toolbox, targetId: 'ext.missing', position: 'before' })).toThrow('插件列表已更新')

    const tempFile = `${statePath}.tmp`
    const move = { id: toolbox, targetId: json, position: 'before' } as const
    fs.mkdirSync(tempFile)
    expect(() => store.movePlugin(move)).toThrow()
    expect(store.listPlugins().map(({ manifest }) => manifest.id)).toEqual(DEFAULT_INSTALLED_BUILTIN_IDS)
    fs.rmdirSync(tempFile)
    expect(store.movePlugin(move)[0].manifest.id).toBe(toolbox)
    expect(new PluginStore(dir).listPlugins()[0].manifest.id).toBe(toolbox)
  })

  it('normalizes GitHub/Gitee blob URLs and validates Boop scripts & web-tool URL safety', () => {
    expect(
      normalizeRemotePluginUrl('https://github.com/IvanMathy/Boop/blob/main/Boop/Boop/scripts/Sort.js')
    ).toBe('https://raw.githubusercontent.com/IvanMathy/Boop/main/Boop/Boop/scripts/Sort.js')

    expect(
      normalizeRemotePluginUrl('https://gitee.com/team/plugins/blob/master/registry.json')
    ).toBe('https://gitee.com/team/plugins/raw/master/registry.json')

    const parsedBoop = parseBoopOrJsScriptToManifest(
      '/** { "api": 1, "name": "UpperCase" } **/ function main(state) { state.text = state.text.toUpperCase(); }',
      'https://raw.githubusercontent.com/demo/UpperCase.js'
    )
    expect(parsedBoop.kind).toBe('script')
    expect(parsedBoop.compatibility).toBe('boop-js')

    expect(() =>
      validateExternalManifest({
        id: 'web.bad',
        name: 'Unsafe',
        kind: 'web-tool',
        webUrl: 'javascript:alert(1)'
      })
    ).toThrow(/HTTP 或 HTTPS 工具网址/)

    expect(() =>
      validateExternalManifest({
        id: 'builtin.fake',
        name: 'Evil',
        steps: [{ op: 'trimLines' }]
      })
    ).toThrow(/内置插件冲突/)

    expect(() =>
      validateExternalManifest({
        id: 'ext.bad-op',
        name: 'Bad Op',
        steps: [{ op: 'evalCode' }]
      })
    ).toThrow(/不支持的插件转换操作/)
  })

  it('installs official online tools and restores their allowed frame origins on reload', () => {
    const webTools = OFFICIAL_PLUGIN_CATALOG.filter((manifest) => manifest.kind === 'web-tool')
    expect(webTools.length).toBeGreaterThanOrEqual(13)

    const dir = makeTempDir()
    const store = new PluginStore(dir)
    const origins = new Set<string>()
    for (const manifest of webTools) {
      expect(manifest.webUrl, manifest.id).toMatch(/^https:\/\//)
      const url = new URL(manifest.webUrl!)
      const { installed } = store.installManifest(manifest)
      expect(installed).toMatchObject({
        builtin: false,
        enabled: true,
        manifest: { id: manifest.id, kind: 'web-tool', compatibility: 'web-app', webUrl: url.href }
      })
      origins.add(url.origin)
    }

    expect(new PluginStore(dir).getAllowedWebToolOrigins()).toEqual(origins)
  })

  it.each([
    'http://intranet.example.test:8080/tool?mode=local#help',
    'http://192.168.1.20:8000/tool',
    'http://[fd00::1]:8000/tool',
    'http://localhost:3000/tool'
  ])('persists %s and only allows its origin while enabled', (webUrl) => {
    const dir = makeTempDir()
    const store = new PluginStore(dir)
    const { installed } = store.installManifest({
      id: 'web.http-tool',
      name: 'HTTP 工具',
      kind: 'web-tool',
      webUrl: ` ${webUrl} `
    })
    expect(installed.manifest.webUrl).toBe(webUrl)

    const reloaded = new PluginStore(dir)
    const origin = new URL(webUrl).origin
    expect(reloaded.getAllowedWebToolOrigins()).toEqual(new Set([origin]))
    reloaded.setPluginState(installed.manifest.id, { enabled: false })
    expect(reloaded.getAllowedWebToolOrigins()).toEqual(new Set())
  })

  it('looks up launch metadata without cloning the catalogue and invalidates it on plugin changes', () => {
    const store = new PluginStore(makeTempDir())
    const id = 'web.quick-launch'
    expect(store.getPluginManifest(id)).toBeUndefined()
    store.installManifest({ id, name: '快速启动', kind: 'web-tool', webUrl: 'https://example.com/' })
    store.setPluginState(id, { repeatShortcutBehavior: 'minimize' })
    const list = vi.spyOn(store, 'listPlugins')
    expect(store.getPluginManifest(id)).toMatchObject({ name: '快速启动', kind: 'web-tool' })
    expect(store.isPluginEnabled(id)).toBe(true)
    expect(store.getRepeatShortcutBehavior(id)).toBe('minimize')
    expect(store.getAllowedWebToolOrigins()).toEqual(new Set(['https://example.com']))
    expect(store.recordPluginOpen(id)).toBe(true)
    store.flushPluginUsage()
    expect(list).not.toHaveBeenCalled()
    list.mockRestore()

    store.setPluginState(id, { enabled: false, repeatShortcutBehavior: 'close' })
    expect(store.getRepeatShortcutBehavior(id)).toBe('close')
    expect(store.isPluginEnabled(id)).toBe(false)
    expect(store.getAllowedWebToolOrigins().size).toBe(0)
    expect(store.recordPluginOpen(id)).toBe(false)
    store.uninstallPlugin(id)
    expect(store.getPluginManifest(id)).toBeUndefined()
    expect(store.isPluginEnabled(id)).toBe(false)
    expect(store.getPluginUsage().frequentPluginIds).not.toContain(id)
  })

  it('ranks the five most opened enabled plugins and persists opens across restarts', () => {
    const dir = makeTempDir()
    const store = new PluginStore(dir)
    expect(store.getPluginUsage().frequentPluginIds).toEqual(DEFAULT_INSTALLED_BUILTIN_IDS)

    const optional = WORKBENCH_PLUGIN_MANIFESTS.find((manifest) => manifest.id === 'builtin.api-client')!
    store.installManifest(optional)
    expect(store.getPluginUsage().frequentPluginIds).not.toContain(optional.id)
    for (const id of [optional.id, 'builtin.sql-escape', optional.id]) {
      expect(store.recordPluginOpen(id)).toBe(true)
    }
    expect(store.recordPluginOpen('ext.missing')).toBe(false)
    const usage = store.getPluginUsage()
    expect(usage.frequentPluginIds).toEqual([
      optional.id,
      'builtin.sql-escape',
      'builtin.json-workbench',
      'builtin.clipboard-history',
      'builtin.screenshot-pin'
    ])
    expect(usage.openCounts[optional.id]).toBe(2)
    expect(usage.openCounts['builtin.dev-toolbox']).toBe(0)

    store.flushPluginUsage()
    const reopened = new PluginStore(dir)
    expect(reopened.getPluginUsage()).toEqual(usage)
    reopened.setPluginState(optional.id, { enabled: false })
    expect(reopened.recordPluginOpen(optional.id)).toBe(false)
    expect(reopened.getPluginUsage().frequentPluginIds).toEqual([
      'builtin.sql-escape',
      'builtin.json-workbench',
      'builtin.clipboard-history',
      'builtin.screenshot-pin',
      'builtin.dev-toolbox'
    ])
    expect(reopened.getPluginUsage().openCounts[optional.id]).toBe(2)
  })

  it('executes every official catalog plugin cleanly (transform & sandboxed Boop JS scripts) and terminates infinite loops', async () => {
    expect(OFFICIAL_PLUGIN_CATALOG.length).toBeGreaterThanOrEqual(28)
    const ids = OFFICIAL_PLUGIN_CATALOG.map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)

    for (const manifest of OFFICIAL_PLUGIN_CATALOG) {
      expect(() => validateExternalManifest(manifest)).not.toThrow()
      if (manifest.kind === 'transform') {
        const run = executeTransformPlugin(manifest, manifest.sampleInput ?? 'sample')
        expect(run.ok, `transform plugin ${manifest.id} failed`).toBe(true)
        if (run.ok) expect(run.output.trim().length).toBeGreaterThan(0)
      } else if (manifest.kind === 'script' && manifest.scriptCode) {
        const run = await executeSandboxedScriptPlugin(
          manifest.scriptCode,
          manifest.sampleInput ?? 'sample'
        )
        if (manifest.id === 'ext.password-gen') {
          // Official password-gen fails closed in raw sandbox (uses dedicated local CSPRNG, zero Math.random fallback)
          expect(run.ok).toBe(false)
        } else {
          expect(run.ok, `script plugin ${manifest.id} failed: ${run.ok ? '' : run.error}`).toBe(true)
          if (run.ok) expect(run.output.trim().length).toBeGreaterThan(0)
        }
      }
    }

    // Spot-check newly added everyday offline plugins produce expected structured outputs
    const byId = new Map(OFFICIAL_PLUGIN_CATALOG.map((m) => [m.id, m]))
    const jwtRun = await executeSandboxedScriptPlugin(
      byId.get('ext.jwt-decoder')!.scriptCode!,
      byId.get('ext.jwt-decoder')!.sampleInput!
    )
    expect(jwtRun.ok).toBe(true)
    if (jwtRun.ok) expect(jwtRun.output).toContain('"alg": "HS256"')

    const setCompareRun = await executeSandboxedScriptPlugin(
      byId.get('ext.list-set-compare')!.scriptCode!,
      'A\nB\nC\n---\nB\nC\nD'
    )
    expect(setCompareRun.ok).toBe(true)
    if (setCompareRun.ok) {
      expect(setCompareRun.output).toContain('共同存在 A ∩ B (2)')
      expect(setCompareRun.output).toContain('仅在 A 存在 (1)')
      expect(setCompareRun.output).toContain('仅在 B 存在 (1)')
    }

    const radixRun = await executeSandboxedScriptPlugin(
      byId.get('ext.radix-unit-calc')!.scriptCode!,
      '0xFF\n4294967296\n1.5 GB\n1.5 GiB'
    )
    expect(radixRun.ok).toBe(true)
    if (radixRun.ok) {
      expect(radixRun.output).toContain('DEC: 255')
      expect(radixRun.output).toContain('HEX: 0x100000000')
      expect(radixRun.output).toContain('1,500,000,000 B')
      expect(radixRun.output).toContain('1536 MiB')
    }

    // Infinite loop must be safely terminated by timeout
    const hung = await executeSandboxedScriptPlugin('function main() { while (true) {} }', 'hi', 120)
    expect(hung.ok).toBe(false)

    // Boop header extraction respects normal JSDoc comment boundaries
    const multiComment = parseBoopOrJsScriptToManifest(
      '/** @param {string} x */\n/** { "api": 1, "name": "BoundarySafe" } **/\nfunction main(s) { return s.text; }',
      'BoundarySafe.js'
    )
    expect(multiComment.name).toBe('BoundarySafe')

    // CRLF introduced mid-pipeline by base64Decode is normalized before subsequent line ops
    const crlfB64 = Buffer.from('a\r\nb\r\na\r\n', 'utf8').toString('base64')
    const decodedLines = executeTransformPlugin(
      {
        id: 'ext.b64-lines',
        name: 'B64 Lines',
        version: '1.0.0',
        author: 'Test',
        description: '',
        icon: 'wand',
        category: 'text',
        kind: 'transform',
        steps: [
          { op: 'base64Decode' },
          { op: 'filterEmptyLines' },
          { op: 'dedupeLines' },
          { op: 'wrapEachLine', prefix: '[', suffix: ']' }
        ]
      },
      crlfB64
    )
    expect(decodedLines.ok).toBe(true)
    if (decodedLines.ok) {
      expect(decodedLines.output).toBe('[a]\n[b]')
    }
  })

  it('launches background plugin shortcuts & tray items in independent standalone windows without waking mainWindow', () => {
    const mainSrc = fs.readFileSync(path.resolve(__dirname, '../src/main/index.ts'), 'utf8')
    const triggerMatch = mainSrc.match(
      /function triggerGlobalShortcutAction\([\s\S]*?\n\}/
    )
    expect(triggerMatch).toBeTruthy()
    const triggerBody = triggerMatch![0]
    expect(triggerBody).toContain("toggleStandalonePluginWindow('builtin.json-workbench')")
    expect(triggerBody).toContain("toggleStandalonePluginWindow('builtin.sql-escape')")
    expect(triggerBody).toContain("toggleStandalonePluginWindow('builtin.dev-toolbox')")
    expect(triggerBody).not.toContain('global:open-plugin:')

    // Memory bounds & independent warm hide-on-close lifecycle
    expect(mainSrc).toContain('MAX_STANDALONE_PLUGIN_WINDOWS = 3')
    expect(mainSrc).toContain('function toggleStandalonePluginWindow(')
    expect(mainSrc).toContain('function hideStandalonePluginWindow(')
    expect(mainSrc).toContain('function destroyStandalonePluginWindow(')
    expect(mainSrc).toContain('function prewarmStandalonePluginStandby(')
    expect(mainSrc).toContain("openStandalonePluginWindow('__plugin-center__')")
    const hideMatch = mainSrc.match(/function hideStandalonePluginWindow\([\s\S]*?\n\}/)
    expect(hideMatch).toBeTruthy()
    expect(hideMatch![0]).toContain('suppressWindowOpacityForIsolation(win)\n      win.hide()')
    expect(hideMatch![0]).toContain('app.hide()')

    // Keep mainWindow hidden (not destroyed) on macOS red-close so reopening from Dock has 0 reload/jump
    const closeMatch = mainSrc.match(/mainWindow\.on\('close',[\s\S]*?\n  \}\)/)
    expect(closeMatch).toBeTruthy()
    expect(closeMatch![0]).toContain("process.platform === 'darwin'")
    expect(closeMatch![0]).toContain('mainWindow?.hide()')
    // Background process window recreation passes resume=1 so last view is preserved
    expect(mainSrc).toContain('hasCreatedMainWindowOnce')
    expect(mainSrc).toContain("workspaceParams.set('resume', '1')")
  })

  it('keeps every plugin strictly isolated in its own independent window without evicting or replacing sibling plugins', () => {
    const mainSrc = fs.readFileSync(path.resolve(__dirname, '../src/main/index.ts'), 'utf8')
    const hostSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/renderer/src/components/StandalonePluginHost.tsx'),
      'utf8'
    )
    const appSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/src/App.tsx'), 'utf8')

    // 1. Slot reservation ONLY recycles hidden non-frequent caches and never kills visibly open plugins
    const reserveMatch = mainSrc.match(/function reserveStandalonePluginSlot\([\s\S]*?\n\}/)
    expect(reserveMatch).toBeTruthy()
    expect(reserveMatch![0]).toContain('entry.hidden && !frequentStandalonePluginIds.has(entry.pluginId)')

    // 2. Switching / opening another plugin from a plugin window never hides or mutates the caller window
    const openWindowHandler = mainSrc.match(/handle\(\s*'plugin-window:open',[\s\S]*?\n  \)/)?.[0]
    expect(openWindowHandler).toContain('openStandalonePluginWindow(pluginId, { fromWorkspace, initialText, handoff })')
    expect(openWindowHandler).not.toContain('hideStandalonePluginWindow')
    expect(openWindowHandler).not.toContain('entry.pluginId =')

    // 3. Screenshot capture only hides Screenshot Manager itself, never sibling open plugins
    const hideAuxMatch = mainSrc.match(/hideAuxWindowsForCapture: \(\) => \{[\s\S]*?\n    \},/)
    expect(hideAuxMatch).toBeTruthy()
    expect(hideAuxMatch![0]).toContain("standalonePluginWindows.get('builtin.screenshot-pin:manager')")
    expect(hideAuxMatch![0]).not.toContain('for (const entry of standalonePluginWindows.values())')

    // 4. StandalonePluginHost opens sibling plugins in independent windows via openPluginWindow
    const hostSwitchMatch = hostSrc.match(/const handleSwitchPlugin = useCallback\([\s\S]*?\[showToast\]\n  \)/)
    expect(hostSwitchMatch).toBeTruthy()
    expect(hostSwitchMatch![0]).toContain('window.api.openPluginWindow(normalized)')
    expect(hostSwitchMatch![0]).not.toContain('updatePluginWindowActive')

    // 5. Workspace plugin opens route to independent standalone windows instead of in-window modals
    const openPreferMatch = mainSrc.match(/function openPluginPreferActiveContext\([\s\S]*?\n\}/)
    expect(openPreferMatch).toBeTruthy()
    expect(openPreferMatch![0]).toContain('openStandalonePluginWindow(pluginId')
    expect(openPreferMatch![0]).not.toContain('sendMenuActionToMainWindow')

    const appCenterMatch = appSrc.match(/const handleOpenPluginCenter = useCallback\([\s\S]*?\}, \[toast\]\)/)
    expect(appCenterMatch).toBeTruthy()
    expect(appCenterMatch![0]).toContain("openPluginWindow('__plugin-center__')")

    // 6. Opening a plugin from an external app tucks buried unpinned sibling plugins BEFORE app.focus
    //    so macOS NSApp activation never drags multiple old plugins onto screen together
    const showSpaceMatch = mainSrc.match(/function showStandalonePluginWindowOnActiveSpace\([\s\S]*?\n\}/)
    expect(showSpaceMatch).toBeTruthy()
    expect(showSpaceMatch![0]).toContain('decideIndependentRevealAction(')
    expect(showSpaceMatch![0]).toContain('isolateOtherUnpinnedPlugins(')
    expect(showSpaceMatch![0].indexOf('isolateOtherUnpinnedPlugins(')).toBeLessThan(
      showSpaceMatch![0].indexOf('app.focus({ steal: true })')
    )
    expect(showSpaceMatch![0]).not.toContain('setAlwaysOnTop(false)')

    // 7. Closing one plugin NEVER force-focuses or pops up another plugin window
    const hidePluginMatch = mainSrc.match(/function hideStandalonePluginWindow\([\s\S]*?\n\}/)
    expect(hidePluginMatch).toBeTruthy()
    expect(hidePluginMatch![0]).not.toContain('otherVisiblePlugins[0].win.focus()')

    // 8. Clicking outside onto an external app drops alwaysOnTop on all unpinned plugins and auto-tucks Clipboard History
    const blurCheckMatch = mainSrc.match(/function scheduleExternalAppSwitchCheck\([\s\S]*?\n\}/)
    expect(blurCheckMatch).toBeTruthy()
    expect(blurCheckMatch![0]).toContain('releaseStandalonePluginSpacePlacement(entry)')
    expect(blurCheckMatch![0]).toContain('tuckBuriedStandalonePluginWindow(entry)')
    const releasePlacementMatch = mainSrc.match(/function releaseStandalonePluginSpacePlacement\([\s\S]*?\n\}/)
    expect(releasePlacementMatch?.[0]).toContain('win.setAlwaysOnTop(false)')
  })

  it('keeps builtin and official catalog plugin titles and descriptions concise and refreshes legacy installed copies', () => {
    for (const manifest of [...BUILTIN_PLUGIN_MANIFESTS, ...OFFICIAL_PLUGIN_CATALOG]) {
      expect(manifest.name.length, `verbose name on ${manifest.id}: ${manifest.name}`).toBeLessThanOrEqual(16)
      expect(
        manifest.description.length,
        `verbose description on ${manifest.id}: ${manifest.description}`
      ).toBeLessThanOrEqual(24)
    }

    const dir = makeTempDir()
    const installedDir = path.join(dir, 'plugins', 'installed')
    fs.mkdirSync(installedDir, { recursive: true })
    // Simulate a legacy already-installed official plugin saved on disk with verbose copy
    fs.writeFileSync(
      path.join(installedDir, 'ext.cron-offline.mvplugin.json'),
      JSON.stringify({
        installedAt: 123456,
        manifest: {
          id: 'ext.cron-offline',
          name: 'Cron 表达式离线解析（含下次运行）',
          shortName: 'Cron离线',
          version: '1.0.0',
          author: 'MarkVault 官方扩展',
          description: '支持 5 位 Linux / 6 位 Spring & XXL-Job Cron，离线输出中文含义并推算未来 5 次精确触发时间',
          icon: 'clock',
          category: 'developer',
          kind: 'script',
          compatibility: 'boop-js',
          scriptCode: 'function main(state) { state.text = state.text; }'
        }
      }),
      'utf8'
    )
    const store = new PluginStore(dir)
    const cron = store.listPlugins().find((p) => p.manifest.id === 'ext.cron-offline')
    expect(cron?.manifest.name).toBe('Cron 离线解析')
    expect(cron?.manifest.description).toBe('解析 5/6 位 Cron 与触发时间')
  })

  it('clamps out-of-bounds SQL escape columnIndex and rejects unknown transform step ops gracefully', () => {
    const twoColTsv = 'A1\tB1\nA2\tB2'
    const res = transformColumnToSql(twoColTsv, {
      ...DEFAULT_SQL_ESCAPE_OPTIONS,
      columnIndex: 5
    })
    expect(res.detectedColumns).toBe(2)
    expect(res.items).toEqual(['A1', 'A2'])

    const badStep = executeTransformPlugin(
      {
        id: 'ext.unknown-op',
        name: 'Unknown',
        version: '1.0.0',
        author: 'Test',
        description: '',
        icon: 'wand',
        category: 'text',
        kind: 'transform',
        steps: [{ op: 'nonexistentOp' as never }]
      },
      'hello'
    )
    expect(badStep.ok).toBe(false)
    if (!badStep.ok) {
      expect(badStep.error).toContain('不支持的处理步骤')
    }
  })

  it('registers all 58 official catalog plugins (35 local + 23 web) and verifies all 10 new local plugins and 4 script bug fixes', async () => {
    expect(OFFICIAL_PLUGIN_CATALOG).toHaveLength(58)
    const webPlugins = OFFICIAL_PLUGIN_CATALOG.filter((m) => m.kind === 'web-tool')
    const localPlugins = OFFICIAL_PLUGIN_CATALOG.filter((m) => m.kind === 'script' || m.kind === 'transform')
    const aiPlugins = OFFICIAL_PLUGIN_CATALOG.filter((m) => m.kind === 'ai-tool')
    expect(webPlugins).toHaveLength(23)
    expect(localPlugins).toHaveLength(35)
    expect(aiPlugins).toHaveLength(0)

    const byId = new Map(OFFICIAL_PLUGIN_CATALOG.map((m) => [m.id, m]))
    for (const expectedId of [
      'web.cyberchef',
      'web.transform-tools',
      'web.mermaid-live',
      'web.json-crack',
      'web.svgomg',
      'web.sqlime',
      'web.table-convert',
      'web.regex101',
      'web.devdocs',
      'web.tailwind-play',
      'ext.mybatis-sql-stitcher',
      'ext.ddl-dict-table',
      'ext.json-api-doc',
      'ext.query-json-bridge',
      'ext.props-yaml-bridge',
      'ext.number-batch-stats',
      'ext.batch-tpl-generator',
      'ext.log-timestamp-human',
      'ext.stacktrace-cleaner',
      'ext.rmb-invoice-convert'
    ]) {
      expect(byId.has(expectedId), `missing plugin ${expectedId}`).toBe(true)
    }

    // Bug fix 1: ext.excel-to-sql-insert preserves column alignment across empty headers & protects 19-digit Snowflake IDs
    const sqlInsert = await executeSandboxedScriptPlugin(
      byId.get('ext.excel-to-sql-insert')!.scriptCode!,
      'id\t\tbill_no\n1866391029384756224\tignored\tSO01'
    )
    expect(sqlInsert.ok).toBe(true)
    if (sqlInsert.ok) {
      expect(sqlInsert.output).toContain('(`id`, `bill_no`)')
      expect(sqlInsert.output).toContain("('1866391029384756224', 'SO01')")
    }

    // Bug fix 2: ext.json-to-java-ts handles malformed JSON gracefully and escapes Java keywords & leading digits
    const badJsonEntity = await executeSandboxedScriptPlugin(
      byId.get('ext.json-to-java-ts')!.scriptCode!,
      '{invalid'
    )
    expect(badJsonEntity.ok).toBe(false)

    const safeJavaEntity = await executeSandboxedScriptPlugin(
      byId.get('ext.json-to-java-ts')!.scriptCode!,
      JSON.stringify({ class: 'A', '2fa_enabled': true, user_id: 1, userId: 2 })
    )
    expect(safeJavaEntity.ok).toBe(true)
    if (safeJavaEntity.ok) {
      expect(safeJavaEntity.output).toContain('private String classVal;')
      expect(safeJavaEntity.output).toContain('private Boolean n2faEnabled;')
      expect(safeJavaEntity.output).toContain('private Integer userId;')
      expect(safeJavaEntity.output).toContain('private Integer userId2;')
    }

    // Bug fix 3: ext.jwt-decoder fails gracefully via postError on corrupted JWT segments
    const badJwt = await executeSandboxedScriptPlugin(
      byId.get('ext.jwt-decoder')!.scriptCode!,
      'not_base64$$$.payload$$$.sig'
    )
    expect(badJwt.ok).toBe(false)
    if (!badJwt.ok) {
      expect(badJwt.error).toContain('JWT 解码失败')
    }

    // Bug fix 4: ext.env-json-convert preserves 19-digit Snowflake IDs and leading-zero codes
    const envSnowflake = await executeSandboxedScriptPlugin(
      byId.get('ext.env-json-convert')!.scriptCode!,
      'SNOWFLAKE=1866391029384756224\nORG_CODE=0012\nPORT=8080'
    )
    expect(envSnowflake.ok).toBe(true)
    if (envSnowflake.ok) {
      expect(JSON.parse(envSnowflake.output)).toEqual({
        SNOWFLAKE: '1866391029384756224',
        ORG_CODE: '0012',
        PORT: 8080
      })
    }

    // Verify new local plugins end-to-end (including bidirectional & precision checks)
    const mybatis = await executeSandboxedScriptPlugin(
      byId.get('ext.mybatis-sql-stitcher')!.scriptCode!,
      "Preparing: SELECT '?' AS lit FROM t WHERE id = ? AND name = ? AND deleted = ?\nParameters: 1866391029384756224(Long), O'Brien(String), null"
    )
    expect(mybatis.ok).toBe(true)
    if (mybatis.ok) {
      expect(mybatis.output).toBe(
        "SELECT '?' AS lit FROM t WHERE id = 1866391029384756224 AND name = 'O''Brien' AND deleted = NULL;"
      )
    }

    const ddlDict = await executeSandboxedScriptPlugin(
      byId.get('ext.ddl-dict-table')!.scriptCode!,
      byId.get('ext.ddl-dict-table')!.sampleInput!
    )
    expect(ddlDict.ok).toBe(true)
    if (ddlDict.ok) {
      expect(ddlDict.output).toContain('### ord_bill（订单主表）')
      expect(ddlDict.output).toContain('| `bill_no` | `varchar(64)` | 是 | - | - | 单据编号 |')
    }

    const queryToJson = await executeSandboxedScriptPlugin(
      byId.get('ext.query-json-bridge')!.scriptCode!,
      'id=1866391029384756224&code=0012&ok=true&tag=a&tag=b'
    )
    expect(queryToJson.ok).toBe(true)
    if (queryToJson.ok) {
      expect(JSON.parse(queryToJson.output)).toEqual({
        id: '1866391029384756224',
        code: '0012',
        ok: true,
        tag: ['a', 'b']
      })
      const jsonBackToQuery = await executeSandboxedScriptPlugin(
        byId.get('ext.query-json-bridge')!.scriptCode!,
        queryToJson.output
      )
      expect(jsonBackToQuery.ok).toBe(true)
      if (jsonBackToQuery.ok) {
        expect(jsonBackToQuery.output).toBe('id=1866391029384756224&code=0012&ok=true&tag=a&tag=b')
      }
    }

    const propsToYaml = await executeSandboxedScriptPlugin(
      byId.get('ext.props-yaml-bridge')!.scriptCode!,
      'server.port=8080\nspring.app.name=scm'
    )
    expect(propsToYaml.ok).toBe(true)
    if (propsToYaml.ok) {
      expect(propsToYaml.output).toContain('server:\n  port: 8080')
      const yamlToProps = await executeSandboxedScriptPlugin(
        byId.get('ext.props-yaml-bridge')!.scriptCode!,
        propsToYaml.output
      )
      expect(yamlToProps.ok).toBe(true)
      if (yamlToProps.ok) {
        expect(yamlToProps.output).toBe('server.port=8080\nspring.app.name=scm')
      }
    }

    const stats = await executeSandboxedScriptPlugin(
      byId.get('ext.number-batch-stats')!.scriptCode!,
      'A 0.1\nB 0.2\nC 0.3'
    )
    expect(stats.ok).toBe(true)
    if (stats.ok) {
      expect(stats.output).toContain('精确合计：0.60')
      expect(stats.output).toContain('算术均值：0.20')
    }

    const rmb = await executeSandboxedScriptPlugin(
      byId.get('ext.rmb-invoice-convert')!.scriptCode!,
      '12345.67\n壹万贰仟叁佰肆拾伍元陆角柒分'
    )
    expect(rmb.ok).toBe(true)
    if (rmb.ok) {
      expect(rmb.output).toContain('壹万贰仟叁佰肆拾伍元陆角柒分')
      expect(rmb.output).toContain('¥12,345.67')
    }

    const stackClean = executeTransformPlugin(
      byId.get('ext.stacktrace-cleaner')!,
      byId.get('ext.stacktrace-cleaner')!.sampleInput!
    )
    expect(stackClean.ok).toBe(true)
    if (stackClean.ok) {
      expect(stackClean.output).toContain('InventoryService.deduct')
      expect(stackClean.output).toContain('OrderAuditFacade.approve')
      expect(stackClean.output).not.toContain('SpringCGLIB')
      expect(stackClean.output).not.toContain('NativeMethodAccessorImpl')
      expect(stackClean.output).not.toContain('ApplicationFilterChain')
    }
  })
})

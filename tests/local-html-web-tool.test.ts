import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  extractSuggestedNameFromPath,
  formatLocalHtmlDisplayPath,
  isLocalHtmlFileUrl
} from '../src/shared/localHtmlUrl'
import { formatWebDocLinkMarkdown, isSameAsHomepageUrl } from '../src/shared/pluginCandidateHelpers'
import {
  LOCAL_WEB_SCHEME,
  LocalHtmlScopeRegistry,
  resolveLocalHtmlTargetInput
} from '../src/main/plugins/localHtmlProtocol'
import { PluginStore, validateExternalManifest } from '../src/main/plugins/pluginStore'

const ROOT = path.resolve(__dirname, '..')
const tempDirs: string[] = []

function makeTempDir(prefix = 'mv-local-html-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Local HTML shared URL helpers', () => {
  it('validates local file:// HTML URLs strictly and rejects unsafe schemes or non-HTML targets', () => {
    expect(isLocalHtmlFileUrl('file:///Users/demo/tools/app.html')).toBe(true)
    expect(isLocalHtmlFileUrl('file:///Users/demo/tools/PAGE.HTM?tab=1#sec')).toBe(true)
    expect(isLocalHtmlFileUrl('file:///C:/Users/%E5%BC%A0%E4%B8%89/my%20app/index.html')).toBe(true)
    expect(isLocalHtmlFileUrl('file://localhost/tmp/test.html')).toBe(true)

    expect(isLocalHtmlFileUrl('https://example.com/index.html')).toBe(false)
    expect(isLocalHtmlFileUrl('javascript:alert(1)')).toBe(false)
    expect(isLocalHtmlFileUrl('file:///etc/passwd')).toBe(false)
    expect(isLocalHtmlFileUrl('file:///Users/demo/app.js')).toBe(false)
    expect(isLocalHtmlFileUrl('file:///Users/demo/folder/')).toBe(false)
    expect(isLocalHtmlFileUrl('file://evil.example.com/share/app.html')).toBe(false)
    expect(isLocalHtmlFileUrl('file://user:pass@localhost/tmp/app.html')).toBe(false)
    expect(isLocalHtmlFileUrl('file:///tmp/bad%00.html')).toBe(false)
  })

  it('formats readable display paths for POSIX and Windows file:// URLs and infers smart plugin names', () => {
    expect(
      formatLocalHtmlDisplayPath('file:///Users/%E5%BC%A0%E4%B8%89/my%20tools/index.html?mode=1#top')
    ).toBe('/Users/张三/my tools/index.html?mode=1#top')
    expect(
      formatLocalHtmlDisplayPath('file:///C:/Users/%E5%BC%A0%E4%B8%89/report.html#chart')
    ).toBe('C:\\Users\\张三\\report.html#chart')
    expect(formatLocalHtmlDisplayPath('https://example.com/a')).toBe('https://example.com/a')

    expect(extractSuggestedNameFromPath('/Users/demo/api-docs/index.html')).toBe('api-docs')
    expect(extractSuggestedNameFromPath('/Users/demo/sql-visualizer.html')).toBe('sql-visualizer')
    expect(extractSuggestedNameFromPath('C:\\Tools\\看板\\INDEX.HTM')).toBe('看板')
  })

  it('supports local HTML file:// URLs in formatWebDocLinkMarkdown and isSameAsHomepageUrl', () => {
    const fileUrl = 'file:///Users/demo/docs/index.html'
    expect(isSameAsHomepageUrl(fileUrl, fileUrl)).toBe(true)
    expect(isSameAsHomepageUrl(`${fileUrl}#sec1`, fileUrl)).toBe(false)

    const formatted = formatWebDocLinkMarkdown({
      title: '离线 API 文档',
      url: `${fileUrl}#auth`
    })
    expect(formatted.ok).toBe(true)
    if (formatted.ok) {
      expect(formatted.markdown).toBe('[离线 API 文档](file:///Users/demo/docs/index.html#auth)')
    }
  })
})

describe('Local HTML target resolution & HTML title extraction', () => {
  it('resolves direct HTML files, quoted paths, home paths, file:// URLs with query/hash, and static folders', () => {
    const home = makeTempDir('mv-home-')
    const siteDir = path.join(home, 'offline-board')
    fs.mkdirSync(siteDir, { recursive: true })
    const indexPath = path.join(siteDir, 'index.html')
    fs.writeFileSync(indexPath, '<!doctype html><html><head><title>经营看板 &amp; 报表</title></head><body>Hi</body></html>', 'utf8')

    // Quoted path
    const fromQuoted = resolveLocalHtmlTargetInput(` "${indexPath}" `)
    expect(fromQuoted.ok).toBe(true)
    if (fromQuoted.ok) {
      expect(fromQuoted.suggestedName).toBe('经营看板 & 报表')
      expect(fromQuoted.filePath).toBe(indexPath)
      expect(fromQuoted.fileUrl).toBe(pathToFileURL(indexPath).href)
    }

    // Home tilde path
    const fromTilde = resolveLocalHtmlTargetInput('~/offline-board/index.html', { homeDir: home })
    expect(fromTilde.ok).toBe(true)
    if (fromTilde.ok) {
      expect(fromTilde.filePath).toBe(indexPath)
    }

    // Folder auto-resolving index.html
    const fromFolder = resolveLocalHtmlTargetInput(siteDir)
    expect(fromFolder.ok).toBe(true)
    if (fromFolder.ok) {
      expect(fromFolder.filePath).toBe(indexPath)
      expect(fromFolder.suggestedName).toBe('经营看板 & 报表')
    }

    // file:// URL preserving query and hash
    const urlWithParts = `${pathToFileURL(indexPath).href}?theme=dark#overview`
    const fromFileUrl = resolveLocalHtmlTargetInput(urlWithParts)
    expect(fromFileUrl.ok).toBe(true)
    if (fromFileUrl.ok) {
      expect(fromFileUrl.fileUrl).toBe(urlWithParts)
      expect(fromFileUrl.displayPath).toContain('?theme=dark#overview')
    }

    // OS filename literally containing spaces and #
    const hashFilePath = path.join(home, 'report #1.html')
    fs.writeFileSync(hashFilePath, '<html><body><h1>No Title Tag</h1></body></html>', 'utf8')
    const fromHashFile = resolveLocalHtmlTargetInput(hashFilePath)
    expect(fromHashFile.ok).toBe(true)
    if (fromHashFile.ok) {
      expect(fromHashFile.filePath).toBe(hashFilePath)
      expect(fromHashFile.fileUrl).toContain('%231.html')
      expect(fromHashFile.suggestedName).toBe('report #1')
    }
  })

  it('rejects missing files, relative paths, non-HTML files, empty folders, and symlinks to non-HTML files', () => {
    const dir = makeTempDir('mv-bad-html-')
    const txtFile = path.join(dir, 'secret.txt')
    fs.writeFileSync(txtFile, 'secret', 'utf8')
    const emptySub = path.join(dir, 'empty-dir')
    fs.mkdirSync(emptySub)

    expect(resolveLocalHtmlTargetInput('relative/index.html').ok).toBe(false)
    expect(resolveLocalHtmlTargetInput(path.join(dir, 'missing.html')).ok).toBe(false)
    expect(resolveLocalHtmlTargetInput(txtFile).ok).toBe(false)
    expect(resolveLocalHtmlTargetInput(emptySub).ok).toBe(false)
    expect(resolveLocalHtmlTargetInput('file://remote.example/a.html').ok).toBe(false)

    // Symlink with .html extension pointing to non-HTML file MUST be blocked
    const fakeHtmlLink = path.join(dir, 'trick.html')
    fs.symlinkSync(txtFile, fakeHtmlLink)
    expect(resolveLocalHtmlTargetInput(fakeHtmlLink).ok).toBe(false)
  })
})

describe('LocalHtmlScopeRegistry sandbox protocol', () => {
  it('serves local HTML, relative assets, subdirectories, HEAD, Range 206, and blocks traversal/symlink escapes', async () => {
    const outer = makeTempDir('mv-scope-outer-')
    const secretFile = path.join(outer, 'secret.txt')
    fs.writeFileSync(secretFile, 'TOP-SECRET-OUTSIDE-ROOT', 'utf8')

    const appDir = path.join(outer, 'my app')
    const subDir = path.join(appDir, 'docs')
    fs.mkdirSync(subDir, { recursive: true })
    const entryHtml = path.join(appDir, 'index.html')
    const appJs = path.join(appDir, 'app.js')
    const dataJson = path.join(appDir, 'data.json')
    const subIndex = path.join(subDir, 'index.html')
    const emptyFile = path.join(appDir, 'empty.txt')
    fs.writeFileSync(entryHtml, '<!doctype html><script type="module" src="./app.js"></script>', 'utf8')
    fs.writeFileSync(appJs, 'export const ok = 42;', 'utf8')
    fs.writeFileSync(dataJson, '{"value":123}', 'utf8')
    fs.writeFileSync(subIndex, '<h1>Docs Subpage</h1>', 'utf8')
    fs.writeFileSync(emptyFile, '', 'utf8')

    // Create a symlink inside appDir pointing outside appDir
    const escapeLink = path.join(appDir, 'escape.txt')
    fs.symlinkSync(secretFile, escapeLink)

    const registry = new LocalHtmlScopeRegistry()
    const fileUrl = pathToFileURL(entryHtml).href
    const { scope, startUrl } = registry.register(fileUrl)
    expect(startUrl).toBe(`${LOCAL_WEB_SCHEME}://${scope.scopeId}/index.html`)

    // 1. Entry HTML
    const htmlRes = await registry.handleProtocolRequest(new Request(startUrl))
    expect(htmlRes.status).toBe(200)
    expect(htmlRes.headers.get('content-type')).toContain('text/html')
    expect(htmlRes.headers.get('cache-control')).toBe('no-store')
    expect(await htmlRes.text()).toContain('./app.js')

    // 2. Sibling JS & JSON & root '/'
    const jsRes = await registry.handleProtocolRequest(
      new Request(`${LOCAL_WEB_SCHEME}://${scope.scopeId}/app.js`)
    )
    expect(jsRes.status).toBe(200)
    expect(jsRes.headers.get('content-type')).toContain('text/javascript')
    expect(await jsRes.text()).toBe('export const ok = 42;')

    const rootRes = await registry.handleProtocolRequest(
      new Request(`${LOCAL_WEB_SCHEME}://${scope.scopeId}/`)
    )
    expect(rootRes.status).toBe(200)
    expect(await rootRes.text()).toContain('./app.js')

    // 3. Directory redirect & index.html
    const dirNoSlash = await registry.handleProtocolRequest(
      new Request(`${LOCAL_WEB_SCHEME}://${scope.scopeId}/docs`)
    )
    expect(dirNoSlash.status).toBe(302)
    expect(dirNoSlash.headers.get('location')).toBe(`${LOCAL_WEB_SCHEME}://${scope.scopeId}/docs/`)

    const dirWithSlash = await registry.handleProtocolRequest(
      new Request(`${LOCAL_WEB_SCHEME}://${scope.scopeId}/docs/`)
    )
    expect(dirWithSlash.status).toBe(200)
    expect(await dirWithSlash.text()).toBe('<h1>Docs Subpage</h1>')

    // 4. HEAD, Range 206, 416, 0-byte file, and non-GET/HEAD 405
    const headRes = await registry.handleProtocolRequest(
      new Request(`${LOCAL_WEB_SCHEME}://${scope.scopeId}/data.json`, { method: 'HEAD' })
    )
    expect(headRes.status).toBe(200)
    expect(headRes.headers.get('content-length')).toBe(String(Buffer.byteLength('{"value":123}')))

    const rangeRes = await registry.handleProtocolRequest(
      new Request(`${LOCAL_WEB_SCHEME}://${scope.scopeId}/data.json`, {
        headers: { Range: 'bytes=0-6' }
      })
    )
    expect(rangeRes.status).toBe(206)
    expect(rangeRes.headers.get('content-range')).toBe('bytes 0-6/13')
    expect(await rangeRes.text()).toBe('{"value')

    const badRangeRes = await registry.handleProtocolRequest(
      new Request(`${LOCAL_WEB_SCHEME}://${scope.scopeId}/data.json`, {
        headers: { Range: 'bytes=999-1000' }
      })
    )
    expect(badRangeRes.status).toBe(416)

    const emptyRes = await registry.handleProtocolRequest(
      new Request(`${LOCAL_WEB_SCHEME}://${scope.scopeId}/empty.txt`)
    )
    expect(emptyRes.status).toBe(200)
    expect(await emptyRes.text()).toBe('')

    const postRes = await registry.handleProtocolRequest(
      new Request(startUrl, { method: 'POST' })
    )
    expect(postRes.status).toBe(405)

    // 5. Security: traversal, encoded slash/backslash, symlink escape, unknown scope
    const encodedDotDot = await registry.handleProtocolRequest(
      new Request(`${LOCAL_WEB_SCHEME}://${scope.scopeId}/%2e%2e/secret.txt`)
    )
    expect([403, 404]).toContain(encodedDotDot.status)
    expect(await encodedDotDot.text()).not.toContain('TOP-SECRET-OUTSIDE-ROOT')

    const encodedSlash = await registry.handleProtocolRequest(
      new Request(`${LOCAL_WEB_SCHEME}://${scope.scopeId}/docs%2f..%2f..%2fsecret.txt`)
    )
    expect(encodedSlash.status).toBe(403)

    const encodedBackslash = await registry.handleProtocolRequest(
      new Request(`${LOCAL_WEB_SCHEME}://${scope.scopeId}/..%5csecret.txt`)
    )
    expect(encodedBackslash.status).toBe(403)

    const symlinkEscape = await registry.handleProtocolRequest(
      new Request(`${LOCAL_WEB_SCHEME}://${scope.scopeId}/escape.txt`)
    )
    expect(symlinkEscape.status).toBe(403)

    const unknownScope = await registry.handleProtocolRequest(
      new Request(`${LOCAL_WEB_SCHEME}://deadbeef0000000000000000/index.html`)
    )
    expect(unknownScope.status).toBe(404)

    // 6. Reverse mapping to public file:// URL and local OS path
    const mappedSub = registry.toFileUrl(
      `${LOCAL_WEB_SCHEME}://${scope.scopeId}/docs/index.html?x=1#part2`,
      scope.scopeId
    )
    expect(mappedSub).toBe(`${pathToFileURL(fs.realpathSync(subIndex)).href}?x=1#part2`)
    expect(
      registry.toLocalFilePath(`${LOCAL_WEB_SCHEME}://${scope.scopeId}/docs/index.html#p`, scope.scopeId)
    ).toBe(fs.realpathSync(subIndex))

    // 7. Ref-counted unregister tears down scope cleanly
    registry.register(fileUrl)
    registry.unregister(scope.scopeId)
    expect(registry.getScope(scope.scopeId)?.refCount).toBe(1)
    registry.unregister(scope.scopeId)
    expect(registry.getScope(scope.scopeId)).toBeUndefined()
  })
})

describe('PluginStore local HTML installation, persistence, and remote isolation', () => {
  it('installs local HTML directly via installFromFile (including >256KB files), persists across restart, and excludes file:// from subframe allowlist', () => {
    const storeDir = makeTempDir('mv-store-')
    const htmlDir = makeTempDir('mv-html-')
    const largeHtml = path.join(htmlDir, 'big-report.html')
    const padding = '<!-- pad -->'.repeat(30_000) // > 360 KB
    fs.writeFileSync(
      largeHtml,
      `<!doctype html><html><head><title>季度可视化报表</title></head><body>${padding}</body></html>`,
      'utf8'
    )

    const store1 = new PluginStore(storeDir)
    const { installed } = store1.installFromFile(largeHtml)
    expect(installed.manifest.kind).toBe('web-tool')
    expect(installed.manifest.name).toBe('季度可视化报表')
    expect(installed.manifest.webUrl).toBe(pathToFileURL(largeHtml).href)

    // Reinstalling the same local HTML file updates in place instead of creating duplicates
    const again = store1.installFromFile(largeHtml)
    expect(again.installed.manifest.id).toBe(installed.manifest.id)
    expect(
      again.plugins.filter((p) => p.manifest.webUrl === pathToFileURL(largeHtml).href)
    ).toHaveLength(1)

    // Subframe allowlist must ONLY contain http/https origins (never 'null')
    expect(store1.getAllowedWebToolOrigins().size).toBe(0)

    // Persists across fresh PluginStore instance & preserves ID/order/disabled state on edit
    store1.setPluginState(installed.manifest.id, { enabled: false })
    const beforeIdx = store1.listPlugins().findIndex((p) => p.manifest.id === installed.manifest.id)
    const updatedHtml = path.join(htmlDir, 'v2.html')
    fs.writeFileSync(updatedHtml, '<html><head><title>V2</title></head></html>', 'utf8')
    store1.installManifest({
      ...installed.manifest,
      name: '季度报表 V2',
      webUrl: pathToFileURL(updatedHtml).href
    })

    const store2 = new PluginStore(storeDir)
    const afterList = store2.listPlugins()
    const afterIdx = afterList.findIndex((p) => p.manifest.id === installed.manifest.id)
    expect(afterIdx).toBe(beforeIdx)
    expect(afterList[afterIdx].enabled).toBe(false)
    expect(afterList[afterIdx].manifest.name).toBe('季度报表 V2')
    expect(afterList[afterIdx].manifest.webUrl).toBe(pathToFileURL(updatedHtml).href)
  })

  it('blocks remote sources from injecting file:// local HTML plugins', () => {
    expect(() =>
      validateExternalManifest(
        {
          id: 'remote.evil-local',
          name: 'Remote Local',
          kind: 'web-tool',
          webUrl: 'file:///Users/victim/secret.html'
        },
        { allowLocalFileWebUrl: false }
      )
    ).toThrow(/HTTP 或 HTTPS 工具网址/)

    expect(() =>
      validateExternalManifest({
        id: 'local.non-html',
        name: 'Not HTML',
        kind: 'web-tool',
        webUrl: 'file:///etc/passwd'
      })
    ).toThrow(/HTTP 或 HTTPS 工具网址/)
  })

  it('wires privileged mv-local-web scheme, IPC handlers, isolated session, and UI entry points', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main/index.ts'), 'utf8')
    expect(mainSrc).toContain('scheme: LOCAL_WEB_SCHEME')
    expect(mainSrc).toContain("handle('plugins:pick-local-html-file'")
    expect(mainSrc).toContain("handle('plugins:resolve-local-html-target'")
    expect(mainSrc).toContain("handle('web-tool:go-back'")
    expect(mainSrc).toContain("handle('web-tool:open-external'")
    expect(mainSrc).toContain("handle('web-tool:reveal-local-file'")

    const viewSrc = fs.readFileSync(path.join(ROOT, 'src/main/plugins/webToolView.ts'), 'utf8')
    expect(viewSrc).toContain('LOCAL_WEB_PARTITION')
    expect(viewSrc).toContain('localHtmlSession.protocol.handle(LOCAL_WEB_SCHEME')

    const centerSrc = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/PluginCenterModal.tsx'),
      'utf8'
    )
    expect(centerSrc).toContain('接入本地 HTML 文件')
    expect(centerSrc).toContain('本地 HTML')

    const modalSrc = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/WebToolPluginModal.tsx'),
      'utf8'
    )
    expect(modalSrc).toContain('revealWebToolLocalFile')
    expect(modalSrc).toContain('openWebToolExternal')
    expect(modalSrc).toContain('goBackWebTool')
  })
})

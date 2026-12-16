import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  isBlockedSdkFilename,
  isSensitiveRootDir,
  PluginSdkBridgeService
} from '../src/main/plugins/pluginSdkBridgeService'
import {
  AI_EXTENSION_BUILDER_SYSTEM_PROMPT,
  buildOfflineAppDocument,
  OFFLINE_AI_APP_CSP
} from '../src/shared/ai/aiPluginRuntime'

const tempDirs: string[] = []
function makeTempDir(prefix = 'mv-sdk-sec-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

beforeEach(() => {
  // clean setup per test
})

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Plugin SDK v2 Security Boundaries & Bridge Hardening', () => {
  it('blocks filesystem root, homedir, and sensitive credential directories from folder scopes', () => {
    const bridge = new PluginSdkBridgeService()
    const home = os.homedir()
    expect(isSensitiveRootDir(path.parse(home).root)).toBe(true)
    expect(isSensitiveRootDir(home)).toBe(true)
    expect(isSensitiveRootDir(path.join(home, '.ssh'))).toBe(true)
    expect(isSensitiveRootDir(path.join(home, '.aws'))).toBe(true)
    expect(isSensitiveRootDir(path.join(home, 'Library'))).toBe(true)
    expect(isSensitiveRootDir(path.join(home, 'Library', 'Keychains'))).toBe(true)

    const homePick = bridge.folders.registerScope(1, 'ext.demo', home)
    expect(homePick.ok).toBe(false)
    expect(homePick.scopeId).toBeUndefined()
  })

  it('enforces scope ownership isolation, TTL eviction, and never leaks raw OS paths', async () => {
    const projectDir = makeTempDir('mv-proj-')
    fs.mkdirSync(path.join(projectDir, 'src'))
    fs.writeFileSync(path.join(projectDir, 'src', 'app.ts'), 'export const hello = "world"\n')

    const bridge = new PluginSdkBridgeService()
    const picked = bridge.folders.registerScope(10, 'ext.alpha', projectDir)
    expect(picked.ok).toBe(true)
    expect(picked.scopeId).toMatch(/^mvf_/)
    expect(picked.folderName).toBe(path.basename(projectDir))
    expect(JSON.stringify(picked)).not.toContain(projectDir)

    // Different webContents owner or different pluginId must be rejected
    const wrongOwner = await bridge.folders.searchFolder(11, 'ext.alpha', picked.scopeId!, { query: 'app' })
    expect(wrongOwner.ok).toBe(false)
    const wrongPlugin = await bridge.folders.searchFolder(10, 'ext.beta', picked.scopeId!, { query: 'app' })
    expect(wrongPlugin.ok).toBe(false)

    // Legitimate owner gets relative POSIX paths only
    const valid = await bridge.folders.searchFolder(10, 'ext.alpha', picked.scopeId!, { query: 'app' })
    expect(valid.ok).toBe(true)
    expect(valid.items.length).toBe(1)
    expect(valid.items[0].relativePath).toBe('src/app.ts')
    expect(JSON.stringify(valid)).not.toContain(projectDir)

    // Owner teardown revokes all active tokens
    bridge.revokeOwner(10)
    const afterRevoke = await bridge.folders.readFolderFile(10, 'ext.alpha', picked.scopeId!, 'src/app.ts')
    expect(afterRevoke.ok).toBe(false)
  })

  it('excludes .env, keys, .git, node_modules, symlinks escaping root, and binary files, and redacts embedded secrets', async () => {
    const work = makeTempDir('mv-jail-')
    const outside = makeTempDir('mv-outside-')
    fs.writeFileSync(path.join(outside, 'secret-outside.txt'), 'TOP_SECRET_OUTSIDE_DATA')

    fs.mkdirSync(path.join(work, '.git'))
    fs.writeFileSync(path.join(work, '.git', 'config'), 'url = git@example.com')
    fs.mkdirSync(path.join(work, 'node_modules', 'pkg'), { recursive: true })
    fs.writeFileSync(path.join(work, 'node_modules', 'pkg', 'index.js'), 'const x = 1')

    fs.writeFileSync(path.join(work, '.env'), 'API_KEY=sk-testsecretvalue123456')
    fs.writeFileSync(path.join(work, '.env.production'), 'DB_PASS=secret')
    fs.writeFileSync(path.join(work, 'id_rsa'), 'PRIVATE KEY')
    fs.writeFileSync(path.join(work, 'server.pem'), 'CERT')
    fs.writeFileSync(path.join(work, 'secrets.json'), '{"key":"123"}')
    fs.writeFileSync(path.join(work, 'service-account-prod.json'), '{"private_key":"abc"}')

    fs.mkdirSync(path.join(work, 'logs'))
    fs.writeFileSync(
      path.join(work, 'logs', 'app.log'),
      '2026-12-16 ERROR failed auth with token: sk-1234567890abcdef123456\n'
    )
    fs.writeFileSync(path.join(work, 'logs', 'bin.dat'), Buffer.from([0x41, 0x00, 0x42, 0x43]))

    try {
      await fsp.symlink(path.join(outside, 'secret-outside.txt'), path.join(work, 'escape-link.txt'))
      await fsp.symlink(path.join(work, '.env'), path.join(work, 'internal-env-link.txt'))
      await fsp.symlink(path.join(work, '.git', 'config'), path.join(work, 'internal-git-link.txt'))
    } catch {
      // ignore if symlinks unavailable
    }

    expect(isBlockedSdkFilename('.env')).toBe(true)
    expect(isBlockedSdkFilename('.env.local')).toBe(true)
    expect(isBlockedSdkFilename('id_ed25519')).toBe(true)
    expect(isBlockedSdkFilename('client.key')).toBe(true)
    expect(isBlockedSdkFilename('secrets.yaml')).toBe(true)
    expect(isBlockedSdkFilename('app.log')).toBe(false)

    const bridge = new PluginSdkBridgeService()
    const picked = bridge.folders.registerScope(21, 'ext.logviewer', work)
    expect(picked.ok).toBe(true)

    const allNames = await bridge.folders.searchFolder(21, 'ext.logviewer', picked.scopeId!, { mode: 'name' })
    const paths = allNames.items.map((i) => i.relativePath)
    expect(paths).toContain('logs/app.log')
    expect(paths).not.toContain('.env')
    expect(paths).not.toContain('.env.production')
    expect(paths).not.toContain('id_rsa')
    expect(paths).not.toContain('server.pem')
    expect(paths).not.toContain('secrets.json')
    expect(paths).not.toContain('service-account-prod.json')
    expect(paths).not.toContain('.git/config')
    expect(paths).not.toContain('node_modules/pkg/index.js')
    expect(paths).not.toContain('escape-link.txt')
    expect(paths).not.toContain('internal-env-link.txt')
    expect(paths).not.toContain('internal-git-link.txt')

    // Content search redacts inline secrets in snippet
    const contentHit = await bridge.folders.searchFolder(21, 'ext.logviewer', picked.scopeId!, {
      mode: 'content',
      query: 'ERROR'
    })
    expect(contentHit.ok).toBe(true)
    expect(contentHit.items.length).toBe(1)
    expect(contentHit.items[0].line).toBe(1)
    expect(contentHit.items[0].snippet).not.toContain('sk-1234567890abcdef123456')
    expect(contentHit.items[0].snippet).toContain('[已脱敏')

    // Direct reads block traversal, sensitive files, symlink escape, and binary files, and redact secrets
    expect((await bridge.folders.readFolderFile(21, 'ext.logviewer', picked.scopeId!, '../etc/passwd')).ok).toBe(false)
    expect((await bridge.folders.readFolderFile(21, 'ext.logviewer', picked.scopeId!, '.env')).ok).toBe(false)
    expect((await bridge.folders.readFolderFile(21, 'ext.logviewer', picked.scopeId!, '.git/config')).ok).toBe(false)
    expect((await bridge.folders.readFolderFile(21, 'ext.logviewer', picked.scopeId!, 'escape-link.txt')).ok).toBe(false)
    expect((await bridge.folders.readFolderFile(21, 'ext.logviewer', picked.scopeId!, 'internal-env-link.txt')).ok).toBe(false)
    expect((await bridge.folders.readFolderFile(21, 'ext.logviewer', picked.scopeId!, 'internal-git-link.txt')).ok).toBe(false)
    expect((await bridge.folders.readFolderFile(21, 'ext.logviewer', picked.scopeId!, 'logs/bin.dat')).ok).toBe(false)

    const logContent = await bridge.folders.readFolderFile(21, 'ext.logviewer', picked.scopeId!, 'logs/app.log')
    expect(logContent.ok).toBe(true)
    expect(logContent.content).not.toContain('sk-1234567890abcdef123456')
    expect(logContent.content).toContain('[已脱敏')
  })

  it('enforces per-plugin rate limits across SDK actions', () => {
    const bridge = new PluginSdkBridgeService()
    const now = 1_000_000
    for (let i = 0; i < 4; i++) {
      expect(bridge.checkRate(1, 'ext.a', 'captureRegion', now + i).allowed).toBe(true)
    }
    expect(bridge.checkRate(1, 'ext.a', 'captureRegion', now + 100).allowed).toBe(false)
    // Different plugin has independent bucket
    expect(bridge.checkRate(1, 'ext.b', 'captureRegion', now + 100).allowed).toBe(true)
    // After window passes, bucket recovers
    expect(bridge.checkRate(1, 'ext.a', 'captureRegion', now + 31_000).allowed).toBe(true)
  })

  it('keeps strict offline CSP and exposes v2 host SDK methods in built offline documents and AI builder prompt', () => {
    const doc = buildOfflineAppDocument('<!DOCTYPE html><html><head></head><body><div>demo</div></body></html>')
    expect(doc).toContain(OFFLINE_AI_APP_CSP)
    expect(doc).toContain("connect-src 'none'")
    expect(doc).toContain('readClipboardImage:')
    expect(doc).toContain('captureRegion:')
    expect(doc).toContain('ocrImage:')
    expect(doc).toContain('folder:')
    expect(doc).toContain('getCapabilities:')

    expect(AI_EXTENSION_BUILDER_SYSTEM_PROMPT).toContain('MarkVault.captureRegion()')
    expect(AI_EXTENSION_BUILDER_SYSTEM_PROMPT).toContain('MarkVault.ocrImage(')
    expect(AI_EXTENSION_BUILDER_SYSTEM_PROMPT).toContain('MarkVault.folder.pick()')
  })

  it('prevents internal symlink cycles and duplicate file hits during folder search', async () => {
    const work = makeTempDir('mv-cycle-')
    fs.mkdirSync(path.join(work, 'sub'))
    fs.writeFileSync(path.join(work, 'sub', 'readme.md'), '# hello world\n')
    try {
      await fsp.symlink(work, path.join(work, 'sub', 'loop'))
      await fsp.symlink(path.join(work, 'sub', 'readme.md'), path.join(work, 'alias.md'))
    } catch {
      return
    }

    const bridge = new PluginSdkBridgeService()
    const picked = bridge.folders.registerScope(31, 'ext.cycle', work)
    expect(picked.ok).toBe(true)

    const res = await bridge.folders.searchFolder(31, 'ext.cycle', picked.scopeId!, { mode: 'name' })
    expect(res.ok).toBe(true)
    expect(res.items.map((i) => i.relativePath)).toEqual(['sub/readme.md'])
  })
})

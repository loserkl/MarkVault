import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isRemoteGitUrl,
  NetworkGuard,
  networkGuard,
  OfflineModeBlockedError,
  sanitizeUrlForAudit,
  type MinimalWebRequestSession
} from '../src/main/core/networkGuard'
import { ConfigStore } from '../src/main/core/configStore'
import { runGit } from '../src/main/sync/pipeline'

const tmpDirs: string[] = []
function makeTmpDir(prefix = 'mv-net-guard-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

afterEach(() => {
  networkGuard.setStrictOfflineMode(false)
  networkGuard.clearLog()
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true })
  }
})

describe('URL Sanitization & Remote Git Detection', () => {
  it('strips query tokens, fragments, and basic-auth credentials from audit URLs', () => {
    expect(
      sanitizeUrlForAudit('https://user:secret-pass@api.example.com/v1/chat?api_key=sk-123#frag')
    ).toEqual({
      host: 'api.example.com',
      path: '/v1/chat',
      protocol: 'https:'
    })

    expect(sanitizeUrlForAudit('git@gitee.com:losertangxuesong/mark-vault.git')).toEqual({
      host: 'gitee.com',
      path: '/losertangxuesong/mark-vault.git',
      protocol: 'ssh:'
    })
  })

  it('distinguishes remote network Git URLs from local filesystem paths', () => {
    expect(isRemoteGitUrl('https://gitee.com/user/repo.git')).toBe(true)
    expect(isRemoteGitUrl('ssh://git@example.com/repo.git')).toBe(true)
    expect(isRemoteGitUrl('git@github.com:user/repo.git')).toBe(true)
    expect(isRemoteGitUrl('/tmp/local-bare.git')).toBe(false)
    expect(isRemoteGitUrl('file:///tmp/local-bare.git')).toBe(false)
    expect(isRemoteGitUrl('C:\\Users\\demo\\remote.git')).toBe(false)
  })
})

describe('NetworkGuard Strict Offline Mode & Audit Log', () => {
  it('logs allowed requests and completely blocks outbound fetch in strict offline mode', async () => {
    const guard = new NetworkGuard()
    const rawFetch = vi.fn(async () => new Response('ok', { status: 200 }))
    const wrapped = guard.wrapFetch('ai', rawFetch)

    // Allowed when offline mode is OFF
    const res = await wrapped('https://api.deepseek.com/v1/models?token=hidden', { method: 'GET' })
    expect(res.status).toBe(200)
    expect(rawFetch).toHaveBeenCalledTimes(1)

    let snap = guard.getSnapshot()
    expect(snap.totalAllowed).toBe(1)
    expect(snap.totalBlocked).toBe(0)
    expect(snap.uniqueHosts).toEqual(['api.deepseek.com'])
    expect(snap.entries[0]).toMatchObject({
      source: 'ai',
      method: 'GET',
      host: 'api.deepseek.com',
      path: '/v1/models',
      outcome: 'allowed',
      statusCode: 200
    })

    // Turn ON Strict Offline Mode -> blocks BEFORE touching underlying fetch
    guard.setStrictOfflineMode(true)
    await expect(wrapped('https://evil.example.com/exfil?data=1', { method: 'POST' })).rejects.toThrow(
      OfflineModeBlockedError
    )
    expect(rawFetch).toHaveBeenCalledTimes(1)

    snap = guard.getSnapshot()
    expect(snap.strictOfflineMode).toBe(true)
    expect(snap.totalBlocked).toBe(1)
    expect(snap.uniqueHosts).toEqual(['api.deepseek.com']) // blocked host never contacted
    expect(snap.entries[0]).toMatchObject({
      source: 'ai',
      method: 'POST',
      host: 'evil.example.com',
      path: '/exfil',
      outcome: 'blocked-offline'
    })

    // Clearing log resets counters and list cleanly
    const cleared = guard.clearLog()
    expect(cleared.entries).toEqual([])
    expect(cleared.totalAllowed).toBe(0)
    expect(cleared.totalBlocked).toBe(0)
    expect(cleared.uniqueHosts).toEqual([])
  })

  it('intercepts and audits Electron session webRequest hooks accurately', () => {
    const guard = new NetworkGuard()
    let onBefore:
      | ((details: { url: string; method?: string }, cb: (res: { cancel?: boolean }) => void) => void)
      | null = null
    let onCompleted: ((details: { url: string; method?: string; statusCode?: number }) => void) | null =
      null

    const fakeSession: MinimalWebRequestSession = {
      webRequest: {
        onBeforeRequest(_filter, listener) {
          onBefore = listener
        },
        onCompleted(_filter, listener) {
          onCompleted = listener
        },
        onErrorOccurred() {}
      }
    }

    guard.installSessionGuard(fakeSession, 'renderer', { skipLoopback: true })
    expect(onBefore).toBeTypeOf('function')

    // Loopback skipped when skipLoopback=true (Vite dev server)
    guard.setStrictOfflineMode(true)
    let result: { cancel?: boolean } = {}
    onBefore!({ url: 'http://localhost:5173/src/main.tsx', method: 'GET' }, (r) => {
      result = r
    })
    expect(result.cancel).toBe(false)
    expect(guard.getSnapshot().totalBlocked).toBe(0)

    // External host blocked in Strict Offline Mode
    onBefore!({ url: 'https://cdn.example.com/pixel.png?uid=abc', method: 'GET' }, (r) => {
      result = r
    })
    expect(result.cancel).toBe(true)
    expect(guard.getSnapshot().totalBlocked).toBe(1)
    expect(guard.getSnapshot().entries[0].host).toBe('cdn.example.com')

    // External host allowed & logged when offline mode turned OFF
    guard.setStrictOfflineMode(false)
    onBefore!({ url: 'https://images.example.com/pic.png', method: 'GET' }, (r) => {
      result = r
    })
    expect(result.cancel).toBe(false)
    onCompleted!({ url: 'https://images.example.com/pic.png', method: 'GET', statusCode: 200 })
    expect(guard.getSnapshot().totalAllowed).toBe(1)
    expect(guard.getSnapshot().entries[0].statusCode).toBe(200)
  })

  it('blocks remote Git network operations in pipeline.runGit when Strict Offline Mode is active', async () => {
    const dir = makeTmpDir('mv-git-offline-')
    networkGuard.setStrictOfflineMode(true)

    await expect(
      runGit(['ls-remote', 'https://gitee.com/losertangxuesong/mark-vault.git'], {
        cwd: dir,
        remoteUrl: 'https://gitee.com/losertangxuesong/mark-vault.git'
      })
    ).rejects.toThrow(OfflineModeBlockedError)

    const snap = networkGuard.getSnapshot()
    expect(snap.totalBlocked).toBe(1)
    expect(snap.entries[0]).toMatchObject({
      source: 'git-sync',
      method: 'GIT LS-REMOTE',
      host: 'gitee.com',
      outcome: 'blocked-offline'
    })
  })

  it('persists strictOfflineMode preference in ConfigStore across reloads', () => {
    const cfgDir = makeTmpDir('mv-privacy-cfg-')
    const store = new ConfigStore(cfgDir)
    expect(store.getPrivacyNetworkConfig()).toEqual({ strictOfflineMode: false })

    store.updatePrivacyNetworkConfig({ strictOfflineMode: true })
    const reloaded = new ConfigStore(cfgDir)
    expect(reloaded.getPrivacyNetworkConfig()).toEqual({ strictOfflineMode: true })
  })
})

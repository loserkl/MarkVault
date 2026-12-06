import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { GitSyncService } from '../src/main/core/gitSync'
import { defaultGitConfig } from '../src/main/core/configStore'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
})

describe('P0 Preflight Cleanup (S6: MERGE_HEAD & stale index.lock)', () => {
  it('cleans leftover MERGE_HEAD and stale index.lock automatically before syncing', async () => {
    const remoteBareDir = makeTempDir('mv-preflight-remote-')
    execFileSync('git', ['init', '--bare', '-b', 'main', remoteBareDir])

    const vaultDir = makeTempDir('mv-preflight-vault-')
    const db = new VaultDatabase(vaultDir, 'MacBook')
    const cfg = { ...defaultGitConfig(), remoteUrl: remoteBareDir, branch: 'main', authType: 'none' as const }
    const sync = new GitSyncService({ db, getConfig: () => cfg, getToken: () => '' })

    db.createNote({ title: '初始笔记', contentMd: 'hello' })
    expect((await sync.syncNow('manual')).ok).toBe(true)

    const gitDir = path.join(vaultDir, '.git')
    const headHash = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: vaultDir }).toString().trim()

    // Artificially inject a leftover MERGE_HEAD and a stale index.lock (20 minutes old)
    const lockFile = path.join(gitDir, 'index.lock')
    fs.writeFileSync(lockFile, 'stale lock', 'utf8')
    const twentyMinAgo = new Date(Date.now() - 20 * 60 * 1000)
    fs.utimesSync(lockFile, twentyMinAgo, twentyMinAgo)

    const mergeHeadFile = path.join(gitDir, 'MERGE_HEAD')
    fs.writeFileSync(mergeHeadFile, `${headHash}\n`, 'utf8')

    // Write another note and run sync -> preflight should clean both artifacts and succeed!
    const note2 = db.createNote({ title: '恢复后的笔记', contentMd: 'preflight ok' })
    const res = await sync.syncNow('manual')
    expect(res.ok).toBe(true)
    expect(fs.existsSync(lockFile)).toBe(false)
    expect(fs.existsSync(mergeHeadFile)).toBe(false)
    expect(db.getNote(note2.id)?.contentMd).toBe('preflight ok')

    db.close()
  })
})

import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { GitSyncService, cloneVaultFromGit } from '../src/main/core/gitSync'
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

describe('P0 Push Rejected Auto Re-Fetch & Merge (S5)', () => {
  it('automatically re-fetches, merges, and retries push when another device pushes right before git push', async () => {
    const remoteBareDir = makeTempDir('mv-pushrej-remote-')
    execFileSync('git', ['init', '--bare', '-b', 'main', remoteBareDir])

    const devADir = makeTempDir('mv-pushrej-a-')
    const dbA = new VaultDatabase(devADir, 'Mac-A')
    const cfgA = { ...defaultGitConfig(), remoteUrl: remoteBareDir, branch: 'main', authType: 'none' as const }
    dbA.createNote({ title: '初始笔记', contentMd: 'seed' })

    const devBDir = path.join(makeTempDir('mv-pushrej-b-parent-'), 'vault-b')
    let dbB: VaultDatabase | null = null
    let syncB: GitSyncService | null = null
    let raceOnce = false
    let noteFromBId = ''

    const syncA = new GitSyncService({
      db: dbA,
      getConfig: () => cfgA,
      getToken: () => '',
      hooks: {
        beforePush: async () => {
          if (!raceOnce || !dbB || !syncB) return
          raceOnce = false
          // Right before Device A pushes, Device B creates a note and pushes FIRST, causing non-fast-forward rejection for A!
          const nb = dbB.createNote({ title: '抢先推送的笔记 B', contentMd: 'Device B 抢先提交' })
          noteFromBId = nb.id
          const r = await syncB.syncNow('manual')
          expect(r.ok).toBe(true)
        }
      }
    })

    expect((await syncA.syncNow('manual')).ok).toBe(true)

    await cloneVaultFromGit({
      remoteUrl: remoteBareDir,
      branch: 'main',
      authType: 'none',
      targetDir: devBDir
    })
    dbB = new VaultDatabase(devBDir, 'Win-B')
    const cfgB = { ...defaultGitConfig(), remoteUrl: remoteBareDir, branch: 'main', authType: 'none' as const }
    syncB = new GitSyncService({ db: dbB, getConfig: () => cfgB, getToken: () => '' })

    // Device A writes a note and triggers sync -> beforePush triggers Device B to push first!
    const noteFromA = dbA.createNote({ title: '设备 A 的笔记', contentMd: 'Device A 提交' })
    raceOnce = true

    const resA = await syncA.syncNow('manual')
    expect(resA.ok).toBe(true)

    // Both notes MUST exist in Device A AND on remote (verified by syncing Device B)
    expect(dbA.getNote(noteFromA.id)?.contentMd).toBe('Device A 提交')
    expect(dbA.getNote(noteFromBId)?.contentMd).toBe('Device B 抢先提交')

    const resB2 = await syncB.syncNow('manual')
    expect(resB2.ok).toBe(true)
    expect(dbB.getNote(noteFromA.id)?.contentMd).toBe('Device A 提交')
    expect(dbB.getNote(noteFromBId)?.contentMd).toBe('Device B 抢先提交')

    dbA.close()
    dbB.close()
  })
})

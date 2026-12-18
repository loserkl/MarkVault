import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '@core/database'
import { createCompanionServer, type CompanionServerInstance } from '../server/index'

const cleanupDirs: string[] = []
const runningServers: CompanionServerInstance[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  cleanupDirs.push(dir)
  return dir
}

async function startTestServer(pin = '246810'): Promise<{
  srv: CompanionServerInstance
  baseUrl: string
  token: string
}> {
  const homeDir = makeTempDir('mv-mobile-home-')
  process.env.MARKVAULT_MOBILE_PIN = pin
  const srv = await createCompanionServer({
    homeDir,
    host: '127.0.0.1',
    port: 0
  })
  delete process.env.MARKVAULT_MOBILE_PIN
  runningServers.push(srv)
  const baseUrl = `http://127.0.0.1:${srv.port}`

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin })
  })
  expect(loginRes.status).toBe(200)
  const loginJson = (await loginRes.json()) as { token: string }
  return { srv, baseUrl, token: loginJson.token }
}

afterEach(async () => {
  while (runningServers.length > 0) {
    const s = runningServers.pop()!
    await s.close()
  }
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('MarkVault Mobile Companion Server', () => {
  it('enforces PIN auth and supports notes CRUD, FTS5 search, task toggle, and wiki links', async () => {
    const { baseUrl, token } = await startTestServer('889900')
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    }

    // Unauthenticated request rejected
    const unauth = await fetch(`${baseUrl}/api/bootstrap`)
    expect(unauth.status).toBe(401)

    // Create two linked notes with markdown tasks
    const createA = await fetch(`${baseUrl}/api/notes`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: '项目架构设计',
        contentMd: '# 总览\n\n- [ ] 完成同步验证\n- [x] 建立目录\n\n参考 [[接口规范]]'
      })
    })
    expect(createA.status).toBe(201)
    const { note: noteA } = (await createA.json()) as { note: { id: string; contentMd: string } }

    const createB = await fetch(`${baseUrl}/api/notes`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: '接口规范',
        contentMd: 'REST API 文档正文关键词：ApolloGateway'
      })
    })
    expect(createB.status).toBe(201)
    const { note: noteB } = (await createB.json()) as { note: { id: string } }

    // FTS5 search
    const searchRes = await fetch(`${baseUrl}/api/notes?search=${encodeURIComponent('ApolloGateway')}`, {
      headers
    })
    expect(searchRes.status).toBe(200)
    const searchData = (await searchRes.json()) as { mode: string; results: Array<{ note: { id: string } }> }
    expect(searchData.mode).toBe('search')
    expect(searchData.results.some((r) => r.note.id === noteB.id)).toBe(true)

    // Interactive task checkbox toggle on line 2 (`- [ ] 完成同步验证`)
    const toggleRes = await fetch(`${baseUrl}/api/notes/${noteA.id}/toggle-task`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ lineIndex: 2 })
    })
    expect(toggleRes.status).toBe(200)
    const toggled = (await toggleRes.json()) as { note: { contentMd: string } }
    expect(toggled.note.contentMd).toContain('- [x] 完成同步验证')

    // WikiLink resolve & backlinks
    const wikiRes = await fetch(`${baseUrl}/api/notes/resolve-wiki?target=${encodeURIComponent('接口规范')}`, {
      headers
    })
    const wikiJson = (await wikiRes.json()) as { found: boolean; noteId: string }
    expect(wikiJson.found).toBe(true)
    expect(wikiJson.noteId).toBe(noteB.id)

    const detailB = await fetch(`${baseUrl}/api/notes/${noteB.id}`, { headers })
    const detailBJson = (await detailB.json()) as { backlinks: Array<{ id: string }> }
    expect(detailBJson.backlinks.some((b) => b.id === noteA.id)).toBe(true)
  })

  it('protects locked notes using desktop MarkVault password hash until unlocked', async () => {
    const { srv, baseUrl, token } = await startTestServer()
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    }

    const db = srv.vaultService.getDb()
    db.setLockPassword('secret-vault-pass', '测试提示')
    const created = db.createNote({ title: '机密凭据', contentMd: 'TOP_SECRET_LINE' })
    db.setNoteLocked(created.id, true)

    // Locked note content must be redacted before unlock
    const lockedRes = await fetch(`${baseUrl}/api/notes/${created.id}`, { headers })
    const lockedJson = (await lockedRes.json()) as {
      note: { contentMd: string; lockedContentRedacted?: boolean }
    }
    expect(lockedJson.note.lockedContentRedacted).toBe(true)
    expect(lockedJson.note.contentMd).toBe('')

    // Editing locked note before unlock must fail with 423
    const patchFail = await fetch(`${baseUrl}/api/notes/${created.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ contentMd: 'hack' })
    })
    expect(patchFail.status).toBe(423)

    // Wrong password rejected
    const badUnlock = await fetch(`${baseUrl}/api/lock/unlock`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ password: 'wrong' })
    })
    expect(badUnlock.status).toBe(401)

    // Correct password unlocks note reading
    const okUnlock = await fetch(`${baseUrl}/api/lock/unlock`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ password: 'secret-vault-pass' })
    })
    expect(okUnlock.status).toBe(200)

    const unlockedRes = await fetch(`${baseUrl}/api/notes/${created.id}`, { headers })
    const unlockedJson = (await unlockedRes.json()) as { note: { contentMd: string } }
    expect(unlockedJson.note.contentMd).toContain('TOP_SECRET_LINE')
  })

  it('supports natural-language reminders, snooze, ICS feed, quick capture photo upload, and Shortcuts webhook', async () => {
    const { srv, baseUrl, token } = await startTestServer()
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    }

    // Create reminder via natural language
    const remRes = await fetch(`${baseUrl}/api/reminders`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ naturalText: '明早9点 确认上线清单' })
    })
    expect(remRes.status).toBe(201)
    const { item } = (await remRes.json()) as { item: { id: string; title: string; mode: string; remindAt: number } }
    expect(item.mode).toBe('scheduled')
    expect(item.title).toContain('确认上线清单')
    expect(item.remindAt).toBeGreaterThan(Date.now())

    // Snooze reminder by 15 min
    const snoozeRes = await fetch(`${baseUrl}/api/reminders/${item.id}/snooze`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ minutes: 15 })
    })
    expect(snoozeRes.status).toBe(200)

    // ICS calendar feed works with secret token and blocks bad token
    const icsToken = srv.configStore.get().notifications.icsToken
    const badIcs = await fetch(`${baseUrl}/api/calendar/0000000000000000.ics`)
    expect(badIcs.status).toBe(403)

    const okIcs = await fetch(`${baseUrl}/api/calendar/${icsToken}.ics`)
    expect(okIcs.status).toBe(200)
    const icsText = await okIcs.text()
    expect(icsText).toContain('BEGIN:VCALENDAR')
    expect(icsText).toContain('确认上线清单')
    expect(icsText).toContain('BEGIN:VALARM')

    // Upload 1x1 PNG attachment and stream it back securely
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const memoRes = await fetch(`${baseUrl}/api/daily/memo`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        text: '地铁上拍的灵感草图',
        imageDataUrl: tinyPng,
        imageName: 'sketch.png'
      })
    })
    expect(memoRes.status).toBe(201)
    const memoJson = (await memoRes.json()) as { note: { contentMd: string } }
    const imgMatch = /\(assets\/[^)]+\)/.exec(memoJson.note.contentMd)
    expect(imgMatch).not.toBeNull()
    const relPath = imgMatch![0].slice(1, -1)

    const assetRes = await fetch(`${baseUrl}/api/assets/${encodeURI(relPath)}`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(assetRes.status).toBe(200)
    expect(assetRes.headers.get('content-type')).toContain('image/png')

    // iPhone Shortcuts webhook authenticated via X-MarkVault-Token
    const apiToken = srv.configStore.get().apiToken
    const shortcutRes = await fetch(`${baseUrl}/api/shortcuts/capture`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-MarkVault-Token': apiToken
      },
      body: JSON.stringify({
        mode: 'reminder',
        text: '30分钟后 联系客户'
      })
    })
    expect(shortcutRes.status).toBe(201)
  })

  it('safely imports a local desktop MarkVault snapshot and syncs bidirectionally with Git', async () => {
    const { baseUrl, token } = await startTestServer()
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    }

    // 1. Create a simulated desktop MarkVault folder with a compacted snapshot
    const desktopVaultDir = makeTempDir('mv-desktop-vault-')
    const desktopDb = new VaultDatabase(desktopVaultDir, 'MacBook-Desktop')
    desktopDb.createNote({ title: '来自 Mac 桌面端的笔记', contentMd: '桌面端同步过来的正文内容' })
    desktopDb.createSnapshot(true)
    desktopDb.close()

    // Import into mobile companion safely
    const importRes = await fetch(`${baseUrl}/api/sync/import-local`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ sourceVaultPath: desktopVaultDir })
    })
    expect(importRes.status).toBe(200)
    const importJson = (await importRes.json()) as { ok: boolean; noteCount: number }
    expect(importJson.ok).toBe(true)
    expect(importJson.noteCount).toBeGreaterThanOrEqual(1)

    const afterImportNotes = await fetch(`${baseUrl}/api/notes`, { headers })
    const afterImportJson = (await afterImportNotes.json()) as { notes: Array<{ title: string }> }
    expect(afterImportJson.notes.some((n) => n.title === '来自 Mac 桌面端的笔记')).toBe(true)

    // 2. Verify real Git bidirectional clone & push against a local bare Git remote
    const bareRemoteDir = makeTempDir('mv-bare-remote-')
    execFileSync('git', ['init', '--bare', '--initial-branch=main', bareRemoteDir], { stdio: 'ignore' })

    const seedDir = makeTempDir('mv-seed-vault-')
    execFileSync('git', ['init', '--initial-branch=main', seedDir], { stdio: 'ignore' })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: seedDir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: seedDir })
    const seedDb = new VaultDatabase(seedDir, 'Desktop-Seed')
    seedDb.createNote({ title: '云端仓库笔记', contentMd: 'Remote Git Note Content' })
    seedDb.createSnapshot(true)
    seedDb.close()
    execFileSync('git', ['add', 'data/notes.sqlite', '.gitignore'], { cwd: seedDir })
    execFileSync('git', ['commit', '-m', 'seed vault'], { cwd: seedDir })
    execFileSync('git', ['remote', 'add', 'origin', bareRemoteDir], { cwd: seedDir })
    execFileSync('git', ['push', '-u', 'origin', 'main'], { cwd: seedDir, stdio: 'ignore' })

    // Clone & bind remote Git repo via API
    const cloneRes = await fetch(`${baseUrl}/api/sync/clone`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        remoteUrl: bareRemoteDir,
        branch: 'main',
        authType: 'none',
        autoSyncEnabled: true,
        syncIntervalMinutes: 5
      })
    })
    expect(cloneRes.status).toBe(200)
    const cloneJson = (await cloneRes.json()) as { ok: boolean; noteCount: number }
    expect(cloneJson.ok).toBe(true)
    expect(cloneJson.noteCount).toBeGreaterThanOrEqual(1)

    const afterCloneNotes = await fetch(`${baseUrl}/api/notes`, { headers })
    const afterCloneJson = (await afterCloneNotes.json()) as { notes: Array<{ title: string }> }
    expect(afterCloneJson.notes.some((n) => n.title === '云端仓库笔记')).toBe(true)

    // Create a note on mobile and trigger sync -> pushes back to bare Git remote!
    const mobileNoteRes = await fetch(`${baseUrl}/api/notes`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ title: 'iPhone 端新建笔记', contentMd: '来自手机端的同步写入' })
    })
    expect(mobileNoteRes.status).toBe(201)

    const syncNowRes = await fetch(`${baseUrl}/api/sync/now`, {
      method: 'POST',
      headers
    })
    expect(syncNowRes.status).toBe(200)
    const syncJson = (await syncNowRes.json()) as { result: { ok: boolean } }
    expect(syncJson.result.ok).toBe(true)

    // Verify bare remote received the new commit
    const logOut = execFileSync('git', ['--git-dir', bareRemoteDir, 'rev-list', '--count', 'main'], {
      encoding: 'utf8'
    }).trim()
    expect(Number(logOut)).toBeGreaterThanOrEqual(2)
  })
})

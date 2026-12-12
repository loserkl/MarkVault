import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { PluginWritebackCoordinator } from '../src/main/core/pluginWriteback'
import { resolveVaultAssetPath } from '../src/main/core/pathUtils'
import { buildPaletteSearchFilter, parsePaletteQuery } from '../src/renderer/src/utils/paletteQuery'
import { SearchEnterGuard } from '../src/renderer/src/utils/searchCommitGuard'
import type { PluginNoteInsertRequest } from '../src/shared/workbenchTypes'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
})

describe('P0: Scoped Search Without Global 100-Row Truncation', () => {
  it('finds an older 2-char short-word match in Folder A even when Folder B has 120+ newer matches', () => {
    const db = new VaultDatabase(makeTempDir('mv-p0-search-short-'), 'Mac', { deferStartupBackup: true })
    try {
      const folderA = db.createFolder('目录A', null)
      const folderB = db.createFolder('目录B', null)
      const oldTime = Date.now() - 10_000_000

      const targetNote = db.createNote({
        folderId: folderA.id,
        title: '季度总结',
        contentMd: '这是早期在目录 A 编写的复盘笔记。',
        createdAt: oldTime
      })
      // Ensure targetNote has an older updated_at than the 120 notes in Folder B
      db['db']
        .prepare(`UPDATE notes SET updated_at = ? WHERE id = ?`)
        .run(oldTime, targetNote.id)

      for (let i = 0; i < 120; i++) {
        db.createNote({
          folderId: folderB.id,
          title: `目录B复盘-${i}`,
          contentMd: `较新的复盘记录 #${i}`
        })
      }

      // 1. listNotes scoped to Folder A MUST find targetNote (never 0 due to global LIMIT 100!)
      const listHits = db.listNotes({ folderId: folderA.id, search: '复盘' })
      expect(listHits.map((n) => n.id)).toEqual([targetNote.id])

      // 2. searchNotes scoped to Folder A MUST also find targetNote
      const searchHits = db.searchNotes('复盘', { folderId: folderA.id })
      expect(searchHits.map((r) => r.note.id)).toEqual([targetNote.id])

      // 3. Command-palette query `复盘 /目录A` translated via buildPaletteSearchFilter MUST find targetNote
      const parsed = parsePaletteQuery('复盘 /目录A')
      const scope = buildPaletteSearchFilter(parsed, db.listFolders(), db.listTags())
      expect(scope).not.toBeNull()
      const paletteHits = db.searchNotes(parsed.text, scope!)
      expect(paletteHits.map((r) => r.note.id)).toEqual([targetNote.id])
    } finally {
      db.close()
    }
  })

  it('finds 3+ char FTS5 trigram matches in Folder A, by tag, by favorite, and by task filter beyond global top-100 rank', () => {
    const db = new VaultDatabase(makeTempDir('mv-p0-search-fts-'), 'Mac', { deferStartupBackup: true })
    try {
      const folderA = db.createFolder('项目A', null)
      const folderB = db.createFolder('归档B', null)
      const tagVip = db.createOrGetTag('重点')

      const targetNote = db.createNote({
        folderId: folderA.id,
        title: '普通笔记',
        contentMd: '这里仅出现一次 架构评审报告\n- [ ] 待完成的架构评审任务',
        isFavorite: true
      })
      db.addTagToNote(targetNote.id, tagVip.id)

      // Create 120 notes in Folder B with higher term frequency so they rank ahead of targetNote in FTS5 bm25
      for (let i = 0; i < 120; i++) {
        db.createNote({
          folderId: folderB.id,
          title: `架构评审报告 ${i}`,
          contentMd: '架构评审报告 架构评审报告 架构评审报告 架构评审报告'
        })
      }

      expect(db.listNotes({ folderId: folderA.id, search: '架构评审报告' }).map((n) => n.id)).toEqual([
        targetNote.id
      ])
      expect(db.searchNotes('架构评审报告', { folderId: folderA.id }).map((r) => r.note.id)).toEqual([
        targetNote.id
      ])
      expect(db.listNotes({ tagId: tagVip.id, search: '架构评审报告' }).map((n) => n.id)).toEqual([
        targetNote.id
      ])
      expect(db.searchNotes('架构评审报告', { tagIds: [tagVip.id] }).map((r) => r.note.id)).toEqual([
        targetNote.id
      ])
      expect(db.searchNotes('架构评审报告', { favoritesOnly: true }).map((r) => r.note.id)).toEqual([
        targetNote.id
      ])

      // Task filter intersection BEFORE limit
      const taskNoteIds = db.listNoteIdsWithUnfinishedTasks()
      const taskParsed = parsePaletteQuery('架构评审报告 is:task')
      const taskScope = buildPaletteSearchFilter(taskParsed, db.listFolders(), db.listTags(), taskNoteIds)
      expect(taskScope).not.toBeNull()
      expect(db.searchNotes(taskParsed.text, taskScope!).map((r) => r.note.id)).toEqual([targetNote.id])

      // Missing tag/folder yields null scope -> 0 results cleanly
      expect(
        buildPaletteSearchFilter(parsePaletteQuery('架构评审报告 #不存在标签'), db.listFolders(), db.listTags())
      ).toBeNull()
      expect(
        buildPaletteSearchFilter(parsePaletteQuery('架构评审报告 /不存在目录'), db.listFolders(), db.listTags())
      ).toBeNull()
    } finally {
      db.close()
    }
  })

  it('respects locked-note privacy redaction and sorting across scoped searches', () => {
    const db = new VaultDatabase(makeTempDir('mv-p0-search-lock-'), 'Mac', { deferStartupBackup: true })
    try {
      db.setLockPassword('pass1234')
      const folder = db.createFolder('私密区', null)
      const locked = db.createNote({
        folderId: folder.id,
        title: '公开标题',
        contentMd: '机密口令 SECRET_VAULT_XYZ'
      })
      db.setNoteLocked(locked.id, true)

      // Locked body must NOT match short-token or FTS scoped search
      expect(db.listNotes({ folderId: folder.id, search: '口令' })).toHaveLength(0)
      expect(db.listNotes({ folderId: folder.id, search: 'SECRET_VAULT_XYZ' })).toHaveLength(0)
      expect(db.searchNotes('口令', { folderId: folder.id })).toHaveLength(0)
      expect(db.searchNotes('SECRET_VAULT_XYZ', { folderId: folder.id })).toHaveLength(0)

      // Title still matches with redacted snippet
      const byTitle = db.searchNotes('公开标题', { folderId: folder.id })
      expect(byTitle).toHaveLength(1)
      expect(byTitle[0].note.id).toBe(locked.id)
      expect(byTitle[0].snippet).toBe('')
    } finally {
      db.close()
    }
  })
})

describe('P0: Quick-Search & List-Filter Sequence-Matched Enter Guard', () => {
  it('never opens stale results when Enter is pressed mid-debounce and fires only for the exact settled query', () => {
    const guard = new SearchEnterGuard<{ newTab: boolean }>()

    // User typed "复盘" and hit Enter while old results for "旧" are still displayed
    guard.arm('复盘', { newTab: false })
    expect(guard.isArmedFor('复盘')).toBe(true)

    // Stale "旧" settles -> MUST NOT consume!
    expect(guard.consumeIfSettled('旧')).toBeNull()
    expect(guard.isArmedFor('复盘')).toBe(true)

    // Exact "复盘" settles -> consumes once and clears!
    const committed = guard.consumeIfSettled('复盘')
    expect(committed).not.toBeNull()
    expect(committed?.queryKey).toBe('复盘')
    expect(committed?.payload).toEqual({ newTab: false })
    expect(guard.consumeIfSettled('复盘')).toBeNull()

    // Typing another character or pressing Escape cancels pending Enter
    guard.arm('复盘', { newTab: true })
    guard.cancel()
    expect(guard.consumeIfSettled('复盘')).toBeNull()
  })
})

describe('P0: Unified Plugin Writeback & Screenshot Attachment Confirmation Protocol', () => {
  it('blocks silent miswrites on note switch, vault switch, revision change, and lock state, and deduplicates retried requestIds', async () => {
    const db = new VaultDatabase(makeTempDir('mv-p0-wb-'), 'Mac', { deferStartupBackup: true })
    const coordinator = new PluginWritebackCoordinator()

    try {
      db.setLockPassword('pass1234')
      const noteA = db.createNote({ title: '笔记A', contentMd: '原始选区内容' })
      const noteB = db.createNote({ title: '笔记B', contentMd: '另一篇笔记' })
      const vault1 = db.paths.root

      const verifyNote = (id: string) => {
        const n = db.getNote(id)
        return n
          ? { exists: true, isDeleted: n.isDeleted, isLocked: n.isLocked, revision: n.revision, title: n.title }
          : { exists: false, isDeleted: true, isLocked: false, revision: 0, title: '' }
      }

      // Start on Note A and create a selection invocation context
      coordinator.setActiveTarget(
        {
          vaultPath: vault1,
          noteId: noteA.id,
          noteTitle: noteA.title,
          revision: noteA.revision,
          isLocked: false,
          sessionUnlocked: true
        },
        vault1
      )
      const inv = coordinator.createInvocation({
        pluginId: 'builtin.text-studio',
        currentVaultPath: vault1,
        mode: 'selection',
        selectionText: '原始选区内容'
      })
      expect(inv).not.toBeNull()

      const sentRequests: PluginNoteInsertRequest[] = []

      // 1. User switches to Note B before clicking Insert -> MUST return note-changed without touching renderer
      coordinator.setActiveTarget(
        {
          vaultPath: vault1,
          noteId: noteB.id,
          noteTitle: noteB.title,
          revision: noteB.revision,
          isLocked: false,
          sessionUnlocked: true
        },
        vault1
      )
      const switchedRes = await coordinator.dispatchInsert({
        markdown: '转换结果',
        invocationId: inv!.invocationId,
        currentVaultPath: vault1,
        sessionUnlocked: true,
        verifyNote,
        sendToRenderer: (req) => {
          sentRequests.push(req)
          return true
        }
      })
      expect(switchedRes.status).toBe('note-changed')
      expect(switchedRes.sourceNoteTitle).toBe('笔记A')
      expect(switchedRes.activeNoteTitle).toBe('笔记B')
      expect(sentRequests).toHaveLength(0)

      // 2. Explicit user fallback confirmation writes to Note B cleanly
      const fallbackRes = await coordinator.dispatchInsert({
        requestId: 'req-fallback-1',
        markdown: '转换结果',
        invocationId: inv!.invocationId,
        allowTargetFallback: true,
        currentVaultPath: vault1,
        sessionUnlocked: true,
        verifyNote,
        sendToRenderer: (req) => {
          sentRequests.push(req)
          queueMicrotask(() => coordinator.ackInsert(req.requestId, { status: 'inserted' }))
          return true
        }
      })
      expect(fallbackRes.status).toBe('inserted')
      expect(sentRequests).toHaveLength(1)
      expect(sentRequests[0].noteId).toBe(noteB.id)
      expect(sentRequests[0].mode).toBe('insert')

      // 3. Vault switched -> returns vault-changed
      const vaultChangedRes = await coordinator.dispatchInsert({
        markdown: '转换结果',
        invocationId: inv!.invocationId,
        currentVaultPath: '/other/vault',
        sessionUnlocked: true,
        sendToRenderer: () => true
      })
      expect(vaultChangedRes.status).toBe('vault-changed')

      // 4. Switch back to Note A, but Note A was modified in DB (revision bumped) -> source-modified!
      db.updateNote(noteA.id, { contentMd: '已被修改的正文' })
      coordinator.setActiveTarget(
        {
          vaultPath: vault1,
          noteId: noteA.id,
          noteTitle: noteA.title,
          revision: 2,
          isLocked: false,
          sessionUnlocked: true
        },
        vault1
      )
      const modifiedRes = await coordinator.dispatchInsert({
        markdown: '转换结果',
        invocationId: inv!.invocationId,
        currentVaultPath: vault1,
        sessionUnlocked: true,
        verifyNote,
        sendToRenderer: () => true
      })
      expect(modifiedRes.status).toBe('source-modified')

      // 5. Lock Note A with locked session -> returns locked!
      db.setNoteLocked(noteA.id, true)
      const lockedRes = await coordinator.dispatchInsert({
        markdown: '转换结果',
        currentVaultPath: vault1,
        sessionUnlocked: false,
        verifyNote,
        sendToRenderer: () => true
      })
      expect(lockedRes.status).toBe('locked')

      // 6. Timeout followed by late ack + retry with same requestId -> deduplicates to 'duplicate' (NEVER double-inserts!)
      db.setNoteLocked(noteA.id, false)
      let dispatchCount = 0
      const timedOut = await coordinator.dispatchInsert({
        requestId: 'req-late-ack',
        markdown: '一次性插入',
        currentVaultPath: vault1,
        sessionUnlocked: true,
        verifyNote,
        timeoutMs: 25,
        sendToRenderer: () => {
          dispatchCount++
          return true
        }
      })
      expect(timedOut.status).toBe('unavailable')
      expect(dispatchCount).toBe(1)

      // Late ack arrives after timeout
      coordinator.ackInsert('req-late-ack', { status: 'inserted' })

      // Retrying the exact same requestId MUST return duplicate without sending a second insert!
      const retried = await coordinator.dispatchInsert({
        requestId: 'req-late-ack',
        markdown: '一次性插入',
        currentVaultPath: vault1,
        sessionUnlocked: true,
        verifyNote,
        sendToRenderer: () => {
          dispatchCount++
          return true
        }
      })
      expect(retried.status).toBe('duplicate')
      expect(dispatchCount).toBe(1)
    } finally {
      db.close()
    }
  })

  it('preflights screenshot/pin inserts before saving PNG, rolls back newly-created orphans on failure, and never deletes existing/referenced attachments', async () => {
    const db = new VaultDatabase(makeTempDir('mv-p0-shot-'), 'Mac', { deferStartupBackup: true })
    const coordinator = new PluginWritebackCoordinator()

    try {
      db.setLockPassword('pass1234')
      const note = db.createNote({ title: '图文笔记', contentMd: '正文' })
      const verifyNote = (id: string) => {
        const n = db.getNote(id)
        return n
          ? { exists: true, isDeleted: n.isDeleted, isLocked: n.isLocked, revision: n.revision, title: n.title }
          : { exists: false, isDeleted: true, isLocked: false, revision: 0, title: '' }
      }

      const freshPng = Buffer.from('FAKE_PNG_BINARY_FRESH_001')
      const saveSpy = vi.fn(async (buf: Buffer, name: string, mime: string) => {
        const att = db.saveAttachmentBuffer(buf, name, mime)
        return { id: att.id, relPath: att.relPath }
      })

      // 1. No active note -> preflight rejects BEFORE saving any attachment!
      const noNoteRes = await coordinator.insertAttachmentWithConfirm({
        buffer: freshPng,
        fileName: 'shot-1.png',
        currentVaultPath: db.paths.root,
        sessionUnlocked: true,
        verifyNote,
        findExistingBySha256: (sha) => db.findAttachmentBySha256(sha),
        saveAttachment: saveSpy,
        rollbackUnreferencedAttachment: (id) => {
          db.deleteAttachmentIfUnreferenced(id)
        },
        sendToRenderer: () => true
      })
      expect(noNoteRes.ok).toBe(false)
      expect(noNoteRes.status).toBe('no-note')
      expect(saveSpy).not.toHaveBeenCalled()
      expect(db.findOrphanAttachments()).toHaveLength(0)

      // 2. Active unlocked note, but renderer fails insert -> newly created PNG is rolled back cleanly!
      coordinator.setActiveTarget(
        {
          vaultPath: db.paths.root,
          noteId: note.id,
          noteTitle: note.title,
          revision: note.revision,
          isLocked: false,
          sessionUnlocked: true
        },
        db.paths.root
      )
      const failInsertRes = await coordinator.insertAttachmentWithConfirm({
        buffer: freshPng,
        fileName: 'shot-2.png',
        currentVaultPath: db.paths.root,
        sessionUnlocked: true,
        verifyNote,
        findExistingBySha256: (sha) => db.findAttachmentBySha256(sha),
        saveAttachment: saveSpy,
        rollbackUnreferencedAttachment: (id) => {
          db.deleteAttachmentIfUnreferenced(id)
        },
        sendToRenderer: (req) => {
          queueMicrotask(() => coordinator.ackInsert(req.requestId, { status: 'note-changed' }))
          return true
        }
      })
      expect(failInsertRes.ok).toBe(false)
      expect(failInsertRes.status).toBe('note-changed')
      expect(saveSpy).toHaveBeenCalledTimes(1)
      expect(db.findOrphanAttachments()).toHaveLength(0)

      // 3. Pre-existing attachment referenced by another note MUST NEVER be deleted when a new insert fails!
      const sharedPng = Buffer.from('FAKE_PNG_BINARY_SHARED_002')
      const existingAtt = db.saveAttachmentBuffer(sharedPng, 'existing.png', 'image/png')
      const otherNote = db.createNote({
        title: '已有引用笔记',
        contentMd: `引用了图片 ![img](${existingAtt.relPath})`
      })
      const existingDiskPath = resolveVaultAssetPath(db.paths.root, existingAtt.relPath)
      expect(fs.existsSync(existingDiskPath)).toBe(true)

      const failSharedRes = await coordinator.insertAttachmentWithConfirm({
        buffer: sharedPng,
        fileName: 'shot-shared.png',
        currentVaultPath: db.paths.root,
        sessionUnlocked: true,
        verifyNote,
        findExistingBySha256: (sha) => db.findAttachmentBySha256(sha),
        saveAttachment: saveSpy,
        rollbackUnreferencedAttachment: (id) => {
          db.deleteAttachmentIfUnreferenced(id)
        },
        sendToRenderer: (req) => {
          queueMicrotask(() => coordinator.ackInsert(req.requestId, { status: 'unavailable' }))
          return true
        }
      })
      expect(failSharedRes.ok).toBe(false)
      // Pre-existing shared PNG MUST remain intact on disk and active in DB!
      expect(fs.existsSync(existingDiskPath)).toBe(true)
      expect(db.deleteAttachmentIfUnreferenced(existingAtt.id)).toBe(false)
      expect(db.getNote(otherNote.id)?.contentMd).toContain(existingAtt.relPath)

      // 4. Successful confirmed insert preserves attachment and deduplicates retry by requestId
      const okPng = Buffer.from('FAKE_PNG_BINARY_OK_003')
      const okRes = await coordinator.insertAttachmentWithConfirm({
        requestId: 'shot-req-ok',
        buffer: okPng,
        fileName: 'shot-ok.png',
        currentVaultPath: db.paths.root,
        sessionUnlocked: true,
        verifyNote,
        findExistingBySha256: (sha) => db.findAttachmentBySha256(sha),
        saveAttachment: saveSpy,
        rollbackUnreferencedAttachment: (id) => {
          db.deleteAttachmentIfUnreferenced(id)
        },
        sendToRenderer: (req) => {
          queueMicrotask(() => coordinator.ackInsert(req.requestId, { status: 'inserted' }))
          return true
        }
      })
      expect(okRes.ok).toBe(true)
      expect(okRes.status).toBe('inserted')
      expect(okRes.relPath).toBeTruthy()
      expect(fs.existsSync(resolveVaultAssetPath(db.paths.root, okRes.relPath!))).toBe(true)

      const dupRes = await coordinator.insertAttachmentWithConfirm({
        requestId: 'shot-req-ok',
        buffer: okPng,
        fileName: 'shot-ok.png',
        currentVaultPath: db.paths.root,
        sessionUnlocked: true,
        verifyNote,
        findExistingBySha256: (sha) => db.findAttachmentBySha256(sha),
        saveAttachment: saveSpy,
        rollbackUnreferencedAttachment: (id) => {
          db.deleteAttachmentIfUnreferenced(id)
        },
        sendToRenderer: () => {
          throw new Error('Should never re-dispatch duplicate requestId')
        }
      })
      expect(dupRes.ok).toBe(true)
      expect(dupRes.status).toBe('duplicate')
    } finally {
      db.close()
    }
  })
})

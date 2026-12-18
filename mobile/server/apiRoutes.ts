import crypto from 'node:crypto'
import fs from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolveVaultAssetPath, mimeTypeFromExt, extFromMimeType } from '@core/pathUtils'
import { parseNaturalReminderInput } from '@shared/naturalTime'
import type {
  GitAuthType,
  Note,
  NoteQueryFilter,
  NoteSummary,
  ReminderCreateInput,
  ReminderUpdatePatch
} from '@shared/types'
import { MobileAuthService } from './auth'
import { buildRemindersIcsFeed } from './icsFeed'
import { MobileVaultService } from './vaultService'

const MAX_JSON_BODY_BYTES = 20 * 1024 * 1024 // 20 MB (supports base64 photo upload)

export function sendJson(
  res: ServerResponse,
  statusCode: number,
  data: unknown,
  extraHeaders?: Record<string, string | string[]>
): void {
  const payload = JSON.stringify(data)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(extraHeaders || {})
  })
  res.end(payload)
}

async function readJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    let tooLarge = false

    req.on('data', (chunk: Buffer) => {
      total += chunk.length
      if (total > MAX_JSON_BODY_BYTES) {
        tooLarge = true
        req.destroy()
        reject(new Error('请求体超出 20 MB 限制'))
        return
      }
      chunks.push(chunk)
    })

    req.on('end', () => {
      if (tooLarge) return
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) {
        resolve({} as T)
        return
      }
      try {
        resolve(JSON.parse(raw) as T)
      } catch {
        reject(new Error('无效的 JSON 请求格式'))
      }
    })

    req.on('error', (err) => {
      if (!tooLarge) reject(err)
    })
  })
}

function parseDataUrlImage(dataUrl: string): { buffer: Buffer; mimeType: string } {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(dataUrl.trim())
  if (!match) {
    throw new Error('仅支持有效的 Base64 图片格式')
  }
  const mimeType = match[1].toLowerCase()
  const allowed = new Set([
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/webp',
    'image/gif',
    'image/avif'
  ])
  if (!allowed.has(mimeType)) {
    throw new Error(`不支持的图片格式：${mimeType}`)
  }
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64')
  if (buffer.length === 0 || buffer.length > 15 * 1024 * 1024) {
    throw new Error('图片大小需在 1B 到 15MB 之间')
  }
  return { buffer, mimeType }
}

function redactSummaryIfLocked(note: NoteSummary, unlocked: boolean): NoteSummary {
  if (!note.isLocked || unlocked) return note
  return {
    ...note,
    summary: '🔒 已加锁笔记，解锁后查看内容'
  }
}

function redactNoteIfLocked(note: Note, unlocked: boolean): Note {
  if (!note.isLocked || unlocked) return note
  return {
    ...note,
    summary: '🔒 已加锁笔记，解锁后查看内容',
    contentMd: '',
    lockedContentRedacted: true
  }
}

function safeTokenEquals(a: string, b: string): boolean {
  if (!a || !b) return false
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  if (ba.length !== bb.length) return false
  return crypto.timingSafeEqual(ba, bb)
}

export interface ApiRouterContext {
  vaultService: MobileVaultService
  authService: MobileAuthService
}

export async function handleApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: ApiRouterContext
): Promise<boolean> {
  const pathname = url.pathname
  if (!pathname.startsWith('/api/')) return false

  const method = (req.method || 'GET').toUpperCase()
  const { vaultService, authService } = ctx
  const configStore = vaultService.configStore

  try {
    // 1. Public Health Check
    if (method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        service: 'markvault-mobile',
        version: '0.1.0',
        now: Date.now()
      })
      return true
    }

    // 2. Public Calendar `.ics` subscription feed (authenticated by secret token in URL)
    const icsMatch = /^\/api\/calendar\/([a-f0-9]{16,64})\.ics$/i.exec(pathname)
    if (method === 'GET' && icsMatch) {
      const expected = configStore.get().notifications.icsToken
      if (!safeTokenEquals(icsMatch[1], expected)) {
        sendJson(res, 403, { error: '无效的日历订阅令牌' })
        return true
      }
      const reminders = vaultService.getDb().listReminders({ includeDone: false })
      const ics = buildRemindersIcsFeed(reminders)
      res.writeHead(200, {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'inline; filename="markvault-reminders.ics"',
        'Cache-Control': 'no-cache'
      })
      res.end(ics)
      return true
    }

    // 3. Auth endpoints
    if (method === 'GET' && pathname === '/api/auth/status') {
      const session = authService.authenticateRequest(req)
      sendJson(res, 200, {
        authenticated: Boolean(session),
        noteLockUnlocked: session ? authService.isNoteLockUnlocked(session.sid) : false
      })
      return true
    }

    if (method === 'POST' && pathname === '/api/auth/login') {
      const body = await readJsonBody<{ pin?: string }>(req)
      const result = authService.loginWithPin(
        String(body.pin || ''),
        authService.getClientKey(req)
      )
      if (!result.ok) {
        sendJson(res, result.retryAfterSec ? 429 : 401, {
          error: result.error,
          retryAfterSec: result.retryAfterSec
        })
        return true
      }
      sendJson(
        res,
        200,
        { ok: true, token: result.token, expiresAt: result.expiresAt },
        { 'Set-Cookie': result.cookieHeader }
      )
      return true
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      const session = authService.authenticateRequest(req)
      if (session) authService.lockNotesForSession(session.sid)
      sendJson(res, 200, { ok: true }, { 'Set-Cookie': authService.getLogoutCookieHeader() })
      return true
    }

    // --- All remaining routes require authentication ---
    const queryToken = pathname === '/api/events' ? url.searchParams.get('token') : null
    const session = authService.authenticateRequest(req, queryToken)
    if (!session) {
      sendJson(res, 401, { error: '请先输入访问口令登录' })
      return true
    }

    const noteLockUnlocked = authService.isNoteLockUnlocked(session.sid)
    const db = vaultService.getDb()

    // 4. Server-Sent Events (Real-time sync status, vault reloads, due reminders)
    if (method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      })

      const writeEvent = (type: string, data: unknown) => {
        if (res.writableEnded) return
        res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
      }

      writeEvent('sync_status', vaultService.getSyncStatus())
      const unsubscribe = vaultService.subscribeEvents((evt) => {
        writeEvent(evt.type, evt.payload)
      })
      const heartbeat = setInterval(() => {
        if (!res.writableEnded) res.write(': ping\n\n')
      }, 25_000)

      req.on('close', () => {
        clearInterval(heartbeat)
        unsubscribe()
      })
      return true
    }

    // 5. Bootstrap payload
    if (method === 'GET' && pathname === '/api/bootstrap') {
      sendJson(res, 200, {
        config: configStore.getPublicConfig(),
        syncStatus: vaultService.getSyncStatus(),
        stats: db.getLightStats(),
        folders: db.listFolders(),
        tags: db.listTags(),
        lockStatus: db.getLockStatus(noteLockUnlocked),
        reminderBadges: db.getReminderBadgeCounts(),
        dailySummary: db.getDailySummary(undefined, noteLockUnlocked)
      })
      return true
    }

    // 6. Vault Asset streaming (`assets/...`)
    if (method === 'GET' && pathname.startsWith('/api/assets/')) {
      const rawRel = decodeURIComponent(pathname.slice('/api/assets/'.length))
      const relPath = rawRel.startsWith('assets/') ? rawRel : `assets/${rawRel}`
      const fullPath = resolveVaultAssetPath(db.paths.root, relPath)
      if (!fs.existsSync(fullPath)) {
        sendJson(res, 404, { error: '附件不存在' })
        return true
      }
      const stat = fs.statSync(fullPath)
      const ext = fullPath.includes('.') ? fullPath.slice(fullPath.lastIndexOf('.') + 1) : ''
      const mimeType = mimeTypeFromExt(ext)
      const etag = `"${stat.size}-${Math.floor(stat.mtimeMs)}"`
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304)
        res.end()
        return true
      }
      res.writeHead(200, {
        'Content-Type': mimeType,
        'Content-Length': String(stat.size),
        ETag: etag,
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff'
      })
      fs.createReadStream(fullPath).pipe(res)
      return true
    }

    // 7. Upload attachment (Camera / Photo library -> Vault/assets/)
    if (method === 'POST' && pathname === '/api/attachments') {
      const body = await readJsonBody<{ dataUrl?: string; fileName?: string }>(req)
      const { buffer, mimeType } = parseDataUrlImage(String(body.dataUrl || ''))
      const ext = extFromMimeType(mimeType)
      const fileName = String(body.fileName || `photo-${Date.now()}.${ext}`).trim()
      const attachment = await vaultService.runMutation((d) =>
        d.saveAttachmentBuffer(buffer, fileName, mimeType)
      )
      sendJson(res, 200, {
        attachment,
        markdown: `![${attachment.originalName || '图片'}](${attachment.relPath})`,
        url: `/api/assets/${encodeURI(attachment.relPath)}`
      })
      return true
    }

    // 8. Notes endpoints
    if (method === 'GET' && pathname === '/api/notes') {
      const search = (url.searchParams.get('search') || '').trim()
      const folderId = url.searchParams.get('folderId')
      const tagId = url.searchParams.get('tagId')
      const limitParam = Number.parseInt(url.searchParams.get('limit') || '200', 10)
      const filter: NoteQueryFilter = {
        limit: Number.isFinite(limitParam) ? Math.max(1, Math.min(500, limitParam)) : 200,
        prioritizePinned: true
      }
      if (folderId === '__uncategorized__') {
        filter.folderId = null
      } else if (folderId) {
        filter.folderId = folderId
      }
      if (tagId) filter.tagId = tagId
      if (url.searchParams.get('pinnedOnly') === '1') filter.pinnedOnly = true
      if (url.searchParams.get('favoritesOnly') === '1') filter.favoritesOnly = true
      if (url.searchParams.get('lockedOnly') === '1') filter.lockedOnly = true
      if (url.searchParams.get('conflictsOnly') === '1') filter.conflictsOnly = true
      const sortBy = url.searchParams.get('sortBy')
      if (sortBy === 'updated_at' || sortBy === 'created_at' || sortBy === 'title') {
        filter.sortBy = sortBy
      }

      if (search) {
        const results = db.searchNotes(search, filter).map((item) => ({
          note: redactSummaryIfLocked(item.note, noteLockUnlocked),
          snippet: item.note.isLocked && !noteLockUnlocked ? '🔒 已加锁笔记' : item.snippet
        }))
        sendJson(res, 200, { mode: 'search', results })
        return true
      }

      const notes = db.listNotes(filter).map((n) => redactSummaryIfLocked(n, noteLockUnlocked))
      sendJson(res, 200, { mode: 'list', notes })
      return true
    }

    if (method === 'GET' && pathname === '/api/notes/resolve-wiki') {
      const target = (url.searchParams.get('target') || '').trim()
      if (!target) {
        sendJson(res, 400, { error: '缺少双链目标' })
        return true
      }
      const resolved = db.resolveWikiLinkNote(target)
      sendJson(res, 200, {
        found: Boolean(resolved.note),
        noteId: resolved.note?.id ?? null,
        title: resolved.note?.title ?? null,
        heading: resolved.targetHeading ?? null
      })
      return true
    }

    if (method === 'POST' && pathname === '/api/notes') {
      const body = await readJsonBody<{
        title?: string
        contentMd?: string
        folderId?: string | null
        tagNames?: string[]
      }>(req)
      const note = await vaultService.runMutation((d) => {
        const created = d.createNote({
          title: String(body.title || '').trim() || '未命名笔记',
          contentMd: String(body.contentMd || ''),
          folderId: body.folderId ?? null
        })
        if (Array.isArray(body.tagNames)) {
          for (const rawName of body.tagNames) {
            const clean = String(rawName || '').trim()
            if (!clean) continue
            const tag = d.createOrGetTag(clean)
            d.addTagToNote(created.id, tag.id)
          }
          return d.getNote(created.id) || created
        }
        return created
      })
      sendJson(res, 201, { note })
      return true
    }

    const noteToggleTaskMatch = /^\/api\/notes\/([^/]+)\/toggle-task$/.exec(pathname)
    if (method === 'POST' && noteToggleTaskMatch) {
      const noteId = decodeURIComponent(noteToggleTaskMatch[1])
      if (db.getNoteLockFlag(noteId) && !noteLockUnlocked) {
        sendJson(res, 423, { error: '请先解锁私密笔记' })
        return true
      }
      const body = await readJsonBody<{ lineIndex?: number }>(req)
      const lineIndex = Number(body.lineIndex)
      if (!Number.isInteger(lineIndex) || lineIndex < 0) {
        sendJson(res, 400, { error: '无效的任务行号' })
        return true
      }
      const updated = await vaultService.runMutation((d) => d.toggleNoteTaskLine(noteId, lineIndex))
      if (!updated) {
        sendJson(res, 404, { error: '未找到笔记或对应待办项' })
        return true
      }
      sendJson(res, 200, { note: updated })
      return true
    }

    const noteIdMatch = /^\/api\/notes\/([^/]+)$/.exec(pathname)
    if (noteIdMatch) {
      const noteId = decodeURIComponent(noteIdMatch[1])
      if (method === 'GET') {
        const rawNote = db.getNote(noteId)
        if (!rawNote) {
          sendJson(res, 404, { error: '笔记不存在' })
          return true
        }
        const backlinks = db
          .getBacklinks(noteId)
          .map((n) => redactSummaryIfLocked(n, noteLockUnlocked))
        sendJson(res, 200, {
          note: redactNoteIfLocked(rawNote, noteLockUnlocked),
          backlinks
        })
        return true
      }

      if (method === 'PATCH') {
        if (db.getNoteLockFlag(noteId) && !noteLockUnlocked) {
          sendJson(res, 423, { error: '请先解锁私密笔记再编辑' })
          return true
        }
        const body = await readJsonBody<{
          title?: string
          contentMd?: string
          folderId?: string | null
          isPinned?: boolean
          isFavorite?: boolean
          baseRevision?: number
        }>(req)
        const patch = {
          ...(body.title !== undefined ? { title: String(body.title) } : {}),
          ...(body.contentMd !== undefined ? { contentMd: String(body.contentMd) } : {}),
          ...(body.folderId !== undefined ? { folderId: body.folderId } : {}),
          ...(body.isPinned !== undefined ? { isPinned: Boolean(body.isPinned) } : {}),
          ...(body.isFavorite !== undefined ? { isFavorite: Boolean(body.isFavorite) } : {})
        }
        const result = await vaultService.runMutation((d) => {
          if (typeof body.baseRevision === 'number') {
            return d.updateNote(noteId, patch, body.baseRevision)
          }
          const updated = d.updateNote(noteId, patch)
          return { status: 'ok' as const, note: updated }
        })
        sendJson(res, 200, result)
        return true
      }

      if (method === 'DELETE') {
        if (db.getNoteLockFlag(noteId) && !noteLockUnlocked) {
          sendJson(res, 423, { error: '请先解锁私密笔记再删除' })
          return true
        }
        await vaultService.runMutation((d) => d.softDeleteNote(noteId))
        sendJson(res, 200, { ok: true })
        return true
      }
    }

    // 9. Note Lock (shares exact password hash stored inside desktop MarkVault's notes.sqlite!)
    if (method === 'POST' && pathname === '/api/lock/unlock') {
      const body = await readJsonBody<{ password?: string }>(req)
      const pwd = String(body.password || '')
      if (!db.hasLockPassword()) {
        authService.markNoteLockUnlocked(session.sid)
        sendJson(res, 200, { ok: true, lockStatus: db.getLockStatus(true) })
        return true
      }
      if (!db.verifyLockPassword(pwd)) {
        sendJson(res, 401, { error: '笔记解锁密码错误' })
        return true
      }
      authService.markNoteLockUnlocked(session.sid)
      sendJson(res, 200, { ok: true, lockStatus: db.getLockStatus(true) })
      return true
    }

    if (method === 'POST' && pathname === '/api/lock/lock') {
      authService.lockNotesForSession(session.sid)
      sendJson(res, 200, { ok: true, lockStatus: db.getLockStatus(false) })
      return true
    }

    // 10. Daily Memo & Quick Capture
    if (method === 'GET' && pathname === '/api/daily') {
      const dateKey = url.searchParams.get('dateKey') || undefined
      sendJson(res, 200, {
        summary: db.getDailySummary(dateKey, noteLockUnlocked)
      })
      return true
    }

    if (method === 'POST' && pathname === '/api/daily/memo') {
      const body = await readJsonBody<{
        text?: string
        dateKey?: string
        imageDataUrl?: string
        imageName?: string
      }>(req)
      let text = String(body.text || '').trim()
      const resData = await vaultService.runMutation((d) => {
        if (body.imageDataUrl) {
          const { buffer, mimeType } = parseDataUrlImage(body.imageDataUrl)
          const ext = extFromMimeType(mimeType)
          const att = d.saveAttachmentBuffer(
            buffer,
            String(body.imageName || `capture-${Date.now()}.${ext}`),
            mimeType
          )
          const imgMd = `![${att.originalName || '图片'}](${att.relPath})`
          text = text ? `${text}\n${imgMd}` : imgMd
        }
        if (!text) throw new Error('请输入速记内容或选择一张图片')
        return d.appendDailyMemo(text, body.dateKey)
      })
      sendJson(res, 201, {
        ...resData,
        summary: db.getDailySummary(body.dateKey, noteLockUnlocked)
      })
      return true
    }

    // 11. Reminders (Full parity with Desktop MarkVault natural-language & interval reminders!)
    if (method === 'GET' && pathname === '/api/reminders') {
      const includeDone = url.searchParams.get('includeDone') !== '0'
      sendJson(res, 200, {
        items: db.listReminders({ includeDone }),
        badges: db.getReminderBadgeCounts()
      })
      return true
    }

    if (method === 'POST' && pathname === '/api/reminders/parse') {
      const body = await readJsonBody<{ text?: string }>(req)
      const parsed = parseNaturalReminderInput(String(body.text || ''))
      sendJson(res, 200, { parsed })
      return true
    }

    if (method === 'POST' && pathname === '/api/reminders') {
      const body = await readJsonBody<ReminderCreateInput & { naturalText?: string }>(req)
      const item = await vaultService.runMutation(
        (d) => {
          if (body.naturalText && !body.title) {
            const parsed = parseNaturalReminderInput(body.naturalText)
            return d.createReminder({
              title: parsed.cleanTitle || body.naturalText.trim(),
              detail: body.detail || '',
              noteId: body.noteId ?? null,
              mode: parsed.mode,
              remindAt: parsed.remindAt,
              repeatRule: parsed.repeatRule,
              intervalMinutes: parsed.intervalMinutes,
              intervalDays: parsed.intervalDays,
              windowStartMin: parsed.windowStartMin,
              windowEndMin: parsed.windowEndMin,
              anchorAt: parsed.anchorAt,
              priority: body.priority ?? 0
            })
          }
          return d.createReminder({
            title: String(body.title || '').trim(),
            detail: body.detail || '',
            noteId: body.noteId ?? null,
            mode: body.mode,
            remindAt: body.remindAt ?? null,
            repeatRule: body.repeatRule,
            intervalMinutes: body.intervalMinutes ?? null,
            intervalDays: body.intervalDays,
            windowStartMin: body.windowStartMin ?? null,
            windowEndMin: body.windowEndMin ?? null,
            anchorAt: body.anchorAt ?? null,
            priority: body.priority ?? 0
          })
        },
        { rearmReminders: true }
      )
      sendJson(res, 201, { item, badges: db.getReminderBadgeCounts() })
      return true
    }

    const remToggleMatch = /^\/api\/reminders\/([^/]+)\/toggle$/.exec(pathname)
    if (method === 'POST' && remToggleMatch) {
      const id = decodeURIComponent(remToggleMatch[1])
      const body = await readJsonBody<{ done?: boolean; completeOccurrence?: boolean }>(req)
      const item = await vaultService.runMutation(
        (d) => {
          const existing = d.getReminder(id)
          if (!existing) throw new Error('未找到提醒事项')
          if (body.completeOccurrence || (existing.mode === 'interval' && !existing.isDone && body.done !== false)) {
            return d.completeReminderOccurrence(id)
          }
          return d.toggleReminderDone(id, body.done)
        },
        { rearmReminders: true }
      )
      sendJson(res, 200, { item, badges: db.getReminderBadgeCounts() })
      return true
    }

    const remSnoozeMatch = /^\/api\/reminders\/([^/]+)\/snooze$/.exec(pathname)
    if (method === 'POST' && remSnoozeMatch) {
      const id = decodeURIComponent(remSnoozeMatch[1])
      const body = await readJsonBody<{ minutes?: number }>(req)
      const minutes = Math.max(1, Math.min(24 * 60, Number(body.minutes) || 10))
      const result = await vaultService.runMutation(
        (d) => d.snoozeReminderWithResult(id, minutes),
        { rearmReminders: true }
      )
      sendJson(res, 200, { ...result, badges: db.getReminderBadgeCounts() })
      return true
    }

    const remPauseMatch = /^\/api\/reminders\/([^/]+)\/pause$/.exec(pathname)
    if (method === 'POST' && remPauseMatch) {
      const id = decodeURIComponent(remPauseMatch[1])
      const body = await readJsonBody<{ paused?: boolean }>(req)
      const item = await vaultService.runMutation(
        (d) => d.setReminderPaused(id, Boolean(body.paused)),
        { rearmReminders: true }
      )
      sendJson(res, 200, { item, badges: db.getReminderBadgeCounts() })
      return true
    }

    const remIdMatch = /^\/api\/reminders\/([^/]+)$/.exec(pathname)
    if (remIdMatch) {
      const id = decodeURIComponent(remIdMatch[1])
      if (method === 'PATCH') {
        const body = await readJsonBody<ReminderUpdatePatch>(req)
        const item = await vaultService.runMutation((d) => d.updateReminder(id, body), {
          rearmReminders: true
        })
        sendJson(res, 200, { item, badges: db.getReminderBadgeCounts() })
        return true
      }
      if (method === 'DELETE') {
        await vaultService.runMutation((d) => d.deleteReminder(id), { rearmReminders: true })
        sendJson(res, 200, { ok: true, badges: db.getReminderBadgeCounts() })
        return true
      }
    }

    // 12. Git Sync & Local Vault Import
    if (method === 'GET' && pathname === '/api/sync/status') {
      sendJson(res, 200, {
        status: vaultService.getSyncStatus(),
        git: configStore.getGitConfig(),
        logs: db.listSyncLogs(25)
      })
      return true
    }

    if (method === 'POST' && pathname === '/api/sync/now') {
      const result = await vaultService.triggerSyncNow()
      sendJson(res, 200, {
        result,
        status: vaultService.getSyncStatus(),
        logs: db.listSyncLogs(25)
      })
      return true
    }

    if (method === 'PUT' && pathname === '/api/sync/config') {
      const body = await readJsonBody<{
        remoteUrl?: string
        branch?: string
        authType?: GitAuthType
        username?: string
        token?: string
        clearToken?: boolean
        autoSyncEnabled?: boolean
        syncIntervalMinutes?: number
        debounceSeconds?: number
      }>(req)
      const git = configStore.updateGitConfig(body)
      vaultService.onGitConfigUpdated()
      sendJson(res, 200, { git, status: vaultService.getSyncStatus() })
      return true
    }

    if (method === 'POST' && pathname === '/api/sync/test') {
      const body = await readJsonBody<{
        remoteUrl?: string
        branch?: string
        authType?: GitAuthType
        username?: string
        token?: string
      }>(req)
      const result = await vaultService.testGitRemote({
        remoteUrl: String(body.remoteUrl || configStore.getGitConfig().remoteUrl),
        branch: body.branch,
        authType: body.authType,
        username: body.username,
        token: body.token
      })
      sendJson(res, 200, result)
      return true
    }

    if (method === 'POST' && pathname === '/api/sync/clone') {
      const body = await readJsonBody<{
        remoteUrl?: string
        branch?: string
        authType?: GitAuthType
        username?: string
        token?: string
        autoSyncEnabled?: boolean
        syncIntervalMinutes?: number
      }>(req)
      const result = await vaultService.cloneAndBindGitRepo({
        remoteUrl: String(body.remoteUrl || ''),
        branch: body.branch,
        authType: body.authType,
        username: body.username,
        token: body.token,
        autoSyncEnabled: body.autoSyncEnabled,
        syncIntervalMinutes: body.syncIntervalMinutes
      })
      sendJson(res, 200, {
        ...result,
        git: configStore.getGitConfig(),
        status: vaultService.getSyncStatus()
      })
      return true
    }

    if (method === 'POST' && pathname === '/api/sync/import-local') {
      const body = await readJsonBody<{ sourceVaultPath?: string }>(req)
      const result = await vaultService.importFromLocalDesktopVault(
        String(body.sourceVaultPath || '')
      )
      sendJson(res, 200, result)
      return true
    }

    // 13. Web Push & Bark Notification Settings
    if (method === 'GET' && pathname === '/api/push/config') {
      sendJson(res, 200, configStore.getPublicConfig().notifications)
      return true
    }

    if (method === 'POST' && pathname === '/api/push/subscribe') {
      const body = await readJsonBody<{
        subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }
        deviceLabel?: string
      }>(req)
      const sub = body.subscription
      const record = configStore.upsertPushSubscription({
        endpoint: String(sub?.endpoint || ''),
        keys: {
          p256dh: String(sub?.keys?.p256dh || ''),
          auth: String(sub?.keys?.auth || '')
        },
        deviceLabel: body.deviceLabel || 'iPhone PWA'
      })
      sendJson(res, 200, {
        ok: true,
        subscription: {
          id: record.id,
          deviceLabel: record.deviceLabel,
          createdAt: record.createdAt
        },
        notifications: configStore.getPublicConfig().notifications
      })
      return true
    }

    if (method === 'POST' && pathname === '/api/push/unsubscribe') {
      const body = await readJsonBody<{ endpoint?: string; id?: string }>(req)
      const removed = configStore.removePushSubscription(String(body.endpoint || body.id || ''))
      sendJson(res, 200, {
        ok: true,
        removed,
        notifications: configStore.getPublicConfig().notifications
      })
      return true
    }

    if (method === 'PUT' && pathname === '/api/push/settings') {
      const body = await readJsonBody<{
        webPushEnabled?: boolean
        barkUrl?: string
        clearBarkUrl?: boolean
        rotateIcsToken?: boolean
      }>(req)
      configStore.updateNotifications(body)
      sendJson(res, 200, {
        ok: true,
        notifications: configStore.getPublicConfig().notifications
      })
      return true
    }

    if (method === 'POST' && pathname === '/api/push/test') {
      const summary = await vaultService.pushService.sendTestNotification()
      sendJson(res, 200, { ok: summary.webPushSent > 0 || summary.barkOk, summary })
      return true
    }

    // 14. Security & Apple Shortcuts Integration
    if (method === 'POST' && pathname === '/api/security/pin') {
      const body = await readJsonBody<{ newPin?: string }>(req)
      configStore.updatePin(String(body.newPin || ''))
      sendJson(res, 200, { ok: true, message: '访问口令已更新，请重新登录' })
      return true
    }

    if (method === 'GET' && pathname === '/api/security/shortcuts-info') {
      sendJson(res, 200, {
        apiToken: configStore.get().apiToken,
        endpoint: '/api/shortcuts/capture'
      })
      return true
    }

    if (method === 'POST' && pathname === '/api/security/rotate-token') {
      const apiToken = configStore.rotateApiToken()
      sendJson(res, 200, { ok: true, apiToken })
      return true
    }

    if (method === 'POST' && pathname === '/api/shortcuts/capture') {
      const body = await readJsonBody<{
        mode?: 'memo' | 'note' | 'reminder'
        text?: string
        title?: string
        folderName?: string
      }>(req)
      const text = String(body.text || '').trim()
      if (!text) {
        sendJson(res, 400, { error: 'text 不能为空' })
        return true
      }
      const mode = body.mode || 'memo'
      if (mode === 'reminder') {
        const parsed = parseNaturalReminderInput(text)
        const item = await vaultService.runMutation(
          (d) =>
            d.createReminder({
              title: parsed.cleanTitle || text,
              mode: parsed.mode,
              remindAt: parsed.remindAt,
              repeatRule: parsed.repeatRule,
              intervalMinutes: parsed.intervalMinutes,
              intervalDays: parsed.intervalDays,
              windowStartMin: parsed.windowStartMin,
              windowEndMin: parsed.windowEndMin,
              anchorAt: parsed.anchorAt
            }),
          { rearmReminders: true }
        )
        sendJson(res, 201, { ok: true, mode: 'reminder', item })
        return true
      }
      if (mode === 'note') {
        const note = await vaultService.runMutation((d) => {
          let folderId: string | null = null
          if (body.folderName?.trim()) {
            folderId = d.findOrCreateFolderPath([body.folderName.trim()])
          }
          const firstLine = text.split(/\r?\n/)[0].replace(/^#+\s*/, '').slice(0, 60)
          return d.createNote({
            title: body.title?.trim() || firstLine || '快捷指令笔记',
            contentMd: text,
            folderId
          })
        })
        sendJson(res, 201, { ok: true, mode: 'note', note })
        return true
      }
      const memoRes = await vaultService.runMutation((d) => d.appendDailyMemo(text))
      sendJson(res, 201, { ok: true, mode: 'memo', memo: memoRes.memo, noteId: memoRes.note.id })
      return true
    }

    sendJson(res, 404, { error: `未知接口：${method} ${pathname}` })
    return true
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    sendJson(res, 400, { error: message })
    return true
  }
}

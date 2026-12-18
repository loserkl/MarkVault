import type {
  DailySummary,
  Folder,
  GitAuthType,
  GitConfig,
  Note,
  NoteLockStatus,
  NoteSummary,
  ReminderCreateInput,
  ReminderItem,
  ReminderSnoozeResult,
  SearchResult,
  SyncLog,
  SyncResult,
  SyncStatus,
  Tag,
  VaultStats
} from '@shared/types'
import {
  browserDirectVault,
  loadDirectGitConfig,
  saveDirectGitConfig
} from './directGit/browserVault'
import { DirectGitClient, type DirectGitConfig } from './directGit/gitProvider'

const TOKEN_STORAGE_KEY = 'mv_mobile_token'
const MODE_STORAGE_KEY = 'mv_mobile_connection_mode'

export type ConnectionMode = 'direct' | 'server'

export interface PublicConfigPayload {
  deviceName: string
  vaultDir: string
  localSourceVaultPath: string
  git: GitConfig
  notifications: {
    webPushEnabled: boolean
    vapidPublicKey: string
    subscriptionCount: number
    subscriptions: Array<{
      id: string
      deviceLabel: string
      createdAt: number
      lastSuccessAt: number | null
    }>
    barkConfigured: boolean
    barkUrlMasked: string
    icsToken: string
  }
  apiTokenMasked: string
}

export interface BootstrapPayload {
  config: PublicConfigPayload
  syncStatus: SyncStatus
  stats: VaultStats
  folders: Folder[]
  tags: Tag[]
  lockStatus: NoteLockStatus
  reminderBadges: {
    pendingCount: number
    dueCount: number
    overdueCount: number
    dueTodayCount: number
  }
  dailySummary: DailySummary
}

export class ApiError extends Error {
  public readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export function getConnectionMode(): ConnectionMode {
  try {
    const saved = localStorage.getItem(MODE_STORAGE_KEY)
    if (saved === 'server' || saved === 'direct') return saved
  } catch {
    // ignore
  }
  if (loadDirectGitConfig()) return 'direct'
  return 'direct'
}

export function setConnectionMode(mode: ConnectionMode): void {
  try {
    localStorage.setItem(MODE_STORAGE_KEY, mode)
  } catch {
    // ignore
  }
}

export function isDirectMode(): boolean {
  return getConnectionMode() === 'direct'
}

export function getSavedToken(): string {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

export function setSavedToken(token: string): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token)
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY)
    }
  } catch {
    // ignore
  }
}

function maskUrlTail(raw: string): string {
  const s = raw.trim()
  if (!s) return ''
  try {
    const u = new URL(s)
    const parts = u.pathname.split('/').filter(Boolean)
    if (parts.length > 0) {
      const last = parts[parts.length - 1]
      parts[parts.length - 1] = last.length > 6 ? `${last.slice(0, 3)}•••${last.slice(-3)}` : '•••'
    }
    return `${u.origin}/${parts.join('/')}`
  } catch {
    return '••••'
  }
}

export async function probeCompanionServerAvailable(): Promise<boolean> {
  try {
    const res = await fetch('/api/health', {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(2200)
    })
    if (!res.ok) return false
    const ct = res.headers.get('content-type') || ''
    if (!ct.includes('application/json')) return false
    const data = (await res.json()) as { service?: string }
    return data.service === 'markvault-mobile'
  } catch {
    return false
  }
}

async function serverRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getSavedToken()
  const headers = new Headers(init?.headers)
  if (!headers.has('Content-Type') && init?.body) {
    headers.set('Content-Type', 'application/json')
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  const res = await fetch(path, {
    credentials: 'include',
    ...init,
    headers
  })

  const text = await res.text()
  let data: Record<string, unknown> = {}
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>
    } catch {
      data = { error: text }
    }
  }

  if (!res.ok) {
    const msg = typeof data.error === 'string' ? data.error : `请求失败 (${res.status})`
    throw new ApiError(msg, res.status)
  }

  return data as T
}

function buildDirectPublicConfig(): PublicConfigPayload {
  const cfg = loadDirectGitConfig()
  return {
    deviceName: 'MarkVault-iPhone',
    vaultDir: 'IndexedDB (WASM SQLite)',
    localSourceVaultPath: '',
    git: {
      remoteUrl: cfg?.remoteUrl || '',
      branch: cfg?.branch || 'main',
      authType: 'https_token',
      username: cfg?.username || '',
      hasToken: Boolean(cfg?.token?.trim()),
      autoSyncEnabled: cfg?.autoSyncEnabled !== false,
      syncIntervalMinutes: cfg?.syncIntervalMinutes ?? 5,
      debounceSeconds: 8,
      syncOnQuit: false,
      mirrorExportsMd: false,
      gitBinaryPath: ''
    },
    notifications: {
      webPushEnabled: false,
      vapidPublicKey: '',
      subscriptionCount: 0,
      subscriptions: [],
      barkConfigured: Boolean(cfg?.barkUrl?.trim()),
      barkUrlMasked: maskUrlTail(cfg?.barkUrl || ''),
      icsToken: ''
    },
    apiTokenMasked: ''
  }
}

export function buildClientIcsText(reminders: ReminderItem[]): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const fmtUtc = (ts: number) => {
    const d = new Date(ts)
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  }
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;')
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MarkVault//iPhone Direct PWA//ZH',
    'X-WR-CALNAME:MarkVault 提醒'
  ]
  const nowStamp = fmtUtc(Date.now())
  for (const r of reminders) {
    if (r.isDone || r.isPaused || !r.remindAt) continue
    const start = r.snoozeUntil && r.snoozeUntil > r.remindAt ? r.snoozeUntil : r.remindAt
    lines.push('BEGIN:VEVENT')
    lines.push(`UID:mv-${r.id}@markvault`)
    lines.push(`DTSTAMP:${nowStamp}`)
    lines.push(`DTSTART:${fmtUtc(start)}`)
    lines.push(`DTEND:${fmtUtc(start + 15 * 60_000)}`)
    lines.push(`SUMMARY:${esc(r.title)}`)
    if (r.detail?.trim()) lines.push(`DESCRIPTION:${esc(r.detail.trim())}`)
    if (r.mode !== 'interval') {
      if (r.repeatRule === 'daily') lines.push('RRULE:FREQ=DAILY')
      else if (r.repeatRule === 'weekdays') lines.push('RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR')
      else if (r.repeatRule === 'weekly') lines.push('RRULE:FREQ=WEEKLY')
    }
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(r.title)}`, 'TRIGGER:PT0M', 'END:VALARM')
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return `${lines.join('\r\n')}\r\n`
}

export const api = {
  authStatus: async (): Promise<{ authenticated: boolean; noteLockUnlocked: boolean; mode: ConnectionMode }> => {
    const mode = getConnectionMode()
    if (mode === 'direct') {
      const cfg = loadDirectGitConfig()
      if (cfg?.remoteUrl) {
        await browserDirectVault.ensureOpen()
        const lock = await browserDirectVault.getLockStatus()
        return { authenticated: true, noteLockUnlocked: lock.sessionUnlocked, mode: 'direct' }
      }
      return { authenticated: false, noteLockUnlocked: false, mode: 'direct' }
    }
    const res = await serverRequest<{ authenticated: boolean; noteLockUnlocked: boolean }>('/api/auth/status')
    return { ...res, mode: 'server' }
  },

  login: async (pin: string) => {
    setConnectionMode('server')
    const res = await serverRequest<{ ok: true; token: string; expiresAt: number }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ pin })
    })
    setSavedToken(res.token)
    return res
  },

  connectDirectGit: async (cfg: DirectGitConfig): Promise<{ noteCount: number; reminderCount: number; message: string }> => {
    const client = new DirectGitClient(cfg)
    const test = await client.testConnection()
    if (!test.ok) throw new Error(test.message)

    saveDirectGitConfig(cfg)
    setConnectionMode('direct')
    await browserDirectVault.ensureOpen()
    const syncRes = await browserDirectVault.syncNow(cfg, true)
    if (!syncRes.ok) {
      throw new Error(syncRes.message)
    }
    browserDirectVault.reconfigureSchedulers()
    const stats = await browserDirectVault.getStats()
    const reminders = await browserDirectVault.listReminders(false)
    return {
      noteCount: stats.noteCount,
      reminderCount: reminders.length,
      message: `已直连同步 ${stats.noteCount} 篇笔记、${reminders.length} 条待办提醒`
    }
  },

  logout: async () => {
    if (isDirectMode()) {
      await browserDirectVault.resetAndDisconnect()
      return
    }
    await serverRequest<{ ok: true }>('/api/auth/logout', { method: 'POST' })
    setSavedToken('')
  },

  bootstrap: async (): Promise<BootstrapPayload> => {
    if (isDirectMode()) {
      await browserDirectVault.ensureOpen()
      const [stats, folders, tags, lockStatus, reminderBadges, dailySummary] = await Promise.all([
        browserDirectVault.getStats(),
        browserDirectVault.listFolders(),
        browserDirectVault.listTags(),
        browserDirectVault.getLockStatus(),
        browserDirectVault.getReminderBadgeCounts(),
        browserDirectVault.getDailySummary()
      ])
      return {
        config: buildDirectPublicConfig(),
        syncStatus: browserDirectVault.getSyncStatus(),
        stats,
        folders,
        tags,
        lockStatus,
        reminderBadges,
        dailySummary
      }
    }
    return serverRequest<BootstrapPayload>('/api/bootstrap')
  },

  listNotes: async (params: {
    search?: string
    folderId?: string | null
    tagId?: string | null
    pinnedOnly?: boolean
    favoritesOnly?: boolean
    conflictsOnly?: boolean
    limit?: number
  }) => {
    if (isDirectMode()) {
      return browserDirectVault.listNotes(params)
    }
    const qs = new URLSearchParams()
    if (params.search) qs.set('search', params.search)
    if (params.folderId) qs.set('folderId', params.folderId)
    if (params.tagId) qs.set('tagId', params.tagId)
    if (params.pinnedOnly) qs.set('pinnedOnly', '1')
    if (params.favoritesOnly) qs.set('favoritesOnly', '1')
    if (params.conflictsOnly) qs.set('conflictsOnly', '1')
    if (params.limit) qs.set('limit', String(params.limit))
    return serverRequest<
      | { mode: 'list'; notes: NoteSummary[] }
      | { mode: 'search'; results: SearchResult[] }
    >(`/api/notes?${qs.toString()}`)
  },

  getNote: async (id: string) => {
    if (isDirectMode()) return browserDirectVault.getNote(id)
    return serverRequest<{ note: Note; backlinks: NoteSummary[] }>(`/api/notes/${encodeURIComponent(id)}`)
  },

  createNote: async (input: { title: string; contentMd: string; folderId?: string | null; tagNames?: string[] }) => {
    if (isDirectMode()) {
      const note = await browserDirectVault.createNote(input)
      return { note }
    }
    return serverRequest<{ note: Note }>('/api/notes', {
      method: 'POST',
      body: JSON.stringify(input)
    })
  },

  updateNote: async (
    id: string,
    patch: {
      title?: string
      contentMd?: string
      folderId?: string | null
      isPinned?: boolean
      isFavorite?: boolean
      baseRevision?: number
    }
  ) => {
    if (isDirectMode()) return browserDirectVault.updateNote(id, patch)
    return serverRequest<{ status: 'ok' | 'conflict'; note: Note; conflictCopyId?: string }>(
      `/api/notes/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch)
      }
    )
  },

  toggleNoteTask: async (id: string, lineIndex: number) => {
    if (isDirectMode()) {
      const note = await browserDirectVault.toggleNoteTaskLine(id, lineIndex)
      return { note }
    }
    return serverRequest<{ note: Note }>(`/api/notes/${encodeURIComponent(id)}/toggle-task`, {
      method: 'POST',
      body: JSON.stringify({ lineIndex })
    })
  },

  deleteNote: async (id: string) => {
    if (isDirectMode()) {
      await browserDirectVault.deleteNote(id)
      return { ok: true as const }
    }
    return serverRequest<{ ok: true }>(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  resolveWiki: async (target: string) => {
    if (isDirectMode()) return browserDirectVault.resolveWiki(target)
    return serverRequest<{ found: boolean; noteId: string | null; title: string | null; heading: string | null }>(
      `/api/notes/resolve-wiki?target=${encodeURIComponent(target)}`
    )
  },

  unlockNotes: async (password: string) => {
    if (isDirectMode()) {
      const lockStatus = await browserDirectVault.unlockNotes(password)
      return { ok: true as const, lockStatus }
    }
    return serverRequest<{ ok: true; lockStatus: NoteLockStatus }>('/api/lock/unlock', {
      method: 'POST',
      body: JSON.stringify({ password })
    })
  },

  lockNotes: async () => {
    if (isDirectMode()) {
      const lockStatus = await browserDirectVault.lockNotes()
      return { ok: true as const, lockStatus }
    }
    return serverRequest<{ ok: true; lockStatus: NoteLockStatus }>('/api/lock/lock', { method: 'POST' })
  },

  getDaily: async () => {
    if (isDirectMode()) return { summary: await browserDirectVault.getDailySummary() }
    return serverRequest<{ summary: DailySummary }>('/api/daily')
  },

  appendDailyMemo: async (input: { text: string; imageDataUrl?: string; imageName?: string }) => {
    if (isDirectMode()) return browserDirectVault.appendDailyMemo(input)
    return serverRequest<{ note: Note; summary: DailySummary }>('/api/daily/memo', {
      method: 'POST',
      body: JSON.stringify(input)
    })
  },

  uploadAttachment: async (dataUrl: string, fileName: string) => {
    if (isDirectMode()) {
      const res = await browserDirectVault.saveAttachmentFromDataUrl(dataUrl, fileName)
      return { attachment: { relPath: res.relPath }, markdown: res.markdown, url: '' }
    }
    return serverRequest<{ attachment: { relPath: string }; markdown: string; url: string }>('/api/attachments', {
      method: 'POST',
      body: JSON.stringify({ dataUrl, fileName })
    })
  },

  listReminders: async (includeDone = true) => {
    if (isDirectMode()) {
      const [items, badges] = await Promise.all([
        browserDirectVault.listReminders(includeDone),
        browserDirectVault.getReminderBadgeCounts()
      ])
      return { items, badges }
    }
    return serverRequest<{ items: ReminderItem[]; badges: BootstrapPayload['reminderBadges'] }>(
      `/api/reminders?includeDone=${includeDone ? '1' : '0'}`
    )
  },

  createReminder: async (input: ReminderCreateInput & { naturalText?: string }) => {
    if (isDirectMode()) {
      const item = await browserDirectVault.createReminder(input)
      const badges = await browserDirectVault.getReminderBadgeCounts()
      return { item, badges }
    }
    return serverRequest<{ item: ReminderItem; badges: BootstrapPayload['reminderBadges'] }>('/api/reminders', {
      method: 'POST',
      body: JSON.stringify(input)
    })
  },

  toggleReminder: async (id: string, opts?: { done?: boolean; completeOccurrence?: boolean }) => {
    if (isDirectMode()) {
      const item = await browserDirectVault.toggleReminder(id)
      const badges = await browserDirectVault.getReminderBadgeCounts()
      return { item, badges }
    }
    return serverRequest<{ item: ReminderItem; badges: BootstrapPayload['reminderBadges'] }>(
      `/api/reminders/${encodeURIComponent(id)}/toggle`,
      {
        method: 'POST',
        body: JSON.stringify(opts || {})
      }
    )
  },

  snoozeReminder: async (id: string, minutes: number) => {
    if (isDirectMode()) {
      const res = await browserDirectVault.snoozeReminder(id, minutes)
      const badges = await browserDirectVault.getReminderBadgeCounts()
      return { ...res, badges }
    }
    return serverRequest<ReminderSnoozeResult & { badges: BootstrapPayload['reminderBadges'] }>(
      `/api/reminders/${encodeURIComponent(id)}/snooze`,
      {
        method: 'POST',
        body: JSON.stringify({ minutes })
      }
    )
  },

  pauseReminder: async (id: string, paused: boolean) => {
    if (isDirectMode()) {
      const item = await browserDirectVault.pauseReminder(id, paused)
      const badges = await browserDirectVault.getReminderBadgeCounts()
      return { item, badges }
    }
    return serverRequest<{ item: ReminderItem; badges: BootstrapPayload['reminderBadges'] }>(
      `/api/reminders/${encodeURIComponent(id)}/pause`,
      {
        method: 'POST',
        body: JSON.stringify({ paused })
      }
    )
  },

  deleteReminder: async (id: string) => {
    if (isDirectMode()) {
      await browserDirectVault.deleteReminder(id)
      const badges = await browserDirectVault.getReminderBadgeCounts()
      return { ok: true as const, badges }
    }
    return serverRequest<{ ok: true; badges: BootstrapPayload['reminderBadges'] }>(
      `/api/reminders/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    )
  },

  getSyncStatus: async () => {
    if (isDirectMode()) {
      return {
        status: browserDirectVault.getSyncStatus(),
        git: buildDirectPublicConfig().git,
        logs: browserDirectVault.getSyncLogs()
      }
    }
    return serverRequest<{ status: SyncStatus; git: GitConfig; logs: SyncLog[] }>('/api/sync/status')
  },

  syncNow: async () => {
    if (isDirectMode()) {
      const result = await browserDirectVault.syncNow()
      return {
        result,
        status: browserDirectVault.getSyncStatus(),
        logs: browserDirectVault.getSyncLogs()
      }
    }
    return serverRequest<{ result: SyncResult; status: SyncStatus; logs: SyncLog[] }>('/api/sync/now', {
      method: 'POST'
    })
  },

  updateSyncConfig: async (patch: {
    remoteUrl?: string
    branch?: string
    authType?: GitAuthType
    username?: string
    token?: string
    clearToken?: boolean
    autoSyncEnabled?: boolean
    syncIntervalMinutes?: number
    debounceSeconds?: number
  }) => {
    if (isDirectMode()) {
      const current = loadDirectGitConfig() || {
        remoteUrl: '',
        branch: 'main',
        token: '',
        autoSyncEnabled: true,
        syncIntervalMinutes: 5
      }
      const next: DirectGitConfig = {
        ...current,
        ...(patch.remoteUrl !== undefined ? { remoteUrl: patch.remoteUrl.trim() } : {}),
        ...(patch.branch !== undefined ? { branch: patch.branch.trim() || 'main' } : {}),
        ...(patch.username !== undefined ? { username: patch.username.trim() } : {}),
        ...(patch.clearToken ? { token: '' } : patch.token?.trim() ? { token: patch.token.trim() } : {}),
        ...(patch.autoSyncEnabled !== undefined ? { autoSyncEnabled: patch.autoSyncEnabled } : {}),
        ...(patch.syncIntervalMinutes !== undefined ? { syncIntervalMinutes: patch.syncIntervalMinutes } : {})
      }
      saveDirectGitConfig(next)
      browserDirectVault.reconfigureSchedulers()
      return { git: buildDirectPublicConfig().git, status: browserDirectVault.getSyncStatus() }
    }
    return serverRequest<{ git: GitConfig; status: SyncStatus }>('/api/sync/config', {
      method: 'PUT',
      body: JSON.stringify(patch)
    })
  },

  testGit: async (params: {
    remoteUrl: string
    branch?: string
    authType?: GitAuthType
    username?: string
    token?: string
  }) => {
    if (isDirectMode()) {
      const current = loadDirectGitConfig()
      const client = new DirectGitClient({
        remoteUrl: params.remoteUrl,
        branch: params.branch || current?.branch || 'main',
        token: params.token?.trim() || current?.token || ''
      })
      return client.testConnection()
    }
    return serverRequest<{ ok: boolean; message: string }>('/api/sync/test', {
      method: 'POST',
      body: JSON.stringify(params)
    })
  },

  cloneGit: async (params: {
    remoteUrl: string
    branch?: string
    authType?: GitAuthType
    username?: string
    token?: string
    autoSyncEnabled?: boolean
    syncIntervalMinutes?: number
  }) => {
    if (isDirectMode()) {
      const current = loadDirectGitConfig()
      const nextCfg: DirectGitConfig = {
        remoteUrl: params.remoteUrl.trim(),
        branch: params.branch?.trim() || 'main',
        username: params.username?.trim() || current?.username || '',
        token: params.token?.trim() || current?.token || '',
        autoSyncEnabled: params.autoSyncEnabled ?? true,
        syncIntervalMinutes: params.syncIntervalMinutes ?? 5,
        barkUrl: current?.barkUrl || ''
      }
      const res = await api.connectDirectGit(nextCfg)
      return {
        ok: true as const,
        ...res,
        git: buildDirectPublicConfig().git,
        status: browserDirectVault.getSyncStatus()
      }
    }
    return serverRequest<{
      ok: true
      noteCount: number
      reminderCount: number
      message: string
      git: GitConfig
      status: SyncStatus
    }>('/api/sync/clone', {
      method: 'POST',
      body: JSON.stringify(params)
    })
  },

  importLocalVault: (sourceVaultPath: string) =>
    serverRequest<{ ok: true; copiedAssets: number; noteCount: number }>('/api/sync/import-local', {
      method: 'POST',
      body: JSON.stringify({ sourceVaultPath })
    }),

  subscribePush: (subscription: PushSubscriptionJSON, deviceLabel: string) =>
    serverRequest<{ ok: true; notifications: PublicConfigPayload['notifications'] }>(
      '/api/push/subscribe',
      {
        method: 'POST',
        body: JSON.stringify({ subscription, deviceLabel })
      }
    ),

  unsubscribePush: (endpointOrId: string) =>
    serverRequest<{ ok: true; notifications: PublicConfigPayload['notifications'] }>(
      '/api/push/unsubscribe',
      {
        method: 'POST',
        body: JSON.stringify({ endpoint: endpointOrId, id: endpointOrId })
      }
    ),

  updatePushSettings: async (patch: {
    webPushEnabled?: boolean
    barkUrl?: string
    clearBarkUrl?: boolean
    rotateIcsToken?: boolean
  }) => {
    if (isDirectMode()) {
      const current = loadDirectGitConfig()
      if (current) {
        const nextBark = patch.clearBarkUrl
          ? ''
          : patch.barkUrl !== undefined
            ? patch.barkUrl.trim().replace(/\/+$/, '')
            : current.barkUrl || ''
        saveDirectGitConfig({ ...current, barkUrl: nextBark })
      }
      return { ok: true as const, notifications: buildDirectPublicConfig().notifications }
    }
    return serverRequest<{ ok: true; notifications: PublicConfigPayload['notifications'] }>(
      '/api/push/settings',
      {
        method: 'PUT',
        body: JSON.stringify(patch)
      }
    )
  },

  testPush: async () => {
    if (isDirectMode()) {
      const bark = loadDirectGitConfig()?.barkUrl?.trim()
      if (!bark) {
        return {
          ok: false,
          summary: {
            webPushAttempted: 0,
            webPushSent: 0,
            barkAttempted: false,
            barkOk: false,
            errors: ['请先填入 Bark 推送地址']
          }
        }
      }
      try {
        const res = await fetch(
          `${bark}/${encodeURIComponent('MarkVault 推送测试')}/${encodeURIComponent('直连模式 Bark 通道已连通')}?group=MarkVault`
        )
        return {
          ok: res.ok,
          summary: {
            webPushAttempted: 0,
            webPushSent: 0,
            barkAttempted: true,
            barkOk: res.ok,
            errors: res.ok ? [] : [`Bark HTTP ${res.status}`]
          }
        }
      } catch (err) {
        return {
          ok: false,
          summary: {
            webPushAttempted: 0,
            webPushSent: 0,
            barkAttempted: true,
            barkOk: false,
            errors: [err instanceof Error ? err.message : String(err)]
          }
        }
      }
    }
    return serverRequest<{
      ok: boolean
      summary: {
        webPushAttempted: number
        webPushSent: number
        barkAttempted: boolean
        barkOk: boolean
        errors: string[]
      }
    }>('/api/push/test', { method: 'POST' })
  },

  updatePin: (newPin: string) =>
    serverRequest<{ ok: true; message: string }>('/api/security/pin', {
      method: 'POST',
      body: JSON.stringify({ newPin })
    }),

  getShortcutsInfo: () =>
    serverRequest<{ apiToken: string; endpoint: string }>('/api/security/shortcuts-info'),

  rotateApiToken: () =>
    serverRequest<{ ok: true; apiToken: string }>('/api/security/rotate-token', { method: 'POST' })
}

export async function compressImageFileToDataUrl(
  file: File,
  maxDim = 1600
): Promise<{ dataUrl: string; fileName: string }> {
  const bitmapUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('无法读取所选图片'))
      el.src = bitmapUrl
    })
    let { width, height } = img
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height)
      width = Math.max(1, Math.round(width * ratio))
      height = Math.max(1, Math.round(height * ratio))
    }
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('浏览器不支持图片处理')
    ctx.drawImage(img, 0, 0, width, height)
    const outMime = file.type === 'image/png' && file.size < 300_000 ? 'image/png' : 'image/jpeg'
    const dataUrl = canvas.toDataURL(outMime, 0.84)
    const baseName = file.name.replace(/\.[^.]+$/, '') || `photo-${Date.now()}`
    const ext = outMime === 'image/png' ? 'png' : 'jpg'
    return { dataUrl, fileName: `${baseName}.${ext}` }
  } finally {
    URL.revokeObjectURL(bitmapUrl)
  }
}

/**
 * Local loopback MCP (Model Context Protocol) Bridge Service for MarkVault.
 *
 * Security & Hot-Update Design:
 * - Binds strictly to 127.0.0.1 with Host/Origin anti-DNS-rebinding checks + 256-bit Bearer Token.
 * - Hard-isolates secret password documents (`noteKind === 'secret'`) and locked notes (`isLocked`).
 * - Deploys zero-dependency `~/.markvault/markvault-mcp.mjs` from `out/main/` so every ~4.9 MB
 *   hot update upgrades the bridge automatically without needing full installers or system Node.js.
 * - Exposes both stdio MCP (via bundled Electron `ELECTRON_RUN_AS_NODE=1` runtime) and direct
 *   Streamable HTTP JSON-RPC (`POST http://127.0.0.1:<port>/mcp`).
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import { renameSyncWithRetry } from './fsRetry'
import path from 'node:path'
import {
  DEFAULT_MCP_BRIDGE_PORT,
  maskMcpToken,
  MCP_ORGANIZER_PROMPT,
  type McpBridgeActivityItem,
  type McpBridgeClientSnippets,
  type McpBridgeConfig,
  type McpBridgeStatus,
  type McpClientTargetId,
  type McpClientTargetStatus
} from '../../shared/mcpBridge'
import type { Folder, Note, NoteSummary } from '../../shared/types'
import type { VaultDatabase } from './database'
import { MCP_STDIO_SHIM_SOURCE } from './mcpStdioShimSource'

const MAX_REQUEST_BYTES = 2 * 1024 * 1024
const MAX_ACTIVITY_ITEMS = 50
const MCP_PROTOCOL_VERSION = '2024-11-05'

interface JsonRpcRequest {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: Record<string, unknown>
}

interface McpToolDefinition {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export interface McpBridgeVaultMutationEvent {
  changedNoteIds: string[]
  deletedNoteIds?: string[]
  reminderChanged?: boolean
  summary: string
}

export interface McpBridgeServiceDeps {
  appVersion: string
  runtimeCommand?: string
  bridgeDir?: string
  getConfig: () => McpBridgeConfig
  updateConfig: (patch: Partial<McpBridgeConfig>) => McpBridgeConfig
  getDatabase: () => VaultDatabase | null
  onVaultMutated: (event: McpBridgeVaultMutationEvent) => void
  onStatusChanged?: (status: McpBridgeStatus) => void
}

function isNotePrivateForMcp(
  note: { isDeleted?: boolean; isLocked?: boolean; noteKind?: string } | null | undefined
): boolean {
  if (!note) return true
  return Boolean(note.isDeleted || note.isLocked || note.noteKind === 'secret')
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

function atomicWriteFile(filePath: string, content: string, mode?: number): void {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmp = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  )
  fs.writeFileSync(tmp, content, { encoding: 'utf8', ...(mode !== undefined ? { mode } : {}) })
  if (mode !== undefined && process.platform !== 'win32') {
    try {
      fs.chmodSync(tmp, mode)
    } catch {
      // ignore chmod failures on restricted filesystems
    }
  }
  try {
    renameSyncWithRetry(tmp, filePath)
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
    } catch {
      // ignore temp cleanup failure
    }
    throw err
  }
}

function buildFolderPathMap(folders: Folder[]): {
  pathById: Map<string, string>
  idByLowerPath: Map<string, string>
} {
  const byId = new Map<string, Folder>()
  for (const f of folders) byId.set(f.id, f)
  const pathById = new Map<string, string>()
  const idByLowerPath = new Map<string, string>()

  for (const f of folders) {
    const segs: string[] = []
    const visited = new Set<string>()
    let cur: Folder | undefined = f
    while (cur && !visited.has(cur.id)) {
      visited.add(cur.id)
      segs.unshift(cur.name)
      cur = cur.parentId ? byId.get(cur.parentId) : undefined
    }
    const fullPath = segs.join('/')
    pathById.set(f.id, fullPath)
    idByLowerPath.set(fullPath.toLowerCase(), f.id)
  }
  return { pathById, idByLowerPath }
}

function parseFolderSegments(rawPath: string): string[] {
  return rawPath
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)
}

function resolveOrCreateFolderByPath(
  db: VaultDatabase,
  folderPath: string,
  createMissing: boolean
): Folder | null {
  const segs = parseFolderSegments(folderPath)
  if (segs.length === 0) return null

  let folders = db.listFolders()
  let parentId: string | null = null
  let current: Folder | null = null

  for (const seg of segs) {
    const found = folders.find(
      (f) => f.parentId === parentId && f.name.trim().toLowerCase() === seg.toLowerCase()
    )
    if (found) {
      current = found
      parentId = found.id
    } else if (createMissing) {
      current = db.createFolder(seg, parentId)
      parentId = current.id
      folders = db.listFolders()
    } else {
      return null
    }
  }
  return current
}

function applyTagsToNote(db: VaultDatabase, noteId: string, tags: string[]): void {
  const seen = new Set<string>()
  for (const raw of tags) {
    const clean = raw.trim().replace(/^#+/, '').trim().slice(0, 32)
    if (!clean) continue
    const lower = clean.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    try {
      const tag = db.createOrGetTag(clean)
      db.addTagToNote(noteId, tag.id)
    } catch {
      // ignore invalid tag name
    }
  }
}

function formatLocalDateKey(nowMs = Date.now()): string {
  const d = new Date(nowMs)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function formatLocalTimeHm(nowMs = Date.now()): string {
  const d = new Date(nowMs)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

function insertSectionIntoDailyMarkdown(currentMd: string, sectionMd: string): string {
  const cleanSection = sectionMd.trim()
  if (!cleanSection) return currentMd
  const base = currentMd.replace(/\r\n?/g, '\n')
  const summaryHeadingRe = /^##\s+日终小结\s*$/m
  const match = summaryHeadingRe.exec(base)
  if (match) {
    const afterHeading = match.index + match[0].length
    const rest = base.slice(afterHeading)
    const nextH2 = /\n##\s+/.exec(rest)
    const insertAt = nextH2 ? afterHeading + nextH2.index : base.length
    const before = base.slice(0, insertAt).replace(/\s*$/, '')
    const after = base.slice(insertAt).replace(/^\n*/, '')
    return after ? `${before}\n\n${cleanSection}\n\n${after}` : `${before}\n\n${cleanSection}\n`
  }
  const trimmed = base.replace(/\s*$/, '')
  return trimmed ? `${trimmed}\n\n${cleanSection}\n` : `${cleanSection}\n`
}

function parseRemindAtValue(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e11 ? Math.floor(raw) : Math.floor(raw * 1000)
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return null
    if (/^\d{10,13}$/.test(trimmed)) {
      const n = Number(trimmed)
      return n > 1e11 ? Math.floor(n) : Math.floor(n * 1000)
    }
    const parsed = Date.parse(trimmed)
    if (Number.isFinite(parsed)) return Math.floor(parsed)
    throw new Error('remindAt 时间格式无效，请使用 ISO-8601（例如 2026-12-29T09:30:00+08:00）或毫秒时间戳')
  }
  throw new Error('remindAt 参数格式无效')
}

function tomlString(value: string): string {
  return JSON.stringify(value)
}

function upsertTomlMcpServerBlock(
  existingToml: string,
  command: string,
  scriptPath: string
): string {
  const block = [
    '[mcp_servers.markvault]',
    `command = ${tomlString(command)}`,
    `args = [${tomlString(scriptPath)}]`,
    '',
    '[mcp_servers.markvault.env]',
    'ELECTRON_RUN_AS_NODE = "1"'
  ].join('\n')

  const lines = existingToml.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let skipping = false
  for (const line of lines) {
    const trimmed = line.trim()
    if (/^\[/.test(trimmed)) {
      skipping =
        trimmed === '[mcp_servers.markvault]' ||
        trimmed.startsWith('[mcp_servers.markvault.')
    }
    if (!skipping) out.push(line)
  }
  const cleaned = out.join('\n').replace(/\s+$/, '')
  return cleaned ? `${cleaned}\n\n${block}\n` : `${block}\n`
}

const TOOL_DEFINITIONS: McpToolDefinition[] = [
  {
    name: 'list_folders',
    description:
      'List all folders in MarkVault with their IDs, full paths (e.g. "软件设计/JAVA"), and note counts. Call this before creating a note to place it in the right folder.',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'create_folder',
    description:
      'Create a folder in MarkVault (idempotent). Supports nested paths such as "项目/方案设计".',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Folder path using "/" separators, e.g. "技术沉淀/AI工作流".'
        }
      },
      required: ['path']
    }
  },
  {
    name: 'list_notes',
    description:
      'List recent notes in MarkVault (automatically excludes secret password documents and locked notes).',
    inputSchema: {
      type: 'object',
      properties: {
        folderId: { type: 'string', description: 'Optional folder ID to filter by.' },
        folderPath: {
          type: 'string',
          description: 'Optional folder path to filter by, e.g. "日常日记".'
        },
        tag: { type: 'string', description: 'Optional tag name to filter by.' },
        limit: { type: 'number', description: 'Max notes to return (1-50, default 20).' }
      }
    }
  },
  {
    name: 'search_notes',
    description:
      'Full-text search across MarkVault notes (automatically excludes secret password documents and locked notes). Use this to look up existing knowledge or avoid duplicate notes.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search keywords.' },
        folderId: { type: 'string', description: 'Optional folder ID scope.' },
        folderPath: { type: 'string', description: 'Optional folder path scope.' },
        limit: { type: 'number', description: 'Max results to return (1-30, default 10).' }
      },
      required: ['query']
    }
  },
  {
    name: 'read_note',
    description:
      'Read the full Markdown content, tags, folder path, and revision of a specific note by noteId. Secret password notes and locked notes are never readable.',
    inputSchema: {
      type: 'object',
      properties: {
        noteId: { type: 'string', description: 'The note ID returned by list_notes or search_notes.' }
      },
      required: ['noteId']
    }
  },
  {
    name: 'create_note',
    description:
      'Create a new standard Markdown note in MarkVault (supports headings, GFM tables, and standard ```mermaid flowcharts).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Note title.' },
        contentMd: { type: 'string', description: 'Markdown body content.' },
        folderId: { type: 'string', description: 'Optional target folder ID.' },
        folderPath: {
          type: 'string',
          description: 'Optional folder path (e.g. "技术总结/后端"); missing folders are created automatically.'
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional list of tag names.'
        }
      },
      required: ['title', 'contentMd']
    }
  },
  {
    name: 'append_note',
    description:
      'Safely append Markdown content to the end of an existing unlocked non-secret note without overwriting prior content.',
    inputSchema: {
      type: 'object',
      properties: {
        noteId: { type: 'string', description: 'Target note ID.' },
        contentMd: { type: 'string', description: 'Markdown content to append.' },
        heading: {
          type: 'string',
          description: 'Optional H2/H3 section title inserted before the appended content.'
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional tags to attach to the note.'
        }
      },
      required: ['noteId', 'contentMd']
    }
  },
  {
    name: 'update_note',
    description:
      'Update an existing unlocked non-secret note (requires "read-write" permission mode in MarkVault Settings).',
    inputSchema: {
      type: 'object',
      properties: {
        noteId: { type: 'string', description: 'Target note ID.' },
        title: { type: 'string', description: 'Optional new title.' },
        contentMd: { type: 'string', description: 'Optional full replacement Markdown body.' },
        folderId: { type: 'string', description: 'Optional new folder ID (empty string moves to root).' },
        folderPath: { type: 'string', description: 'Optional new folder path.' },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional tags to add.'
        },
        expectedRevision: {
          type: 'number',
          description: 'Optional revision from read_note to prevent overwriting concurrent user edits.'
        }
      },
      required: ['noteId']
    }
  },
  {
    name: 'append_daily_note',
    description:
      'Write a daily work summary section or quick memo into today\'s (or a specified YYYY-MM-DD) daily note. Pass optional "folderPath" (e.g. "蜜氪/易仓" or "蜜氪/金蝶") to consolidate same-day project conversations into one daily note inside that specific folder; omit "folderPath" to write into MarkVault\'s default "日常日记".',
    inputSchema: {
      type: 'object',
      properties: {
        contentMd: { type: 'string', description: 'Markdown summary or memo text.' },
        folderPath: {
          type: 'string',
          description:
            'Optional target folder path (e.g. "蜜氪/易仓" or "蜜氪/金蝶"). Creates the folder if missing, finds or creates "<YYYY-MM-DD> 每日总结" inside that folder, and appends cleanly so multiple conversations on the same day merge into one note.'
        },
        folderId: {
          type: 'string',
          description: 'Optional target folder ID (alternative to folderPath).'
        },
        title: {
          type: 'string',
          description:
            'Optional note title when creating a new folder-scoped daily note (defaults to "<YYYY-MM-DD> 每日总结").'
        },
        mode: {
          type: 'string',
          enum: ['section', 'memo'],
          description: '"section" (default) appends a structured Markdown section; "memo" appends a timestamped bullet.'
        },
        heading: {
          type: 'string',
          description: 'Optional sub-heading (e.g. "### 订单接口重构总结") when mode is "section".'
        },
        date: {
          type: 'string',
          description: 'Optional local date in YYYY-MM-DD format (defaults to today).'
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional tags to attach to the daily note.'
        }
      },
      required: ['contentMd']
    }
  },
  {
    name: 'create_reminder',
    description:
      'Create a follow-up todo or timed reminder in MarkVault (also syncs to Desktop Widget and Floating Orb).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Concise reminder or todo title.' },
        remindAt: {
          type: 'string',
          description: 'Optional ISO-8601 timestamp (e.g. "2026-12-29T10:00:00+08:00"). Omit for a plain todo.'
        },
        priority: {
          type: 'string',
          enum: ['normal', 'high'],
          description: 'Optional priority (default "normal").'
        },
        noteId: {
          type: 'string',
          description: 'Optional related note ID to link.'
        }
      },
      required: ['title']
    }
  },
  {
    name: 'delete_note',
    description:
      'Move an existing unlocked non-secret note to Trash (soft-delete, 100% recoverable in MarkVault Trash). Requires "read-write" mode with "allowDelete" enabled in MarkVault Settings. Secret password documents and locked notes can never be deleted.',
    inputSchema: {
      type: 'object',
      properties: {
        noteId: {
          type: 'string',
          description: 'Target note ID to move to Trash.'
        }
      },
      required: ['noteId']
    }
  },
  {
    name: 'delete_folder',
    description:
      'Move a folder (and all its non-private sub-folders and notes) to Trash (soft-delete, 100% recoverable in MarkVault Trash). Requires "read-write" mode with "allowDelete" enabled in MarkVault Settings. Refuses if the folder or any sub-folder contains secret password documents or locked notes.',
    inputSchema: {
      type: 'object',
      properties: {
        folderId: {
          type: 'string',
          description: 'Target folder ID to move to Trash.'
        },
        folderPath: {
          type: 'string',
          description: 'Target folder path (e.g. "蜜氪/临时草稿") as an alternative to folderId.'
        }
      }
    }
  }
]

export class McpBridgeService {
  private readonly bridgeDir: string
  private readonly scriptPath: string
  private readonly bridgeFilePath: string
  private readonly runtimeCommand: string
  private server: http.Server | null = null
  private port: number | null = null
  private token = ''
  private lastError: string | null = null
  private recentActivity: McpBridgeActivityItem[] = []
  private startingPromise: Promise<McpBridgeStatus> | null = null
  private startEpoch = 0

  constructor(private readonly deps: McpBridgeServiceDeps) {
    this.bridgeDir = deps.bridgeDir || path.join(os.homedir(), '.markvault')
    this.scriptPath = path.join(this.bridgeDir, 'markvault-mcp.mjs')
    this.bridgeFilePath = path.join(this.bridgeDir, 'bridge.json')
    this.runtimeCommand = deps.runtimeCommand || process.execPath
  }

  public getScriptPath(): string {
    return this.scriptPath
  }

  public getBridgeFilePath(): string {
    return this.bridgeFilePath
  }

  private ensureShimScriptDeployed(): void {
    try {
      if (fs.existsSync(this.scriptPath)) {
        const existing = fs.readFileSync(this.scriptPath, 'utf8')
        if (existing === MCP_STDIO_SHIM_SOURCE) return
      }
    } catch {
      // rewrite below
    }
    atomicWriteFile(this.scriptPath, MCP_STDIO_SHIM_SOURCE, 0o700)
  }

  private writeBridgeRuntimeFile(port: number, token: string): void {
    const payload = JSON.stringify(
      {
        port,
        token,
        pid: process.pid,
        version: this.deps.appVersion,
        updatedAt: Date.now()
      },
      null,
      2
    )
    atomicWriteFile(this.bridgeFilePath, payload + '\n', 0o600)
  }

  private removeBridgeRuntimeFile(): void {
    try {
      if (fs.existsSync(this.bridgeFilePath)) {
        fs.unlinkSync(this.bridgeFilePath)
      }
    } catch {
      // ignore
    }
  }

  private generateToken(): string {
    return `mv_${crypto.randomBytes(24).toString('hex')}`
  }

  private recordActivity(tool: string, summary: string, ok: boolean, error?: string): void {
    const item: McpBridgeActivityItem = {
      id: `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      at: Date.now(),
      tool,
      summary: summary.slice(0, 120),
      ok,
      ...(error ? { error: error.slice(0, 180) } : {})
    }
    this.recentActivity = [item, ...this.recentActivity].slice(0, MAX_ACTIVITY_ITEMS)
    this.emitStatusChanged()
  }

  private emitStatusChanged(): void {
    try {
      this.deps.onStatusChanged?.(this.getStatus())
    } catch {
      // ignore listener errors
    }
  }

  private getClientDefinitions(): Array<{
    id: McpClientTargetId
    name: string
    configPath: string
    extraSyncPaths?: string[]
    probePaths: string[]
    kind: 'json' | 'toml'
    jsonKey: 'mcpServers' | 'servers'
    includeStdioType?: boolean
    note?: string
  }> {
    const home = os.homedir()
    const isMac = process.platform === 'darwin'
    const isWin = process.platform === 'win32'
    const appDataDir = isMac
      ? path.join(home, 'Library', 'Application Support')
      : isWin
        ? process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
        : path.join(home, '.config')

    const claudeDesktopPath = path.join(appDataDir, 'Claude', 'claude_desktop_config.json')
    const vscodePath = path.join(appDataDir, 'Code', 'User', 'mcp.json')

    const agyModernDir = path.join(home, '.gemini', 'config')
    const agyLegacyDir = path.join(home, '.gemini', 'antigravity')
    const agyModernConfig = path.join(agyModernDir, 'mcp_config.json')
    const agyLegacyConfig = path.join(agyLegacyDir, 'mcp_config.json')
    const useAgyLegacyPrimary =
      !fs.existsSync(agyModernConfig) &&
      !fs.existsSync(agyModernDir) &&
      (fs.existsSync(agyLegacyConfig) || fs.existsSync(agyLegacyDir))
    const agyConfigPath = useAgyLegacyPrimary ? agyLegacyConfig : agyModernConfig
    const agyExtraSyncPaths: string[] = []
    if (!useAgyLegacyPrimary && (fs.existsSync(agyLegacyConfig) || fs.existsSync(agyLegacyDir))) {
      agyExtraSyncPaths.push(agyLegacyConfig)
    }

    const traeCnDir = path.join(appDataDir, 'Trae CN')
    const traeIntlDir = path.join(appDataDir, 'Trae')
    const traeCnConfig = path.join(traeCnDir, 'User', 'mcp.json')
    const traeIntlConfig = path.join(traeIntlDir, 'User', 'mcp.json')
    const useTraeIntl =
      !fs.existsSync(traeCnConfig) &&
      !fs.existsSync(traeCnDir) &&
      (fs.existsSync(traeIntlConfig) || fs.existsSync(traeIntlDir))
    const traePath = useTraeIntl ? traeIntlConfig : traeCnConfig

    const workbuddyDefaultDir = path.join(home, '.workbuddy')
    const workbuddyAltDir = path.join(home, '.workbuddy-ai')
    const workbuddyPath =
      !fs.existsSync(workbuddyDefaultDir) && fs.existsSync(workbuddyAltDir)
        ? path.join(workbuddyAltDir, 'mcp.json')
        : path.join(workbuddyDefaultDir, 'mcp.json')

    return [
      {
        id: 'antigravity',
        name: 'Antigravity',
        configPath: agyConfigPath,
        extraSyncPaths: agyExtraSyncPaths,
        probePaths: [
          agyModernDir,
          agyLegacyDir,
          path.join(appDataDir, 'Antigravity')
        ],
        kind: 'json',
        jsonKey: 'mcpServers'
      },
      {
        id: 'codebuddy',
        name: 'CodeBuddy',
        configPath: path.join(home, '.codebuddy', 'mcp.json'),
        probePaths: [
          path.join(home, '.codebuddy'),
          path.join(home, '.codebuddycn'),
          path.join(appDataDir, 'CodeBuddy CN'),
          path.join(appDataDir, 'CodeBuddy')
        ],
        kind: 'json',
        jsonKey: 'mcpServers',
        includeStdioType: true
      },
      {
        id: 'workbuddy',
        name: 'WorkBuddy',
        configPath: workbuddyPath,
        probePaths: [
          workbuddyDefaultDir,
          workbuddyAltDir,
          path.join(appDataDir, 'WorkBuddy')
        ],
        kind: 'json',
        jsonKey: 'mcpServers',
        includeStdioType: true
      },
      {
        id: 'cursor',
        name: 'Cursor',
        configPath: path.join(home, '.cursor', 'mcp.json'),
        probePaths: [path.join(home, '.cursor'), path.join(appDataDir, 'Cursor')],
        kind: 'json',
        jsonKey: 'mcpServers'
      },
      {
        id: 'claude-code',
        name: 'Claude Code',
        configPath: path.join(home, '.claude.json'),
        probePaths: [path.join(home, '.claude'), path.join(home, '.claude.json')],
        kind: 'json',
        jsonKey: 'mcpServers'
      },
      {
        id: 'codex',
        name: 'Codex CLI',
        configPath: path.join(home, '.codex', 'config.toml'),
        probePaths: [path.join(home, '.codex'), path.join(appDataDir, 'Codex')],
        kind: 'toml',
        jsonKey: 'mcpServers'
      },
      {
        id: 'trae',
        name: 'Trae',
        configPath: traePath,
        probePaths: [traeCnDir, traeIntlDir, path.join(home, '.trae-cn'), path.join(home, '.trae')],
        kind: 'json',
        jsonKey: 'mcpServers'
      },
      {
        id: 'windsurf',
        name: 'Windsurf',
        configPath: path.join(home, '.codeium', 'windsurf', 'mcp_config.json'),
        probePaths: [
          path.join(home, '.codeium', 'windsurf'),
          path.join(home, '.windsurf'),
          path.join(appDataDir, 'Windsurf')
        ],
        kind: 'json',
        jsonKey: 'mcpServers'
      },
      {
        id: 'vscode',
        name: 'VS Code',
        configPath: vscodePath,
        probePaths: [path.join(appDataDir, 'Code'), path.join(home, '.vscode')],
        kind: 'json',
        jsonKey: 'servers',
        includeStdioType: true
      },
      {
        id: 'claude-desktop',
        name: 'Claude Desktop',
        configPath: claudeDesktopPath,
        probePaths: [path.dirname(claudeDesktopPath)],
        kind: 'json',
        jsonKey: 'mcpServers'
      }
    ]
  }

  private listClientTargets(): McpClientTargetStatus[] {
    const definitions = this.getClientDefinitions()
    return definitions.map((def) => {
      const configExists = fs.existsSync(def.configPath)
      const detected = configExists || def.probePaths.some((p) => fs.existsSync(p))
      let installed = false
      if (configExists) {
        try {
          const raw = fs.readFileSync(def.configPath, 'utf8')
          if (def.kind === 'json') {
            const parsed = JSON.parse(raw) as Record<string, unknown>
            const section = parsed?.[def.jsonKey]
            installed = Boolean(
              section &&
                typeof section === 'object' &&
                !Array.isArray(section) &&
                Object.prototype.hasOwnProperty.call(section, 'markvault')
            )
          } else {
            installed = /^\s*\[mcp_servers\.markvault\]\s*$/m.test(raw)
          }
        } catch {
          installed = false
        }
      }
      return {
        id: def.id,
        name: def.name,
        configPath: def.configPath,
        detected,
        installed,
        note: def.note
      }
    })
  }

  public clearActivity(): McpBridgeStatus {
    this.recentActivity = []
    const status = this.getStatus()
    this.emitStatusChanged()
    return status
  }

  public getStatus(): McpBridgeStatus {
    const cfg = this.deps.getConfig()
    const running = Boolean(this.server && this.port !== null)
    return {
      enabled: cfg.enabled,
      running,
      port: this.port,
      endpointUrl: running && this.port ? `http://127.0.0.1:${this.port}/mcp` : null,
      scriptPath: this.scriptPath,
      bridgeFilePath: this.bridgeFilePath,
      runtimeCommand: this.runtimeCommand,
      permissionMode: cfg.permissionMode,
      allowDelete: cfg.permissionMode === 'read-write' && cfg.allowDelete,
      autoTagAiNotes: cfg.autoTagAiNotes,
      preferredPort: cfg.preferredPort,
      tokenPreview: maskMcpToken(this.token),
      lastError: this.lastError,
      recentActivity: [...this.recentActivity],
      clients: this.listClientTargets()
    }
  }

  public getClientSnippets(): McpBridgeClientSnippets {
    this.ensureShimScriptDeployed()
    const entry = {
      command: this.runtimeCommand,
      args: [this.scriptPath],
      env: { ELECTRON_RUN_AS_NODE: '1' }
    }
    const genericJson = JSON.stringify({ mcpServers: { markvault: entry } }, null, 2)
    const entryCompact = JSON.stringify(entry)
    const claudeCodeCommand =
      process.platform === 'win32'
        ? `claude mcp add-json markvault '${entryCompact.replace(/'/g, "''")}'`
        : `claude mcp add-json markvault '${entryCompact.replace(/'/g, "'\\''")}'`
    const codexToml = upsertTomlMcpServerBlock('', this.runtimeCommand, this.scriptPath).trim()
    const port = this.port || this.deps.getConfig().preferredPort || DEFAULT_MCP_BRIDGE_PORT
    const httpEndpointUrl = `http://127.0.0.1:${port}/mcp`
    const httpHeadersJson = JSON.stringify(
      {
        Authorization: `Bearer ${this.token || '<请先开启服务生成密钥>'}`,
        'Content-Type': 'application/json'
      },
      null,
      2
    )
    return {
      genericJson,
      claudeCodeCommand,
      codexToml,
      httpEndpointUrl,
      httpHeadersJson,
      organizerPrompt: MCP_ORGANIZER_PROMPT
    }
  }

  public installToClient(targetId: McpClientTargetId): {
    ok: boolean
    configPath: string
    status: McpBridgeStatus
  } {
    this.ensureShimScriptDeployed()
    const def = this.getClientDefinitions().find((t) => t.id === targetId)
    if (!def) {
      throw new Error(`不支持的客户端目标：${targetId}`)
    }

    const entry = def.includeStdioType
      ? {
          type: 'stdio',
          command: this.runtimeCommand,
          args: [this.scriptPath],
          env: { ELECTRON_RUN_AS_NODE: '1' }
        }
      : {
          command: this.runtimeCommand,
          args: [this.scriptPath],
          env: { ELECTRON_RUN_AS_NODE: '1' }
        }

    if (def.kind === 'toml') {
      const existing = fs.existsSync(def.configPath)
        ? fs.readFileSync(def.configPath, 'utf8')
        : ''
      const updated = upsertTomlMcpServerBlock(existing, this.runtimeCommand, this.scriptPath)
      atomicWriteFile(def.configPath, updated, 0o600)
    } else {
      const mergeJsonConfig = (targetPath: string) => {
        let parsed: Record<string, unknown> = {}
        if (fs.existsSync(targetPath)) {
          const raw = fs.readFileSync(targetPath, 'utf8').trim()
          if (raw) {
            const obj = JSON.parse(raw)
            if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
              throw new Error(`配置文件格式异常，无法安全合并：${targetPath}`)
            }
            parsed = obj as Record<string, unknown>
          }
        }
        const key = def.jsonKey
        const prevServers =
          parsed[key] && typeof parsed[key] === 'object' && !Array.isArray(parsed[key])
            ? (parsed[key] as Record<string, unknown>)
            : {}
        parsed[key] = {
          ...prevServers,
          markvault: entry
        }
        atomicWriteFile(targetPath, JSON.stringify(parsed, null, 2) + '\n', 0o600)
      }

      mergeJsonConfig(def.configPath)
      for (const extraPath of def.extraSyncPaths ?? []) {
        if (extraPath === def.configPath) continue
        try {
          mergeJsonConfig(extraPath)
        } catch {
          // Secondary legacy path sync is best-effort
        }
      }
    }

    const status = this.getStatus()
    this.emitStatusChanged()
    return { ok: true, configPath: def.configPath, status }
  }

  public async initializeFromConfig(): Promise<McpBridgeStatus> {
    const cfg = this.deps.getConfig()
    if (!cfg.enabled) {
      this.removeBridgeRuntimeFile()
      return this.getStatus()
    }
    return this.start()
  }

  public async updateConfig(patch: Partial<McpBridgeConfig>): Promise<McpBridgeStatus> {
    const prev = this.deps.getConfig()
    const next = this.deps.updateConfig(patch)
    if (!next.enabled) {
      await this.stop()
      return this.getStatus()
    }
    const needRestart = !this.server || prev.preferredPort !== next.preferredPort
    if (needRestart) {
      await this.stop()
      return this.start()
    }
    this.ensureShimScriptDeployed()
    const status = this.getStatus()
    this.emitStatusChanged()
    return status
  }

  public async rotateToken(): Promise<McpBridgeStatus> {
    this.token = this.generateToken()
    if (this.server && this.port !== null) {
      this.writeBridgeRuntimeFile(this.port, this.token)
    }
    const status = this.getStatus()
    this.emitStatusChanged()
    return status
  }

  public async start(): Promise<McpBridgeStatus> {
    if (this.startingPromise) return this.startingPromise
    const p = this.doStart().finally(() => {
      if (this.startingPromise === p) {
        this.startingPromise = null
      }
    })
    this.startingPromise = p
    return p
  }

  private async doStart(): Promise<McpBridgeStatus> {
    if (this.server && this.port !== null) {
      this.ensureShimScriptDeployed()
      this.writeBridgeRuntimeFile(this.port, this.token)
      return this.getStatus()
    }

    this.lastError = null
    this.ensureShimScriptDeployed()
    if (!this.token) {
      this.token = this.generateToken()
    }

    const epoch = ++this.startEpoch
    const preferredPort = this.deps.getConfig().preferredPort || DEFAULT_MCP_BRIDGE_PORT

    const tryBind = (candidatePort: number): Promise<http.Server> =>
      new Promise((resolve, reject) => {
        const srv = http.createServer((req, res) => {
          void this.handleHttpRequest(req, res)
        })
        srv.on('error', (err) => {
          reject(err)
        })
        srv.listen(candidatePort, '127.0.0.1', () => {
          resolve(srv)
        })
      })

    try {
      let srv: http.Server
      try {
        srv = await tryBind(preferredPort)
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code
        if (preferredPort !== 0 && (code === 'EADDRINUSE' || code === 'EACCES')) {
          srv = await tryBind(0)
        } else {
          throw err
        }
      }
      if (epoch !== this.startEpoch) {
        try {
          srv.close()
          srv.closeAllConnections?.()
        } catch {
          // ignore
        }
        return this.getStatus()
      }
      const addr = srv.address()
      const boundPort = addr && typeof addr === 'object' ? addr.port : preferredPort
      this.server = srv
      this.port = boundPort
      this.writeBridgeRuntimeFile(boundPort, this.token)
    } catch (err) {
      if (epoch !== this.startEpoch) {
        return this.getStatus()
      }
      this.lastError = err instanceof Error ? err.message : String(err)
      this.server = null
      this.port = null
      this.removeBridgeRuntimeFile()
    }

    const status = this.getStatus()
    this.emitStatusChanged()
    return status
  }

  public async stop(): Promise<void> {
    this.startEpoch += 1
    this.startingPromise = null
    const srv = this.server
    this.server = null
    this.port = null
    this.removeBridgeRuntimeFile()
    if (srv) {
      await new Promise<void>((resolve) => {
        try {
          srv.close(() => resolve())
          srv.closeAllConnections?.()
        } catch {
          resolve()
        }
      })
    }
    this.emitStatusChanged()
  }

  private async handleHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const sendJson = (statusCode: number, body: unknown) => {
      if (res.writableEnded) return
      const payload = JSON.stringify(body)
      res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      })
      res.end(payload)
    }

    // 1. Anti-CSRF / Anti-DNS-rebinding checks
    if (req.headers.origin) {
      sendJson(403, { error: 'Forbidden: browser Origin header is not permitted' })
      return
    }
    const hostHeader = String(req.headers.host || '').trim().toLowerCase()
    const validHosts = new Set([
      `127.0.0.1:${this.port}`,
      `localhost:${this.port}`,
      '127.0.0.1',
      'localhost'
    ])
    if (!hostHeader || !validHosts.has(hostHeader)) {
      sendJson(403, { error: 'Forbidden: invalid Host header' })
      return
    }

    // 2. Constant-time Bearer token check
    const authHeader = String(req.headers.authorization || '').trim()
    const prefix = 'Bearer '
    const providedToken = authHeader.startsWith(prefix) ? authHeader.slice(prefix.length).trim() : ''
    if (!this.token || !providedToken || !constantTimeEquals(providedToken, this.token)) {
      sendJson(401, { error: 'Unauthorized: invalid or missing Bearer token' })
      return
    }

    const urlPath = (req.url || '/').split('?')[0]
    if (req.method === 'GET' && urlPath === '/health') {
      const cfg = this.deps.getConfig()
      sendJson(200, {
        ok: true,
        name: 'markvault',
        version: this.deps.appVersion,
        permissionMode: cfg.permissionMode,
        allowDelete: cfg.permissionMode === 'read-write' && cfg.allowDelete
      })
      return
    }

    if (req.method !== 'POST' || urlPath !== '/mcp') {
      sendJson(404, { error: 'Not Found' })
      return
    }

    let rawBody: string
    try {
      rawBody = await new Promise<string>((resolve, reject) => {
        const chunks: Buffer[] = []
        let total = 0
        req.on('data', (chunk: Buffer) => {
          total += chunk.length
          if (total > MAX_REQUEST_BYTES) {
            reject(new Error('PAYLOAD_TOO_LARGE'))
            req.destroy()
            return
          }
          chunks.push(chunk)
        })
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
        req.on('error', (err) => reject(err))
      })
    } catch (err) {
      if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
        sendJson(413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: '请求体超过 2 MB 限制' } })
        return
      }
      sendJson(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: '读取请求体失败' } })
      return
    }

    let rpc: JsonRpcRequest
    try {
      rpc = JSON.parse(rawBody) as JsonRpcRequest
    } catch {
      sendJson(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } })
      return
    }

    const response = this.handleJsonRpc(rpc)
    if (response === null) {
      res.writeHead(204)
      res.end()
      return
    }
    sendJson(200, response)
  }

  public handleJsonRpc(rpc: JsonRpcRequest): Record<string, unknown> | null {
    if (!rpc || typeof rpc !== 'object' || typeof rpc.method !== 'string') {
      return {
        jsonrpc: '2.0',
        id: rpc?.id ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC request' }
      }
    }

    const hasId = Object.prototype.hasOwnProperty.call(rpc, 'id') && rpc.id !== undefined && rpc.id !== null
    const method = rpc.method

    if (!hasId) {
      // JSON-RPC notification (e.g. notifications/initialized)
      return null
    }

    if (method === 'initialize') {
      const reqProto =
        rpc.params && typeof rpc.params.protocolVersion === 'string'
          ? rpc.params.protocolVersion
          : MCP_PROTOCOL_VERSION
      return {
        jsonrpc: '2.0',
        id: rpc.id,
        result: {
          protocolVersion: reqProto,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'markvault', version: this.deps.appVersion },
          instructions:
            'MarkVault local knowledge base MCP server. Secret password documents and locked notes are strictly excluded for privacy. Prefer calling list_folders / search_notes before creating notes so notes are organized cleanly.'
        }
      }
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id: rpc.id, result: {} }
    }

    if (method === 'tools/list') {
      const cfg = this.deps.getConfig()
      const canDelete = cfg.permissionMode === 'read-write' && cfg.allowDelete
      const allowedTools = TOOL_DEFINITIONS.filter((tool) => {
        if (cfg.permissionMode === 'read-only') {
          return ['list_folders', 'list_notes', 'search_notes', 'read_note'].includes(tool.name)
        }
        if (cfg.permissionMode === 'safe-write') {
          return !['update_note', 'delete_note', 'delete_folder'].includes(tool.name)
        }
        if (!canDelete && (tool.name === 'delete_note' || tool.name === 'delete_folder')) {
          return false
        }
        return true
      })
      return {
        jsonrpc: '2.0',
        id: rpc.id,
        result: { tools: allowedTools }
      }
    }

    if (method === 'tools/call') {
      const params = rpc.params ?? {}
      const toolName = typeof params.name === 'string' ? params.name : ''
      const args =
        params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {}
      try {
        const resultData = this.executeTool(toolName, args)
        return {
          jsonrpc: '2.0',
          id: rpc.id,
          result: {
            content: [
              {
                type: 'text',
                text: typeof resultData === 'string' ? resultData : JSON.stringify(resultData, null, 2)
              }
            ]
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        this.recordActivity(toolName || 'unknown', `调用 ${toolName || 'unknown'} 失败`, false, msg)
        return {
          jsonrpc: '2.0',
          id: rpc.id,
          result: {
            isError: true,
            content: [{ type: 'text', text: msg }]
          }
        }
      }
    }

    return {
      jsonrpc: '2.0',
      id: rpc.id,
      error: { code: -32601, message: `Method not found: ${method}` }
    }
  }

  private assertWritePermission(required: 'safe-write' | 'read-write'): void {
    const mode = this.deps.getConfig().permissionMode
    if (required === 'safe-write' && mode === 'read-only') {
      throw new Error('当前 MCP 服务处于「只读」模式，请在 MarkVault「设置 → 连接 → MCP 服务」切换为「安全写入」或「完整读写」')
    }
    if (required === 'read-write' && mode !== 'read-write') {
      throw new Error('修改已有笔记需要「完整读写」权限，请在 MarkVault「设置 → 连接 → MCP 服务」中切换，或改用 append_note 追加内容')
    }
  }

  private assertDeletePermission(): void {
    const cfg = this.deps.getConfig()
    if (cfg.permissionMode !== 'read-write' || !cfg.allowDelete) {
      throw new Error(
        '删除笔记或目录需要「完整读写」权限并开启「允许外部 AI 删除笔记与目录」，请在 MarkVault「设置 → 连接 → MCP 服务」中开启'
      )
    }
  }

  private requireDb(): VaultDatabase {
    const db = this.deps.getDatabase()
    if (!db || db.isClosed()) throw new Error('MarkVault 当前未打开任何笔记仓库，请先在应用内打开仓库')
    return db
  }

  private executeTool(name: string, args: Record<string, unknown>): unknown {
    const db = this.requireDb()
    const cfg = this.deps.getConfig()

    if (name === 'list_folders') {
      const folders = db.listFolders()
      const { pathById } = buildFolderPathMap(folders)
      const items = folders.map((f) => ({
        id: f.id,
        name: f.name,
        parentId: f.parentId,
        path: pathById.get(f.id) || f.name,
        noteCount: f.noteCount ?? 0
      }))
      this.recordActivity('list_folders', `读取 ${items.length} 个目录`, true)
      return { count: items.length, folders: items }
    }

    if (name === 'create_folder') {
      this.assertWritePermission('safe-write')
      const rawPath = typeof args.path === 'string' ? args.path.trim() : ''
      if (!rawPath) throw new Error('请提供目录路径 path')
      const folder = resolveOrCreateFolderByPath(db, rawPath, true)
      if (!folder) throw new Error('无法创建指定目录')
      this.deps.onVaultMutated({ changedNoteIds: [], summary: `AI 创建目录「${rawPath}」` })
      this.recordActivity('create_folder', `目录「${rawPath}」`, true)
      const { pathById } = buildFolderPathMap(db.listFolders())
      return {
        id: folder.id,
        name: folder.name,
        parentId: folder.parentId,
        path: pathById.get(folder.id) || rawPath
      }
    }

    if (name === 'list_notes') {
      const folders = db.listFolders()
      const { pathById, idByLowerPath } = buildFolderPathMap(folders)
      let folderId = typeof args.folderId === 'string' && args.folderId.trim() ? args.folderId.trim() : undefined
      if (!folderId && typeof args.folderPath === 'string' && args.folderPath.trim()) {
        folderId = idByLowerPath.get(parseFolderSegments(args.folderPath).join('/').toLowerCase())
        if (!folderId) return { count: 0, notes: [] }
      }
      const tagFilter = typeof args.tag === 'string' && args.tag.trim() ? args.tag.trim().toLowerCase() : null
      const limit = Math.max(1, Math.min(50, typeof args.limit === 'number' ? Math.floor(args.limit) : 20))
      const rawNotes = db.listNotes({ folderId, sortBy: 'updated_at', sortDir: 'desc' })
      const visible = rawNotes
        .filter((n: NoteSummary) => !isNotePrivateForMcp(n))
        .filter((n: NoteSummary) => !tagFilter || n.tags.some((t) => t.name.toLowerCase() === tagFilter))
        .slice(0, limit)
        .map((n: NoteSummary) => ({
          id: n.id,
          title: n.title,
          folderId: n.folderId,
          folderPath: n.folderId ? pathById.get(n.folderId) || null : null,
          tags: n.tags.map((t) => t.name),
          summary: n.summary,
          wordCount: n.wordCount,
          updatedAt: new Date(n.updatedAt).toISOString()
        }))
      this.recordActivity('list_notes', `列出 ${visible.length} 篇笔记`, true)
      return { count: visible.length, notes: visible }
    }

    if (name === 'search_notes') {
      const query = typeof args.query === 'string' ? args.query.trim() : ''
      if (!query) throw new Error('请输入搜索关键词 query')
      const folders = db.listFolders()
      const { pathById, idByLowerPath } = buildFolderPathMap(folders)
      let folderId = typeof args.folderId === 'string' && args.folderId.trim() ? args.folderId.trim() : undefined
      if (!folderId && typeof args.folderPath === 'string' && args.folderPath.trim()) {
        folderId = idByLowerPath.get(parseFolderSegments(args.folderPath).join('/').toLowerCase())
        if (!folderId) return { query, count: 0, results: [] }
      }
      const limit = Math.max(1, Math.min(30, typeof args.limit === 'number' ? Math.floor(args.limit) : 10))
      const hits = db
        .searchNotes(query, { folderId })
        .filter((r) => !isNotePrivateForMcp(r.note))
        .slice(0, limit)
        .map((r) => ({
          id: r.note.id,
          title: r.note.title,
          folderId: r.note.folderId,
          folderPath: r.note.folderId ? pathById.get(r.note.folderId) || null : null,
          tags: r.note.tags.map((t) => t.name),
          snippet: r.snippet,
          updatedAt: new Date(r.note.updatedAt).toISOString()
        }))
      this.recordActivity('search_notes', `搜索「${query}」命中 ${hits.length} 篇`, true)
      return { query, count: hits.length, results: hits }
    }

    if (name === 'read_note') {
      const noteId = typeof args.noteId === 'string' ? args.noteId.trim() : ''
      if (!noteId) throw new Error('请提供 noteId')
      const note = db.getNote(noteId)
      if (!note || note.isDeleted) throw new Error('未找到对应笔记')
      if (isNotePrivateForMcp(note)) {
        throw new Error('该笔记为密码文档或已加锁笔记，受隐私保护已对外部 AI 硬隔离')
      }
      const { pathById } = buildFolderPathMap(db.listFolders())
      this.recordActivity('read_note', `读取《${note.title}》`, true)
      return {
        id: note.id,
        title: note.title,
        folderId: note.folderId,
        folderPath: note.folderId ? pathById.get(note.folderId) || null : null,
        tags: note.tags.map((t) => t.name),
        revision: note.revision,
        wordCount: note.wordCount,
        createdAt: new Date(note.createdAt).toISOString(),
        updatedAt: new Date(note.updatedAt).toISOString(),
        contentMd: note.contentMd
      }
    }

    if (name === 'create_note') {
      this.assertWritePermission('safe-write')
      const title = typeof args.title === 'string' ? args.title.trim() : ''
      const contentMd = typeof args.contentMd === 'string' ? args.contentMd : ''
      if (!title) throw new Error('请提供笔记标题 title')
      let folderId: string | null = null
      if (typeof args.folderId === 'string' && args.folderId.trim()) {
        const requestedFolderId = args.folderId.trim()
        const exists = db.listFolders().some((f) => f.id === requestedFolderId)
        if (!exists) throw new Error(`未找到指定目录 folderId：${requestedFolderId}`)
        folderId = requestedFolderId
      } else if (typeof args.folderPath === 'string' && args.folderPath.trim()) {
        const folder = resolveOrCreateFolderByPath(db, args.folderPath.trim(), true)
        folderId = folder?.id ?? null
      }
      const created = db.createNote({
        folderId,
        title,
        contentMd,
        noteKind: 'standard'
      })
      const requestedTags = Array.isArray(args.tags)
        ? args.tags.filter((t): t is string => typeof t === 'string')
        : []
      const finalTags = cfg.autoTagAiNotes ? [...requestedTags, 'AI整理'] : requestedTags
      if (finalTags.length > 0) {
        applyTagsToNote(db, created.id, finalTags)
      }
      const fresh = db.getNote(created.id) ?? created
      const { pathById } = buildFolderPathMap(db.listFolders())
      const folderPath = fresh.folderId ? pathById.get(fresh.folderId) || null : null
      this.deps.onVaultMutated({
        changedNoteIds: [fresh.id],
        summary: `AI 新建笔记《${fresh.title}》`
      })
      this.recordActivity('create_note', `新建《${fresh.title}》${folderPath ? ` (${folderPath})` : ''}`, true)
      return {
        id: fresh.id,
        title: fresh.title,
        folderId: fresh.folderId,
        folderPath,
        tags: fresh.tags.map((t) => t.name),
        revision: fresh.revision
      }
    }

    if (name === 'append_note') {
      this.assertWritePermission('safe-write')
      const noteId = typeof args.noteId === 'string' ? args.noteId.trim() : ''
      const appendMd = typeof args.contentMd === 'string' ? args.contentMd.trim() : ''
      const heading = typeof args.heading === 'string' ? args.heading.trim() : ''
      if (!noteId || !appendMd) throw new Error('请提供 noteId 与 contentMd')
      const existing = db.getNote(noteId)
      if (!existing || existing.isDeleted) throw new Error('未找到对应笔记')
      if (isNotePrivateForMcp(existing)) {
        throw new Error('该笔记为密码文档或已加锁笔记，受隐私保护禁止外部 AI 修改')
      }
      const block = heading
        ? `${/^#{1,6}\s/.test(heading) ? heading : `## ${heading}`}\n\n${appendMd}`
        : appendMd
      const base = existing.contentMd.replace(/\s*$/, '')
      const nextContent = base ? `${base}\n\n${block}\n` : `${block}\n`
      const updated = db.updateNote(existing.id, { contentMd: nextContent })
      if (Array.isArray(args.tags)) {
        applyTagsToNote(
          db,
          updated.id,
          args.tags.filter((t): t is string => typeof t === 'string')
        )
      }
      const fresh = db.getNote(updated.id) ?? updated
      this.deps.onVaultMutated({
        changedNoteIds: [fresh.id],
        summary: `AI 追加内容至《${fresh.title}》`
      })
      this.recordActivity('append_note', `追加到《${fresh.title}》`, true)
      return {
        id: fresh.id,
        title: fresh.title,
        revision: fresh.revision,
        wordCount: fresh.wordCount
      }
    }

    if (name === 'update_note') {
      this.assertWritePermission('read-write')
      const noteId = typeof args.noteId === 'string' ? args.noteId.trim() : ''
      if (!noteId) throw new Error('请提供 noteId')
      const existing = db.getNote(noteId)
      if (!existing || existing.isDeleted) throw new Error('未找到对应笔记')
      if (isNotePrivateForMcp(existing)) {
        throw new Error('该笔记为密码文档或已加锁笔记，受隐私保护禁止外部 AI 修改')
      }
      const patch: { title?: string; contentMd?: string; folderId?: string | null } = {}
      if (typeof args.title === 'string' && args.title.trim()) patch.title = args.title.trim()
      if (typeof args.contentMd === 'string') patch.contentMd = args.contentMd
      if (typeof args.folderId === 'string') {
        const requestedFolderId = args.folderId.trim()
        if (requestedFolderId) {
          const exists = db.listFolders().some((f) => f.id === requestedFolderId)
          if (!exists) throw new Error(`未找到指定目录 folderId：${requestedFolderId}`)
          patch.folderId = requestedFolderId
        } else {
          patch.folderId = null
        }
      } else if (typeof args.folderPath === 'string' && args.folderPath.trim()) {
        const folder = resolveOrCreateFolderByPath(db, args.folderPath.trim(), true)
        patch.folderId = folder?.id ?? null
      }
      if (typeof args.expectedRevision === 'number' && Number.isFinite(args.expectedRevision)) {
        const expectedRev = Math.floor(args.expectedRevision)
        if (existing.revision !== expectedRev) {
          throw new Error(
            `笔记 revision 冲突（当前为 ${existing.revision}，传入为 ${expectedRev}），请先重新 read_note`
          )
        }
      }
      const updatedNote: Note = db.updateNote(existing.id, patch)
      if (Array.isArray(args.tags)) {
        applyTagsToNote(
          db,
          updatedNote.id,
          args.tags.filter((t): t is string => typeof t === 'string')
        )
      }
      const fresh = db.getNote(updatedNote.id) ?? updatedNote
      this.deps.onVaultMutated({
        changedNoteIds: [fresh.id],
        summary: `AI 更新笔记《${fresh.title}》`
      })
      this.recordActivity('update_note', `更新《${fresh.title}》`, true)
      return {
        id: fresh.id,
        title: fresh.title,
        revision: fresh.revision,
        wordCount: fresh.wordCount
      }
    }

    if (name === 'append_daily_note') {
      this.assertWritePermission('safe-write')
      const contentMd = typeof args.contentMd === 'string' ? args.contentMd.trim() : ''
      if (!contentMd) throw new Error('请提供写入内容 contentMd')
      const mode = args.mode === 'memo' ? 'memo' : 'section'
      const dateKey =
        typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date.trim())
          ? args.date.trim()
          : undefined
      const requestedTags = Array.isArray(args.tags)
        ? args.tags.filter((t): t is string => typeof t === 'string')
        : []
      const rawFolderId = typeof args.folderId === 'string' ? args.folderId.trim() : ''
      const rawFolderPath = typeof args.folderPath === 'string' ? args.folderPath.trim() : ''
      const heading = typeof args.heading === 'string' ? args.heading.trim() : ''

      // Folder-scoped daily note mode (e.g. "蜜氪/易仓", "蜜氪/金蝶"):
      // Consolidates same-day conversations into one daily note inside the specified folder.
      if (rawFolderId || rawFolderPath) {
        let targetFolder: Folder | null = null
        if (rawFolderId) {
          targetFolder = db.listFolders().find((f) => f.id === rawFolderId) ?? null
          if (!targetFolder) throw new Error(`未找到指定目录 folderId：${rawFolderId}`)
        } else {
          targetFolder = resolveOrCreateFolderByPath(db, rawFolderPath, true)
          if (!targetFolder) throw new Error(`无法定位或创建目录：${rawFolderPath}`)
        }

        const targetDate = dateKey || formatLocalDateKey()
        const customTitle = typeof args.title === 'string' ? args.title.trim() : ''
        const defaultTitle = `${targetDate} 每日总结`
        const preferredTitle = customTitle || defaultTitle
        const { pathById } = buildFolderPathMap(db.listFolders())
        const resolvedFolderPath = pathById.get(targetFolder.id) || rawFolderPath || targetFolder.name

        const folderNotes = db.listNotes({
          folderId: targetFolder.id,
          sortBy: 'updated_at',
          sortDir: 'desc'
        })
        const matchedSummary =
          folderNotes.find((n) => n.title.trim() === preferredTitle) ||
          folderNotes.find((n) => n.title.trim() === targetDate) ||
          folderNotes.find((n) => n.title.trim() === defaultTitle) ||
          folderNotes.find((n) => {
            const t = n.title.trim()
            return (
              t.startsWith(`${targetDate} `) ||
              t.startsWith(`${targetDate}-`) ||
              t.startsWith(`${targetDate}_`)
            )
          })

        const timeLabel = formatLocalTimeHm()
        const entryBlock =
          mode === 'memo'
            ? `- **${timeLabel}** ${contentMd.replace(/\r\n?/g, '\n').replace(/\n/g, '\n  ')}`
            : heading
              ? `${/^#{1,6}\s/.test(heading) ? heading : `## ${heading}`}\n\n${contentMd}`
              : contentMd

        if (matchedSummary) {
          if (isNotePrivateForMcp(matchedSummary)) {
            throw new Error(`目录「${resolvedFolderPath}」当天的总结笔记处于隐私保护状态，禁止外部 AI 写入`)
          }
          const existingNote = db.getNote(matchedSummary.id)
          if (!existingNote || existingNote.isDeleted) {
            throw new Error('目标每日总结笔记不可用')
          }
          if (isNotePrivateForMcp(existingNote)) {
            throw new Error(`目录「${resolvedFolderPath}」当天的总结笔记处于隐私保护状态，禁止外部 AI 写入`)
          }
          const base = existingNote.contentMd.replace(/\s*$/, '')
          const nextContent =
            mode === 'section' && /^##\s+日终小结\s*$/m.test(base)
              ? insertSectionIntoDailyMarkdown(base, entryBlock)
              : base
                ? `${base}\n\n${entryBlock}\n`
                : `${entryBlock}\n`
          const updated = db.updateNote(existingNote.id, { contentMd: nextContent })
          if (requestedTags.length > 0) {
            applyTagsToNote(db, updated.id, requestedTags)
          }
          const fresh = db.getNote(updated.id) ?? updated
          this.deps.onVaultMutated({
            changedNoteIds: [fresh.id],
            summary: `AI 追加每日总结至「${resolvedFolderPath}」《${fresh.title}》`
          })
          this.recordActivity(
            'append_daily_note',
            `追加至《${fresh.title}》(${resolvedFolderPath})`,
            true
          )
          return {
            id: fresh.id,
            title: fresh.title,
            folderId: fresh.folderId,
            folderPath: resolvedFolderPath,
            date: targetDate,
            mode,
            created: false,
            revision: fresh.revision,
            tags: fresh.tags.map((t) => t.name)
          }
        }

        const initialContent = `# ${preferredTitle}\n\n${entryBlock}\n`
        const created = db.createNote({
          folderId: targetFolder.id,
          title: preferredTitle,
          contentMd: initialContent,
          noteKind: 'standard'
        })
        const finalTags = cfg.autoTagAiNotes ? [...requestedTags, 'AI整理'] : requestedTags
        if (finalTags.length > 0) {
          applyTagsToNote(db, created.id, finalTags)
        }
        const fresh = db.getNote(created.id) ?? created
        this.deps.onVaultMutated({
          changedNoteIds: [fresh.id],
          summary: `AI 新建每日总结「${resolvedFolderPath}」《${fresh.title}》`
        })
        this.recordActivity(
          'append_daily_note',
          `新建《${fresh.title}》(${resolvedFolderPath})`,
          true
        )
        return {
          id: fresh.id,
          title: fresh.title,
          folderId: fresh.folderId,
          folderPath: resolvedFolderPath,
          date: targetDate,
          mode,
          created: true,
          revision: fresh.revision,
          tags: fresh.tags.map((t) => t.name)
        }
      }

      // Default built-in "日常日记" daily note mode
      const existingDailyId = db.findDailyNoteId(dateKey)
      if (existingDailyId) {
        const existingDaily = db.getNote(existingDailyId)
        if (existingDaily && isNotePrivateForMcp(existingDaily)) {
          throw new Error('目标日记处于加锁保护状态，禁止外部 AI 写入')
        }
      }

      if (mode === 'memo') {
        const res = db.appendDailyMemo(contentMd, dateKey)
        if (requestedTags.length > 0) {
          applyTagsToNote(db, res.note.id, requestedTags)
        }
        this.deps.onVaultMutated({
          changedNoteIds: [res.note.id],
          summary: `AI 记录今日闪念至《${res.note.title}》`
        })
        this.recordActivity('append_daily_note', `写入闪念至《${res.note.title}》`, true)
        return {
          id: res.note.id,
          title: res.note.title,
          mode: 'memo',
          time: res.memo.time
        }
      }

      const { note } = db.openOrCreateDailyNote(dateKey)
      if (isNotePrivateForMcp(note)) {
        throw new Error('目标日记处于加锁保护状态，禁止外部 AI 写入')
      }
      const sectionMd = heading
        ? `${/^#{1,6}\s/.test(heading) ? heading : `### ${heading}`}\n\n${contentMd}`
        : contentMd
      const nextContent = insertSectionIntoDailyMarkdown(note.contentMd, sectionMd)
      const updated = db.updateNote(note.id, { contentMd: nextContent })
      if (requestedTags.length > 0) {
        applyTagsToNote(db, updated.id, requestedTags)
      }
      this.deps.onVaultMutated({
        changedNoteIds: [updated.id],
        summary: `AI 整理总结写入《${updated.title}》`
      })
      this.recordActivity('append_daily_note', `写入总结至《${updated.title}》`, true)
      return {
        id: updated.id,
        title: updated.title,
        mode: 'section',
        revision: updated.revision
      }
    }

    if (name === 'create_reminder') {
      this.assertWritePermission('safe-write')
      const title = typeof args.title === 'string' ? args.title.trim() : ''
      if (!title) throw new Error('请提供待办提醒标题 title')
      const remindAt = parseRemindAtValue(args.remindAt)
      const priority = args.priority === 'high' ? 1 : 0
      const noteId = typeof args.noteId === 'string' && args.noteId.trim() ? args.noteId.trim() : null
      if (noteId) {
        const linked = db.getNote(noteId)
        if (!linked || isNotePrivateForMcp(linked)) {
          throw new Error('关联笔记不存在或处于隐私保护状态')
        }
      }
      const created = db.createReminder({
        title,
        remindAt,
        priority,
        noteId
      })
      this.deps.onVaultMutated({
        changedNoteIds: [],
        reminderChanged: true,
        summary: `AI 新建待办「${created.title}」`
      })
      this.recordActivity('create_reminder', `新建待办「${created.title}」`, true)
      return {
        id: created.id,
        title: created.title,
        mode: created.mode,
        remindAt: created.remindAt ? new Date(created.remindAt).toISOString() : null,
        priority: created.priority === 1 ? 'high' : 'normal'
      }
    }

    if (name === 'delete_note') {
      this.assertDeletePermission()
      const noteId = typeof args.noteId === 'string' ? args.noteId.trim() : ''
      if (!noteId) throw new Error('请提供要删除的笔记 noteId')
      const existing = db.getNote(noteId)
      if (!existing || existing.isDeleted) {
        throw new Error('未找到对应笔记或该笔记已在废纸篓中')
      }
      if (isNotePrivateForMcp(existing)) {
        throw new Error('该笔记为密码文档或已加锁笔记，受隐私保护禁止外部 AI 删除')
      }
      const { pathById } = buildFolderPathMap(db.listFolders())
      const folderPath = existing.folderId ? pathById.get(existing.folderId) || null : null
      db.softDeleteNote(existing.id)
      this.deps.onVaultMutated({
        changedNoteIds: [existing.id],
        deletedNoteIds: [existing.id],
        summary: `AI 移入废纸篓《${existing.title}》`
      })
      this.recordActivity(
        'delete_note',
        `移入废纸篓《${existing.title}》${folderPath ? ` (${folderPath})` : ''}`,
        true
      )
      return {
        id: existing.id,
        title: existing.title,
        folderId: existing.folderId,
        folderPath,
        movedToTrash: true,
        recoverableInTrash: true
      }
    }

    if (name === 'delete_folder') {
      this.assertDeletePermission()
      const rawFolderId = typeof args.folderId === 'string' ? args.folderId.trim() : ''
      const rawFolderPath = typeof args.folderPath === 'string' ? args.folderPath.trim() : ''
      if (!rawFolderId && !rawFolderPath) {
        throw new Error('请提供要删除的目录 folderId 或 folderPath')
      }
      const allFolders = db.listFolders()
      const { pathById } = buildFolderPathMap(allFolders)
      let targetFolder: Folder | null = null
      if (rawFolderId) {
        targetFolder = allFolders.find((f) => f.id === rawFolderId) ?? null
        if (!targetFolder) throw new Error(`未找到指定目录 folderId：${rawFolderId}`)
      } else {
        targetFolder = resolveOrCreateFolderByPath(db, rawFolderPath, false)
        if (!targetFolder) throw new Error(`未找到指定目录：${rawFolderPath}`)
      }
      const resolvedFolderPath = pathById.get(targetFolder.id) || rawFolderPath || targetFolder.name
      const subtreeNotes = db.listNotes({ folderId: targetFolder.id })
      if (
        db.folderHasLockedNotes(targetFolder.id) ||
        subtreeNotes.some((n) => isNotePrivateForMcp(n))
      ) {
        throw new Error(
          `目录「${resolvedFolderPath}」或其子目录内包含密码文档或已加锁笔记，受隐私保护禁止外部 AI 删除`
        )
      }
      const subtreeFolderIds = new Set<string>([targetFolder.id])
      let added = true
      while (added) {
        added = false
        for (const f of allFolders) {
          if (f.parentId && subtreeFolderIds.has(f.parentId) && !subtreeFolderIds.has(f.id)) {
            subtreeFolderIds.add(f.id)
            added = true
          }
        }
      }
      const affectedNoteIds = subtreeNotes.map((n) => n.id)
      const movedSubfoldersCount = Math.max(0, subtreeFolderIds.size - 1)
      db.deleteFolder(targetFolder.id)
      this.deps.onVaultMutated({
        changedNoteIds: affectedNoteIds,
        deletedNoteIds: affectedNoteIds,
        summary: `AI 将目录「${resolvedFolderPath}」移入废纸篓`
      })
      this.recordActivity(
        'delete_folder',
        `移入废纸篓目录「${resolvedFolderPath}」(${affectedNoteIds.length} 篇笔记)`,
        true
      )
      return {
        id: targetFolder.id,
        name: targetFolder.name,
        path: resolvedFolderPath,
        movedNotesCount: affectedNoteIds.length,
        movedSubfoldersCount,
        movedToTrash: true,
        recoverableInTrash: true
      }
    }

    throw new Error(`未知工具：${name}`)
  }
}

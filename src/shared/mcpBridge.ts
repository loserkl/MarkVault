/**
 * Shared types & constants for MarkVault's local MCP (Model Context Protocol) Bridge.
 * 100% hot-updateable (zero native binaries, zero external npm dependencies).
 */

export type McpBridgePermissionMode = 'read-only' | 'safe-write' | 'read-write'

export interface McpBridgeConfig {
  enabled: boolean
  permissionMode: McpBridgePermissionMode
  autoTagAiNotes: boolean
  preferredPort: number
}

export interface McpBridgeActivityItem {
  id: string
  at: number
  tool: string
  summary: string
  ok: boolean
  error?: string
}

export type McpClientTargetId =
  | 'antigravity'
  | 'cursor'
  | 'claude-code'
  | 'claude-desktop'
  | 'codex'
  | 'windsurf'

export interface McpClientTargetStatus {
  id: McpClientTargetId
  name: string
  configPath: string
  detected: boolean
  installed: boolean
  note?: string
}

export interface McpBridgeClientSnippets {
  genericJson: string
  claudeCodeCommand: string
  codexToml: string
  httpEndpointUrl: string
  httpHeadersJson: string
  organizerPrompt: string
}

export interface McpBridgeStatus {
  enabled: boolean
  running: boolean
  port: number | null
  endpointUrl: string | null
  scriptPath: string
  bridgeFilePath: string
  runtimeCommand: string
  permissionMode: McpBridgePermissionMode
  autoTagAiNotes: boolean
  preferredPort: number
  tokenPreview: string
  lastError: string | null
  recentActivity: McpBridgeActivityItem[]
  clients: McpClientTargetStatus[]
}

export const DEFAULT_MCP_BRIDGE_PORT = 27124

export const DEFAULT_MCP_BRIDGE_CONFIG: McpBridgeConfig = {
  enabled: false,
  permissionMode: 'safe-write',
  autoTagAiNotes: true,
  preferredPort: DEFAULT_MCP_BRIDGE_PORT
}

export const MCP_ORGANIZER_PROMPT = `请把我今天这次对话的核心产出整理并写入 MarkVault 笔记：
1. 先调用 list_folders 和 search_notes 查看最合适的归档目录与是否已有相关笔记，避免重复建文档；
2. 提炼结构化 Markdown（包含背景与目标、核心方案/改动清单、关键避坑点；涉及流程时使用标准 Mermaid 流程图）；
3. 如属于专项沉淀，调用 create_note 或 append_note 归档到对应目录；如属于当日工作收尾，调用 append_daily_note(mode: "section") 写入今日日记；
4. 若有需要后续跟进的事项，顺手调用 create_reminder 记入 MarkVault 待办提醒；
5. 完成后简明告诉我写入的笔记标题、目录和待办数量。`

export function normalizeMcpBridgeConfig(raw?: Partial<McpBridgeConfig> | null): McpBridgeConfig {
  const mode = raw?.permissionMode
  const permissionMode: McpBridgePermissionMode =
    mode === 'read-only' || mode === 'safe-write' || mode === 'read-write'
      ? mode
      : DEFAULT_MCP_BRIDGE_CONFIG.permissionMode
  const rawPort = typeof raw?.preferredPort === 'number' && Number.isFinite(raw.preferredPort)
    ? Math.floor(raw.preferredPort)
    : DEFAULT_MCP_BRIDGE_PORT
  const preferredPort =
    rawPort === 0 || (rawPort >= 1024 && rawPort <= 65535)
      ? rawPort
      : DEFAULT_MCP_BRIDGE_PORT
  return {
    enabled: Boolean(raw?.enabled),
    permissionMode,
    autoTagAiNotes: raw?.autoTagAiNotes !== false,
    preferredPort
  }
}

export function maskMcpToken(token: string): string {
  const clean = (token || '').trim()
  if (!clean) return ''
  if (clean.length <= 10) return '••••••'
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`
}

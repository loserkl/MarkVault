/**
 * Shared types & constants for MarkVault's local MCP (Model Context Protocol) Bridge.
 * 100% hot-updateable (zero native binaries, zero external npm dependencies).
 */

export type McpBridgePermissionMode = 'read-only' | 'safe-write' | 'read-write'

export interface McpBridgeConfig {
  enabled: boolean
  permissionMode: McpBridgePermissionMode
  allowDelete: boolean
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
  | 'codebuddy'
  | 'workbuddy'
  | 'cursor'
  | 'claude-code'
  | 'codex'
  | 'trae'
  | 'windsurf'
  | 'vscode'
  | 'claude-desktop'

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
  allowDelete: boolean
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
  allowDelete: false,
  autoTagAiNotes: true,
  preferredPort: DEFAULT_MCP_BRIDGE_PORT
}

export const MCP_ORGANIZER_PROMPT = `请把我今天这次对话的核心产出整理并写入 MarkVault 笔记：
1. 若我在对话中指定了目录（例如「蜜氪/易仓」「蜜氪/金蝶」），一律优先写入该目录；未指定时先调用 list_folders 和 search_notes 选择最合适的目录；
2. 提炼结构化 Markdown（包含背景与目标、核心方案/改动清单、关键避坑点；涉及流程时使用标准 Mermaid 流程图）；
3. 属于当日工作/项目对话汇总时，优先调用 append_daily_note(folderPath: "<目标目录>", heading: "<本次主题>", contentMd: "...")，同一天多次对话会自动合并到该目录当天的同一篇总结；属于独立专题文档时，调用 create_note 或 append_note；
4. 若有需要后续跟进的事项，顺手调用 create_reminder 记入 MarkVault 待办提醒；
5. 完成后简明告诉我写入的笔记标题、目录和待办数量。`

export function buildProjectArchiveRule(folderPath?: string): string {
  const clean = (folderPath || '').trim()
  if (!clean) {
    return `## MarkVault 笔记归档约定
- 每次整理笔记时，优先写入我在对话中指定的目录；若未指定，先调用 \`list_folders\` 和 \`search_notes\` 选择最贴合的已有目录。
- 当日对话汇总优先调用 \`append_daily_note(folderPath: "<目标目录>", heading: "<本次主题>", contentMd: "...")\`，同一天多次对话会自动合并到该目录当天的同一篇总结中；独立专题文档使用 \`create_note\` 或 \`append_note\`。
- 若有需要后续跟进的事项，顺手调用 \`create_reminder\` 记入 MarkVault 待办提醒。`
  }
  return `## MarkVault 笔记归档约定
- 默认目标目录：\`${clean}\`（如我在对话中临时指定了其他目录，一律以我当次指定的目录为准）。
- 当我说「整理笔记 / 总结今天」时，调用 MarkVault MCP 的 \`append_daily_note(folderPath: "${clean}", heading: "<本次主题>", contentMd: "...")\`，将本次对话的核心方案、改动清单与关键避坑点汇总写入当天总结（同一天多次对话会自动合并追加到同一篇，避免产生零散重复文件）。
- 若属于独立专题文档（如接口设计、排查手册），先调用 \`search_notes\` 查重，再调用 \`create_note\` 或 \`append_note\` 归档到目标目录。
- 若有需要后续跟进的事项，顺手调用 \`create_reminder\` 记入 MarkVault 待办提醒。`
}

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
    allowDelete: permissionMode === 'read-write' && Boolean(raw?.allowDelete),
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

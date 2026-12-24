export type NetworkRequestSource =
  | 'updater'
  | 'ai'
  | 'git-sync'
  | 'webhook'
  | 'api-tool'
  | 'plugin-store'
  | 'web-tool'
  | 'import-image'
  | 'renderer'

export type NetworkRequestOutcome = 'allowed' | 'blocked-offline' | 'error'

export interface NetworkAuditEntry {
  id: number
  timestamp: number
  source: NetworkRequestSource
  method: string
  host: string
  path: string
  outcome: NetworkRequestOutcome
  statusCode?: number
  detail?: string
}

export interface PrivacyNetworkConfig {
  strictOfflineMode: boolean
}

export interface NetworkAuditSnapshot {
  strictOfflineMode: boolean
  sessionStartedAt: number
  totalAllowed: number
  totalBlocked: number
  totalErrors: number
  uniqueHosts: string[]
  entries: NetworkAuditEntry[]
}

export const NETWORK_SOURCE_LABELS: Record<NetworkRequestSource, string> = {
  updater: '软件更新',
  ai: 'AI 写作',
  'git-sync': 'Git 同步',
  webhook: '群机器人推送',
  'api-tool': 'API 调试',
  'plugin-store': '插件市场',
  'web-tool': '网页小工具',
  'import-image': '导入图片',
  renderer: '页面外链'
}

export interface LocalExtView {
  id: string
  label: string
  output: string
  language?: string
  copyLabel?: string
  allowInsert?: boolean
}

export interface LocalExtBadge {
  label: string
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
}

export interface LocalExtConflict {
  id: string
  line?: number
  message: string
  detail?: string
}

export interface LocalExtTableRow {
  id: string
  cells: string[]
  status?: 'ok' | 'warning' | 'danger' | 'muted'
  expandDetail?: string
  editableValue?: string
  checked?: boolean
  metaKey?: string
}

export interface LocalExtOptions {
  // Generic toggles / inputs keyed by extension
  caseColumnName?: string // ext.excel-two-col-case
  uuidSeedBatch?: string[] // ext.uuid-batch stable batch
  dedupePreserveOrder?: boolean // ext.line-dedupe-sort
  snakePreserveLeading?: boolean // ext.snake-to-camel
  snakeRenameOverrides?: Record<number, string> // ext.snake-to-camel line index -> custom name
  urlDecodeFormMode?: boolean // ext.url-decode (+ -> space)
  urlDecodeDepth?: number // ext.url-decode layers >= 1
  todoPreserveExisting?: boolean // ext.lines-to-todo
  todoDedupe?: boolean // ext.lines-to-todo
  jwtUseUtc?: boolean // ext.jwt-decoder
  jwtSelectedFields?: string[] // ext.jwt-decoder summary fields
  cronTimezone?: string // ext.cron-offline
  cronBaseIso?: string // ext.cron-offline deterministic base for tests/handovers
  listSplitB?: string // ext.list-set-compare separate B input
  curlStripAuth?: boolean // ext.curl-parser (default true)
  xmlPreserveMixedText?: boolean // ext.xml-formatter (default true)
  xmlShowWhitespace?: boolean // ext.xml-formatter
  envAllStrings?: boolean // ext.env-json-convert
  envDuplicateChoice?: Record<string, number> // ext.env-json-convert key -> chosen line
  propsLiteralOnConflict?: boolean // ext.props-yaml-bridge
  numberColumnIndex?: number // ext.number-batch-stats (0-based among numbers on row; -1 = last)
  logTsUseUtc?: boolean // ext.log-timestamp-human
  logTsSelectedFields?: string[] // ext.log-timestamp-human (undefined = all)
  stackExpandedGroups?: number[] // ext.stacktrace-cleaner
}

export interface LocalExtExecutionResult {
  ok: boolean
  output: string
  error?: string
  language?: string
  badges?: LocalExtBadge[]
  views?: LocalExtView[]
  defaultViewId?: string
  conflicts?: LocalExtConflict[]
  blockingConflict?: boolean
  table?: {
    headers: string[]
    rows: LocalExtTableRow[]
    kind?: 'info' | 'rename-target' | 'field-filter' | 'duplicate-pick'
  }
  availableFields?: string[]
  availableNumberColumns?: number
  swatchColor?: string
  colorButtons?: Array<{ label: string; value: string }>
  binaryPreview?: { bytes: number; hexPreview: string }
  handoffAction?: {
    label: string
    targetPluginId: string
    text?: string
  }
  summaryNote?: string
}

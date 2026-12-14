import type { ComponentType } from 'react'
import { FOLDER_SEARCH_PLUGIN_ID } from '@shared/workbenchPlugins'
import type { WorkbenchToolProps } from './workbench/WorkbenchLayout'

type WorkbenchModule = { default: ComponentType<WorkbenchToolProps> }

export const WORKBENCH_TOOL_LOADERS = {
  [FOLDER_SEARCH_PLUGIN_ID]: () => import('./workbench/FolderSearchTool'),
  'builtin.api-client': () => import('./workbench/ApiClientTool'),
  'builtin.clipboard-history': () => import('./workbench/ClipboardHistoryTool'),
  'builtin.ocr-tool': () => import('./workbench/OcrTool'),
  'builtin.qr-tool': () => import('./workbench/QrTool'),
  'builtin.diagram-tool': () => import('./workbench/DiagramTool'),
  'builtin.command-library': () => import('./workbench/CommandLibraryTool'),
  'builtin.sql-workbench': () => import('./workbench/SqlWorkbenchTool'),
  'builtin.log-analyzer': () => import('./workbench/LogAnalyzerTool'),
  'builtin.data-converter': () => import('./workbench/DataConverterTool'),
  'builtin.data-compare': () => import('./workbench/DataCompareTool'),
  'builtin.cron-tool': () => import('./workbench/CronTool'),
  'builtin.document-diff': () => import('./workbench/DocumentDiffTool'),
  'builtin.password-crypto': () => import('./workbench/PasswordCryptoTool'),
  'builtin.color-studio': () => import('./workbench/ColorStudioTool'),
  'builtin.text-studio': () => import('./workbench/TextStudioTool'),
  'builtin.calc-converter': () => import('./workbench/CalcConverterTool'),
  'builtin.code-gen': () => import('./workbench/CodeGenTool'),
  'builtin.image-studio': () => import('./workbench/ImageStudioTool'),
  'builtin.regex-lab': () => import('./workbench/RegexLabTool'),
  'builtin.net-url-studio': () => import('./workbench/NetUrlStudioTool'),
  'builtin.json-extract': () => import('./workbench/JsonExtractTool'),
  'builtin.table-paste': () => import('./workbench/TablePasteTool'),
  'builtin.image-stitch': () => import('./workbench/ImageStitchTool'),
  'builtin.rich-paste': () => import('./workbench/RichPasteTool'),
  'builtin.text-redact': () => import('./workbench/TextRedactTool'),
  'builtin.scratch-note': () => import('./workbench/ScratchNoteTool'),
  'builtin.text-count': () => import('./workbench/TextCountTool'),
  'builtin.list-reconcile': () => import('./workbench/ListReconcileTool'),
  'builtin.amount-tax': () => import('./workbench/AmountTaxTool'),
  'builtin.file-hash': () => import('./workbench/FileHashTool'),
  'builtin.pomodoro-focus': () => import('./workbench/PomodoroFocusTool'),
  'builtin.chinese-typography': () => import('./workbench/ChineseTypographyTool'),
  'builtin.link-extract': () => import('./workbench/MarkdownExtractTool'),
  'builtin.task-filter': () => import('./workbench/MarkdownExtractTool'),
  'builtin.jwt-inspector': () => import('./workbench/JwtInspectorTool'),
  'builtin.uuid-mock': () => import('./workbench/UuidMockTool')
} as const satisfies Record<string, () => Promise<WorkbenchModule>>

const preloadedChunks = new Set<string>()
let prefetchedInitState: ReturnType<typeof window.api.getPluginWindowInitState> | null = null

/**
 * Starts the single round-trip init-state IPC immediately when `#plugin` boots,
 * overlapping main-process hydration with JS module parsing.
 */
export function prefetchPluginInitState(): void {
  if (!prefetchedInitState && typeof window !== 'undefined' && window.api?.getPluginWindowInitState) {
    prefetchedInitState = window.api.getPluginWindowInitState()
  }
}

export function consumePrefetchedPluginInitState(): ReturnType<typeof window.api.getPluginWindowInitState> | null {
  const pending = prefetchedInitState
  prefetchedInitState = null
  return pending
}

/**
 * Warms a plugin's lazy JS chunk into V8 without mounting React state or touching network/DOM.
 * Used both on cold window boot (parallel with StandalonePluginHost) and on standby hover hints.
 */
export function preloadPluginChunk(pluginId: string, kind?: string | null): void {
  const id = (pluginId || '').trim()
  if (!id || id === '__warm-standby__') return
  const key = `${id}:${kind ?? ''}`
  if (preloadedChunks.has(key)) return
  preloadedChunks.add(key)

  const trigger = (promise: Promise<unknown>) => {
    void promise.catch(() => {
      preloadedChunks.delete(key)
    })
  }

  if (id === '__plugin-center__' || id === 'center' || id === 'plugin-center') {
    trigger(import('./PluginCenterModal'))
    return
  }
  if (id === 'builtin.json-workbench') {
    trigger(import('./JsonToolModal'))
    return
  }
  if (id === 'builtin.sql-escape') {
    trigger(import('./SqlEscapePluginModal'))
    return
  }
  if (id === 'builtin.dev-toolbox') {
    trigger(import('./DevToolboxPluginModal'))
    return
  }
  if (id === 'builtin.screenshot-pin' || id === 'builtin.screenshot-pin:manager') {
    trigger(import('./ScreenshotPluginModal'))
    return
  }
  if (id in WORKBENCH_TOOL_LOADERS) {
    trigger(WORKBENCH_TOOL_LOADERS[id as keyof typeof WORKBENCH_TOOL_LOADERS]())
    return
  }
  if (kind === 'web-tool') {
    trigger(import('./WebToolPluginModal'))
    return
  }
  if (kind === 'transform' || kind === 'script') {
    trigger(import('./TransformPluginRunnerModal'))
  }
}


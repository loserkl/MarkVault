import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import { networkGuard } from '../core/networkGuard'
import { injectOfflineCspIntoHtml } from '../../shared/ai/aiPluginRuntime'
import { MARKVAULT_AUTHOR } from '../../shared/appInfo'
import { isHttpWebUrl, isLocalHtmlExtension, isLocalHtmlFileUrl } from '../../shared/localHtmlUrl'
import { normalizeOfficialPluginCopy } from '../../shared/officialPluginCopy'
import { normalizeLocalHtmlFileUrl, resolveLocalHtmlTargetInput } from './localHtmlProtocol'
import {
  compareSemver,
  normalizeScriptForHash,
  OFFICIAL_BATCH1_UPGRADED_MANIFESTS,
  OFFICIAL_PLUGIN_LEGACY_HASHES
} from '../../shared/officialPluginUpgrades'
import { WORKBENCH_PLUGIN_MANIFESTS } from '../../shared/workbenchPlugins'
import type {
  AiExtensionSnapshot,
  InstalledPluginRecord,
  MarkVaultExtensionBundle,
  PluginBatchAction,
  PluginBatchActionResult,
  PluginCategory,
  PluginCompatibility,
  PluginCustomCategory,
  PluginIconName,
  PluginManifest,
  PluginMove,
  PluginRegistrySource,
  PluginRepeatShortcutBehavior,
  PluginTransformStep,
  PluginUsageSnapshot,
  RemoteRegistryFetchResult
} from '../../shared/types'

const VALID_ICONS = new Set<PluginIconName>([
  'braces',
  'database',
  'code',
  'wand',
  'hash',
  'clock',
  'table',
  'terminal',
  'file-text',
  'sparkles',
  'camera',
  'folder-search',
  'wifi',
  'ruler',
  'inbox',
  'layout-grid',
  'coffee',
  'sticky-note',
  'wallet',
  'hourglass',
  'package',
  'quote',
  'image-plus',
  'hard-drive'
])

const VALID_CATEGORIES = new Set<PluginCategory>(['developer', 'data', 'text', 'format'])

const VALID_OPS = new Set<PluginTransformStep['op']>([
  'trimLines',
  'filterEmptyLines',
  'dedupeLines',
  'sortLines',
  'splitToLines',
  'extractColumn',
  'regexReplace',
  'sqlEscapeQuotes',
  'wrapEachLine',
  'joinLines',
  'wrapAll',
  'changeCase',
  'jsonFormat',
  'jsonMinify',
  'urlEncode',
  'urlDecode',
  'base64Encode',
  'base64Decode'
])

export const BUILTIN_PLUGIN_MANIFESTS: readonly PluginManifest[] = [
  {
    id: 'builtin.json-workbench',
    name: 'JSON 工具',
    shortName: 'JSON',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '格式化、压缩与节点树',
    icon: 'braces',
    category: 'developer',
    kind: 'builtin-ui',
    compatibility: 'markvault',
    shortcut: 'Mod+Shift+J',
    outputLanguage: 'json'
  },
  {
    id: 'builtin.sql-escape',
    name: 'SQL IN 转义',
    shortName: 'SQL IN',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '表格列一键转 SQL IN',
    icon: 'database',
    category: 'data',
    kind: 'builtin-ui',
    compatibility: 'markvault',
    shortcut: 'Mod+Shift+E',
    outputLanguage: 'sql'
  },
  {
    id: 'builtin.dev-toolbox',
    name: '开发工具箱',
    shortName: '开发工具箱',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '时间戳、编解码、正则与对比',
    icon: 'clock',
    category: 'developer',
    kind: 'builtin-ui',
    compatibility: 'markvault',
    shortcut: 'Mod+Shift+U',
    outputLanguage: 'text'
  },
  {
    id: 'builtin.screenshot-pin',
    name: '截图与贴图',
    shortName: '截图贴图',
    version: '1.0.0',
    author: MARKVAULT_AUTHOR,
    description: '选区截图、标注与贴屏',
    icon: 'camera',
    category: 'format',
    kind: 'builtin-ui',
    compatibility: 'markvault',
    shortcut: 'Mod+Shift+A',
    outputLanguage: 'markdown'
  },
  ...WORKBENCH_PLUGIN_MANIFESTS
]

export const DEFAULT_INSTALLED_BUILTIN_IDS: readonly string[] = [
  'builtin.json-workbench',
  'builtin.clipboard-history',
  'builtin.sql-escape',
  'builtin.screenshot-pin',
  'builtin.dev-toolbox'
]

const RESERVED_CATEGORY_NAMES = new Set(['全部', '已固定', '开发', '数据', '文本', '效率', '扩展'])
const MAX_CUSTOM_CATEGORIES = 24

interface PluginStateEntry {
  enabled: boolean
  pinned: boolean
  repeatShortcutBehavior?: PluginRepeatShortcutBehavior
}

interface PluginStateFile {
  version: 1
  states: Record<string, PluginStateEntry>
  registries: PluginRegistrySource[]
  installedOptionalBuiltins: string[]
  order: string[]
  dismissedOfficialUpdates?: Record<string, string>
  customCategories?: PluginCustomCategory[]
  pluginCustomCategories?: Record<string, string[]>
}

interface StoredExternalPlugin {
  manifest: PluginManifest
  installedAt: number
  officialUpdate?: { version: string; locallyModified: boolean }
}

const BUILTIN_ID_SET = new Set(BUILTIN_PLUGIN_MANIFESTS.map((m) => m.id))
const BUILTIN_MANIFEST_MAP = new Map(BUILTIN_PLUGIN_MANIFESTS.map((m) => [m.id, m] as const))
const DEFAULT_INSTALLED_BUILTIN_SET = new Set(DEFAULT_INSTALLED_BUILTIN_IDS)
const CORE_BUILTIN_MANIFESTS: readonly PluginManifest[] = DEFAULT_INSTALLED_BUILTIN_IDS
  .map((id) => BUILTIN_MANIFEST_MAP.get(id))
  .filter((m): m is PluginManifest => Boolean(m))
const OPTIONAL_BUILTIN_MAP = new Map(
  BUILTIN_PLUGIN_MANIFESTS
    .filter((m) => !DEFAULT_INSTALLED_BUILTIN_SET.has(m.id))
    .map((m) => [m.id, m] as const)
)

/**
 * Normalizes GitHub / Gitee web file URLs (e.g. github.com/user/repo/blob/main/foo.js)
 * into their direct raw download URLs so users can paste normal browser links directly.
 */
export function normalizeRemotePluginUrl(inputUrl: string): string {
  const trimmed = inputUrl.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('请输入有效的 http:// 或 https:// 插件链接')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('仅支持 http:// 或 https:// 协议链接')
  }

  // github.com/{owner}/{repo}/blob/{branch}/{path} -> raw.githubusercontent.com/{owner}/{repo}/{branch}/{path}
  if (parsed.hostname === 'github.com') {
    const m = /^\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(parsed.pathname)
    if (m) {
      return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`
    }
  }
  // gitee.com/{owner}/{repo}/blob/{branch}/{path} -> gitee.com/{owner}/{repo}/raw/{branch}/{path}
  if (parsed.hostname === 'gitee.com') {
    const m = /^\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(parsed.pathname)
    if (m) {
      return `https://gitee.com/${m[1]}/${m[2]}/raw/${m[3]}`
    }
  }
  return trimmed
}

function assertSafeWebUrl(rawUrl: string, allowLocalFile = true): string {
  const trimmed = rawUrl.trim()
  if (isHttpWebUrl(trimmed)) {
    return new URL(trimmed).href
  }
  if (allowLocalFile && isLocalHtmlFileUrl(trimmed)) {
    return normalizeLocalHtmlFileUrl(trimmed)
  }
  throw new Error(
    allowLocalFile
      ? '请输入有效的 HTTP 或 HTTPS 工具网址，或本地 HTML 文件地址'
      : '请输入有效的 HTTP 或 HTTPS 工具网址'
  )
}

/**
 * Parses a Boop-format community JS script (`/** { "api": 1, "name": "...", ... } **\/ function main(state) { ... }`)
 * or a plain JS transform script (`function transform(input) { ... }`) into a MarkVault script PluginManifest.
 */
export function parseBoopOrJsScriptToManifest(
  scriptSource: string,
  hintNameOrUrl?: string
): PluginManifest {
  const code = scriptSource.replace(/^\uFEFF/, '').trim()
  if (!code) throw new Error('脚本内容为空')
  if (code.length > 128 * 1024) throw new Error('脚本文件过大（最大支持 128 KB）')

  let meta: Record<string, unknown> = {}
  // Linear O(N) Boop metadata header extraction: /** { ... } **/ while respecting comment boundaries
  let searchPos = 0
  while (searchPos < code.length) {
    const docStart = code.indexOf('/**', searchPos)
    if (docStart < 0) break
    const closeIdx = code.indexOf('*/', docStart + 3)
    if (closeIdx < 0) break
    // Must close with `**/` (Boop header) rather than normal JSDoc `*/`
    if (closeIdx >= docStart + 4 && code[closeIdx - 1] === '*') {
      const headerSlice = code.slice(docStart + 3, closeIdx - 1)
      const braceStart = headerSlice.indexOf('{')
      const braceEnd = headerSlice.lastIndexOf('}')
      if (braceStart >= 0 && braceEnd > braceStart) {
        try {
          const parsed = JSON.parse(headerSlice.slice(braceStart, braceEnd + 1))
          if (parsed && typeof parsed === 'object') {
            meta = parsed as Record<string, unknown>
            break
          }
        } catch {
          // Fall back to next header or filename hints if JSON is relaxed
        }
      }
    }
    searchPos = closeIdx + 2
  }

  const baseFile = hintNameOrUrl
    ? path
        .basename(hintNameOrUrl.split('?')[0])
        .replace(/\.(mvplugin\.json|json|js|mjs)$/i, '')
    : 'custom-script'

  const rawName =
    typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : baseFile || '社区脚本插件'
  const slug =
    baseFile
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || `script-${Date.now().toString(36)}`
  const id = `script.${slug.slice(0, 48)}`

  const hasMainOrTransform =
    /\bfunction\s+(?:main|transform)\s*\(/.test(code) ||
    /\b(?:const|let|var)\s+(?:main|transform)\s*=/.test(code)
  if (!hasMainOrTransform) {
    throw new Error('脚本必须定义 Boop 兼容的 function main(state) 或 function transform(input)')
  }

  return validateExternalManifest({
    id,
    name: rawName.slice(0, 48),
    shortName: rawName.slice(0, 8),
    version: typeof meta.version === 'string' ? meta.version : '1.0.0',
    author: typeof meta.author === 'string' ? meta.author : '社区脚本 (Boop 兼容)',
    description:
      typeof meta.description === 'string' && meta.description.trim()
        ? meta.description.trim()
        : '通过安全沙箱运行的第三方 JavaScript / Boop 文本转换脚本',
    icon: 'code',
    category: 'developer',
    kind: 'script',
    compatibility: 'boop-js',
    outputLanguage: 'text',
    scriptCode: code,
    sourceUrl: hintNameOrUrl && /^https?:\/\//i.test(hintNameOrUrl) ? hintNameOrUrl : undefined
  })
}

export function validateExternalManifest(
  raw: unknown,
  options?: { allowLocalFileWebUrl?: boolean }
): PluginManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('插件文件必须是 JSON 对象')
  }
  const obj = raw as Record<string, unknown>

  const id = typeof obj.id === 'string' ? obj.id.trim() : ''
  if (!id || !/^[a-zA-Z0-9._-]{2,64}$/.test(id)) {
    throw new Error('插件 id 无效（需为 2-64 位字母、数字、点、短横线或下划线）')
  }
  if (BUILTIN_ID_SET.has(id) || id.startsWith('builtin.')) {
    throw new Error(`插件 id 不能与内置插件冲突：${id}`)
  }

  const name = typeof obj.name === 'string' ? obj.name.trim() : ''
  if (!name || name.length > 48) {
    throw new Error('插件名称不能为空且不超过 48 个字符')
  }

  const shortName =
    typeof obj.shortName === 'string' && obj.shortName.trim()
      ? obj.shortName.trim().slice(0, 12)
      : name.slice(0, 8)
  const version =
    typeof obj.version === 'string' && obj.version.trim() ? obj.version.trim().slice(0, 24) : '1.0.0'
  const author =
    typeof obj.author === 'string' && obj.author.trim() ? obj.author.trim().slice(0, 40) : '自定义'
  const description =
    typeof obj.description === 'string' ? obj.description.trim().slice(0, 240) : ''

  const icon: PluginIconName =
    typeof obj.icon === 'string' && VALID_ICONS.has(obj.icon as PluginIconName)
      ? (obj.icon as PluginIconName)
      : 'wand'

  const category: PluginCategory =
    typeof obj.category === 'string' && VALID_CATEGORIES.has(obj.category as PluginCategory)
      ? (obj.category as PluginCategory)
      : 'text'

  const rawKind = obj.kind ?? 'transform'
  if (rawKind !== 'transform' && rawKind !== 'script' && rawKind !== 'web-tool' && rawKind !== 'ai-tool') {
    throw new Error(`不支持的外部插件类型：${String(rawKind)}`)
  }

  const base: PluginManifest = {
    id,
    name,
    shortName,
    version,
    author,
    description,
    icon,
    category,
    kind: rawKind,
    compatibility:
      obj.compatibility === 'boop-js' || obj.compatibility === 'web-app'
        ? (obj.compatibility as PluginCompatibility)
        : rawKind === 'script'
          ? 'boop-js'
          : rawKind === 'web-tool'
            ? 'web-app'
            : 'markvault',
    sampleInput: typeof obj.sampleInput === 'string' ? obj.sampleInput.slice(0, 16000) : undefined,
    outputLanguage:
      typeof obj.outputLanguage === 'string' ? obj.outputLanguage.trim().slice(0, 24) : 'text',
    aiAppGenerated: obj.aiAppGenerated === true ? true : undefined,
    customNamed: obj.customNamed === true ? true : undefined,
    sourceUrl: typeof obj.sourceUrl === 'string' ? obj.sourceUrl.trim().slice(0, 500) : undefined
  }

  if (rawKind === 'transform') {
    if (!Array.isArray(obj.steps) || obj.steps.length === 0) {
      throw new Error('插件必须包含至少 1 个处理步骤 (steps)')
    }
    if (obj.steps.length > 30) {
      throw new Error('插件处理步骤不能超过 30 步')
    }
    const steps: PluginTransformStep[] = []
    for (const step of obj.steps) {
      if (!step || typeof step !== 'object') {
        throw new Error('steps 中存在无效的步骤对象')
      }
      const op = (step as Record<string, unknown>).op
      if (typeof op !== 'string' || !VALID_OPS.has(op as PluginTransformStep['op'])) {
        throw new Error(`不支持的插件转换操作：${String(op)}`)
      }
      steps.push(step as PluginTransformStep)
    }
    return { ...base, steps }
  }

  if (rawKind === 'script') {
    const scriptCode = typeof obj.scriptCode === 'string' ? obj.scriptCode.trim() : ''
    if (!scriptCode) {
      throw new Error('脚本插件必须包含非空的 scriptCode')
    }
    if (scriptCode.length > 128 * 1024) {
      throw new Error('脚本代码长度不能超过 128 KB')
    }
    return { ...base, scriptCode }
  }

  if (rawKind === 'ai-tool') {
    const rawAi = obj.aiConfig
    if (!rawAi || typeof rawAi !== 'object' || Array.isArray(rawAi)) {
      throw new Error('AI 扩展插件必须包含 aiConfig 配置对象')
    }
    const aiObj = rawAi as Record<string, unknown>
    const systemPrompt = typeof aiObj.systemPrompt === 'string' ? aiObj.systemPrompt.trim() : ''
    const promptTemplate = typeof aiObj.promptTemplate === 'string' ? aiObj.promptTemplate.trim() : ''
    if (!systemPrompt && !promptTemplate) {
      throw new Error('AI 扩展插件必须包含 systemPrompt 或 promptTemplate')
    }
    if (systemPrompt.length > 12 * 1024 || promptTemplate.length > 12 * 1024) {
      throw new Error('AI 扩展提示词长度不能超过 12 KB')
    }
    const validTiers = new Set(['main', 'fast', 'reasoning', 'vision', 'embedding', 'image'])
    const tier =
      typeof aiObj.tier === 'string' && validTiers.has(aiObj.tier)
        ? (aiObj.tier as NonNullable<PluginManifest['aiConfig']>['tier'])
        : 'main'
    const validFormats = new Set(['markdown', 'text', 'json', 'code', 'mermaid'])
    const outputFormat =
      typeof aiObj.outputFormat === 'string' && validFormats.has(aiObj.outputFormat)
        ? (aiObj.outputFormat as NonNullable<PluginManifest['aiConfig']>['outputFormat'])
        : 'markdown'
    const fields: NonNullable<NonNullable<PluginManifest['aiConfig']>['fields']> = []
    if (Array.isArray(aiObj.fields)) {
      const seenFieldIds = new Set<string>()
      for (const rawField of aiObj.fields.slice(0, 12)) {
        if (!rawField || typeof rawField !== 'object') continue
        const f = rawField as Record<string, unknown>
        const fid = typeof f.id === 'string' ? f.id.trim() : ''
        const label = typeof f.label === 'string' ? f.label.trim().slice(0, 32) : ''
        if (!fid || !/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(fid) || fid === 'input' || !label || seenFieldIds.has(fid)) {
          continue
        }
        seenFieldIds.add(fid)
        const ftype =
          f.type === 'select' || f.type === 'textarea' || f.type === 'toggle' ? f.type : 'text'
        const options =
          ftype === 'select' && Array.isArray(f.options)
            ? f.options.map((o) => String(o ?? '').trim()).filter(Boolean).slice(0, 20)
            : undefined
        if (ftype === 'select' && (!options || options.length === 0)) continue
        fields.push({
          id: fid,
          label,
          type: ftype,
          placeholder: typeof f.placeholder === 'string' ? f.placeholder.trim().slice(0, 100) : undefined,
          defaultValue:
            typeof f.defaultValue === 'string'
              ? f.defaultValue.trim().slice(0, 200)
              : typeof f.defaultValue === 'boolean'
                ? String(f.defaultValue)
                : options?.[0],
          options,
          required: Boolean(f.required)
        })
      }
    }
    const quickFollowUps = Array.isArray(aiObj.quickFollowUps)
      ? aiObj.quickFollowUps
          .map((item) => String(item ?? '').trim().slice(0, 48))
          .filter(Boolean)
          .slice(0, 6)
      : undefined
    return {
      ...base,
      aiConfig: {
        systemPrompt: systemPrompt || `你是「${name}」AI 扩展助手。`,
        promptTemplate: promptTemplate || '{{input}}',
        fields,
        tier,
        outputFormat,
        inputLabel:
          typeof aiObj.inputLabel === 'string' && aiObj.inputLabel.trim()
            ? aiObj.inputLabel.trim().slice(0, 40)
            : undefined,
        inputPlaceholder:
          typeof aiObj.inputPlaceholder === 'string' && aiObj.inputPlaceholder.trim()
            ? aiObj.inputPlaceholder.trim().slice(0, 160)
            : undefined,
        requiresInput: aiObj.requiresInput === false ? false : true,
        quickFollowUps
      }
    }
  }

  // kind === 'web-tool'
  const allowLocalFile = options?.allowLocalFileWebUrl !== false
  const webUrl = typeof obj.webUrl === 'string' ? assertSafeWebUrl(obj.webUrl, allowLocalFile) : ''
  if (!webUrl) {
    throw new Error(
      allowLocalFile
        ? '网页工具插件必须提供有效的 webUrl（HTTP/HTTPS 或本地 HTML）'
        : '在线工具插件必须提供有效的 webUrl'
    )
  }
  return { ...base, webUrl }
}

async function fetchRemoteText(url: string, maxBytes = 512 * 1024): Promise<string> {
  const normalized = normalizeRemotePluginUrl(url)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12000)
  const guardedFetch = networkGuard.wrapFetch('plugin-store', (input, init) => globalThis.fetch(input, init))
  try {
    const res = await guardedFetch(normalized, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json, text/plain, application/javascript, */*',
        'User-Agent': 'MarkVault-PluginClient/1.0'
      }
    })
    if (!res.ok) {
      throw new Error(`远程服务器返回状态码 ${res.status}`)
    }
    const contentLen = Number(res.headers.get('content-length') || '0')
    if (contentLen > maxBytes) {
      controller.abort()
      throw new Error(`远程插件内容超过最大限制 (${Math.round(maxBytes / 1024)} KB)`)
    }
    // Stream body with hard byte cap so hostile/huge URLs never buffer unboundedly into main-process RAM
    if (res.body) {
      const reader = res.body.getReader()
      const chunks: Uint8Array[] = []
      let total = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (value) {
            total += value.byteLength
            if (total > maxBytes) {
              await reader.cancel().catch(() => undefined)
              throw new Error(`远程插件内容超过最大限制 (${Math.round(maxBytes / 1024)} KB)`)
            }
            chunks.push(value)
          }
        }
      } finally {
        reader.releaseLock()
      }
      return Buffer.concat(chunks, total).toString('utf8')
    }
    const text = await res.text()
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error(`远程插件内容超过最大限制 (${Math.round(maxBytes / 1024)} KB)`)
    }
    return text
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('拉取远程插件超时（12 秒），请检查网络或链接是否可访问')
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 插件安装、启用状态、清单校验与本地存储管理类。
 * 作者：Xuesong Tang
 */
export class PluginStore {
  readonly rootDir: string
  readonly installedDir: string
  private readonly statePath: string
  private readonly usagePath: string
  private readonly openCounts: Map<string, number>
  private usageSaveTimer: ReturnType<typeof setTimeout> | null = null
  private usageDirty = false

  constructor(userDataDir: string) {
    this.rootDir = path.join(userDataDir, 'plugins')
    this.installedDir = path.join(this.rootDir, 'installed')
    this.statePath = path.join(this.rootDir, 'state.json')
    this.usagePath = path.join(this.rootDir, 'usage.json')
    fs.mkdirSync(this.installedDir, { recursive: true })
    this.openCounts = this.readOpenCounts()
  }

  private cachedStateFile: PluginStateFile | null = null
  private cachedExternals: Map<string, StoredExternalPlugin> | null = null
  private cachedPlugins: {
    defaultOrder: InstalledPluginRecord[]
    ordered: InstalledPluginRecord[]
    byId: Map<string, InstalledPluginRecord>
  } | null = null

  private readOpenCounts(): Map<string, number> {
    try {
      const data: unknown = JSON.parse(fs.readFileSync(this.usagePath, 'utf8'))
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        return new Map(Object.entries(data).filter(
          ([, count]) => Number.isSafeInteger(count) && count > 0
        ))
      }
    } catch {
      // Missing or invalid usage data has no effect on installed plugins.
    }
    return new Map()
  }

  recordPluginOpen(id: string): boolean {
    if (!this.isPluginEnabled(id)) return false
    const count = this.openCounts.get(id) ?? 0
    this.openCounts.set(id, Math.min(count + 1, Number.MAX_SAFE_INTEGER))
    this.usageDirty = true
    if (!this.usageSaveTimer) {
      this.usageSaveTimer = setTimeout(() => this.flushPluginUsage(), 500)
      this.usageSaveTimer.unref()
    }
    return true
  }

  flushPluginUsage(): void {
    if (this.usageSaveTimer) clearTimeout(this.usageSaveTimer)
    this.usageSaveTimer = null
    if (!this.usageDirty) return
    try {
      const tmp = `${this.usagePath}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.openCounts)), 'utf8')
      fs.renameSync(tmp, this.usagePath)
      this.usageDirty = false
    } catch (error) {
      console.warn('[PluginStore] Failed to save plugin usage:', error)
    }
  }

  getPluginUsage(): PluginUsageSnapshot {
    const plugins = this.getPluginLists().defaultOrder
    const openCounts = Object.fromEntries(
      plugins.map(({ manifest }) => [manifest.id, this.openCounts.get(manifest.id) ?? 0])
    )
    // Until there is usage history, warm the built-ins in their default order.
    const frequentPluginIds = plugins
      .filter(({ enabled, builtin, manifest }) => enabled && (builtin || openCounts[manifest.id] > 0))
      .sort((a, b) => openCounts[b.manifest.id] - openCounts[a.manifest.id])
      .slice(0, 5)
      .map(({ manifest }) => manifest.id)
    return { openCounts, frequentPluginIds }
  }

  private sanitizeCustomCategories(raw: unknown): PluginCustomCategory[] {
    if (!Array.isArray(raw)) return []
    const seenIds = new Set<string>()
    const seenNames = new Set<string>()
    const out: PluginCustomCategory[] = []
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue
      const obj = item as Partial<PluginCustomCategory>
      const id = typeof obj.id === 'string' ? obj.id.trim() : ''
      const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 20) : ''
      if (!id || !id.startsWith('cat-') || seenIds.has(id)) continue
      if (!name || RESERVED_CATEGORY_NAMES.has(name) || seenNames.has(name.toLowerCase())) continue
      seenIds.add(id)
      seenNames.add(name.toLowerCase())
      out.push({
        id,
        name,
        createdAt: typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : 0
      })
      if (out.length >= MAX_CUSTOM_CATEGORIES) break
    }
    return out
  }

  private sanitizePluginCustomCategories(
    raw: unknown,
    validCategoryIds: ReadonlySet<string>
  ): Record<string, string[]> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: Record<string, string[]> = {}
    for (const [pluginId, list] of Object.entries(raw as Record<string, unknown>)) {
      if (!pluginId || !Array.isArray(list)) continue
      const filtered = [...new Set(list.filter((id): id is string => typeof id === 'string' && validCategoryIds.has(id)))]
      if (filtered.length > 0) out[pluginId] = filtered
    }
    return out
  }

  private clonePluginCustomCategories(
    map: Record<string, string[]> | undefined
  ): Record<string, string[]> {
    const out: Record<string, string[]> = {}
    if (!map) return out
    for (const [k, v] of Object.entries(map)) {
      out[k] = [...v]
    }
    return out
  }

  private readStateFile(): PluginStateFile {
    if (!this.cachedStateFile) {
      let parsed: Partial<PluginStateFile> | undefined
      try {
        parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as Partial<PluginStateFile>
      } catch {
        // Start with defaults when the state file is missing or unreadable.
      }
      const installedOptionalBuiltins = Array.isArray(parsed?.installedOptionalBuiltins)
        ? [...new Set(parsed.installedOptionalBuiltins.filter((id) => typeof id === 'string' && OPTIONAL_BUILTIN_MAP.has(id)))]
        : []
      const customCategories = this.sanitizeCustomCategories(parsed?.customCategories)
      const validCatIds = new Set(customCategories.map((c) => c.id))
      const pluginCustomCategories = this.sanitizePluginCustomCategories(
        parsed?.pluginCustomCategories,
        validCatIds
      )
      this.cachedStateFile = {
        version: 1,
        states: parsed && typeof parsed.states === 'object' && parsed.states ? parsed.states : {},
        registries: Array.isArray(parsed?.registries) ? parsed.registries : [],
        installedOptionalBuiltins,
        order: Array.isArray(parsed?.order) ? [...new Set(parsed.order.filter((id) => typeof id === 'string'))] : [],
        dismissedOfficialUpdates:
          parsed && typeof parsed.dismissedOfficialUpdates === 'object' && parsed.dismissedOfficialUpdates
            ? { ...parsed.dismissedOfficialUpdates }
            : {},
        customCategories,
        pluginCustomCategories
      }
    }
    const state = this.cachedStateFile
    return {
      version: 1,
      states: Object.fromEntries(
        Object.entries(state.states).map(([k, v]) => [k, { ...v }])
      ),
      registries: state.registries.map((r) => ({ ...r })),
      installedOptionalBuiltins: [...state.installedOptionalBuiltins],
      order: [...state.order],
      dismissedOfficialUpdates: { ...(state.dismissedOfficialUpdates ?? {}) },
      customCategories: (state.customCategories ?? []).map((c) => ({ ...c })),
      pluginCustomCategories: this.clonePluginCustomCategories(state.pluginCustomCategories)
    }
  }

  private writeStateFile(data: PluginStateFile): void {
    fs.mkdirSync(this.rootDir, { recursive: true })
    const customCategories = this.sanitizeCustomCategories(data.customCategories)
    const validCatIds = new Set(customCategories.map((c) => c.id))
    const pluginCustomCategories = this.sanitizePluginCustomCategories(
      data.pluginCustomCategories,
      validCatIds
    )
    const normalized: PluginStateFile = {
      version: 1,
      states: Object.fromEntries(
        Object.entries(data.states).map(([k, v]) => [k, { ...v }])
      ),
      registries: data.registries.map((r) => ({ ...r })),
      installedOptionalBuiltins: [...data.installedOptionalBuiltins],
      order: [...data.order],
      dismissedOfficialUpdates: { ...(data.dismissedOfficialUpdates ?? {}) },
      customCategories,
      pluginCustomCategories
    }
    const tmp = `${this.statePath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(normalized, null, 2), 'utf8')
    fs.renameSync(tmp, this.statePath)
    // Only commit in-memory cache after atomic rename succeeds so disk failures never poison cachedStateFile
    this.cachedStateFile = {
      ...normalized,
      states: Object.fromEntries(
        Object.entries(normalized.states).map(([k, v]) => [k, { ...v }])
      ),
      registries: normalized.registries.map((r) => ({ ...r })),
      installedOptionalBuiltins: [...normalized.installedOptionalBuiltins],
      order: [...normalized.order],
      dismissedOfficialUpdates: { ...(normalized.dismissedOfficialUpdates ?? {}) },
      customCategories: customCategories.map((c) => ({ ...c })),
      pluginCustomCategories: this.clonePluginCustomCategories(pluginCustomCategories)
    }
    // Only invalidate assembled list cache; keep cachedExternals intact so toggles/registries never re-read installed/*.json!
    this.cachedPlugins = null
  }

  private pluginFilePath(id: string): string {
    const safeName = id.replace(/[^a-zA-Z0-9._-]/g, '_')
    return path.join(this.installedDir, `${safeName}.mvplugin.json`)
  }

  private ensureExternalsCache(): Map<string, StoredExternalPlugin> {
    if (this.cachedExternals) return this.cachedExternals
    const map = new Map<string, StoredExternalPlugin>()
    if (!fs.existsSync(this.installedDir)) {
      this.cachedExternals = map
      return map
    }
    const files = fs
      .readdirSync(this.installedDir)
      .filter((f) => f.endsWith('.json'))
      .sort()
    for (const file of files) {
      const full = path.join(this.installedDir, file)
      try {
        const raw = JSON.parse(fs.readFileSync(full, 'utf8')) as
          | StoredExternalPlugin
          | PluginManifest
        const manifestRaw =
          raw && typeof raw === 'object' && 'manifest' in raw
            ? (raw as StoredExternalPlugin).manifest
            : raw
        let manifest = normalizeOfficialPluginCopy(validateExternalManifest(manifestRaw))
        const installedAt =
          raw &&
          typeof raw === 'object' &&
          'installedAt' in raw &&
          typeof (raw as StoredExternalPlugin).installedAt === 'number'
            ? (raw as StoredExternalPlugin).installedAt
            : Math.floor(fs.statSync(full).mtimeMs)

        let officialUpdate: { version: string; locallyModified: boolean } | undefined
        const officialLatest = OFFICIAL_BATCH1_UPGRADED_MANIFESTS[manifest.id]
        if (officialLatest && compareSemver(manifest.version, officialLatest.version) < 0) {
          const currentHash = createHash('sha256')
            .update(normalizeScriptForHash(manifest.scriptCode), 'utf8')
            .digest('hex')
          const knownLegacy = OFFICIAL_PLUGIN_LEGACY_HASHES[manifest.id] ?? []
          const latestHash = createHash('sha256')
            .update(normalizeScriptForHash(officialLatest.scriptCode), 'utf8')
            .digest('hex')
          if (knownLegacy.includes(currentHash) || currentHash === latestHash) {
            // Unmodified official script -> seamlessly upgrade on disk while preserving enabled/pinned/order/installedAt
            manifest = normalizeOfficialPluginCopy({
              ...officialLatest,
              shortcut: manifest.shortcut ?? officialLatest.shortcut
            })
            try {
              const tmp = `${full}.tmp`
              fs.writeFileSync(tmp, JSON.stringify({ manifest, installedAt }, null, 2), 'utf8')
              fs.renameSync(tmp, full)
            } catch {
              // Keep upgraded manifest in memory even if disk write transiently fails
            }
          } else {
            // User modified the script locally -> NEVER overwrite; surface an opt-in choice
            officialUpdate = { version: officialLatest.version, locallyModified: true }
          }
        }
        map.set(manifest.id, { manifest, installedAt, officialUpdate })
      } catch {
        // Ignore corrupted third-party plugin file without crashing app startup
      }
    }
    this.cachedExternals = map
    return map
  }

  private getPluginLists() {
    if (this.cachedPlugins) return this.cachedPlugins
    const stateFile = this.readStateFile()
    const customCatMap = stateFile.pluginCustomCategories ?? {}
    const resolveBehavior = (st?: PluginStateEntry): PluginRepeatShortcutBehavior =>
      st?.repeatShortcutBehavior === 'minimize' ? 'minimize' : 'close'
    const builtins: InstalledPluginRecord[] = CORE_BUILTIN_MANIFESTS.map((manifest) => {
      const st = stateFile.states[manifest.id]
      return {
        manifest,
        builtin: true,
        enabled: st ? Boolean(st.enabled) : true,
        pinned: st ? Boolean(st.pinned) : true,
        installedAt: 0,
        repeatShortcutBehavior: resolveBehavior(st),
        customCategories: [...(customCatMap[manifest.id] ?? [])]
      }
    })

    const optionalBuiltins: InstalledPluginRecord[] = stateFile.installedOptionalBuiltins
      .map((id) => OPTIONAL_BUILTIN_MAP.get(id))
      .filter((m): m is PluginManifest => Boolean(m))
      .map((manifest) => {
        const st = stateFile.states[manifest.id]
        return {
          manifest,
          builtin: false,
          enabled: st ? Boolean(st.enabled) : true,
          pinned: st ? Boolean(st.pinned) : true,
          installedAt: 0,
          repeatShortcutBehavior: resolveBehavior(st),
          customCategories: [...(customCatMap[manifest.id] ?? [])]
        }
      })

    const dismissedUpdates = stateFile.dismissedOfficialUpdates ?? {}
    const externalsMap = this.ensureExternalsCache()
    const externals: InstalledPluginRecord[] = Array.from(externalsMap.values())
      .sort((a, b) => a.manifest.id.localeCompare(b.manifest.id))
      .map((entry) => {
        const st = stateFile.states[entry.manifest.id]
        const updateNotice =
          entry.officialUpdate && dismissedUpdates[entry.manifest.id] !== entry.officialUpdate.version
            ? entry.officialUpdate
            : undefined
        return {
          manifest: entry.manifest,
          builtin: false,
          enabled: st ? Boolean(st.enabled) : true,
          pinned: st ? Boolean(st.pinned) : true,
          installedAt: entry.installedAt,
          repeatShortcutBehavior: resolveBehavior(st),
          customCategories: [...(customCatMap[entry.manifest.id] ?? [])],
          ...(updateNotice ? { officialUpdate: updateNotice } : {})
        }
      })

    const defaultOrder = [...builtins, ...optionalBuiltins, ...externals]
    // Store references in the same cache so installs, toggles and removals invalidate all views together.
    const byId = new Map(defaultOrder.map((entry) => [entry.manifest.id, entry]))
    const remaining = new Map(byId)
    const ordered: InstalledPluginRecord[] = []
    for (const id of stateFile.order) {
      const entry = remaining.get(id)
      if (!entry) continue
      ordered.push(entry)
      remaining.delete(id)
    }
    ordered.push(...remaining.values())
    this.cachedPlugins = { defaultOrder, ordered, byId }
    return this.cachedPlugins
  }

  listPlugins(): InstalledPluginRecord[] {
    return this.getPluginLists().ordered.map((entry) => ({
      ...entry,
      customCategories: [...(entry.customCategories ?? [])]
    }))
  }

  movePlugin(move: PluginMove): InstalledPluginRecord[] {
    if (typeof move?.id !== 'string' || typeof move.targetId !== 'string' ||
      (move.position !== 'before' && move.position !== 'after')) {
      throw new Error('无效的插件排序操作')
    }
    const { id, targetId, position } = move
    const plugins = this.listPlugins()
    const order = plugins.map((entry) => entry.manifest.id)
    const from = order.indexOf(id)
    const target = order.indexOf(targetId)
    if (from < 0 || target < 0) throw new Error('插件列表已更新，请重试')

    const insertion = target + (position === 'after' ? 1 : 0) - (from < target ? 1 : 0)
    if (from === target || from === insertion) return plugins

    order.splice(from, 1)
    order.splice(insertion, 0, id)
    const stateFile = this.readStateFile()
    stateFile.order = order
    this.writeStateFile(stateFile)
    return this.listPlugins()
  }

  /** Main-process launch checks must not clone the whole catalogue for each window. */
  getPluginManifest(id: string): Readonly<PluginManifest> | undefined {
    return this.getPluginLists().byId.get(id)?.manifest
  }

  isPluginEnabled(id: string): boolean {
    return Boolean(this.getPluginLists().byId.get(id)?.enabled)
  }

  /** Origins of currently enabled online web-tool plugins allowed inside sandboxed subframes. */
  getAllowedWebToolOrigins(): Set<string> {
    const origins = new Set<string>()
    for (const rec of this.getPluginLists().ordered) {
      if (!rec.enabled || rec.manifest.kind !== 'web-tool' || !isHttpWebUrl(rec.manifest.webUrl)) {
        continue
      }
      try {
        origins.add(new URL(rec.manifest.webUrl!).origin)
      } catch {
        // ignore invalid url
      }
    }
    return origins
  }

  getRepeatShortcutBehavior(id: string): PluginRepeatShortcutBehavior {
    const rec = this.getPluginLists().byId.get(id)
    return rec?.repeatShortcutBehavior === 'minimize' ? 'minimize' : 'close'
  }

  setPluginState(
    id: string,
    patch: {
      enabled?: boolean
      pinned?: boolean
      repeatShortcutBehavior?: PluginRepeatShortcutBehavior
    }
  ): InstalledPluginRecord[] {
    const all = this.listPlugins()
    const target = all.find((p) => p.manifest.id === id)
    if (!target) {
      throw new Error(`未找到插件：${id}`)
    }
    const stateFile = this.readStateFile()
    const prev = stateFile.states[id] ?? {
      enabled: target.enabled,
      pinned: target.pinned,
      repeatShortcutBehavior: target.repeatShortcutBehavior ?? 'close'
    }
    const nextBehavior: PluginRepeatShortcutBehavior =
      patch.repeatShortcutBehavior !== undefined
        ? patch.repeatShortcutBehavior === 'minimize'
          ? 'minimize'
          : 'close'
        : prev.repeatShortcutBehavior === 'minimize'
          ? 'minimize'
          : 'close'
    stateFile.states[id] = {
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : prev.enabled,
      pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : prev.pinned,
      ...(nextBehavior === 'minimize' ? { repeatShortcutBehavior: 'minimize' } : {})
    }
    this.writeStateFile(stateFile)
    return this.listPlugins()
  }

  listCustomCategories(): PluginCustomCategory[] {
    const state = this.cachedStateFile ?? this.readStateFile()
    return (state.customCategories ?? []).map((c) => ({ ...c }))
  }

  createCustomCategory(rawName: string): {
    category: PluginCustomCategory
    categories: PluginCustomCategory[]
  } {
    const name = String(rawName ?? '').trim()
    if (!name || name.length > 20) {
      throw new Error('分类名称需为 1-20 个字符')
    }
    if (RESERVED_CATEGORY_NAMES.has(name)) {
      throw new Error(`「${name}」为系统默认分类名，请换一个名称`)
    }
    const stateFile = this.readStateFile()
    const list = stateFile.customCategories ?? []
    if (list.length >= MAX_CUSTOM_CATEGORIES) {
      throw new Error(`最多支持创建 ${MAX_CUSTOM_CATEGORIES} 个自定义分类`)
    }
    if (list.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`分类「${name}」已存在`)
    }
    const category: PluginCustomCategory = {
      id: `cat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      createdAt: Date.now()
    }
    stateFile.customCategories = [...list, category]
    this.writeStateFile(stateFile)
    return { category, categories: this.listCustomCategories() }
  }

  renameCustomCategory(id: string, rawName: string): PluginCustomCategory[] {
    const name = String(rawName ?? '').trim()
    if (!name || name.length > 20) {
      throw new Error('分类名称需为 1-20 个字符')
    }
    if (RESERVED_CATEGORY_NAMES.has(name)) {
      throw new Error(`「${name}」为系统默认分类名，请换一个名称`)
    }
    const stateFile = this.readStateFile()
    const list = stateFile.customCategories ?? []
    const idx = list.findIndex((c) => c.id === id)
    if (idx < 0) throw new Error('未找到该自定义分类')
    if (list.some((c, i) => i !== idx && c.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`分类「${name}」已存在`)
    }
    stateFile.customCategories = list.map((c, i) => (i === idx ? { ...c, name } : c))
    this.writeStateFile(stateFile)
    return this.listCustomCategories()
  }

  deleteCustomCategory(id: string): {
    categories: PluginCustomCategory[]
    plugins: InstalledPluginRecord[]
  } {
    const stateFile = this.readStateFile()
    const list = stateFile.customCategories ?? []
    if (!list.some((c) => c.id === id)) {
      return { categories: this.listCustomCategories(), plugins: this.listPlugins() }
    }
    stateFile.customCategories = list.filter((c) => c.id !== id)
    const nextMap: Record<string, string[]> = {}
    for (const [pluginId, cats] of Object.entries(stateFile.pluginCustomCategories ?? {})) {
      const remaining = cats.filter((c) => c !== id)
      if (remaining.length > 0) nextMap[pluginId] = remaining
    }
    stateFile.pluginCustomCategories = nextMap
    this.writeStateFile(stateFile)
    return { categories: this.listCustomCategories(), plugins: this.listPlugins() }
  }

  setPluginCustomCategories(pluginId: string, categoryIds: string[]): InstalledPluginRecord[] {
    const all = this.listPlugins()
    if (!all.some((p) => p.manifest.id === pluginId)) {
      throw new Error(`未找到插件：${pluginId}`)
    }
    const stateFile = this.readStateFile()
    const validIds = new Set((stateFile.customCategories ?? []).map((c) => c.id))
    const next = [...new Set((categoryIds ?? []).filter((id) => typeof id === 'string' && validIds.has(id)))]
    const map = { ...(stateFile.pluginCustomCategories ?? {}) }
    if (next.length > 0) map[pluginId] = next
    else delete map[pluginId]
    stateFile.pluginCustomCategories = map
    this.writeStateFile(stateFile)
    return this.listPlugins()
  }

  setCustomCategoryPlugins(categoryId: string, pluginIds: string[]): InstalledPluginRecord[] {
    const stateFile = this.readStateFile()
    if (!(stateFile.customCategories ?? []).some((c) => c.id === categoryId)) {
      throw new Error('未找到该自定义分类')
    }
    const installedIds = new Set(this.listPlugins().map((p) => p.manifest.id))
    const desired = new Set(
      (pluginIds ?? []).filter((id): id is string => typeof id === 'string' && installedIds.has(id))
    )
    const map = this.clonePluginCustomCategories(stateFile.pluginCustomCategories)
    for (const pluginId of installedIds) {
      const cur = new Set(map[pluginId] ?? [])
      if (desired.has(pluginId)) cur.add(categoryId)
      else cur.delete(categoryId)
      if (cur.size > 0) map[pluginId] = [...cur]
      else delete map[pluginId]
    }
    stateFile.pluginCustomCategories = map
    this.writeStateFile(stateFile)
    return this.listPlugins()
  }

  installManifest(
    rawManifest: unknown,
    options?: { skipSnapshot?: boolean }
  ): {
    installed: InstalledPluginRecord
    plugins: InstalledPluginRecord[]
  } {
    const countPinned = (sf: PluginStateFile): number => {
      const installedIds = new Set<string>([
        ...DEFAULT_INSTALLED_BUILTIN_IDS,
        ...sf.installedOptionalBuiltins,
        ...this.ensureExternalsCache().keys()
      ])
      let n = 0
      for (const id of installedIds) {
        const st = sf.states[id]
        const pinned = st ? st.pinned : DEFAULT_INSTALLED_BUILTIN_IDS.includes(id)
        if (pinned) n++
      }
      return n
    }
    const DEFAULT_AUTO_PIN_LIMIT = 8

    const rawId =
      rawManifest && typeof rawManifest === 'object' && typeof (rawManifest as Record<string, unknown>).id === 'string'
        ? ((rawManifest as Record<string, unknown>).id as string).trim()
        : ''
    if (rawId && OPTIONAL_BUILTIN_MAP.has(rawId)) {
      const stateFile = this.readStateFile()
      const alreadyInstalled = stateFile.installedOptionalBuiltins.includes(rawId)
      if (!alreadyInstalled) {
        stateFile.installedOptionalBuiltins.push(rawId)
      }
      const existing = stateFile.states[rawId]
      const pinned = existing ? existing.pinned : countPinned(stateFile) < DEFAULT_AUTO_PIN_LIMIT
      stateFile.states[rawId] = { ...(existing ?? {}), enabled: true, pinned }
      this.writeStateFile(stateFile)
      const plugins = this.listPlugins()
      const installed = plugins.find((p) => p.manifest.id === rawId)!
      return { installed, plugins }
    }

    const manifest = normalizeOfficialPluginCopy(validateExternalManifest(rawManifest))
    if (!options?.skipSnapshot) {
      this.recordAiSnapshotIfPresent(manifest.id)
    }
    fs.mkdirSync(this.installedDir, { recursive: true })
    const filePath = this.pluginFilePath(manifest.id)
    const existingExternal = this.ensureExternalsCache().get(manifest.id)
    const now = existingExternal?.installedAt ?? Date.now()
    const stored: StoredExternalPlugin = { manifest, installedAt: now }
    const tmp = `${filePath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(stored, null, 2), 'utf8')
    fs.renameSync(tmp, filePath)
    if (this.cachedExternals) {
      this.cachedExternals.set(manifest.id, stored)
    }
    this.cachedPlugins = null

    const stateFile = this.readStateFile()
    // Preserve existing enabled/pinned settings on upgrade/reinstall; auto-pin only up to DEFAULT_AUTO_PIN_LIMIT
    if (!stateFile.states[manifest.id]) {
      stateFile.states[manifest.id] = {
        enabled: true,
        pinned: countPinned(stateFile) < DEFAULT_AUTO_PIN_LIMIT
      }
    }
    if (stateFile.dismissedOfficialUpdates?.[manifest.id]) {
      delete stateFile.dismissedOfficialUpdates[manifest.id]
    }
    this.writeStateFile(stateFile)

    const plugins = this.listPlugins()
    const installed = plugins.find((p) => p.manifest.id === manifest.id)!
    return { installed, plugins }
  }

  /**
   * Renames an installed online/local web-tool plugin while preserving its ID, URL,
   * enabled/pinned state, sort order, categories, bookmarks, and shortcuts.
   */
  renameWebPlugin(
    id: string,
    rawName: string,
    rawShortName?: string
  ): {
    installed: InstalledPluginRecord
    plugins: InstalledPluginRecord[]
  } {
    const cleanId = typeof id === 'string' ? id.trim() : ''
    const existing = cleanId ? this.ensureExternalsCache().get(cleanId) : undefined
    if (!existing) {
      throw new Error('未找到对应的插件')
    }
    if (existing.manifest.kind !== 'web-tool' || existing.manifest.aiAppGenerated) {
      throw new Error('仅支持修改网页插件的名称')
    }
    const cleanName = typeof rawName === 'string' ? rawName.trim().slice(0, 48) : ''
    if (!cleanName) {
      throw new Error('请输入插件名称')
    }
    const cleanShortName =
      typeof rawShortName === 'string' && rawShortName.trim()
        ? rawShortName.trim().slice(0, 12)
        : cleanName.slice(0, 8)
    return this.installManifest(
      {
        ...existing.manifest,
        name: cleanName,
        shortName: cleanShortName,
        customNamed: true
      },
      { skipSnapshot: true }
    )
  }

  private aiHtmlAppDir(id: string): string {
    const safeId = id.replace(/[^a-zA-Z0-9._-]/g, '_')
    return path.join(this.rootDir, 'ai-apps', safeId)
  }

  private removeAiHtmlAppDir(id: string): void {
    try {
      const dir = this.aiHtmlAppDir(id)
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    } catch {
      // ignore cleanup error
    }
  }

  private aiHistoryPath(id: string): string {
    const safeId = id.replace(/[^a-zA-Z0-9._-]/g, '_')
    return path.join(this.rootDir, 'ai-history', `${safeId}.json`)
  }

  private removeAiHistoryFile(id: string): void {
    try {
      const file = this.aiHistoryPath(id)
      if (fs.existsSync(file)) {
        fs.unlinkSync(file)
      }
    } catch {
      // ignore cleanup error
    }
  }

  /**
   * Captures the currently installed AI extension version before overwriting so users can
   * preview or roll back if an AI-assisted iteration breaks layout or logic.
   */
  private recordAiSnapshotIfPresent(id: string, summary?: string): void {
    const existing = this.ensureExternalsCache().get(id)
    if (!existing) return
    const prev = existing.manifest
    const isAiExt =
      prev.aiAppGenerated || prev.kind === 'ai-tool' || prev.kind === 'script'
    if (!isAiExt) return

    const htmlSource =
      prev.kind === 'web-tool' && prev.aiAppGenerated
        ? this.readAiHtmlAppSource(id) ?? undefined
        : undefined
    if (prev.aiAppGenerated && !htmlSource) return

    const cleanManifest: PluginManifest = { ...prev }
    delete cleanManifest.bundledHtmlSource
    if (cleanManifest.aiAppGenerated) {
      delete cleanManifest.webUrl
    }

    const existingSnaps = this.listAiExtensionSnapshots(id)
    const latest = existingSnaps[0]
    if (latest) {
      const sameHtml = (latest.htmlSource ?? '') === (htmlSource ?? '')
      const sameManifest = JSON.stringify(latest.manifest) === JSON.stringify(cleanManifest)
      if (sameHtml && sameManifest) return
    }

    const snap: AiExtensionSnapshot = {
      id: `snap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      savedAt: Date.now(),
      version: cleanManifest.version || '1.0.0',
      summary: summary || cleanManifest.description || cleanManifest.name,
      manifest: cleanManifest,
      ...(htmlSource ? { htmlSource } : {})
    }
    const nextSnaps = [snap, ...existingSnaps].slice(0, 10)
    try {
      const file = this.aiHistoryPath(id)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const tmp = `${file}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(nextSnaps, null, 2), 'utf8')
      fs.renameSync(tmp, file)
    } catch {
      // Snapshot persistence must never block installation
    }
  }

  listAiExtensionSnapshots(id: string): AiExtensionSnapshot[] {
    if (!id || !/^[a-zA-Z0-9._-]{2,64}$/.test(id)) return []
    const file = this.aiHistoryPath(id)
    try {
      if (!fs.existsSync(file)) return []
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (!Array.isArray(raw)) return []
      return raw.filter(
        (item): item is AiExtensionSnapshot =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as AiExtensionSnapshot).id === 'string' &&
          typeof (item as AiExtensionSnapshot).savedAt === 'number' &&
          Boolean((item as AiExtensionSnapshot).manifest)
      )
    } catch {
      return []
    }
  }

  restoreAiExtensionSnapshot(
    id: string,
    snapshotId: string
  ): {
    installed: InstalledPluginRecord
    plugins: InstalledPluginRecord[]
    htmlSource: string | null
  } {
    const snap = this.listAiExtensionSnapshots(id).find((s) => s.id === snapshotId)
    if (!snap) {
      throw new Error('未找到指定的扩展历史版本')
    }
    if (snap.htmlSource && snap.manifest.aiAppGenerated) {
      const res = this.installAiHtmlApp(snap.manifest, snap.htmlSource)
      return { ...res, htmlSource: this.readAiHtmlAppSource(id) }
    }
    const res = this.installManifest(snap.manifest)
    return { ...res, htmlSource: null }
  }

  /**
   * Saves an AI-generated single-file interactive HTML app into userData/plugins/ai-apps/<id>/index.html
   * with strict offline CSP (`connect-src 'none'`) and installs it as a local-html web-tool extension.
   */
  installAiHtmlApp(
    manifestMeta: Omit<PluginManifest, 'kind' | 'webUrl' | 'compatibility'> & {
      kind?: PluginManifest['kind']
      webUrl?: string
      compatibility?: PluginManifest['compatibility']
    },
    rawHtml: string
  ): { installed: InstalledPluginRecord; plugins: InstalledPluginRecord[] } {
    const id = typeof manifestMeta?.id === 'string' ? manifestMeta.id.trim() : ''
    if (!id || !/^[a-zA-Z0-9._-]{2,64}$/.test(id) || BUILTIN_ID_SET.has(id) || id.startsWith('builtin.')) {
      throw new Error('插件 id 无效或与内置插件冲突')
    }
    const trimmedHtml = typeof rawHtml === 'string' ? rawHtml.trim() : ''
    if (!trimmedHtml || trimmedHtml.length < 20) {
      throw new Error('交互小应用 HTML 内容不能为空')
    }
    if (Buffer.byteLength(trimmedHtml, 'utf8') > 300 * 1024) {
      throw new Error('交互小应用 HTML 文件不能超过 300 KB')
    }
    this.recordAiSnapshotIfPresent(id)
    const safeHtml = injectOfflineCspIntoHtml(trimmedHtml)
    const appDir = this.aiHtmlAppDir(id)
    fs.mkdirSync(appDir, { recursive: true })
    const htmlPath = path.join(appDir, 'index.html')
    const tmpPath = `${htmlPath}.tmp`
    fs.writeFileSync(tmpPath, safeHtml, 'utf8')
    fs.renameSync(tmpPath, htmlPath)
    const fileUrl = pathToFileURL(htmlPath).href

    const cleanMeta = { ...manifestMeta }
    delete cleanMeta.bundledHtmlSource

    return this.installManifest(
      {
        ...cleanMeta,
        id,
        kind: 'web-tool',
        compatibility: 'web-app',
        aiAppGenerated: true,
        webUrl: fileUrl
      },
      { skipSnapshot: true }
    )
  }

  /** Reads back the HTML source of an AI-generated local HTML app so users can iterate with AI. */
  readAiHtmlAppSource(id: string): string | null {
    if (!id || !/^[a-zA-Z0-9._-]{2,64}$/.test(id)) return null
    const htmlPath = path.join(this.aiHtmlAppDir(id), 'index.html')
    try {
      if (!fs.existsSync(htmlPath)) return null
      return fs.readFileSync(htmlPath, 'utf8')
    } catch {
      return null
    }
  }

  /**
   * Resolves a locally customized official plugin update:
   * - 'keep-custom': keeps the user's modified script untouched and dismisses the notice for this version
   * - 'install-copy': keeps the user's modified script AND installs the latest official version side-by-side
   * - 'replace-official': replaces the script with the latest official version while preserving enabled/pinned state
   */
  resolveOfficialPluginUpdate(
    id: string,
    choice: 'keep-custom' | 'install-copy' | 'replace-official'
  ): InstalledPluginRecord[] {
    const latest = OFFICIAL_BATCH1_UPGRADED_MANIFESTS[id]
    if (!latest) throw new Error(`插件「${id}」暂无官方更新`)
    const stateFile = this.readStateFile()
    if (choice === 'keep-custom') {
      stateFile.dismissedOfficialUpdates = {
        ...(stateFile.dismissedOfficialUpdates ?? {}),
        [id]: latest.version
      }
      this.writeStateFile(stateFile)
      return this.listPlugins()
    }
    if (choice === 'install-copy') {
      const copyId = `${id}.official`
      const copyManifest: PluginManifest = normalizeOfficialPluginCopy({
        ...latest,
        id: copyId,
        name: `${latest.name}（官方新版）`,
        shortName: latest.shortName ? `${latest.shortName}新` : undefined
      })
      stateFile.dismissedOfficialUpdates = {
        ...(stateFile.dismissedOfficialUpdates ?? {}),
        [id]: latest.version
      }
      this.writeStateFile(stateFile)
      return this.installManifest(copyManifest).plugins
    }
    return this.installManifest(latest).plugins
  }

  installFromFile(filePath: string): {
    installed: InstalledPluginRecord
    plugins: InstalledPluginRecord[]
  } {
    // Support direct installation of local HTML files (.html / .htm) without loading the entire HTML into the manifest
    if (isLocalHtmlExtension(filePath)) {
      const resolved = resolveLocalHtmlTargetInput(filePath)
      if (!resolved.ok) {
        throw new Error(resolved.error)
      }
      const existing = Array.from(this.ensureExternalsCache().values()).find(
        (entry) => entry.manifest.kind === 'web-tool' && entry.manifest.webUrl === resolved.fileUrl
      )
      const slug =
        resolved.suggestedName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || `html-${Date.now().toString(36)}`
      const id =
        existing?.manifest.id ?? `local-html.${slug.slice(0, 40)}-${Date.now().toString(36).slice(-4)}`
      return this.installManifest({
        id,
        name: existing?.manifest.name || resolved.suggestedName.slice(0, 48),
        shortName: existing?.manifest.shortName || resolved.suggestedName.slice(0, 6),
        version: existing?.manifest.version || '1.0.0',
        author: existing?.manifest.author || '我的本地网页',
        description: existing?.manifest.description || `本地 HTML 文件：${resolved.displayPath}`,
        icon: existing?.manifest.icon || 'code',
        category: existing?.manifest.category || 'developer',
        kind: 'web-tool',
        compatibility: 'web-app',
        webUrl: resolved.fileUrl
      })
    }

    const stat = fs.statSync(filePath)
    if (stat.size > 420 * 1024) {
      throw new Error('插件文件过大（最大支持 420 KB）')
    }
    const text = fs.readFileSync(filePath, 'utf8')

    // Support direct installation of Boop / JS script files (.js / .mjs)!
    if (/\.(js|mjs)$/i.test(filePath)) {
      const manifest = parseBoopOrJsScriptToManifest(text, filePath)
      return this.installManifest(manifest)
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new Error('插件文件不是有效的 JSON（如需导入 JS / Boop 脚本或本地网页，请使用 .js / .html 后缀文件）')
    }
    return this.installBundlePayload(parsed, { allowLocalFileWebUrl: true })
  }

  private installBundlePayload(
    parsed: unknown,
    options?: { allowLocalFileWebUrl?: boolean; sourceUrl?: string }
  ): { installed: InstalledPluginRecord; plugins: InstalledPluginRecord[] } {
    const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
    if (!obj) {
      throw new Error('插件文件内容必须是 JSON 对象')
    }
    const manifestRaw =
      'manifest' in obj && obj.manifest && typeof obj.manifest === 'object'
        ? (obj.manifest as Record<string, unknown>)
        : obj
    const htmlSource =
      typeof obj.htmlSource === 'string' && obj.htmlSource.trim()
        ? obj.htmlSource
        : typeof manifestRaw.bundledHtmlSource === 'string' && manifestRaw.bundledHtmlSource.trim()
          ? manifestRaw.bundledHtmlSource
          : null

    if (htmlSource && (manifestRaw.aiAppGenerated === true || manifestRaw.kind === 'web-tool')) {
      const validated = validateExternalManifest(
        {
          ...manifestRaw,
          kind: 'web-tool',
          compatibility: 'web-app',
          aiAppGenerated: true,
          webUrl: 'https://markvault.local/bundled',
          ...(options?.sourceUrl ? { sourceUrl: options.sourceUrl } : {})
        },
        { allowLocalFileWebUrl: false }
      )
      return this.installAiHtmlApp(validated, htmlSource)
    }

    const validated = validateExternalManifest(
      options?.sourceUrl ? { ...manifestRaw, sourceUrl: options.sourceUrl } : manifestRaw,
      { allowLocalFileWebUrl: options?.allowLocalFileWebUrl ?? true }
    )
    return this.installManifest(validated)
  }

  async installFromUrl(rawUrl: string): Promise<{
    installed: InstalledPluginRecord
    plugins: InstalledPluginRecord[]
  }> {
    const normalized = normalizeRemotePluginUrl(rawUrl)
    const text = await fetchRemoteText(normalized, 512 * 1024)
    const trimmed = text.trim()

    // Try JSON manifest / .mvext.json bundle first
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown
        return this.installBundlePayload(parsed, {
          allowLocalFileWebUrl: false,
          sourceUrl: normalized
        })
      } catch (err) {
        if (!/\.js(\?|$)/i.test(normalized)) {
          throw err instanceof Error ? err : new Error('远程 JSON 插件格式无效')
        }
      }
    }

    // Otherwise try parsing as a Boop-compatible JS script!
    const manifest = parseBoopOrJsScriptToManifest(text, normalized)
    return this.installManifest(manifest)
  }

  listRegistries(): PluginRegistrySource[] {
    return this.readStateFile().registries
  }

  addRegistry(name: string, url: string): PluginRegistrySource[] {
    const normalized = normalizeRemotePluginUrl(url)
    const stateFile = this.readStateFile()
    const existing = stateFile.registries.find((r) => r.url === normalized)
    if (existing) {
      existing.name = name.trim() || existing.name
    } else {
      stateFile.registries.push({
        id: `reg-${Date.now().toString(36)}`,
        name: name.trim() || new URL(normalized).hostname,
        url: normalized,
        addedAt: Date.now()
      })
    }
    this.writeStateFile(stateFile)
    return stateFile.registries
  }

  removeRegistry(id: string): PluginRegistrySource[] {
    const stateFile = this.readStateFile()
    stateFile.registries = stateFile.registries.filter((r) => r.id !== id)
    this.writeStateFile(stateFile)
    return stateFile.registries
  }

  async fetchRemoteRegistry(rawUrl: string): Promise<RemoteRegistryFetchResult> {
    const normalized = normalizeRemotePluginUrl(rawUrl)
    const text = await fetchRemoteText(normalized, 1024 * 1024)
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new Error('在线插件源返回的不是有效 JSON（需返回插件数组或 { "plugins": [...] }）')
    }

    let rawList: unknown[] = []
    let registryName: string | undefined
    if (Array.isArray(parsed)) {
      rawList = parsed
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>
      if (typeof obj.name === 'string') registryName = obj.name.trim()
      if (Array.isArray(obj.plugins)) rawList = obj.plugins
      else if (Array.isArray(obj.items)) rawList = obj.items
      else throw new Error('插件源 JSON 缺少 plugins 数组')
    } else {
      throw new Error('插件源 JSON 格式不支持')
    }

    const plugins: PluginManifest[] = []
    for (const item of rawList) {
      try {
        const obj = item as Record<string, unknown>
        const rawHtml =
          typeof obj.htmlSource === 'string' && obj.htmlSource.trim()
            ? obj.htmlSource
            : typeof obj.bundledHtmlSource === 'string' && obj.bundledHtmlSource.trim()
              ? obj.bundledHtmlSource
              : null
        if (rawHtml && Buffer.byteLength(rawHtml, 'utf8') <= 300 * 1024) {
          const validated = validateExternalManifest(
            {
              ...obj,
              kind: 'web-tool',
              compatibility: 'web-app',
              aiAppGenerated: true,
              webUrl: 'https://markvault.local/bundled',
              sourceUrl: normalized
            },
            { allowLocalFileWebUrl: false }
          )
          delete validated.webUrl
          validated.bundledHtmlSource = rawHtml
          plugins.push(validated)
        } else {
          plugins.push(
            validateExternalManifest(
              {
                ...obj,
                sourceUrl: normalized
              },
              { allowLocalFileWebUrl: false }
            )
          )
        }
      } catch {
        // Skip invalid entry in third-party registry gracefully
      }
    }

    return {
      sourceUrl: normalized,
      registryName,
      plugins,
      fetchedAt: Date.now()
    }
  }

  uninstallPlugin(id: string): InstalledPluginRecord[] {
    if (DEFAULT_INSTALLED_BUILTIN_SET.has(id)) {
      throw new Error('内置插件不可卸载，但可在插件中心关闭停用')
    }
    if (OPTIONAL_BUILTIN_MAP.has(id)) {
      const stateFile = this.readStateFile()
      stateFile.installedOptionalBuiltins = stateFile.installedOptionalBuiltins.filter((item) => item !== id)
      stateFile.order = stateFile.order.filter((item) => item !== id)
      if (stateFile.states[id]) {
        delete stateFile.states[id]
      }
      if (stateFile.pluginCustomCategories?.[id]) {
        delete stateFile.pluginCustomCategories[id]
      }
      this.writeStateFile(stateFile)
      return this.listPlugins()
    }
    const filePath = this.pluginFilePath(id)
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath)
    }
    this.removeAiHtmlAppDir(id)
    this.removeAiHistoryFile(id)
    this.cachedExternals?.delete(id)
    this.cachedPlugins = null
    const stateFile = this.readStateFile()
    if (stateFile.states[id] || stateFile.order.includes(id) || stateFile.pluginCustomCategories?.[id]) {
      delete stateFile.states[id]
      if (stateFile.pluginCustomCategories?.[id]) {
        delete stateFile.pluginCustomCategories[id]
      }
      stateFile.order = stateFile.order.filter((item) => item !== id)
      this.writeStateFile(stateFile)
    }
    return this.listPlugins()
  }

  batchPluginAction(pluginIds: string[], action: PluginBatchAction): PluginBatchActionResult {
    const uniqueIds = Array.from(
      new Set(
        (Array.isArray(pluginIds) ? pluginIds : [])
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.trim())
          .filter(Boolean)
      )
    )
    if (uniqueIds.length === 0) {
      return { plugins: this.listPlugins(), affected: 0, skipped: 0 }
    }
    const existingById = new Map(this.listPlugins().map((p) => [p.manifest.id, p]))
    const stateFile = this.readStateFile()

    if (action.type === 'add-category' || action.type === 'remove-category') {
      if (!(stateFile.customCategories ?? []).some((c) => c.id === action.categoryId)) {
        throw new Error('未找到该自定义分类')
      }
    }

    let affected = 0
    let skipped = 0
    let stateChanged = false
    const uninstalledIds: string[] = []

    const ensureEntry = (id: string, record: InstalledPluginRecord): PluginStateEntry => {
      const prev = stateFile.states[id]
      if (prev) return { ...prev }
      return {
        enabled: record.enabled,
        pinned: record.pinned,
        ...(record.repeatShortcutBehavior === 'minimize'
          ? { repeatShortcutBehavior: 'minimize' as const }
          : {})
      }
    }

    if (action.type === 'add-category' || action.type === 'remove-category') {
      const map = this.clonePluginCustomCategories(stateFile.pluginCustomCategories)
      for (const id of uniqueIds) {
        if (!existingById.has(id)) {
          skipped += 1
          continue
        }
        const cur = new Set(map[id] ?? [])
        const had = cur.has(action.categoryId)
        if (action.type === 'add-category') {
          if (had) {
            skipped += 1
            continue
          }
          cur.add(action.categoryId)
        } else {
          if (!had) {
            skipped += 1
            continue
          }
          cur.delete(action.categoryId)
        }
        if (cur.size > 0) map[id] = [...cur]
        else delete map[id]
        affected += 1
        stateChanged = true
      }
      if (stateChanged) {
        stateFile.pluginCustomCategories = map
      }
    } else if (action.type === 'uninstall') {
      const removeSet = new Set<string>()
      for (const id of uniqueIds) {
        if (!existingById.has(id) || DEFAULT_INSTALLED_BUILTIN_SET.has(id)) {
          skipped += 1
          continue
        }
        if (OPTIONAL_BUILTIN_MAP.has(id)) {
          removeSet.add(id)
          if (stateFile.states[id]) delete stateFile.states[id]
          if (stateFile.pluginCustomCategories?.[id]) delete stateFile.pluginCustomCategories[id]
          uninstalledIds.push(id)
          affected += 1
          stateChanged = true
          continue
        }
        const filePath = this.pluginFilePath(id)
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath)
        }
        this.removeAiHtmlAppDir(id)
        this.removeAiHistoryFile(id)
        this.cachedExternals?.delete(id)
        this.cachedPlugins = null
        removeSet.add(id)
        if (stateFile.states[id]) delete stateFile.states[id]
        if (stateFile.pluginCustomCategories?.[id]) delete stateFile.pluginCustomCategories[id]
        uninstalledIds.push(id)
        affected += 1
        stateChanged = true
      }
      if (removeSet.size > 0) {
        stateFile.installedOptionalBuiltins = stateFile.installedOptionalBuiltins.filter(
          (item) => !removeSet.has(item)
        )
        stateFile.order = stateFile.order.filter((item) => !removeSet.has(item))
      }
    } else {
      for (const id of uniqueIds) {
        const record = existingById.get(id)
        if (!record) {
          skipped += 1
          continue
        }
        const entry = ensureEntry(id, record)
        if (action.type === 'pin') {
          if (entry.pinned) {
            skipped += 1
            continue
          }
          entry.pinned = true
        } else if (action.type === 'unpin') {
          if (!entry.pinned) {
            skipped += 1
            continue
          }
          entry.pinned = false
        } else if (action.type === 'enable') {
          if (entry.enabled) {
            skipped += 1
            continue
          }
          entry.enabled = true
        } else if (action.type === 'disable') {
          if (!entry.enabled) {
            skipped += 1
            continue
          }
          entry.enabled = false
        } else if (action.type === 'set-repeat-behavior') {
          const nextBehavior: PluginRepeatShortcutBehavior =
            action.behavior === 'minimize' ? 'minimize' : 'close'
          const curBehavior: PluginRepeatShortcutBehavior =
            entry.repeatShortcutBehavior === 'minimize' ? 'minimize' : 'close'
          if (curBehavior === nextBehavior) {
            skipped += 1
            continue
          }
          if (nextBehavior === 'minimize') {
            entry.repeatShortcutBehavior = 'minimize'
          } else {
            delete entry.repeatShortcutBehavior
          }
        }
        stateFile.states[id] = entry
        affected += 1
        stateChanged = true
      }
    }

    if (stateChanged) {
      this.writeStateFile(stateFile)
    }

    return {
      plugins: this.listPlugins(),
      affected,
      skipped,
      ...(uninstalledIds.length > 0 ? { uninstalledIds } : {})
    }
  }

  getPluginManifestForExport(id: string): PluginManifest {
    const target = this.listPlugins().find((p) => p.manifest.id === id)
    if (!target) throw new Error(`未找到插件：${id}`)
    return target.manifest
  }

  /**
   * Builds a portable `.mvext.json` extension bundle for sharing with friends.
   * For AI HTML apps, embeds the standalone `htmlSource` and strips machine-local `file://` URLs.
   */
  buildPluginExportBundle(id: string): MarkVaultExtensionBundle {
    const manifest = this.getPluginManifestForExport(id)
    const cleanManifest: PluginManifest = { ...manifest }
    delete cleanManifest.bundledHtmlSource

    let htmlSource: string | undefined
    if (cleanManifest.kind === 'web-tool' && cleanManifest.aiAppGenerated) {
      const src = this.readAiHtmlAppSource(id)
      if (!src) {
        throw new Error('未找到该 AI 扩展的本地源码，无法打包分享')
      }
      htmlSource = src
      delete cleanManifest.webUrl
    }

    return {
      format: 'markvault-extension',
      schemaVersion: 1,
      exportedAt: Date.now(),
      manifest: cleanManifest,
      ...(htmlSource ? { htmlSource } : {})
    }
  }
}

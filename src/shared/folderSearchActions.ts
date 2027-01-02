import type { FolderSearchCategory, PathSearchMatch } from './workbenchTypes'

const MAC_PACKAGE_RE =
  /\.(app|bundle|framework|pkg|plugin|prefpane|workflow|photoslibrary|musiclibrary|tvlibrary|kext|xpc|appex)\/?$/i

const EXECUTABLE_OR_INSTALLER_RE =
  /\.(exe|bat|cmd|com|msi|scr|vbs|ps1|sh|command|dmg|pkg|run|appimage|bin)$/i

const COMPARABLE_DOC_RE = /\.(md|markdown|txt|docx)$/i
const COMPARABLE_DATA_RE = /\.(csv|tsv|xlsx|xls|json)$/i
const OCR_IMAGE_RE = /\.(png|jpe?g)$/i
const PREVIEW_IMAGE_RE = /\.(png|jpe?g|webp|gif|bmp|svg)$/i
const PREVIEW_TEXT_RE =
  /\.(md|markdown|txt|json|jsonl|ya?ml|xml|sql|csv|tsv|log|ini|conf|cfg|env|properties|toml|sh|bash|zsh|bat|ps1|ts|tsx|js|jsx|mjs|cjs|java|kt|kts|py|go|rs|c|cpp|cc|h|hpp|cs|php|rb|swift|html?|css|scss|less|vue|svelte|graphql|gql|proto|gradle|cmake|tf|tfvars|dockerfile|gitignore|npmrc|editorconfig)$/i
const EXTENSIONLESS_TEXT_NAMES = new Set([
  'makefile',
  'dockerfile',
  'readme',
  'license',
  'changelog',
  'procfile',
  '.env',
  '.gitignore',
  '.gitattributes',
  '.npmrc',
  '.editorconfig'
])

const CATEGORY_DOC_RE = /\.(md|markdown|txt|docx?|pdf|rtf|pages|pptx?|key|epub|org|rst)$/i
const CATEGORY_DATA_RE = /\.(csv|tsv|xlsx?|numbers|json|jsonl|xml|ya?ml|sql|sqlite|db|parquet)$/i
const CATEGORY_IMAGE_RE = /\.(png|jpe?g|webp|gif|bmp|svg|ico|heic|heif|tiff?|avif|psd|fig|sketch)$/i
const CATEGORY_CODE_RE =
  /\.(ts|tsx|js|jsx|mjs|cjs|java|kt|kts|py|go|rs|c|cpp|cc|h|hpp|cs|php|rb|swift|m|mm|html?|css|scss|less|vue|svelte|sh|bash|zsh|bat|ps1|toml|ini|conf|cfg|env|properties|gradle|cmake|graphql|gql|proto|dockerfile|tf|lua|dart|scala|groovy|r)$/i

export interface ParsedAdvancedSearchQuery {
  /** Cleaned query string with advanced operators removed */
  text: string
  /** Highlightable positive search terms */
  highlightTerms: string[]
  /** Allowed lowercase file extensions without leading dot (e.g. ['sql', 'md']) */
  extensions: string[]
  /** Lowercase substrings to exclude from full path or name */
  excludes: string[]
  /** Explicit kind filter from type:file / type:dir */
  kindFilter: 'file' | 'folder' | null
}

/**
 * Parses lightweight Everything/Spotlight-style operators alongside natural keywords:
 * - `ext:sql` / `ext:md,txt` / `*.pdf`
 * - `-node_modules` / `-dist`
 * - `type:file` / `type:dir` / `type:folder`
 */
export function parseAdvancedSearchTokens(rawQuery: string): ParsedAdvancedSearchQuery {
  const extensions: string[] = []
  const excludes: string[] = []
  const positiveParts: string[] = []
  let kindFilter: 'file' | 'folder' | null = null

  const parts = rawQuery.trim().split(/\s+/).filter(Boolean)
  for (const part of parts) {
    const extMatch = /^ext:([a-zA-Z0-9,._-]+)$/i.exec(part)
    if (extMatch) {
      const list = extMatch[1]
        .split(',')
        .map((s) => s.replace(/^\.+/, '').trim().toLowerCase())
        .filter(Boolean)
      for (const e of list) {
        if (!extensions.includes(e)) extensions.push(e)
      }
      continue
    }
    const globExtMatch = /^\*\.([a-zA-Z0-9_-]{1,12})$/.exec(part)
    if (globExtMatch) {
      const e = globExtMatch[1].toLowerCase()
      if (!extensions.includes(e)) extensions.push(e)
      continue
    }
    const typeMatch = /^type:(file|files|dir|dirs|folder|folders)$/i.exec(part)
    if (typeMatch) {
      const val = typeMatch[1].toLowerCase()
      kindFilter = val.startsWith('file') ? 'file' : 'folder'
      continue
    }
    if (part.length > 1 && part.startsWith('-') && !part.startsWith('--')) {
      const excluded = part.slice(1).toLowerCase()
      if (excluded && !excludes.includes(excluded)) excludes.push(excluded)
      continue
    }
    positiveParts.push(part)
  }

  const text = positiveParts.join(' ')
  const highlightTerms = positiveParts
    .flatMap((token) => token.split(/[\\/]+/))
    .map((t) => t.trim())
    .filter((t) => t.length > 0)

  return { text, highlightTerms, extensions, excludes, kindFilter }
}

export function classifySearchEntryCategory(
  entry: Pick<PathSearchMatch, 'path' | 'kind'>
): Exclude<FolderSearchCategory, 'all' | 'file'> | 'other' {
  if (entry.kind === 'folder') return 'folder'
  const p = entry.path.trim()
  if (CATEGORY_IMAGE_RE.test(p)) return 'image'
  if (CATEGORY_DATA_RE.test(p)) return 'data'
  if (CATEGORY_DOC_RE.test(p)) return 'doc'
  if (CATEGORY_CODE_RE.test(p)) return 'code'
  return 'other'
}

export function matchesSearchCategory(
  entry: Pick<PathSearchMatch, 'path' | 'kind'>,
  category: FolderSearchCategory | undefined
): boolean {
  if (!category || category === 'all') return true
  if (category === 'file') return entry.kind === 'file'
  if (category === 'folder') return entry.kind === 'folder'
  return classifySearchEntryCategory(entry) === category
}

export interface SearchEntryToolHandoff {
  pluginId: string
  pluginName: string
  label: string
  handoffKind: 'json' | 'sql' | 'log'
}

export function resolveSearchEntryToolHandoff(
  entry: Pick<PathSearchMatch, 'path' | 'kind'> | undefined
): SearchEntryToolHandoff | null {
  if (!entry || entry.kind !== 'file') return null
  const p = entry.path.trim()
  if (/\.json$/i.test(p)) {
    return {
      pluginId: 'builtin.json-workbench',
      pluginName: 'JSON 工具',
      label: '在 JSON 工具中打开',
      handoffKind: 'json'
    }
  }
  if (/\.sql$/i.test(p)) {
    return {
      pluginId: 'builtin.sql-workbench',
      pluginName: 'SQL 工作台',
      label: '在 SQL 工作台中打开',
      handoffKind: 'sql'
    }
  }
  if (/\.log$/i.test(p)) {
    return {
      pluginId: 'builtin.log-analyzer',
      pluginName: '日志分析',
      label: '在日志分析中打开',
      handoffKind: 'log'
    }
  }
  return null
}

export function isMacPackagePath(entryPath: string, isMac: boolean): boolean {
  return isMac && MAC_PACKAGE_RE.test(entryPath.trim())
}

export function isExecutableOrInstallerPath(entryPath: string): boolean {
  return EXECUTABLE_OR_INSTALLER_RE.test(entryPath.trim())
}

export function canDirectOpenSearchEntry(
  entry: Pick<PathSearchMatch, 'path' | 'kind'>,
  isMac: boolean
): boolean {
  if (entry.kind !== 'file') return false
  if (isMacPackagePath(entry.path, isMac)) return false
  if (isExecutableOrInstallerPath(entry.path)) return false
  return true
}

export function isComparableDocumentPath(entryPath: string): boolean {
  return COMPARABLE_DOC_RE.test(entryPath.trim())
}

export function isComparableDataPath(entryPath: string): boolean {
  return COMPARABLE_DATA_RE.test(entryPath.trim())
}

export function isOcrImagePath(entryPath: string): boolean {
  return OCR_IMAGE_RE.test(entryPath.trim())
}

export function isPreviewImagePath(entryPath: string): boolean {
  return PREVIEW_IMAGE_RE.test(entryPath.trim())
}

export function isPreviewTextPath(entryPath: string): boolean {
  const p = entryPath.trim()
  if (PREVIEW_TEXT_RE.test(p)) return true
  const base = p.replace(/[\\/]+$/, '').split(/[\\/]/).pop()?.toLowerCase() ?? ''
  return EXTENSIONLESS_TEXT_NAMES.has(base)
}

export function getSearchPreviewKind(
  entry: Pick<PathSearchMatch, 'path' | 'kind'> | undefined
): 'image' | 'text' | null {
  if (!entry || entry.kind !== 'file') return null
  const p = entry.path.trim()
  if (PREVIEW_IMAGE_RE.test(p)) return 'image'
  if (isPreviewTextPath(p)) return 'text'
  return null
}

export function isAttachableSearchEntry(
  entry: Pick<PathSearchMatch, 'path' | 'kind'> | undefined,
  isMac: boolean
): boolean {
  if (!entry || entry.kind !== 'file') return false
  if (isMacPackagePath(entry.path, isMac)) return false
  if (isExecutableOrInstallerPath(entry.path)) return false
  return true
}

export interface ParsedDirectPathInput {
  /** Normalized path candidate (quotes and file:// stripped, ~ preserved for main-process expansion) */
  pathCandidate: string
  /** Optional trailing search operators (e.g. `*.md -dist type:file`) */
  filterSuffix: string
  /** Whether input originated from a file:// URI */
  isFileUri: boolean
}

const DIRECT_OPERATOR_RE =
  /^(?:ext:[a-zA-Z0-9,._-]+|\*\.[a-zA-Z0-9_-]{1,12}|type:(?:file|files|dir|dirs|folder|folders)|-[^\s-]+)$/i

function decodeFileUriPath(rawUri: string): string {
  let body = rawUri.replace(/^file:\/\//i, '')
  if (/^localhost\//i.test(body)) {
    body = body.slice('localhost'.length)
  }
  try {
    body = decodeURIComponent(body)
  } catch {
    // keep raw URI body if percent-encoding is incomplete while typing
  }
  // Convert file:///C:/Users/... -> C:/Users/...
  if (/^\/[a-zA-Z]:[\\/]/.test(body)) {
    body = body.slice(1)
  }
  return body
}

function startsWithPathPrefix(text: string): boolean {
  if (!text) return false
  if (text.startsWith('/')) return true
  if (text === '~' || /^~(?:[\\/]|$)/.test(text)) return true
  if (/^[a-zA-Z]:(?:[\\/]|$)/.test(text)) return true
  if (text.startsWith('\\\\')) return true
  return false
}

/**
 * Returns true when raw user input looks like an explicit filesystem path
 * (POSIX absolute `/...`, home `~` / `~/...`, Windows `C:\...` / `D:`, UNC `\\...`,
 * `file://...`, or quoted variants thereof), optionally followed by search operators.
 */
export function looksLikeDirectPathInput(rawInput: string): boolean {
  return parseDirectPathInput(rawInput) !== null
}

export function parseDirectPathInput(rawInput: string): ParsedDirectPathInput | null {
  const trimmed = rawInput.trim()
  if (!trimmed) return null

  let working = trimmed
  let filterSuffix = ''
  let wasQuoted = false

  // Extract leading quoted path: "/Users/foo/My Folder" *.pdf
  const firstChar = working[0]
  if (firstChar === '"' || firstChar === "'") {
    const closeIdx = working.indexOf(firstChar, 1)
    if (closeIdx > 1) {
      filterSuffix = working.slice(closeIdx + 1).trim()
      working = working.slice(1, closeIdx).trim()
      wasQuoted = true
    } else if (working.length > 1) {
      working = working.slice(1).trim()
      wasQuoted = true
    }
  }

  let isFileUri = false
  if (/^file:\/\//i.test(working)) {
    isFileUri = true
    // Peel trailing operators if unquoted file URI has them separated by space
    if (!wasQuoted) {
      const spaceIdx = working.search(/\s/)
      if (spaceIdx > 0) {
        const tail = working.slice(spaceIdx + 1).trim()
        const head = working.slice(0, spaceIdx)
        working = decodeFileUriPath(head)
        filterSuffix = tail
      } else {
        working = decodeFileUriPath(working)
      }
    } else {
      working = decodeFileUriPath(working)
    }
  }

  // Peel explicit trailing advanced operators from unquoted path input
  if (!wasQuoted && !filterSuffix) {
    const peeled: string[] = []
    let head = working
    while (true) {
      const match = /^(.*\S)\s+(\S+)$/.exec(head)
      if (!match) break
      const lastToken = match[2]
      if (!DIRECT_OPERATOR_RE.test(lastToken)) break
      peeled.unshift(lastToken)
      head = match[1]
    }
    if (peeled.length > 0) {
      working = head
      filterSuffix = peeled.join(' ')
    }
  }

  // Also check bare `~ <text>` or `D: <text>` only when first token is exact path prefix
  if (!startsWithPathPrefix(working)) {
    // Handle `~ foo` or `D:\ foo`? Those already start with `~/` or `D:\`.
    // Handle `~ keyword` (exact tilde + space + keyword)
    if (/^~\s+\S/.test(working)) {
      const rest = working.slice(1).trim()
      return {
        pathCandidate: '~',
        filterSuffix: filterSuffix ? `${rest} ${filterSuffix}` : rest,
        isFileUri
      }
    }
    if (/^[a-zA-Z]:\s+\S/.test(working)) {
      const drive = working.slice(0, 2)
      const rest = working.slice(2).trim()
      return {
        pathCandidate: drive,
        filterSuffix: filterSuffix ? `${rest} ${filterSuffix}` : rest,
        isFileUri
      }
    }
    return null
  }

  return {
    pathCandidate: working,
    filterSuffix,
    isFileUri
  }
}

export function getParentDirectoryPath(dirPath: string): string | null {
  const trimmed = dirPath.trim()
  if (!trimmed) return null
  if (trimmed === '/') return null
  if (isWindowsDriveRootPath(trimmed)) return null

  // Windows UNC root: \\server\share or \\server\share\
  const uncCleaned = trimmed.replace(/[\\/]+$/, '')
  if (/^\\\\[^\\/]+\\[^\\/]+$/.test(uncCleaned)) return null

  const cleaned = trimmed.replace(/[\\/]+$/, '')
  if (!cleaned) return null
  const sepIdx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'))
  if (sepIdx < 0) return null
  if (sepIdx === 0) return cleaned.startsWith('/') ? '/' : null
  const parent = cleaned.slice(0, sepIdx)
  if (/^[a-zA-Z]:$/.test(parent)) return `${parent}\\`
  if (parent === '\\') return null
  return parent
}

export interface PathBreadcrumbSegment {
  label: string
  path: string
}

export function splitPathBreadcrumbs(
  dirPath: string,
  homeDir?: string | null
): PathBreadcrumbSegment[] {
  const trimmed = dirPath.trim()
  if (!trimmed) return []

  const isWin = /^[a-zA-Z]:/.test(trimmed) || trimmed.startsWith('\\\\')
  const sep = isWin ? '\\' : '/'

  // Collapse homeDir prefix to `~` when applicable for compact breadcrumbs
  if (homeDir) {
    const cleanHome = homeDir.replace(/[\\/]+$/, '')
    const cmpPath = isWin ? trimmed.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase() : trimmed.replace(/\/+$/, '')
    const cmpHome = isWin ? cleanHome.replaceAll('/', '\\').toLowerCase() : cleanHome
    if (cleanHome && cmpPath === cmpHome) {
      return [{ label: '~', path: cleanHome }]
    }
    if (
      cleanHome &&
      cmpPath.startsWith(cmpHome) &&
      (trimmed[cleanHome.length] === '/' || trimmed[cleanHome.length] === '\\')
    ) {
      const rest = trimmed.slice(cleanHome.length).replace(/^[\\/]+|[\\/]+$/g, '')
      const segs: PathBreadcrumbSegment[] = [{ label: '~', path: cleanHome }]
      let acc = cleanHome
      for (const part of rest.split(/[\\/]+/).filter(Boolean)) {
        acc = `${acc}${sep}${part}`
        segs.push({ label: part, path: acc })
      }
      return segs
    }
  }

  if (trimmed === '/') {
    return [{ label: '/', path: '/' }]
  }

  if (trimmed.startsWith('\\\\')) {
    const parts = trimmed.replace(/^\\\\+|[\\/]+$/g, '').split(/[\\/]+/).filter(Boolean)
    if (parts.length < 2) return [{ label: trimmed, path: trimmed }]
    const root = `\\\\${parts[0]}\\${parts[1]}`
    const segs: PathBreadcrumbSegment[] = [{ label: root, path: root }]
    let acc = root
    for (let i = 2; i < parts.length; i++) {
      acc = `${acc}\\${parts[i]}`
      segs.push({ label: parts[i], path: acc })
    }
    return segs
  }

  if (/^[a-zA-Z]:/.test(trimmed)) {
    const drive = `${trimmed[0].toUpperCase()}:`
    const root = `${drive}\\`
    const rest = trimmed.slice(2).replace(/^[\\/]+|[\\/]+$/g, '')
    const segs: PathBreadcrumbSegment[] = [{ label: drive, path: root }]
    if (!rest) return segs
    let acc = drive
    for (const part of rest.split(/[\\/]+/).filter(Boolean)) {
      acc = `${acc}\\${part}`
      segs.push({ label: part, path: acc })
    }
    return segs
  }

  const parts = trimmed.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean)
  const segs: PathBreadcrumbSegment[] = [{ label: '/', path: '/' }]
  let acc = ''
  for (const part of parts) {
    acc = `${acc}/${part}`
    segs.push({ label: part, path: acc })
  }
  return segs
}

export function joinSearchPathWithTrailingSep(dirPath: string): string {
  const trimmed = dirPath.trim()
  if (!trimmed) return ''
  if (trimmed === '/') return '/'
  if (/[\\/]$/.test(trimmed)) return trimmed
  const isWin = /^[a-zA-Z]:/.test(trimmed) || trimmed.startsWith('\\\\')
  return `${trimmed}${isWin ? '\\' : '/'}`
}

export function isWindowsDriveRootPath(dirPath: string | null | undefined): boolean {
  if (!dirPath) return false
  return /^[a-zA-Z]:[\\/]?$/.test(dirPath.trim())
}

export function isSameSearchPath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return false
  const norm = (p: string) => {
    const trimmed = p.trim()
    if (/^[a-zA-Z]:[\\/]?$/.test(trimmed)) return `${trimmed[0].toLowerCase()}:/`
    const unified = trimmed.replaceAll('\\', '/').replace(/\/+$/, '') || '/'
    return /^[a-zA-Z]:/.test(unified) ? unified.toLowerCase() : unified
  }
  return norm(a) === norm(b)
}

export function getParentDirLabel(entryPath: string): string {
  const cleaned = entryPath.replace(/[\\/]+$/, '')
  if (/^[a-zA-Z]:$/.test(cleaned)) return `${cleaned}\\`
  const sepIdx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'))
  if (sepIdx <= 0) return cleaned.startsWith('/') ? '/' : ''
  const parent = cleaned.slice(0, sepIdx)
  if (/^[a-zA-Z]:$/.test(parent)) return `${parent}\\`
  return parent
}

function splitDirSegments(dir: string | null | undefined): string[] {
  const trimmed = (dir ?? '').trim()
  if (!trimmed) return []
  const cleaned = trimmed.replace(/[\\/]+$/, '')
  if (!cleaned) return ['/']
  return cleaned.split(/[\\/]+/).filter(Boolean)
}

/**
 * Computes the shortest distinguishable trailing directory path for a pair of
 * compared sources (e.g. `.../Archive-Old` vs `.../Project-New` -> `Archive-Old` / `Project-New`,
 * or `.../2025/Q1/export` vs `.../2026/Q1/export` -> `2025/Q1/export` / `2026/Q1/export`).
 */
export function computeDistinguishingDirLabels(
  leftDir: string | null | undefined,
  rightDir: string | null | undefined
): [string, string] {
  const leftSegs = splitDirSegments(leftDir)
  const rightSegs = splitDirSegments(rightDir)
  if (leftSegs.length === 0 && rightSegs.length === 0) return ['', '']
  if (leftSegs.length === 0) return ['', rightSegs[rightSegs.length - 1]]
  if (rightSegs.length === 0) return [leftSegs[leftSegs.length - 1], '']

  const maxDepth = Math.max(leftSegs.length, rightSegs.length)
  for (let depth = 1; depth <= maxDepth; depth++) {
    const leftSuffix = leftSegs.slice(-depth).join('/')
    const rightSuffix = rightSegs.slice(-depth).join('/')
    if (leftSuffix !== rightSuffix) {
      return [leftSuffix, rightSuffix]
    }
  }
  return [leftSegs[leftSegs.length - 1], rightSegs[rightSegs.length - 1]]
}

export function computeRelativeSearchPath(entryPath: string, scopeDir: string | null): string | null {
  if (!scopeDir) return null
  const normScope = scopeDir.replace(/[\\/]+$/, '')
  const normEntry = entryPath.replace(/[\\/]+$/, '')
  if (!normScope || normEntry === normScope) return null
  const useLower = /^[a-zA-Z]:/.test(normScope)
  const cmpScope = useLower ? normScope.toLowerCase() : normScope
  const cmpEntry = useLower ? normEntry.toLowerCase() : normEntry
  if (!cmpEntry.startsWith(cmpScope)) return null
  const nextChar = normEntry[normScope.length]
  if (nextChar !== '/' && nextChar !== '\\') return null
  return normEntry.slice(normScope.length + 1)
}

export function getRevealLabel(isMac: boolean): string {
  return isMac ? '在 Finder 中定位' : '在资源管理器中定位'
}

export function describeSearchEntryActions(
  entry: Pick<PathSearchMatch, 'path' | 'kind'> | undefined,
  isMac: boolean
): {
  isPackage: boolean
  canOpenFile: boolean
  isNormalFolder: boolean
  primaryLabel: string
  enterHint: string
  revealLabel: string
} {
  const revealLabel = getRevealLabel(isMac)
  if (!entry) {
    return {
      isPackage: false,
      canOpenFile: false,
      isNormalFolder: false,
      primaryLabel: '定位',
      enterHint: '定位',
      revealLabel
    }
  }
  const isPackage = isMacPackagePath(entry.path, isMac)
  const isNormalFolder = entry.kind === 'folder' && !isPackage
  const canOpenFile = canDirectOpenSearchEntry(entry, isMac)
  if (isNormalFolder) {
    return {
      isPackage: false,
      canOpenFile: false,
      isNormalFolder: true,
      primaryLabel: '打开目录',
      enterHint: '打开目录',
      revealLabel
    }
  }
  if (canOpenFile) {
    return {
      isPackage: false,
      canOpenFile: true,
      isNormalFolder: false,
      primaryLabel: '打开文件',
      enterHint: '定位',
      revealLabel
    }
  }
  return {
    isPackage,
    canOpenFile: false,
    isNormalFolder: false,
    primaryLabel: revealLabel,
    enterHint: '定位',
    revealLabel
  }
}

export interface DirectoryHistoryState {
  entries: Array<string | null>
  index: number
}

export const MAX_DIRECTORY_HISTORY = 30

export function createDirectoryHistory(initialDir: string | null): DirectoryHistoryState {
  return { entries: [initialDir], index: 0 }
}

export function pushDirectoryHistory(
  state: DirectoryHistoryState,
  nextDir: string | null,
  maxSize = MAX_DIRECTORY_HISTORY
): DirectoryHistoryState {
  const current = state.entries[state.index]
  if (isSameSearchPath(current, nextDir)) return state
  const kept = state.entries.slice(0, state.index + 1)
  kept.push(nextDir)
  const bounded = kept.length > maxSize ? kept.slice(kept.length - maxSize) : kept
  return { entries: bounded, index: bounded.length - 1 }
}

export function stepDirectoryHistory(
  state: DirectoryHistoryState,
  delta: -1 | 1
): { state: DirectoryHistoryState; target: string | null } | null {
  const nextIndex = state.index + delta
  if (nextIndex < 0 || nextIndex >= state.entries.length) return null
  return {
    state: { entries: state.entries, index: nextIndex },
    target: state.entries[nextIndex]
  }
}

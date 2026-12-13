import type { PathSearchMatch } from './workbenchTypes'

const MAC_PACKAGE_RE =
  /\.(app|bundle|framework|pkg|plugin|prefpane|workflow|photoslibrary|musiclibrary|tvlibrary|kext|xpc|appex)\/?$/i

const EXECUTABLE_OR_INSTALLER_RE =
  /\.(exe|bat|cmd|com|msi|scr|vbs|ps1|sh|command|dmg|pkg|run|appimage|bin)$/i

const COMPARABLE_DOC_RE = /\.(md|markdown|txt|docx)$/i
const COMPARABLE_DATA_RE = /\.(csv|tsv|xlsx|xls|json)$/i
const OCR_IMAGE_RE = /\.(png|jpe?g)$/i
const PREVIEW_TEXT_RE = /\.(md|markdown|txt)$/i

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

export function getSearchPreviewKind(
  entry: Pick<PathSearchMatch, 'path' | 'kind'> | undefined
): 'image' | 'text' | null {
  if (!entry || entry.kind !== 'file') return null
  const p = entry.path.trim()
  if (OCR_IMAGE_RE.test(p)) return 'image'
  if (PREVIEW_TEXT_RE.test(p)) return 'text'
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

export function getParentDirLabel(entryPath: string): string {
  const cleaned = entryPath.replace(/[\\/]+$/, '')
  const sepIdx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'))
  if (sepIdx <= 0) return cleaned.startsWith('/') ? '/' : ''
  return cleaned.slice(0, sepIdx)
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

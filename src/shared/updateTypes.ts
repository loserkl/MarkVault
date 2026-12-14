export interface HotUpdateBundleInfo {
  fileName: string
  url: string
  sha256: string
  sizeBytes: number
  /** Base64 Ed25519 signature over buildUpdateSignaturePayload(...) */
  signature: string
}

export interface FullInstallerLinks {
  releasePageUrl: string
  macArm64?: string
  macX64?: string
  winX64?: string
  winArm64?: string
}

export interface AppUpdateManifest {
  schemaVersion: 1
  version: string
  runtimeAbi: string
  publishedAt: string
  notes: string
  bundle?: HotUpdateBundleInfo
  fullDownloads?: FullInstallerLinks
}

export type AppUpdatePhase =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available-hot'
  | 'available-full'
  | 'downloading'
  | 'verifying'
  | 'installing'
  | 'ready-to-restart'
  | 'error'

export type FullUpdateReason = 'abi-mismatch' | 'previous-boot-failed' | 'no-hot-bundle'

export interface AppUpdateStatus {
  phase: AppUpdatePhase
  currentVersion: string
  builtinVersion: string
  runningHotBundle: boolean
  runtimeAbi: string
  feedUrl: string
  autoCheckEnabled: boolean
  latestVersion?: string
  releaseNotes?: string
  publishedAt?: string
  bundleSizeBytes?: number
  downloadedBytes?: number
  totalBytes?: number
  downloadPercent?: number
  fullDownloadUrl?: string
  releasePageUrl?: string
  fullUpdateReason?: FullUpdateReason
  canRetryHotUpdate?: boolean
  lastCheckedAt?: number
  error?: string
  failedVersions?: string[]
}

export interface UpdatePreferences {
  autoCheckEnabled: boolean
  customFeedUrl: string
}

export function normalizeSemver(raw: string): string {
  return raw.trim().replace(/^v/i, '')
}

/**
 * Compares two semantic version strings (e.g. "0.2.10" > "0.2.2", "0.3.0" > "0.3.0-beta.1").
 * Returns >0 if a > b, <0 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const parse = (v: string) => {
    const clean = normalizeSemver(v)
    const [core, pre = ''] = clean.split('-', 2)
    const nums = core.split('.').map((part) => {
      const n = parseInt(part, 10)
      return Number.isFinite(n) ? n : 0
    })
    while (nums.length < 3) nums.push(0)
    return { nums, pre }
  }
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    const diff = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0)
    if (diff !== 0) return diff
  }
  if (pa.pre === pb.pre) return 0
  if (!pa.pre) return 1
  if (!pb.pre) return -1
  return pa.pre.localeCompare(pb.pre)
}

/**
 * Canonical string signed by the offline Ed25519 release key and verified by clients.
 * Intentionally binds version, runtimeAbi, fileName, sha256, and sizeBytes without tying
 * to a single mirror URL so the exact signed zip can be mirrored freely across Gitee/OSS/R2.
 */
export function buildUpdateSignaturePayload(input: {
  version: string
  runtimeAbi: string
  fileName: string
  sha256: string
  sizeBytes: number
}): string {
  return [
    'markvault-hot-update-v1',
    normalizeSemver(input.version),
    input.runtimeAbi.trim(),
    input.fileName.trim(),
    input.sha256.trim().toLowerCase(),
    String(input.sizeBytes)
  ].join('\n')
}

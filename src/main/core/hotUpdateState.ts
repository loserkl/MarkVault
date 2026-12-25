import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  buildUpdateSignaturePayload,
  compareSemver,
  normalizeSemver
} from '../../shared/updateTypes'
import { UPDATE_PUBLIC_KEY_PEM } from '../../shared/updateConfig'
import { extractZipBufferSafely } from './zipArchive'
import { renameSyncWithRetry, replaceDirectorySyncWithRollback } from './fsRetry'

export interface HotUpdateStateFile {
  schemaVersion: 1
  activeVersion: string | null
  pendingVersion: string | null
  pendingAttempts: number
  lastGoodVersion: string | null
  failedVersions: string[]
  lastUpdatedAt: number
}

export interface HotBundleMeta {
  version: string
  runtimeAbi: string
  sha256: string
  sizeBytes: number
  installedAt: number
}

export type ResolvedBootTarget =
  | {
      mode: 'builtin'
      version: string
      rolledBackFrom?: string
    }
  | {
      mode: 'hot-bundle'
      version: string
      bundleDir: string
      mainEntryPath: string
      rolledBackFrom?: string
    }

export const REQUIRED_BUNDLE_FILES = [
  'main/index.js',
  'main/syncWorker.js',
  'preload/index.js',
  'renderer/index.html'
] as const

const STATE_FILE_NAME = 'state.json'
const BUNDLES_DIR_NAME = 'bundles'
const BUNDLE_META_NAME = 'bundle-meta.json'
const BOOT_ERROR_LOG_NAME = 'last-boot-error.log'
const DEFAULT_MAX_PENDING_ATTEMPTS = 3

export function recordHotBootDiagnostic(updatesDir: string, message: string): void {
  try {
    fs.mkdirSync(updatesDir, { recursive: true })
    const logPath = path.join(updatesDir, BOOT_ERROR_LOG_NAME)
    const entry = `[${new Date().toISOString()}] ${String(message).slice(0, 4000)}\n`
    fs.writeFileSync(logPath, entry, 'utf8')
  } catch {
    // best-effort diagnostics; never interrupt startup
  }
}

function defaultState(): HotUpdateStateFile {
  return {
    schemaVersion: 1,
    activeVersion: null,
    pendingVersion: null,
    pendingAttempts: 0,
    lastGoodVersion: null,
    failedVersions: [],
    lastUpdatedAt: 0
  }
}

export function getStateFilePath(updatesDir: string): string {
  return path.join(updatesDir, STATE_FILE_NAME)
}

export function getBundleDir(updatesDir: string, version: string): string {
  const safeVer = normalizeSemver(version).replace(/[^a-zA-Z0-9._-]/g, '_')
  return path.join(updatesDir, BUNDLES_DIR_NAME, safeVer)
}

export function readHotUpdateState(updatesDir: string): HotUpdateStateFile {
  const filePath = getStateFilePath(updatesDir)
  if (!fs.existsSync(filePath)) return defaultState()
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<HotUpdateStateFile>
    return {
      schemaVersion: 1,
      activeVersion: typeof raw.activeVersion === 'string' && raw.activeVersion ? raw.activeVersion : null,
      pendingVersion: typeof raw.pendingVersion === 'string' && raw.pendingVersion ? raw.pendingVersion : null,
      pendingAttempts:
        typeof raw.pendingAttempts === 'number' && Number.isFinite(raw.pendingAttempts)
          ? Math.max(0, Math.floor(raw.pendingAttempts))
          : 0,
      lastGoodVersion:
        typeof raw.lastGoodVersion === 'string' && raw.lastGoodVersion ? raw.lastGoodVersion : null,
      failedVersions: Array.isArray(raw.failedVersions)
        ? raw.failedVersions.filter((v): v is string => typeof v === 'string' && v.length > 0)
        : [],
      lastUpdatedAt: typeof raw.lastUpdatedAt === 'number' ? raw.lastUpdatedAt : 0
    }
  } catch {
    return defaultState()
  }
}

export function writeHotUpdateState(updatesDir: string, state: HotUpdateStateFile): void {
  fs.mkdirSync(updatesDir, { recursive: true })
  const target = getStateFilePath(updatesDir)
  const tmp = `${target}.${crypto.randomUUID()}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
    renameSyncWithRetry(tmp, target)
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
    } catch {
      // ignore
    }
  }
}

export function verifyBundleSignature(params: {
  version: string
  runtimeAbi: string
  fileName: string
  sha256: string
  sizeBytes: number
  signatureBase64: string
  publicKeyPem?: string
}): boolean {
  try {
    const payload = Buffer.from(
      buildUpdateSignaturePayload({
        version: params.version,
        runtimeAbi: params.runtimeAbi,
        fileName: params.fileName,
        sha256: params.sha256,
        sizeBytes: params.sizeBytes
      }),
      'utf8'
    )
    const sig = Buffer.from(params.signatureBase64.trim(), 'base64')
    if (sig.length === 0) return false
    const key = crypto.createPublicKey(params.publicKeyPem ?? UPDATE_PUBLIC_KEY_PEM)
    return crypto.verify(null, payload, key, sig)
  } catch {
    return false
  }
}

export function validateInstalledHotBundle(
  updatesDir: string,
  version: string,
  expectedRuntimeAbi: string
): { valid: true; bundleDir: string; mainEntryPath: string; meta: HotBundleMeta } | { valid: false; reason: string } {
  const bundleDir = getBundleDir(updatesDir, version)
  const metaPath = path.join(bundleDir, BUNDLE_META_NAME)
  if (!fs.existsSync(metaPath)) {
    return { valid: false, reason: 'missing bundle-meta.json' }
  }
  let meta: HotBundleMeta
  try {
    meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as HotBundleMeta
  } catch {
    return { valid: false, reason: 'corrupt bundle-meta.json' }
  }
  if (!meta.version || compareSemver(meta.version, version) !== 0) {
    return { valid: false, reason: 'version mismatch in bundle-meta.json' }
  }
  if (meta.runtimeAbi !== expectedRuntimeAbi) {
    return { valid: false, reason: `runtimeAbi mismatch (${meta.runtimeAbi} !== ${expectedRuntimeAbi})` }
  }
  for (const rel of REQUIRED_BUNDLE_FILES) {
    const full = path.join(bundleDir, rel)
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      return { valid: false, reason: `missing required file: ${rel}` }
    }
  }
  return {
    valid: true,
    bundleDir,
    mainEntryPath: path.join(bundleDir, 'main', 'index.js'),
    meta
  }
}

/**
 * Decides which bundle to boot on Electron startup and enforces the crash-loop rollback watchdog.
 * - If built-in installer version >= active hot bundle version -> cleanly returns built-in.
 * - If pendingVersion crashed `maxPendingAttempts` times without marking healthy -> automatically
 *   marks it failed and rolls back to `lastGoodVersion` (or built-in).
 */
export function resolveBootTarget(params: {
  updatesDir: string
  builtinVersion: string
  runtimeAbi: string
  maxPendingAttempts?: number
}): ResolvedBootTarget {
  const { updatesDir, builtinVersion, runtimeAbi } = params
  const maxAttempts = params.maxPendingAttempts ?? DEFAULT_MAX_PENDING_ATTEMPTS
  const state = readHotUpdateState(updatesDir)

  if (!state.activeVersion) {
    return { mode: 'builtin', version: normalizeSemver(builtinVersion) }
  }

  // User upgraded via a full installer whose built-in version >= active hot bundle
  if (compareSemver(state.activeVersion, builtinVersion) <= 0) {
    writeHotUpdateState(updatesDir, {
      ...state,
      activeVersion: null,
      pendingVersion: null,
      pendingAttempts: 0,
      lastUpdatedAt: Date.now()
    })
    return { mode: 'builtin', version: normalizeSemver(builtinVersion) }
  }

  const pickFallbackTarget = (rolledBackFrom: string): ResolvedBootTarget => {
    const fallbackVer =
      state.lastGoodVersion &&
      state.lastGoodVersion !== rolledBackFrom &&
      compareSemver(state.lastGoodVersion, builtinVersion) > 0 &&
      !state.failedVersions.includes(state.lastGoodVersion)
        ? state.lastGoodVersion
        : null

    if (fallbackVer) {
      const check = validateInstalledHotBundle(updatesDir, fallbackVer, runtimeAbi)
      if (check.valid) {
        writeHotUpdateState(updatesDir, {
          ...state,
          activeVersion: fallbackVer,
          pendingVersion: null,
          pendingAttempts: 0,
          failedVersions: Array.from(new Set([...state.failedVersions, rolledBackFrom])),
          lastUpdatedAt: Date.now()
        })
        return {
          mode: 'hot-bundle',
          version: fallbackVer,
          bundleDir: check.bundleDir,
          mainEntryPath: check.mainEntryPath,
          rolledBackFrom
        }
      }
    }

    writeHotUpdateState(updatesDir, {
      ...state,
      activeVersion: null,
      pendingVersion: null,
      pendingAttempts: 0,
      failedVersions: Array.from(new Set([...state.failedVersions, rolledBackFrom])),
      lastUpdatedAt: Date.now()
    })
    return { mode: 'builtin', version: normalizeSemver(builtinVersion), rolledBackFrom }
  }

  // Already blacklisted version
  if (state.failedVersions.includes(state.activeVersion)) {
    return pickFallbackTarget(state.activeVersion)
  }

  // Watchdog: repeated startup crashes before markHotBundleHealthy() triggers auto-rollback!
  if (state.pendingVersion === state.activeVersion) {
    if (state.pendingAttempts >= maxAttempts) {
      recordHotBootDiagnostic(
        updatesDir,
        `Auto-rollback from ${state.activeVersion}: pendingAttempts=${state.pendingAttempts} >= maxAttempts=${maxAttempts}`
      )
      return pickFallbackTarget(state.activeVersion)
    }
  }

  const validation = validateInstalledHotBundle(updatesDir, state.activeVersion, runtimeAbi)
  if (!validation.valid) {
    recordHotBootDiagnostic(
      updatesDir,
      `Auto-rollback from ${state.activeVersion}: validation failed (${validation.reason})`
    )
    return pickFallbackTarget(state.activeVersion)
  }

  if (state.pendingVersion === state.activeVersion) {
    writeHotUpdateState(updatesDir, {
      ...state,
      pendingAttempts: state.pendingAttempts + 1,
      lastUpdatedAt: Date.now()
    })
  }

  return {
    mode: 'hot-bundle',
    version: state.activeVersion,
    bundleDir: validation.bundleDir,
    mainEntryPath: validation.mainEntryPath
  }
}

export function recordHotBootFailure(
  updatesDir: string,
  failedVersion: string,
  builtinVersion: string,
  runtimeAbi: string,
  reason?: string
): void {
  if (reason) {
    recordHotBootDiagnostic(updatesDir, `Boot failure for ${failedVersion}: ${reason}`)
  }
  const state = readHotUpdateState(updatesDir)
  const nextFailed = Array.from(new Set([...state.failedVersions, failedVersion]))
  const canRevertToLastGood =
    state.lastGoodVersion &&
    state.lastGoodVersion !== failedVersion &&
    compareSemver(state.lastGoodVersion, builtinVersion) > 0 &&
    !nextFailed.includes(state.lastGoodVersion) &&
    validateInstalledHotBundle(updatesDir, state.lastGoodVersion, runtimeAbi).valid

  writeHotUpdateState(updatesDir, {
    ...state,
    activeVersion: canRevertToLastGood ? state.lastGoodVersion : null,
    pendingVersion: null,
    pendingAttempts: 0,
    failedVersions: nextFailed,
    lastUpdatedAt: Date.now()
  })
}

export function markHotBundleHealthy(updatesDir: string, runningVersion: string): void {
  const state = readHotUpdateState(updatesDir)
  const normRunning = normalizeSemver(runningVersion)
  const prevGood = state.lastGoodVersion

  if (state.activeVersion && compareSemver(state.activeVersion, normRunning) === 0) {
    writeHotUpdateState(updatesDir, {
      ...state,
      pendingVersion: null,
      pendingAttempts: 0,
      lastGoodVersion: normRunning,
      lastUpdatedAt: Date.now()
    })
  }
  try {
    const logPath = path.join(updatesDir, BOOT_ERROR_LOG_NAME)
    if (fs.existsSync(logPath)) fs.unlinkSync(logPath)
  } catch {
    // ignore cleanup errors
  }

  // Prune old superseded bundles, keeping current + previous good bundle for instant rollback
  const bundlesRoot = path.join(updatesDir, BUNDLES_DIR_NAME)
  if (!fs.existsSync(bundlesRoot)) return
  const keepNames = new Set(
    [normRunning, prevGood].filter((v): v is string => Boolean(v)).map((v) => path.basename(getBundleDir(updatesDir, v)))
  )
  try {
    for (const entry of fs.readdirSync(bundlesRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      if (!keepNames.has(entry.name)) {
        fs.rmSync(path.join(bundlesRoot, entry.name), { recursive: true, force: true })
      }
    }
  } catch {
    // best effort cleanup
  }
}

export function rollbackToBuiltin(updatesDir: string): void {
  const state = readHotUpdateState(updatesDir)
  writeHotUpdateState(updatesDir, {
    ...state,
    activeVersion: null,
    pendingVersion: null,
    pendingAttempts: 0,
    lastUpdatedAt: Date.now()
  })
}

/**
 * Verifies Ed25519 signature + SHA-256 + byte size of a downloaded hot-update ZIP,
 * extracts safely into a staged directory, validates all required Electron entry files,
 * atomically activates the bundle, and arms the startup rollback watchdog.
 */
export function installVerifiedHotBundle(params: {
  updatesDir: string
  zipBuffer: Buffer
  version: string
  runtimeAbi: string
  expectedRuntimeAbi: string
  fileName: string
  expectedSha256: string
  expectedSizeBytes: number
  signatureBase64: string
  currentVersion: string
  publicKeyPem?: string
}): { bundleDir: string; version: string } {
  const normVersion = normalizeSemver(params.version)
  if (params.runtimeAbi !== params.expectedRuntimeAbi) {
    throw new Error(
      `更新包运行环境不兼容 (${params.runtimeAbi} !== ${params.expectedRuntimeAbi})，请下载完整安装包`
    )
  }
  if (params.zipBuffer.length !== params.expectedSizeBytes) {
    throw new Error(
      `更新包大小不匹配（预期 ${params.expectedSizeBytes} 字节，实际 ${params.zipBuffer.length} 字节）`
    )
  }
  const actualSha = crypto.createHash('sha256').update(params.zipBuffer).digest('hex')
  if (actualSha !== params.expectedSha256.trim().toLowerCase()) {
    throw new Error('更新包 SHA-256 校验失败，文件可能已损坏或被篡改')
  }
  const sigOk = verifyBundleSignature({
    version: normVersion,
    runtimeAbi: params.runtimeAbi,
    fileName: params.fileName,
    sha256: actualSha,
    sizeBytes: params.zipBuffer.length,
    signatureBase64: params.signatureBase64,
    publicKeyPem: params.publicKeyPem
  })
  if (!sigOk) {
    throw new Error('更新包 Ed25519 数字签名校验失败，已拒绝安装')
  }

  const tmpRoot = path.join(params.updatesDir, 'tmp')
  const stageDir = path.join(tmpRoot, `stage-${normVersion}-${crypto.randomUUID()}`)
  const finalDir = getBundleDir(params.updatesDir, normVersion)

  try {
    extractZipBufferSafely(params.zipBuffer, stageDir)

    for (const rel of REQUIRED_BUNDLE_FILES) {
      const full = path.join(stageDir, rel)
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
        throw new Error(`更新包缺少必需运行文件: ${rel}`)
      }
    }

    const meta: HotBundleMeta = {
      version: normVersion,
      runtimeAbi: params.runtimeAbi,
      sha256: actualSha,
      sizeBytes: params.zipBuffer.length,
      installedAt: Date.now()
    }
    fs.writeFileSync(path.join(stageDir, BUNDLE_META_NAME), JSON.stringify(meta, null, 2), 'utf8')

    fs.mkdirSync(path.dirname(finalDir), { recursive: true })
    replaceDirectorySyncWithRollback(stageDir, finalDir)

    const prevState = readHotUpdateState(params.updatesDir)
    const nextLastGood =
      prevState.activeVersion && prevState.activeVersion !== normVersion
        ? prevState.activeVersion
        : normalizeSemver(params.currentVersion)

    writeHotUpdateState(params.updatesDir, {
      schemaVersion: 1,
      activeVersion: normVersion,
      pendingVersion: normVersion,
      pendingAttempts: 0,
      lastGoodVersion: nextLastGood,
      failedVersions: prevState.failedVersions.filter((v) => v !== normVersion),
      lastUpdatedAt: Date.now()
    })

    return { bundleDir: finalDir, version: normVersion }
  } finally {
    try {
      if (fs.existsSync(stageDir)) fs.rmSync(stageDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
}

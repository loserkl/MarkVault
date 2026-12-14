'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const Database = require('better-sqlite3')

/**
 * Compute SHA-256 hex digest of a UTF-8 string.
 */
function sha256Text(text) {
  return crypto.createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex')
}

/**
 * Compute SHA-256 hex digest of a Buffer / Uint8Array.
 */
function sha256Bytes(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

/**
 * Shorten a hex digest for compact, privacy-safe reporting.
 */
function shortHash(hex) {
  if (!hex || typeof hex !== 'string') return String(hex)
  return hex.length > 16 ? `${hex.slice(0, 12)}…` : hex
}

/**
 * Resolve a path safely using realpathSync on the deepest existing ancestor so macOS
 * /var -> /private/var symlinks compare consistently.
 */
function resolveCanonicalPath(targetPath) {
  const abs = path.resolve(targetPath)
  const trailing = []
  let cursor = abs
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor)
    if (parent === cursor) break
    trailing.unshift(path.basename(cursor))
    cursor = parent
  }
  const realBase = fs.existsSync(cursor) ? fs.realpathSync(cursor) : cursor
  return trailing.length > 0 ? path.join(realBase, ...trailing) : realBase
}

/**
 * Assert that `targetPath` is strictly inside (or equal to, when allowRootSelf) `rootDir`.
 * Immediately throws if any write/read target escapes the isolated test root.
 */
function assertInsideRoot(rootDir, targetPath, label = 'path', { allowRootSelf = false } = {}) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new Error(`[ISOLATION VIOLATION] ${label} is empty or not a string`)
  }
  const canonicalRoot = resolveCanonicalPath(rootDir)
  const canonicalTarget = resolveCanonicalPath(targetPath)
  const rel = path.relative(canonicalRoot, canonicalTarget)
  const inside = allowRootSelf
    ? rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
    : rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
  if (!inside) {
    throw new Error(
      `[ISOLATION VIOLATION] ${label} escapes isolated temp root.\n  root:   ${canonicalRoot}\n  target: ${canonicalTarget}`
    )
  }
  return canonicalTarget
}

/**
 * Assert that a Git remote URL is either empty or a local filesystem path strictly inside `rootDir`.
 */
function assertGitRemoteUrlIsolated(rootDir, remoteUrl, label = 'git.remoteUrl') {
  const trimmed = String(remoteUrl || '').trim()
  if (!trimmed) return ''
  if (/^(?:https?|ssh|git):\/\//i.test(trimmed) || /^[^/\\\s@:]+@[^/\\\s:]+:.+/.test(trimmed)) {
    throw new Error(`[ISOLATION VIOLATION] ${label} points to an external network URL: ${trimmed}`)
  }
  return assertInsideRoot(rootDir, trimmed, label)
}

/**
 * Validate markvault-config.json so currentVaultPath, recentVaults, and vaultGitConfigs
 * all stay strictly inside `rootDir` and never reference forbidden/source paths.
 */
function assertConfigPathsIsolated(rootDir, userDataDir, forbiddenSubstrings = []) {
  assertInsideRoot(rootDir, userDataDir, 'userDataDir')
  const configPath = path.join(userDataDir, 'markvault-config.json')
  if (!fs.existsSync(configPath)) return null
  const raw = fs.readFileSync(configPath, 'utf8')
  const canonicalForbidden = forbiddenSubstrings
    .filter(Boolean)
    .flatMap((s) => Array.from(new Set([path.resolve(s), resolveCanonicalPath(s)])))
  for (const forbidden of canonicalForbidden) {
    if (raw.includes(forbidden)) {
      throw new Error(
        `[ISOLATION VIOLATION] markvault-config.json still references forbidden path: ${forbidden}`
      )
    }
  }
  const cfg = JSON.parse(raw)
  if (cfg.currentVaultPath) {
    assertInsideRoot(rootDir, cfg.currentVaultPath, 'config.currentVaultPath')
  }
  if (Array.isArray(cfg.recentVaults)) {
    for (let i = 0; i < cfg.recentVaults.length; i++) {
      assertInsideRoot(rootDir, cfg.recentVaults[i], `config.recentVaults[${i}]`)
    }
  }
  if (cfg.vaultGitConfigs && typeof cfg.vaultGitConfigs === 'object') {
    for (const [vaultKey, gitCfg] of Object.entries(cfg.vaultGitConfigs)) {
      assertInsideRoot(rootDir, vaultKey, `config.vaultGitConfigs key`)
      if (gitCfg && typeof gitCfg === 'object' && gitCfg.remoteUrl) {
        assertGitRemoteUrlIsolated(rootDir, gitCfg.remoteUrl, `config.vaultGitConfigs[${vaultKey}].remoteUrl`)
      }
    }
  }
  return cfg
}

/**
 * Validate vault/.git/config so origin remote URL points strictly inside `rootDir`.
 */
function assertGitRepoConfigIsolated(rootDir, vaultDir, forbiddenSubstrings = []) {
  assertInsideRoot(rootDir, vaultDir, 'vaultDir')
  const gitConfigPath = path.join(vaultDir, '.git', 'config')
  if (!fs.existsSync(gitConfigPath)) return
  const raw = fs.readFileSync(gitConfigPath, 'utf8')
  const canonicalForbidden = forbiddenSubstrings
    .filter(Boolean)
    .flatMap((s) => Array.from(new Set([path.resolve(s), resolveCanonicalPath(s)])))
  for (const forbidden of canonicalForbidden) {
    if (raw.includes(forbidden)) {
      throw new Error(
        `[ISOLATION VIOLATION] vault/.git/config still references forbidden path: ${forbidden}`
      )
    }
  }
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*url\s*=\s*(.+?)\s*$/.exec(line)
    if (m) {
      assertGitRemoteUrlIsolated(rootDir, m[1], 'vault/.git/config remote url')
    }
  }
}

/**
 * Toggle read-only permissions recursively on a directory tree to freeze/unfreeze master samples.
 */
function setTreeReadOnly(targetDir, readOnly) {
  if (!fs.existsSync(targetDir)) return
  const entries = fs.readdirSync(targetDir, { withFileTypes: true })
  if (!readOnly) {
    fs.chmodSync(targetDir, 0o755)
  }
  for (const entry of entries) {
    const full = path.join(targetDir, entry.name)
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) {
      setTreeReadOnly(full, readOnly)
    } else {
      fs.chmodSync(full, readOnly ? 0o444 : 0o644)
    }
  }
  if (readOnly) {
    fs.chmodSync(targetDir, 0o555)
  }
}

/**
 * Copy a directory recursively, preserving hidden directories (`.local`, `.git`, etc.)
 * and restoring writable permissions on the destination copy.
 */
function copyTreeWritable(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true, mode: 0o755 })
  const entries = fs.readdirSync(srcDir, { withFileTypes: true })
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name)
    const dstPath = path.join(dstDir, entry.name)
    if (entry.isSymbolicLink()) {
      const linkTarget = fs.readlinkSync(srcPath)
      fs.symlinkSync(linkTarget, dstPath)
    } else if (entry.isDirectory()) {
      copyTreeWritable(srcPath, dstPath)
    } else {
      const stat = fs.statSync(srcPath)
      fs.copyFileSync(srcPath, dstPath)
      fs.chmodSync(dstPath, 0o644)
      fs.utimesSync(dstPath, stat.atime, stat.mtime)
    }
  }
}

/**
 * Clone a frozen fixture bundle (`vault`, `userData`, `sessionData`, optional `remoteGit`)
 * into `targetBundleDir` inside `rootDir` and rewrite all vault/git paths so the clone is
 * 100% isolated from the source sample and every sibling clone.
 */
function cloneFixtureBundle({ sourceBundle, targetBundleDir, rootDir }) {
  assertInsideRoot(rootDir, targetBundleDir, 'targetBundleDir')
  fs.mkdirSync(targetBundleDir, { recursive: true })

  const targetVaultDir = path.join(targetBundleDir, 'vault')
  const targetUserDataDir = path.join(targetBundleDir, 'userData')
  const targetSessionDataDir = path.join(targetBundleDir, 'sessionData')
  const targetRemoteGitDir = sourceBundle.remoteGitDir ? path.join(targetBundleDir, 'remote.git') : null

  copyTreeWritable(sourceBundle.vaultDir, targetVaultDir)
  copyTreeWritable(sourceBundle.userDataDir, targetUserDataDir)
  if (sourceBundle.sessionDataDir && fs.existsSync(sourceBundle.sessionDataDir)) {
    copyTreeWritable(sourceBundle.sessionDataDir, targetSessionDataDir)
  } else {
    fs.mkdirSync(targetSessionDataDir, { recursive: true })
  }
  if (sourceBundle.remoteGitDir && fs.existsSync(sourceBundle.remoteGitDir)) {
    copyTreeWritable(sourceBundle.remoteGitDir, targetRemoteGitDir)
  }

  const oldVaultCandidates = Array.from(
    new Set([path.resolve(sourceBundle.vaultDir), resolveCanonicalPath(sourceBundle.vaultDir)])
  )
  const oldRemoteCandidates = sourceBundle.remoteGitDir
    ? Array.from(
        new Set([
          path.resolve(sourceBundle.remoteGitDir),
          resolveCanonicalPath(sourceBundle.remoteGitDir)
        ])
      )
    : []

  const newVaultCanonical = resolveCanonicalPath(targetVaultDir)
  const newRemoteCanonical = targetRemoteGitDir ? resolveCanonicalPath(targetRemoteGitDir) : null

  const rewriteVaultPath = (val) => {
    if (typeof val !== 'string') return val
    for (const oldPath of oldVaultCandidates) {
      if (val === oldPath) return newVaultCanonical
      if (val.startsWith(oldPath + path.sep)) {
        return newVaultCanonical + val.slice(oldPath.length)
      }
    }
    return val
  }

  const rewriteRemotePath = (val) => {
    if (typeof val !== 'string' || !newRemoteCanonical) return val
    for (const oldPath of oldRemoteCandidates) {
      if (val === oldPath) return newRemoteCanonical
    }
    return val
  }

  // Rewrite userData/markvault-config.json
  const configPath = path.join(targetUserDataDir, 'markvault-config.json')
  if (fs.existsSync(configPath)) {
    const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    if (cfg.currentVaultPath) cfg.currentVaultPath = rewriteVaultPath(cfg.currentVaultPath)
    if (Array.isArray(cfg.recentVaults)) {
      cfg.recentVaults = cfg.recentVaults.map(rewriteVaultPath)
    }
    if (cfg.vaultGitConfigs && typeof cfg.vaultGitConfigs === 'object') {
      const nextGitConfigs = {}
      for (const [k, v] of Object.entries(cfg.vaultGitConfigs)) {
        const nextKey = rewriteVaultPath(k)
        const nextVal = v && typeof v === 'object' ? { ...v } : v
        if (nextVal && typeof nextVal.remoteUrl === 'string') {
          nextVal.remoteUrl = rewriteRemotePath(nextVal.remoteUrl)
        }
        nextGitConfigs[nextKey] = nextVal
      }
      cfg.vaultGitConfigs = nextGitConfigs
    }
    fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2), 'utf8')
  }

  // Rewrite vault/.git/config remote origin url
  const gitConfigPath = path.join(targetVaultDir, '.git', 'config')
  if (fs.existsSync(gitConfigPath) && newRemoteCanonical) {
    let gitCfg = fs.readFileSync(gitConfigPath, 'utf8')
    for (const oldRemote of oldRemoteCandidates) {
      gitCfg = gitCfg.split(oldRemote).join(newRemoteCanonical)
    }
    fs.writeFileSync(gitConfigPath, gitCfg, 'utf8')
  }

  const forbidden = [...oldVaultCandidates, ...oldRemoteCandidates]
  assertConfigPathsIsolated(rootDir, targetUserDataDir, forbidden)
  assertGitRepoConfigIsolated(rootDir, targetVaultDir, forbidden)

  return {
    rootDir: resolveCanonicalPath(rootDir),
    bundleDir: resolveCanonicalPath(targetBundleDir),
    vaultDir: newVaultCanonical,
    userDataDir: resolveCanonicalPath(targetUserDataDir),
    sessionDataDir: resolveCanonicalPath(targetSessionDataDir),
    remoteGitDir: newRemoteCanonical
  }
}

/**
 * Generate a deterministic, genuine valid PNG Buffer (uncompressed-filter 0 RGBA) of given color & seed
 * using Node's built-in zlib so attachments and clipboard images are authentic decodable PNGs.
 */
function generateSyntheticPng(width, height, rgbaSeed = [66, 133, 244, 255], tagByte = 1) {
  const w = Math.max(1, width)
  const h = Math.max(1, height)
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    const rowStart = y * (w * 4 + 1)
    raw[rowStart] = 0 // filter type None
    for (let x = 0; x < w; x++) {
      const px = rowStart + 1 + x * 4
      raw[px] = (rgbaSeed[0] + x * 7 + tagByte * 13) & 0xff
      raw[px + 1] = (rgbaSeed[1] + y * 11 + tagByte * 5) & 0xff
      raw[px + 2] = (rgbaSeed[2] + (x + y) * 3) & 0xff
      raw[px + 3] = rgbaSeed[3] ?? 255
    }
  }

  const crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    crcTable[n] = c >>> 0
  }
  const crc32 = (buf) => {
    let c = 0xffffffff
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
    }
    return (c ^ 0xffffffff) >>> 0
  }
  const makeChunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const typeBuf = Buffer.from(type, 'ascii')
    const crcBuf = Buffer.alloc(4)
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
    return Buffer.concat([len, typeBuf, data, crcBuf])
  }

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const idat = zlib.deflateSync(raw)
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0))
  ])
}

/**
 * Extract normalized `assets/...` references and their occurrence counts from raw Markdown content.
 */
function extractMarkdownAssetRefCounts(contentMd) {
  const counts = {}
  const text = String(contentMd || '')
  const re = /(?:vault-asset:\/\/vault\/)?(assets\/[^\s)"'<>`]+)/g
  let m
  while ((m = re.exec(text)) !== null) {
    const clean = m[1].replace(/[),.;]+$/, '')
    if (clean) counts[clean] = (counts[clean] || 0) + 1
  }
  const sorted = {}
  for (const k of Object.keys(counts).sort()) {
    sorted[k] = counts[k]
  }
  return sorted
}

function extractMarkdownAssetRefs(contentMd) {
  return Object.keys(extractMarkdownAssetRefCounts(contentMd))
}

/**
 * Mirror of src/main/core/pathUtils.ts `extractSummaryAndWordCount` for deterministic
 * expected wordCount checks from read-only master bodies.
 */
function computeExpectedWordCount(md) {
  const plain = String(md ?? '')
    .replace(/<!--\s*mv:table-layout:[^\n]*?-->/g, '')
    .replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/[*_~>|-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const cjkMatches = plain.match(/[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/g)
  const cjkCount = cjkMatches ? cjkMatches.length : 0
  const nonCjk = plain.replace(/[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/g, ' ').trim()
  const latinWords = nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0
  return cjkCount + latinWords
}

/**
 * Read raw note fields directly from a (typically frozen read-only) vault working.sqlite
 * for independent expected-body calculation. Raw content is NEVER emitted in reports.
 */
function readRawNoteFromVault(vaultDir, noteId) {
  const dbPath = path.join(vaultDir, '.local', 'working.sqlite')
  if (!fs.existsSync(dbPath)) return null
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    const row = db
      .prepare(`SELECT id, title, content_md, revision, word_count, is_pinned, is_favorite FROM notes WHERE id = ?`)
      .get(noteId)
    if (!row) return null
    return {
      id: row.id,
      title: row.title,
      contentMd: String(row.content_md ?? ''),
      revision: Number(row.revision),
      wordCount: Number(row.word_count),
      isPinned: Number(row.is_pinned),
      isFavorite: Number(row.is_favorite)
    }
  } finally {
    db.close()
  }
}

/**
 * Collect all unique normalized `assets/...` references from active (non-deleted) notes in a snapshot.
 */
function collectActiveNoteAssetRefs(snapshot) {
  const refs = new Set()
  for (const note of Object.values(snapshot?.workingDb?.notes || {})) {
    if (!note.isDeleted) {
      for (const r of note.assetRefs || []) refs.add(r)
    }
  }
  return Array.from(refs).sort()
}

/**
 * Validate real API Workbench localStorage keys (Group C1):
 * - mv:api:envs:v1 (EnvProfile[] with rows: KvRow[{ id, key, value, enabled }])
 * - mv:api:bookmarks:v1 (SavedApiRequest[])
 * - mv:api:history:v1 (HistoryApiItem[])
 * Explicitly rejects missing keys or legacy `variables` schema.
 */
function validateApiWorkbenchLocalStorage(localStorageMap) {
  const ls = localStorageMap && typeof localStorageMap === 'object' ? localStorageMap : {}
  const fail = (key, reason) => ({
    ok: false,
    missingOrInvalidKey: key,
    reason,
    counts: { envs: 0, bookmarks: 0, history: 0 }
  })

  // 1. mv:api:envs:v1
  const rawEnvs = ls['mv:api:envs:v1']
  if (typeof rawEnvs !== 'string' || !rawEnvs.trim()) {
    return fail('mv:api:envs:v1', 'missing or empty mv:api:envs:v1')
  }
  let envs
  try {
    envs = JSON.parse(rawEnvs)
  } catch {
    return fail('mv:api:envs:v1', 'mv:api:envs:v1 is not valid JSON')
  }
  if (!Array.isArray(envs) || envs.length === 0) {
    return fail('mv:api:envs:v1', 'mv:api:envs:v1 must be a non-empty array')
  }
  let hasEnabledNonEmptyRow = false
  for (const env of envs) {
    if (!env || typeof env !== 'object' || Array.isArray(env)) {
      return fail('mv:api:envs:v1', 'env profile entry must be an object')
    }
    if (Object.prototype.hasOwnProperty.call(env, 'variables')) {
      return fail('mv:api:envs:v1', 'legacy `variables` field is invalid; ApiClientTool expects `rows`')
    }
    if (typeof env.id !== 'string' || !env.id.trim() || typeof env.name !== 'string' || !env.name.trim()) {
      return fail('mv:api:envs:v1', 'env profile requires non-empty string id and name')
    }
    if (!Array.isArray(env.rows) || env.rows.length === 0) {
      return fail('mv:api:envs:v1', 'env profile requires non-empty `rows` array')
    }
    for (const row of env.rows) {
      if (
        !row ||
        typeof row !== 'object' ||
        typeof row.id !== 'string' ||
        !row.id.trim() ||
        typeof row.key !== 'string' ||
        typeof row.value !== 'string' ||
        typeof row.enabled !== 'boolean'
      ) {
        return fail('mv:api:envs:v1', 'each env row must have { id: string, key: string, value: string, enabled: boolean }')
      }
      if (row.enabled && row.key.trim()) hasEnabledNonEmptyRow = true
    }
  }
  if (!hasEnabledNonEmptyRow) {
    return fail('mv:api:envs:v1', 'at least one enabled env row with non-empty key is required')
  }

  // 2. mv:api:bookmarks:v1
  const rawBookmarks = ls['mv:api:bookmarks:v1']
  if (typeof rawBookmarks !== 'string' || !rawBookmarks.trim()) {
    return fail('mv:api:bookmarks:v1', 'missing or empty mv:api:bookmarks:v1')
  }
  let bookmarks
  try {
    bookmarks = JSON.parse(rawBookmarks)
  } catch {
    return fail('mv:api:bookmarks:v1', 'mv:api:bookmarks:v1 is not valid JSON')
  }
  if (!Array.isArray(bookmarks) || bookmarks.length === 0) {
    return fail('mv:api:bookmarks:v1', 'mv:api:bookmarks:v1 must be a non-empty array')
  }
  for (const bm of bookmarks) {
    if (
      !bm ||
      typeof bm !== 'object' ||
      typeof bm.id !== 'string' ||
      !bm.id.trim() ||
      typeof bm.name !== 'string' ||
      !bm.name.trim() ||
      typeof bm.method !== 'string' ||
      !bm.method.trim() ||
      typeof bm.url !== 'string' ||
      !bm.url.trim() ||
      !Array.isArray(bm.params) ||
      !Array.isArray(bm.headers) ||
      typeof bm.updatedAt !== 'number'
    ) {
      return fail('mv:api:bookmarks:v1', 'bookmark item missing required SavedApiRequest fields')
    }
  }

  // 3. mv:api:history:v1
  const rawHistory = ls['mv:api:history:v1']
  if (typeof rawHistory !== 'string' || !rawHistory.trim()) {
    return fail('mv:api:history:v1', 'missing or empty mv:api:history:v1')
  }
  let history
  try {
    history = JSON.parse(rawHistory)
  } catch {
    return fail('mv:api:history:v1', 'mv:api:history:v1 is not valid JSON')
  }
  if (!Array.isArray(history) || history.length === 0) {
    return fail('mv:api:history:v1', 'mv:api:history:v1 must be a non-empty array')
  }
  for (const item of history) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.id !== 'string' ||
      !item.id.trim() ||
      typeof item.name !== 'string' ||
      !item.name.trim() ||
      typeof item.method !== 'string' ||
      !item.method.trim() ||
      typeof item.url !== 'string' ||
      !item.url.trim() ||
      !Array.isArray(item.params) ||
      !Array.isArray(item.headers) ||
      typeof item.status !== 'number' ||
      typeof item.elapsedMs !== 'number' ||
      typeof item.updatedAt !== 'number'
    ) {
      return fail('mv:api:history:v1', 'history item missing required HistoryApiItem fields')
    }
  }

  return {
    ok: true,
    missingOrInvalidKey: null,
    reason: null,
    counts: {
      envs: envs.length,
      bookmarks: bookmarks.length,
      history: history.length
    }
  }
}

/**
 * Recursively walk a built `out/` directory, normalize relative paths to POSIX `/`,
 * sort lexicographically, hash every file (main, chunks, worker, preload, renderer),
 * and compute an overall manifest SHA-256 plus per-section digests (Group C3).
 */
function computeBuildManifest(outDir) {
  const canonicalOut = resolveCanonicalPath(outDir)
  if (!fs.existsSync(canonicalOut) || !fs.statSync(canonicalOut).isDirectory()) {
    throw new Error(`Build output directory missing or not a directory: ${canonicalOut}`)
  }
  const relPaths = []
  const walk = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name === '.DS_Store') continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (entry.isFile()) {
        const rel = path.relative(canonicalOut, full).split(path.sep).join('/')
        relPaths.push(rel)
      }
    }
  }
  walk(canonicalOut)
  relPaths.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))

  const files = {}
  const mainLines = []
  const preloadLines = []
  const rendererLines = []
  const allLines = []
  for (const rel of relPaths) {
    const full = path.join(canonicalOut, ...rel.split('/'))
    const digest = sha256Bytes(fs.readFileSync(full))
    files[rel] = digest
    const line = `${rel}\0${digest}`
    allLines.push(line)
    if (rel.startsWith('main/')) mainLines.push(line)
    else if (rel.startsWith('preload/')) preloadLines.push(line)
    else if (rel.startsWith('renderer/')) rendererLines.push(line)
  }

  return {
    fileCount: relPaths.length,
    mainFileCount: mainLines.length,
    preloadFileCount: preloadLines.length,
    rendererFileCount: rendererLines.length,
    manifestSha256: sha256Text(allLines.join('\n')),
    mainManifestSha256: sha256Text(mainLines.join('\n')),
    preloadManifestSha256: sha256Text(preloadLines.join('\n')),
    rendererManifestSha256: sha256Text(rendererLines.join('\n')),
    files
  }
}

const PUBLIC_REPORT_FORBIDDEN_KEY_RE =
  /(?:secret|token|apikey|password|cipher|plaintext|contentMd|bodyText|rawPath|fullPath|userDataDir|vaultDir|tempRoot|remoteGitDir|baseUrl|systemPrompt|cookieValue)/i
const PUBLIC_REPORT_SAFE_KEY_RE =
  /(?:Digest|Sha256|Count|Counts|Bytes|Length|Ok|Readable|Present|Verified|Intact|Preserved|Exists|Passed|Excluded|Captured|Untouched|Pending|Loaded|Ids|Id|Version|Revision|Status|Phase|Build|Field|Category|Reason)$/
const ABS_PATH_VALUE_RE =
  /(?:^|[\s"'=(])(?:\/(?:Users|private\/var|var\/folders|tmp|Applications|home|root|etc|Volumes)\/|[A-Za-z]:\\)/

/**
 * Strip raw paths, bodies, config values, and secrets/ciphertexts from public report payloads (Group C4).
 */
function sanitizePublicReport(value, keyName = '') {
  if (value === null || value === undefined) return value
  if (typeof value === 'boolean' || typeof value === 'number') return value
  if (typeof value === 'string') {
    if (value.includes('MOCK_SAFE_STORAGE:') || ABS_PATH_VALUE_RE.test(value)) {
      return `[redacted:sha256=${shortHash(sha256Text(value))}]`
    }
    return value
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizePublicReport(item, keyName))
  }
  if (typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      if (PUBLIC_REPORT_FORBIDDEN_KEY_RE.test(k) && !PUBLIC_REPORT_SAFE_KEY_RE.test(k)) {
        out[k] = typeof v === 'string' ? `[redacted:sha256=${shortHash(sha256Text(v))}]` : '[redacted]'
        continue
      }
      out[k] = sanitizePublicReport(v, k)
    }
    return out
  }
  return String(value)
}

function assertExclusiveCompatReportTarget(reportDir, targetFilePath) {
  if (typeof reportDir !== 'string' || !reportDir.trim()) {
    throw new Error('[ISOLATION VIOLATION] reportDir must be a non-empty path')
  }
  if (typeof targetFilePath !== 'string' || !targetFilePath.trim()) {
    throw new Error('[ISOLATION VIOLATION] targetFilePath must be a non-empty path')
  }
  const resolvedCandidate = path.isAbsolute(targetFilePath)
    ? path.resolve(targetFilePath)
    : path.resolve(reportDir, targetFilePath)
  const canonicalTarget = assertInsideRoot(reportDir, resolvedCandidate, 'reportJsonPath')
  if (fs.existsSync(canonicalTarget)) {
    const e = new Error(
      `Refusing to overwrite existing compatibility report (EEXIST): ${path.basename(canonicalTarget)}`
    )
    e.code = 'EEXIST'
    throw e
  }
  return canonicalTarget
}

/**
 * Write a public compatibility report strictly inside a dedicated report directory using
 * exclusive creation (`wx`), refusing path traversal, outside paths, escaping symlinks,
 * and existing files so historical reports can never be overwritten (Group C4).
 */
function writeExclusiveCompatReport(reportDir, targetFilePath, reportObj) {
  const canonicalTarget = assertExclusiveCompatReportTarget(reportDir, targetFilePath)
  fs.mkdirSync(path.dirname(canonicalTarget), { recursive: true })
  // Re-validate canonical path after parent mkdir to defend against symlink components
  const verifiedTarget = assertInsideRoot(reportDir, canonicalTarget, 'reportJsonPath')
  const sanitized = sanitizePublicReport(reportObj)
  const serialized = `${JSON.stringify(sanitized, null, 2)}\n`
  try {
    fs.writeFileSync(verifiedTarget, serialized, { encoding: 'utf8', flag: 'wx' })
  } catch (err) {
    if (err && err.code === 'EEXIST') {
      const e = new Error(`Refusing to overwrite existing compatibility report (EEXIST): ${path.basename(verifiedTarget)}`)
      e.code = 'EEXIST'
      throw e
    }
    throw err
  }
  return verifiedTarget
}

/**
 * Unified parent-side phase output validator (Group A2 + Group C1/C2).
 * Rejects missing outputs, failed/mismatched renderer assets, clipboard readback/hash mismatches,
 * missing web session partition cookies, missing/invalid API workbench keys, screenshot/AI/secret
 * readback mismatches, and missing or non-zero external network audits.
 */
function validatePhaseResult(phase, buildLabel, output, expectations = {}) {
  const fail = (field, id, reason) => {
    const err = new Error(
      `[PHASE VALIDATION FAILED] phase=${phase} build=${buildLabel} id=${id} field=${field}: ${reason}`
    )
    err.phaseFailure = { phase, build: buildLabel, id, field, reason }
    throw err
  }

  if (!output || typeof output !== 'object' || Array.isArray(output)) {
    fail('phaseOutput', phase, 'phase output is missing or invalid')
  }

  // Strict network audit verification on EVERY phase (missing audit cannot default to 0)
  const netAudit = output.networkAudit
  if (
    !netAudit ||
    typeof netAudit !== 'object' ||
    netAudit.present !== true ||
    typeof netAudit.mainExternalBlocks !== 'number' ||
    typeof netAudit.sessionExternalBlocks !== 'number' ||
    typeof netAudit.auditEntryCount !== 'number'
  ) {
    fail('networkAudit', phase, 'missing or malformed networkAudit in phase output')
  }
  const externalTotal =
    netAudit.mainExternalBlocks + netAudit.sessionExternalBlocks + netAudit.auditEntryCount
  if (externalTotal > 0) {
    fail(
      'networkExternal',
      phase,
      `unexpected external network activity detected (mainBlocks=${netAudit.mainExternalBlocks}, sessionBlocks=${netAudit.sessionExternalBlocks}, auditEntries=${netAudit.auditEntryCount})`
    )
  }

  // Strict renderer asset decode & path set verification
  if (Array.isArray(expectations.expectedAssetRelPaths)) {
    const expectedPaths = Array.from(new Set(expectations.expectedAssetRelPaths)).sort()
    if (!Array.isArray(output.assetChecks)) {
      fail('assetPaths', phase, 'assetChecks array missing from phase output')
    }
    const actualPaths = Array.from(
      new Set(output.assetChecks.map((c) => (c && typeof c.relPath === 'string' ? c.relPath : '')))
    ).sort()
    if (stableJson(actualPaths) !== stableJson(expectedPaths)) {
      fail(
        'assetPaths',
        phase,
        `expected asset paths count=${expectedPaths.length} (${expectedPaths.join(',')}), got count=${actualPaths.length} (${actualPaths.join(',')})`
      )
    }
    for (const check of output.assetChecks) {
      if (!check || check.ok !== true || !(Number(check.w) > 0) || !(Number(check.h) > 0)) {
        fail(
          'assetLoad',
          check?.relPath || 'unknown-asset',
          `renderer failed to decode vault-asset image (ok=${String(check?.ok)}, w=${String(check?.w)}, h=${String(check?.h)})`
        )
      }
    }
    if (output.allAssetsLoadedInRenderer !== true) {
      fail('assetLoad', phase, 'allAssetsLoadedInRenderer is not true')
    }
  }

  // Strict clipboard history image readback & byte SHA-256 verification
  if (expectations.expectedClipboardImageId) {
    if (output.clipboardImageReadbackOk !== true) {
      fail(
        'clipboardImageReadback',
        expectations.expectedClipboardImageId,
        'clipboard history image readback failed'
      )
    }
    if (output.clipboardImageId !== expectations.expectedClipboardImageId) {
      fail(
        'clipboardImageId',
        expectations.expectedClipboardImageId,
        `expected clipboard image ID ${expectations.expectedClipboardImageId}, got ${String(output.clipboardImageId)}`
      )
    }
    if (
      expectations.expectedClipboardImageSha256 &&
      output.clipboardImageSha256 !== expectations.expectedClipboardImageSha256
    ) {
      fail(
        'clipboardImageSha256',
        expectations.expectedClipboardImageId,
        `clipboard image bytes SHA-256 mismatch (expected=${shortHash(expectations.expectedClipboardImageSha256)}, actual=${shortHash(output.clipboardImageSha256)})`
      )
    }
  }

  // Strict persist:markvault-web-tools partition cookie verification
  if (expectations.expectedWebToolPartitionCookie !== undefined) {
    const actualCookie = output.rendererUiState?.webToolPartitionCookie ?? null
    if (actualCookie !== expectations.expectedWebToolPartitionCookie) {
      fail(
        'webToolPartitionCookie',
        'persist:markvault-web-tools',
        `expected partition cookie ${String(expectations.expectedWebToolPartitionCookie)}, got ${String(actualCookie)}`
      )
    }
  }

  // Strict full-body readback checks when requested (e.g. v0.2.3 verifying Note A before writing B)
  if (expectations.expectedNoteFullChecks && typeof expectations.expectedNoteFullChecks === 'object') {
    for (const [noteId, exp] of Object.entries(expectations.expectedNoteFullChecks)) {
      const actual = output.noteFullChecks?.[noteId]
      if (!actual) {
        fail('noteFullReadback', noteId, 'missing full-body readback check in phase output')
      }
      if (actual.contentSha256 !== exp.contentSha256) {
        fail(
          'noteFullReadbackSha256',
          noteId,
          `full-body SHA-256 mismatch (expected=${shortHash(exp.contentSha256)}, actual=${shortHash(actual.contentSha256)})`
        )
      }
      if (exp.contentByteLength !== undefined && actual.contentByteLength !== exp.contentByteLength) {
        fail(
          'noteFullReadbackBytes',
          noteId,
          `full-body byte length mismatch (expected=${exp.contentByteLength}, actual=${actual.contentByteLength})`
        )
      }
    }
  }

  // Real API Workbench localStorage keys validation (Group C1)
  if (expectations.requireApiWorkbenchStorage) {
    const apiCheck = validateApiWorkbenchLocalStorage(output.rendererUiState?.localStorage)
    if (!apiCheck.ok) {
      fail(
        'apiWorkbenchStorage',
        apiCheck.missingOrInvalidKey || 'mv:api',
        apiCheck.reason || 'invalid API workbench localStorage payload'
      )
    }
  }

  // Real ApiClientTool app readback check (Group C1)
  if (expectations.requireApiWorkbenchAppReadback) {
    const rb = output.apiWorkbenchReadback
    if (!rb || rb.ok !== true) {
      fail(
        'apiWorkbenchAppReadback',
        'builtin.api-client',
        `ApiClientTool failed to read back seeded envs/bookmarks/history (envLoaded=${String(rb?.envLoaded)}, resolvedUrlOk=${String(rb?.resolvedUrlOk)}, historyLoaded=${String(rb?.historyLoaded)}, bookmarkLoaded=${String(rb?.bookmarkLoaded)})`
      )
    }
  }

  // Screenshot config & session history lifecycle checks (Group C2)
  if (expectations.expectedScreenshotConfig && typeof expectations.expectedScreenshotConfig === 'object') {
    const actualSc = output.screenshotReadback?.config
    if (!actualSc || typeof actualSc !== 'object') {
      fail('screenshotConfig', 'screenshot-config.json', 'missing screenshot config readback in phase output')
    }
    for (const [k, expVal] of Object.entries(expectations.expectedScreenshotConfig)) {
      if (actualSc[k] !== expVal) {
        fail(
          `screenshotConfig.${k}`,
          'screenshot-config.json',
          `expected screenshotConfig.${k}=${String(expVal)}, got ${String(actualSc[k])}`
        )
      }
    }
  }
  if (expectations.expectedScreenshotHistoryCount !== undefined) {
    const actualCount = output.screenshotReadback?.historyCount
    if (actualCount !== expectations.expectedScreenshotHistoryCount) {
      fail(
        'screenshotHistoryLifecycle',
        'screenshot-history',
        `expected session screenshot history count ${expectations.expectedScreenshotHistoryCount}, got ${String(actualCount)}`
      )
    }
  }

  // Mock safeStorage synthetic credential readback check (Group C2, never emits plaintext/ciphertext)
  if (expectations.expectedMockSecretDigest) {
    const sec = output.mockSecretReadback
    if (!sec || sec.hasApiKey !== true || sec.mockReadable !== true) {
      fail(
        'mockSecretReadback',
        sec?.profileId || 'ai-profile',
        `synthetic mock credential readback failed (hasApiKey=${String(sec?.hasApiKey)}, mockReadable=${String(sec?.mockReadable)})`
      )
    }
    if (sec.decryptedDigest !== expectations.expectedMockSecretDigest) {
      fail(
        'mockSecretReadbackDigest',
        sec.profileId || 'ai-profile',
        `synthetic mock credential digest mismatch (expected=${shortHash(expectations.expectedMockSecretDigest)}, actual=${shortHash(sec.decryptedDigest)})`
      )
    }
  }

  // Vault AI conversations readback check (Group C2)
  if (Array.isArray(expectations.expectedVaultAiConversationIds)) {
    const actualIds = Array.isArray(output.vaultAiConversationIds)
      ? [...output.vaultAiConversationIds].sort()
      : null
    const expectedIds = [...expectations.expectedVaultAiConversationIds].sort()
    if (!actualIds || stableJson(actualIds) !== stableJson(expectedIds)) {
      fail(
        'vaultAiConversations',
        'vault-ai-conversations',
        `expected vault AI conversation IDs [${expectedIds.join(',')}], got ${actualIds ? `[${actualIds.join(',')}]` : 'missing'}`
      )
    }
  }
}

function safeTableExists(db, tableName) {
  const row = db
    .prepare(`SELECT 1 FROM sqlite_master WHERE type IN ('table', 'view') AND name = ? LIMIT 1`)
    .get(tableName)
  return Boolean(row)
}

function safeColumns(db, tableName) {
  if (!safeTableExists(db, tableName)) return new Set()
  return new Set(db.prepare(`PRAGMA table_info(${tableName})`).all().map((c) => c.name))
}

function computeEffectiveNextTrigger(row) {
  if (row.is_done || row.is_paused || row.is_deleted) return null
  if (row.mode === 'todo') return null
  if (row.mode === 'interval') {
    if (row.snooze_until !== null && row.remind_at !== null) {
      return Math.min(row.snooze_until, row.remind_at)
    }
    return row.snooze_until ?? row.remind_at ?? null
  }
  return row.remind_at ?? null
}

function readMainSqliteBusinessState(dbPath, vaultDir, includeDiskAssetReadback) {
  if (!fs.existsSync(dbPath)) return null
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    const quickCheck = db.pragma('quick_check').map((r) => Object.values(r)[0])
    const noteCols = safeColumns(db, 'notes')
    const remCols = safeColumns(db, 'reminders')

    const notes = {}
    if (noteCols.size > 0) {
      const hasLocked = noteCols.has('is_locked')
      const rows = db
        .prepare(
          `SELECT id, folder_id, title, content_md, summary, content_hash, revision, word_count,
                  is_pinned, is_favorite, ${hasLocked ? 'is_locked' : '0 AS is_locked'},
                  is_conflict_copy, conflict_source_id, is_deleted, deleted_at,
                  created_at, updated_at, updated_by
           FROM notes ORDER BY id ASC`
        )
        .all()
      for (const r of rows) {
        const contentMd = String(r.content_md ?? '')
        const recomputedSha = sha256Text(contentMd)
        const recomputedTitleBodySha = sha256Text(`${r.title}\n${contentMd}`)
        const assetRefCounts = extractMarkdownAssetRefCounts(contentMd)
        const assetRefs = Object.keys(assetRefCounts)
        const missingAssetRefs = includeDiskAssetReadback
          ? assetRefs.filter((rel) => !fs.existsSync(path.join(vaultDir, rel)))
          : []
        notes[r.id] = {
          id: r.id,
          folderId: r.folder_id ?? null,
          title: r.title,
          contentSha256: recomputedSha,
          contentByteLength: Buffer.byteLength(contentMd, 'utf8'),
          storedContentHash: r.content_hash ?? '',
          contentHashMatchesRecomputed: r.content_hash === recomputedTitleBodySha,
          revision: Number(r.revision),
          wordCount: Number(r.word_count),
          isPinned: Number(r.is_pinned),
          isFavorite: Number(r.is_favorite),
          isLocked: Number(r.is_locked),
          isConflictCopy: Number(r.is_conflict_copy),
          conflictSourceId: r.conflict_source_id ?? null,
          isDeleted: Number(r.is_deleted),
          deletedAt: r.deleted_at === null ? null : Number(r.deleted_at),
          isPurgedTombstone: Number(r.is_deleted) === 1 && r.deleted_at === null,
          updatedBy: r.updated_by ?? '',
          assetRefs,
          assetRefCounts,
          missingAssetRefs
        }
      }
    }

    const folders = {}
    if (safeTableExists(db, 'folders')) {
      for (const r of db
        .prepare(`SELECT id, name, parent_id, sort_order, is_deleted FROM folders ORDER BY id ASC`)
        .all()) {
        folders[r.id] = {
          id: r.id,
          name: r.name,
          parentId: r.parent_id ?? null,
          sortOrder: Number(r.sort_order),
          isDeleted: Number(r.is_deleted)
        }
      }
    }

    const tags = {}
    if (safeTableExists(db, 'tags')) {
      for (const r of db
        .prepare(`SELECT id, name, color, is_deleted FROM tags ORDER BY id ASC`)
        .all()) {
        tags[r.id] = {
          id: r.id,
          name: r.name,
          color: r.color,
          isDeleted: Number(r.is_deleted)
        }
      }
    }

    const noteTags = {}
    if (safeTableExists(db, 'note_tags')) {
      for (const r of db
        .prepare(`SELECT note_id, tag_id, is_deleted FROM note_tags ORDER BY note_id ASC, tag_id ASC`)
        .all()) {
        noteTags[`${r.note_id}::${r.tag_id}`] = {
          noteId: r.note_id,
          tagId: r.tag_id,
          isDeleted: Number(r.is_deleted)
        }
      }
    }

    const attachments = {}
    if (safeTableExists(db, 'attachments')) {
      for (const r of db
        .prepare(
          `SELECT id, rel_path, original_name, sha256, mime_type, size_bytes, is_deleted
           FROM attachments ORDER BY id ASC`
        )
        .all()) {
        const entry = {
          id: r.id,
          relPath: r.rel_path,
          originalName: r.original_name,
          storedSha256: r.sha256,
          mimeType: r.mime_type,
          sizeBytes: Number(r.size_bytes),
          isDeleted: Number(r.is_deleted)
        }
        if (includeDiskAssetReadback) {
          const fullPath = path.join(vaultDir, r.rel_path)
          let diskReadable = false
          let diskSha256 = null
          let diskSizeBytes = null
          try {
            if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
              const bytes = fs.readFileSync(fullPath)
              diskReadable = true
              diskSha256 = sha256Bytes(bytes)
              diskSizeBytes = bytes.length
            }
          } catch {
            diskReadable = false
          }
          entry.diskReadable = diskReadable
          entry.diskSha256 = diskSha256
          entry.diskSizeBytes = diskSizeBytes
          entry.sha256MatchesStored = diskReadable && diskSha256 === r.sha256
          entry.sizeMatchesStored = diskReadable && diskSizeBytes === Number(r.size_bytes)
        }
        attachments[r.id] = entry
      }
    }

    const noteAttachments = {}
    if (safeTableExists(db, 'note_attachments')) {
      for (const r of db
        .prepare(
          `SELECT note_id, attachment_id, is_deleted FROM note_attachments ORDER BY note_id ASC, attachment_id ASC`
        )
        .all()) {
        noteAttachments[`${r.note_id}::${r.attachment_id}`] = {
          noteId: r.note_id,
          attachmentId: r.attachment_id,
          isDeleted: Number(r.is_deleted)
        }
      }
    }

    const reminders = {}
    if (remCols.size > 0) {
      const colOr = (name, fallbackSql) => (remCols.has(name) ? name : `${fallbackSql} AS ${name}`)
      const rows = db
        .prepare(
          `SELECT id, title, detail, note_id,
                  ${colOr('mode', `'todo'`)},
                  remind_at, repeat_rule,
                  ${colOr('interval_minutes', 'NULL')},
                  ${colOr('interval_days', `'daily'`)},
                  ${colOr('window_start_min', 'NULL')},
                  ${colOr('window_end_min', 'NULL')},
                  ${colOr('anchor_at', 'NULL')},
                  ${colOr('is_paused', '0')},
                  ${colOr('snooze_until', 'NULL')},
                  ${colOr('snooze_for_occurrence', 'NULL')},
                  ${colOr('schedule_version', '1')},
                  ${colOr('last_fired_occurrence', 'NULL')},
                  ${colOr('sort_order', 'NULL')},
                  priority, is_done, done_at, notified_at, is_deleted
           FROM reminders ORDER BY id ASC`
        )
        .all()
      for (const r of rows) {
        reminders[r.id] = {
          id: r.id,
          title: r.title,
          detail: r.detail,
          noteId: r.note_id ?? null,
          mode: r.mode,
          remindAt: r.remind_at === null ? null : Number(r.remind_at),
          repeatRule: r.repeat_rule,
          intervalMinutes: r.interval_minutes === null ? null : Number(r.interval_minutes),
          intervalDays: r.interval_days,
          windowStartMin: r.window_start_min === null ? null : Number(r.window_start_min),
          windowEndMin: r.window_end_min === null ? null : Number(r.window_end_min),
          anchorAt: r.anchor_at === null ? null : Number(r.anchor_at),
          isPaused: Number(r.is_paused),
          snoozeUntil: r.snooze_until === null ? null : Number(r.snooze_until),
          snoozeForOccurrence: r.snooze_for_occurrence === null ? null : Number(r.snooze_for_occurrence),
          scheduleVersion: Number(r.schedule_version),
          lastFiredOccurrence: r.last_fired_occurrence === null ? null : Number(r.last_fired_occurrence),
          priority: Number(r.priority),
          sortOrder: r.sort_order === null ? null : Number(r.sort_order),
          isDone: Number(r.is_done),
          doneAt: r.done_at === null ? null : Number(r.done_at),
          notifiedAt: r.notified_at === null ? null : Number(r.notified_at),
          isDeleted: Number(r.is_deleted),
          effectiveNextTrigger: computeEffectiveNextTrigger(r)
        }
      }
    }

    const appMeta = {}
    const volatileMeta = {}
    if (safeTableExists(db, 'app_meta')) {
      for (const r of db.prepare(`SELECT key, value FROM app_meta ORDER BY key ASC`).all()) {
        if (r.key === 'data_version' || r.key === 'last_snapshot_version') {
          volatileMeta[r.key] = r.value
        } else if (r.key.includes('hash') || r.key.includes('salt') || r.key.includes('password')) {
          // Never expose raw password/hash values in reports; store digest only.
          appMeta[r.key] = `sha256:${sha256Text(r.value)}`
        } else {
          appMeta[r.key] = r.value
        }
      }
    }

    return {
      quickCheckOk: quickCheck.length > 0 && quickCheck.every((v) => v === 'ok'),
      notes,
      folders,
      tags,
      noteTags,
      attachments,
      noteAttachments,
      reminders,
      appMeta,
      volatileMeta
    }
  } finally {
    db.close()
  }
}

function readHistoryState(historyDbPath) {
  if (!fs.existsSync(historyDbPath)) {
    return {
      exists: false,
      quickCheckOk: false,
      noteVersions: {},
      noteVersionsById: {},
      syncLogs: {},
      syncLogsById: {},
      noteVersionCount: 0,
      syncLogCount: 0,
      duplicateNoteVersionCount: 0,
      duplicateSyncLogCount: 0
    }
  }
  const db = new Database(historyDbPath, { readonly: true, fileMustExist: true })
  try {
    const quickCheck = db.pragma('quick_check').map((r) => Object.values(r)[0])
    const noteVersions = {}
    const noteVersionsById = {}
    let noteVersionCount = 0
    let duplicateNoteVersionCount = 0
    if (safeTableExists(db, 'note_versions')) {
      const rows = db
        .prepare(
          `SELECT id, note_id, title, content_md, word_count, reason, created_at
           FROM note_versions ORDER BY id ASC`
        )
        .all()
      noteVersionCount = rows.length
      for (const r of rows) {
        const contentSha256 = sha256Text(r.content_md)
        const idKey = String(r.id)
        noteVersionsById[idKey] = {
          id: Number(r.id),
          noteId: r.note_id,
          title: r.title,
          contentSha256,
          wordCount: Number(r.word_count),
          reason: r.reason,
          createdAt: Number(r.created_at)
        }
        const key = `${r.note_id}::${r.created_at}::${r.reason}::${contentSha256.slice(0, 12)}`
        const prevOcc = noteVersions[key]?.occurrences ?? 0
        if (prevOcc > 0) duplicateNoteVersionCount++
        noteVersions[key] = {
          noteId: r.note_id,
          title: r.title,
          contentSha256,
          wordCount: Number(r.word_count),
          reason: r.reason,
          createdAt: Number(r.created_at),
          occurrences: prevOcc + 1
        }
      }
    }

    const syncLogs = {}
    const syncLogsById = {}
    let syncLogCount = 0
    let duplicateSyncLogCount = 0
    if (safeTableExists(db, 'sync_logs')) {
      const rows = db
        .prepare(
          `SELECT id, status, commit_hash, changed_notes, conflict_count, message, duration_ms, synced_at
           FROM sync_logs ORDER BY id ASC`
        )
        .all()
      syncLogCount = rows.length
      for (const r of rows) {
        const messageSha256 = sha256Text(r.message)
        const idKey = String(r.id)
        syncLogsById[idKey] = {
          id: Number(r.id),
          status: r.status,
          commitHash: r.commit_hash ?? null,
          changedNotes: Number(r.changed_notes),
          conflictCount: Number(r.conflict_count),
          messageSha256,
          syncedAt: Number(r.synced_at)
        }
        const key = `${r.synced_at}::${r.status}::${r.commit_hash ?? ''}::${messageSha256.slice(0, 12)}`
        const prevOcc = syncLogs[key]?.occurrences ?? 0
        if (prevOcc > 0) duplicateSyncLogCount++
        syncLogs[key] = {
          status: r.status,
          commitHash: r.commit_hash ?? null,
          changedNotes: Number(r.changed_notes),
          conflictCount: Number(r.conflict_count),
          messageSha256,
          syncedAt: Number(r.synced_at),
          occurrences: prevOcc + 1
        }
      }
    }

    return {
      exists: true,
      quickCheckOk: quickCheck.length > 0 && quickCheck.every((v) => v === 'ok'),
      noteVersions,
      noteVersionsById,
      syncLogs,
      syncLogsById,
      noteVersionCount,
      syncLogCount,
      duplicateNoteVersionCount,
      duplicateSyncLogCount
    }
  } finally {
    db.close()
  }
}

function readSearchDbState(searchDbPath) {
  if (!fs.existsSync(searchDbPath)) {
    return { exists: false, hasNotesFts: false, hasLegacyNoteVersions: false, hasLegacySyncLogs: false, sizeBytes: 0 }
  }
  const stat = fs.statSync(searchDbPath)
  let db = null
  try {
    db = new Database(searchDbPath, { readonly: true, fileMustExist: true })
    return {
      exists: true,
      hasNotesFts: safeTableExists(db, 'notes_fts'),
      hasLegacyNoteVersions: safeTableExists(db, 'note_versions'),
      hasLegacySyncLogs: safeTableExists(db, 'sync_logs'),
      sizeBytes: stat.size,
      mtimeMs: Math.round(stat.mtimeMs)
    }
  } catch {
    return {
      exists: true,
      corrupted: true,
      hasNotesFts: false,
      hasLegacyNoteVersions: false,
      hasLegacySyncLogs: false,
      sizeBytes: stat.size,
      mtimeMs: Math.round(stat.mtimeMs)
    }
  } finally {
    try {
      db?.close()
    } catch {
      // ignore
    }
  }
}

function normalizePathForCompare(val, vaultDir, remoteGitDir) {
  if (typeof val !== 'string') return val
  const vCand = Array.from(new Set([path.resolve(vaultDir), resolveCanonicalPath(vaultDir)]))
  for (const v of vCand) {
    if (val === v) return '<VAULT>'
    if (val.startsWith(v + path.sep)) return '<VAULT>' + val.slice(v.length)
  }
  if (remoteGitDir) {
    const rCand = Array.from(new Set([path.resolve(remoteGitDir), resolveCanonicalPath(remoteGitDir)]))
    for (const r of rCand) {
      if (val === r) return '<REMOTE>'
    }
  }
  return val
}

/**
 * Summarize a synthetic encrypted credential without ever emitting plaintext or raw ciphertext.
 * Verifies round-trip readability using the synthetic MOCK_SAFE_STORAGE codec (never touches OS Keychain).
 */
function summarizeSyntheticSecret(encryptedBase64, encryptedWithOs) {
  const hasEncrypted = typeof encryptedBase64 === 'string' && encryptedBase64.length > 0
  let mockReadable = false
  let decryptedDigest = null
  if (hasEncrypted) {
    try {
      const decoded = Buffer.from(encryptedBase64, 'base64').toString('utf8')
      if (decoded.startsWith('MOCK_SAFE_STORAGE:')) {
        const plain = decoded.slice('MOCK_SAFE_STORAGE:'.length)
        mockReadable = plain.length > 0
        decryptedDigest = sha256Text(plain)
      }
    } catch {
      mockReadable = false
    }
  }
  return {
    hasEncrypted,
    encryptedWithOs: Boolean(encryptedWithOs),
    cipherDigest: hasEncrypted ? sha256Text(encryptedBase64) : null,
    mockReadable,
    decryptedDigest
  }
}

function readAiConversationsFile(filePath) {
  const conversations = {}
  if (!fs.existsSync(filePath)) return conversations
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  const list = Array.isArray(parsed.conversations)
    ? parsed.conversations
    : Array.isArray(parsed)
      ? parsed
      : []
  for (const c of list) {
    conversations[c.id] = {
      id: c.id,
      title: c.title,
      noteId: c.noteId ?? null,
      pinned: Boolean(c.pinned),
      messageCount: Array.isArray(c.messages) ? c.messages.length : 0,
      messagesSha256: sha256Text(JSON.stringify(c.messages || []))
    }
  }
  return conversations
}

function readUserDataState(userDataDir, vaultDir, remoteGitDir) {
  const result = {
    config: null,
    shortcuts: null,
    plugins: null,
    clipboardHistory: null,
    jsonWorkbenchDraft: { exists: false, sha256: null, byteLength: 0 },
    screenshotConfig: null,
    vaultlessAiConversations: {}
  }

  // 1. markvault-config.json (sanitized, secrets represented only by presence/readback digest)
  const cfgPath = path.join(userDataDir, 'markvault-config.json')
  if (fs.existsSync(cfgPath)) {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
    const gitConfigs = {}
    for (const [k, v] of Object.entries(raw.vaultGitConfigs || {})) {
      const normKey = normalizePathForCompare(k, vaultDir, remoteGitDir)
      const tokenSummary = summarizeSyntheticSecret(v?.encryptedToken, v?.tokenEncryptedWithOs)
      gitConfigs[normKey] = {
        remoteUrl: normalizePathForCompare(v?.remoteUrl ?? '', vaultDir, remoteGitDir),
        branch: v?.branch ?? 'main',
        authType: v?.authType ?? 'https_token',
        username: v?.username ?? '',
        hasEncryptedToken: tokenSummary.hasEncrypted,
        tokenEncryptedWithOs: tokenSummary.encryptedWithOs,
        tokenCipherDigest: tokenSummary.cipherDigest,
        tokenMockReadable: tokenSummary.mockReadable,
        tokenDecryptedDigest: tokenSummary.decryptedDigest,
        autoSyncEnabled: Boolean(v?.autoSyncEnabled),
        syncIntervalMinutes: v?.syncIntervalMinutes,
        debounceSeconds: v?.debounceSeconds,
        syncOnQuit: Boolean(v?.syncOnQuit),
        mirrorExportsMd: Boolean(v?.mirrorExportsMd)
      }
    }
    const aiProfiles = Array.isArray(raw.aiProfiles)
      ? raw.aiProfiles.map((p) => {
          const sec = summarizeSyntheticSecret(p.encryptedApiKey, p.keyEncryptedWithOs)
          return {
            id: p.id,
            name: p.name,
            provider: p.provider,
            baseUrl: p.baseUrl,
            model: p.model,
            hasEncryptedApiKey: sec.hasEncrypted,
            keyEncryptedWithOs: sec.encryptedWithOs,
            apiKeyCipherDigest: sec.cipherDigest,
            apiKeyMockReadable: sec.mockReadable,
            apiKeyDecryptedDigest: sec.decryptedDigest,
            temperature: p.temperature
          }
        })
      : []
    const legacyAiSec = raw.aiConfig
      ? summarizeSyntheticSecret(raw.aiConfig.encryptedApiKey, raw.aiConfig.keyEncryptedWithOs)
      : null
    result.config = {
      currentVaultPath: normalizePathForCompare(raw.currentVaultPath, vaultDir, remoteGitDir),
      recentVaults: Array.isArray(raw.recentVaults)
        ? raw.recentVaults.map((v) => normalizePathForCompare(v, vaultDir, remoteGitDir))
        : [],
      theme: raw.theme,
      deviceName: raw.deviceName,
      memoryPolicy: raw.memoryPolicy ?? 'balanced',
      historyRetention: raw.historyRetention ?? null,
      webToolKeepAliveIds: Array.isArray(raw.webToolKeepAliveIds) ? [...raw.webToolKeepAliveIds].sort() : [],
      privacyNetwork: raw.privacyNetwork ?? null,
      updatePrefs: raw.updatePrefs ?? null,
      activeAiProfileId: raw.activeAiProfileId ?? null,
      aiProfiles,
      ...(legacyAiSec
        ? {
            legacyAiConfigSecret: {
              hasEncryptedApiKey: legacyAiSec.hasEncrypted,
              keyEncryptedWithOs: legacyAiSec.encryptedWithOs,
              apiKeyCipherDigest: legacyAiSec.cipherDigest,
              apiKeyMockReadable: legacyAiSec.mockReadable,
              apiKeyDecryptedDigest: legacyAiSec.decryptedDigest
            }
          }
        : {}),
      vaultGitConfigs: gitConfigs
    }
  }

  // 2. global-shortcuts.json
  const shortcutsPath = path.join(userDataDir, 'global-shortcuts.json')
  if (fs.existsSync(shortcutsPath)) {
    const raw = JSON.parse(fs.readFileSync(shortcutsPath, 'utf8'))
    const items = {}
    for (const [id, entry] of Object.entries(raw.items || {}).sort(([a], [b]) => a.localeCompare(b))) {
      items[id] = {
        accelerator: entry?.accelerator ?? '',
        enabled: Boolean(entry?.enabled)
      }
    }
    result.shortcuts = {
      version: raw.version ?? 1,
      highPriorityEnabled: Boolean(raw.highPriorityEnabled),
      items
    }
  }

  // 3. plugins/state.json + plugins/installed/*.mvplugin.json
  const pluginsStatePath = path.join(userDataDir, 'plugins', 'state.json')
  const installedDir = path.join(userDataDir, 'plugins', 'installed')
  if (fs.existsSync(pluginsStatePath) || fs.existsSync(installedDir)) {
    const parsedState = fs.existsSync(pluginsStatePath)
      ? JSON.parse(fs.readFileSync(pluginsStatePath, 'utf8'))
      : {}
    const installedManifests = {}
    if (fs.existsSync(installedDir)) {
      for (const name of fs.readdirSync(installedDir).sort()) {
        if (!name.endsWith('.json')) continue
        const full = path.join(installedDir, name)
        const bytes = fs.readFileSync(full)
        let manifestId = name
        let version = ''
        try {
          const parsed = JSON.parse(bytes.toString('utf8'))
          manifestId = parsed?.manifest?.id || parsed?.id || name
          version = parsed?.manifest?.version || parsed?.version || ''
        } catch {
          // ignore
        }
        installedManifests[manifestId] = {
          fileName: name,
          version,
          sha256: sha256Bytes(bytes)
        }
      }
    }
    result.plugins = {
      order: Array.isArray(parsedState.order) ? parsedState.order : [],
      states: parsedState.states || {},
      installedOptionalBuiltins: Array.isArray(parsedState.installedOptionalBuiltins)
        ? [...parsedState.installedOptionalBuiltins].sort()
        : [],
      installedManifests
    }
  }

  // 4. clipboard-history.json + clipboard-blobs/
  const clipPath = path.join(userDataDir, 'clipboard-history.json')
  const blobDir = path.join(userDataDir, 'clipboard-blobs')
  if (fs.existsSync(clipPath)) {
    const raw = JSON.parse(fs.readFileSync(clipPath, 'utf8'))
    const items = {}
    for (const item of Array.isArray(raw.items) ? raw.items : []) {
      const entry = {
        id: item.id,
        kind: item.kind,
        pinned: Boolean(item.pinned),
        fingerprint: item.fingerprint,
        valueSha256: sha256Text(item.value),
        width: item.width ?? null,
        height: item.height ?? null
      }
      if (item.kind === 'image' && item.fingerprint) {
        const pngPath = path.join(blobDir, `${item.fingerprint}.png`)
        const jpgPath = path.join(blobDir, `${item.fingerprint}.jpg`)
        const blobPath = fs.existsSync(pngPath) ? pngPath : fs.existsSync(jpgPath) ? jpgPath : null
        if (blobPath) {
          const bytes = fs.readFileSync(blobPath)
          entry.diskBlobExists = true
          entry.diskBlobSha256 = sha256Bytes(bytes)
          entry.diskBlobBytes = bytes.length
        } else {
          entry.diskBlobExists = false
          entry.diskBlobSha256 = null
          entry.diskBlobBytes = 0
        }
      }
      items[item.id] = entry
    }
    result.clipboardHistory = {
      monitoring: Boolean(raw.monitoring),
      itemCount: Object.keys(items).length,
      items
    }
  }

  // 5. json-workbench-draft.json
  const jsonDraftPath = path.join(userDataDir, 'json-workbench-draft.json')
  if (fs.existsSync(jsonDraftPath)) {
    const bytes = fs.readFileSync(jsonDraftPath)
    result.jsonWorkbenchDraft = {
      exists: true,
      sha256: sha256Bytes(bytes),
      byteLength: bytes.length
    }
  }

  // 6. screenshot-config.json
  const shotCfgPath = path.join(userDataDir, 'screenshot-config.json')
  if (fs.existsSync(shotCfgPath)) {
    result.screenshotConfig = JSON.parse(fs.readFileSync(shotCfgPath, 'utf8'))
  }

  // 7. Vaultless AI conversations (userData/ai-conversations.json, distinct from vault/.local/ai-conversations.json)
  const vaultlessAiPath = path.join(userDataDir, 'ai-conversations.json')
  result.vaultlessAiConversations = readAiConversationsFile(vaultlessAiPath)

  return result
}

function canonicalDbBusinessPayload(dbState) {
  if (!dbState) return null
  const stripDiskFields = (attachments) => {
    const out = {}
    for (const [id, att] of Object.entries(attachments || {})) {
      out[id] = {
        id: att.id,
        relPath: att.relPath,
        originalName: att.originalName,
        storedSha256: att.storedSha256,
        mimeType: att.mimeType,
        sizeBytes: att.sizeBytes,
        isDeleted: att.isDeleted
      }
    }
    return out
  }
  const stripNoteDiskFields = (notes) => {
    const out = {}
    for (const [id, n] of Object.entries(notes || {})) {
      out[id] = {
        id: n.id,
        folderId: n.folderId,
        title: n.title,
        contentSha256: n.contentSha256,
        contentByteLength: n.contentByteLength,
        revision: n.revision,
        wordCount: n.wordCount,
        isPinned: n.isPinned,
        isFavorite: n.isFavorite,
        isLocked: n.isLocked,
        isConflictCopy: n.isConflictCopy,
        conflictSourceId: n.conflictSourceId,
        isDeleted: n.isDeleted,
        deletedAt: n.deletedAt,
        isPurgedTombstone: n.isPurgedTombstone
      }
    }
    return out
  }
  return {
    notes: stripNoteDiskFields(dbState.notes),
    folders: dbState.folders,
    tags: dbState.tags,
    noteTags: dbState.noteTags,
    attachments: stripDiskFields(dbState.attachments),
    noteAttachments: dbState.noteAttachments,
    reminders: dbState.reminders,
    appMeta: dbState.appMeta
  }
}

function readLocalArtifactsState(vaultDir) {
  const localDir = path.join(vaultDir, '.local')
  const backupsDir = path.join(localDir, 'backups')

  const backups = []
  const backupsByName = {}
  if (fs.existsSync(backupsDir)) {
    for (const name of fs.readdirSync(backupsDir).sort()) {
      if (!name.endsWith('.sqlite')) continue
      const full = path.join(backupsDir, name)
      const stat = fs.statSync(full)
      let ok = false
      let businessDigest = null
      let fileSha256 = null
      try {
        fileSha256 = sha256Bytes(fs.readFileSync(full))
        const parsedState = readMainSqliteBusinessState(full, vaultDir, false)
        ok = Boolean(parsedState && parsedState.quickCheckOk)
        businessDigest = parsedState
          ? sha256Text(stableJson(canonicalDbBusinessPayload(parsedState)))
          : null
      } catch {
        ok = false
      }
      const entry = {
        fileName: name,
        sizeBytes: stat.size,
        mtimeMs: Math.round(stat.mtimeMs),
        quickCheckOk: ok,
        fileSha256,
        businessDigest
      }
      backups.push(entry)
      backupsByName[name] = entry
    }
  }

  const recoveryDrafts = {}
  const draftsPath = path.join(localDir, 'recovery-drafts.json')
  if (fs.existsSync(draftsPath)) {
    const parsed = JSON.parse(fs.readFileSync(draftsPath, 'utf8'))
    for (const d of Array.isArray(parsed.drafts) ? parsed.drafts : []) {
      recoveryDrafts[d.noteId] = {
        noteId: d.noteId,
        title: d.title,
        contentSha256: sha256Text(d.contentMd),
        baseRevision: Number(d.baseRevision),
        editSeq: Number(d.editSeq)
      }
    }
  }

  const aiConversations = readAiConversationsFile(path.join(localDir, 'ai-conversations.json'))

  // Runtime volatile files (WAL/SHM/locks) for Control Group explanation
  const volatileFiles = {}
  if (fs.existsSync(localDir)) {
    for (const name of fs.readdirSync(localDir).sort()) {
      if (name.endsWith('-wal') || name.endsWith('-shm') || name.endsWith('.tmp')) {
        const full = path.join(localDir, name)
        volatileFiles[name] = fs.statSync(full).size
      }
    }
  }

  return {
    backups,
    backupsByName,
    recoveryDrafts,
    aiConversations,
    volatileFiles
  }
}

/**
 * Capture a complete, privacy-safe deep snapshot of a vault + userData + optional rendererUiState.
 */
function captureCompatSnapshot(bundle, options = {}) {
  const { vaultDir, userDataDir, sessionDataDir, remoteGitDir = null } = bundle
  const workingDbPath = path.join(vaultDir, '.local', 'working.sqlite')
  const snapshotDbPath = path.join(vaultDir, 'data', 'notes.sqlite')
  const historyDbPath = path.join(vaultDir, '.local', 'history.sqlite')
  const searchDbPath = path.join(vaultDir, '.local', 'search_fts.sqlite')

  const workingDb = readMainSqliteBusinessState(workingDbPath, vaultDir, true)
  const snapshotDb = readMainSqliteBusinessState(snapshotDbPath, vaultDir, false)
  if (workingDb) {
    const dataVersion = Number.parseInt(workingDb.volatileMeta.data_version || '1', 10)
    const lastSnapshotVersion = Number.parseInt(workingDb.volatileMeta.last_snapshot_version || '0', 10)
    const snapshotExists = Boolean(snapshotDb)
    const workingBusinessDigest = sha256Text(stableJson(canonicalDbBusinessPayload(workingDb)))
    const snapshotBusinessDigest = snapshotDb
      ? sha256Text(stableJson(canonicalDbBusinessPayload(snapshotDb)))
      : null
    workingDb.syncState = {
      dataVersion,
      lastSnapshotVersion,
      snapshotExists,
      hasUnsnapshottedChanges: !snapshotExists || dataVersion > lastSnapshotVersion,
      workingDiffersFromSnapshot: !snapshotExists || workingBusinessDigest !== snapshotBusinessDigest
    }
  }
  const historyDb = readHistoryState(historyDbPath)
  const searchDb = readSearchDbState(searchDbPath)
  const localArtifacts = readLocalArtifactsState(vaultDir)
  const userData = userDataDir ? readUserDataState(userDataDir, vaultDir, remoteGitDir) : null

  const sessionState = {
    sessionDataExists: Boolean(sessionDataDir && fs.existsSync(sessionDataDir)),
    hasLocalStorageDir: Boolean(
      sessionDataDir && fs.existsSync(path.join(sessionDataDir, 'Local Storage'))
    ),
    hasWebToolPartitionDir: Boolean(
      sessionDataDir &&
        fs.existsSync(path.join(sessionDataDir, 'Partitions', 'markvault-web-tools'))
    )
  }

  return {
    capturedAt: new Date().toISOString(),
    workingDb,
    snapshotDb,
    historyDb,
    searchDb,
    localArtifacts,
    userData,
    sessionState,
    rendererUiState: options.rendererUiState ?? null
  }
}

function stableJson(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val)
  if (Array.isArray(val)) return `[${val.map(stableJson).join(',')}]`
  const keys = Object.keys(val).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(val[k])}`).join(',')}}`
}

function summarizeVal(field, val) {
  if (val === null || val === undefined || typeof val === 'boolean' || typeof val === 'number') {
    return val
  }
  if (typeof val === 'string') {
    if (/^[0-9a-f]{64}$/i.test(val)) {
      return shortHash(val)
    }
    const lowerField = String(field || '').toLowerCase()
    if (lowerField.includes('sha256') || lowerField.includes('digest')) {
      return shortHash(val)
    }
    if (
      val.length > 48 ||
      /(?:value|cookie|secret|token|key|body|content|prompt|url|path|config|shortcut|plugin)/i.test(lowerField) ||
      ABS_PATH_VALUE_RE.test(val)
    ) {
      return `sha256:${shortHash(sha256Text(val))}(len=${val.length})`
    }
    return val
  }
  if (Array.isArray(val)) {
    return `array(len=${val.length},digest=${shortHash(sha256Text(stableJson(val)))})`
  }
  if (typeof val === 'object') {
    return `object(keys=${Object.keys(val).sort().length},digest=${shortHash(sha256Text(stableJson(val)))})`
  }
  return String(val)
}

/**
 * Deeply compare two snapshots by ID and recomputed SHA-256 digests.
 * Only diffs explicitly pre-declared in `declaredChanges` are permitted.
 * Never trusts counts or stored hashes alone.
 */
function compareCompatSnapshots(before, after, declaredChanges = {}) {
  const expectedNoteUpdates = declaredChanges.expectedNoteUpdates || {}
  const allowAddedNoteIds = new Set(declaredChanges.allowAddedNoteIds || [])
  const expectedAddedAttachments = declaredChanges.expectedAddedAttachments || {}
  const expectedAddedNoteAttachments = new Set(declaredChanges.expectedAddedNoteAttachments || [])
  const expectedAddedNoteVersions = declaredChanges.expectedAddedNoteVersions || null
  const allowAdditionalSyncLogs = Boolean(declaredChanges.allowAdditionalSyncLogs)
  const allowConfigFieldChanges = new Set(declaredChanges.allowConfigFieldChanges || [])
  const allowLocalStorageKeyChanges = new Set(declaredChanges.allowLocalStorageKeyChanges || [])
  const compareSnapshotDb = declaredChanges.compareSnapshotDb !== false
  const compareUserData = declaredChanges.compareUserData !== false && Boolean(before.userData && after.userData)
  const compareRendererUi = Boolean(before.rendererUiState && after.rendererUiState)

  if (
    declaredChanges.allowModifiedNoteIds ||
    declaredChanges.allowAddedAttachmentIds ||
    declaredChanges.allowAddedNoteAttachmentKeys ||
    declaredChanges.allowAdditionalNoteVersions
  ) {
    throw new Error(
      'Blanket diff allowlists (allowModifiedNoteIds/allowAddedAttachmentIds/allowAddedNoteAttachmentKeys/allowAdditionalNoteVersions) are forbidden; use exact expectedNoteUpdates, expectedAddedAttachments, expectedAddedNoteAttachments, and expectedAddedNoteVersions.'
    )
  }

  const unexpectedDiffs = []
  const expectedDiffs = []
  const runtimeDeltas = []

  const addDiff = (targetList, category, id, field, beforeVal, afterVal, reason) => {
    targetList.push({
      category,
      id,
      field,
      before: summarizeVal(field, beforeVal),
      after: summarizeVal(field, afterVal),
      reason
    })
  }

  // 0. Intrinsic integrity checks on `after`
  if (!after.workingDb || !after.workingDb.quickCheckOk) {
    addDiff(unexpectedDiffs, 'workingDb', 'sqlite', 'quickCheckOk', true, after.workingDb?.quickCheckOk ?? false, 'working.sqlite failed quick_check or missing')
  }
  if (after.historyDb?.exists && !after.historyDb.quickCheckOk) {
    addDiff(unexpectedDiffs, 'historyDb', 'sqlite', 'quickCheckOk', true, false, 'history.sqlite failed quick_check')
  }

  // Verify every non-deleted note in `after` has consistent recomputed SHA-256 & existing referenced assets
  if (after.workingDb) {
    for (const [id, note] of Object.entries(after.workingDb.notes)) {
      if (!note.isDeleted && !note.contentHashMatchesRecomputed) {
        addDiff(
          unexpectedDiffs,
          'notes',
          id,
          'contentHashMatchesRecomputed',
          true,
          false,
          `stored content_hash (${shortHash(note.storedContentHash)}) != recomputed SHA-256 (${shortHash(note.contentSha256)})`
        )
      }
      if (!note.isDeleted && note.missingAssetRefs.length > 0) {
        addDiff(
          unexpectedDiffs,
          'notes',
          id,
          'missingAssetRefs',
          [],
          note.missingAssetRefs,
          'note references missing attachment file(s) on disk'
        )
      }
    }
    for (const [id, att] of Object.entries(after.workingDb.attachments)) {
      if (!att.isDeleted) {
        if (!att.diskReadable) {
          addDiff(
            unexpectedDiffs,
            'attachments',
            id,
            'diskReadable',
            true,
            false,
            `attachment file missing or unreadable on disk (${att.relPath})`
          )
        } else {
          if (!att.sha256MatchesStored) {
            addDiff(
              unexpectedDiffs,
              'attachments',
              id,
              'diskSha256',
              att.storedSha256,
              att.diskSha256,
              `attachment bytes SHA-256 mismatch on disk (${att.relPath})`
            )
          }
          if (!att.sizeMatchesStored) {
            addDiff(
              unexpectedDiffs,
              'attachments',
              id,
              'diskSizeBytes',
              att.sizeBytes,
              att.diskSizeBytes,
              `attachment byte length mismatch on disk (${att.relPath})`
            )
          }
        }
      }
    }
  }

  // Helper to compare keyed entity maps by ID and field list
  const compareEntityMap = (category, beforeMap, afterMap, fields, opts = {}) => {
    const allowMod = opts.allowModifiedIds || new Set()
    const allowAdd = opts.allowAddedIds || new Set()
    const allIds = Array.from(new Set([...Object.keys(beforeMap || {}), ...Object.keys(afterMap || {})])).sort()
    for (const id of allIds) {
      const b = beforeMap?.[id]
      const a = afterMap?.[id]
      if (b && !a) {
        addDiff(unexpectedDiffs, category, id, '__presence', 'present', 'missing', 'record disappeared')
        continue
      }
      if (!b && a) {
        const list = allowAdd.has(id) ? expectedDiffs : unexpectedDiffs
        addDiff(list, category, id, '__presence', 'missing', 'present', allowAdd.has(id) ? 'declared addition' : 'unexpected added record')
        continue
      }
      for (const field of fields) {
        if (stableJson(b[field]) !== stableJson(a[field])) {
          const isDeclared = allowMod.has(id)
          const list = isDeclared ? expectedDiffs : unexpectedDiffs
          addDiff(
            list,
            category,
            id,
            field,
            b[field],
            a[field],
            isDeclared ? 'declared modification' : `unexpected ${category} field mutation`
          )
        }
      }
    }
  }

  if (before.workingDb && after.workingDb) {
    // 1. Notes (by ID, strict field-level expected values; zero blanket note allowlists)
    const noteFields = [
      'folderId',
      'title',
      'contentSha256',
      'contentByteLength',
      'revision',
      'wordCount',
      'isPinned',
      'isFavorite',
      'isLocked',
      'isConflictCopy',
      'conflictSourceId',
      'isDeleted',
      'deletedAt',
      'isPurgedTombstone',
      'assetRefs',
      'assetRefCounts'
    ]
    const allNoteIds = Array.from(
      new Set([
        ...Object.keys(before.workingDb.notes || {}),
        ...Object.keys(after.workingDb.notes || {}),
        ...Object.keys(expectedNoteUpdates)
      ])
    ).sort()
    for (const id of allNoteIds) {
      const b = before.workingDb.notes?.[id]
      const a = after.workingDb.notes?.[id]
      const expUpdate = expectedNoteUpdates[id]
      if (b && !a) {
        addDiff(unexpectedDiffs, 'notes', id, '__presence', 'present', 'missing', 'note disappeared')
        continue
      }
      if (!b && a) {
        const list = allowAddedNoteIds.has(id) ? expectedDiffs : unexpectedDiffs
        addDiff(
          list,
          'notes',
          id,
          '__presence',
          'missing',
          'present',
          allowAddedNoteIds.has(id) ? 'declared added note' : 'unexpected added note'
        )
        continue
      }
      if (!b && !a && expUpdate) {
        addDiff(unexpectedDiffs, 'notes', id, '__presence', 'expected', 'missing', 'expected modified note missing')
        continue
      }
      for (const field of noteFields) {
        const hasExpectedField = Boolean(expUpdate && Object.prototype.hasOwnProperty.call(expUpdate, field))
        if (hasExpectedField) {
          const expectedVal = expUpdate[field]
          if (stableJson(a[field]) !== stableJson(expectedVal)) {
            addDiff(
              unexpectedDiffs,
              'notes',
              id,
              field,
              expectedVal,
              a[field],
              `expected ${field} did not match actual value after write`
            )
          } else if (stableJson(b[field]) !== stableJson(a[field])) {
            addDiff(expectedDiffs, 'notes', id, field, b[field], a[field], 'matched exact expected note update')
          }
        } else if (stableJson(b[field]) !== stableJson(a[field])) {
          addDiff(
            unexpectedDiffs,
            'notes',
            id,
            field,
            b[field],
            a[field],
            'unexpected notes field mutation'
          )
        }
      }
    }

    // Explicit purged tombstone non-resurrection check
    for (const [id, bNote] of Object.entries(before.workingDb.notes)) {
      if (bNote.isPurgedTombstone) {
        const aNote = after.workingDb.notes[id]
        if (!aNote || !aNote.isPurgedTombstone) {
          addDiff(
            unexpectedDiffs,
            'tombstones',
            id,
            'isPurgedTombstone',
            true,
            aNote ? aNote.isPurgedTombstone : 'missing',
            'permanently deleted note tombstone resurrected or vanished'
          )
        }
      }
    }

    // 2. Folders
    compareEntityMap('folders', before.workingDb.folders, after.workingDb.folders, [
      'name',
      'parentId',
      'sortOrder',
      'isDeleted'
    ])

    // 3. Tags & Note-Tag relations
    compareEntityMap('tags', before.workingDb.tags, after.workingDb.tags, ['name', 'color', 'isDeleted'])
    compareEntityMap('noteTags', before.workingDb.noteTags, after.workingDb.noteTags, ['isDeleted'])

    // 4. Attachments (existing immutable + expected additions MUST exist and match exact bytes/metadata)
    const allAttIds = Array.from(
      new Set([
        ...Object.keys(before.workingDb.attachments || {}),
        ...Object.keys(after.workingDb.attachments || {}),
        ...Object.keys(expectedAddedAttachments)
      ])
    ).sort()
    const attFields = [
      'relPath',
      'originalName',
      'storedSha256',
      'diskSha256',
      'diskReadable',
      'sizeBytes',
      'mimeType',
      'isDeleted'
    ]
    for (const id of allAttIds) {
      const b = before.workingDb.attachments?.[id]
      const a = after.workingDb.attachments?.[id]
      const expAdd = expectedAddedAttachments[id]
      if (b && !a) {
        addDiff(unexpectedDiffs, 'attachments', id, '__presence', 'present', 'missing', 'attachment disappeared')
        continue
      }
      if (!b && expAdd) {
        if (!a) {
          addDiff(unexpectedDiffs, 'attachments', id, '__presence', 'expected-added', 'missing', 'expected new attachment missing')
          continue
        }
        const checks = [
          ['relPath', expAdd.relPath, a.relPath],
          ['storedSha256', expAdd.sha256, a.storedSha256],
          ['diskSha256', expAdd.sha256, a.diskSha256],
          ['diskReadable', true, a.diskReadable],
          ['sizeBytes', expAdd.sizeBytes, a.sizeBytes],
          ['diskSizeBytes', expAdd.sizeBytes, a.diskSizeBytes],
          ['mimeType', expAdd.mimeType, a.mimeType],
          ['originalName', expAdd.originalName, a.originalName],
          ['isDeleted', 0, a.isDeleted]
        ]
        let allMatched = true
        for (const [f, expVal, actVal] of checks) {
          if (expVal !== undefined && stableJson(actVal) !== stableJson(expVal)) {
            allMatched = false
            addDiff(
              unexpectedDiffs,
              'attachments',
              id,
              f,
              expVal,
              actVal,
              `expected new attachment ${f} mismatch`
            )
          }
        }
        if (allMatched) {
          addDiff(expectedDiffs, 'attachments', id, '__presence', 'missing', 'present', 'matched exact expected added attachment')
        }
        continue
      }
      if (!b && a) {
        addDiff(unexpectedDiffs, 'attachments', id, '__presence', 'missing', 'present', 'unexpected added attachment')
        continue
      }
      for (const field of attFields) {
        if (stableJson(b[field]) !== stableJson(a[field])) {
          addDiff(unexpectedDiffs, 'attachments', id, field, b[field], a[field], 'unexpected attachments field mutation')
        }
      }
    }

    // Note-Attachment links (existing immutable + EVERY expected added link MUST exist with isDeleted=0)
    const allNaKeys = Array.from(
      new Set([
        ...Object.keys(before.workingDb.noteAttachments || {}),
        ...Object.keys(after.workingDb.noteAttachments || {}),
        ...Array.from(expectedAddedNoteAttachments)
      ])
    ).sort()
    for (const key of allNaKeys) {
      const b = before.workingDb.noteAttachments?.[key]
      const a = after.workingDb.noteAttachments?.[key]
      const isExpectedAdd = expectedAddedNoteAttachments.has(key)
      if (b && !a) {
        addDiff(unexpectedDiffs, 'noteAttachments', key, '__presence', 'present', 'missing', 'note_attachments link disappeared')
        continue
      }
      if (!b && isExpectedAdd) {
        if (!a) {
          addDiff(unexpectedDiffs, 'noteAttachments', key, '__presence', 'expected-added', 'missing', 'required new note_attachments relation missing')
        } else if (a.isDeleted !== 0) {
          addDiff(unexpectedDiffs, 'noteAttachments', key, 'isDeleted', 0, a.isDeleted, 'required new note_attachments relation marked deleted')
        } else {
          addDiff(expectedDiffs, 'noteAttachments', key, '__presence', 'missing', 'present', 'matched required new note_attachments relation')
        }
        continue
      }
      if (!b && a) {
        addDiff(unexpectedDiffs, 'noteAttachments', key, '__presence', 'missing', 'present', 'unexpected added note_attachments relation')
        continue
      }
      if (b.isDeleted !== a.isDeleted) {
        addDiff(unexpectedDiffs, 'noteAttachments', key, 'isDeleted', b.isDeleted, a.isDeleted, 'unexpected note_attachments isDeleted change')
      }
    }

    // 5. Reminders (note link, interval, paused, unexpired snooze, next trigger)
    compareEntityMap('reminders', before.workingDb.reminders, after.workingDb.reminders, [
      'title',
      'detail',
      'noteId',
      'mode',
      'remindAt',
      'repeatRule',
      'intervalMinutes',
      'intervalDays',
      'windowStartMin',
      'windowEndMin',
      'anchorAt',
      'isPaused',
      'snoozeUntil',
      'snoozeForOccurrence',
      'scheduleVersion',
      'lastFiredOccurrence',
      'priority',
      'sortOrder',
      'isDone',
      'doneAt',
      'notifiedAt',
      'isDeleted',
      'effectiveNextTrigger'
    ])

    // 6. Stable app_meta (schema_version, lock_password_hash digest, lock_password_hint, vault_id)
    const metaKeys = Array.from(
      new Set([...Object.keys(before.workingDb.appMeta), ...Object.keys(after.workingDb.appMeta)])
    ).sort()
    for (const key of metaKeys) {
      if (before.workingDb.appMeta[key] !== after.workingDb.appMeta[key]) {
        addDiff(
          unexpectedDiffs,
          'appMeta',
          key,
          'value',
          before.workingDb.appMeta[key],
          after.workingDb.appMeta[key],
          'unexpected app_meta change'
        )
      }
    }

    // Record volatile metadata deltas & enforce pending-snapshot syncState invariant (B7)
    if (stableJson(before.workingDb.volatileMeta) !== stableJson(after.workingDb.volatileMeta)) {
      runtimeDeltas.push({
        category: 'workingDb.volatileMeta',
        before: before.workingDb.volatileMeta,
        after: after.workingDb.volatileMeta
      })
    }
    const allowSnapshotVersionAdvance = Boolean(declaredChanges.allowSnapshotVersionAdvance)
    const bSync = before.workingDb.syncState
    const aSync = after.workingDb.syncState
    if (bSync && aSync) {
      if (!allowSnapshotVersionAdvance && bSync.lastSnapshotVersion !== aSync.lastSnapshotVersion) {
        addDiff(
          unexpectedDiffs,
          'workingDb.syncState',
          'last_snapshot_version',
          'lastSnapshotVersion',
          bSync.lastSnapshotVersion,
          aSync.lastSnapshotVersion,
          'last_snapshot_version changed unexpectedly without snapshot creation'
        )
      }
      if (!allowSnapshotVersionAdvance && bSync.hasUnsnapshottedChanges && !aSync.hasUnsnapshottedChanges) {
        addDiff(
          unexpectedDiffs,
          'workingDb.syncState',
          'hasUnsnapshottedChanges',
          'hasUnsnapshottedChanges',
          true,
          false,
          'pending snapshot flag was cleared without snapshotting working changes'
        )
      }
      if (aSync.workingDiffersFromSnapshot && !aSync.hasUnsnapshottedChanges) {
        addDiff(
          unexpectedDiffs,
          'workingDb.syncState',
          'pendingSnapshotInvariant',
          'hasUnsnapshottedChanges',
          true,
          false,
          'working DB differs from data/notes.sqlite yet data_version <= last_snapshot_version (non-forced snapshot would skip unsynchronized notes)'
        )
      }
    }
  }

  // 7. Full Snapshot DB (data/notes.sqlite) comparison across ALL tables & metadata (B6)
  if (compareSnapshotDb && before.snapshotDb) {
    if (!after.snapshotDb) {
      addDiff(unexpectedDiffs, 'snapshotDb', 'data/notes.sqlite', '__presence', 'present', 'missing', 'snapshot DB disappeared')
    } else {
      if (!after.snapshotDb.quickCheckOk) {
        addDiff(unexpectedDiffs, 'snapshotDb', 'data/notes.sqlite', 'quickCheckOk', true, false, 'snapshot DB failed quick_check')
      }
      for (const [id, note] of Object.entries(after.snapshotDb.notes)) {
        if (!note.isDeleted && !note.contentHashMatchesRecomputed) {
          addDiff(unexpectedDiffs, 'snapshotDb.notes', id, 'contentHashMatchesRecomputed', true, false,
            'snapshot content_hash does not match the original title and Markdown')
        }
      }
      compareEntityMap('snapshotDb.notes', before.snapshotDb.notes, after.snapshotDb.notes, [
        'folderId',
        'title',
        'contentSha256',
        'contentByteLength',
        'revision',
        'wordCount',
        'isPinned',
        'isFavorite',
        'isLocked',
        'isConflictCopy',
        'conflictSourceId',
        'isDeleted',
        'deletedAt',
        'isPurgedTombstone',
        'assetRefs'
      ])
      compareEntityMap('snapshotDb.folders', before.snapshotDb.folders, after.snapshotDb.folders, [
        'name',
        'parentId',
        'sortOrder',
        'isDeleted'
      ])
      compareEntityMap('snapshotDb.tags', before.snapshotDb.tags, after.snapshotDb.tags, [
        'name',
        'color',
        'isDeleted'
      ])
      compareEntityMap('snapshotDb.noteTags', before.snapshotDb.noteTags, after.snapshotDb.noteTags, [
        'isDeleted'
      ])
      compareEntityMap(
        'snapshotDb.attachments',
        before.snapshotDb.attachments,
        after.snapshotDb.attachments,
        ['relPath', 'originalName', 'storedSha256', 'mimeType', 'sizeBytes', 'isDeleted']
      )
      compareEntityMap(
        'snapshotDb.noteAttachments',
        before.snapshotDb.noteAttachments,
        after.snapshotDb.noteAttachments,
        ['isDeleted']
      )
      compareEntityMap('snapshotDb.reminders', before.snapshotDb.reminders, after.snapshotDb.reminders, [
        'title',
        'detail',
        'noteId',
        'mode',
        'remindAt',
        'repeatRule',
        'intervalMinutes',
        'intervalDays',
        'windowStartMin',
        'windowEndMin',
        'anchorAt',
        'isPaused',
        'snoozeUntil',
        'snoozeForOccurrence',
        'scheduleVersion',
        'lastFiredOccurrence',
        'priority',
        'sortOrder',
        'isDone',
        'doneAt',
        'notifiedAt',
        'isDeleted',
        'effectiveNextTrigger'
      ])
      const snapMetaKeys = Array.from(
        new Set([...Object.keys(before.snapshotDb.appMeta || {}), ...Object.keys(after.snapshotDb.appMeta || {})])
      ).sort()
      for (const k of snapMetaKeys) {
        if (before.snapshotDb.appMeta[k] !== after.snapshotDb.appMeta[k]) {
          addDiff(
            unexpectedDiffs,
            'snapshotDb.appMeta',
            k,
            'value',
            before.snapshotDb.appMeta[k],
            after.snapshotDb.appMeta[k],
            'unexpected snapshot app_meta change'
          )
        }
      }
    }
  }

  // 8. Full History DB (.local/history.sqlite) — exact per-row fields + missing & duplicate checks (B8, B9)
  if (before.historyDb?.exists) {
    if (!after.historyDb?.exists) {
      addDiff(unexpectedDiffs, 'historyDb', 'history.sqlite', '__presence', 'present', 'missing', 'history.sqlite missing')
    } else {
      const bVersById = before.historyDb.noteVersionsById || {}
      const aVersById = after.historyDb.noteVersionsById || {}
      const versionFields = ['noteId', 'title', 'contentSha256', 'wordCount', 'reason', 'createdAt']

      for (const [id, bVer] of Object.entries(bVersById)) {
        const aVer = aVersById[id]
        if (!aVer) {
          addDiff(unexpectedDiffs, 'history.noteVersions', bVer.noteId, `id:${id}`, bVer.contentSha256, 'missing', 'existing note_versions row lost')
          continue
        }
        for (const field of versionFields) {
          if (stableJson(bVer[field]) !== stableJson(aVer[field])) {
            addDiff(
              unexpectedDiffs,
              'history.noteVersions',
              bVer.noteId,
              field,
              bVer[field],
              aVer[field],
              `existing note_versions row id=${id} mutated (${field})`
            )
          }
        }
      }

      const addedVersionsByNote = {}
      const allowedVerNoteIds = new Set(expectedAddedNoteVersions?.allowedNoteIds || [])
      const maxVerPerNote = expectedAddedNoteVersions?.maxAddedPerNote ?? 1
      const allowedVerReasons = expectedAddedNoteVersions?.allowedReasons
        ? new Set(expectedAddedNoteVersions.allowedReasons)
        : new Set(['自动快照'])
      const expectedVerShaMap = expectedAddedNoteVersions?.expectedContentSha256ByNoteId || null

      for (const [id, aVer] of Object.entries(aVersById)) {
        if (bVersById[id]) continue
        const nid = aVer.noteId
        addedVersionsByNote[nid] = (addedVersionsByNote[nid] || 0) + 1
        const noteAllowed = Boolean(expectedAddedNoteVersions && allowedVerNoteIds.has(nid))
        const countOk = addedVersionsByNote[nid] <= maxVerPerNote
        const reasonOk = allowedVerReasons.has(aVer.reason)
        const shaOk =
          !expectedVerShaMap ||
          !expectedVerShaMap[nid] ||
          expectedVerShaMap[nid].includes(aVer.contentSha256)
        if (noteAllowed && countOk && reasonOk && shaOk) {
          addDiff(
            expectedDiffs,
            'history.noteVersions',
            nid,
            `id:${id}`,
            'missing',
            aVer.contentSha256,
            'matched declared edit auto-version'
          )
        } else {
          const reasons = []
          if (!noteAllowed) reasons.push('noteId not allowed')
          if (!countOk) reasons.push(`exceeds maxAddedPerNote(${maxVerPerNote})`)
          if (!reasonOk) reasons.push(`unexpected reason "${aVer.reason}"`)
          if (!shaOk) reasons.push('contentSha256 does not match expected body')
          addDiff(
            unexpectedDiffs,
            'history.noteVersions',
            nid,
            `id:${id}`,
            'missing',
            aVer.contentSha256,
            `unexpected extra note version (${reasons.join('; ')})`
          )
        }
      }

      if ((after.historyDb.duplicateNoteVersionCount ?? 0) > (before.historyDb.duplicateNoteVersionCount ?? 0)) {
        addDiff(
          unexpectedDiffs,
          'history.noteVersions',
          'duplicates',
          'duplicateNoteVersionCount',
          before.historyDb.duplicateNoteVersionCount ?? 0,
          after.historyDb.duplicateNoteVersionCount ?? 0,
          'duplicate note_versions rows introduced'
        )
      }

      const bLogsById = before.historyDb.syncLogsById || {}
      const aLogsById = after.historyDb.syncLogsById || {}
      const syncLogFields = ['status', 'commitHash', 'changedNotes', 'conflictCount', 'messageSha256', 'syncedAt']
      for (const [id, bLog] of Object.entries(bLogsById)) {
        const aLog = aLogsById[id]
        if (!aLog) {
          addDiff(unexpectedDiffs, 'history.syncLogs', `id:${id}`, '__presence', 'present', 'missing', 'existing sync_logs row lost')
          continue
        }
        for (const field of syncLogFields) {
          if (stableJson(bLog[field]) !== stableJson(aLog[field])) {
            addDiff(
              unexpectedDiffs,
              'history.syncLogs',
              `id:${id}`,
              field,
              bLog[field],
              aLog[field],
              `existing sync_logs row id=${id} mutated (${field})`
            )
          }
        }
      }
      for (const [id] of Object.entries(aLogsById)) {
        if (!bLogsById[id]) {
          const list = allowAdditionalSyncLogs ? expectedDiffs : unexpectedDiffs
          addDiff(
            list,
            'history.syncLogs',
            `id:${id}`,
            '__presence',
            'missing',
            'present',
            allowAdditionalSyncLogs ? 'declared additional sync log' : 'unexpected extra sync log'
          )
        }
      }
      if ((after.historyDb.duplicateSyncLogCount ?? 0) > (before.historyDb.duplicateSyncLogCount ?? 0)) {
        addDiff(
          unexpectedDiffs,
          'history.syncLogs',
          'duplicates',
          'duplicateSyncLogCount',
          before.historyDb.duplicateSyncLogCount ?? 0,
          after.historyDb.duplicateSyncLogCount ?? 0,
          'duplicate sync_logs rows introduced'
        )
      }
    }
  }

  // 9. Local vault artifacts: recovery drafts, AI conversations, backups (B4, B5 + legal 12-backup rotation)
  compareEntityMap(
    'local.recoveryDrafts',
    before.localArtifacts.recoveryDrafts,
    after.localArtifacts.recoveryDrafts,
    ['title', 'contentSha256', 'baseRevision', 'editSeq']
  )
  compareEntityMap(
    'local.aiConversations',
    before.localArtifacts.aiConversations,
    after.localArtifacts.aiConversations,
    ['title', 'noteId', 'pinned', 'messageCount', 'messagesSha256']
  )

  {
    const bBackups = before.localArtifacts.backupsByName || {}
    const aBackups = after.localArtifacts.backupsByName || {}
    const bList = before.localArtifacts.backups || []
    const aList = after.localArtifacts.backups || []
    const allowNewBackups = Boolean(declaredChanges.allowNewBackups)
    const keepCount =
      typeof declaredChanges.backupRotationKeepCount === 'number'
        ? declaredChanges.backupRotationKeepCount
        : 0

    const addedBackupNames = Object.keys(aBackups).filter((n) => !bBackups[n]).sort()
    const legallyEvictedNames = new Set()
    if (allowNewBackups && keepCount > 0 && addedBackupNames.length > 0) {
      const totalBeforePrune = bList.length + addedBackupNames.length
      if (totalBeforePrune > keepCount && aList.length === keepCount) {
        const evictCount = totalBeforePrune - keepCount
        const oldestFirst = [...bList].sort((x, y) =>
          x.mtimeMs !== y.mtimeMs ? x.mtimeMs - y.mtimeMs : x.fileName.localeCompare(y.fileName)
        )
        for (const item of oldestFirst.slice(0, evictCount)) {
          legallyEvictedNames.add(item.fileName)
        }
      }
    }

    for (const [name, bEntry] of Object.entries(bBackups)) {
      const aEntry = aBackups[name]
      if (!aEntry) {
        if (legallyEvictedNames.has(name)) {
          runtimeDeltas.push({
            category: 'local.backups.rotated',
            fileName: name,
            reason: `oldest backup legally pruned to keep ${keepCount}`
          })
        } else {
          addDiff(
            unexpectedDiffs,
            'local.backups',
            name,
            '__presence',
            'present',
            'missing',
            'existing local backup disappeared outside legal rotation'
          )
        }
        continue
      }
      if (!aEntry.quickCheckOk) {
        addDiff(unexpectedDiffs, 'local.backups', name, 'quickCheckOk', true, false, 'backup sqlite failed quick_check')
      }
      if (bEntry.businessDigest !== aEntry.businessDigest || bEntry.fileSha256 !== aEntry.fileSha256) {
        addDiff(
          unexpectedDiffs,
          'local.backups',
          name,
          'contentDigest',
          { business: shortHash(bEntry.businessDigest), file: shortHash(bEntry.fileSha256) },
          { business: shortHash(aEntry.businessDigest), file: shortHash(aEntry.fileSha256) },
          'existing backup content changed'
        )
      }
    }

    for (const name of addedBackupNames) {
      const aEntry = aBackups[name]
      if (!aEntry.quickCheckOk) {
        addDiff(unexpectedDiffs, 'local.backups', name, 'quickCheckOk', true, false, 'new backup sqlite failed quick_check')
      } else if (allowNewBackups) {
        runtimeDeltas.push({ category: 'local.backups.added', fileName: name, sizeBytes: aEntry.sizeBytes })
      } else {
        addDiff(
          unexpectedDiffs,
          'local.backups',
          name,
          '__presence',
          'missing',
          'present',
          'unexpected new local backup created'
        )
      }
    }
  }

  // Record WAL/SHM & search_fts.sqlite runtime deltas (normal volatile artifacts explained by control group)
  if (stableJson(before.localArtifacts.volatileFiles) !== stableJson(after.localArtifacts.volatileFiles)) {
    runtimeDeltas.push({
      category: 'local.wal_shm',
      before: before.localArtifacts.volatileFiles,
      after: after.localArtifacts.volatileFiles
    })
  }
  if (
    before.searchDb.sizeBytes !== after.searchDb.sizeBytes ||
    before.searchDb.mtimeMs !== after.searchDb.mtimeMs
  ) {
    runtimeDeltas.push({
      category: 'local.search_fts',
      beforeSize: before.searchDb.sizeBytes,
      afterSize: after.searchDb.sizeBytes,
      hasNotesFts: after.searchDb.hasNotesFts
    })
  }

  // 10. UserData (config, shortcuts, plugins, clipboard history & blobs, JSON draft)
  if (compareUserData) {
    const bCfg = before.userData.config || {}
    const aCfg = after.userData.config || {}
    for (const key of Array.from(new Set([...Object.keys(bCfg), ...Object.keys(aCfg)])).sort()) {
      if (stableJson(bCfg[key]) !== stableJson(aCfg[key])) {
        if (allowConfigFieldChanges.has(key)) {
          runtimeDeltas.push({
            category: 'userData.config',
            field: key,
            beforeDigest: shortHash(sha256Text(stableJson(bCfg[key]))),
            afterDigest: shortHash(sha256Text(stableJson(aCfg[key])))
          })
        } else {
          addDiff(unexpectedDiffs, 'userData.config', 'markvault-config.json', key, bCfg[key], aCfg[key], 'unexpected app config change')
        }
      }
    }

    if (before.userData.shortcuts || after.userData.shortcuts) {
      if (stableJson(before.userData.shortcuts) !== stableJson(after.userData.shortcuts)) {
        addDiff(
          unexpectedDiffs,
          'userData.shortcuts',
          'global-shortcuts.json',
          'shortcuts',
          before.userData.shortcuts,
          after.userData.shortcuts,
          'unexpected global shortcuts change'
        )
      }
    }

    if (before.userData.plugins || after.userData.plugins) {
      for (const field of ['order', 'states', 'installedOptionalBuiltins', 'installedManifests']) {
        if (stableJson(before.userData.plugins?.[field]) !== stableJson(after.userData.plugins?.[field])) {
          addDiff(
            unexpectedDiffs,
            'userData.plugins',
            'plugins',
            field,
            before.userData.plugins?.[field],
            after.userData.plugins?.[field],
            'unexpected plugin order/state/manifest change'
          )
        }
      }
    }

    if (before.userData.clipboardHistory || after.userData.clipboardHistory) {
      if (before.userData.clipboardHistory?.monitoring !== after.userData.clipboardHistory?.monitoring) {
        addDiff(
          unexpectedDiffs,
          'userData.clipboardHistory',
          'clipboard-history.json',
          'monitoring',
          before.userData.clipboardHistory?.monitoring,
          after.userData.clipboardHistory?.monitoring,
          'unexpected clipboard monitoring toggle'
        )
      }
      compareEntityMap(
        'userData.clipboardHistory',
        before.userData.clipboardHistory?.items || {},
        after.userData.clipboardHistory?.items || {},
        ['kind', 'pinned', 'fingerprint', 'valueSha256', 'diskBlobExists', 'diskBlobSha256', 'diskBlobBytes']
      )
    }

    if (stableJson(before.userData.jsonWorkbenchDraft) !== stableJson(after.userData.jsonWorkbenchDraft)) {
      addDiff(
        unexpectedDiffs,
        'userData.jsonWorkbenchDraft',
        'json-workbench-draft.json',
        'sha256',
        before.userData.jsonWorkbenchDraft,
        after.userData.jsonWorkbenchDraft,
        'unexpected JSON workbench draft change'
      )
    }

    // Screenshot preferences (B10)
    if (before.userData.screenshotConfig || after.userData.screenshotConfig) {
      const bSc = before.userData.screenshotConfig || {}
      const aSc = after.userData.screenshotConfig || {}
      for (const field of Array.from(new Set([...Object.keys(bSc), ...Object.keys(aSc)])).sort()) {
        if (stableJson(bSc[field]) !== stableJson(aSc[field])) {
          addDiff(
            unexpectedDiffs,
            'userData.screenshotConfig',
            'screenshot-config.json',
            field,
            bSc[field],
            aSc[field],
            'unexpected screenshot preference change'
          )
        }
      }
    }

    // Vaultless AI conversations in userData/ai-conversations.json (B11)
    compareEntityMap(
      'userData.vaultlessAiConversations',
      before.userData.vaultlessAiConversations || {},
      after.userData.vaultlessAiConversations || {},
      ['title', 'noteId', 'pinned', 'messageCount', 'messagesSha256']
    )
  }

  // 11. Renderer localStorage / web session partition checks (when captured)
  if (compareRendererUi) {
    const bLs = before.rendererUiState.localStorage || {}
    const aLs = after.rendererUiState.localStorage || {}
    for (const key of Array.from(new Set([...Object.keys(bLs), ...Object.keys(aLs)])).sort()) {
      if (bLs[key] !== aLs[key]) {
        if (allowLocalStorageKeyChanges.has(key)) {
          runtimeDeltas.push({
            category: 'renderer.localStorage',
            key,
            beforeDigest: shortHash(sha256Text(String(bLs[key] ?? ''))),
            afterDigest: shortHash(sha256Text(String(aLs[key] ?? '')))
          })
        } else {
          addDiff(unexpectedDiffs, 'renderer.localStorage', key, 'value', bLs[key], aLs[key], 'unexpected localStorage preference change')
        }
      }
    }
    if (
      before.rendererUiState.webToolPartitionCookie !== undefined &&
      before.rendererUiState.webToolPartitionCookie !== after.rendererUiState.webToolPartitionCookie
    ) {
      addDiff(
        unexpectedDiffs,
        'renderer.webSessionPartition',
        'persist:markvault-web-tools',
        'cookie',
        before.rendererUiState.webToolPartitionCookie,
        after.rendererUiState.webToolPartitionCookie,
        'web session partition state lost or altered'
      )
    }
  }

  const summaryCounts = {
    notesTotal: Object.keys(after.workingDb?.notes || {}).length,
    notesActive: Object.values(after.workingDb?.notes || {}).filter((n) => !n.isDeleted).length,
    notesTrash: Object.values(after.workingDb?.notes || {}).filter((n) => n.isDeleted && !n.isPurgedTombstone).length,
    notesPurgedTombstones: Object.values(after.workingDb?.notes || {}).filter((n) => n.isPurgedTombstone).length,
    folders: Object.keys(after.workingDb?.folders || {}).length,
    tags: Object.keys(after.workingDb?.tags || {}).length,
    attachments: Object.keys(after.workingDb?.attachments || {}).length,
    reminders: Object.keys(after.workingDb?.reminders || {}).length,
    noteVersions: after.historyDb?.noteVersionCount ?? 0,
    syncLogs: after.historyDb?.syncLogCount ?? 0,
    backups: after.localArtifacts?.backups?.length ?? 0,
    recoveryDrafts: Object.keys(after.localArtifacts?.recoveryDrafts || {}).length,
    aiConversations: Object.keys(after.localArtifacts?.aiConversations || {}).length,
    clipboardItems: after.userData?.clipboardHistory?.itemCount ?? 0,
    unexpectedDiffCount: unexpectedDiffs.length,
    expectedDiffCount: expectedDiffs.length,
    runtimeDeltaCount: runtimeDeltas.length
  }

  return {
    ok: unexpectedDiffs.length === 0,
    unexpectedDiffs,
    expectedDiffs,
    runtimeDeltas,
    summaryCounts
  }
}

module.exports = {
  sha256Text,
  sha256Bytes,
  shortHash,
  resolveCanonicalPath,
  assertInsideRoot,
  assertGitRemoteUrlIsolated,
  assertConfigPathsIsolated,
  assertGitRepoConfigIsolated,
  setTreeReadOnly,
  copyTreeWritable,
  cloneFixtureBundle,
  generateSyntheticPng,
  extractMarkdownAssetRefs,
  extractMarkdownAssetRefCounts,
  computeExpectedWordCount,
  readRawNoteFromVault,
  collectActiveNoteAssetRefs,
  validateApiWorkbenchLocalStorage,
  computeBuildManifest,
  sanitizePublicReport,
  assertExclusiveCompatReportTarget,
  writeExclusiveCompatReport,
  validatePhaseResult,
  captureCompatSnapshot,
  compareCompatSnapshots
}

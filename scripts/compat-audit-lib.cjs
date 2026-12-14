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
      fs.copyFileSync(srcPath, dstPath)
      fs.chmodSync(dstPath, 0o644)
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
 * Extract normalized `assets/...` references from raw Markdown content.
 */
function extractMarkdownAssetRefs(contentMd) {
  const refs = new Set()
  const text = String(contentMd || '')
  const re = /(?:vault-asset:\/\/vault\/)?(assets\/[^\s)"'<>`]+)/g
  let m
  while ((m = re.exec(text)) !== null) {
    const clean = m[1].replace(/[),.;]+$/, '')
    if (clean) refs.add(clean)
  }
  return Array.from(refs).sort()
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
        const assetRefs = extractMarkdownAssetRefs(contentMd)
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
    return { exists: false, quickCheckOk: false, noteVersions: {}, syncLogs: {}, noteVersionCount: 0, syncLogCount: 0 }
  }
  const db = new Database(historyDbPath, { readonly: true, fileMustExist: true })
  try {
    const quickCheck = db.pragma('quick_check').map((r) => Object.values(r)[0])
    const noteVersions = {}
    let noteVersionCount = 0
    if (safeTableExists(db, 'note_versions')) {
      const rows = db
        .prepare(
          `SELECT id, note_id, title, content_md, word_count, reason, created_at
           FROM note_versions ORDER BY id ASC`
        )
        .all()
      noteVersionCount = rows.length
      for (const r of rows) {
        const key = `${r.note_id}::${r.created_at}::${r.reason}::${sha256Text(r.content_md).slice(0, 12)}`
        noteVersions[key] = {
          noteId: r.note_id,
          title: r.title,
          contentSha256: sha256Text(r.content_md),
          wordCount: Number(r.word_count),
          reason: r.reason,
          createdAt: Number(r.created_at),
          occurrences: (noteVersions[key]?.occurrences ?? 0) + 1
        }
      }
    }

    const syncLogs = {}
    let syncLogCount = 0
    if (safeTableExists(db, 'sync_logs')) {
      const rows = db
        .prepare(
          `SELECT id, status, commit_hash, changed_notes, conflict_count, message, duration_ms, synced_at
           FROM sync_logs ORDER BY id ASC`
        )
        .all()
      syncLogCount = rows.length
      for (const r of rows) {
        const key = `${r.synced_at}::${r.status}::${r.commit_hash ?? ''}::${sha256Text(r.message).slice(0, 12)}`
        syncLogs[key] = {
          status: r.status,
          commitHash: r.commit_hash ?? null,
          changedNotes: Number(r.changed_notes),
          conflictCount: Number(r.conflict_count),
          messageSha256: sha256Text(r.message),
          syncedAt: Number(r.synced_at),
          occurrences: (syncLogs[key]?.occurrences ?? 0) + 1
        }
      }
    }

    return {
      exists: true,
      quickCheckOk: quickCheck.length > 0 && quickCheck.every((v) => v === 'ok'),
      noteVersions,
      syncLogs,
      noteVersionCount,
      syncLogCount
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

function readUserDataState(userDataDir, vaultDir, remoteGitDir) {
  const result = {
    config: null,
    shortcuts: null,
    plugins: null,
    clipboardHistory: null,
    jsonWorkbenchDraft: { exists: false, sha256: null, byteLength: 0 },
    screenshotConfig: null
  }

  // 1. markvault-config.json (sanitized, secrets represented only by presence/digest)
  const cfgPath = path.join(userDataDir, 'markvault-config.json')
  if (fs.existsSync(cfgPath)) {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
    const gitConfigs = {}
    for (const [k, v] of Object.entries(raw.vaultGitConfigs || {})) {
      const normKey = normalizePathForCompare(k, vaultDir, remoteGitDir)
      gitConfigs[normKey] = {
        remoteUrl: normalizePathForCompare(v?.remoteUrl ?? '', vaultDir, remoteGitDir),
        branch: v?.branch ?? 'main',
        authType: v?.authType ?? 'https_token',
        username: v?.username ?? '',
        hasEncryptedToken: Boolean(v?.encryptedToken),
        tokenEncryptedWithOs: Boolean(v?.tokenEncryptedWithOs),
        autoSyncEnabled: Boolean(v?.autoSyncEnabled),
        syncIntervalMinutes: v?.syncIntervalMinutes,
        debounceSeconds: v?.debounceSeconds,
        syncOnQuit: Boolean(v?.syncOnQuit),
        mirrorExportsMd: Boolean(v?.mirrorExportsMd)
      }
    }
    const aiProfiles = Array.isArray(raw.aiProfiles)
      ? raw.aiProfiles.map((p) => ({
          id: p.id,
          name: p.name,
          provider: p.provider,
          baseUrl: p.baseUrl,
          model: p.model,
          hasEncryptedApiKey: Boolean(p.encryptedApiKey),
          keyEncryptedWithOs: Boolean(p.keyEncryptedWithOs),
          temperature: p.temperature
        }))
      : []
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

  return result
}

function readLocalArtifactsState(vaultDir) {
  const localDir = path.join(vaultDir, '.local')
  const backupsDir = path.join(localDir, 'backups')

  const backups = []
  if (fs.existsSync(backupsDir)) {
    for (const name of fs.readdirSync(backupsDir).sort()) {
      if (!name.endsWith('.sqlite')) continue
      const full = path.join(backupsDir, name)
      const stat = fs.statSync(full)
      let ok = false
      try {
        const bdb = new Database(full, { readonly: true, fileMustExist: true })
        const res = bdb.pragma('quick_check').map((r) => Object.values(r)[0])
        ok = res.length > 0 && res.every((v) => v === 'ok')
        bdb.close()
      } catch {
        ok = false
      }
      backups.push({ fileName: name, sizeBytes: stat.size, quickCheckOk: ok })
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

  const aiConversations = {}
  const aiPath = path.join(localDir, 'ai-conversations.json')
  if (fs.existsSync(aiPath)) {
    const parsed = JSON.parse(fs.readFileSync(aiPath, 'utf8'))
    const list = Array.isArray(parsed.conversations) ? parsed.conversations : Array.isArray(parsed) ? parsed : []
    for (const c of list) {
      aiConversations[c.id] = {
        id: c.id,
        title: c.title,
        noteId: c.noteId ?? null,
        pinned: Boolean(c.pinned),
        messageCount: Array.isArray(c.messages) ? c.messages.length : 0,
        messagesSha256: sha256Text(JSON.stringify(c.messages || []))
      }
    }
  }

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
  if (typeof val === 'string' && /^[0-9a-f]{64}$/i.test(val)) {
    return shortHash(val)
  }
  if (field && field.toLowerCase().includes('sha256') && typeof val === 'string') {
    return shortHash(val)
  }
  if (Array.isArray(val)) return `[len=${val.length}:${val.slice(0, 4).join(',')}]`
  return val
}

/**
 * Deeply compare two snapshots by ID and recomputed SHA-256 digests.
 * Only diffs explicitly pre-declared in `declaredChanges` are permitted.
 * Never trusts counts or stored hashes alone.
 */
function compareCompatSnapshots(before, after, declaredChanges = {}) {
  const allowModifiedNoteIds = new Set(declaredChanges.allowModifiedNoteIds || [])
  const allowAddedNoteIds = new Set(declaredChanges.allowAddedNoteIds || [])
  const allowAddedAttachmentIds = new Set(declaredChanges.allowAddedAttachmentIds || [])
  const allowAddedNoteAttachmentKeys = new Set(declaredChanges.allowAddedNoteAttachmentKeys || [])
  const allowAdditionalNoteVersions = Boolean(declaredChanges.allowAdditionalNoteVersions)
  const allowAdditionalSyncLogs = Boolean(declaredChanges.allowAdditionalSyncLogs)
  const allowConfigFieldChanges = new Set(declaredChanges.allowConfigFieldChanges || [])
  const allowLocalStorageKeyChanges = new Set(declaredChanges.allowLocalStorageKeyChanges || [])
  const compareSnapshotDb = declaredChanges.compareSnapshotDb !== false
  const compareUserData = declaredChanges.compareUserData !== false && Boolean(before.userData && after.userData)
  const compareRendererUi = Boolean(before.rendererUiState && after.rendererUiState)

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
    // 1. Notes (by ID, recomputed contentSha256 + all business fields)
    compareEntityMap(
      'notes',
      before.workingDb.notes,
      after.workingDb.notes,
      [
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
      ],
      { allowModifiedIds: allowModifiedNoteIds, allowAddedIds: allowAddedNoteIds }
    )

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

    // 4. Attachments (with recomputed disk bytes SHA-256) & Note-Attachment relations
    compareEntityMap(
      'attachments',
      before.workingDb.attachments,
      after.workingDb.attachments,
      ['relPath', 'originalName', 'storedSha256', 'diskSha256', 'diskReadable', 'sizeBytes', 'mimeType', 'isDeleted'],
      { allowAddedIds: allowAddedAttachmentIds }
    )
    compareEntityMap(
      'noteAttachments',
      before.workingDb.noteAttachments,
      after.workingDb.noteAttachments,
      ['isDeleted'],
      { allowAddedIds: allowAddedNoteAttachmentKeys }
    )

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

    // Record volatile metadata deltas (data_version / last_snapshot_version)
    if (stableJson(before.workingDb.volatileMeta) !== stableJson(after.workingDb.volatileMeta)) {
      runtimeDeltas.push({
        category: 'workingDb.volatileMeta',
        before: before.workingDb.volatileMeta,
        after: after.workingDb.volatileMeta
      })
    }
  }

  // 7. Snapshot DB (data/notes.sqlite)
  if (compareSnapshotDb && before.snapshotDb) {
    if (!after.snapshotDb) {
      addDiff(unexpectedDiffs, 'snapshotDb', 'data/notes.sqlite', '__presence', 'present', 'missing', 'snapshot DB disappeared')
    } else {
      compareEntityMap(
        'snapshotDb.notes',
        before.snapshotDb.notes,
        after.snapshotDb.notes,
        ['title', 'contentSha256', 'isDeleted', 'deletedAt', 'isPurgedTombstone']
      )
    }
  }

  // 8. History DB (.local/history.sqlite) — zero missing or duplicated entries
  if (before.historyDb?.exists) {
    if (!after.historyDb?.exists) {
      addDiff(unexpectedDiffs, 'historyDb', 'history.sqlite', '__presence', 'present', 'missing', 'history.sqlite missing')
    } else {
      for (const [k, bVer] of Object.entries(before.historyDb.noteVersions)) {
        const aVer = after.historyDb.noteVersions[k]
        if (!aVer) {
          addDiff(unexpectedDiffs, 'history.noteVersions', bVer.noteId, k, bVer.contentSha256, 'missing', 'note version lost')
        } else if (aVer.occurrences !== bVer.occurrences || aVer.contentSha256 !== bVer.contentSha256) {
          addDiff(
            unexpectedDiffs,
            'history.noteVersions',
            bVer.noteId,
            k,
            { occ: bVer.occurrences, sha: shortHash(bVer.contentSha256) },
            { occ: aVer.occurrences, sha: shortHash(aVer.contentSha256) },
            'note version duplicated or altered'
          )
        }
      }
      for (const [k, aVer] of Object.entries(after.historyDb.noteVersions)) {
        if (!before.historyDb.noteVersions[k]) {
          const list = allowAdditionalNoteVersions ? expectedDiffs : unexpectedDiffs
          addDiff(
            list,
            'history.noteVersions',
            aVer.noteId,
            k,
            'missing',
            aVer.contentSha256,
            allowAdditionalNoteVersions ? 'declared edit auto-version' : 'unexpected extra note version'
          )
        }
      }

      for (const [k, bLog] of Object.entries(before.historyDb.syncLogs)) {
        const aLog = after.historyDb.syncLogs[k]
        if (!aLog) {
          addDiff(unexpectedDiffs, 'history.syncLogs', k, 'presence', 'present', 'missing', 'sync log lost')
        } else if (aLog.occurrences !== bLog.occurrences) {
          addDiff(
            unexpectedDiffs,
            'history.syncLogs',
            k,
            'occurrences',
            bLog.occurrences,
            aLog.occurrences,
            'sync log duplicated'
          )
        }
      }
      for (const [k] of Object.entries(after.historyDb.syncLogs)) {
        if (!before.historyDb.syncLogs[k]) {
          const list = allowAdditionalSyncLogs ? expectedDiffs : unexpectedDiffs
          addDiff(
            list,
            'history.syncLogs',
            k,
            'presence',
            'missing',
            'present',
            allowAdditionalSyncLogs ? 'declared additional sync log' : 'unexpected extra sync log'
          )
        }
      }
    }
  }

  // 9. Local vault artifacts: recovery drafts, AI conversations, backups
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

  if (
    stableJson(before.localArtifacts.backups.map((b) => b.fileName)) !==
    stableJson(after.localArtifacts.backups.map((b) => b.fileName))
  ) {
    runtimeDeltas.push({
      category: 'local.backups',
      beforeCount: before.localArtifacts.backups.length,
      afterCount: after.localArtifacts.backups.length,
      added: after.localArtifacts.backups
        .map((b) => b.fileName)
        .filter((n) => !before.localArtifacts.backups.some((x) => x.fileName === n))
    })
  }
  for (const b of after.localArtifacts.backups) {
    if (!b.quickCheckOk) {
      addDiff(unexpectedDiffs, 'local.backups', b.fileName, 'quickCheckOk', true, false, 'backup sqlite failed quick_check')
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
          runtimeDeltas.push({ category: 'userData.config', field: key, before: bCfg[key], after: aCfg[key] })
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
  }

  // 11. Renderer localStorage / web session partition checks (when captured)
  if (compareRendererUi) {
    const bLs = before.rendererUiState.localStorage || {}
    const aLs = after.rendererUiState.localStorage || {}
    for (const key of Array.from(new Set([...Object.keys(bLs), ...Object.keys(aLs)])).sort()) {
      if (bLs[key] !== aLs[key]) {
        if (allowLocalStorageKeyChanges.has(key)) {
          runtimeDeltas.push({ category: 'renderer.localStorage', key, before: bLs[key], after: aLs[key] })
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
  captureCompatSnapshot,
  compareCompatSnapshots
}

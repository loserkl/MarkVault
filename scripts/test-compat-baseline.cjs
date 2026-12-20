#!/usr/bin/env node
'use strict'

const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { fileURLToPath } = require('node:url')

const REPO_ROOT = path.resolve(__dirname, '..')
const DEFAULT_RELEASE_TAG = 'v0.2.3'
const DEFAULT_LEGACY_TAG = 'v0.2.2'
const DEFAULT_REPORT_DIR = path.join(REPO_ROOT, 'docs', 'qa', 'reports')
const SYNTH_AI_PROFILE_ID = 'profile-synth-step0'
const SYNTH_AI_MOCK_SECRET = 'mock-sk-step0-never-sent'
const SYNTH_VAULT_AI_CONV_ID = 'ai-conv-step0'
const SYNTH_VAULTLESS_AI_CONV_ID = 'ai-conv-vaultless-step0'
const EXPECTED_SCREENSHOT_CONFIG = {
  capturePinShortcut: 'Alt+Shift+S',
  hideMainWindow: false,
  keepInTrayOnClose: true
}
const SYNTH_API_ENV_NAME = 'SyntheticCompatEnv'
const SYNTH_API_BOOKMARK_NAME = '合成收藏请求'
const SYNTH_API_HISTORY_NAME = '合成历史请求'

// When invoked in plain Node on a host whose system Node ABI differs from Electron's ABI,
// transparently re-exec under Electron with ELECTRON_RUN_AS_NODE=1 (same pattern as run-tests.mjs).
if (!process.versions.electron && process.env.MARKVAULT_COMPAT_NODE_REEXEC !== '1') {
  try {
    require('better-sqlite3')
  } catch {
    const electronBin = require('electron')
    const res = spawnSync(electronBin, [__filename, ...process.argv.slice(2)], {
      stdio: 'inherit',
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        MARKVAULT_COMPAT_NODE_REEXEC: '1'
      }
    })
    process.exit(res.status ?? 1)
  }
}

const Database = require('better-sqlite3')
const {
  sha256Text,
  sha256Bytes,
  shortHash,
  resolveCanonicalPath,
  assertInsideRoot,
  assertConfigPathsIsolated,
  assertGitRepoConfigIsolated,
  setTreeReadOnly,
  cloneFixtureBundle,
  generateSyntheticPng,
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
} = require('./compat-audit-lib.cjs')

const EXPECTED_MOCK_SECRET_DIGEST = sha256Text(SYNTH_AI_MOCK_SECRET)

const VALID_FAULT_INJECTIONS = new Set([
  'a1-truncate-and-unpin',
  'a2-noop1-bad-asset',
  'a2-noop2-bad-clipboard',
  'a2-legacy-bad-asset',
  'a2-missing-phase-output',
  'a2-simulated-network-event',
  'c1-remove-api-envs'
])

function parseCliArgs(argv) {
  const opts = {
    releaseTag: DEFAULT_RELEASE_TAG,
    legacyTag: DEFAULT_LEGACY_TAG,
    reportDir: DEFAULT_REPORT_DIR,
    reportJsonPath: null,
    keepTempOnFail: false,
    skipVitest: false,
    injectFault: null,
    buildsDir: null
  }
  for (const arg of argv) {
    if (arg.startsWith('--release-tag=')) opts.releaseTag = arg.slice('--release-tag='.length)
    else if (arg.startsWith('--legacy-tag=')) opts.legacyTag = arg.slice('--legacy-tag='.length)
    else if (arg.startsWith('--report-dir=')) opts.reportDir = path.resolve(arg.slice('--report-dir='.length))
    else if (arg.startsWith('--report-json=')) opts.reportJsonPath = arg.slice('--report-json='.length)
    else if (arg === '--keep-temp-on-fail') opts.keepTempOnFail = true
    else if (arg === '--skip-vitest') opts.skipVitest = true
    else if (arg.startsWith('--builds-dir=')) opts.buildsDir = path.resolve(arg.slice('--builds-dir='.length))
    else if (arg.startsWith('--inject-fault=')) {
      const name = arg.slice('--inject-fault='.length)
      if (!VALID_FAULT_INJECTIONS.has(name)) {
        throw new Error(
          `Unknown --inject-fault="${name}". Valid values: ${Array.from(VALID_FAULT_INJECTIONS).join(', ')}`
        )
      }
      opts.injectFault = name
    }
  }
  return opts
}

function gitOut(args, cwd = REPO_ROOT) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
}

function checkProcess(result) {
  if (result.error) throw result.error
  if (result.status === 0) return
  const err = new Error(`Process failed: ${result.stdout || ''}\n${result.stderr || ''}`)
  err.name = 'ProcessError'
  err.status = result.status
  err.signal = result.signal
  throw err
}

function countOccurrences(haystack, needle) {
  if (!needle) return 0
  let count = 0
  let idx = 0
  while ((idx = haystack.indexOf(needle, idx)) !== -1) {
    count++
    idx += needle.length
  }
  return count
}

function fileSha256(filePath) {
  return sha256Bytes(fs.readFileSync(filePath))
}

/**
 * Export a committed Git tag via `git archive` into an isolated build directory inside `tempRoot`,
 * symlink repo `node_modules` (offline, zero npm install), and build its own independent `out/`.
 */
function buildGitTagIsolated(tagName, tempRoot) {
  const safeTag = tagName.replace(/[^A-Za-z0-9._-]/g, '_')
  const buildDir = path.join(tempRoot, 'builds', safeTag)
  assertInsideRoot(tempRoot, buildDir, `buildDir(${tagName})`)
  fs.mkdirSync(buildDir, { recursive: true })

  const tarBuf = execFileSync('git', ['archive', '--format=tar', tagName], {
    cwd: REPO_ROOT,
    maxBuffer: 128 * 1024 * 1024
  })
  const untar = spawnSync('tar', ['-xf', '-', '-C', buildDir], {
    input: tarBuf,
    stdio: ['pipe', 'inherit', 'inherit']
  })
  checkProcess(untar)

  return runIsolatedElectronViteBuild(buildDir, tagName)
}

const CANDIDATE_INPUTS = [
  'src', 'native', 'resources', 'package.json', 'electron.vite.config.ts',
  'tsconfig.json', 'tsconfig.node.json', 'tsconfig.web.json', 'tailwind.config.js', 'postcss.config.js'
]

function buildCacheDigest(releaseCommit, legacyCommit, electronVersion) {
  const inputs = [...CANDIDATE_INPUTS, 'package-lock.json'].map(rel => {
    const file = path.join(REPO_ROOT, rel)
    if (!fs.existsSync(file)) return [rel, null]
    return [rel, fs.statSync(file).isDirectory() ? computeBuildManifest(file).manifestSha256 : fileSha256(file)]
  })
  return sha256Text(JSON.stringify({
    releaseCommit, legacyCommit, inputs, electronVersion, node: process.version,
    platform: process.platform, arch: process.arch
  }))
}

/**
 * Copy the current candidate working tree (including uncommitted candidate edits in src/ etc.,
 * excluding .git, node_modules, out, dist, .idea, docs) into its own isolated build directory
 * inside `tempRoot` and build its own independent `out/`.
 */
function buildCandidateIsolated(tempRoot) {
  const buildDir = path.join(tempRoot, 'builds', 'candidate')
  assertInsideRoot(tempRoot, buildDir, 'buildDir(candidate)')
  fs.mkdirSync(buildDir, { recursive: true })

  for (const rel of CANDIDATE_INPUTS) {
    const srcPath = path.join(REPO_ROOT, rel)
    if (!fs.existsSync(srcPath)) continue
    const dstPath = path.join(buildDir, rel)
    fs.cpSync(srcPath, dstPath, { recursive: true })
  }

  return runIsolatedElectronViteBuild(buildDir, 'candidate')
}

function runIsolatedElectronViteBuild(buildDir, label) {
  const nmLink = path.join(buildDir, 'node_modules')
  if (!fs.existsSync(nmLink)) {
    fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), nmLink, 'dir')
  }
  const viteBin = path.join(REPO_ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'electron-vite.cmd' : 'electron-vite')
  const res = spawnSync(viteBin, ['build'], {
    cwd: buildDir,
    stdio: 'pipe',
    encoding: 'utf8',
    env: { ...process.env }
  })
  checkProcess(res)

  const outDir = path.join(buildDir, 'out')
  const mainEntry = path.join(outDir, 'main', 'index.js')
  const preloadEntry = path.join(outDir, 'preload', 'index.js')
  assert.ok(fs.existsSync(mainEntry), `Missing built main entry for ${label}: ${mainEntry}`)
  assert.ok(fs.existsSync(preloadEntry), `Missing built preload entry for ${label}: ${preloadEntry}`)
  const manifest = computeBuildManifest(outDir)
  assert.ok(manifest.fileCount > 0 && manifest.rendererFileCount > 0, `Incomplete out/ manifest for ${label}`)

  return {
    label,
    buildDir: resolveCanonicalPath(buildDir),
    outDir: resolveCanonicalPath(outDir),
    mainEntry: resolveCanonicalPath(mainEntry),
    mainSha256: fileSha256(mainEntry),
    preloadSha256: fileSha256(preloadEntry),
    manifest
  }
}

/**
 * Create a fresh, empty isolated bundle directory with pre-seeded safe offline/no-hotkey config.
 */
function createEmptyBundle({ tempRoot, name, deviceName, withBareRemote = true }) {
  const bundleDir = path.join(tempRoot, name)
  assertInsideRoot(tempRoot, bundleDir, `bundle(${name})`)
  const vaultDir = path.join(bundleDir, 'vault')
  const userDataDir = path.join(bundleDir, 'userData')
  const sessionDataDir = path.join(bundleDir, 'sessionData')
  const remoteGitDir = withBareRemote ? path.join(bundleDir, 'remote.git') : null

  fs.mkdirSync(vaultDir, { recursive: true })
  fs.mkdirSync(userDataDir, { recursive: true })
  fs.mkdirSync(sessionDataDir, { recursive: true })
  if (remoteGitDir) {
    fs.mkdirSync(remoteGitDir, { recursive: true })
    execFileSync('git', ['init', '--bare', '-b', 'main', remoteGitDir], { stdio: 'pipe' })
  }

  const canonicalVault = resolveCanonicalPath(vaultDir)
  fs.writeFileSync(
    path.join(userDataDir, 'markvault-config.json'),
    JSON.stringify(
      {
        currentVaultPath: canonicalVault,
        recentVaults: [canonicalVault],
        theme: 'light',
        deviceName,
        memoryPolicy: 'balanced',
        // Seed phases temporarily allow local-bare-git syncNow() (external network is still hard-blocked
        // by harness net.fetch & shell guards), then immediately lock strictOfflineMode: true before quit.
        privacyNetwork: { strictOfflineMode: false },
        updatePrefs: { autoCheckEnabled: false, customFeedUrl: '' },
        vaultGitConfigs: {}
      },
      null,
      2
    )
  )
  // Disable CGEventTap / high-priority shortcut daemon and background clipboard polling
  fs.writeFileSync(
    path.join(userDataDir, 'global-shortcuts.json'),
    JSON.stringify({ version: 1, highPriorityEnabled: false, items: {} }, null, 2)
  )
  fs.writeFileSync(
    path.join(userDataDir, 'clipboard-history.json'),
    JSON.stringify({ version: 1, monitoring: false, items: [] }, null, 2)
  )

  assertConfigPathsIsolated(tempRoot, userDataDir)
  return {
    rootDir: resolveCanonicalPath(tempRoot),
    bundleDir: resolveCanonicalPath(bundleDir),
    vaultDir: canonicalVault,
    userDataDir: resolveCanonicalPath(userDataDir),
    sessionDataDir: resolveCanonicalPath(sessionDataDir),
    remoteGitDir: remoteGitDir ? resolveCanonicalPath(remoteGitDir) : null
  }
}

function resolvePrebuiltTree(buildsRoot, safeName, label) {
  const buildDir = path.join(buildsRoot, safeName)
  const outDir = path.join(buildDir, 'out')
  const mainEntry = path.join(outDir, 'main', 'index.js')
  const preloadEntry = path.join(outDir, 'preload', 'index.js')
  if (!fs.existsSync(mainEntry) || !fs.existsSync(preloadEntry)) return null
  const manifest = computeBuildManifest(outDir)
  if (!(manifest.fileCount > 0 && manifest.rendererFileCount > 0)) return null
  return {
    label,
    buildDir: resolveCanonicalPath(buildDir),
    outDir: resolveCanonicalPath(outDir),
    mainEntry: resolveCanonicalPath(mainEntry),
    mainSha256: fileSha256(mainEntry),
    preloadSha256: fileSha256(preloadEntry),
    manifest
  }
}

function runElectronPhase({ tempRoot, buildsRoot, build, bundle, phase, payload = {} }) {
  assertInsideRoot(buildsRoot || tempRoot, build.mainEntry, 'build.mainEntry')
  assertInsideRoot(tempRoot, bundle.vaultDir, 'bundle.vaultDir')
  assertInsideRoot(tempRoot, bundle.userDataDir, 'bundle.userDataDir')
  assertInsideRoot(tempRoot, bundle.sessionDataDir, 'bundle.sessionDataDir')
  if (bundle.remoteGitDir) {
    assertInsideRoot(tempRoot, bundle.remoteGitDir, 'bundle.remoteGitDir')
  }
  assertConfigPathsIsolated(tempRoot, bundle.userDataDir)
  assertGitRepoConfigIsolated(tempRoot, bundle.vaultDir)

  const stateFile = path.join(
    tempRoot,
    'phase-state',
    `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${phase}.json`
  )
  assertInsideRoot(tempRoot, stateFile, 'stateFile')
  fs.mkdirSync(path.dirname(stateFile), { recursive: true })
  fs.writeFileSync(stateFile, JSON.stringify({ input: payload, output: null }, null, 2))

  const updatesDir = path.join(bundle.userDataDir, 'updates')
  assertInsideRoot(tempRoot, updatesDir, 'updatesDir')

  const env = {
    ...process.env,
    MARKVAULT_COMPAT_CHILD: '1',
    MARKVAULT_COMPAT_TEMP_ROOT: resolveCanonicalPath(tempRoot),
    MARKVAULT_COMPAT_BUILDS_ROOT: resolveCanonicalPath(buildsRoot || tempRoot),
    MARKVAULT_COMPAT_ENTRY: build.mainEntry,
    MARKVAULT_COMPAT_USER_DATA: bundle.userDataDir,
    MARKVAULT_COMPAT_SESSION_DATA: bundle.sessionDataDir,
    MARKVAULT_COMPAT_VAULT: bundle.vaultDir,
    MARKVAULT_COMPAT_REMOTE_GIT: bundle.remoteGitDir || '',
    MARKVAULT_COMPAT_PHASE: phase,
    MARKVAULT_COMPAT_STATE: stateFile,
    MARKVAULT_HOT_UPDATES_DIR: updatesDir
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL

  const electronBin = require('electron')
  const result = spawnSync(electronBin, [__filename], {
    env,
    stdio: 'inherit',
    timeout: 90_000
  })
  checkProcess(result)

  assertConfigPathsIsolated(tempRoot, bundle.userDataDir)
  assertGitRepoConfigIsolated(tempRoot, bundle.vaultDir)
  const finalState = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  return finalState.output
}

function failWithDetails(phase, buildLabel, id, field, reason, details = null) {
  const err = new Error(
    `[COMPAT CHECK FAILED] phase=${phase} build=${buildLabel} id=${id} field=${field}: ${reason}`
  )
  err.phaseFailure = {
    phase,
    build: buildLabel,
    id,
    field,
    reason,
    ...(details ? { details } : {})
  }
  throw err
}

function assertCompareOk(phase, buildLabel, compareRes) {
  if (compareRes.ok) return
  const first = compareRes.unexpectedDiffs[0] || {
    category: 'unknown',
    id: 'unknown',
    field: 'unknown',
    reason: 'unexpected diff'
  }
  failWithDetails(
    phase,
    buildLabel,
    first.id,
    `${first.category}.${first.field}`,
    `${first.reason} (total unexpectedDiffs=${compareRes.unexpectedDiffs.length})`,
    compareRes.unexpectedDiffs
  )
}

function runParent() {
  let opts = {}
  let tempRoot
  const frozenDirs = []
  let failed = false
  let stage
  const mark = (phase, build = 'harness', field = 'validation') => {
    stage = { phase, build, id: phase, field }
  }

  try {
    mark('preflight')
    opts = parseCliArgs(process.argv.slice(2))
    const nodeMajor = Number.parseInt(process.versions.node.split('.')[0], 10)
    assert.ok(nodeMajor >= 22, `Step 0 requires Node 22+, found ${process.version}`)
    if (opts.reportJsonPath) {
      assertExclusiveCompatReportTarget(opts.reportDir, opts.reportJsonPath)
    }

    mark('resolve_candidate', 'candidate', 'git')
    const gitStatusShort = gitOut(['status', '--short'])
    const headCommit = gitOut(['rev-parse', '--short', 'HEAD'])
    const headCommitFull = gitOut(['rev-parse', 'HEAD'])
    mark('resolve_release', opts.releaseTag, 'git')
    const releaseCommit = gitOut(['rev-parse', '--verify', `${opts.releaseTag}^{commit}`])
    const candidateDiffStat = gitOut(['diff', '--stat', opts.releaseTag])
    mark('resolve_legacy', opts.legacyTag, 'git')
    const legacyCommit = gitOut(['rev-parse', '--verify', `${opts.legacyTag}^{commit}`])
    mark('prepare_workspace')
    const electronPkgVersion = require('electron/package.json').version
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-compat-step0-'))

    console.log(`[Compat Step 0] Isolated temp root: ${tempRoot}`)
    if (opts.injectFault) {
      console.log(`[Compat Step 0] Fault injection mode (isolated synthetic copy ONLY): ${opts.injectFault}`)
    }
    console.log(
      `[Compat Step 0] Env: Node ${process.version} | Electron ${electronPkgVersion} | ${process.platform} ${process.arch} | HEAD=${headCommit} | release=${opts.releaseTag}(${releaseCommit}) | legacy=${opts.legacyTag}(${legacyCommit})`
    )

    // Cache reuse is valid only for the same source inputs AND the same built artifacts.
    const buildsRoot = opts.buildsDir || tempRoot
    const trees = path.join(buildsRoot, 'builds')
    const stamp = path.join(buildsRoot, 'compat-builds.sha256')
    const reuse = opts.buildsDir && fs.existsSync(trees)
    mark('build_cache')
    const digest = () => buildCacheDigest(releaseCommit, legacyCommit, electronPkgVersion)
    const inputDigest = opts.buildsDir && digest()
    const rejectCache = () => failWithDetails('build_cache', 'harness', 'builds', 'manifest',
      'Missing, stale or changed build cache. Use a fresh --builds-dir.')
    if (reuse && !fs.existsSync(stamp)) rejectCache()
    console.log(`[Compat Step 0] ${reuse ? 'Checking prebuilt' : 'Building'} isolated out/ trees...`)
    const build = label => {
      mark(reuse ? 'build_cache' : 'build', label, reuse ? 'manifest' : 'electron-vite')
      if (reuse) {
        const cached = resolvePrebuiltTree(trees, label.replace(/[^A-Za-z0-9._-]/g, '_'), label)
        if (!cached) rejectCache()
        return cached
      }
      return label === 'candidate' ? buildCandidateIsolated(buildsRoot) : buildGitTagIsolated(label, buildsRoot)
    }
    const buildRelease = build(opts.releaseTag)
    const buildLegacy = build(opts.legacyTag)
    const buildCandidate = build('candidate')
    mark('validate_builds')
    if (opts.buildsDir) {
      const manifests = [buildRelease, buildLegacy, buildCandidate].map(b => b.manifest.manifestSha256)
      const expected = sha256Text(JSON.stringify([inputDigest, ...manifests]))
      if (reuse) {
        if (fs.readFileSync(stamp, 'utf8') !== expected) rejectCache()
      } else {
        if (digest() !== inputDigest) rejectCache()
        fs.writeFileSync(stamp, expected, { flag: 'wx' })
      }
    }
    const execPhase = params => {
      mark(params.phase, params.build.label, 'electron')
      const output = runElectronPhase({ ...params, buildsRoot })
      mark(params.phase, params.build.label)
      return output
    }

    assert.notEqual(buildRelease.outDir, buildCandidate.outDir)
    assert.notEqual(buildLegacy.outDir, buildCandidate.outDir)
    assert.notEqual(buildRelease.outDir, buildLegacy.outDir)

    const candidateEqualsRelease =
      buildCandidate.manifest.manifestSha256 === buildRelease.manifest.manifestSha256

    // 0.2 Seed rich master fixture using REAL v0.2.3
    console.log(`[Compat Step 0] Seeding rich master fixture using real ${opts.releaseTag}...`)
    mark('seed_v023', buildRelease.label, 'fixture')
    const masterV023 = createEmptyBundle({
      tempRoot,
      name: 'master-v023',
      deviceName: 'CompatMaster-v023',
      withBareRemote: true
    })
    const seededV023 = execPhase({
      tempRoot,
      build: buildRelease,
      bundle: masterV023,
      phase: 'seed_v023'
    })
    validatePhaseResult('seed_v023', buildRelease.label, seededV023, {
      expectedWebToolPartitionCookie: 'persisted-ok-2026',
      requireApiWorkbenchStorage: true,
      requireApiWorkbenchAppReadback: true,
      expectedScreenshotConfig: EXPECTED_SCREENSHOT_CONFIG,
      expectedScreenshotHistoryCount: 1,
      expectedMockSecretDigest: EXPECTED_MOCK_SECRET_DIGEST,
      expectedVaultAiConversationIds: [SYNTH_VAULT_AI_CONV_ID]
    })
    assert.equal(
      seededV023.screenshotSessionCaptureOk,
      true,
      'In-session screenshot history capture & renderer decode must succeed during seed_v023'
    )
    assert.equal(
      seededV023.vaultlessAiIsolationOk,
      true,
      'Vaultless AI conversation must be isolated from vault AI conversations'
    )

    const masterV023Snapshot = captureCompatSnapshot(masterV023, {
      rendererUiState: seededV023.rendererUiState
    })
    const masterRawA = readRawNoteFromVault(masterV023.vaultDir, seededV023.ids.sameAId)
    const masterRawB = readRawNoteFromVault(masterV023.vaultDir, seededV023.ids.sameBId)
    const masterRawScratch = readRawNoteFromVault(masterV023.vaultDir, seededV023.ids.scratchNoteId)
    assert.ok(masterRawA && masterRawB && masterRawScratch, 'Master raw notes missing for independent expectation derivation')
    const masterV023ActiveAssets = collectActiveNoteAssetRefs(masterV023Snapshot)
    const masterV023ClipSha =
      masterV023Snapshot.userData.clipboardHistory.items[seededV023.ids.clipboardImageId]?.diskBlobSha256
    assert.ok(masterV023ClipSha, 'Persisted clipboard image disk blob SHA-256 missing in master v0.2.3')

    // Verify working-only unsynchronized note is present in working.sqlite and ABSENT from data/notes.sqlite
    assert.ok(
      masterV023Snapshot.workingDb.notes[seededV023.ids.workingOnlyNoteId],
      'Working-only note missing from working.sqlite after clean quit'
    )
    assert.equal(
      masterV023Snapshot.snapshotDb.notes[seededV023.ids.workingOnlyNoteId],
      undefined,
      'Working-only note unexpectedly entered data/notes.sqlite snapshot'
    )
    assert.equal(
      masterV023Snapshot.workingDb.notes[seededV023.ids.purgedNoteId].isPurgedTombstone,
      true,
      'Purged note must be a tombstone (is_deleted=1, deleted_at=null)'
    )
    assert.equal(
      masterV023Snapshot.workingDb.notes[seededV023.ids.trashNoteId].isDeleted,
      1,
      'Trash note must be soft-deleted'
    )
    assert.ok(
      masterV023Snapshot.workingDb.notes[seededV023.ids.trashNoteId].deletedAt !== null,
      'Trash note must keep non-null deleted_at'
    )
    assert.equal(
      masterV023Snapshot.workingDb.notes[seededV023.ids.sameAId].title,
      masterV023Snapshot.workingDb.notes[seededV023.ids.sameBId].title,
      'Sample must include two same-title notes'
    )
    assert.notEqual(
      seededV023.ids.sameAId,
      seededV023.ids.sameBId,
      'Same-title notes must have distinct IDs'
    )
    assert.equal(
      masterV023Snapshot.workingDb.notes[seededV023.ids.lockedNoteId].isLocked,
      1,
      'Locked note must be locked'
    )
    assert.equal(
      masterV023Snapshot.workingDb.notes[seededV023.ids.conflictCopyId].conflictSourceId,
      seededV023.ids.conflictBaseId,
      'Conflict copy must retain conflict_source_id'
    )
    assert.equal(
      masterV023Snapshot.workingDb.reminders[seededV023.ids.remPausedId].isPaused,
      1,
      'Paused reminder must be paused'
    )
    assert.ok(
      masterV023Snapshot.workingDb.reminders[seededV023.ids.remSnoozedId].snoozeUntil > Date.now(),
      'Snoozed reminder must have unexpired future snooze_until'
    )
    assert.ok(
      masterV023Snapshot.historyDb.noteVersionCount >= 1 &&
        masterV023Snapshot.historyDb.syncLogCount >= 1,
      'History DB must contain manual note version and sync log'
    )
    assert.ok(
      masterV023Snapshot.userData.clipboardHistory.items[seededV023.ids.clipboardImageId]?.diskBlobExists,
      'Seeded clipboard history image must have persisted disk blob'
    )
    assert.deepEqual(
      masterV023Snapshot.userData.screenshotConfig,
      EXPECTED_SCREENSHOT_CONFIG,
      'Seeded screenshot-config.json must match expected synthetic screenshot preferences'
    )
    assert.equal(
      masterV023Snapshot.localArtifacts.aiConversations[SYNTH_VAULT_AI_CONV_ID]?.noteId,
      seededV023.ids.sameAId,
      'Vault AI conversation must be linked to sameA note in vault/.local/ai-conversations.json'
    )
    assert.equal(
      masterV023Snapshot.localArtifacts.aiConversations[SYNTH_VAULTLESS_AI_CONV_ID],
      undefined,
      'Vaultless AI conversation must NOT appear in vault/.local/ai-conversations.json'
    )
    assert.equal(
      masterV023Snapshot.userData.vaultlessAiConversations[SYNTH_VAULTLESS_AI_CONV_ID]?.noteId,
      null,
      'Vaultless AI conversation must exist in userData/ai-conversations.json with noteId=null'
    )
    assert.equal(
      masterV023Snapshot.userData.vaultlessAiConversations[SYNTH_VAULT_AI_CONV_ID],
      undefined,
      'Vault AI conversation must NOT appear in userData/ai-conversations.json'
    )
    const seededAiProfile = masterV023Snapshot.userData.config.aiProfiles.find(
      (p) => p.id === SYNTH_AI_PROFILE_ID
    )
    assert.ok(
      seededAiProfile &&
        seededAiProfile.apiKeyMockReadable === true &&
        seededAiProfile.apiKeyDecryptedDigest === EXPECTED_MOCK_SECRET_DIGEST,
      'Seeded synthetic AI profile credential must be mock-readable with exact expected digest'
    )

    // Freeze master-v023 read-only before cloning any control/experiment copies
    setTreeReadOnly(masterV023.bundleDir, true)
    frozenDirs.push(masterV023.bundleDir)

    mark('comparator_self_check')
    // 0.3 Row 6 (RUN FIRST): Self-check comparator mutation detection on one-off clones
    console.log('[Compat Step 0] Running comparator self-check (swap same-title bodies + missing attachment)...')
    const selfCheckSwapBundle = cloneFixtureBundle({
      sourceBundle: masterV023,
      targetBundleDir: path.join(tempRoot, 'selfcheck-swap'),
      rootDir: tempRoot
    })
    {
      const conn = new Database(path.join(selfCheckSwapBundle.vaultDir, '.local', 'working.sqlite'))
      try {
        const a = conn
          .prepare(`SELECT content_md, summary, content_hash, word_count FROM notes WHERE id = ?`)
          .get(seededV023.ids.sameAId)
        const b = conn
          .prepare(`SELECT content_md, summary, content_hash, word_count FROM notes WHERE id = ?`)
          .get(seededV023.ids.sameBId)
        const upd = conn.prepare(
          `UPDATE notes SET content_md = ?, summary = ?, content_hash = ?, word_count = ? WHERE id = ?`
        )
        conn.transaction(() => {
          upd.run(b.content_md, b.summary, b.content_hash, b.word_count, seededV023.ids.sameAId)
          upd.run(a.content_md, a.summary, a.content_hash, a.word_count, seededV023.ids.sameBId)
        })()
      } finally {
        conn.close()
      }
    }
    const swapSnap = captureCompatSnapshot(selfCheckSwapBundle)
    const swapCompare = compareCompatSnapshots(masterV023Snapshot, swapSnap, {})
    assert.equal(swapCompare.ok, false, 'Self-check swap MUST fail comparator')
    const swapDetectedIds = swapCompare.unexpectedDiffs
      .filter((d) => d.category === 'notes' && d.field === 'contentSha256')
      .map((d) => d.id)
      .sort()
    assert.deepEqual(
      swapDetectedIds,
      [seededV023.ids.sameAId, seededV023.ids.sameBId].sort(),
      'Self-check swap MUST pinpoint BOTH swapped note IDs even though counts match'
    )

    const selfCheckMissingAttBundle = cloneFixtureBundle({
      sourceBundle: masterV023,
      targetBundleDir: path.join(tempRoot, 'selfcheck-missing-att'),
      rootDir: tempRoot
    })
    fs.unlinkSync(path.join(selfCheckMissingAttBundle.vaultDir, seededV023.ids.att1RelPath))
    const missingAttSnap = captureCompatSnapshot(selfCheckMissingAttBundle)
    const missingAttCompare = compareCompatSnapshots(masterV023Snapshot, missingAttSnap, {})
    assert.equal(missingAttCompare.ok, false, 'Self-check missing attachment MUST fail comparator')
    assert.ok(
      missingAttCompare.unexpectedDiffs.some(
        (d) =>
          d.category === 'attachments' &&
          d.id === seededV023.ids.att1Id &&
          d.field === 'diskReadable'
      ),
      'Self-check missing attachment MUST pinpoint exact attachment ID'
    )

    // 0.2 Seed legacy v0.2.2 master sample using REAL v0.2.2
    console.log(`[Compat Step 0] Seeding legacy sample using real ${opts.legacyTag}...`)
    mark('seed_v022', buildLegacy.label, 'fixture')
    const masterV022 = createEmptyBundle({
      tempRoot,
      name: 'master-v022',
      deviceName: 'CompatLegacy-v022',
      withBareRemote: true
    })
    const seededV022 = execPhase({
      tempRoot,
      build: buildLegacy,
      bundle: masterV022,
      phase: 'seed_v022'
    })
    validatePhaseResult('seed_v022', buildLegacy.label, seededV022, {
      expectedWebToolPartitionCookie: 'persisted-ok-2026'
    })
    const masterV022Snapshot = captureCompatSnapshot(masterV022, {
      rendererUiState: seededV022.rendererUiState
    })
    const masterV022ActiveAssets = collectActiveNoteAssetRefs(masterV022Snapshot)
    const masterV022ClipSha =
      masterV022Snapshot.userData.clipboardHistory.items[seededV022.ids.clipboardImageId]?.diskBlobSha256
    assert.ok(masterV022ClipSha, 'Persisted clipboard image disk blob SHA-256 missing in master v0.2.2')
    assert.ok(masterV022Snapshot.workingDb.notes[seededV022.ids.workingOnlyNoteId])
    assert.equal(masterV022Snapshot.snapshotDb.notes[seededV022.ids.workingOnlyNoteId], undefined)
    setTreeReadOnly(masterV022.bundleDir, true)
    frozenDirs.push(masterV022.bundleDir)

    // 0.3 Row 1: Control Group (Release v0.2.3 reopen -> no-op check -> edit -> quit -> reopen)
    console.log(`[Compat Step 0] Running Control Group with ${opts.releaseTag}...`)
    const controlBundle = cloneFixtureBundle({
      sourceBundle: masterV023,
      targetBundleDir: path.join(tempRoot, 'control-v023'),
      rootDir: tempRoot
    })
    const controlNoopOut1 = execPhase({
      tempRoot,
      build: buildRelease,
      bundle: controlBundle,
      phase: 'noop_inspect',
      payload: {
        ids: seededV023.ids,
        assetRelPaths: masterV023ActiveAssets,
        clipboardImageId: seededV023.ids.clipboardImageId,
        verifyApiClientReadback: true,
        checkC2State: true
      }
    })
    validatePhaseResult('control_noop_1', buildRelease.label, controlNoopOut1, {
      expectedAssetRelPaths: masterV023ActiveAssets,
      expectedClipboardImageId: seededV023.ids.clipboardImageId,
      expectedClipboardImageSha256: masterV023ClipSha,
      expectedWebToolPartitionCookie: 'persisted-ok-2026',
      requireApiWorkbenchStorage: true,
      requireApiWorkbenchAppReadback: true,
      expectedScreenshotConfig: EXPECTED_SCREENSHOT_CONFIG,
      expectedScreenshotHistoryCount: 0,
      expectedMockSecretDigest: EXPECTED_MOCK_SECRET_DIGEST,
      expectedVaultAiConversationIds: [SYNTH_VAULT_AI_CONV_ID]
    })
    const controlNoopOut2 = execPhase({
      tempRoot,
      build: buildRelease,
      bundle: controlBundle,
      phase: 'noop_inspect',
      payload: {
        ids: seededV023.ids,
        assetRelPaths: masterV023ActiveAssets,
        clipboardImageId: seededV023.ids.clipboardImageId,
        checkC2State: true
      }
    })
    validatePhaseResult('control_noop_2', buildRelease.label, controlNoopOut2, {
      expectedAssetRelPaths: masterV023ActiveAssets,
      expectedClipboardImageId: seededV023.ids.clipboardImageId,
      expectedClipboardImageSha256: masterV023ClipSha,
      expectedWebToolPartitionCookie: 'persisted-ok-2026',
      requireApiWorkbenchStorage: true,
      expectedScreenshotConfig: EXPECTED_SCREENSHOT_CONFIG,
      expectedScreenshotHistoryCount: 0,
      expectedMockSecretDigest: EXPECTED_MOCK_SECRET_DIGEST,
      expectedVaultAiConversationIds: [SYNTH_VAULT_AI_CONV_ID]
    })
    const controlNoopSnap = captureCompatSnapshot(controlBundle, {
      rendererUiState: controlNoopOut2.rendererUiState
    })
    const controlNoopCompare = compareCompatSnapshots(masterV023Snapshot, controlNoopSnap, {})
    assertCompareOk('control_noop', buildRelease.label, controlNoopCompare)

    const controlMarker = '[CONTROL_V023_EDIT_MARKER_2026]'
    const expectedControlBodyA = `${masterRawA.contentMd}\n\n${controlMarker}`
    const expectedControlShaA = sha256Text(expectedControlBodyA)
    const expectedControlBytesA = Buffer.byteLength(expectedControlBodyA, 'utf8')
    const controlEditOut = execPhase({
      tempRoot,
      build: buildRelease,
      bundle: controlBundle,
      phase: 'append_marker',
      payload: {
        noteId: seededV023.ids.sameAId,
        marker: controlMarker,
        attachNewPng: false
      }
    })
    validatePhaseResult('control_edit', buildRelease.label, controlEditOut, {})

    const controlReopenOut = execPhase({
      tempRoot,
      build: buildRelease,
      bundle: controlBundle,
      phase: 'verify_markers_and_assets',
      payload: {
        checks: [
          {
            noteId: seededV023.ids.sameAId,
            mustContainOnce: [controlMarker],
            mustNotContain: [],
            expectedSha256: expectedControlShaA,
            expectedByteLength: expectedControlBytesA
          }
        ],
        assetRelPaths: masterV023ActiveAssets,
        clipboardImageId: seededV023.ids.clipboardImageId
      }
    })
    validatePhaseResult('control_reopen', buildRelease.label, controlReopenOut, {
      expectedAssetRelPaths: masterV023ActiveAssets,
      expectedClipboardImageId: seededV023.ids.clipboardImageId,
      expectedClipboardImageSha256: masterV023ClipSha,
      expectedWebToolPartitionCookie: 'persisted-ok-2026',
      expectedNoteFullChecks: {
        [seededV023.ids.sameAId]: {
          contentSha256: expectedControlShaA,
          contentByteLength: expectedControlBytesA
        }
      }
    })
    const controlEditSnap = captureCompatSnapshot(controlBundle, {
      rendererUiState: controlReopenOut.rendererUiState
    })
    const controlEditCompare = compareCompatSnapshots(masterV023Snapshot, controlEditSnap, {
      expectedNoteUpdates: {
        [seededV023.ids.sameAId]: {
          contentSha256: expectedControlShaA,
          contentByteLength: expectedControlBytesA,
          revision: masterRawA.revision + 1,
          wordCount: computeExpectedWordCount(expectedControlBodyA),
          assetRefs: [seededV023.ids.att1RelPath],
          assetRefCounts: { [seededV023.ids.att1RelPath]: 1 }
        }
      },
      expectedAddedNoteVersions: {
        allowedNoteIds: [seededV023.ids.sameAId],
        maxAddedPerNote: 1,
        expectedContentSha256ByNoteId: {
          [seededV023.ids.sameAId]: [expectedControlShaA]
        }
      }
    })
    assertCompareOk('control_edit', buildRelease.label, controlEditCompare)

    // 0.3 Row 2: No-Op Upgrade (Candidate opens v0.2.3 sample, edits nothing, quits, reopens)
    console.log('[Compat Step 0] Running No-Op Upgrade with candidate...')
    const expNoopBundle = cloneFixtureBundle({
      sourceBundle: masterV023,
      targetBundleDir: path.join(tempRoot, 'exp-noop-candidate'),
      rootDir: tempRoot
    })
    const noop1Assets =
      opts.injectFault === 'a2-noop1-bad-asset'
        ? ['assets/2026/12/nonexistent-fault-a2.png', ...masterV023ActiveAssets.slice(1)]
        : masterV023ActiveAssets
    const expNoopOut1 = execPhase({
      tempRoot,
      build: buildCandidate,
      bundle: expNoopBundle,
      phase: 'noop_inspect',
      payload: {
        ids: seededV023.ids,
        assetRelPaths: noop1Assets,
        clipboardImageId: seededV023.ids.clipboardImageId,
        verifyApiClientReadback: opts.injectFault !== 'c1-remove-api-envs',
        removeApiEnvsKey: opts.injectFault === 'c1-remove-api-envs',
        checkC2State: true,
        simulateMissingOutput: opts.injectFault === 'a2-missing-phase-output',
        simulateExternalNetworkEvent: opts.injectFault === 'a2-simulated-network-event'
      }
    })
    validatePhaseResult('exp_noop_1', buildCandidate.label, expNoopOut1, {
      expectedAssetRelPaths: masterV023ActiveAssets,
      expectedClipboardImageId: seededV023.ids.clipboardImageId,
      expectedClipboardImageSha256: masterV023ClipSha,
      expectedWebToolPartitionCookie: 'persisted-ok-2026',
      requireApiWorkbenchStorage: true,
      requireApiWorkbenchAppReadback: true,
      expectedScreenshotConfig: EXPECTED_SCREENSHOT_CONFIG,
      expectedScreenshotHistoryCount: 0,
      expectedMockSecretDigest: EXPECTED_MOCK_SECRET_DIGEST,
      expectedVaultAiConversationIds: [SYNTH_VAULT_AI_CONV_ID]
    })

    const expNoopOut2 = execPhase({
      tempRoot,
      build: buildCandidate,
      bundle: expNoopBundle,
      phase: 'noop_inspect',
      payload: {
        ids: seededV023.ids,
        assetRelPaths: masterV023ActiveAssets,
        clipboardImageId:
          opts.injectFault === 'a2-noop2-bad-clipboard'
            ? 'nonexistent-clipboard-id-fault-a2'
            : seededV023.ids.clipboardImageId,
        checkC2State: true
      }
    })
    validatePhaseResult('exp_noop_2', buildCandidate.label, expNoopOut2, {
      expectedAssetRelPaths: masterV023ActiveAssets,
      expectedClipboardImageId: seededV023.ids.clipboardImageId,
      expectedClipboardImageSha256: masterV023ClipSha,
      expectedWebToolPartitionCookie: 'persisted-ok-2026',
      requireApiWorkbenchStorage: true,
      expectedScreenshotConfig: EXPECTED_SCREENSHOT_CONFIG,
      expectedScreenshotHistoryCount: 0,
      expectedMockSecretDigest: EXPECTED_MOCK_SECRET_DIGEST,
      expectedVaultAiConversationIds: [SYNTH_VAULT_AI_CONV_ID]
    })

    const expNoopSnap = captureCompatSnapshot(expNoopBundle, {
      rendererUiState: expNoopOut2.rendererUiState
    })
    const expNoopCompare = compareCompatSnapshots(masterV023Snapshot, expNoopSnap, {})
    assertCompareOk('exp_noop', buildCandidate.label, expNoopCompare)
    assert.ok(
      expNoopSnap.workingDb.notes[seededV023.ids.workingOnlyNoteId],
      'No-op upgrade lost working-only unsynchronized note'
    )
    assert.equal(
      expNoopSnap.workingDb.notes[seededV023.ids.purgedNoteId].isPurgedTombstone,
      true,
      'No-op upgrade resurrected permanently deleted tombstone'
    )

    // 0.3 Row 3: Rollback-Safe Write Round-Trip (SINGLE evolving copy: Candidate A+img -> v0.2.3 B -> Candidate reopen)
    console.log('[Compat Step 0] Running Rollback-Safe Write (Candidate -> v0.2.3 -> Candidate on single evolving copy)...')
    const expRollbackBundle = cloneFixtureBundle({
      sourceBundle: masterV023,
      targetBundleDir: path.join(tempRoot, 'exp-rollback'),
      rootDir: tempRoot
    })
    const markerA = '[CANDIDATE_ROLLBACK_MARKER_A_2026]'
    const markerB = '[RELEASE_V023_ROLLBACK_MARKER_B_2026]'
    const rollbackPngBuf = generateSyntheticPng(16, 16, [255, 160, 0, 255], 77)
    const expectedRollbackPngSha = sha256Bytes(rollbackPngBuf)
    const rollbackPngName = 'rollback-candidate-added.png'

    const stepAOut = execPhase({
      tempRoot,
      build: buildCandidate,
      bundle: expRollbackBundle,
      phase: 'append_marker',
      payload: {
        noteId: seededV023.ids.sameAId,
        marker: markerA,
        attachNewPng: true,
        pngB64: rollbackPngBuf.toString('base64'),
        pngName: rollbackPngName
      }
    })
    validatePhaseResult('rollback_step_a_candidate', buildCandidate.label, stepAOut, {})
    assert.ok(stepAOut.addedAttachment?.id && stepAOut.addedAttachment?.relPath)
    const addedAttId = stepAOut.addedAttachment.id
    const addedAttRelPath = stepAOut.addedAttachment.relPath

    // Optional A1 fault injection (isolated copy ONLY): truncate Note A original body & unpin after Candidate writes A
    if (opts.injectFault === 'a1-truncate-and-unpin') {
      const conn = new Database(path.join(expRollbackBundle.vaultDir, '.local', 'working.sqlite'))
      try {
        const truncatedA = `![示意图1](${seededV023.ids.att1RelPath})\n\n${markerA}\n\n![新增回退测试图片](${addedAttRelPath})\n`
        const titleA = masterRawA.title
        conn
          .prepare(
            `UPDATE notes
             SET content_md = ?, content_hash = ?, word_count = ?, revision = revision + 1, is_pinned = 0
             WHERE id = ?`
          )
          .run(
            truncatedA,
            sha256Text(`${titleA}\n${truncatedA}`),
            computeExpectedWordCount(truncatedA),
            seededV023.ids.sameAId
          )
      } finally {
        conn.close()
      }
    }

    // Independently derive exact expected A and B bodies from frozen read-only master + known additions
    const expectedBodyA = `${masterRawA.contentMd}\n\n${markerA}\n\n![新增回退测试图片](${addedAttRelPath})\n`
    const expectedShaA = sha256Text(expectedBodyA)
    const expectedBytesA = Buffer.byteLength(expectedBodyA, 'utf8')
    const expectedNoteAUpdate = {
      contentSha256: expectedShaA,
      contentByteLength: expectedBytesA,
      revision: masterRawA.revision + 1,
      wordCount: computeExpectedWordCount(expectedBodyA),
      assetRefs: [seededV023.ids.att1RelPath, addedAttRelPath].sort(),
      assetRefCounts: { [seededV023.ids.att1RelPath]: 1, [addedAttRelPath]: 1 }
    }
    const expectedAddedAttachments = {
      [addedAttId]: {
        relPath: addedAttRelPath,
        sha256: expectedRollbackPngSha,
        sizeBytes: rollbackPngBuf.length,
        mimeType: 'image/png',
        originalName: rollbackPngName
      }
    }
    const expectedAddedNoteAttachments = [`${seededV023.ids.sameAId}::${addedAttId}`]

    // Checkpoint 1 (after Candidate writes A + PNG, BEFORE v0.2.3 opens)
    const rollbackAfterASnap = captureCompatSnapshot(expRollbackBundle)
    const rollbackAfterACompare = compareCompatSnapshots(masterV023Snapshot, rollbackAfterASnap, {
      expectedNoteUpdates: { [seededV023.ids.sameAId]: expectedNoteAUpdate },
      expectedAddedAttachments,
      expectedAddedNoteAttachments,
      expectedAddedNoteVersions: {
        allowedNoteIds: [seededV023.ids.sameAId],
        maxAddedPerNote: 1,
        expectedContentSha256ByNoteId: { [seededV023.ids.sameAId]: [expectedShaA] }
      }
    })
    assertCompareOk('rollback_after_step_a', buildCandidate.label, rollbackAfterACompare)

    const rollbackExpectedAssets = collectActiveNoteAssetRefs(rollbackAfterASnap)
    assert.deepEqual(
      rollbackExpectedAssets,
      Array.from(new Set([...masterV023ActiveAssets, addedAttRelPath])).sort(),
      'Rollback active assets must include all original assets plus new attachment'
    )

    // Release v0.2.3 opens SAME evolving copy, verifies full A body + all active images load cleanly, edits B
    const stepBOut = execPhase({
      tempRoot,
      build: buildRelease,
      bundle: expRollbackBundle,
      phase: 'verify_then_append_b',
      payload: {
        noteAId: seededV023.ids.sameAId,
        expectedMarkerA: markerA,
        expectedNoteASha256: expectedShaA,
        expectedNoteAByteLength: expectedBytesA,
        noteBId: seededV023.ids.sameBId,
        markerB,
        assetRelPaths: rollbackExpectedAssets,
        clipboardImageId: seededV023.ids.clipboardImageId
      }
    })
    validatePhaseResult('rollback_step_b_v023', buildRelease.label, stepBOut, {
      expectedAssetRelPaths: rollbackExpectedAssets,
      expectedClipboardImageId: seededV023.ids.clipboardImageId,
      expectedClipboardImageSha256: masterV023ClipSha,
      expectedWebToolPartitionCookie: 'persisted-ok-2026',
      expectedNoteFullChecks: {
        [seededV023.ids.sameAId]: {
          contentSha256: expectedShaA,
          contentByteLength: expectedBytesA
        }
      }
    })

    const expectedBodyB = `${masterRawB.contentMd}\n\n${markerB}\n`
    const expectedShaB = sha256Text(expectedBodyB)
    const expectedBytesB = Buffer.byteLength(expectedBodyB, 'utf8')
    const expectedNoteBUpdate = {
      contentSha256: expectedShaB,
      contentByteLength: expectedBytesB,
      revision: masterRawB.revision + 1,
      wordCount: computeExpectedWordCount(expectedBodyB),
      assetRefs: [seededV023.ids.att2RelPath],
      assetRefCounts: { [seededV023.ids.att2RelPath]: 1 }
    }
    const expectedRollbackDeclaredAB = {
      expectedNoteUpdates: {
        [seededV023.ids.sameAId]: expectedNoteAUpdate,
        [seededV023.ids.sameBId]: expectedNoteBUpdate
      },
      expectedAddedAttachments,
      expectedAddedNoteAttachments,
      expectedAddedNoteVersions: {
        allowedNoteIds: [seededV023.ids.sameAId, seededV023.ids.sameBId],
        maxAddedPerNote: 1,
        expectedContentSha256ByNoteId: {
          [seededV023.ids.sameAId]: [expectedShaA],
          [seededV023.ids.sameBId]: [expectedShaB]
        }
      }
    }

    // Checkpoint 2 (after v0.2.3 writes B and quits, BEFORE Candidate reopens)
    const rollbackAfterBSnap = captureCompatSnapshot(expRollbackBundle, {
      rendererUiState: stepBOut.rendererUiState
    })
    const rollbackAfterBCompare = compareCompatSnapshots(
      masterV023Snapshot,
      rollbackAfterBSnap,
      expectedRollbackDeclaredAB
    )
    assertCompareOk('rollback_after_step_b', buildRelease.label, rollbackAfterBCompare)

    // Candidate reopens SAME evolving copy and verifies full A & B bodies + all active images + clipboard image
    const stepCOut = execPhase({
      tempRoot,
      build: buildCandidate,
      bundle: expRollbackBundle,
      phase: 'verify_markers_and_assets',
      payload: {
        checks: [
          {
            noteId: seededV023.ids.sameAId,
            mustContainOnce: [markerA],
            mustNotContain: [markerB],
            expectedSha256: expectedShaA,
            expectedByteLength: expectedBytesA
          },
          {
            noteId: seededV023.ids.sameBId,
            mustContainOnce: [markerB],
            mustNotContain: [markerA],
            expectedSha256: expectedShaB,
            expectedByteLength: expectedBytesB
          }
        ],
        assetRelPaths: rollbackExpectedAssets,
        clipboardImageId: seededV023.ids.clipboardImageId
      }
    })
    validatePhaseResult('rollback_step_c_candidate_reopen', buildCandidate.label, stepCOut, {
      expectedAssetRelPaths: rollbackExpectedAssets,
      expectedClipboardImageId: seededV023.ids.clipboardImageId,
      expectedClipboardImageSha256: masterV023ClipSha,
      expectedWebToolPartitionCookie: 'persisted-ok-2026',
      expectedNoteFullChecks: {
        [seededV023.ids.sameAId]: { contentSha256: expectedShaA, contentByteLength: expectedBytesA },
        [seededV023.ids.sameBId]: { contentSha256: expectedShaB, contentByteLength: expectedBytesB }
      }
    })

    // Checkpoint 3 (after Candidate reopens and quits: compare against BOTH master AND after-step-B!)
    const expRollbackSnap = captureCompatSnapshot(expRollbackBundle, {
      rendererUiState: stepCOut.rendererUiState
    })
    const expRollbackCompare = compareCompatSnapshots(
      masterV023Snapshot,
      expRollbackSnap,
      expectedRollbackDeclaredAB
    )
    assertCompareOk('rollback_after_step_c', buildCandidate.label, expRollbackCompare)
    const expRollbackReopenNoopCompare = compareCompatSnapshots(rollbackAfterBSnap, expRollbackSnap, {})
    assertCompareOk('rollback_reopen_stability', buildCandidate.label, expRollbackReopenNoopCompare)

    // Verify pending-snapshot state across stages AND prove non-forced snapshot on a separate one-off clone
    // captures both working-only note and rollback edits while leaving original expRollbackBundle untouched!
    assert.equal(rollbackAfterASnap.workingDb.syncState.hasUnsnapshottedChanges, true)
    assert.equal(rollbackAfterBSnap.workingDb.syncState.hasUnsnapshottedChanges, true)
    assert.equal(expRollbackSnap.workingDb.syncState.hasUnsnapshottedChanges, true)
    assert.equal(expRollbackSnap.workingDb.syncState.workingDiffersFromSnapshot, true)

    console.log('[Compat Step 0] Probing non-forced snapshot on one-off clone of rollback vault...')
    const snapshotProbeBundle = cloneFixtureBundle({
      sourceBundle: expRollbackBundle,
      targetBundleDir: path.join(tempRoot, 'exp-rollback-snapshot-probe'),
      rootDir: tempRoot
    })
    const snapshotProbeOut = execPhase({
      tempRoot,
      build: buildCandidate,
      bundle: snapshotProbeBundle,
      phase: 'probe_nonforced_snapshot'
    })
    validatePhaseResult('rollback_nonforced_snapshot_probe', buildCandidate.label, snapshotProbeOut, {})
    const snapshotProbeSnap = captureCompatSnapshot(snapshotProbeBundle)
    assert.ok(
      snapshotProbeSnap.snapshotDb.notes[seededV023.ids.workingOnlyNoteId],
      'Non-forced snapshot probe MUST include working-only unsynchronized note in data/notes.sqlite'
    )
    assert.equal(
      snapshotProbeSnap.snapshotDb.notes[seededV023.ids.sameAId]?.contentSha256,
      expectedShaA,
      'Non-forced snapshot probe MUST persist updated Note A into data/notes.sqlite'
    )
    assert.equal(
      snapshotProbeSnap.snapshotDb.notes[seededV023.ids.sameBId]?.contentSha256,
      expectedShaB,
      'Non-forced snapshot probe MUST persist updated Note B into data/notes.sqlite'
    )
    assert.equal(
      snapshotProbeSnap.workingDb.syncState.hasUnsnapshottedChanges,
      false,
      'After successful non-forced snapshot, hasUnsnapshottedChanges must become false'
    )
    assert.equal(
      snapshotProbeSnap.workingDb.syncState.workingDiffersFromSnapshot,
      false,
      'After successful non-forced snapshot, workingDb and snapshotDb business content must match'
    )
    // Confirm original expRollbackBundle stayed 100% untouched
    const originalRollbackRecheck = compareCompatSnapshots(
      expRollbackSnap,
      captureCompatSnapshot(expRollbackBundle, { rendererUiState: stepCOut.rendererUiState }),
      {}
    )
    assertCompareOk('rollback_original_untouched_after_probe', buildCandidate.label, originalRollbackRecheck)

    // 0.3 Row 4: Legacy v0.2.2 Upgrade Matrix (v0.2.3 vs Candidate on separate clones)
    console.log(`[Compat Step 0] Running Legacy ${opts.legacyTag} Upgrade Matrix (${opts.releaseTag} vs candidate)...`)
    const legacyViaRelease = cloneFixtureBundle({
      sourceBundle: masterV022,
      targetBundleDir: path.join(tempRoot, 'legacy-via-release'),
      rootDir: tempRoot
    })
    const legacyViaCandidate = cloneFixtureBundle({
      sourceBundle: masterV022,
      targetBundleDir: path.join(tempRoot, 'legacy-via-candidate'),
      rootDir: tempRoot
    })
    const legacyReleaseOut = execPhase({
      tempRoot,
      build: buildRelease,
      bundle: legacyViaRelease,
      phase: 'noop_inspect',
      payload: {
        ids: seededV022.ids,
        assetRelPaths: masterV022ActiveAssets,
        clipboardImageId: seededV022.ids.clipboardImageId
      }
    })
    validatePhaseResult('legacy_via_v023', buildRelease.label, legacyReleaseOut, {
      expectedAssetRelPaths: masterV022ActiveAssets,
      expectedClipboardImageId: seededV022.ids.clipboardImageId,
      expectedClipboardImageSha256: masterV022ClipSha,
      expectedWebToolPartitionCookie: 'persisted-ok-2026'
    })
    const legacyCandidateAssets =
      opts.injectFault === 'a2-legacy-bad-asset'
        ? ['assets/2026/12/nonexistent-legacy-fault-a2.png']
        : masterV022ActiveAssets
    const legacyCandidateOut = execPhase({
      tempRoot,
      build: buildCandidate,
      bundle: legacyViaCandidate,
      phase: 'noop_inspect',
      payload: {
        ids: seededV022.ids,
        assetRelPaths: legacyCandidateAssets,
        clipboardImageId: seededV022.ids.clipboardImageId
      }
    })
    validatePhaseResult('legacy_via_candidate', buildCandidate.label, legacyCandidateOut, {
      expectedAssetRelPaths: masterV022ActiveAssets,
      expectedClipboardImageId: seededV022.ids.clipboardImageId,
      expectedClipboardImageSha256: masterV022ClipSha,
      expectedWebToolPartitionCookie: 'persisted-ok-2026'
    })
    const legacyReleaseSnap = captureCompatSnapshot(legacyViaRelease, {
      rendererUiState: legacyReleaseOut.rendererUiState
    })
    const legacyCandidateSnap = captureCompatSnapshot(legacyViaCandidate, {
      rendererUiState: legacyCandidateOut.rendererUiState
    })
    const legacyReleaseCompare = compareCompatSnapshots(masterV022Snapshot, legacyReleaseSnap, {})
    const legacyCandidateCompare = compareCompatSnapshots(masterV022Snapshot, legacyCandidateSnap, {})
    const legacyCrossCompare = compareCompatSnapshots(legacyReleaseSnap, legacyCandidateSnap, {})

    assertCompareOk('legacy_v022_via_v023', buildRelease.label, legacyReleaseCompare)
    assertCompareOk('legacy_v022_via_candidate', buildCandidate.label, legacyCandidateCompare)
    assertCompareOk('legacy_v022_cross_compare', buildCandidate.label, legacyCrossCompare)

    // 0.3 Row 5 (Live Electron Crash Recovery Draft Replay): verify .local/recovery-drafts.json recovers cleanly on Candidate startup
    console.log('[Compat Step 0] Verifying .local/recovery-drafts.json auto-recovery on Candidate startup...')
    const recoveryDraftBundle = cloneFixtureBundle({
      sourceBundle: masterV023,
      targetBundleDir: path.join(tempRoot, 'exp-recovery-draft'),
      rootDir: tempRoot
    })
    const recoveredDraftBody = '崩溃前未落盘恢复草稿正文_RECOVERED_BY_CANDIDATE_2026'
    const expectedRecoveredSha = sha256Text(recoveredDraftBody)
    const expectedRecoveredBytes = Buffer.byteLength(recoveredDraftBody, 'utf8')
    fs.writeFileSync(
      path.join(recoveryDraftBundle.vaultDir, '.local', 'recovery-drafts.json'),
      JSON.stringify(
        {
          version: 1,
          drafts: [
            {
              noteId: seededV023.ids.scratchNoteId,
              title: masterRawScratch.title,
              contentMd: recoveredDraftBody,
              baseRevision: masterRawScratch.revision,
              editSeq: 1,
              savedAt: Date.now()
            }
          ]
        },
        null,
        2
      )
    )
    const recoveryDraftOut = execPhase({
      tempRoot,
      build: buildCandidate,
      bundle: recoveryDraftBundle,
      phase: 'verify_recovery_draft_replayed',
      payload: {
        noteId: seededV023.ids.scratchNoteId,
        expectedBody: recoveredDraftBody
      }
    })
    validatePhaseResult('recovery_draft_replay', buildCandidate.label, recoveryDraftOut, {
      expectedNoteFullChecks: {
        [seededV023.ids.scratchNoteId]: {
          contentSha256: expectedRecoveredSha,
          contentByteLength: expectedRecoveredBytes
        }
      }
    })
    const recoveryDraftSnap = captureCompatSnapshot(recoveryDraftBundle)
    const recoveryDraftCompare = compareCompatSnapshots(masterV023Snapshot, recoveryDraftSnap, {
      expectedNoteUpdates: {
        [seededV023.ids.scratchNoteId]: {
          contentSha256: expectedRecoveredSha,
          contentByteLength: expectedRecoveredBytes,
          revision: masterRawScratch.revision + 1,
          wordCount: computeExpectedWordCount(recoveredDraftBody),
          assetRefs: [],
          assetRefCounts: {}
        }
      },
      expectedAddedNoteVersions: {
        allowedNoteIds: [seededV023.ids.scratchNoteId],
        maxAddedPerNote: 1,
        expectedContentSha256ByNoteId: {
          [seededV023.ids.scratchNoteId]: [expectedRecoveredSha]
        }
      }
    })
    assertCompareOk('recovery_draft_replay', buildCandidate.label, recoveryDraftCompare)
    assert.equal(
      Object.keys(recoveryDraftSnap.localArtifacts.recoveryDrafts).length,
      0,
      'Applied recovery draft should be cleared after successful persistence'
    )

    // 0.3 Row 5 (Optional integrated Vitest run of fault & reliability suites unless --skip-vitest)
    let vitestSummary = { skipped: true }
    if (!opts.skipVitest) {
      console.log('[Compat Step 0] Running Vitest fault/sync/legacy compatibility suites...')
      mark('vitest', 'candidate', 'tests')
      const vitestFiles = [
        'tests/reminder-order-sync.test.ts',
        'tests/daily-memo-reorder.test.ts',
        'tests/compat-baseline.test.ts',
        'tests/sync-race.test.ts',
        'tests/architecture-reliability.test.ts',
        'tests/p0-data-safety.test.ts'
      ]
      const vRes = spawnSync(process.execPath, [path.join(__dirname, 'run-tests.mjs'), ...vitestFiles], {
        cwd: REPO_ROOT,
        stdio: 'inherit'
      })
      checkProcess(vRes)
      vitestSummary = { skipped: false, passed: true, files: vitestFiles }
    }

    mark('report')
    // Strip any path-like fields from synthetic IDs so public report contains ONLY synthetic IDs
    const pickSyntheticIds = (rawIds, extra = {}) => {
      const out = { ...extra }
      for (const [k, v] of Object.entries(rawIds || {})) {
        if (/path/i.test(k)) continue
        out[k] = v
      }
      return out
    }
    const summarizeRuntimeDeltas = (deltas) =>
      (deltas || []).map((d) => ({
        category: d.category,
        ...(d.field ? { field: d.field } : {}),
        ...(d.key ? { key: d.key } : {}),
        ...(d.reason ? { reason: d.reason } : {})
      }))
    const summarizeBuildManifest = (b) => ({
      label: b.label,
      fileCount: b.manifest.fileCount,
      mainFileCount: b.manifest.mainFileCount,
      preloadFileCount: b.manifest.preloadFileCount,
      rendererFileCount: b.manifest.rendererFileCount,
      manifestSha256: shortHash(b.manifest.manifestSha256),
      mainManifestSha256: shortHash(b.manifest.mainManifestSha256),
      preloadManifestSha256: shortHash(b.manifest.preloadManifestSha256),
      rendererManifestSha256: shortHash(b.manifest.rendererManifestSha256),
      mainSha256: shortHash(b.mainSha256),
      preloadSha256: shortHash(b.preloadSha256)
    })

    // Build strictly privacy-safe public report (ONLY versions, stages, synthetic IDs, diff field names, counts, digests)
    const report = sanitizePublicReport({
      generatedAt: new Date().toISOString(),
      environment: {
        nodeVersion: process.version,
        electronVersion: electronPkgVersion,
        platform: process.platform,
        arch: process.arch,
        osRelease: os.release(),
        dirtyFileCount: gitStatusShort ? gitStatusShort.split('\n').filter(Boolean).length : 0,
        headCommit,
        headCommitFull,
        releaseTag: opts.releaseTag,
        releaseCommit,
        legacyTag: opts.legacyTag,
        legacyCommit,
        candidateEqualsRelease
      },
      builds: {
        release: summarizeBuildManifest(buildRelease),
        legacy: summarizeBuildManifest(buildLegacy),
        candidate: summarizeBuildManifest(buildCandidate)
      },
      fixtures: {
        v023Master: {
          syntheticIds: pickSyntheticIds(seededV023.ids, {
            vaultAiConversationId: SYNTH_VAULT_AI_CONV_ID,
            vaultlessAiConversationId: SYNTH_VAULTLESS_AI_CONV_ID,
            aiProfileId: SYNTH_AI_PROFILE_ID
          }),
          counts: masterV023Snapshot.workingDb
            ? {
                notesTotal: Object.keys(masterV023Snapshot.workingDb.notes).length,
                snapshotNotes: Object.keys(masterV023Snapshot.snapshotDb.notes).length,
                folders: Object.keys(masterV023Snapshot.workingDb.folders).length,
                tags: Object.keys(masterV023Snapshot.workingDb.tags).length,
                attachments: Object.keys(masterV023Snapshot.workingDb.attachments).length,
                reminders: Object.keys(masterV023Snapshot.workingDb.reminders).length,
                noteVersions: masterV023Snapshot.historyDb.noteVersionCount,
                syncLogs: masterV023Snapshot.historyDb.syncLogCount,
                backups: masterV023Snapshot.localArtifacts.backups.length,
                recoveryDrafts: Object.keys(masterV023Snapshot.localArtifacts.recoveryDrafts).length,
                vaultAiConversations: Object.keys(masterV023Snapshot.localArtifacts.aiConversations).length,
                vaultlessAiConversations: Object.keys(masterV023Snapshot.userData.vaultlessAiConversations).length,
                clipboardItems: masterV023Snapshot.userData.clipboardHistory.itemCount
              }
            : {},
          workingOnlyExcludedFromSnapshot: true,
          schemaVersion: masterV023Snapshot.workingDb.appMeta.schema_version,
          configDigest: shortHash(sha256Text(JSON.stringify(masterV023Snapshot.userData.config))),
          shortcutsDigest: shortHash(sha256Text(JSON.stringify(masterV023Snapshot.userData.shortcuts))),
          pluginsDigest: shortHash(sha256Text(JSON.stringify(masterV023Snapshot.userData.plugins))),
          screenshotConfigDigest: shortHash(sha256Text(JSON.stringify(masterV023Snapshot.userData.screenshotConfig))),
          mockSecretDecryptedDigest: shortHash(EXPECTED_MOCK_SECRET_DIGEST),
          apiWorkbenchStorageDigest: shortHash(
            sha256Text(
              JSON.stringify({
                envs: seededV023.rendererUiState.localStorage['mv:api:envs:v1'],
                bookmarks: seededV023.rendererUiState.localStorage['mv:api:bookmarks:v1'],
                history: seededV023.rendererUiState.localStorage['mv:api:history:v1']
              })
            )
          ),
          jsonDraftDigest: shortHash(masterV023Snapshot.userData.jsonWorkbenchDraft.sha256)
        },
        v022Master: {
          syntheticIds: pickSyntheticIds(seededV022.ids),
          counts: {
            notesTotal: Object.keys(masterV022Snapshot.workingDb.notes).length,
            snapshotNotes: Object.keys(masterV022Snapshot.snapshotDb.notes).length,
            attachments: Object.keys(masterV022Snapshot.workingDb.attachments).length,
            reminders: Object.keys(masterV022Snapshot.workingDb.reminders).length,
            noteVersions: masterV022Snapshot.historyDb.noteVersionCount,
            syncLogs: masterV022Snapshot.historyDb.syncLogCount
          },
          workingOnlyExcludedFromSnapshot: true,
          schemaVersion: masterV022Snapshot.workingDb.appMeta.schema_version
        }
      },
      scenarios: {
        selfCheck: {
          passed: true,
          swapSameTitleBodies: {
            sameNoteCount:
              Object.keys(swapSnap.workingDb.notes).length ===
              Object.keys(masterV023Snapshot.workingDb.notes).length,
            detectedOkFalse: swapCompare.ok === false,
            detectedNoteIds: swapDetectedIds,
            diffFields: Array.from(new Set(swapCompare.unexpectedDiffs.map((d) => `${d.category}.${d.field}`)))
          },
          missingAttachmentFile: {
            detectedOkFalse: missingAttCompare.ok === false,
            detectedAttachmentId: seededV023.ids.att1Id,
            diffFields: Array.from(
              new Set(missingAttCompare.unexpectedDiffs.map((d) => `${d.category}.${d.field}`))
            )
          }
        },
        controlGroup: {
          passed: true,
          noopUnexpectedDiffs: controlNoopCompare.unexpectedDiffs.length,
          noopRuntimeDeltas: summarizeRuntimeDeltas(controlNoopCompare.runtimeDeltas),
          editUnexpectedDiffs: controlEditCompare.unexpectedDiffs.length,
          editExpectedDiffCount: controlEditCompare.expectedDiffs.length,
          editRuntimeDeltas: summarizeRuntimeDeltas(controlEditCompare.runtimeDeltas),
          apiWorkbenchAppReadbackOk: Boolean(controlNoopOut1.apiWorkbenchReadback?.ok),
          screenshotSessionLifecycleVerified:
            seededV023.screenshotSessionCaptureOk === true &&
            controlNoopOut1.screenshotReadback?.historyCount === 0,
          mockSecretReadbackOk: Boolean(controlNoopOut1.mockSecretReadback?.mockReadable),
          networkExternalRequests:
            controlNoopOut1.networkAudit.mainExternalBlocks +
            controlNoopOut1.networkAudit.sessionExternalBlocks +
            controlNoopOut1.networkAudit.auditEntryCount +
            controlNoopOut2.networkAudit.mainExternalBlocks +
            controlNoopOut2.networkAudit.sessionExternalBlocks +
            controlNoopOut2.networkAudit.auditEntryCount +
            controlEditOut.networkAudit.mainExternalBlocks +
            controlEditOut.networkAudit.sessionExternalBlocks +
            controlEditOut.networkAudit.auditEntryCount +
            controlReopenOut.networkAudit.mainExternalBlocks +
            controlReopenOut.networkAudit.sessionExternalBlocks +
            controlReopenOut.networkAudit.auditEntryCount
        },
        noopUpgrade: {
          passed: true,
          unexpectedDiffs: expNoopCompare.unexpectedDiffs.length,
          runtimeDeltas: summarizeRuntimeDeltas(expNoopCompare.runtimeDeltas),
          workingOnlyPreserved: true,
          purgedTombstoneNotResurrected: true,
          firstLaunchAssetsLoaded: expNoopOut1.allAssetsLoadedInRenderer,
          secondLaunchAssetsLoaded: expNoopOut2.allAssetsLoadedInRenderer,
          clipboardImageReadbackOk: expNoopOut1.clipboardImageReadbackOk && expNoopOut2.clipboardImageReadbackOk,
          webSessionPartitionIntact:
            expNoopOut1.rendererUiState.webToolPartitionCookie === 'persisted-ok-2026' &&
            expNoopOut2.rendererUiState.webToolPartitionCookie === 'persisted-ok-2026',
          apiWorkbenchStorageValid: validateApiWorkbenchLocalStorage(expNoopOut2.rendererUiState.localStorage).ok,
          apiWorkbenchAppReadbackOk: Boolean(expNoopOut1.apiWorkbenchReadback?.ok),
          screenshotConfigPreserved: true,
          screenshotSessionLifecycleVerified: expNoopOut1.screenshotReadback?.historyCount === 0,
          vaultAndVaultlessAiPreserved: true,
          mockSecretReadbackOk: Boolean(
            expNoopOut1.mockSecretReadback?.mockReadable && expNoopOut2.mockSecretReadback?.mockReadable
          ),
          networkExternalRequests:
            expNoopOut1.networkAudit.mainExternalBlocks +
            expNoopOut1.networkAudit.sessionExternalBlocks +
            expNoopOut1.networkAudit.auditEntryCount +
            expNoopOut2.networkAudit.mainExternalBlocks +
            expNoopOut2.networkAudit.sessionExternalBlocks +
            expNoopOut2.networkAudit.auditEntryCount
        },
        rollbackSafeWrite: {
          passed: true,
          stageCheckpointsVerified: ['after_step_a', 'after_step_b', 'after_step_c', 'reopen_stability'],
          unexpectedDiffs: expRollbackCompare.unexpectedDiffs.length,
          expectedDiffCount: expRollbackCompare.expectedDiffs.length,
          declaredModifiedNoteIds: [seededV023.ids.sameAId, seededV023.ids.sameBId],
          declaredAddedAttachmentId: addedAttId,
          v023LoadedOldAndNewAssets: stepBOut.allAssetsLoadedInRenderer,
          candidateLoadedOldAndNewAssets: stepCOut.allAssetsLoadedInRenderer,
          noteAChecks: stepCOut.noteChecks[seededV023.ids.sameAId],
          noteBChecks: stepCOut.noteChecks[seededV023.ids.sameBId],
          nonForcedSnapshotProbe: {
            passed: true,
            workingOnlyCapturedInSnapshot: Boolean(
              snapshotProbeSnap.snapshotDb.notes[seededV023.ids.workingOnlyNoteId]
            ),
            postSnapshotPendingChanges: snapshotProbeSnap.workingDb.syncState.hasUnsnapshottedChanges,
            originalRollbackBundleUntouched: true
          },
          networkExternalRequests:
            stepAOut.networkAudit.mainExternalBlocks +
            stepAOut.networkAudit.sessionExternalBlocks +
            stepAOut.networkAudit.auditEntryCount +
            stepBOut.networkAudit.mainExternalBlocks +
            stepBOut.networkAudit.sessionExternalBlocks +
            stepBOut.networkAudit.auditEntryCount +
            stepCOut.networkAudit.mainExternalBlocks +
            stepCOut.networkAudit.sessionExternalBlocks +
            stepCOut.networkAudit.auditEntryCount
        },
        legacyV022Upgrade: {
          passed: true,
          viaReleaseUnexpectedDiffs: legacyReleaseCompare.unexpectedDiffs.length,
          viaCandidateUnexpectedDiffs: legacyCandidateCompare.unexpectedDiffs.length,
          crossVersionDivergence: legacyCrossCompare.unexpectedDiffs.length,
          noteVersionCounts: {
            baseline: masterV022Snapshot.historyDb.noteVersionCount,
            viaRelease: legacyReleaseSnap.historyDb.noteVersionCount,
            viaCandidate: legacyCandidateSnap.historyDb.noteVersionCount
          },
          syncLogCounts: {
            baseline: masterV022Snapshot.historyDb.syncLogCount,
            viaRelease: legacyReleaseSnap.historyDb.syncLogCount,
            viaCandidate: legacyCandidateSnap.historyDb.syncLogCount
          }
        },
        recoveryDraftReplay: {
          passed: true,
          targetNoteId: seededV023.ids.scratchNoteId,
          recoveredRevision: recoveryDraftOut.revision,
          remainingDraftCount: Object.keys(recoveryDraftSnap.localArtifacts.recoveryDrafts).length,
          unexpectedDiffs: recoveryDraftCompare.unexpectedDiffs.length
        },
        faultAndSyncSuites: {
          skipped: vitestSummary.skipped,
          ...(vitestSummary.passed !== undefined ? { passed: vitestSummary.passed } : {}),
          ...(Array.isArray(vitestSummary.files) ? { suiteCount: vitestSummary.files.length } : {})
        }
      }
    })

    if (opts.reportJsonPath) {
      writeExclusiveCompatReport(opts.reportDir, opts.reportJsonPath, report)
    }

    console.log('\n=== Step 0 Compatibility Baseline PASSED ===')
    console.log(JSON.stringify(report, null, 2))
  } catch (err) {
    failed = true
    const failureReport = sanitizePublicReport({
      status: 'FAILED',
      injectFault: opts.injectFault || null,
      ...(err && err.phaseFailure
        ? err.phaseFailure
        : {
            ...stage,
            errorType: err?.name || 'Error',
            errorCode: typeof err?.code === 'string' ? err.code : null,
            exitCode: err?.status ?? null,
            signal: err?.signal ?? null,
            reason: 'Stage failed',
            errorDigest: shortHash(sha256Text(err instanceof Error ? err.message : String(err)))
          })
    })
    console.error('\n=== Step 0 Compatibility Baseline FAILED ===')
    console.error(JSON.stringify(failureReport, null, 2))
    process.exitCode = 1
  } finally {
    for (const dir of frozenDirs) {
      try {
        setTreeReadOnly(dir, false)
      } catch {
        // ignore
      }
    }
    if (tempRoot && failed && opts.keepTempOnFail) {
      console.error(`[Compat Step 0] Keeping temp root for failure diagnosis: ${tempRoot}`)
    } else if (tempRoot) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  }
}

async function waitFor(label, getValue, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const v = await getValue()
    if (v) return v
    await delay(40)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

async function runElectronChild() {
  const {
    app,
    BrowserWindow,
    clipboard,
    ClipboardItem,
    dialog,
    globalShortcut,
    nativeImage,
    net,
    Notification,
    safeStorage,
    session,
    shell,
    systemPreferences
  } = require('electron')

  const tempRoot = process.env.MARKVAULT_COMPAT_TEMP_ROOT
  const buildsRoot = process.env.MARKVAULT_COMPAT_BUILDS_ROOT || tempRoot
  const entry = process.env.MARKVAULT_COMPAT_ENTRY
  const userDataDir = process.env.MARKVAULT_COMPAT_USER_DATA
  const sessionDataDir = process.env.MARKVAULT_COMPAT_SESSION_DATA
  const vaultDir = process.env.MARKVAULT_COMPAT_VAULT
  const remoteGitDir = process.env.MARKVAULT_COMPAT_REMOTE_GIT || ''
  const phase = process.env.MARKVAULT_COMPAT_PHASE
  const stateFile = process.env.MARKVAULT_COMPAT_STATE

  assert.ok(tempRoot && entry && userDataDir && sessionDataDir && vaultDir && phase && stateFile)

  // Strict pre-entry path isolation assertions
  assertInsideRoot(buildsRoot, entry, 'child.entry')
  assertInsideRoot(tempRoot, userDataDir, 'child.userDataDir')
  assertInsideRoot(tempRoot, sessionDataDir, 'child.sessionDataDir')
  assertInsideRoot(tempRoot, vaultDir, 'child.vaultDir')
  assertInsideRoot(tempRoot, stateFile, 'child.stateFile')
  if (remoteGitDir) assertInsideRoot(tempRoot, remoteGitDir, 'child.remoteGitDir')

  // Isolate userData and sessionData BEFORE loading app entry
  app.setName('MarkVault Compat Test')
  app.setPath('userData', userDataDir)
  app.setPath('sessionData', sessionDataDir)
  assertInsideRoot(tempRoot, app.getPath('userData'), 'app.getPath(userData)')
  assertInsideRoot(tempRoot, app.getPath('sessionData'), 'app.getPath(sessionData)')

  // Disable login items, global shortcuts, accessibility tap, external URLs, OS dialogs, and notifications
  app.setLoginItemSettings = () => {}
  app.getLoginItemSettings = () => ({
    openAtLogin: false,
    openAsHidden: false,
    wasOpenedAtLogin: false,
    wasOpenedAsHidden: false,
    restoreState: false,
    status: 'not-registered',
    executableWillLaunchAtLogin: false,
    launchItems: []
  })
  globalShortcut.register = () => true
  globalShortcut.unregister = () => {}
  globalShortcut.unregisterAll = () => {}
  globalShortcut.isRegistered = () => false
  if (systemPreferences && typeof systemPreferences.isTrustedAccessibilityClient === 'function') {
    systemPreferences.isTrustedAccessibilityClient = () => false
  }
  shell.openExternal = async (url) => {
    throw new Error(`[ISOLATION VIOLATION] shell.openExternal blocked: ${url}`)
  }
  shell.openPath = async () => ''
  shell.showItemInFolder = () => {}
  dialog.showMessageBoxSync = (_win, opts) => {
    throw new Error(`[UNEXPECTED MODAL DIALOG] ${opts?.title || ''}: ${opts?.message || ''}`)
  }
  if (Notification && Notification.prototype) {
    Notification.prototype.show = () => {}
  }

  // Deterministic synthetic safeStorage stand-in (never touches real OS Keychain)
  safeStorage.isEncryptionAvailable = () => true
  safeStorage.encryptString = (plain) => Buffer.from(`MOCK_SAFE_STORAGE:${plain}`, 'utf8')
  safeStorage.decryptString = (buf) => {
    const str = Buffer.from(buf).toString('utf8')
    if (!str.startsWith('MOCK_SAFE_STORAGE:')) {
      throw new Error('Invalid synthetic safeStorage payload')
    }
    return str.slice('MOCK_SAFE_STORAGE:'.length)
  }

  // In-memory synthetic clipboard stand-in (blocks both legacy & Electron 45 async clipboard APIs; never touches OS pasteboard)
  const fakeClip = {
    text: '',
    html: '',
    pngBuf: null,
    image: nativeImage.createEmpty()
  }
  clipboard.readText = () => fakeClip.text
  clipboard.writeText = (t) => {
    fakeClip.text = String(t ?? '')
    fakeClip.pngBuf = null
    fakeClip.image = nativeImage.createEmpty()
  }
  clipboard.readHTML = () => fakeClip.html
  clipboard.writeHTML = (h) => {
    fakeClip.html = String(h ?? '')
  }
  clipboard.readImage = () => fakeClip.image
  clipboard.writeImage = (img) => {
    fakeClip.image = img || nativeImage.createEmpty()
    fakeClip.pngBuf = fakeClip.image && !fakeClip.image.isEmpty() ? fakeClip.image.toPNG() : null
  }
  clipboard.readRTF = () => ''
  clipboard.readBuffer = () => Buffer.alloc(0)
  clipboard.read = async () => {
    const entries = {}
    if (fakeClip.pngBuf && fakeClip.pngBuf.length > 0) {
      entries['image/png'] = new Blob([new Uint8Array(fakeClip.pngBuf)], { type: 'image/png' })
    }
    if (fakeClip.text) {
      entries['text/plain'] = new Blob([fakeClip.text], { type: 'text/plain' })
    }
    if (fakeClip.html) {
      entries['text/html'] = new Blob([fakeClip.html], { type: 'text/html' })
    }
    return Object.keys(entries).length > 0 ? [new ClipboardItem(entries)] : []
  }
  clipboard.write = async () => {}
  clipboard.availableFormats = () => {
    const fmts = []
    if (fakeClip.text) fmts.push('text/plain')
    if (fakeClip.html) fmts.push('text/html')
    if ((fakeClip.pngBuf && fakeClip.pngBuf.length > 0) || (fakeClip.image && !fakeClip.image.isEmpty())) {
      fmts.push('image/png')
    }
    return fmts
  }
  clipboard.has = (fmt) => clipboard.availableFormats().includes(fmt)
  clipboard.clear = () => {
    fakeClip.text = ''
    fakeClip.html = ''
    fakeClip.pngBuf = null
    fakeClip.image = nativeImage.createEmpty()
  }

  // Block any external network calls via net.fetch AND across ALL Chromium sessions (renderer, web tools, dynamically created)
  const origNetFetch = net.fetch.bind(net)
  let mainExternalBlocks = 0
  let sessionExternalBlocks = 0
  const externalSessionListeners = []
  const isExternalUrl = (rawUrl) => /^(?:https?|wss?):\/\//i.test(String(rawUrl || ''))

  const installSessionBlocker = (ses) => {
    if (!ses || !ses.webRequest || ses.__mvCompatBlockerInstalled) return
    ses.__mvCompatBlockerInstalled = true
    const origOnBeforeRequest = ses.webRequest.onBeforeRequest.bind(ses.webRequest)
    const externalFilter = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }
    const makeGuardListener = (downstream) => {
      const listener = (details, callback) => {
        if (isExternalUrl(details?.url)) {
          sessionExternalBlocks++
          if (typeof downstream === 'function') {
            try {
              downstream(details, () => {})
            } catch {
              // ignore downstream audit error
            }
          }
          callback({ cancel: true })
          return
        }
        if (typeof downstream === 'function') {
          downstream(details, callback)
          return
        }
        callback({ cancel: false })
      }
      return listener
    }
    const defaultListener = makeGuardListener(null)
    externalSessionListeners.push(defaultListener)
    origOnBeforeRequest(externalFilter, defaultListener)
    ses.webRequest.onBeforeRequest = (filterOrListener, maybeListener) => {
      if (typeof filterOrListener === 'function') {
        const chained = makeGuardListener(filterOrListener)
        externalSessionListeners.push(chained)
        return origOnBeforeRequest(chained)
      }
      if (typeof maybeListener === 'function') {
        const chained = makeGuardListener(maybeListener)
        externalSessionListeners.push(chained)
        return origOnBeforeRequest(filterOrListener, chained)
      }
      return origOnBeforeRequest(externalFilter, defaultListener)
    }
  }

  app.on('session-created', (ses) => {
    installSessionBlocker(ses)
  })

  if (phase === 'seed_v023' || phase === 'seed_v022' || phase === 'probe_nonforced_snapshot') {
    // Allow local bare-repo git sync even on completely air-gapped machines (external URLs remain hard-blocked).
    net.isOnline = () => true
  }
  net.fetch = (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input && input.url ? String(input.url) : ''
    if (rawUrl.startsWith('file://')) {
      const targetFile = fileURLToPath(rawUrl)
      assertInsideRoot(tempRoot, targetFile, 'net.fetch(file://)')
      return origNetFetch(input, init)
    }
    mainExternalBlocks++
    throw new Error(`[ISOLATION VIOLATION] External net.fetch blocked: ${rawUrl}`)
  }

  app.on('browser-window-created', (_e, win) => {
    win.webContents.setBackgroundThrottling(false)
  })

  // Load the isolated target version entry
  require(entry)
  await app.whenReady()
  installSessionBlocker(session.defaultSession)
  installSessionBlocker(session.fromPartition('persist:markvault-web-tools'))

  const win = await waitFor('workspace window', () =>
    BrowserWindow.getAllWindows().find(
      (w) => !w.isDestroyed() && w.webContents.getURL().includes('#workspace')
    )
  )
  const page = win.webContents
  const evalJs = (fn, ...args) =>
    page.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true)
  await waitFor('workspace sidebar ready', () =>
    evalJs(() => Boolean(document.querySelector('[aria-label="笔记目录"]')))
  )

  const stateDoc = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const input = stateDoc.input || {}
  const saveOutput = (output) => {
    stateDoc.output = output
    fs.writeFileSync(stateFile, JSON.stringify(stateDoc, null, 2))
  }

  const webToolsPartition = session.fromPartition('persist:markvault-web-tools')
  const readWebToolCookie = async () => {
    const cookies = await webToolsPartition.cookies.get({ name: 'mv_step0_partition' })
    return cookies[0]?.value ?? null
  }
  const writeWebToolCookie = async (value) => {
    await webToolsPartition.cookies.set({
      url: 'https://compat-synthetic.invalid',
      name: 'mv_step0_partition',
      value,
      expirationDate: Math.floor(Date.now() / 1000) + 86400 * 30
    })
    await webToolsPartition.cookies.flushStore()
    const verified = await readWebToolCookie()
    assert.equal(
      verified,
      value,
      `Failed to persist web session partition cookie (expected=${value}, got=${String(verified)})`
    )
  }

  const TRACKED_LS_KEYS = [
    'mv:noteListW',
    'mv:home:overviewOpen',
    'mv:lastToolPluginId',
    'mv:devtoolbox:tab',
    'mv:pluginDraft:builtin.sql-escape',
    'mv:api:envs:v1',
    'mv:api:bookmarks:v1',
    'mv:api:history:v1'
  ]

  const captureRendererUiState = async () => {
    const ls = await evalJs((keys) => {
      const out = {}
      for (const k of keys) out[k] = localStorage.getItem(k)
      return out
    }, TRACKED_LS_KEYS)
    return {
      localStorage: ls,
      webToolPartitionCookie: await readWebToolCookie()
    }
  }

  /**
   * Open the real builtin.api-client standalone window (sending ZERO HTTP requests)
   * and prove ApiClientTool reads back mv:api:envs:v1 (with `rows`), mv:api:bookmarks:v1,
   * and mv:api:history:v1.
   */
  const verifyApiClientAppReadback = async () => {
    await evalJs(() => window.api.openPluginWindow('builtin.api-client'))
    const pluginWin = await waitFor('builtin.api-client standalone window', () =>
      BrowserWindow.getAllWindows().find(
        (w) =>
          !w.isDestroyed() &&
          w !== win &&
          (w.getTitle().includes('API 接口调试') || w.webContents.getURL().includes('builtin.api-client'))
      )
    )
    const pluginEval = (fn, ...args) =>
      pluginWin.webContents.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true)

    await waitFor('ApiClientTool mounted', () =>
      pluginEval(() => Boolean(document.querySelector('[aria-label="当前环境"]')))
    )
    const check = await pluginEval(
      async ({ expectedEnvName, expectedBookmarkName, expectedHistoryName }) => {
        const envEl = document.querySelector('[aria-label="当前环境"]')
        const envText = envEl ? envEl.textContent || '' : ''
        const envLoaded = envText.includes(expectedEnvName)
        const bodyTextBefore = document.body.innerText || ''
        const resolvedUrlOk = bodyTextBefore.includes('实际请求：http://127.0.0.1:1/get')
        const historyLoaded =
          bodyTextBefore.includes('历史 (1)') && bodyTextBefore.includes(expectedHistoryName)

        const buttons = Array.from(document.querySelectorAll('button'))
        const bmBtn = buttons.find((b) => (b.textContent || '').includes('收藏 (1)'))
        let bookmarkLoaded = false
        if (bmBtn) {
          bmBtn.click()
          await new Promise((r) => setTimeout(r, 80))
          bookmarkLoaded = (document.body.innerText || '').includes(expectedBookmarkName)
          const histBtn = Array.from(document.querySelectorAll('button')).find((b) =>
            (b.textContent || '').includes('历史 (1)')
          )
          if (histBtn) histBtn.click()
        }
        return {
          ok: envLoaded && resolvedUrlOk && historyLoaded && bookmarkLoaded,
          envLoaded,
          resolvedUrlOk,
          historyLoaded,
          bookmarkLoaded
        }
      },
      {
        expectedEnvName: SYNTH_API_ENV_NAME,
        expectedBookmarkName: SYNTH_API_BOOKMARK_NAME,
        expectedHistoryName: SYNTH_API_HISTORY_NAME
      }
    )
    if (!pluginWin.isDestroyed()) {
      pluginWin.destroy()
    }
    return check
  }

  /**
   * Read back screenshot config/history, mock safeStorage AI secret digest (never returning secrets),
   * and vault AI conversation IDs (Group C2).
   */
  const readScreenshotAndSecretAndAiState = async () => {
    const scConfig = await evalJs(() => window.api.getScreenshotConfig())
    const scState = await evalJs(() => window.api.getScreenshotState())
    const aiCfg = await evalJs(() => window.api.getAiConfig())
    const vaultAiList = await evalJs(() => window.api.listAiConversations())

    let mockReadable = false
    let decryptedDigest = null
    try {
      const cfgRaw = JSON.parse(fs.readFileSync(path.join(userDataDir, 'markvault-config.json'), 'utf8'))
      const prof = Array.isArray(cfgRaw.aiProfiles)
        ? cfgRaw.aiProfiles.find((p) => p.id === (aiCfg?.activeProfileId || SYNTH_AI_PROFILE_ID))
        : null
      if (prof && prof.encryptedApiKey && prof.keyEncryptedWithOs) {
        const plain = safeStorage.decryptString(Buffer.from(prof.encryptedApiKey, 'base64'))
        mockReadable = plain.length > 0
        decryptedDigest = sha256Text(plain)
      }
    } catch {
      mockReadable = false
      decryptedDigest = null
    }

    return {
      screenshotReadback: {
        config: {
          capturePinShortcut: scConfig?.capturePinShortcut ?? '',
          hideMainWindow: Boolean(scConfig?.hideMainWindow),
          keepInTrayOnClose: Boolean(scConfig?.keepInTrayOnClose)
        },
        historyCount: Array.isArray(scState?.history) ? scState.history.length : -1
      },
      mockSecretReadback: {
        profileId: aiCfg?.activeProfileId ?? null,
        hasApiKey: Boolean(aiCfg?.hasApiKey),
        mockReadable,
        decryptedDigest
      },
      vaultAiConversationIds: Array.isArray(vaultAiList) ? vaultAiList.map((c) => c.id).sort() : []
    }
  }

  const verifyAssetsLoadInRenderer = async (relPaths) => {
    return evalJs(async (paths) => {
      const results = []
      for (const relPath of paths) {
        const loaded = await new Promise((resolve) => {
          const img = new Image()
          img.onload = () => resolve({ ok: img.naturalWidth > 0 && img.naturalHeight > 0, w: img.naturalWidth, h: img.naturalHeight })
          img.onerror = () => resolve({ ok: false, w: 0, h: 0 })
          img.src = `vault-asset://vault/${relPath}`
        })
        results.push({ relPath, ...loaded })
      }
      return results
    }, relPaths)
  }

  const readClipboardImageWithSha = async (clipboardImageId) => {
    if (!clipboardImageId) {
      return { clipboardImageReadbackOk: true, clipboardImageId: null, clipboardImageSha256: null }
    }
    // Older builds allow workspace reads. Current versions isolate clipboard data
    // to the clipboard renderer, including this synthetic fixture.
    let dataUrl
    if (await evalJs(() => typeof window.api.setClipboardPrivacy === 'function')) {
      await evalJs(() => window.api.openPluginWindow('builtin.clipboard-history'))
      const clipWindow = await waitFor('clipboard history renderer', () =>
        BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.isVisible() &&
          (w.getTitle().includes('剪贴板历史') || w.webContents.getURL().includes('builtin.clipboard-history'))))
      dataUrl = await clipWindow.webContents.executeJavaScript(
        'window.api.getClipboardHistoryImage(' + JSON.stringify(clipboardImageId) + ')', true)
      void clipWindow.webContents.executeJavaScript('window.api.closePluginWindow()', true).catch(() => {})
    } else {
      dataUrl = await evalJs(async (id) => window.api.getClipboardHistoryImage(id), clipboardImageId)
    }
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return {
        clipboardImageReadbackOk: false,
        clipboardImageId,
        clipboardImageSha256: null
      }
    }
    const commaIdx = dataUrl.indexOf(',')
    const bytes = commaIdx >= 0 ? Buffer.from(dataUrl.slice(commaIdx + 1), 'base64') : Buffer.alloc(0)
    return {
      clipboardImageReadbackOk: bytes.length > 0,
      clipboardImageId,
      clipboardImageSha256: bytes.length > 0 ? sha256Bytes(bytes) : null
    }
  }

  const collectNetworkAudit = async () => {
    const audit = await evalJs(async () => {
      if (typeof window.api.getNetworkAudit !== 'function') {
        return null
      }
      return window.api.getNetworkAudit()
    })
    if (!audit || !Array.isArray(audit.entries)) {
      return {
        present: false,
        mainExternalBlocks,
        sessionExternalBlocks,
        auditEntryCount: null
      }
    }
    return {
      present: true,
      mainExternalBlocks,
      sessionExternalBlocks,
      auditEntryCount: audit.entries.length
    }
  }

  if (phase === 'seed_v023') {
    const png1B64 = generateSyntheticPng(16, 16, [25, 118, 210, 255], 1).toString('base64')
    const png2B64 = generateSyntheticPng(16, 16, [211, 47, 47, 255], 2).toString('base64')
    const clipPngBuf = generateSyntheticPng(24, 24, [56, 142, 60, 255], 3)
    fakeClip.pngBuf = clipPngBuf
    fakeClip.image = nativeImage.createFromBuffer(clipPngBuf)

    const seedResult = await evalJs(
      async ({ png1B64, png2B64, remoteGitDir, vaultDir }) => {
        // 1. UI & Workbench localStorage prefs (using REAL ApiClientTool keys: mv:api:envs/bookmarks/history:v1)
        for (const id of ['home', 'library.all', 'library.tree', 'editor.empty']) {
          localStorage.setItem(`mv:pageGuideSeen:${id}`, '1')
        }
        localStorage.setItem('mv:noteListW', '312')
        localStorage.setItem('mv:home:overviewOpen', '1')
        localStorage.setItem('mv:lastToolPluginId', 'builtin.json-workbench')
        localStorage.setItem('mv:devtoolbox:tab', 'timestamp')
        localStorage.setItem('mv:pluginDraft:builtin.sql-escape', 'ORDER_1001\nORDER_1002\nORDER_1003')
        localStorage.setItem(
          'mv:api:envs:v1',
          JSON.stringify([
            {
              id: 'env-synth',
              name: 'SyntheticCompatEnv',
              rows: [
                { id: 'row-base', key: 'baseUrl', value: 'http://127.0.0.1:1', enabled: true },
                { id: 'row-tag', key: 'mockTag', value: 'step0-synth', enabled: true }
              ]
            }
          ])
        )
        localStorage.setItem(
          'mv:api:bookmarks:v1',
          JSON.stringify([
            {
              id: 'bm-synth-1',
              name: '合成收藏请求',
              method: 'GET',
              url: '{{baseUrl}}/health',
              params: [],
              headers: [],
              authKind: 'none',
              authToken: '',
              authUser: '',
              authPass: '',
              authKeyName: 'X-API-Key',
              authKeyIn: 'header',
              bodyKind: 'none',
              body: '',
              formRows: [],
              updatedAt: 1760000000000
            }
          ])
        )
        localStorage.setItem(
          'mv:api:history:v1',
          JSON.stringify([
            {
              id: 'hist-synth-1',
              name: '合成历史请求',
              method: 'GET',
              url: '{{baseUrl}}/ping',
              params: [],
              headers: [],
              authKind: 'none',
              authToken: '',
              authUser: '',
              authPass: '',
              authKeyName: 'X-API-Key',
              authKeyIn: 'header',
              bodyKind: 'none',
              body: '',
              formRows: [],
              status: 200,
              elapsedMs: 12,
              updatedAt: 1760000000000
            }
          ])
        )

        // 2. Recognizable global shortcuts (persisted in global-shortcuts.json without OS registration)
        await window.api.updateGlobalShortcut('quickSearch', { accelerator: 'Control+Alt+K', enabled: true })
        await window.api.updateGlobalShortcut('openJsonTool', { accelerator: 'Control+Alt+J', enabled: true })

        // 3. Recognizable plugin order, pinned state, optional builtin API client & synthetic custom plugin
        await window.api.installPluginManifest({ id: 'builtin.api-client' })
        await window.api.movePlugin({
          id: 'builtin.dev-toolbox',
          targetId: 'builtin.json-workbench',
          position: 'before'
        })
        await window.api.setPluginState('builtin.sql-escape', { pinned: true, enabled: true })
        await window.api.installPluginManifest({
          id: 'custom.step0-synthetic-trim',
          name: '合成裁剪插件',
          shortName: '合成裁剪',
          version: '1.0.0',
          author: 'CompatTest',
          description: 'Step 0 兼容性合成测试插件',
          icon: 'wand',
          category: 'text',
          kind: 'transform',
          compatibility: 'markvault',
          steps: [{ op: 'trimLines' }]
        })

        // 4. Persisted clipboard history image (captured from synthetic in-memory clipboard stand-in) & JSON draft
        const clipState = await window.api.captureClipboardHistoryNow()
        const clipImgItem = clipState.items.find((i) => i.kind === 'image')
        if (!clipImgItem) throw new Error('Failed to persist synthetic clipboard history image')
        await window.api.toggleClipboardHistoryPin(clipImgItem.id)

        // 4b. Persisted screenshot preferences (B10) & in-session screenshot history lifecycle check
        await window.api.updateScreenshotConfig({
          capturePinShortcut: 'Alt+Shift+S',
          hideMainWindow: false,
          keepInTrayOnClose: true
        })
        const shotCap = await window.api.captureClipboardImage()
        if (!shotCap || shotCap.error || !shotCap.dataUrl) {
          throw new Error(`Synthetic session screenshot capture failed: ${JSON.stringify(shotCap)}`)
        }
        const shotState = await window.api.getScreenshotState()
        const shotDecodeOk = await new Promise((resolve) => {
          const img = new Image()
          img.onload = () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0)
          img.onerror = () => resolve(false)
          img.src = shotState.history[0]?.dataUrl || shotCap.dataUrl
        })
        const screenshotSessionCaptureOk = shotState.history.length === 1 && shotDecodeOk

        await window.api.writeJsonWorkbenchDraft(
          JSON.stringify({ syntheticDraft: 'step0-json-draft-2026', items: ['alpha', 'beta'] }, null, 2)
        )

        // 5. Synthetic mock AI profile (encrypted via stubbed safeStorage, never calls network)
        await window.api.upsertAiProfile({
          id: 'profile-synth-step0',
          name: 'Synthetic Local Mock',
          provider: 'openai',
          baseUrl: 'http://127.0.0.1:1/v1',
          model: 'mock-model-v1',
          apiKey: 'mock-sk-step0-never-sent',
          temperature: 0.2,
          systemPrompt: '合成测试系统提示词'
        })

        // 6. Chinese nested folders + 随手记 folder
        const fRoot = await window.api.createFolder('项目档案', null)
        const fPlan = await window.api.createFolder('需求规划', fRoot.id)
        const fArch = await window.api.createFolder('历史归档', fPlan.id)
        const fScratch = await window.api.createFolder('随手记', null)

        // 7. Synthetic PNG attachments
        const att1 = await window.api.saveAttachmentBuffer(png1B64, 'sample-diagram-1.png', 'image/png')
        const att2 = await window.api.saveAttachmentBuffer(png2B64, 'sample-chart-2.png', 'image/png')

        // 8. Two notes with the SAME title but DIFFERENT IDs
        const sameA = await window.api.createNote({
          folderId: fPlan.id,
          title: '同名对比样本笔记',
          contentMd: `# 同名笔记 A 正文\n\n唯一标识 SAMPLE_A_BODY_ALPHA_101\n\n![示意图1](${att1.relPath})\n`
        })
        const sameB = await window.api.createNote({
          folderId: fArch.id,
          title: '同名对比样本笔记',
          contentMd: `# 同名笔记 B 正文\n\n唯一标识 SAMPLE_B_BODY_BETA_202\n\n![图表2](${att2.relPath})\n`
        })
        await window.api.updateNote(sameA.id, { isPinned: true, isFavorite: true })

        // Tags & note_tags
        await window.api.createAndAttachTag(sameA.id, '核心设计', '#2563eb')
        await window.api.createAndAttachTag(sameA.id, '待复盘', '#16a34a')
        await window.api.createAndAttachTag(sameB.id, '待复盘', '#16a34a')

        // Manual version history in history.sqlite
        await window.api.saveNoteVersion(sameA.id, '初始里程碑快照')

        // Scratch note (随手记)
        const scratchNote = await window.api.createNote({
          folderId: fScratch.id,
          title: '随手记合成样本',
          contentMd: '随手记内容 SCRATCH_PAD_SYNTH_303'
        })

        // 9. Locked note
        await window.api.setupLockPassword('MockLock#2026', '合成测试锁提示')
        const lockedNote = await window.api.createNote({
          folderId: fRoot.id,
          title: '加密锁定样本笔记',
          contentMd: '锁定正文 LOCKED_SECRET_404'
        })
        await window.api.setNoteLocked(lockedNote.id, true)

        // 10. Conflict copy (via stale baseRevision)
        const conflictBase = await window.api.createNote({
          folderId: fRoot.id,
          title: '冲突基准样本笔记',
          contentMd: '基准初始正文 v1'
        })
        await window.api.updateNote(conflictBase.id, { contentMd: '基准更新正文 v2' })
        const conflictRes = await window.api.updateNoteChecked(
          conflictBase.id,
          { contentMd: '并发冲突分支正文 v2-alt' },
          1
        )
        if (conflictRes.status !== 'conflict') {
          throw new Error(`Expected conflict copy, got ${conflictRes.status}`)
        }

        // 11. Permanent delete tombstone (create -> delete -> emptyTrash BEFORE creating trash note)
        const purgedNote = await window.api.createNote({
          title: '永久删除墓碑样本',
          contentMd: '即将永久清空 TOMBSTONE_505'
        })
        await window.api.deleteNote(purgedNote.id)
        await window.api.emptyTrash()

        // 12. Trash record (soft-deleted, retained in trash)
        const trashNote = await window.api.createNote({
          title: '废纸篓保留样本',
          contentMd: '废纸篓正文 TRASH_606'
        })
        await window.api.deleteNote(trashNote.id)

        // 13. Three future reminders: interval, paused, unexpired snoozed
        const now = Date.now()
        const remInterval = await window.api.createReminder({
          title: '周期复盘提醒样本',
          detail: '工作日固定节奏',
          noteId: sameA.id,
          mode: 'interval',
          intervalMinutes: 60,
          intervalDays: 'weekdays',
          windowStartMin: 540,
          windowEndMin: 1080,
          anchorAt: now + 6 * 3_600_000
        })
        const remPaused = await window.api.createReminder({
          title: '暂停提醒样本',
          detail: '暂不触发',
          noteId: sameB.id,
          mode: 'interval',
          intervalMinutes: 90,
          intervalDays: 'daily',
          anchorAt: now + 8 * 3_600_000
        })
        await window.api.setReminderPaused(remPaused.id, true)

        const remSnoozed = await window.api.createReminder({
          title: '稍后提醒样本',
          detail: '未到期稍后提醒',
          noteId: sameA.id,
          mode: 'interval',
          intervalMinutes: 240,
          intervalDays: 'daily',
          anchorAt: now + 4 * 3_600_000
        })
        const snoozeRes = await window.api.snoozeReminderWithResult(remSnoozed.id, 60)
        if (snoozeRes.mergedIntoNext || !snoozeRes.item.snoozeUntil) {
          throw new Error(`Failed to set unexpired snooze_until: ${JSON.stringify(snoozeRes)}`)
        }

        // 14. Vault AI conversation + Vaultless AI conversation (B11: strictly separated) & local backup
        await window.api.saveAiConversation({
          id: 'ai-conv-step0',
          title: '合成 AI 会话记录',
          noteId: sameA.id,
          noteTitle: sameA.title,
          pinned: true,
          model: 'mock-model-v1',
          profileId: 'profile-synth-step0',
          createdAt: now,
          updatedAt: now,
          messages: [
            { id: 'm1', role: 'user', content: '请总结合成测试要点', createdAt: now },
            { id: 'm2', role: 'assistant', content: '合成测试要点：按 ID 校对正文与附件摘要。', createdAt: now + 10 }
          ]
        })

        // Temporarily close vault to persist a vaultless AI conversation into userData/ai-conversations.json
        await window.api.closeVault()
        await window.api.saveAiConversation({
          id: 'ai-conv-vaultless-step0',
          title: '无仓库合成 AI 会话记录',
          noteId: null,
          noteTitle: null,
          pinned: true,
          model: 'mock-model-v1',
          profileId: 'profile-synth-step0',
          createdAt: now,
          updatedAt: now,
          messages: [
            { id: 'vm1', role: 'user', content: '无仓库模式合成问题', createdAt: now },
            { id: 'vm2', role: 'assistant', content: '无仓库模式合成回复。', createdAt: now + 10 }
          ]
        })
        const vaultlessList = await window.api.listAiConversations()
        await window.api.openVault(vaultDir)
        const vaultListAfterReopen = await window.api.listAiConversations()
        const vaultlessAiIsolationOk =
          vaultlessList.some((c) => c.id === 'ai-conv-vaultless-step0') &&
          !vaultlessList.some((c) => c.id === 'ai-conv-step0') &&
          vaultListAfterReopen.some((c) => c.id === 'ai-conv-step0') &&
          !vaultListAfterReopen.some((c) => c.id === 'ai-conv-vaultless-step0')

        await window.api.createLocalBackup()

        // 15. Configure local bare Git repo and generate sync snapshot (data/notes.sqlite) + sync_logs
        await window.api.updateGitConfig({
          remoteUrl: remoteGitDir,
          branch: 'main',
          authType: 'none',
          autoSyncEnabled: false,
          syncOnQuit: false,
          mirrorExportsMd: false
        })
        const syncRes = await window.api.syncNow()
        if (!syncRes.ok) {
          throw new Error(`Initial local bare Git sync failed: ${syncRes.message}`)
        }
        // Enable Strict Offline Mode in persisted config now that local bare-repo snapshot is created
        await window.api.setStrictOfflineMode(true)

        // 16. AFTER snapshot: write working-only unsynchronized note
        const workingOnlyNote = await window.api.createNote({
          folderId: fRoot.id,
          title: '仅工作库未同步笔记',
          contentMd: '仅存在工作库尚未进入快照 WORKING_ONLY_UNSYNCED_808'
        })

        return {
          ids: {
            sameAId: sameA.id,
            sameBId: sameB.id,
            scratchNoteId: scratchNote.id,
            lockedNoteId: lockedNote.id,
            conflictBaseId: conflictBase.id,
            conflictCopyId: conflictRes.conflictCopyId,
            purgedNoteId: purgedNote.id,
            trashNoteId: trashNote.id,
            workingOnlyNoteId: workingOnlyNote.id,
            att1Id: att1.id,
            att1RelPath: att1.relPath,
            att2Id: att2.id,
            att2RelPath: att2.relPath,
            remIntervalId: remInterval.id,
            remPausedId: remPaused.id,
            remSnoozedId: remSnoozed.id,
            clipboardImageId: clipImgItem.id
          },
          screenshotSessionCaptureOk,
          vaultlessAiIsolationOk
        }
      },
      { png1B64, png2B64, remoteGitDir, vaultDir }
    )

    await writeWebToolCookie('persisted-ok-2026')
    const rendererUiState = await captureRendererUiState()
    const apiWorkbenchReadback = await verifyApiClientAppReadback()
    const c2State = await readScreenshotAndSecretAndAiState()
    const networkAudit = await collectNetworkAudit()
    saveOutput({
      ids: seedResult.ids,
      screenshotSessionCaptureOk: seedResult.screenshotSessionCaptureOk,
      vaultlessAiIsolationOk: seedResult.vaultlessAiIsolationOk,
      rendererUiState,
      apiWorkbenchReadback,
      ...c2State,
      networkAudit
    })
    await delay(150)
    app.quit()
    return
  }

  if (phase === 'seed_v022') {
    const png1B64 = generateSyntheticPng(16, 16, [123, 31, 162, 255], 9).toString('base64')
    const clipPngBuf = generateSyntheticPng(20, 20, [0, 151, 167, 255], 10)
    fakeClip.pngBuf = clipPngBuf
    fakeClip.image = nativeImage.createFromBuffer(clipPngBuf)

    const ids = await evalJs(
      async ({ png1B64, remoteGitDir }) => {
        for (const id of ['home', 'library.all', 'library.tree', 'editor.empty']) {
          localStorage.setItem(`mv:pageGuideSeen:${id}`, '1')
        }
        localStorage.setItem('mv:noteListW', '296')
        localStorage.setItem('mv:home:overviewOpen', '1')
        localStorage.setItem('mv:lastToolPluginId', 'builtin.dev-toolbox')
        localStorage.setItem('mv:devtoolbox:tab', 'encoding')

        await window.api.updateGlobalShortcut('quickSearch', { accelerator: 'Control+Alt+K', enabled: true })
        await window.api.setPluginState('builtin.sql-escape', { pinned: true, enabled: true })
        const clipState = await window.api.captureClipboardHistoryNow()
        const clipImgItem = clipState.items.find((i) => i.kind === 'image')
        if (!clipImgItem) throw new Error('v0.2.2 failed to persist clipboard image')
        await window.api.toggleClipboardHistoryPin(clipImgItem.id)
        await window.api.writeJsonWorkbenchDraft(JSON.stringify({ legacyDraft: 'v0.2.2-draft' }))

        const fRoot = await window.api.createFolder('旧版归档目录', null)
        const att1 = await window.api.saveAttachmentBuffer(png1B64, 'legacy-v022-img.png', 'image/png')
        const note1 = await window.api.createNote({
          folderId: fRoot.id,
          title: '旧版 v0.2.2 样本笔记',
          contentMd: `# v0.2.2 旧库正文\n\nLEGACY_V022_BODY_111\n\n![旧版图片](${att1.relPath})\n`
        })
        await window.api.createAndAttachTag(note1.id, '旧版标签', '#0ea5e9')
        await window.api.saveNoteVersion(note1.id, 'v0.2.2 手动版本快照')

        const now = Date.now()
        const rem = await window.api.createReminder({
          title: 'v0.2.2 周期提醒',
          noteId: note1.id,
          mode: 'interval',
          intervalMinutes: 120,
          intervalDays: 'daily',
          anchorAt: now + 5 * 3_600_000
        })
        await window.api.createLocalBackup()

        await window.api.updateGitConfig({
          remoteUrl: remoteGitDir,
          branch: 'main',
          authType: 'none',
          autoSyncEnabled: false,
          syncOnQuit: false,
          mirrorExportsMd: false
        })
        const syncRes = await window.api.syncNow()
        if (!syncRes.ok) throw new Error(`v0.2.2 sync failed: ${syncRes.message}`)
        await window.api.setStrictOfflineMode(true)

        const workingOnlyNote = await window.api.createNote({
          folderId: fRoot.id,
          title: 'v0.2.2 仅工作库笔记',
          contentMd: 'LEGACY_V022_WORKING_ONLY_222'
        })

        return {
          note1Id: note1.id,
          workingOnlyNoteId: workingOnlyNote.id,
          att1Id: att1.id,
          att1RelPath: att1.relPath,
          remId: rem.id,
          clipboardImageId: clipImgItem.id
        }
      },
      { png1B64, remoteGitDir }
    )

    await writeWebToolCookie('persisted-ok-2026')
    const rendererUiState = await captureRendererUiState()
    const networkAudit = await collectNetworkAudit()
    saveOutput({ ids, rendererUiState, networkAudit })
    await delay(150)
    app.quit()
    return
  }

  if (phase === 'noop_inspect') {
    if (input.simulateExternalNetworkEvent && externalSessionListeners.length > 0) {
      // Simulate an external outbound webRequest event WITHOUT sending any real network traffic
      externalSessionListeners[externalSessionListeners.length - 1](
        { url: 'https://simulated-blocked.invalid/step0-selfcheck', method: 'GET' },
        () => {}
      )
    }
    if (input.removeApiEnvsKey) {
      // Opt-in C1 negative test on isolated synthetic copy ONLY: remove real mv:api:envs:v1 key
      await evalJs(() => localStorage.removeItem('mv:api:envs:v1'))
    }
    const assetChecks = await verifyAssetsLoadInRenderer(input.assetRelPaths || [])
    const allAssetsLoadedInRenderer = assetChecks.every((c) => c.ok)
    const clipInfo = await readClipboardImageWithSha(input.clipboardImageId)
    const rendererUiState = await captureRendererUiState()
    const apiWorkbenchReadback = input.verifyApiClientReadback
      ? await verifyApiClientAppReadback()
      : undefined
    const c2State = input.checkC2State ? await readScreenshotAndSecretAndAiState() : {}
    const networkAudit = await collectNetworkAudit()
    if (!input.simulateMissingOutput) {
      saveOutput({
        assetChecks,
        allAssetsLoadedInRenderer,
        ...clipInfo,
        rendererUiState,
        ...(apiWorkbenchReadback ? { apiWorkbenchReadback } : {}),
        ...c2State,
        networkAudit
      })
    }
    await delay(120)
    app.quit()
    return
  }

  if (phase === 'append_marker') {
    const pngB64 = input.attachNewPng
      ? input.pngB64 || generateSyntheticPng(16, 16, [255, 160, 0, 255], 77).toString('base64')
      : null
    const res = await evalJs(
      async ({ noteId, marker, attachNewPng, pngB64, pngName }) => {
        const note = await window.api.getNote(noteId)
        if (!note) throw new Error(`Note not found: ${noteId}`)
        let addedAttachment = null
        let addition = `\n\n${marker}`
        if (attachNewPng && pngB64) {
          const att = await window.api.saveAttachmentBuffer(pngB64, pngName || 'added.png', 'image/png')
          addedAttachment = { id: att.id, relPath: att.relPath }
          addition += `\n\n![新增回退测试图片](${att.relPath})\n`
        }
        const updated = await window.api.updateNote(noteId, {
          contentMd: `${note.contentMd}${addition}`
        })
        return {
          noteId: updated.id,
          revision: updated.revision,
          addedAttachment
        }
      },
      {
        noteId: input.noteId,
        marker: input.marker,
        attachNewPng: Boolean(input.attachNewPng),
        pngB64,
        pngName: input.pngName
      }
    )
    const networkAudit = await collectNetworkAudit()
    saveOutput({ ...res, networkAudit })
    await delay(150)
    app.quit()
    return
  }

  if (phase === 'verify_then_append_b') {
    const noteA = await evalJs(async (id) => window.api.getNote(id), input.noteAId)
    assert.ok(noteA, `v0.2.3 could not read note A (${input.noteAId})`)
    const noteASha256 = sha256Text(noteA.contentMd)
    const noteAByteLength = Buffer.byteLength(noteA.contentMd, 'utf8')
    assert.equal(
      countOccurrences(noteA.contentMd, input.expectedMarkerA),
      1,
      `v0.2.3 expected marker A exactly once in note A (${input.noteAId})`
    )
    if (input.expectedNoteASha256) {
      assert.equal(
        noteASha256,
        input.expectedNoteASha256,
        `v0.2.3 readback of Note A full-body SHA-256 mismatch (expected=${shortHash(input.expectedNoteASha256)}, actual=${shortHash(noteASha256)})`
      )
    }

    const assetChecks = await verifyAssetsLoadInRenderer(input.assetRelPaths || [])
    const allAssetsLoadedInRenderer = assetChecks.every((c) => c.ok)
    const clipInfo = await readClipboardImageWithSha(input.clipboardImageId)

    const updatedB = await evalJs(
      async ({ noteBId, markerB }) => {
        const noteB = await window.api.getNote(noteBId)
        if (!noteB) throw new Error(`Note B not found: ${noteBId}`)
        return window.api.updateNote(noteBId, {
          contentMd: `${noteB.contentMd}\n\n${markerB}\n`
        })
      },
      { noteBId: input.noteBId, markerB: input.markerB }
    )
    const rendererUiState = await captureRendererUiState()
    const networkAudit = await collectNetworkAudit()
    saveOutput({
      noteBRevision: updatedB.revision,
      noteFullChecks: {
        [input.noteAId]: { contentSha256: noteASha256, contentByteLength: noteAByteLength }
      },
      assetChecks,
      allAssetsLoadedInRenderer,
      ...clipInfo,
      rendererUiState,
      networkAudit
    })
    await delay(150)
    app.quit()
    return
  }

  if (phase === 'verify_markers_and_assets') {
    const noteChecks = {}
    const noteFullChecks = {}
    for (const check of input.checks || []) {
      const note = await evalJs(async (id) => window.api.getNote(id), check.noteId)
      assert.ok(note, `Note missing on reopen: ${check.noteId}`)
      const occurrences = {}
      for (const m of check.mustContainOnce || []) {
        const cnt = countOccurrences(note.contentMd, m)
        assert.equal(cnt, 1, `Expected "${m}" once in note ${check.noteId}, found ${cnt}`)
        occurrences[m] = cnt
      }
      for (const bad of check.mustNotContain || []) {
        const cnt = countOccurrences(note.contentMd, bad)
        assert.equal(cnt, 0, `Cross-contamination: found "${bad}" in note ${check.noteId}`)
      }
      const fullSha = sha256Text(note.contentMd)
      const fullBytes = Buffer.byteLength(note.contentMd, 'utf8')
      noteFullChecks[check.noteId] = { contentSha256: fullSha, contentByteLength: fullBytes }
      noteChecks[check.noteId] = {
        revision: note.revision,
        contentSha256: shortHash(fullSha),
        contentByteLength: fullBytes,
        occurrences
      }
    }

    const assetChecks = await verifyAssetsLoadInRenderer(input.assetRelPaths || [])
    const allAssetsLoadedInRenderer = assetChecks.every((c) => c.ok)
    const clipInfo = await readClipboardImageWithSha(input.clipboardImageId)
    const rendererUiState = await captureRendererUiState()
    const networkAudit = await collectNetworkAudit()
    saveOutput({
      noteChecks,
      noteFullChecks,
      assetChecks,
      allAssetsLoadedInRenderer,
      ...clipInfo,
      rendererUiState,
      networkAudit
    })
    await delay(120)
    app.quit()
    return
  }

  if (phase === 'verify_recovery_draft_replayed') {
    const recovered = await waitFor('recovery draft applied to note', async () => {
      const note = await evalJs(async (id) => window.api.getNote(id), input.noteId)
      return note && note.contentMd === input.expectedBody ? note : null
    }, 10_000)
    const remainingDrafts = await evalJs(async () => window.api.listRecoveryDrafts())
    assert.equal(remainingDrafts.length, 0, 'Expected recovery-drafts.json to be cleared after replay')
    const fullSha = sha256Text(recovered.contentMd)
    const fullBytes = Buffer.byteLength(recovered.contentMd, 'utf8')
    const networkAudit = await collectNetworkAudit()
    saveOutput({
      noteId: recovered.id,
      revision: recovered.revision,
      contentSha256: shortHash(fullSha),
      noteFullChecks: {
        [recovered.id]: { contentSha256: fullSha, contentByteLength: fullBytes }
      },
      networkAudit
    })
    await delay(120)
    app.quit()
    return
  }

  if (phase === 'probe_nonforced_snapshot') {
    const res = await evalJs(async () => {
      await window.api.setStrictOfflineMode(false)
      const syncRes = await window.api.syncNow()
      await window.api.setStrictOfflineMode(true)
      if (!syncRes.ok) {
        throw new Error(`Non-forced snapshot probe syncNow failed: ${syncRes.message}`)
      }
      return { ok: syncRes.ok, status: syncRes.status }
    })
    const networkAudit = await collectNetworkAudit()
    saveOutput({ ...res, networkAudit })
    await delay(150)
    app.quit()
    return
  }

  throw new Error(`Unknown Electron compat phase: ${phase}`)
}

if (process.env.MARKVAULT_COMPAT_CHILD === '1') {
  runElectronChild().catch((err) => {
    console.error('[Compat Step 0 Child Error]', err)
    process.exit(1)
  })
} else {
  runParent()
}

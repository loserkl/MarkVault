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
  captureCompatSnapshot,
  compareCompatSnapshots
} = require('./compat-audit-lib.cjs')

function parseCliArgs(argv) {
  const opts = {
    releaseTag: DEFAULT_RELEASE_TAG,
    legacyTag: DEFAULT_LEGACY_TAG,
    reportJsonPath: null,
    keepTempOnFail: false,
    skipVitest: false
  }
  for (const arg of argv) {
    if (arg.startsWith('--release-tag=')) opts.releaseTag = arg.slice('--release-tag='.length)
    else if (arg.startsWith('--legacy-tag=')) opts.legacyTag = arg.slice('--legacy-tag='.length)
    else if (arg.startsWith('--report-json=')) opts.reportJsonPath = arg.slice('--report-json='.length)
    else if (arg === '--keep-temp-on-fail') opts.keepTempOnFail = true
    else if (arg === '--skip-vitest') opts.skipVitest = true
  }
  return opts
}

function gitOut(args, cwd = REPO_ROOT) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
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
  if (untar.error) throw untar.error
  if (untar.status !== 0) {
    throw new Error(`Failed to extract git archive for ${tagName} (exit ${untar.status})`)
  }

  return runIsolatedElectronViteBuild(buildDir, tagName)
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

  const copyList = [
    'src',
    'native',
    'resources',
    'package.json',
    'electron.vite.config.ts',
    'tsconfig.json',
    'tsconfig.node.json',
    'tsconfig.web.json',
    'tailwind.config.js',
    'postcss.config.js'
  ]
  for (const rel of copyList) {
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
  if (res.error) throw res.error
  if (res.status !== 0) {
    throw new Error(
      `Isolated electron-vite build failed for ${label} (exit ${res.status}):\n${res.stdout}\n${res.stderr}`
    )
  }

  const outDir = path.join(buildDir, 'out')
  const mainEntry = path.join(outDir, 'main', 'index.js')
  const preloadEntry = path.join(outDir, 'preload', 'index.js')
  assert.ok(fs.existsSync(mainEntry), `Missing built main entry for ${label}: ${mainEntry}`)
  assert.ok(fs.existsSync(preloadEntry), `Missing built preload entry for ${label}: ${preloadEntry}`)

  return {
    label,
    buildDir: resolveCanonicalPath(buildDir),
    outDir: resolveCanonicalPath(outDir),
    mainEntry: resolveCanonicalPath(mainEntry),
    mainSha256: fileSha256(mainEntry),
    preloadSha256: fileSha256(preloadEntry)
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

/**
 * Launch ONE isolated Electron instance serially for a given phase, waiting for clean exit (code 0).
 */
function runElectronPhase({ tempRoot, build, bundle, phase, payload = {} }) {
  assertInsideRoot(tempRoot, build.mainEntry, 'build.mainEntry')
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
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(
      `Electron compat phase "${phase}" (${build.label}) failed with exit code ${result.status}`
    )
  }

  assertConfigPathsIsolated(tempRoot, bundle.userDataDir)
  assertGitRepoConfigIsolated(tempRoot, bundle.vaultDir)
  const finalState = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  return finalState.output
}

function runParent() {
  const opts = parseCliArgs(process.argv.slice(2))
  const nodeMajor = Number.parseInt(process.versions.node.split('.')[0], 10)
  assert.ok(nodeMajor >= 22, `Step 0 requires Node 22+, found ${process.version}`)

  const gitStatusShort = gitOut(['status', '--short'])
  const headCommit = gitOut(['rev-parse', '--short', 'HEAD'])
  const headCommitFull = gitOut(['rev-parse', 'HEAD'])
  const releaseCommit = gitOut(['rev-parse', '--short', `${opts.releaseTag}^{commit}`])
  const legacyCommit = gitOut(['rev-parse', '--short', `${opts.legacyTag}^{commit}`])
  const candidateDiffStat = gitOut(['diff', '--stat', opts.releaseTag])
  const electronPkgVersion = require('electron/package.json').version

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-compat-step0-'))
  const frozenDirs = []
  let failed = false

  console.log(`[Compat Step 0] Isolated temp root: ${tempRoot}`)
  console.log(
    `[Compat Step 0] Env: Node ${process.version} | Electron ${electronPkgVersion} | ${process.platform} ${process.arch} | HEAD=${headCommit} | release=${opts.releaseTag}(${releaseCommit}) | legacy=${opts.legacyTag}(${legacyCommit})`
  )

  try {
    // 0.1 Build release tags and candidate into three completely separate out/ trees
    console.log('[Compat Step 0] Building isolated out/ trees for v0.2.3, v0.2.2, and candidate...')
    const buildRelease = buildGitTagIsolated(opts.releaseTag, tempRoot)
    const buildLegacy = buildGitTagIsolated(opts.legacyTag, tempRoot)
    const buildCandidate = buildCandidateIsolated(tempRoot)

    assert.notEqual(buildRelease.outDir, buildCandidate.outDir)
    assert.notEqual(buildLegacy.outDir, buildCandidate.outDir)
    assert.notEqual(buildRelease.outDir, buildLegacy.outDir)

    const candidateEqualsRelease =
      buildCandidate.mainSha256 === buildRelease.mainSha256 &&
      buildCandidate.preloadSha256 === buildRelease.preloadSha256

    // 0.2 Seed rich master fixture using REAL v0.2.3
    console.log(`[Compat Step 0] Seeding rich master fixture using real ${opts.releaseTag}...`)
    const masterV023 = createEmptyBundle({
      tempRoot,
      name: 'master-v023',
      deviceName: 'CompatMaster-v023',
      withBareRemote: true
    })
    const seededV023 = runElectronPhase({
      tempRoot,
      build: buildRelease,
      bundle: masterV023,
      phase: 'seed_v023'
    })

    const masterV023Snapshot = captureCompatSnapshot(masterV023, {
      rendererUiState: seededV023.rendererUiState
    })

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

    // Freeze master-v023 read-only before cloning any control/experiment copies
    setTreeReadOnly(masterV023.bundleDir, true)
    frozenDirs.push(masterV023.bundleDir)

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
    const masterV022 = createEmptyBundle({
      tempRoot,
      name: 'master-v022',
      deviceName: 'CompatLegacy-v022',
      withBareRemote: true
    })
    const seededV022 = runElectronPhase({
      tempRoot,
      build: buildLegacy,
      bundle: masterV022,
      phase: 'seed_v022'
    })
    const masterV022Snapshot = captureCompatSnapshot(masterV022, {
      rendererUiState: seededV022.rendererUiState
    })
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
    const controlNoopOut1 = runElectronPhase({
      tempRoot,
      build: buildRelease,
      bundle: controlBundle,
      phase: 'noop_inspect',
      payload: {
        ids: seededV023.ids,
        assetRelPaths: [seededV023.ids.att1RelPath, seededV023.ids.att2RelPath],
        clipboardImageId: seededV023.ids.clipboardImageId
      }
    })
    const controlNoopOut2 = runElectronPhase({
      tempRoot,
      build: buildRelease,
      bundle: controlBundle,
      phase: 'noop_inspect',
      payload: {
        ids: seededV023.ids,
        assetRelPaths: [seededV023.ids.att1RelPath, seededV023.ids.att2RelPath],
        clipboardImageId: seededV023.ids.clipboardImageId
      }
    })
    const controlNoopSnap = captureCompatSnapshot(controlBundle, {
      rendererUiState: controlNoopOut2.rendererUiState
    })
    const controlNoopCompare = compareCompatSnapshots(masterV023Snapshot, controlNoopSnap, {})
    assert.equal(
      controlNoopCompare.ok,
      true,
      `Control no-op unexpectedly failed: ${JSON.stringify(controlNoopCompare.unexpectedDiffs, null, 2)}`
    )

    const controlMarker = '[CONTROL_V023_EDIT_MARKER_2026]'
    runElectronPhase({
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
    const controlReopenOut = runElectronPhase({
      tempRoot,
      build: buildRelease,
      bundle: controlBundle,
      phase: 'verify_markers_and_assets',
      payload: {
        checks: [
          { noteId: seededV023.ids.sameAId, mustContainOnce: [controlMarker], mustNotContain: [] }
        ],
        assetRelPaths: [seededV023.ids.att1RelPath, seededV023.ids.att2RelPath],
        clipboardImageId: seededV023.ids.clipboardImageId
      }
    })
    const controlEditSnap = captureCompatSnapshot(controlBundle, {
      rendererUiState: controlReopenOut.rendererUiState
    })
    const controlEditCompare = compareCompatSnapshots(masterV023Snapshot, controlEditSnap, {
      allowModifiedNoteIds: [seededV023.ids.sameAId],
      allowAdditionalNoteVersions: true
    })
    assert.equal(
      controlEditCompare.ok,
      true,
      `Control edit unexpectedly failed: ${JSON.stringify(controlEditCompare.unexpectedDiffs, null, 2)}`
    )

    // 0.3 Row 2: No-Op Upgrade (Candidate opens v0.2.3 sample, edits nothing, quits, reopens)
    console.log('[Compat Step 0] Running No-Op Upgrade with candidate...')
    const expNoopBundle = cloneFixtureBundle({
      sourceBundle: masterV023,
      targetBundleDir: path.join(tempRoot, 'exp-noop-candidate'),
      rootDir: tempRoot
    })
    runElectronPhase({
      tempRoot,
      build: buildCandidate,
      bundle: expNoopBundle,
      phase: 'noop_inspect',
      payload: {
        ids: seededV023.ids,
        assetRelPaths: [seededV023.ids.att1RelPath, seededV023.ids.att2RelPath],
        clipboardImageId: seededV023.ids.clipboardImageId
      }
    })
    const expNoopOut2 = runElectronPhase({
      tempRoot,
      build: buildCandidate,
      bundle: expNoopBundle,
      phase: 'noop_inspect',
      payload: {
        ids: seededV023.ids,
        assetRelPaths: [seededV023.ids.att1RelPath, seededV023.ids.att2RelPath],
        clipboardImageId: seededV023.ids.clipboardImageId
      }
    })
    const expNoopSnap = captureCompatSnapshot(expNoopBundle, {
      rendererUiState: expNoopOut2.rendererUiState
    })
    const expNoopCompare = compareCompatSnapshots(masterV023Snapshot, expNoopSnap, {})
    assert.equal(
      expNoopCompare.ok,
      true,
      `No-op upgrade found unexpected diffs: ${JSON.stringify(expNoopCompare.unexpectedDiffs, null, 2)}`
    )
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

    const stepAOut = runElectronPhase({
      tempRoot,
      build: buildCandidate,
      bundle: expRollbackBundle,
      phase: 'append_marker',
      payload: {
        noteId: seededV023.ids.sameAId,
        marker: markerA,
        attachNewPng: true,
        pngName: 'rollback-candidate-added.png'
      }
    })
    assert.ok(stepAOut.addedAttachment?.id && stepAOut.addedAttachment?.relPath)

    // Release v0.2.3 opens SAME evolving copy, verifies A + all 3 images load cleanly, edits B
    const stepBOut = runElectronPhase({
      tempRoot,
      build: buildRelease,
      bundle: expRollbackBundle,
      phase: 'verify_then_append_b',
      payload: {
        noteAId: seededV023.ids.sameAId,
        expectedMarkerA: markerA,
        noteBId: seededV023.ids.sameBId,
        markerB,
        assetRelPaths: [
          seededV023.ids.att1RelPath,
          seededV023.ids.att2RelPath,
          stepAOut.addedAttachment.relPath
        ]
      }
    })
    assert.equal(stepBOut.allAssetsLoadedInRenderer, true, 'v0.2.3 could not load old/new attachments via vault-asset://')

    // Candidate reopens SAME evolving copy and verifies A & B markers appear once each with zero cross-contamination
    const stepCOut = runElectronPhase({
      tempRoot,
      build: buildCandidate,
      bundle: expRollbackBundle,
      phase: 'verify_markers_and_assets',
      payload: {
        checks: [
          { noteId: seededV023.ids.sameAId, mustContainOnce: [markerA], mustNotContain: [markerB] },
          { noteId: seededV023.ids.sameBId, mustContainOnce: [markerB], mustNotContain: [markerA] }
        ],
        assetRelPaths: [
          seededV023.ids.att1RelPath,
          seededV023.ids.att2RelPath,
          stepAOut.addedAttachment.relPath
        ],
        clipboardImageId: seededV023.ids.clipboardImageId
      }
    })
    assert.equal(stepCOut.allAssetsLoadedInRenderer, true, 'Candidate could not load old/new attachments after v0.2.3 reopen')

    const expRollbackSnap = captureCompatSnapshot(expRollbackBundle, {
      rendererUiState: stepCOut.rendererUiState
    })
    const expRollbackCompare = compareCompatSnapshots(masterV023Snapshot, expRollbackSnap, {
      allowModifiedNoteIds: [seededV023.ids.sameAId, seededV023.ids.sameBId],
      allowAddedAttachmentIds: [stepAOut.addedAttachment.id],
      allowAddedNoteAttachmentKeys: [`${seededV023.ids.sameAId}::${stepAOut.addedAttachment.id}`],
      allowAdditionalNoteVersions: true
    })
    assert.equal(
      expRollbackCompare.ok,
      true,
      `Rollback-safe write found unexpected diffs: ${JSON.stringify(expRollbackCompare.unexpectedDiffs, null, 2)}`
    )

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
    const legacyReleaseOut = runElectronPhase({
      tempRoot,
      build: buildRelease,
      bundle: legacyViaRelease,
      phase: 'noop_inspect',
      payload: {
        ids: seededV022.ids,
        assetRelPaths: [seededV022.ids.att1RelPath],
        clipboardImageId: seededV022.ids.clipboardImageId
      }
    })
    const legacyCandidateOut = runElectronPhase({
      tempRoot,
      build: buildCandidate,
      bundle: legacyViaCandidate,
      phase: 'noop_inspect',
      payload: {
        ids: seededV022.ids,
        assetRelPaths: [seededV022.ids.att1RelPath],
        clipboardImageId: seededV022.ids.clipboardImageId
      }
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

    assert.equal(
      legacyReleaseCompare.ok,
      true,
      `Legacy v0.2.2 -> v0.2.3 failed: ${JSON.stringify(legacyReleaseCompare.unexpectedDiffs, null, 2)}`
    )
    assert.equal(
      legacyCandidateCompare.ok,
      true,
      `Legacy v0.2.2 -> candidate failed: ${JSON.stringify(legacyCandidateCompare.unexpectedDiffs, null, 2)}`
    )
    assert.equal(
      legacyCrossCompare.ok,
      true,
      `Legacy v0.2.2 upgrade diverged between v0.2.3 and candidate: ${JSON.stringify(legacyCrossCompare.unexpectedDiffs, null, 2)}`
    )

    // 0.3 Row 5 (Live Electron Crash Recovery Draft Replay): verify .local/recovery-drafts.json recovers cleanly on Candidate startup
    console.log('[Compat Step 0] Verifying .local/recovery-drafts.json auto-recovery on Candidate startup...')
    const recoveryDraftBundle = cloneFixtureBundle({
      sourceBundle: masterV023,
      targetBundleDir: path.join(tempRoot, 'exp-recovery-draft'),
      rootDir: tempRoot
    })
    const recoveredDraftBody = '崩溃前未落盘恢复草稿正文_RECOVERED_BY_CANDIDATE_2026'
    const scratchNoteMeta = masterV023Snapshot.workingDb.notes[seededV023.ids.scratchNoteId]
    fs.writeFileSync(
      path.join(recoveryDraftBundle.vaultDir, '.local', 'recovery-drafts.json'),
      JSON.stringify(
        {
          version: 1,
          drafts: [
            {
              noteId: seededV023.ids.scratchNoteId,
              title: scratchNoteMeta.title,
              contentMd: recoveredDraftBody,
              baseRevision: scratchNoteMeta.revision,
              editSeq: 1,
              savedAt: Date.now()
            }
          ]
        },
        null,
        2
      )
    )
    const recoveryDraftOut = runElectronPhase({
      tempRoot,
      build: buildCandidate,
      bundle: recoveryDraftBundle,
      phase: 'verify_recovery_draft_replayed',
      payload: {
        noteId: seededV023.ids.scratchNoteId,
        expectedBody: recoveredDraftBody
      }
    })
    const recoveryDraftSnap = captureCompatSnapshot(recoveryDraftBundle)
    const recoveryDraftCompare = compareCompatSnapshots(masterV023Snapshot, recoveryDraftSnap, {
      allowModifiedNoteIds: [seededV023.ids.scratchNoteId],
      allowAdditionalNoteVersions: true
    })
    assert.equal(
      recoveryDraftCompare.ok,
      true,
      `Recovery draft replay caused unexpected diffs: ${JSON.stringify(recoveryDraftCompare.unexpectedDiffs, null, 2)}`
    )
    assert.equal(
      Object.keys(recoveryDraftSnap.localArtifacts.recoveryDrafts).length,
      0,
      'Applied recovery draft should be cleared after successful persistence'
    )

    // 0.3 Row 5 (Optional integrated Vitest run of fault & reliability suites unless --skip-vitest)
    let vitestSummary = { skipped: true }
    if (!opts.skipVitest) {
      console.log('[Compat Step 0] Running Vitest fault/sync/legacy compatibility suites...')
      const vitestFiles = [
        'tests/compat-baseline.test.ts',
        'tests/sync-race.test.ts',
        'tests/architecture-reliability.test.ts',
        'tests/p0-data-safety.test.ts'
      ]
      const vRes = spawnSync(process.execPath, [path.join(__dirname, 'run-tests.mjs'), ...vitestFiles], {
        cwd: REPO_ROOT,
        stdio: 'inherit'
      })
      if (vRes.error) throw vRes.error
      assert.equal(vRes.status, 0, `Vitest compatibility suites failed with exit code ${vRes.status}`)
      vitestSummary = { skipped: false, passed: true, files: vitestFiles }
    }

    // Build privacy-safe structured report (ONLY synthetic IDs, diff fields, digests, counts)
    const report = {
      generatedAt: new Date().toISOString(),
      environment: {
        nodeVersion: process.version,
        electronVersion: electronPkgVersion,
        platform: process.platform,
        arch: process.arch,
        osRelease: os.release(),
        gitStatusShort: gitStatusShort ? gitStatusShort.split('\n') : [],
        headCommit,
        headCommitFull,
        releaseTag: opts.releaseTag,
        releaseCommit,
        legacyTag: opts.legacyTag,
        legacyCommit,
        candidateDiffStat: candidateDiffStat || '(identical to release tag)',
        candidateEqualsRelease
      },
      builds: {
        release: {
          label: buildRelease.label,
          mainSha256: shortHash(buildRelease.mainSha256),
          preloadSha256: shortHash(buildRelease.preloadSha256)
        },
        legacy: {
          label: buildLegacy.label,
          mainSha256: shortHash(buildLegacy.mainSha256),
          preloadSha256: shortHash(buildLegacy.preloadSha256)
        },
        candidate: {
          label: buildCandidate.label,
          mainSha256: shortHash(buildCandidate.mainSha256),
          preloadSha256: shortHash(buildCandidate.preloadSha256)
        }
      },
      fixtures: {
        v023Master: {
          syntheticIds: seededV023.ids,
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
                aiConversations: Object.keys(masterV023Snapshot.localArtifacts.aiConversations).length,
                clipboardItems: masterV023Snapshot.userData.clipboardHistory.itemCount
              }
            : {},
          workingOnlyExcludedFromSnapshot: true,
          schemaVersion: masterV023Snapshot.workingDb.appMeta.schema_version,
          configDigest: shortHash(sha256Text(JSON.stringify(masterV023Snapshot.userData.config))),
          shortcutsDigest: shortHash(sha256Text(JSON.stringify(masterV023Snapshot.userData.shortcuts))),
          pluginsDigest: shortHash(sha256Text(JSON.stringify(masterV023Snapshot.userData.plugins))),
          jsonDraftDigest: shortHash(masterV023Snapshot.userData.jsonWorkbenchDraft.sha256)
        },
        v022Master: {
          syntheticIds: seededV022.ids,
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
          noopRuntimeDeltas: controlNoopCompare.runtimeDeltas,
          editUnexpectedDiffs: controlEditCompare.unexpectedDiffs.length,
          editExpectedDiffCount: controlEditCompare.expectedDiffs.length,
          editRuntimeDeltas: controlEditCompare.runtimeDeltas,
          networkExternalRequests:
            (controlNoopOut1.networkExternalCount || 0) +
            (controlNoopOut2.networkExternalCount || 0) +
            (controlReopenOut.networkExternalCount || 0)
        },
        noopUpgrade: {
          passed: true,
          unexpectedDiffs: expNoopCompare.unexpectedDiffs.length,
          runtimeDeltas: expNoopCompare.runtimeDeltas,
          workingOnlyPreserved: true,
          purgedTombstoneNotResurrected: true,
          allAssetsLoadedInRenderer: expNoopOut2.allAssetsLoadedInRenderer,
          clipboardImageReadbackOk: expNoopOut2.clipboardImageReadbackOk,
          webSessionPartitionIntact: expNoopOut2.rendererUiState.webToolPartitionCookie === 'persisted-ok-2026',
          networkExternalRequests: expNoopOut2.networkExternalCount || 0
        },
        rollbackSafeWrite: {
          passed: true,
          unexpectedDiffs: expRollbackCompare.unexpectedDiffs.length,
          expectedDiffCount: expRollbackCompare.expectedDiffs.length,
          declaredModifiedNoteIds: [seededV023.ids.sameAId, seededV023.ids.sameBId],
          declaredAddedAttachmentId: stepAOut.addedAttachment.id,
          v023LoadedOldAndNewAssets: stepBOut.allAssetsLoadedInRenderer,
          candidateLoadedOldAndNewAssets: stepCOut.allAssetsLoadedInRenderer,
          noteAChecks: stepCOut.noteChecks[seededV023.ids.sameAId],
          noteBChecks: stepCOut.noteChecks[seededV023.ids.sameBId],
          networkExternalRequests:
            (stepAOut.networkExternalCount || 0) +
            (stepBOut.networkExternalCount || 0) +
            (stepCOut.networkExternalCount || 0)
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
        faultAndSyncSuites: vitestSummary
      }
    }

    if (opts.reportJsonPath) {
      fs.mkdirSync(path.dirname(path.resolve(opts.reportJsonPath)), { recursive: true })
      fs.writeFileSync(opts.reportJsonPath, JSON.stringify(report, null, 2), 'utf8')
    }

    console.log('\n=== Step 0 Compatibility Baseline PASSED ===')
    console.log(JSON.stringify(report, null, 2))
  } catch (err) {
    failed = true
    throw err
  } finally {
    for (const dir of frozenDirs) {
      try {
        setTreeReadOnly(dir, false)
      } catch {
        // ignore
      }
    }
    if (failed && opts.keepTempOnFail) {
      console.error(`[Compat Step 0] Keeping temp root for failure diagnosis: ${tempRoot}`)
    } else {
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
  const entry = process.env.MARKVAULT_COMPAT_ENTRY
  const userDataDir = process.env.MARKVAULT_COMPAT_USER_DATA
  const sessionDataDir = process.env.MARKVAULT_COMPAT_SESSION_DATA
  const vaultDir = process.env.MARKVAULT_COMPAT_VAULT
  const remoteGitDir = process.env.MARKVAULT_COMPAT_REMOTE_GIT || ''
  const phase = process.env.MARKVAULT_COMPAT_PHASE
  const stateFile = process.env.MARKVAULT_COMPAT_STATE

  assert.ok(tempRoot && entry && userDataDir && sessionDataDir && vaultDir && phase && stateFile)

  // Strict pre-entry path isolation assertions
  assertInsideRoot(tempRoot, entry, 'child.entry')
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

  // Block any external network calls via net.fetch; permit ONLY file:// inside tempRoot
  const origNetFetch = net.fetch.bind(net)
  let externalNetAttempts = 0
  if (phase === 'seed_v023' || phase === 'seed_v022') {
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
    externalNetAttempts++
    throw new Error(`[ISOLATION VIOLATION] External net.fetch blocked: ${rawUrl}`)
  }

  app.on('browser-window-created', (_e, win) => {
    win.webContents.setBackgroundThrottling(false)
  })

  // Load the isolated target version entry
  require(entry)
  await app.whenReady()

  const win = await waitFor('workspace window', () =>
    BrowserWindow.getAllWindows().find(
      (w) => !w.isDestroyed() && w.webContents.getURL().includes('#workspace')
    )
  )
  const page = win.webContents
  const evalJs = (fn, ...args) =>
    page.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true)
  await waitFor('workspace sidebar ready', () =>
    evalJs(() => Boolean(document.querySelector('[aria-label="文件目录"]')))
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
  }

  const TRACKED_LS_KEYS = [
    'mv:noteListW',
    'mv:home:overviewOpen',
    'mv:lastToolPluginId',
    'mv:devtoolbox:tab',
    'mv:pluginDraft:builtin.sql-escape',
    'mv:api-workbench:envs:v1'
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

  const getNetworkExternalCount = async () => {
    const audit = await evalJs(async () => {
      if (typeof window.api.getNetworkAudit === 'function') {
        return window.api.getNetworkAudit()
      }
      return { entries: [] }
    })
    return externalNetAttempts + (Array.isArray(audit?.entries) ? audit.entries.length : 0)
  }

  if (phase === 'seed_v023') {
    const png1B64 = generateSyntheticPng(16, 16, [25, 118, 210, 255], 1).toString('base64')
    const png2B64 = generateSyntheticPng(16, 16, [211, 47, 47, 255], 2).toString('base64')
    const clipPngBuf = generateSyntheticPng(24, 24, [56, 142, 60, 255], 3)
    fakeClip.pngBuf = clipPngBuf
    fakeClip.image = nativeImage.createFromBuffer(clipPngBuf)

    const ids = await evalJs(
      async ({ png1B64, png2B64, remoteGitDir }) => {
        // 1. UI & Workbench localStorage prefs
        for (const id of ['home', 'library.all', 'library.tree', 'editor.empty']) {
          localStorage.setItem(`mv:pageGuideSeen:${id}`, '1')
        }
        localStorage.setItem('mv:noteListW', '312')
        localStorage.setItem('mv:home:overviewOpen', '1')
        localStorage.setItem('mv:lastToolPluginId', 'builtin.json-workbench')
        localStorage.setItem('mv:devtoolbox:tab', 'timestamp')
        localStorage.setItem('mv:pluginDraft:builtin.sql-escape', 'ORDER_1001\nORDER_1002\nORDER_1003')
        localStorage.setItem(
          'mv:api-workbench:envs:v1',
          JSON.stringify([
            { id: 'env-synth', name: 'SyntheticLocal', variables: [{ key: 'BASE_URL', value: 'http://127.0.0.1:1' }] }
          ])
        )

        // 2. Recognizable global shortcuts (persisted in global-shortcuts.json without OS registration)
        await window.api.updateGlobalShortcut('quickSearch', { accelerator: 'Control+Alt+K', enabled: true })
        await window.api.updateGlobalShortcut('openJsonTool', { accelerator: 'Control+Alt+J', enabled: true })

        // 3. Recognizable plugin order, pinned state & synthetic custom plugin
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

        // 14. Vault AI conversation & local backup (crash-recovery draft replay is verified on its own clone)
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
        }
      },
      { png1B64, png2B64, remoteGitDir }
    )

    await writeWebToolCookie('persisted-ok-2026')
    const rendererUiState = await captureRendererUiState()
    const networkExternalCount = await getNetworkExternalCount()
    saveOutput({ ids, rendererUiState, networkExternalCount })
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
    const networkExternalCount = await getNetworkExternalCount()
    saveOutput({ ids, rendererUiState, networkExternalCount })
    await delay(150)
    app.quit()
    return
  }

  if (phase === 'noop_inspect') {
    const assetChecks = await verifyAssetsLoadInRenderer(input.assetRelPaths || [])
    const allAssetsLoadedInRenderer = assetChecks.every((c) => c.ok)
    const clipReadback = input.clipboardImageId
      ? await evalJs(async (id) => {
          const dataUrl = await window.api.getClipboardHistoryImage(id)
          return Boolean(dataUrl && dataUrl.startsWith('data:image/png;base64,'))
        }, input.clipboardImageId)
      : true
    const rendererUiState = await captureRendererUiState()
    const networkExternalCount = await getNetworkExternalCount()
    saveOutput({
      assetChecks,
      allAssetsLoadedInRenderer,
      clipboardImageReadbackOk: clipReadback,
      rendererUiState,
      networkExternalCount
    })
    await delay(120)
    app.quit()
    return
  }

  if (phase === 'append_marker') {
    const pngB64 = input.attachNewPng
      ? generateSyntheticPng(16, 16, [255, 160, 0, 255], 77).toString('base64')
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
    const networkExternalCount = await getNetworkExternalCount()
    saveOutput({ ...res, networkExternalCount })
    await delay(150)
    app.quit()
    return
  }

  if (phase === 'verify_then_append_b') {
    const noteA = await evalJs(async (id) => window.api.getNote(id), input.noteAId)
    assert.ok(noteA, `v0.2.3 could not read note A (${input.noteAId})`)
    assert.equal(
      countOccurrences(noteA.contentMd, input.expectedMarkerA),
      1,
      `v0.2.3 expected marker A exactly once in note A (${input.noteAId})`
    )

    const assetChecks = await verifyAssetsLoadInRenderer(input.assetRelPaths || [])
    const allAssetsLoadedInRenderer = assetChecks.every((c) => c.ok)
    assert.equal(
      allAssetsLoadedInRenderer,
      true,
      `v0.2.3 failed to load assets via vault-asset://: ${JSON.stringify(assetChecks)}`
    )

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
    const networkExternalCount = await getNetworkExternalCount()
    saveOutput({
      noteBRevision: updatedB.revision,
      assetChecks,
      allAssetsLoadedInRenderer,
      networkExternalCount
    })
    await delay(150)
    app.quit()
    return
  }

  if (phase === 'verify_markers_and_assets') {
    const noteChecks = {}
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
      noteChecks[check.noteId] = {
        revision: note.revision,
        contentSha256: shortHash(sha256Text(note.contentMd)),
        occurrences
      }
    }

    const assetChecks = await verifyAssetsLoadInRenderer(input.assetRelPaths || [])
    const allAssetsLoadedInRenderer = assetChecks.every((c) => c.ok)
    assert.equal(
      allAssetsLoadedInRenderer,
      true,
      `Failed to load assets via vault-asset://: ${JSON.stringify(assetChecks)}`
    )

    const clipReadback = input.clipboardImageId
      ? await evalJs(async (id) => {
          const dataUrl = await window.api.getClipboardHistoryImage(id)
          return Boolean(dataUrl && dataUrl.startsWith('data:image/png;base64,'))
        }, input.clipboardImageId)
      : true
    assert.equal(clipReadback, true, 'Clipboard history image readback failed')

    const rendererUiState = await captureRendererUiState()
    const networkExternalCount = await getNetworkExternalCount()
    saveOutput({
      noteChecks,
      assetChecks,
      allAssetsLoadedInRenderer,
      clipboardImageReadbackOk: clipReadback,
      rendererUiState,
      networkExternalCount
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
    const networkExternalCount = await getNetworkExternalCount()
    saveOutput({
      noteId: recovered.id,
      revision: recovered.revision,
      contentSha256: shortHash(sha256Text(recovered.contentMd)),
      networkExternalCount
    })
    await delay(120)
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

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

// Re-exec under Electron Node ABI when system Node cannot load better-sqlite3.
if (!process.versions.electron && process.env.MARKVAULT_TUNING_NODE_REEXEC !== '1') {
  try {
    require('better-sqlite3')
  } catch {
    const electronBin = require('electron')
    const res = spawnSync(electronBin, [__filename, ...process.argv.slice(2)], {
      stdio: 'inherit',
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        MARKVAULT_TUNING_NODE_REEXEC: '1'
      }
    })
    process.exit(res.status ?? 1)
  }
}

const Database = require('better-sqlite3')
const esbuild = require('esbuild')
const {
  sha256Text,
  shortHash,
  resolveCanonicalPath,
  assertInsideRoot,
  assertConfigPathsIsolated,
  setTreeReadOnly,
  cloneFixtureBundle,
  generateSyntheticPng,
  computeBuildManifest,
  sanitizePublicReport
} = require('./compat-audit-lib.cjs')

const CANDIDATE_INPUTS = [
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

function parseCliArgs(argv) {
  const opts = {
    mode: 'all', // all | bench | perf | visual | plugins
    runs: 2,
    coldRuns: 0,
    workloads: new Set(['A', 'B', 'C']),
    compareRef: null,
    baseRef: null,
    overlayFiles: null,
    artifactsDir: null,
    tag: 'candidate',
    settleMs: [2000, 8000],
    typingChars: 100,
    hotIters: 30,
    benchIters: 30,
    warmupIters: 3,
    keepTempOnFail: false,
    verbose: false,
    visualTargets: null // comma list: home,clipboard,json,sql,api,search
  }
  for (const arg of argv) {
    if (arg.startsWith('--mode=')) opts.mode = arg.slice('--mode='.length)
    else if (arg.startsWith('--runs=')) opts.runs = Math.max(1, Number.parseInt(arg.slice('--runs='.length), 10) || 2)
    else if (arg.startsWith('--cold-runs=')) opts.coldRuns = Math.max(0, Number.parseInt(arg.slice('--cold-runs='.length), 10) || 0)
    else if (arg.startsWith('--workloads=')) {
      opts.workloads = new Set(
        arg
          .slice('--workloads='.length)
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      )
    } else if (arg.startsWith('--compare-ref=')) opts.compareRef = arg.slice('--compare-ref='.length)
    else if (arg.startsWith('--base-ref=')) opts.baseRef = arg.slice('--base-ref='.length)
    else if (arg.startsWith('--overlay-files=')) {
      opts.overlayFiles = arg
        .slice('--overlay-files='.length)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    } else if (arg.startsWith('--artifacts-dir=')) opts.artifactsDir = path.resolve(arg.slice('--artifacts-dir='.length))
    else if (arg.startsWith('--tag=')) opts.tag = arg.slice('--tag='.length)
    else if (arg === '--full-settle') opts.settleMs = [2000, 33000, 66000]
    else if (arg.startsWith('--settle-ms=')) {
      opts.settleMs = arg
        .slice('--settle-ms='.length)
        .split(',')
        .map((n) => Number.parseInt(n.trim(), 10))
        .filter((n) => Number.isFinite(n) && n >= 0)
    } else if (arg.startsWith('--typing-chars=')) opts.typingChars = Math.max(10, Number.parseInt(arg.slice('--typing-chars='.length), 10) || 100)
    else if (arg.startsWith('--hot-iters=')) opts.hotIters = Math.max(5, Number.parseInt(arg.slice('--hot-iters='.length), 10) || 30)
    else if (arg.startsWith('--bench-iters=')) opts.benchIters = Math.max(5, Number.parseInt(arg.slice('--bench-iters='.length), 10) || 30)
    else if (arg.startsWith('--visual-targets=')) {
      opts.visualTargets = new Set(
        arg
          .slice('--visual-targets='.length)
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      )
    } else if (arg === '--keep-temp-on-fail') opts.keepTempOnFail = true
    else if (arg === '--verbose') opts.verbose = true
  }
  return opts
}

function nowNs() {
  return process.hrtime.bigint()
}

function nsToMs(ns) {
  return Number(ns) / 1e6
}

function round2(n) {
  return Math.round(n * 100) / 100
}

function summarizeSamples(samples) {
  if (!samples || samples.length === 0) {
    return { count: 0, min: null, p50: null, p95: null, max: null, mean: null }
  }
  const sorted = [...samples].sort((a, b) => a - b)
  const at = (p) => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))
    return round2(sorted[idx])
  }
  const sum = sorted.reduce((acc, v) => acc + v, 0)
  return {
    count: sorted.length,
    min: round2(sorted[0]),
    p50: at(0.5),
    p95: at(0.95),
    max: round2(sorted[sorted.length - 1]),
    mean: round2(sum / sorted.length)
  }
}

function gitOut(args, cwd = REPO_ROOT) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
}

function checkProcess(result) {
  if (result.error) throw result.error
  if (result.status === 0) return
  const err = new Error(`Process failed (status=${result.status}):\n${result.stdout || ''}\n${result.stderr || ''}`)
  err.status = result.status
  throw err
}

// ---------- Deterministic Synthetic Dataset Generators (Batch 0 Spec) ----------

function generateSyntheticFileIndex(count = 100_000) {
  const names = new Array(count + 1)
  const foldedNames = new Array(count + 1)
  const parents = new Int32Array(count + 1)
  const kinds = new Uint8Array(count + 1)
  const depths = new Uint8Array(count + 1)

  names[0] = '/mock'
  foldedNames[0] = '/mock'
  parents[0] = -1
  kinds[0] = 1
  depths[0] = 0

  for (let i = 1; i <= count; i++) {
    const seq = (i * 7919) % count
    const name = `report-${String(seq).padStart(6, '0')}.md`
    names[i] = name
    foldedNames[i] = name
    parents[i] = 0
    kinds[i] = 0
    depths[i] = 1
  }

  return {
    scopeKey: '/mock',
    roots: ['/mock'],
    names,
    foldedNames,
    parents,
    kinds,
    depths,
    complete: true,
    builtAt: Date.now()
  }
}

function generateSyntheticJsonText(count = 25_000) {
  const arr = new Array(count)
  for (let i = 0; i < count; i++) {
    arr[i] = {
      id: i,
      customer: `华东用户${i}`,
      amount: i % 100,
      done: i % 2 === 0
    }
  }
  return JSON.stringify(arr)
}

function generateSyntheticSqlRows(count = 100_000) {
  const lines = new Array(count)
  for (let i = 0; i < count; i++) {
    lines[i] = `BILL-${String(i % 90000).padStart(6, '0')}`
  }
  return lines.join('\n')
}

function buildLongSyntheticMarkdown(targetChars, imageRelPaths, linkTargets) {
  const header = [
    `# 合成长文压测文档 (${targetChars} chars)`,
    '',
    '本文用于隔离性能测试，包含中英混排、表格、数学公式、代码块、双链与本地图片引用。',
    '',
    '## 数据对照表',
    '',
    '| 编号 | 区域 | 指标 Latency | 状态 | 备注 |',
    '| --- | --- | ---: | --- | --- |',
    '| R-001 | 华东一区 | 12.4 ms | Active | Baseline benchmark row |',
    '| R-002 | 华南二区 | 18.7 ms | Active | Mixed CJK/EN 表格测试 |',
    '| R-003 | 华北三区 | 9.2 ms | Paused | Synthetic payload row |',
    '',
    '## 公式与代码块',
    '',
    '行内公式 $E = mc^2$ 与块级公式：',
    '',
    '$$',
    'T_{p95} = \\inf \\{ x \\in \\mathbb{R} : F(x) \\ge 0.95 \\}',
    '$$',
    '',
    '```ts',
    'export function computeScore(rank: number, depth: number): number {',
    '  return rank * 1000 + depth',
    '}',
    '```',
    '',
    '## 双链与图片',
    '',
    ...linkTargets.map((t) => `- 关联文档：[[${t}]]`),
    '',
    ...imageRelPaths.map((rel, idx) => `![合成测试图 ${idx + 1}](${rel})`),
    ''
  ].join('\n')

  const block =
    '\n### 章节段落 Section\n\n' +
    '在本地优先知识库中，写作链路需要兼顾首次按键可见、中文输入法组合稳定、分栏预览追平以及可靠落盘。' +
    'Performance telemetry isolates main-process IPC, SQLite WAL writes, and renderer frame pacing without touching real user vaults.\n\n' +
    '| 字段 | 值 | 说明 |\n| --- | --- | --- |\n| batch | 0 | 固定合成表格片段 |\n'

  const parts = [header]
  let len = header.length
  let section = 1
  while (len < targetChars) {
    const piece = block.replace('Section', `Section ${section++}`)
    parts.push(piece)
    len += piece.length
  }
  const full = parts.join('')
  return full.slice(0, targetChars)
}

// ---------- Isolated Build Helpers ----------

function copyCandidateSource(destDir) {
  fs.mkdirSync(destDir, { recursive: true })
  for (const rel of CANDIDATE_INPUTS) {
    const src = path.join(REPO_ROOT, rel)
    if (!fs.existsSync(src)) continue
    fs.cpSync(src, path.join(destDir, rel), { recursive: true })
  }
}

function exportGitRefSource(gitRef, destDir) {
  fs.mkdirSync(destDir, { recursive: true })
  const tarBuf = execFileSync('git', ['archive', '--format=tar', gitRef], {
    cwd: REPO_ROOT,
    maxBuffer: 128 * 1024 * 1024
  })
  const untar = spawnSync('tar', ['-xf', '-', '-C', destDir], {
    input: tarBuf,
    stdio: ['pipe', 'inherit', 'inherit']
  })
  checkProcess(untar)
}

function buildIsolatedElectronApp(sourceDir, label) {
  const nmLink = path.join(sourceDir, 'node_modules')
  if (!fs.existsSync(nmLink)) {
    fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), nmLink, 'dir')
  }
  const viteBin = path.join(
    REPO_ROOT,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'electron-vite.cmd' : 'electron-vite'
  )
  const res = spawnSync(viteBin, ['build'], {
    cwd: sourceDir,
    stdio: 'pipe',
    encoding: 'utf8',
    env: { ...process.env }
  })
  checkProcess(res)

  const outDir = path.join(sourceDir, 'out')
  const mainEntry = path.join(outDir, 'main', 'index.js')
  assert.ok(fs.existsSync(mainEntry), `Missing built main entry for ${label}`)
  const manifest = computeBuildManifest(outDir)
  return {
    label,
    sourceDir: resolveCanonicalPath(sourceDir),
    outDir: resolveCanonicalPath(outDir),
    mainEntry: resolveCanonicalPath(mainEntry),
    manifestSha256: shortHash(manifest.manifestSha256)
  }
}

// ---------- Workload C Pure-Function Microbenchmarks ----------

function loadBenchModuleFromSource(sourceDir, relPath, shimExports, tempOutDir) {
  const absSrc = path.join(sourceDir, relPath)
  const raw = fs.readFileSync(absSrc, 'utf8')
  const shimPath = path.join(path.dirname(absSrc), `.__bench_${path.basename(absSrc)}`)
  const outFile = path.join(tempOutDir, `${path.basename(relPath, '.ts')}-${Math.random().toString(36).slice(2, 8)}.cjs`)
  fs.writeFileSync(shimPath, `${raw}\n${shimExports || ''}\n`, 'utf8')
  try {
    esbuild.buildSync({
      entryPoints: [shimPath],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      outfile: outFile,
      nodePaths: [path.join(REPO_ROOT, 'node_modules')],
      external: ['electron', 'better-sqlite3']
    })
  } finally {
    try {
      fs.unlinkSync(shimPath)
    } catch {
      // ignore
    }
  }
  return require(outFile)
}

function runWorkloadCMicrobenchmarks({ sourceDir, label, tempRoot, benchIters, warmupIters }) {
  const benchOutDir = path.join(tempRoot, 'bench-bundles', label.replace(/[^a-zA-Z0-9._-]/g, '_'))
  fs.mkdirSync(benchOutDir, { recursive: true })

  const folderMod = loadBenchModuleFromSource(
    sourceDir,
    'src/main/plugins/folderSearchService.ts',
    'export { queryCompactIndex as __bench_queryCompactIndex, parseSearchQuery as __bench_parseSearchQuery };',
    benchOutDir
  )
  const jsonMod = loadBenchModuleFromSource(sourceDir, 'src/renderer/src/utils/jsonTool.ts', '', benchOutDir)
  const sqlMod = loadBenchModuleFromSource(sourceDir, 'src/renderer/src/utils/sqlEscapeTool.ts', '', benchOutDir)
  const aiHistMod = loadBenchModuleFromSource(
    sourceDir,
    'src/main/core/aiHistoryStore.ts',
    'export function __bench_getCacheSize() { return HISTORY_CACHE.size; }',
    benchOutDir
  )

  const measureSync = (fn) => {
    for (let i = 0; i < warmupIters; i++) fn()
    const samples = []
    let lastResult
    for (let i = 0; i < benchIters; i++) {
      const t0 = nowNs()
      lastResult = fn()
      samples.push(nsToMs(nowNs() - t0))
    }
    return { stats: summarizeSamples(samples), lastResult }
  }

  // 1. Folder Search 100k synthetic index
  const compactIndex = generateSyntheticFileIndex(100_000)
  const parsedAll = folderMod.__bench_parseSearchQuery('report', 'all')
  const parsedSingle = folderMod.__bench_parseSearchQuery('report-000123', 'all')

  const fsAll = measureSync(() => folderMod.__bench_queryCompactIndex(compactIndex, parsedAll))
  const fsSingle = measureSync(() => folderMod.__bench_queryCompactIndex(compactIndex, parsedSingle))

  // 2. JSON 25k + 1k
  const json25k = generateSyntheticJsonText(25_000)
  const json1k = generateSyntheticJsonText(1_000)
  const jsonParse25k = measureSync(() => jsonMod.parseJsonWithDiagnostics(json25k))
  const jsonParse1k = measureSync(() => jsonMod.parseJsonWithDiagnostics(json1k))
  const parsed25kVal = jsonParse25k.lastResult.ok ? jsonParse25k.lastResult.value : []
  const emptySet = new Set()
  const precomputedIndex = jsonMod.getJsonTreeMatches(parsed25kVal, '华东')
  const treeCold = measureSync(() => jsonMod.buildVisibleTreeRows(parsed25kVal, emptySet, '华东', false, 400))
  const treeWarm = measureSync(() =>
    jsonMod.buildVisibleTreeRows(parsed25kVal, emptySet, '华东', false, 400, undefined, 0, precomputedIndex)
  )

  // 3. SQL 10k & 100k
  const sql10k = generateSyntheticSqlRows(10_000)
  const sql100k = generateSyntheticSqlRows(100_000)
  const sqlBench10k = measureSync(() => sqlMod.transformColumnToSql(sql10k, sqlMod.DEFAULT_SQL_ESCAPE_OPTIONS))
  const sqlBench100k = measureSync(() => sqlMod.transformColumnToSql(sql100k, sqlMod.DEFAULT_SQL_ESCAPE_OPTIONS))

  // 4. AI History 8-vault sequential write + read cache size probe
  const aiBaseDir = path.join(tempRoot, 'ai-probe', `${label}-${Date.now()}`)
  const vaultDirs = []
  for (let i = 0; i < 8; i++) {
    const dir = path.join(aiBaseDir, `vault-${i}`)
    vaultDirs.push(dir)
    aiHistMod.saveAiConversation(dir, {
      id: `conv-${i}`,
      title: `合成会话 ${i}`,
      noteId: `note-${i}`,
      noteTitle: `笔记 ${i}`,
      pinned: false,
      createdAt: 1000 + i,
      updatedAt: 2000 + i,
      messages: [
        { id: `u-${i}`, role: 'user', content: `合成测试消息 ${i}`, createdAt: 1000 + i },
        { id: `a-${i}`, role: 'assistant', content: `合成测试回复 ${i}`, createdAt: 2000 + i }
      ]
    })
  }
  const cacheSizeAfter8Writes = aiHistMod.__bench_getCacheSize()
  let allReadableCount = 0
  for (let i = 0; i < 8; i++) {
    const got = aiHistMod.getAiConversation(vaultDirs[i], `conv-${i}`)
    if (got && got.messages.length === 2) allReadableCount++
  }
  const cacheSizeAfter8Reads = aiHistMod.__bench_getCacheSize()
  fs.rmSync(aiBaseDir, { recursive: true, force: true })

  return {
    label,
    warmupIters,
    benchIters,
    folderSearch100kAllHit: {
      ...fsAll.stats,
      returnedPaths: fsAll.lastResult.paths.length,
      limited: fsAll.lastResult.limited,
      top3Digest: shortHash(sha256Text(JSON.stringify(fsAll.lastResult.paths.slice(0, 10).map((p) => p.path))))
    },
    folderSearch100kSingleHit: {
      ...fsSingle.stats,
      returnedPaths: fsSingle.lastResult.paths.length,
      limited: fsSingle.lastResult.limited,
      topPath: fsSingle.lastResult.paths[0]?.path ?? null
    },
    jsonParse25k: { ...jsonParse25k.stats, charCount: json25k.length, ok: jsonParse25k.lastResult.ok },
    jsonParse1k: { ...jsonParse1k.stats, charCount: json1k.length, ok: jsonParse1k.lastResult.ok },
    jsonTreeSearch25kCold400: { ...treeCold.stats, visibleRows: treeCold.lastResult.rows.length },
    jsonTreeSearch25kWarm400: { ...treeWarm.stats, visibleRows: treeWarm.lastResult.rows.length },
    sqlTransform10k: { ...sqlBench10k.stats, items: sqlBench10k.lastResult.items.length },
    sqlTransform100k: { ...sqlBench100k.stats, items: sqlBench100k.lastResult.items.length },
    aiHistoryCache8Vaults: {
      cacheSizeAfter8Writes,
      cacheSizeAfter8Reads,
      allDiskRecordsReadable: allReadableCount === 8
    }
  }
}

// ---------- Isolated Bundle Creation ----------

function createIsolatedBundle(tempRoot, name, extraConfig = {}) {
  const bundleDir = path.join(tempRoot, name)
  assertInsideRoot(tempRoot, bundleDir, `bundle(${name})`)
  const vaultDir = path.join(bundleDir, 'vault')
  const userDataDir = path.join(bundleDir, 'userData')
  const sessionDataDir = path.join(bundleDir, 'sessionData')
  fs.mkdirSync(vaultDir, { recursive: true })
  fs.mkdirSync(userDataDir, { recursive: true })
  fs.mkdirSync(sessionDataDir, { recursive: true })

  const canonicalVault = resolveCanonicalPath(vaultDir)
  fs.writeFileSync(
    path.join(userDataDir, 'markvault-config.json'),
    JSON.stringify(
      {
        currentVaultPath: canonicalVault,
        recentVaults: [canonicalVault],
        theme: 'light',
        deviceName: 'TuningBench-Host',
        memoryPolicy: 'balanced',
        windowBounds: { x: 80, y: 50, width: 1360, height: 860 },
        privacyNetwork: { strictOfflineMode: true },
        updatePrefs: { autoCheckEnabled: false, customFeedUrl: '' },
        vaultGitConfigs: {},
        ...extraConfig
      },
      null,
      2
    )
  )
  fs.writeFileSync(
    path.join(userDataDir, 'global-shortcuts.json'),
    JSON.stringify({ version: 1, highPriorityEnabled: false, items: {} }, null, 2)
  )
  const now = Date.now()
  fs.writeFileSync(
    path.join(userDataDir, 'clipboard-history.json'),
    JSON.stringify(
      {
        version: 1,
        monitoring: false,
        items: [
          {
            id: 'clip-synth-1',
            kind: 'text',
            value: '{"orderId":"ORD-2026-001","region":"华东","amount":128.5}',
            fingerprint: sha256Text('clip-synth-1'),
            savedAt: now - 30_000,
            pinned: true
          },
          {
            id: 'clip-synth-2',
            kind: 'text',
            value: 'SELECT bill_no, amount FROM orders WHERE status = 1;',
            fingerprint: sha256Text('clip-synth-2'),
            savedAt: now - 90_000,
            pinned: false
          },
          {
            id: 'clip-synth-3',
            kind: 'text',
            value: 'https://example.invalid/docs/markvault-tuning',
            fingerprint: sha256Text('clip-synth-3'),
            savedAt: now - 180_000,
            pinned: false
          }
        ]
      },
      null,
      2
    )
  )

  assertConfigPathsIsolated(tempRoot, userDataDir)
  return {
    rootDir: resolveCanonicalPath(tempRoot),
    bundleDir: resolveCanonicalPath(bundleDir),
    vaultDir: canonicalVault,
    userDataDir: resolveCanonicalPath(userDataDir),
    sessionDataDir: resolveCanonicalPath(sessionDataDir),
    remoteGitDir: null
  }
}

function populateWorkloadBMasterDb(bundle) {
  const dbPath = path.join(bundle.vaultDir, '.local', 'working.sqlite')
  const searchDbPath = path.join(bundle.vaultDir, '.local', 'search_fts.sqlite')
  assert.ok(fs.existsSync(dbPath), `Missing initialized working.sqlite at ${dbPath}`)
  assert.ok(fs.existsSync(searchDbPath), `Missing initialized search_fts.sqlite at ${searchDbPath}`)
  const assetsDir = path.join(bundle.vaultDir, 'assets', '2026', '12')
  fs.mkdirSync(assetsDir, { recursive: true })

  // Create 5 distinct synthetic PNG images
  const imageRelPaths = []
  for (let i = 1; i <= 5; i++) {
    const fileName = `synth-bench-${i}.png`
    const rel = `assets/2026/12/${fileName}`
    const png = generateSyntheticPng(160 + i * 20, 120 + i * 10, [(i * 47) % 255, (i * 97) % 255, (i * 151) % 255])
    fs.writeFileSync(path.join(assetsDir, fileName), png)
    imageRelPaths.push(rel)
  }

  const conn = new Database(dbPath)
  const searchConn = new Database(searchDbPath)
  try {
    const existingNotes = conn.prepare(`SELECT COUNT(*) AS cnt FROM notes WHERE is_deleted = 0`).get().cnt
    const now = Date.now()
    const folderId = 'folder-bench-root'
    conn
      .prepare(
        `INSERT OR IGNORE INTO folders (id, name, parent_id, sort_order, is_deleted, created_at, updated_at, updated_by)
         VALUES (?, ?, NULL, 0, 0, ?, ?, 'TuningBench-Host')`
      )
      .run(folderId, '压测目录', now - 10000, now - 10000)

    const insertNote = conn.prepare(
      `INSERT INTO notes (
         id, folder_id, title, content_md, summary, content_hash, revision, word_count,
         is_pinned, is_favorite, is_locked, is_conflict_copy, conflict_source_id,
         is_deleted, deleted_at, created_at, updated_at, updated_by
       ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, 0, 0, 0, 0, NULL, 0, NULL, ?, ?, 'TuningBench-Host')`
    )
    const insertFts = searchConn.prepare(`INSERT INTO notes_fts (note_id, title, content_md, tags_text) VALUES (?, ?, ?, '')`)
    const insertFtsMap = searchConn.prepare(`INSERT OR REPLACE INTO note_fts_map (note_id, fts_rowid) VALUES (?, ?)`)
    const insertAtt = conn.prepare(
      `INSERT OR IGNORE INTO attachments (id, rel_path, original_name, sha256, mime_type, size_bytes, is_deleted, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'image/png', ?, 0, ?, ?)`
    )
    const insertNoteAtt = conn.prepare(
      `INSERT OR IGNORE INTO note_attachments (note_id, attachment_id, is_deleted, updated_at) VALUES (?, ?, 0, ?)`
    )

    const long10kId = 'note-bench-long-10k'
    const long100kId = 'note-bench-long-100k'
    const guardId = 'note-bench-guard'
    const long10kBody = buildLongSyntheticMarkdown(10_000, imageRelPaths, ['合成笔记 0001', '合成笔记 0002'])
    const long100kBody = buildLongSyntheticMarkdown(100_000, imageRelPaths, ['合成笔记 0001', '合成笔记 0003'])
    const guardBody = 'GUARD_NOTE_UNTOUCHED_BODY_2026'

    const ftsQueue = []
    const tx = conn.transaction(() => {
      const attIds = []
      for (let i = 0; i < imageRelPaths.length; i++) {
        const rel = imageRelPaths[i]
        const abs = path.join(bundle.vaultDir, rel)
        const buf = fs.readFileSync(abs)
        const attId = `att-synth-bench-${i + 1}`
        attIds.push(attId)
        insertAtt.run(attId, rel, path.basename(rel), sha256Text(buf.toString('base64')), buf.length, now - 50, now - 50)
      }
      for (const [id, title, body, offset] of [
        [long10kId, '长文压测 10K', long10kBody, 10],
        [long100kId, '长文压测 100K', long100kBody, 20],
        [guardId, '保护对照笔记', guardBody, 30]
      ]) {
        const ts = now - offset
        insertNote.run(id, folderId, title, body, title, sha256Text(body), body.length, ts, ts)
        ftsQueue.push([id, title, body])
        if (id !== guardId) {
          for (const attId of attIds) insertNoteAtt.run(id, attId, ts)
        }
      }
      for (let i = 1; i <= 5000; i++) {
        const id = `note-synth-${String(i).padStart(4, '0')}`
        const title = `合成笔记 ${String(i).padStart(4, '0')}`
        const body = `# ${title}\n\n区域：华东${i % 20}，批次编号 B-${i}，关键词 benchmark-token-${i % 100}。\n`
        const ts = now - 1000 - i * 10
        insertNote.run(id, folderId, title, body, title, sha256Text(body), body.length, ts, ts)
        ftsQueue.push([id, title, body])
      }
    })
    tx()

    const ftsTx = searchConn.transaction(() => {
      for (const [id, title, body] of ftsQueue) {
        const ftsRes = insertFts.run(id, title, body)
        insertFtsMap.run(id, ftsRes.lastInsertRowid)
      }
    })
    ftsTx()
    conn.pragma('wal_checkpoint(TRUNCATE)')
    searchConn.pragma('wal_checkpoint(TRUNCATE)')
    const sentinelPath = path.join(bundle.vaultDir, '.local', '.clean-shutdown.json')
    if (fs.existsSync(sentinelPath)) fs.unlinkSync(sentinelPath)

    return {
      long10kId,
      long100kId,
      guardId,
      long10kSha: sha256Text(long10kBody),
      long100kSha: sha256Text(long100kBody),
      guardSha: sha256Text(guardBody),
      totalNotes: existingNotes + 5003,
      imageRelPaths
    }
  } finally {
    conn.close()
    searchConn.close()
  }
}

function runElectronPhase({ tempRoot, build, bundle, phase, payload = {}, disableBackgroundThrottling = false }) {
  assertInsideRoot(tempRoot, build.mainEntry, 'build.mainEntry')
  assertInsideRoot(tempRoot, bundle.vaultDir, 'bundle.vaultDir')
  assertInsideRoot(tempRoot, bundle.userDataDir, 'bundle.userDataDir')
  assertInsideRoot(tempRoot, bundle.sessionDataDir, 'bundle.sessionDataDir')
  assertConfigPathsIsolated(tempRoot, bundle.userDataDir)

  const stateFile = path.join(
    tempRoot,
    'phase-state',
    `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${phase}.json`
  )
  fs.mkdirSync(path.dirname(stateFile), { recursive: true })
  fs.writeFileSync(stateFile, JSON.stringify({ input: payload, output: null }, null, 2))

  const env = {
    ...process.env,
    MARKVAULT_TUNING_CHILD: '1',
    MARKVAULT_TUNING_TEMP_ROOT: resolveCanonicalPath(tempRoot),
    MARKVAULT_TUNING_ENTRY: build.mainEntry,
    MARKVAULT_TUNING_USER_DATA: bundle.userDataDir,
    MARKVAULT_TUNING_SESSION_DATA: bundle.sessionDataDir,
    MARKVAULT_TUNING_VAULT: bundle.vaultDir,
    MARKVAULT_TUNING_PHASE: phase,
    MARKVAULT_TUNING_STATE: stateFile,
    MARKVAULT_TUNING_DISABLE_THROTTLE: disableBackgroundThrottling ? '1' : '0',
    MARKVAULT_TUNING_VERBOSE: process.env.MARKVAULT_TUNING_VERBOSE || '0',
    MARKVAULT_HOT_UPDATES_DIR: path.join(bundle.userDataDir, 'updates')
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL

  const t0 = nowNs()
  const res = spawnSync(require('electron'), [__filename], {
    env,
    stdio: 'inherit',
    timeout: 180_000
  })
  const wallMs = round2(nsToMs(nowNs() - t0))
  checkProcess(res)
  assertConfigPathsIsolated(tempRoot, bundle.userDataDir)
  const finalState = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  return { ...finalState.output, processWallMs: wallMs }
}

// ---------- Electron Child Runtime ----------

async function waitFor(label, getValue, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const v = await getValue()
    if (v) return v
    await delay(25)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

function collectProcessMemorySnapshot(app, BrowserWindow) {
  const metrics = app.getAppMetrics()
  const byType = {}
  let totalWorkingSetKb = 0
  for (const m of metrics) {
    const ws = m.memory?.workingSetSize ?? 0
    totalWorkingSetKb += ws
    byType[m.type] = round2((byType[m.type] || 0) + ws / 1024)
  }
  const windows = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
  const visibleWindows = windows.filter((w) => w.isVisible())
  const mem = process.memoryUsage()
  return {
    totalWorkingSetMiB: round2(totalWorkingSetKb / 1024),
    byProcessTypeMiB: byType,
    processCount: metrics.length,
    browserWindowCount: windows.length,
    visibleWindowCount: visibleWindows.length,
    windowUrls: windows.map((w) => {
      const url = w.webContents.getURL()
      const idx = url.indexOf('#')
      return idx >= 0 ? url.slice(idx) : 'blank'
    }),
    mainHeapUsedMiB: round2(mem.heapUsed / 1048576),
    mainRssMiB: round2(mem.rss / 1048576),
    osFreeMemMiB: round2(os.freemem() / 1048576),
    osTotalMemMiB: round2(os.totalmem() / 1048576)
  }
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

  const childStartNs = nowNs()
  const tempRoot = process.env.MARKVAULT_TUNING_TEMP_ROOT
  const entry = process.env.MARKVAULT_TUNING_ENTRY
  const userDataDir = process.env.MARKVAULT_TUNING_USER_DATA
  const sessionDataDir = process.env.MARKVAULT_TUNING_SESSION_DATA
  const vaultDir = process.env.MARKVAULT_TUNING_VAULT
  const phase = process.env.MARKVAULT_TUNING_PHASE
  const stateFile = process.env.MARKVAULT_TUNING_STATE
  const disableThrottle = process.env.MARKVAULT_TUNING_DISABLE_THROTTLE === '1'
  const verbose = process.env.MARKVAULT_TUNING_VERBOSE === '1'
  const vlog = (...a) => {
    if (verbose) console.error('[TuningChild]', ...a)
  }

  assertInsideRoot(tempRoot, entry, 'child.entry')
  assertInsideRoot(tempRoot, userDataDir, 'child.userDataDir')
  assertInsideRoot(tempRoot, sessionDataDir, 'child.sessionDataDir')
  assertInsideRoot(tempRoot, vaultDir, 'child.vaultDir')
  assertInsideRoot(tempRoot, stateFile, 'child.stateFile')

  const stateObj = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  const payload = stateObj.input || {}

  app.setName('MarkVault Tuning Harness')
  app.setPath('userData', userDataDir)
  app.setPath('sessionData', sessionDataDir)

  // Strict OS & network isolation (mirrors test-compat-baseline.cjs)
  app.setLoginItemSettings = () => {}
  // Keep isolated test process visible so macOS background-plugin close doesn't hide mainWin
  app.hide = () => {}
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
  if (Notification && Notification.prototype) Notification.prototype.show = () => {}

  safeStorage.isEncryptionAvailable = () => true
  safeStorage.encryptString = (plain) => Buffer.from(`MOCK_SAFE_STORAGE:${plain}`, 'utf8')
  safeStorage.decryptString = (buf) => {
    const str = Buffer.from(buf).toString('utf8')
    return str.startsWith('MOCK_SAFE_STORAGE:') ? str.slice('MOCK_SAFE_STORAGE:'.length) : str
  }

  const fakeClip = { text: '', html: '', pngBuf: null, image: nativeImage.createEmpty() }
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
    if (fakeClip.text) entries['text/plain'] = new Blob([fakeClip.text], { type: 'text/plain' })
    if (fakeClip.html) entries['text/html'] = new Blob([fakeClip.html], { type: 'text/html' })
    return Object.keys(entries).length > 0 ? [new ClipboardItem(entries)] : []
  }
  clipboard.write = async () => {}
  clipboard.availableFormats = () => {
    const fmts = []
    if (fakeClip.text) fmts.push('text/plain')
    if (fakeClip.html) fmts.push('text/html')
    if (fakeClip.pngBuf && fakeClip.pngBuf.length > 0) fmts.push('image/png')
    return fmts
  }
  clipboard.has = (fmt) => clipboard.availableFormats().includes(fmt)
  clipboard.clear = () => {
    fakeClip.text = ''
    fakeClip.html = ''
    fakeClip.pngBuf = null
    fakeClip.image = nativeImage.createEmpty()
  }

  let externalNetworkBlocks = 0
  const origNetFetch = net.fetch.bind(net)
  const isExternalUrl = (rawUrl) => /^(?:https?|wss?):\/\//i.test(String(rawUrl || ''))
  const installSessionBlocker = (ses) => {
    if (!ses || !ses.webRequest || ses.__mvTuningBlocker) return
    ses.__mvTuningBlocker = true
    const origOnBefore = ses.webRequest.onBeforeRequest.bind(ses.webRequest)
    const filter = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }
    origOnBefore(filter, (details, cb) => {
      if (isExternalUrl(details?.url)) {
        externalNetworkBlocks++
        cb({ cancel: true })
        return
      }
      cb({ cancel: false })
    })
  }
  app.on('session-created', (ses) => installSessionBlocker(ses))
  net.fetch = (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input && input.url ? String(input.url) : ''
    if (rawUrl.startsWith('file://')) {
      assertInsideRoot(tempRoot, fileURLToPath(rawUrl), 'net.fetch(file://)')
      return origNetFetch(input, init)
    }
    externalNetworkBlocks++
    throw new Error(`[ISOLATION VIOLATION] External net.fetch blocked: ${rawUrl}`)
  }

  if (verbose) {
    app.on('browser-window-created', (_e, win) => {
      win.on('show', () => vlog('win:show', win.webContents.getURL().slice(-40)))
      win.on('hide', () => vlog('win:hide', win.webContents.getURL().slice(-40)))
      win.on('blur', () => vlog('win:blur', win.webContents.getURL().slice(-40)))
      win.on('focus', () => vlog('win:focus', win.webContents.getURL().slice(-40)))
    })
  }
  if (disableThrottle) {
    app.on('browser-window-created', (_e, win) => {
      win.webContents.setBackgroundThrottling(false)
    })
  }

  if (phase === 'plugin_resources') {
    const { desktopCapturer } = require('electron')
    systemPreferences.getMediaAccessStatus = () => 'denied'
    desktopCapturer.getSources = async () => { throw new Error('Screen capture blocked in resource test') }
  }

  // Load isolated entry
  require(entry)
  await app.whenReady()
  installSessionBlocker(session.defaultSession)
  installSessionBlocker(session.fromPartition('persist:markvault-web-tools'))

  const mainWin = await waitFor('workspace window', () =>
    BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes('#workspace'))
  )
  try {
    app.focus({ steal: true })
  } catch {
    // ignore on platforms without steal option
  }
  if (!mainWin.isDestroyed()) {
    mainWin.show()
    mainWin.focus()
  }
  const evalMain = (fn, ...args) => mainWin.webContents.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true)

  // Wait until workspace is genuinely interactive (nav rendered & boot splash gone)
  await waitFor('workspace interactive', () =>
    evalMain(() => {
      const hasNav = Boolean(document.querySelector('[aria-label="文件目录"]'))
      const splash = document.getElementById('mv-boot-splash')
      return hasNav && (!splash || splash.dataset.contentReady === 'true')
    })
  )
  const inputReadyMs = round2(nsToMs(nowNs() - childStartNs))

  // Dismiss first-run page guides inside test profile
  await evalMain(() => {
    for (const id of [
      'home',
      'library.all',
      'library.tree',
      'editor.empty',
      'plugin.builtin.clipboard-history',
      'plugin.builtin.json-workbench',
      'plugin.builtin.sql-escape',
      'plugin.builtin.api-client',
      'plugin.builtin.folder-search'
    ]) {
      localStorage.setItem(`mv:pageGuideSeen:${id}`, '1')
    }
  })

  const missedFrames = { raf_timeout: 0, disposed: 0 }
  const finish = (output) => {
    stateObj.output = {
      ...output,
      missedFrames,
      externalNetworkBlocks,
      backgroundThrottlingDisabled: disableThrottle,
      debuggerAttached: false
    }
    fs.writeFileSync(stateFile, JSON.stringify(stateObj, null, 2))
    app.quit()
  }

  if (phase === 'init_empty_vault') {
    await delay(300)
    finish({ inputReadyMs, initialized: true })
    return
  }

  const findPluginWindow = (pluginId) =>
    BrowserWindow.getAllWindows().find(
      (w) => !w.isDestroyed() && w.webContents.getURL().includes('#plugin') && w.isVisible() && !w.webContents.getURL().includes('__warm-standby__') &&
        (w.webContents.getURL().includes(`id=${encodeURIComponent(pluginId)}`) || true)
    )

  // A throttled/occluded window may stop producing frames. Never count the
  // harness deadline as an actual paint sample or lose the reopen checks.
  const awaitTwoRafs = async (wc, timeoutMs = 2000) => {
    let timer
    try {
      const status = await Promise.race([
        wc.executeJavaScript(
          `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve('raf'))))`,
          true
        ).catch(() => 'disposed'),
        new Promise((resolve) => { timer = setTimeout(() => resolve('raf_timeout'), timeoutMs) })
      ])
      if (status !== 'raf') missedFrames[status]++
      return status
    } finally {
      clearTimeout(timer)
    }
  }

  const installedForRun = new Set()
  const openStandalonePlugin = async (pluginId) => {
    // The isolated test profile starts with only the five default plugins.
    if (['builtin.api-client', 'builtin.folder-search'].includes(pluginId) && !installedForRun.has(pluginId)) {
      await evalMain(id => window.api.installPluginManifest({id}), pluginId)
      installedForRun.add(pluginId)
    }
    if (!mainWin.isDestroyed() && !mainWin.isVisible()) mainWin.show()
    const t0 = nowNs()
    vlog('openStandalonePlugin:start', pluginId)
    const openOk = await evalMain((id) => window.api.openPluginWindow(id), pluginId)
    vlog('openStandalonePlugin:openOk', pluginId, openOk)
    let lastDebug = []
    const targetWin = await waitFor(
      `plugin window ${pluginId} (openOk=${openOk})`,
      async () => {
        const allWins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
        lastDebug = allWins.map((w) => ({
          url: w.webContents.getURL().slice(-50),
          visible: w.isVisible(),
          focused: w.isFocused(),
          loading: w.webContents.isLoading()
        }))
        const wins = allWins.filter((w) => w.webContents.getURL().includes('#plugin') && w.isVisible())
        for (const w of wins) {
          const matched = await w.webContents
            .executeJavaScript(
              `(() => {
                const title = document.querySelector('.mv-dialog-heading h3')?.textContent?.trim() || '';
                const hash = window.location.hash || '';
                return { title, hash };
              })()`,
              true
            )
            .catch(() => null)
          if (!matched) continue
          const titleMap = {
            'builtin.clipboard-history': '剪贴板历史',
            'builtin.json-workbench': 'JSON',
            'builtin.sql-escape': 'SQL',
            'builtin.api-client': 'API',
            'builtin.folder-search': '文件'
          }
          const expectedTitlePart = titleMap[pluginId]
          if (matched.hash.includes(pluginId) || (expectedTitlePart && matched.title.includes(expectedTitlePart))) {
            return w
          }
        }
        return null
      },
      10_000
    ).catch((err) => {
      throw new Error(`${err.message} | windows=${JSON.stringify(lastDebug)}`)
    })
    // Wait for 2x rAF paintApprox2rAF in target plugin window
    const rafStatus = await awaitTwoRafs(targetWin.webContents, 2500)
    const wakePaintApprox2rAFMs = rafStatus === 'raf' ? round2(nsToMs(nowNs() - t0)) : null
    return { win: targetWin, wakePaintApprox2rAFMs, rafStatus }
  }

  const closeStandalonePlugin = async (pluginWin) => {
    if (!pluginWin || pluginWin.isDestroyed()) return
    // Fire close without awaiting destroyed-frame rejection
    void pluginWin.webContents.executeJavaScript(`void window.api.closePluginWindow()`, true).catch(() => undefined)
    await waitFor('plugin window hidden/closed', () => pluginWin.isDestroyed() || !pluginWin.isVisible(), 6000)
  }

  // Opt-in D: measure the real workspace keyboard path, including focus, not just module fetch.
  if (phase === 'plugin_resources') {
    const { measurePlugins } = require('./plugin-resource-check.cjs')
    finish(await measurePlugins({
      payload, evalMain, userDataDir, waitFor, BrowserWindow,
      memory: () => collectProcessMemorySnapshot(app, BrowserWindow)
    }))
    return
  }

  if (phase === 'perf_workspace_open') {
    await waitFor('splash dismissed', () => evalMain(() => !document.getElementById('mv-boot-splash')))
    const dialogs = [
      ['search', 'k', '命令面板与全库搜索'],
      ['templates', 't', '模板配方库', true],
      ['reminders', 'd', '日常待办与定时提醒', true],
      ['shortcuts', '/', '快捷键速查'],
      ['settings', ',', '设置']
    ]
    const measure = (key, selector, altKey = false) =>
      evalMain(async (key, selector, altKey) => {
        const start = performance.now()
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
          key, altKey, ctrlKey: true, bubbles: true, cancelable: true
        }))
        const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
        while (!document.querySelector(selector)) {
          if (performance.now() - start > 5000) throw new Error('Missing ' + selector)
          await frame()
        }
        await frame()
        return Math.round((performance.now() - start) * 100) / 100
      }, key, selector, altKey)
    const workspaceOpenMs = { first: {}, repeat: {} }
    for (const samples of Object.values(workspaceOpenMs)) {
      for (const [name, key, title, alt] of dialogs) {
        const selector = '[role="dialog"][aria-label="' + title + '"]'
        samples[name] = await measure(key, selector + ':not([inert])' +
          (name === 'search' ? ' input[aria-label="检索笔记或命令"]:focus' : ''), alt)
        if (name === 'search') {
          mainWin.webContents.sendInputEvent({ type: 'char', keyCode: 'q' })
          await waitFor('search first key', () => evalMain(() =>
            document.activeElement?.value === 'q'))
        }
        // Escape first clears a nonempty search or leaves an editable field in some sheets.
        for (let attempt = 0; attempt < 2; attempt++) {
          const open = await evalMain((selector) => {
            if (!document.querySelector(selector + ':not([inert])')) return false
            document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
              key: 'Escape', bubbles: true, cancelable: true
            }))
            return true
          }, selector)
          if (!open) break
          await awaitTwoRafs(mainWin.webContents)
        }
        await waitFor(name + ' unmounted', () => evalMain((s) => !document.querySelector(s), selector))
      }
    }
    workspaceOpenMs.first.createNote = await measure('n', '.mv-rich-prosemirror[contenteditable="true"]')
    workspaceOpenMs.first.split = await measure('2', '.cm-content[contenteditable="true"]')
    workspaceOpenMs.repeat.edit = await measure('1', '.mv-rich-prosemirror[contenteditable="true"]')
    finish({ inputReadyMs, workspaceOpenMs })
    return
  }

  // ---------- Phase: Workload A (Empty Vault + 5 Frequent Plugins) ----------
  if (phase === 'perf_workload_a') {
    const t0Snap = collectProcessMemorySnapshot(app, BrowserWindow)
    await delay(1500)
    const t1500Snap = collectProcessMemorySnapshot(app, BrowserWindow)

    const pluginSequence = [
      { id: 'builtin.sql-escape', label: 'sql', size: { width: 1120, height: 740 } },
      { id: 'builtin.json-workbench', label: 'json', size: { width: 1120, height: 740 } },
      { id: 'builtin.api-client', label: 'api', size: { width: 1120, height: 740 } },
      { id: 'builtin.clipboard-history', label: 'clipboard', size: { width: 400, height: 560 } },
      { id: 'builtin.folder-search', label: 'search', size: { width: 690, height: 500 } }
    ]

    const timeline = { home_0s: t0Snap, home_1_5s: t1500Snap }
    const openedColdMs = {}
    for (const item of pluginSequence) {
      const { win, wakePaintApprox2rAFMs } = await openStandalonePlugin(item.id)
      win.setSize(item.size.width, item.size.height)
      await delay(250)
      openedColdMs[item.label] = wakePaintApprox2rAFMs
      timeline[`open_${item.label}`] = collectProcessMemorySnapshot(app, BrowserWindow)
      await closeStandalonePlugin(win)
      await delay(200)
    }

    // Hot wake benchmark on clipboard-history (warmup + hotIters) + first keypress check
    const hotIters = payload.hotIters || 30
    const warmupIters = payload.warmupIters || 3
    const hotWakeSamples = []
    let firstKeySuccessCount = 0
    for (let i = 0; i < warmupIters + hotIters; i++) {
      const { win, wakePaintApprox2rAFMs } = await openStandalonePlugin('builtin.clipboard-history')
      // Verify search field focus & first keypress accuracy (real sendInputEvent, no debugger)
      const beforeVal = await win.webContents.executeJavaScript(
        `(() => {
          const inp = document.querySelector('input[aria-label="搜索剪贴板"]');
          if (!inp || document.activeElement !== inp) return null;
          return inp.value;
        })()`,
        true
      )
      win.webContents.sendInputEvent({ type: 'char', keyCode: 'a' })
      await awaitTwoRafs(win.webContents, 1500)
      const afterVal = await win.webContents.executeJavaScript(
        `document.querySelector('input[aria-label="搜索剪贴板"]')?.value ?? ''`,
        true
      )
      if (i >= warmupIters) {
        if (wakePaintApprox2rAFMs !== null) hotWakeSamples.push(wakePaintApprox2rAFMs)
        if (beforeVal === '' && afterVal === 'a') firstKeySuccessCount++
      }
      await closeStandalonePlugin(win)
      // Wait >90ms so baseline clipboard blurHideTimer settles before next hot reopen
      await delay(140)
    }

    // Settle checkpoints after all plugins hidden
    const settleCheckpoints = payload.settleMs || [2000, 8000]
    let elapsed = 0
    for (const targetMs of settleCheckpoints) {
      const wait = Math.max(0, targetMs - elapsed)
      if (wait > 0) await delay(wait)
      elapsed = targetMs
      timeline[`hidden_${Math.round(targetMs / 1000)}s`] = collectProcessMemorySnapshot(app, BrowserWindow)
    }

    finish({
      inputReadyMs,
      openedColdPaintApprox2rAFMs: openedColdMs,
      clipboardHotWakePaintApprox2rAFMs: summarizeSamples(hotWakeSamples),
      clipboardFirstKeyAccuracy: `${firstKeySuccessCount}/${hotIters}`,
      timeline
    })
    return
  }

  // ---------- Phase: Workload B (5k Notes + 10k/100k Typing + Hot Switch) ----------
  if (phase === 'perf_workload_b_run') {
    const { long10kId, long100kId, guardId, typingChars = 100, hotIters = 30, warmupIters = 3 } = payload

    // Install longtask observer in main renderer
    await evalMain(() => {
      window.__mvTuningLongTasks = []
      if (typeof PerformanceObserver !== 'undefined') {
        try {
          const po = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              window.__mvTuningLongTasks.push({ start: entry.startTime, duration: entry.duration })
            }
          })
          po.observe({ type: 'longtask', buffered: false })
        } catch {
          // ignore if unsupported
        }
      }
    })

    // Switch to All Notes view
    await evalMain(() => document.querySelector('[aria-label="全部笔记"]')?.click())
    await delay(250)

    const openNoteById = async (noteId, expectedTitle) => {
      const t0 = nowNs()
      await evalMain((id) => {
        const el = document.querySelector(`[data-note-id="${id}"]`)
        if (el) el.click()
      }, noteId)
      await waitFor(`note ${expectedTitle}`, () =>
        evalMain((title) => document.querySelector('textarea.mv-document-title')?.value === title, expectedTitle)
      )
      const status = await awaitTwoRafs(mainWin.webContents, 1500)
      return status === 'raf' ? round2(nsToMs(nowNs() - t0)) : null
    }

    // Hot note switching between 10k and guard note
    const switchSamples = []
    for (let i = 0; i < warmupIters + hotIters; i++) {
      const target = i % 2 === 0 ? [long10kId, '长文压测 10K'] : [guardId, '保护对照笔记']
      const ms = await openNoteById(target[0], target[1])
      if (i >= warmupIters && ms !== null) switchSamples.push(ms)
    }

    const runTypingBenchmark = async (noteId, title, markerPrefix) => {
      await openNoteById(noteId, title)
      // Ensure Source/Split mode ("源码") for deterministic CodeMirror typing measurement
      await evalMain(() => {
        const btn = [...document.querySelectorAll('button, [role="radio"], [role="tab"]')].find(
          (b) => (b.textContent || '').trim() === '源码'
        )
        btn?.click()
      })
      await waitFor('.cm-content', () => evalMain(() => Boolean(document.querySelector('.cm-content'))))
      await delay(150)

      await evalMain(() => {
        window.__mvTuningLongTasks = []
        const cm = document.querySelector('.cm-content')
        cm.focus()
        const sel = window.getSelection()
        const range = document.createRange()
        range.selectNodeContents(cm)
        range.collapse(false)
        sel.removeAllRanges()
        sel.addRange(range)
      })
      await delay(50)

      const suffix = `${markerPrefix}_${'ab12'.repeat(Math.ceil(typingChars / 4))}`.slice(0, typingChars)
      const perKeyMs = []
      const tStart = nowNs()
      for (let i = 0; i < suffix.length; i++) {
        const ch = suffix[i]
        const k0 = nowNs()
        mainWin.webContents.sendInputEvent({ type: 'char', keyCode: ch })
        const status = await awaitTwoRafs(mainWin.webContents, 1500)
        if (status === 'raf') perKeyMs.push(round2(nsToMs(nowNs() - k0)))
      }
      const totalTypingMs = round2(nsToMs(nowNs() - tStart))
      // Wait for autosave confirmation before moving on or quitting
      await waitFor(
        `autosave ${title}`,
        () =>
          evalMain(() => {
            const slot = document.querySelector('.mv-save-status-slot')
            return !slot || (slot.textContent || '').includes('已保存')
          }),
        5000
      ).catch(() => undefined)
      await delay(250)
      const longTasks = await evalMain(() => window.__mvTuningLongTasks || [])
      const maxLongTaskMs = longTasks.length ? round2(Math.max(...longTasks.map((t) => t.duration))) : 0
      return {
        typedChars: suffix.length,
        expectedSuffix: suffix,
        totalTypingMs,
        keystrokePaintApprox2rAFMs: summarizeSamples(perKeyMs),
        longTasksOver50ms: longTasks.filter((t) => t.duration > 50).length,
        maxLongTaskMs
      }
    }

    const typing10k = await runTypingBenchmark(long10kId, '长文压测 10K', 'TYPED10K')
    const typing100k = await runTypingBenchmark(long100kId, '长文压测 100K', 'TYPED100K')
    const memSnap = collectProcessMemorySnapshot(app, BrowserWindow)

    finish({
      inputReadyMs,
      hotNoteSwitchPaintApprox2rAFMs: summarizeSamples(switchSamples),
      typing10k: { ...typing10k, expectedSuffixDigest: shortHash(sha256Text(typing10k.expectedSuffix)) },
      typing100k: { ...typing100k, expectedSuffixDigest: shortHash(sha256Text(typing100k.expectedSuffix)) },
      expectedSuffix10k: typing10k.expectedSuffix,
      expectedSuffix100k: typing100k.expectedSuffix,
      memoryAfterTyping: memSnap
    })
    return
  }

  if (phase === 'perf_workload_b_verify_reopen') {
    const { long10kId, long100kId, guardId, expectedSuffix10k, expectedSuffix100k, guardSha, expectedTotalNotes } = payload
    const readBack = await evalMain(
      async (ids) => {
        const n10 = await window.api.getNote(ids.long10kId)
        const n100 = await window.api.getNote(ids.long100kId)
        const guard = await window.api.getNote(ids.guardId)
        const list = await window.api.listNotes({})
        return { n10, n100, guard, totalCount: list.length }
      },
      { long10kId, long100kId, guardId }
    )
    const countOcc = (str, sub) => (sub ? str.split(sub).length - 1 : 0)
    const ok10k = Boolean(readBack.n10 && countOcc(readBack.n10.contentMd, expectedSuffix10k) === 1)
    const ok100k = Boolean(readBack.n100 && countOcc(readBack.n100.contentMd, expectedSuffix100k) === 1)
    const okGuard = Boolean(readBack.guard && sha256Text(readBack.guard.contentMd) === guardSha)
    finish({
      inputReadyMs,
      reopenTotalNotes: readBack.totalCount,
      note10kExactOnce: ok10k,
      note100kExactOnce: ok100k,
      guardNoteIntact: okGuard,
      allConsistent: ok10k && ok100k && okGuard && readBack.totalCount === expectedTotalNotes
    })
    return
  }

  // ---------- Phase: Visual & Layout Geometry Capture ----------
  if (phase === 'visual_capture') {
    const outDir = payload.artifactsDir
    const tag = payload.tag || 'candidate'
    const targets = payload.visualTargets ? new Set(payload.visualTargets) : null
    const want = (k) => !targets || targets.has(k)

    const rawDir = outDir ? path.join(outDir, 'raw', tag) : null
    const zoomDir = outDir ? path.join(outDir, 'zoom200', tag) : null
    const annDir = outDir ? path.join(outDir, 'annotated', tag) : null
    if (outDir) {
      fs.mkdirSync(rawDir, { recursive: true })
      fs.mkdirSync(zoomDir, { recursive: true })
      fs.mkdirSync(annDir, { recursive: true })
    }

    const saveScreenshotAndArtifacts = async (win, baseName, annotationSpec = null) => {
      await awaitTwoRafs(win.webContents, 1500)
      await delay(80)
      const img = await win.webContents.capturePage()
      const pngBuf = img.toPNG()
      const imgSize = img.getSize()
      const saved = { rawFile: null, zoom200File: null, annotatedFile: null, imageSizePx: imgSize }
      if (!outDir) return saved

      const rawPath = path.join(rawDir, `${baseName}.png`)
      fs.writeFileSync(rawPath, pngBuf)
      saved.rawFile = `raw/${tag}/${baseName}.png`

      if (annotationSpec) {
        const dataUrl = `data:image/png;base64,${pngBuf.toString('base64')}`
        const rendered = await win.webContents.executeJavaScript(
          `(async (src, spec) => {
            const loadImg = (u) => new Promise((res, rej) => {
              const im = new Image();
              im.onload = () => res(im);
              im.onerror = rej;
              im.src = u;
            });
            const im = await loadImg(src);
            const scaleX = im.width / window.innerWidth;
            const scaleY = im.height / window.innerHeight;

            // 1. 200% zoom crop of key region (pure raw pixels, no lines)
            const crop = spec.crop || { x: 0, y: 0, width: window.innerWidth, height: 90 };
            const sx = Math.max(0, Math.round(crop.x * scaleX));
            const sy = Math.max(0, Math.round(crop.y * scaleY));
            const sw = Math.min(im.width - sx, Math.round(crop.width * scaleX));
            const sh = Math.min(im.height - sy, Math.round(crop.height * scaleY));
            const zc = document.createElement('canvas');
            zc.width = sw * 2;
            zc.height = sh * 2;
            const zctx = zc.getContext('2d');
            zctx.imageSmoothingEnabled = false;
            zctx.drawImage(im, sx, sy, sw, sh, 0, 0, zc.width, zc.height);
            const zoomDataUrl = zc.toDataURL('image/png');

            // 2. Annotated overlay (separate image, raw image stays untouched)
            const ac = document.createElement('canvas');
            ac.width = im.width;
            ac.height = im.height;
            const actx = ac.getContext('2d');
            actx.drawImage(im, 0, 0);
            actx.lineWidth = Math.max(1, Math.round(scaleX));
            for (const box of (spec.boxes || [])) {
              actx.strokeStyle = box.color || '#ff2d55';
              actx.strokeRect(
                box.left * scaleX + 0.5,
                box.top * scaleY + 0.5,
                box.width * scaleX,
                box.height * scaleY
              );
            }
            for (const line of (spec.hLines || [])) {
              actx.strokeStyle = line.color || '#007aff';
              actx.beginPath();
              actx.moveTo(0, line.y * scaleY + 0.5);
              actx.lineTo(ac.width, line.y * scaleY + 0.5);
              actx.stroke();
            }
            for (const line of (spec.vLines || [])) {
              actx.strokeStyle = line.color || '#34c759';
              actx.beginPath();
              actx.moveTo(line.x * scaleX + 0.5, 0);
              actx.lineTo(line.x * scaleX + 0.5, ac.height);
              actx.stroke();
            }
            for (const pt of (spec.points || [])) {
              actx.fillStyle = pt.ok ? '#34c759' : '#ff3b30';
              actx.beginPath();
              actx.arc(pt.x * scaleX, pt.y * scaleY, 3 * scaleX, 0, Math.PI * 2);
              actx.fill();
            }
            const annDataUrl = ac.toDataURL('image/png');
            return { zoomDataUrl, annDataUrl };
          })(${JSON.stringify(dataUrl)}, ${JSON.stringify(annotationSpec)})`,
          true
        )
        const zoomPath = path.join(zoomDir, `${baseName}-200.png`)
        const annPath = path.join(annDir, `${baseName}-annotated.png`)
        fs.writeFileSync(zoomPath, Buffer.from(rendered.zoomDataUrl.split(',')[1], 'base64'))
        fs.writeFileSync(annPath, Buffer.from(rendered.annDataUrl.split(',')[1], 'base64'))
        saved.zoom200File = `zoom200/${tag}/${baseName}-200.png`
        saved.annotatedFile = `annotated/${tag}/${baseName}-annotated.png`
      }
      return saved
    }

    const results = {}

    // 1. Home 1360x860
    if (want('home')) {
      mainWin.setSize(1360, 860)
      await delay(200)
      const homeMetrics = await evalMain(() => {
        const dpr = window.devicePixelRatio
        const topbar = document.querySelector('header, .titlebar-drag')
        const search = document.querySelector('input[placeholder*="搜索"], [aria-label*="搜索"]')
        const newNoteBtns = [...document.querySelectorAll('button')].filter(
          (b) => (b.textContent || '').includes('新建笔记') || (b.getAttribute('aria-label') || '').includes('模板')
        )
        const r = (el) => {
          if (!el) return null
          const b = el.getBoundingClientRect()
          return {
            left: Math.round(b.left * 10) / 10,
            top: Math.round(b.top * 10) / 10,
            right: Math.round(b.right * 10) / 10,
            bottom: Math.round(b.bottom * 10) / 10,
            width: Math.round(b.width * 10) / 10,
            height: Math.round(b.height * 10) / 10,
            centerY: Math.round((b.top + b.height / 2) * 10) / 10
          }
        }
        return {
          viewport: { width: window.innerWidth, height: window.innerHeight, dpr },
          topbar: r(topbar),
          search: r(search),
          newNoteButtons: newNoteBtns.slice(0, 2).map((b) => ({ label: (b.textContent || b.getAttribute('aria-label') || '').trim(), rect: r(b) }))
        }
      })
      const shot = await saveScreenshotAndArtifacts(mainWin, 'home-1360x860', {
        crop: { x: 0, y: 0, width: 1360, height: 120 },
        boxes: [homeMetrics.search, ...homeMetrics.newNoteButtons.map((b) => b.rect)].filter(Boolean).map((b) => ({ ...b, color: '#007aff' })),
        hLines: homeMetrics.search ? [{ y: homeMetrics.search.centerY, color: '#34c759' }] : []
      })
      results.home_1360x860 = { metrics: homeMetrics, screenshots: shot }
    }

    // 2. Clipboard History (340x380, 360x380, 379x380, 380x380, 400x560 in winv + split)
    if (want('clipboard')) {
      const { win: clipWin } = await openStandalonePlugin('builtin.clipboard-history')
      results.clipboard = {}
      const sizes = [
        { key: '340x380', width: 340, height: 380 },
        { key: '360x380', width: 360, height: 380 },
        { key: '379x380', width: 379, height: 380 },
        { key: '380x380', width: 380, height: 380 },
        { key: '381x380', width: 381, height: 380 },
        { key: '400x560', width: 400, height: 560 }
      ]
      for (const viewMode of ['winv', 'split']) {
        for (const sz of sizes) {
          if (!clipWin.isVisible()) {
            await openStandalonePlugin('builtin.clipboard-history')
          }
          clipWin.setMinimumSize(340, 380)
          clipWin.setSize(sz.width, sz.height)
          clipWin.focus()
          await delay(140)
          // Ensure desired view mode (works via header SegmentedControl OR compact search-row view menu)
          await clipWin.webContents.executeJavaScript(
            `(async (targetMode) => {
              const segBtn = [...document.querySelectorAll('[role="tab"]')].find((el) => el.dataset.value === targetMode);
              if (segBtn) {
                if (segBtn.getAttribute('aria-selected') !== 'true') segBtn.click();
                return;
              }
              const viewMenuBtn = document.querySelector('[data-clipboard-view-menu]');
              if (viewMenuBtn && viewMenuBtn.dataset.viewStyle !== targetMode) {
                viewMenuBtn.click();
                await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
                const targetLabel = targetMode === 'winv' ? '速贴视图' : '编辑视图';
                const item = [...document.querySelectorAll('[role="menuitem"]')].find(
                  (el) => (el.textContent || '').includes(targetLabel)
                );
                item?.click();
              }
            })(${JSON.stringify(viewMode)})`,
            true
          )
          await delay(140)
          const metrics = await clipWin.webContents.executeJavaScript(
            `(() => {
              const vw = window.innerWidth;
              const vh = window.innerHeight;
              const dpr = window.devicePixelRatio;
              const header = document.querySelector('.mv-dialog-heading');
              const hRect = header ? header.getBoundingClientRect() : null;
              const titleEl = document.querySelector('.mv-dialog-heading h3');
              const tRect = titleEl ? titleEl.getBoundingClientRect() : null;
              let titleTextRect = null;
              if (titleEl && titleEl.firstChild) {
                const range = document.createRange();
                range.selectNodeContents(titleEl);
                const rb = range.getBoundingClientRect();
                titleTextRect = { left: Math.round(rb.left * 10) / 10, right: Math.round(rb.right * 10) / 10, width: Math.round(rb.width * 10) / 10 };
              }
              const closeBtn = document.querySelector('.mv-dialog-heading button[aria-label="关闭"], .mv-window-controls button:last-child');
              const pinBtn = document.querySelector('.mv-window-controls button[aria-label*="置顶"]');
              const settingsBtn = document.querySelector('.mv-dialog-heading button[aria-label*="偏好"]');
              const segControl = document.querySelector('.mv-dialog-heading [role="tablist"]');
              const compactViewToggle = document.querySelector('[data-clipboard-view-menu], [data-clipboard-view-toggle]');
              const headerHelpBtn = document.querySelector('.mv-dialog-heading button[aria-label*="操作指引"]');

              const probeButton = (btn) => {
                if (!btn) return null;
                const b = btn.getBoundingClientRect();
                const pts = [
                  { name: 'center', x: b.left + b.width / 2, y: b.top + b.height / 2 },
                  { name: 'tl', x: b.left + 3, y: b.top + 3 },
                  { name: 'tr', x: b.right - 3, y: b.top + 3 },
                  { name: 'bl', x: b.left + 3, y: b.bottom - 3 },
                  { name: 'br', x: b.right - 3, y: b.bottom - 3 }
                ].map((p) => {
                  const inViewport = p.x >= 0 && p.x < vw && p.y >= 0 && p.y < vh;
                  const hitEl = inViewport ? document.elementFromPoint(p.x, p.y) : null;
                  const ok = Boolean(inViewport && hitEl && (hitEl === btn || btn.contains(hitEl)));
                  return { ...p, x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, inViewport, ok };
                });
                return {
                  left: Math.round(b.left * 10) / 10,
                  top: Math.round(b.top * 10) / 10,
                  right: Math.round(b.right * 10) / 10,
                  bottom: Math.round(b.bottom * 10) / 10,
                  width: Math.round(b.width * 10) / 10,
                  height: Math.round(b.height * 10) / 10,
                  centerY: Math.round((b.top + b.height / 2) * 10) / 10,
                  overflowRightPx: Math.max(0, Math.round((b.right - vw) * 10) / 10),
                  rightMarginPx: Math.round((vw - b.right) * 10) / 10,
                  allCornersHittable: pts.every((p) => p.ok),
                  hitPoints: pts
                };
              };

              const closeProbe = probeButton(closeBtn);
              const pinProbe = probeButton(pinBtn);
              const settingsProbe = probeButton(settingsBtn);

              const headerStyle = header ? getComputedStyle(header) : null;
              const innerEl = header?.querySelector('.mv-plugin-header-inner');
              const innerStyle = innerEl ? getComputedStyle(innerEl) : null;

              const headerScrollOverflowPx = header
                ? Math.max(0, Math.round((header.scrollWidth - header.clientWidth) * 10) / 10)
                : null;
              const innerScrollOverflowPx = innerEl
                ? Math.max(0, Math.round((innerEl.scrollWidth - innerEl.clientWidth) * 10) / 10)
                : null;

              return {
                viewport: { width: vw, height: vh, dpr },
                headerHeight: hRect ? Math.round(hRect.height * 10) / 10 : null,
                headerPaddingRight: innerStyle ? innerStyle.paddingRight : headerStyle?.paddingRight,
                headerScrollOverflowPx,
                innerScrollOverflowPx,
                titleText: titleEl?.textContent?.trim() || null,
                titleTruncated: titleEl ? titleEl.scrollWidth > titleEl.clientWidth + 1 : null,
                titleRect: tRect ? { left: Math.round(tRect.left * 10) / 10, right: Math.round(tRect.right * 10) / 10, width: Math.round(tRect.width * 10) / 10 } : null,
                titleTextRect,
                closeButton: closeProbe,
                pinButton: pinProbe,
                settingsButton: settingsProbe,
                hasHeaderViewSegmented: Boolean(segControl),
                hasSearchRowViewToggle: Boolean(compactViewToggle),
                hasHeaderHelpButton: Boolean(headerHelpBtn)
              };
            })()`,
            true
          )
          const shouldAnnotate = sz.key === '340x380' || sz.key === '360x380' || sz.key === '400x560'
          const shot = shouldAnnotate
            ? await saveScreenshotAndArtifacts(clipWin, `clipboard-${viewMode}-${sz.key}`, {
                crop: { x: 0, y: 0, width: sz.width, height: 100 },
                boxes: [
                  metrics.closeButton ? { ...metrics.closeButton, color: metrics.closeButton.overflowRightPx > 0 ? '#ff3b30' : '#34c759' } : null,
                  metrics.pinButton ? { ...metrics.pinButton, color: '#007aff' } : null,
                  metrics.settingsButton ? { ...metrics.settingsButton, color: '#ff9500' } : null
                ].filter(Boolean),
                hLines: metrics.closeButton ? [{ y: metrics.closeButton.centerY, color: '#007aff' }] : [],
                vLines: [{ x: sz.width - 1, color: '#ff3b30' }],
                points: metrics.closeButton?.hitPoints || []
              })
            : null
          results.clipboard[`${viewMode}_${sz.key}`] = { metrics, screenshots: shot }
        }
      }
      await closeStandalonePlugin(clipWin)
    }

    // 3. JSON / SQL / API / FolderSearch layout baselines
    const toolBaselines = [
      { key: 'json', pluginId: 'builtin.json-workbench', sizes: [[1120, 740], [780, 560], [620, 420]] },
      { key: 'sql', pluginId: 'builtin.sql-escape', sizes: [[1120, 740], [780, 560], [620, 420]] },
      { key: 'api', pluginId: 'builtin.api-client', sizes: [[1120, 740], [780, 560], [620, 420]] },
      { key: 'search', pluginId: 'builtin.folder-search', sizes: [[690, 500]] }
    ]
    for (const tb of toolBaselines) {
      if (!want(tb.key)) continue
      const { win } = await openStandalonePlugin(tb.pluginId)
      results[tb.key] = {}
      for (const [w, h] of tb.sizes) {
        win.setSize(w, h)
        await delay(150)
        const m = await win.webContents.executeJavaScript(
          `(() => {
            const r = (sel) => {
              const el = document.querySelector(sel);
              if (!el) return null;
              const b = el.getBoundingClientRect();
              return { width: Math.round(b.width * 10) / 10, height: Math.round(b.height * 10) / 10 };
            };
            const header = document.querySelector('.mv-dialog-heading');
            const closeBtn = document.querySelector('.mv-window-controls button:last-child');
            const cb = closeBtn ? closeBtn.getBoundingClientRect() : null;
            return {
              viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
              header: r('.mv-dialog-heading'),
              headerOverflowPx: header ? Math.max(0, Math.round((header.scrollWidth - header.clientWidth) * 10) / 10) : null,
              closeRightOverflowPx: cb ? Math.max(0, Math.round((cb.right - window.innerWidth) * 10) / 10) : null,
              toolbar: r('.mv-plugin-toolbar'),
              statusbar: r('.mv-plugin-statusbar'),
              firstTextarea: r('textarea')
            };
          })()`,
          true
        )
        const shot = await saveScreenshotAndArtifacts(win, `${tb.key}-${w}x${h}`, null)
        results[tb.key][`${w}x${h}`] = { metrics: m, screenshots: shot }
      }
      await closeStandalonePlugin(win)
    }

    finish({ inputReadyMs, visual: results })
    return
  }

  throw new Error(`Unknown tuning phase: ${phase}`)
}

// ---------- Parent Orchestrator ----------

function runParent() {
  const opts = parseCliArgs(process.argv.slice(2))
  if (opts.verbose) process.env.MARKVAULT_TUNING_VERBOSE = '1'
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-tuning-'))
  const frozenDirs = []
  let failed = false

  try {
    console.log(`[Tuning Harness] Temp root: ${tempRoot} | mode=${opts.mode} | runs=${opts.runs} | workloads=${[...opts.workloads].join(',')}`)
    const headCommit = gitOut(['rev-parse', '--short', 'HEAD'])
    const electronVersion = require('electron/package.json').version

    const report = {
      generatedAt: new Date().toISOString(),
      tag: opts.tag,
      environment: {
        nodeVersion: process.version,
        electronVersion,
        platform: process.platform,
        arch: process.arch,
        osRelease: os.release(),
        totalMemGiB: round2(os.totalmem() / 1073741824),
        headCommit
      },
      options: {
        mode: opts.mode,
        runs: opts.runs,
        workloads: [...opts.workloads],
        compareRef: opts.compareRef,
        settleMs: opts.settleMs
      },
      microbenchmarks: {},
      perfRuns: [],
      visual: null
    }

    // Prepare isolated source trees (candidate + optional compareRef)
    const candSrcDir = path.join(tempRoot, 'builds', 'candidate')
    if (opts.baseRef && opts.overlayFiles && opts.overlayFiles.length > 0) {
      exportGitRefSource(opts.baseRef, candSrcDir)
      for (const rel of opts.overlayFiles) {
        const src = path.join(REPO_ROOT, rel)
        const dst = path.join(candSrcDir, rel)
        assertInsideRoot(candSrcDir, dst, `overlay(${rel})`)
        if (fs.existsSync(src)) {
          fs.mkdirSync(path.dirname(dst), { recursive: true })
          fs.cpSync(src, dst, { recursive: true })
        }
      }
    } else {
      copyCandidateSource(candSrcDir)
    }
    let baseSrcDir = null
    if (opts.compareRef) {
      baseSrcDir = path.join(tempRoot, 'builds', opts.compareRef.replace(/[^a-zA-Z0-9._-]/g, '_'))
      exportGitRefSource(opts.compareRef, baseSrcDir)
    }

    if (opts.mode === 'plugins') {
      const { runPluginComparison } = require('./plugin-resource-check.cjs')
      report.pluginRuns = runPluginComparison({
        tempRoot, candSrcDir, baseSrcDir, opts,
        buildIsolatedElectronApp, createIsolatedBundle, runElectronPhase
      })
    }

    // Workload C: Pure-function microbenchmarks (interleaved if compareRef specified)
    if ((opts.mode === 'all' || opts.mode === 'bench') && opts.workloads.has('C')) {
      console.log('[Tuning Harness] Running Workload C microbenchmarks...')
      if (baseSrcDir) {
        report.microbenchmarks[opts.compareRef] = runWorkloadCMicrobenchmarks({
          sourceDir: baseSrcDir,
          label: opts.compareRef,
          tempRoot,
          benchIters: opts.benchIters,
          warmupIters: opts.warmupIters
        })
      }
      report.microbenchmarks[opts.tag] = runWorkloadCMicrobenchmarks({
        sourceDir: candSrcDir,
        label: opts.tag,
        tempRoot,
        benchIters: opts.benchIters,
        warmupIters: opts.warmupIters
      })
    }

    const needsElectron = opts.mode === 'all' || opts.mode === 'perf' || opts.mode === 'visual'
    if (needsElectron) {
      console.log('[Tuning Harness] Building isolated Electron app (candidate)...')
      const candBuild = buildIsolatedElectronApp(candSrcDir, opts.tag)
      report.candidateBuild = { manifestSha256: candBuild.manifestSha256 }

      // Prepare read-only Workload B master bundle if needed
      let masterB = null
      let masterBMeta = null
      if ((opts.mode === 'all' || opts.mode === 'perf') && opts.workloads.has('B')) {
        console.log('[Tuning Harness] Seeding read-only Workload B master vault (5,000 notes + 10k/100k long notes + 5 PNGs)...')
        masterB = createIsolatedBundle(tempRoot, 'master-workload-b')
        runElectronPhase({ tempRoot, build: candBuild, bundle: masterB, phase: 'init_empty_vault' })
        masterBMeta = populateWorkloadBMasterDb(masterB)
        setTreeReadOnly(masterB.bundleDir, true)
        frozenDirs.push(masterB.bundleDir)
      }

      // Desktop Perf Runs (real background throttling preserved, ZERO debugger attached)
      if (opts.mode === 'all' || opts.mode === 'perf') {
        for (let r = 1; r <= opts.runs; r++) {
          console.log(`[Tuning Harness] Perf Run ${r}/${opts.runs} (real background throttling, no debugger)...`)
          const runEntry = { runIndex: r }

          if (opts.workloads.has('D')) {
            runEntry.workloadD = runElectronPhase({
              tempRoot, build: candBuild, bundle: createIsolatedBundle(tempRoot, `run-${r}-workspace`),
              phase: 'perf_workspace_open'
            })
          }

          if (opts.workloads.has('A')) {
            const bundleA = createIsolatedBundle(tempRoot, `run-${r}-workload-a`)
            runEntry.workloadA = runElectronPhase({
              tempRoot,
              build: candBuild,
              bundle: bundleA,
              phase: 'perf_workload_a',
              payload: { hotIters: opts.hotIters, warmupIters: opts.warmupIters, settleMs: opts.settleMs },
              disableBackgroundThrottling: false
            })
          }

          if (opts.workloads.has('B') && masterB && masterBMeta) {
            const bundleB = cloneFixtureBundle({
              sourceBundle: masterB,
              targetBundleDir: path.join(tempRoot, `run-${r}-workload-b`),
              rootDir: tempRoot
            })
            const bRun = runElectronPhase({
              tempRoot,
              build: candBuild,
              bundle: bundleB,
              phase: 'perf_workload_b_run',
              payload: {
                ...masterBMeta,
                typingChars: opts.typingChars,
                hotIters: opts.hotIters,
                warmupIters: opts.warmupIters
              },
              disableBackgroundThrottling: false
            })
            const bVerify = runElectronPhase({
              tempRoot,
              build: candBuild,
              bundle: bundleB,
              phase: 'perf_workload_b_verify_reopen',
              payload: {
                long10kId: masterBMeta.long10kId,
                long100kId: masterBMeta.long100kId,
                guardId: masterBMeta.guardId,
                expectedSuffix10k: bRun.expectedSuffix10k,
                expectedSuffix100k: bRun.expectedSuffix100k,
                guardSha: masterBMeta.guardSha,
                expectedTotalNotes: masterBMeta.totalNotes
              },
              disableBackgroundThrottling: false
            })
            assert.equal(bVerify.allConsistent, true, `Workload B reopen consistency failed on run ${r}`)
            delete bRun.expectedSuffix10k
            delete bRun.expectedSuffix100k
            runEntry.workloadB = { run: bRun, reopenConsistency: bVerify }
          }

          report.perfRuns.push(runEntry)
        }
      }

      // Visual & Geometry Capture (explicitly notes backgroundThrottlingDisabled=true)
      if (opts.mode === 'all' || opts.mode === 'visual') {
        console.log('[Tuning Harness] Capturing visual screenshots & DOM geometry (backgroundThrottlingDisabled=true)...')
        const bundleV = createIsolatedBundle(tempRoot, 'visual-run')
        report.visual = runElectronPhase({
          tempRoot,
          build: candBuild,
          bundle: bundleV,
          phase: 'visual_capture',
          payload: {
            artifactsDir: opts.artifactsDir,
            tag: opts.tag,
            visualTargets: opts.visualTargets ? [...opts.visualTargets] : null
          },
          disableBackgroundThrottling: true
        })
      }
    }

    const sanitized = sanitizePublicReport(report)
    if (opts.artifactsDir) {
      fs.mkdirSync(opts.artifactsDir, { recursive: true })
      const outJson = path.join(opts.artifactsDir, `tuning-${opts.tag}-${opts.mode}.json`)
      fs.writeFileSync(outJson, JSON.stringify(sanitized, null, 2))
      console.log(`[Tuning Harness] Report written to ${outJson}`)
    }
    if (opts.mode === 'plugins') require('./plugin-resource-check.cjs').checkPluginBaseline(report.pluginRuns)
    console.log('\n=== Tuning Harness Summary ===')
    console.log(JSON.stringify(sanitized, null, 2))
  } catch (err) {
    failed = true
    console.error('[Tuning Harness] FAILED:', err)
    process.exitCode = 1
  } finally {
    for (const dir of frozenDirs) {
      try {
        setTreeReadOnly(dir, false)
      } catch {
        // ignore
      }
    }
    if (failed && opts.keepTempOnFail) {
      console.error(`[Tuning Harness] Keeping temp root: ${tempRoot}`)
    } else {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  }
}

if (process.env.MARKVAULT_TUNING_CHILD === '1') {
  runElectronChild().catch((err) => {
    console.error(err)
    process.exit(1)
  })
} else {
  runParent()
}

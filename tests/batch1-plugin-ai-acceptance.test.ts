import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OFFICIAL_PLUGIN_CATALOG } from '../src/renderer/src/utils/officialPluginCatalog'
import { OFFICIAL_BATCH1_UPGRADED_MANIFESTS } from '../src/shared/officialPluginUpgrades'
import { executeSandboxedScriptPlugin } from '../src/renderer/src/utils/pluginRuntime'
import { PluginScriptRunner } from '../src/main/plugins/scriptRunner'
import { PluginStore } from '../src/main/plugins/pluginStore'
import { generateOfficialCredentials } from '../src/renderer/src/utils/securePasswordExt'
import { renderJsonApiDocMarkdown, type JsonApiDocField } from '../src/renderer/src/utils/jsonApiDocFormat'
import { deriveTransformRunnerState } from '../src/renderer/src/utils/transformRunnerState'
import {
  computeRelativeSearchPath,
  describeSearchEntryActions,
  isComparableDocumentPath
} from '../src/shared/folderSearchActions'
import { assembleAiRequestMessages, mergeConfiguredSystemPrompt } from '../src/shared/aiPromptAssembly'
import {
  formatAiEndpointBadge,
  formatPreSendDisclosure,
  resolveAiMaterial,
  verifyAiReplacementPreflight
} from '../src/renderer/src/utils/aiContext'

const tmpDirs: string[] = []
function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.restoreAllMocks()
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true })
  }
})

const byId = new Map(OFFICIAL_PLUGIN_CATALOG.map((p) => [p.id, p] as const))

describe('Batch 1: 7 Official Local Extensions Correctness & Acceptance Samples', () => {
  it('ext.excel-to-sql-insert handles quoted CSV commas/newlines and rejects column mismatch with line number', async () => {
    const code = byId.get('ext.excel-to-sql-insert')!.scriptCode!
    const okRun = await executeSandboxedScriptPlugin(code, '客户,金额\n"华东,一部",100')
    expect(okRun.ok).toBe(true)
    if (okRun.ok) {
      expect(okRun.output).toContain('(`客户`, `金额`)')
      expect(okRun.output).toContain("('华东,一部', 100)")
      expect(okRun.meta).toMatchObject({
        kind: 'excel-to-sql-insert',
        colCount: 2,
        rowCount: 1
      })
    }

    const badWidth = await executeSandboxedScriptPlugin(code, '客户,金额\n"华东,一部",100,多余列')
    expect(badWidth.ok).toBe(false)
    if (!badWidth.ok) {
      expect(badWidth.error).toContain('第 2 行')
    }
  })

  it('ext.excel-to-md-table handles quoted commas, embedded newlines, and pipes in a single cell', async () => {
    const code = byId.get('ext.excel-to-md-table')!.scriptCode!
    const basic = await executeSandboxedScriptPlugin(code, '客户,金额\n"华东,一部",100')
    expect(basic.ok).toBe(true)
    if (basic.ok) {
      expect(basic.output).toBe('| 客户 | 金额 |\n| --- | --- |\n| 华东,一部 | 100 |')
      expect(basic.info).toBe('1 行表头 · 1 行数据 · 2 列')
    }

    const multilinePipe = await executeSandboxedScriptPlugin(code, '客户,金额\n"华东\n一部|重点",100')
    expect(multilinePipe.ok).toBe(true)
    if (multilinePipe.ok) {
      expect(multilinePipe.output).toBe('| 客户 | 金额 |\n| --- | --- |\n| 华东<br>一部\\|重点 | 100 |')
    }
  })

  it('ext.radix-unit-calc converts >32-bit integers with BigInt and separates SI MB vs IEC MiB', async () => {
    const code = OFFICIAL_BATCH1_UPGRADED_MANIFESTS['ext.radix-unit-calc'].scriptCode!
    const run = await executeSandboxedScriptPlugin(code, '4294967296\n1 MB\n1 MiB')
    expect(run.ok).toBe(true)
    if (run.ok) {
      expect(run.output).toContain('HEX: 0x100000000')
      expect(run.output).toContain('1 MB [SI 十进制 1000] => 1,000,000 B')
      expect(run.output).toContain('1 MiB [IEC 二进制 1024] => 1,048,576 B')
    }

    const legacy = await executeSandboxedScriptPlugin(code, '#mode:legacy1024\n1 MB')
    expect(legacy.ok).toBe(true)
    if (legacy.ok) {
      expect(legacy.output).toContain('旧 1024 口径')
      expect(legacy.output).toContain('1,048,576 B')
    }
  })

  it('ext.md-table-to-tsv preserves escaped pipes, separates pure TSV vs quoted CSV, and reports width mismatch', async () => {
    const code = OFFICIAL_BATCH1_UPGRADED_MANIFESTS['ext.md-table-to-tsv'].scriptCode!
    const input = '| 部门 | 成员 |\n| --- | --- |\n| 研发\\|运维 | 甲,乙 |'
    const run = await executeSandboxedScriptPlugin(code, input)
    expect(run.ok).toBe(true)
    if (run.ok) {
      // Pure TSV only — never mixed with CSV header
      expect(run.output).toBe('部门\t成员\n研发|运维\t甲,乙')
      expect(run.output).not.toContain('# CSV')
      expect(run.meta?.csv).toBe('部门,成员\n研发|运维,"甲,乙"')
    }

    // Trailing empty column preserved
    const trailingEmpty = await executeSandboxedScriptPlugin(code, '| A | B |\n| --- | --- |\n| 1 |  |')
    expect(trailingEmpty.ok).toBe(true)
    if (trailingEmpty.ok) {
      expect(trailingEmpty.output).toBe('A\tB\n1\t')
    }

    // Row width mismatch reports source line
    const mismatch = await executeSandboxedScriptPlugin(code, '| A | B |\n| --- | --- |\n| 1 | 2 | 3 |')
    expect(mismatch.ok).toBe(false)
    if (!mismatch.ok) {
      expect(mismatch.error).toContain('第 3 行')
    }
  })

  it('ext.json-api-doc reports sample occurrence counts and defaults contract required to 待确认', async () => {
    const code = byId.get('ext.json-api-doc')!.scriptCode!
    const input = JSON.stringify([
      { id: 1, memo: 'first', phone: '13800138000' },
      { id: 2 }
    ])
    const run = await executeSandboxedScriptPlugin(code, input)
    expect(run.ok).toBe(true)
    if (run.ok) {
      expect(run.output).toContain('| `id` | Long | 2/2 | 待确认 |')
      expect(run.output).toContain('| `memo` | String | 1/2 | 待确认 |')
      expect(run.output).toContain('138****8000')

      const fields = run.meta?.fields as JsonApiDocField[]
      expect(fields.find((f) => f.path === 'memo')?.occurrence).toBe('1/2')
      // Manually confirm ONLY id as required -> memo remains 待确认
      const exported = renderJsonApiDocMarkdown(fields, { id: { required: '必填' } })
      expect(exported).toContain('| `id` | Long | 2/2 | 必填 |')
      expect(exported).toContain('| `memo` | String | 1/2 | 待确认 |')
    }
  })

  it('ext.batch-tpl-generator blocks incomplete batch output on missing columns and succeeds once fixed', async () => {
    const code = byId.get('ext.batch-tpl-generator')!.scriptCode!
    const broken = '{{1}} / {{2}}\n---\nA,B\nC'
    const badRun = await executeSandboxedScriptPlugin(code, broken)
    expect(badRun.ok).toBe(false)
    if (!badRun.ok) {
      expect(badRun.error).toContain('第 2 条')
      expect(badRun.error).toContain('第 2 列')
      expect(badRun.meta?.validOutput).toBe('A / B')
    }

    const fixed = '{{1}} / {{2}}\n---\nA,B\nC,D'
    const okRun = await executeSandboxedScriptPlugin(code, fixed)
    expect(okRun.ok).toBe(true)
    if (okRun.ok) {
      expect(okRun.output).toBe('A / B\nC / D')
    }
  })

  it('ext.password-gen uses CSPRNG exclusively (0 Math.random calls) and fails closed on CSPRNG error', () => {
    const pwManifest = OFFICIAL_BATCH1_UPGRADED_MANIFESTS['ext.password-gen']
    expect(pwManifest.scriptCode).not.toContain('Math.random')

    const mathRandomSpy = vi.spyOn(Math, 'random')
    let calls = 0
    const deterministicCsprng = (buf: Uint32Array) => {
      calls += 1
      buf[0] = (calls * 2654435761) >>> 0
      return buf
    }
    const res = generateOfficialCredentials(
      { kind: 'strong', length: 16, count: 2, excludeAmbiguous: true },
      deterministicCsprng
    )
    expect(res.items).toHaveLength(2)
    for (const item of res.items) {
      expect(item).toHaveLength(16)
      expect(/[A-Z]/.test(item)).toBe(true)
      expect(/[a-z]/.test(item)).toBe(true)
      expect(/[0-9]/.test(item)).toBe(true)
      expect(/[!@#$%^&*_\-+=]/.test(item)).toBe(true)
    }
    // Both selection and Fisher-Yates shuffle consumed CSPRNG
    expect(calls).toBeGreaterThanOrEqual(2 * (16 + 15))
    expect(mathRandomSpy).not.toHaveBeenCalled()

    // Failing CSPRNG throws with zero Math.random fallback
    const failingCsprng = () => {
      throw new Error('entropy exhausted')
    }
    expect(() =>
      generateOfficialCredentials({ kind: 'strong', length: 16, count: 2 }, failingCsprng)
    ).toThrow(/密码学随机源/)
    expect(mathRandomSpy).not.toHaveBeenCalled()
  })

  it('PluginScriptRunner worker round-trips structured meta for both ok and error results', async () => {
    const runner = new PluginScriptRunner()
    try {
      const sqlRes = await runner.run(byId.get('ext.excel-to-sql-insert')!.scriptCode!, '客户,金额\n"华东,一部",100')
      expect(sqlRes.ok).toBe(true)
      if (sqlRes.ok) {
        expect(sqlRes.output).toContain("('华东,一部', 100)")
        expect(sqlRes.meta?.kind).toBe('excel-to-sql-insert')
      }

      const tplRes = await runner.run(byId.get('ext.batch-tpl-generator')!.scriptCode!, '{{1}} / {{2}}\n---\nA,B\nC')
      expect(tplRes.ok).toBe(false)
      expect(tplRes.meta?.validOutput).toBe('A / B')
    } finally {
      await runner.dispose()
    }
  })
})

describe('Batch 1: Official Plugin Upgrade Path & Transform Runner Staleness Guard', () => {
  it('auto-upgrades unmodified v1.0.0 installs while preserving enabled/pinned state, and protects customized scripts', () => {
    const userData = makeTmpDir('mv-upgrade-test-')
    const installedDir = path.join(userData, 'plugins', 'installed')
    fs.mkdirSync(installedDir, { recursive: true })

    // Legacy unmodified v1.0.0 ext.excel-to-md-table (disabled + unpinned by user)
    const legacyMdScript = `function main(state) {
  const lines = state.text.replace(/\\r\\n/g, '\\n').split('\\n').filter(l => l.trim());
  if (lines.length === 0) return;
  const sep = lines[0].includes('\\t') ? '\\t' : ',';
  const rows = lines.map(l => l.split(sep).map(c => c.trim().replace(/\\|/g, '\\\\|')));
  const colCount = Math.max(...rows.map(r => r.length));
  const pad = r => Array.from({ length: colCount }, (_, i) => r[i] || '');
  const header = '| ' + pad(rows[0]).join(' | ') + ' |';
  const divider = '| ' + Array.from({ length: colCount }, () => '---').join(' | ') + ' |';
  const body = rows.slice(1).map(r => '| ' + pad(r).join(' | ') + ' |');
  state.text = [header, divider, ...body].join('\\n');
}`
    fs.writeFileSync(
      path.join(installedDir, 'ext.excel-to-md-table.mvplugin.json'),
      JSON.stringify({
        installedAt: 1700000000000,
        manifest: {
          id: 'ext.excel-to-md-table',
          name: '表格转 Markdown',
          version: '1.0.0',
          author: 'MarkVault',
          description: 'old',
          icon: 'table',
          category: 'format',
          kind: 'script',
          scriptCode: legacyMdScript
        }
      })
    )

    // User-customized v1.0.0 ext.excel-to-sql-insert
    const customSqlScript = `function main(state) { state.text = '-- custom user script\\n' + state.text; }`
    fs.writeFileSync(
      path.join(installedDir, 'ext.excel-to-sql-insert.mvplugin.json'),
      JSON.stringify({
        installedAt: 1700000000123,
        manifest: {
          id: 'ext.excel-to-sql-insert',
          name: 'Excel 转 INSERT',
          version: '1.0.0',
          author: 'MarkVault',
          description: 'custom',
          icon: 'database',
          category: 'data',
          kind: 'script',
          scriptCode: customSqlScript
        }
      })
    )

    fs.writeFileSync(
      path.join(userData, 'plugins', 'state.json'),
      JSON.stringify({
        version: 1,
        states: {
          'ext.excel-to-md-table': { enabled: false, pinned: false },
          'ext.excel-to-sql-insert': { enabled: true, pinned: false }
        },
        registries: [],
        installedOptionalBuiltins: [],
        order: []
      })
    )

    const store = new PluginStore(userData)
    const listed = store.listPlugins()

    const upgradedMd = listed.find((p) => p.manifest.id === 'ext.excel-to-md-table')!
    expect(upgradedMd.manifest.version).toBe('1.1.0')
    expect(upgradedMd.enabled).toBe(false)
    expect(upgradedMd.pinned).toBe(false)
    expect(upgradedMd.installedAt).toBe(1700000000000)
    expect(upgradedMd.officialUpdate).toBeUndefined()

    const customSql = listed.find((p) => p.manifest.id === 'ext.excel-to-sql-insert')!
    expect(customSql.manifest.version).toBe('1.0.0')
    expect(customSql.manifest.scriptCode).toBe(customSqlScript)
    expect(customSql.officialUpdate).toEqual({ version: '1.1.0', locallyModified: true })

    // Installing official copy preserves custom script AND adds official v1.1.0 copy
    const afterCopy = store.resolveOfficialPluginUpdate('ext.excel-to-sql-insert', 'install-copy')
    expect(afterCopy.find((p) => p.manifest.id === 'ext.excel-to-sql-insert')!.manifest.scriptCode).toBe(customSqlScript)
    expect(afterCopy.find((p) => p.manifest.id === 'ext.excel-to-sql-insert')!.officialUpdate).toBeUndefined()
    expect(afterCopy.find((p) => p.manifest.id === 'ext.excel-to-sql-insert.official')!.manifest.version).toBe('1.1.0')
  })

  it('blocks copying/inserting/saving stale output A as soon as input changes to B, fails, or clears', () => {
    const resolvedA = deriveTransformRunnerState({
      pluginId: 'ext.test',
      input: 'A',
      inputVersion: 1,
      resultPluginId: 'ext.test',
      resultVersion: 1,
      running: false,
      execResult: { ok: true, output: 'OUT_A' }
    })
    expect(resolvedA).toEqual({ isStale: false, isUpdating: false, canSubmit: true })

    // User edits input from A -> B before debounce fires: immediately stale & blocked
    const editedToB = deriveTransformRunnerState({
      pluginId: 'ext.test',
      input: 'B',
      inputVersion: 2,
      resultPluginId: 'ext.test',
      resultVersion: 1,
      running: false,
      execResult: { ok: true, output: 'OUT_A' }
    })
    expect(editedToB).toEqual({ isStale: true, isUpdating: true, canSubmit: false })

    // B fails -> blocked
    const failedB = deriveTransformRunnerState({
      pluginId: 'ext.test',
      input: 'B',
      inputVersion: 2,
      resultPluginId: 'ext.test',
      resultVersion: 2,
      running: false,
      execResult: { ok: false, error: 'bad B' }
    })
    expect(failedB.canSubmit).toBe(false)

    // Input cleared -> blocked
    const cleared = deriveTransformRunnerState({
      pluginId: 'ext.test',
      input: '',
      inputVersion: 3,
      resultPluginId: 'ext.test',
      resultVersion: 1,
      running: false,
      execResult: { ok: true, output: 'OUT_A' }
    })
    expect(cleared.canSubmit).toBe(false)
  })
})

describe('Batch 1: Folder Search Actions & Document Diff Handoff Rules', () => {
  it('classifies normal docs, folders, macOS app bundles, and executables accurately', () => {
    const doc = describeSearchEntryActions({ path: '/Users/a/合同.docx', kind: 'file' }, true)
    expect(doc.canOpenFile).toBe(true)
    expect(doc.primaryLabel).toBe('打开文件')
    expect(doc.enterHint).toBe('定位')

    const folder = describeSearchEntryActions({ path: '/Users/a/项目目录', kind: 'folder' }, true)
    expect(folder.isNormalFolder).toBe(true)
    expect(folder.primaryLabel).toBe('打开目录')
    expect(folder.enterHint).toBe('打开目录')

    const appPkg = describeSearchEntryActions({ path: '/Applications/Safari.app', kind: 'folder' }, true)
    expect(appPkg.isPackage).toBe(true)
    expect(appPkg.canOpenFile).toBe(false)
    expect(appPkg.primaryLabel).toBe('在 Finder 中定位')

    const exe = describeSearchEntryActions({ path: '/tmp/install.sh', kind: 'file' }, true)
    expect(exe.canOpenFile).toBe(false)

    expect(isComparableDocumentPath('/a/合同.docx')).toBe(true)
    expect(isComparableDocumentPath('/a/note.md')).toBe(true)
    expect(isComparableDocumentPath('/a/readme.txt')).toBe(true)
    expect(isComparableDocumentPath('/a/shot.png')).toBe(false)

    expect(computeRelativeSearchPath('/work/proj/docs/合同.docx', '/work/proj')).toBe('docs/合同.docx')
    expect(computeRelativeSearchPath('/other/合同.docx', '/work/proj')).toBeNull()
  })
})

describe('Batch 1: AI Context Scope, Prompt Assembly & Verified Replacement', () => {
  it('includes unique conclusion past char 8,000 when continuing at end, and blocks unlinked summary', () => {
    const filler = '背景铺垫内容。'.repeat(1300) // ~9100 chars
    const uniqueConclusion = 'UNIQUE_FINAL_CONCLUSION_8000_PLUS: 最终采用方案 B 并于周五灰度发布。'
    const longDoc = `# 方案\n\n${filler}\n\n## 结论\n${uniqueConclusion}`

    const cont = resolveAiMaterial({
      taskKind: 'continue',
      noteTitle: '架构评审',
      noteContentMd: longDoc,
      includeNoteContext: true,
      cursorContext: {
        offset: longDoc.length,
        textBeforeCursor: longDoc,
        sectionTitle: '结论',
        sectionText: `## 结论\n${uniqueConclusion}`
      }
    })
    expect(cont.status).toBe('ready')
    if (cont.status === 'ready') {
      expect(cont.text).toContain(uniqueConclusion)
      expect(cont.truncated).toBe(true)
      expect(cont.scopeLabel).toContain('光标前文')
    }

    // Unlinked note + summary -> blocked with no-material (never fires empty request)
    const noMat = resolveAiMaterial({
      taskKind: 'summary',
      noteTitle: '架构评审',
      noteContentMd: longDoc,
      includeNoteContext: false
    })
    expect(noMat.status).toBe('no-material')

    // Linked long note + summary -> asks user to pick current section or segment
    const overLimit = resolveAiMaterial({
      taskKind: 'summary',
      noteTitle: '架构评审',
      noteContentMd: longDoc,
      includeNoteContext: true,
      cursorContext: {
        offset: longDoc.length,
        textBeforeCursor: longDoc,
        sectionTitle: '结论',
        sectionText: `## 结论\n${uniqueConclusion}`
      }
    })
    expect(overLimit.status).toBe('over-limit')
    if (overLimit.status === 'over-limit') {
      expect(overLimit.currentSection?.title).toBe('结论')
      expect(overLimit.segments.length).toBeGreaterThanOrEqual(2)
    }

    // Pre-send disclosure includes source, scope, actual char count, and local/remote label
    const localBadge = formatAiEndpointBadge('http://127.0.0.1:11434/v1')
    expect(localBadge.isLocal).toBe(true)
    expect(localBadge.label).toContain('本地模型')
    const remoteBadge = formatAiEndpointBadge('https://api.deepseek.com/v1')
    expect(remoteBadge.isLocal).toBe(false)
    expect(remoteBadge.label).toContain('远程模型')
    const disclosure = formatPreSendDisclosure({
      sourceLabel: '《架构评审》',
      scopeLabel: '当前节「结论」',
      charCount: 120,
      endpointLabel: localBadge.label
    })
    expect(disclosure).toContain('《架构评审》 · 当前节「结论」 · 120 字 · 本地模型')
  })

  it('preserves configured system prompt ONCE and includes unique selection sample ONCE', () => {
    const sysPrompt = 'SYSTEM_PROMPT_SENTINEL_UNIQUE_42'
    const selectionSample = 'SELECTION_SAMPLE_UNIQUE_99_请仅引用一次'

    const clientMessages = assembleAiRequestMessages({
      material: {
        sourceLabel: '《周报》 · 选中文本',
        scopeLabel: '当前选区',
        text: selectionSample
      },
      history: [],
      userTask: '请润色下方引用材料，仅直接输出润色后的 Markdown 正文。'
    })
    const finalRequest = mergeConfiguredSystemPrompt(clientMessages, sysPrompt)
    const serialized = JSON.stringify(finalRequest)

    expect(finalRequest[0]).toEqual({ role: 'system', content: sysPrompt })
    expect(serialized.split(sysPrompt).length - 1).toBe(1)
    expect(serialized.split(selectionSample).length - 1).toBe(1)
  })

  it('rejects AI replacement on text shift, note switch, mode switch, lock, and duplicate clicks without mutating', () => {
    const baseTarget = {
      noteId: 'note-1',
      noteRevision: 5,
      source: 'split' as const,
      from: 10,
      to: 20,
      originalText: '原选区文本内容123',
      rawOriginalText: '原选区文本内容123'
    }
    const applied = new Set<string>()

    // 1. Clean match -> allowed (null conflict)
    expect(
      verifyAiReplacementPreflight({
        messageId: 'm1',
        appliedMessageIds: applied,
        activeNote: { id: 'note-1', revision: 5 },
        isLockedRedacted: false,
        activeMode: 'split',
        target: baseTarget,
        liveSliceAtRange: '原选区文本内容123'
      })
    ).toBeNull()

    // 2. Text inserted before selection -> slice shifted -> blocked
    expect(
      verifyAiReplacementPreflight({
        messageId: 'm1',
        appliedMessageIds: applied,
        activeNote: { id: 'note-1', revision: 6 },
        isLockedRedacted: false,
        activeMode: 'split',
        target: baseTarget,
        liveSliceAtRange: '插入前原选区文本内'
      })?.status
    ).toBe('text-changed')

    // 3. Switched note -> blocked
    expect(
      verifyAiReplacementPreflight({
        messageId: 'm1',
        appliedMessageIds: applied,
        activeNote: { id: 'note-2', revision: 1 },
        isLockedRedacted: false,
        activeMode: 'split',
        target: baseTarget,
        liveSliceAtRange: '原选区文本内容123'
      })?.status
    ).toBe('note-changed')

    // 4. Switched editor mode (split -> rich) -> blocked
    expect(
      verifyAiReplacementPreflight({
        messageId: 'm1',
        appliedMessageIds: applied,
        activeNote: { id: 'note-1', revision: 5 },
        isLockedRedacted: false,
        activeMode: 'rich',
        target: baseTarget,
        liveSliceAtRange: '原选区文本内容123'
      })?.status
    ).toBe('mode-changed')

    // 5. Note relocked -> blocked
    expect(
      verifyAiReplacementPreflight({
        messageId: 'm1',
        appliedMessageIds: applied,
        activeNote: { id: 'note-1', revision: 5, isLocked: true },
        isLockedRedacted: true,
        activeMode: 'split',
        target: baseTarget,
        liveSliceAtRange: '原选区文本内容123'
      })?.status
    ).toBe('locked')

    // 6. Duplicate click after already applied -> blocked
    applied.add('m1')
    expect(
      verifyAiReplacementPreflight({
        messageId: 'm1',
        appliedMessageIds: applied,
        activeNote: { id: 'note-1', revision: 5 },
        isLockedRedacted: false,
        activeMode: 'split',
        target: baseTarget,
        liveSliceAtRange: '原选区文本内容123'
      })?.status
    ).toBe('already-applied')
  })

  it('Plugin Center preserves installed search on market jump and renders 3-state cards', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/PluginCenterModal.tsx'),
      'utf8'
    )
    expect(src).toContain('在插件市场搜索「{installedSearch.trim()}」')
    expect(src).toContain('installedRecord.enabled')
    expect(src).toContain('已停用')
    expect(src).toContain('另装官方新版')
    expect(src).toContain('保留自定义版')
  })
})

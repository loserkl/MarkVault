import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseSecretDocument, serializeSecretDocument } from '../src/shared/secretDocument'
import { VaultDatabase } from '../src/main/core/database'
import { applyOutboundRedaction } from '../src/main/ai/aiGateway'
import { NetworkGuard } from '../src/main/core/networkGuard'
import { GlobalShortcutManager } from '../src/main/core/globalShortcutManager'
import {
  computeAutoFlowLayout,
  parseMermaidFlowchart,
  serializeFlowchartToMermaid
} from '../src/renderer/src/utils/flowchartCodec'
import { parseAiFlowchartJson } from '../src/renderer/src/utils/aiFlowchartGen'
import { rewriteWikiLinksInMarkdown } from '../src/shared/wikiLinks'
import { renderMarkdownWithToc } from '../src/renderer/src/utils/markdown'
import { resolveModelPricing } from '../src/shared/ai/tokens'
import { convertCronDialect, describeCronExpression } from '../src/renderer/src/utils/workbenchAnalysis'
import { ConfigStore } from '../src/main/core/configStore'
import { parseNetshInterfaces } from '../src/main/plugins/wifiService'
import { getSyncFlowchartSvg } from '../src/renderer/src/utils/mermaidRenderer'

const tmpDirs: string[] = []
function mkTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore cleanup error
    }
  }
})

describe('2026-12-27 Full-Surface Audit Regressions', () => {
  it('Secret Document survives triple backticks inside entry notes without collapsing entries', () => {
    const serialized = serializeSecretDocument({
      version: 1,
      encrypted: false,
      entries: [
        {
          id: 'e1',
          title: 'Prod SSH',
          username: 'root',
          password: 's3cr3t',
          totp: '',
          url: 'ssh://10.0.0.1',
          notes: '```bash\nssh root@10.0.0.1\n```',
          customFields: [],
          updatedAt: Date.now()
        },
        {
          id: 'e2',
          title: 'DB Admin',
          username: 'admin',
          password: 'dbpass',
          totp: '',
          url: '',
          notes: 'secondary entry',
          customFields: [],
          updatedAt: Date.now()
        }
      ]
    })
    const parsed = parseSecretDocument(serialized)
    expect(parsed.migratedFromPlaintext).toBeUndefined()
    expect(parsed.entries).toHaveLength(2)
    expect(parsed.entries[0].notes).toContain('```bash')
    expect(parsed.entries[1].title).toBe('DB Admin')
  })

  it('propagateWikiLinkRename skips locked notes & secret docs and never leaks secret JSON to summary', () => {
    const vaultDir = mkTmpDir('mv-audit-wiki-')
    const db = new VaultDatabase(vaultDir, 'TestMac')
    try {
      const target = db.createNote({ title: 'DB', contentMd: 'database docs' })
      const normalLinker = db.createNote({ title: 'Guide', contentMd: 'See [[DB]] for details.' })
      const lockedLinker = db.createNote({ title: 'Locked', contentMd: 'Private [[DB]] ref.' })
      db.updateNote(lockedLinker.id, { isLocked: true })
      const secretDoc = db.createNote({
        title: 'Secrets',
        noteKind: 'secret',
        contentMd: serializeSecretDocument({
          version: 1,
          encrypted: false,
          entries: [
            {
              id: 's1',
              title: '[[DB]] creds',
              username: 'sa',
              password: 'topsecret-password-999',
              totp: '',
              url: '',
              notes: 'ref [[DB]]',
              customFields: [],
              updatedAt: Date.now()
            }
          ]
        })
      })

      const res = db.updateNoteChecked(target.id, { title: 'ProdDB' })
      expect(res.status).toBe('ok')
      if (res.status === 'ok') {
        expect(res.updatedWikiLinkNoteIds).toEqual([normalLinker.id])
      }
      expect(db.getNote(normalLinker.id)?.contentMd).toContain('[[ProdDB]]')
      expect(db.getNote(lockedLinker.id)?.contentMd).toContain('[[DB]]')
      const freshSecret = db.getNote(secretDoc.id)!
      expect(freshSecret.summary).not.toContain('topsecret-password-999')
      expect(parseSecretDocument(freshSecret.contentMd).entries[0].password).toBe('topsecret-password-999')

      // renameTag rejects duplicate active tag names
      const t1 = db.createOrGetTag('工作')
      db.addTagToNote(normalLinker.id, t1.id)
      const t2 = db.createOrGetTag('生活')
      db.addTagToNote(normalLinker.id, t2.id)
      expect(() => db.renameTag(t1.id, '生活')).toThrow(/同名/)
    } finally {
      db.close()
    }
  })

  it('applyOutboundRedaction masks secrets in system and assistant messages too', () => {
    const res = applyOutboundRedaction(
      [
        {
          role: 'system',
          content: 'Note body: sk-1234567890abcdefghijklmnop {{secret:SUPER_SECRET}}'
        },
        {
          role: 'assistant',
          content: 'Prior reply:\n```secret\nDB_PASS=TOP_SECRET_999\n```'
        },
        { role: 'user', content: 'Summarize this' }
      ],
      true,
      false
    )
    expect(res.redactedCount).toBeGreaterThanOrEqual(3)
    const sysText = String(res.messages[0].content)
    const assistantText = String(res.messages[1].content)
    expect(sysText).not.toContain('sk-1234567890abcdefghijklmnop')
    expect(sysText).not.toContain('SUPER_SECRET')
    expect(assistantText).not.toContain('TOP_SECRET_999')
  })

  it('NetworkGuard allows managed loopback AI requests in packaged strict offline mode when allowLocalAiOffline is on', async () => {
    const guard = new NetworkGuard()
    guard.setStrictOfflineMode(true)
    guard.setAllowLocalAiOffline(true)

    let beforeReqHandler:
      | ((details: { url: string; method?: string }, cb: (r: { cancel?: boolean }) => void) => void)
      | null = null
    guard.installSessionGuard(
      {
        webRequest: {
          onBeforeRequest: (_filter, listener) => {
            beforeReqHandler = listener
          }
        }
      },
      'renderer',
      { skipLoopback: false }
    )
    const invokeBeforeReq = (url: string, method: string): boolean | undefined => {
      let canceled: boolean | undefined
      beforeReqHandler?.({ url, method }, (r) => {
        canceled = r.cancel
      })
      return canceled
    }

    const wrapped = guard.wrapFetch('ai', async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      expect(invokeBeforeReq(url, 'POST')).toBe(false)
      return new Response('ok', { status: 200 })
    })

    const response = await wrapped('http://127.0.0.1:11434/api/chat', { method: 'POST' })
    expect(response.status).toBe(200)

    // Non-managed renderer loopback requests are still blocked in strict offline mode
    expect(invokeBeforeReq('http://127.0.0.1:11434/other', 'GET')).toBe(true)
  })

  it('GlobalShortcutManager.resetDefaults preserves external app shortcuts and applyPrefixPreset checks conflicts', () => {
    const dir = mkTmpDir('mv-audit-shortcuts-')
    const registered = new Set<string>()
    const mgr = new GlobalShortcutManager({
      userDataDir: dir,
      platform: 'darwin',
      registerAccelerator: (acc: string) => {
        registered.add(acc)
        return true
      },
      unregisterAccelerator: (acc: string) => {
        registered.delete(acc)
      },
      onTrigger: () => {}
    })
    mgr.setExternalAppBindings([{ id: 'ext1', name: 'WeChat', shortcut: 'Control+Alt+A' }])
    mgr.resetDefaults()
    expect(mgr.getEntry('plugin:sysapp.ext1' as never)?.accelerator).toBe('Control+Alt+A')
    expect(() => mgr.applyPrefixPreset('Control+Alt')).toThrow(/冲突/)
  })

  it('FlowchartCodec handles trailing backslash in labels and lays out empty swimlanes cleanly', () => {
    const mermaid = serializeFlowchartToMermaid({
      direction: 'TD',
      nodes: [
        { id: 'N1', label: 'C:\\Users\\', shape: 'process', color: 'default' },
        { id: 'N2', label: 'Done', shape: 'start', color: 'green' }
      ],
      edges: [{ id: 'E1', from: 'N1', to: 'N2', label: 'path\\' }]
    })
    const parsed = parseMermaidFlowchart(mermaid)
    expect(parsed).not.toBeNull()
    expect(parsed!.nodes[0].label).toBe('C:\\Users\\')
    expect(parsed!.edges[0].label).toBe('path\\')

    const emptyLaneLayout = computeAutoFlowLayout({
      direction: 'TD',
      nodes: [],
      edges: [],
      subgraphs: [
        { id: 'sg1', title: 'Lane 1', color: 'blue', laneOrientation: 'vertical' },
        { id: 'sg2', title: 'Lane 2', color: 'green', laneOrientation: 'vertical' }
      ]
    })
    expect(emptyLaneLayout.sg1).toBeDefined()
    expect(emptyLaneLayout.sg2).toBeDefined()
    expect(emptyLaneLayout.sg1.x).not.toBe(emptyLaneLayout.sg2.x)
  })

  it('parseAiFlowchartJson preserves edges for numeric, hyphenated, and non-ASCII node IDs', () => {
    const res = parseAiFlowchartJson({
      direction: 'LR',
      nodes: [
        { id: '1', label: 'Start', shape: 'start' },
        { id: 'step-2', label: 'Check', shape: 'decision' },
        { id: '节点3', label: 'Approved', shape: 'process' },
        { id: '节点4', label: 'Rejected', shape: 'process' }
      ],
      edges: [
        { from: '1', to: 'step-2', label: '' },
        { from: 'step-2', to: '节点3', label: 'Yes' },
        { from: 'step-2', to: '节点4', label: 'No' }
      ]
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.graph.edges).toHaveLength(3)
      expect(res.graph.edges.map((e) => e.label)).toEqual(['', 'Yes', 'No'])
    }
  })

  it('rewriteWikiLinksInMarkdown ignores triple-backtick inline code spans', () => {
    const md = '```inline``` example text\n\nLink to [[OldNote]] here.'
    const out = rewriteWikiLinksInMarkdown(md, 'OldNote', 'NewNote')
    expect(out.replacements).toBe(1)
    expect(out.content).toContain('[[NewNote]]')
  })

  it('renderMarkdownPreview extracts highlight/wikilink headings and balances nested callout blockquotes', () => {
    const md = [
      '## ==重点章节==',
      '',
      '## 关于 [[架构设计]]',
      '',
      '> [!NOTE]',
      '> outer',
      '>',
      '> > inner quote',
      '>',
      '> after inner'
    ].join('\n')
    const preview = renderMarkdownWithToc(md)
    expect(preview.headings.map((h) => h.text)).toEqual(['重点章节', '关于 架构设计'])
    // Balanced blockquote tags inside callout body (zero dangling </blockquote> outside)
    const openBqs = (preview.html.match(/<blockquote\b/gi) || []).length
    const closeBqs = (preview.html.match(/<\/blockquote>/gi) || []).length
    expect(openBqs).toBe(closeBqs)
  })

  it('resolveModelPricing does not false-match short keys o1/o3 inside unrelated model names', () => {
    expect(resolveModelPricing('ernie-4.0-turbo1').source).toBe('unknown')
    expect(resolveModelPricing('yi-zero3-chat').source).toBe('unknown')
    expect(resolveModelPricing('openai/o1-mini').source).toBe('builtin')
  })

  it('Cron helpers describe Quartz every-N-seconds & weekdays accurately and handle Unix 5-7 wraparound', () => {
    expect(describeCronExpression('*/5 * * * * ?', 'quartz')).toBe('每隔 5 秒执行一次')
    expect(describeCronExpression('0 0 9 ? * 1-5', 'quartz')).not.toContain('周一至周五')
    expect(convertCronDialect('0 9 * * 5-7', 'unix', 'quartz')).toBe('0 0 9 ? * 1,6-7')
  })

  it('ConfigStore AI routing allows clearing tier overrides and switching active profile clears frozen routing.main', () => {
    const dir = mkTmpDir('mv-audit-cfg-')
    const store = new ConfigStore(dir, {
      isAvailable: () => false,
      encrypt: (v) => v,
      decrypt: (v) => v
    })
    const initial = store.getAiConfig()
    const p1 = initial.profiles![0]
    const added = store.upsertAiProfile({
      name: 'Second',
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o',
      activate: false
    })
    const p2 = added.profiles!.find((p) => p.name === 'Second')!

    // Assign fast tier + explicit main tier
    store.updateAiConfig({
      routing: {
        main: { profileId: p1.id, model: p1.model },
        fast: { profileId: p2.id, model: p2.model }
      }
    })
    expect(store.getAiConfig().routing?.fast?.profileId).toBe(p2.id)

    // Clearing fast tier via undefined removes it cleanly
    store.updateAiConfig({ routing: { fast: undefined } })
    expect(store.getAiConfig().routing?.fast).toBeUndefined()

    // Switching active profile clears frozen routing.main so active profile takes effect
    const switched = store.setActiveAiProfile(p2.id, 'gpt-4o-mini')
    expect(switched.activeProfileId).toBe(p2.id)
    expect(switched.routing?.main?.profileId).toBe(p2.id)
    expect(switched.routing?.main?.model).toBe('gpt-4o-mini')
  })

  it('getSyncFlowchartSvg synchronously renders 1:1 WYSIWYG canvas flowcharts without async stall', () => {
    const code = serializeFlowchartToMermaid({
      direction: 'TD',
      nodes: [
        { id: 'N1', label: '开始需求', shape: 'start', color: 'blue', subgraphId: 'sg1' },
        { id: 'N2', label: '评审通过', shape: 'process', color: 'green', subgraphId: 'sg1' }
      ],
      edges: [{ id: 'E1', from: 'N1', to: 'N2', label: '' }],
      subgraphs: [{ id: 'sg1', title: '产品泳道', color: 'blue', laneOrientation: 'vertical' }],
      positions: {
        N1: { x: 60, y: 60, w: 140, h: 48 },
        N2: { x: 60, y: 180, w: 140, h: 48 },
        sg1: { x: 20, y: 20, w: 240, h: 240 }
      }
    })
    const svg = getSyncFlowchartSvg(code, false)
    expect(svg).toBeDefined()
    expect(svg).toContain('<svg')
    expect(svg).toContain('开始需求')
    expect(svg).toContain('产品泳道')
  })

  it('Windows netsh interface parser recognizes 开放 (without 式) as open security', () => {
    const out = [
      '    名称                   : WLAN',
      '    状态                   : 已连接',
      '    SSID                   : CafeGuest',
      '    配置文件               : CafeGuest',
      '    身份验证               : 开放',
      '    信号                   : 88%'
    ].join('\n')
    const conn = parseNetshInterfaces(out)
    expect(conn.status).toBe('connected')
    if (conn.status === 'connected') {
      expect(conn.ssid).toBe('CafeGuest')
      expect(conn.security).toBe('open')
    }
  })

  it('macOS zero-flash isolation & Windows orb/mouse-hook invariants hold in source', () => {
    const mainSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/main/index.ts'), 'utf8')
    expect(mainSrc).toContain('suppressWindowOpacityForIsolation(mainWindow)')
    expect(mainSrc).toContain('restoreWindowOpacityForReveal(targetWin)')
    expect(mainSrc).toContain('applyOrbWindowPolicy(orbWindow)')
    expect(mainSrc).toContain("arg !== AUTO_LAUNCH_HIDDEN_ARG && arg !== '--hidden'")

    const hookPs1 = fs.readFileSync(
      path.resolve(process.cwd(), 'native/windows/markvault-mouse-hook.ps1'),
      'utf8'
    )
    expect(hookPs1).toContain('PeekMessage(out initMsg, IntPtr.Zero, 0, 0, 0)')
    expect(hookPs1).toContain('while (!ShouldExit && GetMessage(')
  })
})

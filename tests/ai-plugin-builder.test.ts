import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PluginStore, validateExternalManifest } from '../src/main/plugins/pluginStore'
import {
  AI_EXTENSION_STARTERS,
  MARKVAULT_OFFLINE_SDK_CSS,
  OFFLINE_AI_APP_CSP,
  buildOfflineAppDocument,
  injectOfflineCspIntoHtml,
  parseAiGeneratedExtension,
  renderAiPluginPrompt,
  stitchAiBuilderContinuation
} from '../src/shared/ai/aiPluginRuntime'
import { buildOpenAiChatBody } from '../src/main/ai/providers/openaiChat'
import { buildResponsesBody } from '../src/main/ai/providers/openaiResponses'
import { buildAnthropicBody } from '../src/main/ai/providers/anthropic'
import { AI_CAPABILITIES } from '../src/shared/ai/capabilities'
import {
  AI_OUTPUT_LANGS_ZH,
  AI_OUTPUT_STYLES_ZH,
  AI_PERSONAS_ZH,
  AI_PROMPTS_ZH
} from '../src/shared/ai/prompts'
import { AI_PROVIDER_PRESETS, getAiProviderPreset, inferModelMeta } from '../src/shared/aiPresets'
import { suggestAiFollowUps } from '../src/shared/aiOutputActions'
import { AI_WORKSPACE_TOOLS } from '../src/main/ai/aiTools'
import { OFFICIAL_PLUGIN_CATALOG } from '../src/renderer/src/utils/officialPluginCatalog'

describe('AI Extension Builder, ai-tool manifest, and offline HTML apps', () => {
  it('validates ai-tool manifests and rejects missing aiConfig or empty prompts', () => {
    const valid = validateExternalManifest({
      id: 'ext.ai-test-helper',
      name: 'AI 测试助手',
      version: '1.0.0',
      author: 'test',
      description: '测试用 AI 扩展',
      icon: 'sparkles',
      category: 'text',
      kind: 'ai-tool',
      aiConfig: {
        tier: 'fast',
        outputFormat: 'markdown',
        systemPrompt: '你是专业助手',
        promptTemplate: '语气：{{tone}}\n\n{{input}}',
        fields: [
          { id: 'tone', label: '语气', type: 'select', options: ['正式', '轻松'], defaultValue: '正式' },
          { id: 'extra', label: '附摘要', type: 'toggle', defaultValue: 'true' }
        ],
        quickFollowUps: ['再简短一点']
      }
    })
    expect(valid.kind).toBe('ai-tool')
    expect(valid.aiConfig?.fields).toHaveLength(2)
    expect(valid.aiConfig?.tier).toBe('fast')

    expect(() =>
      validateExternalManifest({
        id: 'ext.ai-bad-1',
        name: '无配置',
        version: '1.0.0',
        author: 'test',
        description: '',
        icon: 'sparkles',
        category: 'text',
        kind: 'ai-tool'
      })
    ).toThrow(/aiConfig/)

    expect(() =>
      validateExternalManifest({
        id: 'ext.ai-bad-2',
        name: '空提示词',
        version: '1.0.0',
        author: 'test',
        description: '',
        icon: 'sparkles',
        category: 'text',
        kind: 'ai-tool',
        aiConfig: { systemPrompt: '   ', promptTemplate: '' }
      })
    ).toThrow(/systemPrompt|promptTemplate/)
  })

  it('installs, reads back, and cleanly uninstalls AI-generated offline HTML apps', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-ai-app-test-'))
    try {
      const store = new PluginStore(tmpDir)
      const html = '<!DOCTYPE html><html><head><title>房贷计算器</title></head><body><h1>计算器</h1></body></html>'
      const res = store.installAiHtmlApp(
        {
          id: 'ext.app-mortgage',
          name: '房贷计算器',
          shortName: '房贷计算',
          version: '1.0.0',
          author: 'AI 工坊生成',
          description: '离线房贷计算与对比',
          icon: 'wallet',
          category: 'data'
        },
        html
      )
      expect(res.installed.manifest.kind).toBe('web-tool')
      expect(res.installed.manifest.aiAppGenerated).toBe(true)
      expect(res.installed.manifest.webUrl).toMatch(/^file:\/\//)

      const savedHtml = store.readAiHtmlAppSource('ext.app-mortgage')
      expect(savedHtml).toContain("connect-src 'none'")
      expect(savedHtml).toContain('<h1>计算器</h1>')

      store.uninstallPlugin('ext.app-mortgage')
      expect(store.readAiHtmlAppSource('ext.app-mortgage')).toBeNull()
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('strips untrusted CSP tags and injects strict offline CSP, SDK CSS, and MarkVault bridge', () => {
    const hostile =
      '<html><head><meta http-equiv="Content-Security-Policy" content="default-src *"><title>T</title></head><body><div class="mv-app">ok</div></body></html>'
    const safe = injectOfflineCspIntoHtml(hostile)
    expect(safe).not.toContain('default-src *')
    expect(safe).toContain(OFFLINE_AI_APP_CSP)

    const fullDoc = buildOfflineAppDocument(hostile, { theme: 'dark' })
    expect(fullDoc).toContain('data-theme="dark"')
    expect(fullDoc).toContain('data-mv-offline-sdk')
    expect(fullDoc).toContain('data-mv-offline-bridge')
    expect(fullDoc).toContain('window.MarkVault')
    expect(fullDoc).toContain('.mv-split')
    expect(MARKVAULT_OFFLINE_SDK_CSS).toContain('.mv-toolbar')
  })

  it('renders ai-tool prompt templates with fields, toggles, and fallback field listing', () => {
    const out = renderAiPluginPrompt(
      {
        systemPrompt: '系统角色',
        promptTemplate: '目标语言：{{lang}}\n原文：\n{{input}}',
        fields: [
          { id: 'lang', label: '语言', type: 'select', options: ['英文', '中文'], defaultValue: '英文' },
          { id: 'glossary', label: '附术语表', type: 'toggle', defaultValue: 'true' }
        ]
      },
      '本地优先应用',
      { lang: '地道英文', glossary: true }
    )
    expect(out.systemPrompt).toBe('系统角色')
    expect(out.userPrompt).toContain('目标语言：地道英文')
    expect(out.userPrompt).toContain('原文：\n本地优先应用')
    expect(out.userPrompt).toContain('附术语表：是')
  })

  it('parses AI replies for ai-tool, html-app, and script extensions', () => {
    const aiReply = [
      '我为你设计了一个高情商回复助手。',
      '```json',
      JSON.stringify({
        kind: 'ai-tool',
        name: '高情商回复助手',
        description: '输出三版可直接发送的高情商回复',
        icon: 'quote',
        category: 'text',
        sampleInput: '明天能上线吗？',
        aiConfig: {
          tier: 'main',
          systemPrompt: '你是沟通专家',
          promptTemplate: '立场：{{stance}}\n原话：{{input}}',
          fields: [{ id: 'stance', label: '立场', type: 'select', options: ['礼貌拒绝', '争取时间'] }]
        }
      }),
      '```'
    ].join('\n')
    const r1 = parseAiGeneratedExtension(aiReply)
    expect(r1.ok).toBe(true)
    if (r1.ok) {
      expect(r1.draft.extensionKind).toBe('ai-tool')
      expect(r1.draft.manifest.kind).toBe('ai-tool')
      expect(r1.draft.manifest.aiConfig?.fields).toHaveLength(1)
    }

    const htmlReply = [
      '这是一个离线会议计时器小应用。',
      '```json',
      '{"kind":"html-app","name":"会议倒计时","description":"离线议程计时","icon":"clock","category":"format"}',
      '```',
      '```html',
      '<!DOCTYPE html><html><head><title>Timer</title></head><body><div id="app">00:00</div></body></html>',
      '```'
    ].join('\n')
    const r2 = parseAiGeneratedExtension(htmlReply, { preserveId: 'ext.app-keep-id' })
    expect(r2.ok).toBe(true)
    if (r2.ok) {
      expect(r2.draft.extensionKind).toBe('html-app')
      expect(r2.draft.manifest.id).toBe('ext.app-keep-id')
      expect(r2.draft.manifest.aiAppGenerated).toBe(true)
      expect(r2.draft.htmlSource).toContain('00:00')
    }

    const jsReply = [
      '这是一个脱敏脚本：',
      '```json',
      JSON.stringify({
        kind: 'script',
        name: '手机号脱敏',
        description: '离线替换手机号中间四位',
        icon: 'hash',
        category: 'text',
        scriptCode: "function transform(input) { return String(input).replace(/(1[3-9]\\d)\\d{4}(\\d{4})/g, '$1****$2'); }"
      }),
      '```'
    ].join('\n')
    const r3 = parseAiGeneratedExtension(jsReply)
    expect(r3.ok).toBe(true)
    if (r3.ok) {
      expect(r3.draft.extensionKind).toBe('script')
      expect(r3.draft.manifest.kind).toBe('script')
      expect(r3.draft.manifest.scriptCode).toContain('transform')
    }
  })

  it('validates every official ai-tool extension in OFFICIAL_PLUGIN_CATALOG', () => {
    const aiCatalogItems = OFFICIAL_PLUGIN_CATALOG.filter((m) => m.kind === 'ai-tool')
    expect(aiCatalogItems.length).toBeGreaterThanOrEqual(6)
    for (const item of aiCatalogItems) {
      expect(() => validateExternalManifest(item)).not.toThrow()
    }
    expect(AI_EXTENSION_STARTERS.length).toBeGreaterThanOrEqual(6)
  })

  it('registers all expanded AI capabilities and expert personas while preserving lazy-load boundaries', () => {
    const ids = new Set(AI_CAPABILITIES.map((c) => c.id))
    for (const expectedId of [
      'write.mindmap',
      'write.sequence',
      'write.critique',
      'write.feynman',
      'write.brainstorm',
      'write.flashcards',
      'write.social-post',
      'write.email',
      'write.code-explain',
      'write.sql-gen'
    ]) {
      expect(ids.has(expectedId)).toBe(true)
    }
    expect(AI_PERSONAS_ZH.length).toBeGreaterThanOrEqual(6)

    const appSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/App.tsx'),
      'utf8'
    )
    expect(appSrc).not.toContain('AiPluginBuilderPanel')
    expect(appSrc).not.toContain('AiToolPluginRunnerModal')
    expect(appSrc).not.toContain('OfflineAppPluginModal')

    const viteConfigSrc = fs.readFileSync(
      path.join(process.cwd(), 'electron.vite.config.ts'),
      'utf8'
    )
    expect(viteConfigSrc).toContain('mv-offline-app:')

    const mainSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/main/index.ts'),
      'utf8'
    )
    expect(mainSrc).toContain("protocol.handle('mv-offline-app'")
    expect(mainSrc).toContain("scheme: 'mv-offline-app'")
    expect(mainSrc).toContain("parsed.protocol === 'mv-offline-app:'")

    const sidebarSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/AiAssistantPanel.tsx'),
      'utf8'
    )
    const noteListSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/NoteListPanel.tsx'),
      'utf8'
    )
    expect(noteListSrc).toContain('application/x-markvault-note')
    expect(noteListSrc).toContain('application/x-markvault-notes')
    expect(sidebarSrc).toContain('application/x-markvault-note')
    expect(sidebarSrc).toContain('application/x-markvault-notes')
  })

  it('provides expanded AI provider presets, model capability inference, output styles, and smart follow-ups', () => {
    expect(AI_PROVIDER_PRESETS.length).toBeGreaterThanOrEqual(15)
    for (const pid of ['deepseek', 'openai', 'anthropic', 'gemini', 'siliconflow', 'openrouter', 'doubao', 'xai', 'groq', 'ollama', 'lmstudio'] as const) {
      const preset = getAiProviderPreset(pid)
      expect(preset.id).toBe(pid)
      expect(preset.recommendedModels.length).toBeGreaterThanOrEqual(2)
    }

    const r1Meta = inferModelMeta('deepseek-reasoner')
    expect(r1Meta.capabilities).toContain('reasoning')
    const gemMeta = inferModelMeta('gemini-2.5-pro')
    expect(gemMeta.capabilities).toContain('vision')
    expect(gemMeta.contextLabel).toBe('1M')
    const localMeta = inferModelMeta('qwen3:8b', true)
    expect(localMeta.capabilities).toContain('local')
    expect(localMeta.capabilities).toContain('reasoning')

    expect(AI_PERSONAS_ZH.length).toBeGreaterThanOrEqual(8)
    expect(AI_OUTPUT_STYLES_ZH.length).toBe(5)
    expect(AI_OUTPUT_LANGS_ZH.length).toBe(4)
    expect(AI_PROMPTS_ZH['write.compare-notes']).toContain('表格')
    expect(AI_WORKSPACE_TOOLS.some((t) => t.name === 'list_folders')).toBe(true)

    const codeFollowUps = suggestAiFollowUps('```ts\nexport const add = (a: number, b: number) => a + b\n```')
    expect(codeFollowUps).toHaveLength(3)
    expect(codeFollowUps.some((f) => f.id === 'code-test')).toBe(true)

    const tableFollowUps = suggestAiFollowUps('| 方案 | 耗时 |\n| --- | --- |\n| A | 10ms |')
    expect(tableFollowUps).toHaveLength(3)
    expect(tableFollowUps.some((f) => f.id === 'to-tasks')).toBe(true)

    const multiNoteFollowUps = suggestAiFollowUps('这是一段较长的分析说明，涵盖了多个核心要点和实施路径建议。', {
      hasMultiNotes: true
    })
    expect(multiNoteFollowUps[0]?.id).toBe('compare')
  })

  it('detects truncated HTML upgrades, stitches continuations cleanly, and inherits manifest on HTML-only upgrades', () => {
    const truncatedReply = [
      '已按要求升级科学计算器：',
      '```json',
      '{"kind":"html-app","name":"科学计算器","description":"实时公式计算","icon":"code","category":"developer"}',
      '```',
      '```html',
      '<!DOCTYPE html><html><head><title>Calc</title></head><body><div class="mv-app"><header class="mv-toolbar">Calc'
    ].join('\n')

    const rTrunc = parseAiGeneratedExtension(truncatedReply)
    expect(rTrunc.ok).toBe(false)
    if (!rTrunc.ok) {
      expect(rTrunc.truncated).toBe(true)
    }

    const contChunk = '<header class="mv-toolbar">Calc</header><main>42</main></div></body></html>\n```'
    const stitched = stitchAiBuilderContinuation(truncatedReply, contChunk)
    const rFixed = parseAiGeneratedExtension(stitched)
    expect(rFixed.ok).toBe(true)
    if (rFixed.ok) {
      expect(rFixed.draft.htmlSource).toContain('<main>42</main>')
      expect(rFixed.draft.htmlSource).not.toContain('Calc<header class="mv-toolbar">Calc')

      // HTML-only upgrade without repeating JSON block automatically preserves existing manifest
      const htmlOnlyUpgrade = '已优化按钮排版：\n```html\n<!DOCTYPE html><html><body><div class="mv-app">v2</div></body></html>\n```'
      const rUpgrade = parseAiGeneratedExtension(htmlOnlyUpgrade, { existingDraft: rFixed.draft })
      expect(rUpgrade.ok).toBe(true)
      if (rUpgrade.ok) {
        expect(rUpgrade.draft.manifest.id).toBe(rFixed.draft.manifest.id)
        expect(rUpgrade.draft.htmlSource).toContain('v2')
      }
    }
  })

  it('serializes Codex-style reasoningEffort cleanly across OpenAI Chat, Responses, and Anthropic', () => {
    const chatReasoning = buildOpenAiChatBody({
      model: 'o4-mini',
      messages: [{ role: 'user', content: 'hi' }],
      reasoningEffort: 'high',
      stream: true
    })
    expect(chatReasoning.reasoning_effort).toBe('high')

    const chatStandard = buildOpenAiChatBody({
      model: 'gpt-4o',
      messages: [{ role: 'user', content: 'hi' }],
      reasoningEffort: 'high',
      stream: true
    })
    expect(chatStandard.reasoning_effort).toBeUndefined()

    const respBody = buildResponsesBody({
      model: 'gpt-5-codex',
      messages: [{ role: 'user', content: 'hi' }],
      reasoningEffort: 'medium',
      stream: true
    })
    expect(respBody.reasoning).toEqual({ effort: 'medium' })

    const claudeBody = buildAnthropicBody({
      model: 'claude-sonnet-4-20250514',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.7,
      reasoningEffort: 'high',
      stream: true
    })
    expect(claudeBody.thinking).toEqual({ type: 'enabled', budget_tokens: 12288 })
    expect(claudeBody.temperature).toBeUndefined()
    expect(Number(claudeBody.max_tokens)).toBeGreaterThan(12288)
  })

  it('ships upgraded offline SDK primitives, iframe runtime error reporting, deduplicated thread rail, and single-system builder prompt', () => {
    expect(MARKVAULT_OFFLINE_SDK_CSS).toContain('.mv-segmented')
    expect(MARKVAULT_OFFLINE_SDK_CSS).toContain('.mv-tabs')
    expect(MARKVAULT_OFFLINE_SDK_CSS).toContain('.mv-tree')
    expect(MARKVAULT_OFFLINE_SDK_CSS).toContain('@media (max-width: 520px)')

    const doc = buildOfflineAppDocument('<!DOCTYPE html><html><body><div class="mv-app">ok</div></body></html>')
    expect(doc).toContain("action: 'runtimeError'")
    expect(doc).toContain('unhandledrejection')

    const railSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/ai/AiPluginThreadRail.tsx'),
      'utf8'
    )
    expect(railSrc).toContain('!activeIsSaved && (liveActive.streaming || liveActive.turnCount > 0)')

    const builderSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/ai/AiPluginBuilderPanel.tsx'),
      'utf8'
    )
    expect(builderSrc).toContain('previewExpanded')
    expect(builderSrc).toContain('handleRepairRuntimeErrors')
    expect(builderSrc).toContain('mergedSystemPrompt')
    expect(builderSrc).toContain('useStickyChatScroll')

    const componentsCss = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/styles/components.css'),
      'utf8'
    )
    expect(componentsCss).toMatch(/\.mv-ai-scroll-pane\s*\{[^}]*overflow-anchor:\s*none;/)

    expect(MARKVAULT_OFFLINE_SDK_CSS).toContain('.mv-stats')
    expect(MARKVAULT_OFFLINE_SDK_CSS).toContain('.mv-code-block')
    expect(MARKVAULT_OFFLINE_SDK_CSS).toContain('.mv-pill-group')
    expect(MARKVAULT_OFFLINE_SDK_CSS).toContain('.mv-callout')

    const offlineModalSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/OfflineAppPluginModal.tsx'),
      'utf8'
    )
    expect(offlineModalSrc).not.toContain('?theme=${theme}')
    expect(offlineModalSrc).toContain('lastLoadedSourceRef')
    expect(builderSrc).not.toMatch(/useEffect\(\(\)\s*=>\s*\{[\s\S]*?stageOfflineAppPreview[\s\S]*?\[draft\?\.extensionKind,\s*draft\?\.htmlSource,\s*iframeRefreshKey,\s*theme\]/)

    const bridgeSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/hooks/useOfflineAppBridge.ts'),
      'utf8'
    )
    expect(bridgeSrc).toContain('activeAiHandlesRef')
    expect(bridgeSrc).toContain('coalesceConsent')

    const assistantSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/AiAssistantPanel.tsx'),
      'utf8'
    )
    expect(assistantSrc).toContain('mv-codex-stop-btn')
    expect(assistantSrc).toContain('expandedTraceIds')
    expect(assistantSrc).not.toContain('助手查阅与准备')
    expect(assistantSrc).toContain('wideStudioPresence.present')

    const runnerSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/AiToolPluginRunnerModal.tsx'),
      'utf8'
    )
    expect(runnerSrc).toContain('mv-codex-stop-btn')
    expect(runnerSrc).toContain('${open}:${plugin?.id ?? \'\'}:${activeThreadId}:${splitMode}:${outputView}')
  })
})

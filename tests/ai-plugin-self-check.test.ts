import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseAiGeneratedExtension } from '../src/shared/ai/aiPluginRuntime'
import {
  checkPluginDraft,
  generatePluginSample,
  pluginRepairPrompt
} from '../src/renderer/src/services/ai/pluginSelfCheck'

function draftOf(kind: 'script' | 'html-app' | 'ai-tool', settings: Record<string, unknown>) {
  const result = parseAiGeneratedExtension(JSON.stringify({ name: '示例插件', kind, ...settings }))
  if (!result.ok) throw new Error(result.error)
  return result.draft
}

afterEach(() => vi.unstubAllGlobals())

describe('Local extension self-check', () => {
  it('generates usable samples and runs scripts through the sandbox', async () => {
    const draft = draftOf('script', {
      name: 'JSON 转文本',
      scriptCode: 'function transform(input) { return JSON.parse(input)["项目"] }'
    })
    expect(JSON.parse(generatePluginSample(draft).input)).toHaveProperty('项目')
    const report = await checkPluginDraft(draft)
    expect(report.errors).toEqual([])
    expect(report.preview).toBe('示例项目')
    expect(pluginRepairPrompt(draft, report)).toBe('')
    const cancelled = new AbortController()
    cancelled.abort()
    expect((await checkPluginDraft(draft, cancelled.signal)).errors[0]).toContain('已取消')
  })

  it('uses the bounded renderer sandbox and sends only masked diagnostics in a repair prompt', async () => {
    const secret = 'synthetic-value'.repeat(2)
    const runScriptPlugin = vi.fn(async () => ({ ok: false, error: '输入格式错误 password=' + secret }))
    vi.stubGlobal('window', { api: { runScriptPlugin } })
    const draft = draftOf('script', { scriptCode: 'function main() {}', sampleInput: 'local-sample' })
    const report = await checkPluginDraft(draft)
    expect(runScriptPlugin).toHaveBeenCalledWith(draft.manifest.scriptCode, 'local-sample', 2000, expect.any(String))
    const prompt = pluginRepairPrompt(draft, report)
    expect(prompt).toContain('输入格式错误')
    expect(prompt).toContain('已脱敏')
    expect(prompt).not.toContain(secret)
    expect(prompt).not.toContain('local-sample')
  })

  it('inspects HTML as data without loading scripts, and flags truncation and remote resources', async () => {
    const html = '<html><body><h1>示例</h1><script>throw new Error("do not execute")</script></body></html>'
    const draft = draftOf('html-app', { html })
    expect((await checkPluginDraft(draft)).errors).toEqual([])
    const broken = await checkPluginDraft({
      ...draft, htmlSource: '<html><body><script src="https://cdn.example.invalid/a.js">'
    })
    expect(broken.errors.join(' ')).toMatch(/正文.*脚本标签.*远程资源/)
    const oversized = await checkPluginDraft({ ...draft, htmlSource: '汉'.repeat(102401) })
    expect(oversized.errors[0]).toContain('300 KB')
  })

  it('renders AI prompts locally and catches parameters otherwise lost in substitution', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const draft = draftOf('ai-tool', {
      sampleInput: '测试内容',
      aiConfig: {
        systemPrompt: '翻译助手',
        promptTemplate: '{{lang}} / {{extra}} / {{input}}',
        fields: [
          { id: 'lang', label: '语言', type: 'select', options: ['中文', '英文'] },
          { id: 'extra', label: '附录', type: 'toggle', defaultValue: 'true' }
        ]
      }
    })
    const report = await checkPluginDraft(draft)
    expect(report.preview).toBe('中文 / 是 / 测试内容')
    expect(report.errors).toEqual([])
    draft.manifest.aiConfig!.promptTemplate = '{{missing}} / {{input}}'
    const broken = await checkPluginDraft(draft)
    expect(broken.errors.join(' ')).toContain('missing')
    expect(pluginRepairPrompt(draft, broken)).not.toContain('测试内容')
    expect(fetch).not.toHaveBeenCalled()
  })
})

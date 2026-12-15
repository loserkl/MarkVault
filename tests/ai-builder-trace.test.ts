import { describe, expect, it } from 'vitest'
import {
  extractBuilderCodeArtifacts,
  extractBuilderTrace
} from '../src/renderer/src/services/ai/aiBuilderTrace'

describe('aiBuilderTrace Codex step & artifact extraction', () => {
  it('extracts completed json manifest and html app artifacts cleanly', () => {
    const raw = [
      '已为你更新扩展。',
      '```json',
      '{"kind":"html-app","name":"JSON 搜索台","description":"支持路径检索","icon":"braces"}',
      '```',
      '```html',
      '<!DOCTYPE html><html><head><style>body{margin:0}</style></head><body><div class="mv-app">Hi</div><script>console.log(1)</script></body></html>',
      '```'
    ].join('\n')

    const arts = extractBuilderCodeArtifacts(raw)
    expect(arts).toHaveLength(2)
    expect(arts[0]).toMatchObject({
      filename: 'manifest.json',
      language: 'json',
      complete: true
    })
    expect(arts[1]).toMatchObject({
      filename: 'index.html',
      language: 'html',
      complete: true
    })

    const trace = extractBuilderTrace({
      raw,
      streaming: false,
      parsedOk: true,
      parsedName: 'JSON 搜索台',
      elapsedMs: 3200
    })
    expect(trace.steps.map((s) => s.id)).toEqual(['plan', 'manifest', 'code', 'verify'])
    expect(trace.steps.every((s) => s.status === 'done')).toBe(true)
    expect(trace.steps[1].detail).toContain('JSON 搜索台')
    expect(trace.steps[2].detail).toContain('样式 / 界面 / 脚本 / 已闭合')
    expect(trace.activeSummary).toContain('已完成 4 步共创任务')
    expect(trace.activeSummary).toContain('3.2s')
  })

  it('tracks live unclosed streaming fence, ai-config.json, script.js, and bare HTML fallback', () => {
    const liveHtml = [
      '```json',
      '{"kind":"html-app","name":"实时工具"}',
      '```',
      '```html',
      '<!DOCTYPE html><html><head><style>.a{}</style></head><body><div>loading'
    ].join('\n')

    const liveTrace = extractBuilderTrace({
      raw: liveHtml,
      streaming: true,
      reasoning: '先写样式后写结构',
      continuationHop: 1,
      elapsedMs: 1800
    })
    expect(liveTrace.artifacts[1].complete).toBe(false)
    expect(liveTrace.steps.find((s) => s.id === 'manifest')?.status).toBe('done')
    expect(liveTrace.steps.find((s) => s.id === 'code')?.status).toBe('running')
    expect(liveTrace.steps.find((s) => s.id === 'code')?.detail).toContain('样式 / 界面')
    expect(liveTrace.steps.find((s) => s.id === 'continue')?.detail).toContain('第 1/2 次')
    expect(liveTrace.activeSummary).toContain('第 1/2 次续写')

    const aiCfgArts = extractBuilderCodeArtifacts(
      '```json\n{"kind":"ai-tool","name":"周报","aiConfig":{"systemPrompt":"x"}}\n```'
    )
    expect(aiCfgArts[0].filename).toBe('ai-config.json')

    const jsArts = extractBuilderCodeArtifacts('```js\nfunction run(input) { return input }\n```')
    expect(jsArts[0].filename).toBe('script.js')

    const bareArts = extractBuilderCodeArtifacts('说明文字\n<html><body>hello')
    expect(bareArts).toHaveLength(1)
    expect(bareArts[0].filename).toBe('index.html')
    expect(bareArts[0].complete).toBe(false)
  })

  it('marks verify step as error when parsing failed', () => {
    const trace = extractBuilderTrace({
      raw: '```json\n{"broken":true}\n```',
      streaming: false,
      parseError: '缺少完整的 HTML 代码块'
    })
    const verify = trace.steps.find((s) => s.id === 'verify')
    expect(verify?.status).toBe('error')
    expect(verify?.detail).toContain('缺少完整的 HTML')
    expect(trace.activeSummary).toContain('执行中断')
  })
})

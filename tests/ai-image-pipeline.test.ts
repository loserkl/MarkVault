import { describe, expect, it, vi } from 'vitest'
import {
  extractImagesFromJsonPayload,
  extractJsonResponseText,
  parseSseBuffer
} from '../src/main/ai/providers/types'
import {
  generateAiImagesRaw,
  localizeInlineDataImagesInMarkdown,
  localizeRemoteImageToVault
} from '../src/main/ai/providers/openaiImages'
import { runGatewayImageGeneration, type ResolvedAiTarget } from '../src/main/ai/aiGateway'
import {
  executeAiActionPlan,
  runAgentToolLoop,
  undoAiActionPlan,
  type AgentWorkspaceAdapter
} from '../src/main/ai/aiTools'
import {
  inferModelMeta,
  isChatImageGenModel,
  isDedicatedImageGenModel
} from '../src/shared/aiPresets'
import {
  isSafeImageDataUrl,
  sanitizeNoteHtml,
  sanitizeSvgMarkup,
  svgMarkupToSafeDataUrl
} from '../src/shared/noteHtml'
import {
  normalizeMarkdownImageTargets,
  renderMarkdownWithToc
} from '../src/renderer/src/utils/markdown'

// Minimal valid 1x1 transparent PNG
const SAMPLE_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_B64}`

describe('AI multimodal image extraction (SSE & JSON)', () => {
  it('extracts images from OpenRouter / Gemini delta.images SSE chunks', () => {
    const sse = [
      `data: ${JSON.stringify({
        choices: [
          {
            delta: {
              content: '已为你生成图片：',
              images: [{ type: 'image_url', image_url: { url: SAMPLE_PNG_DATA_URL } }]
            }
          }
        ]
      })}`,
      'data: [DONE]',
      ''
    ].join('\n')

    const parsed = parseSseBuffer(sse)
    expect(parsed.deltas).toEqual(['已为你生成图片：'])
    expect(parsed.images).toHaveLength(1)
    expect(parsed.images[0].url).toBe(SAMPLE_PNG_DATA_URL)
    expect(parsed.done).toBe(true)
  })

  it('extracts both text and images from multimodal array content & inline_data', () => {
    const payload = {
      choices: [
        {
          message: {
            content: [
              { type: 'text', text: '概念图如下' },
              { type: 'image_url', image_url: { url: 'https://cdn.example.com/gen-1.png' } },
              { inline_data: { mime_type: 'image/png', data: SAMPLE_PNG_B64 } }
            ]
          }
        }
      ]
    }
    expect(extractJsonResponseText(payload)).toBe('概念图如下')
    const imgs = extractImagesFromJsonPayload(payload)
    expect(imgs).toHaveLength(2)
    expect(imgs[0].url).toBe('https://cdn.example.com/gen-1.png')
    expect(imgs[1].b64Json).toBe(SAMPLE_PNG_B64)
    expect(imgs[1].mime).toBe('image/png')
  })

  it('extracts images from OpenAI Responses API image_generation_call events', () => {
    const sse = [
      `data: ${JSON.stringify({
        type: 'response.output_item.done',
        item: {
          type: 'image_generation_call',
          result: SAMPLE_PNG_B64,
          output_format: 'png',
          revised_prompt: 'A serene mountain cabin'
        }
      })}`,
      `data: ${JSON.stringify({ type: 'response.completed', response: { output: [] } })}`,
      ''
    ].join('\n')

    const parsed = parseSseBuffer(sse)
    expect(parsed.images).toHaveLength(1)
    expect(parsed.images[0].b64Json).toBe(SAMPLE_PNG_B64)
    expect(parsed.images[0].revisedPrompt).toBe('A serene mountain cabin')
    expect(parsed.done).toBe(true)
  })
})

describe('AI image generation & Vault localization', () => {
  const baseTarget: ResolvedAiTarget = {
    profileId: 'p1',
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'dall-e-3',
    apiKey: 'sk-test-key',
    temperature: 0.7,
    systemPrompt: '',
    connectTimeoutMs: 5000,
    idleTimeoutMs: 5000,
    isLocal: false
  }

  it('routes dedicated image models to /images/generations and saves to Vault assets', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://api.openai.com/v1/images/generations')
      return new Response(
        JSON.stringify({
          data: [{ b64_json: SAMPLE_PNG_B64, revised_prompt: 'Sunset over Kyoto temple' }]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    })

    const savedFiles: Array<{ name: string; mime: string; size: number }> = []
    const res = await runGatewayImageGeneration({
      target: baseTarget,
      prompt: '京都夕阳',
      aspectRatio: '16:9',
      style: 'illustration',
      fetchFn: fetchMock,
      saveAttachment: (buf, fileName, mime) => {
        savedFiles.push({ name: fileName, mime, size: buf.length })
        return { relPath: 'assets/2026/12/ai-test-01.png' }
      }
    })

    expect(res.ok).toBe(true)
    expect(res.images).toHaveLength(1)
    expect(res.images[0].relPath).toBe('assets/2026/12/ai-test-01.png')
    expect(res.markdown).toContain('![京都夕阳](assets/2026/12/ai-test-01.png)')
    expect(savedFiles[0].mime).toBe('image/png')
    expect(savedFiles[0].size).toBeGreaterThan(20)
  })

  it('routes chat-multimodal image models (Gemini Image) to /chat/completions with modalities and handles 400 retry', async () => {
    let attempts = 0
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      attempts++
      expect(url).toBe('https://api.example.com/v1/chat/completions')
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>
      if (attempts === 1) {
        expect(body.modalities).toEqual(['image', 'text'])
        return new Response(JSON.stringify({ error: { message: 'unknown param: modalities' } }), {
          status: 400,
          headers: { 'content-type': 'application/json' }
        })
      }
      expect(body.modalities).toBeUndefined()
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: '完成了',
                images: [{ type: 'image_url', image_url: { url: SAMPLE_PNG_DATA_URL } }]
              }
            }
          ]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    })

    const raw = await generateAiImagesRaw({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      model: 'gemini-2.5-flash-image',
      prompt: '画一只橘猫',
      fetchFn: fetchMock
    })

    expect(attempts).toBe(2)
    expect(raw.images).toHaveLength(1)
    expect(raw.images[0].url).toBe(SAMPLE_PNG_DATA_URL)
  })

  it('localizes inline Markdown base64 images and remote images into Vault assets', async () => {
    const localizedMd = await localizeInlineDataImagesInMarkdown(
      `看图：\n\n![猫咪](${SAMPLE_PNG_DATA_URL})\n\n结束`,
      () => ({ relPath: 'assets/2026/12/localized-cat.png' })
    )
    expect(localizedMd).toContain('![猫咪](assets/2026/12/localized-cat.png)')
    expect(localizedMd).not.toContain('data:image/png;base64')

    const pngBytes = Buffer.from(SAMPLE_PNG_B64, 'base64')
    const remoteRes = await localizeRemoteImageToVault({
      url: 'https://cdn.example.com/temp-img.png',
      fetchFn: async () =>
        new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } }),
      saveAttachment: () => ({ relPath: 'assets/2026/12/remote-cached.png' })
    })
    expect(remoteRes.ok).toBe(true)
    expect(remoteRes.relPath).toBe('assets/2026/12/remote-cached.png')
  })
})

describe('Markdown image rendering & SVG security sanitization', () => {
  it('renders data:image/jpg, data:image/svg+xml, line-wrapped base64, and spaced URLs properly', () => {
    const wrappedB64 = `data:image/jpg;base64,${SAMPLE_PNG_B64.slice(0, 20)}\n${SAMPLE_PNG_B64.slice(20)}`
    const md = [
      `![jpg图](${wrappedB64})`,
      `![带空格链接](https://image.pollinations.ai/prompt/a cute cat)`,
      `![本地附件](assets/2026/12/demo.png)`
    ].join('\n\n')

    const normalized = normalizeMarkdownImageTargets(md)
    expect(normalized).toContain('https://image.pollinations.ai/prompt/a%20cute%20cat')

    const compiled = renderMarkdownWithToc(md, { cacheable: false })
    expect(compiled.html).toContain(`src="data:image/jpg;base64,${SAMPLE_PNG_B64}"`)
    expect(compiled.html).toContain('src="https://image.pollinations.ai/prompt/a%20cute%20cat"')
    expect(compiled.html).toContain('src="vault-asset://vault/assets/2026/12/demo.png"')
    expect(compiled.html).toContain('data-raw-src="assets/2026/12/demo.png"')
    expect(compiled.html).toContain('referrerpolicy="no-referrer"')
  })

  it('preserves safe AI vector SVG elements while strictly blocking XSS vectors', () => {
    const safeSvg = `<svg viewBox="0 0 400 200" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g1"><stop offset="0%" stop-color="#3b82f6"/></linearGradient></defs><rect x="10" y="10" width="380" height="180" rx="12" fill="url(#g1)"/><text x="200" y="100" text-anchor="middle" fill="#fff">架构图</text></svg>`
    const html = sanitizeNoteHtml(safeSvg, { vaultPreview: true })
    expect(html).toContain('<rect')
    expect(html).toContain('<text')
    expect(html).toContain('架构图')

    const maliciousSvg = `<svg onload="alert(1)"><script>alert(2)</script><foreignObject><body>hack</body></foreignObject><rect onclick="evil()" width="10" height="10" fill="red"/></svg>`
    const cleaned = sanitizeSvgMarkup(maliciousSvg)
    expect(cleaned).not.toBeNull()
    expect(cleaned).not.toMatch(/script|foreignObject|onload|onclick|alert/i)
    expect(cleaned).toContain('<rect')

    const safeDataUrl = svgMarkupToSafeDataUrl(maliciousSvg)
    expect(safeDataUrl).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(isSafeImageDataUrl(safeDataUrl!)).toBe(true)

    const evilDataUrl = `data:image/svg+xml;base64,${Buffer.from('<svg><script>alert(1)</script></svg>').toString('base64')}`
    expect(isSafeImageDataUrl(evilDataUrl)).toBe(false)
  })
})

describe('AI presets & enriched Agent tools', () => {
  it('classifies dedicated vs chat-multimodal image generation models accurately', () => {
    expect(isDedicatedImageGenModel('dall-e-3')).toBe(true)
    expect(isDedicatedImageGenModel('gpt-image-1')).toBe(true)
    expect(isDedicatedImageGenModel('black-forest-labs/FLUX.1-schnell')).toBe(true)
    expect(isDedicatedImageGenModel('cogview-4')).toBe(true)
    expect(isDedicatedImageGenModel('gemini-2.5-flash-image')).toBe(false)

    expect(isChatImageGenModel('gemini-2.5-flash-image')).toBe(true)
    expect(isChatImageGenModel('google/gemini-2.5-flash-image-preview')).toBe(true)
    expect(isChatImageGenModel('nano-banana-pro')).toBe(true)
    expect(isChatImageGenModel('gpt-4o-image')).toBe(true)

    expect(inferModelMeta('black-forest-labs/FLUX.1-schnell').capabilities).toContain('image')
    expect(inferModelMeta('gemini-2.5-flash-image').capabilities).toContain('image')
  })

  it('supports Agent generate_image, search_by_tag, and undoable update_note tools', async () => {
    let noteBody = '第一段：旧内容\n\n第二段：保留'
    const workspace: AgentWorkspaceAdapter = {
      searchNotes: () => [],
      listNotes: () => [
        { id: 'n1', title: '架构笔记', tags: ['架构', 'AI'], isLocked: false, isDeleted: false },
        { id: 'n2', title: '日常随笔', tags: ['生活'], isLocked: false, isDeleted: false }
      ],
      getNote: (id) =>
        id === 'n1'
          ? { id: 'n1', title: '架构笔记', tags: ['架构'], contentMd: noteBody, isLocked: false, isDeleted: false }
          : null,
      listReminders: () => [],
      listTags: () => [{ name: '架构', count: 1 }],
      createNote: () => ({ id: 'n-new', title: 'new' }),
      appendToNote: () => null,
      updateNoteContent: ({ noteId, findText, replaceText }) => {
        if (noteId !== 'n1' || !noteBody.includes(findText)) return null
        const prevContent = noteBody
        noteBody = noteBody.replace(findText, replaceText)
        return { prevContent }
      },
      restoreNoteContent: (id, contentMd) => {
        if (id !== 'n1') return false
        noteBody = contentMd
        return true
      },
      deleteNotePermanentlyOrTrash: () => true,
      addTagsToNote: () => null,
      setNoteTags: () => true,
      createReminder: () => ({ id: 'r1' }),
      deleteReminder: () => true
    }

    let round = 0
    const mockFetch = vi.fn(async () => {
      round++
      if (round === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '',
                  tool_calls: [
                    { id: 'c1', type: 'function', function: { name: 'search_by_tag', arguments: JSON.stringify({ tag: '架构' }) } },
                    { id: 'c2', type: 'function', function: { name: 'generate_image', arguments: JSON.stringify({ prompt: '系统架构封面' }) } },
                    {
                      id: 'c3',
                      type: 'function',
                      function: {
                        name: 'update_note',
                        arguments: JSON.stringify({
                          noteId: 'n1',
                          findText: '旧内容',
                          replaceText: '更新后的内容'
                        })
                      }
                    }
                  ]
                }
              }
            ]
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '已生成配图并准备更新笔记：\n\n![系统架构封面](assets/2026/12/cover.png)' } }]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    })

    const traces: string[] = []
    const target: ResolvedAiTarget = {
      profileId: 'p1',
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1',
      apiKey: 'sk-test',
      temperature: 0.7,
      systemPrompt: '',
      connectTimeoutMs: 5000,
      idleTimeoutMs: 5000,
      isLocal: false
    }

    const loopRes = await runAgentToolLoop({
      target,
      messages: [{ role: 'user', content: '查架构标签笔记并配图更新' }],
      workspace,
      fetchFn: mockFetch,
      generateImage: async () => ({
        ok: true,
        images: [{ relPath: 'assets/2026/12/cover.png', url: 'assets/2026/12/cover.png', mime: 'image/png', alt: '系统架构封面' }],
        markdown: '![系统架构封面](assets/2026/12/cover.png)',
        elapsedMs: 120
      }),
      onDelta: () => {},
      onToolTrace: (t) => traces.push(t.summary)
    })

    expect(traces.some((s) => s.includes('#架构'))).toBe(true)
    expect(traces.some((s) => s.includes('已生成 1 张配图'))).toBe(true)
    expect(loopRes.plan?.items).toHaveLength(1)
    expect(loopRes.plan?.items[0].kind).toBe('update_note')

    const executed = executeAiActionPlan(loopRes.plan!, workspace)
    expect(noteBody).toContain('更新后的内容')
    undoAiActionPlan(executed, workspace)
    expect(noteBody).toContain('旧内容')
  })
})

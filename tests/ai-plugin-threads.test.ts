import { describe, expect, it } from 'vitest'
import {
  buildPluginApiMessages,
  deleteAiPluginThread,
  derivePluginThreadTitle,
  filterPluginThreads,
  formatPluginConversationMarkdown,
  loadAiPluginThreads,
  renameAiPluginThread,
  saveAiPluginThreads,
  togglePinAiPluginThread,
  upsertAiPluginThread,
  type AiPluginThread,
  type AiPluginTurn
} from '../src/renderer/src/services/ai/aiPluginThreads'

class MemoryStorage {
  private map = new Map<string, string>()
  private failOnce = false

  constructor(failOnce = false) {
    this.failOnce = failOnce
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    if (this.failOnce) {
      this.failOnce = false
      throw new Error('QuotaExceededError')
    }
    this.map.set(key, value)
  }
}

function makeThread(overrides: Partial<AiPluginThread> & { id: string }): AiPluginThread {
  return {
    pluginId: 'ext.ai-weekly',
    title: `Thread ${overrides.id}`,
    updatedAt: 1000,
    input: '本周工作摘要',
    fieldValues: { tone: '简洁专业' },
    turns: [
      {
        id: `u_${overrides.id}`,
        role: 'user',
        content: '本周工作摘要',
        createdAt: 1000
      },
      {
        id: `a_${overrides.id}`,
        role: 'assistant',
        content: '这是周报结果',
        createdAt: 1001
      }
    ],
    ...overrides
  }
}

describe('aiPluginThreads helper module', () => {
  it('derives concise single-line thread titles with fallback', () => {
    expect(derivePluginThreadTitle('   \n  第一行需求内容   很多空格  \n第二行', '', '默认名')).toBe(
      '第一行需求内容 很多空格'
    )
    expect(derivePluginThreadTitle('', '这是一段超过二十六个字的长标题用于测试截断效果是否正常工作', '默认名')).toBe(
      '这是一段超过二十六个字的长标题用于测试截断效果是否正…'
    )
    expect(derivePluginThreadTitle('   ', '', '周报生成器')).toBe('周报生成器')
  })

  it('persists, reloads, pins, renames, deletes, and caps per-plugin threads at 24', () => {
    const store = new MemoryStorage()
    let list: AiPluginThread[] = []
    for (let i = 1; i <= 28; i++) {
      list = upsertAiPluginThread(
        list,
        makeThread({ id: `t_${i}`, updatedAt: i * 100, title: `记录 ${i}` })
      )
    }
    expect(list).toHaveLength(24)
    expect(list[0].id).toBe('t_28')
    expect(list[23].id).toBe('t_5')

    // Pin an older thread -> stays at top
    list = togglePinAiPluginThread(list, 't_6')
    expect(list[0].id).toBe('t_6')
    expect(list[0].pinned).toBe(true)

    // Upsert keeps pinned flag when unspecified
    list = upsertAiPluginThread(
      list,
      makeThread({ id: 't_6', updatedAt: 50, title: '记录 6 更新' })
    )
    expect(list[0].id).toBe('t_6')
    expect(list[0].pinned).toBe(true)

    // Rename & delete
    list = renameAiPluginThread(list, 't_28', '  Q4 冲刺周报  ')
    expect(list.find((t) => t.id === 't_28')?.title).toBe('Q4 冲刺周报')

    saveAiPluginThreads('ext.ai-weekly', list, store)
    const reloaded = loadAiPluginThreads('ext.ai-weekly', store)
    expect(reloaded).toHaveLength(24)
    expect(reloaded[0].id).toBe('t_6')
    expect(reloaded.find((t) => t.id === 't_28')?.title).toBe('Q4 冲刺周报')

    const afterDelete = deleteAiPluginThread(reloaded, 't_6')
    expect(afterDelete).toHaveLength(23)
    expect(afterDelete.some((t) => t.id === 't_6')).toBe(false)
  })

  it('gracefully trims threads if localStorage hits quota on first write', () => {
    const quotaStore = new MemoryStorage(true)
    const threads = Array.from({ length: 24 }, (_, idx) =>
      makeThread({ id: `q_${idx}`, updatedAt: idx + 1 })
    )
    saveAiPluginThreads('ext.ai-weekly', threads, quotaStore)
    const loaded = loadAiPluginThreads('ext.ai-weekly', quotaStore)
    expect(loaded).toHaveLength(12)
  })

  it('filters threads across title and extra text', () => {
    const items = [
      { title: '周报汇总', updatedAt: 20, preview: '完成支付重构' },
      { title: '合同审查', updatedAt: 10, preview: '补充违约条款' }
    ]
    expect(filterPluginThreads(items, '支付', (i) => i.preview)).toHaveLength(1)
    expect(filterPluginThreads(items, '合同')).toHaveLength(1)
    expect(filterPluginThreads(items, '')).toHaveLength(2)
  })

  it('builds text-only and multimodal vision API messages from turns', () => {
    const turns: AiPluginTurn[] = [
      { id: 'u1', role: 'user', content: '摘要', modelContent: '请输出：摘要', createdAt: 1 },
      { id: 'a1', role: 'assistant', content: '好，以下是摘要。', createdAt: 2 },
      { id: 'u2', role: 'user', content: '看图补充', createdAt: 3 }
    ]
    const plain = buildPluginApiMessages('系统提示', turns)
    expect(plain).toEqual([
      { role: 'system', content: '系统提示' },
      { role: 'user', content: '请输出：摘要' },
      { role: 'assistant', content: '好，以下是摘要。' },
      { role: 'user', content: '看图补充' }
    ])

    const imgPart = {
      type: 'image' as const,
      mime: 'image/jpeg',
      dataBase64: 'YWJj',
      width: 100,
      height: 80,
      sizeBytes: 3
    }
    const multimodal = buildPluginApiMessages('系统提示', turns, [imgPart])
    expect(multimodal[3]).toEqual({
      role: 'user',
      content: [{ type: 'text', text: '看图补充' }, imgPart]
    })
  })

  it('formats full multi-turn conversation as clean Markdown', () => {
    const md = formatPluginConversationMarkdown('周报助手', '第 50 周', [
      {
        id: '1',
        role: 'user',
        content: '整理本周工作',
        noteTitles: ['研发周记'],
        imageCount: 1,
        createdAt: 1
      },
      {
        id: '2',
        role: 'assistant',
        content: '- 完成功能 A',
        model: 'gpt-5',
        createdAt: 2
      }
    ])
    expect(md).toContain('# 周报助手 · 第 50 周')
    expect(md).toContain('> 引用笔记：《研发周记》')
    expect(md).toContain('> 附图：1 张')
    expect(md).toContain('> 模型：gpt-5')
    expect(md).toContain('- 完成功能 A')
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiCitationItem, AiConfig, AiProfile, Folder, NoteSummary } from '../src/shared/types'
import { buildResearchPrompt, researchNotes, researchQueries, verifyResearchAnswer } from '../src/shared/ai/research'
import { organizeKnowledge } from '../src/shared/ai/organize'
import { runAiStream } from '../src/renderer/src/services/ai/aiClient'
import {
  runTaskStep, runTeam, runWorkflow, taskModels, type RunStep, type TaskModel
} from '../src/renderer/src/services/ai/assistantTasks'

vi.mock('../src/renderer/src/services/ai/aiClient', () => ({ runAiStream: vi.fn() }))

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected network request') }))
})
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

function citation(noteId: string, snippet: string): AiCitationItem {
  return { index: 99, noteId, noteTitle: `内部记录-${noteId}`, headingPath: '细节', snippet, score: 1, source: 'fts' }
}

describe('Research across notes', () => {
  it('splits unspaced Chinese questions into useful searches from the original question', () => {
    const question = '采购退单审批条件'
    const queries = researchQueries(question)
    expect(queries[0]).toBe(question)
    expect(queries.length).toBeGreaterThan(1)
    expect(queries.length).toBeLessThanOrEqual(4)
    expect(queries.every((term) => question.includes(term))).toBe(true)
  })

  it('keeps sensitive fields intact so remote redaction sees both the key and its value', async () => {
    const question = 'SQLite 配置 password: ' + 'fixture'.repeat(2) + ' 如何更新'
    const search = vi.fn<Parameters<typeof researchNotes>[1]>(async ({ query }) => ({
      query, mode: 'fts', materialText: '', items: []
    }))
    await researchNotes(question, search, new AbortController().signal)
    expect(search.mock.calls.map(([p]) => p.query)).toEqual([question])
  })

  it('searches only original terms, excludes seen notes and distributes distinct passages fairly', async () => {
    const question = 'SQLite 与 Redis 区别'
    const first = [
      citation('a', '内容甲'), citation('a', '内容甲'), citation('a', '内容乙'),
      citation('a', '内容丙'), citation('blank', '  '), citation('b', '长'.repeat(1200))
    ]
    const search = vi.fn<Parameters<typeof researchNotes>[1]>(async ({ query }) => ({
      query, mode: 'fts', materialText: '', items: query === question ? first : [citation('c', '内部细节')]
    }))
    const items = await researchNotes(question, search, new AbortController().signal)
    expect(search.mock.calls.map(([p]) => p.query)).toEqual([question, 'SQLite', 'Redis'])
    expect(search.mock.calls.map(([p]) => p.excludeNoteIds)).toEqual([[], ['a', 'b'], ['a', 'b', 'c']])
    expect(search.mock.calls[0][0]).toMatchObject({ maxChars: 8000, topK: 8 })
    expect(items.map((it) => [it.index, it.noteId])).toEqual([[1, 'a'], [2, 'b'], [3, 'c'], [4, 'a']])
    expect(items[1].snippet).toHaveLength(950)
    expect(items[3].snippet).toBe('内容乙')
    expect(first[0].index).toBe(99)
    expect(researchQueries('  ')).toEqual([])
    expect(researchQueries('one two three four five')).toHaveLength(4)
    const prompt = buildResearchPrompt(question, items)
    expect(prompt).toContain(question)
    expect(prompt).toContain('[4] 《内部记录-a》 › 细节\n内容乙')
    expect(() => buildResearchPrompt(question, [])).toThrow('未找到')
  })

  it('limits the evidence pool and stops searching once ten different notes have been found', async () => {
    let next = 0
    const search = vi.fn<Parameters<typeof researchNotes>[1]>(async ({ query }) => ({
      query, mode: 'fts', materialText: '', items: Array.from({ length: 8 }, () => citation(String(next++), '片段'))
    }))
    const items = await researchNotes('red green blue', search, new AbortController().signal)
    expect(search).toHaveBeenCalledTimes(2)
    expect(items).toHaveLength(12)
    expect(items.at(-1)?.index).toBe(12)
  })

  it('stops after an in-flight search is cancelled and does not start another query', async () => {
    const controller = new AbortController()
    const search = vi.fn<Parameters<typeof researchNotes>[1]>(async ({ query }) => {
      controller.abort()
      return { query, mode: 'fts', materialText: '', items: [citation('a', '忽略')] }
    })
    await expect(researchNotes('Alpha Beta', search, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    await expect(researchNotes('Alpha Beta', search, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(search).toHaveBeenCalledTimes(1)
  })

  it('flags absent or out-of-range citations and lists only real note titles and headings', () => {
    const items = [citation('a', '片段原文'), citation('b', '另一片段')]
    expect(verifyResearchAnswer('无引用', items)).toContain('没有标注来源')
    const invalid = verifyResearchAnswer('有误[0] [3] [3]', items)
    expect(invalid).toContain('不在检索结果中：[0]、[3]')
    const valid = verifyResearchAnswer('已核对 [2]', items)
    expect(valid).toContain('[2] 《内部记录-b》 › 细节')
    expect(valid).not.toMatch(/没有标注来源|不在检索结果中|另一片段/)
  })
})

function note(id: string, patch: Partial<NoteSummary> = {}): NoteSummary {
  return {
    id, title: '项目周报', summary: '交付验收', folderId: null, wordCount: 4, tags: [],
    isPinned: false, isFavorite: false, isLocked: false, isDeleted: false, isConflictCopy: false,
    conflictSourceId: null, deletedAt: null, createdAt: 0, updatedAt: 0, updatedBy: 'fixture', ...patch
  }
}

describe('Read-only knowledge organization', () => {
  const folder: Folder = {
    id: 'work', name: '研发', parentId: null, isDeleted: false,
    sortOrder: 0, createdAt: 0, updatedAt: 0, updatedBy: 'fixture'
  }
  it('groups exact hashes and requires two visible related votes before suggesting a live folder', () => {
    const notes = [
      note('a'), note('copy'), note('b', { folderId: 'work' }), note('c', { folderId: 'work' }),
      note('private', { isLocked: true }), note('deleted', { isDeleted: true })
    ]
    const before = structuredClone(notes)
    const hashes = new Map([['a', 'same'], ['copy', 'same'], ['private', 'same'], ['deleted', 'same']])
    const report = organizeKnowledge(notes, [folder], hashes)
    expect(report.total).toBe(4)
    expect(report.duplicates.map((g) => g.map((n) => n.id))).toEqual([['a', 'copy']])
    const first = report.suggestions.find((s) => s.id === 'a')!
    expect(first.folder).toBe('研发')
    expect(first.related.map((n) => n.id)).toEqual(['b', 'c'])
    expect(report.suggestions.find((s) => s.id === 'b')!.folder).toBeNull()
    expect(JSON.stringify(report)).not.toMatch(/private|deleted/)
    expect(organizeKnowledge(notes, [{ ...folder, isDeleted: true }], hashes).suggestions[0].folder).toBeNull()
    expect(organizeKnowledge(notes.slice(0, 3), [folder], hashes).suggestions[0].folder).toBeNull()
    expect(notes).toEqual(before)
  })

  it('bounds suggestions, neighbors and common-word candidate lists', () => {
    const notes = Array.from({ length: 81 }, (_, i) => note(String(i)))
    const small = organizeKnowledge(notes.slice(0, 30), [], new Map())
    expect(small.duplicates).toEqual([])
    expect(small.suggestions).toHaveLength(20)
    expect(small.suggestions.every((s) => s.related.length <= 3)).toBe(true)
    expect(organizeKnowledge(notes, [], new Map()).suggestions).toEqual([])
  })
})

function modelConfig(): AiConfig {
  const remote: AiProfile = {
    id: 'remote', name: 'Online', model: 'writer', hasApiKey: true, provider: 'openai',
    baseUrl: 'https://remote.example.invalid/v1', temperature: 0, systemPrompt: ''
  }
  const local: AiProfile = {
    ...remote, id: 'local', name: 'Offline', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1',
    hasApiKey: false, model: 'critic', savedModels: ['critic', 'writer-local', 'embed-v2', 'rerank-v1']
  }
  return {
    ...remote, profiles: [remote, local, { ...remote, id: 'unconfigured', hasApiKey: false }],
    activeProfileId: 'remote', routing: { reasoning: { profileId: 'local', model: 'critic' } },
    features: {
      inlineGhost: false, inlineGhostDailyCap: 0, autoTitleTags: false, semanticIndex: false,
      agentTools: true, localOnly: false, redactSensitive: true, allowLocalOffline: false
    }
  }
}

describe('Assistant model selection, collaboration and workflows', () => {
  const writer: TaskModel = { key: 'a', model: 'writer', profileId: 'a', label: '起草', endpoint: 'A', baseUrl: 'https://example.invalid', budget: 1000 }
  const reviewer: TaskModel = { ...writer, key: 'b', model: 'critic', profileId: 'b' }

  it('excludes embedding and reranking models even when selected in session or tier routes', () => {
    const cfg = modelConfig()
    cfg.routing = {
      reasoning: { profileId: 'remote', model: 'rerank-large' },
      fast: { profileId: 'local', model: 'embed-small' }
    }
    const { first, second, all } = taskModels(cfg, 'remote', 'text-embedding-only')
    expect(all.map((m) => m.model)).toEqual(['writer', 'critic', 'writer-local'])
    expect(first.model).toBe('writer')
    expect(second?.model).toBe('critic')
  })

  it('deduplicates models, selects a different reviewer, and enforces local-only even for explicit choices', () => {
    const cfg = modelConfig()
    const { first, second, all } = taskModels(cfg)
    expect(first.model).toBe('writer')
    expect(second?.model).toBe('critic')
    expect(all.map((m) => m.model)).toEqual(['writer', 'critic', 'writer-local'])
    cfg.features!.localOnly = true
    const local = taskModels(cfg, 'remote', 'explicit-remote')
    expect(local.all.map((m) => m.model)).toEqual(['critic', 'writer-local'])
    expect(local.all.every((m) => m.profileId === 'local')).toBe(true)
    cfg.profiles = [cfg.profiles![0]]
    expect(taskModels(cfg).all).toEqual([])
    expect(runAiStream).not.toHaveBeenCalled()
  })

  it('returns writer, reviewer, writer results with explicit handoffs and rejects same-model teams', async () => {
    const run = vi.fn<RunStep>().mockResolvedValueOnce('初稿正文').mockResolvedValueOnce('复核建议').mockResolvedValueOnce('最终正文')
    await expect(runTeam('原始任务', writer, { ...writer }, run)).rejects.toThrow('不同')
    expect(run).not.toHaveBeenCalled()
    expect(await runTeam('原始任务', writer, reviewer, run)).toEqual({ draft: '初稿正文', critique: '复核建议', answer: '最终正文' })
    const steps = run.mock.calls.map(([s]) => s)
    expect(steps.map((s) => s.target.key)).toEqual(['a', 'b', 'a'])
    expect(steps.map((s) => s.capability)).toEqual(['team.draft', 'team.review', 'team.final'])
    expect(steps[1].material).toContain('原始任务')
    expect(steps[1].material).toContain('初稿正文')
    expect(steps[2].material).toContain('复核建议')
  })

  it('supplies both original text and extracted evidence to the minutes step', async () => {
    const run = vi.fn<RunStep>().mockResolvedValueOnce('周四交付').mockResolvedValueOnce('- [ ] 准备验收')
    expect(await runWorkflow('本周四交付', writer, run)).toEqual({ facts: '周四交付', answer: '- [ ] 准备验收' })
    const [extract, minutes] = run.mock.calls.map(([s]) => s)
    expect(extract.capability).toBe('workflow.extract')
    expect(extract.material).toBe('本周四交付')
    expect(minutes.capability).toBe('workflow.minutes')
    expect(minutes.material).toContain('本周四交付')
    expect(minutes.material).toContain('周四交付')
    expect(minutes.instruction).toContain('- [ ]')
  })

  it.each(['team', 'workflow'])('aborts the active %s stream and stops later steps', async (kind) => {
    const controller = new AbortController()
    const abort = vi.fn()
    const onText = vi.fn()
    vi.mocked(runAiStream).mockReturnValue({ requestId: 'fixture', abort, promise: new Promise(() => {}) })
    const run: RunStep = (step) => runTaskStep(step, controller.signal, onText)
    const pending = kind === 'team' ? runTeam('任务', writer, reviewer, run) : runWorkflow('任务', writer, run)
    const request = vi.mocked(runAiStream).mock.calls[0][0]
    expect(request).toMatchObject({ profileId: 'a', model: 'writer', enableTools: false, surface: 'assistant-task' })
    expect(request.messages.map((m) => m.role)).toEqual(['system', 'user'])
    request.handlers!.onDelta?.('正', '正')
    controller.abort()
    request.handlers!.onDelta?.('文', '正文')
    await expect(pending).rejects.toThrow('已停止')
    expect(abort).toHaveBeenCalledOnce()
    expect(runAiStream).toHaveBeenCalledOnce()
    expect(onText.mock.calls).toEqual([['正']])
  })

  it('blocks submissions before dispatch and rejects blank responses without continuing', async () => {
    const step = { target: writer, capability: 'test', label: 'step', instruction: 'test', material: 'x'.repeat(1001) }
    await expect(runTaskStep(step, AbortSignal.abort(), vi.fn())).rejects.toMatchObject({ name: 'AbortError' })
    await expect(runTaskStep(step, new AbortController().signal, vi.fn())).rejects.toThrow('预算')
    expect(runAiStream).not.toHaveBeenCalled()
    vi.mocked(runAiStream).mockReturnValue({
      requestId: 'fixture', abort: vi.fn(), promise: Promise.resolve({ fullText: '  ' })
    })
    await expect(runWorkflow('任务', writer, (s) =>
      runTaskStep(s, new AbortController().signal, vi.fn()))).rejects.toThrow('可用内容')
    expect(runAiStream).toHaveBeenCalledOnce()
  })
})

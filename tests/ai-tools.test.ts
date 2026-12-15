import { describe, expect, it } from 'vitest'
import type { ResolvedAiTarget } from '../src/main/ai/aiGateway'
import {
  executeAiActionPlan,
  runAgentToolLoop,
  undoAiActionPlan,
  type AgentWorkspaceAdapter
} from '../src/main/ai/aiTools'

const MOCK_TARGET: ResolvedAiTarget = {
  profileId: 'p1',
  provider: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o',
  apiKey: 'sk-test-12345678',
  temperature: 0.3,
  systemPrompt: '',
  connectTimeoutMs: 10_000,
  idleTimeoutMs: 10_000,
  isLocal: false
}

function createMockWorkspace() {
  const notes = new Map<
    string,
    { id: string; title: string; contentMd: string; tags: string[]; isLocked: boolean; isDeleted: boolean }
  >([
    [
      'n1',
      { id: 'n1', title: '本周会议', contentMd: '- [ ] 交付接口文档', tags: ['会议'], isLocked: false, isDeleted: false }
    ],
    [
      'n-locked',
      { id: 'n-locked', title: '私密日记', contentMd: '机密内容', tags: ['私密'], isLocked: true, isDeleted: false }
    ]
  ])
  const reminders = new Map<string, { id: string; title: string; status: string; dueAt?: number | null }>()

  const adapter: AgentWorkspaceAdapter = {
    searchNotes: (q) =>
      Array.from(notes.values()).filter((n) => !n.isDeleted && (!q || n.title.includes(q))),
    listNotes: () => Array.from(notes.values()).filter((n) => !n.isDeleted),
    getNote: (id) => {
      const n = notes.get(id)
      return n && !n.isLocked && !n.isDeleted ? { ...n } : null
    },
    listReminders: () => Array.from(reminders.values()),
    listTags: () => [{ name: '会议', count: 1 }],
    createNote: ({ title, contentMd, tags }) => {
      const id = `new-${notes.size + 1}`
      notes.set(id, { id, title, contentMd, tags: tags ?? [], isLocked: false, isDeleted: false })
      return { id, title }
    },
    appendToNote: ({ noteId, appendMd }) => {
      const cur = notes.get(noteId)
      if (!cur || cur.isLocked) return null
      const prevContent = cur.contentMd
      cur.contentMd = `${cur.contentMd}\n\n${appendMd}`
      return { prevContent }
    },
    restoreNoteContent: (noteId, contentMd) => {
      const cur = notes.get(noteId)
      if (!cur) return false
      cur.contentMd = contentMd
      return true
    },
    deleteNotePermanentlyOrTrash: (noteId) => {
      const cur = notes.get(noteId)
      if (!cur) return false
      cur.isDeleted = true
      return true
    },
    addTagsToNote: (noteId, tags) => {
      const cur = notes.get(noteId)
      if (!cur || cur.isLocked) return null
      const prevTags = [...cur.tags]
      cur.tags = Array.from(new Set([...cur.tags, ...tags]))
      return { prevTags }
    },
    setNoteTags: (noteId, tags) => {
      const cur = notes.get(noteId)
      if (!cur) return false
      cur.tags = [...tags]
      return true
    },
    createReminder: ({ title, dueAt }) => {
      const id = `rem-${reminders.size + 1}`
      reminders.set(id, { id, title, status: 'pending', dueAt })
      return { id }
    },
    deleteReminder: (id) => reminders.delete(id)
  }

  return { notes, reminders, adapter }
}

describe('Agentic Tool Calling (Read Auto-Exec, Staged Write Cards, Undo & Cap)', () => {
  it('hides locked notes, stages write tools without mutating, and executes + undoes cleanly', async () => {
    const { notes, reminders, adapter } = createMockWorkspace()
    let step = 0
    const mockFetch = async (): Promise<Response> => {
      step++
      if (step === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '',
                  tool_calls: [
                    { id: 'c1', type: 'function', function: { name: 'search_notes', arguments: '{"query":""}' } },
                    { id: 'c2', type: 'function', function: { name: 'read_note', arguments: '{"noteId":"n-locked"}' } }
                  ]
                }
              }
            ]
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (step === 2) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '',
                  tool_calls: [
                    {
                      id: 'c3',
                      type: 'function',
                      function: {
                        name: 'add_tags',
                        arguments: JSON.stringify({ noteId: 'n1', tags: ['本周', '重要'] })
                      }
                    },
                    {
                      id: 'c4',
                      type: 'function',
                      function: {
                        name: 'create_reminder',
                        arguments: JSON.stringify({ title: '交付接口文档' })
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
        JSON.stringify({ choices: [{ message: { content: '已整理好操作计划，请确认执行。' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }

    const traces: string[] = []
    const res = await runAgentToolLoop({
      target: MOCK_TARGET,
      messages: [{ role: 'user', content: '给本周会议加标签并建提醒' }],
      workspace: adapter,
      fetchFn: mockFetch,
      onDelta: () => {},
      onToolTrace: (t) => traces.push(t.summary)
    })

    // Write tools MUST NOT mutate workspace before user confirmation
    expect(notes.get('n1')?.tags).toEqual(['会议'])
    expect(reminders.size).toBe(0)
    expect(res.plan?.status).toBe('pending')
    expect(res.plan?.items.length).toBe(2)
    expect(traces.some((s) => s.includes('跳过不可访问或已加锁笔记'))).toBe(true)

    // Execute confirmed plan
    const executed = executeAiActionPlan(res.plan!, adapter)
    expect(executed.status).toBe('executed')
    expect(notes.get('n1')?.tags).toEqual(['会议', '本周', '重要'])
    expect(reminders.size).toBe(1)

    // 1-click Undo reverts everything completely
    const undone = undoAiActionPlan(executed, adapter)
    expect(undone.status).toBe('undone')
    expect(notes.get('n1')?.tags).toEqual(['会议'])
    expect(reminders.size).toBe(0)
  })

  it('stops cleanly at the 8-tool-call safety cap', async () => {
    const { adapter } = createMockWorkspace()
    const mockFetch = async (): Promise<Response> =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: '',
                tool_calls: [
                  { id: `c_${Math.random()}`, type: 'function', function: { name: 'list_tags', arguments: '{}' } }
                ]
              }
            }
          ]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )

    const res = await runAgentToolLoop({
      target: MOCK_TARGET,
      messages: [{ role: 'user', content: 'loop forever' }],
      workspace: adapter,
      fetchFn: mockFetch,
      onDelta: () => {}
    })

    expect(res.fullText).toContain('8 次')
  })
})

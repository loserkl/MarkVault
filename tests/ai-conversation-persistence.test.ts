import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  closeAllAiHistoryDbs,
  getAiConversationDb,
  listAiConversationsDb,
  saveAiConversationDb
} from '../src/main/ai/aiHistoryDb'
import {
  BUILDER_THREADS_KEY,
  MAX_STORED_RAW_CONTENT_CHARS,
  compactBuilderThreadForStorage,
  loadBuilderThreads,
  readLastBuilderThreadId,
  saveBuilderThreads,
  writeLastBuilderThreadId,
  type BuilderThread
} from '../src/renderer/src/services/ai/aiBuilderThreads'
import type { AiGeneratedExtensionDraft } from '../src/shared/ai/aiPluginRuntime'
import type { AiConversationRecord } from '../src/shared/types'

const tempDirs: string[] = []
function makeTempDir(prefix = 'mv-ai-persist-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

class QuotaMockStorage {
  private map = new Map<string, string>()
  constructor(private readonly maxBytes: number) {}

  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    if (Buffer.byteLength(value, 'utf8') > this.maxBytes) {
      throw new Error('QuotaExceededError')
    }
    this.map.set(key, value)
  }

  removeItem(key: string): void {
    this.map.delete(key)
  }
}

function makeDraft(name: string, htmlSize = 200): AiGeneratedExtensionDraft {
  return {
    extensionKind: 'html-app',
    summary: `summary for ${name}`,
    htmlSource: `<!DOCTYPE html><html><body>${'x'.repeat(htmlSize)}</body></html>`,
    manifest: {
      id: `ext.${name}`,
      name,
      shortName: name.slice(0, 6),
      version: '1.0.0',
      author: 'test',
      description: 'test extension',
      icon: 'sparkles',
      category: 'developer',
      kind: 'web-tool',
      compatibility: 'web-app',
      aiAppGenerated: true
    }
  }
}

afterEach(() => {
  closeAllAiHistoryDbs()
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('AI conversation persistence across app restart and deep-links', () => {
  it('checkpoints SQLite WAL on close and retains all messages and thinkingMs across reopen', () => {
    const vaultDir = makeTempDir('mv-wal-vault-')
    const storeDir = path.join(vaultDir, '.local')
    const conv: AiConversationRecord = {
      id: 'conv-restart-1',
      title: '重启恢复测试对话',
      noteId: 'note-alpha',
      noteTitle: 'Alpha 笔记',
      pinned: true,
      model: 'gpt-5',
      profileId: 'prof-1',
      createdAt: 1700000000000,
      updatedAt: 1700000005000,
      messages: [
        {
          id: 'm1',
          role: 'user',
          content: '请帮我总结这篇笔记的重点',
          createdAt: 1700000001000
        },
        {
          id: 'm2',
          role: 'assistant',
          content: '这里是总结的核心内容：\n1. 本地优先\n2. 增量索引',
          reasoning: '先检索笔记段落并提炼要点',
          thinkingMs: 1420,
          elapsedMs: 2850,
          createdAt: 1700000002000
        },
        {
          id: 'm3',
          role: 'user',
          content: '继续展开第2点',
          createdAt: 1700000003000
        },
        {
          id: 'm4',
          role: 'assistant',
          content: '第2点细化说明已完成。',
          thinkingMs: 910,
          elapsedMs: 1800,
          createdAt: 1700000004000
        }
      ]
    }

    const summary = saveAiConversationDb(storeDir, conv)
    expect(summary.messageCount).toBe(4)

    closeAllAiHistoryDbs()

    const walPath = path.join(storeDir, 'ai.db-wal')
    if (fs.existsSync(walPath)) {
      expect(fs.statSync(walPath).size).toBe(0)
    }

    const list = listAiConversationsDb(storeDir)
    expect(list).toHaveLength(1)
    expect(list[0].id).toBe('conv-restart-1')
    expect(list[0].messageCount).toBe(4)

    const reopened = getAiConversationDb(storeDir, 'conv-restart-1')
    expect(reopened).not.toBeNull()
    expect(reopened!.messages).toHaveLength(4)
    expect(reopened!.messages.map((m) => m.content)).toEqual(conv.messages.map((m) => m.content))
    expect(reopened!.messages[1].thinkingMs).toBe(1420)
    expect(reopened!.messages[1].reasoning).toBe('先检索笔记段落并提炼要点')
    expect(reopened!.messages[3].thinkingMs).toBe(910)
  })

  it('compacts builder turn HTML payloads, trims older raw outputs, and drops oldest unpinned threads on quota pressure', () => {
    const oversized = 'A'.repeat(MAX_STORED_RAW_CONTENT_CHARS + 500)
    const recentRaw1 = 'R1'.repeat(5000)
    const recentRaw2 = 'R2'.repeat(5000)
    const thread: BuilderThread = {
      id: 'bt_compact_1',
      title: '扩展紧凑存储测试',
      mode: 'offline',
      updatedAt: 5000,
      draft: makeDraft('final-app', 300),
      turns: [
        { id: 'u1', role: 'user', text: '做个应用', rawContent: '做个应用' },
        {
          id: 'a1',
          role: 'assistant',
          text: 'v1',
          rawContent: oversized,
          parsedDraft: makeDraft('v1-app', 1500)
        },
        {
          id: 'a2',
          role: 'assistant',
          text: 'v2',
          rawContent: recentRaw1,
          parsedDraft: makeDraft('v2-app', 1500)
        },
        {
          id: 'a3',
          role: 'assistant',
          text: 'v3',
          rawContent: recentRaw2,
          parsedDraft: makeDraft('v3-app', 1500)
        }
      ]
    }

    const compacted = compactBuilderThreadForStorage(thread)
    // Full draft.htmlSource must remain intact for live preview after restore
    expect(compacted.draft?.htmlSource).toBe(thread.draft?.htmlSource)
    // Historical turn parsedDraft strips htmlSource while retaining manifest & extensionKind
    for (const turn of compacted.turns) {
      if (turn.parsedDraft) {
        expect(turn.parsedDraft.htmlSource).toBeUndefined()
        expect(turn.parsedDraft.extensionKind).toBe('html-app')
        expect(turn.parsedDraft.manifest.name).toBeTruthy()
      }
    }
    // Oldest assistant turn rawContent truncated; last 2 assistant turns kept full
    expect(compacted.turns[1].rawContent.length).toBeLessThan(oversized.length)
    expect(compacted.turns[1].rawContent).toContain('已压缩早期输出')
    expect(compacted.turns[2].rawContent).toBe(recentRaw1)
    expect(compacted.turns[3].rawContent).toBe(recentRaw2)

    // Verify quota fallback keeps pinned + newest thread while dropping oldest unpinned thread
    const pinnedOld: BuilderThread = {
      id: 'bt_pinned_old',
      title: '置顶旧会话',
      mode: 'ai',
      pinned: true,
      updatedAt: 100,
      draft: null,
      turns: [{ id: 'p1', role: 'user', text: 'pinned', rawContent: 'pinned' }]
    }
    const unpinnedOld: BuilderThread = {
      id: 'bt_unpinned_old',
      title: '可淘汰旧会话',
      mode: 'offline',
      updatedAt: 200,
      draft: null,
      turns: [{ id: 'o1', role: 'user', text: 'old', rawContent: 'old-' + 'Z'.repeat(1200) }]
    }
    const unpinnedNewest: BuilderThread = {
      id: 'bt_newest',
      title: '最新会话',
      mode: 'offline',
      updatedAt: 300,
      draft: null,
      turns: [{ id: 'n1', role: 'user', text: 'newest', rawContent: 'newest' }]
    }

    const twoThreadsSize = Buffer.byteLength(
      JSON.stringify([pinnedOld, unpinnedNewest]),
      'utf8'
    )
    const threeThreadsSize = Buffer.byteLength(
      JSON.stringify([pinnedOld, unpinnedNewest, unpinnedOld]),
      'utf8'
    )
    expect(twoThreadsSize).toBeLessThan(threeThreadsSize)

    const store = new QuotaMockStorage(twoThreadsSize + 10)
    saveBuilderThreads([unpinnedOld, pinnedOld, unpinnedNewest], store)
    const reloaded = loadBuilderThreads(store)
    expect(reloaded.map((t) => t.id)).toEqual(['bt_pinned_old', 'bt_newest'])
    expect(store.getItem(BUILDER_THREADS_KEY)).toBeTruthy()

    // Last active thread ID round-trip & clear
    writeLastBuilderThreadId('bt_newest', store)
    expect(readLastBuilderThreadId(store)).toBe('bt_newest')
    writeLastBuilderThreadId(null, store)
    expect(readLastBuilderThreadId(store)).toBeNull()
  })

  it('wires deep-links, auto-restore, and stop/error/unload flushes across AI entry points', () => {
    const readSrc = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')

    const assistantSrc = readSrc('src/renderer/src/components/AiAssistantPanel.tsx')
    expect(assistantSrc).toContain('LAST_ACTIVE_CONV_KEY')
    expect(assistantSrc).toContain('requestedConversation')
    expect(assistantSrc).toContain('hasAutoRestoredRef')
    expect(assistantSrc).toContain('hydrateConversationRecord')
    expect(assistantSrc).toContain('void persistRef.current(nextMessages)')
    expect(assistantSrc).toContain('beforeunload')
    expect(assistantSrc).toContain('onConsumeRequestedConversation')
    // Stop, error, and initialAssistantReply all flush/persist
    expect(assistantSrc).toMatch(/ev\.type === 'error'[\s\S]{0,1000}persistRef\.current/)
    expect(assistantSrc).toMatch(/handleStop[\s\S]{0,1000}persistRef\.current/)
    expect(assistantSrc).toMatch(/initialAssistantReply[\s\S]{0,1000}persistRef\.current/)

    const editorSrc = readSrc('src/renderer/src/components/MarkdownEditor.tsx')
    expect(editorSrc).toContain('requestedAiConversation')
    expect(editorSrc).toContain('onConsumeRequestedAiConversation')

    const appSrc = readSrc('src/renderer/src/App.tsx')
    expect(appSrc).toContain('requestedAiConversation')
    expect(appSrc).toContain('handleLaunchPluginFromHub')
    expect(appSrc).toContain('__ai_thread__:')
    expect(appSrc).toContain('__ai_builder_thread__:')

    const hubSrc = readSrc('src/renderer/src/components/ai/AiHubPage.tsx')
    expect(hubSrc).toContain('`__ai_thread__:${item.sourceId}`')
    expect(hubSrc).toContain('onOpenAiBuilder(item.sourceId)')
    expect(hubSrc).toContain('onOpenNoteWithAi(item.noteId, item.sourceId)')
    expect(hubSrc).toContain('onOpenAiSidebar(item.sourceId)')

    const centerSrc = readSrc('src/renderer/src/components/PluginCenterModal.tsx')
    expect(centerSrc).toContain("initialBuilderDirective.startsWith('__ai_builder_thread__:')")
    expect(centerSrc).toContain('initialThreadId={aiBuilderThreadId}')

    const builderSrc = readSrc('src/renderer/src/components/ai/AiPluginBuilderPanel.tsx')
    expect(builderSrc).toContain('readLastBuilderThreadId()')
    expect(builderSrc).toContain('if (!initialThreadId) return')
    expect(builderSrc).toContain('t.draft?.manifest.id === editingManifest.id && t.turns.length > 0')

    const runnerSrc = readSrc('src/renderer/src/components/AiToolPluginRunnerModal.tsx')
    expect(runnerSrc).toContain('LAST_PLUGIN_THREAD_PREFIX')
    expect(runnerSrc).toContain("initialText?.startsWith('__ai_thread__:')")
    expect(runnerSrc).toContain('readLastPluginThreadId(plugin.id)')
  })
})

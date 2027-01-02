import type { IpcMainInvokeEvent } from 'electron'
import type { MemoryChange } from '../../shared/ai/assistantTasks'
import type {
  AiActionPlan,
  AiChatMessage,
  AiCitationItem,
  AiConfig,
  AiConfigUpdate,
  AiConversationRecord,
  AiImageGenerationParams,
  AiImageGenerationResult,
  AiLocalizeImageResult,
  AiModelTier,
  AiProfileInput,
  AiProviderPreset,
  AiReasoningEffort,
  AiRetrieveResult,
  AiStreamEvent,
  AiTokenUsage
} from '../../shared/types'
import { mergeConfiguredSystemPrompt } from '../../shared/aiPromptAssembly'
import { extractVaultRagKeywords } from '../../shared/aiOutputActions'
import { getAiCapability } from '../../shared/ai/capabilities'
import { computeMaterialCharBudget } from '../../shared/ai/tokens'
import { resolveAiRoute } from '../../shared/ai/routing'
import { getAiContentText, redactForcedSecrets, redactSensitiveForAi } from '../../shared/ai/hosts'
import { isDedicatedImageGenModel } from '../../shared/aiPresets'
import { RESEARCH_SNIPPET_LIMIT } from '../../shared/ai/research'
import type { ConfigStore } from '../core/configStore'
import type { NetworkGuard } from '../core/networkGuard'
import {
  embedAiTexts,
  fetchAiModels,
  resolveAiTarget,
  runGatewayImageGeneration,
  runGatewayStream,
  testAiConnection
} from './aiGateway'
import { runStructuredAiJob } from './aiJobs'
import { detectLocalOllama } from './providers/ollama'
import {
  localizeInlineDataImagesInMarkdown,
  localizeRemoteImageToVault,
  materializeExtractedImage,
  sanitizeImageAlt,
  type SaveVaultAttachmentFn
} from './providers/openaiImages'
import type { AiExtractedImage, AiFetchFn } from './providers/types'
import { clearAiUsageLedger, summarizeAiUsage } from './usageLedger'
import {
  clearAiConversationsDb,
  changeAiMemory,
  listAiMemories,
  memoryContext,
  deleteAiConversationDb,
  getAiConversationDb,
  listAiConversationsDb,
  saveAiConversationDb,
  updateAiConversationMetaDb
} from './aiHistoryDb'
import { chunkMarkdownNote } from './aiIndex/chunker'
import { AiIndexManager, type IndexableNote } from './aiIndex/indexManager'
import {
  executeAiActionPlan,
  runAgentToolLoop,
  undoAiActionPlan,
  type AgentWorkspaceAdapter
} from './aiTools'

export interface AiIpcVaultBridge {
  getLocalDir: () => string
  isNoteLocked: (noteId: string) => boolean
  searchNotesFts: (query: string, limit?: number) => Array<{ id: string; title: string; isLocked?: boolean; noteKind?: 'standard' | 'secret' }>
  getNote: (noteId: string) => IndexableNote | null
  listUnlockedNoteIds: () => string[]
  countUnlockedNotes: () => number
  saveAttachment?: SaveVaultAttachmentFn
  workspaceAdapter: AgentWorkspaceAdapter
}

export interface RegisterAiIpcDeps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handle: (channel: string, listener: (event: IpcMainInvokeEvent, ...args: any[]) => any) => void
  configStore: ConfigStore
  networkGuard: NetworkGuard
  aiNetFetch: AiFetchFn
  activeAiStreams: Map<string, AbortController>
  vault: AiIpcVaultBridge
  sendToAllWindows: (channel: string, ...args: unknown[]) => void
}

export interface AiRuntimeController {
  indexManager: AiIndexManager
  abortAllStreamsForNoteLock: () => void
  onMemoryTrim: () => void
  onVaultChanged: () => void
}

export function registerAiIpcHandlers(deps: RegisterAiIpcDeps): AiRuntimeController {
  const { handle, configStore, networkGuard, aiNetFetch, activeAiStreams, vault, sendToAllWindows } = deps

  let currentConfig = configStore.getAiConfig()
  networkGuard.setAllowLocalAiOffline(Boolean(currentConfig.features?.allowLocalOffline))

  const indexManager = new AiIndexManager({
    getLocalDir: () => vault.getLocalDir(),
    getAiConfig: () => configStore.getAiConfig(),
    getDecryptedKey: (pid) => configStore.getDecryptedAiApiKey(pid),
    listUnlockedNoteIds: () => vault.listUnlockedNoteIds(),
    countUnlockedNotes: () => vault.countUnlockedNotes(),
    getNoteById: (id) => vault.getNote(id),
    fetchFn: aiNetFetch,
    onStatusChanged: (status) => {
      sendToAllWindows('ai:index-status-changed', status)
    }
  })

  const containsLockedNoteRef = (conv: AiConversationRecord): boolean => {
    const candidateIds = new Set<string>()
    if (conv.noteId) candidateIds.add(conv.noteId)
    for (const m of conv.messages) {
      if (m.sourceNoteId) candidateIds.add(m.sourceNoteId)
    }
    for (const noteId of candidateIds) {
      if (vault.isNoteLocked(noteId)) return true
    }
    return false
  }

  const resolveKeyForEndpoint = (params?: {
    baseUrl?: string
    apiKey?: string
    clearApiKey?: boolean
    profileId?: string
  }): { baseUrl: string; provider: AiProviderPreset; model: string; apiKey: string } => {
    const cfg = configStore.getAiConfig()
    const targetProfile =
      (params?.profileId ? cfg.profiles?.find((p) => p.id === params.profileId) : undefined) ??
      cfg.profiles?.find((p) => p.id === cfg.activeProfileId)
    const baseUrl = params?.baseUrl?.trim() || targetProfile?.baseUrl || cfg.baseUrl
    const provider = targetProfile?.provider ?? cfg.provider
    const model = targetProfile?.model || cfg.model
    let apiKey = ''
    if (params?.apiKey !== undefined) {
      apiKey = params.apiKey.trim()
    } else if (!params?.clearApiKey) {
      const targetOrigin = URL.parse(baseUrl)?.origin
      const savedOrigin = URL.parse(targetProfile?.baseUrl || cfg.baseUrl)?.origin
      if (targetOrigin && savedOrigin && targetOrigin === savedOrigin) {
        apiKey = configStore.getDecryptedAiApiKey(targetProfile?.id)
      }
    }
    return { baseUrl, provider, model, apiKey }
  }

  // ==================== Config & Discovery ====================
  const publishConfig = (updated: AiConfig) => {
    const before = resolveAiRoute(currentConfig, { tier: 'embedding' })
    const after = resolveAiRoute(updated, { tier: 'embedding' })
    // A running build captured the old endpoint and privacy settings. Stop it before the next batch.
    if (
      !updated.features?.semanticIndex ||
      updated.features.localOnly !== currentConfig.features?.localOnly ||
      updated.features.redactSensitive !== currentConfig.features?.redactSensitive ||
      before.profile?.id !== after.profile?.id ||
      before.baseUrl !== after.baseUrl ||
      before.provider !== after.provider ||
      before.model !== after.model
    ) {
      indexManager.pause()
    }
    currentConfig = updated
    networkGuard.setAllowLocalAiOffline(Boolean(updated.features?.allowLocalOffline))
    sendToAllWindows('ai:config-changed', updated)
    return updated
  }
  handle('ai:get-config', () => configStore.getAiConfig())
  handle('ai:update-config', (_e, patch: AiConfigUpdate) => publishConfig(configStore.updateAiConfig(patch)))
  handle('ai:upsert-profile', (_e, input: AiProfileInput) => publishConfig(configStore.upsertAiProfile(input)))
  handle('ai:delete-profile', (_e, profileId: string) => publishConfig(configStore.deleteAiProfile(profileId)))
  handle('ai:set-active-profile', (_e, params: { profileId: string; model?: string }) =>
    publishConfig(configStore.setActiveAiProfile(params.profileId, params.model))
  )

  handle(
    'ai:fetch-models',
    async (
      _e,
      params?: {
        baseUrl?: string
        apiKey?: string
        clearApiKey?: boolean
        profileId?: string
        provider?: AiProviderPreset
      }
    ) => {
      const resolved = resolveKeyForEndpoint(params)
      return fetchAiModels({
        baseUrl: resolved.baseUrl,
        apiKey: resolved.apiKey,
        provider: params?.provider ?? resolved.provider,
        fetchFn: aiNetFetch
      })
    }
  )

  handle(
    'ai:test-connection',
    async (
      _e,
      params?: {
        baseUrl?: string
        apiKey?: string
        model?: string
        clearApiKey?: boolean
        profileId?: string
        provider?: AiProviderPreset
      }
    ) => {
      const resolved = resolveKeyForEndpoint(params)
      return testAiConnection({
        baseUrl: resolved.baseUrl,
        apiKey: resolved.apiKey,
        model: params?.model?.trim() || resolved.model,
        provider: params?.provider ?? resolved.provider,
        fetchFn: aiNetFetch
      })
    }
  )

  handle('ai:detect-local', async () => detectLocalOllama(aiNetFetch))
  handle('ai:memories', () => listAiMemories(vault.getLocalDir()))
  handle('ai:memory-change', (_e, change: MemoryChange) => changeAiMemory(vault.getLocalDir(), change))

  // Rebuild passages from the current vault, masking complete secrets before chunking or truncation.
  // Cache per operation only. A lock, edit or deletion between preview and generation must take effect.
  function citationReader(cfg: AiConfig) {
    const mask = (text: string) =>
      cfg.features?.redactSensitive === false
        ? redactForcedSecrets(text).text
        : redactSensitiveForAi(text).text
    const cache = new Map<string, { title: string; chunks: ReturnType<typeof chunkMarkdownNote> } | null>()
    return (id: string) => {
      if (!cache.has(id)) {
        const note = vault.getNote(id)
        if (!note || note.isLocked || note.noteKind === 'secret' || note.isDeleted) cache.set(id, null)
        else {
          const title = mask(note.title)
          cache.set(id, {
            title: title.trim() || '无标题笔记',
            chunks: chunkMarkdownNote(id, title, mask(note.contentMd))
          })
        }
      }
      return cache.get(id)
    }
  }

  // ==================== Unified Streaming (`ai:stream-chat` + `ai:run`) ====================
  const startStreamRequest = (
    event: IpcMainInvokeEvent,
    params: {
      requestId: string
      messages: AiChatMessage[]
      temperature?: number
      profileId?: string
      model?: string
      tier?: AiModelTier
      capability?: string
      surface?: string
      maxOutputTokens?: number
      reasoningEffort?: AiReasoningEffort
      enableTools?: boolean
      enablePluginTools?: boolean
      useMemory?: boolean
      expectedBaseUrl?: string
      sources?: AiCitationItem[]
    }
  ) => {
    const cfg = configStore.getAiConfig()
    const cap = params.capability ? getAiCapability(params.capability) : undefined
    const effectiveTier: AiModelTier | undefined = params.tier ?? cap?.tier
    let target
    let messages: AiChatMessage[]
    try {
      target = resolveAiTarget({
        config: cfg,
        getDecryptedKey: (pid) => configStore.getDecryptedAiApiKey(pid),
        tier: effectiveTier,
        profileId: params.profileId,
        model: params.model,
        temperature: params.temperature
      })
      if (params.surface === 'assistant-task') {
        if (params.expectedBaseUrl !== target.baseUrl || (params.profileId ?? 'default') !== target.profileId) {
          throw new Error('模型配置已变更，请重新选择模型')
        }
        if (params.capability === 'kb.research') {
          const sources = params.sources
          const read = citationReader(cfg)
          if (!Array.isArray(sources) || !sources.length || sources.length > 12 || !sources.every((item) => {
            const note = read(item.noteId)
            return note && note.title === item.noteTitle && note.chunks.some((chunk) =>
              chunk.headingPath === item.headingPath && chunk.text.slice(0, RESEARCH_SNIPPET_LIMIT) === item.snippet)
          })) throw new Error('来源已修改、锁定或删除，请重新检索')
        }
      }
      const preferences = params.surface === 'panel' && params.capability === 'write.chat' &&
        params.useMemory === true && !params.enableTools
        ? memoryContext(vault.getLocalDir(), target.baseUrl)
        : ''
      messages = mergeConfiguredSystemPrompt(params.messages, [target.systemPrompt, preferences].filter(Boolean).join('\n\n'))
    } catch (err) {
      const errEvt: AiStreamEvent = {
        requestId: params.requestId,
        type: 'error',
        error: err instanceof Error ? err.message : String(err)
      }
      event.sender.send('ai:stream-event', errEvt)
      return { started: false }
    }

    const prev = activeAiStreams.get(params.requestId)
    if (prev) prev.abort()

    const controller = new AbortController()
    activeAiStreams.set(params.requestId, controller)

    const sender = event.sender
    const abortOnSenderGone = () => {
      try {
        controller.abort()
      } catch {
        // ignore
      }
    }
    sender.once('destroyed', abortOnSenderGone)
    sender.once('did-start-navigation', abortOnSenderGone)

    const startedAt = Date.now()
    let fullReasoning = ''
    let latestUsage: AiTokenUsage | undefined

    let pendingDelta = ''
    let pendingReasoning = ''
    let deltaFlushTimer: ReturnType<typeof setTimeout> | null = null
    const flushPendingDelta = () => {
      if (deltaFlushTimer) {
        clearTimeout(deltaFlushTimer)
        deltaFlushTimer = null
      }
      if (pendingReasoning) {
        const rChunk = pendingReasoning
        pendingReasoning = ''
        if (!sender.isDestroyed()) {
          sender.send('ai:stream-event', {
            requestId: params.requestId,
            type: 'reasoning',
            reasoningDelta: rChunk
          } satisfies AiStreamEvent)
        }
      }
      if (pendingDelta) {
        const chunk = pendingDelta
        pendingDelta = ''
        if (!sender.isDestroyed()) {
          sender.send('ai:stream-event', {
            requestId: params.requestId,
            type: 'delta',
            delta: chunk
          } satisfies AiStreamEvent)
        }
      }
    }

    const lastUserPrompt = (() => {
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].role === 'user') {
          return getAiContentText(messages[i].content).trim()
        }
      }
      return ''
    })()

    const isDirectImageRequest =
      isDedicatedImageGenModel(target.model) || params.capability === 'media.generate-image'

    const useFullAgentTools = Boolean(!isDirectImageRequest && params.enableTools && cfg.features?.agentTools)
    const usePluginOnlyTools = Boolean(
      !isDirectImageRequest &&
        !useFullAgentTools &&
        params.enablePluginTools &&
        vault.workspaceAdapter.installHtmlPlugin
    )
    const useAgentTools = useFullAgentTools || usePluginOnlyTools
    const runPromise: Promise<string> = isDirectImageRequest
      ? runGatewayImageGeneration({
          target,
          prompt: lastUserPrompt || '生成一张主题插画',
          surface: params.surface || 'panel',
          redactSensitive: Boolean(cfg.features?.redactSensitive),
          saveAttachment: vault.saveAttachment,
          signal: controller.signal,
          fetchFn: aiNetFetch,
          usageDir: vault.getLocalDir()
        }).then((imgRes) => {
          if (!imgRes.ok) {
            throw new Error(imgRes.error || '图片生成失败')
          }
          if (imgRes.markdown) {
            pendingDelta += imgRes.markdown
            flushPendingDelta()
          }
          return imgRes.markdown
        })
      : useAgentTools
        ? runAgentToolLoop({
            target,
            messages,
            workspace: vault.workspaceAdapter,
            toolScope: useFullAgentTools ? 'all' : 'plugins-only',
            redactSensitive: Boolean(cfg.features?.redactSensitive),
            reasoningEffort: params.reasoningEffort,
            signal: controller.signal,
            fetchFn: aiNetFetch,
            usageDir: vault.getLocalDir(),
            generateImage: async (imgArgs) => {
              const latestCfg = configStore.getAiConfig()
              const imgTarget = resolveAiTarget({
                config: latestCfg,
                getDecryptedKey: (pid) => configStore.getDecryptedAiApiKey(pid),
                tier: 'image'
              })
              return runGatewayImageGeneration({
                target: imgTarget,
                prompt: imgArgs.prompt,
                aspectRatio: imgArgs.aspectRatio,
                style: imgArgs.style,
                surface: 'agent',
                redactSensitive: Boolean(latestCfg.features?.redactSensitive),
                saveAttachment: vault.saveAttachment,
                signal: controller.signal,
                fetchFn: aiNetFetch,
                usageDir: vault.getLocalDir()
              })
            },
            onReasoningDelta: (rDelta) => {
              fullReasoning += rDelta
              pendingReasoning += rDelta
              if (!deltaFlushTimer) deltaFlushTimer = setTimeout(flushPendingDelta, 32)
            },
            onDelta: (delta) => {
              pendingDelta += delta
              if (!deltaFlushTimer) deltaFlushTimer = setTimeout(flushPendingDelta, 32)
            },
            onUsage: (u) => {
              latestUsage = u
            },
            onToolTrace: (toolTrace) => {
              flushPendingDelta()
              if (!sender.isDestroyed()) {
                sender.send('ai:stream-event', {
                  requestId: params.requestId,
                  type: 'tool-trace',
                  toolTrace
                } satisfies AiStreamEvent)
              }
            },
            onActionPlan: (actionPlan) => {
              flushPendingDelta()
              if (!sender.isDestroyed()) {
                sender.send('ai:stream-event', {
                  requestId: params.requestId,
                  type: 'action-plan',
                  actionPlan
                } satisfies AiStreamEvent)
              }
            }
          }).then(async (r) => localizeInlineDataImagesInMarkdown(r.fullText, vault.saveAttachment))
        : (() => {
            const streamedImages: AiExtractedImage[] = []
            return runGatewayStream({
              target,
              messages,
              capability: params.capability || 'chat',
              surface: params.surface || 'panel',
              redactSensitive: Boolean(cfg.features?.redactSensitive),
              maxOutputTokens: params.maxOutputTokens,
              reasoningEffort: params.reasoningEffort,
              signal: controller.signal,
              fetchFn: aiNetFetch,
              usageDir: vault.getLocalDir(),
              onReasoningDelta: (rDelta) => {
                fullReasoning += rDelta
                pendingReasoning += rDelta
                if (!deltaFlushTimer) deltaFlushTimer = setTimeout(flushPendingDelta, 32)
              },
              onDelta: (delta) => {
                pendingDelta += delta
                if (!deltaFlushTimer) deltaFlushTimer = setTimeout(flushPendingDelta, 32)
              },
              onImages: (imgs) => {
                streamedImages.push(...imgs)
              },
              onUsage: (u) => {
                latestUsage = u
              }
            }).then(async (r) => {
              let combined = await localizeInlineDataImagesInMarkdown(r.text, vault.saveAttachment)
              if (streamedImages.length > 0) {
                const imgMdParts: string[] = []
                const altBase = sanitizeImageAlt(lastUserPrompt)
                for (const rawImg of streamedImages) {
                  const item = await materializeExtractedImage({
                    image: rawImg,
                    alt: altBase,
                    saveAttachment: vault.saveAttachment,
                    fetchFn: aiNetFetch,
                    signal: controller.signal
                  })
                  if (item) {
                    const targetRef = item.relPath || item.url
                    if (!combined.includes(targetRef)) {
                      imgMdParts.push(`![${item.alt}](${targetRef})`)
                    }
                  }
                }
                if (imgMdParts.length > 0) {
                  const suffix = `${combined.trim() ? '\n\n' : ''}${imgMdParts.join('\n\n')}`
                  combined += suffix
                  pendingDelta += suffix
                  flushPendingDelta()
                }
              }
              return combined
            })
          })()

    void runPromise
      .then((fullText) => {
        flushPendingDelta()
        if (!sender.isDestroyed()) {
          sender.send('ai:stream-event', {
            requestId: params.requestId,
            type: 'done',
            fullText,
            fullReasoning: fullReasoning || undefined,
            usage: latestUsage,
            elapsedMs: Date.now() - startedAt
          } satisfies AiStreamEvent)
        }
      })
      .catch((err) => {
        flushPendingDelta()
        if (!sender.isDestroyed()) {
          sender.send('ai:stream-event', {
            requestId: params.requestId,
            type: 'error',
            error: err instanceof Error ? err.message : String(err),
            elapsedMs: Date.now() - startedAt
          } satisfies AiStreamEvent)
        }
      })
      .finally(() => {
        if (!sender.isDestroyed()) {
          sender.removeListener('destroyed', abortOnSenderGone)
          sender.removeListener('did-start-navigation', abortOnSenderGone)
        }
        if (deltaFlushTimer) {
          clearTimeout(deltaFlushTimer)
          deltaFlushTimer = null
        }
        pendingDelta = ''
        pendingReasoning = ''
        if (activeAiStreams.get(params.requestId) === controller) {
          activeAiStreams.delete(params.requestId)
        }
      })

    return { started: true, model: target.model, profileId: target.profileId }
  }

  handle('ai:stream-chat', (event, params) => startStreamRequest(event, params))
  handle('ai:run', (event, params) => startStreamRequest(event, params))

  handle('ai:abort', (_e, requestId: string) => {
    const controller = activeAiStreams.get(requestId)
    if (controller) {
      controller.abort()
      activeAiStreams.delete(requestId)
    }
    return true
  })

  // ==================== Image Generation & Localization ====================
  handle(
    'ai:generate-image',
    async (_e, params: AiImageGenerationParams): Promise<AiImageGenerationResult> => {
      const cfg = configStore.getAiConfig()
      try {
        const target = resolveAiTarget({
          config: cfg,
          getDecryptedKey: (pid) => configStore.getDecryptedAiApiKey(pid),
          tier: 'image',
          profileId: params?.profileId,
          model: params?.model
        })
        return await runGatewayImageGeneration({
          target,
          prompt: String(params?.prompt || ''),
          aspectRatio: params?.aspectRatio,
          style: params?.style,
          quality: params?.quality,
          count: params?.count,
          surface: params?.surface || 'panel',
          redactSensitive: Boolean(cfg.features?.redactSensitive),
          saveAttachment: vault.saveAttachment,
          fetchFn: aiNetFetch,
          usageDir: vault.getLocalDir()
        })
      } catch (err) {
        return {
          ok: false,
          images: [],
          markdown: '',
          elapsedMs: 0,
          error: err instanceof Error ? err.message : String(err)
        }
      }
    }
  )

  handle(
    'ai:localize-image',
    async (_e, rawUrl: string): Promise<AiLocalizeImageResult> => {
      return localizeRemoteImageToVault({
        url: typeof rawUrl === 'string' ? rawUrl : '',
        saveAttachment: vault.saveAttachment,
        fetchFn: aiNetFetch
      })
    }
  )

  // ==================== Structured JSON Jobs (`ai:job`) ====================
  handle(
    'ai:job',
    async (
      _e,
      params: {
        capability: string
        surface?: string
        userPrompt: string
        systemPrompt?: string
        tier?: AiModelTier
        profileId?: string
        model?: string
        maxOutputTokens?: number
      }
    ) => {
      const cfg = configStore.getAiConfig()
      const cap = getAiCapability(params.capability)
      try {
        const target = resolveAiTarget({
          config: cfg,
          getDecryptedKey: (pid) => configStore.getDecryptedAiApiKey(pid),
          tier: params.tier ?? cap?.tier ?? 'fast',
          profileId: params.profileId,
          model: params.model,
          temperature: 0.2
        })
        return await runStructuredAiJob({
          target,
          systemPrompt: params.systemPrompt,
          userPrompt: params.userPrompt,
          schema: cap?.schema,
          capability: params.capability,
          surface: params.surface || 'job',
          redactSensitive: Boolean(cfg.features?.redactSensitive),
          maxOutputTokens: params.maxOutputTokens,
          fetchFn: aiNetFetch,
          usageDir: vault.getLocalDir()
        })
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          raw: '',
          elapsedMs: 0
        }
      }
    }
  )

  // ==================== Single-IPC Hybrid Knowledge Retrieval (`ai:retrieve`) ====================
  handle(
    'ai:retrieve',
    async (
      _e,
      params: {
        query: string
        embeddingBaseUrl?: string
        excludeNoteIds?: string[]
        maxChars?: number
        topK?: number
      }
    ): Promise<AiRetrieveResult> => {
      const query = (params.query || '').trim()
      const excluded = new Set<string>(params.excludeNoteIds ?? [])
      const topK = Math.max(1, Math.min(12, params.topK ?? 8))
      const cfg = configStore.getAiConfig()
      const budget =
        params.maxChars ??
        computeMaterialCharBudget({ model: cfg.model, contextWindow: cfg.profiles?.find((p) => p.id === cfg.activeProfileId)?.contextWindow })

      if (!query) {
        return { query: '', mode: 'fts', items: [], materialText: '' }
      }

      const keywords = extractVaultRagKeywords(query)
      const ftsHits = vault
        .searchNotesFts(keywords || query, 30)
        .filter((h) => !h.isLocked && h.noteKind !== 'secret' && !excluded.has(h.id))

      const readStore = cfg.features?.semanticIndex ? indexManager.getReadStore() : null
      const read = citationReader(cfg)
      const vaultDir = vault.getLocalDir()
      let items: AiCitationItem[] = []
      let mode: 'hybrid' | 'fts' = 'fts'

      if (readStore) {
        let queryVector: number[] | undefined
        let embModel: string | undefined
        try {
          const embTarget = resolveAiTarget({
            config: cfg,
            getDecryptedKey: (pid) => configStore.getDecryptedAiApiKey(pid),
            tier: 'embedding'
          })
          embModel = embTarget.model
          if (params.embeddingBaseUrl !== undefined && params.embeddingBaseUrl !== embTarget.baseUrl) {
            throw new Error('检索模型已变更，改用本地全文检索')
          }
          const vecs = await embedAiTexts({
            target: embTarget,
            texts: [query],
            redactSensitive: cfg.features?.redactSensitive ?? true,
            fetchFn: aiNetFetch,
            usageDir: vault.getLocalDir(),
            surface: 'retrieve'
          })
          if (vecs[0]?.length) {
            queryVector = vecs[0]
            mode = 'hybrid'
          }
        } catch {
          // Graceful fallback to FTS-only chunks
        }

        if (vault.getLocalDir() !== vaultDir) throw new Error('笔记库已切换，请重新检索')
        const hybridHits = readStore.searchHybrid({
          queryVector,
          model: embModel,
          ftsNoteIds: ftsHits.map((h) => h.id),
          excludedNoteIds: excluded,
          topK
        })

        // Index entries can outlive a lock, deletion or sync. Validate before returning any text.
        for (const hit of hybridHits) {
          const id = hit.chunk.note_id
          const note = read(id)
          const chunk = note?.chunks.find((ch) => ch.contentHash === hit.chunk.content_hash)
          if (!note || !chunk) continue
          items.push({
            index: items.length + 1,
            noteId: id,
            noteTitle: note.title,
            headingPath: chunk.headingPath,
            snippet: chunk.text,
            score: hit.score,
            source: hit.source
          })
        }
      }

      // Fallback when semantic index is off or empty: heading-aware chunking over top FTS5 notes
      if (items.length === 0 && ftsHits.length > 0) {
        const kwTokens = (keywords || query)
          .toLowerCase()
          .split(/\s+/)
          .filter((t) => t.length >= 1)
        for (const hit of ftsHits.slice(0, 5)) {
          const note = read(hit.id)
          if (!note) continue
          const scored = note.chunks
            .map((ch) => {
              const lower = `${ch.headingPath}\n${ch.text}`.toLowerCase()
              let score = 0
              for (const tok of kwTokens) {
                if (lower.includes(tok)) score += 1
              }
              return { ch, score }
            })
            .sort((a, b) => b.score - a.score)
          for (const best of scored.slice(0, 2)) {
            items.push({
              index: items.length + 1,
              noteId: hit.id,
              noteTitle: note.title,
              headingPath: best.ch.headingPath,
              snippet: best.ch.text,
              score: best.score,
              source: 'fts'
            })
            if (items.length >= topK) break
          }
          if (items.length >= topK) break
        }
      }

      if (items.length === 0) {
        return { query, mode, items: [], materialText: '' }
      }

      const perChunkBudget = Math.max(450, Math.floor(budget / items.length))
      const parts: string[] = []
      let truncatedCount = 0
      for (const item of items) {
        const text =
          item.snippet.length > perChunkBudget
            ? (truncatedCount++, `${item.snippet.slice(0, perChunkBudget)}…`)
            : item.snippet
        parts.push(`[${item.index}] 《${item.noteTitle}》 › ${item.headingPath}\n${text}`)
      }

      return {
        query,
        mode,
        items,
        materialText: parts.join('\n\n---\n\n'),
        truncatedNote: truncatedCount > 0 ? `${truncatedCount} 段引用按上下文预算截断` : undefined
      }
    }
  )

  handle('ai:related-notes', (_e, noteId: string, limit = 5) => {
    const cfg = configStore.getAiConfig()
    if (!cfg.features?.semanticIndex) return []
    const store = indexManager.getReadStore()
    if (!store) return []
    const lockedIds = new Set<string>()
    const raw = store.findRelatedNotes(noteId, lockedIds, Math.max(1, Math.min(8, limit)))
    const out: Array<{ noteId: string; title: string; score: number }> = []
    for (const r of raw) {
      const note = vault.getNote(r.noteId)
      if (!note || note.isLocked || note.noteKind === 'secret' || note.isDeleted) continue
      out.push({ noteId: note.id, title: note.title || '无标题笔记', score: r.score })
    }
    return out
  })

  // ==================== Semantic Index Controls ====================
  handle('ai:index-status', () => indexManager.getStatus())
  handle('ai:index-estimate', () => indexManager.estimateIndexCost())
  handle('ai:index-start', async (_e, params?: { rebuild?: boolean }) =>
    indexManager.rebuildOrResume(Boolean(params?.rebuild))
  )
  handle('ai:index-pause', () => {
    indexManager.pause()
    return indexManager.getStatus()
  })
  handle('ai:index-clear', () => indexManager.clear())

  // ==================== Usage Ledger ====================
  handle('ai:usage-summary', (_e, days = 30) => {
    const cfg = configStore.getAiConfig()
    return summarizeAiUsage(vault.getLocalDir(), days, cfg.features?.modelPricing)
  })
  handle('ai:usage-clear', () => clearAiUsageLedger(vault.getLocalDir()))

  // ==================== Agent Action Plan Execute / Undo ====================
  handle('ai:tool-execute', (_e, plan: AiActionPlan) =>
    executeAiActionPlan(plan, vault.workspaceAdapter)
  )
  handle('ai:tool-undo', (_e, plan: AiActionPlan) =>
    undoAiActionPlan(plan, vault.workspaceAdapter)
  )

  // ==================== Conversation History (SQLite FTS5 + legacy JSON auto-migration) ====================
  handle('ai:list-conversations', (_e, options?: { noteId?: string | null; query?: string }) =>
    listAiConversationsDb(vault.getLocalDir(), options)
  )
  handle('ai:get-conversation', (_e, id: string) => getAiConversationDb(vault.getLocalDir(), id))
  handle('ai:save-conversation', (_e, conv: AiConversationRecord) => {
    if (!conv || containsLockedNoteRef(conv)) return null
    return saveAiConversationDb(vault.getLocalDir(), conv)
  })
  handle(
    'ai:update-conversation-meta',
    (_e, params: { id: string; title?: string; pinned?: boolean }) =>
      updateAiConversationMetaDb(vault.getLocalDir(), params.id, {
        title: params.title,
        pinned: params.pinned
      })
  )
  handle('ai:delete-conversation', (_e, id: string) => deleteAiConversationDb(vault.getLocalDir(), id))
  handle('ai:clear-conversations', (_e, noteId?: string | null) =>
    clearAiConversationsDb(vault.getLocalDir(), noteId)
  )

  function invalidateContext() {
    for (const ctrl of activeAiStreams.values()) ctrl.abort()
    activeAiStreams.clear()
    sendToAllWindows('ai:context-invalidated', undefined)
  }

  return {
    indexManager,
    abortAllStreamsForNoteLock: invalidateContext,
    onMemoryTrim: () => {
      indexManager.releaseIdleResources()
    },
    onVaultChanged: () => {
      invalidateContext()
      indexManager.resetForVaultChange()
    }
  }
}

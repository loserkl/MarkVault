import React from 'react'
import { BookOpen, Bot, FileText, Lock, Plus, Quote, X } from 'lucide-react'
import type { Note } from '@shared/types'
import { MAX_NOTE_CONTEXT_CHARS } from '../../utils/aiContext'
import { Button } from '../../ui'

interface AiContextTrayProps {
  isWide: boolean
  note: Note | null
  isNoteLocked: boolean
  includeNoteContext: boolean
  noteScope: 'full' | 'section'
  noteBodyLength: number
  isContextTruncated: boolean
  activeSelection: { text: string } | null
  referencedNotes: ReadonlyArray<{ id: string; title: string }>
  pendingImage: { dataUrl: string; name: string } | null
  vaultRagEnabled: boolean
  agentModeEnabled: boolean
  preSendPreview: string
  onClearSelection?: () => void
  onToggleNoteScope: () => void
  onToggleIncludeNote: (next: boolean) => void
  onSelectNote?: (noteId: string) => void
  onRemoveReferencedNote: (noteId: string) => void
  onRemoveImage: () => void
  onDisableVaultRag: () => void
  onDisableAgentMode: () => void
}

export const AiContextTray: React.FC<AiContextTrayProps> = React.memo(
  ({
    isWide,
    note,
    isNoteLocked,
    includeNoteContext,
    noteScope,
    noteBodyLength,
    isContextTruncated,
    activeSelection,
    referencedNotes,
    pendingImage,
    vaultRagEnabled,
    agentModeEnabled,
    preSendPreview,
    onClearSelection,
    onToggleNoteScope,
    onToggleIncludeNote,
    onSelectNote,
    onRemoveReferencedNote,
    onRemoveImage,
    onDisableVaultRag,
    onDisableAgentMode
  }) => {
    const hasAnyContext = Boolean(
      isNoteLocked ||
        activeSelection ||
        note ||
        referencedNotes.length > 0 ||
        pendingImage ||
        vaultRagEnabled ||
        agentModeEnabled
    )

    if (!hasAnyContext) {
      return (
        <div
          data-testid={isWide ? undefined : 'ai-presend-disclosure'}
          title={preSendPreview}
          className="sr-only"
        >
          {preSendPreview}
        </div>
      )
    }

    return (
      <div
        data-testid={isWide ? undefined : 'ai-presend-disclosure'}
        title={preSendPreview}
        className="flex items-center flex-wrap gap-1.5 pb-0.5"
      >
        {isNoteLocked && (
          <span className="mv-ai-context-pill text-warning border-warning/25 bg-warning-soft/50">
            <Lock className="w-3 h-3 shrink-0" strokeWidth={2} />
            <span>笔记已加锁</span>
          </span>
        )}

        {!isNoteLocked && activeSelection && (
          <span
            className="mv-ai-context-pill mv-ai-context-pill-accent max-w-[260px]"
            title={activeSelection.text.slice(0, 200)}
          >
            <Quote className="w-3 h-3 text-accent shrink-0" strokeWidth={2} />
            <span className="font-medium shrink-0">选中 {activeSelection.text.length} 字</span>
            <span className="truncate text-secondary">
              · {activeSelection.text.replace(/\s+/g, ' ').slice(0, 20)}
            </span>
            {onClearSelection && (
              <button
                type="button"
                aria-label="取消选中范围"
                onClick={onClearSelection}
                className="text-tertiary hover:text-primary shrink-0 ml-0.5"
              >
                <X className="w-3 h-3" strokeWidth={2} />
              </button>
            )}
          </span>
        )}

        {!isNoteLocked && !activeSelection && note && (
          includeNoteContext ? (
            <span
              className="mv-ai-context-pill max-w-[240px]"
              title={
                isContextTruncated
                  ? `全文共 ${noteBodyLength.toLocaleString()} 字（超过单次 ${MAX_NOTE_CONTEXT_CHARS.toLocaleString()} 字，发送前可选择分段或点击切为「当前节」）`
                  : preSendPreview || `${note.title || '当前笔记'} · ${noteBodyLength.toLocaleString()} 字`
              }
            >
              <FileText className="w-3 h-3 text-accent shrink-0" strokeWidth={1.75} />
              <span className="truncate font-medium">{note.title || '当前笔记'}</span>
              <button
                type="button"
                onClick={onToggleNoteScope}
                className="inline-flex items-center gap-1 text-tertiary hover:text-accent shrink-0 transition-colors"
                title="点击切换「全文 / 当前节」"
              >
                <span>· {noteScope === 'full' ? '全文' : '当前节'}</span>
                {isContextTruncated && (
                  <span
                    aria-label="正文较长"
                    className="w-1.5 h-1.5 rounded-full bg-warning shrink-0"
                  />
                )}
              </button>
              <button
                type="button"
                aria-label="取消关联当前笔记"
                onClick={() => onToggleIncludeNote(false)}
                className="text-tertiary hover:text-primary shrink-0"
              >
                <X className="w-3 h-3" strokeWidth={2} />
              </button>
            </span>
          ) : (
            <Button
              type="button"
              size="xs"
              variant="plain"
              onClick={() => onToggleIncludeNote(true)}
              icon={<Plus className="w-3 h-3" strokeWidth={1.75} />}
              className="h-6 px-2 text-tertiary"
              title="将当前笔记加入上下文"
            >
              关联当前笔记
            </Button>
          )
        )}

        {!isNoteLocked &&
          referencedNotes.map((refNote) => (
            <span
              key={refNote.id}
              className="mv-ai-context-pill mv-ai-context-pill-accent max-w-[190px]"
            >
              <FileText className="w-3 h-3 text-accent shrink-0" strokeWidth={1.75} />
              <button
                type="button"
                className="truncate hover:underline text-left"
                title={`打开《${refNote.title}》`}
                onClick={() => onSelectNote?.(refNote.id)}
              >
                {refNote.title}
              </button>
              <button
                type="button"
                aria-label={`移除引用《${refNote.title}》`}
                onClick={() => onRemoveReferencedNote(refNote.id)}
                className="text-tertiary hover:text-primary shrink-0"
              >
                <X className="w-3 h-3" strokeWidth={2} />
              </button>
            </span>
          ))}

        {!isNoteLocked && pendingImage && (
          <span className="mv-ai-context-pill mv-ai-context-pill-accent pl-1 max-w-[190px]">
            <img
              src={pendingImage.dataUrl}
              alt={pendingImage.name}
              className="w-4 h-4 rounded-xs object-cover shrink-0 border border-separator/70"
            />
            <span className="truncate">{pendingImage.name}</span>
            <button
              type="button"
              aria-label="移除图片"
              onClick={onRemoveImage}
              className="text-tertiary hover:text-primary shrink-0"
            >
              <X className="w-3 h-3" strokeWidth={2} />
            </button>
          </span>
        )}

        {vaultRagEnabled && (
          <span className="mv-ai-context-pill mv-ai-context-pill-accent" title="已开启全库笔记检索">
            <BookOpen className="w-3 h-3 text-accent shrink-0" strokeWidth={1.75} />
            <span>知识库</span>
            <button
              type="button"
              aria-label="关闭知识库检索"
              onClick={onDisableVaultRag}
              className="text-tertiary hover:text-primary shrink-0"
            >
              <X className="w-3 h-3" strokeWidth={2} />
            </button>
          </span>
        )}

        {agentModeEnabled && (
          <span className="mv-ai-context-pill mv-ai-context-pill-accent" title="允许助手读取并提议笔记/待办操作">
            <Bot className="w-3 h-3 text-accent shrink-0" strokeWidth={1.75} />
            <span>助手模式</span>
            <button
              type="button"
              aria-label="关闭助手模式"
              onClick={onDisableAgentMode}
              className="text-tertiary hover:text-primary shrink-0"
            >
              <X className="w-3 h-3" strokeWidth={2} />
            </button>
          </span>
        )}
      </div>
    )
  }
)
AiContextTray.displayName = 'AiContextTray'

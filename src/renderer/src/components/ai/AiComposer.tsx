import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  AtSign,
  BookOpen,
  Bot,
  Check,
  FileText,
  Image,
  ImagePlus,
  Plus,
  Slash,
  Square,
  X
} from 'lucide-react'
import type { AiConfig, AiReasoningEffort, Note, NoteSummary } from '@shared/types'
import type { CustomAiPrompt } from '@shared/aiOutputActions'
import { Button, IconButton, MenuItem, MenuSeparator, PortalMenu, Switch } from '../../ui'
import { AiContextTray } from './AiContextTray'
import { AiImageGenPopover, type AiImageGenSubmitPayload } from './AiImageGenPopover'
import { AiModelSwitcher } from './AiModelSwitcher'
import { AiScrollToBottomPill } from './AiScrollToBottomPill'
import { AiSlashPalette, type SlashCandidateItem } from './AiSlashPalette'

interface AiComposerProps {
  isWide: boolean
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  input: string
  isNoteLocked: boolean
  isDragOverNote: boolean
  streaming: boolean
  showScrollBottom: boolean
  onScrollToBottom: () => void
  onInputChange: (val: string) => void
  onPaste: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void
  onSend: () => void
  onStop: () => void
  // Context tray props
  note: Note | null
  includeNoteContext: boolean
  noteScope: 'full' | 'section'
  noteBodyLength: number
  isContextTruncated: boolean
  activeSelection: { text: string } | null
  referencedNotes: ReadonlyArray<{ id: string; title: string }>
  pendingImage: { dataUrl: string; name: string } | null
  vaultRagEnabled: boolean
  agentModeEnabled: boolean
  agentToolsAvailable: boolean
  preSendPreview: string
  onClearSelection?: () => void
  onToggleNoteScope: () => void
  onToggleIncludeNote: (next: boolean) => void
  onSelectNote?: (noteId: string) => void
  onRemoveReferencedNote: (noteId: string) => void
  onRemoveImage: () => void
  onToggleVaultRag: () => void
  onToggleAgentMode: () => void
  onPickImage: () => void
  onGenerateImage?: (payload: AiImageGenSubmitPayload) => void
  imageGenOpenSeq?: number
  // Slash & @ Mention overlays
  slashMenuOpen: boolean
  slashCandidates: readonly SlashCandidateItem[]
  slashHighlightIdx: number
  customPrompts: readonly CustomAiPrompt[]
  onOpenSlashPalette: () => void
  onCloseSlashPalette: () => void
  onSelectSlashCandidate: (item: SlashCandidateItem) => void
  onCreateCustomPrompt: (label: string, instruction: string) => void
  onDeleteCustomPrompt: (id: string) => void
  refPickerOpen: boolean
  refQuery: string
  refCandidates: readonly NoteSummary[]
  atHighlightIdx: number
  onOpenRefPicker: () => void
  onCloseRefPicker: () => void
  onRefQueryChange: (val: string) => void
  onRefKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void
  onSelectRefCandidate: (item: NoteSummary) => void
  // Model switcher props (lives inside Composer bottom bar)
  aiConfig: AiConfig | null
  isConfigured: boolean
  sessionProfileId: string | null
  sessionModel: string | null
  reasoningEffort: AiReasoningEffort
  onReasoningEffortChange: (val: AiReasoningEffort) => void
  onSelectProfileModel: (profileId: string, model?: string) => void
  onSetAsDefault: (profileId: string, model?: string) => void
  onOpenSettings: () => void
  stopButtonClassName?: string
  // Single-slot Status Queue node rendered right above the composer card
  statusQueueNode?: React.ReactNode
}

export const AiComposer: React.FC<AiComposerProps> = React.memo(
  ({
    isWide,
    inputRef,
    input,
    isNoteLocked,
    isDragOverNote,
    streaming,
    showScrollBottom,
    onScrollToBottom,
    onInputChange,
    onPaste,
    onKeyDown,
    onSend,
    onStop,
    note,
    includeNoteContext,
    noteScope,
    noteBodyLength,
    isContextTruncated,
    activeSelection,
    referencedNotes,
    pendingImage,
    vaultRagEnabled,
    agentModeEnabled,
    agentToolsAvailable,
    preSendPreview,
    onClearSelection,
    onToggleNoteScope,
    onToggleIncludeNote,
    onSelectNote,
    onRemoveReferencedNote,
    onRemoveImage,
    onToggleVaultRag,
    onToggleAgentMode,
    onPickImage,
    onGenerateImage,
    imageGenOpenSeq = 0,
    slashMenuOpen,
    slashCandidates,
    slashHighlightIdx,
    customPrompts,
    onOpenSlashPalette,
    onCloseSlashPalette,
    onSelectSlashCandidate,
    onCreateCustomPrompt,
    onDeleteCustomPrompt,
    refPickerOpen,
    refQuery,
    refCandidates,
    atHighlightIdx,
    onOpenRefPicker,
    onCloseRefPicker,
    onRefQueryChange,
    onRefKeyDown,
    onSelectRefCandidate,
    aiConfig,
    isConfigured,
    sessionProfileId,
    sessionModel,
    reasoningEffort,
    onReasoningEffortChange,
    onSelectProfileModel,
    onSetAsDefault,
    onOpenSettings,
    stopButtonClassName = 'mv-codex-stop-btn',
    statusQueueNode
  }) => {
    const [toolsMenuAnchor, setToolsMenuAnchor] = useState<HTMLElement | null>(null)
    const [imageGenOpen, setImageGenOpen] = useState(false)
    const imageGenBtnRef = useRef<HTMLButtonElement | null>(null)
    const lastImageGenSeqRef = useRef(imageGenOpenSeq)

    useEffect(() => {
      if (imageGenOpenSeq > lastImageGenSeqRef.current) {
        lastImageGenSeqRef.current = imageGenOpenSeq
        setImageGenOpen(true)
      }
    }, [imageGenOpenSeq])

    return (
      <div
        className={`relative ${
          isWide ? 'px-6 pb-5 pt-2' : 'px-3.5 pb-3.5 pt-1.5'
        } mv-codex-dock shrink-0`}
      >
        <AiScrollToBottomPill
          visible={showScrollBottom}
          streaming={streaming}
          onClick={onScrollToBottom}
          className="absolute -top-9 inset-x-0 z-10"
        />

        <div className={isWide ? 'max-w-3xl mx-auto space-y-2' : 'space-y-2'}>
          {/* Floating / Slash Command & Template Palette */}
          <AiSlashPalette
            open={slashMenuOpen}
            candidates={slashCandidates}
            highlightIdx={slashHighlightIdx}
            customPrompts={customPrompts}
            onSelect={onSelectSlashCandidate}
            onClose={onCloseSlashPalette}
            onCreateCustomPrompt={onCreateCustomPrompt}
            onDeleteCustomPrompt={onDeleteCustomPrompt}
          />

          {/* Floating @ Note Mention Picker */}
          {refPickerOpen && (
            <div className="rounded-xl border border-separator bg-elevated p-2 space-y-1.5 shadow-popover mv-animate-in">
              <div className="flex items-center gap-1.5">
                <AtSign className="w-3.5 h-3.5 text-accent shrink-0 ml-1" strokeWidth={1.75} />
                <input
                  type="text"
                  autoFocus
                  value={refQuery}
                  onChange={(e) => onRefQueryChange(e.target.value)}
                  onKeyDown={onRefKeyDown}
                  placeholder="搜索并挂载笔记到上下文…"
                  className="flex-1 min-w-0 h-7 px-1.5 bg-transparent text-caption text-primary placeholder:text-tertiary focus:outline-none select-text"
                />
                <IconButton size="xs" label="关闭笔记选择器" onClick={onCloseRefPicker}>
                  <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              </div>
              <div className="max-h-40 overflow-y-auto mv-thin-scroll space-y-0.5">
                {refCandidates.length === 0 ? (
                  <div className="py-2 text-center text-caption text-tertiary">暂无匹配笔记</div>
                ) : (
                  refCandidates.map((item, idx) => {
                    const selected = referencedNotes.some((r) => r.id === item.id)
                    const highlighted = idx === atHighlightIdx
                    return (
                      <Button
                        key={item.id}
                        type="button"
                        size="xs"
                        variant={selected || highlighted ? 'secondary' : 'plain'}
                        onClick={() => onSelectRefCandidate(item)}
                        className={`w-full justify-between ${selected ? 'text-accent' : ''}`}
                      >
                        <span className="truncate flex items-center gap-1.5 min-w-0">
                          <FileText className="w-3 h-3 text-tertiary shrink-0" strokeWidth={1.75} />
                          <span className="truncate">{item.title || '无标题笔记'}</span>
                        </span>
                        {selected && <Check className="w-3 h-3 shrink-0" strokeWidth={2} />}
                      </Button>
                    )
                  })
                )}
              </div>
            </div>
          )}

          {/* Single-Slot Priority Status Queue */}
          {statusQueueNode}

          {/* Tactile Floating Composer Card */}
          <div
            className={`px-3.5 pt-3 pb-2.5 space-y-2 ${
              isDragOverNote
                ? 'rounded-xl bg-accent-soft/20 border border-accent ring-2 ring-accent/20'
                : 'mv-codex-composer'
            }`}
          >
            {/* Unified Context Tray */}
            <AiContextTray
              isWide={isWide}
              note={note}
              isNoteLocked={isNoteLocked}
              includeNoteContext={includeNoteContext}
              noteScope={noteScope}
              noteBodyLength={noteBodyLength}
              isContextTruncated={isContextTruncated}
              activeSelection={activeSelection}
              referencedNotes={referencedNotes}
              pendingImage={pendingImage}
              vaultRagEnabled={vaultRagEnabled}
              agentModeEnabled={agentModeEnabled}
              preSendPreview={preSendPreview}
              onClearSelection={onClearSelection}
              onToggleNoteScope={onToggleNoteScope}
              onToggleIncludeNote={onToggleIncludeNote}
              onSelectNote={onSelectNote}
              onRemoveReferencedNote={onRemoveReferencedNote}
              onRemoveImage={onRemoveImage}
              onDisableVaultRag={onToggleVaultRag}
              onDisableAgentMode={onToggleAgentMode}
            />

            {/* Clean Auto-Growing Textarea */}
            <textarea
              ref={inputRef}
              rows={2}
              value={input}
              disabled={isNoteLocked}
              onChange={(e) => onInputChange(e.target.value)}
              onPaste={onPaste}
              onKeyDown={onKeyDown}
              placeholder={
                isNoteLocked
                  ? '笔记已锁定，解锁后可继续对话'
                  : activeSelection
                    ? '对选中内容提出要求…'
                    : '问点什么，输入 / 用指令，@ 引用笔记…'
              }
              className="w-full resize-none bg-transparent text-body text-primary placeholder:text-tertiary focus:outline-none leading-relaxed max-h-[144px] mv-thin-scroll select-text disabled:opacity-50"
            />

            {/* Direct Bottom Control Strip: (+) Menu · Model · Style · Reasoning · Send/Stop */}
            <div className="flex items-end justify-between gap-2 pt-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <IconButton
                  size="xs"
                  label="添加上下文与能力"
                  active={Boolean(toolsMenuAnchor)}
                  disabled={isNoteLocked}
                  onClick={(e) => setToolsMenuAnchor(e.currentTarget)}
                >
                  <Plus className="w-4 h-4" strokeWidth={1.75} />
                </IconButton>

                {onGenerateImage && (
                  <IconButton
                    ref={imageGenBtnRef}
                    size="xs"
                    label="AI 生成图片 / 矢量插画"
                    active={imageGenOpen}
                    disabled={isNoteLocked || streaming}
                    onClick={() => setImageGenOpen((v) => !v)}
                  >
                    <Image className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                )}

                <AiModelSwitcher
                  variant="composer"
                  aiConfig={aiConfig}
                  isConfigured={isConfigured}
                  disabled={streaming}
                  sessionProfileId={sessionProfileId}
                  sessionModel={sessionModel}
                  reasoningEffort={reasoningEffort}
                  onReasoningEffortChange={onReasoningEffortChange}
                  onSelectProfileModel={onSelectProfileModel}
                  onSetAsDefault={onSetAsDefault}
                  onOpenSettings={onOpenSettings}
                />
              </div>

              {streaming ? (
                <Button
                  variant="secondary"
                  size="xs"
                  type="button"
                  aria-label="停止生成"
                  title="停止生成"
                  className={stopButtonClassName}
                  onClick={onStop}
                >
                  <Square className="w-2.5 h-2.5 fill-current rounded-xs" strokeWidth={2} />
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="xs"
                  type="button"
                  disabled={(!input.trim() && !pendingImage) || isNoteLocked}
                  aria-label="发送给 AI"
                  className="mv-codex-send-btn"
                  onClick={onSend}
                >
                  <ArrowUp className="w-4 h-4" strokeWidth={2} />
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Consolidated (+) Context & Capabilities Menu */}
        <PortalMenu
          open={Boolean(toolsMenuAnchor)}
          anchorEl={toolsMenuAnchor}
          align="left"
          widthClass="w-60"
          onClose={() => setToolsMenuAnchor(null)}
        >
          <MenuItem
            icon={<AtSign className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label="引用其他笔记 (@)"
            onSelect={() => {
              setToolsMenuAnchor(null)
              onOpenRefPicker()
            }}
          />
          <MenuItem
            icon={<ImagePlus className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label="附加图片识图"
            onSelect={() => {
              setToolsMenuAnchor(null)
              onPickImage()
            }}
          />
          {onGenerateImage && (
            <MenuItem
              icon={<Image className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="AI 生成图片 / 矢量插画"
              onSelect={() => {
                setToolsMenuAnchor(null)
                setImageGenOpen(true)
              }}
            />
          )}
          <MenuItem
            icon={<Slash className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label="指令与模板 (/)"
            onSelect={() => {
              setToolsMenuAnchor(null)
              onOpenSlashPalette()
            }}
          />
          <MenuSeparator />
          <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-caption text-primary">
            <div className="flex items-center gap-2 min-w-0">
              <BookOpen className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
              <div className="min-w-0">
                <div className="font-medium leading-tight">知识库检索</div>
                <div className="text-micro text-tertiary truncate">自动检索全库相关笔记</div>
              </div>
            </div>
            <Switch
              checked={vaultRagEnabled}
              ariaLabel="知识库检索"
              onChange={() => onToggleVaultRag()}
            />
          </div>
          {agentToolsAvailable && (
            <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-caption text-primary">
              <div className="flex items-center gap-2 min-w-0">
                <Bot className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
                <div className="min-w-0">
                  <div className="font-medium leading-tight">助手模式</div>
                  <div className="text-micro text-tertiary truncate">查阅工作区并生成操作卡</div>
                </div>
              </div>
              <Switch
                checked={agentModeEnabled}
                ariaLabel="助手模式"
                onChange={() => onToggleAgentMode()}
              />
            </div>
          )}
        </PortalMenu>

        {onGenerateImage && (
          <AiImageGenPopover
            open={imageGenOpen}
            anchorEl={imageGenBtnRef.current}
            aiConfig={aiConfig}
            sessionProfileId={sessionProfileId}
            sessionModel={sessionModel}
            initialPrompt={input.trim().startsWith('/') ? '' : input}
            noteTitle={note?.title}
            hasNoteContent={noteBodyLength > 0}
            disabled={streaming || isNoteLocked}
            onClose={() => setImageGenOpen(false)}
            onSubmit={onGenerateImage}
            onOpenSettings={onOpenSettings}
          />
        )}
      </div>
    )
  }
)
AiComposer.displayName = 'AiComposer'

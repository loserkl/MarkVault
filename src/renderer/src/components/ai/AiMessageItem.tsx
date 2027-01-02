import React, { useState } from 'react'
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpRight,
  BellPlus,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  CornerDownLeft,
  FileDiff,
  FilePlus2,
  MoreHorizontal,
  Pencil,
  Play,
  RefreshCw,
  Replace,
  Settings2,
  Sparkles,
  Tag,
  Trash2
} from 'lucide-react'
import type { AiActionPlan } from '@shared/types'
import { suggestAiFollowUps } from '@shared/aiOutputActions'
import { Button, FilterChip, IconButton, MenuItem, MenuSection, MenuSeparator, PortalMenu } from '../../ui'
import { AiActionCard } from './AiActionCard'
import { AiCitationsBar } from './AiCitationsBar'
import { AiDiffViewer } from './AiDiffViewer'
import { AiMarkdownRenderer } from './AiMarkdownRenderer'
import type { SelectionRefinementOption, UiMessage } from './aiPanelTypes'

interface AiMessageItemProps {
  msg: UiMessage
  isWide: boolean
  isLastAssistant: boolean
  streamingAny: boolean
  fallbackModelName: string
  canInsert: boolean
  isNoteLocked: boolean
  noteIsLocked?: boolean
  hasMultiNotes: boolean
  copied: boolean
  materialOpen: boolean
  diffOpen: boolean
  traceOpen: boolean
  extractedTasks: readonly string[]
  extractedTags: readonly string[]
  tasksConverted: boolean
  tagsApplied: boolean
  creatingReminders: boolean
  editingUserMsgId: string | null
  editingUserDraft: string
  selectionRefinements: readonly SelectionRefinementOption[]
  onStartEditUser: (msg: UiMessage) => void
  onChangeEditUserDraft: (val: string) => void
  onCancelEditUser: () => void
  onCommitEditUser: (msgId: string) => void
  onCopy: (msgId: string, text: string) => void
  onToggleMaterial: (msgId: string) => void
  onToggleDiff: (msgId: string) => void
  onToggleTrace: (msgId: string) => void
  onSwitchVariant: (msgId: string, nextIdx: number) => void
  onRegenerate: (msgId: string) => void
  onOpenRetryModelMenu: (msgId: string, anchor: HTMLElement) => void
  onOpenSettings: () => void
  onApplyReplace: (msg: UiMessage) => void
  onInsertToNote: (markdown: string) => void
  onAppendToNote?: (markdown: string) => void
  onSaveAsNewNote: (text: string) => void
  onContinueReply: () => void
  onRefineSelection: (msg: UiMessage, refinement: SelectionRefinementOption) => void
  onConvertTasksToReminders: (msgId: string, tasks: readonly string[]) => void
  onApplySuggestedTags: (msgId: string, tags: readonly string[]) => void
  onDeleteMessage: (msgId: string) => void
  onClearReplaceConflict: (msgId: string) => void
  onFocusEditor?: () => void
  onSelectNote?: (noteId: string, headingText?: string) => void
  onOpenHtmlAsOfflinePlugin: (html: string) => void
  onCopySuccess?: (msg: string) => void
  onExecuteActionPlan: (msgId: string, plan: AiActionPlan) => Promise<void>
  onUndoActionPlan: (msgId: string, plan: AiActionPlan) => Promise<void>
  onDismissActionPlan: (msgId: string) => void
  onOpenPlugin?: (pluginId: string) => void
  onEditPlugin?: (pluginId: string) => void
  onRunFollowUp: (prompt: string, label: string) => void
  onAddTagAvailable: boolean
  hasReplaceSelection: boolean
  noteContentFallback?: string
}

function formatDurationSeconds(ms?: number): string {
  if (!ms || ms <= 0) return ''
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

export const AiMessageItem: React.FC<AiMessageItemProps> = React.memo(
  ({
    msg,
    isWide,
    isLastAssistant,
    streamingAny,
    fallbackModelName,
    canInsert,
    isNoteLocked,
    noteIsLocked = false,
    hasMultiNotes,
    copied,
    materialOpen,
    diffOpen,
    traceOpen,
    extractedTasks,
    extractedTags,
    tasksConverted,
    tagsApplied,
    creatingReminders,
    editingUserMsgId,
    editingUserDraft,
    selectionRefinements,
    onStartEditUser,
    onChangeEditUserDraft,
    onCancelEditUser,
    onCommitEditUser,
    onCopy,
    onToggleMaterial,
    onToggleDiff,
    onToggleTrace,
    onSwitchVariant,
    onRegenerate,
    onOpenRetryModelMenu,
    onOpenSettings,
    onApplyReplace,
    onInsertToNote,
    onAppendToNote,
    onSaveAsNewNote,
    onContinueReply,
    onRefineSelection,
    onConvertTasksToReminders,
    onApplySuggestedTags,
    onDeleteMessage,
    onClearReplaceConflict,
    onFocusEditor,
    onSelectNote,
    onOpenHtmlAsOfflinePlugin,
    onCopySuccess,
    onExecuteActionPlan,
    onUndoActionPlan,
    onDismissActionPlan,
    onOpenPlugin,
    onEditPlugin,
    onRunFollowUp,
    onAddTagAvailable,
    hasReplaceSelection,
    noteContentFallback
  }) => {
    const [applyMenuAnchor, setApplyMenuAnchor] = useState<HTMLElement | null>(null)
    const [moreMenuAnchor, setMoreMenuAnchor] = useState<HTMLElement | null>(null)

    if (msg.role === 'user') {
      const isEditing = editingUserMsgId === msg.id
      return (
        <div className="group flex flex-col items-end gap-1.5 mv-note-enter">
          {isEditing ? (
            <div className="w-full max-w-[92%] rounded-xl bg-elevated border border-accent p-3 space-y-2.5 shadow-card">
              <textarea
                autoFocus
                rows={3}
                value={editingUserDraft}
                onChange={(e) => onChangeEditUserDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    onCancelEditUser()
                  } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault()
                    onCommitEditUser(msg.id)
                  }
                }}
                className="w-full resize-none bg-transparent text-body text-primary focus:outline-none leading-relaxed select-text"
              />
              <div className="flex items-center justify-end gap-1.5">
                <Button type="button" size="xs" variant="plain" onClick={onCancelEditUser}>
                  取消
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="primary"
                  disabled={!editingUserDraft.trim() || streamingAny}
                  onClick={() => onCommitEditUser(msg.id)}
                >
                  重新发送
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="mv-ai-user-bubble max-w-[85%] px-4 py-2.5 text-primary whitespace-pre-wrap break-words select-text">
                {msg.content}
              </div>
              {!streamingAny && (
                <div className="flex items-center gap-0.5 pr-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                  <IconButton size="xs" label="编辑并重新发送" onClick={() => onStartEditUser(msg)}>
                    <Pencil className="w-3 h-3" strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    label={copied ? '已复制' : '复制提问'}
                    onClick={() => onCopy(msg.id, msg.content)}
                  >
                    {copied ? (
                      <Check className="w-3 h-3 text-success" strokeWidth={2} />
                    ) : (
                      <Copy className="w-3 h-3" strokeWidth={1.75} />
                    )}
                  </IconButton>
                </div>
              )}
            </>
          )}
        </div>
      )
    }

    const durationStr = formatDurationSeconds(msg.elapsedMs)
    const metricLabel = [
      durationStr,
      msg.usage?.totalTokens
        ? `${msg.usage.totalTokens.toLocaleString()} tok`
        : !msg.streaming && msg.content.trim()
          ? `${msg.content.trim().length.toLocaleString()} 字`
          : ''
    ]
      .filter(Boolean)
      .join(' · ')

    const variantCount = msg.variants?.length ?? 0
    const activeVariantIdx = msg.activeVariantIdx ?? Math.max(0, variantCount - 1)
    const diffOriginalText = msg.selectionText || noteContentFallback || ''
    const hasDiffSource = Boolean(diffOriginalText.trim())

    const showTasksSuggestion =
      !msg.streaming && !msg.error && isLastAssistant && extractedTasks.length > 0 && !tasksConverted
    const showTagsSuggestion =
      !msg.streaming &&
      !msg.error &&
      isLastAssistant &&
      canInsert &&
      onAddTagAvailable &&
      extractedTags.length > 0 &&
      !tagsApplied

    return (
      <article className="group space-y-2.5 mv-note-enter">
        {/* Clean Editorial Identity Header */}
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              aria-hidden="true"
              className={`mv-ai-avatar shrink-0 ${msg.streaming ? 'mv-ai-avatar-streaming' : ''}`}
            >
              <Sparkles className="w-3 h-3" strokeWidth={1.75} />
            </span>
            <span className="min-w-0 truncate text-caption font-semibold text-primary">
              {msg.model || fallbackModelName || 'AI 助手'}
            </span>
            {metricLabel && (
              <span className="font-mono text-micro text-tertiary tabular-nums shrink-0 opacity-75">
                {metricLabel}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Message Branch / Variant Switcher (< 1 / N >) */}
            {variantCount > 1 && !msg.streaming && (
              <div
                aria-label="切换回答版本"
                className="inline-flex items-center gap-0.5 rounded-md border border-hairline bg-subtle/50 px-1 py-0.5 text-micro text-secondary tabular-nums"
              >
                <button
                  type="button"
                  data-composite-row
                  aria-label="上一版本"
                  disabled={activeVariantIdx <= 0}
                  onClick={() => onSwitchVariant(msg.id, activeVariantIdx - 1)}
                  className="p-0.5 rounded-sm hover:bg-subtle hover:text-primary disabled:opacity-30 transition-colors"
                >
                  <ChevronLeft className="w-3 h-3" strokeWidth={2} />
                </button>
                <span className="px-1 font-medium">
                  {activeVariantIdx + 1}/{variantCount}
                </span>
                <button
                  type="button"
                  data-composite-row
                  aria-label="下一版本"
                  disabled={activeVariantIdx >= variantCount - 1}
                  onClick={() => onSwitchVariant(msg.id, activeVariantIdx + 1)}
                  className="p-0.5 rounded-sm hover:bg-subtle hover:text-primary disabled:opacity-30 transition-colors"
                >
                  <ChevronRight className="w-3 h-3" strokeWidth={2} />
                </button>
              </div>
            )}

            {msg.usedMaterial && msg.usedMaterial.charCount > 0 && (
              <button
                type="button"
                aria-expanded={materialOpen}
                onClick={() => onToggleMaterial(msg.id)}
                className="inline-flex items-center gap-0.5 text-micro text-tertiary hover:text-primary shrink-0 transition-colors opacity-75 group-hover:opacity-100"
              >
                <span>上下文 {msg.usedMaterial.charCount.toLocaleString()} 字</span>
                <ChevronRight
                  className="mv-chevron w-3 h-3"
                  data-open={materialOpen ? 'true' : undefined}
                  strokeWidth={1.75}
                />
              </button>
            )}
          </div>
        </div>

        {/* Referenced Notes Chips */}
        {msg.citedNotes && msg.citedNotes.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pl-7">
            {msg.citedNotes.map((c) => (
              <FilterChip
                key={c.id}
                type="button"
                onClick={() => onSelectNote?.(c.id)}
                className="max-w-[190px]"
                title={`${c.source === 'rag' ? '知识库检索' : '引用笔记'} · 点击打开《${c.title}》`}
              >
                <BookOpen className="w-2.5 h-2.5 shrink-0 text-accent" strokeWidth={2} />
                <span className="truncate">{c.title}</span>
              </FilterChip>
            ))}
          </div>
        )}

        {/* Collapsible Context Disclosure */}
        {msg.usedMaterial && (
          <div className="mv-accordion pl-7" data-open={materialOpen ? 'true' : 'false'}>
            <div className="mv-accordion-inner">
              <div className="p-3 rounded-xl bg-subtle/40 border border-hairline text-caption text-secondary space-y-1.5 mb-1">
                <div className="text-primary font-medium">
                  {msg.usedMaterial.sourceLabel} · {msg.usedMaterial.scopeLabel} ·{' '}
                  {msg.usedMaterial.endpointLabel}
                </div>
                <div className="text-micro text-tertiary">
                  历史消息 {msg.usedMaterial.historyCount} 条
                  {msg.usedMaterial.truncatedNote ? ` · ${msg.usedMaterial.truncatedNote}` : ''}
                </div>
                {msg.usedMaterial.excerpt && (
                  <pre className="max-h-32 overflow-auto mv-thin-scroll p-2 rounded-lg bg-window border border-hairline font-mono text-micro text-secondary whitespace-pre-wrap break-words select-text">
                    {msg.usedMaterial.excerpt}
                  </pre>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Main Content or In-Place Error Recovery Card */}
        <div className="pl-7 space-y-2.5">
          {msg.error ? (
            <div className="mv-ai-error-card p-3.5 text-footnote leading-relaxed space-y-2.5">
              <div className="flex items-start gap-2 text-danger">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
                <span className="break-words">{msg.content}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {msg.rawPrompt && !streamingAny && (
                  <>
                    <Button
                      variant="primary"
                      size="xs"
                      type="button"
                      icon={<RefreshCw className="w-3 h-3" strokeWidth={2} />}
                      onClick={() => onRegenerate(msg.id)}
                    >
                      重试
                    </Button>
                    <Button
                      variant="secondary"
                      size="xs"
                      type="button"
                      icon={<ArrowLeftRight className="w-3 h-3" strokeWidth={1.75} />}
                      onClick={(e) => onOpenRetryModelMenu(msg.id, e.currentTarget)}
                    >
                      换模型重试
                    </Button>
                  </>
                )}
                <Button
                  variant="plain"
                  size="xs"
                  type="button"
                  icon={<Settings2 className="w-3 h-3" strokeWidth={1.75} />}
                  onClick={onOpenSettings}
                >
                  模型设置
                </Button>
              </div>
            </div>
          ) : (
            <>
              {msg.toolTraces && msg.toolTraces.length > 0 && (
                <div>
                  <button
                    type="button"
                    onClick={() => onToggleTrace(msg.id)}
                    aria-expanded={traceOpen}
                    className="inline-flex items-center gap-1.5 py-0.5 text-caption text-tertiary hover:text-primary transition-colors"
                  >
                    {msg.streaming ? (
                      <span
                        aria-hidden="true"
                        className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot shrink-0"
                      />
                    ) : (
                      <Check className="w-3 h-3 text-success shrink-0" strokeWidth={2} />
                    )}
                    <span className="font-medium text-secondary">
                      已查阅 {msg.toolTraces.length} 步工作区信息
                    </span>
                    <ChevronRight
                      className="mv-chevron w-3 h-3 text-tertiary shrink-0"
                      data-open={traceOpen ? 'true' : undefined}
                      strokeWidth={1.75}
                    />
                  </button>
                  <div className="mv-accordion" data-open={traceOpen ? 'true' : 'false'}>
                    <div className="mv-accordion-inner">
                      <ul className="mt-1 border-l border-hairline ml-1.5 pl-3 py-0.5 space-y-1 text-caption text-tertiary">
                        {msg.toolTraces.map((tr) => (
                          <li key={tr.id} className="flex items-baseline gap-1.5 min-w-0">
                            <span className="w-1.5 h-1.5 rounded-full bg-accent/70 shrink-0 translate-y-[-1px]" />
                            <span className="break-words">{tr.summary}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              <AiMarkdownRenderer
                text={msg.content}
                reasoning={msg.reasoning}
                thinkingMs={msg.thinkingMs}
                streaming={msg.streaming}
                canInsert={canInsert}
                onInsertCode={onInsertToNote}
                onOpenHtmlAsOfflinePlugin={onOpenHtmlAsOfflinePlugin}
                onCopySuccess={onCopySuccess}
              />

              {!msg.streaming && msg.citations && msg.citations.length > 0 && (
                <AiCitationsBar
                  citations={msg.citations}
                  onOpenCitation={(cit) => onSelectNote?.(cit.noteId, cit.headingPath)}
                />
              )}

              {msg.actionPlan && msg.actionPlan.status !== 'dismissed' && (
                <AiActionCard
                  plan={msg.actionPlan}
                  onExecute={(plan) => onExecuteActionPlan(msg.id, plan)}
                  onUndo={(plan) => onUndoActionPlan(msg.id, plan)}
                  onDismiss={() => onDismissActionPlan(msg.id)}
                  onOpenPlugin={onOpenPlugin}
                  onEditPlugin={onEditPlugin}
                />
              )}
            </>
          )}

          {/* Inline Diff Preview with Direct Confirm / Insert */}
          {!msg.streaming && !msg.error && diffOpen && hasDiffSource && msg.content.trim() && (
            <AiDiffViewer
              originalText={diffOriginalText}
              suggestedText={msg.content.trim()}
              allowSideBySide={isWide}
              applied={Boolean(msg.applied)}
              confirmLabel={msg.selectionTarget && hasReplaceSelection ? '替换选中内容' : '插入到光标处'}
              onConfirmApply={
                canInsert
                  ? () => {
                      if (msg.selectionTarget && hasReplaceSelection) {
                        onApplyReplace(msg)
                      } else {
                        onInsertToNote(msg.content)
                      }
                      onToggleDiff(msg.id)
                    }
                  : undefined
              }
              secondaryLabel={msg.selectionTarget && canInsert ? '改为插入光标' : undefined}
              onSecondaryApply={
                msg.selectionTarget && canInsert
                  ? () => {
                      onInsertToNote(msg.content)
                      onToggleDiff(msg.id)
                    }
                  : undefined
              }
              onClose={() => onToggleDiff(msg.id)}
            />
          )}

          {/* Replacement Conflict Recovery Banner */}
          {msg.replaceConflict && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-warning-soft/60 border border-warning/30 text-caption text-primary space-y-2"
            >
              <div className="flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0 mt-0.5" strokeWidth={2} />
                <span>{msg.replaceConflict}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {onFocusEditor && (
                  <Button size="xs" variant="primary" onClick={onFocusEditor}>
                    重新选中原文
                  </Button>
                )}
                {canInsert && (
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => {
                      onInsertToNote(msg.content)
                      onClearReplaceConflict(msg.id)
                    }}
                  >
                    改为插入光标
                  </Button>
                )}
                <Button size="xs" variant="plain" onClick={() => onCopy(msg.id, msg.content)}>
                  复制建议
                </Button>
              </div>
            </div>
          )}

          {/* Subtle Contextual Smart Chip (only when checklist tasks or tags are detected) */}
          {(showTasksSuggestion || showTagsSuggestion) && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {showTasksSuggestion && (
                <button
                  type="button"
                  data-composite-row
                  disabled={creatingReminders}
                  onClick={() => onConvertTasksToReminders(msg.id, extractedTasks)}
                  className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border border-accent/25 bg-accent-soft/60 hover:bg-accent-soft text-caption font-medium text-accent transition-colors disabled:opacity-50"
                >
                  <BellPlus className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                  <span>识别到 {extractedTasks.length} 条待办 · 一键转提醒</span>
                </button>
              )}
              {showTagsSuggestion && (
                <button
                  type="button"
                  data-composite-row
                  onClick={() => onApplySuggestedTags(msg.id, extractedTags)}
                  className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border border-accent/25 bg-accent-soft/60 hover:bg-accent-soft text-caption font-medium text-accent transition-colors"
                >
                  <Tag className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                  <span>应用 {extractedTags.length} 个推荐标签</span>
                </button>
              )}
            </div>
          )}

          {/* Calm 4-Control Hover Action Rail */}
          {!msg.streaming && !msg.error && msg.content.trim() && (
            <div
              className={`flex items-center gap-1 pt-0.5 transition-opacity ${
                isLastAssistant
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
              }`}
            >
              {/* 1. Copy (silent in-place checkmark feedback) */}
              <Button
                variant="plain"
                size="xs"
                type="button"
                onClick={() => onCopy(msg.id, msg.content)}
              >
                {copied ? (
                  <>
                    <Check className="w-3 h-3 text-success" strokeWidth={2} />
                    <span className="text-success">已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" strokeWidth={1.75} />
                    <span>复制</span>
                  </>
                )}
              </Button>

              {/* 2. Unified Apply-to-Note Action */}
              {hasReplaceSelection && msg.selectionTarget && !isNoteLocked ? (
                <div className="inline-flex items-center gap-0.5">
                  <Button
                    variant={msg.applied ? 'plain' : 'primary'}
                    size="xs"
                    type="button"
                    disabled={msg.applied}
                    onClick={() => onApplyReplace(msg)}
                  >
                    {msg.applied ? (
                      <>
                        <Check className="w-3 h-3 text-success" strokeWidth={2} />
                        <span className="text-success">已替换</span>
                      </>
                    ) : (
                      <>
                        <Replace className="w-3 h-3" strokeWidth={2} />
                        <span>替换选中</span>
                      </>
                    )}
                  </Button>
                  {msg.selectionText && (
                    <Button
                      variant={diffOpen ? 'secondary' : 'plain'}
                      size="xs"
                      type="button"
                      onClick={() => onToggleDiff(msg.id)}
                    >
                      <FileDiff className="w-3 h-3" strokeWidth={1.75} />
                      <span>对比</span>
                    </Button>
                  )}
                </div>
              ) : (
                canInsert && (
                  <Button
                    variant="plain"
                    size="xs"
                    type="button"
                    className="text-primary font-medium"
                    onClick={(e) => setApplyMenuAnchor(e.currentTarget)}
                  >
                    <CornerDownLeft className="w-3 h-3" strokeWidth={1.75} />
                    <span>应用到笔记</span>
                    <ChevronDown className="w-3 h-3 opacity-60" strokeWidth={1.75} />
                  </Button>
                )
              )}

              {/* 3. Regenerate (keeps previous answer in < 1/N > branch history) */}
              {isLastAssistant && msg.rawPrompt && !streamingAny && (
                <Button
                  variant="plain"
                  size="xs"
                  type="button"
                  onClick={() => onRegenerate(msg.id)}
                  title="重新生成（保留历史版本可切换对比）"
                >
                  <RefreshCw className="w-3 h-3" strokeWidth={1.75} />
                  <span>重写</span>
                </Button>
              )}

              {/* 4. Overflow Menu */}
              {!streamingAny && (
                <IconButton
                  size="xs"
                  label="更多操作"
                  onClick={(e) => setMoreMenuAnchor(e.currentTarget)}
                >
                  <MoreHorizontal className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
                </IconButton>
              )}
            </div>
          )}

          {/* Contextual Follow-up Pills on Latest Completed Reply */}
          {!msg.streaming &&
            !msg.error &&
            isLastAssistant &&
            !msg.selectionTarget &&
            !streamingAny &&
            (() => {
              const followUps = suggestAiFollowUps(msg.content, { hasMultiNotes })
              if (followUps.length === 0) return null
              return (
                <div className="flex items-center flex-wrap gap-1.5 pt-1">
                  {followUps.slice(0, 3).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      data-composite-row
                      onClick={() => onRunFollowUp(f.prompt, f.label)}
                      className="mv-codex-starter inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-caption text-secondary hover:text-primary"
                    >
                      <ArrowUpRight className="w-3 h-3 text-tertiary shrink-0" strokeWidth={1.75} />
                      <span>{f.label}</span>
                    </button>
                  ))}
                </div>
              )
            })()}
        </div>

        {/* Apply-to-Note Dropdown Menu */}
        <PortalMenu
          open={Boolean(applyMenuAnchor)}
          anchorEl={applyMenuAnchor}
          align="left"
          widthClass="w-48"
          onClose={() => setApplyMenuAnchor(null)}
        >
          <MenuItem
            icon={<CornerDownLeft className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label="插入到光标处"
            onSelect={() => {
              onInsertToNote(msg.content)
              setApplyMenuAnchor(null)
            }}
          />
          {onAppendToNote && (
            <MenuItem
              icon={<ArrowDownToLine className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="追加到笔记末尾"
              onSelect={() => {
                onAppendToNote(msg.content)
                setApplyMenuAnchor(null)
              }}
            />
          )}
          {hasDiffSource && (
            <MenuItem
              icon={<FileDiff className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label={diffOpen ? '收起差异预览' : '预览差异再应用'}
              onSelect={() => {
                onToggleDiff(msg.id)
                setApplyMenuAnchor(null)
              }}
            />
          )}
          <MenuSeparator />
          <MenuItem
            icon={<FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label={noteIsLocked ? '另存为受保护笔记' : '另存为新笔记'}
            onSelect={() => {
              onSaveAsNewNote(msg.content)
              setApplyMenuAnchor(null)
            }}
          />
        </PortalMenu>

        {/* Secondary Overflow Menu */}
        <PortalMenu
          open={Boolean(moreMenuAnchor)}
          anchorEl={moreMenuAnchor}
          align="right"
          widthClass="w-48"
          onClose={() => setMoreMenuAnchor(null)}
        >
          {isLastAssistant && msg.rawPrompt && (
            <MenuItem
              icon={<ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="换模型对比重写…"
              onSelect={() => {
                const anchor = moreMenuAnchor
                setMoreMenuAnchor(null)
                if (anchor) onOpenRetryModelMenu(msg.id, anchor)
              }}
            />
          )}
          {isLastAssistant && (
            <MenuItem
              icon={<Play className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="继续生成"
              onSelect={() => {
                onContinueReply()
                setMoreMenuAnchor(null)
              }}
            />
          )}
          {msg.selectionTarget && msg.selectionText && !msg.applied && (
            <>
              <MenuSeparator />
              <MenuSection title="微调选中改写" />
              {selectionRefinements.map((ref) => (
                <MenuItem
                  key={ref.id}
                  label={ref.label}
                  onSelect={() => {
                    onRefineSelection(msg, ref)
                    setMoreMenuAnchor(null)
                  }}
                />
              ))}
            </>
          )}
          {extractedTasks.length > 0 && (
            <MenuItem
              disabled={tasksConverted || creatingReminders}
              icon={<BellPlus className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label={tasksConverted ? '已转为待办提醒' : `转为待办提醒 (${extractedTasks.length})`}
              onSelect={() => {
                onConvertTasksToReminders(msg.id, extractedTasks)
                setMoreMenuAnchor(null)
              }}
            />
          )}
          {canInsert && onAddTagAvailable && extractedTags.length > 0 && (
            <MenuItem
              disabled={tagsApplied}
              icon={<Tag className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label={tagsApplied ? '已应用推荐标签' : `添加推荐标签 (${extractedTags.length})`}
              onSelect={() => {
                onApplySuggestedTags(msg.id, extractedTags)
                setMoreMenuAnchor(null)
              }}
            />
          )}
          {!canInsert && (
            <MenuItem
              icon={<FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label={noteIsLocked ? '另存为受保护笔记' : '另存为新笔记'}
              onSelect={() => {
                onSaveAsNewNote(msg.content)
                setMoreMenuAnchor(null)
              }}
            />
          )}
          <MenuSeparator />
          <MenuItem
            danger
            icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label="删除此条回复"
            onSelect={() => {
              onDeleteMessage(msg.id)
              setMoreMenuAnchor(null)
            }}
          />
        </PortalMenu>
      </article>
    )
  }
)
AiMessageItem.displayName = 'AiMessageItem'

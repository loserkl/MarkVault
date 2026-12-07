import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Loader2, AlignVerticalJustifyCenter, BellPlus, Check, Focus, Maximize2, Minimize2, Target } from 'lucide-react'
import { readingMinutes as calculateReadingMinutes } from '../../utils/reading'
import { FocusTimerPill } from './FocusTimerPill'
import { usePref } from '../../utils/prefs'
import { useToast, Tooltip } from '../../ui'
import { usePresence } from '../../hooks/usePresence'

interface EditorFooterProps {
  focusMode?: boolean
  onToggleFocus?: () => void
  syncControl?: React.ReactNode
  noteId: string
  wordCount: number
  contentMd?: string
  saving: boolean
  saveFailed: boolean
  onRetrySave: () => void
  sidebarCollapsed?: boolean
  typewriterMode?: boolean
  paragraphFocus?: boolean
  onToggleSidebar?: () => void
  onToggleTypewriter?: () => void
  onToggleParagraphFocus?: () => void
  onOpenNoteReminder?: () => void
}

const GOAL_OPTIONS = [0, 500, 1000, 2000, 3000]

export const EditorFooter: React.FC<EditorFooterProps> = React.memo(
  ({
    focusMode = false,
    onToggleFocus,
    syncControl,
    noteId,
    wordCount,
    contentMd = '',
    saving,
    saveFailed,
    onRetrySave,
    sidebarCollapsed,
    typewriterMode = false,
    paragraphFocus = false,
    onToggleSidebar,
    onToggleTypewriter,
    onToggleParagraphFocus,
    onOpenNoteReminder
  }) => {
    const [statsOpen, setStatsOpen] = useState(false)
    const statsPresence = usePresence(statsOpen, 145)
    const [wordGoal, setWordGoal] = usePref(`goal:${noteId}`)
    const [goalReached, setGoalReached] = usePref(`goalReached:${noteId}`)
    const [selectedWords, setSelectedWords] = useState(0)
    const toast = useToast()
    useEffect(() => {
      const onSelection = () => {
        const selection = document.getSelection()
        const element = selection?.anchorNode?.parentElement
        const text = element?.closest('.mv-rich-prosemirror, .markdown-preview, .cm-content') ? selection?.toString().trim() ?? '' : ''
        const cjk = text.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g)?.length ?? 0
        const latin = text.replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g, ' ').trim().split(/\s+/).filter(Boolean).length
        setSelectedWords(cjk + latin)
      }
      document.addEventListener('selectionchange', onSelection)
      return () => document.removeEventListener('selectionchange', onSelection)
    }, [noteId])
    const popRef = useRef<HTMLDivElement | null>(null)

    const readingMinutes = calculateReadingMinutes(wordCount)
    const goalPct = wordGoal > 0 ? Math.min(100, Math.round((wordCount / wordGoal) * 100)) : 0

    useEffect(() => {
      if (wordGoal > 0 && wordCount >= wordGoal && !goalReached) {
        setGoalReached(true)
        toast({ kind: 'success', message: '🎉 达成今日写作目标' })
      }
    }, [wordGoal, wordCount, goalReached, setGoalReached, toast])

    // Compute fine-grained stats ONLY when user opens the popover (zero typing overhead!)
    const detailStats = useMemo(() => {
      if (!statsPresence.present) return null
      const cjkCount = (contentMd.match(/[\u4e00-\u9fff]/g) || []).length
      const enWordCount = (contentMd.match(/[A-Za-z0-9_'-]+/g) || []).length
      const lines = contentMd ? contentMd.split('\n').length : 0
      const paragraphs = contentMd
        ? contentMd
            .split(/\n\s*\n/)
            .map((p) => p.trim())
            .filter(Boolean).length
        : 0
      const charsNoSpace = contentMd.replace(/\s+/g, '').length
      return { cjkCount, enWordCount, lines, paragraphs, charsNoSpace }
    }, [statsPresence.present, contentMd])

    useEffect(() => {
      if (!statsOpen) return
      const onDown = (e: MouseEvent) => {
        if (popRef.current && !popRef.current.contains(e.target as Node)) {
          setStatsOpen(false)
        }
      }
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setStatsOpen(false)
      }
      window.addEventListener('mousedown', onDown)
      window.addEventListener('keydown', onKey)
      return () => {
        window.removeEventListener('mousedown', onDown)
        window.removeEventListener('keydown', onKey)
      }
    }, [statsOpen])

    const handleSelectGoal = (g: number) => {
      setWordGoal(g)
    }

    return (
      <footer className="mv-editor-footer relative shrink-0 gap-2 px-3 flex items-center justify-between text-caption text-tertiary select-none">
        {/* Left: Clickable Word Stats + Writing Goal Progress */}
        <div ref={popRef} className="mv-footer-stats relative flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setStatsOpen((v) => !v)}
            aria-label="查看详细字数统计与写作目标"
            className={`inline-flex items-center gap-2 px-2 py-1 -ml-2 rounded-lg transition-all duration-150 active:scale-[0.98] tabular-nums ${
              statsOpen
                ? 'bg-subtle text-primary'
                : 'hover:bg-subtle hover:text-primary'
            }`}
          >
            <span className="font-medium text-secondary">{selectedWords > 0 ? `已选 ${selectedWords.toLocaleString()} 字 / 共 ` : ''}{wordCount.toLocaleString()} 字</span>
            <span className="mv-footer-reading opacity-45">·</span>
            <span className="mv-footer-reading whitespace-nowrap">约 {readingMinutes} 分钟阅读</span>
            {wordGoal > 0 && (
              <>
                <span className="opacity-45">·</span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="mv-goal-ring" role="progressbar" aria-label="写作目标完成度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={goalPct} style={{ '--goal-progress': `${goalPct}%` } as React.CSSProperties} />
                  <span className={goalPct >= 100 ? 'text-success font-medium' : 'text-accent font-medium'}>
                    {goalPct}%
                  </span>
                </span>
              </>
            )}
          </button>

          {statsPresence.present && detailStats && (
            <div
              className={`absolute bottom-10 left-0 z-50 w-[268px] p-3.5 rounded-2xl mv-glass border border-separator-strong ring-1 ring-black/[0.04] dark:ring-white/[0.07] space-y-3 ${
                statsPresence.phase === 'closing'
                  ? 'mv-animate-out pointer-events-none'
                  : 'mv-animate-in'
              }`}
            >
              <div className="flex items-center justify-between text-caption font-semibold text-primary">
                <span>文档统计</span>
                <span className="text-tertiary font-normal">
                  约 {readingMinutes} 分钟读完
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-caption">
                <div className="px-2.5 py-2 rounded-lg bg-subtle/60 border border-separator/60 flex items-center justify-between">
                  <span className="text-tertiary">中文字数</span>
                  <span className="text-primary font-semibold tabular-nums">
                    {detailStats.cjkCount.toLocaleString()}
                  </span>
                </div>
                <div className="px-2.5 py-2 rounded-lg bg-subtle/60 border border-separator/60 flex items-center justify-between">
                  <span className="text-tertiary">英文词数</span>
                  <span className="text-primary font-semibold tabular-nums">
                    {detailStats.enWordCount.toLocaleString()}
                  </span>
                </div>
                <div className="px-2.5 py-2 rounded-lg bg-subtle/60 border border-separator/60 flex items-center justify-between">
                  <span className="text-tertiary">段落数</span>
                  <span className="text-primary font-semibold tabular-nums">
                    {detailStats.paragraphs}
                  </span>
                </div>
                <div className="px-2.5 py-2 rounded-lg bg-subtle/60 border border-separator/60 flex items-center justify-between">
                  <span className="text-tertiary">总行数</span>
                  <span className="text-primary font-semibold tabular-nums">{detailStats.lines}</span>
                </div>
              </div>

              <div className="pt-2.5 border-t border-separator space-y-2">
                <div className="flex items-center justify-between text-caption">
                  <span className="inline-flex items-center gap-1.5 font-medium text-secondary">
                    <Target className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                    <span>写作字数目标</span>
                  </span>
                  {wordGoal > 0 && (
                    <span className="tabular-nums text-accent font-semibold">
                      {wordCount}/{wordGoal}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 flex-wrap">
                  {GOAL_OPTIONS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => handleSelectGoal(g)}
                      className={`px-2.5 py-1 rounded-lg text-caption transition-all duration-150 active:scale-95 tabular-nums ${
                        wordGoal === g
                          ? 'bg-accent text-on-accent font-medium shadow-sm'
                          : 'bg-subtle text-secondary hover:bg-subtle-hover hover:text-primary'
                      }`}
                    >
                      {g === 0 ? '无目标' : `${g}`}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right: Active Writing Aids + Quick Reminder + Focus Mode + Save Status */}
        <div className="mv-editor-footer-actions flex min-w-0 shrink-0 items-center gap-1.5">
          {!focusMode && typewriterMode && onToggleTypewriter && (
            <button
              type="button"
              onClick={onToggleTypewriter}
              aria-label="关闭打字机滚动"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-accent-soft text-accent font-medium ring-1 ring-accent/20 transition-all duration-150 active:scale-[0.97]"
            >
              <AlignVerticalJustifyCenter className="w-3 h-3" strokeWidth={1.75} />
              <span className="mv-footer-action-label hidden md:inline">打字机</span>
            </button>
          )}
          {!focusMode && paragraphFocus && onToggleParagraphFocus && (
            <button
              type="button"
              onClick={onToggleParagraphFocus}
              aria-label="关闭段落聚焦"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-accent-soft text-accent font-medium ring-1 ring-accent/20 transition-all duration-150 active:scale-[0.97]"
            >
              <Focus className="w-3 h-3" strokeWidth={1.75} />
              <span className="mv-footer-action-label hidden md:inline">段落聚焦</span>
            </button>
          )}
          {!focusMode && onOpenNoteReminder && (
            <button
              type="button"
              onClick={onOpenNoteReminder}
              aria-label="为当前笔记设置提醒"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-subtle hover:text-primary transition-all duration-150 active:scale-[0.97]"
            >
              <BellPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span className="mv-footer-action-label hidden sm:inline">设提醒</span>
            </button>
          )}
          {!focusMode && onToggleFocus && (
            <Tooltip label="专注模式" shortcut="Mod+Shift+Enter">
              <button type="button" aria-label="进入专注模式" className="mv-keyboard-focus inline-flex h-6 items-center gap-1 rounded-md px-1.5 hover:bg-subtle" onClick={onToggleFocus}>
                <Maximize2 size={13}/><span className="mv-footer-action-label hidden sm:inline">专注</span>
              </button>
            </Tooltip>
          )}
          <FocusTimerPill />
          {!focusMode && syncControl}
          {!focusMode && <>
          <span className="w-px h-3.5 bg-separator mx-0.5" />

          <div className="inline-flex items-center gap-1.5 pl-0.5">
            {saving ? (
              <Loader2 size={12} className="animate-spin text-warning shrink-0" aria-hidden="true" />
            ) : saveFailed ? (
              <AlertTriangle className="w-3 h-3 text-danger" aria-hidden="true" />
            ) : (
              <Check className="w-3 h-3 text-success" aria-hidden="true" />
            )}
            {saveFailed && !saving ? (
              <button type="button" onClick={onRetrySave} className="text-danger hover:underline">
                保存失败，重试
              </button>
            ) : (
              <span className={saving ? 'text-secondary font-medium' : ''}>
                {saving ? '保存中…' : '已保存'}
              </span>
            )}
          </div>
          </>}
        </div>
      </footer>
    )
  }
)
EditorFooter.displayName = 'EditorFooter'

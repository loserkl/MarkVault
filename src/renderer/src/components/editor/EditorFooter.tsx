import { Button } from '../../ui'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Loader2, AlignVerticalJustifyCenter, BellPlus, Check, Focus, Maximize2, Target } from 'lucide-react'
import { readingMinutes as calculateReadingMinutes } from '../../utils/reading'
import { FocusTimerPill } from './FocusTimerPill'
import { usePref } from '../../utils/prefs'
import { useToast, Tooltip } from '../../ui'
import { usePresence } from '../../hooks/usePresence'
import { shortcut } from '../../data/shortcuts'

interface EditorFooterProps {
  focusMode?: boolean
  onToggleFocus?: () => void
  syncControl?: React.ReactNode
  noteId: string
  wordCount: number
  contentMd?: string
  getContentMd?: () => string
  saving: boolean
  saveFailed: boolean
  onRetrySave: () => void
  typewriterMode?: boolean
  paragraphFocus?: boolean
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
    getContentMd,
    saving,
    saveFailed,
    onRetrySave,
    typewriterMode = false,
    paragraphFocus = false,
    onToggleTypewriter,
    onToggleParagraphFocus,
    onOpenNoteReminder
  }) => {
    const [statsOpen, setStatsOpen] = useState(false)
    const statsPresence = usePresence(statsOpen, 145)
    const [wordGoal, setWordGoal] = usePref(`goal:${noteId}`)
    const [goalReached, setGoalReached] = usePref(`goalReached:${noteId}`)
    const [selectedWords, setSelectedWords] = useState(0)
    const selectedWordsRef = useRef(0)
    selectedWordsRef.current = selectedWords
    const toast = useToast()
    useEffect(() => {
      let timer: number | null = null
      let pointerDown = false
      const computeSelectedWords = () => {
        const cur = document.getSelection()
        if (!cur || cur.isCollapsed) {
          if (selectedWordsRef.current !== 0) setSelectedWords(0)
          return
        }
        const element = cur.anchorNode?.parentElement
        const text = element?.closest('.mv-rich-prosemirror, .markdown-preview, .cm-content')
          ? cur.toString().trim()
          : ''
        if (!text) {
          if (selectedWordsRef.current !== 0) setSelectedWords(0)
          return
        }
        const cjk = text.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g)?.length ?? 0
        const latin = text
          .replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g, ' ')
          .trim()
          .split(/\s+/)
          .filter(Boolean).length
        const next = cjk + latin
        if (next !== selectedWordsRef.current) setSelectedWords(next)
      }
      const onPointerDown = () => {
        pointerDown = true
        if (timer !== null) {
          window.clearTimeout(timer)
          timer = null
        }
      }
      const onPointerUp = () => {
        if (!pointerDown) return
        pointerDown = false
        if (timer !== null) window.clearTimeout(timer)
        timer = window.setTimeout(() => {
          timer = null
          computeSelectedWords()
        }, 40)
      }
      const onSelection = () => {
        // Never run cur.toString() layout/text extraction mid-drag!
        if (pointerDown) return
        const selection = document.getSelection()
        if (!selection || selection.isCollapsed) {
          if (timer !== null) {
            window.clearTimeout(timer)
            timer = null
          }
          if (selectedWordsRef.current !== 0) setSelectedWords(0)
          return
        }
        if (timer !== null) window.clearTimeout(timer)
        timer = window.setTimeout(() => {
          timer = null
          computeSelectedWords()
        }, 150)
      }
      window.addEventListener('pointerdown', onPointerDown, { passive: true })
      window.addEventListener('pointerup', onPointerUp, { passive: true })
      document.addEventListener('selectionchange', onSelection)
      return () => {
        if (timer !== null) window.clearTimeout(timer)
        window.removeEventListener('pointerdown', onPointerDown)
        window.removeEventListener('pointerup', onPointerUp)
        document.removeEventListener('selectionchange', onSelection)
      }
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
      if (!statsPresence.present) {
        return null
      }
      const md = getContentMd ? getContentMd() : contentMd
      const cjkCount = (md.match(/[\u4e00-\u9fff]/g) || []).length
      const enWordCount = (md.match(/[A-Za-z0-9_'-]+/g) || []).length
      const lines = md ? md.split('\n').length : 0
      const paragraphs = md
        ? md
            .split(/\n\s*\n/)
            .map((p) => p.trim())
            .filter(Boolean).length
        : 0
      const charsNoSpace = md.replace(/\s+/g, '').length
      return { cjkCount, enWordCount, lines, paragraphs, charsNoSpace }
    }, [statsPresence.present, contentMd, getContentMd, wordCount])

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
          <Button variant="plain" size="xs"
            type="button"
            pressed={statsOpen}
            onClick={() => setStatsOpen((v) => !v)}
            aria-label="查看详细字数统计与写作目标"
            className="-ml-1.5 px-2 tabular-nums"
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
          </Button>

          {statsPresence.present && detailStats && (
            <div
              className={`absolute bottom-10 left-0 z-editor-popover w-[268px] p-3.5 rounded-xl mv-glass border border-separator-strong space-y-3 ${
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
                    <Button
                      variant={wordGoal === g ? 'primary' : 'secondary'}
                      size="xs"
                      key={g}
                      type="button"
                      onClick={() => handleSelectGoal(g)}
                      className="px-2.5 tabular-nums"
                    >
                      {g === 0 ? '无目标' : `${g}`}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right: Active Writing Aids + Quick Reminder + Focus Mode + Save Status */}
        <div className="mv-editor-footer-actions flex min-w-0 shrink-0 items-center gap-1">
          {!focusMode && typewriterMode && onToggleTypewriter && (
            <Tooltip label="关闭打字机滚动" side="top">
              <Button variant="plain" size="xs"
                type="button"
                pressed
                onClick={onToggleTypewriter}
                aria-label="关闭打字机滚动"
              >
                <AlignVerticalJustifyCenter className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span className="mv-footer-action-label">打字机</span>
              </Button>
            </Tooltip>
          )}
          {!focusMode && paragraphFocus && onToggleParagraphFocus && (
            <Tooltip label="关闭段落聚焦" side="top">
              <Button variant="plain" size="xs"
                type="button"
                pressed
                onClick={onToggleParagraphFocus}
                aria-label="关闭段落聚焦"
              >
                <Focus className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span className="mv-footer-action-label">段落聚焦</span>
              </Button>
            </Tooltip>
          )}
          {!focusMode && onOpenNoteReminder && (
            <Tooltip label="为当前笔记设置提醒" side="top">
              <Button variant="plain" size="xs"
                type="button"
                onClick={onOpenNoteReminder}
                aria-label="为当前笔记设置提醒"
              >
                <BellPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span className="mv-footer-action-label">设提醒</span>
              </Button>
            </Tooltip>
          )}
          {!focusMode && onToggleFocus && (
            <Tooltip label="专注模式" shortcut={shortcut('focus')} side="top">
              <Button variant="plain" size="xs" type="button" aria-label="进入专注模式" onClick={onToggleFocus}>
                <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} /><span className="mv-footer-action-label">专注</span>
              </Button>
            </Tooltip>
          )}
          <FocusTimerPill />
          {!focusMode && syncControl}
          {!focusMode && <>
          <span className="w-px h-3.5 bg-separator mx-0.5 shrink-0" />

          <div
            className="inline-flex h-5 w-[72px] shrink-0 items-center justify-start gap-1.5 pl-0.5 whitespace-nowrap"
            aria-live="polite"
          >
            {saving ? (
              <Loader2 className="w-3 h-3 animate-spin text-warning shrink-0" aria-hidden="true" />
            ) : saveFailed ? (
              <AlertTriangle className="w-3 h-3 text-danger shrink-0" aria-hidden="true" />
            ) : (
              <Check className="w-3 h-3 text-success shrink-0" aria-hidden="true" />
            )}
            {saveFailed && !saving ? (
              <Button
                variant="link"
                size="xs"
                type="button"
                className="h-5 px-0 text-caption leading-none whitespace-nowrap"
                onClick={onRetrySave}
              >
                重试保存
              </Button>
            ) : (
              <span className={`truncate leading-none ${saving ? 'text-secondary' : ''}`}>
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

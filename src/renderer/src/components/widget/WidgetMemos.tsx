// 保存闪念后把焦点送回输入框，便于连续记录；支持拖拽排序与一键移到最前。
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpToLine, Copy, CalendarDays, BellPlus, GripVertical, Sparkles } from 'lucide-react'
import type { DailyMemoEntry, DailySummary } from '@shared/types'
import { Button, Card, EmptyState, FilterChip, Icon, IconButton, TextArea } from '../../ui'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import type { WidgetController } from './useWidget'
import type { ReminderDraft } from './WidgetTodos'
import {
  dropEdgeAtPointerY,
  moveIndexToFront,
  reorderArrayByIndex,
  type WidgetDropEdge
} from './widgetOrder'

const MEMO_DRAG_MIME = 'application/x-markvault-widget-memo'

export function WidgetMemos({
  controller,
  openDraft,
  text,
  setText,
  saving,
  setSaving
}: {
  controller: WidgetController
  openDraft: (draft: ReminderDraft) => void
  text: string
  setText: React.Dispatch<React.SetStateAction<string>>
  saving: boolean
  setSaving: (saving: boolean) => void
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  const listScrollRef = useRef<HTMLDivElement>(null)
  const refocusAfterSave = useRef(false)
  const savingRef = useRef(false)
  const compositionEndAtRef = useRef(0)
  const dragRef = useRef<{ index: number; memos: DailyMemoEntry[] } | null>(null)
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null)
  const [dropTarget, setDropTarget] = useState<{ index: number; edge: WidgetDropEdge } | null>(null)
  const reorderChainRef = useRef<Promise<void>>(Promise.resolve())
  const appliedSources = useRef(new WeakMap<DailyMemoEntry[], NonNullable<DailySummary['memoSource']>>())
  const reorderInFlightRef = useRef(0)
  const reorderAbortedRef = useRef(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])
  useEffect(() => {
    if (!saving && refocusAfterSave.current) {
      refocusAfterSave.current = false
      input.current?.focus()
    }
  }, [saving])
  const { summary, vaultPath, reload, applyOptimisticMemos, run, report, toast, openToday } = controller
  const memos = summary?.memos ?? []
  const memosRef = useRef<DailyMemoEntry[]>(memos)
  memosRef.current = memos
  const dateKey = summary?.dateKey
  const memoSource = summary?.memoSource

  const clearDrag = useCallback(() => {
    dragRef.current = null
    setDraggedIndex(null)
    setDropTarget(null)
  }, [])

  const commitMemoOrder = useCallback(
    (nextMemos: DailyMemoEntry[], orderedIndices: number[], scrollToTop = false) => {
      if (!vaultPath || !memoSource) {
        void reload(0)
        return
      }
      const before = memosRef.current
      memosRef.current = nextMemos
      applyOptimisticMemos(() => nextMemos)
      if (scrollToTop) {
        window.requestAnimationFrame(() => {
          listScrollRef.current
            ?.querySelector<HTMLElement>('[data-memo-index="0"]')
            ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        })
      }

      reorderInFlightRef.current++
      reorderChainRef.current = reorderChainRef.current
        .catch(() => undefined)
        .then(async () => {
          try {
            if (!reorderAbortedRef.current) {
              // Rapid moves are relative to the preceding optimistic list, not the last reload.
              const expected = appliedSources.current.get(before) ?? memoSource
              const result = await window.api.reorderDailyMemos(orderedIndices, dateKey, vaultPath, expected)
              if (!result) throw new Error('日记内容已变化')
              appliedSources.current.set(nextMemos, { id: result.note.id, contentHash: result.note.contentHash })
            }
          } catch (error) {
            reorderAbortedRef.current = true
            report('调整闪念顺序', error)
          } finally {
            reorderInFlightRef.current--
            if (reorderInFlightRef.current === 0) {
              reorderAbortedRef.current = false
              await reload(0)
            }
          }
        })
    },
    [applyOptimisticMemos, dateKey, memoSource, reload, report, vaultPath]
  )

  const handleMoveMemoToFront = useCallback(
    (index: number) => {
      const result = moveIndexToFront(memosRef.current, index)
      if (result) commitMemoOrder(result.items, result.indices, true)
    },
    [commitMemoOrder]
  )

  const save = async () => {
    if (!text.trim() || saving || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      await window.api.appendDailyMemo(text.trim(), undefined, vaultPath ?? undefined)
      setText('')
      await reload()
      toast({ kind: 'success', message: '已追加到今日日记' })
      refocusAfterSave.current = true
    } catch (error) {
      report('保存闪念', error)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }
  const canDragMemos = memos.length >= 2 && !saving
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="shrink-0 px-3 pt-3 pb-2 border-b border-separator">
        <Card className="mv-widget-capture">
          <TextArea
            ref={input}
            rows={2}
            className="resize-none"
            aria-label="记录闪念"
            placeholder="记下一条闪念…"
            value={text}
            disabled={saving}
            onChange={(event) => setText(event.target.value)}
            onCompositionEnd={() => {
              compositionEndAtRef.current = performance.now()
            }}
            onKeyDown={(event) => {
              if (
                event.repeat ||
                event.nativeEvent.isComposing ||
                event.keyCode === 229 ||
                performance.now() - compositionEndAtRef.current < 90 ||
                event.key !== 'Enter' ||
                event.shiftKey
              ) {
                return
              }
              event.preventDefault()
              void save()
            }}
          />
          <div className="flex flex-wrap items-center gap-1 mt-2">
            {(
              [
                { label: '灵感', prefix: '💡 ' },
                { label: '会议', prefix: '📝 会议：' },
                { label: '进展', prefix: '✅ 进展：' },
                { label: '备忘', prefix: '📌 ' }
              ] as const
            ).map((item, _, list) => {
              const active = text.startsWith(item.prefix)
              return (
                <FilterChip
                  key={item.label}
                  active={active}
                  disabled={saving}
                  onClick={() => {
                    setText((value) => {
                      const matched = list.find((p) => value.startsWith(p.prefix))
                      const stripped = matched ? value.slice(matched.prefix.length) : value
                      return matched?.prefix === item.prefix ? stripped : item.prefix + stripped
                    })
                    input.current?.focus()
                  }}
                >
                  {item.label}
                </FilterChip>
              )
            })}
            <Button className="ml-auto" variant="primary" data-guide-target="save-memo" loading={saving} disabled={!text.trim()} onClick={() => void save()}>
              记录
            </Button>
          </div>
        </Card>
      </div>
      <div ref={listScrollRef} className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-3 py-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-footnote font-semibold text-secondary truncate">今天的闪念</h3>
            <p className="text-caption text-tertiary truncate">
              与主软件共用 · 日常日记 / {summary?.title ?? '今日日记'}
            </p>
          </div>
          <Button variant="link" className="shrink-0" onClick={() => void openToday()}>
            打开日记
          </Button>
        </div>
        {!memos.length ? (
          <EmptyState
            compact
            icon={<Icon as={Sparkles} size="lg" />}
            title="记下第一条闪念"
            description="回车记录，Shift + 回车换行"
          />
        ) : (
          <div className="space-y-1.5">
            {memos.map((memo, index) => (
                <div
                  key={`${memo.time}-${index}-${memo.text.slice(0, 24)}`}
                  data-memo-index={index}
                  data-widget-drag-item={canDragMemos ? 'true' : undefined}
                  data-widget-dragging={draggedIndex === index ? 'true' : undefined}
                  data-widget-drop-edge={dropTarget?.index === index ? dropTarget.edge : undefined}
                  draggable={canDragMemos}
                  onDragStart={(event) => {
                    if (!canDragMemos) {
                      event.preventDefault()
                      return
                    }
                    const pressedControl = document
                      .elementFromPoint(event.clientX, event.clientY)
                      ?.closest('[data-no-drag="true"], button, input, textarea')
                    if (pressedControl && event.currentTarget.contains(pressedControl)) {
                      event.preventDefault()
                      return
                    }
                    event.dataTransfer.setData(MEMO_DRAG_MIME, String(index))
                    event.dataTransfer.effectAllowed = 'move'
                    dragRef.current = { index, memos }
                    setDraggedIndex(index)
                  }}
                  onDragOver={(event) => {
                    const drag = dragRef.current
                    if (!canDragMemos || !drag || drag.index === index) return
                    event.preventDefault()
                    event.stopPropagation()
                    event.dataTransfer.dropEffect = 'move'
                    const edge = dropEdgeAtPointerY(event.currentTarget.getBoundingClientRect(), event.clientY)
                    setDropTarget((prev) =>
                      prev?.index === index && prev.edge === edge ? prev : { index, edge }
                    )
                  }}
                  onDragLeave={(event) => {
                    if (!dragRef.current || event.currentTarget.contains(event.relatedTarget as Node | null)) return
                    setDropTarget((prev) => (prev?.index === index ? null : prev))
                  }}
                  onDrop={(event) => {
                    const drag = dragRef.current
                    if (!canDragMemos || !drag || event.dataTransfer.getData(MEMO_DRAG_MIME) !== String(drag.index)) return
                    event.preventDefault()
                    event.stopPropagation()
                    const edge = dropEdgeAtPointerY(event.currentTarget.getBoundingClientRect(), event.clientY)
                    clearDrag()
                    if (drag.memos !== memosRef.current) {
                      report('调整闪念顺序', new Error('闪念列表已刷新'))
                      return
                    }
                    const result = reorderArrayByIndex(drag.memos, drag.index, index, edge)
                    if (result) commitMemoOrder(result.items, result.indices)
                  }}
                  onDragEnd={clearDrag}
                  className="group relative space-y-1 p-2.5 rounded-md border border-separator bg-window transition-colors hover:border-separator-strong"
                >
                  <div className="flex items-center justify-between gap-2 h-6">
                    <div className="flex items-center gap-1 min-w-0">
                      {canDragMemos && (
                        <span
                          className="flex h-6 w-3.5 -ml-1 shrink-0 items-center justify-center text-tertiary/30 group-hover:text-secondary transition-colors"
                          aria-hidden="true"
                          title="拖动调整顺序"
                        >
                          <GripVertical size={13} strokeWidth={1.75} />
                        </span>
                      )}
                      <span className="text-caption tabular-nums text-tertiary leading-none">{memo.time}</span>
                    </div>
                    <div data-no-drag="true" className="flex shrink-0 items-center gap-0.5">
                      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                        <IconButton
                          size="xs"
                          label="复制闪念"
                          onClick={() =>
                            void run(
                              '复制闪念',
                              async () => {
                                const ok = await copyTextToClipboard(memo.text)
                                if (!ok) throw new Error('复制失败')
                              },
                              '已复制'
                            )
                          }
                        >
                          <Icon as={Copy} size="sm" />
                        </IconButton>
                        <IconButton size="xs" label="在日记中打开" onClick={() => void openToday()}>
                          <Icon as={CalendarDays} size="sm" />
                        </IconButton>
                        <IconButton
                          size="xs"
                          label="设为提醒"
                          onClick={() => {
                            const title = memo.text.split('\n', 1)[0]
                            openDraft({
                              title: title.slice(0, 80),
                              detail: title !== memo.text || title.length > 80 ? memo.text : undefined,
                              remindAt: Date.now() + 30 * 60_000
                            })
                          }}
                        >
                          <Icon as={BellPlus} size="sm" />
                        </IconButton>
                      </div>
                      {index > 0 && (
                        <>
                          <span
                            className="h-3.5 w-px bg-separator/80 mx-0.5 opacity-0 transition-opacity duration-[var(--mv-dur-fast)] group-hover:opacity-100 group-focus-within:opacity-100"
                            aria-hidden="true"
                          />
                          <IconButton
                            size="xs"
                            label="移到最前"
                            disabled={saving}
                            className="mv-widget-move-top transition-colors"
                            onClick={(event) => {
                              event.stopPropagation()
                              handleMoveMemoToFront(index)
                            }}
                          >
                            <Icon as={ArrowUpToLine} size="sm" />
                          </IconButton>
                        </>
                      )}
                    </div>
                  </div>
                  <p className="min-w-0 text-body whitespace-pre-wrap break-words">{memo.text}</p>
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  )
}

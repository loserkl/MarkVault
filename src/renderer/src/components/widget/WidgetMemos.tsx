// 保存闪念后把焦点送回输入框，便于连续记录。
import React, { useEffect, useRef } from 'react'
import { Copy, CalendarDays, BellPlus, Sparkles } from 'lucide-react'
import { Button, Card, EmptyState, FilterChip, Icon, IconButton, TextArea } from '../../ui'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import type { WidgetController } from './useWidget'
import type { ReminderDraft } from './WidgetTodos'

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
  const refocusAfterSave = useRef(false)
  const savingRef = useRef(false)
  const compositionEndAtRef = useRef(0)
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
  const { summary, vaultPath, reload, run, report, toast, openToday } = controller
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
  const memos = summary?.memos ?? []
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
      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-3 py-3 space-y-3">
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
                  key={`${memo.time}-${memos.length - index}`}
                  className="group space-y-1 p-2.5 rounded-md border border-separator bg-window transition-colors hover:border-separator-strong"
                >
                  <div className="flex items-center justify-between gap-2 min-h-5">
                    <span className="text-caption tabular-nums text-tertiary">{memo.time}</span>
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

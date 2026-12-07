import React, { useRef, useState } from 'react'
import { Copy, CalendarDays, BellPlus, Sparkles } from 'lucide-react'
import { Button, Card, EmptyState, FilterChip, Icon, IconButton, TextArea } from '../../ui'
import type { WidgetController } from './useWidget'
import type { ReminderDraft } from './WidgetTodos'

export function WidgetMemos({
  controller,
  openDraft
}: {
  controller: WidgetController
  openDraft: (draft: ReminderDraft) => void
}) {
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const { summary, reload, run, report, toast, openToday } = controller
  const save = async () => {
    if (!text.trim() || saving) return
    setSaving(true)
    try {
      await window.api.appendDailyMemo(text.trim())
      setText('')
      await reload()
      toast({ kind: 'success', message: '已追加到今日日记' })
    } catch (error) {
      report('保存闪念', error)
    } finally {
      setSaving(false)
    }
  }
  const memos = summary?.memos ?? []
  return (
    <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-3 py-2 space-y-3">
      <Card className="mv-widget-capture p-2.5">
        <TextArea
          ref={input}
          autoGrow
          rows={2}
          aria-label="记录闪念"
          placeholder="记下一条闪念…"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.key !== 'Enter' || event.shiftKey) return
            event.preventDefault()
            void save()
          }}
        />
        <div className="flex flex-wrap gap-1 mt-1">
          {[
            { label: '灵感', prefix: '💡 ' },
            { label: '会议', prefix: '📝 会议：' },
            { label: '进展', prefix: '✅ 进展：' },
            { label: '备忘', prefix: '📌 ' }
          ].map((item) => (
            <FilterChip
              key={item.label}
              onClick={() => {
                setText((value) => item.prefix + value)
                input.current?.focus()
              }}
            >
              {item.label}
            </FilterChip>
          ))}
        </div>
        <div className="flex justify-end mt-1">
          <Button variant="primary" loading={saving} disabled={!text.trim()} onClick={() => void save()}>
            追加到今日日记
          </Button>
        </div>
      </Card>
      <div className="flex items-center justify-between">
        <h3 className="text-footnote font-semibold text-secondary">今天的闪念</h3>
        <Button variant="link" onClick={() => void openToday()}>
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
          {memos
            .slice()
            .reverse()
            .map((memo, index) => (
              <div
                key={`${memo.time}-${index}`}
                className="group flex items-start gap-2 p-2.5 rounded-lg bg-elevated border border-separator"
              >
                <span className="text-caption tabular-nums text-tertiary pt-0.5">{memo.time}</span>
                <p className="min-w-0 flex-1 text-body whitespace-pre-line break-words">{memo.text}</p>
                <div className="flex shrink-0 gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
                  <IconButton
                    size="xs"
                    label="复制闪念"
                    onClick={() =>
                      void run('复制闪念', () => navigator.clipboard.writeText(memo.text), '已复制')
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
                    onClick={() =>
                      openDraft({ title: memo.text.slice(0, 80), remindAt: Date.now() + 30 * 60000 })
                    }
                  >
                    <Icon as={BellPlus} size="sm" />
                  </IconButton>
                </div>
              </div>
            ))}
        </div>
      )}
    </div>
  )
}

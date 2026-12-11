// 便签草稿保存在本机，转成笔记时才写入仓库。
import { useEffect, useMemo, useRef, useState } from 'react'
import { CheckSquare, Clock, Eraser, Plus, StickyNote, Trash2 } from 'lucide-react'
import { Button, IconButton } from '../../ui'
import { SplitPane } from './SplitPane'
import {
  PaneHeader,
  PasteClipboardButton,
  TextResultActions,
  useCopyFeedback,
  useUndoableClear,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  type WorkbenchToolProps
} from './WorkbenchLayout'

interface ScratchPadItem {
  id: string
  title: string
  content: string
  updatedAt: number
}

const STORAGE_KEY = 'mv:everyday:scratch-notes:v1'

function loadPads(): ScratchPadItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as ScratchPadItem[]
      if (Array.isArray(parsed) && parsed.length > 0) return parsed
    }
  } catch {
    // ignore storage errors
  }
  return [
    {
      id: 'pad-default',
      title: '今日便签',
      content: '',
      updatedAt: Date.now()
    }
  ]
}

function formatStamp(ts: number): string {
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

export default function ScratchNoteTool(tool: WorkbenchToolProps) {
  const [pads, setPads] = useState<ScratchPadItem[]>(() => loadPads())
  const [activeId, setActiveId] = useState<string>(() => loadPads()[0]?.id ?? 'pad-default')
  const [savedAt, setSavedAt] = useState<number>(Date.now())
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const activePad = useMemo(
    () => pads.find((p) => p.id === activeId) ?? pads[0],
    [pads, activeId]
  )

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(pads.slice(0, 30)))
        setSavedAt(Date.now())
      } catch {
        // ignore quota errors
      }
    }, 250)
    return () => window.clearTimeout(timer)
  }, [pads])

  const updateActiveContent = (nextContent: string) => {
    const firstLine =
      nextContent
        .split(/\r?\n/)
        .map((l) => l.replace(/^#+\s*/, '').trim())
        .find(Boolean)
        ?.slice(0, 18) || '未命名便签'
    setPads((prev) =>
      prev.map((p) =>
        p.id === activePad.id
          ? { ...p, content: nextContent, title: firstLine, updatedAt: Date.now() }
          : p
      )
    )
  }

  const addPad = () => {
    const next: ScratchPadItem = {
      id: `pad-${Date.now().toString(36)}`,
      title: `便签 ${pads.length + 1}`,
      content: '',
      updatedAt: Date.now()
    }
    setPads((prev) => [next, ...prev].slice(0, 30))
    setActiveId(next.id)
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const deletePad = (id: string) => {
    if (pads.length <= 1) {
      updateActiveContent('')
      return
    }
    const nextList = pads.filter((p) => p.id !== id)
    setPads(nextList)
    if (activePad.id === id) {
      setActiveId(nextList[0].id)
    }
  }

  const insertSnippet = (snippet: string) => {
    const el = textareaRef.current
    const cur = activePad.content
    if (!el) {
      updateActiveContent(cur ? `${cur}\n${snippet}` : snippet)
      return
    }
    const start = el.selectionStart
    const end = el.selectionEnd
    const next = `${cur.slice(0, start)}${snippet}${cur.slice(end)}`
    updateActiveContent(next)
    requestAnimationFrame(() => {
      el.focus()
      el.selectionStart = el.selectionEnd = start + snippet.length
    })
  }

  const { copyText } = useCopyFeedback(tool.onToast)
  const { clearWithUndo, undoButton } = useUndoableClear(
    activePad?.content ?? '',
    updateActiveContent,
    tool.onToast
  )

  const stats = useMemo(() => {
    const text = activePad?.content ?? ''
    const chars = text.replace(/\s/g, '').length
    const lines = text ? text.split(/\r?\n/).length : 0
    return { chars, lines }
  }, [activePad?.content])

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="随手记"
      subtitle="多页临时便签，本地自动保存，可转正式笔记"
      icon={<StickyNote className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onCopyResult={() => {
        if (activePad?.content) void copyText(activePad.content, 'pad', '已复制当前便签')
      }}
      toolbar={
        <div className="w-full flex flex-wrap items-center gap-2">
          <Button
            size="xs"
            variant="primary"
            icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={addPad}
          >
            新建便签
          </Button>
          <Button
            size="xs"
            variant="secondary"
            icon={<Clock className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => insertSnippet(`[${formatStamp(Date.now())}] `)}
          >
            插入时间
          </Button>
          <Button
            size="xs"
            variant="secondary"
            icon={<CheckSquare className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => insertSnippet('- [ ] ')}
          >
            插入待办
          </Button>
          <div className="ml-auto flex items-center gap-1">
            <PasteClipboardButton
              label="粘贴追加"
              title="将剪贴板内容粘贴到当前光标位置"
              onPaste={(text) => insertSnippet(text)}
              onToast={tool.onToast}
            />
            {undoButton}
            <Button
              size="xs"
              variant="plain"
              icon={<Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />}
              disabled={!activePad?.content}
              onClick={clearWithUndo}
            >
              清空当前页
            </Button>
          </div>
        </div>
      }
      statusBar={
        <span>
          {stats.chars} 字 · {stats.lines} 行 · 本机已自动保存 ({formatStamp(savedAt)})
        </span>
      }
      actions={
        <TextResultActions
          text={activePad?.content ?? ''}
          title={activePad?.title || '随手记'}
          tool={tool}
          language=""
          disabled={!activePad?.content.trim()}
          copyLabel="复制内容"
        />
      }
    >
      <SplitPane
        storageKey="mv:split:scratch-note"
        defaultRatio={28}
        minRatio={20}
        maxRatio={45}
        first={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-sidebar/30">
            <PaneHeader title="便签列表" badge={`${pads.length} 页`} />
            <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-2 space-y-1">
              {pads.map((pad) => {
                const isActive = pad.id === activePad.id
                return (
                  <div
                    key={pad.id}
                    onClick={() => setActiveId(pad.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setActiveId(pad.id)
                      }
                    }}
                    className={`group flex items-start justify-between gap-2 px-2.5 py-2 rounded-lg cursor-pointer border transition-colors ${
                      isActive
                        ? 'bg-window border-accent/40 shadow-xs text-primary'
                        : 'border-transparent hover:bg-hover/60 text-secondary'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-footnote font-medium truncate">{pad.title}</div>
                      <div className="text-caption text-tertiary truncate mt-0.5">
                        {formatStamp(pad.updatedAt)} · {pad.content.replace(/\s/g, '').length} 字
                      </div>
                    </div>
                    <IconButton
                      size="xs"
                      label={pads.length > 1 ? '删除便签' : '清空内容'}
                      danger
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100"
                      onClick={(e) => {
                        e.stopPropagation()
                        deletePad(pad.id)
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  </div>
                )
              })}
            </div>
          </div>
        }
        second={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-window">
            <PaneHeader title={activePad?.title || '便签'} badge={`${stats.chars} 字`} />
            <textarea
              ref={textareaRef}
              value={activePad?.content ?? ''}
              onChange={(e) => updateActiveContent(e.target.value)}
              placeholder="想到什么记什么，支持 Markdown 待办、临时单号、电话号码或会议片段，关闭窗口不会丢失…"
              className={`${workbenchFlushEditorClass} font-sans text-body leading-relaxed`}
            />
          </div>
        }
      />
    </WorkbenchLayout>
  )
}

// 链接和待办共用输入区，各自按 Markdown 结构提取，支持出处分组定位与原文安全勾选。
import { useDeferredValue, useMemo, useRef, useState, type ReactNode } from 'react'
import { CheckCircle2, ChevronDown, ChevronRight, Link2, ListTodo } from 'lucide-react'
import {
  extractLocatedMarkdownTasks,
  groupMarkdownLinksWithProvenance,
  toggleLocatedMarkdownTask
} from '@shared/waveCBuiltinHelpers'
import { Button, SegmentedControl } from '../../ui'
import {
  collectMarkdownLinks,
  collectMarkdownTasks,
  formatCollectedLinks,
  formatCollectedTasks,
  MARKDOWN_EXTRACT_INPUT_LIMIT,
  type LinkOutput,
  type TaskFilter
} from '../../utils/markdownExtract'
import { SplitPane } from './SplitPane'
import {
  PaneHeader,
  PasteClipboardButton,
  TextResultActions,
  useCopyFeedback,
  useUndoableClear,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  useInitialToolText,
  type WorkbenchToolProps
} from './WorkbenchLayout'

interface ExtractionConfig<Item, Mode extends string> {
  title: string
  subtitle: string
  noteTitle: string
  icon: ReactNode
  example: string
  placeholder: string
  optionLabel: string
  options: [{ value: Mode; label: string }, ...Array<{ value: Mode; label: string }>]
  parse: (input: string) => Item[]
  format: (items: Item[], mode: Mode) => { text: string; status: string }
}

const linkConfig: ExtractionConfig<ReturnType<typeof collectMarkdownLinks>[number], LinkOutput> = {
  title: '链接提取',
  subtitle: '从正文提取网页链接，保留标题并自动去重',
  noteTitle: '链接清单',
  icon: <Link2 className="w-4 h-4 text-accent" strokeWidth={1.75} />,
  example: '入门：https://example.com/guide。\n\n[完整指南](https://example.com/guide)\n[更新记录](https://example.com/releases)',
  placeholder: '粘贴含有 HTTP 或 HTTPS 链接的正文',
  optionLabel: '输出格式',
  options: [
    { value: 'markdown', label: 'Markdown' },
    { value: 'url', label: '纯网址' }
  ],
  parse: collectMarkdownLinks,
  format: (links, mode) => ({
    text: formatCollectedLinks(links, mode),
    status: links.length ? '已提取 ' + links.length + ' 条链接' : '未找到网页链接'
  })
}

const taskConfig: ExtractionConfig<ReturnType<typeof collectMarkdownTasks>[number], TaskFilter> = {
  title: '待办筛选',
  subtitle: '从 Markdown 按完成状态筛选待办并生成清单',
  noteTitle: '待办清单',
  icon: <ListTodo className="w-4 h-4 text-accent" strokeWidth={1.75} />,
  example: '## 本周行动项\n\n- [ ] 补充项目文档\n- [x] 审阅设计稿\n- [ ] 准备下周例会',
  placeholder: '粘贴包含 - [ ] 或 - [x] 任务项的 Markdown',
  optionLabel: '完成状态',
  options: [
    { value: 'all', label: '全部' },
    { value: 'open', label: '待完成' },
    { value: 'completed', label: '已完成' }
  ],
  parse: collectMarkdownTasks,
  format: (tasks, mode) => {
    const { text, completed, shown } = formatCollectedTasks(tasks, mode)
    const status = tasks.length
      ? '已筛出 ' + shown + ' 项 · 待完成 ' + (tasks.length - completed) + ' · 已完成 ' + completed
      : '未找到 Markdown 待办'
    return { text, status }
  }
}

function ExtractionWorkbench<Item, Mode extends string>({
  tool,
  config
}: {
  tool: WorkbenchToolProps
  config: ExtractionConfig<Item, Mode>
}) {
  const [source, setSource] = useState('')
  const [linkedNoteId, setLinkedNoteId] = useState<string | null>(() =>
    tool.invocationContext?.mode === 'workspace' && tool.initialText
      ? tool.invocationContext.sourceNoteId ?? null
      : null
  )
  const [expandedUrls, setExpandedUrls] = useState<Set<string>>(() => new Set())
  const [includeLinkProvenance, setIncludeLinkProvenance] = useState(false)
  const [togglingLine, setTogglingLine] = useState<number | null>(null)
  const sourceRef = useRef<HTMLTextAreaElement | null>(null)
  useInitialToolText(tool.initialText, (txt) => {
    setSource(txt)
    setLinkedNoteId(
      tool.invocationContext?.mode === 'workspace' ? tool.invocationContext.sourceNoteId ?? null : null
    )
  })
  const setUnlinkedSource = (next: string) => {
    setSource(next)
    setLinkedNoteId(null)
  }
  const [mode, setMode] = useState(config.options[0].value)
  const deferredSource = useDeferredValue(source)
  const oversized = source.length > MARKDOWN_EXTRACT_INPUT_LIMIT
  const pending = source !== deferredSource
  const isLinkTool = tool.pluginId === 'builtin.link-extract'

  const groupedLinks = useMemo(
    () => (isLinkTool && !oversized && deferredSource.trim() ? groupMarkdownLinksWithProvenance(deferredSource) : []),
    [isLinkTool, oversized, deferredSource]
  )
  const locatedTasks = useMemo(
    () => (!isLinkTool && !oversized && deferredSource.trim() ? extractLocatedMarkdownTasks(deferredSource) : []),
    [isLinkTool, oversized, deferredSource]
  )

  const items = useMemo(() => {
    if (deferredSource.length > MARKDOWN_EXTRACT_INPUT_LIMIT || !deferredSource.trim()) return null
    return config.parse(deferredSource)
  }, [config, deferredSource])
  const result = useMemo(() => {
    if (!items) return null
    if (isLinkTool && includeLinkProvenance && groupedLinks.length > 0) {
      const lines = groupedLinks.map((g) => {
        const occs = g.occurrences.map((o) => `  - 「${o.title}」· ${o.heading}（第 ${o.lineNo} 行）`)
        return `- [${g.primaryTitle}](${g.url})（共 ${g.occurrences.length} 处）\n${occs.join('\n')}`
      })
      return { text: lines.join('\n'), status: `已按网址分组 ${groupedLinks.length} 组（带章节出处）` }
    }
    return config.format(items, mode)
  }, [config, items, mode, isLinkTool, includeLinkProvenance, groupedLinks])

  const jumpToInputLine = (lineNo: number) => {
    const el = sourceRef.current
    if (!el) return
    const lines = el.value.split('\n')
    const idx = Math.max(0, Math.min(lines.length - 1, lineNo - 1))
    let start = 0
    for (let i = 0; i < idx; i++) start += lines[i].length + 1
    el.focus()
    el.setSelectionRange(start, start + lines[idx].length)
  }

  const handleToggleTaskInOrigin = async (lineNo: number, expectedRawLine: string, expectedHeading: string) => {
    if (togglingLine !== null) return
    setTogglingLine(lineNo)
    try {
      // First toggle inside the local source text with strict line + heading verification
      const localRes = toggleLocatedMarkdownTask(source, lineNo, expectedRawLine, expectedHeading)
      if (!localRes.ok) {
        tool.onToast(localRes.error, 'error')
        return
      }
      if (linkedNoteId) {
        try {
          const liveNote = await window.api.getNote(linkedNoteId)
          if (!liveNote || liveNote.isLocked) {
            tool.onToast('原笔记不存在或已锁定，请先解锁后再回写', 'error')
            return
          }
          const noteRes = toggleLocatedMarkdownTask(liveNote.contentMd, lineNo, expectedRawLine, expectedHeading)
          if (!noteRes.ok) {
            tool.onToast(noteRes.error, 'error')
            return
          }
          await window.api.updateNote(linkedNoteId, { contentMd: noteRes.nextMarkdown })
          setSource(noteRes.nextMarkdown)
          tool.onToast(`已在原笔记中将第 ${lineNo} 行标记为${noteRes.nextChecked ? '已完成' : '待完成'}`, 'success')
          return
        } catch (err) {
          tool.onToast(err instanceof Error ? err.message : '回写原笔记失败', 'error')
          return
        }
      }
      setSource(localRes.nextMarkdown)
      tool.onToast(`已更新第 ${lineNo} 行待办状态（粘贴文本模式）`, 'success')
    } finally {
      setTogglingLine(null)
    }
  }
  const output = source && !oversized ? result?.text ?? '' : ''
  let status = result?.status
  if (oversized) status = '输入超过 12 万字符，请缩短后再提取'
  else if (pending) status = '正在更新结果…'

  const { clearWithUndo, undoButton } = useUndoableClear(source, setUnlinkedSource, tool.onToast)
  const { copyText } = useCopyFeedback(tool.onToast)
  const copyResult = output && !pending ? () => void copyText(output) : undefined

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title={config.title}
      subtitle={config.subtitle}
      icon={config.icon}
      onCopyResult={copyResult}
      toolbar={
        <>
          <PasteClipboardButton size="sm" onPaste={setUnlinkedSource} onToast={tool.onToast} variant="secondary" />
          <SegmentedControl
            size="sm"
            label={config.optionLabel}
            value={mode}
            options={config.options}
            onChange={setMode}
          />
          {isLinkTool && (
            <Button
              size="sm"
              variant={includeLinkProvenance ? 'primary' : 'secondary'}
              onClick={() => setIncludeLinkProvenance((v) => !v)}
            >
              导出带出处
            </Button>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            {undoButton}
            <Button size="sm" variant="plain" onClick={() => setSource(config.example)}>示例</Button>
            <Button size="sm" variant="plain" disabled={!source} onClick={clearWithUndo}>清空</Button>
          </div>
        </>
      }
      statusBar={<span role="status" className={`truncate ${oversized ? 'text-danger' : ''}`}>{status}</span>}
      actions={
        <TextResultActions
          text={output}
          title={config.noteTitle}
          tool={tool}
          language=""
          disabled={pending}
          compact
        />
      }
    >
      <WorkbenchErrorBanner error={oversized ? '输入超过 12 万字符，请缩短后再提取' : ''} />
      <SplitPane
        storageKey={'mv:split:' + tool.pluginId}
        first={
          <div className="flex min-h-0 flex-1 flex-col">
            <PaneHeader title="原文" />
            <textarea
              ref={sourceRef}
              aria-label="原文"
              className={workbenchFlushEditorClass}
              placeholder={config.placeholder}
              spellCheck={false}
              value={source}
              onChange={(event) => {
                setSource(event.target.value)
                setLinkedNoteId(null)
              }}
            />
          </div>
        }
        second={
          <div className="flex min-h-0 flex-1 flex-col">
            <PaneHeader title={config.noteTitle} />
            {isLinkTool && groupedLinks.length > 0 && (
              <div className="shrink-0 max-h-44 overflow-y-auto mv-thin-scroll border-b border-separator/70 bg-list/30 px-3 py-2 space-y-1.5 text-caption">
                {groupedLinks.map((group) => {
                  const open = expandedUrls.has(group.url)
                  return (
                    <div key={group.url} className="rounded-md border border-separator/60 bg-window px-2 py-1.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <Button
                          size="xs"
                          variant="plain"
                          onClick={() =>
                            setExpandedUrls((prev) => {
                              const next = new Set(prev)
                              if (next.has(group.url)) next.delete(group.url)
                              else next.add(group.url)
                              return next
                            })
                          }
                          className="min-w-0 flex-1 justify-start"
                        >
                          {open ? <ChevronDown className="w-3 h-3 shrink-0" strokeWidth={2} /> : <ChevronRight className="w-3 h-3 shrink-0" strokeWidth={2} />}
                          <span className="truncate font-medium text-primary">{group.primaryTitle}</span>
                        </Button>
                        <span className="px-1.5 py-0.5 rounded-full bg-subtle text-secondary shrink-0 tabular-nums">
                          {group.occurrences.length} 处引用
                        </span>
                      </div>
                      {open && (
                        <div className="pl-4 space-y-1">
                          {group.occurrences.map((occ, idx) => (
                            <div key={idx} className="flex items-center justify-between gap-2 text-secondary">
                              <span className="truncate">
                                「{occ.title}」 · {occ.heading} · L{occ.lineNo}
                              </span>
                              <Button size="xs" variant="secondary" onClick={() => jumpToInputLine(occ.lineNo)}>
                                定位 L{occ.lineNo}
                              </Button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
            {!isLinkTool && locatedTasks.length > 0 && (
              <div className="shrink-0 max-h-48 overflow-y-auto mv-thin-scroll border-b border-separator/70 bg-list/30 px-3 py-2 space-y-1 text-caption">
                {locatedTasks
                  .filter((t) => mode === 'all' || (mode === 'open' ? !t.checked : t.checked))
                  .map((t) => (
                    <div
                      key={`${t.lineNo}-${t.rawLine}`}
                      className="rounded-md border border-separator/60 bg-window px-2.5 py-1.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className={`truncate font-medium ${t.checked ? 'line-through text-tertiary' : 'text-primary'}`}>
                          {t.text}
                        </div>
                        <div className="text-tertiary truncate">
                          {t.heading} · 第 {t.lineNo} 行
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button size="xs" variant="plain" onClick={() => jumpToInputLine(t.lineNo)}>
                          L{t.lineNo}
                        </Button>
                        <Button
                          size="xs"
                          variant={t.checked ? 'secondary' : 'primary'}
                          disabled={togglingLine === t.lineNo}
                          icon={<CheckCircle2 className="w-3 h-3" strokeWidth={1.75} />}
                          onClick={() => void handleToggleTaskInOrigin(t.lineNo, t.rawLine, t.heading)}
                        >
                          {linkedNoteId ? (t.checked ? '在原文取消' : '在原文完成') : t.checked ? '标为未完' : '标为完成'}
                        </Button>
                      </div>
                    </div>
                  ))}
              </div>
            )}
            <textarea
              aria-label={config.noteTitle}
              className={workbenchFlushEditorClass}
              readOnly
              value={output}
            />
          </div>
        }
      />
    </WorkbenchLayout>
  )
}

export default function MarkdownExtractTool(tool: WorkbenchToolProps) {
  return tool.pluginId === 'builtin.link-extract'
    ? <ExtractionWorkbench key="links" tool={tool} config={linkConfig} />
    : <ExtractionWorkbench key="tasks" tool={tool} config={taskConfig} />
}

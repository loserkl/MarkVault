// 链接和待办共用输入区，各自按 Markdown 结构提取。
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react'
import { Link2, ListTodo } from 'lucide-react'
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
  useInitialToolText(tool.initialText, setSource)
  const [mode, setMode] = useState(config.options[0].value)
  const deferredSource = useDeferredValue(source)
  const oversized = source.length > MARKDOWN_EXTRACT_INPUT_LIMIT
  const pending = source !== deferredSource
  const items = useMemo(() => {
    if (deferredSource.length > MARKDOWN_EXTRACT_INPUT_LIMIT || !deferredSource.trim()) return null
    return config.parse(deferredSource)
  }, [config, deferredSource])
  const result = useMemo(() => items ? config.format(items, mode) : null, [config, items, mode])
  const output = source && !oversized ? result?.text ?? '' : ''
  let status = result?.status
  if (oversized) status = '输入超过 12 万字符，请缩短后再提取'
  else if (pending) status = '正在更新结果…'

  const { clearWithUndo, undoButton } = useUndoableClear(source, setSource, tool.onToast)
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
          <PasteClipboardButton size="sm" onPaste={setSource} onToast={tool.onToast} variant="secondary" />
          <SegmentedControl
            size="sm"
            label={config.optionLabel}
            value={mode}
            options={config.options}
            onChange={setMode}
          />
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
              aria-label="原文"
              className={workbenchFlushEditorClass}
              placeholder={config.placeholder}
              spellCheck={false}
              value={source}
              onChange={(event) => setSource(event.target.value)}
            />
          </div>
        }
        second={
          <div className="flex min-h-0 flex-1 flex-col">
            <PaneHeader title={config.noteTitle} />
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

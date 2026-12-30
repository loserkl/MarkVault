import { useMemo, useState } from 'react'
import { ArrowLeft, ChevronRight, Copy, FileText, X } from 'lucide-react'
import {
  CLIPBOARD_MERGE_SEPARATOR_OPTIONS,
  clipboardTransforms,
  getClipboardMergeSeparatorOption,
  mergeClipboardText,
  privacySuggestions,
  resolveClipboardMergeSeparator,
  type ClipboardMergeSeparatorKey
} from '@shared/clipboardEnhanced'
import type { BackgroundClipboardEntry, ClipboardPrivacyConfig, PluginHandoffPayload } from '@shared/workbenchTypes'
import { Button, DropdownSelect, IconButton, MenuItem, MenuSeparator, Popover, Switch, TextField } from '../../ui'
import { formatWorkbenchError, type WorkbenchToolProps } from './WorkbenchLayout'

type Item = BackgroundClipboardEntry

export function ClipboardPrivacyPanel({ privacy, change }: {
  privacy: ClipboardPrivacyConfig
  change: (privacy: ClipboardPrivacyConfig) => void
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const ignored = privacy.ignoredApps
  function toggle(app: string) {
    change({ ...privacy, ignoredApps: ignored.includes(app) ? ignored.filter(i => i !== app) : [...ignored, app] })
  }
  return <div className="text-footnote">
    <button
      type="button"
      data-composite-row
      aria-expanded={open}
      onClick={() => setOpen((v) => !v)}
      className="mv-keyboard-focus w-full px-2 py-1.5 rounded-md hover:bg-subtle flex items-center justify-between gap-2 text-footnote text-primary transition-colors select-none"
    >
      <span>隐私排除应用 · {ignored.length}</span>
      <ChevronRight className={`w-3.5 h-3.5 text-tertiary transition-transform ${open ? 'rotate-90' : ''}`} strokeWidth={1.75} />
    </button>
    {open && <div className="px-2 pt-1.5 pb-1 space-y-2">
      <label className="flex items-center justify-between text-caption cursor-pointer select-none">
        <span>忽略系统隐私标记</span>
        <Switch ariaLabel="忽略系统隐私标记" checked={privacy.ignoreConcealedTypes}
          onChange={ignoreConcealedTypes => change({ ...privacy, ignoreConcealedTypes })} />
      </label>
      <div className="flex flex-wrap gap-1">
        {[...new Set([...privacySuggestions, ...ignored])].map(app =>
          <Button key={app} pressed={ignored.includes(app)} variant="plain" size="xs" className="max-w-full"
            onClick={() => toggle(app)}><span className="truncate">{app}</span></Button>)}
      </div>
      <form className="flex items-center gap-1.5" onSubmit={e => {
        e.preventDefault()
        if (name.trim() && !ignored.includes(name.trim())) toggle(name.trim())
        setName('')
      }}>
        <TextField controlSize="sm" className="flex-1" maxLength={120} placeholder="应用名称" value={name} onChange={e => setName(e.target.value)} />
        <Button size="sm" type="submit" disabled={!name.trim() || ignored.length >= 100}>添加</Button>
      </form>
      <p className="text-caption text-tertiary">按复制时检测到的前台应用匹配。切换应用可能影响识别。</p>
    </div>}
  </div>
}

export function ClipboardMergeBar({
  items,
  ids,
  visibleTextIds,
  separator,
  onSeparatorChange,
  customSeparator,
  onCustomSeparatorChange,
  dedupe,
  onDedupeChange,
  isStandalone,
  onPasteMerged,
  onToggleSelectAllVisible,
  tool,
  finish
}: {
  items: Item[]
  ids: string[]
  visibleTextIds: string[]
  separator: ClipboardMergeSeparatorKey
  onSeparatorChange: (next: ClipboardMergeSeparatorKey) => void
  customSeparator: string
  onCustomSeparatorChange: (next: string) => void
  dedupe: boolean
  onDedupeChange: (next: boolean) => void
  isStandalone: boolean
  onPasteMerged?: (anchorId: string, mergedText: string) => Promise<boolean>
  onToggleSelectAllVisible: () => void
  tool: WorkbenchToolProps
  finish: () => void
}) {
  const [busyAction, setBusyAction] = useState<'copy' | 'note' | 'paste' | null>(null)
  const resolvedSeparator = useMemo(
    () => resolveClipboardMergeSeparator(separator, customSeparator),
    [separator, customSeparator]
  )
  const separatorOption = getClipboardMergeSeparatorOption(separator)
  const text = useMemo(
    () => mergeClipboardText(items, ids, resolvedSeparator, dedupe),
    [items, ids, resolvedSeparator, dedupe]
  )
  const anchorId = useMemo(
    () => ids.find((id) => items.some((item) => item.id === id && item.kind === 'text')) ?? null,
    [ids, items]
  )
  const allVisibleSelected =
    visibleTextIds.length > 0 && visibleTextIds.every((id) => ids.includes(id))
  const previewText = useMemo(() => {
    if (!text) return '点击左侧勾选框按顺序选择文本，图片和文件不参与合并'
    return text.slice(0, 180).replace(/\n\n/g, ' ↵↵ ').replace(/\n/g, ' ↵ ').replace(/\t/g, ' ⇥ ')
  }, [text])

  async function send(action: 'copy' | 'note' | 'paste') {
    if (busyAction || !text) return
    setBusyAction(action)
    try {
      if (action === 'note') {
        if ((await tool.onInsertToNote(text)) === false) return
      } else if (action === 'paste') {
        if (!anchorId || !onPasteMerged) return
        const ok = await onPasteMerged(anchorId, text)
        if (!ok) return
      } else {
        if (!(await window.api.copyClipboardSelection(text))) throw new Error('合并复制失败')
        tool.onToast(`已合并复制 ${ids.length} 条（${separatorOption.shortLabel}）`, 'success')
      }
      finish()
    } catch (err) {
      tool.onToast(formatWorkbenchError(err), 'error')
    } finally {
      setBusyAction(null)
    }
  }

  return (
    <div className="shrink-0 space-y-2 border-t border-separator bg-elevated px-2.5 py-2 text-caption">
      <div className="flex items-center gap-1.5">
        <DropdownSelect
          size="xs"
          className="w-24 shrink-0"
          menuWidthClass="w-40"
          ariaLabel="勾选拼接分隔符"
          value={separator}
          onChange={(next) => onSeparatorChange(next as ClipboardMergeSeparatorKey)}
          options={CLIPBOARD_MERGE_SEPARATOR_OPTIONS.map((opt) => ({
            label: opt.shortLabel,
            value: opt.value
          }))}
        />
        {separator === 'custom' && (
          <TextField
            aria-label="自定义分隔符"
            className="w-24 h-6 px-2 text-caption shrink-0"
            controlSize="sm"
            placeholder="如 \n---\n"
            value={customSeparator}
            maxLength={50}
            onChange={(e) => onCustomSeparatorChange(e.target.value)}
          />
        )}
        <span className="ml-auto text-secondary">去重</span>
        <Switch ariaLabel="合并去重" checked={dedupe} onChange={onDedupeChange} />
        <IconButton label="清空并退出勾选" onClick={finish} size="xs">
          <X size={13} strokeWidth={1.75} />
        </IconButton>
      </div>
      <div className="truncate text-secondary" title={text ? text.slice(0, 500) : undefined}>
        {previewText}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="mr-auto flex items-center gap-1">
          <span className="tabular-nums font-medium text-primary">已选 {ids.length} 条</span>
          {visibleTextIds.length > 0 && (
            <Button size="xs" variant="plain" onClick={onToggleSelectAllVisible}>
              {allVisibleSelected ? '取消全选' : '全选当前'}
            </Button>
          )}
        </div>
        {tool.hasActiveNote && (
          <Button
            size="xs"
            variant="secondary"
            disabled={Boolean(busyAction) || !text}
            icon={<FileText className="w-3 h-3" strokeWidth={1.75} />}
            onClick={() => void send('note')}
          >
            插入笔记
          </Button>
        )}
        <Button
          size="xs"
          variant={isStandalone ? 'secondary' : 'primary'}
          loading={busyAction === 'copy'}
          disabled={Boolean(busyAction) || !text}
          icon={<Copy className="w-3 h-3" strokeWidth={1.75} />}
          onClick={() => void send('copy')}
        >
          合并复制
        </Button>
        {isStandalone && onPasteMerged && (
          <Button
            size="xs"
            variant="primary"
            loading={busyAction === 'paste'}
            disabled={Boolean(busyAction) || !text || !anchorId}
            onClick={() => void send('paste')}
          >
            粘贴回原应用
          </Button>
        )}
      </div>
    </div>
  )
}

export function ClipboardItemActions({ item, point, tool, close, startQueue }: {
  item: Item; point: { x: number; y: number }; tool: WorkbenchToolProps; close: () => void; startQueue: () => void
}) {
  const [page, setPage] = useState<'main' | 'clean' | 'label'>('main')
  const [alias, setAlias] = useState(item.alias ?? '')
  const [tags, setTags] = useState(item.tags?.join('，') ?? '')
  const report = (error: unknown) => tool.onToast(formatWorkbenchError(error), 'error')
  const base = { id: crypto.randomUUID(), sourcePluginId: tool.pluginId, createdAt: Date.now() }
  async function copy(text: string) {
    if (!text) throw new Error('没有可复制的内容')
    if (!await window.api.copyClipboardSelection(text)) throw new Error('复制失败')
    tool.onToast('已复制', 'success')
  }
  async function readImageDataUrl() {
    if (item.kind !== 'image') return undefined
    const dataUrl = await window.api.getClipboardHistoryImage(item.id)
    if (!dataUrl) throw new Error('无法读取原图')
    return dataUrl
  }
  async function runOcrAndCopy() {
    const dataUrl = await readImageDataUrl()
    if (!dataUrl) return
    tool.onToast('正在识别文字…', 'info')
    const res = await window.api.invokePlugin({
      pluginId: 'builtin.ocr-tool',
      action: 'recognize',
      input: { dataUrl, language: 'auto' },
      copyToClipboard: true,
      recordInClipboardHistory: true
    })
    if (!res.ok) throw new Error(res.error)
    if (!res.result.text.trim()) {
      tool.onToast('未识别到文字', 'info')
      return
    }
    tool.onToast(`已识别并复制 ${res.result.charCount} 字`, 'success')
  }
  async function stashSilently() {
    const dataUrl = await readImageDataUrl()
    const res = await window.api.invokePlugin({
      pluginId: 'builtin.universal-box',
      action: 'stash',
      input: {
        itemKind: item.kind,
        title: item.alias,
        text: item.kind === 'text' ? item.value : undefined,
        dataUrl,
        filePaths: item.filePaths
      }
    })
    if (!res.ok) throw new Error(res.error)
    tool.onToast(res.result.count > 1 ? `已收入万能收纳盒（${res.result.count} 项）` : '已收入万能收纳盒', 'success')
  }
  async function sendFilesSilently() {
    if (!item.filePaths?.length) return
    const res = await window.api.invokePlugin({
      pluginId: 'builtin.file-shelf',
      action: 'add-paths',
      input: { filePaths: item.filePaths }
    })
    if (!res.ok) throw new Error(res.error)
    tool.onToast(`已送往文件中转站（${res.result.addedCount} 项）`, 'success')
  }
  async function send(id: string) {
    const dataUrl = await readImageDataUrl()
    if (id === 'pin' && dataUrl) {
      if (!await window.api.pinScreenshotImage({ dataUrl })) throw new Error('未能贴屏')
      return
    }
    let handoff: PluginHandoffPayload | undefined
    if (id === 'builtin.text-card') handoff = { ...base, kind: 'text-card-transfer', text: item.value }
    if (id === 'builtin.json-workbench') handoff = { ...base, kind: 'json-response-snippet', title: '剪贴板', jsonText: item.value }
    if (id === 'builtin.ocr-tool' && dataUrl) handoff = { ...base, kind: 'ocr-image-data', dataUrl }
    if (id === 'builtin.screenshot-beautifier' && dataUrl) handoff = { ...base, kind: 'image-beautify-transfer', dataUrl }
    if (id === 'builtin.universal-box' || id === 'builtin.file-shelf') {
      handoff = { ...base, kind: 'universal-box-stash', itemKind: item.kind, title: item.alias,
        text: item.kind === 'text' ? item.value : undefined, dataUrl: dataUrl ?? undefined, filePaths: item.filePaths }
    }
    const ok = await window.api.openPluginWindow(id, handoff ? { handoff } : { initialText: item.value })
    if (!ok) throw new Error('请先在插件中心安装并启用目标工具')
  }
  const target = (label: string, id: string) => <MenuItem label={label} onSelect={() => void send(id).catch(report)} />
  const navigate = (label: string, next: typeof page) =>
    <Button variant="plain" className="w-full justify-between" onClick={() => setPage(next)}>
      {label}<ChevronRight size={14} />
    </Button>
  return <Popover open point={point} label="剪贴板条目操作" onClose={close}>
    {page !== 'main' && <Button variant="plain" icon={<ArrowLeft size={13} />} onClick={() => setPage('main')}>返回</Button>}
    {page === 'clean' ? Object.entries(clipboardTransforms).map(([label, transform]) =>
      <MenuItem key={label} label={label} onSelect={() => {
        try { void copy(transform(item.value)).catch(report) } catch { report('无法格式化，请检查文本') }
      }} />) : page === 'label' ?
      <form className="space-y-2 p-2" onSubmit={e => {
        e.preventDefault()
        const values = tags.split(/[,，、\s]+/).filter(Boolean)
        if (values.length > 5 || values.some(v => v.length > 32)) return report('最多 5 个标签，每个不超过 32 字')
        void window.api.setClipboardLabels(item.id, alias, values).then(close).catch(report)
      }}>
        <TextField autoFocus label="速搜别名" value={alias} maxLength={80} onChange={e => setAlias(e.target.value)} />
        <TextField label="标签 · 最多 5 个" value={tags} placeholder="用逗号分隔" onChange={e => setTags(e.target.value)} />
        <Button className="w-full" type="submit" variant="primary">保存</Button>
      </form> : <>
        {navigate('标签与别名', 'label')}
        {item.kind === 'text' && <>
          {navigate('整理并复制', 'clean')}
          <MenuItem label="多选合并" onSelect={startQueue} />
          <MenuSeparator />
          {target('发往文字卡片', 'builtin.text-card')}
          {target('发往 SQL 转义', 'builtin.sql-escape')}
          {target('发往 JSON 工具', 'builtin.json-workbench')}
        </>}
        {item.kind === 'file' && item.filePaths && <>
          <MenuItem label="复制路径" onSelect={() => void copy(item.filePaths!.join('\n')).catch(report)} />
          <MenuItem label="打开所在文件夹" onSelect={() => void window.api.showItemInFolder(item.filePaths![0]).catch(report)} />
          <MenuItem label="送往文件中转站" onSelect={() => void sendFilesSilently().catch(report)} />
        </>}
        {item.kind === 'image' && <>
          {target('去美化', 'builtin.screenshot-beautifier')}
          <MenuItem label="识别文字 · OCR" onSelect={() => void runOcrAndCopy().catch(report)} />
          {target('在 OCR 中打开', 'builtin.ocr-tool')}
          {target('贴屏', 'pin')}
        </>}
        <MenuItem label="收入万能收纳盒" onSelect={() => void stashSilently().catch(report)} />
      </>}
  </Popover>
}

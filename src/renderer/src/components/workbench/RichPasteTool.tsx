// 优先读取剪贴板中的 HTML，按选项保留链接、图片和格式。
import React, { useMemo, useState } from 'react'
import { ClipboardPaste, Eraser, FileText, Sparkles } from 'lucide-react'
import { Button, Switch } from '../../ui'
import { htmlToCleanMarkdown } from '../../utils/everydayTools'
import { SplitPane } from './SplitPane'
import {
  CodeBlockViewer,
  PaneHeader,
  TextResultActions,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  useInitialToolText,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const SAMPLE_HTML = `<h2>接口联调会议纪要</h2>
<p>本次主要确认了 <strong>ERP 订单同步</strong> 与 <em>库存回传</em> 两个核心事项：</p>
<ul>
  <li>新增 <code>warehouseCode</code> 必填校验，详见 <a href="https://docs.example.com/erp">接口规范文档</a></li>
  <li>重试队列间隔调整为 <strong>30 秒</strong>，最多重试 5 次</li>
</ul>
<table>
  <tr><th>模块</th><th>负责人</th><th>截止日期</th></tr>
  <tr><td>订单同步</td><td>张工</td><td>12-15</td></tr>
  <tr><td>库存回传</td><td>李工</td><td>12-18</td></tr>
</table>`

export default function RichPasteTool(tool: WorkbenchToolProps) {
  const [rawHtml, setRawHtml] = useState(SAMPLE_HTML)
  useInitialToolText(tool.initialText, setRawHtml)
  const [keepLinks, setKeepLinks] = useState(true)
  const [keepImages, setKeepImages] = useState(true)
  const [collapseBlankLines, setCollapseBlankLines] = useState(true)
  const [stripFormatting, setStripFormatting] = useState(false)
  const [sourceKind, setSourceKind] = useState<'html' | 'plain'>('html')
  const [dismissedError, setDismissedError] = useState('')

  const result = useMemo(() => {
    if (!rawHtml.trim()) {
      return { ok: true as const, markdown: '', status: '在左侧直接 Cmd/Ctrl+V 粘贴网页或 Word 内容' }
    }
    try {
      if (sourceKind === 'plain' && !/<[a-z][\s\S]*>/i.test(rawHtml)) {
        const cleaned = rawHtml
          .replace(/\r\n?/g, '\n')
          .replace(/\u00a0/g, ' ')
          .split('\n')
          .map((l) => l.trimEnd())
          .join('\n')
          .replace(collapseBlankLines ? /\n{3,}/g : /$^/, '\n\n')
          .trim()
        return {
          ok: true as const,
          markdown: cleaned,
          status: `${cleaned ? cleaned.split('\n').length : 0} 行 · 纯文本整理`
        }
      }
      const res = htmlToCleanMarkdown(rawHtml, {
        keepLinks,
        keepImages,
        collapseBlankLines,
        stripFormatting
      })
      return { ok: true as const, ...res }
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : '转换失败',
        markdown: '',
        status: '转换失败'
      }
    }
  }, [rawHtml, sourceKind, keepLinks, keepImages, collapseBlankLines, stripFormatting])

  const errorMsg = !result.ok && result.error !== dismissedError ? result.error : ''

  const handleRichPasteEvent = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const html = e.clipboardData?.getData('text/html')
    const plain = e.clipboardData?.getData('text/plain')
    if (html && html.trim()) {
      e.preventDefault()
      setSourceKind('html')
      setRawHtml(html)
      setDismissedError('')
      tool.onToast('已捕获富文本 HTML 并转为干净 Markdown', 'success')
      return
    }
    if (plain && plain.trim()) {
      setSourceKind(/<[a-z][\s\S]*>/i.test(plain) ? 'html' : 'plain')
      setDismissedError('')
    }
  }

  const handleReadClipboard = async () => {
    try {
      if (navigator.clipboard.read) {
        const items = await navigator.clipboard.read()
        for (const item of items) {
          if (item.types.includes('text/html')) {
            const blob = await item.getType('text/html')
            const html = await blob.text()
            if (html.trim()) {
              setSourceKind('html')
              setRawHtml(html)
              setDismissedError('')
              tool.onToast('已读取富文本 HTML 并转换', 'success')
              return
            }
          }
        }
      }
      const text = await navigator.clipboard.readText()
      if (!text.trim()) {
        tool.onToast('剪贴板为空', 'info')
        return
      }
      setSourceKind(/<[a-z][\s\S]*>/i.test(text) ? 'html' : 'plain')
      setRawHtml(text)
      setDismissedError('')
      tool.onToast('已读取剪贴板文本并整理', 'success')
    } catch {
      tool.onToast('读取剪贴板失败，可直接在左侧框内按 Cmd/Ctrl+V 粘贴', 'error')
    }
  }

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="富文本转 MD"
      subtitle="粘贴网页或文档内容，自动清洗为 Markdown"
      icon={<FileText className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      toolbar={
        <div className="w-full flex flex-wrap items-center gap-3">
          <Button
            size="sm"
            variant="primary"
            icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => void handleReadClipboard()}
          >
            读取剪贴板富文本
          </Button>
          <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer whitespace-nowrap">
            <Switch checked={keepLinks} onChange={setKeepLinks} ariaLabel="保留链接" />
            <span>保留链接</span>
          </label>
          <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer whitespace-nowrap">
            <Switch checked={keepImages} onChange={setKeepImages} ariaLabel="保留图片" />
            <span>保留图片</span>
          </label>
          <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer whitespace-nowrap">
            <Switch checked={collapseBlankLines} onChange={setCollapseBlankLines} ariaLabel="合并空行" />
            <span>合并空行</span>
          </label>
          <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer whitespace-nowrap">
            <Switch checked={stripFormatting} onChange={setStripFormatting} ariaLabel="去粗斜体" />
            <span>去粗斜体</span>
          </label>
          <div className="flex items-center gap-1 ml-auto">
            <Button
              size="sm"
              variant="plain"
              icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                setSourceKind('html')
                setRawHtml(SAMPLE_HTML)
                setDismissedError('')
              }}
            >
              示例
            </Button>
            <Button
              size="sm"
              variant="plain"
              icon={<Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                setRawHtml('')
                setDismissedError('')
              }}
              disabled={!rawHtml}
            >
              清空
            </Button>
          </div>
        </div>
      }
      statusBar={<span className="truncate">{result.ok ? result.status : result.error}</span>}
      actions={
        <TextResultActions
          compact
          text={result.ok ? result.markdown : ''}
          title="富文本转换笔记"
          tool={tool}
          language=""
          disabled={!result.ok || !result.markdown}
          copyLabel="复制 Markdown"
        />
      }
    >
      <WorkbenchErrorBanner error={errorMsg} onDismiss={() => setDismissedError(errorMsg)} />
      <SplitPane
        storageKey="mv:split:rich-paste"
        defaultRatio={45}
        first={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <PaneHeader
              title="粘贴区（直接 Cmd/Ctrl+V）"
              badge={sourceKind === 'html' ? 'HTML' : '纯文本'}
            />
            <textarea
              value={rawHtml}
              onPaste={handleRichPasteEvent}
              onChange={(e) => {
                setRawHtml(e.target.value)
                setSourceKind(/<[a-z][\s\S]*>/i.test(e.target.value) ? 'html' : 'plain')
                setDismissedError('')
              }}
              spellCheck={false}
              placeholder="从浏览器网页、Word、飞书/钉钉复制内容后，点击这里按 Cmd/Ctrl+V 粘贴…"
              className={workbenchFlushEditorClass}
            />
          </div>
        }
        second={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-window">
            <PaneHeader
              title="Markdown 结果"
              badge={result.ok && result.markdown ? `${result.markdown.length} 字符` : undefined}
            />
            <CodeBlockViewer
              code={result.ok ? result.markdown : ''}
              language="markdown"
              wrap
              emptyText="在左侧粘贴网页或文档内容即可实时转为规范 Markdown"
            />
          </div>
        }
      />
    </WorkbenchLayout>
  )
}

// 根据 JSON 示例推断字段类型，再按所选语言生成代码。
import { useMemo, useState } from 'react'
import { Braces, ClipboardPaste, Download, Eraser, Sparkles } from 'lucide-react'
import { Button, SegmentedControl, TextField } from '../../ui'
import { generateCodeFromJson, type CodeGenTarget } from '../../utils/workbenchExtras2'
import { SplitPane } from './SplitPane'
import {
  CodeBlockViewer,
  downloadLocalFile,
  handleCodeEditorKeyDown,
  PaneHeader,
  TextResultActions,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const SAMPLE_JSON = `{
  "syn_bill_no": "HEX202612090001",
  "bill_date": "2026-12-09",
  "customer_code": "CUST001",
  "total_amount": 450.5,
  "auto_audit": false,
  "receiver": {
    "name": "张三",
    "mobile": "13800138000",
    "city": "深圳市"
  },
  "lines": [
    {
      "sku_code": "SKU10001",
      "qty": 4.0,
      "price": 80.5
    }
  ]
}`

const TARGET_LANG_MAP: Record<CodeGenTarget, string> = {
  java: 'java',
  ts: 'typescript',
  go: 'go',
  mysql: 'sql',
  python: 'python',
  markdown: 'markdown'
}

const TARGET_EXT_MAP: Record<CodeGenTarget, string> = {
  java: 'java',
  ts: 'ts',
  go: 'go',
  mysql: 'sql',
  python: 'py',
  markdown: 'md'
}

export default function CodeGenTool(tool: WorkbenchToolProps) {
  const [rawJson, setRawJson] = useState(SAMPLE_JSON)
  const [target, setTarget] = useState<CodeGenTarget>('java')
  const [rootName, setRootName] = useState('OrderSyncReq')
  const [dismissedError, setDismissedError] = useState('')

  const generated = useMemo(() => {
    if (!rawJson.trim()) return { code: '', error: '' }
    try {
      return { code: generateCodeFromJson(rawJson, target, rootName), error: '' }
    } catch (err) {
      return { code: '', error: err instanceof Error ? err.message : 'JSON 格式解析失败' }
    }
  }, [rawJson, rootName, target])

  const formatInputJson = () => {
    try {
      setRawJson(JSON.stringify(JSON.parse(rawJson), null, 2))
      tool.onToast('已格式化 JSON', 'info')
    } catch {
      tool.onToast('JSON 语法有误，无法格式化', 'error')
    }
  }

  const pasteJson = async () => {
    try {
      const txt = await navigator.clipboard.readText()
      if (!txt.trim()) {
        tool.onToast('剪贴板为空', 'info')
        return
      }
      setRawJson(txt)
      setDismissedError('')
      tool.onToast('已粘贴 JSON', 'success')
    } catch {
      tool.onToast('读取剪贴板失败', 'error')
    }
  }

  const lineCount = generated.code ? generated.code.split('\n').length : 0
  const errorMsg = generated.error && generated.error !== dismissedError ? generated.error : ''

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="JSON 转代码"
      subtitle="由 JSON 生成 Java、TS、Go、DDL 与字段表"
      icon={<Braces className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      toolbar={
        <div className="w-full flex flex-wrap items-center gap-2">
          <div className="max-w-full overflow-x-auto mv-thin-scroll">
            <SegmentedControl<CodeGenTarget>
              size="sm"
              value={target}
              onChange={setTarget}
              options={[
                { value: 'java', label: 'Java DTO' },
                { value: 'ts', label: 'TypeScript' },
                { value: 'go', label: 'Go Struct' },
                { value: 'mysql', label: 'MySQL DDL' },
                { value: 'python', label: 'Python' },
                { value: 'markdown', label: '接口文档表' }
              ]}
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="shrink-0 whitespace-nowrap text-caption text-secondary">类名 / 表名</span>
            <TextField
              controlSize="sm"
              value={rootName}
              onChange={(e) => setRootName(e.target.value)}
              placeholder="OrderSyncReq"
              className="w-40 font-mono"
            />
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="primary"
              icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void pasteJson()}
            >
              粘贴 JSON
            </Button>
            <Button size="sm" variant="secondary" onClick={formatInputJson} disabled={!rawJson.trim()}>
              美化输入
            </Button>
            <Button
              size="sm"
              variant="plain"
              icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                setRawJson(SAMPLE_JSON)
                setDismissedError('')
              }}
            >
              示例
            </Button>
            <Button
              size="sm"
              variant="plain"
              icon={<Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />}
              disabled={!rawJson}
              onClick={() => {
                setRawJson('')
                setDismissedError('')
              }}
            >
              清空
            </Button>
          </div>
        </div>
      }
      statusBar={
        <span className="truncate">
          {generated.error
            ? `解析失败：${generated.error}`
            : lineCount > 0
              ? `已实时生成 ${target.toUpperCase()}（${lineCount} 行）`
              : '等待输入合法 JSON'}
        </span>
      }
      actions={
        <>
          <Button
            size="sm"
            variant="secondary"
            disabled={!generated.code}
            icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() =>
              downloadLocalFile(
                new Blob([generated.code], { type: 'text/plain;charset=utf-8' }),
                `${(rootName || 'Model').trim()}.${TARGET_EXT_MAP[target]}`
              )
            }
          >
            下载文件
          </Button>
          <TextResultActions
            text={generated.code}
            title={`${rootName || 'Model'} (${target})`}
            tool={tool}
            language={target === 'markdown' ? '' : TARGET_LANG_MAP[target]}
            disabled={!generated.code}
            compact
            copyLabel="复制代码"
          />
        </>
      }
    >
      <WorkbenchErrorBanner error={errorMsg} onDismiss={() => setDismissedError(errorMsg)} />
      <SplitPane
        storageKey="mv:split:code-gen"
        defaultRatio={45}
        first={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <PaneHeader title="输入 JSON 报文" />
            <textarea
              value={rawJson}
              onChange={(e) => {
                setRawJson(e.target.value)
                setDismissedError('')
              }}
              onKeyDown={(e) => handleCodeEditorKeyDown(e, rawJson, setRawJson)}
              spellCheck={false}
              placeholder="粘贴任意 JSON 对象或数组…"
              className={workbenchFlushEditorClass}
            />
          </div>
        }
        second={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-window">
            <PaneHeader title={`生成结果 (${target.toUpperCase()})`} />
            <CodeBlockViewer
              code={generated.code}
              emptyText="// 左侧粘贴合法 JSON 后实时生成代码模型"
              language={TARGET_LANG_MAP[target]}
              className="flex-1 min-h-0"
            />
          </div>
        }
      />
    </WorkbenchLayout>
  )
}

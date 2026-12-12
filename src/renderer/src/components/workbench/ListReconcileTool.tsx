// 用清理后的值比对两侧清单，分别展示缺项和重复值。
import { useMemo, useState } from 'react'
import { ArrowLeftRight, ClipboardPaste, Eraser, GitCompare, Sparkles } from 'lucide-react'
import { Button, FilterChip, Switch } from '../../ui'
import { reconcilePastedLists } from '../../utils/everydayTools'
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

type ReconcileView = 'left' | 'right' | 'shared' | 'duplicates' | 'countDifference' | 'report'

const SAMPLE_LEFT = `SO20261201\nSO20261202\nSO20261203\nSO20261203\nSO20261204`
const SAMPLE_RIGHT = `SO20261202\nSO20261203\nSO20261205\nSO20261206`

export default function ListReconcileTool(tool: WorkbenchToolProps) {
  const [left, setLeft] = useState(SAMPLE_LEFT)
  useInitialToolText(tool.initialText, setLeft)
  const [right, setRight] = useState(SAMPLE_RIGHT)
  const [ignoreCase, setIgnoreCase] = useState(false)
  const [stripQuotes, setStripQuotes] = useState(false)
  const [view, setView] = useState<ReconcileView>('left')
  const [dismissedError, setDismissedError] = useState('')

  const result = useMemo(() => {
    if (!left.trim() && !right.trim()) {
      return { ok: true as const, empty: true, text: '', status: '请粘贴左右两份清单，每行一项', data: null }
    }
    try {
      const data = reconcilePastedLists(left, right, ignoreCase, view, stripQuotes)
      return { ok: true as const, empty: data.empty, text: data.text, status: data.status, data }
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : '核对失败',
        empty: true,
        text: '',
        status: '核对失败',
        data: null
      }
    }
  }, [left, right, ignoreCase, view, stripQuotes])

  const errorMsg = !result.ok && result.error !== dismissedError ? result.error : ''

  const pasteInto = async (side: 'left' | 'right') => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text.trim()) {
        tool.onToast('剪贴板为空', 'info')
        return
      }
      if (side === 'left') setLeft(text)
      else setRight(text)
      setDismissedError('')
      tool.onToast(`已粘贴到${side === 'left' ? '清单 A' : '清单 B'}`, 'success')
    } catch {
      tool.onToast('读取剪贴板失败', 'error')
    }
  }

  const tabs: Array<{ id: ReconcileView; label: string; count?: number }> = [
    { id: 'left', label: '仅左侧 A', count: result.data?.onlyA.length },
    { id: 'right', label: '仅右侧 B', count: result.data?.onlyB.length },
    { id: 'shared', label: '两侧共有', count: result.data?.shared.length },
    { id: 'duplicates', label: '重复项', count: result.data?.duplicates.length },
    { id: 'countDifference', label: '次数差异', count: result.data?.differentCounts.length },
    { id: 'report', label: '完整报告' }
  ]

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="清单核对"
      subtitle="两份清单快速找出漏项、交集与重复项"
      icon={<GitCompare className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      toolbar={
        <div className="w-full flex flex-wrap items-center gap-2.5">
          <Button
            size="xs"
            variant="secondary"
            icon={<ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => {
              setLeft(right)
              setRight(left)
            }}
          >
            左右互换
          </Button>
          <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer">
            <Switch checked={ignoreCase} onChange={setIgnoreCase} ariaLabel="忽略大小写" />
            <span>忽略大小写</span>
          </label>
          <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer">
            <Switch checked={stripQuotes} onChange={setStripQuotes} ariaLabel="去除首尾引号与逗号" />
            <span>清理引号/逗号</span>
          </label>
          <div className="flex items-center gap-1 ml-auto">
            <Button
              size="xs"
              variant="plain"
              icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                setLeft(SAMPLE_LEFT)
                setRight(SAMPLE_RIGHT)
                setDismissedError('')
              }}
            >
              示例
            </Button>
            <Button
              size="xs"
              variant="plain"
              icon={<Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                setLeft('')
                setRight('')
                setDismissedError('')
              }}
              disabled={!left && !right}
            >
              全部清空
            </Button>
          </div>
        </div>
      }
      statusBar={<span>{result.ok ? result.status : result.error}</span>}
      actions={
        <TextResultActions
          text={result.ok ? result.text : ''}
          title="清单核对结果"
          tool={tool}
          language="text"
          disabled={!result.ok || result.empty}
          copyLabel="复制当前分组"
        />
      }
    >
      <WorkbenchErrorBanner error={errorMsg} onDismiss={() => setDismissedError(errorMsg)} />
      <SplitPane
        storageKey="mv:split:list-reconcile"
        direction="vertical"
        defaultRatio={48}
        first={
          <SplitPane
            storageKey="mv:split:list-reconcile-inputs"
            defaultRatio={50}
            first={
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <PaneHeader
                  title="清单 A（基准/左侧）"
                  badge={result.data ? `${result.data.leftCount} 项去重` : undefined}
                  actions={
                    <>
                      <Button
                        size="xs"
                        variant="plain"
                        icon={<ClipboardPaste className="w-3 h-3" strokeWidth={1.75} />}
                        onClick={() => void pasteInto('left')}
                      >
                        粘贴
                      </Button>
                      {left && (
                        <Button size="xs" variant="plain" onClick={() => setLeft('')}>
                          清空
                        </Button>
                      )}
                    </>
                  }
                />
                <textarea
                  value={left}
                  onChange={(e) => setLeft(e.target.value)}
                  spellCheck={false}
                  placeholder="每行一项（支持直接从 Excel 单列粘贴）…"
                  className={workbenchFlushEditorClass}
                />
              </div>
            }
            second={
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <PaneHeader
                  title="清单 B（对比/右侧）"
                  badge={result.data ? `${result.data.rightCount} 项去重` : undefined}
                  actions={
                    <>
                      <Button
                        size="xs"
                        variant="plain"
                        icon={<ClipboardPaste className="w-3 h-3" strokeWidth={1.75} />}
                        onClick={() => void pasteInto('right')}
                      >
                        粘贴
                      </Button>
                      {right && (
                        <Button size="xs" variant="plain" onClick={() => setRight('')}>
                          清空
                        </Button>
                      )}
                    </>
                  }
                />
                <textarea
                  value={right}
                  onChange={(e) => setRight(e.target.value)}
                  spellCheck={false}
                  placeholder="每行一项（支持直接从 Excel 单列粘贴）…"
                  className={workbenchFlushEditorClass}
                />
              </div>
            }
          />
        }
        second={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-window">
            <PaneHeader
              title="核对结果"
              actions={
                <div className="flex items-center gap-1 flex-wrap">
                  {tabs.map((tab) => (
                    <FilterChip key={tab.id} active={view === tab.id} onClick={() => setView(tab.id)}>
                      {tab.label}
                      {tab.count !== undefined && (
                        <span className="ml-1 opacity-80 tabular-nums">({tab.count})</span>
                      )}
                    </FilterChip>
                  ))}
                </div>
              }
            />
            <CodeBlockViewer
              code={result.ok ? result.text : ''}
              language="plaintext"
              emptyText="当前分组暂无差异项"
            />
          </div>
        }
      />
    </WorkbenchLayout>
  )
}

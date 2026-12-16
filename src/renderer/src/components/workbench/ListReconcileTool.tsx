// 用清理后的值比对两侧清单，分别展示缺项和重复值。
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftRight, ClipboardPaste, Eraser, GitCompare, ListTree, Sparkles } from 'lucide-react'
import {
  analyzeListReconcileProvenance,
  buildReconcileProvenanceReport
} from '@shared/waveEBuiltinHelpers'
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

const PROVENANCE_PAGE_SIZE = 200
const MAX_INLINE_HITS_PER_SIDE = 40

export default function ListReconcileTool(tool: WorkbenchToolProps) {
  const [left, setLeft] = useState(SAMPLE_LEFT)
  useInitialToolText(tool.initialText, setLeft)
  const [right, setRight] = useState(SAMPLE_RIGHT)
  const [leftLabel, setLeftLabel] = useState('清单 A')
  const [rightLabel, setRightLabel] = useState('清单 B')
  const [ignoreCase, setIgnoreCase] = useState(false)
  const [stripQuotes, setStripQuotes] = useState(false)
  const [view, setView] = useState<ReconcileView>('left')
  const [showProvenance, setShowProvenance] = useState(false)
  const [expandedKey, setExpandedKey] = useState<string | null>(null)
  const [provenanceLimit, setProvenanceLimit] = useState(PROVENANCE_PAGE_SIZE)
  const [dismissedError, setDismissedError] = useState('')
  const leftTextareaRef = useRef<HTMLTextAreaElement>(null)
  const rightTextareaRef = useRef<HTMLTextAreaElement>(null)

  const deferredLeft = useDeferredValue(left)
  const deferredRight = useDeferredValue(right)
  const isLargeInput = left.length + right.length > 40_000
  const effectiveLeft = isLargeInput ? deferredLeft : left
  const effectiveRight = isLargeInput ? deferredRight : right

  useEffect(() => {
    setProvenanceLimit(PROVENANCE_PAGE_SIZE)
  }, [effectiveLeft, effectiveRight, ignoreCase, stripQuotes, view, showProvenance])

  // Lazy: only allocate 100k+ line provenance objects when the user actually enables "查看出处"
  const provenanceMap = useMemo(
    () => (showProvenance ? analyzeListReconcileProvenance(effectiveLeft, effectiveRight, { ignoreCase, stripQuotes }) : null),
    [showProvenance, effectiveLeft, effectiveRight, ignoreCase, stripQuotes]
  )

  // Lazy: only build full Markdown provenance report when "完整报告" tab is active
  const provenanceReport = useMemo(
    () =>
      view === 'report'
        ? buildReconcileProvenanceReport({
            leftRaw: effectiveLeft,
            rightRaw: effectiveRight,
            ignoreCase,
            stripQuotes,
            leftLabel,
            rightLabel
          })
        : '',
    [view, effectiveLeft, effectiveRight, ignoreCase, stripQuotes, leftLabel, rightLabel]
  )

  const jumpToSideLine = (side: 'left' | 'right', lineNo: number) => {
    const ta = side === 'left' ? leftTextareaRef.current : rightTextareaRef.current
    const src = side === 'left' ? left : right
    if (!ta) return
    const lines = src.split(/\r?\n/)
    let start = 0
    for (let i = 0; i < Math.min(lineNo - 1, lines.length); i++) {
      start += lines[i].length + 1
    }
    const len = lines[lineNo - 1]?.length ?? 0
    ta.focus()
    ta.setSelectionRange(start, start + len)
    ta.scrollTop = Math.max(0, (lineNo - 1) * 20 - ta.clientHeight / 3)
  }

  const result = useMemo(() => {
    if (!effectiveLeft.trim() && !effectiveRight.trim()) {
      return { ok: true as const, empty: true, text: '', status: '请粘贴左右两份清单，每行一项', data: null }
    }
    try {
      const data = reconcilePastedLists(effectiveLeft, effectiveRight, ignoreCase, view, stripQuotes)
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
  }, [effectiveLeft, effectiveRight, ignoreCase, view, stripQuotes])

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
    } catch {
      tool.onToast('读取剪贴板失败', 'error')
    }
  }

  const activeOutputText = useMemo(() => {
    if (!result.ok) return ''
    if (view === 'report') return provenanceReport
    return result.text
  }, [result.ok, result.text, view, provenanceReport])

  const provenanceRows = useMemo(() => {
    if (!provenanceMap) return []
    const all = Array.from(provenanceMap.values())
    if (view === 'left') return all.filter((i) => i.leftHits.length > 0 && i.rightHits.length === 0)
    if (view === 'right') return all.filter((i) => i.rightHits.length > 0 && i.leftHits.length === 0)
    if (view === 'shared') return all.filter((i) => i.leftHits.length > 0 && i.rightHits.length > 0)
    if (view === 'duplicates') return all.filter((i) => i.leftHits.length > 1 || i.rightHits.length > 1)
    if (view === 'countDifference') return all.filter((i) => i.leftHits.length > 0 && i.rightHits.length > 0 && i.leftHits.length !== i.rightHits.length)
    return all
  }, [provenanceMap, view])

  const tabs: Array<{ id: ReconcileView; label: string; count?: number }> = [
    { id: 'left', label: `仅左侧 (${leftLabel})`, count: result.data?.onlyA.length },
    { id: 'right', label: `仅右侧 (${rightLabel})`, count: result.data?.onlyB.length },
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
              setLeftLabel(rightLabel)
              setRightLabel(leftLabel)
            }}
          >
            左右互换
          </Button>
          <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer">
            <Switch checked={ignoreCase} onChange={setIgnoreCase} ariaLabel="忽略大小写" />
            <span>忽略大小写</span>
          </label>
          <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer">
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
      statusBar={<span className="truncate">{result.ok ? result.status : result.error}</span>}
      actions={
        <TextResultActions
          text={activeOutputText}
          title="清单核对结果"
          tool={tool}
          language={view === 'report' ? '' : 'text'}
          disabled={!result.ok || result.empty}
          compact
          copyLabel={view === 'report' ? '复制完整报告' : '复制当前分组'}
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
                  title={`${leftLabel}（基准/左侧）`}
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
                  ref={leftTextareaRef}
                  value={left}
                  onChange={(e) => setLeft(e.target.value)}
                  spellCheck={false}
                  placeholder="每行一项，支持粘贴 Excel 列"
                  className={workbenchFlushEditorClass}
                />
              </div>
            }
            second={
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <PaneHeader
                  title={`${rightLabel}（对比/右侧）`}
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
                  ref={rightTextareaRef}
                  value={right}
                  onChange={(e) => setRight(e.target.value)}
                  spellCheck={false}
                  placeholder="每行一项，支持粘贴 Excel 列"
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
              badge={tabs.find((t) => t.id === view)?.label}
              actions={
                <Button
                  size="xs"
                  variant={showProvenance ? 'primary' : 'secondary'}
                  icon={<ListTree className="w-3 h-3" strokeWidth={1.75} />}
                  onClick={() => setShowProvenance((v) => !v)}
                >
                  查看出处
                </Button>
              }
            />
            <div className="shrink-0 px-3 py-1.5 border-b border-separator/60 bg-list/30 flex items-center gap-1 flex-wrap">
              {tabs.map((tab) => (
                <FilterChip key={tab.id} active={view === tab.id} count={tab.count} onClick={() => setView(tab.id)}>
                  {tab.label}
                </FilterChip>
              ))}
            </div>
            {showProvenance ? (
              <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3 space-y-1.5">
                {provenanceRows.length === 0 ? (
                  <div className="py-10 text-center text-caption text-tertiary">当前分组暂无记录</div>
                ) : (
                  <>
                    {provenanceRows.slice(0, provenanceLimit).map((item) => {
                      const expanded = expandedKey === item.key
                      return (
                        <div key={item.key} className="rounded-lg border border-separator/70 bg-elevated/60 p-2.5 space-y-1.5 text-caption">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <code className="font-mono font-semibold text-primary break-all">{item.display}</code>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-secondary">
                                {leftLabel} ×{item.leftHits.length} · {rightLabel} ×{item.rightHits.length}
                              </span>
                              <Button
                                size="xs"
                                variant="plain"
                                onClick={() => setExpandedKey(expanded ? null : item.key)}
                              >
                                {expanded ? '收起行号' : '展开行号'}
                              </Button>
                            </div>
                          </div>
                          {expanded && (
                            <div className="pt-1 border-t border-separator/50 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-tertiary shrink-0">{leftLabel}：</span>
                                {item.leftHits.length === 0 ? (
                                  <span className="text-tertiary">未出现</span>
                                ) : (
                                  <>
                                    {item.leftHits.slice(0, MAX_INLINE_HITS_PER_SIDE).map((h) => (
                                      <Button
                                        key={`L-${h.lineNo}`}
                                        size="xs"
                                        variant="secondary"
                                        title={`原始行：${h.raw}`}
                                        onClick={() => jumpToSideLine('left', h.lineNo)}
                                      >
                                        L{h.lineNo}: {h.raw.trim()}
                                      </Button>
                                    ))}
                                    {item.leftHits.length > MAX_INLINE_HITS_PER_SIDE && (
                                      <span className="text-tertiary">
                                        … 其余 {(item.leftHits.length - MAX_INLINE_HITS_PER_SIDE).toLocaleString()} 处
                                      </span>
                                    )}
                                  </>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-tertiary shrink-0">{rightLabel}：</span>
                                {item.rightHits.length === 0 ? (
                                  <span className="text-tertiary">未出现</span>
                                ) : (
                                  <>
                                    {item.rightHits.slice(0, MAX_INLINE_HITS_PER_SIDE).map((h) => (
                                      <Button
                                        key={`R-${h.lineNo}`}
                                        size="xs"
                                        variant="secondary"
                                        title={`原始行：${h.raw}`}
                                        onClick={() => jumpToSideLine('right', h.lineNo)}
                                      >
                                        L{h.lineNo}: {h.raw.trim()}
                                      </Button>
                                    ))}
                                    {item.rightHits.length > MAX_INLINE_HITS_PER_SIDE && (
                                      <span className="text-tertiary">
                                        … 其余 {(item.rightHits.length - MAX_INLINE_HITS_PER_SIDE).toLocaleString()} 处
                                      </span>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      )
                    })}
                    {provenanceRows.length > provenanceLimit && (
                      <div className="pt-2 flex justify-center">
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() => setProvenanceLimit((n) => n + PROVENANCE_PAGE_SIZE)}
                        >
                          加载更多（已显示 {provenanceLimit.toLocaleString()} / {provenanceRows.length.toLocaleString()} 项）
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : (
              <CodeBlockViewer
                code={activeOutputText}
                language={view === 'report' ? 'markdown' : 'plaintext'}
                emptyText="当前分组暂无差异项"
              />
            )}
          </div>
        }
      />
    </WorkbenchLayout>
  )
}

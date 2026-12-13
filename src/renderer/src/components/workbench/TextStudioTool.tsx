// 批量编辑前保存文字快照，撤销时还原整次操作。
import { useDeferredValue, useMemo, useState } from 'react'
import { ClipboardPaste, Eraser, GitCompare, RotateCcw, Sparkles, Wand2 } from 'lucide-react'
import { buildTextSessionChangeSummary } from '@shared/waveEBuiltinHelpers'
import { Button, SegmentedControl, TextField } from '../../ui'
import {
  analyzeTextStats,
  applyTextBatchOp,
  wrapEachTextLine,
  type TextBatchOp
} from '../../utils/workbenchExtras'
import { SplitPane } from './SplitPane'
import {
  PaneHeader,
  TextResultActions,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  useInitialToolText,
  type WorkbenchToolProps
} from './WorkbenchLayout'

type OpGroup = 'clean' | 'case' | 'extract' | 'replace'

const SAMPLE_TEXT = `  order_no
user_id
  order_no
create_time
SKU-1002
SKU-10010
SKU-1003
联系邮箱 dev@markvault.app 或 ops@company.com
测试地址 https://markvault.app/docs 和 IP 192.168.1.25
中英文混排MarkVault支持2026离线处理`

export default function TextStudioTool(tool: WorkbenchToolProps) {
  const [text, setText] = useState(SAMPLE_TEXT)
  const [baselineText, setBaselineText] = useState(SAMPLE_TEXT)
  const [appliedOps, setAppliedOps] = useState<string[]>([])
  const [showChanges, setShowChanges] = useState(false)
  useInitialToolText(tool.initialText, (incoming) => {
    setText(incoming)
    setBaselineText(incoming)
    setAppliedOps([])
    setHistory([])
  })
  const [history, setHistory] = useState<string[]>([])
  const [group, setGroup] = useState<OpGroup>('clean')
  const [prefix, setPrefix] = useState("'")
  const [suffix, setSuffix] = useState("',")
  const [findStr, setFindStr] = useState('')
  const [replaceStr, setReplaceStr] = useState('')
  const [useRegex, setUseRegex] = useState(false)
  const [error, setError] = useState('')

  const deferredText = useDeferredValue(text)
  const stats = useMemo(() => analyzeTextStats(deferredText), [deferredText])
  const sessionChanges = useMemo(
    () => (showChanges ? buildTextSessionChangeSummary(baselineText, deferredText, appliedOps) : null),
    [showChanges, baselineText, deferredText, appliedOps]
  )

  const commit = (next: string, label: string, resetBaseline = false) => {
    setError('')
    if (next === text && !resetBaseline) {
      tool.onToast(`${label}：内容无变化`, 'info')
      return
    }
    if (resetBaseline) {
      setBaselineText(next)
      setAppliedOps([])
      setHistory([])
    } else {
      setHistory((h) => [...h.slice(-24), text])
      setAppliedOps((ops) => [...ops.slice(-24), label])
    }
    setText(next)
    tool.onToast(`已执行：${label}`, 'info')
  }

  const runOp = (op: TextBatchOp, label: string) => {
    commit(applyTextBatchOp(text, op), label)
  }

  const runUndo = () => {
    if (history.length === 0) return
    const last = history[history.length - 1]
    setHistory((prev) => prev.slice(0, -1))
    setAppliedOps((prev) => prev.slice(0, -1))
    setText(last)
  }

  const runReplace = () => {
    if (!findStr) return
    if (useRegex && text.length > 200_000) {
      setError('正则替换文本上限为 200,000 字符，请缩小文本范围或关闭正则模式')
      return
    }
    try {
      const unescapedReplace = replaceStr.replace(/\\n/g, '\n').replace(/\\t/g, '\t')
      const next = useRegex
        ? text.replace(new RegExp(findStr, 'g'), unescapedReplace)
        : text.split(findStr).join(unescapedReplace)
      commit(next, '批量替换')
    } catch (err) {
      setError(err instanceof Error ? err.message : '正则表达式无效')
    }
  }

  const pasteText = async () => {
    try {
      const clip = await navigator.clipboard.readText()
      if (!clip) {
        tool.onToast('剪贴板为空', 'info')
        return
      }
      commit(clip, '粘贴剪贴板', true)
    } catch {
      tool.onToast('读取剪贴板失败', 'error')
    }
  }

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="文本批处理"
      subtitle="多行去重、排序、命名转换、提取与批量替换"
      icon={<Wand2 className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      toolbar={
        <div className="w-full space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl<OpGroup>
              size="sm"
              value={group}
              onChange={setGroup}
              options={[
                { value: 'clean', label: '清洗排序' },
                { value: 'case', label: '命名转换' },
                { value: 'extract', label: '正则提取' },
                { value: 'replace', label: '包裹/替换' }
              ]}
            />
            <div className="ml-auto flex items-center gap-1">
              <Button
                size="sm"
                variant={showChanges ? 'primary' : 'secondary'}
                icon={<GitCompare className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => setShowChanges((v) => !v)}
              >
                查看本轮变化{appliedOps.length > 0 ? ` (${appliedOps.length})` : ''}
              </Button>
              <Button
                size="sm"
                variant="plain"
                disabled={history.length === 0}
                icon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={runUndo}
              >
                撤销 ({history.length})
              </Button>
              <Button
                size="sm"
                variant="plain"
                icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => commit(SAMPLE_TEXT, '载入示例', true)}
              >
                示例
              </Button>
            </div>
          </div>

          {group === 'clean' && (
            <div className="flex flex-wrap items-center gap-1.5 max-h-[68px] overflow-y-auto mv-thin-scroll py-0.5">
              <Button size="xs" variant="secondary" onClick={() => runOp('trim-lines', '首尾去空格')}>去首尾空格</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('remove-empty', '去除空行')}>去空行</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('collapse-blank', '合并连续空行')}>合空行</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('dedupe', '行去重')}>行去重</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('dedupe-ci', '忽略大小写去重')}>去重(忽略大小写)</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('duplicates-only', '仅留重复项')}>仅留重复项</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('sort-natural', '自然排序')}>自然排序</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('sort-asc', '字母升序')}>升序</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('sort-desc', '倒序')}>倒序</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('sort-length', '按长度排序')}>按长短排</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('reverse-lines', '反转行序')}>反转行</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('number-lines', '加行号')}>加行号</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('md-bullets', '转列表')}>转列表</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('md-tasks', '转待办')}>转待办</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('md-quotes', '转引用')}>转引用</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('comma-to-lines', '逗号拆行')}>逗号→换行</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('lines-to-comma', '换行合逗号')}>换行→逗号</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('cjk-spacing', '中英加空格')}>中英空格</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('full-to-half', '全角转半角')}>全角→半角</Button>
            </div>
          )}
          {group === 'case' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="xs" variant="secondary" onClick={() => runOp('case-camel', 'camelCase')}>camelCase</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('case-pascal', 'PascalCase')}>PascalCase</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('case-snake', 'snake_case')}>snake_case</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('case-upper-snake', 'CONSTANT_CASE')}>CONSTANT_CASE</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('case-kebab', 'kebab-case')}>kebab-case</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('case-upper', '全大写')}>UPPER</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('case-lower', '全小写')}>lower</Button>
            </div>
          )}
          {group === 'extract' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="xs" variant="secondary" onClick={() => runOp('extract-emails', '提取邮箱')}>提取邮箱</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('extract-urls', '提取链接')}>提取 URL</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('extract-ips', '提取 IPv4')}>提取 IPv4</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('extract-phones', '提取手机号')}>提取手机号</Button>
              <Button size="xs" variant="secondary" onClick={() => runOp('extract-numbers', '提取数字')}>提取数字</Button>
            </div>
          )}
          {group === 'replace' && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <TextField controlSize="sm" value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="前缀" className="w-20 font-mono" />
                <TextField controlSize="sm" value={suffix} onChange={(e) => setSuffix(e.target.value)} placeholder="后缀" className="w-20 font-mono" />
                <Button size="sm" variant="secondary" onClick={() => commit(wrapEachTextLine(text, prefix, suffix), '每行包裹前后缀')}>
                  每行包裹
                </Button>
              </div>
              <div className="flex items-center gap-1.5 flex-1 min-w-[220px]">
                <TextField controlSize="sm" value={findStr} onChange={(e) => setFindStr(e.target.value)} placeholder="查找文本或正则" className="flex-1 min-w-[100px] font-mono" />
                <TextField controlSize="sm" value={replaceStr} onChange={(e) => setReplaceStr(e.target.value)} placeholder="替换为" className="flex-1 min-w-[90px] font-mono" />
                <Button
                  size="sm"
                  variant={useRegex ? 'secondary' : 'plain'}
                  aria-label="启用正则表达式"
                  aria-pressed={useRegex}
                  title={useRegex ? '当前：正则替换模式' : '切换为正则表达式替换'}
                  onClick={() => setUseRegex((v) => !v)}
                >
                  .*
                </Button>
                <Button size="sm" variant="primary" disabled={!findStr} onClick={runReplace}>
                  全部替换
                </Button>
              </div>
            </div>
          )}
        </div>
      }
      statusBar={
        <span className="truncate">
          {stats.lines} 行（非空 {stats.nonEmptyLines}）· {stats.chars} 字符 · {stats.words} 词 · {stats.bytes} B
        </span>
      }
      actions={<TextResultActions compact text={text} title="文本批处理结果" tool={tool} language="text" disabled={!text} />}
    >
      <WorkbenchErrorBanner error={error} onDismiss={() => setError('')} />
      {showChanges && sessionChanges && (
        <div className="shrink-0 max-h-48 overflow-y-auto mv-thin-scroll border-b border-separator/70 bg-list/40 px-3.5 py-2.5 space-y-2 text-caption">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-primary">
              本轮变化：{sessionChanges.beforeLines} 行 → {sessionChanges.afterLines} 行
              （修改 {sessionChanges.modifiedCount} · 移除 {sessionChanges.removedCount} · 新增 {sessionChanges.addedCount}）
            </span>
            {appliedOps.length > 0 && (
              <span className="text-tertiary truncate">
                已执行：{appliedOps.join(' → ')}
              </span>
            )}
          </div>
          {sessionChanges.rows.length === 0 ? (
            <div className="text-tertiary">与本轮初始输入一致，尚未产生差异。</div>
          ) : (
            <div className="space-y-1 font-mono">
              {sessionChanges.rows.slice(0, 120).map((row, idx) => (
                <div
                  key={`${idx}-${row.kind}-${row.origLineNo ?? row.newLineNo}`}
                  className="flex items-center gap-2 rounded-md bg-window/80 border border-separator/50 px-2 py-1"
                >
                  <span
                    className={`shrink-0 px-1.5 py-0.5 rounded-sm ${
                      row.kind === 'removed'
                        ? 'bg-danger-soft text-danger'
                        : row.kind === 'added'
                          ? 'bg-success-soft text-success'
                          : 'bg-warning-soft text-warning'
                    }`}
                  >
                    {row.kind === 'removed'
                      ? `删 L${row.origLineNo}`
                      : row.kind === 'added'
                        ? `增 L${row.newLineNo}`
                        : `改 L${row.origLineNo}`}
                  </span>
                  <span className="truncate text-secondary">
                    {row.kind === 'removed'
                      ? row.before || '(空行)'
                      : row.kind === 'added'
                        ? row.after || '(空行)'
                        : `「${row.before}」 → 「${row.after}」`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      <SplitPane
        storageKey="mv:split:text-studio"
        defaultRatio={72}
        minFirstPx={240}
        minSecondPx={210}
        first={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <PaneHeader
              title="工作区文本"
              badge={`${stats.lines} 行`}
              actions={
                <>
                  <Button
                    size="xs"
                    variant="plain"
                    icon={<ClipboardPaste className="w-3 h-3" strokeWidth={1.75} />}
                    onClick={() => void pasteText()}
                  >
                    粘贴
                  </Button>
                  {text && (
                    <Button
                      size="xs"
                      variant="plain"
                      icon={<Eraser className="w-3 h-3" strokeWidth={1.75} />}
                      onClick={() => commit('', '清空文本')}
                    >
                      清空
                    </Button>
                  )}
                </>
              }
            />
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="粘贴任意多行文本、字段名、日志或列表，点击上方工具一键清洗…"
              className={workbenchFlushEditorClass}
            />
          </div>
        }
        second={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-sidebar/40">
            <PaneHeader title="实时统计" />
            <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3.5 space-y-3">
              <div className="grid grid-cols-[repeat(auto-fit,minmax(92px,1fr))] gap-2">
                {[
                  ['总行数', stats.lines],
                  ['非空行', stats.nonEmptyLines],
                  ['字符数', stats.chars],
                  ['中文字符', stats.cjkChars],
                  ['词/字数', stats.words],
                  ['UTF-8 字节', stats.bytes]
                ].map(([k, v]) => (
                  <div key={String(k)} className="rounded-lg border border-separator/70 bg-elevated/60 px-2.5 py-2">
                    <div className="text-caption text-tertiary truncate">{k}</div>
                    <div className="font-mono text-body font-semibold text-primary tabular-nums truncate">{v}</div>
                  </div>
                ))}
              </div>
              {stats.topLines.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-caption font-semibold text-secondary">高频行 Top {stats.topLines.length}</div>
                  {stats.topLines.map((row, idx) => (
                    <div
                      key={`${idx}-${row.line}`}
                      className="flex items-center justify-between gap-2 rounded-md border border-separator/60 bg-elevated/50 px-2.5 py-1.5 text-caption"
                    >
                      <span className="truncate font-mono text-primary">{row.line}</span>
                      <span className="shrink-0 font-mono text-accent font-semibold tabular-nums">×{row.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        }
      />
    </WorkbenchLayout>
  )
}

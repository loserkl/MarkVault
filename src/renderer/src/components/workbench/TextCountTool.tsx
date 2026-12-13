// 统计结果随文本变化刷新，分别统计字符和高频词。
import { useMemo, useState } from 'react'
import { Check, ClipboardPaste, Copy, Eraser, Hash, Sparkles } from 'lucide-react'
import { toReadingProseText } from '@shared/waveCBuiltinHelpers'
import { Button, Checkbox, SegmentedControl } from '../../ui'
import { countPastedText } from '../../utils/everydayTools'
import { SplitPane } from './SplitPane'
import {
  formatByteCount,
  PaneHeader,
  TextResultActions,
  useCopyFeedback,
  WorkbenchLayout,
  workbenchFlushProseEditorClass,
  useInitialToolText,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const SAMPLE_TEXT = `周会记录

本周整理了 3 份接口文档。下周核对订单清单，补上缺少的截图。
Next meeting is on Monday.`

export default function TextCountTool(tool: WorkbenchToolProps) {
  const [source, setSource] = useState(SAMPLE_TEXT)
  const [sourceLabel, setSourceLabel] = useState<string>(() =>
    tool.initialText
      ? tool.activeNoteTitle
        ? `《${tool.activeNoteTitle}》 / 选区`
        : '笔记选区'
      : '输入文本'
  )
  const [countMode, setCountMode] = useState<'source' | 'prose'>('source')
  const [includeCodeInProse, setIncludeCodeInProse] = useState(false)
  useInitialToolText(tool.initialText, (txt) => {
    setSource(txt)
    setSourceLabel(tool.activeNoteTitle ? `《${tool.activeNoteTitle}》 / 选区` : '笔记选区')
  })
  const { copiedKey, copyText } = useCopyFeedback(tool.onToast)

  const effectiveText = useMemo(
    () => (countMode === 'prose' ? toReadingProseText(source, includeCodeInProse) : source),
    [source, countMode, includeCodeInProse]
  )

  const stats = useMemo(() => {
    if (!source) return null
    try {
      const base = countPastedText(effectiveText)
      const modeName =
        countMode === 'prose'
          ? `阅读正文（去除 Markdown 标记，${includeCodeInProse ? '计入代码' : '不含代码'}）`
          : 'Markdown 源码（含标记）'
      const reportWithHeader = `统计范围：${sourceLabel}\n统计口径：${modeName}\n\n${base.text}`
      return { ...base, text: reportWithHeader, status: `${sourceLabel} · ${modeName} · ${base.status}` }
    } catch {
      return null
    }
  }, [source, effectiveText, countMode, includeCodeInProse, sourceLabel])

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text) {
        tool.onToast('剪贴板为空', 'info')
        return
      }
      setSource(text)
      setSourceLabel('输入文本')
      tool.onToast('已粘贴文本并实时统计', 'success')
    } catch {
      tool.onToast('读取剪贴板失败', 'error')
    }
  }

  const m = stats?.metrics

  const kpiCards = m
    ? [
        { key: 'han', label: '汉字数', value: m.han.toLocaleString(), accent: true },
        { key: 'words', label: '英文词数', value: m.words.toLocaleString(), accent: true },
        { key: 'noSpace', label: '字符（不含空白）', value: m.charactersWithoutSpaces.toLocaleString() },
        { key: 'allChars', label: '总字符（含换行）', value: m.characters.toLocaleString() },
        { key: 'lines', label: '行数 / 非空行', value: `${m.lines} / ${m.nonEmptyLines}` },
        { key: 'paragraphs', label: '段落数', value: m.paragraphs.toLocaleString() },
        { key: 'numbers', label: '数字 / 标点', value: `${m.numbers} / ${m.punctuation}` },
        { key: 'bytes', label: 'UTF-8 大小', value: `${formatByteCount(m.utf8Bytes)} (${m.utf8Bytes} B)` },
        { key: 'read', label: '预计阅读', value: `约 ${m.readMinutes} 分钟` },
        { key: 'speak', label: '预计朗读', value: `约 ${m.speakMinutes} 分钟` }
      ]
    : []

  const maxTermCount = m?.topTerms[0]?.count || 1

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="字数统计"
      subtitle="统计字数、词数、字节大小、阅读时长与词频"
      icon={<Hash className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      toolbar={
        <div className="w-full flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => void handlePaste()}
          >
            粘贴文本
          </Button>
          <SegmentedControl<'source' | 'prose'>
            size="sm"
            value={countMode}
            onChange={setCountMode}
            options={[
              { value: 'source', label: '源码口径' },
              { value: 'prose', label: '阅读正文' }
            ]}
          />
          {countMode === 'prose' && (
            <label className="inline-flex items-center gap-1.5 text-caption text-secondary cursor-pointer whitespace-nowrap">
              <Checkbox checked={includeCodeInProse} onChange={(e) => setIncludeCodeInProse(e.target.checked)} />
              <span>计入代码块</span>
            </label>
          )}
          <span className="px-2 py-0.5 rounded-full bg-subtle text-caption text-secondary">
            范围：{sourceLabel}
          </span>
          <Button
            size="sm"
            variant="plain"
            icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => {
              setSource(SAMPLE_TEXT)
              setSourceLabel('输入文本')
            }}
          >
            示例
          </Button>
          <Button
            size="sm"
            variant="plain"
            icon={<Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => {
              setSource('')
              setSourceLabel('输入文本')
            }}
            disabled={!source}
          >
            清空
          </Button>
        </div>
      }
      statusBar={<span className="truncate">{stats ? stats.status : '粘贴或输入任意文本即刻统计'}</span>}
      actions={
        <TextResultActions
          compact
          text={stats?.text ?? ''}
          title="字数统计报告"
          tool={tool}
          language="text"
          disabled={!stats}
          copyLabel="复制统计报告"
        />
      }
    >
      <SplitPane
        storageKey="mv:split:text-count"
        defaultRatio={50}
        first={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <PaneHeader
              title="待统计文本"
              badge={m ? `${m.characters.toLocaleString()} 字符` : undefined}
            />
            <textarea
              value={source}
              onChange={(e) => {
                setSource(e.target.value)
                setSourceLabel('输入文本')
              }}
              placeholder="输入或粘贴文本"
              className={workbenchFlushProseEditorClass}
            />
          </div>
        }
        second={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-sidebar/30">
            <PaneHeader title="统计仪表盘" badge="点击指标复制" />
            <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3.5 space-y-4">
              {!m ? (
                <div className="py-16 text-center text-caption text-tertiary">在左侧输入或粘贴文本即可查看统计结果</div>
              ) : (
                <>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2.5">
                    {kpiCards.map((card) => (
                      <button
                        key={card.key}
                        type="button"
                        data-composite-row="true"
                        onClick={() => void copyText(`${card.label}: ${card.value}`, card.key, `已复制「${card.label}」`)}
                        className="group text-left rounded-xl border border-separator/80 bg-window hover:border-accent/40 p-3 transition-colors shadow-xs min-w-0"
                      >
                        <div className="flex items-center justify-between gap-2 text-caption text-tertiary">
                          <span className="truncate">{card.label}</span>
                          {copiedKey === card.key ? (
                            <Check className="w-3 h-3 text-success shrink-0" strokeWidth={2} />
                          ) : (
                            <Copy className="w-3 h-3 shrink-0 opacity-0 group-hover:opacity-70 transition-opacity" strokeWidth={1.75} />
                          )}
                        </div>
                        <div
                          className={`mt-1 text-headline font-semibold tabular-nums truncate ${
                            card.accent ? 'text-accent' : 'text-primary'
                          }`}
                        >
                          {card.value}
                        </div>
                      </button>
                    ))}
                  </div>

                  {m.topTerms.length > 0 && (
                    <div className="rounded-xl border border-separator/80 bg-window p-3.5 space-y-2.5 shadow-xs">
                      <div className="text-caption font-semibold text-secondary">高频词 Top {m.topTerms.length}</div>
                      <div className="space-y-1.5">
                        {m.topTerms.map((item) => (
                          <div key={item.term} className="flex items-center gap-2.5 text-caption">
                            <span className="w-24 shrink-0 truncate font-mono text-primary" title={item.term}>
                              {item.term}
                            </span>
                            <div className="flex-1 min-w-[36px] h-2 rounded-full bg-subtle overflow-hidden">
                              <div
                                className="h-full rounded-full bg-accent/75"
                                style={{ width: `${Math.max(8, Math.round((item.count / maxTermCount) * 100))}%` }}
                              />
                            </div>
                            <span className="min-w-[48px] shrink-0 whitespace-nowrap text-right font-mono text-tertiary tabular-nums">
                              {item.count} 次
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        }
      />
    </WorkbenchLayout>
  )
}

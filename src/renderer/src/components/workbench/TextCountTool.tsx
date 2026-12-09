import React, { useMemo, useState } from 'react'
import { Check, ClipboardPaste, Copy, Eraser, Hash, Sparkles } from 'lucide-react'
import { Button } from '../../ui'
import { countPastedText } from '../../utils/everydayTools'
import { SplitPane } from './SplitPane'
import {
  formatByteCount,
  PaneHeader,
  TextResultActions,
  useCopyFeedback,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const SAMPLE_TEXT = `MarkVault 本地优先 Markdown 知识库与插件工作台，致力于提供顺滑、克制且高效的日常记录与数据处理体验。

无论是整理接口文档、核对订单清单，还是快速脱敏与拼图分享，都能在毫秒级完成响应。
Version 2.0 supports offline JSON extraction, table paste, image stitching, and instant word counting.`

export default function TextCountTool(tool: WorkbenchToolProps) {
  const [source, setSource] = useState(SAMPLE_TEXT)
  const { copiedKey, copyText } = useCopyFeedback(tool.onToast)

  const stats = useMemo(() => {
    if (!source) return null
    try {
      return countPastedText(source)
    } catch {
      return null
    }
  }, [source])

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text) {
        tool.onToast('剪贴板为空', 'info')
        return
      }
      setSource(text)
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
      subtitle="实时统计汉字、英文词、非空字符、段落、UTF-8 字节大小、阅读时长与高频词分布"
      icon={<Hash className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      toolbar={
        <div className="w-full flex flex-wrap items-center gap-2">
          <Button
            size="xs"
            variant="primary"
            icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => void handlePaste()}
          >
            粘贴文本
          </Button>
          <Button
            size="xs"
            variant="plain"
            icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => setSource(SAMPLE_TEXT)}
          >
            示例
          </Button>
          <Button
            size="xs"
            variant="plain"
            icon={<Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => setSource('')}
            disabled={!source}
          >
            清空
          </Button>
        </div>
      }
      statusBar={<span>{stats ? stats.status : '粘贴或输入任意文本即刻统计'}</span>}
      actions={
        <TextResultActions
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
              onChange={(e) => setSource(e.target.value)}
              placeholder="在此输入或粘贴文章、公众号正文、接口报文或文档片段…"
              className={`${workbenchFlushEditorClass} font-sans text-body leading-relaxed`}
            />
          </div>
        }
        second={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-sidebar/30">
            <PaneHeader title="统计仪表盘（点击任意指标可复制）" />
            <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3.5 space-y-4">
              {!m ? (
                <div className="py-16 text-center text-caption text-tertiary">在左侧输入或粘贴文本即可查看统计结果</div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2.5">
                    {kpiCards.map((card) => (
                      <button
                        key={card.key}
                        type="button"
                        data-composite-row="true"
                        onClick={() => void copyText(`${card.label}: ${card.value}`, card.key, `已复制「${card.label}」`)}
                        className="group text-left rounded-xl border border-separator/80 bg-window hover:border-accent/40 p-3 transition-colors shadow-xs"
                      >
                        <div className="flex items-center justify-between gap-2 text-caption text-tertiary">
                          <span>{card.label}</span>
                          {copiedKey === card.key ? (
                            <Check className="w-3 h-3 text-success" strokeWidth={2} />
                          ) : (
                            <Copy className="w-3 h-3 opacity-0 group-hover:opacity-70 transition-opacity" strokeWidth={1.75} />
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
                            <span className="w-28 truncate font-mono text-primary" title={item.term}>
                              {item.term}
                            </span>
                            <div className="flex-1 h-2 rounded-full bg-subtle overflow-hidden">
                              <div
                                className="h-full rounded-full bg-accent/75"
                                style={{ width: `${Math.max(8, Math.round((item.count / maxTermCount) * 100))}%` }}
                              />
                            </div>
                            <span className="w-10 text-right font-mono text-tertiary tabular-nums">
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

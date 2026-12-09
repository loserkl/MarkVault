import React, { useMemo, useState } from 'react'
import { Check, Copy, Sparkles } from 'lucide-react'
import { Button, FilterChip, TextField } from '../../ui'
import { evaluateRegexLab, REGEX_PRESETS } from '../../utils/workbenchExtras2'
import { SplitPane } from './SplitPane'
import {
  PaneHeader,
  TextResultActions,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  type WorkbenchToolProps
} from './WorkbenchLayout'

export default function RegexLabTool(tool: WorkbenchToolProps) {
  const [pattern, setPattern] = useState(REGEX_PRESETS[0].pattern)
  const [flags, setFlags] = useState('g')
  const [sampleText, setSampleText] = useState(REGEX_PRESETS[0].sample)
  const [replaceTpl, setReplaceTpl] = useState('')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const evalRes = useMemo(
    () => evaluateRegexLab(pattern, flags, sampleText, replaceTpl),
    [flags, pattern, replaceTpl, sampleText]
  )

  const toggleFlag = (ch: string) => {
    setFlags((prev) => (prev.includes(ch) ? prev.replace(ch, '') : prev + ch))
  }

  const highlightedParts = useMemo(() => {
    if (!evalRes.valid || evalRes.matches.length === 0) {
      return [{ text: sampleText, hit: false }]
    }
    const segs: Array<{ text: string; hit: boolean }> = []
    let cursor = 0
    for (const m of evalRes.matches) {
      if (m.index > cursor) segs.push({ text: sampleText.slice(cursor, m.index), hit: false })
      if (m.length > 0) segs.push({ text: sampleText.slice(m.index, m.index + m.length), hit: true })
      cursor = Math.max(cursor, m.index + m.length)
    }
    if (cursor < sampleText.length) segs.push({ text: sampleText.slice(cursor), hit: false })
    return segs
  }, [evalRes, sampleText])

  const allMatchesText = useMemo(() => evalRes.matches.map((m) => m.value).join('\n'), [evalRes.matches])

  const copyPattern = async () => {
    const literal = `/${pattern}/${flags}`
    try {
      await navigator.clipboard.writeText(literal)
      setCopiedKey('pat')
      tool.onToast(`已复制 ${literal}`, 'success')
      window.setTimeout(() => setCopiedKey(null), 1000)
    } catch {
      tool.onToast('复制失败', 'error')
    }
  }

  return (
    <WorkbenchLayout
      {...tool}
      title="正则实验室"
      subtitle="实时可视化高亮匹配、捕获组拆解、替换预览与 12+ 国内开发高频正则速查库"
      icon={<Sparkles className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      toolbar={
        <div className="w-full space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex-1 min-w-60">
              <TextField
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                placeholder="输入正则表达式（无需首尾 /）"
                className="font-mono"
              />
            </div>
            <div className="flex items-center gap-1">
              {(['g', 'i', 'm', 's'] as const).map((f) => (
                <FilterChip key={f} active={flags.includes(f)} onClick={() => toggleFlag(f)}>
                  {f}
                </FilterChip>
              ))}
            </div>
            <div className="w-48">
              <TextField
                value={replaceTpl}
                onChange={(e) => setReplaceTpl(e.target.value)}
                placeholder="可选：替换模板（如 $1）"
                className="font-mono"
              />
            </div>
            <Button
              size="xs"
              variant="secondary"
              icon={copiedKey === 'pat' ? <Check className="w-3 h-3 text-success" strokeWidth={2} /> : <Copy className="w-3 h-3" strokeWidth={1.75} />}
              onClick={() => void copyPattern()}
            >
              复制正则
            </Button>
          </div>
          <div className="flex items-center gap-1 flex-wrap">
            {REGEX_PRESETS.map((p) => (
              <FilterChip
                key={p.id}
                active={pattern === p.pattern}
                onClick={() => {
                  setPattern(p.pattern)
                  setFlags(p.flags)
                  setSampleText(p.sample)
                }}
              >
                {p.name}
              </FilterChip>
            ))}
          </div>
        </div>
      }
      statusBar={
        <span>
          {evalRes.valid
            ? `命中 ${evalRes.matches.length} 处${evalRes.truncated ? '（已截断前 500 条）' : ''}`
            : `语法错误：${evalRes.error}`}
        </span>
      }
      actions={
        <TextResultActions
          text={replaceTpl ? evalRes.replaced : allMatchesText}
          title={replaceTpl ? '正则替换结果' : '正则命中列表'}
          tool={tool}
          language="text"
          disabled={!evalRes.valid || (!replaceTpl && evalRes.matches.length === 0)}
          copyLabel={replaceTpl ? '复制替换结果' : '复制全部命中'}
        />
      }
    >
      {!evalRes.valid && evalRes.error && (
        <div role="alert" className="shrink-0 bg-danger-soft text-danger px-3.5 py-2 text-caption border-b border-danger/20">
          {evalRes.error}
        </div>
      )}
      <SplitPane
        storageKey="mv:split:regex-lab"
        defaultRatio={55}
        first={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <PaneHeader title="测试文本" />
            <textarea
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
              placeholder="粘贴需要验证匹配的文本或日志…"
              className={`${workbenchFlushEditorClass} max-h-[45%] border-b border-separator/70`}
            />
            <PaneHeader title={replaceTpl ? '实时替换预览' : '命中高亮预览'} badge={`${evalRes.matches.length} 处`} />
            <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3.5 font-mono text-footnote whitespace-pre-wrap break-all leading-relaxed text-primary bg-window">
              {replaceTpl
                ? evalRes.replaced
                : highlightedParts.map((part, idx) =>
                    part.hit ? (
                      <mark key={idx} className="rounded-sm bg-accent-soft text-accent font-semibold px-0.5">
                        {part.text}
                      </mark>
                    ) : (
                      <React.Fragment key={idx}>{part.text}</React.Fragment>
                    )
                  )}
            </div>
          </div>
        }
        second={
          <div className="flex-1 min-h-0 flex flex-col bg-sidebar/40 overflow-hidden">
            <PaneHeader title="匹配明细与捕获组" badge={`${evalRes.matches.length} 条`} />
            <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3 space-y-1.5">
              {evalRes.matches.length === 0 ? (
                <div className="py-12 text-center text-caption text-tertiary">暂无匹配项</div>
              ) : (
                evalRes.matches.map((m, idx) => (
                  <div
                    key={`${idx}-${m.index}`}
                    className="rounded-lg border border-separator/70 bg-elevated/70 p-2.5 space-y-1 text-caption"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-tertiary">#{idx + 1} @ {m.index}</span>
                      <code className="font-mono text-primary font-semibold break-all">{m.value}</code>
                    </div>
                    {m.groups.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {m.groups.map((g, gIdx) => (
                          <span key={gIdx} className="rounded-sm bg-subtle px-1.5 py-0.5 font-mono text-secondary">
                            ${gIdx + 1}: {g || '(空)'}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        }
      />
    </WorkbenchLayout>
  )
}

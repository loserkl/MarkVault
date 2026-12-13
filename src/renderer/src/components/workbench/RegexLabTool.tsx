// 输入更新时取消上一轮匹配，防止旧结果覆盖新输入。
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BookMarked, Check, ClipboardPaste, Copy, Eraser, Sparkles, X } from 'lucide-react'
import { formatRegexRuleExample, offsetToLineCol } from '@shared/waveDBuiltinHelpers'
import type { PluginHandoffPayload } from '@shared/workbenchTypes'
import { Button, FilterChip, TextField } from '../../ui'
import { runLocalRegex } from '../../utils/localRegexJob'
import { REGEX_PRESETS, type RegexEvalResult } from '../../utils/workbenchExtras2'
import { SplitPane } from './SplitPane'
import {
  PaneHeader,
  TextResultActions,
  useCopyFeedback,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  useInitialToolText,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const EMPTY_EVAL: RegexEvalResult = { valid: true, matches: [], truncated: false, replaced: '' }

export default function RegexLabTool(tool: WorkbenchToolProps) {
  const [pattern, setPattern] = useState(REGEX_PRESETS[0].pattern)
  const [flags, setFlags] = useState('g')
  const [sampleText, setSampleText] = useState(REGEX_PRESETS[0].sample)
  useInitialToolText(tool.initialText, setSampleText)
  const [replaceTpl, setReplaceTpl] = useState('')
  const [evalRes, setEvalRes] = useState<RegexEvalResult>(EMPTY_EVAL)
  const [evaluating, setEvaluating] = useState(false)
  const [dismissedError, setDismissedError] = useState('')
  const [activeMatchIdx, setActiveMatchIdx] = useState<number | null>(null)
  const [ruleExample, setRuleExample] = useState<{ title: string; markdown: string } | null>(null)
  const [pendingHandoff, setPendingHandoff] = useState<Extract<PluginHandoffPayload, { kind: 'regex-lab-transfer' }> | null>(null)
  const { copiedKey, copyText } = useCopyFeedback(tool.onToast)
  const seqRef = useRef(0)
  const sampleTextareaRef = useRef<HTMLTextAreaElement>(null)
  const lastHandledHandoffIdRef = useRef<string | null>(null)
  const isDirtyRef = useRef(false)

  useEffect(() => {
    isDirtyRef.current =
      pattern !== REGEX_PRESETS[0].pattern ||
      sampleText !== REGEX_PRESETS[0].sample ||
      flags !== 'g'
  }, [pattern, flags, sampleText])

  useEffect(() => {
    const h = tool.handoff
    if (!h || h.kind !== 'regex-lab-transfer') return
    if (lastHandledHandoffIdRef.current === h.id) return
    lastHandledHandoffIdRef.current = h.id
    tool.onConsumeHandoff?.(h.id)
    if (isDirtyRef.current && (pattern.trim() || sampleText.trim())) {
      setPendingHandoff(h)
      return
    }
    setPattern(h.pattern)
    setFlags(h.flags || 'g')
    setSampleText(h.sampleText)
    setRuleExample(null)
    tool.onToast('已载入来自开发工具箱的正则与测试文本', 'success')
  }, [tool.handoff, tool.onConsumeHandoff, tool.onToast, pattern, sampleText])

  const jumpToMatch = useCallback((index: number, length: number, matchIdx: number) => {
    setActiveMatchIdx(matchIdx)
    const ta = sampleTextareaRef.current
    if (!ta) return
    ta.focus()
    ta.setSelectionRange(index, index + length)
    const before = ta.value.slice(0, index)
    const lineIdx = before.split('\n').length - 1
    ta.scrollTop = Math.max(0, lineIdx * 20 - ta.clientHeight / 3)
  }, [])

  const extractSingleRuleExample = useCallback(
    (m: RegexEvalResult['matches'][number], matchIdx: number) => {
      if (!evalRes.valid) return
      const loc = offsetToLineCol(sampleText, m.index)
      let replacedValue: string | undefined
      if (replaceTpl) {
        try {
          const singleFlags = flags.replace(/g/g, '')
          replacedValue = loc.lineText.replace(new RegExp(pattern, singleFlags), replaceTpl)
        } catch {
          replacedValue = undefined
        }
      }
      const md = formatRegexRuleExample({
        pattern,
        flags,
        sampleLine: loc.lineText,
        lineNo: loc.line,
        matchedValue: m.value,
        groups: m.groups,
        replaceTpl: replaceTpl || undefined,
        replacedValue
      })
      setActiveMatchIdx(matchIdx)
      setRuleExample({ title: `第 #${matchIdx + 1} 条命中（L${loc.line}:C${loc.col}）规则示例`, markdown: md })
    },
    [evalRes.valid, flags, pattern, replaceTpl, sampleText]
  )

  const saveNegativeRuleExample = useCallback(() => {
    if (!evalRes.valid || evalRes.matches.length > 0 || !sampleText.trim()) return
    const firstNonEmpty = sampleText.split('\n').find((line) => line.trim()) ?? sampleText.trim()
    const md = formatRegexRuleExample({
      pattern,
      flags,
      sampleLine: firstNonEmpty,
      isNegativeExample: true
    })
    setRuleExample({ title: '负例规则示例（预期无命中）', markdown: md })
  }, [evalRes.matches.length, evalRes.valid, flags, pattern, sampleText])

  useEffect(() => {
    const seq = ++seqRef.current
    const controller = new AbortController()
    setEvaluating(true)
    const timer = window.setTimeout(() => {
      void runLocalRegex([pattern, flags, sampleText, replaceTpl || undefined], controller.signal)
        .then((res) => {
          if (seq !== seqRef.current) return
          setEvalRes(res)
          setDismissedError('')
        })
        .catch((err) => {
          if (seq !== seqRef.current || controller.signal.aborted) return
          setEvalRes({
            valid: false,
            error: err instanceof Error ? err.message : '正则计算失败',
            matches: [],
            truncated: false,
            replaced: sampleText
          })
          setDismissedError('')
        })
        .finally(() => {
          if (seq === seqRef.current) setEvaluating(false)
        })
    }, 90)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [pattern, flags, sampleText, replaceTpl])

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

  const pasteSample = async () => {
    try {
      const txt = await navigator.clipboard.readText()
      if (!txt) {
        tool.onToast('剪贴板为空', 'info')
        return
      }
      setSampleText(txt)
      tool.onToast('已粘贴测试文本', 'success')
    } catch {
      tool.onToast('读取剪贴板失败', 'error')
    }
  }

  const errorBanner = !evalRes.valid && evalRes.error && evalRes.error !== dismissedError ? evalRes.error : ''

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="正则实验室"
      subtitle="后台安全匹配、分组拆解、替换预览与常用正则"
      icon={<Sparkles className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      toolbar={
        <div className="w-full space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex-1 min-w-[180px]">
              <TextField
                controlSize="sm"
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
            <div className="w-44">
              <TextField
                controlSize="sm"
                value={replaceTpl}
                onChange={(e) => setReplaceTpl(e.target.value)}
                placeholder="可选：替换模板（如 $1）"
                className="font-mono"
              />
            </div>
            <Button
              size="sm"
              variant="secondary"
              icon={
                copiedKey === 'pat' ? (
                  <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                ) : (
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                )
              }
              onClick={() => void copyText(`/${pattern}/${flags}`, 'pat', `已复制 /${pattern}/${flags}`)}
            >
              {copiedKey === 'pat' ? '已复制' : '复制正则'}
            </Button>
          </div>
          <div className="flex items-center gap-1 flex-wrap max-h-[68px] overflow-y-auto mv-thin-scroll py-0.5">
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
        <span className="truncate">
          {evaluating
            ? '正在后台线程安全匹配…'
            : evalRes.valid
              ? `命中 ${evalRes.matches.length} 处${evalRes.truncated ? '（已截断前 500 条）' : ''}`
              : `匹配失败：${evalRes.error}`}
        </span>
      }
      actions={
        <TextResultActions
          compact
          text={replaceTpl ? evalRes.replaced : allMatchesText}
          title={replaceTpl ? '正则替换结果' : '正则命中列表'}
          tool={tool}
          language="text"
          disabled={evaluating || !evalRes.valid || (!replaceTpl && evalRes.matches.length === 0)}
          copyLabel={replaceTpl ? '复制替换结果' : '复制全部命中'}
        />
      }
    >
      <WorkbenchErrorBanner error={errorBanner} onDismiss={() => setDismissedError(errorBanner)} />
      {pendingHandoff && (
        <div className="shrink-0 px-3.5 py-2 bg-accent-soft/50 border-b border-accent/30 flex flex-wrap items-center justify-between gap-2 text-caption text-primary">
          <span>
            收到来自「开发工具箱」的正则 <code className="font-mono">/{pendingHandoff.pattern}/{pendingHandoff.flags}</code>，是否替换当前草稿？
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              size="xs"
              variant="primary"
              onClick={() => {
                setPattern(pendingHandoff.pattern)
                setFlags(pendingHandoff.flags || 'g')
                setSampleText(pendingHandoff.sampleText)
                setRuleExample(null)
                setPendingHandoff(null)
                tool.onToast('已载入开发工具箱的正则与测试文本', 'success')
              }}
            >
              载入替换
            </Button>
            <Button size="xs" variant="secondary" onClick={() => setPendingHandoff(null)}>
              保留原草稿
            </Button>
          </div>
        </div>
      )}
      <SplitPane
        storageKey="mv:split:regex-lab"
        defaultRatio={55}
        first={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <PaneHeader
              title="测试文本"
              actions={
                <>
                  <Button
                    size="xs"
                    variant="plain"
                    icon={<ClipboardPaste className="w-3 h-3" strokeWidth={1.75} />}
                    onClick={() => void pasteSample()}
                  >
                    粘贴
                  </Button>
                  {sampleText && (
                    <Button
                      size="xs"
                      variant="plain"
                      icon={<Eraser className="w-3 h-3" strokeWidth={1.75} />}
                      onClick={() => setSampleText('')}
                    >
                      清空
                    </Button>
                  )}
                </>
              }
            />
            <textarea
              ref={sampleTextareaRef}
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
              spellCheck={false}
              placeholder="粘贴需要验证匹配的文本或日志…"
              className={`${workbenchFlushEditorClass} max-h-[45%] border-b border-separator/70`}
            />
            <PaneHeader
              title={replaceTpl ? '实时替换预览' : '命中高亮预览'}
              badge={`${evalRes.matches.length} 处`}
            />
            <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3.5 font-mono text-footnote whitespace-pre-wrap break-all leading-relaxed text-primary bg-window select-text">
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
            <PaneHeader
              title="匹配明细与捕获组"
              badge={`${evalRes.matches.length} 条`}
              actions={
                evalRes.valid && evalRes.matches.length === 0 && sampleText.trim() ? (
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={<BookMarked className="w-3 h-3" strokeWidth={1.75} />}
                    onClick={saveNegativeRuleExample}
                  >
                    保存为负例
                  </Button>
                ) : undefined
              }
            />
            <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3 space-y-1.5">
              {evalRes.matches.length === 0 ? (
                <div className="py-12 text-center text-caption text-tertiary space-y-2.5">
                  <div>{evalRes.valid ? '暂无匹配项' : '表达式存在语法错误，请修正后再摘录规则示例'}</div>
                  {evalRes.valid && sampleText.trim() && (
                    <Button
                      size="xs"
                      variant="secondary"
                      icon={<BookMarked className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={saveNegativeRuleExample}
                    >
                      保存为负例（预期无命中）
                    </Button>
                  )}
                </div>
              ) : (
                evalRes.matches.map((m, idx) => {
                  const loc = offsetToLineCol(sampleText, m.index)
                  const isActive = activeMatchIdx === idx
                  return (
                    <div
                      key={`${idx}-${m.index}`}
                      data-composite-row
                      onClick={() => jumpToMatch(m.index, m.length, idx)}
                      className={`rounded-lg border p-2.5 space-y-1.5 text-caption cursor-pointer transition-colors ${
                        isActive
                          ? 'border-accent bg-accent-soft/30'
                          : 'border-separator/70 bg-elevated/70 hover:border-accent/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="shrink-0 whitespace-nowrap font-mono text-tertiary">
                          #{idx + 1} · L{loc.line}:C{loc.col}
                        </span>
                        <code className="font-mono text-primary font-semibold break-all text-right">{m.value}</code>
                      </div>
                      {m.groups.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {m.groups.map((g, gIdx) => (
                            <span key={gIdx} className="rounded-sm bg-subtle px-1.5 py-0.5 font-mono text-secondary break-all max-w-full">
                              ${gIdx + 1}: {g || '(空)'}
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="flex items-center justify-end gap-1.5 pt-0.5">
                        <Button
                          size="xs"
                          variant="plain"
                          icon={
                            copiedKey === `match-${idx}` ? (
                              <Check className="w-3 h-3 text-success" strokeWidth={2} />
                            ) : (
                              <Copy className="w-3 h-3" strokeWidth={1.75} />
                            )
                          }
                          onClick={(e) => {
                            e.stopPropagation()
                            void copyText(m.value, `match-${idx}`, `已复制第 #${idx + 1} 条命中`)
                          }}
                        >
                          {copiedKey === `match-${idx}` ? '已复制' : '复制'}
                        </Button>
                        <Button
                          size="xs"
                          variant="secondary"
                          disabled={!evalRes.valid}
                          icon={<BookMarked className="w-3 h-3" strokeWidth={1.75} />}
                          onClick={(e) => {
                            e.stopPropagation()
                            extractSingleRuleExample(m, idx)
                          }}
                        >
                          摘录为规则示例
                        </Button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
            {ruleExample && evalRes.valid && (
              <div className="shrink-0 border-t border-separator bg-elevated/90 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-caption font-semibold text-primary truncate">{ruleExample.title}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <TextResultActions
                      compact
                      text={ruleExample.markdown}
                      title="正则规则示例"
                      tool={tool}
                      language=""
                      copyLabel="复制示例"
                      disabled={!evalRes.valid}
                    />
                    <Button
                      size="xs"
                      variant="plain"
                      icon={<X className="w-3 h-3" strokeWidth={1.75} />}
                      onClick={() => setRuleExample(null)}
                    >
                      收起
                    </Button>
                  </div>
                </div>
                <pre className="max-h-32 overflow-y-auto mv-thin-scroll rounded-lg bg-window border border-separator/70 p-2 text-caption font-mono text-primary whitespace-pre-wrap select-text">
                  {ruleExample.markdown}
                </pre>
              </div>
            )}
          </div>
        }
      />
    </WorkbenchLayout>
  )
}

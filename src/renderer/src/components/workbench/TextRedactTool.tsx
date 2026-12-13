// 把勾选规则和自定义词一起用于脱敏，结果可单独复制。
import { useMemo, useRef, useState } from 'react'
import { Check, ClipboardPaste, Copy, Eraser, ShieldAlert, Sparkles } from 'lucide-react'
import { buildRedactionAuditSummary, locateRedactionMatches } from '@shared/waveEBuiltinHelpers'
import { Button, FilterChip, SegmentedControl, TextField } from '../../ui'
import { redactPastedText, type RedactOptions } from '../../utils/everydayTools'
import { SplitPane } from './SplitPane'
import {
  CodeBlockViewer,
  PaneHeader,
  TextResultActions,
  useCopyFeedback,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  useInitialToolText,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const SAMPLE_LOG = `客户联系人：张明，手机 138-1234-5678，备用 +86 15987654321
邮箱：zhangming.ops@company.com
身份证号：11010519491231002X，结算卡号：6222 0210 0112 3456 789
来源 IP：192.168.10.42，接口鉴权：Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VyIjoiYWRtaW4ifQ.signature12345
注意：18 位普通单号 202612090000123456 不会被误判为身份证号。`

export default function TextRedactTool(tool: WorkbenchToolProps) {
  const [source, setSource] = useState(SAMPLE_LOG)
  useInitialToolText(tool.initialText, setSource)
  const [rules, setRules] = useState<RedactOptions>({
    phone: true,
    email: true,
    identity: true,
    bankCard: true,
    ip: true,
    secret: true
  })
  const [customTerms, setCustomTerms] = useState('')
  const [fullMask, setFullMask] = useState<'partial' | 'full'>('partial')
  const [dismissedError, setDismissedError] = useState('')
  const [activeHitInfo, setActiveHitInfo] = useState<string>('')
  const categoryCursorRef = useRef<Record<string, number>>({})
  const sourceTextareaRef = useRef<HTMLTextAreaElement>(null)
  const { copiedKey, copyText } = useCopyFeedback(tool.onToast)

  const result = useMemo(() => {
    if (!source) {
      return {
        ok: true as const,
        text: '',
        status: '等待粘贴文本',
        totalHits: 0,
        breakdown: [] as Array<{ label: string; count: number }>
      }
    }
    try {
      const out = redactPastedText(source, { ...rules, customTerms }, fullMask === 'full')
      return { ok: true as const, ...out }
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : '脱敏失败',
        text: '',
        status: '脱敏失败',
        totalHits: 0,
        breakdown: [] as Array<{ label: string; count: number }>
      }
    }
  }, [source, rules, customTerms, fullMask])

  const errorMsg = !result.ok && result.error !== dismissedError ? result.error : ''

  const toggleRule = (key: keyof Omit<RedactOptions, 'customTerms'>) => {
    setRules((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text) {
        tool.onToast('剪贴板为空', 'info')
        return
      }
      setSource(text)
      setDismissedError('')
      tool.onToast('已粘贴并自动脱敏敏感信息', 'success')
    } catch {
      tool.onToast('读取剪贴板失败', 'error')
    }
  }

  const RULE_ITEMS: Array<{ key: keyof Omit<RedactOptions, 'customTerms'>; label: string }> = [
    { key: 'phone', label: '手机号' },
    { key: 'email', label: '邮箱' },
    { key: 'identity', label: '身份证号' },
    { key: 'bankCard', label: '银行卡' },
    { key: 'ip', label: 'IP 地址' },
    { key: 'secret', label: 'Token / 密钥' }
  ]

  const locatedHits = useMemo(
    () => (source ? locateRedactionMatches(source, { ...rules, customTerms }) : []),
    [source, rules, customTerms]
  )

  const enabledRuleLabels = useMemo(() => {
    const list = RULE_ITEMS.filter((r) => Boolean(rules[r.key])).map((r) => r.label)
    if (customTerms.trim()) list.push('自定义敏感词')
    return list
  }, [rules, customTerms])

  const auditSummary = useMemo(
    () =>
      buildRedactionAuditSummary({
        totalHits: result.ok ? result.totalHits : 0,
        breakdown: result.ok ? result.breakdown : [],
        enabledRuleLabels
      }),
    [result.ok, result.totalHits, result.breakdown, enabledRuleLabels]
  )

  const cycleCategoryHit = (ruleLabel: string) => {
    const matches = locatedHits.filter((h) => h.ruleLabel === ruleLabel)
    if (matches.length === 0) return
    const nextIdx = ((categoryCursorRef.current[ruleLabel] ?? -1) + 1) % matches.length
    categoryCursorRef.current[ruleLabel] = nextIdx
    const hit = matches[nextIdx]
    const ta = sourceTextareaRef.current
    if (ta) {
      ta.focus()
      ta.setSelectionRange(hit.start, hit.end)
      ta.scrollTop = Math.max(0, (hit.lineNo - 1) * 20 - ta.clientHeight / 3)
    }
    setActiveHitInfo(`已定位「${ruleLabel}」第 ${nextIdx + 1}/${matches.length} 处 · L${hit.lineNo}:C${hit.col}`)
  }

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="文本脱敏"
      subtitle="自动遮盖手机号、邮箱、证件号、卡号与密钥"
      icon={<ShieldAlert className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      toolbar={
        <div className="w-full space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void handlePaste()}
            >
              粘贴待脱敏文本
            </Button>
            {RULE_ITEMS.map((item) => (
              <FilterChip
                key={item.key}
                active={Boolean(rules[item.key])}
                onClick={() => toggleRule(item.key)}
              >
                {item.label}
              </FilterChip>
            ))}
            <div className="flex items-center gap-1 ml-auto">
              <Button
                size="sm"
                variant="plain"
                icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => {
                  setSource(SAMPLE_LOG)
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
                  setSource('')
                  setDismissedError('')
                }}
                disabled={!source}
              >
                清空
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <SegmentedControl<'partial' | 'full'>
              size="sm"
              label="遮盖方式"
              value={fullMask}
              onChange={setFullMask}
              options={[
                { value: 'partial', label: '保留首尾' },
                { value: 'full', label: '标签替换' }
              ]}
            />
            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <span className="text-caption text-tertiary shrink-0 whitespace-nowrap">自定义敏感词：</span>
              <TextField
                controlSize="sm"
                value={customTerms}
                onChange={(e) => setCustomTerms(e.target.value)}
                placeholder="可选：逗号分隔的公司名、人名或项目代号（至少 2 字）"
                className="flex-1 max-w-md"
              />
            </div>
          </div>
        </div>
      }
      statusBar={
        <span className="truncate">
          {result.ok ? `共脱敏 ${result.totalHits} 处 · ${result.status}` : result.error}
        </span>
      }
      actions={
        <TextResultActions
          compact
          text={result.ok ? result.text : ''}
          title="文本脱敏结果"
          tool={tool}
          language="text"
          disabled={!result.ok || !result.text}
          copyLabel="复制脱敏结果"
        />
      }
    >
      <WorkbenchErrorBanner error={errorMsg} onDismiss={() => setDismissedError(errorMsg)} />
      <SplitPane
        storageKey="mv:split:text-redact"
        defaultRatio={48}
        first={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <PaneHeader
              title="原始文本"
              badge={source ? `${source.length.toLocaleString()} 字符` : undefined}
            />
            <textarea
              ref={sourceTextareaRef}
              value={source}
              onChange={(e) => {
                setSource(e.target.value)
                setDismissedError('')
                setActiveHitInfo('')
              }}
              spellCheck={false}
              placeholder="粘贴包含手机号、邮箱、证件号或日志密钥的文本…"
              className={workbenchFlushEditorClass}
            />
          </div>
        }
        second={
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-window">
            <PaneHeader
              title="脱敏结果（可安全分享）"
              badge={result.ok ? `已遮盖 ${result.totalHits} 处` : undefined}
              actions={
                source ? (
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={
                      copiedKey === 'audit' ? (
                        <Check className="w-3 h-3 text-success" strokeWidth={2} />
                      ) : (
                        <Copy className="w-3 h-3" strokeWidth={1.75} />
                      )
                    }
                    onClick={() => void copyText(auditSummary, 'audit', '已复制脱敏核对摘要（不含敏感原文）')}
                  >
                    {copiedKey === 'audit' ? '已复制摘要' : '复制核对摘要'}
                  </Button>
                ) : undefined
              }
            />
            {source && result.ok && (
              <div className="shrink-0 px-3 py-2 border-b border-separator/60 bg-list/30 space-y-1.5 text-caption">
                <div className="flex flex-wrap items-center gap-1.5">
                  {result.totalHits > 0 ? (
                    <>
                      <span className="text-tertiary">点击分类跳转定位：</span>
                      {result.breakdown
                        .filter((b) => b.count > 0)
                        .map((b) => (
                          <FilterChip key={b.label} active={false} count={b.count} onClick={() => cycleCategoryHit(b.label)}>
                            {b.label}
                          </FilterChip>
                        ))}
                    </>
                  ) : (
                    <span className="text-secondary">{auditSummary}</span>
                  )}
                </div>
                {activeHitInfo && <div className="text-accent font-mono">{activeHitInfo}</div>}
              </div>
            )}
            <CodeBlockViewer
              code={result.ok ? result.text : ''}
              language="plaintext"
              wrap
              emptyText="在左侧粘贴文本后自动脱敏"
            />
          </div>
        }
      />
    </WorkbenchLayout>
  )
}

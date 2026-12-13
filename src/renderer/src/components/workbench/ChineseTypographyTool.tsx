import { useMemo, useState } from 'react'
import { ArrowLeftRight, Check, Sparkles, Trash2, Type } from 'lucide-react'
import {
  formatChineseTypography,
  type ChineseConvertMode
} from '@shared/newPlugins'
import {
  computeTypographyLineDiff,
  splitDocumentSections,
  stitchSectionIntoDocument
} from '@shared/waveCBuiltinHelpers'
import { Button, SegmentedControl, Select } from '../../ui'
import { SplitPane } from './SplitPane'
import {
  PaneHeader,
  PasteClipboardButton,
  TextResultActions,
  WorkbenchLayout,
  useCopyFeedback,
  useUndoableClear,
  workbenchFlushEditorClass,
  useInitialToolText,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const SAMPLE_TEXT = `MarkVault是一款支持macOS和Windows的本地Markdown笔记应用,内置38个常用插件!
例如:在写周报或技术文档时,经常出现中英文混排没有空格,或者误用了半角逗号,导致排版不够清爽.
代码块与链接会自动跳过保护: \`const version="v2.0";\` 和 https://example.com/api?a=1&b=2 不会被改动.

\`\`\`ts
// 代码块里的内容原样保留
const msg = "Hello世界,不要改这里!";
\`\`\`


多余的空行与行尾空格也会自动整理干净.`

export default function ChineseTypographyTool(props: WorkbenchToolProps) {
  const [input, setInput] = useState('')
  useInitialToolText(props.initialText, setInput)
  const [panguSpacing, setPanguSpacing] = useState(true)
  const [normalizePunctuation, setNormalizePunctuation] = useState(true)
  const [trimWhitespace, setTrimWhitespace] = useState(true)
  const [convertMode, setConvertMode] = useState<ChineseConvertMode>('none')
  const [showDiff, setShowDiff] = useState(false)
  const [selectedSectionIdx, setSelectedSectionIdx] = useState<number>(-1)

  const { copyText } = useCopyFeedback(props.onToast)
  const { clearWithUndo, undoButton } = useUndoableClear(input, setInput, props.onToast)

  const sections = useMemo(() => splitDocumentSections(input), [input])
  const isOverLimit = input.length > 500_000
  const activeSection = useMemo(() => {
    if (selectedSectionIdx >= 0 && selectedSectionIdx < sections.length) return sections[selectedSectionIdx]
    if (isOverLimit && sections.length > 0) return sections[0]
    return null
  }, [isOverLimit, sections, selectedSectionIdx])

  const targetSlice = activeSection ? input.slice(activeSection.start, activeSection.end) : input

  const result = useMemo(
    () =>
      formatChineseTypography(targetSlice, {
        panguSpacing,
        normalizePunctuation,
        trimWhitespace,
        convertMode
      }),
    [targetSlice, panguSpacing, normalizePunctuation, trimWhitespace, convertMode]
  )

  // Always stitch processed section back with untouched head/tail so long-doc tail (e.g. END-1213) is NEVER lost!
  const fullStitchedOutput = useMemo(() => {
    if (!input) return ''
    if (activeSection) {
      return stitchSectionIntoDocument(input, activeSection, result.output)
    }
    if (result.truncated && input.length > 500_000) {
      return `${result.output}${input.slice(500_000)}`
    }
    return result.output
  }, [activeSection, input, result.output, result.truncated])

  const lineDiffs = useMemo(
    () => (showDiff ? computeTypographyLineDiff(targetSlice, result.output, 60) : []),
    [showDiff, targetSlice, result.output]
  )

  return (
    <WorkbenchLayout
      pluginId={props.pluginId}
      title="中文排版与简繁"
      subtitle="中英空格、标点规范与简繁转换，跳过代码与链接"
      icon={<Type className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      plugins={props.plugins}
      onClose={props.onClose}
      onSwitchPlugin={props.onSwitchPlugin}
      onOpenPluginCenter={props.onOpenPluginCenter}
      onPrimary={() => {
        if (result.output) void copyText(result.output, 'primary', '已复制排版结果')
      }}
      onCopyResult={() => {
        if (result.output) void copyText(result.output, 'copy', '已复制排版结果')
      }}
      flush
      toolbar={
        <>
          <Button
            size="sm"
            variant="secondary"
            pressed={panguSpacing}
            icon={panguSpacing ? <Check className="w-3.5 h-3.5 text-accent" strokeWidth={2} /> : undefined}
            onClick={() => setPanguSpacing((v) => !v)}
          >
            中英空格
          </Button>
          <Button
            size="sm"
            variant="secondary"
            pressed={normalizePunctuation}
            icon={normalizePunctuation ? <Check className="w-3.5 h-3.5 text-accent" strokeWidth={2} /> : undefined}
            onClick={() => setNormalizePunctuation((v) => !v)}
          >
            标点规范
          </Button>
          <Button
            size="sm"
            variant="secondary"
            pressed={trimWhitespace}
            icon={trimWhitespace ? <Check className="w-3.5 h-3.5 text-accent" strokeWidth={2} /> : undefined}
            onClick={() => setTrimWhitespace((v) => !v)}
          >
            清理空行
          </Button>
          <SegmentedControl
            size="sm"
            value={convertMode}
            onChange={(v) => setConvertMode(v as ChineseConvertMode)}
            options={[
              { value: 'none', label: '保持原字' },
              { value: 's2t', label: '简 → 繁' },
              { value: 't2s', label: '繁 → 简' }
            ]}
          />
          <div className="ml-auto flex items-center gap-1.5">
            {sections.length > 1 && (
              <Select
                controlSize="sm"
                className="w-44"
                ariaLabel="选择处理章节"
                value={String(activeSection ? activeSection.index : -1)}
                onChange={(e) => setSelectedSectionIdx(Number(e.target.value))}
              >
                {!isOverLimit && <option value="-1">整篇处理</option>}
                {sections.map((s) => (
                  <option key={s.index} value={String(s.index)}>
                    仅处理：{s.title}
                  </option>
                ))}
              </Select>
            )}
            <Button
              size="sm"
              variant={showDiff ? 'primary' : 'secondary'}
              disabled={!input}
              onClick={() => setShowDiff((v) => !v)}
            >
              查看变动 ({result.stats.totalChanges})
            </Button>
            <Button
              size="sm"
              variant="plain"
              icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                setInput(SAMPLE_TEXT)
                setSelectedSectionIdx(-1)
              }}
            >
              填入示例
            </Button>
          </div>
        </>
      }
      statusBar={
        <span>
          {input
            ? result.truncated
              ? `输入超出 50 万字上限，已安全截取前 50 万字并优化 ${result.stats.totalChanges} 处`
              : `共优化 ${result.stats.totalChanges} 处（空格 ${result.stats.spacingFixes} · 标点 ${result.stats.punctuationFixes} · 空行 ${result.stats.whitespaceFixes} · 简繁 ${result.stats.convertedChars}）`
            : '粘贴文章、周报或 Markdown 内容，右侧实时生成规范排版 · Cmd/Ctrl+Enter 快速复制'}
        </span>
      }
      actions={
        <>
          <Button
            size="sm"
            variant="secondary"
            disabled={!fullStitchedOutput || fullStitchedOutput === input}
            icon={<ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => {
              setInput(fullStitchedOutput)
              props.onToast(
                activeSection
                  ? `已将「${activeSection.title}」回填并与其余未处理部分完整拼接`
                  : '已将结果回填到左侧',
                'info'
              )
            }}
          >
            {activeSection ? '回填并保留其余章节' : '回填左侧'}
          </Button>
          <TextResultActions
            text={fullStitchedOutput}
            title="中文排版结果"
            tool={props}
            language=""
            compact
          />
        </>
      }
    >
      {showDiff && (
        <div className="shrink-0 max-h-40 overflow-y-auto mv-thin-scroll border-b border-separator bg-list/50 px-4 py-2 space-y-1 text-caption font-mono">
          <div className="font-sans text-secondary font-medium">
            受影响范围：{activeSection ? `${activeSection.title}（其余部分原样保留）` : '全文'} · 变更行数 {lineDiffs.length}
          </div>
          {lineDiffs.length === 0 ? (
            <div className="font-sans text-tertiary">当前规则下无内容变动</div>
          ) : (
            lineDiffs.map((d) => (
              <div key={d.lineNo} className="rounded-md border border-separator/60 bg-window px-2 py-1 space-y-0.5">
                <div className="text-danger">- L{d.lineNo}: {d.before}</div>
                <div className="text-success">+ L{d.lineNo}: {d.after}</div>
              </div>
            ))
          )}
        </div>
      )}
      <SplitPane
        storageKey="mv:split:chinese-typography"
        defaultRatio={50}
        first={
          <div className="flex flex-col h-full min-h-0">
            <PaneHeader
              title="原始文本"
              badge={<span className="text-caption text-tertiary tabular-nums">{input.length} 字</span>}
              actions={
                <>
                  <PasteClipboardButton onPaste={setInput} onToast={props.onToast} />
                  {undoButton}
                  {input && (
                    <Button
                      size="xs"
                      variant="plain"
                      icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={clearWithUndo}
                    >
                      清空
                    </Button>
                  )}
                </>
              }
            />
            <textarea
              className={workbenchFlushEditorClass}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="粘贴需要整理排版的中文文章、周报、公众号草稿或 Markdown 笔记……"
              spellCheck={false}
            />
          </div>
        }
        second={
          <div className="flex flex-col h-full min-h-0">
            <PaneHeader
              title="排版结果"
              badge={
                result.stats.totalChanges > 0 ? (
                  <span className="px-1.5 py-0.5 rounded-full bg-success-soft text-caption text-success tabular-nums">
                    已优化 {result.stats.totalChanges} 处
                  </span>
                ) : result.output ? (
                  <span className="text-caption text-tertiary tabular-nums">{result.output.length} 字 · 无需调整</span>
                ) : undefined
              }
            />
            <textarea
              className={workbenchFlushEditorClass}
              value={result.output}
              readOnly
              aria-label="排版结果"
              spellCheck={false}
            />
          </div>
        }
      />
    </WorkbenchLayout>
  )
}

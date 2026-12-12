import { useMemo, useState } from 'react'
import { ArrowLeftRight, Check, Sparkles, Trash2, Type } from 'lucide-react'
import {
  formatChineseTypography,
  type ChineseConvertMode
} from '@shared/newPlugins'
import { Button, SegmentedControl } from '../../ui'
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

  const { copyText } = useCopyFeedback(props.onToast)
  const { clearWithUndo, undoButton } = useUndoableClear(input, setInput, props.onToast)

  const result = useMemo(
    () =>
      formatChineseTypography(input, {
        panguSpacing,
        normalizePunctuation,
        trimWhitespace,
        convertMode
      }),
    [input, panguSpacing, normalizePunctuation, trimWhitespace, convertMode]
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
            size="xs"
            variant="secondary"
            aria-pressed={panguSpacing}
            icon={panguSpacing ? <Check className="w-3 h-3 text-accent" strokeWidth={2} /> : undefined}
            className={panguSpacing ? 'border-accent/50 bg-accent-soft/60 text-primary' : 'text-secondary'}
            onClick={() => setPanguSpacing((v) => !v)}
          >
            中英空格
          </Button>
          <Button
            size="xs"
            variant="secondary"
            aria-pressed={normalizePunctuation}
            icon={normalizePunctuation ? <Check className="w-3 h-3 text-accent" strokeWidth={2} /> : undefined}
            className={normalizePunctuation ? 'border-accent/50 bg-accent-soft/60 text-primary' : 'text-secondary'}
            onClick={() => setNormalizePunctuation((v) => !v)}
          >
            标点规范
          </Button>
          <Button
            size="xs"
            variant="secondary"
            aria-pressed={trimWhitespace}
            icon={trimWhitespace ? <Check className="w-3 h-3 text-accent" strokeWidth={2} /> : undefined}
            className={trimWhitespace ? 'border-accent/50 bg-accent-soft/60 text-primary' : 'text-secondary'}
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
            <Button
              size="xs"
              variant="plain"
              icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => setInput(SAMPLE_TEXT)}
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
            disabled={!result.output || result.output === input}
            icon={<ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => {
              setInput(result.output)
              props.onToast('已将结果回填到左侧', 'info')
            }}
          >
            回填左侧
          </Button>
          <TextResultActions
            text={result.output}
            title="中文排版结果"
            tool={props}
            language=""
            compact
          />
        </>
      }
    >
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

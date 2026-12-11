import { getPluginPageGuide } from '../data/pageGuides'
import React, { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  FilePlus2,
  FileText,
  Play,
  Replace,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
  WrapText
} from 'lucide-react'
import type { InstalledPluginRecord, PluginManifest } from '@shared/types'
import { Button, IconButton, PluginSheet, SegmentedControl, StandalonePluginContext } from '../ui'
import { executeSandboxedScriptPlugin, executeTransformPlugin } from '../utils/pluginRuntime'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'
import { SplitPane } from './workbench/SplitPane'
import { CodeBlockViewer } from './workbench/WorkbenchLayout'

interface TransformPluginRunnerModalProps {
  open: boolean
  plugin: PluginManifest | null
  initialText?: string | null
  plugins?: InstalledPluginRecord[]
  hasActiveNote?: boolean
  canCreateNote?: boolean
  canReplaceSelection?: boolean
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onInsertToNote?: (markdownBlock: string) => void | Promise<boolean | void>
  onReplaceSelection?: (text: string) => void
  onCreateNoteWithText?: (title: string, markdownBlock: string) => void | Promise<boolean | void>
  onExportPlugin?: (pluginId: string) => void
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}

function resolveInitialPluginInput(
  plugin: PluginManifest | null,
  initialText?: string | null
): string {
  if (!plugin) return ''
  if (initialText) return initialText
  try {
    const saved = localStorage.getItem(`mv:pluginDraft:${plugin.id}`)
    return saved ?? plugin.sampleInput ?? ''
  } catch {
    return plugin.sampleInput ?? ''
  }
}

export const TransformPluginRunnerModal: React.FC<TransformPluginRunnerModalProps> = ({
  open,
  plugin,
  initialText,
  plugins,
  hasActiveNote = false,
  canCreateNote,
  canReplaceSelection = false,
  onClose,
  onSwitchPlugin,
  onOpenPluginCenter,
  onInsertToNote,
  onReplaceSelection,
  onCreateNoteWithText,
  onExportPlugin,
  onToast
}) => {
  const standaloneCtx = useContext(StandalonePluginContext)
  const [input, setInput] = useState(() =>
    open && plugin ? resolveInitialPluginInput(plugin, initialText) : ''
  )
  const [execResult, setExecResult] = useState<
    { ok: true; output: string; info?: string } | { ok: false; error: string }
  >({ ok: true, output: '' })
  const [lastValidOutput, setLastValidOutput] = useState('')
  const [showErrorScreen, setShowErrorScreen] = useState(false)
  const [running, setRunning] = useState(false)
  const [elapsedMs, setElapsedMs] = useState<number | null>(null)
  const [splitMode, setSplitMode] = useState<'split' | 'first' | 'second'>('split')
  const [wrap, setWrap] = useState(true)
  const [outputView, setOutputView] = useState<'highlight' | 'raw'>('highlight')
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | null>(null)
  const errorDelayTimerRef = useRef<number | null>(null)
  const immediateRunRef = useRef(true)
  const runSeqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  // Pair draft text with its exact owning pluginId so switching plugins can never write Plugin A's text under Plugin B's key
  const draftStateRef = useRef<{ pluginId: string; text: string } | null>(null)
  const lastPluginRef = useRef<PluginManifest | null>(plugin)
  if (plugin) lastPluginRef.current = plugin
  const displayPlugin = plugin ?? lastPluginRef.current

  const flushDraft = useCallback(() => {
    const cur = draftStateRef.current
    if (!cur) return
    try {
      if (cur.text.length <= 256 * 1024) {
        localStorage.setItem(`mv:pluginDraft:${cur.pluginId}`, cur.text)
      }
    } catch {
      // ignore
    }
  }, [])

  useLayoutEffect(() => {
    if (!open || !plugin) return
    const nextText = resolveInitialPluginInput(plugin, initialText)
    draftStateRef.current = { pluginId: plugin.id, text: nextText }
    immediateRunRef.current = true
    setInput(nextText)
    setExecResult({ ok: true, output: '' })
    setLastValidOutput('')
    setShowErrorScreen(false)
    setRunning(false)
    setElapsedMs(null)
    setCopied(false)
    return () => {
      flushDraft()
    }
  }, [open, plugin, initialText, flushDraft])

  // True 400ms debounced draft save: cleanup only cancels pending timer (no synchronous write on every keystroke)
  useEffect(() => {
    if (!open || !plugin) return
    if (draftStateRef.current?.pluginId !== plugin.id) return
    draftStateRef.current = { pluginId: plugin.id, text: input }
    const timer = window.setTimeout(flushDraft, 400)
    return () => {
      window.clearTimeout(timer)
    }
  }, [open, plugin, input, flushDraft])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
      if (errorDelayTimerRef.current) window.clearTimeout(errorDelayTimerRef.current)
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [])

  const applyExecResult = useCallback(
    (
      res: { ok: true; output: string; info?: string } | { ok: false; error: string },
      immediateError: boolean
    ) => {
      if (errorDelayTimerRef.current) {
        window.clearTimeout(errorDelayTimerRef.current)
        errorDelayTimerRef.current = null
      }
      setExecResult(res)
      if (res.ok) {
        setLastValidOutput(res.output)
        setShowErrorScreen(false)
      } else if (immediateError) {
        setShowErrorScreen(true)
      } else {
        errorDelayTimerRef.current = window.setTimeout(() => {
          errorDelayTimerRef.current = null
          setShowErrorScreen(true)
        }, 360)
      }
    },
    []
  )

  const runPlugin = useCallback(
    async (targetPlugin: PluginManifest, text: string, immediateError = false) => {
      abortRef.current?.abort()
      abortRef.current = null
      const seq = ++runSeqRef.current
      if (!text.trim()) {
        applyExecResult({ ok: true, output: '' }, true)
        setRunning(false)
        return
      }
      const started = performance.now()
      if (targetPlugin.kind === 'script' && targetPlugin.scriptCode) {
        const controller = new AbortController()
        abortRef.current = controller
        setRunning(true)
        try {
          const res = await executeSandboxedScriptPlugin(targetPlugin.scriptCode, text, 2000, {
            signal: controller.signal,
            runKey: `plugin:${targetPlugin.id}:${seq}`
          })
          if (seq !== runSeqRef.current || controller.signal.aborted) return
          setElapsedMs(Math.round(performance.now() - started))
          applyExecResult(res, immediateError)
        } catch (err) {
          if (seq !== runSeqRef.current || controller.signal.aborted) return
          setElapsedMs(Math.round(performance.now() - started))
          applyExecResult(
            { ok: false, error: err instanceof Error ? err.message : '脚本执行异常' },
            immediateError
          )
        } finally {
          if (seq === runSeqRef.current) setRunning(false)
        }
        return
      }
      const res = executeTransformPlugin(targetPlugin, text)
      if (seq !== runSeqRef.current) return
      setElapsedMs(Math.round(performance.now() - started))
      applyExecResult(res.ok ? { ok: true, output: res.output } : res, immediateError)
      setRunning(false)
    },
    [applyExecResult]
  )

  // Debounce live execution while typing; run immediately on open/paste/sample/clear
  useEffect(() => {
    if (!open || !plugin) {
      abortRef.current?.abort()
      abortRef.current = null
      setRunning(false)
      return
    }
    const immediate = immediateRunRef.current || !input.trim()
    immediateRunRef.current = false
    const delay = immediate ? 0 : plugin.kind === 'script' ? 280 : 180
    const timer = window.setTimeout(() => {
      void runPlugin(plugin, input, immediate)
    }, delay)
    return () => {
      window.clearTimeout(timer)
      if (abortRef.current) {
        abortRef.current.abort()
        abortRef.current = null
        setRunning(false)
      }
    }
  }, [open, plugin, input, runPlugin])

  const handleCopy = useCallback(async () => {
    if (!execResult.ok || !execResult.output) return
    try {
      await navigator.clipboard.writeText(execResult.output)
      setCopied(true)
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1300)
      onToast?.('已复制插件转换结果', 'success')
    } catch {
      onToast?.('复制失败', 'error')
    }
  }, [execResult, onToast])

  const handlePaste = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text) {
        onToast?.('剪贴板为空', 'info')
        return
      }
      immediateRunRef.current = true
      setInput(text)
    } catch {
      onToast?.('读取剪贴板失败', 'error')
    }
  }, [onToast])

  if (!displayPlugin) return null
  const activePlugin = displayPlugin

  const outLang = activePlugin.outputLanguage || 'text'
  const formatMarkdownBlock = (body: string) => {
    if (outLang === 'markdown') return `\n${body}\n`
    let backticks = 2
    for (const m of body.matchAll(/`{3,}/g)) backticks = Math.max(backticks, m[0].length)
    const fence = '`'.repeat(backticks + 1)
    return `\n${fence}${outLang}\n${body}\n${fence}\n`
  }

  const handleInsert = async () => {
    if (!execResult.ok || !execResult.output || !onInsertToNote) return
    const ok = await onInsertToNote(formatMarkdownBlock(execResult.output))
    if (ok !== false && !standaloneCtx?.standalone) onClose()
  }

  const handleCreateNote = async () => {
    if (!execResult.ok || !execResult.output || !onCreateNoteWithText) return
    const ok = await onCreateNoteWithText(activePlugin.name, formatMarkdownBlock(execResult.output))
    if (ok !== false && !standaloneCtx?.standalone) onClose()
  }

  const displayOutput = execResult.ok ? execResult.output : lastValidOutput
  const renderFullError = !execResult.ok && (showErrorScreen || !lastValidOutput)

  return (
    <PluginSheet
      pluginId={activePlugin.id}
      pageGuide={getPluginPageGuide(activePlugin.id, activePlugin.name, activePlugin)}
      onPrimary={() => {
        if (!execResult.ok || !execResult.output) return
        if (canReplaceSelection && onReplaceSelection) {
          onReplaceSelection(execResult.output)
          onClose()
          return
        }
        void handleCopy()
      }}
      open={open}
      title={activePlugin.name}
      subtitle={activePlugin.description || '文本转换插件'}
      icon={<Wand2 className="w-4 h-4 text-accent" strokeWidth={2} />}
      closeOnBackdrop={false}
      preventEscInEditable
      maximizable
      headerExtra={
        <div className="flex items-center gap-2 min-w-0">
          <PluginQuickSwitcher
            plugins={plugins}
            activeId={activePlugin.id}
            compact
            onSwitchPlugin={onSwitchPlugin}
            onOpenPluginCenter={onOpenPluginCenter}
          />
          <SegmentedControl<'split' | 'first' | 'second'>
            value={splitMode}
            onChange={setSplitMode}
            options={[
              { value: 'split', label: '分栏' },
              { value: 'first', label: '输入' },
              { value: 'second', label: '输出' }
            ]}
          />
        </div>
      }
      onClose={onClose}
    >
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden select-none">
        {/* Toolbar + Pipeline / Sandbox Badge */}
        <div className="shrink-0 px-4 py-2.5 border-b border-separator/70 bg-list/40 dark:bg-sidebar/30 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap text-caption text-secondary">
            {activePlugin.kind === 'script' ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-success-soft text-success font-medium">
                <ShieldCheck className="w-3.5 h-3.5" strokeWidth={2} />
                <span>JS 沙箱运行</span>
              </span>
            ) : (
              <>
                <span className="font-semibold text-tertiary">流水线:</span>
                {(activePlugin.steps ?? []).map((step, i) => (
                  <span
                    key={i}
                    className="px-1.5 py-0.5 rounded-md bg-window dark:bg-elevated border border-separator/75 font-mono text-caption text-secondary"
                  >
                    {step.op}
                  </span>
                ))}
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {activePlugin.kind === 'script' && (
              <Button
                variant="secondary"
                size="sm"
                disabled={running}
                icon={<Play className="w-3 h-3" strokeWidth={2} />}
                onClick={() => void runPlugin(activePlugin, input, true)}
              >
                重新运行
              </Button>
            )}
            {activePlugin.sampleInput && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  immediateRunRef.current = true
                  setInput(activePlugin.sampleInput || '')
                }}
              >
                加载示例
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void handlePaste()}
            >
              粘贴
            </Button>
            {canReplaceSelection && onReplaceSelection && (
              <Button
                variant="primary"
                size="sm"
                disabled={!execResult.ok || !execResult.output}
                icon={<Replace className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => {
                  if (!execResult.ok || !execResult.output) return
                  onReplaceSelection(execResult.output)
                  onClose()
                }}
              >
                替换选中
              </Button>
            )}
            <Button
              variant={canReplaceSelection && onReplaceSelection ? 'secondary' : 'primary'}
              size="sm"
              data-guide-target="transform-output"
              disabled={!execResult.ok || !execResult.output}
              icon={
                copied ? (
                  <Check className="w-3.5 h-3.5" strokeWidth={2} />
                ) : (
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                )
              }
              onClick={() => void handleCopy()}
            >
              {copied ? '已复制' : '复制结果'}
            </Button>
            {hasActiveNote && onInsertToNote && (
              <IconButton
                label="插入到当前笔记"
                disabled={!execResult.ok || !execResult.output}
                onClick={() => void handleInsert()}
              >
                <FileText className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}
            {(canCreateNote ?? hasActiveNote) && onCreateNoteWithText && (
              <IconButton
                label="另存为新笔记"
                disabled={!execResult.ok || !execResult.output}
                onClick={() => void handleCreateNote()}
              >
                <FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}
            {onExportPlugin && (
              <IconButton label="导出 .mvplugin.json 插件包" onClick={() => onExportPlugin(activePlugin.id)}>
                <Download className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}
          </div>
        </div>

        {/* Resizable Dual Pane */}
        <SplitPane
          storageKey={`mv:split:transform:${activePlugin.id}`}
          defaultRatio={48}
          mode={splitMode}
          first={
            <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
              <div className="h-8 shrink-0 px-3.5 border-b border-separator/60 flex items-center justify-between text-caption text-secondary">
                <span className="font-semibold">输入内容</span>
                <div className="flex items-center gap-1">
                  {displayOutput && (
                    <IconButton
                      size="xs"
                      label="将输出结果回填到输入（链式转换）"
                      onClick={() => {
                        immediateRunRef.current = true
                        setInput(displayOutput)
                      }}
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  )}
                  {input && (
                    <IconButton
                      size="xs"
                      type="button"
                      onClick={() => {
                        immediateRunRef.current = true
                        setInput('')
                      }}
                      label="清空"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  )}
                </div>
              </div>
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={() => {
                  immediateRunRef.current = true
                }}
                spellCheck={false}
                placeholder="在此输入或粘贴文本…"
                className={`flex-1 min-h-0 w-full p-3.5 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[21px] text-primary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text ${
                  wrap ? 'whitespace-pre-wrap' : 'whitespace-pre'
                }`}
              />
            </div>
          }
          second={
            <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
              <div className="h-8 shrink-0 px-3.5 border-b border-separator/60 flex items-center justify-between gap-2 text-caption text-secondary">
                <span className="font-semibold shrink-0">
                  实时输出结果 {running ? '（运行中…）' : ''}
                </span>
                <div className="flex items-center gap-1.5 min-w-0">
                  {!execResult.ok && !renderFullError && (
                    <span className="text-caption text-warning truncate">保留上次结果…</span>
                  )}
                  {outLang !== 'text' && (
                    <SegmentedControl<'highlight' | 'raw'>
                      value={outputView}
                      onChange={setOutputView}
                      options={[
                        { value: 'highlight', label: '高亮' },
                        { value: 'raw', label: '纯文本' }
                      ]}
                    />
                  )}
                  <IconButton size="xs" active={wrap} label="切换自动换行" onClick={() => setWrap((v) => !v)}>
                    <WrapText className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                </div>
              </div>
              {renderFullError ? (
                <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2 overflow-auto mv-thin-scroll">
                  <AlertCircle className="w-6 h-6 text-danger shrink-0" strokeWidth={1.75} />
                  <div className="text-footnote font-medium text-danger">执行失败</div>
                  <div className="text-caption text-secondary break-all max-w-md">{execResult.error}</div>
                </div>
              ) : displayOutput ? (
                outLang !== 'text' && outputView === 'highlight' ? (
                  <CodeBlockViewer code={displayOutput} language={outLang} wrap={wrap} />
                ) : (
                  <textarea
                    readOnly
                    value={displayOutput}
                    spellCheck={false}
                    onFocus={(e) => e.currentTarget.select()}
                    className={`flex-1 min-h-0 w-full p-3.5 bg-window font-mono text-body leading-[21px] text-primary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text ${
                      wrap ? 'whitespace-pre-wrap' : 'whitespace-pre'
                    }`}
                  />
                )
              ) : execResult.ok && execResult.info ? (
                <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2 text-secondary">
                  <Sparkles className="w-5 h-5 text-accent" strokeWidth={1.75} />
                  <div className="text-footnote text-primary break-words max-w-md">{execResult.info}</div>
                </div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-tertiary space-y-1.5">
                  <Sparkles className="w-5 h-5 opacity-55" strokeWidth={1.75} />
                  <span className="text-caption">输入文本后实时呈现转换结果</span>
                </div>
              )}
            </div>
          }
        />

        {/* Bottom Status Bar */}
        <div className="h-8 shrink-0 px-3.5 border-t border-separator/70 bg-window flex items-center justify-between gap-2 text-caption text-tertiary tabular-nums">
          <div className="flex items-center gap-2 min-w-0 truncate">
            <span>输入 {input.length.toLocaleString()} 字符 · {input ? input.split('\n').length : 0} 行</span>
            {execResult.ok && (
              <>
                <span className="opacity-40">·</span>
                <span>输出 {execResult.output.length.toLocaleString()} 字符</span>
                {execResult.info && (
                  <>
                    <span className="opacity-40">·</span>
                    <span className="truncate">{execResult.info}</span>
                  </>
                )}
              </>
            )}
            {elapsedMs !== null && (
              <>
                <span className="opacity-40">·</span>
                <span>{elapsedMs} ms</span>
              </>
            )}
          </div>
          <span className="shrink-0">⌘↵ 复制结果</span>
        </div>
      </div>
    </PluginSheet>
  )
}

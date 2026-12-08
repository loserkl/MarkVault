import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlertCircle,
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
  Wand2
} from 'lucide-react'
import type { InstalledPluginRecord, PluginManifest } from '@shared/types'
import { Button, IconButton, PluginSheet } from '../ui'
import { executeSandboxedScriptPlugin, executeTransformPlugin } from '../utils/pluginRuntime'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'

interface TransformPluginRunnerModalProps {
  open: boolean
  plugin: PluginManifest | null
  initialText?: string | null
  plugins?: InstalledPluginRecord[]
  hasActiveNote?: boolean
  canReplaceSelection?: boolean
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onInsertToNote?: (markdownBlock: string) => void
  onReplaceSelection?: (text: string) => void
  onCreateNoteWithText?: (title: string, markdownBlock: string) => void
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
  const [input, setInput] = useState(() =>
    open && plugin ? resolveInitialPluginInput(plugin, initialText) : ''
  )
  const [execResult, setExecResult] = useState<
    { ok: true; output: string; info?: string } | { ok: false; error: string }
  >({ ok: true, output: '' })
  const [running, setRunning] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | null>(null)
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
    setInput(nextText)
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
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [])

  const runPlugin = useCallback(async (targetPlugin: PluginManifest, text: string) => {
    abortRef.current?.abort()
    abortRef.current = null
    const seq = ++runSeqRef.current
    if (!text) {
      setExecResult({ ok: true, output: '' })
      setRunning(false)
      return
    }
    if (targetPlugin.kind === 'script' && targetPlugin.scriptCode) {
      const controller = new AbortController()
      abortRef.current = controller
      setRunning(true)
      const res = await executeSandboxedScriptPlugin(targetPlugin.scriptCode, text, 2000, {
        signal: controller.signal,
        runKey: `plugin:${targetPlugin.id}:${seq}`
      })
      if (seq !== runSeqRef.current || controller.signal.aborted) return
      setExecResult(res)
      setRunning(false)
      return
    }
    const res = executeTransformPlugin(targetPlugin, text)
    if (seq !== runSeqRef.current) return
    setExecResult(res.ok ? { ok: true, output: res.output } : res)
    setRunning(false)
  }, [])

  // Debounce live execution for scripts & large declarative inputs; cancel in-flight script on close/switch
  useEffect(() => {
    if (!open || !plugin) {
      abortRef.current?.abort()
      abortRef.current = null
      setRunning(false)
      return
    }
    const delay = plugin.kind === 'script' ? 160 : input.length > 32_768 ? 120 : 0
    const timer = window.setTimeout(() => {
      void runPlugin(plugin, input)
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
      setInput(text)
    } catch {
      onToast?.('读取剪贴板失败', 'error')
    }
  }, [onToast])

  if (!displayPlugin) return null
  const activePlugin = displayPlugin

  const outLang = activePlugin.outputLanguage || 'text'
  const formatMarkdownBlock = (body: string) =>
    outLang === 'markdown' ? `\n${body}\n` : `\n\`\`\`${outLang}\n${body}\n\`\`\`\n`

  return (
    <PluginSheet
      pluginId={activePlugin.id}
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
      subtitle={`${activePlugin.description || '文本转换插件'} · v${activePlugin.version} · ${activePlugin.author}`}
      icon={<Wand2 className="w-4 h-4 text-accent" strokeWidth={2} />}
      closeOnBackdrop={false}
      preventEscInEditable
      maximizable
      headerExtra={
        <PluginQuickSwitcher
          plugins={plugins}
          activeId={activePlugin.id}
          onSwitchPlugin={onSwitchPlugin}
          onOpenPluginCenter={onOpenPluginCenter}
        />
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
                <span>Boop / JS 零权限沙箱执行（2s 超时保护）</span>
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
                onClick={() => void runPlugin(activePlugin, input)}
              >
                重新运行
              </Button>
            )}
            {activePlugin.sampleInput && (
              <Button variant="secondary" size="sm" onClick={() => setInput(activePlugin.sampleInput || '')}>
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
                onClick={() => {
                  if (!execResult.ok) return
                  onInsertToNote(formatMarkdownBlock(execResult.output))
                  onClose()
                }}
              >
                <FileText className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}
            {onCreateNoteWithText && (
              <IconButton
                label="另存为新笔记"
                disabled={!execResult.ok || !execResult.output}
                onClick={() => {
                  if (!execResult.ok) return
                  onCreateNoteWithText(activePlugin.name, formatMarkdownBlock(execResult.output))
                  onClose()
                }}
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

        {/* Dual Pane */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <div className="w-1/2 min-w-0 h-full border-r border-separator/70 flex flex-col">
            <div className="h-8 shrink-0 px-3.5 border-b border-separator/60 flex items-center justify-between text-caption text-secondary">
              <span className="font-semibold">输入内容</span>
              {input && (
                <IconButton size="xs"
                  type="button"
                  onClick={() => setInput('')}
                  label="清空"
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              )}
            </div>
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              spellCheck={false}
              placeholder="在此输入或粘贴文本…"
              className="flex-1 min-h-0 w-full p-3.5 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[21px] text-primary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text"
            />
          </div>

          <div className="w-1/2 min-w-0 h-full flex flex-col">
            <div className="h-8 shrink-0 px-3.5 border-b border-separator/60 flex items-center justify-between text-caption text-secondary">
              <span className="font-semibold">
                实时输出结果 {running ? '（运行中…）' : ''}
              </span>
              {execResult.ok && (
                <span className="text-caption text-tertiary tabular-nums">
                  {execResult.info ? `${execResult.info} · ` : ''}
                  {execResult.output.length.toLocaleString()} 字符
                </span>
              )}
            </div>
            {!execResult.ok ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2">
                <AlertCircle className="w-6 h-6 text-danger" strokeWidth={1.75} />
                <div className="text-footnote font-medium text-danger">执行失败</div>
                <div className="text-caption text-secondary break-all">{execResult.error}</div>
              </div>
            ) : execResult.output ? (
              <textarea
                readOnly
                value={execResult.output}
                spellCheck={false}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 min-h-0 w-full p-3.5 bg-window font-mono text-body leading-[21px] text-primary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text"
              />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-tertiary space-y-1.5">
                <Sparkles className="w-5 h-5 opacity-55" strokeWidth={1.75} />
                <span className="text-caption">输入文本后实时呈现转换结果</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </PluginSheet>
  )
}

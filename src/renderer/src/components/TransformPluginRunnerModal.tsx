import { getPluginPageGuide } from '../data/pageGuides'
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  FileText,
  KeyRound,
  Play,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
  WrapText
} from 'lucide-react'
import type { InstalledPluginRecord, PluginManifest } from '@shared/types'
import { isMarkdownFenceLanguage } from '@shared/markdownFence'
import type { PluginHandoffPayload } from '@shared/workbenchTypes'
import { normalizeScriptForHash, OFFICIAL_BATCH1_UPGRADED_MANIFESTS } from '@shared/officialPluginUpgrades'
import { isUnmodifiedBatch1OfficialExtension, runOfficialBatch1Fast } from '@shared/officialBatch1FastRunner'
import {
  generateUuidBatch,
  getCanonicalOfficialExtId,
  isWaveBOfficialExtId,
  runWaveBOfficialExtension,
  type LocalExtExecutionResult,
  type LocalExtOptions
} from '@shared/localExtensionEngine'
import { OFFICIAL_PLUGIN_CATALOG } from '../utils/officialPluginCatalog'
import { Button, Checkbox, formatShortcut, IconButton, PluginSheet, SegmentedControl, Select, StandalonePluginContext } from '../ui'
import { executeSandboxedScriptPlugin, executeTransformPlugin } from '../utils/pluginRuntime'
import { copyTextToClipboard, readTextFromClipboard } from '../utils/clipboardWrite'
import { usePref } from '../utils/prefs'
import {
  generateOfficialCredentials,
  maskSecretPreview,
  type CredentialKind,
  type OfficialPasswordResult
} from '../utils/securePasswordExt'
import {
  renderJsonApiDocMarkdown,
  type ApiContractRequired,
  type JsonApiDocField,
  type JsonApiDocFieldOverride
} from '../utils/jsonApiDocFormat'
import { deriveTransformRunnerState, type TransformExecResult } from '../utils/transformRunnerState'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'
import { TransformWaveBInspector, TransformWaveBToolbar } from './TransformWaveBPanel'
import { SplitPane } from './workbench/SplitPane'
import { CodeBlockViewer } from './workbench/WorkbenchLayout'

interface TransformPluginRunnerModalProps {
  open: boolean
  plugin: PluginManifest | null
  initialText?: string | null
  handoff?: PluginHandoffPayload | null
  onConsumeHandoff?: (id: string) => void
  onOpenPluginWithHandoff?: (targetId: string, payload: PluginHandoffPayload) => Promise<boolean>
  plugins?: InstalledPluginRecord[]
  hasActiveNote?: boolean
  canCreateNote?: boolean
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onInsertToNote?: (markdownBlock: string) => void | Promise<boolean | void>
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

function isOfficialPasswordExtension(plugin: PluginManifest | null): boolean {
  if (!plugin) return false
  if (plugin.id !== 'ext.password-gen' && plugin.id !== 'ext.password-gen.official') return false
  const officialCode = normalizeScriptForHash(OFFICIAL_BATCH1_UPGRADED_MANIFESTS['ext.password-gen']?.scriptCode)
  return normalizeScriptForHash(plugin.scriptCode) === officialCode
}

const OFFICIAL_CATALOG_BY_ID = new Map<string, PluginManifest>(
  OFFICIAL_PLUGIN_CATALOG.map((m) => [m.id, m] as const)
)

function countTextLines(text: string): number {
  if (!text) return 0
  let count = 1
  let idx = -1
  while ((idx = text.indexOf('\n', idx + 1)) !== -1) count++
  return count
}

function isUnmodifiedWaveBExtension(plugin: PluginManifest | null): boolean {
  if (!plugin || !isWaveBOfficialExtId(plugin.id)) return false
  const canonicalId = getCanonicalOfficialExtId(plugin.id)
  const official = OFFICIAL_CATALOG_BY_ID.get(canonicalId)
  if (!official) return false
  if (plugin.kind === 'script') {
    return normalizeScriptForHash(plugin.scriptCode) === normalizeScriptForHash(official.scriptCode)
  }
  if (plugin.kind === 'transform') {
    return JSON.stringify(plugin.steps ?? []) === JSON.stringify(official.steps ?? [])
  }
  return false
}

export const TransformPluginRunnerModal: React.FC<TransformPluginRunnerModalProps> = ({
  open,
  plugin,
  initialText,
  handoff,
  onConsumeHandoff,
  onOpenPluginWithHandoff,
  plugins,
  hasActiveNote = false,
  canCreateNote,
  onClose,
  onSwitchPlugin,
  onOpenPluginCenter,
  onInsertToNote,
  onCreateNoteWithText,
  onExportPlugin,
  onToast
}) => {
  const standaloneCtx = useContext(StandalonePluginContext)
  const [input, setInput] = useState(() =>
    open && plugin ? resolveInitialPluginInput(plugin, initialText) : ''
  )
  const [inputVersion, setInputVersion] = useState(1)
  const [resultVersion, setResultVersion] = useState(0)
  const [resultPluginId, setResultPluginId] = useState<string | null>(null)
  const [execResult, setExecResult] = useState<TransformExecResult>({ ok: true, output: '' })
  const [lastValidOutput, setLastValidOutput] = useState('')
  const [showErrorScreen, setShowErrorScreen] = useState(false)
  const [running, setRunning] = useState(false)
  const [elapsedMs, setElapsedMs] = useState<number | null>(null)
  const [splitMode, setSplitMode] = usePref('transformSplitMode')
  const [wrap, setWrap] = usePref('transformWrap')
  const [outputView, setOutputView] = usePref('transformOutputView')
  const [copied, setCopied] = useState(false)

  // Per-extension focused state (only rendered for matching official extensions)
  const [mdTableFormat, setMdTableFormat] = useState<'tsv' | 'csv'>('tsv')
  const [radixLegacy1024, setRadixLegacy1024] = useState(false)
  const [batchValidOnly, setBatchValidOnly] = useState(false)
  const [apiFieldOverrides, setApiFieldOverrides] = useState<Record<string, JsonApiDocFieldOverride>>({})
  const [selectedApiFieldPath, setSelectedApiFieldPath] = useState<string | null>(null)
  const [waveBOptions, setWaveBOptions] = useState<LocalExtOptions>({})
  const [waveBViewId, setWaveBViewId] = useState<string>('')
  const waveBOptionsRef = useRef<LocalExtOptions>(waveBOptions)
  waveBOptionsRef.current = waveBOptions
  const lastHandoffIdRef = useRef<string | null>(null)

  // Dedicated CSPRNG password form state for official ext.password-gen
  const [pwLength, setPwLength] = useState(16)
  const [pwCount, setPwCount] = useState(6)
  const [pwKind, setPwKind] = useState<CredentialKind>('strong')
  const [pwExcludeAmbiguous, setPwExcludeAmbiguous] = useState(true)
  const [pwResult, setPwResult] = useState<OfficialPasswordResult | null>(null)
  const [pwError, setPwError] = useState('')
  const [pwRevealedIdx, setPwRevealedIdx] = useState<Set<number>>(() => new Set())
  const [pwCopiedIdx, setPwCopiedIdx] = useState<number | null>(null)

  const inputTextareaRef = useRef<HTMLTextAreaElement | null>(null)
  const copyTimerRef = useRef<number | null>(null)
  const errorDelayTimerRef = useRef<number | null>(null)
  const immediateRunRef = useRef(true)
  const pastePendingRef = useRef(false)
  const runSeqRef = useRef(0)
  const inputVersionRef = useRef(1)
  const resultVersionRef = useRef(0)
  const resultPluginIdRef = useRef<string | null>(null)
  const execResultRef = useRef<TransformExecResult>(execResult)
  execResultRef.current = execResult
  const runningRef = useRef(running)
  runningRef.current = running
  const abortRef = useRef<AbortController | null>(null)
  // Pair draft text with its exact owning pluginId so switching plugins can never write Plugin A's text under Plugin B's key
  const draftStateRef = useRef<{ pluginId: string; text: string } | null>(null)
  const lastPluginRef = useRef<PluginManifest | null>(plugin)
  if (plugin) lastPluginRef.current = plugin
  const displayPlugin = plugin ?? lastPluginRef.current
  const isOfficialPassword = isOfficialPasswordExtension(displayPlugin)

  const flushDraft = useCallback(() => {
    const cur = draftStateRef.current
    if (!cur) return
    try {
      if (cur.text.length <= 128 * 1024) {
        localStorage.setItem(`mv:pluginDraft:${cur.pluginId}`, cur.text)
      }
    } catch {
      // ignore
    }
  }, [])

  const updateInput = useCallback((nextText: string, immediate = false) => {
    immediateRunRef.current = immediate
    inputVersionRef.current += 1
    setInputVersion(inputVersionRef.current)
    setInput(nextText)
    if (!nextText.trim()) {
      // Immediately invalidate & clear previous result when input is emptied
      setLastValidOutput('')
      setShowErrorScreen(false)
    }
  }, [])

  useLayoutEffect(() => {
    if (!open || !plugin) return
    const nextText = resolveInitialPluginInput(plugin, initialText)
    draftStateRef.current = { pluginId: plugin.id, text: nextText }
    immediateRunRef.current = true
    inputVersionRef.current += 1
    const v = inputVersionRef.current
    resultVersionRef.current = 0
    resultPluginIdRef.current = null
    setInputVersion(v)
    setResultVersion(0)
    setResultPluginId(null)
    setInput(nextText)
    setExecResult({ ok: true, output: '' })
    setLastValidOutput('')
    setShowErrorScreen(false)
    setRunning(false)
    setElapsedMs(null)
    setCopied(false)
    setMdTableFormat('tsv')
    setRadixLegacy1024(false)
    setBatchValidOnly(false)
    setApiFieldOverrides({})
    setSelectedApiFieldPath(null)
    setWaveBOptions({})
    setWaveBViewId('')
    setPwResult(null)
    setPwError('')
    setPwRevealedIdx(new Set())
    setPwCopiedIdx(null)
    return () => {
      flushDraft()
    }
  }, [open, plugin, initialText, flushDraft])

  // Debounced draft save via idle callback so large pastes never hitch the main thread
  useEffect(() => {
    if (!open || !plugin) return
    if (draftStateRef.current?.pluginId !== plugin.id) return
    draftStateRef.current = { pluginId: plugin.id, text: input }
    let idleId: number | null = null
    const timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(() => flushDraft(), { timeout: 1000 })
      } else {
        flushDraft()
      }
    }, 450)
    return () => {
      window.clearTimeout(timer)
      if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId)
      }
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
      targetPluginId: string,
      version: number,
      res: TransformExecResult,
      immediateError: boolean
    ) => {
      if (errorDelayTimerRef.current) {
        window.clearTimeout(errorDelayTimerRef.current)
        errorDelayTimerRef.current = null
      }
      resultPluginIdRef.current = targetPluginId
      resultVersionRef.current = version
      execResultRef.current = res
      setResultPluginId(targetPluginId)
      setResultVersion(version)
      setExecResult(res)
      if (res.ok) {
        setLastValidOutput(res.output)
        setShowErrorScreen(false)
      } else if (immediateError) {
        setLastValidOutput('')
        setShowErrorScreen(true)
      } else {
        errorDelayTimerRef.current = window.setTimeout(() => {
          errorDelayTimerRef.current = null
          setShowErrorScreen(true)
        }, 180)
      }
    },
    []
  )

  // Accept text-transfer handoff (e.g. Base64 Encode -> Base64 Decode)
  useEffect(() => {
    if (!open || !handoff || handoff.kind !== 'text-transfer') return
    if (handoff.id === lastHandoffIdRef.current) return
    lastHandoffIdRef.current = handoff.id
    onConsumeHandoff?.(handoff.id)
    updateInput(handoff.text, true)
  }, [open, handoff, onConsumeHandoff, updateInput])

  const updateWaveBOptions = useCallback((patch: Partial<LocalExtOptions>) => {
    immediateRunRef.current = true
    inputVersionRef.current += 1
    setInputVersion(inputVersionRef.current)
    setWaveBOptions((prev) => ({ ...prev, ...patch }))
  }, [])

  const handleRegenerateUuids = useCallback(() => {
    const n = Number(input.trim() || '5')
    const count = Number.isInteger(n) && n >= 1 && n <= 200 ? n : 5
    updateWaveBOptions({ uuidSeedBatch: generateUuidBatch(count) })
  }, [input, updateWaveBOptions])

  const runPlugin = useCallback(
    async (targetPlugin: PluginManifest, text: string, version: number, immediateError = false) => {
      if (isOfficialPasswordExtension(targetPlugin)) {
        setRunning(false)
        return
      }
      abortRef.current?.abort()
      abortRef.current = null
      const seq = ++runSeqRef.current
      if (!text.trim() && !(getCanonicalOfficialExtId(targetPlugin.id) === 'ext.list-set-compare' && waveBOptionsRef.current.listSplitB?.trim())) {
        applyExecResult(targetPlugin.id, version, { ok: true, output: '' }, true)
        setRunning(false)
        return
      }
      const started = performance.now()
      if (isUnmodifiedWaveBExtension(targetPlugin)) {
        let curOpts = waveBOptionsRef.current
        if (getCanonicalOfficialExtId(targetPlugin.id) === 'ext.uuid-batch') {
          const requested = Number(text.trim() || '5')
          if (
            Number.isInteger(requested) &&
            requested >= 1 &&
            requested <= 200 &&
            curOpts.uuidSeedBatch?.length !== requested
          ) {
            const freshBatch = generateUuidBatch(requested)
            curOpts = { ...curOpts, uuidSeedBatch: freshBatch }
            waveBOptionsRef.current = curOpts
            setWaveBOptions(curOpts)
          }
        }
        const extRes = runWaveBOfficialExtension(targetPlugin.id, text, curOpts)
        if (extRes) {
          if (seq !== runSeqRef.current) return
          setElapsedMs(Math.round(performance.now() - started))
          if (!extRes.ok) {
            applyExecResult(targetPlugin.id, version, { ok: false, error: extRes.error || '执行失败' }, immediateError)
          } else if (extRes.blockingConflict) {
            applyExecResult(
              targetPlugin.id,
              version,
              {
                ok: false,
                error: extRes.conflicts?.[0]?.message || '存在冲突，请先修正后再复制或插入',
                meta: { kind: 'wave-b-ext', result: extRes }
              },
              true
            )
          } else {
            applyExecResult(
              targetPlugin.id,
              version,
              {
                ok: true,
                output: extRes.output,
                meta: { kind: 'wave-b-ext', result: extRes }
              },
              immediateError
            )
          }
          setRunning(false)
          return
        }
      }
      const effectiveInput =
        (targetPlugin.id === 'ext.radix-unit-calc' || targetPlugin.id === 'ext.radix-unit-calc.official') &&
        radixLegacy1024
          ? `#mode:legacy1024\n${text}`
          : text
      if (isUnmodifiedBatch1OfficialExtension(targetPlugin)) {
        const fastRes = runOfficialBatch1Fast(targetPlugin.id, effectiveInput)
        if (fastRes) {
          if (seq !== runSeqRef.current) return
          setElapsedMs(Math.round(performance.now() - started))
          applyExecResult(targetPlugin.id, version, fastRes, immediateError)
          setRunning(false)
          return
        }
      }
      if (targetPlugin.kind === 'script' && targetPlugin.scriptCode) {
        const controller = new AbortController()
        abortRef.current = controller
        setRunning(true)
        try {
          const res = await executeSandboxedScriptPlugin(targetPlugin.scriptCode, effectiveInput, 2000, {
            signal: controller.signal,
            runKey: `plugin:${targetPlugin.id}:${seq}`
          })
          if (seq !== runSeqRef.current || controller.signal.aborted) return
          setElapsedMs(Math.round(performance.now() - started))
          applyExecResult(targetPlugin.id, version, res, immediateError)
        } catch (err) {
          if (seq !== runSeqRef.current || controller.signal.aborted) return
          setElapsedMs(Math.round(performance.now() - started))
          applyExecResult(
            targetPlugin.id,
            version,
            { ok: false, error: err instanceof Error ? err.message : '脚本执行异常' },
            immediateError
          )
        } finally {
          if (seq === runSeqRef.current) setRunning(false)
        }
        return
      }
      const res = executeTransformPlugin(targetPlugin, effectiveInput)
      if (seq !== runSeqRef.current) return
      setElapsedMs(Math.round(performance.now() - started))
      applyExecResult(
        targetPlugin.id,
        version,
        res.ok ? { ok: true, output: res.output } : res,
        immediateError
      )
      setRunning(false)
    },
    [applyExecResult, radixLegacy1024]
  )

  // Debounce live execution while typing; run immediately on open/paste/sample/clear
  useEffect(() => {
    if (!open || !plugin) {
      abortRef.current?.abort()
      abortRef.current = null
      setRunning(false)
      return
    }
    if (isOfficialPasswordExtension(plugin)) {
      setRunning(false)
      return
    }
    const version = inputVersion
    const immediate = immediateRunRef.current || !input.trim()
    immediateRunRef.current = false
    const isFastNative =
      plugin.kind !== 'script' ||
      isUnmodifiedWaveBExtension(plugin) ||
      isUnmodifiedBatch1OfficialExtension(plugin)
    const delay = immediate ? 0 : isFastNative ? 45 : 100
    const timer = window.setTimeout(() => {
      void runPlugin(plugin, input, version, immediate)
    }, delay)
    return () => {
      window.clearTimeout(timer)
      if (abortRef.current) {
        abortRef.current.abort()
        abortRef.current = null
        setRunning(false)
      }
    }
  }, [open, plugin, input, inputVersion, radixLegacy1024, waveBOptions, runPlugin])

  // Derive active structured output for the enhanced official extensions
  const activeMeta =
    resultPluginId === displayPlugin?.id && resultVersion === inputVersion ? execResult.meta : undefined

  const waveBResult = useMemo<LocalExtExecutionResult | null>(() => {
    if (activeMeta?.kind === 'wave-b-ext' && activeMeta.result) {
      return activeMeta.result as LocalExtExecutionResult
    }
    return null
  }, [activeMeta])

  const activeWaveBView = useMemo(() => {
    if (!waveBResult?.views || waveBResult.views.length === 0) return null
    return (
      waveBResult.views.find((v) => v.id === waveBViewId) ??
      waveBResult.views.find((v) => v.id === waveBResult.defaultViewId) ??
      waveBResult.views[0]
    )
  }, [waveBResult, waveBViewId])

  const inputLineCount = useMemo(() => countTextLines(input), [input])

  const resolvedOutputText = useMemo(() => {
    if (isOfficialPassword) {
      return pwResult && !pwError ? pwResult.text : ''
    }
    if (waveBResult) {
      if (!execResult.ok || waveBResult.blockingConflict) return ''
      return activeWaveBView ? activeWaveBView.output : waveBResult.output
    }
    if (activeMeta?.kind === 'md-table-to-tsv' && execResult.ok) {
      const target = mdTableFormat === 'csv' ? activeMeta.csv : activeMeta.tsv
      if (typeof target === 'string') return target
    }
    if (activeMeta?.kind === 'json-api-doc' && execResult.ok && Array.isArray(activeMeta.fields)) {
      return renderJsonApiDocMarkdown(activeMeta.fields as JsonApiDocField[], apiFieldOverrides)
    }
    if (
      activeMeta?.kind === 'batch-tpl-generator' &&
      !execResult.ok &&
      batchValidOnly &&
      typeof activeMeta.validOutput === 'string' &&
      activeMeta.validOutput.length > 0
    ) {
      return activeMeta.validOutput
    }
    return execResult.ok ? execResult.output : ''
  }, [
    isOfficialPassword,
    pwResult,
    pwError,
    waveBResult,
    activeWaveBView,
    activeMeta,
    execResult,
    mdTableFormat,
    apiFieldOverrides,
    batchValidOnly
  ])

  const effectiveExecForState: TransformExecResult = useMemo(() => {
    if (
      activeMeta?.kind === 'batch-tpl-generator' &&
      !execResult.ok &&
      batchValidOnly &&
      typeof activeMeta.validOutput === 'string' &&
      activeMeta.validOutput.length > 0
    ) {
      return { ok: true, output: activeMeta.validOutput, meta: activeMeta }
    }
    if (execResult.ok) {
      return { ...execResult, output: resolvedOutputText }
    }
    return execResult
  }, [activeMeta, execResult, batchValidOnly, resolvedOutputText])

  const derived = deriveTransformRunnerState({
    pluginId: displayPlugin?.id ?? '',
    input,
    inputVersion,
    resultPluginId,
    resultVersion,
    running,
    execResult: effectiveExecForState
  })

  const canSubmit = isOfficialPassword
    ? Boolean(pwResult && !pwError && pwResult.items.length > 0)
    : derived.canSubmit

  // Live synchronous ref guard so even a same-tick shortcut right after typing cannot submit stale output
  const liveCanSubmit = useCallback((): boolean => {
    if (isOfficialPassword) {
      return Boolean(pwResult && !pwError && pwResult.items.length > 0)
    }
    if (!displayPlugin) return false
    if (runningRef.current) return false
    if (resultPluginIdRef.current !== displayPlugin.id) return false
    if (resultVersionRef.current !== inputVersionRef.current) return false
    if (!resolvedOutputText) return false
    if (effectiveExecForState.ok) return true
    return false
  }, [isOfficialPassword, pwResult, pwError, displayPlugin, resolvedOutputText, effectiveExecForState.ok])

  const handleGenerateOfficialPasswords = useCallback(() => {
    setPwError('')
    setPwCopiedIdx(null)
    setPwRevealedIdx(new Set())
    try {
      const generated = generateOfficialCredentials({
        length: pwLength,
        count: pwCount,
        kind: pwKind,
        excludeAmbiguous: pwExcludeAmbiguous
      })
      setPwResult(generated)
      onToast?.(`已使用本地密码学随机源生成 ${generated.items.length} 条`, 'success')
    } catch (err) {
      setPwResult(null)
      const msg = err instanceof Error ? err.message : '本地密码学随机源不可用，已停止生成'
      setPwError(msg)
      onToast?.(msg, 'error')
    }
  }, [pwLength, pwCount, pwKind, pwExcludeAmbiguous, onToast])

  const handleCopySingleSecret = useCallback(
    async (secret: string, idx: number) => {
      try {
        const ok = await copyTextToClipboard(secret)
        if (!ok) {
          onToast?.('复制失败', 'error')
          return
        }
        setPwCopiedIdx(idx)
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => setPwCopiedIdx(null), 1300)
        onToast?.('已复制单条凭据', 'success')
      } catch {
        onToast?.('复制失败', 'error')
      }
    },
    [onToast]
  )

  const handleCopy = useCallback(async () => {
    if (!liveCanSubmit() || !resolvedOutputText) return
    try {
      const ok = await copyTextToClipboard(resolvedOutputText)
      if (!ok) {
        onToast?.('复制失败', 'error')
        return
      }
      setCopied(true)
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1300)
    } catch {
      onToast?.('复制失败', 'error')
    }
  }, [liveCanSubmit, resolvedOutputText, onToast])

  const handlePaste = useCallback(async () => {
    try {
      const text = await readTextFromClipboard()
      if (!text) {
        onToast?.('剪贴板为空', 'info')
        return
      }
      updateInput(text, true)
    } catch {
      onToast?.('读取剪贴板失败', 'error')
    }
  }, [onToast, updateInput])

  const selectInputLine = useCallback((lineOneBased: number) => {
    const el = inputTextareaRef.current
    if (!el) return
    const lines = el.value.split('\n')
    const idx = Math.max(0, Math.min(lines.length - 1, lineOneBased - 1))
    let start = 0
    for (let i = 0; i < idx; i++) start += lines[i].length + 1
    const end = start + lines[idx].length
    el.focus()
    el.setSelectionRange(start, end)
  }, [])

  if (!displayPlugin) return null
  const activePlugin = displayPlugin

  const outLang =
    activeWaveBView?.language ??
    waveBResult?.language ??
    (activeMeta?.kind === 'md-table-to-tsv'
      ? 'text'
      : activePlugin.outputLanguage || 'text')

  const allowNoteInsert = activeWaveBView?.allowInsert !== false

  const handleWaveBHandoff = (targetPluginId: string, text?: string) => {
    if (onOpenPluginWithHandoff && text !== undefined) {
      void onOpenPluginWithHandoff(targetPluginId, {
        id: `ext-transfer-${Date.now()}`,
        kind: 'text-transfer',
        sourcePluginId: activePlugin.id,
        text,
        createdAt: Date.now()
      })
    } else {
      onSwitchPlugin?.(targetPluginId)
    }
  }

  const formatMarkdownBlock = (body: string) => {
    if (isMarkdownFenceLanguage(outLang)) return `\n${body}\n`
    let backticks = 2
    for (const m of body.matchAll(/`{3,}/g)) backticks = Math.max(backticks, m[0].length)
    const fence = '`'.repeat(backticks + 1)
    return `\n${fence}${outLang}\n${body}\n${fence}\n`
  }

  const handleInsert = async () => {
    if (!liveCanSubmit() || !resolvedOutputText || !onInsertToNote || !allowNoteInsert) return
    const ok = await onInsertToNote(formatMarkdownBlock(resolvedOutputText))
    if (ok !== false && !standaloneCtx?.standalone) onClose()
  }

  const handleCreateNote = async () => {
    if (!liveCanSubmit() || !resolvedOutputText || !onCreateNoteWithText) return
    const ok = await onCreateNoteWithText(activePlugin.name, formatMarkdownBlock(resolvedOutputText))
    if (ok !== false && !standaloneCtx?.standalone) onClose()
  }

  const displayOutput = isOfficialPassword
    ? resolvedOutputText
    : derived.isStale
      ? lastValidOutput
      : effectiveExecForState.ok
        ? resolvedOutputText
        : lastValidOutput

  const renderFullError =
    !isOfficialPassword &&
    !derived.isStale &&
    !effectiveExecForState.ok &&
    (showErrorScreen || !lastValidOutput)

  const sqlInsertMeta =
    activeMeta?.kind === 'excel-to-sql-insert'
      ? (activeMeta as {
          delimiter?: string
          rowCount?: number
          colCount?: number
          columns?: Array<{ source: string; sql: string; sample: string }>
        })
      : null

  const mdTableMeta =
    activeMeta?.kind === 'excel-to-md-table'
      ? (activeMeta as {
          delimiter?: string
          summary?: string
          headers?: string[]
          rows?: Array<{ line: number; cells: string[] }>
        })
      : null

  const mdToTsvMeta =
    activeMeta?.kind === 'md-table-to-tsv'
      ? (activeMeta as { colCount?: number; headers?: string[]; tsv?: string; csv?: string })
      : null

  const radixMeta =
    activeMeta?.kind === 'radix-unit-calc'
      ? (activeMeta as { legacy1024?: boolean; hasStorageUnits?: boolean })
      : null

  const jsonApiMeta =
    activeMeta?.kind === 'json-api-doc' && Array.isArray(activeMeta.fields)
      ? (activeMeta as { sampleCount?: number; fields: JsonApiDocField[] })
      : null

  const batchTplMeta =
    activeMeta?.kind === 'batch-tpl-generator'
      ? (activeMeta as {
          delimiter?: string
          placeholders?: string[]
          totalRows?: number
          validCount?: number
          invalidRows?: Array<{ recordIndex: number; line: number; missingCols: number[]; preview: string }>
          validOutput?: string
        })
      : null

  return (
    <PluginSheet
      pluginId={activePlugin.id}
      pageGuide={getPluginPageGuide(activePlugin.id, activePlugin.name, activePlugin)}
      onPrimary={() => {
        if (isOfficialPassword) {
          handleGenerateOfficialPasswords()
          return
        }
        if (!liveCanSubmit()) return
        void handleCopy()
      }}
      open={open}
      title={activePlugin.name}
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
          {!isOfficialPassword && (
            <SegmentedControl<'split' | 'first' | 'second'>
              size="sm"
              value={splitMode}
              onChange={setSplitMode}
              options={[
                { value: 'split', label: '分栏' },
                { value: 'first', label: '输入' },
                { value: 'second', label: '输出' }
              ]}
            />
          )}
        </div>
      }
      onClose={onClose}
    >
      {isOfficialPassword ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden select-none bg-window">
          <div className="shrink-0 px-4 py-3 border-b border-separator/70 bg-list/40 dark:bg-sidebar/30 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 text-caption text-secondary">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-success-soft text-success font-medium">
                <KeyRound className="w-3.5 h-3.5" strokeWidth={2} />
                <span>本地密码学随机源 (CSPRNG)</span>
              </span>
              <label className="inline-flex items-center gap-1.5">
                <span>类型</span>
                <Select
                  controlSize="sm"
                  ariaLabel="生成类型"
                  className="w-40"
                  value={pwKind}
                  onChange={(e) => setPwKind(e.target.value as CredentialKind)}
                >
                  <option value="strong">高强度密码（含符号）</option>
                  <option value="alnum">纯字母数字密码</option>
                  <option value="token">API Secret Token</option>
                </Select>
              </label>
              <label className="inline-flex items-center gap-1.5">
                <span>长度</span>
                <input
                  type="number"
                  min={pwKind === 'token' ? 16 : 8}
                  max={pwKind === 'token' ? 128 : 64}
                  value={pwLength}
                  onChange={(e) => setPwLength(Math.max(8, Math.min(128, Number(e.target.value) || 16)))}
                  className="w-16 h-7 px-2 rounded-md bg-window border border-separator text-footnote text-primary font-mono focus:outline-none focus:border-accent"
                />
              </label>
              <label className="inline-flex items-center gap-1.5">
                <span>数量</span>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={pwCount}
                  onChange={(e) => setPwCount(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
                  className="w-14 h-7 px-2 rounded-md bg-window border border-separator text-footnote text-primary font-mono focus:outline-none focus:border-accent"
                />
              </label>
              {pwKind !== 'token' && (
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <Checkbox checked={pwExcludeAmbiguous} onChange={(e) => setPwExcludeAmbiguous(e.target.checked)} />
                  <span>排除易混淆字符</span>
                </label>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant="primary"
                size="sm"
                icon={<KeyRound className="w-3.5 h-3.5" strokeWidth={2} />}
                onClick={handleGenerateOfficialPasswords}
              >
                生成
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={!canSubmit}
                icon={copied ? <Check className="w-3.5 h-3.5" strokeWidth={2} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => void handleCopy()}
              >
                {copied ? '已复制全部' : '复制全部'}
              </Button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-2.5">
            {pwError ? (
              <div role="alert" className="p-4 rounded-xl bg-danger-soft/70 border border-danger/25 flex items-start gap-2.5 text-footnote text-danger">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={2} />
                <div>
                  <div className="font-semibold">已停止生成</div>
                  <div className="text-caption mt-0.5">{pwError}</div>
                </div>
              </div>
            ) : pwResult ? (
              <>
                <div className="text-caption text-secondary flex items-center justify-between">
                  <span>{pwResult.headerLabel} · 共 {pwResult.items.length} 条（默认遮挡显示）</span>
                  <span className="text-tertiary">仅点击「生成」时刷新</span>
                </div>
                <div className="space-y-1.5">
                  {pwResult.items.map((secret, idx) => {
                    const revealed = pwRevealedIdx.has(idx)
                    return (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-separator/80 bg-[var(--mv-code-card-bg)]"
                      >
                        <code className="font-mono text-body text-primary break-all select-text">
                          {revealed ? secret : maskSecretPreview(secret)}
                        </code>
                        <div className="flex items-center gap-1 shrink-0">
                          <IconButton
                            size="xs"
                            label={revealed ? '隐藏明文' : '显示明文'}
                            onClick={() => {
                              setPwRevealedIdx((prev) => {
                                const next = new Set(prev)
                                if (next.has(idx)) next.delete(idx)
                                else next.add(idx)
                                return next
                              })
                            }}
                          >
                            {revealed ? <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} /> : <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />}
                          </IconButton>
                          <Button
                            variant="secondary"
                            size="xs"
                            icon={
                              pwCopiedIdx === idx ? (
                                <Check className="w-3 h-3 text-success" strokeWidth={2} />
                              ) : (
                                <Copy className="w-3 h-3" strokeWidth={1.75} />
                              )
                            }
                            onClick={() => void handleCopySingleSecret(secret, idx)}
                          >
                            {pwCopiedIdx === idx ? '已复制' : '复制'}
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-secondary py-12">
                <KeyRound className="w-6 h-6 text-tertiary opacity-70" strokeWidth={1.75} />
                <div className="text-footnote">选择长度、数量与类型后，点击「生成」使用本地密码学随机源创建凭据</div>
              </div>
            )}
          </div>

          <div className="h-8 shrink-0 px-3.5 border-t border-separator/70 bg-window flex items-center justify-between gap-2 text-caption text-tertiary tabular-nums">
            <span>仅本机计算 · 不写入剪贴板历史或云端</span>
            <span>{formatShortcut('Mod+Enter')} 生成</span>
          </div>
        </div>
      ) : (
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
              {(sqlInsertMeta?.delimiter || mdTableMeta?.delimiter || batchTplMeta?.delimiter) && (
                <span className="px-2 py-0.5 rounded-full bg-subtle border border-separator/70 text-caption text-secondary">
                  识别分隔符：{sqlInsertMeta?.delimiter ?? mdTableMeta?.delimiter ?? batchTplMeta?.delimiter}
                </span>
              )}
              {(activePlugin.id === 'ext.radix-unit-calc' || activePlugin.id === 'ext.radix-unit-calc.official') &&
                radixMeta?.hasStorageUnits && (
                  <SegmentedControl<'si' | 'legacy'>
                    size="sm"
                    value={radixLegacy1024 ? 'legacy' : 'si'}
                    onChange={(mode) => {
                      immediateRunRef.current = true
                      inputVersionRef.current += 1
                      setInputVersion(inputVersionRef.current)
                      setRadixLegacy1024(mode === 'legacy')
                    }}
                    options={[
                      { value: 'si', label: 'SI 十进制 (MB=1000²)' },
                      { value: 'legacy', label: '旧 1024 口径' }
                    ]}
                  />
                )}
              {isUnmodifiedWaveBExtension(activePlugin) && (
                <TransformWaveBToolbar
                  pluginId={activePlugin.id}
                  options={waveBOptions}
                  result={waveBResult}
                  onChangeOptions={updateWaveBOptions}
                  onRegenerateUuids={handleRegenerateUuids}
                  onHandoff={handleWaveBHandoff}
                />
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {activePlugin.kind === 'script' && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={running}
                  icon={<Play className="w-3 h-3" strokeWidth={2} />}
                  onClick={() => {
                    inputVersionRef.current += 1
                    const v = inputVersionRef.current
                    setInputVersion(v)
                    void runPlugin(activePlugin, input, v, true)
                  }}
                >
                  重新运行
                </Button>
              )}
              {activePlugin.sampleInput && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => updateInput(activePlugin.sampleInput || '', true)}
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
              <Button
                variant="primary"
                size="sm"
                data-guide-target="transform-output"
                disabled={!canSubmit}
                icon={
                  copied ? (
                    <Check className="w-3.5 h-3.5" strokeWidth={2} />
                  ) : (
                    <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )
                }
                onClick={() => void handleCopy()}
              >
                {copied
                  ? '已复制'
                  : activeWaveBView?.copyLabel
                    ? activeWaveBView.copyLabel
                    : mdToTsvMeta
                      ? mdTableFormat === 'csv'
                        ? '复制 CSV'
                        : '复制 TSV'
                      : '复制结果'}
              </Button>
              {hasActiveNote && onInsertToNote && (
                <IconButton
                  label={allowNoteInsert ? '插入到当前笔记' : '当前二进制预览不可插入为纯文本'}
                  disabled={!canSubmit || !allowNoteInsert}
                  onClick={() => void handleInsert()}
                >
                  <FileText className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              )}
              {(canCreateNote ?? hasActiveNote) && onCreateNoteWithText && (
                <IconButton
                  label={allowNoteInsert ? '另存为新笔记' : '当前二进制预览不可另存为纯文本笔记'}
                  disabled={!canSubmit || !allowNoteInsert}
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
                <div className="mv-plugin-pane-header h-[36px] shrink-0 px-3.5 flex items-center justify-between gap-2 text-caption text-secondary overflow-hidden">
                  <span className="font-semibold min-w-0 truncate">输入内容</span>
                  <div className="flex items-center gap-1">
                    {canSubmit && resolvedOutputText && (
                      <IconButton
                        size="xs"
                        label="将输出结果回填到输入（链式转换）"
                        onClick={() => updateInput(resolvedOutputText, true)}
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    )}
                    {input && (
                      <IconButton
                        size="xs"
                        type="button"
                        onClick={() => updateInput('', true)}
                        label="清空"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    )}
                  </div>
                </div>
                {batchTplMeta?.placeholders && batchTplMeta.placeholders.length > 0 && (
                  <div className="shrink-0 px-3.5 py-1.5 border-b border-separator/60 bg-list/40 flex items-center gap-1.5 flex-wrap text-caption text-secondary">
                    <span className="text-tertiary">模板占位符：</span>
                    {batchTplMeta.placeholders.map((tok) => (
                      <code key={tok} className="px-1.5 py-0.5 rounded-sm bg-window border border-separator/70 font-mono text-primary">
                        {tok}
                      </code>
                    ))}
                  </div>
                )}
                <textarea
                  ref={inputTextareaRef}
                  value={input}
                  onChange={(e) => {
                    const fromPaste = pastePendingRef.current
                    pastePendingRef.current = false
                    updateInput(e.target.value, fromPaste)
                  }}
                  onPaste={() => {
                    pastePendingRef.current = true
                  }}
                  spellCheck={false}
                  placeholder={
                    getCanonicalOfficialExtId(activePlugin.id) === 'ext.list-set-compare'
                      ? '输入清单 A（或在单框中用 --- 分隔 A 与 B）'
                      : '输入或粘贴文本'
                  }
                  className={`flex-1 min-h-0 w-full p-3.5 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[21px] text-primary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text ${
                    wrap ? 'whitespace-pre-wrap' : 'whitespace-pre'
                  }`}
                />
                {isUnmodifiedWaveBExtension(activePlugin) &&
                  getCanonicalOfficialExtId(activePlugin.id) === 'ext.list-set-compare' && (
                    <div className="h-[44%] min-h-[110px] shrink-0 border-t border-separator flex flex-col bg-window">
                      <div className="h-7 shrink-0 px-3.5 border-b border-separator/50 bg-list/40 flex items-center justify-between text-caption text-secondary">
                        <span className="font-semibold">清单 B（可选分栏输入，留空则兼容 --- 分隔）</span>
                        {waveBOptions.listSplitB && (
                          <Button size="xs" variant="plain" onClick={() => updateWaveBOptions({ listSplitB: '' })}>
                            清空 B
                          </Button>
                        )}
                      </div>
                      <textarea
                        value={waveBOptions.listSplitB ?? ''}
                        onChange={(e) => updateWaveBOptions({ listSplitB: e.target.value })}
                        spellCheck={false}
                        placeholder="粘贴清单 B（每行一项）…"
                        className="flex-1 min-h-0 w-full p-3 bg-[var(--mv-code-card-bg)] font-mono text-body leading-[21px] text-primary resize-none focus:outline-none overflow-auto mv-thin-scroll select-text"
                      />
                    </div>
                  )}
              </div>
            }
            second={
              <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
                <div className="mv-plugin-pane-header h-[36px] shrink-0 px-3.5 flex items-center justify-between gap-2 text-caption text-secondary overflow-hidden">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold truncate">实时输出结果</span>
                    <span
                      data-testid="transform-status-slot"
                      className={`inline-flex items-center min-w-[60px] text-caption whitespace-nowrap ${
                        derived.isUpdating ? 'text-accent font-medium' : 'text-transparent select-none'
                      }`}
                      aria-live="polite"
                    >
                      {derived.isUpdating ? '更新中…' : '已就绪'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {mdToTsvMeta && (
                      <SegmentedControl<'tsv' | 'csv'>
                        size="sm"
                        value={mdTableFormat}
                        onChange={setMdTableFormat}
                        options={[
                          { value: 'tsv', label: '粘贴到表格 (TSV)' },
                          { value: 'csv', label: '导出 CSV' }
                        ]}
                      />
                    )}
                    {outLang !== 'text' && !mdToTsvMeta && (
                      <SegmentedControl<'highlight' | 'raw'>
                        size="sm"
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

                {/* Structured inspection & interactive views for all 28 Wave B official extensions */}
                {!derived.isStale && waveBResult && (
                  <TransformWaveBInspector
                    pluginId={activePlugin.id}
                    result={waveBResult}
                    activeViewId={activeWaveBView?.id ?? ''}
                    options={waveBOptions}
                    onSelectView={setWaveBViewId}
                    onChangeOptions={updateWaveBOptions}
                    onSelectLine={selectInputLine}
                    onCopyText={(txt, label) => {
                      void copyTextToClipboard(txt).then((ok) => {
                        onToast?.(ok ? `已复制 ${label}` : '复制失败', ok ? 'success' : 'error')
                      })
                    }}
                  />
                )}

                {/* Focused structured inspection strips for Batch 1 official extensions */}
                {!derived.isStale && sqlInsertMeta?.columns && sqlInsertMeta.columns.length > 0 && (
                  <div className="shrink-0 px-3.5 py-2 border-b border-separator/60 bg-list/30 flex items-center gap-2 flex-wrap text-caption">
                    <span className="text-tertiary shrink-0">首条映射：</span>
                    {sqlInsertMeta.columns.slice(0, 8).map((col, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-window border border-separator/70 font-mono text-secondary"
                        title={`示例值：${col.sample || 'NULL'}`}
                      >
                        <span className="text-primary">{col.source}</span>
                        <span className="text-tertiary">→</span>
                        <span className="text-accent">{col.sql}</span>
                      </span>
                    ))}
                  </div>
                )}

                {!derived.isStale && mdTableMeta?.summary && (
                  <div className="shrink-0 px-3.5 py-2 border-b border-separator/60 bg-list/30 space-y-1.5 text-caption">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-primary">{mdTableMeta.summary}</span>
                      <span className="text-tertiary">点击预览行定位原输入</span>
                    </div>
                    {mdTableMeta.rows && mdTableMeta.rows.length > 0 && (
                      <div className="flex items-center gap-1.5 overflow-x-auto mv-thin-scroll pb-0.5">
                        {mdTableMeta.rows.slice(0, 12).map((row, idx) => (
                          <Button
                            key={idx}
                            size="xs"
                            variant="secondary"
                            onClick={() => selectInputLine(row.line)}
                            title={`定位第 ${row.line} 行`}
                            className="shrink-0"
                          >
                            L{row.line}: {row.cells[0] || '(空)'}
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {!derived.isStale && jsonApiMeta && jsonApiMeta.fields.length > 0 && (
                  <div className="shrink-0 max-h-44 overflow-y-auto mv-thin-scroll border-b border-separator/60 bg-list/30 px-3.5 py-2 space-y-1.5 text-caption">
                    <div className="flex items-center justify-between gap-2 text-secondary">
                      <span className="font-medium text-primary">
                        字段契约确认（共 {jsonApiMeta.sampleCount ?? 1} 条样本，点击行查看脱敏示例）
                      </span>
                      {selectedApiFieldPath && (
                        <span className="text-tertiary truncate">
                          示例：{jsonApiMeta.fields.find((f) => f.path === selectedApiFieldPath)?.maskedSample ?? '-'}
                        </span>
                      )}
                    </div>
                    <div className="space-y-1">
                      {jsonApiMeta.fields.map((field) => {
                        const ov = apiFieldOverrides[field.path]
                        const req: ApiContractRequired = ov?.required ?? field.required
                        const noteVal = ov?.note !== undefined ? ov.note : field.note
                        return (
                          <div
                            key={field.path}
                            onClick={() => setSelectedApiFieldPath(field.path)}
                            className={`flex items-center gap-2 px-2 py-1 rounded-md border cursor-pointer ${
                              selectedApiFieldPath === field.path
                                ? 'border-accent/60 bg-accent-soft/40'
                                : 'border-separator/60 bg-window'
                            }`}
                          >
                            <code className="font-mono text-primary truncate min-w-0 flex-1">{field.path}</code>
                            <span className="text-tertiary tabular-nums shrink-0">{field.occurrence}</span>
                            <div onClick={(e) => e.stopPropagation()}>
                              <Select
                                controlSize="sm"
                                ariaLabel={`${field.path} 契约必填`}
                                value={req}
                                onChange={(e) => {
                                  const nextReq = e.target.value as ApiContractRequired
                                  setApiFieldOverrides((prev) => ({
                                    ...prev,
                                    [field.path]: { ...prev[field.path], required: nextReq }
                                  }))
                                }}
                                className="w-20"
                              >
                                <option value="待确认">待确认</option>
                                <option value="必填">必填</option>
                                <option value="选填">选填</option>
                              </Select>
                            </div>
                            <input
                              type="text"
                              aria-label={`${field.path} 说明`}
                              value={noteVal}
                              placeholder="备注"
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => {
                                const nextNote = e.target.value
                                setApiFieldOverrides((prev) => ({
                                  ...prev,
                                  [field.path]: { ...prev[field.path], note: nextNote }
                                }))
                              }}
                              className="w-24 h-7 px-1.5 rounded-md bg-window border border-separator/70 text-caption text-primary focus:outline-none focus:border-accent"
                            />
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}

                {!derived.isStale &&
                  batchTplMeta?.invalidRows &&
                  batchTplMeta.invalidRows.length > 0 && (
                    <div className="shrink-0 px-3.5 py-2 border-b border-danger/25 bg-danger-soft/50 space-y-1.5 text-caption">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-medium text-danger">
                          发现 {batchTplMeta.invalidRows.length} 条缺列数据（有效 {batchTplMeta.validCount ?? 0}/{batchTplMeta.totalRows ?? 0}）
                        </span>
                        {(batchTplMeta.validCount ?? 0) > 0 && (
                          <label className="inline-flex items-center gap-1.5 text-primary cursor-pointer">
                            <Checkbox
                              checked={batchValidOnly}
                              onChange={(e) => setBatchValidOnly(e.target.checked)}
                            />
                            <span>仅导出有效行（{batchTplMeta.validCount} 条）</span>
                          </label>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {batchTplMeta.invalidRows.slice(0, 6).map((row) => (
                          <Button
                            key={row.recordIndex}
                            size="xs"
                            variant="danger"
                            onClick={() => selectInputLine(row.line)}
                          >
                            第 {row.recordIndex} 条（L{row.line}）缺第 {row.missingCols.join('、')} 列
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}

                {renderFullError ? (
                  <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2 overflow-auto mv-thin-scroll">
                    <AlertCircle className="w-6 h-6 text-danger shrink-0" strokeWidth={1.75} />
                    <div className="text-footnote font-medium text-danger">执行失败</div>
                    <div className="text-caption text-secondary break-all max-w-md">
                      {!effectiveExecForState.ok ? effectiveExecForState.error : ''}
                    </div>
                  </div>
                ) : displayOutput ? (
                  <div className={`flex-1 min-h-0 flex flex-col ${derived.isStale ? 'opacity-65 transition-opacity' : ''}`}>
                    {outLang !== 'text' && outputView === 'highlight' ? (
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
                    )}
                  </div>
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
          <div className="h-8 shrink-0 px-3.5 border-t border-separator/70 bg-window flex items-center justify-between gap-2 text-caption text-tertiary tabular-nums overflow-hidden">
            <div className="flex items-center gap-2 min-w-0 overflow-hidden">
              <span className="shrink-0 whitespace-nowrap">
                输入 {input.length.toLocaleString()} 字符 · {inputLineCount} 行
              </span>
              {!derived.isStale && effectiveExecForState.ok && (
                <>
                  <span className="shrink-0 opacity-40">·</span>
                  <span className="shrink-0 whitespace-nowrap">
                    输出 {resolvedOutputText.length.toLocaleString()} 字符
                  </span>
                  {execResult.ok && execResult.info && (
                    <>
                      <span className="shrink-0 opacity-40">·</span>
                      <span className="min-w-0 truncate">{execResult.info}</span>
                    </>
                  )}
                </>
              )}
              {elapsedMs !== null && !derived.isStale && (
                <>
                  <span className="shrink-0 opacity-40">·</span>
                  <span className="shrink-0 whitespace-nowrap">{elapsedMs} ms</span>
                </>
              )}
            </div>
            <span className="shrink-0 whitespace-nowrap">{formatShortcut('Mod+Enter')} 复制结果</span>
          </div>
        </div>
      )}
    </PluginSheet>
  )
}

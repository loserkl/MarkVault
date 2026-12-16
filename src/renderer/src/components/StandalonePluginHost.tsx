import { FeatureBoundary } from '../ui/FeatureBoundary'
import { DISK_ANALYZER_PLUGIN_ID, FOLDER_SEARCH_PLUGIN_ID, isWorkbenchPlugin } from '@shared/workbenchPlugins'
import React, { lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Puzzle } from 'lucide-react'
import type {
  InstalledPluginRecord,
  PluginBatchAction,
  PluginBatchActionResult,
  PluginCustomCategory,
  PluginManifest,
  PluginMove,
  PluginRepeatShortcutBehavior
} from '@shared/types'
import type {
  PluginHandoffPayload,
  PluginInvocationContext,
  PluginNoteAvailability,
  PluginNoteInsertOptions
} from '@shared/workbenchTypes'
import {
  Button,
  StandalonePluginContext,
  useConfirm,
  useToast,
  type StandalonePluginWindowContextValue
} from '../ui'
import { afterContentPaint, dismissBootSplash } from '../utils/bootSplash'
import { isPageGuidePreparing } from '../ui/PageGuide'
import {
  preloadPluginChunk,
  WORKBENCH_TOOL_LOADERS
} from './pluginPreload'
import type { ScreenshotEditPayload } from './ScreenshotPluginModal'

const ScreenshotPluginModal = lazy(() =>
  import('./ScreenshotPluginModal').then((m) => ({ default: m.ScreenshotPluginModal }))
)
const OcrTool = lazy(WORKBENCH_TOOL_LOADERS['builtin.ocr-tool'])
const JsonToolModal = lazy(() =>
  import('./JsonToolModal').then((m) => ({ default: m.JsonToolModal }))
)
const SqlEscapePluginModal = lazy(() =>
  import('./SqlEscapePluginModal').then((m) => ({ default: m.SqlEscapePluginModal }))
)
const DevToolboxPluginModal = lazy(() =>
  import('./DevToolboxPluginModal').then((m) => ({ default: m.DevToolboxPluginModal }))
)
const TransformPluginRunnerModal = lazy(() =>
  import('./TransformPluginRunnerModal').then((m) => ({ default: m.TransformPluginRunnerModal }))
)
const AiToolPluginRunnerModal = lazy(() =>
  import('./AiToolPluginRunnerModal').then((m) => ({ default: m.AiToolPluginRunnerModal }))
)
const OfflineAppPluginModal = lazy(() =>
  import('./OfflineAppPluginModal').then((m) => ({ default: m.OfflineAppPluginModal }))
)
const WebToolPluginModal = lazy(() =>
  import('./WebToolPluginModal').then((m) => ({ default: m.WebToolPluginModal }))
)

const WORKBENCH_COMPONENTS = {
  [FOLDER_SEARCH_PLUGIN_ID]: lazy(WORKBENCH_TOOL_LOADERS[FOLDER_SEARCH_PLUGIN_ID]),
  [DISK_ANALYZER_PLUGIN_ID]: lazy(WORKBENCH_TOOL_LOADERS[DISK_ANALYZER_PLUGIN_ID]),
  'builtin.api-client': lazy(WORKBENCH_TOOL_LOADERS['builtin.api-client']),
  'builtin.clipboard-history': lazy(WORKBENCH_TOOL_LOADERS['builtin.clipboard-history']),
  'builtin.ocr-tool': OcrTool,
  'builtin.qr-tool': lazy(WORKBENCH_TOOL_LOADERS['builtin.qr-tool']),
  'builtin.keep-awake': lazy(WORKBENCH_TOOL_LOADERS['builtin.keep-awake']),
  'builtin.life-progress': lazy(WORKBENCH_TOOL_LOADERS['builtin.life-progress']),
  'builtin.text-card': lazy(WORKBENCH_TOOL_LOADERS['builtin.text-card']),
  'builtin.screenshot-beautifier': lazy(WORKBENCH_TOOL_LOADERS['builtin.screenshot-beautifier']),
  'builtin.smart-ledger': lazy(WORKBENCH_TOOL_LOADERS['builtin.smart-ledger']),
  'builtin.universal-box': lazy(WORKBENCH_TOOL_LOADERS['builtin.universal-box']),
  'builtin.sticky-notes': lazy(WORKBENCH_TOOL_LOADERS['builtin.sticky-notes']),
  'builtin.file-shelf': lazy(WORKBENCH_TOOL_LOADERS['builtin.file-shelf']),
  'builtin.screen-ruler': lazy(WORKBENCH_TOOL_LOADERS['builtin.screen-ruler']),
  'builtin.window-manager': lazy(WORKBENCH_TOOL_LOADERS['builtin.window-manager']),
  'builtin.wifi-password': lazy(WORKBENCH_TOOL_LOADERS['builtin.wifi-password']),
  'builtin.diagram-tool': lazy(WORKBENCH_TOOL_LOADERS['builtin.diagram-tool']),
  'builtin.command-library': lazy(WORKBENCH_TOOL_LOADERS['builtin.command-library']),
  // Flattened directly (no nested Suspense) so PluginPaintedSignal fires ONLY after the real tool chunk paints
  'builtin.sql-workbench': lazy(WORKBENCH_TOOL_LOADERS['builtin.sql-workbench']),
  'builtin.log-analyzer': lazy(WORKBENCH_TOOL_LOADERS['builtin.log-analyzer']),
  'builtin.data-converter': lazy(WORKBENCH_TOOL_LOADERS['builtin.data-converter']),
  'builtin.data-compare': lazy(WORKBENCH_TOOL_LOADERS['builtin.data-compare']),
  'builtin.cron-tool': lazy(WORKBENCH_TOOL_LOADERS['builtin.cron-tool']),
  'builtin.document-diff': lazy(WORKBENCH_TOOL_LOADERS['builtin.document-diff']),
  'builtin.password-crypto': lazy(WORKBENCH_TOOL_LOADERS['builtin.password-crypto']),
  'builtin.color-studio': lazy(WORKBENCH_TOOL_LOADERS['builtin.color-studio']),
  'builtin.text-studio': lazy(WORKBENCH_TOOL_LOADERS['builtin.text-studio']),
  'builtin.calc-converter': lazy(WORKBENCH_TOOL_LOADERS['builtin.calc-converter']),
  'builtin.code-gen': lazy(WORKBENCH_TOOL_LOADERS['builtin.code-gen']),
  'builtin.image-studio': lazy(WORKBENCH_TOOL_LOADERS['builtin.image-studio']),
  'builtin.regex-lab': lazy(WORKBENCH_TOOL_LOADERS['builtin.regex-lab']),
  'builtin.net-url-studio': lazy(WORKBENCH_TOOL_LOADERS['builtin.net-url-studio']),
  'builtin.json-extract': lazy(WORKBENCH_TOOL_LOADERS['builtin.json-extract']),
  'builtin.table-paste': lazy(WORKBENCH_TOOL_LOADERS['builtin.table-paste']),
  'builtin.image-stitch': lazy(WORKBENCH_TOOL_LOADERS['builtin.image-stitch']),
  'builtin.rich-paste': lazy(WORKBENCH_TOOL_LOADERS['builtin.rich-paste']),
  'builtin.text-redact': lazy(WORKBENCH_TOOL_LOADERS['builtin.text-redact']),
  'builtin.scratch-note': lazy(WORKBENCH_TOOL_LOADERS['builtin.scratch-note']),
  'builtin.text-count': lazy(WORKBENCH_TOOL_LOADERS['builtin.text-count']),
  'builtin.list-reconcile': lazy(WORKBENCH_TOOL_LOADERS['builtin.list-reconcile']),
  'builtin.amount-tax': lazy(WORKBENCH_TOOL_LOADERS['builtin.amount-tax']),
  'builtin.file-hash': lazy(WORKBENCH_TOOL_LOADERS['builtin.file-hash']),
  'builtin.pomodoro-focus': lazy(WORKBENCH_TOOL_LOADERS['builtin.pomodoro-focus']),
  'builtin.chinese-typography': lazy(WORKBENCH_TOOL_LOADERS['builtin.chinese-typography']),
  'builtin.link-extract': lazy(WORKBENCH_TOOL_LOADERS['builtin.link-extract']),
  'builtin.task-filter': lazy(WORKBENCH_TOOL_LOADERS['builtin.task-filter']),
  'builtin.jwt-inspector': lazy(WORKBENCH_TOOL_LOADERS['builtin.jwt-inspector']),
  'builtin.uuid-mock': lazy(WORKBENCH_TOOL_LOADERS['builtin.uuid-mock'])
}

function readInitialPluginId(): string {
  const [, query = ''] = window.location.hash.split('?', 2)
  const raw = new URLSearchParams(query).get('id')?.trim()
  if (raw === '__warm-standby__') return '__warm-standby__'
  if (!raw || raw === 'center' || raw === 'plugin-center') return '__plugin-center__'
  return raw
}

const PluginPaintedSignal: React.FC<{
  ready: boolean
  warmReveal: boolean
  onReady: () => void
}> = ({ ready, warmReveal, onReady }) => {
  const notified = useRef<typeof onReady | null>(null)
  useEffect(() => {
    if (!ready || notified.current === onReady) return
    // Reopened windows have already painted. For cold windows allow one
    // frame after removing the splash to avoid revealing a blank surface.
    if (!isPageGuidePreparing()) {
      dismissBootSplash(0)
      const notify = () => {
        notified.current = onReady
        onReady()
      }
      let frame = requestAnimationFrame(() => {
        if (warmReveal) notify()
        else frame = requestAnimationFrame(notify)
      })
      return () => cancelAnimationFrame(frame)
    }
    let paintedFrame = 0
    const cancel = afterContentPaint(isPageGuidePreparing, () => {
      dismissBootSplash(0)
      paintedFrame = requestAnimationFrame(() => {
        notified.current = onReady
        onReady()
      })
    })
    return () => {
      cancel()
      cancelAnimationFrame(paintedFrame)
    }
  }, [ready, warmReveal, onReady])
  return null
}

export const StandalonePluginHost: React.FC = () => {
  const toast = useToast()
  const confirm = useConfirm()
  const [activeId, setActiveId] = useState<string>(() => readInitialPluginId())
  const [plugins, setPlugins] = useState<InstalledPluginRecord[]>([])
  const [customCategories, setCustomCategories] = useState<PluginCustomCategory[]>([])
  const [loading, setLoading] = useState(true)
  const [centerModule, setCenterModule] = useState<typeof import('./PluginCenterModal') | null>(null)
  const [windowVisible, setWindowVisible] = useState(() => {
    const [, query = ''] = window.location.hash.split('?', 2)
    return activeId !== '__warm-standby__' && new URLSearchParams(query).get('prewarm') !== '1'
  })
  const [hasOpened, setHasOpened] = useState(windowVisible)
  const [revealRevision, setRevealRevision] = useState(0)
  const [jsonReady, setJsonReady] = useState(false)
  const [screenshotReady, setScreenshotReady] = useState(false)
  const [clipboardReady, setClipboardReady] = useState(false)
  const markClipboardReady = useCallback(() => setClipboardReady(true), [])
  const [revealSeq, setRevealSeq] = useState(0)
  const [pinned, setPinned] = useState(false)
  const [maximized, setMaximized] = useState(false)
  const [noteAvailability, setNoteAvailability] = useState<PluginNoteAvailability>({ canCreate: false, canInsert: false })
  const hasActiveVault = noteAvailability.canCreate
  const [isMac, setIsMac] = useState(true)
  const [editPayload, setEditPayload] = useState<ScreenshotEditPayload | null>(null)
  const [initialText, setInitialText] = useState<string | null>(null)
  const [invocationContext, setInvocationContext] = useState<PluginInvocationContext | null>(null)
  const [handoff, setHandoff] = useState<PluginHandoffPayload | null>(null)
  const invocationContextRef = useRef<PluginInvocationContext | null>(null)
  invocationContextRef.current = invocationContext
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const pluginsRef = useRef(plugins)
  pluginsRef.current = plugins
  const switchSeqRef = useRef(0)
  const initRequest = useRef<ReturnType<typeof window.api.getPluginWindowInitState> | null>(null)
  const receivedVisibility = useRef(false)
  const receivedNoteAvailability = useRef(false)
  const handleWindowReady = useCallback(() => {
    window.api.notifyPluginWindowReady(activeId, revealRevision)
  }, [activeId, revealRevision])

  const showToast = useCallback(
    (message: string, kind: 'info' | 'success' | 'error' = 'info') => {
      toast({ message, kind })
    },
    [toast]
  )

  const pluginMounted = activeId !== '__warm-standby__'
  const isPluginCenter = activeId === '__plugin-center__'
  const PluginCenterModal = centerModule?.PluginCenterModal

  // 直接打开中心时，与插件列表并行加载。备用窗口等到用户指向或打开中心再加载。
  useEffect(() => {
    if (centerModule || !isPluginCenter) return
    let live = true
    void import('./PluginCenterModal')
      .then((module) => {
        if (live) setCenterModule(module)
      })
      .catch((error) => {
        if (live) {
          window.api.notifyPluginWindowLoadError(error instanceof Error ? error.message : String(error))
        }
      })
    return () => { live = false }
  }, [centerModule, isPluginCenter])

  // 备用窗口也持续跟踪主窗口当前笔记与可写状态，首次交接打开时立即可用，且避免初始快照覆盖更新后的实时广播。
  useEffect(() => {
    return window.api.onPluginNoteAvailability((next) => {
      receivedNoteAvailability.current = true
      setNoteAvailability(next)
    })
  }, [])

  // Single round-trip init hydration (pluginId, plugins, vault status, platform, maximize, pin, editPayload)
  // so Frame 0 already has complete header pills & Plugin Center data with zero post-reveal pop-in.
  useEffect(() => {
    let live = true
    const request = (initRequest.current ??= window.api.getPluginWindowInitState())
    void request
      .then((init) => {
        if (!live) return
        initRequest.current = null
        if (!init) throw new Error('未能读取插件启动信息')
        if (Array.isArray(init.plugins)) setPlugins(init.plugins)
        if (Array.isArray(init.customCategories)) setCustomCategories(init.customCategories)
        if (!receivedNoteAvailability.current) {
          setNoteAvailability(init.noteAvailability)
        }
        setIsMac(Boolean(init.isMac))
        setMaximized(Boolean(init.maximized))
        setPinned(Boolean(init.pinned))
        if (!receivedVisibility.current) {
          setWindowVisible(init.visible)
          setHasOpened(init.visible)
          setRevealRevision(init.revealRevision)
          if (init.editPayload) setEditPayload(init.editPayload)
          if (typeof init.initialText === 'string') setInitialText(init.initialText)
          if (init.invocationContext) setInvocationContext(init.invocationContext)
          if (init.handoff) setHandoff(init.handoff)
        }
        if (
          init.pluginId &&
          init.pluginId !== '__warm-standby__' &&
          switchSeqRef.current === 0 &&
          init.pluginId !== activeIdRef.current
        ) {
          setActiveId(init.pluginId)
        }
        setLoading(false)
      })
      .catch(() => {
        if (!live) return
        initRequest.current = null
        // A spare claimed before mount learns its ID from this snapshot alone.
        if (activeIdRef.current === '__warm-standby__' && switchSeqRef.current === 0) {
          window.api.notifyPluginWindowLoadError('未能读取插件启动信息，请重新打开插件。')
          return
        }
        void window.api
          .listPlugins()
          .then((list) => {
            if (live && Array.isArray(list)) setPlugins(list)
          })
          .catch(() => undefined)
          .finally(() => {
            if (live) setLoading(false)
          })
      })
    return () => {
      live = false
    }
  }, [])

  // 备用窗口也跟随安装和启用状态，打开时直接使用最新列表。
  useEffect(() => {
    let generation = 0
    const refresh = () => {
      const request = ++generation
      void window.api
        .listPlugins()
        .then((list) => {
          if (request === generation && Array.isArray(list)) setPlugins(list)
        })
        .catch(() => undefined)
        .finally(() => {
          if (request === generation) setLoading(false)
        })
    }
    const unsubscribe = window.api.onPluginsChanged(refresh)
    return () => {
      generation++
      unsubscribe()
    }
  }, [])

  const handleSwitchPlugin = useCallback(
    async (nextId: string, nextRevealRevision?: number) => {
      if (nextId === 'builtin.screenshot-pin') {
        try {
          const res = await window.api.startInteractiveCapture({
            restoreMainAfter: false
          })
          if (res && !res.started && res.error) {
            showToast(res.error, 'error')
          }
        } catch (err) {
          showToast(err instanceof Error ? err.message : '启动截图失败', 'error')
        }
        return
      }
      const normalized =
        !nextId || nextId === 'center' || nextId === 'plugin-center' ? '__plugin-center__' : nextId
      if (normalized === activeIdRef.current) {
        if (typeof nextRevealRevision === 'number') {
          receivedVisibility.current = true
          setHasOpened(true)
          setWindowVisible(true)
          setRevealRevision(nextRevealRevision)
          setRevealSeq((n) => n + 1)
        }
        return
      }
      const seq = ++switchSeqRef.current
      const wasStandby = activeIdRef.current === '__warm-standby__'
      if (wasStandby) {
        if (normalized !== 'builtin.screenshot-pin:manager') {
          setEditPayload(null)
        }
        receivedVisibility.current = true
        setHasOpened(true)
        setWindowVisible(true)
        if (typeof nextRevealRevision === 'number') {
          setRevealRevision(nextRevealRevision)
        }
        setRevealSeq((n) => n + 1)
        setActiveId(normalized)
        return
      }
      // Every plugin runs in its own independent window: launching another plugin never closes,
      // hides, or replaces the current plugin window.
      try {
        const opened = await window.api.openPluginWindow(normalized)
        if (seq !== switchSeqRef.current) return
        if (!opened) {
          showToast('打开插件窗口失败，请重试', 'error')
        }
      } catch {
        if (seq === switchSeqRef.current) showToast('打开插件窗口失败，请重试', 'error')
      }
    },
    [showToast]
  )

  // get-init-state marks the window available for reuse and consumes pending
  // input. Subscribe before that passive effect, even on a very fast first open.
  useLayoutEffect(() => {
    const offSwitch = window.api.onPluginWindowSwitch((nextId, nextRevealRevision) => {
      void handleSwitchPlugin(nextId, nextRevealRevision)
    })
    const offPrewarmChunk = window.api.onPluginWindowPrewarmChunk?.((pluginId, kind) => {
      preloadPluginChunk(pluginId, kind)
    })
    const offVisibility = window.api.onPluginWindowVisibility((visible, revision) => {
      receivedVisibility.current = true
      setWindowVisible(visible)
      if (!visible) {
        setEditPayload(null)
        setInitialText(null)
        setInvocationContext(null)
        setHandoff(null)
        window.dispatchEvent(new Event('blur'))
      } else {
        setHasOpened(true)
        setRevealRevision(revision)
        setRevealSeq((n) => n + 1)
      }
    })
    const offInitialText = window.api.onPluginWindowInitialText?.((text, context) => {
      if (text) setInitialText(text)
      if (context !== undefined) setInvocationContext(context ?? null)
    })
    const offHandoff = window.api.onPluginWindowHandoff?.((payload) => {
      if (payload) setHandoff(payload)
    })
    const offMax = window.api.onPluginWindowMaximizedChanged?.((nextMax) => {
      setMaximized(nextMax)
    })
    const offEdit = window.api.onScreenshotEditInWorkbench((payload) => {
      setHasOpened(true)
      setWindowVisible(true)
      setEditPayload(payload)
      setRevealSeq((n) => n + 1)
      void handleSwitchPlugin('builtin.screenshot-pin:manager')
    })
    return () => {
      offSwitch()
      offPrewarmChunk?.()
      offVisibility()
      offInitialText?.()
      offHandoff?.()
      offMax?.()
      offEdit()
    }
  }, [handleSwitchPlugin])

  const handleCloseWindow = useCallback(() => {
    void window.api.closePluginWindow()
  }, [])

  const handleMinimizeWindow = useCallback(() => {
    void window.api.minimizePluginWindow?.()
  }, [])

  const handleTogglePin = useCallback(() => {
    void window.api
      .setPluginWindowPinned(!pinned)
      .then((next) => {
        setPinned(next)
        showToast(next ? '插件窗口已置顶（悬浮于其他软件前）' : '已取消插件窗口置顶', 'info')
      })
      .catch(() => undefined)
  }, [pinned, showToast])

  const handleToggleMaximize = useCallback(() => {
    void window.api
      .togglePluginWindowMaximize()
      .then((next) => setMaximized(next))
      .catch(() => undefined)
  }, [])

  const handleInsertToNote = useCallback(
    async (markdown: string, options?: PluginNoteInsertOptions): Promise<boolean> => {
      try {
        const ctx = invocationContextRef.current
        const requestId = options?.requestId ?? `ins-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        const res = await window.api.insertPluginOutputToMain(markdown, {
          requestId,
          invocationId: options?.invocationId !== undefined ? options.invocationId : (ctx?.invocationId ?? null),
          mode: options?.mode ?? (ctx?.mode === 'selection' ? 'replace-selection' : 'insert'),
          allowTargetFallback: options?.allowTargetFallback
        })
        if (res.status === 'inserted' || res.status === 'duplicate') {
          if (ctx) setInvocationContext(null)
          return true
        }
        if (res.status === 'note-changed' || res.status === 'source-modified') {
          const sourceTitle = res.sourceNoteTitle || ctx?.sourceNoteTitle || '原笔记'
          const activeTitle = res.activeNoteTitle || noteAvailability.activeNoteTitle || '当前笔记'
          const ok = await confirm({
            title: res.status === 'note-changed' ? '目标笔记已切换' : '原笔记或选区已变化',
            message:
              res.status === 'note-changed'
                ? `发起工具时的笔记「${sourceTitle}」已切换为「${activeTitle}」。确认要插入到「${activeTitle}」吗？`
                : `原笔记「${sourceTitle}」内容或选区在工具使用期间已变化。确认改为插入到当前光标处吗？`,
            confirmText: `插入到「${activeTitle}」`,
            cancelText: '取消并保留结果'
          })
          if (!ok) return false
          const fallbackRes = await window.api.insertPluginOutputToMain(markdown, {
            requestId: `ins-fb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            invocationId: ctx?.invocationId ?? null,
            mode: 'insert',
            allowTargetFallback: true
          })
          if (fallbackRes.status === 'inserted' || fallbackRes.status === 'duplicate') {
            setInvocationContext(null)
            return true
          }
          showToast('写入未成功，结果已保留，请先复制或重试', 'info')
          return false
        }
        const messages: Record<string, string> = {
          'no-vault': '请先打开笔记仓库，也可以先复制结果',
          'no-note': '请先在主窗口打开一篇可编辑的笔记',
          locked: '当前笔记已加锁，请先解锁后再插入',
          'vault-changed': '已切换笔记仓库，已取消写入以避免误写',
          unavailable: '主窗口暂未响应，结果已保留'
        }
        showToast(messages[res.status] ?? '插入失败，请重试', 'info')
        return false
      } catch {
        showToast('插入失败，请重试', 'error')
        return false
      }
    },
    [confirm, noteAvailability.activeNoteTitle, showToast]
  )

  const handleCreateNoteWithText = useCallback(
    async (title: string, markdown: string): Promise<boolean> => {
      if (!hasActiveVault) {
        showToast('尚未打开笔记仓库，无法新建笔记', 'info')
        return false
      }
      try {
        const note = await window.api.createNote({ title, contentMd: markdown })
        showToast(`已保存到笔记「${note.title}」`, 'success')
        return true
      } catch (err) {
        showToast(err instanceof Error ? err.message : '新建笔记失败', 'error')
        return false
      }
    },
    [hasActiveVault, showToast]
  )

  const handleOpenPluginCenter = useCallback(() => {
    void handleSwitchPlugin('__plugin-center__')
  }, [handleSwitchPlugin])

  const handleTogglePluginEnabled = useCallback(
    async (pluginId: string, enabled: boolean) => {
      try {
        setPlugins(await window.api.setPluginState(pluginId, { enabled }))
      } catch (error) {
        showToast(error instanceof Error ? error.message : '无法更新插件状态', 'error')
      }
    },
    [showToast]
  )

  const handleTogglePluginPinned = useCallback(
    async (pluginId: string, isPinned: boolean) => {
      try {
        setPlugins(await window.api.setPluginState(pluginId, { pinned: isPinned }))
      } catch (error) {
        showToast(error instanceof Error ? error.message : '无法更新固定状态', 'error')
      }
    },
    [showToast]
  )

  const handleSetRepeatShortcutBehavior = useCallback(
    async (pluginId: string, repeatShortcutBehavior: PluginRepeatShortcutBehavior) => {
      try {
        setPlugins(await window.api.setPluginState(pluginId, { repeatShortcutBehavior }))
        showToast(
          repeatShortcutBehavior === 'minimize'
            ? '二次按快捷键将最小化该插件窗口'
            : '二次按快捷键将关闭该插件窗口',
          'info'
        )
      } catch (error) {
        showToast(error instanceof Error ? error.message : '无法更新快捷键行为', 'error')
      }
    },
    [showToast]
  )

  const handleSetPluginCustomCategories = useCallback(
    async (pluginId: string, categoryIds: string[]) => {
      try {
        setPlugins(await window.api.setPluginCustomCategories(pluginId, categoryIds))
      } catch (error) {
        showToast(error instanceof Error ? error.message : '无法更新自定义分类', 'error')
      }
    },
    [showToast]
  )

  const handleOpenHome = useCallback(() => {
    void window.api?.openHomeWindow?.()
  }, [])

  const handleMovePlugin = useCallback(async (move: PluginMove): Promise<boolean> => {
    try {
      setPlugins(await window.api.movePlugin(move))
      return true
    } catch (error) {
      showToast(`无法调整插件顺序：${error instanceof Error ? error.message : String(error)}`, 'error')
      return false
    }
  }, [showToast])

  const handleInstallFromFile = useCallback(async () => {
    try {
      const res = await window.api.installPluginDialog()
      if (!res) return
      setPlugins(res.plugins)
      showToast(`已安装插件「${res.installed.manifest.name}」`, 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : '安装插件失败', 'error')
    }
  }, [showToast])

  const handleInstallFromUrl = useCallback(
    async (url: string) => {
      try {
        const res = await window.api.installPluginFromUrl(url)
        setPlugins(res.plugins)
        showToast(`已从网络安装「${res.installed.manifest.name}」`, 'success')
        return true
      } catch (err) {
        showToast(err instanceof Error ? err.message : '远程安装失败', 'error')
        return false
      }
    },
    [showToast]
  )

  const handleInstallManifest = useCallback(
    async (manifest: PluginManifest): Promise<boolean> => {
      try {
        const res = await window.api.installPluginManifest(manifest)
        setPlugins(res.plugins)
        showToast(`已安装插件「${res.installed.manifest.name}」`, 'success')
        return true
      } catch (err) {
        showToast(err instanceof Error ? err.message : '安装插件失败', 'error')
        return false
      }
    },
    [showToast]
  )

  const handleInstallAiHtmlApp = useCallback(
    async (manifest: PluginManifest, htmlSource: string): Promise<boolean> => {
      try {
        const res = await window.api.installAiHtmlAppPlugin({ manifest, htmlSource })
        setPlugins(res.plugins)
        showToast(`已安装交互扩展「${res.installed.manifest.name}」`, 'success')
        return true
      } catch (err) {
        showToast(err instanceof Error ? err.message : '安装交互扩展失败', 'error')
        return false
      }
    },
    [showToast]
  )

  const handleEditPluginWithAi = useCallback((manifest: PluginManifest) => {
    void window.api.openPluginWindow('center', {
      initialText: `__ai_builder_edit__:${manifest.id}`
    })
  }, [])

  const handleUninstallPlugin = useCallback(
    async (pluginId: string) => {
      const target = pluginsRef.current.find((p) => p.manifest.id === pluginId)
      const ok = await confirm({
        title: `卸载插件「${target?.manifest.name ?? pluginId}」？`,
        message: '卸载后将从本地插件目录移除该插件包（不会影响已有笔记内容）。',
        confirmText: '卸载',
        destructive: true
      })
      if (!ok) return
      try {
        const next = await window.api.uninstallPlugin(pluginId)
        setPlugins(next)
        try {
          localStorage.removeItem(`mv:pluginDraft:${pluginId}`)
          localStorage.removeItem(`mv:pluginMax:${pluginId}`)
          localStorage.removeItem(`mv:sheetSize:plugin:${pluginId}`)
          if (localStorage.getItem('mv:lastToolPluginId') === pluginId) {
            localStorage.removeItem('mv:lastToolPluginId')
          }
        } catch {
          // ignore storage cleanup errors
        }
        showToast('已卸载插件', 'success')
      } catch (err) {
        showToast(err instanceof Error ? err.message : '卸载插件失败', 'error')
      }
    },
    [confirm, showToast]
  )

  const handleBatchPluginAction = useCallback(
    async (
      pluginIds: string[],
      action: PluginBatchAction
    ): Promise<PluginBatchActionResult | null> => {
      try {
        const res = await window.api.batchPluginAction(pluginIds, action)
        setPlugins(res.plugins)
        for (const id of res.uninstalledIds ?? []) {
          try {
            localStorage.removeItem(`mv:pluginDraft:${id}`)
            localStorage.removeItem(`mv:pluginMax:${id}`)
            localStorage.removeItem(`mv:sheetSize:plugin:${id}`)
            if (localStorage.getItem('mv:lastToolPluginId') === id) {
              localStorage.removeItem('mv:lastToolPluginId')
            }
          } catch {
            // ignore storage cleanup errors
          }
        }
        return res
      } catch (err) {
        showToast(err instanceof Error ? err.message : '批量操作失败', 'error')
        return null
      }
    },
    [showToast]
  )

  const handleExportPlugin = useCallback(
    async (pluginId: string) => {
      try {
        const res = await window.api.exportPluginDialog(pluginId)
        if (res?.filePath) {
          showToast(`已导出插件包：${res.filePath}`, 'success')
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '导出插件失败', 'error')
      }
    },
    [showToast]
  )

  const handleOpenPluginsDir = useCallback(async () => {
    await window.api.openPluginsDir()
  }, [])

  const handleResolveOfficialUpdate = useCallback(
    async (pluginId: string, choice: 'keep-custom' | 'install-copy' | 'replace-official') => {
      try {
        const next = await window.api.resolveOfficialPluginUpdate(pluginId, choice)
        setPlugins(next)
        const msg =
          choice === 'keep-custom'
            ? '已保留自定义脚本版本'
            : choice === 'install-copy'
              ? '已另装官方新版（保留原自定义脚本）'
              : '已更新到官方新版'
        showToast(msg, 'success')
      } catch (err) {
        showToast(err instanceof Error ? err.message : '处理官方更新失败', 'error')
      }
    },
    [showToast]
  )

  const handleConsumeHandoff = useCallback((id: string) => {
    setHandoff((prev) => (prev && prev.id === id ? null : prev))
  }, [])

  const handleOpenPluginWithHandoff = useCallback(
    async (targetId: string, payload: PluginHandoffPayload): Promise<boolean> => {
      try {
        const opened = await window.api.openPluginWindow(targetId, { handoff: payload })
        if (!opened) showToast('打开目标插件窗口失败，请重试', 'error')
        return opened
      } catch {
        showToast('打开目标插件窗口失败，请重试', 'error')
        return false
      }
    },
    [showToast]
  )

  const ctxValue = useMemo<StandalonePluginWindowContextValue>(
    () => ({
      standalone: true,
      pinned,
      maximized,
      visible: windowVisible,
      revealSeq,
      onTogglePin: handleTogglePin,
      onMinimizeWindow: handleMinimizeWindow,
      onToggleMaximize: handleToggleMaximize,
      onCloseWindow: handleCloseWindow
    }),
    [pinned, maximized, windowVisible, revealSeq, handleTogglePin, handleMinimizeWindow, handleToggleMaximize, handleCloseWindow]
  )

  const isScreenshotManager = activeId === 'builtin.screenshot-pin:manager' || activeId === 'builtin.screenshot-pin'
  const manifestId = isScreenshotManager ? 'builtin.screenshot-pin' : activeId
  const activeRecord = plugins.find(({ manifest }) => manifest.id === manifestId)
  const enabled = activeRecord?.enabled !== false
  const renderActivePlugin = (): React.ReactNode => {
    if (isPluginCenter && PluginCenterModal) {
      return (
        <PluginCenterModal
          open
          isMac={isMac}
          plugins={plugins}
          initialCustomCategories={customCategories}
          onClose={handleCloseWindow}
          onOpenHome={handleOpenHome}
          onOpenPlugin={(id) => void handleSwitchPlugin(id)}
          onToggleEnabled={handleTogglePluginEnabled}
          onTogglePinned={handleTogglePluginPinned}
          onSetRepeatShortcutBehavior={handleSetRepeatShortcutBehavior}
          onSetPluginCustomCategories={handleSetPluginCustomCategories}
          onMovePlugin={handleMovePlugin}
          onInstallFromFile={handleInstallFromFile}
          onInstallFromUrl={handleInstallFromUrl}
          onInstallManifest={handleInstallManifest}
          onInstallAiHtmlApp={handleInstallAiHtmlApp}
          initialBuilderDirective={initialText}
          onConsumeBuilderDirective={() => setInitialText(null)}
          onResolveOfficialUpdate={handleResolveOfficialUpdate}
          onUninstallPlugin={handleUninstallPlugin}
          onBatchPluginAction={handleBatchPluginAction}
          onExportPlugin={handleExportPlugin}
          onOpenPluginsDir={handleOpenPluginsDir}
          onToast={showToast}
        />
      )
    }

    if (activeId === 'builtin.json-workbench' && enabled) {
      return (
        <JsonToolModal
          open
          initialText={initialText}
          handoff={handoff}
          onConsumeHandoff={handleConsumeHandoff}
          onReadyChange={setJsonReady}
          plugins={plugins}
          hasActiveNote={noteAvailability.canInsert}
          activeNoteTitle={noteAvailability.activeNoteTitle ?? null}
          canCreateNote={noteAvailability.canCreate}
          onClose={handleCloseWindow}
          onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
          onOpenPluginCenter={handleOpenPluginCenter}
          onInsertToNote={handleInsertToNote}
          onCreateNoteWithJson={handleCreateNoteWithText}
          onToast={showToast}
        />
      )
    }

    if (activeId === 'builtin.sql-escape' && enabled) {
      return (
        <SqlEscapePluginModal
          open
          initialText={initialText}
          plugins={plugins}
          hasActiveNote={noteAvailability.canInsert}
          canCreateNote={noteAvailability.canCreate}
          onClose={handleCloseWindow}
          onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
          onOpenPluginCenter={handleOpenPluginCenter}
          onInsertToNote={handleInsertToNote}
          onCreateNoteWithText={handleCreateNoteWithText}
          onToast={showToast}
        />
      )
    }

    if (activeId === 'builtin.dev-toolbox' && enabled) {
      return (
        <DevToolboxPluginModal
          open
          initialText={initialText}
          plugins={plugins}
          hasActiveNote={noteAvailability.canInsert}
          onClose={handleCloseWindow}
          onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
          onOpenPluginWithHandoff={handleOpenPluginWithHandoff}
          onOpenPluginCenter={handleOpenPluginCenter}
          onInsertToNote={handleInsertToNote}
          onToast={showToast}
        />
      )
    }

    if (isScreenshotManager && enabled) {
      return (
        <ScreenshotPluginModal
          open={windowVisible || !hasOpened}
          editPayload={editPayload}
          onReadyChange={setScreenshotReady}
          plugins={plugins}
          hasActiveNote={noteAvailability.canInsert}
          activeNoteTitle={noteAvailability.activeNoteTitle ?? null}
          onClose={handleCloseWindow}
          onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
          onOpenPluginCenter={handleOpenPluginCenter}
          onInsertToNote={handleInsertToNote}
          onClearEditPayload={() => setEditPayload(null)}
          onToast={showToast}
        />
      )
    }

    if (isWorkbenchPlugin(activeId) && enabled) {
      const Tool = WORKBENCH_COMPONENTS[activeId as keyof typeof WORKBENCH_COMPONENTS]
      if (Tool) {
        return (
          <Tool
            key={activeId}
            pluginId={activeId}
            isMac={isMac}
            initialText={initialText}
            invocationContext={invocationContext}
            handoff={handoff}
            onConsumeHandoff={handleConsumeHandoff}
            onOpenPluginWithHandoff={handleOpenPluginWithHandoff}
            onInstallManifest={handleInstallManifest}
            onTogglePluginEnabled={handleTogglePluginEnabled}
            onContentReady={activeId === 'builtin.clipboard-history' ? markClipboardReady : undefined}
            plugins={plugins}
            hasActiveNote={noteAvailability.canInsert}
            activeNoteTitle={noteAvailability.activeNoteTitle ?? null}
            canCreateNote={noteAvailability.canCreate}
            onClose={handleCloseWindow}
            onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
            onOpenPluginCenter={handleOpenPluginCenter}
            onInsertToNote={handleInsertToNote}
            onCreateNoteWithText={handleCreateNoteWithText}
            onToast={showToast}
          />
        )
      }
    }

    if (activeRecord?.enabled) {
      if (activeRecord.manifest.kind === 'web-tool' && activeRecord.manifest.aiAppGenerated) {
        return (
          <OfflineAppPluginModal
            key={activeRecord.manifest.id}
            open
            plugin={activeRecord.manifest}
            initialText={initialText}
            plugins={plugins}
            hasActiveNote={noteAvailability.canInsert}
            canCreateNote={noteAvailability.canCreate}
            onClose={handleCloseWindow}
            onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
            onOpenPluginCenter={handleOpenPluginCenter}
            onEditWithAi={handleEditPluginWithAi}
            onInsertToNote={handleInsertToNote}
            onCreateNoteWithText={handleCreateNoteWithText}
            onExportPlugin={(id) => void handleExportPlugin(id)}
            onToast={showToast}
          />
        )
      }
      if (activeRecord.manifest.kind === 'web-tool') {
        return (
          <WebToolPluginModal
            key={activeRecord.manifest.webUrl}
            open
            plugin={activeRecord.manifest}
            loadPage={hasOpened}
            initialText={initialText}
            plugins={plugins}
            hasActiveNote={noteAvailability.canInsert}
            activeNoteTitle={noteAvailability.activeNoteTitle ?? null}
            canCreateNote={noteAvailability.canCreate}
            onClose={handleCloseWindow}
            onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
            onOpenPluginWithHandoff={handleOpenPluginWithHandoff}
            onOpenPluginCenter={handleOpenPluginCenter}
            onInsertToNote={handleInsertToNote}
            onCreateNoteWithText={handleCreateNoteWithText}
            onToast={showToast}
          />
        )
      }
      if (activeRecord.manifest.kind === 'ai-tool') {
        return (
          <AiToolPluginRunnerModal
            key={activeRecord.manifest.id}
            open
            plugin={activeRecord.manifest}
            initialText={initialText}
            handoff={handoff}
            onConsumeHandoff={handleConsumeHandoff}
            plugins={plugins}
            hasActiveNote={noteAvailability.canInsert}
            canCreateNote={noteAvailability.canCreate}
            onClose={handleCloseWindow}
            onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
            onOpenPluginCenter={handleOpenPluginCenter}
            onEditWithAi={handleEditPluginWithAi}
            onInsertToNote={handleInsertToNote}
            onCreateNoteWithText={handleCreateNoteWithText}
            onExportPlugin={(id) => void handleExportPlugin(id)}
            onToast={showToast}
          />
        )
      }
      return (
        <TransformPluginRunnerModal
          key={activeRecord.manifest.id}
          open
          plugin={activeRecord.manifest}
          initialText={initialText}
          handoff={handoff}
          onConsumeHandoff={handleConsumeHandoff}
          onOpenPluginWithHandoff={handleOpenPluginWithHandoff}
          plugins={plugins}
          hasActiveNote={noteAvailability.canInsert}
          canCreateNote={noteAvailability.canCreate}
          onClose={handleCloseWindow}
          onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
          onOpenPluginCenter={handleOpenPluginCenter}
          onInsertToNote={handleInsertToNote}
          onCreateNoteWithText={handleCreateNoteWithText}
          onExportPlugin={(id) => void handleExportPlugin(id)}
          onToast={showToast}
        />
      )
    }

    return (
      <div className="fixed inset-0 flex flex-col bg-window">
        <div className="mv-dialog-heading titlebar-drag h-[42px] shrink-0 px-4 border-b border-separator flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-headline text-primary">
            <Puzzle className="w-4 h-4 text-accent" strokeWidth={1.75} />
            <span>独立插件窗口</span>
          </div>
          <div className="titlebar-no-drag">
            <Button variant="secondary" size="sm" onClick={handleCloseWindow}>
              关闭窗口
            </Button>
          </div>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
          <AlertCircle className="w-8 h-8 text-warning" strokeWidth={1.75} />
          <p className="text-body font-medium text-primary">
            未找到或尚未启用插件「{activeId}」
          </p>
          <p className="text-caption text-secondary max-w-sm">
            请在插件中心启用或安装此插件
          </p>
          <div className="flex items-center gap-2 mt-1">
            <Button variant="primary" size="sm" onClick={handleOpenPluginCenter}>
              打开插件中心
            </Button>
            <Button variant="secondary" size="sm" onClick={handleCloseWindow}>
              关闭
            </Button>
          </div>
        </div>
      </div>
    )
  }

  const readyToReveal = (windowVisible || !hasOpened) && (!enabled || (
    (activeId !== 'builtin.json-workbench' || jsonReady) &&
    (activeId !== 'builtin.clipboard-history' || clipboardReady) &&
    (!isScreenshotManager || screenshotReady)
  ))

  return (
    <StandalonePluginContext.Provider value={ctxValue}>
      {pluginMounted && !loading && (!isPluginCenter || PluginCenterModal) && (
        <FeatureBoundary>
          <div key={activeId} className="fixed inset-0 flex flex-col bg-window">
            {renderActivePlugin()}
          </div>
          <PluginPaintedSignal ready={readyToReveal} warmReveal={revealRevision > 0} onReady={handleWindowReady} />
        </FeatureBoundary>
      )}
    </StandalonePluginContext.Provider>
  )
}

export default StandalonePluginHost

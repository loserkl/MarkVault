import { isWorkbenchPlugin } from '@shared/workbenchPlugins'
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Puzzle } from 'lucide-react'
import type { InstalledPluginRecord, PluginManifest } from '@shared/types'
import type { PluginNoteAvailability } from '@shared/workbenchTypes'
import {
  Button,
  LaunchLoadingOverlay,
  StandalonePluginContext,
  useConfirm,
  useToast,
  type StandalonePluginWindowContextValue
} from '../ui'
import { dismissBootSplash } from '../utils/bootSplash'
import { runMemoryTrimHandlers } from '../utils/cacheRegistry'
import { lazyWithPreload } from '../utils/lazyWithPreload'
import type { ScreenshotEditPayload } from './ScreenshotPluginModal'

const ScreenshotPluginModal = lazyWithPreload(() =>
  import('./ScreenshotPluginModal').then((m) => ({ default: m.ScreenshotPluginModal }))
)
const OcrTool = lazyWithPreload(() => import('./workbench/OcrTool'))
const JsonToolModal = lazyWithPreload(() =>
  import('./JsonToolModal').then((m) => ({ default: m.JsonToolModal }))
)
const SqlEscapePluginModal = lazyWithPreload(() =>
  import('./SqlEscapePluginModal').then((m) => ({ default: m.SqlEscapePluginModal }))
)
const DevToolboxPluginModal = lazyWithPreload(() =>
  import('./DevToolboxPluginModal').then((m) => ({ default: m.DevToolboxPluginModal }))
)
const TransformPluginRunnerModal = lazyWithPreload(() =>
  import('./TransformPluginRunnerModal').then((m) => ({ default: m.TransformPluginRunnerModal }))
)
const WebToolPluginModal = lazyWithPreload(() =>
  import('./WebToolPluginModal').then((m) => ({ default: m.WebToolPluginModal }))
)
const PluginCenterModal = lazyWithPreload(() =>
  import('./PluginCenterModal').then((m) => ({ default: m.PluginCenterModal }))
)

const WORKBENCH_COMPONENTS = {
  'builtin.api-client': lazyWithPreload(() => import('./workbench/ApiClientTool')),
  'builtin.clipboard-history': lazyWithPreload(() => import('./workbench/ClipboardHistoryTool')),
  'builtin.ocr-tool': OcrTool,
  'builtin.qr-tool': lazyWithPreload(() => import('./workbench/QrTool')),
  'builtin.diagram-tool': lazyWithPreload(() => import('./workbench/DiagramTool')),
  'builtin.command-library': lazyWithPreload(() => import('./workbench/CommandLibraryTool')),
  // Flattened directly (no nested Suspense) so PluginPaintedSignal fires ONLY after the real tool chunk paints
  'builtin.sql-workbench': lazyWithPreload(() => import('./workbench/SqlWorkbenchTool')),
  'builtin.log-analyzer': lazyWithPreload(() => import('./workbench/LogAnalyzerTool')),
  'builtin.data-converter': lazyWithPreload(() => import('./workbench/DataConverterTool')),
  'builtin.data-compare': lazyWithPreload(() => import('./workbench/DataCompareTool')),
  'builtin.cron-tool': lazyWithPreload(() => import('./workbench/CronTool')),
  'builtin.document-diff': lazyWithPreload(() => import('./workbench/DocumentDiffTool')),
  'builtin.password-crypto': lazyWithPreload(() => import('./workbench/PasswordCryptoTool')),
  'builtin.color-studio': lazyWithPreload(() => import('./workbench/ColorStudioTool')),
  'builtin.text-studio': lazyWithPreload(() => import('./workbench/TextStudioTool')),
  'builtin.calc-converter': lazyWithPreload(() => import('./workbench/CalcConverterTool')),
  'builtin.code-gen': lazyWithPreload(() => import('./workbench/CodeGenTool')),
  'builtin.image-studio': lazyWithPreload(() => import('./workbench/ImageStudioTool')),
  'builtin.regex-lab': lazyWithPreload(() => import('./workbench/RegexLabTool')),
  'builtin.net-url-studio': lazyWithPreload(() => import('./workbench/NetUrlStudioTool')),
  'builtin.json-extract': lazyWithPreload(() => import('./workbench/JsonExtractTool')),
  'builtin.table-paste': lazyWithPreload(() => import('./workbench/TablePasteTool')),
  'builtin.image-stitch': lazyWithPreload(() => import('./workbench/ImageStitchTool')),
  'builtin.rich-paste': lazyWithPreload(() => import('./workbench/RichPasteTool')),
  'builtin.text-redact': lazyWithPreload(() => import('./workbench/TextRedactTool')),
  'builtin.scratch-note': lazyWithPreload(() => import('./workbench/ScratchNoteTool')),
  'builtin.text-count': lazyWithPreload(() => import('./workbench/TextCountTool')),
  'builtin.list-reconcile': lazyWithPreload(() => import('./workbench/ListReconcileTool')),
  'builtin.amount-tax': lazyWithPreload(() => import('./workbench/AmountTaxTool')),
  'builtin.file-hash': lazyWithPreload(() => import('./workbench/FileHashTool')),
  'builtin.pomodoro-focus': lazyWithPreload(() => import('./workbench/PomodoroFocusTool')),
  'builtin.chinese-typography': lazyWithPreload(() => import('./workbench/ChineseTypographyTool')),
  'builtin.link-extract': lazyWithPreload(() => import('./workbench/MarkdownExtractTool')),
  'builtin.task-filter': lazyWithPreload(() => import('./workbench/MarkdownExtractTool')),
  'builtin.jwt-inspector': lazyWithPreload(() => import('./workbench/JwtInspectorTool')),
  'builtin.uuid-mock': lazyWithPreload(() => import('./workbench/UuidMockTool'))
}

function preloadStandalonePlugin(id: string) {
  if (id === 'builtin.json-workbench') {
    return JsonToolModal.preload()
  }
  if (id === 'builtin.sql-escape') {
    return SqlEscapePluginModal.preload()
  }
  if (id === 'builtin.dev-toolbox') {
    return DevToolboxPluginModal.preload()
  }
  if (id === 'builtin.screenshot-pin:manager' || id === 'builtin.screenshot-pin') {
    return ScreenshotPluginModal.preload()
  }
  if (isWorkbenchPlugin(id)) {
    const component = WORKBENCH_COMPONENTS[id as keyof typeof WORKBENCH_COMPONENTS]
    if (component && 'preload' in component) {
      return component.preload()
    }
    return undefined
  }
  return TransformPluginRunnerModal.preload()
}

function readInitialPluginId(): string {
  const [, query = ''] = window.location.hash.split('?', 2)
  const raw = new URLSearchParams(query).get('id')?.trim()
  if (raw === '__warm-standby__') return '__warm-standby__'
  if (!raw || raw === 'center' || raw === 'plugin-center') return '__plugin-center__'
  return raw
}

function readInitialPluginTitle(): string {
  const [, query = ''] = window.location.hash.split('?', 2)
  return new URLSearchParams(query).get('title')?.trim() || ''
}

const PluginFallback: React.FC<{ title?: string; subtitle?: string }> = ({ title, subtitle }) => (
  <div className="fixed inset-0 flex flex-col bg-window titlebar-drag">
    <LaunchLoadingOverlay title={title || '独立插件工作台'} subtitle={subtitle || '正在启动插件…'} />
  </div>
)

const PluginPaintedSignal: React.FC<{
  ready: boolean
  signalKey: string
  immediate?: boolean
  onReady: () => void
}> = ({ ready, signalKey, immediate = false, onReady }) => {
  const notifiedKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (!ready || notifiedKeyRef.current === signalKey) return
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      if (immediate) {
        if (notifiedKeyRef.current === signalKey) return
        notifiedKeyRef.current = signalKey
        onReady()
        return
      }
      raf2 = requestAnimationFrame(() => {
        if (notifiedKeyRef.current === signalKey) return
        notifiedKeyRef.current = signalKey
        onReady()
      })
    })
    return () => {
      cancelAnimationFrame(raf1)
      if (raf2) cancelAnimationFrame(raf2)
    }
  }, [ready, signalKey, immediate, onReady])
  return null
}

export const StandalonePluginHost: React.FC = () => {
  const toast = useToast()
  const confirm = useConfirm()
  const [activeId, setActiveId] = useState<string>(() => readInitialPluginId())
  const [plugins, setPlugins] = useState<InstalledPluginRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [windowRevealed, setWindowRevealed] = useState(false)
  const [windowVisible, setWindowVisible] = useState(() => {
    const [, query = ''] = window.location.hash.split('?', 2)
    return new URLSearchParams(query).get('prewarm') !== '1'
  })
  const [hasOpened, setHasOpened] = useState(windowVisible)
  const [preloadedId, setPreloadedId] = useState<string | null>(null)
  const [revealSeq, setRevealSeq] = useState(0)
  const [pinned, setPinned] = useState(false)
  const [maximized, setMaximized] = useState(false)
  const [noteAvailability, setNoteAvailability] = useState<PluginNoteAvailability>({ canCreate: false, canInsert: false })
  const hasActiveVault = noteAvailability.canCreate
  const [isMac, setIsMac] = useState(true)
  const [editPayload, setEditPayload] = useState<ScreenshotEditPayload | null>(null)
  const [initialText, setInitialText] = useState<string | null>(null)
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const pluginsRef = useRef(plugins)
  pluginsRef.current = plugins
  const switchSeqRef = useRef(0)
  const initRequest = useRef<ReturnType<typeof window.api.getPluginWindowInitState> | null>(null)
  const receivedVisibility = useRef(false)
  const preloadOnly = !hasOpened && !plugins.some(
    ({ manifest }) => manifest.id === activeId && manifest.kind === 'web-tool'
  )

  useEffect(() => {
    if (!preloadOnly || loading) return
    let live = true
    void Promise.resolve(preloadStandalonePlugin(activeId))
      .catch(() => undefined)
      .then(() => {
        if (live) setPreloadedId(activeId)
      })
    return () => { live = false }
  }, [activeId, loading, preloadOnly])

  const handleWindowReady = useCallback(() => {
    if (!preloadOnly) setWindowRevealed(true)
    const isInstantNoSplash =
      activeId === 'builtin.screenshot-pin' ||
      activeId === 'builtin.screenshot-pin:manager' ||
      activeId === 'builtin.ocr-tool' ||
      activeId === 'builtin.clipboard-history'
    dismissBootSplash(isInstantNoSplash ? 0 : 160)
    window.api.notifyPluginWindowReady(activeId, !preloadOnly)
  }, [activeId, preloadOnly])

  const showToast = useCallback(
    (message: string, kind: 'info' | 'success' | 'error' = 'info') => {
      toast({ message, kind })
    },
    [toast]
  )

  const pluginMounted = activeId !== '__warm-standby__'

  // Single round-trip init hydration (pluginId, plugins, vault status, platform, maximize, pin, editPayload)
  // so Frame 0 already has complete header pills & Plugin Center data with zero post-reveal pop-in.
  useEffect(() => {
    let live = true
    const request = (initRequest.current ??= window.api.getPluginWindowInitState())
    void request
      .then((init) => {
        if (!live) return
        initRequest.current = null
        if (!init) {
          setLoading(false)
          return
        }
        if (Array.isArray(init.plugins)) setPlugins(init.plugins)
        setNoteAvailability(init.noteAvailability)
        setIsMac(Boolean(init.isMac))
        setMaximized(Boolean(init.maximized))
        setPinned(Boolean(init.pinned))
        if (!receivedVisibility.current && init.visible) {
          setWindowVisible(true)
          setHasOpened(true)
        }
        if (init.editPayload) setEditPayload(init.editPayload)
        if (typeof init.initialText === 'string') setInitialText(init.initialText)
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

  useEffect(() => {
    if (!pluginMounted) return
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
  }, [pluginMounted])

  useEffect(() => {
    if (!pluginMounted) return
    return window.api.onPluginNoteAvailability(setNoteAvailability)
  }, [pluginMounted])

  const handleSwitchPlugin = useCallback(
    async (nextId: string) => {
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
      if (normalized === activeIdRef.current) return
      const seq = ++switchSeqRef.current
      const wasStandby = activeIdRef.current === '__warm-standby__'
      if (wasStandby) {
        if (normalized !== 'builtin.screenshot-pin:manager') {
          setEditPayload(null)
        }
        setHasOpened(true)
        setWindowVisible(true)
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

  useEffect(() => {
    const offSwitch = window.api.onPluginWindowSwitch((nextId) => {
      void handleSwitchPlugin(nextId)
    })
    const offVisibility = window.api.onPluginWindowVisibility?.((visible) => {
      receivedVisibility.current = true
      setWindowVisible(visible)
      if (!visible) {
        setEditPayload(null)
        setInitialText(null)
        setWindowRevealed(false)
        runMemoryTrimHandlers('gentle')
        window.api.clearRendererBlinkCache?.()
        window.dispatchEvent(new Event('blur'))
      } else {
        setHasOpened(true)
        setRevealSeq((n) => n + 1)
      }
    })
    const offInitialText = window.api.onPluginWindowInitialText?.((text) => {
      setInitialText(text)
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
      offVisibility?.()
      offInitialText?.()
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
    async (markdown: string): Promise<boolean> => {
      try {
        const result = await window.api.insertPluginOutputToMain(markdown)
        if (result === 'inserted') return true
        const messages = {
          'no-vault': '请先打开笔记仓库，也可以先复制结果',
          'no-note': '请先在主窗口打开一篇可编辑的笔记',
          'note-changed': '当前笔记已切换，请确认目标后重试',
          unavailable: '主窗口暂未响应，结果已保留'
        }
        showToast(messages[result], 'info')
        return false
      } catch {
        showToast('插入失败，请重试', 'error')
        return false
      }
    },
    [showToast]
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
      const next = await window.api.setPluginState(pluginId, { enabled })
      setPlugins(next)
    },
    []
  )

  const handleTogglePluginPinned = useCallback(
    async (pluginId: string, isPinned: boolean) => {
      const next = await window.api.setPluginState(pluginId, { pinned: isPinned })
      setPlugins(next)
    },
    []
  )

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

  const activeCustomRecord = useMemo(
    () => plugins.find((p) => p.manifest.id === activeId) ?? null,
    [plugins, activeId]
  )
  const activeLabel = useMemo(() => {
    if (activeId === '__plugin-center__') return '插件中心'
    const rec = plugins.find((p) => p.manifest.id === activeId)
    return rec?.manifest.name || readInitialPluginTitle() || '插件工作台'
  }, [activeId, plugins])

  const isInstantPlugin =
    activeId === 'builtin.screenshot-pin' ||
    activeId === 'builtin.screenshot-pin:manager' ||
    activeId === 'builtin.ocr-tool' ||
    activeId === 'builtin.clipboard-history'

  const renderActivePlugin = (): React.ReactNode => {
    if (activeId === '__warm-standby__') {
      return <div className="fixed inset-0 bg-window" />
    }
    if (activeId === '__plugin-center__') {
      return (
        <PluginCenterModal
          open
          isMac={isMac}
          plugins={plugins}
          onClose={handleCloseWindow}
          onOpenPlugin={(id) => void handleSwitchPlugin(id)}
          onToggleEnabled={handleTogglePluginEnabled}
          onTogglePinned={handleTogglePluginPinned}
          onInstallFromFile={handleInstallFromFile}
          onInstallFromUrl={handleInstallFromUrl}
          onInstallManifest={handleInstallManifest}
          onUninstallPlugin={handleUninstallPlugin}
          onExportPlugin={handleExportPlugin}
          onOpenPluginsDir={handleOpenPluginsDir}
          onToast={showToast}
        />
      )
    }

    const builtinRecord = plugins.find(
      (p) => p.manifest.id === (activeId === 'builtin.screenshot-pin:manager' ? 'builtin.screenshot-pin' : activeId)
    )
    const builtinEnabled = !builtinRecord || builtinRecord.enabled

    if (activeId === 'builtin.json-workbench' && builtinEnabled) {
      return (
        <JsonToolModal
          open
          initialText={initialText}
          plugins={plugins}
          hasActiveNote={noteAvailability.canInsert}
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

    if (activeId === 'builtin.sql-escape' && builtinEnabled) {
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

    if (activeId === 'builtin.dev-toolbox' && builtinEnabled) {
      return (
        <DevToolboxPluginModal
          open
          initialText={initialText}
          plugins={plugins}
          hasActiveNote={noteAvailability.canInsert}
          onClose={handleCloseWindow}
          onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
          onOpenPluginCenter={handleOpenPluginCenter}
          onInsertToNote={handleInsertToNote}
          onToast={showToast}
        />
      )
    }

    if ((activeId === 'builtin.screenshot-pin:manager' || activeId === 'builtin.screenshot-pin') && builtinEnabled) {
      return (
        <ScreenshotPluginModal
          open={windowVisible}
          editPayload={editPayload}
          plugins={plugins}
          hasActiveNote={noteAvailability.canInsert}
          onClose={handleCloseWindow}
          onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
          onOpenPluginCenter={handleOpenPluginCenter}
          onInsertToNote={handleInsertToNote}
          onClearEditPayload={() => setEditPayload(null)}
          onToast={showToast}
        />
      )
    }

    const workbenchEnabled = !activeCustomRecord || activeCustomRecord.enabled
    if (isWorkbenchPlugin(activeId) && workbenchEnabled) {
      const Tool = WORKBENCH_COMPONENTS[activeId as keyof typeof WORKBENCH_COMPONENTS]
      if (Tool) {
        return (
          <Tool
            key={activeId}
            pluginId={activeId}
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
    }

    if (loading) {
      return windowRevealed && !isInstantPlugin ? <PluginFallback title={activeLabel} /> : null
    }

    if (activeCustomRecord && activeCustomRecord.enabled) {
      if (activeCustomRecord.manifest.kind === 'web-tool') {
        return (
          <WebToolPluginModal
            key={activeCustomRecord.manifest.id}
            open
            plugin={activeCustomRecord.manifest}
            plugins={plugins}
            onClose={handleCloseWindow}
            onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
            onOpenPluginCenter={handleOpenPluginCenter}
          />
        )
      }
      return (
        <TransformPluginRunnerModal
          key={activeCustomRecord.manifest.id}
          open
          plugin={activeCustomRecord.manifest}
          initialText={initialText}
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
        <div className="mv-dialog-heading titlebar-drag h-[52px] shrink-0 px-5 border-b border-separator flex items-center justify-between">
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

  const readyToReveal = pluginMounted && (
    (windowVisible && (isInstantPlugin || !loading)) ||
    (!hasOpened && !loading && (!preloadOnly || preloadedId === activeId))
  )
  const signalKey = `${revealSeq}:${activeId}:${preloadOnly ? 'preload' : 'content'}`

  return (
    <StandalonePluginContext.Provider value={ctxValue}>
      {pluginMounted ? (
        <Suspense
          fallback={
            isInstantPlugin ? null : (
              <PluginFallback
                title={activeLabel}
                subtitle="正在启动独立工作台…"
              />
            )
          }
        >
          <div
            key={activeId}
            className="mv-plugin-stage fixed inset-0 flex flex-col"
          >
            {preloadOnly ? null : renderActivePlugin()}
          </div>
          <PluginPaintedSignal
            ready={readyToReveal}
            signalKey={signalKey}
            immediate={isInstantPlugin}
            onReady={handleWindowReady}
          />
        </Suspense>
      ) : (
        <div className="fixed inset-0 bg-window" />
      )}
    </StandalonePluginContext.Provider>
  )
}

export default StandalonePluginHost

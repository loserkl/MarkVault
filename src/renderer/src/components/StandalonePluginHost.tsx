import { isWorkbenchPlugin } from '@shared/workbenchPlugins'
import { rememberPrefItem } from '../utils/prefs'
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Puzzle } from 'lucide-react'
import type { InstalledPluginRecord, PluginManifest } from '@shared/types'
import {
  Button,
  ConfirmProvider,
  Skeleton,
  StandalonePluginContext,
  useToast,
  type StandalonePluginWindowContextValue
} from '../ui'
import type { ScreenshotEditPayload } from './ScreenshotPluginModal'

const JsonToolModal = React.lazy(() =>
  import('./JsonToolModal').then((m) => ({ default: m.JsonToolModal }))
)
const SqlEscapePluginModal = React.lazy(() =>
  import('./SqlEscapePluginModal').then((m) => ({ default: m.SqlEscapePluginModal }))
)
const DevToolboxPluginModal = React.lazy(() =>
  import('./DevToolboxPluginModal').then((m) => ({ default: m.DevToolboxPluginModal }))
)
const ScreenshotPluginModal = React.lazy(() =>
  import('./ScreenshotPluginModal').then((m) => ({ default: m.ScreenshotPluginModal }))
)
const TransformPluginRunnerModal = React.lazy(() =>
  import('./TransformPluginRunnerModal').then((m) => ({ default: m.TransformPluginRunnerModal }))
)
const WebToolPluginModal = React.lazy(() =>
  import('./WebToolPluginModal').then((m) => ({ default: m.WebToolPluginModal }))
)
const PluginCenterModal = React.lazy(() =>
  import('./PluginCenterModal').then((m) => ({ default: m.PluginCenterModal }))
)

const WORKBENCH_COMPONENTS = {
  'builtin.api-client': React.lazy(() => import('./workbench/ApiClientTool')),
  'builtin.clipboard-history': React.lazy(() => import('./workbench/ClipboardHistoryTool')),
  'builtin.ocr-tool': React.lazy(() => import('./workbench/OcrTool')),
  'builtin.qr-tool': React.lazy(() => import('./workbench/QrTool')),
  'builtin.diagram-tool': React.lazy(() => import('./workbench/DiagramTool')),
  'builtin.command-library': React.lazy(() => import('./workbench/CommandLibraryTool'))
}
const DataWorkbenchTools = React.lazy(() => import('./workbench/DataWorkbenchTools'))

function readInitialPluginId(): string {
  const [, query = ''] = window.location.hash.split('?', 2)
  const raw = new URLSearchParams(query).get('id')?.trim()
  if (raw === '__warm-standby__') return '__warm-standby__'
  if (!raw || raw === 'center' || raw === 'plugin-center') return '__plugin-center__'
  return raw
}

const PluginFallback: React.FC = () => (
  <div className="fixed inset-0 flex flex-col bg-window">
    <div className="mv-dialog-heading titlebar-drag h-[52px] shrink-0 px-5 border-b border-separator flex items-center justify-between">
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-6 w-24" />
    </div>
    <div className="flex-1 p-5 space-y-3">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  </div>
)

const PluginPaintedSignal: React.FC<{ ready: boolean; onReady: () => void }> = ({
  ready,
  onReady
}) => {
  const notifiedRef = useRef(false)
  useEffect(() => {
    if (!ready || notifiedRef.current) return
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (notifiedRef.current) return
        notifiedRef.current = true
        onReady()
      })
    })
    return () => {
      cancelAnimationFrame(raf1)
      if (raf2) cancelAnimationFrame(raf2)
    }
  }, [ready, onReady])
  return null
}

export const StandalonePluginHost: React.FC = () => {
  const toast = useToast()
  const [activeId, setActiveId] = useState<string>(() => readInitialPluginId())
  const [plugins, setPlugins] = useState<InstalledPluginRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [windowRevealed, setWindowRevealed] = useState(false)
  const [windowVisible, setWindowVisible] = useState(true)
  const [overlayResetKey, setOverlayResetKey] = useState(0)
  const [pinned, setPinned] = useState(false)
  const [maximized, setMaximized] = useState(false)
  const [hasActiveVault, setHasActiveVault] = useState(false)
  const [isMac, setIsMac] = useState(true)
  const [editPayload, setEditPayload] = useState<ScreenshotEditPayload | null>(null)
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const initRequest = useRef<ReturnType<typeof window.api.getPluginWindowInitState> | null>(null)

  const handleWindowReady = useCallback(() => {
    setWindowRevealed(true)
    window.api.notifyPluginWindowReady?.()
  }, [])

  const showToast = useCallback(
    (message: string, kind: 'info' | 'success' | 'error' = 'info') => {
      toast({ message, kind })
    },
    [toast]
  )

  const pluginActive = windowVisible && activeId !== '__warm-standby__'
  useEffect(() => {
    if (!pluginActive) return
    let generation = 0
    const refresh = () => {
      const request = ++generation
      void window.api.listPlugins().then((list) => {
        if (request === generation && Array.isArray(list)) setPlugins(list)
      }).catch(() => undefined).finally(() => {
        if (request === generation) setLoading(false)
      })
    }
    const unsubscribe = window.api.onPluginsChanged(refresh)
    refresh()
    return () => {
      generation++
      unsubscribe()
    }
  }, [pluginActive])

  useEffect(() => {
    let live = true
    const request = initRequest.current ??= window.api.getPluginWindowInitState()
    void request.then((init) => {
      if (!live) return
      initRequest.current = null
      if (!init) return
      if (init.pluginId && init.pluginId !== activeIdRef.current) setActiveId(init.pluginId)
      if (init.editPayload) setEditPayload(init.editPayload)
    }).catch(() => {
      if (live) initRequest.current = null
    })
    return () => { live = false }
  }, [])

  useEffect(() => {
    if (!pluginActive) return
    let generation = 0
    const refresh = () => {
      const request = ++generation
      void window.api.getAppConfig().then((cfg) => {
        if (request !== generation) return
        setHasActiveVault(Boolean(cfg.currentVaultPath))
        setIsMac(cfg.platform === 'darwin')
      }).catch(() => undefined)
    }
    refresh()
    const unsubscribe = window.api.onVaultReloaded(refresh)
    window.addEventListener('focus', refresh)
    return () => {
      generation++
      unsubscribe()
      window.removeEventListener('focus', refresh)
    }
  }, [pluginActive])

  const handleSwitchPlugin = useCallback(
    async (nextId: string) => {
      if (nextId === 'builtin.screenshot-pin') {
        void window.api.startInteractiveCapture({ hideMain: false, restoreMainAfter: false })
        return
      }
      const normalized =
        !nextId || nextId === 'center' || nextId === 'plugin-center' ? '__plugin-center__' : nextId
      if (normalized === activeIdRef.current) return
      const wasStandby = activeIdRef.current === '__warm-standby__'
      if (wasStandby) {
        if (normalized !== 'builtin.screenshot-pin:manager') {
          setEditPayload(null)
        }
        setWindowVisible(true)
        setActiveId(normalized)
        return
      }
      try {
        const res = await window.api.updatePluginWindowActive(normalized)
        if (res?.redirected) return
      } catch {
        // fallback to local switch
      }
      if (normalized !== 'builtin.screenshot-pin:manager') {
        setEditPayload(null)
      }
      setOverlayResetKey((k) => k + 1)
      window.dispatchEvent(new Event('blur'))
      setWindowVisible(true)
      setActiveId(normalized)
    },
    []
  )

  useEffect(() => {
    const offSwitch = window.api.onPluginWindowSwitch((nextId) => {
      void handleSwitchPlugin(nextId)
    })
    const offVisibility = window.api.onPluginWindowVisibility?.((visible) => {
      setWindowVisible(visible)
      if (!visible) {
        setEditPayload(null)
        setWindowRevealed(false)
        setOverlayResetKey((k) => k + 1)
        window.dispatchEvent(new Event('blur'))
      }
    })
    const offEdit = window.api.onScreenshotEditInWorkbench((payload) => {
      setWindowVisible(true)
      setEditPayload(payload)
      void handleSwitchPlugin('builtin.screenshot-pin:manager')
    })
    return () => {
      offSwitch()
      offVisibility?.()
      offEdit()
    }
  }, [handleSwitchPlugin])

  const handleCloseWindow = useCallback(() => {
    void window.api.closePluginWindow()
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
    (markdown: string) => {
      void window.api
        .insertPluginOutputToMain(markdown)
        .then((ok) => {
          if (ok) {
            showToast('已发送到主窗口插入当前笔记', 'success')
          } else {
            showToast('当前未打开笔记仓库，已保留内容可先复制', 'info')
          }
        })
        .catch(() => showToast('插入失败，请重试', 'error'))
    },
    [showToast]
  )

  const handleCreateNoteWithText = useCallback(
    (title: string, markdown: string) => {
      if (!hasActiveVault) {
        showToast('尚未打开笔记仓库，无法新建笔记', 'info')
        return
      }
      void window.api
        .createNote({ title, contentMd: markdown })
        .then((note) => {
          showToast(`已保存到笔记「${note.title}」`, 'success')
        })
        .catch((err) => {
          showToast(err instanceof Error ? err.message : '新建笔记失败', 'error')
        })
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
    async (manifest: PluginManifest) => {
      try {
        const res = await window.api.installPluginManifest(manifest)
        setPlugins(res.plugins)
        showToast(`已安装插件「${res.installed.manifest.name}」`, 'success')
      } catch (err) {
        showToast(err instanceof Error ? err.message : '安装插件失败', 'error')
      }
    },
    [showToast]
  )

  const handleUninstallPlugin = useCallback(
    async (pluginId: string) => {
      try {
        const next = await window.api.uninstallPlugin(pluginId)
        setPlugins(next)
        showToast('已卸载插件', 'success')
      } catch (err) {
        showToast(err instanceof Error ? err.message : '卸载插件失败', 'error')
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

  const ctxValue = useMemo<StandalonePluginWindowContextValue>(
    () => ({
      standalone: true,
      pinned,
      maximized,
      onTogglePin: handleTogglePin,
      onToggleMaximize: handleToggleMaximize,
      onCloseWindow: handleCloseWindow
    }),
    [pinned, maximized, handleTogglePin, handleToggleMaximize, handleCloseWindow]
  )

  const activeCustomRecord = useMemo(
    () => plugins.find((p) => p.manifest.id === activeId) ?? null,
    [plugins, activeId]
  )

  useEffect(() => {
    if (pluginActive && activeCustomRecord?.enabled) rememberPrefItem('recentPlugins', activeId, 12)
  }, [pluginActive, activeId, activeCustomRecord?.enabled])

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

    if (activeId === 'builtin.json-workbench') {
      return (
        <JsonToolModal
          open
          plugins={plugins}
          hasActiveNote={hasActiveVault}
          onClose={handleCloseWindow}
          onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
          onOpenPluginCenter={handleOpenPluginCenter}
          onInsertToNote={handleInsertToNote}
          onCreateNoteWithJson={handleCreateNoteWithText}
          onToast={showToast}
        />
      )
    }

    if (activeId === 'builtin.sql-escape') {
      return (
        <SqlEscapePluginModal
          open
          plugins={plugins}
          hasActiveNote={hasActiveVault}
          onClose={handleCloseWindow}
          onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
          onOpenPluginCenter={handleOpenPluginCenter}
          onInsertToNote={handleInsertToNote}
          onCreateNoteWithText={handleCreateNoteWithText}
          onToast={showToast}
        />
      )
    }

    if (activeId === 'builtin.dev-toolbox') {
      return (
        <DevToolboxPluginModal
          open
          plugins={plugins}
          hasActiveNote={hasActiveVault}
          onClose={handleCloseWindow}
          onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
          onOpenPluginCenter={handleOpenPluginCenter}
          onInsertToNote={handleInsertToNote}
          onToast={showToast}
        />
      )
    }

    if (activeId === 'builtin.screenshot-pin:manager' || activeId === 'builtin.screenshot-pin') {
      return (
        <ScreenshotPluginModal
          open={windowVisible}
          editPayload={editPayload}
          plugins={plugins}
          hasActiveNote={hasActiveVault}
          onClose={handleCloseWindow}
          onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
          onOpenPluginCenter={handleOpenPluginCenter}
          onInsertToNote={handleInsertToNote}
          onClearEditPayload={() => setEditPayload(null)}
          onToast={showToast}
        />
      )
    }

    if (loading) {
      return windowRevealed ? <PluginFallback /> : <div className="fixed inset-0 bg-window" />
    }

    if (isWorkbenchPlugin(activeId) && activeCustomRecord?.enabled) {
      const Tool = WORKBENCH_COMPONENTS[activeId as keyof typeof WORKBENCH_COMPONENTS] ?? DataWorkbenchTools
      return <Tool key={activeId} pluginId={activeId} plugins={plugins} hasActiveNote={hasActiveVault}
        onClose={handleCloseWindow} onSwitchPlugin={(id) => void handleSwitchPlugin(id)}
        onOpenPluginCenter={handleOpenPluginCenter} onInsertToNote={handleInsertToNote}
        onCreateNoteWithText={handleCreateNoteWithText} onToast={showToast} />
    }

    if (activeCustomRecord && activeCustomRecord.enabled) {
      if (activeCustomRecord.manifest.kind === 'web-tool') {
        return (
          <WebToolPluginModal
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
          open
          plugin={activeCustomRecord.manifest}
          plugins={plugins}
          hasActiveNote={hasActiveVault}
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

  const readyToReveal = !loading || (!isWorkbenchPlugin(activeId) && activeId.startsWith('builtin.')) || activeId === '__plugin-center__'

  return (
    <StandalonePluginContext.Provider value={ctxValue}>
      <ConfirmProvider key={overlayResetKey}>
        {pluginActive && <Suspense
          fallback={windowRevealed ? <PluginFallback /> : <div className="fixed inset-0 bg-window" />}
        >
          {renderActivePlugin()}
          <PluginPaintedSignal ready={readyToReveal} onReady={handleWindowReady} />
        </Suspense>}
      </ConfirmProvider>
    </StandalonePluginContext.Provider>
  )
}

export default StandalonePluginHost

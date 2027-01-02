import React, { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Download, RotateCw, Sparkles } from 'lucide-react'
import type { InstalledPluginRecord, PluginManifest } from '@shared/types'
import { useOfflineAppBridge, type OfflineSdkCapabilityConsentKind } from '../hooks/useOfflineAppBridge'
import { Button, PluginSheet, useConfirm, useDelayedLoading } from '../ui'
import { PluginIcon } from './PluginIcon'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'

interface OfflineAppPluginModalProps {
  open: boolean
  plugin: PluginManifest | null
  initialText?: string | null
  plugins?: InstalledPluginRecord[]
  hasActiveNote?: boolean
  canCreateNote?: boolean
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onEditWithAi?: (manifest: PluginManifest) => void
  onInsertToNote?: (markdown: string) => void | Promise<boolean | void>
  onCreateNoteWithText?: (title: string, markdown: string) => void | Promise<boolean | void>
  onExportPlugin?: (pluginId: string) => void
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}

/**
 * Native MarkVault tool shell for AI-generated 100% offline plugins.
 * Renders cleanly like built-in JSON Workbench — zero browser URL bar, instant 0ms launch,
 * strict offline CSP sandbox, and full `window.MarkVault` note/clipboard/storage integration.
 */
export const OfflineAppPluginModal: React.FC<OfflineAppPluginModalProps> = ({
  open,
  plugin,
  initialText,
  plugins,
  hasActiveNote = false,
  canCreateNote = false,
  onClose,
  onSwitchPlugin,
  onOpenPluginCenter,
  onEditWithAi,
  onInsertToNote,
  onCreateNoteWithText,
  onExportPlugin,
  onToast
}) => {
  const confirm = useConfirm()
  const [hasHtml, setHasHtml] = useState<boolean>(true)
  const [loading, setLoading] = useState(true)
  const [reloadSeq, setReloadSeq] = useState(0)
  const showLoading = useDelayedLoading(open && Boolean(plugin?.id) && loading && reloadSeq === 0)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const lastLoadedSourceRef = useRef<{ pluginId: string; source: string } | null>(null)
  const initialThemeRef = useRef<'light' | 'dark'>('light')
  const checkSeqRef = useRef(0)

  const checkHtml = useCallback(async (forceReload = false) => {
    if (!plugin?.id) return
    const seq = ++checkSeqRef.current
    const prev = lastLoadedSourceRef.current
    const isInitialLoad = !prev || prev.pluginId !== plugin.id
    if (isInitialLoad) setLoading(true)
    try {
      const src = (await window.api.readAiHtmlAppSource(plugin.id)) ?? ''
      if (checkSeqRef.current !== seq) return
      const hasContent = Boolean(src.trim())
      setHasHtml(hasContent)
      const changed = isInitialLoad || prev.source !== src
      lastLoadedSourceRef.current = { pluginId: plugin.id, source: src }
      if (forceReload || changed) {
        setReloadSeq((n) => n + 1)
      }
    } catch {
      if (checkSeqRef.current !== seq) return
      setHasHtml(false)
    } finally {
      if (checkSeqRef.current === seq) {
        setLoading(false)
      }
    }
  }, [plugin?.id])

  useEffect(() => {
    if (!open || !plugin?.id) {
      checkSeqRef.current += 1
      lastLoadedSourceRef.current = null
      return
    }
    void checkHtml(false)
    const offChanged = window.api?.onPluginsChanged?.(() => {
      void checkHtml(false)
    })
    return () => {
      checkSeqRef.current += 1
      offChanged?.()
    }
  }, [checkHtml, open, plugin?.id])

  const handleRequestAiConsent = useCallback(
    async (name: string, promptPreview: string) =>
      confirm({
        title: '允许扩展调用内置 AI？',
        message: `扩展「${name}」请求使用当前已配置的 AI 模型处理内容（授权后本扩展后续可直接调用）：\n\n「${promptPreview}」`,
        confirmText: '允许调用',
        cancelText: '拒绝'
      }),
    [confirm]
  )

  const handleRequestCapabilityConsent = useCallback(
    async (kind: OfflineSdkCapabilityConsentKind, name: string, detail?: string) => {
      if (kind === 'clipboardImage') {
        return confirm({
          title: '允许扩展读取剪贴板图片？',
          message: `扩展「${name}」请求读取剪贴板中的图片（授权后将允许该扩展在本地画布中读取剪贴板图像）。`,
          confirmText: '允许读取',
          cancelText: '拒绝'
        })
      }
      return confirm({
        title: '确认将本机读取内容发送至远端 AI？',
        message: `扩展「${name}」在本会话中曾读取本机目录或截图，现请求调用远端 AI 模型：\n\n${detail || ''}`,
        confirmText: '本次允许',
        cancelText: '拦截'
      })
    },
    [confirm]
  )

  const { theme } = useOfflineAppBridge(iframeRef, {
    pluginId: plugin?.id ?? 'offline-app',
    pluginName: plugin?.name,
    initialText,
    onInsertToNote: hasActiveNote ? onInsertToNote : undefined,
    onCreateNoteWithText: canCreateNote ? onCreateNoteWithText : undefined,
    onRequestAiConsent: handleRequestAiConsent,
    onRequestCapabilityConsent: handleRequestCapabilityConsent,
    onToast
  })

  const [frameTheme, setFrameTheme] = useState<'light' | 'dark'>(theme)
  initialThemeRef.current = theme
  useEffect(() => {
    setFrameTheme(initialThemeRef.current)
  }, [plugin?.id, reloadSeq])

  if (!open || !plugin) return null

  const frameUrl = `mv-offline-app://installed/${encodeURIComponent(plugin.id)}?theme=${frameTheme}&v=${reloadSeq}`

  return (
    <PluginSheet
      pluginId={plugin.id}
      open={open}
      title={plugin.name}
      icon={<PluginIcon icon={plugin.icon} className="w-4 h-4 text-accent" />}
      closeOnBackdrop={false}
      maximizable
      headerExtra={
        <div className="flex items-center gap-1.5 min-w-0">
          <PluginQuickSwitcher
            plugins={plugins}
            activeId={plugin.id}
            compact
            onSwitchPlugin={onSwitchPlugin}
            onOpenPluginCenter={onOpenPluginCenter}
          />
          {onEditWithAi && (
            <Button
              size="xs"
              variant="secondary"
              icon={<Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />}
              onClick={() => onEditWithAi(plugin)}
              title="继续调整此工具的功能或界面"
            >
              编辑工具
            </Button>
          )}
          <Button
            size="xs"
            variant="plain"
            icon={<RotateCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => setReloadSeq((n) => n + 1)}
            title="重置工具状态"
          >
            重置
          </Button>
          {onExportPlugin && (
            <Button
              size="xs"
              variant="plain"
              icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => onExportPlugin(plugin.id)}
              title="导出插件配置"
            >
              导出
            </Button>
          )}
        </div>
      }
      onClose={onClose}
    >
      <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
        {loading && reloadSeq === 0 ? (
          <div className="flex-1 flex items-center justify-center text-caption text-tertiary">
            {showLoading ? '正在加载扩展…' : null}
          </div>
        ) : !hasHtml ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
            <AlertCircle className="w-7 h-7 text-warning" strokeWidth={1.75} />
            <div className="text-body font-medium text-primary">未找到该自定义工具的本地源码</div>
            {onEditWithAi && (
              <Button size="sm" variant="primary" onClick={() => onEditWithAi(plugin)}>
                重新生成
              </Button>
            )}
          </div>
        ) : (
          <iframe
            ref={iframeRef}
            key={`${plugin.id}:${reloadSeq}`}
            title={plugin.name}
            sandbox="allow-scripts allow-forms allow-downloads"
            src={frameUrl}
            className="flex-1 w-full h-full border-0 bg-window"
          />
        )}
      </div>
    </PluginSheet>
  )
}

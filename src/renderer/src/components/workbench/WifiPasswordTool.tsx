import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, LockKeyhole, RefreshCw, Wifi, WifiOff } from 'lucide-react'
import type { CurrentWifiInfo, WifiPage } from '@shared/workbenchTypes'
import { Button, StandalonePluginContext } from '../../ui'
import { wifiInstructions } from '../../utils/wifiViewer'
import { WorkbenchLayout, type WorkbenchToolProps } from './WorkbenchLayout'

export default function WifiPasswordTool(tool: WorkbenchToolProps) {
  const standalone = useContext(StandalonePluginContext)
  const visible = standalone?.visible ?? true
  const [info, setInfo] = useState<CurrentWifiInfo | null>(null)
  const [checking, setChecking] = useState(true)
  const [opening, setOpening] = useState<WifiPage | null>(null)
  const [failed, setFailed] = useState(false)
  const [revision, setRevision] = useState(0)
  const launching = useRef(false)
  const refresh = useCallback(() => setRevision((n) => n + 1), [])

  useEffect(() => {
    if (!visible) {
      setInfo(null)
      setChecking(true)
      setFailed(false)
      return
    }
    // A prewarmed or hidden window must never query the OS. Drop older replies
    // if the user switches Wi-Fi, changes tools, or reopens the window.
    let live = true
    setChecking(true)
    setFailed(false)
    void window.api.getCurrentWifi().then((result) => {
      if (live) setInfo(result)
    }).catch(() => {
      if (live) setInfo(null)
    }).finally(() => {
      if (live) setChecking(false)
    })
    return () => { live = false }
  }, [visible, revision])

  useEffect(() => {
    if (!visible) return
    // Refresh on return from System Settings, without polling in the background.
    const onBlur = () => window.addEventListener('focus', refresh, { once: true })
    window.addEventListener('blur', onBlur)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', refresh)
    return () => {
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', refresh)
    }
  }, [visible, refresh])

  const view = info && wifiInstructions(info)
  const open = async (page: WifiPage) => {
    if (!visible || launching.current || view?.supported === false) return
    launching.current = true
    setOpening(page)
    setFailed(false)
    try {
      const ok = await window.api.openWifiPage(page).catch(() => false)
      setFailed(!ok)
    } finally {
      setOpening(null)
      launching.current = false
    }
  }
  const primary = () => void open(view?.page ?? 'viewer')
  const NetworkIcon = view && !view.connected ? WifiOff : Wifi
  const viewerTag =
    info?.viewer === 'passwords'
      ? 'macOS「密码」'
      : info?.viewer === 'keychain'
        ? '钥匙串访问'
        : info?.viewer === 'windows-settings'
          ? 'Windows 设置'
          : info?.viewer === 'windows-control'
            ? '网络和共享中心'
            : null
  const ssidHiddenByOs = info?.connection.status === 'connected' && info.connection.ssid === null

  return (
    <WorkbenchLayout
      pluginId={tool.pluginId}
      title="Wi-Fi 密码"
      icon={<Wifi size={16} strokeWidth={1.75} />}
      plugins={tool.plugins}
      hideSwitcher={Boolean(standalone?.standalone)}
      onClose={tool.onClose}
      onSwitchPlugin={tool.onSwitchPlugin}
      onOpenPluginCenter={tool.onOpenPluginCenter}
      onPrimary={primary}
      statusBar={<>
        <LockKeyhole size={13} strokeWidth={1.75} className="shrink-0" />
        <span>密码仅在系统中显示。手动复制可能留下剪贴板历史。</span>
      </>}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3.5">
        <div
          data-guide-target="wifi-network"
          className="flex shrink-0 items-center gap-4 rounded-xl border border-separator bg-elevated px-5 py-4 shadow-xs"
        >
          <div
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${
              view && !view.connected ? 'bg-subtle text-tertiary' : 'bg-accent-soft text-accent'
            }`}
          >
            <NetworkIcon size={24} strokeWidth={1.75} />
          </div>
          <div className="min-w-0 flex-1" role="status" aria-busy={checking}>
            <div className="mb-0.5 flex items-center gap-1.5 text-caption text-secondary">
              {view?.connected && (
                <span aria-hidden className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
              )}
              <span>{view?.label ?? '当前网络'}</span>
            </div>
            <h4 className="text-headline font-semibold text-primary">
              <bdi className="select-text whitespace-pre-wrap break-all">
                {view?.name ?? (checking ? '正在识别 Wi-Fi…' : '无法确认当前网络')}
              </bdi>
            </h4>
            {ssidHiddenByOs && (
              <p className="mt-1 text-caption text-tertiary">
                系统隐私策略未提供网络名称，可在系统「密码」或 Wi-Fi 设置中确认当前连接。
              </p>
            )}
          </div>
          <Button
            variant="secondary"
            size="sm"
            loading={checking}
            onClick={refresh}
            icon={<RefreshCw size={13} strokeWidth={1.75} />}
          >
            刷新
          </Button>
        </div>

        <div
          data-guide-target="wifi-viewer"
          className="flex min-h-0 flex-1 flex-col justify-between gap-4 rounded-xl border border-separator bg-elevated p-5 shadow-xs"
        >
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center justify-between gap-2">
              <span className="text-footnote font-semibold text-primary">查看步骤</span>
              {viewerTag && (
                <span className="rounded-md bg-subtle px-2 py-0.5 text-caption text-secondary">
                  {viewerTag}
                </span>
              )}
            </div>
            <ol className="mt-3 flex flex-1 flex-col justify-center gap-2.5 text-body text-primary">
              {(view?.steps ?? ['请在系统中选择当前 Wi-Fi，按提示查看密码。']).map((step, index) => (
                <li
                  key={index}
                  className="flex items-center gap-3 rounded-md border border-separator/70 bg-subtle/50 px-4 py-3"
                >
                  <span
                    aria-hidden
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-separator bg-elevated text-caption font-semibold text-secondary tabular-nums"
                  >
                    {index + 1}
                  </span>
                  <span className="leading-relaxed text-secondary">{step}</span>
                </li>
              ))}
            </ol>
            {failed && (
              <p role="alert" className="mt-3 text-footnote text-danger">
                未能打开系统界面，请按上方步骤手动查看。
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-separator pt-4 sm:justify-between">
            <span className="hidden text-caption text-tertiary sm:inline">切换网络后返回此窗口会自动刷新</span>
            <div className="flex flex-wrap items-center gap-2">
              {view?.showSettings && (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={opening === 'settings'}
                  disabled={!!opening}
                  onClick={() => void open('settings')}
                >
                  Wi-Fi 设置
                </Button>
              )}
              <Button
                data-initial-focus
                size="sm"
                variant="primary"
                icon={<ArrowUpRight size={14} strokeWidth={1.75} />}
                loading={opening === (view?.page ?? 'viewer')}
                disabled={!!opening || view?.supported === false}
                onClick={primary}
              >
                {view?.button ?? '在系统中查看'}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </WorkbenchLayout>
  )
}

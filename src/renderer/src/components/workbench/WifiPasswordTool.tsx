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

  return (
    <WorkbenchLayout
      pluginId={tool.pluginId}
      title="Wi-Fi 密码"
      icon={<Wifi size={16} />}
      plugins={tool.plugins}
      onClose={tool.onClose}
      onSwitchPlugin={tool.onSwitchPlugin}
      onOpenPluginCenter={tool.onOpenPluginCenter}
      onPrimary={primary}
      statusBar={<>
        <LockKeyhole size={13} className="shrink-0" />
        <span>密码仅在系统中显示。手动复制可能留下剪贴板历史。</span>
      </>}
    >
      <div className="m-auto w-full max-w-[540px] shrink-0 rounded-xl border border-separator bg-elevated shadow-xs">
        <div data-guide-target="wifi-network" className="flex items-center gap-3.5 p-5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <NetworkIcon size={24} strokeWidth={1.75} />
          </div>
          <div className="min-w-0 flex-1" role="status" aria-busy={checking}>
            <div className="mb-0.5 text-caption text-secondary">{view?.label ?? '当前网络'}</div>
            <h4 className="text-headline text-primary">
              <bdi className="select-text whitespace-pre-wrap break-all">
                {view?.name ?? (checking ? '正在识别 Wi-Fi…' : '无法确认当前网络')}
              </bdi>
            </h4>
          </div>
          <Button variant="plain" loading={checking} onClick={refresh} icon={<RefreshCw size={14} />}>
            刷新
          </Button>
        </div>
        <div data-guide-target="wifi-viewer" className="mx-5 border-t border-separator py-5">
          <ol className="flex min-h-[52px] flex-col justify-center gap-3 text-body text-secondary">
            {(view?.steps ?? ['请在系统中选择当前 Wi-Fi，按提示查看密码。']).map((step, index) => (
              <li key={index} className="flex items-start gap-2.5">
                <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-subtle text-caption font-semibold tabular-nums">{index + 1}</span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
          {failed && <p role="alert" className="mt-3 text-footnote text-danger">未能打开系统界面，请按上方步骤手动查看。</p>}
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            {view?.showSettings && (
              <Button size="md" variant="plain" loading={opening === 'settings'} disabled={!!opening} onClick={() => void open('settings')}>
                Wi-Fi 设置
              </Button>
            )}
            <Button data-initial-focus size="md" variant="primary" icon={<ArrowUpRight size={16} />}
              loading={opening === (view?.page ?? 'viewer')} disabled={!!opening || view?.supported === false} onClick={primary}>
              {view?.button ?? '在系统中查看'}
            </Button>
          </div>
        </div>
      </div>
    </WorkbenchLayout>
  )
}

import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  LockKeyhole,
  RefreshCw,
  Wifi,
  WifiOff
} from 'lucide-react'
import type { CurrentWifiInfo, WifiPage, WifiPasswordResult } from '@shared/workbenchTypes'
import { Button, IconButton, StandalonePluginContext, useDelayedLoading } from '../../ui'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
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
  const [passwordState, setPasswordState] = useState<WifiPasswordResult | null>(null)
  const [loadingPassword, setLoadingPassword] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [copied, setCopied] = useState(false)
  const [profiles, setProfiles] = useState<string[]>([])
  const [profileQuery, setProfileQuery] = useState('')
  const [selectedProfile, setSelectedProfile] = useState<string | null>(null)
  const [selectedPw, setSelectedPw] = useState<WifiPasswordResult | null>(null)
  const [loadingSelectedPw, setLoadingSelectedPw] = useState(false)
  const [showSelectedPw, setShowSelectedPw] = useState(false)
  const [copiedSelected, setCopiedSelected] = useState(false)
  const showChecking = useDelayedLoading(visible && checking)
  const showLoadingPw = useDelayedLoading(visible && loadingPassword)
  const showLoadingSelectedPw = useDelayedLoading(visible && loadingSelectedPw)
  const launching = useRef(false)
  const profileReqSeqRef = useRef(0)
  const copiedTimer = useRef<number | null>(null)
  const selectedCopiedTimer = useRef<number | null>(null)
  const refresh = useCallback(() => setRevision((n) => n + 1), [])

  useEffect(() => {
    return () => {
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current)
      if (selectedCopiedTimer.current !== null) window.clearTimeout(selectedCopiedTimer.current)
    }
  }, [])

  useEffect(() => {
    if (!visible) {
      profileReqSeqRef.current += 1
      setInfo(null)
      setPasswordState(null)
      setLoadingPassword(false)
      setShowPassword(false)
      setCopied(false)
      setProfiles([])
      setProfileQuery('')
      setSelectedProfile(null)
      setSelectedPw(null)
      setLoadingSelectedPw(false)
      setShowSelectedPw(false)
      setCopiedSelected(false)
      setChecking(true)
      setFailed(false)
      return
    }
    let live = true
    setChecking(true)
    setLoadingPassword(false)
    setFailed(false)
    setPasswordState(null)
    setShowPassword(false)
    setCopied(false)
    void window.api
      .getCurrentWifi()
      .then((result) => {
        if (!live) return
        setInfo(result)
        const isWindows = result.viewer === 'windows-settings' || result.viewer === 'windows-control'
        if (isWindows) {
          void window.api
            .listWifiProfiles?.()
            .then((list) => {
              if (live && Array.isArray(list)) setProfiles(list)
            })
            .catch(() => undefined)
        }
        const conn = result.connection
        if (
          isWindows &&
          conn.status === 'connected' &&
          (conn.ssid || conn.profileName) &&
          conn.security !== 'open' &&
          conn.security !== 'enterprise'
        ) {
          setLoadingPassword(true)
          void window.api
            .getWifiPassword(conn.ssid ?? conn.profileName ?? '', conn.profileName ?? undefined)
            .then((pw) => {
              if (live) setPasswordState(pw)
            })
            .catch(() => {
              if (live) setPasswordState({ status: 'error' })
            })
            .finally(() => {
              if (live) setLoadingPassword(false)
            })
        } else {
          setLoadingPassword(false)
        }
      })
      .catch(() => {
        if (live) {
          setInfo(null)
          setLoadingPassword(false)
        }
      })
      .finally(() => {
        if (live) setChecking(false)
      })
    return () => {
      live = false
    }
  }, [visible, revision])

  useEffect(() => {
    if (!visible) return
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
  const isWindows = info?.viewer === 'windows-settings' || info?.viewer === 'windows-control'
  const canTryDirectPassword =
    isWindows &&
    info?.connection.status === 'connected' &&
    Boolean(info.connection.ssid || info.connection.profileName) &&
    info.connection.security !== 'open' &&
    info.connection.security !== 'enterprise'

  const filteredProfiles = profiles.filter(
    (name) => !profileQuery.trim() || name.toLowerCase().includes(profileQuery.trim().toLowerCase())
  )

  const handleSelectProfile = async (name: string) => {
    const seq = ++profileReqSeqRef.current
    setSelectedProfile(name)
    setSelectedPw(null)
    setShowSelectedPw(false)
    setCopiedSelected(false)
    setLoadingSelectedPw(true)
    try {
      const res = await window.api.getWifiPassword(name, name)
      if (profileReqSeqRef.current !== seq) return
      setSelectedPw(res)
    } catch {
      if (profileReqSeqRef.current !== seq) return
      setSelectedPw({ status: 'error' })
    } finally {
      if (profileReqSeqRef.current === seq) setLoadingSelectedPw(false)
    }
  }

  const handleCopySelectedPassword = async () => {
    if (selectedPw?.status !== 'found') return
    const ok = await copyTextToClipboard(selectedPw.password)
    if (!ok) {
      tool.onToast('复制 Wi-Fi 密码失败，请重试', 'error')
      return
    }
    setCopiedSelected(true)
    if (selectedCopiedTimer.current !== null) window.clearTimeout(selectedCopiedTimer.current)
    selectedCopiedTimer.current = window.setTimeout(() => setCopiedSelected(false), 1800)
  }

  const describeMissingReason = (res: WifiPasswordResult | null) => {
    if (!res || res.status === 'found') return ''
    if (res.reason === 'permission-denied') return '当前权限不足或系统策略限制了读取，可点击下方按钮在系统设置中查看（或以管理员身份运行）。'
    if (res.reason === 'service-stopped') return 'Windows 无线自动配置服务 (WLAN AutoConfig) 未运行，请启动后刷新重试。'
    if (res.reason === 'open-or-enterprise') return '此网络为免密开放网络或企业/校园 802.1X 认证网络，没有通用预共享密码。'
    if (res.reason === 'not-found') return '未在系统中找到对应的配置文件，可尝试从下方「已保存的 Wi-Fi」列表手动选择。'
    return '可能是企业/学校账号认证网络，或当前系统策略限制了读取。可点击下方按钮前往系统设置查看。'
  }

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

  const handleCopyPassword = async () => {
    if (passwordState?.status !== 'found') return
    const ok = await copyTextToClipboard(passwordState.password)
    if (!ok) {
      tool.onToast('复制 Wi-Fi 密码失败，请重试', 'error')
      return
    }
    setCopied(true)
    if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1800)
  }

  const primary = () => {
    if (canTryDirectPassword && passwordState?.status === 'found') {
      void handleCopyPassword()
      return
    }
    void open(view?.page ?? 'viewer')
  }

  const NetworkIcon = view && !view.connected ? WifiOff : Wifi
  const viewerTag =
    info?.viewer === 'passwords'
      ? 'macOS「密码」'
      : info?.viewer === 'keychain'
        ? '钥匙串访问'
        : info?.viewer === 'windows-settings'
          ? 'Windows 直读'
          : info?.viewer === 'windows-control'
            ? 'Windows 直读'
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
      statusBar={
        <>
          <LockKeyhole size={13} strokeWidth={1.75} className="shrink-0" />
          <span>
            {canTryDirectPassword
              ? '密码仅在内存中临时读取，不保存、不写入日志。手动复制可能留在剪贴板历史。'
              : 'macOS 受系统钥匙串保护，需在「密码」中验证身份查看。'}
          </span>
        </>
      }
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
                {view?.name ?? (checking ? (showChecking ? '正在识别 Wi-Fi…' : '\u00A0') : '无法确认当前网络')}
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
            disabled={checking || loadingPassword}
            loading={showChecking || showLoadingPw}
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
          {canTryDirectPassword ? (
            <div className="flex min-h-0 flex-1 flex-col justify-center gap-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-footnote font-semibold text-primary">当前 Wi-Fi 密码</span>
                <span className="rounded-md bg-success-soft px-2 py-0.5 text-caption text-success">
                  本机直接读取
                </span>
              </div>

              {loadingPassword ? (
                showLoadingPw ? (
                  <div className="rounded-xl border border-separator bg-subtle/50 px-4 py-5 text-center text-body text-secondary">
                    正在读取本机保存的 Wi-Fi 密码…
                  </div>
                ) : (
                  <div className="rounded-xl border border-transparent px-4 py-5 text-center text-body" aria-hidden="true">
                    &nbsp;
                  </div>
                )
              ) : passwordState?.status === 'found' ? (
                <div className="flex items-center gap-2 rounded-xl border border-separator-strong/90 bg-subtle/60 px-4 py-3.5">
                  <div className="min-w-0 flex-1 font-mono text-title font-semibold text-primary select-text break-all">
                    {showPassword
                      ? passwordState.password
                      : '•'.repeat(Math.min(18, Math.max(8, passwordState.password.length)))}
                  </div>
                  <IconButton
                    size="sm"
                    label={showPassword ? '隐藏密码' : '显示密码'}
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? (
                      <EyeOff size={15} strokeWidth={1.75} />
                    ) : (
                      <Eye size={15} strokeWidth={1.75} />
                    )}
                  </IconButton>
                  <Button
                    data-initial-focus
                    size="sm"
                    variant="primary"
                    icon={
                      copied ? (
                        <Check size={14} strokeWidth={1.75} />
                      ) : (
                        <Copy size={14} strokeWidth={1.75} />
                      )
                    }
                    onClick={() => void handleCopyPassword()}
                  >
                    {copied ? '已复制' : '复制密码'}
                  </Button>
                </div>
              ) : (
                <div className="rounded-xl border border-separator bg-subtle/50 px-4 py-4 space-y-1.5">
                  <p className="text-body text-primary font-medium">
                    {passwordState?.status === 'missing'
                      ? '未能读取到明文密码'
                      : '读取本机 Wi-Fi 密码失败'}
                  </p>
                  <p className="text-caption text-secondary">
                    {describeMissingReason(passwordState)}
                  </p>
                </div>
              )}

              {failed && (
                <p role="alert" className="text-footnote text-danger">
                  未能打开系统界面，请手动打开系统 Wi-Fi 设置查看。
                </p>
              )}
            </div>
          ) : (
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
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-separator pt-4 sm:justify-between">
            <span className="hidden text-caption text-tertiary sm:inline">
              切换网络后返回此窗口会自动刷新
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {canTryDirectPassword ? (
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<ArrowUpRight size={14} strokeWidth={1.75} />}
                  loading={opening === (view?.page ?? 'viewer')}
                  disabled={!!opening}
                  onClick={() => void open(view?.page ?? 'viewer')}
                >
                  打开系统网络设置
                </Button>
              ) : (
                <>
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
                    onClick={() => void open(view?.page ?? 'viewer')}
                  >
                    {view?.button ?? '在系统中查看'}
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>

        {isWindows && profiles.length > 0 && (
          <div className="flex shrink-0 flex-col gap-2.5 rounded-xl border border-separator bg-elevated p-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-footnote font-semibold text-primary">
                已保存的 Wi-Fi（{profiles.length}）
              </span>
              <input
                type="text"
                value={profileQuery}
                onChange={(e) => setProfileQuery(e.target.value)}
                placeholder="筛选网络名称…"
                className="h-7 w-44 rounded-md border border-separator bg-window px-2 text-caption text-primary focus:border-accent focus:outline-none select-text"
              />
            </div>
            <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto mv-thin-scroll">
              {filteredProfiles.map((name) => (
                <Button
                  key={name}
                  size="xs"
                  variant={selectedProfile === name ? 'secondary' : 'plain'}
                  pressed={selectedProfile === name}
                  onClick={() => void handleSelectProfile(name)}
                  className={
                    selectedProfile === name
                      ? 'border-accent bg-accent-soft text-accent font-medium'
                      : 'border border-separator bg-subtle/60 text-secondary hover:text-primary hover:bg-subtle'
                  }
                >
                  {name}
                </Button>
              ))}
              {filteredProfiles.length === 0 && (
                <span className="text-caption text-tertiary">无匹配网络</span>
              )}
            </div>
            {selectedProfile && (
              <div
                key={selectedProfile}
                className="mv-fade-in flex flex-wrap items-center gap-2 rounded-lg border border-separator bg-subtle/50 px-3 py-2"
              >
                <span className="text-caption font-medium text-primary truncate max-w-[160px]">
                  {selectedProfile}
                </span>
                {loadingSelectedPw ? (
                  showLoadingSelectedPw ? (
                    <span className="text-caption text-secondary">读取中…</span>
                  ) : null
                ) : selectedPw?.status === 'found' ? (
                  <>
                    <span className="min-w-0 flex-1 font-mono text-body font-semibold text-primary select-text break-all">
                      {showSelectedPw
                        ? selectedPw.password
                        : '•'.repeat(Math.min(18, Math.max(8, selectedPw.password.length)))}
                    </span>
                    <IconButton
                      size="xs"
                      label={showSelectedPw ? '隐藏密码' : '显示密码'}
                      onClick={() => setShowSelectedPw((v) => !v)}
                    >
                      {showSelectedPw ? <EyeOff size={14} strokeWidth={1.75} /> : <Eye size={14} strokeWidth={1.75} />}
                    </IconButton>
                    <Button
                      size="xs"
                      variant="primary"
                      icon={copiedSelected ? <Check size={13} strokeWidth={1.75} /> : <Copy size={13} strokeWidth={1.75} />}
                      onClick={() => void handleCopySelectedPassword()}
                    >
                      {copiedSelected ? '已复制' : '复制'}
                    </Button>
                  </>
                ) : (
                  <span className="text-caption text-secondary">
                    {describeMissingReason(selectedPw)}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </WorkbenchLayout>
  )
}

import { execFile } from 'node:child_process'
import { release } from 'node:os'
import { win32 } from 'node:path'
import { promisify } from 'node:util'
import type {
  CurrentWifiInfo,
  WifiConnection,
  WifiPage,
  WifiPasswordResult,
  WifiViewer
} from '../../shared/workbenchTypes'

const run = promisify(execFile)
const system32 = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32')

// Fixed, read-only queries. Never pass the network name to a command or URL.
// CoreWLAN may withhold the SSID while still reporting an active radio link.
const macQuery = `
ObjC.import('CoreWLAN')
function run() {
  const wifi = $.CWWiFiClient.sharedWiFiClient.interface
  if (!wifi || wifi.isNil()) return JSON.stringify({ status: 'unavailable' })
  if (!wifi.powerOn) return JSON.stringify({ status: 'off' })
  const ssid = ObjC.unwrap(wifi.ssid)
  const type = Number(wifi.security)
  if (!ssid && !wifi.rssiValue && type > 15) return JSON.stringify({ status: 'disconnected' })
  const security = [0, 14, 15].includes(type) ? 'open'
    : [6, 7, 8, 9, 10, 12].includes(type) ? 'enterprise'
    : [1, 2, 3, 4, 5, 11, 13].includes(type) ? 'personal' : 'unknown'
  return JSON.stringify({ status: 'connected', ssid, security })
}`

// WinRT exposes the current WLAN independently of the UI language and console code page.
const windowsQuery = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$network = [Windows.Networking.Connectivity.NetworkInformation,Windows.Networking.Connectivity,ContentType=WindowsRuntime]
$wifi = $network::GetConnectionProfiles() |
  Where-Object { $_.IsWlanConnectionProfile -and $_.GetNetworkConnectivityLevel() -ne 'None' } |
  Select-Object -First 1
if (!$wifi) { '{"status":"disconnected"}'; return }
$auth = $wifi.NetworkSecuritySettings.NetworkAuthenticationType.ToString()
$security = switch ($auth) {
  'Open80211' {
    if ($wifi.NetworkSecuritySettings.NetworkEncryptionType.ToString() -eq 'None') { 'open' }
    else { 'unknown' }
  }
  'Wpa' { 'enterprise' }
  'Rsna' { 'enterprise' }
  'Wpa3Enterprise192Bits' { 'enterprise' }
  'Wpa3Enterprise' { 'enterprise' }
  'WpaPsk' { 'personal' }
  'RsnaPsk' { 'personal' }
  'Wpa3Sae' { 'personal' }
  'Wpa3' { 'personal' }
  default { 'unknown' }
}
$ssid = $null
try { $ssid = $wifi.WlanConnectionProfileDetails.GetConnectedSsid() } catch {}
@{ status = 'connected'; ssid = $ssid; security = $security; profileName = $wifi.ProfileName } | ConvertTo-Json -Compress
`

export function wifiViewer(platform: NodeJS.Platform, version: string): WifiViewer {
  const parts = version.split('.').map(Number)
  if (platform === 'darwin') return parts[0] >= 24 ? 'passwords' : 'keychain'
  if (platform === 'win32') return parts[2] >= 26100 ? 'windows-settings' : 'windows-control'
  return 'unsupported'
}

export function isValidWifiSsid(ssid: unknown): ssid is string {
  return (
    typeof ssid === 'string' &&
    ssid.trim().length > 0 &&
    ssid.length <= 32 &&
    !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(ssid) &&
    !/^<redacted>$/i.test(ssid)
  )
}

export function parseWifiConnection(output: string): WifiConnection {
  try {
    const data = JSON.parse(output.replace(/^\uFEFF/, ''))
    if (data?.status === 'off' || data?.status === 'disconnected') return { status: data.status }
    if (data?.status === 'connected') {
      const { ssid, security, profileName, signal } = data
      const cleanProfile =
        typeof profileName === 'string' && profileName.trim() && profileName.length <= 64 &&
        !/[\u0000-\u001f\u007f]/.test(profileName)
          ? profileName.trim()
          : null
      const cleanSignal =
        typeof signal === 'number' && Number.isFinite(signal)
          ? Math.max(0, Math.min(100, Math.round(signal)))
          : null
      return {
        status: 'connected',
        ssid: isValidWifiSsid(ssid) ? ssid : null,
        security: ['personal', 'enterprise', 'open'].includes(security) ? security : 'unknown',
        ...(cleanProfile ? { profileName: cleanProfile } : {}),
        ...(cleanSignal !== null ? { signal: cleanSignal } : {})
      }
    }
  } catch {
    // Do not propagate raw command output or network names to logs.
  }
  return { status: 'unavailable' }
}

const NETSH_STATE_RE =
  /^\s*(?:State|状态|狀態|状態|État|Status|Estado)\s*[:：]\s*(.+?)\s*$/im
const NETSH_SSID_RE =
  /^\s*SSID\s*[:：]\s*(.+?)\s*$/im
const NETSH_PROFILE_RE =
  /^\s*(?:Profile|配置文件|設定檔|プロファイル|Profil|Perfil)\s*[:：]\s*(.+?)\s*$/im
const NETSH_AUTH_RE =
  /^\s*(?:Authentication|身份验证|驗證|認証|Authentification|Authentifizierung|Autenticación)\s*[:：]\s*(.+?)\s*$/im
const NETSH_SIGNAL_RE =
  /^\s*(?:Signal|信号|訊號|シグナル|Signal|Signalstärke|Señal)\s*[:：]\s*(\d+)\s*%/im
const NETSH_USER_PROFILE_RE =
  /^\s*(?:All User Profile|所有用户配置文件|所有使用者設定檔|すべてのユーザー\s*プロファイル|Profil Tous les utilisateurs|Profil für alle Benutzer|Perfil de todos los usuarios)\s*[:：]\s*(.+?)\s*$/gim

export function decodeNetshOutput(buf: Buffer): string[] {
  const candidates: string[] = []
  const encodings = [
    { label: 'utf-8', fatal: true },
    { label: 'gb18030', fatal: false },
    { label: 'big5', fatal: false },
    { label: 'shift_jis', fatal: false },
    { label: 'euc-kr', fatal: false },
    { label: 'windows-1252', fatal: false },
    { label: 'utf-8', fatal: false }
  ]
  const seen = new Set<string>()
  for (const enc of encodings) {
    try {
      const text = new TextDecoder(enc.label, { fatal: enc.fatal }).decode(buf)
      if (!seen.has(text)) {
        seen.add(text)
        candidates.push(text)
      }
    } catch {
      // Encoding unsupported or invalid byte sequence under fatal UTF-8
    }
  }
  return candidates
}

function parseNetshInterfaceBlock(block: string): WifiConnection {
  const stateMatch = NETSH_STATE_RE.exec(block)
  if (!stateMatch) return { status: 'unavailable' }
  const rawState = stateMatch[1].trim().toLowerCase()
  if (/^(?:disconnected|已断开(?:连接)?|未连接|已中斷(?:連線)?|切断|déconnecté|getrennt|desconectado)$/.test(rawState)) {
    return { status: 'disconnected' }
  }
  if (!/(?:connected|已连接|已連線|接続|connecté|verbunden|conectado)/i.test(rawState)) {
    return { status: 'unavailable' }
  }
  const ssidMatch = NETSH_SSID_RE.exec(block)
  const rawSsid = ssidMatch ? ssidMatch[1].trimEnd() : null
  const profileMatch = NETSH_PROFILE_RE.exec(block)
  const rawProfile = profileMatch ? profileMatch[1].trim() : null
  const authMatch = NETSH_AUTH_RE.exec(block)
  const rawAuth = (authMatch?.[1] ?? '').trim().toLowerCase()
  let security: 'open' | 'personal' | 'enterprise' | 'unknown' = 'unknown'
  if (/^(?:open|开放(?:式)?|開放(?:式)?|オープン|ouvert|offen|abierta)$/.test(rawAuth)) {
    security = 'open'
  } else if (/(?:enterprise|802\.1x|企业|企業|エンタープライズ)/i.test(rawAuth)) {
    security = 'enterprise'
  } else if (/(?:wpa|personal|sae|psk|个人|個人|パーソナル)/i.test(rawAuth)) {
    security = 'personal'
  }
  const signalMatch = NETSH_SIGNAL_RE.exec(block)
  const signal = signalMatch ? Math.max(0, Math.min(100, Number(signalMatch[1]))) : null
  const cleanProfile =
    rawProfile && rawProfile.length <= 64 && !/[\u0000-\u001f\u007f]/.test(rawProfile)
      ? rawProfile
      : null
  return {
    status: 'connected',
    ssid: isValidWifiSsid(rawSsid) ? rawSsid : null,
    security,
    ...(cleanProfile ? { profileName: cleanProfile } : {}),
    ...(signal !== null ? { signal } : {})
  }
}

export function parseNetshInterfaces(output: string): WifiConnection {
  const normalized = output.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const parts = normalized.split(/^(?=\s*(?:Name|名称|名稱|名前|Nom|Nombre)\s*[:：])/im)
  const blocks = parts.length > 1 ? parts.filter((part) => part.trim().length > 0) : [normalized]
  let sawDisconnected = false
  for (const block of blocks) {
    const parsed = parseNetshInterfaceBlock(block)
    if (parsed.status === 'connected') return parsed
    if (parsed.status === 'disconnected') sawDisconnected = true
  }
  return sawDisconnected ? { status: 'disconnected' } : { status: 'unavailable' }
}

export function parseNetshProfiles(output: string): string[] {
  const normalized = output.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const seen = new Set<string>()
  const profiles: string[] = []
  NETSH_USER_PROFILE_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = NETSH_USER_PROFILE_RE.exec(normalized)) !== null) {
    const name = match[1].trim()
    if (!name || name.length > 64 || /[\u0000-\u001f\u007f]/.test(name)) continue
    const key = name.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      profiles.push(name)
    }
  }
  return profiles
}

export async function getCurrentWifi(signal: AbortSignal): Promise<CurrentWifiInfo> {
  const viewer = wifiViewer(process.platform, release())
  const unavailable = { viewer, connection: { status: 'unavailable' } } as const
  if (viewer === 'unsupported' || signal.aborted) return unavailable
  if (process.platform === 'win32') {
    const netsh = win32.join(system32, 'netsh.exe')
    // Fast path (~30ms): netsh avoids PowerShell / WinRT cold-start overhead on Windows.
    try {
      const { stdout } = await run(
        netsh,
        ['wlan', 'show', 'interfaces'],
        { signal, windowsHide: true, maxBuffer: 65536, encoding: 'buffer' as const }
      )
      const buf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout)
      for (const text of decodeNetshOutput(buf)) {
        const parsed = parseNetshInterfaces(text)
        if (parsed.status !== 'unavailable') {
          return { viewer, connection: parsed }
        }
      }
    } catch {
      // Fall back to WinRT PowerShell query
    }
    try {
      const { stdout } = await run(
        win32.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-Command', windowsQuery],
        { signal, windowsHide: true, maxBuffer: 8192, encoding: 'utf8' as const }
      )
      return { viewer, connection: parseWifiConnection(stdout) }
    } catch {
      return unavailable
    }
  }
  const options = { signal, windowsHide: true, maxBuffer: 8192, encoding: 'utf8' as const }
  try {
    const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', macQuery], options)
    return { viewer, connection: parseWifiConnection(stdout) }
  } catch {
    // A privacy restriction or timeout must not block access to the system viewer.
    return unavailable
  }
}

const WIFI_KEY_CONTENT_RE =
  /^\s*(?:Key Content|关键内容|關鍵內容|キー\s*コンテンツ|Contenu de la clé|Schlüsselinhalt|Contenido de la clave)\s*[:：]\s*(.+?)\s*$/im

export function parseNetshWifiPassword(output: string): string | null {
  const normalized = output.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const match = WIFI_KEY_CONTENT_RE.exec(normalized)
  if (!match) return null
  const value = match[1].trimEnd()
  if (!value || value.length > 128 || /[\u0000-\u001f\u007f]/.test(value)) return null
  return value
}

function classifyNetshMissingReason(
  output: string
): 'not-found' | 'open-or-enterprise' | 'permission-denied' | 'service-stopped' | undefined {
  const lower = output.toLowerCase()
  if (/access is denied|拒绝访问|存取被拒|アクセスが拒否|requires elevation|管理员权限/i.test(lower)) {
    return 'permission-denied'
  }
  if (/wlansvc|not running|未运行|未啟動|停止しています/i.test(lower)) {
    return 'service-stopped'
  }
  if (/is not found on the system|在系统上找不到|在系統上找不到|見つかりません|introuvable|nicht gefunden/i.test(lower)) {
    return 'not-found'
  }
  if (/(?:security key|安全密钥|安全性金鑰|セキュリティ\s*キー)\s*[:：]\s*(?:absent|不存在|なし|absent)/i.test(lower)) {
    return 'open-or-enterprise'
  }
  if (/(?:enterprise|802\.1x|企业|企業)/i.test(lower)) {
    return 'open-or-enterprise'
  }
  return undefined
}

export async function listWindowsWifiProfiles(signal: AbortSignal): Promise<string[]> {
  if (process.platform !== 'win32' || signal.aborted) return []
  try {
    const netsh = win32.join(system32, 'netsh.exe')
    const { stdout } = await run(
      netsh,
      ['wlan', 'show', 'profiles'],
      { signal, windowsHide: true, maxBuffer: 65536, encoding: 'buffer' as const }
    )
    const buf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout)
    const collected = new Set<string>()
    const result: string[] = []
    for (const text of decodeNetshOutput(buf)) {
      const names = parseNetshProfiles(text)
      if (names.length > 0) {
        for (const n of names) {
          const k = n.toLowerCase()
          if (!collected.has(k)) {
            collected.add(k)
            result.push(n)
          }
        }
        break
      }
    }
    return result
  } catch {
    return []
  }
}

async function querySingleNetshProfile(
  netsh: string,
  profileName: string,
  signal: AbortSignal
): Promise<WifiPasswordResult> {
  try {
    const { stdout } = await run(
      netsh,
      ['wlan', 'show', 'profile', `name=${profileName}`, 'key=clear'],
      { signal, windowsHide: true, maxBuffer: 65536, encoding: 'buffer' as const }
    )
    const buf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout)
    const decoded = decodeNetshOutput(buf)
    for (const text of decoded) {
      const pw = parseNetshWifiPassword(text)
      if (pw) return { status: 'found', password: pw }
    }
    for (const text of decoded) {
      const reason = classifyNetshMissingReason(text)
      if (reason) return { status: 'missing', reason }
    }
    return { status: 'missing' }
  } catch (err) {
    const streams = err && typeof err === 'object' ? (err as { stdout?: unknown; stderr?: unknown }) : {}
    for (const raw of [streams.stdout, streams.stderr]) {
      const buf = Buffer.isBuffer(raw) ? raw : typeof raw === 'string' && raw.length > 0 ? Buffer.from(raw, 'utf8') : null
      if (!buf) continue
      for (const text of decodeNetshOutput(buf)) {
        const reason = classifyNetshMissingReason(text)
        if (reason) return { status: 'missing', reason }
      }
    }
    return { status: 'error' }
  }
}

/**
 * Reads the stored plaintext Wi-Fi password for the specified SSID/profile on Windows via
 * `netsh wlan show profile name=<profile> key=clear` using execFile (no shell interpolation,
 * no admin prompt required for standard user profiles). Never logs or persists the password.
 */
export async function getWindowsWifiPassword(
  ssid: string,
  signal: AbortSignal,
  profileName?: string
): Promise<WifiPasswordResult> {
  if (process.platform !== 'win32') return { status: 'unsupported' }
  if (signal.aborted) return { status: 'error' }
  const cleanCandidate = (val?: string) =>
    typeof val === 'string' && val.trim().length > 0 && val.length <= 64 && !/[\u0000-\u001f\u007f]/.test(val)
      ? val
      : null
  const primary = cleanCandidate(profileName)
  const fallback = cleanCandidate(ssid)
  const initialCandidates = [...new Set([primary, fallback].filter((v): v is string => Boolean(v)))]
  if (initialCandidates.length === 0) return { status: 'error' }

  const netsh = win32.join(system32, 'netsh.exe')
  let lastResult: WifiPasswordResult = { status: 'missing' }

  for (const name of initialCandidates) {
    const res = await querySingleNetshProfile(netsh, name, signal)
    if (res.status === 'found' || (res.status === 'missing' && res.reason === 'permission-denied')) {
      return res
    }
    lastResult = res
  }

  // Fallback: Windows profile name can differ slightly from SSID (e.g. "Office 2")
  const profiles = await listWindowsWifiProfiles(signal)
  const wantedLower = initialCandidates.map((c) => c.trim().toLowerCase())
  const matchedProfile = profiles.find((p) => {
    const pl = p.trim().toLowerCase()
    return !initialCandidates.includes(p) && wantedLower.some((w) => pl === w || pl.startsWith(`${w} `) || pl.startsWith(`${w}-`))
  })
  if (matchedProfile) {
    return querySingleNetshProfile(netsh, matchedProfile, signal)
  }

  return lastResult
}

export async function openWifiPage(page: WifiPage, shell: Pick<Electron.Shell, 'openExternal' | 'openPath'>): Promise<boolean> {
  const version = release()
  const viewer = wifiViewer(process.platform, version)
  if (viewer === 'unsupported' || (page !== 'viewer' && page !== 'settings')) return false
  try {
    if (page === 'settings' || viewer === 'windows-settings') {
      const url = process.platform === 'win32' ? 'ms-settings:network-wifi'
        : Number.parseInt(version, 10) >= 22 ? 'x-apple.systempreferences:com.apple.wifi-settings-extension'
        : 'x-apple.systempreferences:com.apple.preference.network'
      await shell.openExternal(url)
      return true
    }
    if (viewer === 'windows-control') {
      await run(win32.join(system32, 'control.exe'), ['/name', 'Microsoft.NetworkAndSharingCenter'],
        { windowsHide: true, timeout: 5000 })
      return true
    }
    const app = viewer === 'passwords' ? '/System/Applications/Passwords.app'
      : '/System/Applications/Utilities/Keychain Access.app'
    return (await shell.openPath(app)) === ''
  } catch {
    return false
  }
}

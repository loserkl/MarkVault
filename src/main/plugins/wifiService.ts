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
  'WpaPsk' { 'personal' }
  'RsnaPsk' { 'personal' }
  default { 'unknown' }
}
$ssid = $null
try { $ssid = $wifi.WlanConnectionProfileDetails.GetConnectedSsid() } catch {}
@{ status = 'connected'; ssid = $ssid; security = $security } | ConvertTo-Json -Compress
`

export function wifiViewer(platform: NodeJS.Platform, version: string): WifiViewer {
  const parts = version.split('.').map(Number)
  if (platform === 'darwin') return parts[0] >= 24 ? 'passwords' : 'keychain'
  if (platform === 'win32') return parts[2] >= 26100 ? 'windows-settings' : 'windows-control'
  return 'unsupported'
}

export function parseWifiConnection(output: string): WifiConnection {
  try {
    const data = JSON.parse(output.replace(/^\uFEFF/, ''))
    if (data?.status === 'off' || data?.status === 'disconnected') return { status: data.status }
    if (data?.status === 'connected') {
      const { ssid, security } = data
      const validName = typeof ssid === 'string' && ssid.trim() && ssid.length <= 32 &&
        !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(ssid) && !/^<redacted>$/i.test(ssid)
      return {
        status: 'connected',
        ssid: validName ? ssid : null,
        security: ['personal', 'enterprise', 'open'].includes(security) ? security : 'unknown'
      }
    }
  } catch {
    // Do not propagate raw command output or network names to logs.
  }
  return { status: 'unavailable' }
}

export async function getCurrentWifi(signal: AbortSignal): Promise<CurrentWifiInfo> {
  const viewer = wifiViewer(process.platform, release())
  const unavailable = { viewer, connection: { status: 'unavailable' } } as const
  if (viewer === 'unsupported' || signal.aborted) return unavailable
  const options = { signal, windowsHide: true, maxBuffer: 8192, encoding: 'utf8' as const }
  try {
    const { stdout } = process.platform === 'darwin'
      ? await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', macQuery], options)
      : await run(win32.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-Command', windowsQuery], options)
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

function decodeNetshOutput(buf: Buffer): string[] {
  const candidates: string[] = []
  try {
    candidates.push(new TextDecoder('utf-8').decode(buf))
  } catch {
    // ignore
  }
  try {
    candidates.push(new TextDecoder('gb18030').decode(buf))
  } catch {
    // ignore
  }
  return candidates
}

/**
 * Reads the stored plaintext Wi-Fi password for the specified SSID on Windows via
 * `netsh wlan show profile name=<ssid> key=clear` using execFile (no shell interpolation,
 * no admin prompt required for standard user profiles). Never logs or persists the password.
 */
export async function getWindowsWifiPassword(
  ssid: string,
  signal: AbortSignal
): Promise<WifiPasswordResult> {
  if (process.platform !== 'win32') return { status: 'unsupported' }
  if (
    signal.aborted ||
    typeof ssid !== 'string' ||
    !ssid.trim() ||
    ssid.length > 32 ||
    /[\u0000-\u001f\u007f]/.test(ssid)
  ) {
    return { status: 'error' }
  }
  try {
    const netsh = win32.join(system32, 'netsh.exe')
    const { stdout } = await run(
      netsh,
      ['wlan', 'show', 'profile', `name=${ssid}`, 'key=clear'],
      { signal, windowsHide: true, maxBuffer: 65536, encoding: 'buffer' as const }
    )
    const buf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout)
    for (const text of decodeNetshOutput(buf)) {
      const pw = parseNetshWifiPassword(text)
      if (pw) return { status: 'found', password: pw }
    }
    return { status: 'missing' }
  } catch {
    return { status: 'error' }
  }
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

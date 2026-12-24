import { describe, expect, it, vi } from 'vitest'
import {
  getCurrentWifi,
  getWindowsWifiPassword,
  openWifiPage,
  parseNetshWifiPassword,
  parseWifiConnection,
  wifiViewer
} from '../src/main/plugins/wifiService'
import { wifiInstructions } from '../src/renderer/src/utils/wifiViewer'
import type { WifiPage } from '../src/shared/workbenchTypes'

describe('Wi-Fi password viewer', () => {
  it('matches the native viewer to the operating system', () => {
    expect(wifiViewer('darwin', '23.6.0')).toBe('keychain')
    expect(wifiViewer('darwin', '24.0.0')).toBe('passwords')
    expect(wifiViewer('win32', '10.0.19045')).toBe('windows-control')
    expect(wifiViewer('win32', '10.0.26100')).toBe('windows-settings')
    expect(wifiViewer('linux', '6.1.0')).toBe('unsupported')
  })

  it('preserves a literal SSID but drops unrecognized fields before IPC', () => {
    const connection = { status: 'connected', ssid: ' 书房 5G & "IoT" ', security: 'personal' }
    const output = '\uFEFF' + JSON.stringify({ ...connection, extra: 'ignored' }) + '\r\n'
    expect(parseWifiConnection(output)).toEqual(connection)
    expect(parseWifiConnection('{"status":"off","ssid":"stale"}')).toEqual({ status: 'off' })
  })

  it.each([null, '', '<redacted>', 'A'.repeat(33), 'bad\nname', 'bad\u202Ename'])(
    'allows system viewing even when the name is withheld or unsafe (%s)', (ssid) => {
      const connection = parseWifiConnection(JSON.stringify({ status: 'connected', ssid, security: 'other' }))
      expect(connection).toEqual({ status: 'connected', ssid: null, security: 'unknown' })
      expect(wifiInstructions({ viewer: 'passwords', connection })).toMatchObject({
        page: 'viewer', name: '系统未提供网络名称', showSettings: true
      })
    }
  )

  it('keeps the native route available after a failed connection check', async () => {
    const connection = parseWifiConnection('Access denied')
    expect(connection).toEqual({ status: 'unavailable' })
    expect(wifiInstructions({ viewer: 'windows-settings', connection })).toMatchObject({
      page: 'viewer', button: '打开 Wi-Fi 设置', showSettings: false
    })
    expect(wifiInstructions({ viewer: 'unsupported', connection }).supported).toBe(false)
    expect((await getCurrentWifi(AbortSignal.abort())).connection).toEqual(connection)
  })

  it.each(['off', 'disconnected', 'enterprise', 'open'] as const)(
    'directs %s to connection settings without suggesting a shared password', (status) => {
      const connection = status === 'off' || status === 'disconnected'
        ? { status } as const
        : { status: 'connected', ssid: 'Guest', security: status } as const
      expect(wifiInstructions({ viewer: 'passwords', connection })).toMatchObject({
        page: 'settings', button: '打开 Wi-Fi 设置', showSettings: false
      })
    }
  )

  it('refuses renderer-supplied paths and URLs without invoking a system handler', async () => {
    const shell = { openPath: vi.fn(), openExternal: vi.fn() }
    for (const input of ['https://example.org', '/tmp/example', 'constructor', '']) {
      expect(await openWifiPage(input as WifiPage, shell)).toBe(false)
    }
    expect(shell.openPath).not.toHaveBeenCalled()
    expect(shell.openExternal).not.toHaveBeenCalled()
  })

  it('parses netsh wlan key=clear output across English, Chinese, and Japanese locales', async () => {
    expect(parseNetshWifiPassword('    Key Content            : MySecret:123 456\r\n')).toBe('MySecret:123 456')
    expect(parseNetshWifiPassword('    关键内容            : 密码@2026\n')).toBe('密码@2026')
    expect(parseNetshWifiPassword('    關鍵內容            ：Pass!word\n')).toBe('Pass!word')
    expect(parseNetshWifiPassword('    キー コンテンツ      : NihongoPass\n')).toBe('NihongoPass')
    expect(parseNetshWifiPassword('    Security key           : Absent\n')).toBeNull()
    expect(parseNetshWifiPassword('    Key Content            : bad\u0007pass\n')).toBeNull()
    if (process.platform !== 'win32') {
      expect(await getWindowsWifiPassword('Office', new AbortController().signal)).toEqual({
        status: 'unsupported'
      })
    }
  })
})

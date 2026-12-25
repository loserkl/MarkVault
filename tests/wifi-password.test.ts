import { describe, expect, it, vi } from 'vitest'
import {
  decodeNetshOutput,
  getCurrentWifi,
  getWindowsWifiPassword,
  openWifiPage,
  parseNetshInterfaces,
  parseNetshProfiles,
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

  it('parses netsh interfaces, profiles, and multi-codepage output accurately', () => {
    const ifaceEn = [
      'There is 1 interface on the system:',
      '    State                  : connected',
      '    SSID                   : Studio_5G',
      '    Profile                : Studio_5G 2',
      '    Authentication         : WPA3-Personal',
      '    Signal                 : 88%'
    ].join('\r\n')
    expect(parseNetshInterfaces(ifaceEn)).toEqual({
      status: 'connected',
      ssid: 'Studio_5G',
      security: 'personal',
      profileName: 'Studio_5G 2',
      signal: 88
    })

    const ifaceZh = [
      '    状态                   : 已连接',
      '    SSID                   : 公司网络',
      '    配置文件               : 公司网络',
      '    身份验证               : WPA2-企业',
      '    信号                   : 72%'
    ].join('\n')
    expect(parseNetshInterfaces(ifaceZh)).toEqual({
      status: 'connected',
      ssid: '公司网络',
      security: 'enterprise',
      profileName: '公司网络',
      signal: 72
    })

    const ifaceDisconnected = '    State                  : disconnected\r\n'
    expect(parseNetshInterfaces(ifaceDisconnected)).toEqual({ status: 'disconnected' })

    const ifaceMulti = [
      'There are 2 interfaces on the system:',
      '    Name                   : Wi-Fi',
      '    State                  : disconnected',
      '',
      '    Name                   : Wi-Fi 2',
      '    State                  : connected',
      '    SSID                   : Lab_6G',
      '    Profile                : Lab_6G-Win',
      '    Authentication         : WPA3-Personal',
      '    Signal                 : 95%'
    ].join('\r\n')
    expect(parseNetshInterfaces(ifaceMulti)).toEqual({
      status: 'connected',
      ssid: 'Lab_6G',
      security: 'personal',
      profileName: 'Lab_6G-Win',
      signal: 95
    })

    const profilesOutput = [
      'Profiles on interface Wi-Fi:',
      '    All User Profile     : Home 5G',
      '    所有用户配置文件 : 办公室_WiFi',
      '    All User Profile     : home 5g',
      '    すべてのユーザー プロファイル : TokyoGuest'
    ].join('\r\n')
    expect(parseNetshProfiles(profilesOutput)).toEqual(['Home 5G', '办公室_WiFi', 'TokyoGuest'])

    // Multi-codepage decode includes UTF-8, GB18030, Big5, Shift-JIS, Windows-1252
    const candidates = decodeNetshOutput(Buffer.from('Key Content : Secret123\r\n', 'utf8'))
    expect(candidates[0]).toContain('Key Content : Secret123')
  })
})

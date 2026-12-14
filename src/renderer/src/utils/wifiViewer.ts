import type { CurrentWifiInfo, WifiPage, WifiViewer } from '@shared/workbenchTypes'

const viewerSteps = {
  passwords: ['打开「密码」', '解锁「密码」，在侧边栏选择「Wi-Fi」。', '选择顶部的当前网络，将指针移到密码上即可查看。'],
  keychain: ['打开「钥匙串访问」', '按当前网络名称搜索，双击对应的 AirPort 网络密码。', '勾选「显示密码」，按系统提示验证身份。'],
  'windows-settings': ['打开 Wi-Fi 设置', '打开当前连接的 Wi-Fi 属性。', '在「Wi-Fi 网络密码」旁选择「显示」。'],
  'windows-control': ['打开网络和共享中心', '点击当前 Wi-Fi 连接，选择「无线属性」。', '切换到「安全」，勾选「显示字符」。'],
  unsupported: ['暂不支持', '此工具支持 macOS 和 Windows。', '请在设备的无线网络设置中查看。']
} as const satisfies Record<WifiViewer, readonly [string, string, string]>

export function wifiInstructions(info: CurrentWifiInfo) {
  const { viewer, connection } = info
  const connected = connection.status === 'connected'
  const name = connected ? connection.ssid ?? '系统未提供网络名称'
    : connection.status === 'off' ? 'Wi-Fi 已关闭'
    : connection.status === 'disconnected' ? '尚未连接 Wi-Fi' : '无法确认当前网络'
  const security = connected ? connection.security : 'unknown'
  const label = connected ? {
    personal: '已连接 · 个人网络', enterprise: '已连接 · 企业认证',
    open: '已连接 · 免密网络', unknown: '已连接'
  }[security] : '当前网络'
  const [button, first, second] = viewerSteps[viewer]
  let steps: readonly string[] = [first, second]
  let page: WifiPage = 'viewer'
  if (viewer !== 'unsupported') {
    if (connection.status === 'off' || connection.status === 'disconnected') {
      page = 'settings'
      steps = ['打开 Wi-Fi 设置，连接要查看的无线网络。', '回到这里刷新，确认当前网络名称。']
    } else if (security === 'open') {
      page = 'settings'
      steps = ['此网络无需 Wi-Fi 密码。', '如果浏览器弹出认证页面，请按页面提示登录。']
    } else if (security === 'enterprise') {
      page = 'settings'
      steps = ['此网络通常使用个人账号或证书认证，没有通用密码。', '如需连接其他设备，请向网络管理员申请接入。']
    }
  }
  return {
    name, label, connected, steps, page,
    button: page === 'settings' ? '打开 Wi-Fi 设置' : button,
    showSettings: page === 'viewer' && viewer !== 'unsupported' && viewer !== 'windows-settings',
    supported: viewer !== 'unsupported'
  }
}

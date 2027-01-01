// 工作台核心隐藏/复杂操作指引数据：仅保留一眼看不到的关键进阶操作。
export type WorkbenchGuideTopicId =
  | 'right-click-shortcut'
  | 'shortcut-toggle'
  | 'custom-web'
  | 'local-html'
  | 'background-process'

export interface WorkbenchGuideTopic {
  readonly id: WorkbenchGuideTopicId
  readonly shortLabel: string
  readonly title: string
  readonly steps: readonly string[]
}

export function getWorkbenchGuideTopics(isMac: boolean): readonly WorkbenchGuideTopic[] {
  const forceCloseKey = isMac ? '⌘⇧W' : 'Ctrl+Shift+W'
  const prefixHint = isMac ? '⌃⌥' : 'Ctrl+Alt'

  return [
    {
      id: 'right-click-shortcut',
      shortLabel: '右键设快捷键',
      title: '插件右键设置全局快捷键',
      steps: [
        '右键任意插件卡片 →「设置快捷键」→「录制快捷键」按下组合键保存；点「停用快捷键」可随时解除。',
        `「设置 → 快捷键」可统一查看绑定、切换前缀（推荐 ${prefixHint}）与检测按键冲突${isMac ? '，并支持开启增强快捷键监听' : ''}。`
      ]
    },
    {
      id: 'shortcut-toggle',
      shortLabel: '快捷键呼出/取消',
      title: '快捷键呼出与取消（二次按键行为）',
      steps: [
        '在任意应用中按全局快捷键打开窗口；窗口聚焦时再按收起，被遮挡时先置前显示。',
        '右键插件卡片 →「二次按快捷键」可选择「关闭插件」（释放内存）或「最小化窗口」（保留页面状态）。'
      ]
    },
    {
      id: 'custom-web',
      shortLabel: '自定义在线 Web',
      title: '接入自定义在线 Web 与账号记忆',
      steps: [
        '入口：「插件中心 → 制作工具 → 手动导入 ▾ → 在线网页工具（Web URL）」，填入网址即封装为独立插件；后续可在「已安装 → ⋯ → 编辑网页入口」修改。',
        '打开网页插件后点地址栏钥匙图标，可用系统钥匙串加密记忆多账号密码并在下次打开时自动填充。'
      ]
    },
    {
      id: 'local-html',
      shortLabel: '本地 HTML',
      title: '接入本地 HTML 离线网页',
      steps: [
        '入口：「插件中心 → 制作工具 → 手动导入 ▾ → 本地 HTML 网页包」，选择或直接拖入 .html 文件 / 含 index.html 的文件夹；也可点插件中心右上角「本地安装」直接选 .html 导入。',
        '纯离线目录隔离运行，自动加载同目录 CSS / JS / 图片与子页面，与在线网页会话完全隔离。'
      ]
    },
    {
      id: 'background-process',
      shortLabel: '结束后台进程',
      title: '结束后台插件进程与释放内存',
      steps: [
        `网页插件默认关闭即释放内存；开启地址栏后台保活后仅隐藏，可按 ${forceCloseKey} 或点电源键结束，也可右键工作台卡片彻底关闭。`,
        '前往「设置 → 数据与备份 → 内存管理」可一键关闭在线 Web、点「清理缓存」结束空闲后台插件进程，或切换内存策略。'
      ]
    }
  ] as const
}

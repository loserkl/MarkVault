export type SettingsTab =
  | 'general'
  | 'appearance'
  | 'editor'
  | 'ai'
  | 'sync'
  | 'notifications'
  | 'shortcuts'
  | 'storage'
  | 'tools'
  | 'about'

export interface SettingsSearchItem {
  id: string
  tab: SettingsTab
  tabLabel: string
  sectionTitle: string
  label: string
  aliases: string[]
  expandKey?: 'advancedSync' | 'customFeed'
}

/**
 * Static, zero-PII settings search index.
 * Navigates to and highlights matching settings sections without ever executing commands
 * or indexing user vault paths, notes, or credentials.
 */
export const SETTINGS_SEARCH_INDEX: SettingsSearchItem[] = [
  // 工作台
  {
    id: 'general-workspace',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '工作台',
    label: '称呼、启动页与新建位置',
    aliases: ['称呼', '昵称', '启动页', '首页', '新建位置', '通用', '工作台']
  },
  {
    id: 'general-device',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '本机标识',
    label: '设备名称与运行平台',
    aliases: ['设备名', '设备名称', '本机标识', '平台']
  },
  {
    id: 'general-lock',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '笔记安全',
    label: '笔记密码锁',
    aliases: ['密码', '锁', '密码锁', '加锁', '隐私', '安全', '上锁']
  },
  {
    id: 'appearance-theme',
    tab: 'appearance',
    tabLabel: '外观',
    sectionTitle: '界面主题',
    label: '浅色、深色、纯黑与护眼主题',
    aliases: ['主题', '深色', '暗黑', '浅色', '护眼', '纯黑', '单色', '外观']
  },
  {
    id: 'appearance-density',
    tab: 'appearance',
    tabLabel: '外观',
    sectionTitle: '颜色与布局',
    label: '强调色、界面密度与侧栏文字',
    aliases: ['强调色', '颜色', '密度', '紧凑', '舒适', '侧栏', '外观']
  },
  {
    id: 'editor-prefs',
    tab: 'editor',
    tabLabel: '编辑器',
    sectionTitle: '编辑器偏好',
    label: '字体、字号、行高、默认模式与打字机',
    aliases: ['字体', '字号', '行高', '段距', '宽度', '编辑器', '打字机', '格式栏', '拼写', '缩进', '粘贴']
  },
  {
    id: 'shortcuts-global',
    tab: 'shortcuts',
    tabLabel: '快捷键',
    sectionTitle: '全局快捷键',
    label: '全局快捷键录制、前缀与冲突检测',
    aliases: ['快捷键', '热键', '全局', '录制', '前缀', '辅助功能', '冲突']
  },
  {
    id: 'notifications-channels',
    tab: 'notifications',
    tabLabel: '提醒与通知',
    sectionTitle: '通知方式',
    label: '系统通知、桌面悬浮提醒与提示音',
    aliases: ['通知', '系统通知', '悬浮', '桌面悬浮提醒', '弹窗', '提示音', '声音', '静音', '测试通知']
  },
  {
    id: 'notifications-defaults',
    tab: 'notifications',
    tabLabel: '提醒与通知',
    sectionTitle: '新建提醒的默认值',
    label: '默认间隔、稍后提醒、工作日与生效时段',
    aliases: ['间隔', '每隔', '45分钟', '稍后', '延迟', '工作日', '周一至周五', '时段', '提醒', '默认值']
  },

  // 连接
  {
    id: 'sync-status',
    tab: 'sync',
    tabLabel: '同步',
    sectionTitle: '同步状态',
    label: '同步状态、提交差异与立即同步',
    aliases: ['同步状态', '立即同步', '推送', '拉取', '冲突', '同步']
  },
  {
    id: 'sync-remote',
    tab: 'sync',
    tabLabel: '同步',
    sectionTitle: '远程仓库',
    label: 'Git 仓库地址、分支与私人令牌',
    aliases: ['git', 'gitee', 'github', '仓库', '远程', '分支', 'token', '令牌', 'ssh']
  },
  {
    id: 'sync-auto',
    tab: 'sync',
    tabLabel: '同步',
    sectionTitle: '自动同步',
    label: '定时同步频率、退出同步与暂停',
    aliases: ['自动同步', '频率', '退出同步', '暂停同步', '防抖']
  },
  {
    id: 'sync-advanced',
    tab: 'sync',
    tabLabel: '同步',
    sectionTitle: '高级与同步日志',
    label: '同步日志、Git 路径、Markdown 镜像与历史压缩',
    aliases: ['同步日志', '日志', 'git路径', '镜像', '压缩历史', '诊断'],
    expandKey: 'advancedSync'
  },
  {
    id: 'ai-provider',
    tab: 'ai',
    tabLabel: 'AI 模型',
    sectionTitle: 'AI 服务商',
    label: 'AI 服务商预设与 Ollama',
    aliases: ['ai', '模型', 'deepseek', 'openai', 'ollama', '服务商']
  },
  {
    id: 'ai-endpoint',
    tab: 'ai',
    tabLabel: 'AI 模型',
    sectionTitle: '接口与密钥',
    label: 'API 地址、API Key、模型拉取与测试连接',
    aliases: ['api', 'key', '密钥', '接口', 'base url', '拉取模型', '测试连接']
  },
  {
    id: 'ai-style',
    tab: 'ai',
    tabLabel: 'AI 模型',
    sectionTitle: '写作风格与人格',
    label: '创造力温度与系统提示词',
    aliases: ['温度', 'temperature', '提示词', 'system prompt', '人格']
  },

  // 维护
  {
    id: 'storage-backup',
    tab: 'storage',
    tabLabel: '数据与备份',
    sectionTitle: '完整性检查与备份',
    label: '健康检查、本地快照备份、外部恢复与导出',
    aliases: ['备份', '快照', '恢复', '回滚', '导出', 'zip', 'sqlite', '健康检查', '数据', '统计']
  },
  {
    id: 'storage-clean',
    tab: 'storage',
    tabLabel: '数据与备份',
    sectionTitle: '空间清理',
    label: '清理未引用附件与磁盘空间占用',
    aliases: ['附件', '未引用', '清理', '空间', '磁盘', '容量']
  },
  {
    id: 'storage-memory',
    tab: 'storage',
    tabLabel: '数据与备份',
    sectionTitle: '内存管理',
    label: '内存策略、实时占用与缓存清理',
    aliases: ['内存', '缓存', '回收', '节能', '平衡', '性能', '占用']
  },
  {
    id: 'tools-import',
    tab: 'tools',
    tabLabel: '工具与导入',
    sectionTitle: '模板与导入',
    label: '模板、导入文件、文件夹与 ZIP',
    aliases: ['导入', '模板', '截图', '小工具', '可视化', '工具']
  },
  {
    id: 'about-update',
    tab: 'about',
    tabLabel: '关于与隐私',
    sectionTitle: '软件更新',
    label: '检查更新、一键热更新、版本回退与更新源',
    aliases: ['更新', '热更新', '版本', '升级', '回退', '更新源', 'gitee'],
    expandKey: 'customFeed'
  },
  {
    id: 'about-privacy',
    tab: 'about',
    tabLabel: '关于与隐私',
    sectionTitle: '隐私与网络透明',
    label: '严格离线模式与外网请求自查日志',
    aliases: ['离线', '断网', '隐私', '网络', '抓包', '审计', '请求日志', '安全']
  }
]

export function searchSettingsIndex(rawQuery: string): SettingsSearchItem[] {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return []
  return SETTINGS_SEARCH_INDEX.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      item.sectionTitle.toLowerCase().includes(q) ||
      item.tabLabel.toLowerCase().includes(q) ||
      item.aliases.some((alias) => alias.toLowerCase().includes(q))
  ).slice(0, 8)
}

export type SettingsTab =
  | 'general'
  | 'appearance'
  | 'editor'
  | 'ai'
  | 'mcp'
  | 'sync'
  | 'notifications'
  | 'shortcuts'
  | 'storage'
  | 'tools'
  | 'about'

export type SettingsExpandKey =
  | 'advancedSync'
  | 'moreLightThemes'
  | 'moreDarkThemes'
  | 'techDetails'

export interface SettingsSearchItem {
  id: string
  tab: SettingsTab
  tabLabel: string
  sectionTitle: string
  label: string
  aliases: string[]
  /** CSS selector inside the Settings content pane to focus after navigation & expansion. */
  controlSelector?: string
  expandKey?: SettingsExpandKey
}

/**
 * Static, zero-PII settings search index.
 * Navigates to, expands, highlights, and focuses matching controls without executing commands
 * or indexing user vault paths, notes, or credentials.
 */
export const SETTINGS_SEARCH_INDEX: SettingsSearchItem[] = [
  // 工作台
  {
    id: 'general-common',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '常用设置',
    label: '常用设置快捷入口（主题、字号、默认视图）',
    aliases: ['常用', '快捷', '主题', '字号', '视图'],
    controlSelector: '[data-settings-quick="theme"]'
  },
  {
    id: 'general-workspace',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '工作台',
    label: '称呼、启动页与新建位置',
    aliases: ['称呼', '昵称', '启动页', '首页', '新建位置', '通用', '工作台'],
    controlSelector: 'input[aria-label="称呼"]'
  },
  {
    id: 'general-autolaunch',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '启动与托盘',
    label: '开机自动启动、静默启动与关闭到托盘',
    aliases: ['开机', '自启', '开机自启', '开机自启动', '自启动', '登录启动', '托盘', '最小化', '后台', 'autostart'],
    controlSelector: '[aria-label="开机自动启动"]'
  },
  {
    id: 'general-floating-orb',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '启动与托盘',
    label: '桌面悬浮球（圆形置顶小图标 / 透明度 / 贴边自动隐藏）',
    aliases: ['悬浮球', '360', '小图标', '加速球', '浮球', '球', '置顶', '贴边', '透明', '透明度', 'opacity', 'orb'],
    controlSelector: 'button[aria-label="桌面悬浮球"]'
  },
  {
    id: 'general-device',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '本机标识',
    label: '设备名称与运行平台',
    aliases: ['设备名', '设备名称', '本机标识', '平台'],
    controlSelector: 'input[aria-label="设备名称"]'
  },
  {
    id: 'general-lock',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '笔记安全',
    label: '笔记密码锁',
    aliases: ['密码', '锁', '密码锁', '加锁', '隐私', '安全', '上锁'],
    controlSelector: '[data-guide-target="note-lock-actions"] button'
  },
  {
    id: 'appearance-theme',
    tab: 'appearance',
    tabLabel: '外观',
    sectionTitle: '界面主题',
    label: '界面主题（跟随系统 / 浅色 / 深色 / 纯黑白）',
    aliases: ['主题', '深色', '暗黑', '浅色', '纯黑白', '单色', '跟随系统', '外观', '配色'],
    controlSelector: '[aria-label="界面主题"] button[aria-pressed="true"], [aria-label="界面主题"] button'
  },
  {
    id: 'appearance-background',
    tab: 'appearance',
    tabLabel: '外观',
    sectionTitle: '软件背景图',
    label: '自定义软件背景图（上传 / 替换 / 透明度与模糊度）',
    aliases: ['背景', '背景图', '壁纸', '图片', '自定义背景', '磨砂', '模糊', 'wallpaper', 'background'],
    controlSelector: '[data-settings-bg-upload]'
  },
  {
    id: 'appearance-extra-light',
    tab: 'appearance',
    tabLabel: '外观',
    sectionTitle: '界面主题',
    label: '更多浅色主题（暖纸 / 雾蓝 / 藤紫 / 青瓷）',
    aliases: ['暖纸', '雾蓝', '藤紫', '青瓷', '护眼', '浅色系', 'paper', 'mist', 'lavender', 'celadon'],
    expandKey: 'moreLightThemes',
    controlSelector: '[data-theme-group="light"] button'
  },
  {
    id: 'appearance-extra-dark',
    tab: 'appearance',
    tabLabel: '外观',
    sectionTitle: '界面主题',
    label: '更多深色主题（午夜蓝 / 松林绿 / 曜黑 / 墨金）',
    aliases: ['午夜蓝', '松林绿', '曜黑', '炭黑', '黑陶', '赤陶', '墨金', '深色系', 'midnight', 'pine', 'ember', 'obsidian', 'inkGold'],
    expandKey: 'moreDarkThemes',
    controlSelector: '[data-theme-group="dark"] button'
  },
  {
    id: 'appearance-density',
    tab: 'appearance',
    tabLabel: '外观',
    sectionTitle: '颜色与布局',
    label: '强调色、界面密度与侧栏文字',
    aliases: ['强调色', '颜色', '密度', '紧凑', '舒适', '标准', '侧栏', '外观'],
    controlSelector: '[aria-label="界面密度"] button[aria-pressed="true"], [aria-label="界面密度"] button'
  },
  {
    id: 'editor-font-size',
    tab: 'editor',
    tabLabel: '编辑器',
    sectionTitle: '编辑器偏好',
    label: '正文字号',
    aliases: ['字号', '字体大小', '放大', '缩小', 'font size', '编辑器'],
    controlSelector: 'input[aria-label="正文字号"]'
  },
  {
    id: 'editor-font-style',
    tab: 'editor',
    tabLabel: '编辑器',
    sectionTitle: '编辑器偏好',
    label: '正文字体（系统 / 衬线 / 等宽）',
    aliases: ['字体', '衬线', '等宽', '无衬线', 'font'],
    controlSelector: '[aria-label="正文字体"] button[aria-pressed="true"], [aria-label="正文字体"] button'
  },
  {
    id: 'editor-default-view',
    tab: 'editor',
    tabLabel: '编辑器',
    sectionTitle: '编辑器偏好',
    label: '默认编辑视图（写作 / 源码 / 阅读）',
    aliases: ['默认视图', '编辑模式', '默认模式', '写作', '源码', '阅读', '分屏'],
    controlSelector: '[aria-label="默认视图"] button[aria-pressed="true"], [aria-label="默认视图"] button'
  },
  {
    id: 'editor-typewriter',
    tab: 'editor',
    tabLabel: '编辑器',
    sectionTitle: '编辑器偏好',
    label: '打字机滚动',
    aliases: ['打字机', '居中滚动', 'typewriter'],
    controlSelector: 'button[aria-label="打字机滚动"]'
  },
  {
    id: 'editor-paragraph-focus',
    tab: 'editor',
    tabLabel: '编辑器',
    sectionTitle: '编辑器偏好',
    label: '段落聚焦',
    aliases: ['段落聚焦', '专注段落', '淡化'],
    controlSelector: 'button[aria-label="段落聚焦"]'
  },
  {
    id: 'editor-typography',
    tab: 'editor',
    tabLabel: '编辑器',
    sectionTitle: '编辑器偏好',
    label: '行高、段落间距、正文宽度与首行缩进',
    aliases: ['行高', '行距', '行间距', '段距', '段落间距', '宽度', '正文宽度', '版心', '首行缩进', '排版'],
    controlSelector: '[aria-label="行高"] button[aria-pressed="true"], [aria-label="行高"] button'
  },
  {
    id: 'editor-editing-options',
    tab: 'editor',
    tabLabel: '编辑器',
    sectionTitle: '编辑器偏好',
    label: '格式栏、拼写检查、Tab 缩进与自动配对',
    aliases: ['格式栏', '拼写', '缩进', 'tab', '括号', '配对', '粘贴', '中英排版'],
    controlSelector: 'button[aria-label="显示格式工具栏"]'
  },
  {
    id: 'shortcuts-global',
    tab: 'shortcuts',
    tabLabel: '快捷键',
    sectionTitle: '全局快捷键',
    label: '全局快捷键录制、前缀与冲突检测',
    aliases: ['快捷键', '热键', '全局', '录制', '前缀', '辅助功能', '冲突'],
    controlSelector: 'input[aria-label="搜索快捷键"], [data-guide-target="global-shortcuts"] button'
  },
  {
    id: 'notifications-channels',
    tab: 'notifications',
    tabLabel: '提醒与通知',
    sectionTitle: '通知方式',
    label: '系统通知、桌面悬浮提醒与提示音',
    aliases: ['通知', '系统通知', '悬浮', '桌面悬浮提醒', '弹窗', '提示音', '声音', '静音', '测试通知'],
    controlSelector: 'button[aria-label="系统通知"]'
  },
  {
    id: 'notifications-sound',
    tab: 'notifications',
    tabLabel: '提醒与通知',
    sectionTitle: '通知方式',
    label: '提醒提示音',
    aliases: ['提示音', '音效', '声音', '静音'],
    controlSelector: 'button[aria-label="提示音"]'
  },
  {
    id: 'notifications-toast',
    tab: 'notifications',
    tabLabel: '提醒与通知',
    sectionTitle: '通知方式',
    label: '操作轻提示频率（标准简短 / 精简静音）',
    aliases: ['轻提示', '提示太多', 'toast', '静音', '通知', '精简', '减少提示'],
    controlSelector: '[aria-label="操作轻提示模式"] button'
  },
  {
    id: 'notifications-defaults',
    tab: 'notifications',
    tabLabel: '提醒与通知',
    sectionTitle: '新建提醒的默认值',
    label: '默认间隔、稍后提醒、工作日与生效时段',
    aliases: ['间隔', '每隔', '45分钟', '稍后', '延迟', '工作日', '周一至周五', '时段', '提醒', '默认值'],
    controlSelector: '[aria-label="默认间隔"]'
  },
  {
    id: 'notifications-webhooks',
    tab: 'notifications',
    tabLabel: '提醒与通知',
    sectionTitle: '飞书 / 钉钉 / 企业微信',
    label: '群机器人推送（飞书 / 钉钉 / 企业微信 Webhook）',
    aliases: ['飞书', 'lark', '钉钉', 'dingtalk', '企业微信', 'wecom', '微信', 'webhook', '机器人', '群机器人', '推送'],
    controlSelector: '[data-webhook-add]'
  },

  // 连接
  {
    id: 'sync-status',
    tab: 'sync',
    tabLabel: '同步',
    sectionTitle: '同步状态',
    label: '同步状态、提交差异与立即同步',
    aliases: ['同步状态', '立即同步', '推送', '拉取', '冲突', '同步'],
    controlSelector: '[data-guide-target="sync-now-btn"]'
  },
  {
    id: 'sync-remote',
    tab: 'sync',
    tabLabel: '同步',
    sectionTitle: '远程仓库',
    label: 'Git 仓库地址、分支与私人令牌',
    aliases: ['git', 'gitee', 'github', '仓库', '远程', '分支', 'token', '令牌', 'ssh'],
    controlSelector: 'input[placeholder*="gitee.com"]'
  },
  {
    id: 'sync-auto',
    tab: 'sync',
    tabLabel: '同步',
    sectionTitle: '自动同步',
    label: '定时同步频率、退出同步与暂停',
    aliases: ['自动同步', '频率', '退出同步', '暂停同步', '防抖'],
    controlSelector: 'button[aria-label="启用定时同步"]'
  },
  {
    id: 'sync-logs',
    tab: 'sync',
    tabLabel: '同步',
    sectionTitle: '高级与同步日志',
    label: '同步日志、复制诊断信息、Git 路径与历史压缩',
    aliases: ['同步日志', '日志', 'git路径', '镜像', '压缩历史', '诊断', 'markdown镜像'],
    expandKey: 'advancedSync',
    controlSelector: '[data-guide-target="sync-logs-copy"]'
  },
  {
    id: 'ai-provider',
    tab: 'ai',
    tabLabel: 'AI 模型',
    sectionTitle: 'AI 服务商',
    label: 'AI 服务商预设与 Ollama',
    aliases: ['ai', '模型', 'deepseek', 'openai', 'ollama', '服务商'],
    controlSelector: '[data-guide-target="ai-provider-grid"] button'
  },
  {
    id: 'ai-endpoint',
    tab: 'ai',
    tabLabel: 'AI 模型',
    sectionTitle: '接口与密钥',
    label: 'API 地址、API Key、模型拉取与测试连接',
    aliases: ['api', 'key', '密钥', '接口', 'base url', '拉取模型', '测试连接'],
    controlSelector: 'input[placeholder*="粘贴地址"]'
  },
  {
    id: 'ai-style',
    tab: 'ai',
    tabLabel: 'AI 模型',
    sectionTitle: '写作风格与人格',
    label: '创造力温度与系统提示词',
    aliases: ['温度', 'temperature', '提示词', 'system prompt', '人格'],
    controlSelector: 'textarea[placeholder*="回答风格"]'
  },
  {
    id: 'mcp-bridge',
    tab: 'mcp',
    tabLabel: 'AI 外部通道',
    sectionTitle: '本地 MCP 通道',
    label: '启用本地 MCP 通道、权限控制与端口密钥',
    aliases: ['mcp', 'ai', '外部通道', 'claude', 'claude code', 'cursor', 'antigravity', 'codex', 'windsurf', 'workbuddy', 'codebuddy', 'trae', 'vscode', '整理笔记', 'agent', 'harness'],
    controlSelector: 'button[aria-label="启用本地 AI MCP 通道"]'
  },
  {
    id: 'mcp-clients',
    tab: 'mcp',
    tabLabel: 'AI 外部通道',
    sectionTitle: '本地 MCP 通道',
    label: '一键接入 Antigravity / CodeBuddy / WorkBuddy / Cursor / Trae / Codex',
    aliases: ['一键接入', 'mcp', 'claude', 'cursor', 'antigravity', 'codex', 'windsurf', 'workbuddy', 'codebuddy', 'trae', 'vscode', '自动配置'],
    controlSelector: '[data-guide-target="mcp-clients-grid"] button'
  },

  // 维护
  {
    id: 'storage-backup',
    tab: 'storage',
    tabLabel: '数据与备份',
    sectionTitle: '完整性检查与备份',
    label: '健康检查、本地快照备份、外部恢复与导出',
    aliases: ['备份', '快照', '恢复', '回滚', '导出', 'zip', 'sqlite', '健康检查', '数据', '统计'],
    controlSelector: '[data-guide-target="storage-health-btn"]'
  },
  {
    id: 'storage-clean',
    tab: 'storage',
    tabLabel: '数据与备份',
    sectionTitle: '空间清理',
    label: '清理未引用图片与磁盘空间占用',
    aliases: ['附件', '未引用', '清理', '空间', '磁盘', '容量'],
    controlSelector: '[data-guide-target="storage-clean-btn"]'
  },
  {
    id: 'storage-memory',
    tab: 'storage',
    tabLabel: '数据与备份',
    sectionTitle: '内存管理',
    label: '内存策略、实时占用、结束后台插件进程与缓存清理',
    aliases: ['内存', '缓存', '回收', '节能', '平衡', '性能', '占用', '后台', '插件进程', '进程', '结束', '关闭', '在线 Web', '保活', '释放'],
    controlSelector: 'button[aria-label="内存策略"]'
  },
  {
    id: 'tools-import',
    tab: 'tools',
    tabLabel: '工具与导入',
    sectionTitle: '模板与导入',
    label: '模板、导入文件、文件夹与 ZIP',
    aliases: ['导入', '模板', '截图', '小工具', '可视化', '工具'],
    controlSelector: '[data-guide-section="模板与导入"] + div button'
  },
  {
    id: 'about-update',
    tab: 'about',
    tabLabel: '关于与隐私',
    sectionTitle: '软件更新',
    label: '作者更新链接、热更新与版本回退',
    aliases: ['更新', '热更新', '版本', '升级', '回退', '更新源', '更新链接', 'http'],
    controlSelector: '[data-guide-target="update-feed-input"]'
  },
  {
    id: 'about-privacy',
    tab: 'about',
    tabLabel: '关于与隐私',
    sectionTitle: '隐私与网络透明',
    label: '严格离线模式与外网请求自查日志',
    aliases: ['离线', '断网', '隐私', '网络', '抓包', '审计', '请求日志', '安全'],
    controlSelector: 'button[aria-label="严格离线模式"]'
  }
]

export function searchSettingsIndex(rawQuery: string): SettingsSearchItem[] {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return []
  const tokens = q.split(/\s+/).filter(Boolean)

  const scored: Array<{ item: SettingsSearchItem; score: number }> = []
  for (const item of SETTINGS_SEARCH_INDEX) {
    const labelL = item.label.toLowerCase()
    const sectionL = item.sectionTitle.toLowerCase()
    const tabL = item.tabLabel.toLowerCase()
    const aliasesL = item.aliases.map((a) => a.toLowerCase())
    const fields = [labelL, sectionL, tabL, ...aliasesL]

    const matchesAll = tokens.every((tok) => fields.some((f) => f.includes(tok)))
    if (!matchesAll) continue

    let score = 0
    if (labelL === q || aliasesL.includes(q)) score += 100
    else if (labelL.startsWith(q) || aliasesL.some((a) => a.startsWith(q))) score += 70
    else if (labelL.includes(q)) score += 45
    else if (sectionL.includes(q)) score += 30
    else if (aliasesL.some((a) => a.includes(q))) score += 20
    else score += 10

    // Prefer dedicated control entries over summary shortcuts when searching specific controls
    if (item.id === 'general-common') score -= 35

    scored.push({ item, score })
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((entry) => entry.item)
}

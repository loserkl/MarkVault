import type { PluginManifest } from '@shared/types'
import { isLocalHtmlFileUrl } from '@shared/localHtmlUrl'
import { getWorkbenchGuideTopics, type WorkbenchGuideTopicId } from './workbenchGuides'

export type PageGuideTarget = string | readonly string[]

export interface PageGuideContent {
  id: string
  title: string
  items: readonly (readonly [feature: string, instruction: string, target?: PageGuideTarget])[]
  autoStart?: boolean
}

function guide(id: string, title: string, ...items: PageGuideContent['items']): PageGuideContent {
  return { id, title, items }
}

const WORKBENCH_GUIDE_TARGETS: Record<WorkbenchGuideTopicId, PageGuideTarget> = {
  'right-click-shortcut': ['.mv-home-plugin-card[data-plugin-id]', '.mv-home-plugins'],
  'shortcut-toggle': ['[data-guide-target="home-shortcuts"]', '.mv-home-plugin-card[data-plugin-id]'],
  'custom-web': ['[data-guide-target="home-plugin-create"]', '[data-guide-target="home-plugin-center"]'],
  'local-html': ['[data-guide-target="home-plugin-create"]', '[data-guide-target="home-plugin-center"]'],
  'background-process': ['.mv-home-plugin-card[data-web-running="true"]', '.mv-home-plugins']
}

export function buildPluginWorkbenchGuide(isMac: boolean): PageGuideContent {
  const topics = getWorkbenchGuideTopics(isMac)
  return {
    id: 'home.plugin-workbench',
    title: '插件工作台',
    items: topics.map(
      (topic) => [topic.title, topic.steps.join(' '), WORKBENCH_GUIDE_TARGETS[topic.id]] as const
    )
  }
}

export const PLUGIN_WORKBENCH_GUIDE: PageGuideContent = buildPluginWorkbenchGuide(true)

export const WORKSPACE_GUIDES = {
  welcome: guide('welcome', '欢迎使用 MarkVault',
    ['试试插件', '搜索 JSON、剪贴板或截图等工具，点击卡片即可打开。', '[aria-label="搜索插件"]'],
    ['管理插件', '拖动卡片调整顺序。右键可固定、停用插件或设置全局快捷键。', ['.mv-home-plugin-card[data-plugin-id]', '[aria-label="搜索插件"]']],
    ['打开笔记库', '选择存放笔记的文件夹。', '[data-guide-target="open-vault"]'],
    ['恢复原来的笔记', '已有 Git 笔记库时，可以从远程仓库恢复。', '[data-guide-target="clone-vault"]']),
  vaultClone: guide('vault.clone', '从 Git 仓库恢复',
    ['填写仓库', '输入笔记库的 Git 地址、分支和所需的认证信息。', '[data-guide-target="vault-url"]'],
    ['保存到本地', '选择本地文件夹，再点击「拉取并恢复」。', '[data-guide-target="vault-destination"]']),
  home: {
    ...guide('home', '首页',
      ['右键与拖动管理插件', '拖动卡片调整顺序；右键可固定置顶、设置全局快捷键或停用。', ['.mv-home-plugin-card[data-plugin-id]', '.mv-home-plugins']],
      ['自然语言快速提醒', '直接输入「5分钟后每隔1小时喝水」「工作日9点到18点每45分钟」自动识别时间与循环。', ['[aria-label="快速添加提醒"]', '[aria-label="今日待办与提醒"]']],
      ['右键笔记与拖入导入', '右键笔记可复制为文件、置顶或设提醒；把外部文件或文件夹直接拖进窗口即可导入。', ['.mv-home-list-row', '[aria-label="最近编辑"]']]),
    autoStart: true
  },
  emptyEditor: guide('editor.empty', '笔记工作台',
    ['开始写作', '点击「新建笔记」或「从模板新建」，也可以从左侧打开已有笔记。', '[aria-label="新建笔记"]'],
    ['录入资料', '将资料拖入工作台，或从首页「导入」选择文件或文件夹。', ['[aria-label="新建笔记"]', '.mv-empty-toolbar']],
    ['搜索和整理', '使用全库搜索查找正文、标题、标签或文件夹。右键笔记可管理文件。', ['[aria-label="打开全库搜索"]', '.mv-tabs']]),
  locked: guide('editor.locked', '锁定笔记',
    ['解锁阅读', '输入笔记库的安全密码后即可查看和编辑受保护的内容。', '[placeholder*="输入笔记锁密码"]'],
    ['重新上锁', '解锁后可以从编辑器工具栏立即上锁，安全密码在「设置 → 通用」管理。', ['button[type="submit"]', 'form']])
}

export const EDITOR_GUIDES = {
  edit: {
    ...guide('editor.edit', '写作模式',
      ['斜杠命令与块拖拽', '输入 / 快速插入表格、代码块和折叠块；选中文字浮现格式条，拖动段落左侧手柄可调整顺序。', ['.mv-rich-prosemirror', '[aria-label="笔记标题"]']],
      ['双链与章节操作', '输入 [[ 引用其他笔记；右侧大纲支持折叠章节，右键标题可快捷处理整段内容。', ['[aria-label="检查器"]', '[aria-label="编辑视图"]']]),
    autoStart: true
  },
  split: guide('editor.split', '源码模式',
    ['分栏与快捷定位', '拖动中间分栏线调整比例；左侧编辑区支持折叠章节与按 ⌘F 页内查找替换。', ['.cm-content', '[aria-label="编辑视图"]']],
    ['联动工具处理', '选中片段后打开转换或 JSON 插件会自动带入内容，处理完可直接插回原文。', '[aria-label="导出与分享"]']),
  preview: guide('editor.preview', '阅读模式',
    ['快捷交互', '点击图片可放大预览、点击代码块一键复制，也可直接勾选文章里的任务复选框。', ['.mv-preview-scroll h1', '.mv-preview-scroll h2', '.mv-preview-scroll']],
    ['大纲与双链跳转', '打开右侧检查器按大纲快速跳转，点击双链可直接打开关联笔记。', '[aria-label="检查器"]'])
}

export const LIBRARY_GUIDES = {
  tree: guide('library.tree', '笔记目录',
    ['右键目录管理', '右键文件夹可新建子目录、重命名或定向导入；顶部按钮可一键折叠或展开全部目录。', ['[aria-label="新建文件夹"]', '.mv-library-title']],
    ['拖拽移动与导入', '拖动笔记即可更换目录，把外部文件或文件夹拖到目录上会按层级直接导入。', '.mv-library-list']),
  folder: guide('library.folder', '文件夹',
    ['拖拽与右键整理', '右键单篇/多选笔记或文件夹可复制 MD 文件直接发送、移动或置顶；可拖动笔记换目录，或把外部文件直接拖进来导入。', ['[data-note-id]', '.mv-library-list']],
    ['多选批量操作', '按住 ⌘/Ctrl 或 Shift 选中多篇笔记，可一次完成复制 MD 文件、移动、打标签或删除。', '.mv-library-title']),
  tag: guide('library.tag', '标签',
    ['按标签查找', '点击标签筛选关联的笔记，在笔记信息区可添加或移除标签。', '.mv-library-title'],
    ['整理标签', '打开标签管理搜索、合并重命名或删除标签。', '[aria-label="筛选当前列表"]']),
  favorites: guide('library.favorites', '收藏夹',
    ['快速访问', '这里显示已收藏的笔记，点击笔记继续阅读或编辑。', ['[data-note-id]', '.mv-library-list']],
    ['管理收藏', '右键笔记，或在编辑器的「更多操作」里更改收藏状态。也可以置顶常用笔记。', '.mv-library-title']),
  conflicts: guide('library.conflicts', '同步冲突',
    ['查看副本', '打开冲突副本，从编辑器的冲突提示进入对比。', ['[data-note-id]', '.mv-library-list']],
    ['解决冲突', '核对原笔记与副本的内容，再选择保留或合并的结果。', '.mv-library-title']),
  trash: guide('library.trash', '废纸篓',
    ['找回笔记', '打开误删的笔记，选择「放回原处」恢复。', ['[data-note-id]', '.mv-library-list']],
    ['清理废纸篓', '确认无需再恢复后，可以使用清空废纸篓永久删除。', ['[aria-label="清空废纸篓"]', '[data-guide-target="empty-trash"]', '.mv-library-title']])
}

export const PAGE_GUIDES = {
  capture: guide('screen-capture', '区域截图',
    ['选择范围', '拖动框选区域，或切换到窗口吸附模式后单击窗口。选定后可用方向键微调。', '[data-guide-target="capture-mode"]'],
    ['添加标注', '选区工具栏可以添加箭头、文字、画笔、马赛克，也可撤销标注。', ['[data-guide-target="capture-selection-tools"]', '[data-guide-target="capture-mode"]']],
    ['保存截图', '双击选区复制图片，或用工具栏保存、贴屏。按 Esc 退出截图。', ['[data-guide-target="capture-selection-tools"]', '[data-guide-target="capture-exit"]']]),
  screenshotEditor: guide('screenshot.edit', '截图二次标注',
    ['添加标注', '选择箭头、文字、画笔或马赛克，在画布上标记需要解释或遮盖的位置。', '.mv-plugin-toolbar'],
    ['使用结果', '完成后可复制图片、贴屏或插入笔记。点「返回」回到截图与贴图管理。', '[data-guide-target="screenshot-edit-actions"]']),
  search: guide('search', '全库搜索与命令面板',
    ['搜索资料', '输入关键词搜索标题和内容，也可搜索命令、标签和文件夹。', '[aria-label="检索笔记或命令"]'],
    ['精确筛选', '使用 #标签、/文件夹 或 is:fav 等条件缩小范围。', '[aria-label="搜索类型"]'],
    ['键盘操作', '上下方向键切换结果，Enter 打开，Cmd/Ctrl+Enter 在新标签页打开笔记。', '.mv-palette-results']),
  templates: guide('templates', '模板配方库',
    ['查找模板', '按分类浏览或搜索模板，点击条目预览 Markdown 内容。', '[placeholder*="筛选模板"]'],
    ['套用模板', '选择新建笔记，或在编辑已有笔记时插入模板。', '[data-guide-target="template-actions"]'],
    ['管理模板', '可将自己的笔记保存为模板，并维护自定义模板。', ['[data-guide-target="template-manage"]', '[placeholder*="筛选模板"]']]),
  tags: guide('tags', '标签管理',
    ['查找与排序', '按名称搜索，按使用次数或标签名排序。', '[aria-label="搜索标签"]'],
    ['定位笔记', '添加标签后，点击列表里的标签可查看对应笔记。每行右侧可以重命名或删除。', ['[data-guide-target="tag-row"]', '[data-guide-target="tags-list"]']],
    ['整理闲置标签', '未使用的标签会单独列出，可以逐个删除或批量清理。', ['[data-guide-target="unused-tags"]', '[data-guide-target="tags-list"]']]),
  reminders: guide('reminders', '日常待办与定时提醒',
    ['快速记录', '添加待办，支持「明早9点 开会」「每隔45分钟 喝水」等自然语言输入。', '[placeholder*="添加待办"]'],
    ['定时与间隔', '支持仅待办、定时提醒和间隔提醒，到期可完成、稍后或暂停。', ['[aria-label="编辑提醒"]', '[data-guide-target="new-reminder"]']],
    ['追踪状态', '在待办与已完成列表切换，编辑提醒或打开关联笔记。', '[role="tablist"]']),
  reminderEditor: guide('reminder.editor', '提醒设置',
    ['内容与模式', '填写事项标题，按需切换「仅待办」「定时提醒」或「间隔提醒」。', '[aria-label="提醒标题"]'],
    ['时间与保存', '选择日期时间或间隔时段，预览后续触发时间后一次保存。', '.mv-dialog-footer']),
  history: guide('history', '历史版本',
    ['浏览版本', '从左侧选择快照，查看历史正文及与当前笔记的差异。', '[data-guide-target="history-list"]'],
    ['恢复内容', '确认要恢复的版本后使用恢复操作，原有记录仍可通过历史版本查找。', ['[data-guide-target="history-controls"]', '[data-guide-target="history-list"]']]),
  conflict: guide('conflict', '冲突对比',
    ['比较两份内容', '并排查看原笔记与同步冲突副本，核对差异。', '[data-guide-target="conflict-content"]'],
    ['选择处理结果', '确认需要保留的正文，再执行相应的冲突解决操作。', '[data-guide-target="conflict-actions"]']),
  shortcuts: guide('shortcuts', '快捷键速查',
    ['查看应用内按键', '按编辑、窗口和工具等分类查找按键。', '[data-guide-target="local-shortcuts"]'],
    ['自定义全局按键', '在「设置 → 快捷键」修改全局按键。', '[data-guide-target="global-shortcuts"]']),
  table: guide('table', '表格编辑',
    ['编辑单元格', '直接填写表格内容，使用增删行列操作调整表格尺寸。', '[aria-label="表格结构"]'],
    ['表格格式', '根据需要调整列对齐，确认后插入或更新当前笔记的 Markdown 表格。', '[aria-label="布局设置"]']),
  noteLock: guide('note-lock', '笔记安全',
    ['设置密码', '首次使用锁定功能时设置安全密码与可选提示。', ['input[type="password"]', 'input[placeholder]']],
    ['查看受保护内容', '需要阅读锁定笔记时输入密码解锁。完成后可重新上锁。', '.mv-dialog-footer'])
}

export const SETTINGS_GUIDES = {
  general: guide('settings.general', '通用设置',
    ['常用设置', '首屏直达当前主题、正文字号与默认编辑模式，点击即定位对应控件。', '[data-guide-section="常用设置"]'],
    ['启动与工作台', '选择启动时打开首页或上次的页面，设置新笔记默认建在当前文件夹还是根目录。', '[aria-label="启动时打开"]'],
    ['设备与安全', '设置本机标识。打开笔记库后可配置笔记安全密码与锁定行为。', '[aria-label="设备名称"]']),
  appearance: guide('settings.appearance', '外观设置',
    ['主题', '首行快速切换跟随系统、浅色、深色或纯黑白，更多浅色/深色主题按需展开。', '[aria-label="界面主题"]'],
    ['界面布局', '切换侧栏文字显示，也可以调整界面密度与正文排版。', '[aria-label="侧栏显示文字"]']),
  editor: guide('settings.editor', '编辑器设置',
    ['写作偏好', '选择默认写作、源码或阅读视图，以及字体和排版设置。', '[aria-label="默认视图"]'],
    ['输入体验', '按需设置拼写检查、自动补全符号、缩进、格式工具栏等选项。', '[aria-label="Tab 缩进"]']),
  ai: guide('settings.ai', 'AI 模型设置',
    ['选择服务商', '配置 API 地址和密钥后选择可用模型，也可以输入自定义模型。', '[data-guide-section="AI 服务商"]'],
    ['验证配置', '使用连接测试检查服务，再保存。写作助手将使用这里的模型。', '[data-guide-target="ai-test-connection"]'],
    ['调整写作风格', '根据需要设置生成温度和写作偏好。', '[data-guide-section="写作风格与人格"]']),
  mcp: guide('settings.mcp', 'AI 外部通道 (MCP)',
    ['开启通道', '仅监听本机回环地址，密码文档与已加锁笔记默认硬隔离，无需安装系统 Node.js。', '[data-guide-section="本地 MCP 通道"]'],
    ['一键接入', '自动识别本机已安装的 Antigravity、Cursor、Claude Code、Codex 等工具并安全合并配置。', '[data-guide-target="mcp-clients-grid"]'],
    ['整理提示词', '复制预设整理提示词给外部 AI，每次对话结束后即可直接沉淀结构化笔记或今日小结。', '[data-guide-target="mcp-snippets"]']),
  sync: guide('settings.sync', '同步设置',
    ['关联远程仓库', '填写 Git 地址、分支及所需的认证信息，测试连接后保存。', '[data-guide-section="远程仓库"]'],
    ['控制同步', '配置自动同步与轮询周期，也可以手动执行同步。', '[data-guide-section="自动同步"]'],
    ['排查同步', '查看最近状态和日志。出现冲突时在侧栏打开冲突副本。', '[data-guide-section="同步状态"]']),
  notifications: guide('settings.notifications', '提醒与通知',
    ['通知方式', '统一设置系统通知、桌面悬浮提醒和提示音，与桌面小工具实时同步。', '[data-guide-section="通知方式"]'],
    ['新建默认值', '设置新建间隔提醒的默认间隔、稍后时长与生效时段，不影响已有提醒。', '[data-guide-section="新建提醒的默认值"]'],
    ['测试与权限', '发送测试通知请求或前往系统通知设置检查权限。', '[data-guide-target="test-notification"]']),
  shortcuts: guide('settings.shortcuts', '快捷键设置',
    ['查看绑定', '按功能查看应用内及全局快捷键，留意全局注册状态。', ['[data-guide-target="global-shortcuts"]', '[data-guide-target="local-shortcuts"]']],
    ['重新设置', '录制新的全局快捷键，或重置为默认设置。', '[data-guide-target="global-shortcuts"]']),
  storage: guide('settings.storage', '数据与备份',
    ['检查与备份', '查看数据库完整性，创建本地备份或恢复已有备份。', '[data-guide-section="完整性检查与备份"]'],
    ['空间清理', '可清理笔记库中未被引用的图片。', '[data-guide-section="空间清理"]'],
    ['内存与后台进程', '选择省内存/均衡/性能策略；可一键关闭后台运行的在线 Web，点「清理缓存」结束空闲后台插件进程，或查看内存读数。', '[data-guide-section="内存管理"]']),
  tools: guide('settings.tools', '工具',
    ['工具与统计', '打开截图、桌面小工具、待办或写作统计。', '[data-guide-section="工具与统计"]'],
    ['模板与导入', '使用笔记模板，或导入文件、文件夹和 ZIP。SQL 文件会保存为代码块。', '[data-guide-section="模板与导入"]'],
    ['使用指南', '查看操作说明和快捷键。', '[data-guide-section="帮助"]']),
  about: guide('settings.about', '关于与隐私',
    ['软件信息', '查看当前版本、平台、作者与当前仓库路径。', '[data-guide-section="关于 MarkVault"]'],
    ['手动更新', '默认关闭更新；填入作者提供的 HTTP(S) 链接后即可检查并一键热更新。', '[data-guide-section="软件更新"]'],
    ['隐私与断网', '开启严格离线模式拦截一切外网请求，或实时核验本次会话的外网审计日志。', '[data-guide-section="隐私与网络透明"]'])
}

export const INSIGHTS_GUIDES = {
  heatmap: guide('insights.heatmap', '写作热力图',
    ['活动统计', '查看不同日期的写作记录、连续天数和字数变化。', '[data-guide-target="insights-heatmap"]'],
    ['按日查看', '点击热力图中的日期查看相应的写作活动。', '[data-guide-target="insights-heatmap"]']),
  tasks: guide('insights.tasks', '笔记待办',
    ['跨笔记查找', '汇总笔记中的 Markdown 待办，搜索文字或筛选完成状态。', '[placeholder*="筛选笔记待办"]'],
    ['处理待办', '打开原笔记，勾选任务，或将任务转换为桌面提醒。', ['[aria-label="标为已完成"]', '[placeholder*="筛选笔记待办"]']])
}

export const MANAGEMENT_GUIDES = {
  memory: guide('management.memory', '内存管理',
    ['内存策略', '选择省内存、均衡或性能优先模式，控制空闲后台插件进程的回收节奏。', '[aria-label="内存策略"]'],
    ['结束后台进程与缓存', '有保活的在线 Web 运行时可一键关闭，点击「清理缓存」可销毁空闲后台插件窗口，也可按需查看进程工作集合计。', '[data-guide-target="memory-reading"]']),
  storage: guide('management.storage', '存储与健康',
    ['查看容量', '检查数据库、图片附件、Git 仓库与同步快照的占用。', ['[aria-label="仓库存储空间分布条"]', '[data-guide-target="storage-overview"]']],
    ['维护数据', '检查完整性、备份或清理冗余附件，根据结果执行相应操作。', '[data-guide-target="storage-actions"]']),
  insights: guide('management.insights', '写作与待办',
    ['写作趋势', '查看笔记数量、字数、写作热力图与文件夹分布。', '[data-guide-target="management-heatmap"]'],
    ['待办清单', '筛选跨笔记任务，打开原文或将待办转换为提醒。', '[placeholder*="筛选待办或笔记"]']),
  extensions: guide('management.extensions', '插件与同步',
    ['插件概况', '查看已安装、启用及常用插件，点击相应入口运行或管理。', '[data-guide-target="management-plugin-list"]'],
    ['同步状态', '查看远程仓库与同步情况，遇到异常时打开相关设置。', '[data-guide-target="management-sync"]'])
}

export const WIDGET_GUIDES = {
  reminderEditor: guide('widget.reminder', '小工具提醒设置',
    ['填写事项', '输入标题，按需选择「仅待办」「定时提醒」或「间隔提醒」。', '[aria-label="提醒标题"]'],
    ['时间与规则', '支持直接输入 930 / 1430 或自然语言，设置完毕后一次保存。', ['[role="tablist"]', '.mv-dialog-footer']]),
  tasks: guide('widget.tasks', '桌面待办',
    ['自然语言输入', '支持「5分钟后每隔1小时喝水」「工作日9点到18点每45分钟」「明早9点开会」等直接识别。', ['[aria-label="快速添加待办"]', '[aria-label="小工具页签"]']],
    ['迷你条与屏蔽来源', '缩成迷你条后可拖动停靠、双击还原；设置里可切换笔记待办同步范围，也可单篇一键屏蔽。', ['[aria-label="缩成迷你条"]', '[aria-label="小工具设置"]']]),
  memo: guide('widget.memo', '桌面闪念',
    ['记录灵感', '输入文字，可使用灵感、会议、进展等快捷前缀。', '[aria-label="记录闪念"]'],
    ['存入笔记', '保存后在当前笔记库中管理闪念记录。', ['[data-guide-target="save-memo"]', '[aria-label="记录闪念"]']]),
  focus: guide('widget.focus', '桌面专注',
    ['设置计时', '选择或自定义专注与休息时长，填写专注主题后可开始、暂停或重置。', '[aria-label="专注时长预设"]'],
    ['记录专注', '打开「结束后写入今日日记」，计时结束后保存专注记录。', '[aria-label="结束后写入今日日记"]']),
  settings: guide('widget.settings', '桌面小工具设置',
    ['窗口行为', '设置默认页签、失焦自动隐藏，或将小工具贴靠顶栏和托盘。', '[aria-label="默认打开页签"]'],
    ['提醒与快捷键', '选择通知方式，录制打开小工具的全局快捷键。', '[data-guide-target="widget-shortcut"]'])
}

export const PLUGIN_CENTER_GUIDES = {
  installed: guide('plugin-center.installed', '已安装插件',
    ['拖动排序、右键与批量管理', '直接拖动卡片调整顺序；右键可设快捷键、卸载或停用；点击「批量管理」或 Cmd/Ctrl+点击可多选批量操作。', ['.mv-plugin-card[data-plugin-id]', '[placeholder*="搜索插件"]']],
    ['本地包导入', '支持导入本地插件包、Boop 脚本或本地 .html 网页文件，也可打开插件目录查看或备份扩展脚本。', '[data-guide-target="local-plugin-install"]']),
  catalog: guide('plugin-center.catalog', '插件市场',
    ['优先搜索与筛选', '进入插件市场默认聚焦顶部搜索框，输入关键词即可即时查找，也可按分类快速筛选。', '[placeholder*="搜索插件"]'],
    ['安装与扩展来源', '点击卡片即可一键安装；需要通过 URL 安装或订阅插件源时，展开「链接安装 / 订阅源」即可。', ['[data-guide-target="catalog-url-toggle"]', '[placeholder*="搜索插件"]']]),
  create: guide('plugin-center.create', '新建与接入插件',
    ['AI 制作或手动接入', '默认可用对话让 AI 生成离线工具；点击顶部「手动导入 ▾」可切换接入在线 Web 网址、本地 HTML 文件或自定义文本转换插件。', ['[data-guide-target="plugin-create-types"]', '[data-guide-target="plugin-create-manual-menu"]']],
    ['配置并预览', '填写网址、选择或拖入本地 HTML 文件，或配置转换步骤，检查后即可一键安装并固定到工作台。', ['[data-guide-target="plugin-create-form"]', '[data-guide-target="plugin-create-manual-menu"]']])
}

// IDs follow the built-in manifests so usage remains consistent across entry points.
export const BUILTIN_PLUGIN_GUIDES: Record<string, PageGuideContent> = {
  'builtin.folder-search': guide('plugin.builtin.folder-search', '文件搜索',
    ['指定路径访问与进阶语法', '可直接输入路径（如 /path 或 ~/Downloads）或点「指定路径」列出全部文件，也支持 *.md、-node_modules、type:dir 与搜内容。', '[aria-label="搜索文件和文件夹"]'],
    ['快捷操作与对比', '选中结果按空格快速预览、双击或回车进入目录/打开文件、右键复制路径或定位；开启多选后可选中两个文件直接比对。', '[data-guide-target="folder-search-scope"]']),
  'builtin.disk-analyzer': guide('plugin.builtin.disk-analyzer', '磁盘空间分析',
    ['选择磁盘或目录扫描', '从磁盘概览选择卷或常用目录，也可直接拖入任意文件夹开始分析。', '[data-guide-target="disk-target-picker"]'],
    ['旭日图与矩形树图下钻', '点击扇区或双击色块下钻目录，切换视图查看文件分类与大文件排行。', '[data-guide-target="disk-view-switcher"]'],
    ['清理篮暂存与安全删除', '勾选或点击 + 将大文件/目录加入清理篮统一核对，支持安全移至废纸篓或彻底删除。', '[data-guide-target="disk-collector"]']),
  'builtin.json-workbench': guide('plugin.builtin.json-workbench', 'JSON 工具',
    ['快捷编辑与导航', '双击页签重命名、右键更多页签操作；拖动分栏线调宽并可双击复位；节点树里双击值可就地编辑。', ['[aria-label="新建 JSON 页签"]', '[aria-label="JSON 布局"]']],
    ['路径检索与草稿', '节点搜索支持按字段名、值或 $.a.b 路径定位；关闭窗口后多页签草稿自动保留。', ['[aria-label="节点搜索"]', '[data-guide-target="json-format"]']]),
  'builtin.sql-escape': guide('plugin.builtin.sql-escape', 'SQL IN / 列转义',
    ['导入数据列', '粘贴 Excel 单列或每行一个值，检测到多列时可以指定列。', '[placeholder*="粘贴数据列"]'],
    ['生成结果', '选择 SQL IN、WHERE IN、VALUES、JSON 数组等格式，可去重、排序并分批。', '.mv-plugin-toolbar'],
    ['反向与复制', '支持从已有列表还原原始数据列，可复制当前结果或插入笔记。', '.mv-plugin-pane-header:has(button)']),
  'builtin.dev-toolbox': guide('plugin.builtin.dev-toolbox', '开发工具箱',
    ['时间戳', '输入秒级、毫秒级时间戳或日期，查看相应的转换结果。', '[aria-label="开发工具箱功能切换"] [data-value="timestamp"]'],
    ['编解码', '支持 URL、Base64、Unicode、HTML、JWT 解码与 URL 参数处理。', '[aria-label="开发工具箱功能切换"] [data-value="codec"]'],
    ['正则与 Diff', '输入表达式提取或替换文本，使用 Diff 浏览两段文字的差异。', '[aria-label="开发工具箱功能切换"] [data-value="regex"]']),
  'builtin.screenshot-pin': guide('plugin.builtin.screenshot-pin', '截图与贴图',
    ['贴图隐藏手势', '贴屏图片支持滚轮缩放、Alt+滚轮调透明度、双击折叠为缩略图、右键快速保存或关闭。', '[data-guide-target="active-pins"]'],
    ['截图微调与直贴', '框选后可用方向键 1px 微调、双击选区直接复制、右键重新框选；侧栏右键截图图标可直达贴图管理。', '[data-guide-target="screen-capture-launch"]']),
  'builtin.api-client': guide('plugin.builtin.api-client', 'API 接口调试',
    ['配置请求', '选择 HTTP 方法并输入地址，在 Params、Headers、Auth、Body 设置请求。', '[aria-label="请求地址"]'],
    ['查看响应', '点击发送后查看状态码、耗时、响应头和响应正文。', '[data-guide-pane="响应"]'],
    ['复用请求', '使用多标签页、请求历史、环境变量和集合管理常用接口。', '[data-guide-target="api-collections"]']),
  'builtin.sql-workbench': guide('plugin.builtin.sql-workbench', 'SQL 工作台',
    ['格式化', '粘贴 SQL 并选择格式化或压缩，便于阅读和对比。', '[role="tablist"]'],
    ['批量生成', '从 JSON、CSV、TSV 或 Excel 导入数据，设置表名、字段和生成方式。', ['[data-guide-pane*="源数据"]', '[role="tablist"]']],
    ['参数还原', '输入包含 ? 或命名占位符的 SQL，通过表单、JSON 或 MyBatis 日志填入参数。', ['[data-guide-pane*="参数配置"]', '[role="tablist"]']]),
  'builtin.log-analyzer': guide('plugin.builtin.log-analyzer', '日志分析',
    ['加载日志', '粘贴日志文本，或拖入日志文件，支持级别和时间等解析。', ['[placeholder*="粘贴日志"]', '.mv-plugin-pane-header']],
    ['筛选搜索', '按日志级别、关键字、正则和排除条件定位记录。', ['[placeholder*="排除关键词"]', '.mv-plugin-toolbar']],
    ['异常汇总', '切换异常聚合查看相似错误，复制或导出筛选后的日志。', '[role="tablist"]']),
  'builtin.clipboard-history': guide('plugin.builtin.clipboard-history', '剪贴板历史',
    ['自动记录', '启用监听后查看近期复制的文字、图片与其他条目。', '[aria-label="剪贴板偏好与操作"]'],
    ['搜索与固定', '通过关键词和内容分类查找，固定经常重复使用的条目。', '[aria-label="搜索剪贴板"]'],
    ['再次使用', '选择条目可复制、粘贴或处理内容。快捷键可在其他应用中呼出历史。', ['[data-clip-id]', '.mv-plugin-statusbar']]),
  'builtin.data-converter': guide('plugin.builtin.data-converter', '万能数据转换',
    ['输入数据', '粘贴 JSON、YAML、XML、CSV 等内容，或导入 Excel 文件。', ['[data-guide-pane*="源数据"]', '.mv-plugin-pane-header']],
    ['转换格式', '选择源和目标格式，检查转换后的文本或表格。', '.mv-plugin-toolbar'],
    ['使用结果', '复制转换结果、导出文件，或保存到笔记。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.data-compare': guide('plugin.builtin.data-compare', '数据比对',
    ['准备新旧数据', '将两份 JSON、CSV、TSV 或 Excel 数据分别放入原数据和新数据区域。', ['[data-guide-pane*="原数据"]', '.mv-plugin-pane-header']],
    ['设置匹配规则', '通过主键或行号比较记录，可切换变更卡片与明细表格。', ['[placeholder*="id"]', '.mv-plugin-toolbar']],
    ['输出差异', '查看新增、删除、修改项，按需导出差异报告或 SQL。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.cron-tool': guide('plugin.builtin.cron-tool', 'Cron 表达式',
    ['编写表达式', '输入 Cron 表达式，使用常用预设或字段编辑器调整周期。', ['[placeholder*="Cron"]', '.mv-plugin-pane-header', '.mv-plugin-toolbar']],
    ['校验与预览', '检查语法和字段说明，查看后续执行时间。', ['[data-guide-pane*="执行"]', '.mv-plugin-pane-header', '.mv-plugin-toolbar']]),
  'builtin.ocr-tool': guide('plugin.builtin.ocr-tool', 'OCR 文字识别',
    ['准备图片', '粘贴、拖入或选择图片，通过裁剪和旋转调整待识别区域。', ['[data-guide-pane*="源图片工作区"]', '.mv-plugin-pane-header']],
    ['识别文字', '启动本地识别，可查看纯文本、Markdown 表格或表格视图。', ['[data-guide-pane*="识别结果"]', '.mv-plugin-toolbar']],
    ['整理结果', '修正识别文字，复制、导出或插入笔记。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.keep-awake': guide('plugin.builtin.keep-awake', '防止休眠',
    ['选择模式', '演示时保持亮屏，下载时允许熄屏。', '[data-guide-target="awake-mode"]'],
    ['设定时长', '选择倒计时或截止时刻后开启，也可从托盘停止。', '[data-guide-target="awake-duration"]']),
  'builtin.life-progress': guide('plugin.builtin.life-progress', '人生进度条',
    ['设置人生进度', '填写出生日期，选择预期寿命和工作时段。', '[data-guide-target="life-progress"]'],
    ['查看人生格子', '切换周历或月历，悬停查看里程碑。', '[data-guide-target="life-grid"]']),
  'builtin.text-card': guide('plugin.builtin.text-card', '文字卡片',
    ['编辑内容', '粘贴正文，可用标题、引用和列表排版。', '[data-guide-target="card-editor"]'],
    ['预览和导出', '选择比例与模板，多页卡片可打包导出。', '[data-guide-target="card-preview"]']),
  'builtin.screenshot-beautifier': guide('plugin.builtin.screenshot-beautifier', '截图美化',
    ['导入图片', '选择图片或粘贴截图，拖动滑块实时预览。', '[data-guide-target="beauty-input"]'],
    ['调整风格', '选择背景与外壳，保存为常用预设。', '[data-guide-target="beauty-style"]']),
  'builtin.smart-ledger': guide('plugin.builtin.smart-ledger', '智能记账',
    ['快速记账', '输入“昨天打车 68.5 微信 #出差”，按回车记账。', '[data-guide-target="ledger-input"]'],
    ['查看收支', '筛选流水，切换统计分析或导出月报。', '[data-guide-target="ledger-overview"]']),
  'builtin.universal-box': guide('plugin.builtin.universal-box', '万能收纳盒',
    ['整理素材', '新建盒子，将素材拖到目录分类。', '[data-guide-target="box-folders"]'],
    ['添加素材', '粘贴或拖入内容，右键卡片可发送到其他工具。', '[data-guide-target="box-items"]']),
  'builtin.sticky-notes': guide('plugin.builtin.sticky-notes', '桌面便签',
    ['新建便签', '选择纸张颜色，新便签会出现在当前屏幕。', '[data-guide-target="sticky-new"]'],
    ['管理桌面', '搜索、归档、找回或整齐排列便签。', '[data-guide-target="sticky-list"]']),
  'builtin.file-shelf': guide('plugin.builtin.file-shelf', '文件中转站',
    ['暂存文件', '将多个文件、文件夹或文字拖入中转站。', '[data-guide-target="shelf-list"]'],
    ['分组取用', '勾选后可一并拖出、复制或打包 ZIP。', '[data-guide-target="shelf-actions"]']),
  'builtin.screen-ruler': guide('plugin.builtin.screen-ruler', '屏幕标尺',
    ['选择测量方式', '在当前屏幕打开直尺，或冻结屏幕测量。', '[data-guide-target="ruler-start"]'],
    ['调整读数', '选择刻度单位和首选启动方式。', '[data-guide-target="ruler-settings"]']),
  'builtin.window-manager': guide('plugin.builtin.window-manager', '窗口管理',
    ['选择目标', '使用上个外部窗口，或在主窗口上试排。', '[data-guide-target="wm-target"]'],
    ['应用布局', '点选分屏比例，使用复原撤销上次变更。', '[data-guide-target="wm-layout"]']),
  'builtin.wifi-password': guide('plugin.builtin.wifi-password', 'Wi-Fi 密码',
    ['确认当前网络', '切换 Wi-Fi 后点刷新。若系统隐藏名称，可在 Wi-Fi 设置中确认当前连接。', '[data-guide-target="wifi-network"]'],
    ['在系统中查看', '按提示打开系统界面，选择当前网络，按系统要求验证身份后查看密码。', '[data-guide-target="wifi-viewer"]']),
  'builtin.qr-tool': guide('plugin.builtin.qr-tool', '二维码工具',
    ['生成二维码', '输入网址、文本、Wi-Fi、名片或联系方式，预览生成结果。', ['[placeholder*="输入网址"]', '[role="tablist"]']],
    ['识别图片', '切换识别页面，粘贴或导入已有二维码图片。', '[role="tablist"]'],
    ['输出图片', '调整二维码外观，将生成结果复制或保存为图片。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.diagram-tool': guide('plugin.builtin.diagram-tool', '流程图工具',
    ['绘制图表', '选择 Mermaid 模板，或直接在源码区编写流程图、时序图等。', ['[data-guide-pane*="Mermaid 源码"]', '.mv-plugin-pane-header']],
    ['交互预览', '查看实时画布，切换源码与分栏视图，拖动和缩放检查细节。', ['[data-guide-pane*="交互画布"]', '.mv-plugin-pane-header']],
    ['保存图表', '复制源码、导出渲染图片或将 Mermaid 内容插入笔记。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.command-library': guide('plugin.builtin.command-library', '命令收藏夹',
    ['双击快速复制', '左侧命令列表双击条目可直接复制命令，无需先点开右侧详情。', '[placeholder*="搜索命令"]'],
    ['参数占位模板', '命令中用 {{变量名}} 声明动态参数，右侧会自动生成填参表单并实时替换。', ['[placeholder*="补充命令用途"]', '.mv-plugin-toolbar', '.mv-plugin-pane-header']]),
  'builtin.document-diff': guide('plugin.builtin.document-diff', '文档对比',
    ['输入文档', '打开输入区，分别粘贴旧、新文本，或拖入 Word、Markdown、TXT 文件。', ['[placeholder*="粘贴原文档"]', '[data-guide-target="diff-inputs"]']],
    ['查看变更', '切换并排对比与统一视图，搜索差异内容，浏览新增和删除文字。', ['[placeholder*="搜索差异内容"]', '[role="tablist"]']],
    ['导出结果', '将差异报告复制、导出或写入笔记。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.password-crypto': guide('plugin.builtin.password-crypto', '密码与加解密',
    ['强密码与 ID', '选择字符组合、长度和数量生成随机密码或标识符。', '[role="tablist"]'],
    ['AES 加解密', '输入原文、密文和口令，使用本地加密或解密。', '[role="tablist"]'],
    ['哈希校验', '选择哈希或 HMAC 算法，比较计算结果。', '[role="tablist"]']),
  'builtin.color-studio': guide('plugin.builtin.color-studio', '配色与取色板',
    ['选择色值', '使用取色器或输入 HEX、RGB、HSL 色值进行转换。', '[aria-label="选择颜色"]'],
    ['配色检查', '生成色阶和渐变，检查前景与背景的对比度。', ['[title*="CSS 渐变"]', '.mv-plugin-pane-header', '.mv-plugin-toolbar']],
    ['复制结果', '复制单个色值、CSS 变量或渐变代码。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.text-studio': guide('plugin.builtin.text-studio', '文本批处理',
    ['清洗排序', '粘贴多行文本，去空行、去重、去首尾空格或排序。', '[role="tablist"]'],
    ['命名与提取', '转换大小写和命名风格，通过正则提取所需片段。', ['.mv-plugin-toolbar', '[role="tablist"]']],
    ['批量修改', '添加前后缀或批量替换，支持叠加多步操作并复制结果。', ['[data-guide-pane*="工作区文本"]', '[data-guide-target="workbench-actions"]']]),
  'builtin.calc-converter': guide('plugin.builtin.calc-converter', '计算与换算',
    ['草稿计算', '输入多行算式、变量或百分数，查看每一行计算结果。', ['[data-guide-pane*="多行算式"]', '[role="tablist"]']],
    ['进制和存储', '在常见进制和存储单位之间换算。', '[role="tablist"]'],
    ['日期与时区', '计算时间、日期间隔或不同地区对应的时间。', '[role="tablist"]']),
  'builtin.code-gen': guide('plugin.builtin.code-gen', 'JSON 转代码',
    ['输入 JSON', '粘贴示例对象或数组，工具会分析字段和类型。', ['textarea:not([readonly])', '.cm-content', '.mv-plugin-pane-header']],
    ['选择生成方式', '选择 Java、TypeScript、Go、DDL 或字段表，按需设置名称与选项。', '.mv-plugin-toolbar'],
    ['获取代码', '预览生成内容并复制、下载或插入笔记。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.image-studio': guide('plugin.builtin.image-studio', '图片压缩工坊',
    ['导入图片', '拖入、粘贴或选择需要处理的图片。', ['.mv-plugin-pane-header', '.mv-plugin-canvas button', '.mv-plugin-toolbar']],
    ['调整图像', '选择输出格式、质量与尺寸，可添加文字水印。', '.mv-plugin-toolbar'],
    ['保存结果', '对比处理前后的大小，复制或导出图片，也可生成 Base64。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.regex-lab': guide('plugin.builtin.regex-lab', '正则实验室',
    ['测试表达式', '输入表达式、标志和测试文本，查看匹配高亮。', '[placeholder*="输入正则表达式"]'],
    ['分组与替换', '查看匹配明细及捕获组，填写替换模板预览结果。', ['[data-guide-pane*="匹配明细"]', '.mv-plugin-pane-header']],
    ['复用规则', '从常用正则库选择模板并根据实际内容调整。', '.mv-plugin-toolbar']),
  'builtin.net-url-studio': guide('plugin.builtin.net-url-studio', '网络与链接',
    ['URL 参数', '粘贴带参数的地址，分别编辑协议、路径、参数和片段后复制新地址。', '[placeholder*="粘贴任意带参 URL"]'],
    ['CIDR 换算', '输入 CIDR 子网信息，查看网络地址与地址范围。', '[role="tablist"]'],
    ['速查', '查阅常见 HTTP 状态码和端口说明。', '[role="tablist"]']),
  'builtin.json-extract': guide('plugin.builtin.json-extract', 'JSON 批量取值',
    ['识别路径', '粘贴 JSON 对象或数组，选择自动发现的字段路径或填写路径。', '[placeholder*="粘贴任意 JSON"]'],
    ['批量提取', '查看匹配值，按需要输出逐行纯值、路径 JSON 或 CSV 表格。', ['.mv-plugin-toolbar', '[data-guide-target="workbench-actions"]']]),
  'builtin.table-paste': guide('plugin.builtin.table-paste', '表格快贴',
    ['粘贴表格', '从 Excel 复制单元格，或粘贴 CSV、TSV 文本。', ['[data-guide-pane="原始表格"]', '.mv-plugin-pane-header']],
    ['转换与对齐', '选择分隔方式、表头和列对齐，将内容转换为 Markdown、HTML、CSV 或 TSV。', '.mv-plugin-toolbar'],
    ['输出', '复制结果或插入笔记，便于继续整理资料。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.image-stitch': guide('plugin.builtin.image-stitch', '截图拼接',
    ['导入多图', '粘贴或拖入多个图片，调整顺序后拼接。', ['[data-guide-pane*="待拼接图片列表"]', '.mv-plugin-pane-header']],
    ['布局与背景', '选择长图、横排或两列网格，设置间距和背景。', '.mv-plugin-toolbar'],
    ['保存拼图', '预览最终图片，点击「复制图片」或「下载 PNG」。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.rich-paste': guide('plugin.builtin.rich-paste', '富文本转 MD',
    ['复制资料', '从网页、Word 等复制带格式的内容，粘贴到富文本输入区。', ['[data-guide-pane*="粘贴区"]', '.mv-plugin-pane-header']],
    ['转换整理', '查看转换出的 Markdown，根据需要清理正文。', ['[data-guide-pane*="Markdown 结果"]', '.mv-plugin-pane-header']],
    ['使用结果', '复制 Markdown，或插入、保存为笔记。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.text-redact': guide('plugin.builtin.text-redact', '文本脱敏',
    ['输入内容', '粘贴待处理的文本，选中需要识别的手机号、邮箱、证件号等类型。', ['textarea:not([readonly])', '.cm-content', '.mv-plugin-pane-header']],
    ['设置规则', '选择保留首尾或标签替换，也可指定自定义敏感词。', '.mv-plugin-toolbar'],
    ['核对结果', '查看脱敏预览与匹配统计，确认后复制处理后的文本。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.scratch-note': guide('plugin.builtin.scratch-note', '随手记',
    ['多页便签', '创建和切换临时便签，直接写下草稿或待办，内容自动保存。', ['[data-guide-pane*="便签列表"]', '.mv-plugin-pane-header']],
    ['管理便签', '重命名、整理或删除不再需要的临时记录。', ['.mv-plugin-toolbar', '.mv-plugin-pane-header']],
    ['转为笔记', '将有用内容复制、插入当前笔记或保存成正式笔记。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.text-count': guide('plugin.builtin.text-count', '字数统计',
    ['输入正文', '粘贴要统计的文章、文档或多行文字。', ['[data-guide-pane*="待统计文本"]', '.mv-plugin-pane-header']],
    ['查看统计', '检查汉字、英文词数、字符、行数、字节数和预计阅读时长。', ['[data-guide-pane*="统计"]', '.mv-plugin-toolbar', '.mv-plugin-pane-header']],
    ['整理报告', '查看高频词，复制或输出字数统计报告。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.list-reconcile': guide('plugin.builtin.list-reconcile', '清单核对',
    ['输入两份列表', '分别粘贴清单 A 和 B，每行一个值，也支持从 Excel 单列复制。', ['[data-guide-pane*="清单 A"]', '.mv-plugin-pane-header']],
    ['筛查差异', '查看仅 A、仅 B、共有、重复项和出现次数差异。', '[data-guide-pane="核对结果"]'],
    ['保存报告', '切换完整报告并复制或导出结果。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.amount-tax': guide('plugin.builtin.amount-tax', '金额与税率',
    ['单笔换算', '输入含税或未税金额并选择税率，查看未税金额、税额和含税金额。', ['[placeholder*="11,300.00"]', '[role="tablist"]']],
    ['批量汇总', '按行输入多笔金额计算合计，查看人民币大写并复制结果。', '[role="tablist"]']),
  'builtin.file-hash': guide('plugin.builtin.file-hash', '文件校验',
    ['选择文件', '选择或拖入文件，计算 SHA-256、SHA-512 或 MD5 校验值。', ['.mv-plugin-toolbar', '.mv-plugin-pane-header']],
    ['验证文件', '粘贴已知校验值，查看是否一致。', ['[placeholder="输入预期校验值"]', '.mv-plugin-toolbar']],
    ['输出报告', '复制单项校验值或完整校验报告。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.pomodoro-focus': guide('plugin.builtin.pomodoro-focus', '番茄专注',
    ['选择计时器', '切换番茄钟、倒计时或秒表，设置专注/休息时长和主题。', '[role="tablist"]'],
    ['开始计时', '启动、暂停、继续或重置，按计时状态安排工作。', ['[placeholder*="写下此刻"]', '.mv-plugin-toolbar', '[role="tablist"]']],
    ['查看复盘', '查看今日计时记录并生成专注报告。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-toolbar']]),
  'builtin.chinese-typography': guide('plugin.builtin.chinese-typography', '中文排版与简繁',
    ['输入正文', '粘贴需要整理的中文或中英混排文字。', ['textarea:not([readonly])', '.cm-content', '.mv-plugin-pane-header']],
    ['选择操作', '规范中英文间距和标点，清理空行，或进行简繁转换。', '.mv-plugin-toolbar'],
    ['使用结果', '核对排版后的文字并复制或插入笔记。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']]),
  'builtin.link-extract': guide('plugin.builtin.link-extract', '链接提取',
    ['提取来源', '粘贴包含链接的文档、Markdown 或普通文字。', ['[data-guide-pane*="原文"]', '.mv-plugin-pane-header']],
    ['选择输出', '按需要保留链接标题并去重，输出 Markdown 或纯网址列表。', '.mv-plugin-toolbar']),
  'builtin.task-filter': guide('plugin.builtin.task-filter', '待办筛选',
    ['输入清单', '粘贴带复选框的 Markdown 文本，自动识别待办。', ['[data-guide-pane*="原文"]', '.mv-plugin-pane-header']],
    ['筛选状态', '选择全部、待完成或已完成，输出筛选后的独立清单。', '.mv-plugin-toolbar']),
  'builtin.jwt-inspector': guide('plugin.builtin.jwt-inspector', 'JWT 令牌解析',
    ['解析令牌', '粘贴 JWT，查看 Header 和 Payload 的字段与声明。', '[placeholder*="粘贴 JWT"]'],
    ['有效期与验签', '查看签发、过期等时间信息。可对 HS256 令牌进行本地验签。', ['[data-guide-pane*="解析详情"]', '.mv-plugin-toolbar']]),
  'builtin.uuid-mock': guide('plugin.builtin.uuid-mock', '编号与测试数据生成',
    ['设置类型', '选择 UUID、NanoID、业务单号或模拟用户、订单数据，指定生成数量。', '.mv-plugin-toolbar'],
    ['配置字段', '按需填写单据前缀、表名等生成选项。', ['[placeholder*="SO2026"]', '.mv-plugin-toolbar']],
    ['使用数据', '选择逐行、JSON 或 CSV 格式输出，用于测试和资料整理。', ['[data-guide-target="workbench-actions"]', '.mv-plugin-statusbar']])
}

export function getPluginPageGuide(id: string, title: string, manifest?: PluginManifest): PageGuideContent {
  if (id === 'center' || id === '__plugin-center__') return PLUGIN_CENTER_GUIDES.installed
  const builtinId = id === 'builtin.screenshot-pin:manager' ? 'builtin.screenshot-pin' : id
  if (Object.hasOwn(BUILTIN_PLUGIN_GUIDES, builtinId)) return BUILTIN_PLUGIN_GUIDES[builtinId]

  const description = manifest?.description?.trim()
  const introduction: PageGuideContent['items'] = description ? [['工具用途', description, '.mv-dialog-heading h3']] : []
  if (manifest?.kind === 'web-tool') {
    const isLocalHtml = isLocalHtmlFileUrl(manifest.webUrl)
    return guide(`plugin.${id}`, title, ...introduction,
      ['打开网页', isLocalHtml
        ? '直接加载本机 HTML 与同目录资源，离线照常可用；默认点 × 立即释放内存，点击闪电图标可开启后台保活，按 ⌘⇧W 随时彻底关闭。'
        : '支持点击钥匙图标记忆并自动填充登录账号密码（系统钥匙串加密）；默认点 × 立即释放内存，点击闪电图标可开启后台保活，按 ⌘⇧W 随时彻底关闭。',
      '[data-guide-target="web-tool-navigation"]'],
      ['切换工具', '使用顶部插件切换器打开其他工具，或将窗口置顶方便对照。', '.mv-plugin-switcher'])
  }
  return guide(`plugin.${id}`, title, ...introduction,
    ['输入与运行', '粘贴需要处理的内容，查看实时输出。脚本插件也可以手动重新运行。', '[placeholder*="输入或粘贴文本"]'],
    ['使用输出', '根据插件提供的操作复制结果、插入笔记或保存为新笔记。', '[data-guide-target="transform-output"]'])
}

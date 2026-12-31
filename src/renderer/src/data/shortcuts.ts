// 应用内的命令匹配和按键展示共用这份定义。
export const SHORTCUT_GROUPS = ['工作区', '编辑器', '列表', '标签页', '插件', '小工具'] as const
type ShortcutGroup = typeof SHORTCUT_GROUPS[number]

const IS_WIN_RENDERER =
  typeof navigator !== 'undefined' && /Win/i.test(navigator.platform || navigator.userAgent || '')

export const SHORTCUTS = [
  { id: 'home', label: '首页', keys: 'Mod+0', group: '工作区' },
  { id: 'search', label: '命令面板', keys: 'Mod+K', group: '工作区' },
  { id: 'newNote', label: '新建笔记', keys: 'Mod+N', group: '工作区' },
  { id: 'zoomReset', label: '实际大小', keys: 'Mod+Shift+0', group: '工作区' },
  { id: 'settings', label: '设置', keys: 'Mod+,', group: '工作区' },
  { id: 'daily', label: '今日日记', keys: 'Mod+Shift+D', group: '工作区' },
  { id: 'sync', label: '立即同步', keys: 'Mod+Shift+S', group: '工作区' },
  { id: 'reminders', label: '日程提醒', keys: 'Mod+Alt+D', group: '工作区' },
  { id: 'templates', label: '模板库', keys: 'Mod+Alt+T', group: '工作区' },
  {
    id: 'widget',
    label: '桌面小工具',
    keys: IS_WIN_RENDERER ? 'Control+Alt+Space' : 'Alt+Shift+Space',
    group: '工作区'
  },
  {
    id: 'screenshotPin',
    label: '区域截图（标注 / 贴屏）',
    keys: IS_WIN_RENDERER ? 'Control+Alt+A' : 'Alt+Shift+A',
    group: '工作区'
  },
  { id: 'plugins', label: '插件中心', keys: 'Mod+Shift+P', group: '工作区' },
  { id: 'shortcuts', label: '快捷键速查', keys: 'Mod+/', group: '工作区' },
  { id: 'ai', label: 'AI 行内写作 / 助手', keys: 'Mod+J', group: '编辑器' },
  { id: 'aiSidebar', label: 'AI 侧栏助手', keys: 'Mod+Shift+J', group: '编辑器' },
  { id: 'inspector', label: '显示 / 隐藏检查器', keys: 'Mod+Alt+I', group: '编辑器' },
  { id: 'escapeFocus', label: '退出专注模式', keys: 'Escape', group: '编辑器' },
  { id: 'focus', label: '进入 / 退出专注模式', keys: 'Mod+Shift+Enter', group: '编辑器' },
  { id: 'write', label: '写作模式', keys: 'Mod+1', group: '编辑器' },
  { id: 'source', label: '源码模式', keys: 'Mod+2', group: '编辑器' },
  { id: 'read', label: '阅读模式', keys: 'Mod+3', group: '编辑器' },
  { id: 'find', label: '查找正文', keys: 'Mod+F', group: '编辑器' },
  { id: 'replace', label: '页内查找并替换', keys: 'Mod+Alt+F', group: '编辑器' },
  { id: 'undo', label: '撤销', keys: 'Mod+Z', group: '编辑器' },
  { id: 'redo', label: '重做', keys: 'Mod+Shift+Z', group: '编辑器' },
  { id: 'bold', label: '加粗', keys: 'Mod+B', group: '编辑器' },
  { id: 'italic', label: '斜体', keys: 'Mod+I', group: '编辑器' },
  { id: 'inlineCode', label: '行内代码', keys: 'Mod+E', group: '编辑器' },
  { id: 'codeBlock', label: '插入代码块', keys: 'Mod+Shift+C', group: '编辑器' },
  { id: 'link', label: '插入 / 编辑超链接', keys: 'Mod+Shift+K', group: '编辑器' },
  { id: 'highlight', label: '高亮文字', keys: 'Mod+Shift+H', group: '编辑器' },
  { id: 'strike', label: '删除线', keys: 'Mod+Shift+X', group: '编辑器' },
  { id: 'clearFormat', label: '清除选中格式', keys: 'Mod+Shift+\\', group: '编辑器' },
  { id: 'task', label: '插入待办清单', keys: 'Mod+L', group: '编辑器' },
  { id: 'moveBlockUp', label: '上移当前块', keys: 'Mod+Shift+↑', group: '编辑器' },
  { id: 'moveBlockDown', label: '下移当前块', keys: 'Mod+Shift+↓', group: '编辑器' },
  { id: 'list', label: '收起 / 展开笔记列表', keys: 'Mod+\\', group: '列表' },
  { id: 'listAll', label: '选中当前列表', keys: 'Mod+A', group: '列表' },
  { id: 'listPin', label: '固定笔记', keys: 'P', group: '列表' },
  { id: 'listFavorite', label: '收藏笔记', keys: 'S', group: '列表' },
  { id: 'listOpen', label: '打开并聚焦编辑器', keys: 'Enter', group: '列表' },
  { id: 'listPeek', label: '打开并保留列表焦点', keys: 'Space', group: '列表' },
  { id: 'listDelete', label: '移到废纸篓', keys: 'Backspace', group: '列表' },
  { id: 'listUndo', label: '撤销列表操作', keys: 'Mod+Z', group: '列表' },
  { id: 'contextMenu', label: '打开右键菜单', keys: 'Shift+F10', group: '列表' },
  { id: 'openInTab', label: '在新标签页打开', keys: 'Mod+Enter', group: '标签页' },
  { id: 'tabReopen', label: '重新打开已关闭标签页', keys: 'Mod+Shift+T', group: '标签页' },
  { id: 'tabCycleReverse', label: '反向循环切换标签页', keys: 'Ctrl+Shift+Tab', group: '标签页' },
  { id: 'tabCycle', label: '循环切换标签页', keys: 'Ctrl+Tab', group: '标签页' },
  { id: 'tabPrev', label: '左边的标签页', keys: 'Mod+Shift+[', group: '标签页' },
  { id: 'tabNext', label: '右边的标签页', keys: 'Mod+Shift+]', group: '标签页' },
  { id: 'tabClose', label: '关闭当前标签页', keys: 'Mod+W', group: '标签页' },
  { id: 'back', label: '后退', keys: 'Mod+[', group: '标签页' },
  { id: 'forward', label: '前进', keys: 'Mod+]', group: '标签页' },
  { id: 'json', label: 'JSON 工具', keys: 'Mod+Alt+J', group: '插件' },
  { id: 'sql', label: 'SQL 工具', keys: 'Mod+Shift+E', group: '插件' },
  { id: 'toolbox', label: '开发工具箱', keys: 'Mod+Shift+U', group: '插件' },
  { id: 'screenshot', label: '截图与贴图', keys: 'Mod+Shift+A', group: '插件' },
  { id: 'pluginMax', label: '最大化工作台', keys: 'Mod+Shift+M', group: '插件' },
  { id: 'pluginRun', label: '执行主操作', keys: 'Mod+Enter', group: '插件' },
  { id: 'widgetTodo', label: '切换到待办', keys: 'Mod+1', group: '小工具' },
  { id: 'widgetMemo', label: '切换到闪念', keys: 'Mod+2', group: '小工具' },
  { id: 'widgetTimer', label: '切换到专注', keys: 'Mod+3', group: '小工具' },
  { id: 'widgetAdd', label: '聚焦待办输入框', keys: 'Mod+N', group: '小工具' },
  { id: 'widgetEscape', label: '返回 / 隐藏小工具', keys: 'Escape', group: '小工具' },
  { id: 'widgetMini', label: '切换迷你条', keys: 'Mod+Shift+M', group: '小工具' },
  { id: 'widgetPin', label: '切换置顶', keys: 'Mod+Shift+P', group: '小工具' },
  { id: 'widgetFocus', label: '开始 / 暂停专注', keys: 'Space', group: '小工具' }
] as const satisfies readonly { id: string; label: string; keys: string; group: ShortcutGroup }[]

export type ShortcutId = typeof SHORTCUTS[number]['id']
const SHORTCUT_MAP = new Map<ShortcutId, string>(SHORTCUTS.map((item) => [item.id, item.keys]))
export const shortcut = (id: ShortcutId) => SHORTCUT_MAP.get(id)!

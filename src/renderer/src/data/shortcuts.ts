export const SHORTCUT_GROUPS = ['全局', '编辑器', '列表', '标签页'] as const
type ShortcutGroup = typeof SHORTCUT_GROUPS[number]

export const SHORTCUTS = [
  { id: 'home', label: '首页', keys: 'Mod+0', group: '全局' },
  { id: 'search', label: '命令面板', keys: 'Mod+K', group: '全局' },
  { id: 'newNote', label: '新建笔记', keys: 'Mod+N', group: '全局' },
  { id: 'settings', label: '偏好设置', keys: 'Mod+,', group: '全局' },
  { id: 'daily', label: '今日日记', keys: 'Mod+Shift+D', group: '全局' },
  { id: 'sync', label: '立即同步', keys: 'Mod+Shift+S', group: '全局' },
  { id: 'templates', label: '模板库', keys: 'Mod+Shift+T', group: '全局' },
  { id: 'plugins', label: '插件中心', keys: 'Mod+Shift+P', group: '全局' },
  { id: 'shortcuts', label: '快捷键速查', keys: 'Mod+/', group: '全局' },
  { id: 'ai', label: '检查器 · AI', keys: 'Mod+J', group: '编辑器' },
  { id: 'inspector', label: '显示 / 隐藏检查器', keys: 'Mod+Alt+I', group: '编辑器' },
  { id: 'focus', label: '进入 / 退出专注模式', keys: 'Mod+Shift+Enter', group: '编辑器' },
  { id: 'write', label: '写作模式', keys: 'Mod+1', group: '编辑器' },
  { id: 'source', label: '源码模式', keys: 'Mod+2', group: '编辑器' },
  { id: 'read', label: '阅读模式', keys: 'Mod+3', group: '编辑器' },
  { id: 'find', label: '查找正文', keys: 'Mod+F', group: '编辑器' },
  { id: 'moveBlockUp', label: '上移当前块', keys: 'Mod+Shift+↑', group: '编辑器' },
  { id: 'moveBlockDown', label: '下移当前块', keys: 'Mod+Shift+↓', group: '编辑器' },
  { id: 'list', label: '收起 / 展开笔记列表', keys: 'Mod+\\', group: '列表' },
  { id: 'listAll', label: '选中当前列表', keys: 'Mod+A', group: '列表' },
  { id: 'listOpen', label: '打开并聚焦编辑器', keys: 'Enter', group: '列表' },
  { id: 'listPeek', label: '打开并保留列表焦点', keys: 'Space', group: '列表' },
  { id: 'listDelete', label: '移到废纸篓', keys: 'Backspace', group: '列表' },
  { id: 'tabCycle', label: '循环切换标签页', keys: 'Ctrl+Tab', group: '标签页' },
  { id: 'tabPrev', label: '左边的标签页', keys: 'Mod+Shift+[', group: '标签页' },
  { id: 'tabNext', label: '右边的标签页', keys: 'Mod+Shift+]', group: '标签页' },
  { id: 'tabClose', label: '关闭当前标签页', keys: 'Mod+W', group: '标签页' },
  { id: 'back', label: '后退', keys: 'Mod+[', group: '标签页' },
  { id: 'forward', label: '前进', keys: 'Mod+]', group: '标签页' }
] as const satisfies readonly { id: string; label: string; keys: string; group: ShortcutGroup }[]

export const shortcut = (id: typeof SHORTCUTS[number]['id']) => SHORTCUTS.find((item) => item.id === id)!.keys

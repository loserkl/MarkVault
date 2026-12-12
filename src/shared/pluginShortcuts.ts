// 内置工具沿用原有快捷键 ID，自定义插件使用各自的 ID。
import type { BuiltinGlobalShortcutId, GlobalShortcutId, PluginGlobalShortcutId } from './types'

const builtinIds = new Map<string, BuiltinGlobalShortcutId>([
  ['builtin.json-workbench', 'openJsonTool'],
  ['builtin.sql-escape', 'openSqlTool'],
  ['builtin.dev-toolbox', 'openDevToolbox'],
  ['builtin.screenshot-pin', 'screenshotCapture'],
  ['builtin.clipboard-history', 'openClipboardHistory']
])

export function pluginShortcutId(pluginId: string): GlobalShortcutId {
  return builtinIds.get(pluginId) ?? `plugin:${pluginId}`
}

export function isPluginShortcutId(id: string): id is PluginGlobalShortcutId {
  return /^plugin:[a-zA-Z0-9._-]{2,64}$/.test(id)
}

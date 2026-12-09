import type { ReactNode } from 'react'
import type { InstalledPluginRecord } from '@shared/types'
import { Button, PluginSheet } from '../../ui'
import { PluginQuickSwitcher } from '../PluginQuickSwitcher'

export interface WorkbenchToolProps {
  pluginId: string
  plugins: InstalledPluginRecord[]
  hasActiveNote: boolean
  onClose: () => void
  onSwitchPlugin: (id: string) => void
  onOpenPluginCenter: () => void
  onInsertToNote: (text: string) => void
  onCreateNoteWithText: (title: string, text: string) => void
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void
}

export function WorkbenchLayout({ pluginId, title, plugins, onClose, onSwitchPlugin, onOpenPluginCenter, children, actions }: {
  pluginId: string
  title: string
  plugins: InstalledPluginRecord[]
  onClose: () => void
  onSwitchPlugin: (id: string) => void
  onOpenPluginCenter: () => void
  children: ReactNode
  actions?: ReactNode
}) {
  return (
    <PluginSheet pluginId={pluginId} open title={title} onClose={onClose} headerExtra={
      <PluginQuickSwitcher plugins={plugins} activeId={pluginId} onSwitchPlugin={onSwitchPlugin} onOpenPluginCenter={onOpenPluginCenter} />
    }>
      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 flex flex-col gap-3">{children}</div>
      {actions && <div className="shrink-0 border-t border-separator px-4 py-2 flex flex-wrap gap-2 items-center justify-end">{actions}</div>}
    </PluginSheet>
  )
}

export const workbenchEditorClass = 'min-h-36 min-w-0 w-full flex-1 resize-y rounded-lg bg-window border border-separator-strong p-3 text-body font-mono leading-relaxed text-primary focus:outline-none focus:ring-2 focus:ring-accent/30 select-text'

function resultForNote(text: string, pluginId: string): string {
  const languages: Record<string, string> = {
    'builtin.sql-workbench': 'sql',
    'builtin.api-client': 'text',
    'builtin.log-analyzer': 'text',
    'builtin.data-converter': 'text',
    'builtin.data-compare': 'json',
    'builtin.cron-tool': 'text',
    'builtin.command-library': 'text',
    'builtin.document-diff': 'diff'
  }
  const language = languages[pluginId]
  if (!language) return text
  let backticks = 2
  let tildes = 2
  for (const match of text.matchAll(/`{3,}/g)) backticks = Math.max(backticks, match[0].length)
  for (const match of text.matchAll(/~{3,}/g)) tildes = Math.max(tildes, match[0].length)
  const fence = backticks <= tildes ? '`'.repeat(backticks + 1) : '~'.repeat(tildes + 1)
  return fence + language + '\n' + text + '\n' + fence
}

export function TextResultActions({ text, title, tool }: { text: string; title: string; tool: WorkbenchToolProps }) {
  return <>
    <Button disabled={!text} onClick={() => void navigator.clipboard.writeText(text).then(() => tool.onToast('已复制', 'success'), () => tool.onToast('复制失败', 'error'))}>复制结果</Button>
    <Button disabled={!text || !tool.hasActiveNote} onClick={() => tool.onInsertToNote(resultForNote(text, tool.pluginId))}>插入当前笔记</Button>
    <Button variant="primary" disabled={!text || !tool.hasActiveNote} onClick={() => tool.onCreateNoteWithText(title, resultForNote(text, tool.pluginId))}>另存笔记</Button>
  </>
}

export function downloadLocalFile(data: Blob, fileName: string) {
  const url = URL.createObjectURL(data)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

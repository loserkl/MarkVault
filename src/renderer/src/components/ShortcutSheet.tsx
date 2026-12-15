// 速查页分别读取应用内按键和主进程注册的系统快捷键。
import { PAGE_GUIDES } from '../data/pageGuides'
import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { GlobalShortcutsState } from '@shared/types'
import { SHORTCUT_GROUPS, SHORTCUTS } from '../data/shortcuts'
import { Button, Kbd, SearchField, Sheet, formatShortcut } from '../ui'
import { GlobalShortcutsPanel, useGlobalShortcuts } from './GlobalShortcutsPanel'

const SYSTEM_GLOBAL_IDS = new Set(['widget', 'screenshotPin'])

export function ShortcutList({
  globalShortcuts,
  onGlobalShortcutsChange,
  searchable = false,
  onToast,
  onOpenSettings
}: {
  globalShortcuts: GlobalShortcutsState | null | undefined
  onGlobalShortcutsChange: (state: GlobalShortcutsState) => void
  searchable?: boolean
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
  onOpenSettings?: () => void
}) {
  const [query, setQuery] = useState('')

  // 两段列表一起显示，防止全局快捷键加载后把已显示的行推走。
  if (globalShortcuts === undefined) {
    return <p role="status" className="py-2 text-footnote text-tertiary">正在读取快捷键…</p>
  }

  const normalized = query.trim().toLocaleLowerCase()
  const entries = SHORTCUTS.filter(
    ({ id, label, keys }) =>
      !SYSTEM_GLOBAL_IDS.has(id) &&
      [label, keys, formatShortcut(keys)].some((value) =>
        value.toLocaleLowerCase().includes(normalized)
      )
  )
  return (
    <>
      {searchable && (
        <div className="mb-5">
          <SearchField
            controlSize="sm"
            aria-label="搜索快捷键"
            placeholder="搜索全局或应用内快捷键"
            value={query}
            onValueChange={setQuery}
          />
        </div>
      )}
      {globalShortcuts && (
        <GlobalShortcutsPanel
          state={globalShortcuts}
          onStateChange={onGlobalShortcutsChange}
          compact={!searchable}
          query={query}
          onToast={onToast}
          onOpenSettings={onOpenSettings}
        />
      )}
      <div data-guide-target="local-shortcuts" className="mb-2.5 px-1 flex items-center justify-between gap-2">
        <h3 className="text-caption font-semibold text-secondary tracking-wide">
          应用内快捷键
        </h3>
      </div>
      <div className={searchable ? 'grid gap-4 mv-sheet-grid-2' : 'grid gap-4 mv-sheet-grid-3'}>
        {SHORTCUT_GROUPS.map((group) => {
          const items = entries.filter((item) => item.group === group)
          if (!items.length) return null
          return (
            <section key={group} className="space-y-1.5">
              <h4 className="px-1 text-caption font-medium text-tertiary">{group}</h4>
              <dl className="mv-settings-group overflow-hidden">
                {items.map((item) => (
                  <div key={item.id} className="flex min-h-9 items-center justify-between gap-3 px-3.5 py-2 text-footnote">
                    <dt className="text-primary">{item.label}</dt>
                    <dd className="shrink-0"><Kbd keys={item.keys} /></dd>
                  </div>
                ))}
              </dl>
            </section>
          )
        })}
      </div>
      {!entries.length && normalized && (
        <p className="mt-2 text-body text-tertiary">没有找到匹配的应用内快捷键</p>
      )}
    </>
  )
}

export function ShortcutSheet({
  open,
  onClose,
  onHelp,
  onOpenSettings
}: {
  open: boolean
  onClose: () => void
  onHelp: () => void
  onOpenSettings?: () => void
}) {
  const [globalShortcuts, setGlobalShortcuts] = useGlobalShortcuts(open)
  return (
    <Sheet
      open={open}
      title="快捷键速查"
      pageGuide={globalShortcuts !== undefined ? PAGE_GUIDES.shortcuts : undefined}
      size="lg"
      onClose={onClose}
      headerExtra={
        <Button variant="plain" size="sm" onClick={onHelp}>
          完整使用指南 <ArrowRight size={14} strokeWidth={1.75} />
        </Button>
      }
    >
      <div className="min-h-0 overflow-y-auto p-5">
        <ShortcutList
          globalShortcuts={globalShortcuts}
          onGlobalShortcutsChange={setGlobalShortcuts}
          onOpenSettings={onOpenSettings}
        />
      </div>
    </Sheet>
  )
}

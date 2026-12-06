import { useState } from 'react'
import { ArrowRight, Search } from 'lucide-react'
import { SHORTCUT_GROUPS, SHORTCUTS } from '../data/shortcuts'
import { Button, Kbd, Sheet, formatShortcut } from '../ui'

export function ShortcutList({ searchable = false }: { searchable?: boolean }) {
  const [query, setQuery] = useState('')
  const normalized = query.trim().toLocaleLowerCase()
  const entries = SHORTCUTS.filter(({ label, keys }) =>
    [label, keys, formatShortcut(keys)].some((value) => value.toLocaleLowerCase().includes(normalized))
  )
  return (
    <>
      {searchable && (
        <label className="mb-4 flex h-9 items-center gap-2 rounded-lg bg-subtle px-3 text-tertiary focus-within:ring-2 focus-within:ring-accent">
          <Search size={15} />
          <input className="w-full bg-transparent text-body text-primary outline-none" aria-label="搜索快捷键" placeholder="搜索快捷键" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
      )}
      <div className={searchable ? 'space-y-4' : 'grid gap-4 sm:grid-cols-3'}>
        {SHORTCUT_GROUPS.map((group) => {
          const items = entries.filter((item) => item.group === group)
          if (!items.length) return null
          return (
            <section key={group}>
              <h3 className="mb-1 text-caption font-semibold text-tertiary">{group}</h3>
              <dl className="mv-card divide-y divide-separator px-3">
                {items.map((item) => (
                  <div key={item.id} className="flex min-h-8 items-center justify-between gap-2 py-1 text-footnote">
                    <dt>{item.label}</dt>
                    <dd className="shrink-0"><Kbd keys={item.keys} /></dd>
                  </div>
                ))}
              </dl>
            </section>
          )
        })}
      </div>
      {!entries.length && <p className="text-body text-tertiary">没有找到匹配的快捷键</p>}
      {searchable && <p className="mt-4 text-caption text-tertiary">自定义快捷键将在后续版本支持</p>}
    </>
  )
}

export function ShortcutSheet({ open, onClose, onHelp }: {
  open: boolean
  onClose: () => void
  onHelp: () => void
}) {
  return (
    <Sheet open={open} title="快捷键速查" widthClass="max-w-[720px]" onClose={onClose}
      headerExtra={<Button variant="plain" size="sm" onClick={onHelp}>完整使用指南 <ArrowRight size={14} /></Button>}>
      <div className="min-h-0 overflow-y-auto p-5"><ShortcutList /></div>
    </Sheet>
  )
}

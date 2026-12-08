import React, { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { type SlashMetadata, groupSlashCommands, slashHints } from './slashCommands'
import { getPref } from '../../utils/prefs'
import type { SlashMenuState } from './useCodeMirror'

interface SlashMenuProps<T extends SlashMetadata> {
  menu: SlashMenuState | null
  groups: Array<{ title: string; commands: T[] }>
  onSelect: (cmd: T) => void
  onHoverIdx: (idx: number) => void
  renderIcon: (cmd: T) => React.ReactNode
  menuRef?: React.Ref<HTMLDivElement>
}

export function SlashMenu<T extends SlashMetadata>({ menu, groups, onSelect, onHoverIdx, renderIcon, menuRef }: SlashMenuProps<T>) {
  const activeRef = useRef<HTMLButtonElement | null>(null)
  const elRef = useRef<HTMLDivElement | null>(null)
  const setCombinedRef = useCallback(
    (node: HTMLDivElement | null) => {
      elRef.current = node
      if (typeof menuRef === 'function') menuRef(node)
      else if (menuRef && 'current' in menuRef) (menuRef as React.MutableRefObject<HTMLDivElement | null>).current = node
    },
    [menuRef]
  )
  const items = groups.flatMap((group) => group.commands)
  const activeIdx = menu ? Math.min(menu.activeIdx, items.length - 1) : -1
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' })
  }, [activeIdx])
  // Measure actual rendered height/width before paint so the menu never covers the caret or floats in mid-air
  useLayoutEffect(() => {
    const el = elRef.current
    if (!menu || !el) return
    const margin = 8
    const width = el.offsetWidth || 320
    const height = el.offsetHeight || 280
    const left = Math.round(Math.max(margin, Math.min(menu.x, window.innerWidth - width - margin)))
    let top: number
    if (menu.anchorTop !== undefined && menu.anchorBottom !== undefined) {
      const spaceBelow = window.innerHeight - menu.anchorBottom - margin
      const spaceAbove = menu.anchorTop - margin
      if (spaceBelow >= height + 6 || spaceBelow >= spaceAbove) {
        top = Math.min(window.innerHeight - height - margin, menu.anchorBottom + 6)
      } else {
        top = Math.max(margin, menu.anchorTop - height - 6)
      }
    } else {
      top = Math.max(margin, Math.min(menu.y, window.innerHeight - height - margin))
    }
    el.style.left = `${left}px`
    el.style.top = `${Math.round(Math.max(margin, top))}px`
    el.style.visibility = 'visible'
  }, [menu, items.length])
  if (!menu) return null
  let index = -1
  return createPortal(
    <div ref={setCombinedRef} role="listbox" aria-label="插入内容块" style={{
      left: Math.max(8, Math.min(menu.x, window.innerWidth - 328)),
      top: Math.max(8, Math.min(menu.y, window.innerHeight - 385)),
      visibility: 'hidden'
    }}
      onMouseDown={(event) => { event.preventDefault(); event.stopPropagation() }} onClick={(event) => event.stopPropagation()}
      className="mv-slash-menu fixed z-editor-popover max-h-[380px] w-[320px] max-w-[calc(100vw-16px)] overflow-y-auto mv-thin-scroll rounded-xl mv-glass border border-separator-strong p-1.5 mv-animate-in">
      {!items.length && <div className="px-3 py-4 text-body text-tertiary">没有匹配的命令</div>}
      {groups.map((group) => <section key={group.title}>
        <h3 className="px-2 pb-1 pt-2 text-caption font-semibold text-tertiary">{group.title}</h3>
        {group.commands.map((cmd) => {
          const idx = ++index
          const active = idx === activeIdx
          return <button key={cmd.id} ref={active ? activeRef : null} type="button" role="option" aria-selected={active} data-active={active}
            onClick={() => onSelect(cmd)} onMouseEnter={() => onHoverIdx(idx)} className="mv-palette-row flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left">
            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${active ? 'bg-accent-soft text-accent' : 'bg-subtle text-secondary'}`}>{renderIcon(cmd)}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-body font-medium">{cmd.label}</span><span className="block truncate text-caption text-tertiary">{cmd.desc}</span></span>
            {slashHints[cmd.id] && <span className="shrink-0 font-mono text-caption text-tertiary">{slashHints[cmd.id]}</span>}
          </button>
        })}
      </section>)}
    </div>, document.body
  )
}

export function filterSlashGroups<T extends SlashMetadata>(commands: T[], query: string) {
  return groupSlashCommands(commands, query, getPref('recentSlash'))
}

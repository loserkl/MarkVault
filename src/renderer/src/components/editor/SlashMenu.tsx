import React from 'react'
import { createPortal } from 'react-dom'
import type { SlashCommandItem } from './slashCommands'
import type { SlashMenuState } from './useCodeMirror'

interface SlashMenuProps {
  menu: SlashMenuState | null
  commands: SlashCommandItem[]
  onSelect: (cmd: SlashCommandItem) => void
  onHoverIdx: (idx: number) => void
}

export const SlashMenu: React.FC<SlashMenuProps> = ({ menu, commands, onSelect, onHoverIdx }) => {
  if (!menu || commands.length === 0) return null

  const activeIdx = Math.min(menu.activeIdx, commands.length - 1)

  return createPortal(
    <div
      style={{ left: `${menu.x}px`, top: `${menu.y}px` }}
      className="fixed z-[50] w-[268px] max-h-72 overflow-y-auto mv-thin-scroll rounded-xl mv-glass border border-separator-strong ring-1 ring-black/[0.04] dark:ring-white/[0.06] p-1.5 mv-animate-in"
    >
      <div className="px-2.5 pt-1 pb-1.5 text-caption font-medium text-tertiary flex items-center justify-between select-none">
        <span>插入内容块</span>
        <span className="font-mono text-[10px]">↑↓ · ↵</span>
      </div>
      {commands.map((cmd, idx) => {
        const Icon = cmd.icon
        const active = idx === activeIdx
        return (
          <button
            key={cmd.id}
            type="button"
            onMouseDown={(e) => {
              e.preventDefault()
              onSelect(cmd)
            }}
            onMouseEnter={() => onHoverIdx(idx)}
            className={`w-full text-left px-2 py-1.5 rounded-lg flex items-center gap-2.5 transition-colors ${
              active ? 'bg-accent text-white shadow-sm' : 'text-primary hover:bg-subtle'
            }`}
          >
            <span
              className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                active
                  ? 'bg-white/20 text-white'
                  : 'bg-subtle text-secondary border border-separator/80'
              }`}
            >
              <Icon className="w-3.5 h-3.5" strokeWidth={1.75} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-body font-medium truncate leading-snug">{cmd.label}</div>
              <div
                className={`text-caption truncate leading-snug ${
                  active ? 'text-white/80' : 'text-secondary'
                }`}
              >
                {cmd.desc}
              </div>
            </div>
          </button>
        )
      })}
    </div>,
    document.body
  )
}

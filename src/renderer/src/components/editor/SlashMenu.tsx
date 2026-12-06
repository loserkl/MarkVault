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
      className="fixed z-[85] w-64 max-h-64 overflow-y-auto rounded-lg bg-elevated border border-separator-strong shadow-popover p-1 mv-animate-in"
    >
      <div className="px-2 py-1 text-caption font-medium text-secondary flex items-center justify-between">
        <span>插入内容</span>
        <span>↑↓ · ↵</span>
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
            className={`w-full text-left px-2 py-1.5 rounded-sm flex items-center gap-2 transition-colors ${
              active ? 'bg-accent text-white' : 'text-primary hover:bg-subtle'
            }`}
          >
            <Icon
              className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-secondary'}`}
              strokeWidth={1.75}
            />
            <div className="min-w-0 flex-1">
              <div className="text-body font-medium truncate">{cmd.label}</div>
              <div className={`text-caption truncate ${active ? 'opacity-80' : 'text-secondary'}`}>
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

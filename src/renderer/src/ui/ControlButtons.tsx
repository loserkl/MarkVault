// 共享关闭、筛选和工具栏控件，统一鼠标与键盘入口。
import React from 'react'
import { X } from 'lucide-react'
import { Icon } from './Icon'
import { IconButton, type IconButtonProps } from './IconButton'
import { Tooltip } from './Tooltip'

export function CloseButton({
  label = '关闭',
  shortcut = 'Esc',
  size = 'sm',
  ...props
}: Omit<IconButtonProps, 'label' | 'children' | 'danger' | 'shortcut'> & {
  label?: string
  shortcut?: string | false
}) {
  return (
    <IconButton label={label} shortcut={shortcut === false ? undefined : shortcut} size={size} {...props}>
      <Icon as={X} />
    </IconButton>
  )
}

interface TabCloseButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  active?: boolean
  dirty?: boolean
}
export function TabCloseButton({
  label,
  dirty = false,
  active = false,
  tabIndex,
  className = '',
  ...props
}: TabCloseButtonProps) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        tabIndex={tabIndex ?? (active ? 0 : -1)}
        {...props}
        className={`mv-tab-close relative w-6 h-6 shrink-0 rounded-sm flex items-center justify-center text-secondary hover:text-primary hover:bg-subtle ${
          active
            ? 'opacity-100'
            : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100'
        } ${className}`}
      >
        {dirty && <span className="mv-tab-dirty h-1.5 w-1.5 rounded-full bg-accent" />}
        <Icon as={X} size="xs" className={dirty ? 'mv-tab-dirty-close' : undefined} />
      </button>
    </Tooltip>
  )
}

export function FilterChip({
  active = false,
  count,
  children,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; count?: number }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      {...props}
      className={`mv-button h-7 px-2.5 rounded-md inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap text-caption font-medium transition-[background-color,border-color,color,box-shadow] ${
        active
          ? 'bg-elevated text-accent border border-accent/30 shadow-control font-semibold'
          : 'bg-subtle/75 text-secondary border border-transparent hover:bg-subtle-hover hover:text-primary'
      } ${className}`}
    >
      {children}
      {count !== undefined && <span className="tabular-nums opacity-70">{count}</span>}
    </button>
  )
}

export function ToolbarGroup({
  children,
  separated = false,
  className = '',
  separatorClassName = ''
}: {
  children?: React.ReactNode
  separated?: boolean
  className?: string
  separatorClassName?: string
}) {
  return (
    <>
      {separated && (
        <span
          aria-hidden="true"
          className={`mx-1 h-4 w-px shrink-0 bg-separator ${separatorClassName}`}
        />
      )}
      {children && <div className={`flex items-center gap-0.5 ${className}`}>{children}</div>}
    </>
  )
}

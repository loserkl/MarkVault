// 按插件清单的图标名选择图形，缺省时回退到通用图标。
import React from 'react'
import {
  Braces,
  Camera,
  Clock,
  Code,
  Database,
  FileText,
  FolderSearch,
  Hash,
  Sparkles,
  Table as TableIcon,
  Terminal,
  Wand2,
  Wifi
} from 'lucide-react'
import type { PluginIconName } from '@shared/types'

interface PluginIconProps {
  icon: PluginIconName
  className?: string
  colored?: boolean
  active?: boolean
}

function colorClassFor(icon: PluginIconName): string {
  switch (icon) {
    case 'braces':
      return 'text-[var(--mv-fill-important)]'
    case 'database':
    case 'code':
    case 'sparkles':
    case 'camera':
    case 'wifi':
    case 'folder-search':
      return 'text-accent'
    case 'hash':
      return 'text-warning'
    case 'table':
      return 'text-success'
    case 'clock':
    case 'terminal':
    case 'file-text':
      return 'text-secondary'
    default:
      return 'text-[var(--mv-fill-important)]'
  }
}

export const PluginIcon: React.FC<PluginIconProps> = ({
  icon,
  className = 'w-3.5 h-3.5 shrink-0',
  colored = false,
  active = false
}) => {
  const tone = active ? 'text-primary' : colored ? colorClassFor(icon) : ''
  const cls = `${className} ${tone}`.trim()
  switch (icon) {
    case 'braces':
      return <Braces className={cls} strokeWidth={2} />
    case 'database':
      return <Database className={cls} strokeWidth={2} />
    case 'code':
      return <Code className={cls} strokeWidth={2} />
    case 'hash':
      return <Hash className={cls} strokeWidth={2} />
    case 'clock':
      return <Clock className={cls} strokeWidth={2} />
    case 'table':
      return <TableIcon className={cls} strokeWidth={2} />
    case 'terminal':
      return <Terminal className={cls} strokeWidth={2} />
    case 'file-text':
      return <FileText className={cls} strokeWidth={2} />
    case 'sparkles':
      return <Sparkles className={cls} strokeWidth={2} />
    case 'camera':
      return <Camera className={cls} strokeWidth={2} />
    case 'folder-search':
      return <FolderSearch className={cls} strokeWidth={2} />
    case 'wifi':
      return <Wifi className={cls} strokeWidth={2} />
    default:
      return <Wand2 className={cls} strokeWidth={2} />
  }
}

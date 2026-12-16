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
  Ruler,
  Inbox,
  LayoutGrid,
  Coffee,
  StickyNote,
  Wallet,
  Hourglass,
  Package,
  Quote,
  ImagePlus,
  Wifi,
  HardDrive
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
    case 'ruler':
    case 'inbox':
    case 'layout-grid':
    case 'coffee':
    case 'sticky-note':
    case 'wallet':
    case 'hourglass':
    case 'package':
    case 'quote':
    case 'image-plus':
    case 'wifi':
    case 'folder-search':
    case 'hard-drive':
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
    case 'ruler':
      return <Ruler className={cls} strokeWidth={1.75} />
    case 'inbox':
      return <Inbox className={cls} strokeWidth={1.75} />
    case 'layout-grid':
      return <LayoutGrid className={cls} strokeWidth={1.75} />
    case 'coffee':
      return <Coffee className={cls} strokeWidth={1.75} />
    case 'sticky-note':
      return <StickyNote className={cls} strokeWidth={1.75} />
    case 'wallet':
      return <Wallet className={cls} strokeWidth={1.75} />
    case 'hourglass':
      return <Hourglass className={cls} strokeWidth={1.75} />
    case 'package':
      return <Package className={cls} strokeWidth={1.75} />
    case 'quote':
      return <Quote className={cls} strokeWidth={1.75} />
    case 'image-plus':
      return <ImagePlus className={cls} strokeWidth={1.75} />
    case 'hard-drive':
      return <HardDrive className={cls} strokeWidth={1.75} />
    default:
      return <Wand2 className={cls} strokeWidth={2} />
  }
}

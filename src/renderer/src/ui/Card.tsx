// 面板卡片统一使用主题表面，内容和布局由调用侧决定。
import type { ReactNode } from 'react'

export function Card({ title, action, children, className = '' }: {
  title?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`mv-card p-4 ${className}`}>
      {(title || action) && (
        <div className="mb-3 flex min-w-0 items-center justify-between gap-2">
          <h2 className="min-w-0 truncate text-body font-semibold">{title}</h2>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

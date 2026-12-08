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
          <h2 className="text-body font-semibold">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

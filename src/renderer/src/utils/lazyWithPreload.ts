import { lazy, type ComponentType } from 'react'

export function lazyWithPreload<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  let pending: ReturnType<typeof load> | undefined
  const preload = () => (pending ??= load().catch((error) => {
    pending = undefined
    throw error
  }))
  return Object.assign(lazy(preload), { preload })
}

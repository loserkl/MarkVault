// 延迟显示加载占位，避免快速请求也短暂闪动。
import { useEffect, useState } from 'react'

export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`mv-skeleton ${className}`} />
}

export function useDelayedLoading(loading: boolean) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!loading) {
      setVisible(false)
      return
    }
    const timer = window.setTimeout(() => setVisible(true), 200)
    return () => window.clearTimeout(timer)
  }, [loading])
  return loading && visible
}

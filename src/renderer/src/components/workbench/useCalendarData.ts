import { useEffect, useRef, useState } from 'react'
import { registerMemoryCache } from '../../utils/cacheRegistry'
import { formatWorkbenchError } from './WorkbenchLayout'
import { useToolVisible } from './useToolVisible'

/** Do not read a user's calendar into a prewarmed renderer. Only publish successful saves. */
export function useCalendarData<T>(id: string, label: string, defaults: T, validate: (data: T) => boolean) {
  const visible = useToolVisible()
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)
  useEffect(() => {
    if (!visible || data !== null) return
    let live = true
    window.api.readPluginData<T>().then(saved => {
      if (!live) return
      if (saved !== null && !validate(saved)) throw new Error('数据格式异常，已保留原文件')
      setData(saved ?? defaults)
      setError('')
    }).catch(err => { if (live) setError(formatWorkbenchError(err, '读取失败')) })
    return () => { live = false }
  }, [visible, data, defaults, validate])
  useEffect(() => registerMemoryCache({
    id, label,
    getStats: () => ({ entries: data ? 1 : 0, approxBytes: data ? JSON.stringify(data).length * 2 : 0 }),
    trim: () => { if (!visible && !pending.current) setData(null) }
  }), [data, id, label, visible])
  async function save(next: T) {
    if (pending.current || !visible || !data) return false
    pending.current = true
    setSaving(true)
    try {
      await window.api.writePluginData(next)
      setData(next)
      setError('')
      return true
    } catch (err) {
      setError(formatWorkbenchError(err, '保存失败'))
      return false
    } finally {
      pending.current = false
      setSaving(false)
    }
  }
  return { visible, data, error, saving, save }
}

export async function exportCalendarImage(canvas: HTMLCanvasElement, name: string, copy: boolean) {
  try {
    const png = canvas.toDataURL('image/png')
    if (!png.startsWith('data:image/png')) throw new Error('生成图片失败')
    if (copy) {
      if (!await window.api.writeWorkbenchImage(png)) throw new Error('复制图片失败')
    } else {
      const link = document.createElement('a')
      link.download = name + '.png'
      link.href = png
      link.click()
    }
  } finally {
    canvas.width = canvas.height = 0
  }
}

import React, { useCallback, useEffect, useId, useState } from 'react'
import type { FloatingOrbPrefs, FloatingOrbStatus } from '@shared/floatingOrb'
import { Switch } from '../../ui'

interface FloatingOrbSettingsRowsProps {
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

function OrbSwitchRow({
  label,
  description,
  checked,
  onChange
}: {
  label: string
  description: string
  checked: boolean
  onChange: (next: boolean) => void
}) {
  const id = useId()
  return (
    <label
      htmlFor={id}
      className="flex min-h-12 items-start justify-between gap-x-4 gap-y-2 px-4 py-3 select-none cursor-pointer hover:bg-subtle transition-colors duration-[var(--mv-dur-fast)]"
    >
      <div className="min-w-0 flex-1">
        <div className="text-body font-medium text-primary">{label}</div>
        <p className="text-footnote text-tertiary mt-0.5">{description}</p>
      </div>
      <span className="shrink-0 mt-0.5 flex items-center">
        <Switch id={id} ariaLabel={label} checked={checked} onChange={onChange} />
      </span>
    </label>
  )
}

export const FloatingOrbSettingsRows: React.FC<FloatingOrbSettingsRowsProps> = ({ onToast }) => {
  const [status, setStatus] = useState<FloatingOrbStatus | null>(null)

  useEffect(() => {
    let active = true
    window.api
      .getOrbStatus()
      .then((snap) => {
        if (active) setStatus(snap)
      })
      .catch(() => undefined)
    const unsub = window.api.onOrbStatusChanged((next) => {
      if (active) setStatus(next)
    })
    return () => {
      active = false
      unsub()
    }
  }, [])

  const update = useCallback(
    async (patch: Partial<FloatingOrbPrefs>, toastMsg?: string) => {
      try {
        const next = await window.api.updateOrbPrefs(patch)
        setStatus(next)
        if (toastMsg) onToast(toastMsg, 'success')
      } catch (err) {
        onToast(err instanceof Error ? err.message : String(err), 'error')
      }
    },
    [onToast]
  )

  return (
    <>
      <OrbSwitchRow
        label="桌面悬浮球"
        description="缩小为可拖动的圆形小图标固定在桌面：单击展开小工具，双击打开主窗口，右键更多操作"
        checked={Boolean(status?.open)}
        onChange={(checked) =>
          void update({ enabled: checked }, checked ? '已显示桌面悬浮球' : '已隐藏桌面悬浮球')
        }
      />
      {status?.open && (
        <OrbSwitchRow
          label="悬浮球贴边自动隐藏"
          description="拖到屏幕左右边缘时自动半贴边收起，鼠标移近再滑出"
          checked={Boolean(status.autoDockEdge)}
          onChange={(checked) => void update({ autoDockEdge: checked })}
        />
      )}
    </>
  )
}

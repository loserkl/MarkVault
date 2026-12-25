import React, { useCallback, useEffect, useId, useState } from 'react'
import {
  ORB_DEFAULT_OPACITY,
  ORB_DEFAULT_SIZE,
  ORB_MAX_OPACITY,
  ORB_MAX_SIZE,
  ORB_MIN_OPACITY,
  ORB_MIN_SIZE,
  clampOrbOpacity,
  type FloatingOrbPrefs,
  type FloatingOrbStatus
} from '@shared/floatingOrb'
import { Button, Slider, Switch } from '../../ui'

interface FloatingOrbSettingsRowsProps {
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

const QUICK_SIZE_PRESETS = [
  { size: 32, label: '小' },
  { size: 40, label: '标准' },
  { size: 52, label: '大' }
] as const

const QUICK_OPACITY_PRESETS = [
  { opacity: 1, label: '不透明' },
  { opacity: 0.65, label: '半透' },
  { opacity: 0.25, label: '极透' }
] as const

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

  const currentSize = status?.size ?? ORB_DEFAULT_SIZE
  const currentOpacity = clampOrbOpacity(status?.opacity ?? ORB_DEFAULT_OPACITY)
  const opacityPct = Math.round(currentOpacity * 100)

  return (
    <>
      <OrbSwitchRow
        label="桌面悬浮球"
        description="始终置顶显示在桌面（跨窗口与全屏可见）；单击展开快捷面板，双击打开主窗口，右键可调节透明或隐藏悬浮球"
        checked={Boolean(status?.open)}
        onChange={(checked) =>
          void update({ enabled: checked }, checked ? '已显示桌面悬浮球' : '已隐藏桌面悬浮球')
        }
      />
      {status?.open && (
        <>
          <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-body font-medium text-primary">悬浮球大小</div>
              <p className="text-footnote text-tertiary mt-0.5">
                拖动滑块自由调节（{ORB_MIN_SIZE}px – {ORB_MAX_SIZE}px），右键悬浮球也可快速切换
              </p>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <Slider
                aria-label="悬浮球大小"
                className="w-28"
                min={ORB_MIN_SIZE}
                max={ORB_MAX_SIZE}
                step={2}
                value={currentSize}
                onChange={(e) => void update({ size: Number(e.target.value) })}
              />
              <span className="w-10 text-right text-caption font-medium text-secondary tabular-nums">
                {currentSize}px
              </span>
              <div className="flex items-center gap-1">
                {QUICK_SIZE_PRESETS.map((preset) => (
                  <Button
                    key={preset.size}
                    variant={currentSize === preset.size ? 'secondary' : 'plain'}
                    size="xs"
                    pressed={currentSize === preset.size}
                    onClick={() => void update({ size: preset.size })}
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
            </div>
          </div>
          <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-body font-medium text-primary">悬浮球透明度</div>
              <p className="text-footnote text-tertiary mt-0.5">
                拖动滑块调节（{Math.round(ORB_MIN_OPACITY * 100)}% – {Math.round(ORB_MAX_OPACITY * 100)}%），悬停时自动轻微提亮便于操作
              </p>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <Slider
                aria-label="悬浮球透明度"
                className="w-28"
                min={Math.round(ORB_MIN_OPACITY * 100)}
                max={Math.round(ORB_MAX_OPACITY * 100)}
                step={5}
                value={opacityPct}
                onChange={(e) => void update({ opacity: Number(e.target.value) / 100 })}
              />
              <span className="w-10 text-right text-caption font-medium text-secondary tabular-nums">
                {opacityPct}%
              </span>
              <div className="flex items-center gap-1">
                {QUICK_OPACITY_PRESETS.map((preset) => (
                  <Button
                    key={preset.opacity}
                    variant={Math.abs(currentOpacity - preset.opacity) < 0.03 ? 'secondary' : 'plain'}
                    size="xs"
                    pressed={Math.abs(currentOpacity - preset.opacity) < 0.03}
                    onClick={() => void update({ opacity: preset.opacity })}
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
            </div>
          </div>
          <OrbSwitchRow
            label="悬浮球贴边自动隐藏"
            description="拖到屏幕左右边缘时自动半贴边收起，鼠标移近再滑出"
            checked={Boolean(status.autoDockEdge)}
            onChange={(checked) => void update({ autoDockEdge: checked })}
          />
        </>
      )}
    </>
  )
}

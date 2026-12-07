import React from 'react'
import type { HeatmapDay } from '@shared/types'
import { heatmapLevel } from '../../utils/heatmapLevel'
import { Tooltip } from '../../ui'

export const Heatmap = React.memo(function Heatmap({ days }: { days: HeatmapDay[] }) {
  const visible = days.slice(-112)
  const maximum = Math.max(0, ...visible.map((day) => day.words))
  const slots = [...Array.from({ length: 112 - visible.length }, () => null), ...visible]
  return (
    <div className="mv-home-heatmap" data-empty={maximum === 0} aria-label="最近 16 周写作热力图">
      {slots.map((day, index) => {
        const color = day ? heatmapLevel(day.words, maximum) : 0
        const label = day ? `${day.dateKey} · ${day.words.toLocaleString()} 字` : '无记录'
        return <Tooltip key={day?.dateKey ?? index} label={label}>
          <button type="button" className="mv-heatmap-cell mv-keyboard-focus" data-level={color} aria-label={label} />
        </Tooltip>
      })}
    </div>
  )
})

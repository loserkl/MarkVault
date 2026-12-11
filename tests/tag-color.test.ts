// 自定义颜色保留，缺少颜色的旧标签也能稳定分配。
import { describe, expect, it } from 'vitest'
import { resolveTagColor, TAG_PALETTE } from '../src/renderer/src/utils/tagColor'

describe('tag colors', () => {
  it('preserves supported explicit colors regardless of hex casing', () => {
    expect(resolveTagColor({ name: '日记', color: '#e5484d' })).toBe(TAG_PALETTE.red)
  })

  it('assigns a stable palette color to new and legacy tags', () => {
    const color = resolveTagColor({ name: '周报' })
    expect(Object.values(TAG_PALETTE)).toContain(color)
    expect(resolveTagColor({ name: '周报', color: '#000000' })).toBe(color)
    expect(resolveTagColor({ name: 'e\u0301' })).toBe(resolveTagColor({ name: 'é' }))
  })
})

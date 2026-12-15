// 自定义颜色保留（非色板 Hex 映射到最接近色板色），缺少颜色的标签稳定分配柔和配色（排除红/橙）。
import { describe, expect, it } from 'vitest'
import { resolveTagColor, TAG_PALETTE } from '../src/renderer/src/utils/tagColor'

describe('tag colors', () => {
  it('preserves supported explicit colors regardless of hex casing', () => {
    expect(resolveTagColor({ name: '日记', color: '#e5484d' })).toBe(TAG_PALETTE.red)
  })

  it('maps non-palette hex colors to the nearest palette color instead of re-hashing', () => {
    expect(resolveTagColor({ name: '架构设计', color: '#3b82f6' })).toBe(TAG_PALETTE.blue)
    expect(resolveTagColor({ name: '效率工具', color: '#10b981' })).toBe(TAG_PALETTE.teal)
    expect(resolveTagColor({ name: '测试绿', color: '#22c55e' })).toBe(TAG_PALETTE.green)
    expect(resolveTagColor({ name: '周报', color: '#000000' })).toBe(TAG_PALETTE.slate)
  })

  it('assigns a stable non-alarm palette color to tags without explicit color', () => {
    const samples = ['周报', '架构设计', '效率工具', '设计系统', '日记', '前端', '后端', '产品', '待办', '随笔']
    for (const name of samples) {
      const color = resolveTagColor({ name })
      expect(Object.values(TAG_PALETTE)).toContain(color)
      expect(color).not.toBe(TAG_PALETTE.red)
      expect(color).not.toBe(TAG_PALETTE.orange)
    }
    expect(resolveTagColor({ name: 'e\u0301' })).toBe(resolveTagColor({ name: 'é' }))
  })
})

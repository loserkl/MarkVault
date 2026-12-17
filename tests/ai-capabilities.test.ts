import { describe, expect, it } from 'vitest'
import {
  AI_CAPABILITIES,
  getAiCapability,
  getPluginHandoffCapability,
  listAiCapabilitiesForSurface
} from '../src/shared/ai/capabilities'

describe('AI Capability Registry', () => {
  it('registers unique IDs, valid tiers, and schemas for all JSON capabilities', () => {
    const seen = new Set<string>()
    const validTiers = new Set(['main', 'fast', 'reasoning', 'vision', 'embedding', 'image'])

    for (const cap of AI_CAPABILITIES) {
      expect(seen.has(cap.id), `duplicate capability id: ${cap.id}`).toBe(false)
      seen.add(cap.id)
      expect(cap.label.trim().length).toBeGreaterThan(0)
      expect(cap.surfaces.length).toBeGreaterThan(0)
      expect(validTiers.has(cap.tier)).toBe(true)
      expect(cap.prompt({ userInput: '测试' }).trim().length).toBeGreaterThan(5)
      if (cap.output === 'json') {
        expect(cap.schema, `JSON capability ${cap.id} must define schema`).toBeDefined()
      }
    }
  })

  it('maps every PluginToAiTaskPreset to its dedicated capability instead of diff-summary', () => {
    expect(getPluginHandoffCapability('ocr-to-tasks').id).toBe('plugin.ocr-to-tasks')
    expect(getPluginHandoffCapability('diff-summary').id).toBe('plugin.diff-summary')
    expect(getPluginHandoffCapability('sql-analyze').id).toBe('plugin.sql-analyze')
    expect(getPluginHandoffCapability('sql-analyze').label).toContain('SQL')
    expect(getPluginHandoffCapability('log-diagnose').id).toBe('plugin.log-diagnose')
    expect(getPluginHandoffCapability('api-analyze').id).toBe('plugin.api-analyze')
    expect(getPluginHandoffCapability('json-explain').id).toBe('plugin.json-explain')
    expect(getPluginHandoffCapability('file-analyze').id).toBe('plugin.file-analyze')
  })

  it('filters capabilities cleanly by surface', () => {
    const inlineCaps = listAiCapabilitiesForSurface('inline')
    expect(inlineCaps.some((c) => c.id === 'write.polish')).toBe(true)
    expect(inlineCaps.some((c) => c.id === 'write.flowchart')).toBe(true)
    expect(getAiCapability('kb.ask')?.surfaces).toContain('quick-search')
  })
})

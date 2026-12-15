import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(__dirname, '..')

describe('AI Zero-Bloat Lazy Loading Invariants', () => {
  it('App.tsx does not statically import heavy AI UI or client modules', () => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/App.tsx'), 'utf8')
    expect(appSrc).not.toMatch(/from\s+['"]\.\/components\/AiAssistantPanel['"]/)
    expect(appSrc).not.toMatch(/from\s+['"]\.\/components\/ai\//)
    expect(appSrc).not.toMatch(/from\s+['"]\.\/services\/ai\/aiClient['"]/)
  })

  it('MarkdownEditor.tsx lazy-loads AiAssistantPanel, InlineAiBar, AiTitleTagSuggestionBar & AiRelatedNotesPanel', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/MarkdownEditor.tsx'),
      'utf8'
    )
    expect(src).toContain("lazy(() => import('./AiAssistantPanel'))")
    expect(src).toContain("import('./ai/InlineAiBar')")
    expect(src).toContain("import('./ai/AiTitleTagSuggestionBar')")
    expect(src).toContain("import('./ai/AiRelatedNotesPanel')")
  })

  it('SettingsModal.tsx lazy-loads AiSettingsPlatformSections only for the AI tab', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'src/renderer/src/components/SettingsModal.tsx'),
      'utf8'
    )
    expect(src).toContain("import('./ai/AiSettingsPlatformSections')")
    expect(src).not.toMatch(/^import\s+.*AiSettingsPlatformSections/m)
  })
})

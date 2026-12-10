import { describe, expect, it } from 'vitest'
import { clearMarkdownPreviewCaches, renderMarkdownWithToc } from '../src/renderer/src/utils/markdown'
import { clearMermaidCache, getCachedMermaidSvg } from '../src/renderer/src/utils/mermaidRenderer'

describe('Rendering & UX invariants', () => {
  it('extracts plain heading text for TOC instead of raw Markdown syntax', () => {
    clearMarkdownPreviewCaches()
    const md = [
      '# **安装** `markvault` [文档](https://example.com)',
      '',
      '## *步骤* ~~旧~~ _新_',
      '',
      '正文段落'
    ].join('\n')

    const { headings } = renderMarkdownWithToc(md)
    expect(headings).toHaveLength(2)
    expect(headings[0].text).toBe('安装 markvault 文档')
    expect(headings[0].level).toBe(1)
    expect(headings[1].text).toBe('步骤 旧 新')
    expect(headings[1].level).toBe(2)
  })

  it('decorates both Markdown images and raw HTML <img> tags with zoom + lazy loading attributes', () => {
    clearMarkdownPreviewCaches()
    const md = [
      '![图1](vault-asset://a.png)',
      '',
      '<img src="vault-asset://b.png" alt="raw" />'
    ].join('\n')

    const { html } = renderMarkdownWithToc(md)
    const imgMatches = html.match(/<img\b[^>]*>/gi) ?? []
    expect(imgMatches).toHaveLength(2)
    for (const tag of imgMatches) {
      expect(tag).toContain('md-zoomable-img')
      expect(tag).toContain('loading="lazy"')
      expect(tag).toContain('decoding="async"')
    }
  })

  it('returns undefined cleanly from synchronous Mermaid cache lookup on cache miss', () => {
    clearMermaidCache()
    expect(getCachedMermaidSvg('graph TD\n  A-->B', false)).toBeUndefined()
    expect(getCachedMermaidSvg('graph TD\n  A-->B', true)).toBeUndefined()
  })

  it('keeps the docked format row independent of document scrolling', async () => {
    const { readFileSync } = await import('node:fs')
    const stylesheet = readFileSync(
      new URL('../src/renderer/src/styles/workspace.css', import.meta.url), 'utf8'
    )
    const formatBarSource = readFileSync(
      new URL('../src/renderer/src/components/editor/FormatBar.tsx', import.meta.url), 'utf8'
    )
    const row = stylesheet.match(/^\.mv-format-row\s*\{([^}]+)\}/m)?.[1]
    const bar = stylesheet.match(/^\.mv-format-bar\s*\{([^}]+)\}/m)?.[1]

    expect(row).toContain('position: relative;')
    expect(bar).toContain('background: var(--mv-bg-elevated);')
    expect(bar).not.toContain('backdrop-filter')
    expect(formatBarSource).not.toContain('data-dimmed')
  })

  it('enforces GPU-safe motion, frosted floating layers, and zero fixed-portal transform leaks', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const stylesDir = path.join(process.cwd(), 'src/renderer/src/styles')
    const tokensCss = fs.readFileSync(path.join(stylesDir, 'tokens.css'), 'utf8')
    const motionCss = fs.readFileSync(path.join(stylesDir, 'motion.css'), 'utf8')
    const componentsCss = fs.readFileSync(path.join(stylesDir, 'components.css'), 'utf8')
    const workspaceCss = fs.readFileSync(path.join(stylesDir, 'workspace.css'), 'utf8')

    // Frosted glass tokens & monochrome pure-flat override
    expect(tokensCss).toContain('--mv-glass-bg:')
    expect(tokensCss).toContain('--mv-glass-blur:')
    expect(tokensCss).toMatch(/:root\.dark\[data-theme="monochrome"\][\s\S]*--mv-glass-blur:\s*none;/)
    expect(componentsCss).toMatch(/\.mv-glass\s*\{[\s\S]*backdrop-filter:\s*var\(--mv-glass-blur\);/)

    // Tactile spring rebound on shared interactive controls
    expect(componentsCss).toMatch(
      /:is\(\.mv-button,\s*\.mv-icon-button,\s*\.mv-tab-close\)\s*\{[\s\S]*transform\s+\d+ms\s+var\(--mv-ease-apple\)/
    )

    // Sidebar drawer smooth width/opacity glide & drag freeze
    expect(workspaceCss).toMatch(
      /\.mv-note-list-shell\s*\{[\s\S]*width\s+240ms\s+var\(--mv-ease-apple\)/
    )
    expect(workspaceCss).toMatch(/\.mv-note-list-shell\[data-dragging='true'\]\s*\{\s*transition:\s*none;\s*\}/)

    // Directional menu/tooltip keyframes & fixed-portal-safe pure-opacity editor canvas dissolve
    expect(motionCss).toContain('@keyframes mv-pop-in-up')
    expect(motionCss).toContain('@keyframes mv-pop-in-right')
    const docFadeBlocks = motionCss.match(/@keyframes mv-doc-fade-[ab]\s*\{[\s\S]*?\n\}/g) ?? []
    expect(docFadeBlocks).toHaveLength(2)
    for (const block of docFadeBlocks) {
      expect(block).not.toMatch(/\b(?:transform|translate|scale)\b/)
    }

    // Zero permanent will-change memory bloat across core stylesheets
    for (const css of [tokensCss, motionCss, componentsCss, workspaceCss]) {
      expect(css).not.toMatch(/^\s*will-change\s*:/m)
    }

    // Luxury tactile & spatial feedback invariants (cursor spotlight, reading progress, switch physics, toast hairline)
    expect(tokensCss).toContain('--mv-spotlight-fill:')
    expect(tokensCss).toContain('--mv-toolbar-scroll-shadow:')
    expect(componentsCss).toContain('.mv-spotlight-card::after')
    expect(componentsCss).toContain('.mv-switch:enabled:active .mv-switch-thumb')
    expect(componentsCss).toContain('.mv-toast-progress')
    expect(workspaceCss).toContain('.mv-reading-progress-bar')
    expect(workspaceCss).toContain(".mv-note-tab[aria-selected='true']::before")
    expect(workspaceCss).toContain('.mv-palette-icon-badge')
  })
})

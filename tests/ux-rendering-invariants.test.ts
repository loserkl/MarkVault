import { describe, expect, it } from 'vitest'
import { clearMarkdownPreviewCaches, renderMarkdownWithToc } from '../src/renderer/src/utils/markdown'
import { clearMermaidCache, getCachedMermaidSvg } from '../src/renderer/src/utils/mermaidRenderer'
import { scrollItemIntoView } from '../src/renderer/src/utils/scrollItemIntoView'
import { computeBlockHandlePlacement } from '../src/renderer/src/utils/blockHandleLayout'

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
    expect(bar).toContain('background: transparent;')
    expect(bar).toContain('box-shadow: none;')
    expect(bar).not.toContain('backdrop-filter')
    expect(formatBarSource).not.toContain('data-dimmed')
  })

  it('reveals keyboard selections inside their own scroll viewport while it scales in', () => {
    const outer = { scrollTop: 45 }
    const viewport = {
      parentElement: outer,
      scrollTop: 100,
      clientHeight: 200,
      clientTop: 2,
      offsetHeight: 204,
      getBoundingClientRect: () => ({ top: 40, height: 102 })
    }
    const item = (top: number, bottom: number) =>
      ({ getBoundingClientRect: () => ({ top, bottom }) }) as Element

    scrollItemIntoView(viewport as unknown as HTMLElement, item(60, 110))
    expect(viewport.scrollTop).toBe(100)
    scrollItemIntoView(viewport as unknown as HTMLElement, item(132, 153))
    expect(viewport.scrollTop).toBe(124)
    scrollItemIntoView(viewport as unknown as HTMLElement, item(31, 55))
    expect(viewport.scrollTop).toBe(104)
    expect(outer.scrollTop).toBe(45)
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

    // Directional menu and tooltip motion
    expect(motionCss).toContain('@keyframes mv-pop-in-up')
    expect(motionCss).toContain('@keyframes mv-pop-in-right')
    for (const selector of ['mv-backdrop-in', 'mv-sheet-in', 'mv-view-enter', 'mv-animate-in']) {
      const rule = motionCss.match(new RegExp(`\\.${selector}\\s*\\{([^}]+)\\}`))?.[1]
      expect(rule).toContain('backwards')
    }
    expect(motionCss).toMatch(/\.mv-sheet-in\s*\{\s*animation:\s*mv-fade-in\b/)
    expect(motionCss).toMatch(/\.mv-sheet-out\s*\{\s*animation:\s*mv-fade-out\b/)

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

  it('prevents scroll-height jitter, inner vertical wheel traps, font-weight width shifts, and spotlight repaint storms', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const srcRoot = path.join(process.cwd(), 'src/renderer/src')
    const indexCss = fs.readFileSync(path.join(srcRoot, 'index.css'), 'utf8')
    const tokensCss = fs.readFileSync(path.join(srcRoot, 'styles/tokens.css'), 'utf8')
    const componentsCss = fs.readFileSync(path.join(srcRoot, 'styles/components.css'), 'utf8')
    const workspaceCss = fs.readFileSync(path.join(srcRoot, 'styles/workspace.css'), 'utf8')
    const homePluginCss = fs.readFileSync(
      path.join(srcRoot, 'components/home/HomePluginBoard.css'),
      'utf8'
    )

    // 1. Sidebar rows must NOT use content-visibility: auto (prevents mid-scroll intrinsic-height mutations)
    const noteItemBlock = indexCss.match(/\.mv-note-item\s*\{[^}]*\}/)?.[0] ?? ''
    const treeItemBlock = indexCss.match(/\.mv-tree-item\s*\{[^}]*\}/)?.[0] ?? ''
    expect(noteItemBlock).not.toContain('content-visibility')
    expect(treeItemBlock).not.toContain('content-visibility')

    // 2. Sidebar list rows & sticky group headings must NOT force real-time backdrop-filter GPU readbacks
    const groupHeadingBlock = workspaceCss.match(/\.mv-note-group-heading\s*\{[^}]*\}/)?.[0] ?? ''
    const rowActionsBlock = workspaceCss.match(/\.mv-note-row-actions\s*\{[^}]*\}/)?.[0] ?? ''
    expect(groupHeadingBlock).not.toContain('backdrop-filter')
    expect(rowActionsBlock).not.toContain('backdrop-filter')

    // 3. Horizontal inner scrollers & document title textarea must explicitly disable vertical scroll traps
    const titleTextareaBlock = workspaceCss.match(/textarea\.mv-document-title\s*\{[^}]*\}/)?.[0] ?? ''
    expect(titleTextareaBlock).toContain('overflow-y: hidden;')
    for (const selector of [
      /\.markdown-preview\s+\.code-card\s+pre\.hljs\s*\{[^}]*\}/,
      /\.markdown-preview\s+\.math-block\s*\{[^}]*\}/,
      /\.markdown-preview\s+\.mermaid-block\s*\{[^}]*\}/,
      /\.mv-rich-code-pre\s*\{[^}]*\}/
    ]) {
      const block = indexCss.match(selector)?.[0] ?? ''
      expect(block).toContain('overflow-x: auto;')
      expect(block).toContain('overflow-y: hidden;')
    }

    // 4. Active tabs & category pills must keep constant font-weight (zero horizontal width jump on click)
    const activeNoteTabBlock =
      workspaceCss.match(/\.mv-note-tab\[aria-selected='true'\]\s*\{[^}]*\}/)?.[0] ?? ''
    const activeCategoryBlock =
      homePluginCss.match(/\.mv-home-plugin-filter\[aria-pressed='true'\]\s*\{[^}]*\}/)?.[0] ?? ''
    expect(activeNoteTabBlock).not.toContain('font-weight')
    expect(activeCategoryBlock).not.toContain('font-weight')

    // 5. Spotlight card glow uses static radial gradient + pure GPU translate3d positioning
    expect(tokensCss).not.toContain('circle at var(--mv-spot-x')
    const spotlightAfterBlock = componentsCss.match(/\.mv-spotlight-card::after\s*\{[^}]*\}/)?.[0] ?? ''
    expect(spotlightAfterBlock).toContain('translate3d(var(--mv-spot-x')
  })

  it('enforces Vue-grade instant selection, scroll-anchor stability, stage containment, and scroll-time layout isolation', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const srcRoot = path.join(process.cwd(), 'src/renderer/src')

    const indexCss = fs.readFileSync(path.join(srcRoot, 'index.css'), 'utf8')
    const motionCss = fs.readFileSync(path.join(srcRoot, 'styles/motion.css'), 'utf8')
    const autosaveSource = fs.readFileSync(path.join(srcRoot, 'hooks/useNoteAutosave.ts'), 'utf8')
    const appSource = fs.readFileSync(path.join(srcRoot, 'App.tsx'), 'utf8')
    const blockHandleSource = fs.readFileSync(
      path.join(srcRoot, 'components/editor/BlockHandle.tsx'),
      'utf8'
    )
    const spotlightSource = fs.readFileSync(path.join(srcRoot, 'utils/spotlight.ts'), 'utf8')
    const richExtSource = fs.readFileSync(
      path.join(srcRoot, 'components/editor/richExtensions.tsx'),
      'utf8'
    )
    const docDiffSource = fs.readFileSync(
      path.join(srcRoot, 'components/workbench/DocumentDiffTool.tsx'),
      'utf8'
    )

    // 1. Disable browser scroll anchoring on rich/preview panes so ProseMirror decorations never yank scrollTop
    const scrollPaneRule = indexCss.match(/\.mv-rich-scroll,\s*\.mv-preview-scroll\s*\{[^}]*\}/)?.[0] ?? ''
    expect(scrollPaneRule).toContain('overflow-anchor: none;')

    // 2. Isolate inactive HomeDashboard / MarkdownEditor stage layer via contain: strict
    const stageLayerRule = motionCss.match(/\.mv-stage-layer\s*\{[^}]*\}/)?.[0] ?? ''
    expect(stageLayerRule).toContain('contain: strict;')
    const stageStates = motionCss.match(/\.mv-stage-layer\[data-active='(?:true|false)'\]\s*\{[^}]*\}/g) ?? []
    expect(stageStates).toHaveLength(2)
    for (const state of stageStates) {
      expect(state).not.toMatch(/\b(?:animation|transition):/)
    }

    // 3. Optimistic <1ms note selection highlight in sidebar & tabs before IPC getNote resolves
    expect(autosaveSource).toContain('pendingNoteId')
    expect(appSource).toContain('pendingNoteId ?? activeNote?.id ?? null')

    // 4. BlockHandle mutes synthetic scroll mousemove layout reads & spotlight stamps data-scrolling
    expect(blockHandleSource).toContain('scrollingUntil')
    expect(blockHandleSource).toContain('lastPointerRef')
    expect(spotlightSource).toContain('dataset.scrolling')
    expect(spotlightSource).toContain('isScrollingActive')

    // 5. Zero backdrop-blur inside repeating code cards or scrolling diff sticky headers
    expect(richExtSource).not.toContain('backdrop-blur')
    expect(docDiffSource).not.toContain('backdrop-blur')

    // 6. Settings scroll viewport stays on a single RenderPass (no fullscreen overlay blur, no RRect clip surface, no idle 3D sub-layers)
    const componentsCss = fs.readFileSync(path.join(srcRoot, 'styles/components.css'), 'utf8')
    const workspaceCss = fs.readFileSync(path.join(srcRoot, 'styles/workspace.css'), 'utf8')
    const segSource = fs.readFileSync(path.join(srcRoot, 'ui/SegmentedControl.tsx'), 'utf8')
    const settingsSource = fs.readFileSync(path.join(srcRoot, 'components/SettingsModal.tsx'), 'utf8')
    const overlayRule = componentsCss.match(/\.mv-overlay\s*\{[^}]*\}/)?.[0] ?? ''
    const settingsScrollRule = workspaceCss.match(/\.mv-settings-scroll\s*\{[^}]*\}/)?.[0] ?? ''
    const satinCollapseOpenRule = motionCss.match(/\.mv-satin-collapse\[data-open='true'\]\s*\{[^}]*\}/)?.[0] ?? ''
    expect(overlayRule).not.toContain('backdrop-filter')
    expect(settingsScrollRule).toContain('overflow-anchor: none;')
    expect(settingsScrollRule).not.toContain('translateZ(')
    expect(settingsScrollRule).not.toContain('backface-visibility')
    expect(settingsSource).toContain('clipSurface={false}')
    expect(workspaceCss).toContain(".mv-settings-scroll[data-scrolling='true']")
    expect(spotlightSource).toContain("cls.contains('mv-settings-scroll')")
    expect(segSource).not.toContain('translate3d(')
    expect(satinCollapseOpenRule).toContain('transform: none;')
  })

  it('prevents undefined Tailwind semantic tokens, pill-bar scrollbars, and broken dark-on-dark HUD badges', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const srcRoot = path.join(process.cwd(), 'src/renderer/src')

    const walk = (dir: string, acc: string[] = []): string[] => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full, acc)
        else if (/\.(?:tsx?|css)$/.test(entry.name)) acc.push(full)
      }
      return acc
    }

    const deadTokenChecks: Array<{ label: string; pattern: RegExp }> = [
      { label: 'bg-hover', pattern: /\b(?:hover:|focus:|active:|dark:)?bg-hover(?:\/\d+)?\b/ },
      { label: 'bg-surface', pattern: /\b(?:hover:|focus:|active:|dark:)?bg-surface(?:\/\d+)?\b/ },
      { label: 'text-heading', pattern: /\btext-heading\b/ },
      { label: 'shadow-elevated', pattern: /\bshadow-elevated\b/ },
      { label: 'border-subtle', pattern: /\bborder-subtle(?:\/\d+)?\b/ },
      { label: 'text-hud (use text-hud-text)', pattern: /\btext-hud(?!-text)\b/ }
    ]

    const violations: string[] = []
    for (const file of walk(srcRoot)) {
      if (!file.endsWith('.tsx') && !file.endsWith('.ts')) continue
      const content = fs.readFileSync(file, 'utf8')
      const rel = path.relative(srcRoot, file)
      for (const { label, pattern } of deadTokenChecks) {
        if (pattern.test(content)) {
          violations.push(`${rel}: contains dead/invalid token "${label}"`)
        }
      }
    }
    expect(violations).toEqual([])

    // Quick plugin switcher must collapse cleanly via container query instead of spawning an internal horizontal scrollbar
    const switcherSrc = fs.readFileSync(path.join(srcRoot, 'components/PluginQuickSwitcher.tsx'), 'utf8')
    expect(switcherSrc).not.toContain('overflow-x-auto')

    // All 6 light-mode custom accents must define --mv-btn-ink-hover
    const tokensCss = fs.readFileSync(path.join(srcRoot, 'styles/tokens.css'), 'utf8')
    for (const accent of ['indigo', 'ocean', 'forest', 'amber', 'rose', 'graphite']) {
      const re = new RegExp(`:root\\[data-accent="${accent}"\\]\\s*\\{[^}]*--mv-btn-ink-hover:`, 's')
      expect(tokensCss, `missing --mv-btn-ink-hover for accent "${accent}"`).toMatch(re)
    }

    // Overdue reminder timestamp color in HomeDashboard must win over base .mv-home-row-time
    const homeCss = fs.readFileSync(path.join(srcRoot, 'components/home/HomeDashboard.css'), 'utf8')
    expect(homeCss).toContain('.mv-home-row-time.text-danger')

    // JsonSourceEditor must reset global Markdown CodeMirror scroller bottom padding
    const indexCss = fs.readFileSync(path.join(srcRoot, 'index.css'), 'utf8')
    expect(indexCss).toMatch(/\.mv-json-source-editor\s+\.cm-scroller\s*\{[^}]*padding:\s*0/)
  })

  it('never overlaps editor content, checkboxes, or heading fold chevrons with BlockHandle', () => {
    // 1. Standard 56px left gutter: full 44px handle fits with >= 6px gap before task checkbox / text
    const taskFull = computeBlockHandlePlacement({
      blockLeft: 256,
      blockTop: 120,
      blockBottom: 146,
      blockHeight: 26,
      hostLeft: 200,
      hostTop: 80,
      hostBottom: 700
    })
    expect(taskFull.visible).toBe(true)
    expect(taskFull.compact).toBe(false)
    expect(taskFull.left).toBeGreaterThanOrEqual(204)
    expect(taskFull.left + 44).toBeLessThanOrEqual(256 - 6)

    // 2. Heading in 56px gutter with 24px fold chevron reserve: adapts to compact 24px handle without covering chevron
    const headingCompact = computeBlockHandlePlacement({
      blockLeft: 256,
      blockTop: 120,
      blockBottom: 152,
      blockHeight: 32,
      hostLeft: 200,
      hostTop: 80,
      hostBottom: 700,
      leftMarkerReserve: 24
    })
    expect(headingCompact.visible).toBe(true)
    expect(headingCompact.compact).toBe(true)
    expect(headingCompact.left).toBeGreaterThanOrEqual(204)
    expect(headingCompact.left + 24).toBeLessThanOrEqual(256 - 24 - 4)

    // 3. Narrow editor gutter (34px): compact handle clears task checkbox cleanly
    const narrowTask = computeBlockHandlePlacement({
      blockLeft: 234,
      blockTop: 120,
      blockBottom: 146,
      blockHeight: 26,
      hostLeft: 200,
      hostTop: 80,
      hostBottom: 700
    })
    expect(narrowTask.visible).toBe(true)
    expect(narrowTask.compact).toBe(true)
    expect(narrowTask.left + 24).toBeLessThanOrEqual(234 - 4)

    // 4. Ultra-tight gutter (< 28px available): hides cleanly instead of overlapping content
    const tight = computeBlockHandlePlacement({
      blockLeft: 224,
      blockTop: 120,
      blockBottom: 146,
      blockHeight: 26,
      hostLeft: 200,
      hostTop: 80,
      hostBottom: 700
    })
    expect(tight.visible).toBe(false)
  })
})

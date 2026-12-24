import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const srcRoot = path.join(process.cwd(), 'src/renderer/src')
const read = (rel: string) => fs.readFileSync(path.join(srcRoot, rel), 'utf8')

describe('Batch 1B: Plugin header container queries & Clipboard 340px narrow layout', () => {
  it('never styles .mv-plugin-header itself inside @container dialog-heading and uses an inner wrapper with non-shrinking window controls', () => {
    const workbenchCss = read('styles/plugin-workbench.css')
    const sheetSrc = read('ui/Sheet.tsx')

    // .mv-dialog-heading is the container; @container dialog-heading MUST style descendant .mv-plugin-header-inner, NOT .mv-plugin-header itself
    expect(workbenchCss).not.toMatch(/@container\s+dialog-heading[\s\S]*?\.mv-plugin-header\s*\{/)
    expect(workbenchCss).toContain('.mv-plugin-header-inner')
    expect(workbenchCss).toMatch(/\.mv-window-controls\s*\{[^}]*flex-shrink:\s*0;/)

    // Sheet.tsx wraps standalone & workbench headers in .mv-plugin-header-inner and allows left title to shrink cleanly
    expect(sheetSrc).toContain('mv-plugin-header-inner')
    expect(sheetSrc).toContain('mv-window-controls shrink-0')
    expect(sheetSrc).not.toContain('min-w-[56px]')
  })

  it('adapts ClipboardHistoryTool narrow header (<380px) by moving view switcher to search row menu and guide to settings menu while keeping settings & window controls', () => {
    const clipSrc = read('components/workbench/ClipboardHistoryTool.tsx')
    const pageGuideSrc = read('ui/PageGuide.tsx')

    expect(clipSrc).toContain('COMPACT_HEADER_BREAKPOINT_PX = 380')
    expect(clipSrc).toContain('ResizeObserver')
    expect(clipSrc).toMatch(/<WorkbenchLayout[\s\S]*?\n\s+hideSwitcher\s*\n/)
    expect(clipSrc).toContain('hideHeaderPageGuide={isCompactHeader}')
    expect(clipSrc).toContain('data-clipboard-view-menu')
    expect(clipSrc).toContain('label="速贴视图"')
    expect(clipSrc).toContain('label="编辑视图"')
    expect(clipSrc).toContain("triggerPageGuide('plugin.builtin.clipboard-history')")
    expect(pageGuideSrc).toContain('export function triggerPageGuide(')
  })

  it('defaults cursor focus into the search input on open, warm reveal, view toggle, and OS focus arrival', () => {
    const clipSrc = read('components/workbench/ClipboardHistoryTool.tsx')
    const mainSrc = fs.readFileSync(path.join(process.cwd(), 'src/main/index.ts'), 'utf8')
    const uiIndex = read('ui/index.ts')

    expect(uiIndex).toContain('isPageGuideTourOpen')
    expect(clipSrc).toContain('pendingRevealFocusRef')
    expect(clipSrc).toContain('focusSearchInput')
    expect(clipSrc).toContain('[isWindowVisible, revealSeq, viewStyle, filterMode, focusSearchInput]')
    expect(clipSrc).toContain('if (e.button === 0) e.preventDefault()')
    expect(clipSrc).toContain("window.addEventListener('focus', handleWindowFocus)")
    expect(mainSrc).toContain('entry.win.webContents.focus()')
    expect(mainSrc).toContain("entry.pluginId === 'builtin.clipboard-history' &&")
    expect(mainSrc).toContain('!entry.win.isFocused()')
  })
})


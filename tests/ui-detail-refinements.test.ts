import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const srcRoot = path.join(process.cwd(), 'src/renderer/src')
const read = (rel: string) => fs.readFileSync(path.join(srcRoot, rel), 'utf8')

describe('UI detail refinements (6 priority controls)', () => {
  it('1. Home standalone text actions use 28px hit height and empty reminders keep a single create entry', () => {
    const home = read('components/home/HomeDashboard.tsx')
    const pluginBoard = read('components/home/HomePluginBoard.tsx')

    // Standalone header text actions raise hit height to h-7 (28px) while preserving variant="link"
    expect(pluginBoard).toMatch(/variant="link"[\s\S]{0,80}className="mv-home-plugin-center h-7\b/)
    expect(home).toMatch(/variant="link"[\s\S]{0,80}className="h-7[^"]*"[\s\S]{0,80}笔记目录/)
    expect(home).toMatch(/variant="link"[\s\S]{0,120}className="h-7[^"]*"[\s\S]{0,220}新建提醒/)

    // Reminders section renders only ONE "新建提醒" action (in section header, never duplicated in empty state)
    const reminderSection = home.match(/<section[^>]*aria-label="今日待办与提醒"[\s\S]*?<\/section>/)?.[0] ?? ''
    expect(reminderSection).not.toBe('')
    const reminderCreateMatches = reminderSection.match(/新建提醒/g) ?? []
    expect(reminderCreateMatches).toHaveLength(1)
    expect(reminderSection).toContain('暂无待办或提醒')
  })

  it('2. Tab close & outline fold use 24×24 frames, skip inactive tab close in Tab order, and announce outline state', () => {
    const controls = read('ui/ControlButtons.tsx')
    const tabsBar = read('components/NoteTabsBar.tsx')
    const outline = read('components/editor/OutlinePanel.tsx')
    const button = read('ui/Button.tsx')

    // Button respects explicit rounded-* overrides (so rounded-sm isn't beaten by rounded-lg)
    expect(button).toContain('hasRounded')

    // TabCloseButton: 24×24 real button box (w-6 h-6), 12px xs icon, inactive excluded from Tab order
    expect(controls).toContain('mv-tab-close relative w-6 h-6')
    expect(controls).toContain('tabIndex={tabIndex ?? (active ? 0 : -1)}')
    expect(controls).toContain('<Icon as={X} size="xs"')

    // NoteTabsBar: Delete closes tab and restores focus to adjacent surviving tab
    expect(tabsBar).toContain('closeTabWithKeyboardFocus')
    expect(tabsBar).toContain('data-tab-id={t.id}')
    expect(tabsBar).toContain('pendingFocusTabRef')

    // OutlinePanel: 24×24 fold button & matching 24×24 spacer, 12px chevron, aria-expanded + section name
    expect(outline).toContain('data-outline-fold')
    expect(outline).toContain('aria-expanded={!isCollapsed}')
    expect(outline).toContain("`${isCollapsed ? '展开' : '折叠'}「${node.displayText}」`")
    expect(outline).toContain('w-6 h-6 px-0 rounded-sm')
    expect(outline).toContain('<span className="w-6 h-6 shrink-0" aria-hidden="true" />')
  })

  it('3. Note list adapts row-end actions to its own width (<=280px collapses to More) without absolute overlap', () => {
    const noteList = read('components/NoteListPanel.tsx')
    const workspaceCss = read('styles/workspace.css')

    expect(noteList).toContain('NARROW_NOTE_LIST_BREAKPOINT = 280')
    expect(noteList).toContain('ResizeObserver')
    expect(noteList).toContain("data-narrow={isNarrowList ? 'true' : 'false'}")
    expect(noteList).toContain('isNarrowList ? (')

    // Row actions must be in-flow flex (never position: absolute covering lock/title)
    const actionsBlock = workspaceCss.match(/^\.mv-note-row-actions\s*\{[^}]*\}/m)?.[0] ?? ''
    expect(actionsBlock).toContain('display: flex;')
    expect(actionsBlock).toContain('flex: none;')
    expect(actionsBlock).not.toContain('position: absolute')
    expect(actionsBlock).not.toContain('backdrop-filter')
  })

  it('4. Left & right pane splitters have centered 10px hit area, 1px line, keyboard 10px step, and boundary feedback', () => {
    const indexCss = read('index.css')
    const sidebar = read('components/UnifiedSidebar.tsx')
    const editor = read('components/MarkdownEditor.tsx')
    const app = read('App.tsx')

    const resizerBlock = indexCss.match(/\.pane-resizer\s*\{[^}]*\}/)?.[0] ?? ''
    expect(resizerBlock).toContain('width: 10px;')
    expect(resizerBlock).toContain('margin-left: -5px;')
    expect(resizerBlock).toContain('margin-right: -5px;')
    expect(indexCss).toContain('.pane-resizer[data-boundary-hit=\'true\']::after')

    expect(sidebar).toContain('role="separator"')
    expect(sidebar).toContain('aria-label="调整侧边栏宽度"')
    expect(sidebar).toContain('tabIndex={0}')
    expect(sidebar).toContain('aria-valuemin={160}')
    expect(sidebar).toContain('aria-valuemax={380}')
    expect(sidebar).toContain('data-boundary-hit=')
    expect(sidebar).toContain("event.key === 'ArrowRight' ? 10 : -10")

    expect(app).toContain('handleSidebarResizeStep')
    expect(app).toContain('onResizeStep={handleSidebarResizeStep}')

    expect(editor).toContain('aria-valuemin={220}')
    expect(editor).toContain("const inspectorMaxWidth = inspectorTab === 'ai' ? 600 : 420")
    expect(editor).toContain('aria-valuemax={inspectorMaxWidth}')
    expect(editor).toContain('data-boundary-hit=')
  })

  it('5. Single-switch preference rows share one interactive label+switch control while keeping 36×20 track', () => {
    const sw = read('ui/Switch.tsx')
    const prefs = read('components/WorkspacePreferences.tsx')
    const settings = read('components/SettingsModal.tsx')

    expect(sw).toContain('id?: string')
    expect(sw).toContain('h-5 w-9')
    expect(prefs).toContain('export function SwitchPreferenceRow')
    expect(prefs).toContain('<label')
    expect(prefs).toContain('htmlFor={id}')
    expect(prefs).toContain('min-h-12')
    expect(prefs).toContain('<SwitchPreferenceRow label="侧栏显示文字"')
    expect(prefs).toContain('<SwitchPreferenceRow key={label}')
    // Multi-control / non-switch rows remain on PreferenceRow
    expect(prefs).toContain('<PreferenceRow label="正文字号">')
    expect(prefs).toContain('<PreferenceRow label="界面密度">')
    expect(settings).toContain('const SwitchSettingsRow')
  })

  it('6. Editor footer reserves max status slot width across 3 states and gives Retry Save 24px height + icon + padding', () => {
    const footer = read('components/editor/EditorFooter.tsx')

    expect(footer).toContain('mv-save-status-slot inline-grid h-6')
    expect(footer).toContain('col-start-1 row-start-1 invisible pointer-events-none')
    expect(footer).toContain('<span>已保存</span>')
    expect(footer).toContain('<span>保存中…</span>')
    expect(footer).toContain('<span>重试保存</span>')
    expect(footer).toMatch(/ref=\{retryButtonRef\}[\s\S]*?h-6[\s\S]*?px-1\.5[\s\S]*?<AlertTriangle[\s\S]*?<span>重试保存<\/span>/)
    expect(footer).toContain('retryFocusPendingRef')
  })
})

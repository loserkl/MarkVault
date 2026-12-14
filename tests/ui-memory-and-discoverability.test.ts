import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WORKSPACE_GUIDES, EDITOR_GUIDES } from '../src/renderer/src/data/pageGuides'

const srcRoot = path.join(process.cwd(), 'src/renderer/src')
const read = (rel: string) => fs.readFileSync(path.join(srcRoot, rel), 'utf8')

function stubStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
    removeItem: (key: string) => {
      map.delete(key)
    },
    clear: () => map.clear()
  })
  return map
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('Persistent UI expand/collapse & layout memory', () => {
  it('persists and restores workspace, widget, AI, and transform runner layout preferences', async () => {
    const store = stubStorage()
    const prefs = await import('../src/renderer/src/utils/prefs')

    expect(prefs.getPref('homePluginsExpanded')).toBe(false)
    expect(prefs.getPref('homeNotesTab')).toBe('recent')
    expect(prefs.getPref('homeSidebarOpen')).toBe(false)
    expect(prefs.getPref('editorSidebarOpen')).toBe('auto')
    expect(prefs.getPref('widgetNoteTasksOpen')).toBe(true)
    expect(prefs.getPref('widgetCompletedOpen')).toBe(false)
    expect(prefs.getPref('aiWideSidebarOpen')).toBe(true)
    expect(prefs.getPref('transformSplitMode')).toBe('split')
    expect(prefs.getPref('transformWrap')).toBe(true)
    expect(prefs.getPref('transformOutputView')).toBe('highlight')

    prefs.setPref('homePluginsExpanded', true)
    prefs.setPref('homeNotesTab', 'pinned')
    prefs.setPref('homeSidebarOpen', true)
    prefs.setPref('editorSidebarOpen', 'closed')
    prefs.setPref('widgetNoteTasksOpen', false)
    prefs.setPref('widgetCompletedOpen', true)
    prefs.setPref('aiWideSidebarOpen', false)
    prefs.setPref('transformSplitMode', 'second')
    prefs.setPref('transformWrap', false)
    prefs.setPref('transformOutputView', 'raw')

    expect(store.get('mv:homePluginsExpanded')).toBe('1')
    expect(store.get('mv:editorSidebarOpen')).toBe('closed')
    expect(store.get('mv:transformSplitMode')).toBe('second')

    // Simulate renderer restart with same backing localStorage
    vi.resetModules()
    const reopened = await import('../src/renderer/src/utils/prefs')
    expect(reopened.getPref('homePluginsExpanded')).toBe(true)
    expect(reopened.getPref('homeNotesTab')).toBe('pinned')
    expect(reopened.getPref('homeSidebarOpen')).toBe(true)
    expect(reopened.getPref('editorSidebarOpen')).toBe('closed')
    expect(reopened.getPref('widgetNoteTasksOpen')).toBe(false)
    expect(reopened.getPref('widgetCompletedOpen')).toBe(true)
    expect(reopened.getPref('aiWideSidebarOpen')).toBe(false)
    expect(reopened.getPref('transformSplitMode')).toBe('second')
    expect(reopened.getPref('transformWrap')).toBe(false)
    expect(reopened.getPref('transformOutputView')).toBe('raw')
  })

  it('wires persistent expand/collapse hooks in workspace, widget, and workbench tools', () => {
    expect(read('components/home/HomePluginBoard.tsx')).toContain("usePref('homePluginsExpanded')")
    expect(read('components/home/HomeDashboard.tsx')).toContain("usePref('homeNotesTab')")
    expect(read('App.tsx')).toContain("getPref('editorSidebarOpen')")
    expect(read('App.tsx')).toContain("getPref('homeSidebarOpen')")
    expect(read('components/widget/WidgetTodos.tsx')).toContain("usePref('widgetNoteTasksOpen')")
    expect(read('components/widget/WidgetTodos.tsx')).toContain("usePref('widgetCompletedOpen')")
    expect(read('components/AiAssistantPanel.tsx')).toContain("usePref('aiWideSidebarOpen')")
    expect(read('components/TransformPluginRunnerModal.tsx')).toContain("usePref('transformSplitMode')")
    expect(read('components/workbench/ApiClientTool.tsx')).toContain("useStoredBool('mv:apiClient:sidebarOpen'")
    expect(read('components/workbench/LogAnalyzerTool.tsx')).toContain("useStoredBool('mv:logAnalyzer:sourceOpen'")
    expect(read('components/workbench/DataCompareTool.tsx')).toContain("useStoredBool('mv:dataCompare:inputsOpen'")
    expect(read('components/workbench/DocumentDiffTool.tsx')).toContain("useStoredBool('mv:docDiff:inputsOpen'")
    expect(read('components/DevToolboxPluginModal.tsx')).toContain("useStoredBool('mv:devToolbox:diffInputsOpen'")
    expect(read('components/workbench/SqlWorkbenchTool.tsx')).toContain("useStoredBool('mv:sqlWorkbench:showBatchMapping'")
    expect(read('components/workbench/FolderSearchTool.tsx')).toContain("mv:folderSearch:sortBy")
  })
})

describe('Non-obvious gesture discoverability cues & focused guides', () => {
  it('surfaces subtle cues for hidden drag/right-click/double-click interactions without clutter', () => {
    expect(read('components/home/HomePluginBoard.tsx')).toContain('拖动排序 · 右键管理')
    expect(read('components/home/HomePluginBoard.tsx')).toContain('拖动排序 · 右键固定或设快捷键')
    expect(read('components/PluginCenterModal.tsx')).toContain('拖动排序 · 右键管理')
    expect(read('components/home/HomeDashboard.tsx')).toContain('右键更多操作')
    expect(read('components/NoteTabsBar.tsx')).toContain('拖动排序 · 右键更多操作')
    expect(read('components/editor/OutlinePanel.tsx')).toContain('右键章节操作')
    expect(read('components/NoteListPanel.tsx')).toContain('右键更多 · 可拖动')
    expect(read('components/workbench/CommandLibraryTool.tsx')).toContain('双击直接复制命令')
  })

  it('targets hidden gestures directly in home and editor auto-start guides', () => {
    const [firstHome] = WORKSPACE_GUIDES.home.items
    expect(firstHome[0]).toContain('右键')
    expect(firstHome[2]).toEqual(['.mv-home-plugin-card[data-plugin-id]', '.mv-home-plugins'])
    expect(WORKSPACE_GUIDES.home.items.some(([, desc]) => desc.includes('5分钟后每隔1小时喝水'))).toBe(true)

    const editorDescs = EDITOR_GUIDES.edit.items.map(([, desc]) => desc).join(' ')
    expect(editorDescs).toContain('/')
    expect(editorDescs).toContain('[[')
  })
})

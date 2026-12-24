import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  isPluginInvokeCapability,
  resolvePluginInvokeClipboardText
} from '../src/shared/pluginInvoke'

const root = process.cwd()

describe('Headless implicit plugin invocation', () => {
  it('recognizes only registered plugin capability pairs', () => {
    expect(isPluginInvokeCapability('builtin.ocr-tool', 'recognize')).toBe(true)
    expect(isPluginInvokeCapability('builtin.universal-box', 'stash')).toBe(true)
    expect(isPluginInvokeCapability('builtin.file-shelf', 'add-paths')).toBe(true)

    expect(isPluginInvokeCapability('builtin.ocr-tool', 'unknown')).toBe(false)
    expect(isPluginInvokeCapability('builtin.unknown', 'recognize')).toBe(false)
  })

  it('extracts non-empty OCR text for automatic clipboard writeback', () => {
    expect(
      resolvePluginInvokeClipboardText('builtin.ocr-tool', 'recognize', {
        text: 'hello world',
        table: '',
        charCount: 11,
        lineCount: 1
      })
    ).toBe('hello world')

    expect(
      resolvePluginInvokeClipboardText('builtin.ocr-tool', 'recognize', {
        text: '   \n  ',
        table: '',
        charCount: 6,
        lineCount: 0
      })
    ).toBeNull()

    expect(
      resolvePluginInvokeClipboardText('builtin.universal-box', 'stash', {
        count: 1,
        totalItems: 3,
        boxId: null
      })
    ).toBeNull()
  })

  it('wires plugin:invoke through main, preload, and ClipboardActions', () => {
    const mainSrc = fs.readFileSync(path.join(root, 'src/main/index.ts'), 'utf8')
    const preloadSrc = fs.readFileSync(path.join(root, 'src/preload/index.ts'), 'utf8')
    const actionsSrc = fs.readFileSync(
      path.join(root, 'src/renderer/src/components/workbench/ClipboardActions.tsx'),
      'utf8'
    )

    expect(mainSrc).toContain("'plugin:invoke'")
    expect(mainSrc).toContain('isPluginInvokeCapability(pluginId, action)')
    expect(mainSrc).toContain('resolvePluginInvokeClipboardText(pluginId, action, result)')
    expect(mainSrc).toContain('clipboardHistoryService.syncNow()')
    expect(preloadSrc).toContain("ipcRenderer.invoke('plugin:invoke', request)")
    expect(actionsSrc).toContain("pluginId: 'builtin.ocr-tool'")
    expect(actionsSrc).toContain('copyToClipboard: true')
    expect(actionsSrc).toContain("pluginId: 'builtin.universal-box'")
    expect(actionsSrc).toContain("pluginId: 'builtin.file-shelf'")
    expect(actionsSrc).toContain('在 OCR 中打开')
  })
})

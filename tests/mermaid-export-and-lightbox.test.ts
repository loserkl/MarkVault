import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  hasSvgForeignObject,
  parseMermaidSvgDimensions
} from '../src/renderer/src/utils/mermaidExport'

const ROOT = path.resolve(__dirname, '..')

describe('Mermaid flowchart copy-as-image & lightbox preview', () => {
  it('detects foreignObject HTML labels and parses viewBox or width/height SVG dimensions accurately', () => {
    const htmlLabelSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100%" style="max-width: 1620px;" viewBox="0 0 1620.5 480.25"><g><foreignObject width="120" height="24"><div>hello</div></foreignObject></g></svg>'
    expect(hasSvgForeignObject(htmlLabelSvg)).toBe(true)
    expect(parseMermaidSvgDimensions(htmlLabelSvg)).toEqual({ width: 1620.5, height: 480.25 })

    const nativeTextSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="840" height="320"><text>hi</text></svg>'
    expect(hasSvgForeignObject(nativeTextSvg)).toBe(false)
    expect(parseMermaidSvgDimensions(nativeTextSvg)).toEqual({ width: 840, height: 320 })

    // Falls back safely when markup has no dimensions
    expect(parseMermaidSvgDimensions('<svg></svg>')).toEqual({ width: 720, height: 360 })
  })

  it('routes main-editor flowchart image copying through clipboard:write-image instead of plugin-gated workbench:write-image', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main/index.ts'), 'utf8')
    expect(mainSrc).toContain("handle('clipboard:write-image'")
    expect(mainSrc).toContain('writeImageDataUrlToClipboard(dataUrl, 16 * 1024 * 1024)')
    // Standalone workbench:write-image must remain guarded by requireWorkbench
    const wbBlock = mainSrc.slice(mainSrc.indexOf("handle('workbench:write-image'"))
    expect(wbBlock.slice(0, 450)).toContain('requireWorkbench(e.sender')

    const preloadSrc = fs.readFileSync(path.join(ROOT, 'src/preload/index.ts'), 'utf8')
    expect(preloadSrc).toContain("ipcRenderer.invoke('clipboard:write-image', dataUrl)")

    const exportSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/utils/mermaidExport.ts'), 'utf8')
    expect(exportSrc).toContain('window.api.writeClipboardImage(png.dataUrl)')
    expect(exportSrc).toContain('htmlLabels: false')
    expect(exportSrc).not.toContain('writeWorkbenchImage')

    const richSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/editor/richExtensions.tsx'), 'utf8')
    expect(richSrc).toContain('copyMermaidDiagramAsPng')
    expect(richSrc).not.toContain('writeWorkbenchImage')
  })

  it('supports click-to-enlarge flowchart lightbox across Rich, Split, and Read modes', () => {
    const richSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/editor/richExtensions.tsx'), 'utf8')
    expect(richSrc).toContain('mv-mermaid-clickable')
    expect(richSrc).toContain('openLightbox')
    expect(richSrc).toContain('大图查看')
    // Uses explicit natural pixel width rather than CSS zoom on w-fit so wide LR charts actually enlarge
    expect(richSrc).not.toContain('style={zoom !== 1 ? { zoom } : undefined}')

    const editorSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/MarkdownEditor.tsx'), 'utf8')
    expect(editorSrc).toContain('.mermaid-block.mermaid-rendered')
    expect(editorSrc).toContain('<MermaidLightboxModal')
    expect(editorSrc).toContain('setMermaidLightbox(null)')

    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/editor/MermaidLightboxModal.tsx'), 'utf8')
    expect(modalSrc).toContain('variant="lightbox"')
    expect(modalSrc).toContain('copyMermaidDiagramAsPng')
    expect(modalSrc).toContain('downloadMermaidDiagramPng')
  })
})

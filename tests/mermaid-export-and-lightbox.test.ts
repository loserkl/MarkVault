import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  hasSvgForeignObject,
  parseMermaidSvgDimensions,
  repairXhtmlVoidTagsInSvg,
  scopeMermaidSvgIds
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

  it('repairs unclosed HTML5 void tags (<br>, <hr>) emitted by Mermaid v12 inside <foreignObject>', () => {
    const mermaidV12Svg =
      '<svg id="mv-mermaid-1" viewBox="0 0 800 300"><g><foreignObject width="140" height="44"><div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel"><p>getOrderList<br>(ORDER_LIST)<br class="x">done<hr></p></span></div></foreignObject></g></svg>'
    const repaired = repairXhtmlVoidTagsInSvg(mermaidV12Svg)
    expect(repaired).toContain('<p>getOrderList<br/>(ORDER_LIST)<br class="x"/>done<hr/></p>')
    // Already self-closed tags stay untouched
    expect(repairXhtmlVoidTagsInSvg(repaired)).toBe(repaired)
  })

  it('scopes all SVG IDs, style selectors, and marker/href references without colliding prefix IDs or hex colors', () => {
    const rawSvg = [
      '<svg id="mv-mermaid-1" aria-labelledby="mv-mermaid-1-title" viewBox="0 0 400 200">',
      '<title id="mv-mermaid-1-title">Flow</title>',
      '<style>#mv-mermaid-1{color:#1e293b;background:#ffffff;} #mv-mermaid-1 .node rect{stroke:#cbd5e1;}</style>',
      '<defs><marker id="mv-mermaid-1_flowchart-v2-pointEnd"></marker></defs>',
      '<path marker-end="url(#mv-mermaid-1_flowchart-v2-pointEnd)" />',
      '<use href="#mv-mermaid-1_flowchart-v2-pointEnd" />',
      '</svg>'
    ].join('')

    const scoped = scopeMermaidSvgIds(rawSvg, 'lb1')
    expect(scoped).toContain('id="mv-mermaid-1-lb1"')
    expect(scoped).toContain('aria-labelledby="mv-mermaid-1-title-lb1"')
    expect(scoped).toContain('id="mv-mermaid-1-title-lb1"')
    expect(scoped).toContain('#mv-mermaid-1-lb1{color:#1e293b;background:#ffffff;}')
    expect(scoped).toContain('#mv-mermaid-1-lb1 .node rect{stroke:#cbd5e1;}')
    expect(scoped).toContain('id="mv-mermaid-1_flowchart-v2-pointEnd-lb1"')
    expect(scoped).toContain('marker-end="url(#mv-mermaid-1_flowchart-v2-pointEnd-lb1)"')
    expect(scoped).toContain('href="#mv-mermaid-1_flowchart-v2-pointEnd-lb1"')
    // Must not corrupt prefix-sharing IDs into double-suffixed IDs
    expect(scoped).not.toContain('mv-mermaid-1-lb1_flowchart')
  })

  it('routes main-editor flowchart image copying through clipboard:write-image and passes top-level htmlLabels to Mermaid v12', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main/index.ts'), 'utf8')
    expect(mainSrc).toContain("handle('clipboard:write-image'")
    expect(mainSrc).toContain('writeImageDataUrlToClipboard(dataUrl, 16 * 1024 * 1024)')
    // Standalone workbench:write-image must remain guarded by requireWorkbench
    const wbBlock = mainSrc.slice(mainSrc.indexOf("handle('workbench:write-image'"))
    expect(wbBlock.slice(0, 450)).toContain('requireWorkbench(e.sender')

    const preloadSrc = fs.readFileSync(path.join(ROOT, 'src/preload/index.ts'), 'utf8')
    expect(preloadSrc).toContain("ipcRenderer.invoke('clipboard:write-image', dataUrl)")

    const rendererSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/utils/mermaidRenderer.ts'), 'utf8')
    // Top-level htmlLabels is required in Mermaid v12 so htmlLabels: false genuinely suppresses <foreignObject>
    const initBlock = rendererSrc.slice(
      rendererSrc.indexOf('mermaid.initialize({'),
      rendererSrc.indexOf('flowchart: {')
    )
    expect(initBlock).toContain('htmlLabels,')

    const exportSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/utils/mermaidExport.ts'), 'utf8')
    expect(exportSrc).toContain('window.api.writeClipboardImage(png.dataUrl)')
    expect(exportSrc).toContain('htmlLabels: false')
    expect(exportSrc).toContain('repairXhtmlVoidTagsInSvg')
    // Must load <foreignObject> SVGs via data URI instead of blob URL to prevent Chromium canvas tainting
    expect(exportSrc).toContain('if (hasSvgForeignObject(serializedSvg))')
    expect(exportSrc).not.toContain('writeWorkbenchImage')

    const richSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/editor/richExtensions.tsx'), 'utf8')
    expect(richSrc).toContain('copyMermaidDiagramAsPng')
    expect(richSrc).not.toContain('writeWorkbenchImage')
  })

  it('isolates lazy MermaidLightboxModal inside FeatureBoundary and prevents layout/ID/drag regressions', () => {
    const richSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/editor/richExtensions.tsx'), 'utf8')
    expect(richSrc).toContain('mv-mermaid-clickable')
    expect(richSrc).toContain('openLightbox')
    expect(richSrc).toContain('大图查看')
    expect(richSrc).toContain('baseDisplayWidth')
    expect(richSrc).toContain('hasActiveDomTextSelection()')
    expect(richSrc).not.toContain('style={zoom !== 1 ? { zoom } : undefined}')

    const editorSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/MarkdownEditor.tsx'), 'utf8')
    expect(editorSrc).toContain('.mermaid-block.mermaid-rendered')
    expect(editorSrc).toContain('setMermaidLightbox(null)')
    // Lazy MermaidLightboxModal MUST sit inside FeatureBoundary so first click never suspends <MainApp />!
    const lightboxBlock = editorSrc.slice(editorSrc.indexOf('<LazyPresence open={Boolean(mermaidLightbox)}>'))
    expect(lightboxBlock).toContain('<FeatureBoundary>')
    expect(lightboxBlock).toContain('<MermaidLightboxModal')

    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/editor/MermaidLightboxModal.tsx'), 'utf8')
    expect(modalSrc).toContain('variant="lightbox"')
    expect(modalSrc).toContain('scopeMermaidSvgIds')
    expect(modalSrc).toContain('backdropMouseDownRef')
    expect(modalSrc).toContain('w-max min-w-full min-h-full')
    expect(modalSrc).toContain('copyMermaidDiagramAsPng')
    expect(modalSrc).toContain('downloadMermaidDiagramPng')

    const cssSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/index.css'), 'utf8')
    expect(cssSrc).toContain('.mermaid-block svg foreignObject p')
  })
})

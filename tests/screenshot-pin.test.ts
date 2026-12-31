import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  clampPinOpacity,
  clampPinPositionToArea,
  clampPinZoom,
  computeExactPinBounds,
  computeInitialPinBounds,
  computeRotatedPinBounds,
  computeSelectionToolbarPos,
  computeZoomedPinBounds,
  detectPngScaleFactor,
  findCaptureDisplaySource,
  MAX_PIN_OPACITY,
  MAX_PIN_ZOOM,
  MIN_PIN_EDGE,
  MIN_PIN_OPACITY,
  MIN_PIN_ZOOM,
  type PinBounds
} from '../src/shared/pinGeometry'
import {
  ANNOTATION_SWATCHES,
  BLUR_PRESETS,
  formatPickedColor,
  keyboardEventToAccelerator,
  MOSAIC_PRESETS,
  rgbToHex,
  rgbToHslString,
  stripDataUrlPrefix
} from '../src/renderer/src/utils/screenshotAnnotation'
import {
  detectUiElementRectAtPoint,
  resolveSnapCandidatesAtPoint,
  type PixelSurface
} from '../src/renderer/src/utils/captureElementDetect'
import { PluginStore } from '../src/main/plugins/pluginStore'

const workArea: PinBounds = { x: 0, y: 25, width: 1440, height: 875 }
const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

function buildMockPngWithPhys(pxPerMeter: number): Uint8Array {
  // Minimal valid PNG header + pHYs chunk + IDAT marker
  const buf = new Uint8Array(8 + 21 + 12)
  // PNG signature
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const view = new DataView(buf.buffer)
  // pHYs chunk length = 9
  view.setUint32(8, 9, false)
  buf.set([0x70, 0x48, 0x59, 0x73], 12) // 'pHYs'
  view.setUint32(16, pxPerMeter, false)
  view.setUint32(20, pxPerMeter, false)
  buf[24] = 1 // meter unit
  // CRC placeholder (4 bytes at 25..28)
  // IDAT chunk length = 0
  view.setUint32(29, 0, false)
  buf.set([0x49, 0x44, 0x41, 0x54], 33)
  return buf
}

describe('pinGeometry — floating screenshot pin bounds & transforms', () => {
  it('clamps opacity and zoom safely within defined ranges', () => {
    expect(clampPinOpacity(0.01)).toBe(MIN_PIN_OPACITY)
    expect(clampPinOpacity(1.8)).toBe(MAX_PIN_OPACITY)
    expect(clampPinOpacity(0.754)).toBe(0.75)
    expect(clampPinOpacity(Number.NaN)).toBe(1)

    expect(clampPinZoom(0.05)).toBe(MIN_PIN_ZOOM)
    expect(clampPinZoom(12)).toBe(MAX_PIN_ZOOM)
    expect(clampPinZoom(1.337)).toBe(1.34)
    expect(clampPinZoom(Number.POSITIVE_INFINITY)).toBe(1)
  })

  it('keeps medium screenshots at 1:1 logical size near cursor and scales down oversized captures', () => {
    const normal = computeInitialPinBounds(420, 260, { x: 600, y: 400 }, workArea)
    expect(normal.width).toBe(420)
    expect(normal.height).toBe(260)
    expect(normal.x).toBeGreaterThanOrEqual(workArea.x)
    expect(normal.y).toBeGreaterThanOrEqual(workArea.y)

    const huge = computeInitialPinBounds(2400, 1600, { x: 700, y: 450 }, workArea)
    expect(huge.width).toBeLessThanOrEqual(Math.round(workArea.width * 0.72))
    expect(huge.height).toBeLessThanOrEqual(Math.round(workArea.height * 0.72))
    expect(Math.abs(huge.width / huge.height - 1.5)).toBeLessThan(0.05)

    const tiny = computeInitialPinBounds(20, 30, { x: 100, y: 100 }, workArea)
    expect(tiny.width).toBeGreaterThanOrEqual(MIN_PIN_EDGE)
    expect(tiny.height).toBeGreaterThanOrEqual(MIN_PIN_EDGE)
  })

  it('places in-place pinned screenshot at exact selection coordinates', () => {
    const exact = computeExactPinBounds(460, 280, { x: 220, y: 140 }, { x: 0, y: 0, width: 1440, height: 900 })
    expect(exact).toEqual({ x: 220, y: 140, width: 460, height: 280 })
  })

  it('detects 1x / 2x / 3x Retina scale factors from PNG pHYs DPI metadata', () => {
    expect(detectPngScaleFactor(buildMockPngWithPhys(2835))).toBe(1) // 72 DPI
    expect(detectPngScaleFactor(buildMockPngWithPhys(5669))).toBe(2) // 144 DPI (macOS 2x)
    expect(detectPngScaleFactor(buildMockPngWithPhys(8504))).toBe(3) // 216 DPI (3x)
    expect(detectPngScaleFactor(new Uint8Array([1, 2, 3]))).toBe(1)
  })

  it('positions floating capture toolbar below, above, or inside viewport edges', () => {
    const viewport = { width: 1440, height: 900 }
    const toolbar = { width: 500, height: 44 }

    // Normal center selection -> placed below right-aligned
    const below = computeSelectionToolbarPos({ x: 300, y: 200, width: 600, height: 300 }, viewport, toolbar)
    expect(below.y).toBe(508)
    expect(below.x).toBe(400)

    // Near bottom edge -> flips above selection
    const above = computeSelectionToolbarPos({ x: 300, y: 650, width: 600, height: 220 }, viewport, toolbar)
    expect(above.y).toBe(650 - 44 - 8)

    // Full-screen selection -> sits safely inside bottom
    const inside = computeSelectionToolbarPos({ x: 0, y: 0, width: 1440, height: 900 }, viewport, toolbar)
    expect(inside.y).toBeGreaterThanOrEqual(10)
    expect(inside.y + toolbar.height).toBeLessThanOrEqual(viewport.height - 10)
  })

  it('preserves window center when zooming in and out and clamps to work area', () => {
    const start: PinBounds = { x: 500, y: 300, width: 400, height: 200 }
    const cxBefore = start.x + start.width / 2
    const cyBefore = start.y + start.height / 2

    const zoomedIn = computeZoomedPinBounds(start, 400, 200, 1.5, workArea)
    expect(zoomedIn.zoom).toBe(1.5)
    expect(zoomedIn.bounds.width).toBe(600)
    expect(zoomedIn.bounds.height).toBe(300)
    expect(zoomedIn.bounds.x + zoomedIn.bounds.width / 2).toBe(cxBefore)
    expect(zoomedIn.bounds.y + zoomedIn.bounds.height / 2).toBe(cyBefore)

    const zoomedMin = computeZoomedPinBounds(start, 400, 200, 0.05, workArea)
    expect(zoomedMin.bounds.width).toBeGreaterThanOrEqual(MIN_PIN_EDGE)
    expect(zoomedMin.bounds.height).toBeGreaterThanOrEqual(MIN_PIN_EDGE)
  })

  it('swaps width and height around center when rotating 90 degrees', () => {
    const start: PinBounds = { x: 400, y: 200, width: 480, height: 240 }
    const rotated = computeRotatedPinBounds(start, workArea)
    expect(rotated.width).toBe(240)
    expect(rotated.height).toBe(480)
    expect(rotated.x + rotated.width / 2).toBe(start.x + start.width / 2)
    expect(rotated.y + rotated.height / 2).toBe(start.y + start.height / 2)
  })

  it('keeps dragged pin reachable inside work area', () => {
    const farLeft = clampPinPositionToArea(-2000, -500, 300, 200, workArea)
    expect(farLeft.x + 300).toBeGreaterThanOrEqual(workArea.x + 24)
    expect(farLeft.y).toBeGreaterThanOrEqual(workArea.y)

    const farRight = clampPinPositionToArea(5000, 3000, 300, 200, workArea)
    expect(farRight.x).toBeLessThanOrEqual(workArea.x + workArea.width - 24)
    expect(farRight.y).toBeLessThanOrEqual(workArea.y + workArea.height - 24)
  })
})

describe('screenshot annotation helpers & builtin plugin registration', () => {
  it('strips data URL prefix, formats HEX/RGB/HSL colors, and provides valid palette & redaction presets', () => {
    expect(stripDataUrlPrefix('data:image/png;base64,iVBORw0KGgo=')).toBe('iVBORw0KGgo=')
    expect(stripDataUrlPrefix('rawBase64==')).toBe('rawBase64==')
    expect(rgbToHex(59, 130, 246)).toBe('#3B82F6')
    expect(rgbToHex(0, 255, 15)).toBe('#00FF0F')
    expect(formatPickedColor(59, 130, 246, 'hex')).toBe('#3B82F6')
    expect(formatPickedColor(59, 130, 246, 'rgb')).toBe('rgb(59, 130, 246)')
    expect(rgbToHslString(59, 130, 246)).toBe('hsl(217, 91%, 60%)')
    expect(formatPickedColor(255, 0, 0, 'hsl')).toBe('hsl(0, 100%, 50%)')
    expect(ANNOTATION_SWATCHES.length).toBeGreaterThanOrEqual(8)
    expect(MOSAIC_PRESETS.length).toBe(3)
    expect(BLUR_PRESETS.length).toBe(3)
    for (const sw of ANNOTATION_SWATCHES) {
      expect(sw.hex).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })

  it('detects inner UI card bounds even over text strokes and orders snap hierarchy [element, window, screen]', () => {
    const w = 400
    const h = 300
    const data = new Uint8ClampedArray(w * h * 4)
    const fillRect = (x0: number, y0: number, rw: number, rh: number, r: number, g: number, b: number) => {
      for (let y = y0; y < y0 + rh; y++) {
        for (let x = x0; x < x0 + rw; x++) {
          const idx = (y * w + x) * 4
          data[idx] = r
          data[idx + 1] = g
          data[idx + 2] = b
          data[idx + 3] = 255
        }
      }
    }
    // Dark window background
    fillRect(0, 0, w, h, 30, 34, 42)
    // Distinct white UI card at (60, 50, 180, 100)
    fillRect(60, 50, 180, 100, 248, 250, 252)
    // Simulate a small dark text glyph inside the card around (140, 96)
    fillRect(138, 94, 4, 8, 20, 20, 20)

    const surface: PixelSurface = { width: w, height: h, data }
    const detected = detectUiElementRectAtPoint(surface, 140, 96, { x: 0, y: 0, width: w, height: h })
    expect(detected).not.toBeNull()
    expect(Math.abs(detected!.x - 60)).toBeLessThanOrEqual(2)
    expect(Math.abs(detected!.y - 50)).toBeLessThanOrEqual(2)
    expect(Math.abs(detected!.width - 180)).toBeLessThanOrEqual(4)
    expect(Math.abs(detected!.height - 100)).toBeLessThanOrEqual(4)

    const hierarchy = resolveSnapCandidatesAtPoint({
      x: 140,
      y: 96,
      viewport: { width: w, height: h },
      windowBounds: { x: 0, y: 0, width: w, height: h },
      osWindows: [{ ownerName: 'Chrome', title: 'Docs', x: 10, y: 10, width: 340, height: 240 }],
      surface
    })
    expect(hierarchy.map((c) => c.kind)).toEqual(['element', 'window', 'screen'])
    expect(hierarchy[1].label).toContain('Chrome')

    // Card with a contrasting top header bar must never collapse or drop cursor containment in Pass 2
    fillRect(60, 50, 180, 28, 37, 99, 235)
    const bodyDetected = detectUiElementRectAtPoint(surface, 140, 115, { x: 0, y: 0, width: w, height: h })
    expect(bodyDetected).not.toBeNull()
    expect(bodyDetected!.x).toBeLessThanOrEqual(140)
    expect(bodyDetected!.x + bodyDetected!.width).toBeGreaterThanOrEqual(140)
    expect(bodyDetected!.y).toBeLessThanOrEqual(115)
    expect(bodyDetected!.y + bodyDetected!.height).toBeGreaterThanOrEqual(115)
  })

  it('records global shortcut accelerators cleanly including macOS Option+Key and bare F-keys', () => {
    expect(
      keyboardEventToAccelerator({ key: 'A', code: 'KeyA', metaKey: true }, true)
    ).toBe('Command+A')
    expect(
      keyboardEventToAccelerator({ key: 'A', code: 'KeyA', metaKey: true }, false)
    ).toBe('Super+A')
    expect(
      keyboardEventToAccelerator({ key: 'å', code: 'KeyA', altKey: true })
    ).toBe('Alt+A')
    expect(
      keyboardEventToAccelerator({ key: 'A', code: 'KeyA', ctrlKey: true, shiftKey: true })
    ).toBe('Control+Shift+A')
    expect(keyboardEventToAccelerator({ key: 'F1', code: 'F1' })).toBe('F1')
    expect(keyboardEventToAccelerator({ key: 'a', code: 'KeyA' })).toBeNull()
    expect(keyboardEventToAccelerator({ key: 'Alt', code: 'AltLeft', altKey: true })).toBeNull()
  })

  it('authorizes ScreenshotService capture/pin windows and enforces Windows/memory safeguards', () => {
    const mainSrc = fs.readFileSync(path.join(process.cwd(), 'src/main/index.ts'), 'utf8')
    expect(mainSrc).toContain('screenshotService?.isOwnedWebContents(event.sender, frame)')
    expect(mainSrc).toContain('keepInTrayOnClose')
    expect(mainSrc).toContain("appTray.on('double-click'")
    expect(mainSrc).toContain("app.setAppUserModelId('com.markvault.app')")
    expect(mainSrc).toContain('app.requestSingleInstanceLock()')
    expect(mainSrc).toContain('widgetWindow.setMenu(null)')
    expect(mainSrc).toContain('alertWindow.setMenu(null)')

    expect(mainSrc).toContain("scheme: 'capture-frame'")
    expect(mainSrc).toContain("protocol.handle('capture-frame'")
    expect(mainSrc).toContain('hideWidgetForCapture')
    expect(mainSrc).toContain('restoreWidgetAfterCapture')
    expect(mainSrc).toContain('prewarmCaptureOverlay')
    expect(mainSrc).toContain('destroyWarmCaptureWindow')

    const viteCfgSrc = fs.readFileSync(path.join(process.cwd(), 'electron.vite.config.ts'), 'utf8')
    expect(viteCfgSrc).toMatch(/img-src[^"]*capture-frame:/)
    expect(viteCfgSrc).toMatch(/connect-src[^"]*capture-frame:/)

    const serviceSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/main/plugins/screenshotService.ts'),
      'utf8'
    )
    expect(serviceSrc).toContain('SetThreadDpiAwarenessContext')
    expect(serviceSrc).toContain('screen.screenToDipRect')
    expect(serviceSrc).toContain("'-EncodedCommand', WIN32_WINDOW_LIST_COMMAND")
    expect(serviceSrc).toContain('transparent: false')
    expect(serviceSrc).toContain('[Console]::OutputEncoding = [System.Text.Encoding]::UTF8')
    expect(serviceSrc).toContain('windowsHide: true')
    expect(serviceSrc).toContain('win.setMenu(null)')
    expect(serviceSrc).toContain('MAX_HISTORY_TOTAL_BYTES')
    expect(serviceSrc).toContain('notifyPinMetaChanged')
    expect(serviceSrc).toContain('capture-frame://frame/')
    expect(serviceSrc).toContain('readImageHeaderFromFile')
    expect(serviceSrc).toContain('cur.memoryBuffer = null')
    expect(serviceSrc).toContain('cleanupTempFile')
    expect(serviceSrc).toContain('parkCaptureWindow')
    expect(serviceSrc).toContain('hideWidgetForCapture')
    expect(serviceSrc).toContain('readImageHeaderSize')
    expect(serviceSrc).toContain('wrapBgraAsBmp')

    const pipelineSrc = fs.readFileSync(path.join(process.cwd(), 'src/main/sync/pipeline.ts'), 'utf8')
    expect(pipelineSrc).toContain('windowsHide: true')

    const converterSrc = fs.readFileSync(path.join(process.cwd(), 'src/main/core/converter.ts'), 'utf8')
    expect(converterSrc).toContain('windowsHide: true')
    expect(converterSrc).toContain('MV_DOC_IN')
  })

  it('never substitutes another monitor when the requested capture source is missing', () => {
    const primary = { display_id: '1', name: 'Primary' }
    const secondary = { display_id: '2', name: 'Secondary' }
    const unknown = { display_id: '', name: 'Unknown' }
    expect(findCaptureDisplaySource([primary, secondary], 2, 2)).toBe(secondary)
    expect(findCaptureDisplaySource([primary, unknown], 2, 2)).toBeUndefined()
    expect(findCaptureDisplaySource([primary], 2, 2)).toBeUndefined()
    expect(findCaptureDisplaySource([unknown], 2, 1)).toBe(unknown)
    expect(findCaptureDisplaySource([], 2, 1)).toBeUndefined()
  })

  it('hides the opaque capture panel before deferring capture:reset and 16x16 shrink to prevent completion screen flash', () => {
    const serviceSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/main/plugins/screenshotService.ts'),
      'utf8'
    )
    const parkMatch = serviceSrc.match(/private parkCaptureWindow\(win: BrowserWindow\): void \{[\s\S]*?\n  \}/)
    expect(parkMatch).toBeTruthy()
    const body = parkMatch![0]
    const hideIdx = body.indexOf('win.hide()')
    const resetIdx = body.indexOf("win.webContents.send('capture:reset')")
    const timerIdx = body.indexOf('this.parkCleanupTimer = setTimeout')
    expect(hideIdx).toBeGreaterThan(-1)
    expect(timerIdx).toBeGreaterThan(hideIdx)
    expect(resetIdx).toBeGreaterThan(timerIdx)
  })

  it('registers builtin.screenshot-pin in PluginStore with camera icon and Mod+Shift+A shortcut', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-shot-plugin-'))
    tempDirs.push(dir)
    const store = new PluginStore(dir)
    const shot = store.listPlugins().find((p) => p.manifest.id === 'builtin.screenshot-pin')
    expect(shot).toBeDefined()
    expect(shot?.builtin).toBe(true)
    expect(shot?.enabled).toBe(true)
    expect(shot?.pinned).toBe(true)
    expect(shot?.manifest.icon).toBe('camera')
    expect(shot?.manifest.shortcut).toBe('Mod+Shift+A')
    expect(() => store.uninstallPlugin('builtin.screenshot-pin')).toThrow(/内置插件不可卸载/)
  })

  it('offloads screenshot history full-res frames to screenshot-blobs and serves capture-frame://history zero-copy across copy/save/pin/insert', () => {
    const serviceSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/main/plugins/screenshotService.ts'),
      'utf8'
    )
    expect(serviceSrc).toContain("'capture-frame://history/'")
    expect(serviceSrc).toContain('screenshot-blobs')
    expect(serviceSrc).toContain('getHistoryImageResource(')
    expect(serviceSrc).toContain('resolveImageBuffer(')
    expect(serviceSrc).toContain('resolveImageDataUrl(')

    const mainSrc = fs.readFileSync(path.join(process.cwd(), 'src/main/index.ts'), 'utf8')
    expect(mainSrc).toContain("url.host === 'history'")
    expect(mainSrc).toContain('screenshotService?.getHistoryImageResource(')

    const modalSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/ScreenshotPluginModal.tsx'),
      'utf8'
    )
    expect(modalSrc).toContain("activeImage.dataUrl.startsWith('capture-frame://')")
    expect(modalSrc).toContain('resolveImageSourceToDataUrl(')
  })

  it('isolates capture and pin overlay zoom from mainWindow HostZoomMap and preserves 100% full-screen viewport across displays', () => {
    const serviceSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/main/plugins/screenshotService.ts'),
      'utf8'
    )
    const overlaySrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/ScreenCaptureOverlay.tsx'),
      'utf8'
    )
    const mainSrc = fs.readFileSync(path.join(process.cwd(), 'src/main/index.ts'), 'utf8')

    // Query-key zoom isolation on file:// + explicit zoomFactor 1.0 lock
    expect(serviceSrc).toContain("urlObj.searchParams.set('mv_win', 'capture')")
    expect(serviceSrc).toContain("urlObj.searchParams.set('mv_win', 'pin')")
    expect(serviceSrc).toContain('lockOverlayZoomTo100(')
    expect(serviceSrc).toContain('zoomFactor: 1.0')
    // Cross-display / mixed-DPI warm capture window invalidation + unconstrained expansion
    expect(serviceSrc).toContain('warmCaptureDisplayId')
    expect(serviceSrc).toContain('warmCaptureScaleFactor')
    expect(serviceSrc).toContain('win.setMaximumSize(0, 0)')

    // IPC sender authorization strips query string while strictly verifying entry path
    expect(mainSrc).toContain('rendererEntryUrl.split(/[?#]/, 1)[0]')
    expect(mainSrc).toContain('frame.url.split(/[?#]/, 1)[0]')

    // Overlay keeps outer dim mask spanning 100% and prefers live CSS viewport over OS DIP bounds
    expect(overlaySrc).toContain('polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0,')
    expect(overlaySrc).toContain('window.innerWidth >= 64 ? Math.round(window.innerWidth) : Math.round(actualBounds.width)')
  })
})

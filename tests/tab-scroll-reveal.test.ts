import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { computeTabScrollLeft } from '../src/renderer/src/utils/scrollItemIntoView'

describe('computeTabScrollLeft', () => {
  it('returns null when strip is hidden or active tab is comfortably visible', () => {
    expect(
      computeTabScrollLeft({
        scrollLeft: 0,
        scrollWidth: 900,
        clientWidth: 0,
        stripLeft: 0,
        stripRight: 0,
        tabLeft: 600,
        tabRight: 780
      })
    ).toBeNull()

    expect(
      computeTabScrollLeft({
        scrollLeft: 100,
        scrollWidth: 900,
        clientWidth: 400,
        stripLeft: 100,
        stripRight: 500,
        tabLeft: 160,
        tabRight: 340
      })
    ).toBeNull()
  })

  it('scrolls right and clamps to maxScroll when a newly created tab is appended offscreen', () => {
    // Strip shows [0, 400] of a 900px strip; new tab is at [720, 900]
    expect(
      computeTabScrollLeft({
        scrollLeft: 0,
        scrollWidth: 900,
        clientWidth: 400,
        stripLeft: 100,
        stripRight: 500,
        tabLeft: 820,
        tabRight: 1000
      })
    ).toBe(500)

    // Tab near the right edge clipped by overflow chevron shrinking the strip
    expect(
      computeTabScrollLeft({
        scrollLeft: 100,
        scrollWidth: 600,
        clientWidth: 380,
        stripLeft: 100,
        stripRight: 480,
        tabLeft: 320,
        tabRight: 474
      })
    ).toBe(116)
  })

  it('scrolls left and clamps to zero when active tab is offscreen to the left', () => {
    expect(
      computeTabScrollLeft({
        scrollLeft: 260,
        scrollWidth: 900,
        clientWidth: 400,
        stripLeft: 100,
        stripRight: 500,
        tabLeft: 20,
        tabRight: 180
      })
    ).toBe(158)

    expect(
      computeTabScrollLeft({
        scrollLeft: 10,
        scrollWidth: 900,
        clientWidth: 400,
        stripLeft: 100,
        stripRight: 500,
        tabLeft: 95,
        tabRight: 220
      })
    ).toBe(0)
  })

  it('keeps the start of an extra-wide active tab visible when wider than the strip', () => {
    expect(
      computeTabScrollLeft({
        scrollLeft: 0,
        scrollWidth: 500,
        clientWidth: 160,
        stripLeft: 100,
        stripRight: 260,
        tabLeft: 140,
        tabRight: 360
      })
    ).toBe(40)
  })
})

describe('NoteTabsBar auto-reveal wiring', () => {
  it('re-runs tab reveal when new tab joins tabs, title grows, or overflow button mounts', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/NoteTabsBar.tsx'),
      'utf8'
    )
    expect(src).toContain('computeTabScrollLeft')
    expect(src).toContain('pendingRevealTabIdRef')
    expect(src).toContain(
      '[activeNoteId, activeTabIndex, activeTabTitle, overflow, scrollActiveTabIntoView]'
    )
    expect(src).toContain('scrollActiveTabRef.current()')
  })
})

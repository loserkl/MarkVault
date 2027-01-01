import { ViewStateCache } from '../../utils/noteViewState'
import React, { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FileText } from 'lucide-react'
import type { Note } from '@shared/types'
import { renderMarkdownChunksWithToc, type TocHeading } from '../../utils/markdown'
import { compileAutoNoteLinkMatcher, linkifyAutoNoteTitlesInHtml } from '@shared/autoNoteLinks'
import { computeFoldedBlocks, findHeadingSectionEndIndex } from '../../utils/headingFold'
import { getLoadedKatex, loadKatex } from '../../utils/katexLoader'
import { getSyncFlowchartSvg, renderMermaidBlocksInContainer } from '../../utils/mermaidRenderer'
import { scopeMermaidSvgIds } from '../../utils/mermaidExport'
import { Button, EmptyState } from '../../ui'

export interface PreviewPaneHandle {
  jumpToHeadingIndex: (index: number) => void
  setScrollRatio: (ratio: number) => void
}

interface PreviewPaneProps {
  note: Note
  active?: boolean
  isDark: boolean
  isSplit: boolean
  heading?: React.ReactNode
  noteTitles?: readonly string[]
  previewRef: React.RefObject<HTMLDivElement | null>
  trackActiveHeading?: boolean
  onActiveHeadingChange?: (index: number) => void
  onClick: (e: React.MouseEvent<HTMLDivElement>) => void
  onOpenTemplates: () => void
  onOpenTableModal: () => void
  onHeadingsChange: (noteId: string, headings: TocHeading[]) => void
}

function flashPreviewHeading(el: HTMLElement, onDone: () => void): () => void {
  el.classList.remove('mv-heading-flash')
  void el.offsetWidth
  el.classList.add('mv-heading-flash')
  const timer = window.setTimeout(() => {
    el.classList.remove('mv-heading-flash')
    onDone()
  }, 850)
  return () => {
    window.clearTimeout(timer)
    el.classList.remove('mv-heading-flash')
  }
}

function collectPreviewTopLevelBlocks(article: HTMLElement): HTMLElement[] {
  const blocks: HTMLElement[] = []
  for (let i = 0; i < article.children.length; i++) {
    const child = article.children[i] as HTMLElement
    if (child.classList.contains('mv-preview-chunk')) {
      for (let j = 0; j < child.children.length; j++) {
        blocks.push(child.children[j] as HTMLElement)
      }
    } else {
      blocks.push(child)
    }
  }
  return blocks
}

function getPreviewHeadingLevel(el: HTMLElement): number | null {
  if (el.getAttribute('data-toc-heading') === 'true') return null
  const tag = el.tagName
  if (tag.length === 2 && tag[0] === 'H') {
    const n = tag.charCodeAt(1) - 48
    if (n >= 1 && n <= 6) return n
  }
  return null
}

function isPreviewFoldToggleHit(headingEl: HTMLElement, event: React.MouseEvent): boolean {
  const rect = headingEl.getBoundingClientRect()
  if (event.clientX >= rect.left - 44 && event.clientX <= rect.left + 2) {
    return true
  }
  if (headingEl.classList.contains('mv-heading-folded') && headingEl.textContent?.trim()) {
    const range = document.createRange()
    range.selectNodeContents(headingEl)
    const textRect = range.getBoundingClientRect()
    if (event.clientX >= textRect.right + 2 && event.clientX <= textRect.right + 128) {
      return true
    }
  }
  return false
}

const PreviewChunk = memo(({ html }: { html: string }) => (
  <div className="mv-preview-chunk" dangerouslySetInnerHTML={{ __html: html }} />
))
PreviewChunk.displayName = 'PreviewChunk'

export const PreviewPane = memo(forwardRef<PreviewPaneHandle, PreviewPaneProps>(
  (
    {
      note,
      active = true,
      isDark,
      isSplit,
      heading,
      noteTitles,
      previewRef,
      trackActiveHeading = false,
      onActiveHeadingChange,
      onClick,
      onOpenTemplates,
      onOpenTableModal,
      onHeadingsChange
    },
    ref
  ) => {
    // Debounce heavy markdown-it + hljs + KaTeX + sanitize-html compilation during live typing in split mode,
    // while keeping note switching and initial mount instantaneous!
    const [rendered, setRendered] = useState(() => ({ noteId: note.id, markdown: active ? note.contentMd : '' }))
    const [katexVersion, setKatexVersion] = useState(() => (getLoadedKatex() ? 1 : 0))
    const viewStates = useRef(new ViewStateCache<number>())
    const noteIdRef = useRef(note.id)
    noteIdRef.current = note.id
    const isSplitRef = useRef(isSplit)
    isSplitRef.current = isSplit
    const explicitModeScrollRef = useRef(false)

    // Continuously record scrollTop for current note in Reading mode (never read clamped scrollTop in cleanup!)
    useEffect(() => {
      const container = previewRef.current
      if (!container || !active || isSplit) {
        return
      }
      let rafId: number | null = null
      const onScroll = () => {
        if (rafId !== null) {
          return
        }
        rafId = requestAnimationFrame(() => {
          rafId = null
          if (!isSplitRef.current && previewRef.current) {
            viewStates.current.set(noteIdRef.current, previewRef.current.scrollTop)
          }
        })
      }
      container.addEventListener('scroll', onScroll, { passive: true })
      return () => {
        if (rafId !== null) {
          cancelAnimationFrame(rafId)
        }
        container.removeEventListener('scroll', onScroll)
      }
    }, [active, isSplit, previewRef])

    // Synchronously restore/reset scrollTop BEFORE paint on note/mode switch
    useLayoutEffect(() => {
      const container = previewRef.current
      if (!container) {
        return
      }
      if (explicitModeScrollRef.current) {
        explicitModeScrollRef.current = false
        return
      }
      container.scrollTop = isSplit ? 0 : (viewStates.current.get(note.id) ?? 0)
    }, [note.id, isSplit, previewRef])

    const scrollSpyLockUntilRef = useRef(0)
    const lastActiveIdxRef = useRef(-1)
    const cancelHeadingFlash = useRef<(() => void) | null>(null)
    // Pure DOM fold state stored in a ref (zero React re-renders & zero retained DOM nodes across notes)
    const foldedHeadingIndicesRef = useRef<Set<number>>(new Set())
    useEffect(() => () => {
      cancelHeadingFlash.current?.()
      cancelHeadingFlash.current = null
    }, [note.id])

    const renderVersionRef = useRef(0)

    useEffect(() => {
      if (!active || (rendered.noteId === note.id && rendered.markdown === note.contentMd)) {
        return
      }
      const version = ++renderVersionRef.current
      const next = { noteId: note.id, markdown: note.contentMd }
      if (rendered.noteId !== note.id || !isSplit) {
        setRendered(next)
        return
      }
      const delayMs =
        note.contentMd.length > 200_000
          ? 500
          : note.contentMd.length > 50_000
            ? 320
            : note.contentMd.length > 12_000
              ? 120
              : 32
      const timer = setTimeout(() => {
        if (renderVersionRef.current !== version || noteIdRef.current !== next.noteId) return
        setRendered(next)
      }, delayMs)
      return () => {
        clearTimeout(timer)
      }
    }, [active, note.id, note.contentMd, isSplit, rendered])

    const effectiveMd = active && (!isSplit || rendered.noteId !== note.id) ? note.contentMd : rendered.markdown

    const previewResult = useMemo(
      () => renderMarkdownChunksWithToc(effectiveMd || ''),
      // Re-run once KaTeX finishes lazy-loading on first math note
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [effectiveMd, katexVersion]
    )

    const autoLinkMatcher = useMemo(
      () => compileAutoNoteLinkMatcher(noteTitles ?? [], note.title),
      [noteTitles, note.title]
    )

    const displayChunks = useMemo(() => {
      if (autoLinkMatcher.count === 0) return previewResult.chunks
      return previewResult.chunks.map((chunk) => ({
        ...chunk,
        html: linkifyAutoNoteTitlesInHtml(chunk.html, autoLinkMatcher)
      }))
    }, [previewResult.chunks, autoLinkMatcher])

    // Clear transient heading fold indices whenever the note or rendered HTML structure changes
    useLayoutEffect(() => {
      foldedHeadingIndicesRef.current.clear()
      const article = previewRef.current?.querySelector<HTMLElement>('article.markdown-preview')
      if (!article) return
      for (const el of article.querySelectorAll<HTMLElement>('.mv-heading-folded, .mv-folded-block')) {
        el.classList.remove('mv-heading-folded', 'mv-folded-block')
        el.removeAttribute('data-mv-fold-pill')
      }
    }, [note.id, previewResult.versionKey, previewRef])

    const applyPreviewFolds = useCallback((article: HTMLElement) => {
      const blocks = collectPreviewTopLevelBlocks(article)
      const descriptors = blocks.map((el) => ({ level: getPreviewHeadingLevel(el) }))
      const { hiddenIndices, hiddenCountByHeading } = computeFoldedBlocks(
        descriptors,
        foldedHeadingIndicesRef.current
      )
      for (let i = 0; i < blocks.length; i++) {
        const el = blocks[i]
        const count = hiddenCountByHeading.get(i)
        if (count !== undefined) {
          el.classList.add('mv-heading-folded')
          el.setAttribute('data-mv-fold-pill', `··· ${count} 块`)
        } else if (el.classList.contains('mv-heading-folded')) {
          el.classList.remove('mv-heading-folded')
          el.removeAttribute('data-mv-fold-pill')
        }
        el.classList.toggle('mv-folded-block', hiddenIndices.has(i))
      }
    }, [])

    const handleContainerClick = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        const target = e.target as HTMLElement | null
        const headingEl = target?.closest?.('h1, h2, h3, h4, h5, h6') as HTMLElement | null
        const article = previewRef.current?.querySelector<HTMLElement>('article.markdown-preview')
        if (
          headingEl &&
          article &&
          (headingEl.parentElement === article || headingEl.parentElement?.parentElement === article) &&
          getPreviewHeadingLevel(headingEl) !== null &&
          isPreviewFoldToggleHit(headingEl, e)
        ) {
          const blocks = collectPreviewTopLevelBlocks(article)
          const idx = blocks.indexOf(headingEl)
          if (idx >= 0) {
            const descriptors = blocks.map((el) => ({ level: getPreviewHeadingLevel(el) }))
            const endIdx = findHeadingSectionEndIndex(descriptors, idx)
            if (endIdx > idx + 1) {
              e.preventDefault()
              const folded = foldedHeadingIndicesRef.current
              if (folded.has(idx)) folded.delete(idx)
              else folded.add(idx)
              applyPreviewFolds(article)
              return
            }
          }
        }
        onClick(e)
      },
      [applyPreviewFolds, onClick, previewRef]
    )

    useEffect(() => {
      if (!active || !previewResult.hasMath || katexVersion) {
        return
      }
      if (getLoadedKatex()) {
        setKatexVersion(1)
        return
      }
      let alive = true
      void loadKatex()
        .then(() => {
          if (alive) {
            setKatexVersion((v) => v + 1)
          }
        })
        .catch(() => undefined)
      return () => {
        alive = false
      }
    }, [active, previewResult.hasMath, katexVersion])

    useEffect(() => {
      if (active && trackActiveHeading) {
        onHeadingsChange(note.id, previewResult.headings)
      }
    }, [active, trackActiveHeading, note.id, previewResult.headings, onHeadingsChange])

    const onActiveHeadingChangeRef = useRef(onActiveHeadingChange)
    onActiveHeadingChangeRef.current = onActiveHeadingChange

    useImperativeHandle(
      ref,
      () => ({
        jumpToHeadingIndex: (index: number) => {
          const container = previewRef.current
          if (!container) {
            return
          }
          const headingEls = Array.from(
            container.querySelectorAll<HTMLElement>(
              'article h1, article h2, article h3, article h4, article h5, article h6'
            )
          ).filter(
            (el) =>
              el.getAttribute('data-toc-heading') !== 'true' && Boolean(el.textContent?.trim())
          )
          const target = headingEls[index]
          if (!target) {
            return
          }
          if (target.classList.contains('mv-folded-block') && foldedHeadingIndicesRef.current.size > 0) {
            const article = container.querySelector<HTMLElement>('article.markdown-preview')
            if (article) {
              const blocks = collectPreviewTopLevelBlocks(article)
              const targetBlockIdx = blocks.indexOf(target)
              if (targetBlockIdx >= 0) {
                const descriptors = blocks.map((el) => ({ level: getPreviewHeadingLevel(el) }))
                for (const hIdx of Array.from(foldedHeadingIndicesRef.current)) {
                  const endIdx = findHeadingSectionEndIndex(descriptors, hIdx)
                  if (targetBlockIdx > hIdx && targetBlockIdx < endIdx) {
                    foldedHeadingIndicesRef.current.delete(hIdx)
                  }
                }
                applyPreviewFolds(article)
              }
            }
          }
          // Lock scroll-spy briefly so smooth scroll frames (and bottom-of-doc clamping) never snap highlight back!
          scrollSpyLockUntilRef.current = performance.now() + 1150
          lastActiveIdxRef.current = index
          onActiveHeadingChangeRef.current?.(index)
          const targetTop = Math.max(
            0,
            container.scrollTop +
              (target.getBoundingClientRect().top - container.getBoundingClientRect().top) -
              24
          )
          container.scrollTo({
            top: targetTop,
            behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
          })
          cancelHeadingFlash.current?.()
          const cleanup = flashPreviewHeading(target, () => {
            if (cancelHeadingFlash.current === cleanup) {
              cancelHeadingFlash.current = null
            }
          })
          cancelHeadingFlash.current = cleanup
        },
        setScrollRatio: (ratio: number) => {
          const container = previewRef.current
          if (!container) {
            return
          }
          const clamped = Math.max(0, Math.min(1, ratio))
          explicitModeScrollRef.current = true
          const max = container.scrollHeight - container.clientHeight
          container.scrollTop = max > 0 ? Math.round(max * clamped) : 0
          if (!isSplitRef.current) {
            viewStates.current.set(noteIdRef.current, container.scrollTop)
          }
        }
      }),
      [previewRef]
    )

    // Only clamp Split preview code blocks whose header + content actually exceeds one full screen height.
    useLayoutEffect(() => {
      const container = previewRef.current
      if (!active || !container) return
      const updateCodeCardClamps = () => {
        const viewportH = container.clientHeight || Math.max(400, window.innerHeight - 160)
        for (const card of container.querySelectorAll<HTMLElement>('.code-card')) {
          if (card.classList.contains('code-card-truncated')) continue
          const pre = card.querySelector<HTMLElement>('pre.hljs')
          if (!pre) continue
          const header = card.querySelector<HTMLElement>('.code-card-header')
          const headerH = header?.offsetHeight ?? 42
          const exceeds = pre.scrollHeight + headerH > viewportH
          card.classList.toggle('code-card-large', exceeds)
        }
      }
      updateCodeCardClamps()
      window.addEventListener('resize', updateCodeCardClamps, { passive: true })
      return () => window.removeEventListener('resize', updateCodeCardClamps)
    }, [active, note.id, previewResult.versionKey, displayChunks, previewRef])

    // Hydrate cached Mermaid SVGs synchronously BEFORE paint so Split typing pauses NEVER collapse/flash diagrams,
    // and only observe uncached blocks for lazy async rendering.
    useLayoutEffect(() => {
      const container = previewRef.current
      if (!active || !previewResult.hasMermaid || !container) {
        return
      }
      const uncachedBlocks: HTMLElement[] = []
      let cachedIdx = 0
      for (const block of container.querySelectorAll<HTMLElement>('.mermaid-block[data-mermaid]')) {
        const encoded = block.getAttribute('data-mermaid')
        if (!encoded) {
          continue
        }
        let code = ''
        try {
          code = decodeURIComponent(encoded)
        } catch {
          code = encoded
        }
        const cached = getSyncFlowchartSvg(code, isDark)
        if (cached) {
          block.innerHTML = scopeMermaidSvgIds(cached, `pv-${++cachedIdx}`)
          block.classList.add('mermaid-rendered')
        } else {
          uncachedBlocks.push(block)
        }
      }
      if (uncachedBlocks.length === 0) {
        return
      }
      const controller = new AbortController()
      if (typeof IntersectionObserver === 'undefined') {
        for (const block of uncachedBlocks) {
          void renderMermaidBlocksInContainer(block, isDark, controller.signal)
        }
        return () => {
          controller.abort()
        }
      }
      const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting || controller.signal.aborted) {
            continue
          }
          observer.unobserve(entry.target)
          void renderMermaidBlocksInContainer(entry.target as HTMLElement, isDark, controller.signal)
        }
      }, { root: container, rootMargin: '240px 0px' })
      for (const block of uncachedBlocks) {
        observer.observe(block)
      }
      return () => {
        controller.abort()
        observer.disconnect()
      }
    }, [active, note.id, previewResult.versionKey, previewResult.hasMermaid, displayChunks, isDark, previewRef])

    // Track active heading in Preview / Split mode with cached vertical offsets + ResizeObserver
    // so scroll frames run in pure O(log H) numeric binary search with ZERO getBoundingClientRect() calls!
    useEffect(() => {
      if (!active || !trackActiveHeading) {
        return
      }
      const container = previewRef.current
      if (!container) {
        return
      }
      let scrollRaf: number | null = null
      let resizeTimer: number | null = null
      lastActiveIdxRef.current = -1
      let headingEls: HTMLElement[] = []
      let headingOffsets: number[] = []
      let maxScroll = 0
      let metricsDirty = true

      const refreshMetrics = () => {
        metricsDirty = false
        if (!container.isConnected || container.clientHeight === 0) {
          return
        }
        headingEls = Array.from(
          container.querySelectorAll<HTMLElement>(
            'article h1, article h2, article h3, article h4, article h5, article h6'
          )
        ).filter(
          (el) =>
            el.getAttribute('data-toc-heading') !== 'true' && Boolean(el.textContent?.trim())
        )
        const containerTop = container.getBoundingClientRect().top
        const currentScrollTop = container.scrollTop
        headingOffsets = new Array<number>(headingEls.length)
        for (let i = 0; i < headingEls.length; i++) {
          const el = headingEls[i]
          headingOffsets[i] = el.classList.contains('mv-folded-block')
            ? i > 0
              ? headingOffsets[i - 1]
              : 0
            : el.getBoundingClientRect().top - containerTop + currentScrollTop
        }
        maxScroll = Math.max(0, container.scrollHeight - container.clientHeight)
      }

      const computeActive = (force = false) => {
        scrollRaf = null
        if (!force && performance.now() < scrollSpyLockUntilRef.current) {
          return
        }
        if (metricsDirty) {
          refreshMetrics()
        }
        if (headingOffsets.length === 0) {
          if (force || lastActiveIdxRef.current !== -1) {
            lastActiveIdxRef.current = -1
            onActiveHeadingChangeRef.current?.(-1)
          }
          return
        }
        const currentScrollTop = container.scrollTop
        const thresholdOffset = currentScrollTop + 92
        const atBottom = maxScroll > 0 && currentScrollTop >= maxScroll - 4
        let current = 0
        if (atBottom && currentScrollTop > 0) {
          current = headingOffsets.length - 1
        } else {
          let low = 0
          let high = headingOffsets.length - 1
          while (low <= high) {
            const mid = (low + high) >>> 1
            if (headingOffsets[mid] <= thresholdOffset) {
              current = mid
              low = mid + 1
            } else {
              high = mid - 1
            }
          }
        }
        if (force || current !== lastActiveIdxRef.current) {
          lastActiveIdxRef.current = current
          onActiveHeadingChangeRef.current?.(current)
        }
      }

      const scheduleMetricsRefresh = () => {
        metricsDirty = true
        if (resizeTimer !== null) {
          window.clearTimeout(resizeTimer)
        }
        // Coalesce multi-frame sidebar/inspector drawer transitions into one layout read after settling
        resizeTimer = window.setTimeout(() => {
          resizeTimer = null
          refreshMetrics()
          computeActive(false)
        }, 120)
      }

      const unlockScrollSpy = () => {
        scrollSpyLockUntilRef.current = 0
      }

      const onScroll = () => {
        if (scrollRaf !== null) {
          return
        }
        scrollRaf = requestAnimationFrame(() => computeActive(false))
      }

      const articleEl = container.querySelector<HTMLElement>('article')
      const observer =
        typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleMetricsRefresh) : null
      if (observer) {
        observer.observe(container)
        if (articleEl) {
          observer.observe(articleEl)
        }
      }

      const initRaf = requestAnimationFrame(() => {
        refreshMetrics()
        computeActive(true)
      })
      container.addEventListener('scroll', onScroll, { passive: true })
      container.addEventListener('wheel', unlockScrollSpy, { passive: true })
      container.addEventListener('touchstart', unlockScrollSpy, { passive: true })
      container.addEventListener('pointerdown', unlockScrollSpy, { passive: true })
      return () => {
        cancelAnimationFrame(initRaf)
        if (scrollRaf !== null) {
          cancelAnimationFrame(scrollRaf)
        }
        if (resizeTimer !== null) {
          window.clearTimeout(resizeTimer)
        }
        observer?.disconnect()
        container.removeEventListener('scroll', onScroll)
        container.removeEventListener('wheel', unlockScrollSpy)
        container.removeEventListener('touchstart', unlockScrollSpy)
        container.removeEventListener('pointerdown', unlockScrollSpy)
      }
    }, [active, trackActiveHeading, note.id, previewResult.versionKey, previewRef])

    return (
      <div
        ref={previewRef}
        onClick={handleContainerClick}
        className={`mv-preview-scroll relative h-full min-w-0 overflow-y-auto mv-thin-scroll pb-[120px] ${
          isSplit ? 'mv-split-preview flex-1 basis-1/2' : 'flex-1 bg-window'
        }`}
      >
        {heading}
        {!effectiveMd.trim() ? (
          <EmptyState
            compact
            icon={<FileText className="w-8 h-8" strokeWidth={1.75} />}
            title={isSplit ? '实时预览' : '空白笔记'}
            description={
              isSplit
                ? '左侧书写，右侧实时预览'
                : '切换到写作视图开始记录'
            }
            actions={
              !note.isDeleted ? (
                <>
                  <Button variant="secondary" size="sm" onClick={onOpenTemplates}>
                    从模板新建
                  </Button>
                  <Button variant="secondary" size="sm" onClick={onOpenTableModal}>
                    插入表格
                  </Button>
                </>
              ) : undefined
            }
          />
        ) : (
          <div className={`mv-document-content ${isSplit ? '' : 'mv-document-column'}`}>
            <article key={note.id} className="markdown-preview" data-version-key={previewResult.versionKey}>
              {displayChunks.map((chunk) => (
                <PreviewChunk key={`${note.id}:${chunk.key}`} html={chunk.html} />
              ))}
            </article>
          </div>
        )}
      </div>
    )
  }
))
PreviewPane.displayName = 'PreviewPane'

export default PreviewPane

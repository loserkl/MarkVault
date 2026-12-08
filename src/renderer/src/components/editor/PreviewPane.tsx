import { ViewStateCache } from '../../utils/noteViewState'
import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { FileText } from 'lucide-react'
import type { Note } from '@shared/types'
import { renderMarkdownWithToc, type TocHeading } from '../../utils/markdown'
import { getLoadedKatex, loadKatex } from '../../utils/katexLoader'
import { renderMermaidBlocksInContainer } from '../../utils/mermaidRenderer'
import { Button, EmptyState } from '../../ui'

export interface PreviewPaneHandle {
  jumpToHeadingIndex: (index: number) => void
}

interface PreviewPaneProps {
  note: Note
  isDark: boolean
  isSplit: boolean
  heading?: React.ReactNode
  previewRef: React.RefObject<HTMLDivElement | null>
  trackActiveHeading?: boolean
  onActiveHeadingChange?: (index: number) => void
  onClick: (e: React.MouseEvent<HTMLDivElement>) => void
  onOpenTemplates: () => void
  onOpenTableModal: () => void
  onHeadingsChange: (noteId: string, headings: TocHeading[]) => void
}

function flashPreviewHeading(el: HTMLElement): void {
  el.classList.remove('mv-heading-flash')
  void el.offsetWidth
  el.classList.add('mv-heading-flash')
  window.setTimeout(() => {
    el.classList.remove('mv-heading-flash')
  }, 850)
}

export const PreviewPane = forwardRef<PreviewPaneHandle, PreviewPaneProps>(
  (
    {
      note,
      isDark,
      isSplit,
      heading,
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
    const [renderedMd, setRenderedMd] = useState(note.contentMd)
    const [katexVersion, setKatexVersion] = useState(() => (getLoadedKatex() ? 1 : 0))
    const lastNoteIdRef = useRef(note.id)
    const viewStates = useRef(new ViewStateCache<number>())
    useEffect(() => {
      const container = previewRef.current
      if (!container || isSplit) return
      const frame = requestAnimationFrame(() => { container.scrollTop = viewStates.current.get(note.id) ?? 0 })
      return () => { cancelAnimationFrame(frame); viewStates.current.set(note.id, container.scrollTop) }
    }, [note.id, isSplit, previewRef])
    const scrollSpyLockUntilRef = useRef(0)
    const lastActiveIdxRef = useRef(-1)

    useEffect(() => {
      if (lastNoteIdRef.current !== note.id || !isSplit) {
        lastNoteIdRef.current = note.id
        setRenderedMd(note.contentMd)
        return
      }
      const timer = setTimeout(() => {
        setRenderedMd(note.contentMd)
      }, 140)
      return () => clearTimeout(timer)
    }, [note.id, note.contentMd, isSplit])

    const effectiveMd = lastNoteIdRef.current !== note.id ? note.contentMd : renderedMd

    const previewResult = useMemo(
      () => renderMarkdownWithToc(effectiveMd || ''),
      // Re-run once KaTeX finishes lazy-loading on first math note
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [effectiveMd, katexVersion]
    )

    useEffect(() => {
      if (!previewResult.hasMath || getLoadedKatex()) return
      let alive = true
      void loadKatex()
        .then(() => {
          if (alive) setKatexVersion((v) => v + 1)
        })
        .catch(() => undefined)
      return () => {
        alive = false
      }
    }, [previewResult.hasMath])

    useEffect(() => {
      onHeadingsChange(note.id, previewResult.headings)
    }, [note.id, previewResult.headings, onHeadingsChange])

    const onActiveHeadingChangeRef = useRef(onActiveHeadingChange)
    onActiveHeadingChangeRef.current = onActiveHeadingChange

    useImperativeHandle(
      ref,
      () => ({
        jumpToHeadingIndex: (index: number) => {
          const container = previewRef.current
          if (!container) return
          const headingEls = Array.from(
            container.querySelectorAll<HTMLElement>(
              'article h1, article h2, article h3, article h4, article h5, article h6'
            )
          ).filter((el) => Boolean(el.textContent?.trim()))
          const target = headingEls[index]
          if (!target) return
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
          container.scrollTo({ top: targetTop, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
          flashPreviewHeading(target)
        }
      }),
      [previewRef]
    )

    useEffect(() => {
      if (!previewResult.hasMermaid || !previewRef.current) return
      const timer = setTimeout(() => {
        if (previewRef.current) void renderMermaidBlocksInContainer(previewRef.current, isDark)
      }, 80)
      return () => clearTimeout(timer)
    }, [previewResult.html, previewResult.hasMermaid, isDark, previewRef])

    // Track active heading in Preview / Split mode while scrolling (caches heading elements per render)
    useEffect(() => {
      if (!trackActiveHeading) return
      const container = previewRef.current
      if (!container) return
      let rafId: number | null = null
      lastActiveIdxRef.current = -1
      let cachedHeadingEls: HTMLElement[] | null = null

      const getHeadingEls = (): HTMLElement[] => {
        if (!cachedHeadingEls) {
          cachedHeadingEls = Array.from(
            container.querySelectorAll<HTMLElement>(
              'article h1, article h2, article h3, article h4, article h5, article h6'
            )
          ).filter((el) => Boolean(el.textContent?.trim()))
        }
        return cachedHeadingEls
      }

      const unlockScrollSpy = () => {
        scrollSpyLockUntilRef.current = 0
      }

      const computeActive = (force = false) => {
        rafId = null
        if (!force && performance.now() < scrollSpyLockUntilRef.current) return
        const headingEls = getHeadingEls()
        if (headingEls.length === 0) {
          if (force || lastActiveIdxRef.current !== -1) {
            lastActiveIdxRef.current = -1
            onActiveHeadingChangeRef.current?.(-1)
          }
          return
        }
        const threshold = container.getBoundingClientRect().top + 92
        const atBottom = container.scrollTop + container.clientHeight >= container.scrollHeight - 4
        let current = 0
        if (atBottom && container.scrollTop > 0) {
          current = headingEls.length - 1
        } else {
          for (let i = 0; i < headingEls.length; i++) {
            if (headingEls[i].getBoundingClientRect().top <= threshold) {
              current = i
            } else {
              break
            }
          }
        }
        if (force || current !== lastActiveIdxRef.current) {
          lastActiveIdxRef.current = current
          onActiveHeadingChangeRef.current?.(current)
        }
      }

      const onScroll = () => {
        if (rafId !== null) return
        rafId = requestAnimationFrame(() => computeActive(false))
      }

      const initRaf = requestAnimationFrame(() => computeActive(true))
      container.addEventListener('scroll', onScroll, { passive: true })
      container.addEventListener('wheel', unlockScrollSpy, { passive: true })
      container.addEventListener('touchstart', unlockScrollSpy, { passive: true })
      container.addEventListener('pointerdown', unlockScrollSpy, { passive: true })
      return () => {
        cancelAnimationFrame(initRaf)
        container.removeEventListener('scroll', onScroll)
        container.removeEventListener('wheel', unlockScrollSpy)
        container.removeEventListener('touchstart', unlockScrollSpy)
        container.removeEventListener('pointerdown', unlockScrollSpy)
        if (rafId !== null) cancelAnimationFrame(rafId)
      }
    }, [trackActiveHeading, note.id, previewResult.html, previewRef])

    return (
      <div
        ref={previewRef}
        onClick={onClick}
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
                ? '在左侧源码区书写 Markdown，右侧会实时同步排版效果'
                : '切换为写作或分栏视图开始记录内容'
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
          <article
            key={note.id}
            className={`markdown-preview mv-document-content ${isSplit ? '' : 'mv-document-column'}`}
            dangerouslySetInnerHTML={{ __html: previewResult.html }}
          />
        )}
      </div>
    )
  }
)
PreviewPane.displayName = 'PreviewPane'

export default PreviewPane

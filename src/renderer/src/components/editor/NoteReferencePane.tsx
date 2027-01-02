import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Columns2, ExternalLink, FileText } from 'lucide-react'
import type { Note } from '@shared/types'
import type { TocHeading } from '../../utils/markdown'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { Button, CloseButton, DropdownSelect, EmptyState, IconButton, type DropdownOption } from '../../ui'
import type { MermaidLightboxPayload } from './MermaidLightboxModal'
import { PreviewPane, type PreviewPaneHandle } from './PreviewPane'

interface NoteReferencePaneProps {
  note: Note
  isDark: boolean
  noteTitles?: readonly string[]
  fontClass: string
  fontSize: number
  docZoomScale?: number
  onOpenInMain: (noteId: string) => void
  onNavigateWikiLink: (title: string, openInMain: boolean) => void
  onOpenImageLightbox?: (src: string) => void
  onOpenMermaidLightbox?: (payload: MermaidLightboxPayload) => void
  onClose: () => void
}

export const NoteReferencePane: React.FC<NoteReferencePaneProps> = React.memo(
  ({
    note,
    isDark,
    noteTitles,
    fontClass,
    fontSize,
    docZoomScale = 1,
    onOpenInMain,
    onNavigateWikiLink,
    onOpenImageLightbox,
    onOpenMermaidLightbox,
    onClose
  }) => {
    const previewRef = useRef<HTMLDivElement | null>(null)
    const paneHandleRef = useRef<PreviewPaneHandle | null>(null)
    const noteIdRef = useRef(note.id)
    noteIdRef.current = note.id
    const [headingsState, setHeadingsState] = useState<{ noteId: string; items: TocHeading[] }>({
      noteId: '',
      items: []
    })
    const [selectedHeading, setSelectedHeading] = useState<string>('')

    useEffect(() => {
      setSelectedHeading('')
    }, [note.id])

    const handleHeadingsChange = useCallback((noteId: string, next: TocHeading[]) => {
      if (noteId !== noteIdRef.current) return
      setHeadingsState({ noteId, items: next })
      setSelectedHeading('')
    }, [])

    const headings = useMemo(
      () => (note.contentMd.trim() && headingsState.noteId === note.id ? headingsState.items : []),
      [note.contentMd, note.id, headingsState]
    )

    const headingOptions = useMemo<DropdownOption[]>(
      () =>
        headings.map((h, idx) => ({
          value: String(idx),
          label: `${'　'.repeat(Math.max(0, h.level - 1))}${h.text}`
        })),
      [headings]
    )

    const handlePreviewClick = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        const domSel = window.getSelection()
        if (domSel && !domSel.isCollapsed && domSel.toString().trim().length > 0) {
          return
        }
        const target = e.target as HTMLElement | null
        if (!target) return

        // Prevent read-only task checkboxes from toggling fake unsaved DOM checked state
        if (target.tagName === 'INPUT' && target.getAttribute('type') === 'checkbox') {
          e.preventDefault()
          return
        }

        const copyBtn = target.closest<HTMLButtonElement>('.code-copy-btn')
        if (copyBtn) {
          const encoded = copyBtn.getAttribute('data-copy-code')
          let rawCode = ''
          if (encoded) {
            try {
              rawCode = decodeURIComponent(encoded)
            } catch {
              rawCode = ''
            }
          } else {
            rawCode = copyBtn.closest('.code-card')?.querySelector('pre code')?.textContent ?? ''
          }
          if (rawCode) {
            void copyTextToClipboard(rawCode).then((ok) => {
              if (!ok || !copyBtn.isConnected) return
              copyBtn.textContent = '已复制'
              copyBtn.classList.add('copied')
              window.setTimeout(() => {
                if (!copyBtn.isConnected) return
                copyBtn.textContent = '复制'
                copyBtn.classList.remove('copied')
              }, 1500)
            })
          }
          return
        }

        const wikiEl = target.closest<HTMLElement>(
          '.md-wikilink, .md-autolink, [data-wiki-title], [data-autolink-title]'
        )
        if (wikiEl) {
          const title = (
            wikiEl.getAttribute('data-wikilink') ||
            wikiEl.getAttribute('data-wiki-title') ||
            wikiEl.getAttribute('data-autolink-title') ||
            ''
          ).trim()
          if (title) {
            e.preventDefault()
            e.stopPropagation()
            onNavigateWikiLink(title, e.metaKey || e.ctrlKey)
            return
          }
        }

        const anchor = target.closest<HTMLAnchorElement>('a[href]')
        if (anchor) {
          const href = anchor.getAttribute('href') || ''
          e.preventDefault()
          if (href.startsWith('#')) {
            let slug = href.slice(1)
            try {
              slug = decodeURIComponent(slug)
            } catch {
              // keep raw fragment
            }
            const idx = headings.findIndex((h) => h.slug === slug || h.id === slug)
            if (idx >= 0) {
              paneHandleRef.current?.jumpToHeadingIndex(idx)
            }
            return
          }
          if (/^(https?:\/\/|mailto:)/i.test(href)) {
            window.open(href, '_blank')
          }
          return
        }

        const mermaidBlock = target.closest<HTMLElement>('.mermaid-block.mermaid-rendered')
        if (mermaidBlock && onOpenMermaidLightbox) {
          const svg = mermaidBlock.querySelector('svg')
          if (svg) {
            const encoded = mermaidBlock.getAttribute('data-mermaid') ?? ''
            let decoded = ''
            try {
              decoded = decodeURIComponent(encoded)
            } catch {
              decoded = encoded
            }
            onOpenMermaidLightbox({
              code: decoded,
              svgHtml: svg.outerHTML,
              isDark,
              title: `${note.title || '对照笔记'} · 流程图预览`
            })
            return
          }
        }

        if (
          target.tagName === 'IMG' &&
          onOpenImageLightbox &&
          (target.classList.contains('md-zoomable-img') || Boolean(target.closest('.markdown-preview')))
        ) {
          const src = target.getAttribute('src')
          if (src) onOpenImageLightbox(src)
        }
      },
      [headings, isDark, note.title, onNavigateWikiLink, onOpenImageLightbox, onOpenMermaidLightbox]
    )

    return (
      <aside
        aria-label="右侧对照笔记"
        className="w-[42%] min-w-[300px] max-w-[580px] shrink-0 h-full border-l border-separator bg-window flex flex-col overflow-hidden"
      >
        <div className="h-9 px-3 border-b border-separator bg-chrome/70 flex items-center justify-between gap-2 shrink-0 select-none">
          <div className="flex items-center gap-1.5 min-w-0">
            <Columns2 className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
            <span className="px-1.5 py-0.5 rounded-sm bg-accent-soft text-accent text-micro font-medium shrink-0">
              对照
            </span>
            <span className="text-footnote font-semibold text-primary truncate" title={note.title || '无标题'}>
              {note.title || '无标题'}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {headingOptions.length > 0 && (
              <DropdownSelect
                ariaLabel="跳转到对照章节"
                size="xs"
                variant="pill"
                value={selectedHeading}
                placeholder="跳至章节…"
                options={headingOptions}
                searchable={headingOptions.length > 8}
                searchPlaceholder="筛选章节…"
                menuWidthClass="w-56"
                onChange={(val) => {
                  setSelectedHeading(val)
                  const idx = Number(val)
                  if (Number.isInteger(idx) && idx >= 0) {
                    paneHandleRef.current?.jumpToHeadingIndex(idx)
                  }
                }}
              />
            )}
            <IconButton
              size="xs"
              label="在主编辑器中打开此笔记"
              onClick={() => onOpenInMain(note.id)}
            >
              <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
            <CloseButton size="xs" label="关闭右侧对照" onClick={onClose} />
          </div>
        </div>

        <div
          key={note.id}
          className={`mv-fade-in flex-1 min-h-0 flex flex-col overflow-hidden ${fontClass}`}
          style={{
            ['--mv-font-size' as string]: `${fontSize}px`,
            ['--mv-doc-zoom' as string]: docZoomScale
          }}
        >
          {!note.contentMd.trim() ? (
            <div className="flex-1 flex items-center justify-center p-6">
              <EmptyState
                compact
                icon={<FileText className="w-8 h-8" strokeWidth={1.75} />}
                title="此笔记暂无正文"
                description="可在主编辑器中打开并开始编写内容"
                actions={
                  <Button variant="secondary" size="sm" onClick={() => onOpenInMain(note.id)}>
                    在主编辑器中打开
                  </Button>
                }
              />
            </div>
          ) : (
            <PreviewPane
              ref={paneHandleRef}
              note={note}
              active
              isDark={isDark}
              isSplit
              noteTitles={noteTitles}
              previewRef={previewRef}
              heading={
                <header className="pt-5 mb-4 pb-3 border-b border-separator/70">
                  <h1 className="text-title font-semibold text-primary break-words">
                    {note.title || '无标题'}
                  </h1>
                </header>
              }
              onClick={handlePreviewClick}
              onOpenTemplates={() => undefined}
              onOpenTableModal={() => undefined}
              onHeadingsChange={handleHeadingsChange}
            />
          )}
        </div>
      </aside>
    )
  }
)

NoteReferencePane.displayName = 'NoteReferencePane'
export default NoteReferencePane

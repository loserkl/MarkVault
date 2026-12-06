import React, { useEffect, useMemo, useRef, useState } from 'react'
import { FileText } from 'lucide-react'
import type { Note } from '@shared/types'
import { renderMarkdownWithToc, type TocHeading } from '../../utils/markdown'
import { renderMermaidBlocksInContainer } from '../../utils/mermaidRenderer'
import { Button, EmptyState } from '../../ui'

interface PreviewPaneProps {
  note: Note
  isDark: boolean
  isSplit: boolean
  previewRef: React.RefObject<HTMLDivElement | null>
  onClick: (e: React.MouseEvent<HTMLDivElement>) => void
  onOpenTemplates: () => void
  onOpenTableModal: () => void
  onHeadingsChange: (headings: TocHeading[]) => void
}

export const PreviewPane: React.FC<PreviewPaneProps> = ({
  note,
  isDark,
  isSplit,
  previewRef,
  onClick,
  onOpenTemplates,
  onOpenTableModal,
  onHeadingsChange
}) => {
  // Debounce heavy markdown-it + hljs + KaTeX + sanitize-html compilation during live typing in split mode,
  // while keeping note switching and initial mount instantaneous!
  const [renderedMd, setRenderedMd] = useState(note.contentMd)
  const lastNoteIdRef = useRef(note.id)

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

  const previewResult = useMemo(() => renderMarkdownWithToc(effectiveMd || ''), [effectiveMd])

  useEffect(() => {
    onHeadingsChange(previewResult.headings)
  }, [previewResult.headings, onHeadingsChange])

  useEffect(() => {
    if (!previewResult.hasMermaid || !previewRef.current) return
    const timer = setTimeout(() => {
      if (previewRef.current) void renderMermaidBlocksInContainer(previewRef.current, isDark)
    }, 80)
    return () => clearTimeout(timer)
  }, [previewResult.html, previewResult.hasMermaid, isDark, previewRef])

  return (
    <div
      ref={previewRef}
      onClick={onClick}
      className={`mv-preview-scroll h-full min-w-0 overflow-y-auto mv-thin-scroll px-8 pt-5 pb-44 scroll-smooth ${
        isSplit ? 'flex-1 basis-1/2 bg-list' : 'flex-1 bg-window'
      }`}
    >
      {!effectiveMd.trim() ? (
        <EmptyState
          compact
          icon={<FileText className="w-8 h-8" strokeWidth={1.5} />}
          title="实时预览"
          description="选中文字可快速格式化，输入 / 插入内容块"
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
          className="markdown-preview max-w-[760px] mx-auto mv-note-enter"
          dangerouslySetInnerHTML={{ __html: previewResult.html }}
        />
      )}
    </div>
  )
}

export default PreviewPane

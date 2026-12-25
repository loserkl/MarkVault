import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Folder as FolderIcon, Lock, ShieldCheck } from 'lucide-react'
import type { Note } from '@shared/types'
import { TagPill } from '../ui'
import { formatRelativeTime } from '../utils/format'
import { renderMarkdownWithToc } from '../utils/markdown'
import { scrollItemIntoView } from '../utils/scrollItemIntoView'

export default function QuickSearchPreview({ note, pattern, folderName }: {
  note: Note
  pattern: RegExp | null
  folderName?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [katexVersion, setKatexVersion] = useState(0)
  const compiled = useMemo(
    () => renderMarkdownWithToc(note.contentMd.slice(0, 3000)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [note.contentMd, katexVersion]
  )
  const html = compiled.html
  useEffect(() => {
    if (!compiled.hasMath) return
    let alive = true
    void import('../utils/katexLoader')
      .then(({ getLoadedKatex, loadKatex }) => {
        if (getLoadedKatex()) return
        return loadKatex().then(() => {
          if (alive) setKatexVersion((v) => v + 1)
        })
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [compiled.hasMath])
  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    root.innerHTML = html
    if (pattern) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      const nodes: Text[] = []
      while (walker.nextNode()) nodes.push(walker.currentNode as Text)
      for (const node of nodes) {
        const parts = node.data.split(pattern)
        if (parts.length === 1) continue
        const fragment = document.createDocumentFragment()
        parts.forEach((part, index) => {
          if (index % 2 === 0) fragment.append(document.createTextNode(part))
          else {
            const mark = document.createElement('mark')
            mark.className = 'mv-palette-mark'
            mark.textContent = part
            fragment.append(mark)
          }
        })
        node.replaceWith(fragment)
      }
    }
    root.querySelectorAll<HTMLElement>('a, input, button').forEach((element) => {
      element.tabIndex = -1
      if (element instanceof HTMLInputElement || element instanceof HTMLButtonElement) element.disabled = true
    })
    const viewport = root.closest<HTMLElement>('.mv-palette-preview')
    if (viewport) {
      const first = root.querySelector('mark.mv-palette-mark')
      if (first) scrollItemIntoView(viewport, first)
      else viewport.scrollTop = 0
    }
  }, [html, pattern])
  return (
    <>
      <h2 className="break-words text-headline font-semibold text-primary">{note.title || '无标题笔记'}</h2>
      <div className="mb-3 mt-2 flex flex-wrap items-center gap-1.5 text-caption text-tertiary">
        {folderName && <><FolderIcon size={13} strokeWidth={1.75} /><span>{folderName}</span>·</>}
        <span>{formatRelativeTime(note.updatedAt)}</span>
        {note.tags.map((tag) => <TagPill key={tag.id} tag={tag}/>)}
      </div>
      <div className="border-t border-separator pt-3">
        {note.isLocked && note.lockedContentRedacted ? (
          <div className="py-10 flex flex-col items-center justify-center gap-2 text-center text-secondary">
            <Lock size={20} strokeWidth={1.75} className="text-accent" />
            <p className="text-footnote">此笔记已加锁，打开后输入密码查看</p>
          </div>
        ) : note.noteKind === 'secret' ? (
          <div className="py-10 flex flex-col items-center justify-center gap-2 text-center text-secondary">
            <ShieldCheck size={22} strokeWidth={1.75} className="text-success" />
            <p className="text-footnote font-medium text-primary">专用密码文档 · 不会被 AI 识别</p>
            <p className="text-caption text-tertiary">内容默认掩码且不进入检索预览，打开后查看条目</p>
          </div>
        ) : (
          <div ref={ref} className="markdown-preview mv-palette-preview-markdown" onClick={(event) => event.preventDefault()}/>
        )}
      </div>
    </>
  )
}

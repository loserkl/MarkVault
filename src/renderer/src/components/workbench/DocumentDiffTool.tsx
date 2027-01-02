import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { useStoredBool, useStoredChoice } from '../../utils/prefs'
import { createTwoFilesPatch, diffLines, diffWordsWithSpace } from 'diff'
import {
  ArrowLeft,
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileDiff,
  FileInput,
  FileUp,
  Sparkles,
  Trash2
} from 'lucide-react'
import type { DocumentDiffHandoffFile, PluginHandoffPayload } from '@shared/workbenchTypes'
import {
  buildDiffHunksAiPayload,
  extractDiffHunks,
  formatSelectedDiffHunksMarkdown,
  type DiffHunk,
  type PairedDiffRow
} from '@shared/documentDiffHunks'
import {
  Button,
  Checkbox,
  hasOpenPortalMenu,
  IconButton,
  SatinCollapse,
  SearchField,
  SegmentedControl,
  Select
} from '../../ui'
import { isConfirmDialogOpen } from '../../hooks/useHotkeys'
import { isPageGuideTourOpen } from '../../ui/PageGuide'
import { readComparableDocument } from '../../utils/workbenchData'
import { SplitPane } from './SplitPane'
import {
  downloadLocalFile,
  formatWorkbenchError,
  PaneHeader,
  PasteClipboardButton,
  TextResultActions,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  useInitialToolText,
  type WorkbenchToolProps
} from './WorkbenchLayout'

const SAMPLE_OLD_DOC = `# MarkVault 同步架构方案

## 1. 本地存储
使用 SQLite 存储全部笔记与文件夹元数据，支持离线读写。

## 2. 冲突处理
当两端同时修改同一篇笔记时，提示用户手动合并。

## 3. 插件架构
所有插件均运行在主窗口弹窗内，退出主窗口时全部销毁。`

const SAMPLE_NEW_DOC = `# MarkVault 同步架构方案（v2）

## 1. 本地存储
笔记和文件夹结构保存在 SQLite，附件保存在本地目录。全文检索可以离线使用。

## 2. 冲突处理
两台设备同时修改同一篇笔记时，保留冲突副本，可以在应用里对比两份内容。

## 3. 插件架构
插件在独立窗口运行，关掉主窗口后仍可以使用。`

type PairedRow = PairedDiffRow

const MAX_DIFF_EDIT_LENGTH = 1_200
const MAX_DIFF_TIMEOUT_MS = 60
const DIFF_RENDER_PAGE_SIZE = 400
const MAX_INLINE_WORD_DIFF_ROWS = 600

function splitNormalizedLines(src: string): string[] {
  if (!src) return []
  const lines = src.split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

function buildPrefixSuffixPairedRows(
  leftSrc: string,
  rightSrc: string,
  linesEqual: (a: string, b: string) => boolean
): PairedRow[] {
  const oldLines = splitNormalizedLines(leftSrc)
  const newLines = splitNormalizedLines(rightSrc)
  const minLen = Math.min(oldLines.length, newLines.length)

  let prefix = 0
  while (prefix < minLen && linesEqual(oldLines[prefix], newLines[prefix])) prefix++

  let suffix = 0
  while (
    suffix < minLen - prefix &&
    linesEqual(oldLines[oldLines.length - 1 - suffix], newLines[newLines.length - 1 - suffix])
  ) {
    suffix++
  }

  const rows: PairedRow[] = []
  let leftNo = 1
  let rightNo = 1
  let id = 0

  for (let i = 0; i < prefix; i++) {
    rows.push({ id: id++, kind: 'same', leftNo: leftNo++, rightNo: rightNo++, leftText: oldLines[i], rightText: newLines[i] })
  }

  const oldMid = oldLines.slice(prefix, oldLines.length - suffix)
  const newMid = newLines.slice(prefix, newLines.length - suffix)
  const maxMid = Math.max(oldMid.length, newMid.length)
  for (let j = 0; j < maxMid; j++) {
    const l = oldMid[j]
    const r = newMid[j]
    if (l !== undefined && r !== undefined) {
      rows.push({ id: id++, kind: 'modified', leftNo: leftNo++, rightNo: rightNo++, leftText: l, rightText: r })
    } else if (l !== undefined) {
      rows.push({ id: id++, kind: 'removed', leftNo: leftNo++, leftText: l, rightText: '' })
    } else if (r !== undefined) {
      rows.push({ id: id++, kind: 'added', rightNo: rightNo++, leftText: '', rightText: r })
    }
  }

  for (let i = oldLines.length - suffix; i < oldLines.length; i++) {
    const rLine = newLines[newLines.length - suffix + (i - (oldLines.length - suffix))]
    rows.push({ id: id++, kind: 'same', leftNo: leftNo++, rightNo: rightNo++, leftText: oldLines[i], rightText: rLine })
  }

  return rows
}

function buildPairedRows(
  oldText: string,
  newText: string,
  opts: { ignoreWhitespace: boolean; ignoreCase: boolean; ignoreBlankLines: boolean }
): PairedRow[] {
  const prep = (raw: string) => {
    let lines = raw.replace(/\r\n?/g, '\n').split('\n')
    if (opts.ignoreBlankLines) lines = lines.filter((l) => l.trim().length > 0)
    return lines.join('\n')
  }
  const leftSrc = prep(oldText)
  const rightSrc = prep(newText)
  const linesEqual = (a: string, b: string) => {
    const la = opts.ignoreWhitespace ? a.trim() : a
    const lb = opts.ignoreWhitespace ? b.trim() : b
    return opts.ignoreCase ? la.toLowerCase() === lb.toLowerCase() : la === lb
  }
  const chunks = diffLines(leftSrc, rightSrc, {
    maxEditLength: MAX_DIFF_EDIT_LENGTH,
    timeout: MAX_DIFF_TIMEOUT_MS,
    ignoreWhitespace: opts.ignoreWhitespace,
    ignoreNewlineAtEof: true,
    ...(opts.ignoreCase
      ? {
          comparator: linesEqual
        }
      : {})
  })
  if (!chunks) {
    return buildPrefixSuffixPairedRows(leftSrc, rightSrc, linesEqual)
  }

  const rows: PairedRow[] = []
  let leftNo = 1
  let rightNo = 1
  let id = 0

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i]
    const lines = chunk.value.split('\n')
    if (lines.length && lines[lines.length - 1] === '') lines.pop()

    if (!chunk.added && !chunk.removed) {
      for (const line of lines) {
        rows.push({ id: id++, kind: 'same', leftNo: leftNo++, rightNo: rightNo++, leftText: line, rightText: line })
      }
      continue
    }

    // Pair consecutive removed + added blocks side-by-side for word-level intra-line diff
    if (chunk.removed && chunks[i + 1]?.added) {
      const nextChunk = chunks[++i]
      const addLines = nextChunk.value.split('\n')
      if (addLines.length && addLines[addLines.length - 1] === '') addLines.pop()
      const maxLen = Math.max(lines.length, addLines.length)
      for (let j = 0; j < maxLen; j++) {
        const l = lines[j]
        const r = addLines[j]
        if (l !== undefined && r !== undefined) {
          rows.push({ id: id++, kind: 'modified', leftNo: leftNo++, rightNo: rightNo++, leftText: l, rightText: r })
        } else if (l !== undefined) {
          rows.push({ id: id++, kind: 'removed', leftNo: leftNo++, leftText: l, rightText: '' })
        } else if (r !== undefined) {
          rows.push({ id: id++, kind: 'added', rightNo: rightNo++, leftText: '', rightText: r })
        }
      }
      continue
    }

    if (chunk.removed) {
      for (const line of lines) {
        rows.push({ id: id++, kind: 'removed', leftNo: leftNo++, leftText: line, rightText: '' })
      }
    } else if (chunk.added) {
      for (const line of lines) {
        rows.push({ id: id++, kind: 'added', rightNo: rightNo++, leftText: '', rightText: line })
      }
    }
  }
  return rows
}

function renderInlineWordDiffPair(
  left: string,
  right: string,
  allowWordDiff: boolean
): { leftNode: React.ReactNode; rightNode: React.ReactNode } {
  if (!allowWordDiff || left.length + right.length > 1200) {
    return { leftNode: left || ' ', rightNode: right || ' ' }
  }
  const parts = diffWordsWithSpace(left, right)
  const leftNodes: React.ReactNode[] = []
  const rightNodes: React.ReactNode[] = []
  for (let idx = 0; idx < parts.length; idx++) {
    const part = parts[idx]
    if (part.added) {
      rightNodes.push(
        <mark key={idx} className="bg-success/25 text-success rounded-sm px-0.5">
          {part.value}
        </mark>
      )
    } else if (part.removed) {
      leftNodes.push(
        <mark key={idx} className="bg-danger/25 text-danger rounded-sm px-0.5">
          {part.value}
        </mark>
      )
    } else {
      leftNodes.push(<span key={idx}>{part.value}</span>)
      rightNodes.push(<span key={idx}>{part.value}</span>)
    }
  }
  return {
    leftNode: leftNodes.length > 0 ? leftNodes : ' ',
    rightNode: rightNodes.length > 0 ? rightNodes : ' '
  }
}

export default function DocumentDiffTool(tool: WorkbenchToolProps) {
  const [oldName, setOldName] = useState('原文档.md')
  const [newName, setNewName] = useState('新文档.md')
  const [oldParentDir, setOldParentDir] = useState('')
  const [newParentDir, setNewParentDir] = useState('')
  const [oldText, setOldText] = useState(SAMPLE_OLD_DOC)
  useInitialToolText(tool.initialText, (txt) => {
    setOldText(txt)
    setHasUserDraft(true)
  })
  const [newText, setNewText] = useState(SAMPLE_NEW_DOC)
  const [hasUserDraft, setHasUserDraft] = useState(false)
  const [handoffSourcePluginId, setHandoffSourcePluginId] = useState<string | null>(null)
  const [pendingHandoff, setPendingHandoff] = useState<PluginHandoffPayload | null>(null)
  const [pendingFiles, setPendingFiles] = useState<[DocumentDiffHandoffFile, DocumentDiffHandoffFile] | null>(null)
  const [loadingHandoff, setLoadingHandoff] = useState(false)
  const [inputsOpen, setInputsOpen] = useStoredBool('mv:docDiff:inputsOpen', false)

  const [viewMode, setViewMode] = useStoredChoice('mv:docDiff:viewMode', ['side-by-side', 'unified'] as const, 'side-by-side')
  const [collapseUnchanged, setCollapseUnchanged] = useStoredBool('mv:docDiff:collapseUnchanged', true)
  const [expandedGaps, setExpandedGaps] = useState<Set<number>>(() => new Set())
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false)
  const [ignoreCase, setIgnoreCase] = useState(false)
  const [ignoreBlankLines, setIgnoreBlankLines] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [exportMode, setExportMode] = useState<'patch' | 'markdown'>('patch')
  const [hunkCursor, setHunkCursor] = useState(-1)
  const [selectedHunkIds, setSelectedHunkIds] = useState<Set<number>>(() => new Set())
  const [diffRenderLimit, setDiffRenderLimit] = useState(DIFF_RENDER_PAGE_SIZE)
  const [sendingToAi, setSendingToAi] = useState(false)
  const [error, setError] = useState('')

  const searchRef = useRef<HTMLInputElement | null>(null)
  const diffScrollRef = useRef<HTMLDivElement | null>(null)
  const oldFileRef = useRef<HTMLInputElement | null>(null)
  const newFileRef = useRef<HTMLInputElement | null>(null)
  const lastHandledHandoffIdRef = useRef<string | null>(null)
  const hasUserDraftRef = useRef(hasUserDraft)
  hasUserDraftRef.current = hasUserDraft

  const applyHandoffFiles = useCallback(
    async (files: [DocumentDiffHandoffFile, DocumentDiffHandoffFile], sourcePluginId: string) => {
      setLoadingHandoff(true)
      setError('')
      try {
        const [leftRes, rightRes] = await Promise.allSettled([
          window.api.readWorkbenchComparableFile(files[0].path),
          window.api.readWorkbenchComparableFile(files[1].path)
        ])
        const errors: string[] = []
        if (leftRes.status === 'fulfilled') {
          setOldName(leftRes.value.name || files[0].name)
          setOldParentDir(files[0].parentDir)
          setOldText(leftRes.value.content)
          setHasUserDraft(true)
        } else {
          errors.push(`旧版「${files[0].name}」读取失败：${formatWorkbenchError(leftRes.reason, '无法读取文档')}`)
        }
        if (rightRes.status === 'fulfilled') {
          setNewName(rightRes.value.name || files[1].name)
          setNewParentDir(files[1].parentDir)
          setNewText(rightRes.value.content)
          setHasUserDraft(true)
        } else {
          errors.push(`新版「${files[1].name}」读取失败：${formatWorkbenchError(rightRes.reason, '无法读取文档')}`)
        }
        setExpandedGaps(new Set())
        setHandoffSourcePluginId(sourcePluginId)
        if (errors.length > 0) {
          setError(`${errors.join('；')}（未受影响的一侧与既有草稿已保留）`)
        } else {
          tool.onToast(`已载入「${files[0].name}」与「${files[1].name}」`, 'success')
        }
      } finally {
        setLoadingHandoff(false)
      }
    },
    [tool]
  )

  useEffect(() => {
    const incoming = tool.handoff
    if (!incoming || incoming.kind !== 'document-diff-files') return
    if (incoming.id === lastHandledHandoffIdRef.current) return
    lastHandledHandoffIdRef.current = incoming.id
    tool.onConsumeHandoff?.(incoming.id)
    if (hasUserDraftRef.current) {
      setPendingHandoff(incoming)
      setPendingFiles([incoming.files[0], incoming.files[1]])
      return
    }
    void applyHandoffFiles(incoming.files, incoming.sourcePluginId)
  }, [applyHandoffFiles, tool])

  const deferredOldText = useDeferredValue(oldText)
  const deferredNewText = useDeferredValue(newText)
  const deferredSearchQuery = useDeferredValue(searchQuery)
  const isLargeDiffInput = oldText.length + newText.length > 40_000
  const effectiveOldText = isLargeDiffInput ? deferredOldText : oldText
  const effectiveNewText = isLargeDiffInput ? deferredNewText : newText
  const effectiveSearchQuery = isLargeDiffInput ? deferredSearchQuery : searchQuery

  const pairedRows = useMemo(
    () => buildPairedRows(effectiveOldText, effectiveNewText, { ignoreWhitespace, ignoreCase, ignoreBlankLines }),
    [effectiveOldText, effectiveNewText, ignoreWhitespace, ignoreCase, ignoreBlankLines]
  )

  const modifiedRowCount = useMemo(() => {
    let count = 0
    for (const r of pairedRows) {
      if (r.kind === 'modified') count++
    }
    return count
  }, [pairedRows])
  const allowInlineWordDiff = modifiedRowCount <= MAX_INLINE_WORD_DIFF_ROWS

  const diffHunks = useMemo(() => extractDiffHunks(pairedRows, 1), [pairedRows])
  const hunkByStartRow = useMemo(() => {
    const map = new Map<number, DiffHunk>()
    for (const h of diffHunks) map.set(h.startRowIndex, h)
    return map
  }, [diffHunks])

  const selectedHunks = useMemo(
    () => diffHunks.filter((h) => selectedHunkIds.has(h.id)),
    [diffHunks, selectedHunkIds]
  )

  const stats = useMemo(() => {
    let added = 0
    let removed = 0
    let same = 0
    for (const r of pairedRows) {
      if (r.kind === 'same') same++
      else if (r.kind === 'added') added++
      else if (r.kind === 'removed') removed++
      else {
        added++
        removed++
      }
    }
    const total = same + Math.max(added, removed)
    const similarity = total === 0 ? 100 : Math.round((same / total) * 100)
    return { added, removed, same, similarity }
  }, [pairedRows])

  // Build visible items with collapsible unchanged runs (±3 lines of context)
  type VisibleItem =
    | { type: 'row'; row: PairedRow; index: number }
    | { type: 'gap'; gapId: number; count: number; from: number; to: number }

  const visibleItems = useMemo<VisibleItem[]>(() => {
    const q = effectiveSearchQuery.trim().toLowerCase()
    const matchesSearch = (r: PairedRow) =>
      !q || r.leftText.toLowerCase().includes(q) || r.rightText.toLowerCase().includes(q)

    if (!collapseUnchanged) {
      return pairedRows
        .map((row, index) => ({ type: 'row' as const, row, index }))
        .filter((item) => matchesSearch(item.row))
    }

    const CONTEXT = 3
    const keep = new Uint8Array(pairedRows.length)
    pairedRows.forEach((row, i) => {
      if (q ? matchesSearch(row) : row.kind !== 'same') {
        const from = Math.max(0, i - CONTEXT)
        const to = Math.min(pairedRows.length - 1, i + CONTEXT)
        for (let j = from; j <= to; j++) keep[j] = 1
      }
    })

    const out: VisibleItem[] = []
    let i = 0
    while (i < pairedRows.length) {
      if (keep[i]) {
        out.push({ type: 'row', row: pairedRows[i], index: i })
        i++
      } else {
        const start = i
        while (i < pairedRows.length && !keep[i]) i++
        const count = i - start
        if (count <= 2 || expandedGaps.has(start)) {
          for (let j = start; j < i; j++) out.push({ type: 'row', row: pairedRows[j], index: j })
        } else {
          out.push({ type: 'gap', gapId: start, count, from: start, to: i - 1 })
        }
      }
    }
    return out
  }, [pairedRows, collapseUnchanged, expandedGaps, effectiveSearchQuery])

  const renderedVisibleItems = useMemo(
    () => visibleItems.slice(0, diffRenderLimit),
    [visibleItems, diffRenderLimit]
  )

  // Compute hunk start row indices aligned with currently visible rows
  const hunkStarts = useMemo(() => {
    const starts: number[] = []
    let inChange = false
    for (const item of visibleItems) {
      if (item.type !== 'row') {
        inChange = false
        continue
      }
      const changed = item.row.kind !== 'same'
      if (changed && !inChange) starts.push(item.index)
      inChange = changed
    }
    return starts
  }, [visibleItems])

  useEffect(() => {
    setHunkCursor(-1)
    setExpandedGaps(new Set())
    setSelectedHunkIds(new Set())
    setDiffRenderLimit(DIFF_RENDER_PAGE_SIZE)
  }, [oldText, newText, ignoreWhitespace, ignoreCase, ignoreBlankLines, searchQuery])

  const toggleHunkSelection = useCallback((hunkId: number) => {
    setSelectedHunkIds((prev) => {
      const next = new Set(prev)
      if (next.has(hunkId)) next.delete(hunkId)
      else next.add(hunkId)
      return next
    })
  }, [])

  const insertTargetLabel = tool.activeNoteTitle ? `插入《${tool.activeNoteTitle}》` : '插入笔记'

  const handleInsertHunks = useCallback(
    async (hunksToInsert: DiffHunk[]) => {
      if (hunksToInsert.length === 0) return
      const md = formatSelectedDiffHunksMarkdown({ oldName, newName, hunks: hunksToInsert })
      await tool.onInsertToNote(md)
    },
    [newName, oldName, tool]
  )

  const handleCopyHunks = useCallback(
    async (hunksToCopy: DiffHunk[]) => {
      if (hunksToCopy.length === 0) return
      const md = formatSelectedDiffHunksMarkdown({ oldName, newName, hunks: hunksToCopy })
      const ok = await copyTextToClipboard(md)
      if (!ok) {
        tool.onToast('复制失败', 'error')
        return
      }
      tool.onToast(
        hunksToCopy.length === 1 ? `已复制「${hunksToCopy[0].title}」` : `已复制 ${hunksToCopy.length} 处选中差异`,
        'success'
      )
    },
    [newName, oldName, tool]
  )

  const handleSendHunksToAi = useCallback(
    async (hunksToSend: DiffHunk[]) => {
      if (hunksToSend.length === 0 || sendingToAi) return
      setSendingToAi(true)
      setError('')
      try {
        const payload = buildDiffHunksAiPayload({
          id: `diff-ai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          sourcePluginId: tool.pluginId,
          oldName,
          newName,
          hunks: hunksToSend
        })
        const ok = await window.api.sendPluginMaterialToAi(payload)
        if (!ok) {
          setError('无法发送差异到 AI 助手，请确认主窗口处于可用状态')
          return
        }
        tool.onToast(`已将 ${hunksToSend.length} 处选中差异送往 AI 助手核对（确认后发送）`, 'success')
      } catch (err) {
        setError(formatWorkbenchError(err, '发送到 AI 助手失败'))
      } finally {
        setSendingToAi(false)
      }
    },
    [newName, oldName, sendingToAi, tool]
  )

  const jumpHunk = (delta: 1 | -1) => {
    if (!hunkStarts.length) return
    const nextIdx =
      hunkCursor < 0
        ? delta > 0
          ? 0
          : hunkStarts.length - 1
        : (hunkCursor + delta + hunkStarts.length) % hunkStarts.length
    setHunkCursor(nextIdx)
    const rowIndex = hunkStarts[nextIdx]
    const visiblePos = visibleItems.findIndex((it) => it.type === 'row' && it.index === rowIndex)
    const scrollToTarget = () => {
      const el = diffScrollRef.current?.querySelector(`[data-diff-idx="${rowIndex}"]`) as HTMLElement | null
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
    if (visiblePos >= diffRenderLimit) {
      setDiffRenderLimit(visiblePos + DIFF_RENDER_PAGE_SIZE)
      requestAnimationFrame(scrollToTarget)
    } else {
      scrollToTarget()
    }
  }

  const exportText = useMemo(() => {
    if (!effectiveOldText && !effectiveNewText) return ''
    const buildFastUnifiedPatch = () => {
      const out = [`--- ${oldName}`, `+++ ${newName}`]
      for (const r of pairedRows) {
        if (r.kind === 'same') out.push(` ${r.leftText}`)
        else if (r.kind === 'removed') out.push(`-${r.leftText}`)
        else if (r.kind === 'added') out.push(`+${r.rightText}`)
        else {
          out.push(`-${r.leftText}`)
          out.push(`+${r.rightText}`)
        }
      }
      return out.join('\n')
    }
    const patchBody =
      effectiveOldText.length + effectiveNewText.length > 80_000
        ? buildFastUnifiedPatch()
        : createTwoFilesPatch(oldName, newName, effectiveOldText, effectiveNewText, '', '', {
            context: exportMode === 'patch' ? 3 : 2,
            maxEditLength: MAX_DIFF_EDIT_LENGTH,
            timeout: MAX_DIFF_TIMEOUT_MS
          }) || buildFastUnifiedPatch()
    if (exportMode === 'patch') {
      return patchBody
    }
    const lines = [
      `## 文档对比摘要（${oldName} → ${newName}）`,
      '',
      `- 相似度：**${stats.similarity}%** · 新增 **+${stats.added}** 行 · 删除 **-${stats.removed}** 行 · 变更块 **${hunkStarts.length}** 处`,
      '',
      '```diff',
      patchBody.trim(),
      '```'
    ]
    return lines.join('\n')
  }, [oldName, newName, effectiveOldText, effectiveNewText, exportMode, stats, hunkStarts.length, pairedRows])

  const loadDocFile = async (side: 'old' | 'new', file: File) => {
    setError('')
    try {
      const content = await readComparableDocument(file)
      if (side === 'old') {
        setOldName(file.name)
        setOldParentDir('')
        setOldText(content)
      } else {
        setNewName(file.name)
        setNewParentDir('')
        setNewText(content)
      }
      setHasUserDraft(true)
      setExpandedGaps(new Set())
      tool.onToast(`已载入「${file.name}」`, 'success')
    } catch (err) {
      const label = side === 'old' ? '旧版' : '新版'
      setError(`${label}「${file.name}」读取失败：${formatWorkbenchError(err, '读取文档失败')}`)
    }
  }

  const handleSwapSides = () => {
    setOldText(newText)
    setNewText(oldText)
    setOldName(newName)
    setNewName(oldName)
    setOldParentDir(newParentDir)
    setNewParentDir(oldParentDir)
  }

  const lastSelectedHunkCountRef = useRef(0)
  if (selectedHunks.length > 0) lastSelectedHunkCountRef.current = selectedHunks.length
  const displaySelectedHunkCount = selectedHunks.length || lastSelectedHunkCountRef.current

  useEffect(() => {
    if (selectedHunkIds.size === 0) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.key !== 'Escape' ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        isConfirmDialogOpen() ||
        hasOpenPortalMenu() ||
        isPageGuideTourOpen()
      ) {
        return
      }
      const target = e.target as HTMLElement | null
      const inEditable = Boolean(
        target && (target.matches('input, textarea, select') || target.isContentEditable)
      )
      if (inEditable) return
      e.preventDefault()
      e.stopPropagation()
      setSelectedHunkIds(new Set())
    }
    document.addEventListener('keydown', onKeyDown, false)
    return () => document.removeEventListener('keydown', onKeyDown, false)
  }, [selectedHunkIds.size])

  return (
    <WorkbenchLayout
      {...tool}
      flush
      preventEscInEditable
      title="文档对比"
      subtitle="Word (.docx) / Markdown / 文本并排对比与词级差异高亮"
      icon={<FileDiff className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onFind={() => searchRef.current?.focus()}
      headerActions={
        <SegmentedControl<'side-by-side' | 'unified'>
          size="sm"
          value={viewMode}
          onChange={setViewMode}
          options={[
            { value: 'side-by-side', label: '并排对比' },
            { value: 'unified', label: '统一视图' }
          ]}
        />
      }
      toolbar={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <SearchField ref={searchRef} controlSize="sm" className="w-48 max-w-full" value={searchQuery} onValueChange={setSearchQuery} placeholder="搜索差异内容…" />
            <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
              <Checkbox checked={collapseUnchanged} onChange={(e) => setCollapseUnchanged(e.target.checked)} />
              <span>折叠相同行 (±3)</span>
            </label>
            <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
              <Checkbox checked={ignoreWhitespace} onChange={(e) => setIgnoreWhitespace(e.target.checked)} />
              <span>忽略空白</span>
            </label>
            <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
              <Checkbox checked={ignoreCase} onChange={(e) => setIgnoreCase(e.target.checked)} />
              <span>忽略大小写</span>
            </label>
            <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 text-caption text-secondary cursor-pointer select-none">
              <Checkbox checked={ignoreBlankLines} onChange={(e) => setIgnoreBlankLines(e.target.checked)} />
              <span>忽略空行</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {hunkStarts.length > 0 && (
              <div className="inline-flex shrink-0 items-center gap-0.5 pr-1.5 mr-0.5 border-r border-separator">
                <span className="text-caption text-secondary tabular-nums whitespace-nowrap mr-0.5">
                  差异 {hunkCursor >= 0 ? `${hunkCursor + 1}/` : ''}
                  {hunkStarts.length}
                </span>
                <IconButton size="xs" label="上一处差异" onClick={() => jumpHunk(-1)}>
                  <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                </IconButton>
                <IconButton size="xs" label="下一处差异" onClick={() => jumpHunk(1)}>
                  <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                </IconButton>
              </div>
            )}
            <Button
              size="sm"
              variant="secondary"
              icon={<ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={handleSwapSides}
            >
              交换
            </Button>
            <Button
              size="sm"
              variant="secondary"
              icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                setOldName('方案_v1.md')
                setNewName('方案_v2.md')
                setOldParentDir('')
                setNewParentDir('')
                setOldText(SAMPLE_OLD_DOC)
                setNewText(SAMPLE_NEW_DOC)
                setHasUserDraft(false)
                setExpandedGaps(new Set())
              }}
            >
              示例
            </Button>
            <Button
              size="sm"
              variant={inputsOpen ? 'primary' : 'secondary'}
              icon={inputsOpen ? <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.75} /> : <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} />}
              data-guide-target="diff-inputs"
              onClick={() => setInputsOpen((v) => !v)}
            >
              {inputsOpen ? '收起源文' : '编辑 / 导入文档'}
            </Button>
          </div>
        </div>
      }
      statusBar={
        <>
          <span>相似度 {stats.similarity}%</span>
          <span className="opacity-40">·</span>
          <span className="text-success">+{stats.added} 行</span>
          <span className="text-danger">-{stats.removed} 行</span>
          <span className="opacity-40">·</span>
          <span>{hunkStarts.length} 处变更</span>
        </>
      }
      actions={
        <>
          <Select controlSize="sm" className="w-[164px]" ariaLabel="导出格式" value={exportMode} onChange={(e) => setExportMode(e.target.value as 'patch' | 'markdown')}>
            <option value="patch">Git Unified Patch</option>
            <option value="markdown">Markdown 摘要</option>
          </Select>
          <Button
            size="sm"
            variant="secondary"
            disabled={!exportText}
            icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() =>
              downloadLocalFile(
                new Blob([exportText], { type: 'text/plain;charset=utf-8' }),
                exportMode === 'patch' ? 'document.diff' : 'document-diff.md'
              )
            }
          >
            下载
          </Button>
          <TextResultActions
            compact
            text={exportText}
            title="文档对比结果"
            language={exportMode === 'patch' ? 'diff' : ''}
            tool={tool}
          />
        </>
      }
    >
      <input
        ref={oldFileRef}
        type="file"
        accept=".md,.markdown,.txt,.docx"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void loadDocFile('old', f)
        }}
      />
      <input
        ref={newFileRef}
        type="file"
        accept=".md,.markdown,.txt,.docx"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void loadDocFile('new', f)
        }}
      />

      <WorkbenchErrorBanner error={error} onDismiss={() => setError('')} />

      {/* Incoming Handoff Draft-Protection Banner */}
      {pendingHandoff && pendingFiles && (
        <div className="shrink-0 border-b border-warning/40 bg-warning-soft/50 px-4 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-caption">
            <span className="font-semibold text-primary">
              当前有正在编辑的对比草稿，是否载入来自文件搜索的两份文档？
            </span>
            <Button
              size="xs"
              variant="secondary"
              icon={<ArrowLeftRight className="w-3 h-3" strokeWidth={1.75} />}
              onClick={() => setPendingFiles((prev) => (prev ? [prev[1], prev[0]] : null))}
            >
              交换左右
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-2 text-caption">
            <div className="min-w-0 rounded-lg border border-separator/80 bg-window px-2.5 py-1.5">
              <div className="flex items-center gap-1.5">
                <span className="px-1.5 py-0.5 rounded-sm bg-danger-soft text-danger font-medium shrink-0">旧版</span>
                <span className="font-medium text-primary truncate">{pendingFiles[0].name}</span>
              </div>
              <div className="truncate text-tertiary mt-0.5" title={pendingFiles[0].parentDir}>
                {pendingFiles[0].parentDir}
              </div>
            </div>
            <div className="min-w-0 rounded-lg border border-separator/80 bg-window px-2.5 py-1.5">
              <div className="flex items-center gap-1.5">
                <span className="px-1.5 py-0.5 rounded-sm bg-success-soft text-success font-medium shrink-0">新版</span>
                <span className="font-medium text-primary truncate">{pendingFiles[1].name}</span>
              </div>
              <div className="truncate text-tertiary mt-0.5" title={pendingFiles[1].parentDir}>
                {pendingFiles[1].parentDir}
              </div>
            </div>
          </div>
          <div className="flex items-center justify-end gap-1.5">
            <Button
              size="xs"
              variant="secondary"
              disabled={loadingHandoff}
              onClick={() => {
                setPendingHandoff(null)
                setPendingFiles(null)
              }}
            >
              取消并保留草稿
            </Button>
            <Button
              size="xs"
              variant="primary"
              disabled={loadingHandoff}
              onClick={() => {
                const sourceId = pendingHandoff.sourcePluginId
                const chosen = pendingFiles
                setPendingHandoff(null)
                setPendingFiles(null)
                void applyHandoffFiles(chosen, sourceId)
              }}
            >
              {loadingHandoff ? '载入中…' : '载入这两份文档'}
            </Button>
          </div>
        </div>
      )}

      {/* Dual Source Cards (visible whenever files came from handoff or have parent paths) */}
      {(oldParentDir || newParentDir || handoffSourcePluginId) && (
        <div className="shrink-0 border-b border-separator/80 bg-list/40 dark:bg-sidebar/30 px-4 py-2 flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="min-w-0 rounded-lg border border-separator/80 bg-window px-2.5 py-1.5">
              <div className="flex items-center gap-1.5 text-caption">
                <span className="px-1.5 py-0.5 rounded-sm bg-danger-soft text-danger font-medium shrink-0">旧版</span>
                <span className="font-medium text-primary truncate">{oldName}</span>
              </div>
              {oldParentDir && (
                <div className="truncate text-caption text-tertiary mt-0.5" title={oldParentDir}>
                  {oldParentDir}
                </div>
              )}
            </div>
            <div className="min-w-0 rounded-lg border border-separator/80 bg-window px-2.5 py-1.5">
              <div className="flex items-center gap-1.5 text-caption">
                <span className="px-1.5 py-0.5 rounded-sm bg-success-soft text-success font-medium shrink-0">新版</span>
                <span className="font-medium text-primary truncate">{newName}</span>
              </div>
              {newParentDir && (
                <div className="truncate text-caption text-tertiary mt-0.5" title={newParentDir}>
                  {newParentDir}
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              size="xs"
              variant="secondary"
              icon={<ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={handleSwapSides}
            >
              交换左右
            </Button>
            {handoffSourcePluginId === 'builtin.folder-search' && (
              <Button
                size="xs"
                variant="secondary"
                icon={<ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => tool.onSwitchPlugin('builtin.folder-search')}
              >
                返回文件搜索
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Collapsible dual document editor */}
      {inputsOpen && (
        <div className="mv-fade-in h-[42%] min-h-[170px] shrink-0 border-b border-separator flex overflow-hidden">
          <SplitPane
            storageKey="mv:split:docdiff:inputs"
            defaultRatio={50}
            first={
              <div
                className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  const f = e.dataTransfer.files?.[0]
                  if (f) void loadDocFile('old', f)
                }}
              >
                <PaneHeader
                  title={`原文档 · ${oldName}`}
                  actions={
                    <div className="flex items-center gap-1">
                      <PasteClipboardButton
                        onPaste={(text) => {
                          setOldText(text)
                          setOldName('剪贴板原文档')
                          setOldParentDir('')
                          setHasUserDraft(true)
                        }}
                        onToast={tool.onToast}
                      />
                      <Button size="xs" variant="secondary" title="导入 .docx / .md / .txt 文档" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => oldFileRef.current?.click()}>
                        导入
                      </Button>
                      <IconButton
                        size="xs"
                        label="清空原文档"
                        onClick={() => {
                          setOldText('')
                          setOldName('原文档')
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    </div>
                  }
                />
                <textarea
                  className={workbenchFlushEditorClass}
                  value={oldText}
                  onChange={(e) => {
                    setOldText(e.target.value)
                    setHasUserDraft(true)
                  }}
                  placeholder="粘贴原文本或拖入文档…"
                  spellCheck={false}
                />
              </div>
            }
            second={
              <div
                className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  const f = e.dataTransfer.files?.[0]
                  if (f) void loadDocFile('new', f)
                }}
              >
                <PaneHeader
                  title={`新文档 · ${newName}`}
                  actions={
                    <div className="flex items-center gap-1">
                      <PasteClipboardButton
                        onPaste={(text) => {
                          setNewText(text)
                          setNewName('剪贴板新文档')
                          setNewParentDir('')
                          setHasUserDraft(true)
                        }}
                        onToast={tool.onToast}
                      />
                      <Button size="xs" variant="secondary" title="导入 .docx / .md / .txt 文档" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => newFileRef.current?.click()}>
                        导入
                      </Button>
                      <IconButton
                        size="xs"
                        label="清空新文档"
                        onClick={() => {
                          setNewText('')
                          setNewName('新文档')
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    </div>
                  }
                />
                <textarea
                  className={workbenchFlushEditorClass}
                  value={newText}
                  onChange={(e) => {
                    setNewText(e.target.value)
                    setHasUserDraft(true)
                  }}
                  placeholder="粘贴新文本或拖入文档…"
                  spellCheck={false}
                />
              </div>
            }
          />
        </div>
      )}

      {/* Selected Diff Hunks Action Bar */}
      <SatinCollapse open={selectedHunks.length > 0} unmountOnExit className="shrink-0">
        <div className="border-b border-accent/30 bg-accent-soft/50 px-4 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-caption">
            <span className="font-semibold text-primary">已勾选 {displaySelectedHunkCount} / {diffHunks.length} 处差异</span>
            {displaySelectedHunkCount < diffHunks.length && (
              <Button
                size="xs"
                variant="plain"
                disabled={selectedHunks.length === 0}
                onClick={() => setSelectedHunkIds(new Set(diffHunks.map((h) => h.id)))}
              >
                全选
              </Button>
            )}
            <Button size="xs" variant="plain" disabled={selectedHunks.length === 0} onClick={() => setSelectedHunkIds(new Set())}>
              取消选择
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="xs"
              variant="secondary"
              disabled={selectedHunks.length === 0}
              icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void handleCopyHunks(selectedHunks)}
            >
              复制选中
            </Button>
            <Button
              size="xs"
              variant="secondary"
              disabled={!tool.hasActiveNote || selectedHunks.length === 0}
              title={tool.hasActiveNote ? `仅插入选中的 ${displaySelectedHunkCount} 处差异到当前笔记` : '请先在主窗口打开或解锁一篇笔记'}
              icon={<FileInput className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void handleInsertHunks(selectedHunks)}
            >
              {insertTargetLabel}
            </Button>
            <Button
              size="xs"
              variant="primary"
              disabled={sendingToAi || selectedHunks.length === 0}
              icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void handleSendHunksToAi(selectedHunks)}
            >
              {sendingToAi ? '发送中…' : 'AI 总结选中差异'}
            </Button>
          </div>
        </div>
      </SatinCollapse>

      {/* Full-height Diff Viewer */}
      <div ref={diffScrollRef} className="flex-1 min-h-0 overflow-auto mv-thin-scroll bg-[var(--mv-code-card-bg)] font-mono text-footnote leading-[22px] select-text">
        {!oldText && !newText ? (
          <div className="h-full flex flex-col items-center justify-center text-caption text-tertiary gap-3 font-sans">
            <FileDiff className="w-7 h-7 opacity-40" strokeWidth={1.75} />
            <p>点击「编辑 / 导入文档」粘贴或拖入 .docx / .md / .txt 文件</p>
            <div className="flex items-center gap-2">
              <Button size="xs" variant="primary" onClick={() => setInputsOpen(true)}>
                编辑 / 粘贴原文
              </Button>
              <Button
                size="xs"
                variant="secondary"
                onClick={() => {
                  setOldText(SAMPLE_OLD_DOC)
                  setNewText(SAMPLE_NEW_DOC)
                  setOldName('v1.0 发布说明.md')
                  setNewName('v1.1 发布说明.md')
                }}
              >
                载入示例对比
              </Button>
            </div>
          </div>
        ) : visibleItems.length === 0 && searchQuery.trim() ? (
          <div className="h-full flex flex-col items-center justify-center text-caption text-secondary font-sans gap-2.5">
            <p>未找到包含「{searchQuery.trim()}」的差异行</p>
            <Button size="xs" variant="secondary" onClick={() => setSearchQuery('')}>
              清除搜索
            </Button>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="h-full flex items-center justify-center text-caption text-success font-sans">
            两份文档内容完全一致（0 处差异）
          </div>
        ) : viewMode === 'side-by-side' ? (
          <div key="side-by-side" className="mv-fade-in min-w-[540px]">
            <div data-custom-bg-solid="true" className="sticky top-0 z-10 grid grid-cols-2 border-b border-separator bg-list text-caption font-sans font-semibold text-secondary">
              <div className="px-3 py-1.5 border-r border-separator truncate">原文档 · {oldName}</div>
              <div className="px-3 py-1.5 truncate">新文档 · {newName}</div>
            </div>
            {renderedVisibleItems.map((item) => {
              if (item.type === 'gap') {
                return (
                  <button
                    key={`gap-${item.gapId}`}
                    type="button"
                    data-composite-row
                    onClick={() => setExpandedGaps((prev) => new Set(prev).add(item.gapId))}
                    className="w-full py-1 px-3 bg-subtle/80 hover:bg-subtle-hover text-center text-caption font-sans text-secondary border-y border-separator/50 transition-colors duration-[var(--mv-dur-fast)]"
                  >
                    ⋯ 展开 {item.count} 行未变更上下文 ⋯
                  </button>
                )
              }
              const { row, index } = item
              const startHunk = hunkByStartRow.get(index)
              const leftBg =
                row.kind === 'removed' || row.kind === 'modified' ? 'bg-danger-soft/50' : ''
              const rightBg =
                row.kind === 'added' || row.kind === 'modified' ? 'bg-success-soft/50' : ''
              const wordPair =
                row.kind === 'modified'
                  ? renderInlineWordDiffPair(row.leftText, row.rightText, allowInlineWordDiff)
                  : null
              return (
                <React.Fragment key={row.id}>
                  {startHunk && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1 bg-list/80 dark:bg-sidebar/60 border-y border-separator/70 font-sans text-caption">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-primary font-medium">
                        <Checkbox
                          checked={selectedHunkIds.has(startHunk.id)}
                          onChange={() => toggleHunkSelection(startHunk.id)}
                        />
                        <span>{startHunk.title}</span>
                      </label>
                      <div className="flex items-center gap-1">
                        <Button
                          size="xs"
                          variant="plain"
                          icon={<Copy className="w-3 h-3" strokeWidth={1.75} />}
                          onClick={() => void handleCopyHunks([startHunk])}
                        >
                          复制
                        </Button>
                        <Button
                          size="xs"
                          variant="plain"
                          disabled={!tool.hasActiveNote}
                          title={tool.hasActiveNote ? `仅插入此差异块到${tool.activeNoteTitle ? `《${tool.activeNoteTitle}》` : '当前笔记'}` : '请先在主窗口打开或解锁一篇笔记'}
                          icon={<FileInput className="w-3 h-3" strokeWidth={1.75} />}
                          onClick={() => void handleInsertHunks([startHunk])}
                        >
                          仅插入此差异
                        </Button>
                        <Button
                          size="xs"
                          variant="plain"
                          disabled={sendingToAi}
                          icon={<Sparkles className="w-3 h-3" strokeWidth={1.75} />}
                          onClick={() => void handleSendHunksToAi([startHunk])}
                        >
                          AI 总结
                        </Button>
                      </div>
                    </div>
                  )}
                  <div
                    data-diff-idx={index}
                    className="grid grid-cols-2 border-b border-separator/25"
                  >
                    <div className={`flex items-start border-r border-separator/60 ${leftBg}`}>
                      <span className="w-10 shrink-0 pr-2 text-right text-caption text-tertiary select-none tabular-nums">
                        {row.leftNo ?? ''}
                      </span>
                      <span className="w-4 shrink-0 text-center text-danger select-none">
                        {row.kind === 'removed' || row.kind === 'modified' ? '-' : ''}
                      </span>
                      <span className="flex-1 min-w-0 pr-3 whitespace-pre-wrap break-words text-primary">
                        {wordPair ? wordPair.leftNode : row.leftText || ' '}
                      </span>
                    </div>
                    <div className={`flex items-start ${rightBg}`}>
                      <span className="w-10 shrink-0 pr-2 text-right text-caption text-tertiary select-none tabular-nums">
                        {row.rightNo ?? ''}
                      </span>
                      <span className="w-4 shrink-0 text-center text-success select-none">
                        {row.kind === 'added' || row.kind === 'modified' ? '+' : ''}
                      </span>
                      <span className="flex-1 min-w-0 pr-3 whitespace-pre-wrap break-words text-primary">
                        {wordPair ? wordPair.rightNode : row.rightText || ' '}
                      </span>
                    </div>
                  </div>
                </React.Fragment>
              )
            })}
            {visibleItems.length > diffRenderLimit && (
              <div className="px-4 py-3 flex justify-center border-t border-separator/50 font-sans">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setDiffRenderLimit((n) => n + DIFF_RENDER_PAGE_SIZE)}
                >
                  加载更多差异行（已显示 {diffRenderLimit.toLocaleString('zh-CN')} / {visibleItems.length.toLocaleString('zh-CN')} 行）
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div key="unified" className="mv-fade-in">
            {renderedVisibleItems.map((item) => {
              if (item.type === 'gap') {
                return (
                  <button
                    key={`gap-${item.gapId}`}
                    type="button"
                    data-composite-row
                    onClick={() => setExpandedGaps((prev) => new Set(prev).add(item.gapId))}
                    className="w-full py-1 px-3 bg-subtle/80 hover:bg-subtle-hover text-center text-caption font-sans text-secondary border-y border-separator/50"
                  >
                    ⋯ 展开 {item.count} 行未变更上下文 ⋯
                  </button>
                )
              }
              const { row, index } = item
              const startHunk = hunkByStartRow.get(index)
              const hunkHeaderEl = startHunk ? (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1 bg-list/80 dark:bg-sidebar/60 border-y border-separator/70 font-sans text-caption">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-primary font-medium">
                    <Checkbox
                      checked={selectedHunkIds.has(startHunk.id)}
                      onChange={() => toggleHunkSelection(startHunk.id)}
                    />
                    <span>{startHunk.title}</span>
                  </label>
                  <div className="flex items-center gap-1">
                    <Button
                      size="xs"
                      variant="plain"
                      icon={<Copy className="w-3 h-3" strokeWidth={1.75} />}
                      onClick={() => void handleCopyHunks([startHunk])}
                    >
                      复制
                    </Button>
                    <Button
                      size="xs"
                      variant="plain"
                      disabled={!tool.hasActiveNote}
                      title={tool.hasActiveNote ? `仅插入此差异块到${tool.activeNoteTitle ? `《${tool.activeNoteTitle}》` : '当前笔记'}` : '请先在主窗口打开或解锁一篇笔记'}
                      icon={<FileInput className="w-3 h-3" strokeWidth={1.75} />}
                      onClick={() => void handleInsertHunks([startHunk])}
                    >
                      仅插入此差异
                    </Button>
                    <Button
                      size="xs"
                      variant="plain"
                      disabled={sendingToAi}
                      icon={<Sparkles className="w-3 h-3" strokeWidth={1.75} />}
                      onClick={() => void handleSendHunksToAi([startHunk])}
                    >
                      AI 总结
                    </Button>
                  </div>
                </div>
              ) : null
              if (row.kind === 'modified') {
                const wordPair = renderInlineWordDiffPair(row.leftText, row.rightText, allowInlineWordDiff)
                return (
                  <React.Fragment key={row.id}>
                    {hunkHeaderEl}
                    <div data-diff-idx={index} className="flex items-start bg-danger-soft/50 px-2">
                      <span className="w-10 shrink-0 pr-2 text-right text-caption text-tertiary select-none tabular-nums">
                        {row.leftNo}
                      </span>
                      <span className="w-10 shrink-0 pr-2 text-right text-caption text-tertiary/40 select-none" />
                      <span className="w-4 shrink-0 text-danger select-none">-</span>
                      <span className="flex-1 min-w-0 whitespace-pre-wrap break-words text-primary">
                        {wordPair.leftNode}
                      </span>
                    </div>
                    <div className="flex items-start bg-success-soft/50 px-2">
                      <span className="w-10 shrink-0 pr-2 text-right text-caption text-tertiary/40 select-none" />
                      <span className="w-10 shrink-0 pr-2 text-right text-caption text-tertiary select-none tabular-nums">
                        {row.rightNo}
                      </span>
                      <span className="w-4 shrink-0 text-success select-none">+</span>
                      <span className="flex-1 min-w-0 whitespace-pre-wrap break-words text-primary">
                        {wordPair.rightNode}
                      </span>
                    </div>
                  </React.Fragment>
                )
              }
              const bg =
                row.kind === 'added'
                  ? 'bg-success-soft/50'
                  : row.kind === 'removed'
                    ? 'bg-danger-soft/50'
                    : ''
              return (
                <React.Fragment key={row.id}>
                  {hunkHeaderEl}
                  <div data-diff-idx={index} className={`flex items-start px-2 ${bg}`}>
                    <span className="w-10 shrink-0 pr-2 text-right text-caption text-tertiary select-none tabular-nums">
                      {row.leftNo ?? ''}
                    </span>
                    <span className="w-10 shrink-0 pr-2 text-right text-caption text-tertiary select-none tabular-nums">
                      {row.rightNo ?? ''}
                    </span>
                    <span
                      className={`w-4 shrink-0 select-none ${
                        row.kind === 'added' ? 'text-success' : row.kind === 'removed' ? 'text-danger' : 'text-tertiary'
                      }`}
                    >
                      {row.kind === 'added' ? '+' : row.kind === 'removed' ? '-' : ' '}
                    </span>
                    <span className="flex-1 min-w-0 whitespace-pre-wrap break-words text-primary">
                      {row.kind === 'removed' ? row.leftText : row.rightText || ' '}
                    </span>
                  </div>
                </React.Fragment>
              )
            })}
            {visibleItems.length > diffRenderLimit && (
              <div className="px-4 py-3 flex justify-center border-t border-separator/50 font-sans">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setDiffRenderLimit((n) => n + DIFF_RENDER_PAGE_SIZE)}
                >
                  加载更多差异行（已显示 {diffRenderLimit.toLocaleString('zh-CN')} / {visibleItems.length.toLocaleString('zh-CN')} 行）
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </WorkbenchLayout>
  )
}

// 同一个文件的摘要并行计算，校验时先统一摘要格式。
import { useCallback, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Eraser,
  FileCheck2,
  FileText,
  FileUp,
  XCircle
} from 'lucide-react'
import { evaluateFileHashEntry, parseHashManifest } from '@shared/waveCBuiltinHelpers'
import { Button, Select, TextField } from '../../ui'
import { normalizeHashDigest } from '../../utils/everydayTools'
import { computeHashHex } from '../../utils/workbenchExtras'
import {
  formatByteCount,
  formatWorkbenchError,
  TextResultActions,
  useCopyFeedback,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  type WorkbenchToolProps
} from './WorkbenchLayout'

interface FileHashEntry {
  id: string
  name: string
  size: number
  lastModified: number
  md5: string
  sha1: string
  sha256: string
  sha512: string
  elapsedMs: number
}

const MAX_FILE_BYTES = 100 * 1024 * 1024

export default function FileHashTool(tool: WorkbenchToolProps) {
  const [entries, setEntries] = useState<FileHashEntry[]>([])
  const [expectedHash, setExpectedHash] = useState('')
  const [manifestOpen, setManifestOpen] = useState(false)
  const [manifestText, setManifestText] = useState('')
  const [disambigChoices, setDisambigChoices] = useState<Record<string, number>>({})
  const [computing, setComputing] = useState(false)
  const [draggingOver, setDraggingOver] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const { copiedKey, copyText } = useCopyFeedback(tool.onToast)

  const hashFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList)
    if (!files.length) return
    setError('')
    setComputing(true)
    try {
      const results: FileHashEntry[] = []
      for (const file of files.slice(0, 10)) {
        if (file.size > MAX_FILE_BYTES) {
          setError(`文件「${file.name}」超过 100 MB 限制，已跳过`)
          continue
        }
        const t0 = performance.now()
        const buf = await file.arrayBuffer()
        const bytes = new Uint8Array(buf)
        const [md5, sha1, sha256, sha512] = await Promise.all([
          computeHashHex(bytes, 'MD5'),
          computeHashHex(bytes, 'SHA-1'),
          computeHashHex(bytes, 'SHA-256'),
          computeHashHex(bytes, 'SHA-512')
        ])
        results.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          size: file.size,
          lastModified: file.lastModified,
          md5,
          sha1,
          sha256,
          sha512,
          elapsedMs: Math.max(1, Math.round(performance.now() - t0))
        })
      }
      if (results.length > 0) {
        setEntries((prev) => [...results, ...prev].slice(0, 20))
      }
    } catch (err) {
      setError(formatWorkbenchError(err, '计算文件校验值失败'))
    } finally {
      setComputing(false)
    }
  }, [])

  const normalizedExpected = useMemo(() => normalizeHashDigest(expectedHash), [expectedHash])
  const manifestEntries = useMemo(() => parseHashManifest(manifestText), [manifestText])

  const entryVerdicts = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateFileHashEntry>>()
    for (const e of entries) {
      map.set(
        e.id,
        evaluateFileHashEntry(e, {
          manifestEntries,
          singleExpectedHash: normalizedExpected,
          selectedManifestIndex: disambigChoices[e.id]
        })
      )
    }
    return map
  }, [entries, manifestEntries, normalizedExpected, disambigChoices])

  const summaryCounts = useMemo(() => {
    let matched = 0
    let mismatch = 0
    let unprovided = 0
    let ambiguous = 0
    for (const v of entryVerdicts.values()) {
      if (v.status === 'matched') matched++
      else if (v.status === 'mismatch') mismatch++
      else if (v.status === 'ambiguous') ambiguous++
      else unprovided++
    }
    return { matched, mismatch, unprovided, ambiguous }
  }, [entryVerdicts])

  const reportText = useMemo(() => {
    if (!entries.length) return ''
    const hasExpectation = manifestEntries.length > 0 || Boolean(normalizedExpected)
    const header = hasExpectation
      ? `核验汇总：共 ${entries.length} 个文件 · 匹配 ${summaryCounts.matched} · 内容不同 ${summaryCounts.mismatch} · 未提供 ${summaryCounts.unprovided}${summaryCounts.ambiguous > 0 ? ` · 同名待确认 ${summaryCounts.ambiguous}` : ''}`
      : ''
    const body = entries
      .map((e) => {
        const verdict = entryVerdicts.get(e.id)
        const verdictLine = !hasExpectation || !verdict
          ? ''
          : verdict.status === 'matched'
            ? `校验结论：匹配（${verdict.algorithm} 一致 · 预期 ${verdict.expectedHash}）`
            : verdict.status === 'mismatch'
              ? `校验结论：内容不同（预期 ${verdict.expectedHash}）`
              : verdict.status === 'ambiguous'
                ? '校验结论：同名待确认（清单存在多个同名预期值）'
                : '校验结论：未提供预期'
        return [
          `文件：${e.name} (${formatByteCount(e.size)})`,
          `SHA-256: ${e.sha256}`,
          `SHA-512: ${e.sha512}`,
          `SHA-1:   ${e.sha1}`,
          `MD5:     ${e.md5}`,
          verdictLine
        ]
          .filter(Boolean)
          .join('\n')
      })
      .join('\n\n')
    return header ? `${header}\n\n${body}` : body
  }, [entries, entryVerdicts, manifestEntries.length, normalizedExpected, summaryCounts])

  const pasteExpected = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text.trim()) {
        tool.onToast('剪贴板为空', 'info')
        return
      }
      setExpectedHash(text.trim())
    } catch {
      tool.onToast('读取剪贴板失败', 'error')
    }
  }

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="文件校验"
      subtitle="本地计算 SHA-256、SHA-512、SHA-1 和 MD5"
      icon={<FileCheck2 className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      toolbar={
        <div className="w-full flex flex-wrap items-center gap-2.5">
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void hashFiles(e.target.files)
              e.target.value = ''
            }}
          />
          <Button
            size="sm"
            variant="primary"
            disabled={computing}
            icon={<FileUp className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => inputRef.current?.click()}
          >
            {computing ? '计算中…' : '选择文件'}
          </Button>
          <div className="flex-1 min-w-[220px] flex items-center gap-1.5">
            <TextField
              controlSize="sm"
              value={expectedHash}
              onChange={(e) => setExpectedHash(e.target.value)}
              placeholder="输入预期校验值"
              className="font-mono flex-1"
            />
            <Button
              size="sm"
              variant="secondary"
              icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void pasteExpected()}
            >
              粘贴校验值
            </Button>
            <Button
              size="sm"
              variant={manifestOpen || manifestEntries.length > 0 ? 'primary' : 'secondary'}
              icon={<FileText className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => setManifestOpen((v) => !v)}
            >
              {manifestEntries.length > 0 ? `多行清单 (${manifestEntries.length})` : '多行校验清单'}
            </Button>
          </div>
          <Button
            size="sm"
            variant="plain"
            icon={<Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />}
            disabled={entries.length === 0 && !expectedHash && !manifestText}
            onClick={() => {
              setEntries([])
              setExpectedHash('')
              setManifestText('')
              setDisambigChoices({})
              setError('')
            }}
          >
            清空
          </Button>
        </div>
      }
      statusBar={
        <span>
          {computing
            ? '正在本地离线计算文件摘要…'
            : entries.length > 0
              ? manifestEntries.length > 0 || normalizedExpected
                ? `共 ${entries.length} 文件 · 匹配 ${summaryCounts.matched} · 内容不同 ${summaryCounts.mismatch} · 未提供 ${summaryCounts.unprovided}${summaryCounts.ambiguous > 0 ? ` · 同名待确认 ${summaryCounts.ambiguous}` : ''}`
                : `已计算 ${entries.length} 个文件（单文件上限 100 MB，纯离线不上传）`
              : '支持一次拖入多个文件，或粘贴多行「SHA-256 + 文件名」清单逐份核对'}
        </span>
      }
      actions={
        <TextResultActions
          text={reportText}
          title="文件哈希校验报告"
          tool={tool}
          language="text"
          disabled={!reportText}
          compact
          copyLabel="复制校验报告"
        />
      }
    >
      <WorkbenchErrorBanner error={error} onDismiss={() => setError('')} />
      {manifestOpen && (
        <div className="shrink-0 border-b border-separator bg-list/50 px-4 py-2.5 space-y-1.5 text-caption">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-primary">
              多行校验清单（每行「SHA-256 摘要 + 文件名」或「文件名: 摘要」，已解析 {manifestEntries.length} 条）
            </span>
            <Button
              size="xs"
              variant="plain"
              onClick={() => {
                setManifestText('')
                setDisambigChoices({})
              }}
              disabled={!manifestText}
            >
              清空清单
            </Button>
          </div>
          <textarea
            rows={3}
            value={manifestText}
            onChange={(e) => setManifestText(e.target.value)}
            spellCheck={false}
            placeholder="例如：\ne3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  A.txt\n9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08  B.txt"
            className="w-full p-2 rounded-md border border-separator bg-window font-mono text-caption text-primary resize-none focus:outline-none focus:border-accent"
          />
        </div>
      )}
      <div
        className={`flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-3 transition-colors ${
          draggingOver ? 'bg-accent-soft/20' : 'bg-sidebar/20'
        }`}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            setDraggingOver(true)
          }
        }}
        onDragLeave={() => setDraggingOver(false)}
        onDrop={(e) => {
          setDraggingOver(false)
          if (e.dataTransfer.files?.length) {
            e.preventDefault()
            void hashFiles(e.dataTransfer.files)
          }
        }}
      >
        {entries.length === 0 ? (
          <div
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                inputRef.current?.click()
              }
            }}
            className="h-full min-h-[240px] rounded-xl border-2 border-dashed border-separator-strong hover:border-accent/50 bg-window/70 flex flex-col items-center justify-center gap-2.5 p-8 text-center cursor-pointer transition-colors"
          >
            <FileCheck2 className="w-10 h-10 text-accent/60" strokeWidth={1.75} />
            <p className="text-body font-medium text-primary">拖入文件或点击选择</p>
          </div>
        ) : (
          entries.map((entry) => {
            const verdict = entryVerdicts.get(entry.id)
            const hasCheck = manifestEntries.length > 0 || Boolean(normalizedExpected)
            const matchedHash = verdict?.status === 'matched' ? verdict.expectedHash : ''
            const rows: Array<{ algo: string; value: string }> = [
              { algo: 'SHA-256', value: entry.sha256 },
              { algo: 'SHA-512', value: entry.sha512 },
              { algo: 'SHA-1', value: entry.sha1 },
              { algo: 'MD5', value: entry.md5 }
            ]
            return (
              <div
                key={entry.id}
                className="rounded-xl border border-separator/80 bg-window p-4 shadow-xs space-y-3"
              >
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="text-callout font-semibold text-primary truncate">{entry.name}</div>
                    <div className="text-caption text-tertiary font-mono mt-0.5">
                      {formatByteCount(entry.size)} · 耗时 {entry.elapsedMs} ms
                    </div>
                  </div>
                  {hasCheck && verdict && (
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {verdict.status === 'matched' && (
                        <span className="inline-flex whitespace-nowrap items-center gap-1.5 px-2.5 py-1 rounded-full text-caption font-semibold bg-success-soft text-success">
                          <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2} />
                          匹配 ({verdict.algorithm})
                        </span>
                      )}
                      {verdict.status === 'mismatch' && (
                        <span className="inline-flex whitespace-nowrap items-center gap-1.5 px-2.5 py-1 rounded-full text-caption font-semibold bg-danger-soft text-danger">
                          <XCircle className="w-3.5 h-3.5" strokeWidth={2} />
                          内容不同
                        </span>
                      )}
                      {verdict.status === 'unprovided' && (
                        <span className="inline-flex whitespace-nowrap items-center gap-1.5 px-2.5 py-1 rounded-full text-caption font-semibold bg-subtle text-secondary">
                          未提供预期
                        </span>
                      )}
                      {verdict.status === 'ambiguous' && (
                        <div className="flex items-center gap-1.5">
                          <span className="inline-flex whitespace-nowrap items-center gap-1 px-2 py-0.5 rounded-full text-caption font-semibold bg-warning-soft text-warning">
                            <AlertCircle className="w-3.5 h-3.5" strokeWidth={2} />
                            同名待确认
                          </span>
                          <Select
                            controlSize="sm"
                            ariaLabel={`选择 ${entry.name} 的预期摘要`}
                            value={String(disambigChoices[entry.id] ?? '')}
                            onChange={(e) => {
                              const raw = e.target.value
                              setDisambigChoices((prev) => {
                                if (raw === '') {
                                  const next = { ...prev }
                                  delete next[entry.id]
                                  return next
                                }
                                return { ...prev, [entry.id]: Number(raw) }
                              })
                            }}
                            className="w-40"
                          >
                            <option value="">选择清单项…</option>
                            {verdict.candidates.map((c) => (
                              <option key={c.index} value={String(c.index)}>
                                L{c.lineNo}: {c.hash.slice(0, 12)}…
                              </option>
                            ))}
                          </Select>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  {rows.map((row) => {
                    const isMatched = Boolean(matchedHash && row.value.toLowerCase() === matchedHash)
                    const copyId = `${entry.id}:${row.algo}`
                    return (
                      <div
                        key={row.algo}
                        className={`flex items-start gap-2.5 rounded-lg px-2.5 py-1.5 border text-caption ${
                          isMatched
                            ? 'border-success/50 bg-success-soft/40'
                            : 'border-separator/60 bg-subtle/40'
                        }`}
                      >
                        <span className="w-16 shrink-0 pt-0.5 font-semibold text-secondary">{row.algo}</span>
                        <code className="flex-1 min-w-0 pt-0.5 font-mono text-primary break-all select-text">
                          {row.value}
                        </code>
                        <Button
                          size="xs"
                          variant="plain"
                          icon={
                            copiedKey === copyId ? (
                              <Check className="w-3 h-3 text-success" strokeWidth={2} />
                            ) : (
                              <Copy className="w-3 h-3" strokeWidth={1.75} />
                            )
                          }
                          onClick={() => void copyText(row.value, copyId, `已复制 ${row.algo}`)}
                        >
                          {copiedKey === copyId ? '已复制' : '复制'}
                        </Button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })
        )}
      </div>
    </WorkbenchLayout>
  )
}

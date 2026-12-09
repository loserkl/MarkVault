import React, { useCallback, useMemo, useRef, useState } from 'react'
import {
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Eraser,
  FileCheck2,
  FileUp,
  XCircle
} from 'lucide-react'
import { Button, TextField } from '../../ui'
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

  const matchAlgorithm = (entry: FileHashEntry): string | null => {
    if (!normalizedExpected) return null
    if (entry.sha256 === normalizedExpected) return 'SHA-256'
    if (entry.sha512 === normalizedExpected) return 'SHA-512'
    if (entry.md5 === normalizedExpected) return 'MD5'
    if (entry.sha1 === normalizedExpected) return 'SHA-1'
    return null
  }

  const reportText = useMemo(() => {
    if (!entries.length) return ''
    return entries
      .map((e) => {
        const matched = matchAlgorithm(e)
        return [
          `文件：${e.name} (${formatByteCount(e.size)})`,
          `SHA-256: ${e.sha256}`,
          `SHA-512: ${e.sha512}`,
          `SHA-1:   ${e.sha1}`,
          `MD5:     ${e.md5}`,
          normalizedExpected ? `校验核对：${matched ? `通过 (${matched} 一致)` : '不一致'}` : ''
        ]
          .filter(Boolean)
          .join('\n')
      })
      .join('\n\n')
  }, [entries, normalizedExpected])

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
      subtitle="拖入安装包、文档或压缩包，离线计算 SHA-256 / SHA-512 / SHA-1 / MD5 并核对真伪"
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
            size="xs"
            variant="primary"
            disabled={computing}
            icon={<FileUp className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => inputRef.current?.click()}
          >
            {computing ? '计算中…' : '选择文件'}
          </Button>
          <div className="flex-1 min-w-[240px] flex items-center gap-1.5">
            <TextField
              value={expectedHash}
              onChange={(e) => setExpectedHash(e.target.value)}
              placeholder="可选：粘贴分享方提供的 SHA-256 / SHA-512 / MD5 校验值自动比对…"
              className="font-mono flex-1"
            />
            <Button
              size="xs"
              variant="secondary"
              icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void pasteExpected()}
            >
              粘贴校验值
            </Button>
          </div>
          <Button
            size="xs"
            variant="plain"
            icon={<Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />}
            disabled={entries.length === 0 && !expectedHash}
            onClick={() => {
              setEntries([])
              setExpectedHash('')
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
              ? `已计算 ${entries.length} 个文件（单文件上限 100 MB，纯离线不上传）`
              : '支持一次拖入多个文件进行 SHA-256 / SHA-512 / MD5 校验'}
        </span>
      }
      actions={
        <TextResultActions
          text={reportText}
          title="文件哈希校验报告"
          tool={tool}
          language="text"
          disabled={!reportText}
          copyLabel="复制校验报告"
        />
      }
    >
      <WorkbenchErrorBanner error={error} onDismiss={() => setError('')} />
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
            <p className="text-body font-medium text-primary">将任意文件拖放到此处，或点击选择文件</p>
            <p className="text-caption text-tertiary max-w-md">
              纯本地离线计算 SHA-256、SHA-512、SHA-1 与 MD5，适合校验下载的安装包、镜像或传输文档是否完整无篡改
            </p>
          </div>
        ) : (
          entries.map((entry) => {
            const matchedAlgo = matchAlgorithm(entry)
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
                  {normalizedExpected && (
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-caption font-semibold ${
                        matchedAlgo
                          ? 'bg-success-soft text-success'
                          : 'bg-danger-soft text-danger'
                      }`}
                    >
                      {matchedAlgo ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2} />
                          校验一致 ({matchedAlgo})
                        </>
                      ) : (
                        <>
                          <XCircle className="w-3.5 h-3.5" strokeWidth={2} />
                          校验不一致
                        </>
                      )}
                    </span>
                  )}
                </div>

                <div className="space-y-1.5">
                  {rows.map((row) => {
                    const isMatched = Boolean(normalizedExpected && row.value === normalizedExpected)
                    const copyId = `${entry.id}:${row.algo}`
                    return (
                      <div
                        key={row.algo}
                        className={`flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 border text-caption ${
                          isMatched
                            ? 'border-success/50 bg-success-soft/40'
                            : 'border-separator/60 bg-subtle/40'
                        }`}
                      >
                        <span className="w-16 shrink-0 font-semibold text-secondary">{row.algo}</span>
                        <code className="flex-1 min-w-0 font-mono text-primary break-all select-text">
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

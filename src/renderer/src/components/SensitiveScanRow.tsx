/**
 * 设置页「敏感信息体检」行：纯本地正则扫描普通笔记中的疑似明文密码/密钥/银行卡/连接串，
 * 不联网、不发送给 AI，结果仅展示脱敏预览，支持一键转为专用密码文档。
 */
import React, { useCallback, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { Button } from '../ui'

interface SensitiveFinding {
  id: string
  title: string
  totalCount: number
  labels: string[]
  preview: string
}

export const SensitiveScanRow: React.FC<{
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
  onConverted?: (noteId: string) => void
}> = ({ onToast, onConverted }) => {
  const [scanning, setScanning] = useState(false)
  const [scanned, setScanned] = useState(false)
  const [findings, setFindings] = useState<SensitiveFinding[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)

  const runScan = useCallback(async () => {
    setScanning(true)
    try {
      const list = await window.api.scanSensitiveNotes()
      setFindings(list)
      setScanned(true)
      if (list.length === 0) {
        onToast('纯本地体检完成：未发现含疑似明文密码的普通笔记', 'success')
      }
    } catch {
      onToast('本地敏感信息扫描失败', 'error')
    } finally {
      setScanning(false)
    }
  }, [onToast])

  const convertToSecret = useCallback(
    async (item: SensitiveFinding) => {
      setBusyId(item.id)
      try {
        await window.api.updateNote(item.id, { noteKind: 'secret' })
        setFindings((prev) => prev.filter((f) => f.id !== item.id))
        onConverted?.(item.id)
        onToast(`已将「${item.title}」转为专用密码文档，不会被 AI 识别`, 'success')
      } catch (err) {
        onToast(err instanceof Error ? err.message : '转换失败', 'error')
      } finally {
        setBusyId(null)
      }
    },
    [onConverted, onToast]
  )

  return (
    <div className="px-4 py-3 flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <div className="text-body font-medium text-primary">敏感信息体检</div>
          <p className="text-footnote text-tertiary mt-0.5">
            纯本地正则扫描疑似明文密码、API 密钥、连接串或银行卡的普通笔记（不联网、不会发给 AI）
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          loading={scanning}
          icon={<ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.75} />}
          onClick={() => void runScan()}
        >
          {scanned ? '重新扫描' : '开始扫描'}
        </Button>
      </div>

      {scanned && findings.length === 0 && (
        <div className="rounded-lg border border-success/25 bg-success-soft/50 px-3 py-2 text-caption text-primary">
          未检测到疑似明文密码的普通笔记。专用密码文档本身已完全隔离，不会被 AI 识别。
        </div>
      )}

      {findings.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-micro text-warning font-medium">
            发现 {findings.length} 篇普通笔记疑似含敏感信息（以下预览已自动脱敏）：
          </p>
          {findings.map((item) => (
            <div
              key={item.id}
              className="rounded-lg border border-separator bg-window px-3 py-2 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="min-w-0 flex-1">
                <div className="text-caption font-medium text-primary truncate">
                  {item.title}
                  <span className="ml-2 text-micro text-tertiary font-normal">
                    {item.labels.join(' · ')}（{item.totalCount} 处）
                  </span>
                </div>
                {item.preview && (
                  <div className="text-micro font-mono text-tertiary truncate mt-0.5">
                    {item.preview}
                  </div>
                )}
              </div>
              <Button
                size="xs"
                variant="secondary"
                loading={busyId === item.id}
                onClick={() => void convertToSecret(item)}
              >
                转为密码文档
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

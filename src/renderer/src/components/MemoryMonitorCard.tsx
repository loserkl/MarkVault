import { useEffect, useId, useState } from 'react'
import { ChevronDown, Power, RefreshCw } from 'lucide-react'
import type { MemoryPolicy } from '@shared/types'
import { useRunningWebTools } from '../hooks/useRunningWebTools'
import { Button, DropdownSelect, SatinCollapse, useDelayedLoading } from '../ui'
import { formatBytes } from '../utils/format'

interface MemoryMonitorCardProps {
  active: boolean
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void
}

const POLICY_OPTIONS: Array<{ value: MemoryPolicy; label: string }> = [
  { value: 'eco', label: '省内存' },
  { value: 'balanced', label: '均衡' },
  { value: 'performance', label: '性能优先' }
]

const POLICY_HINTS: Record<MemoryPolicy, string> = {
  eco: '按需启动插件，更快回收空闲窗口。',
  balanced: '预热常用插件，定期回收空闲资源。',
  performance: '预热常用插件，保留缓存更久。'
}

export function MemoryMonitorCard({ active, onToast }: MemoryMonitorCardProps) {
  const detailsId = useId()
  const [policy, setPolicy] = useState<MemoryPolicy | null>(null)
  const [policyFailed, setPolicyFailed] = useState(false)
  const [savingPolicy, setSavingPolicy] = useState(false)
  const [cleaning, setCleaning] = useState(false)
  const [closingWebTools, setClosingWebTools] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [reading, setReading] = useState(false)
  const showReading = useDelayedLoading(reading)
  const [workingSetBytes, setWorkingSetBytes] = useState<number | null>(null)
  const runningWebToolIds = useRunningWebTools(active)

  useEffect(() => {
    if (!active) {
      setDetailsOpen(false)
      return
    }
    let current = true
    setPolicyFailed(false)
    void window.api.getMemoryPolicy().then((value) => {
      if (current) setPolicy(value)
    }).catch(() => {
      if (current) setPolicyFailed(true)
    })
    return () => { current = false }
  }, [active])

  async function changePolicy(value: string) {
    const next = POLICY_OPTIONS.find((option) => option.value === value)?.value
    if (!next || next === policy || savingPolicy) return
    setSavingPolicy(true)
    try {
      setPolicy(await window.api.setMemoryPolicy(next))
    } catch {
      onToast('内存策略保存失败', 'error')
    } finally {
      setSavingPolicy(false)
    }
  }

  async function cleanCaches() {
    setCleaning(true)
    try {
      await window.api.clearMemoryCaches()
      setDetailsOpen(false)
      onToast('已清理缓存', 'success')
    } catch {
      onToast('缓存清理失败', 'error')
    } finally {
      setCleaning(false)
    }
  }

  async function closeAllWebTools() {
    setClosingWebTools(true)
    try {
      const closed = await window.api.destroyAllWebTools()
      if (closed > 0) {
        onToast(`已关闭 ${closed} 个在线 Web 并释放内存`, 'success')
        if (detailsOpen) void readWorkingSet()
      } else {
        onToast('当前没有运行中的在线 Web', 'info')
      }
    } catch {
      onToast('关闭在线 Web 失败', 'error')
    } finally {
      setClosingWebTools(false)
    }
  }

  async function readWorkingSet() {
    setReading(true)
    setWorkingSetBytes(null)
    try {
      setWorkingSetBytes(await window.api.getMemoryWorkingSetBytes())
    } catch {
      onToast('读取内存失败', 'error')
    } finally {
      setReading(false)
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div>
          <div className="text-body font-medium text-primary">内存策略</div>
          {policy && <p className="mt-0.5 text-footnote text-tertiary">{POLICY_HINTS[policy]}</p>}
        </div>
        <DropdownSelect
          ariaLabel="内存策略"
          value={policy ?? ''}
          placeholder={policyFailed ? '读取失败' : '读取中…'}
          options={POLICY_OPTIONS}
          disabled={!policy || policyFailed || savingPolicy || cleaning}
          onChange={(value) => void changePolicy(value)}
          size="sm"
          className="w-28"
        />
      </div>
      <div className="px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="plain"
            data-guide-target="memory-reading"
            aria-expanded={detailsOpen}
            aria-controls={detailsId}
            disabled={reading || cleaning}
            icon={<ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" className={`transition-transform duration-[var(--mv-dur-fast)] ${detailsOpen ? 'rotate-180' : ''}`} />}
            onClick={() => {
              setDetailsOpen(!detailsOpen)
              if (!detailsOpen) void readWorkingSet()
            }}
          >
            {detailsOpen ? '收起内存读数' : '查看内存读数'}
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            {runningWebToolIds.size > 0 && (
              <Button
                variant="danger"
                loading={closingWebTools}
                disabled={savingPolicy || reading || cleaning}
                icon={<Power size={13} strokeWidth={1.75} aria-hidden="true" />}
                onClick={() => void closeAllWebTools()}
              >
                关闭在线 Web（{runningWebToolIds.size}）
              </Button>
            )}
            <Button loading={cleaning} disabled={savingPolicy || reading || closingWebTools} onClick={() => void cleanCaches()}>
              清理缓存
            </Button>
          </div>
        </div>
        <p className="mt-2 text-caption text-tertiary leading-relaxed">
          「清理缓存」会同时结束后台空闲隐藏的插件窗口进程；后台保活的网页工具可在此统一关闭，或在工作台右键卡片单独结束。
        </p>
        <SatinCollapse open={detailsOpen}>
          <div id={detailsId} className="mt-2 rounded-md bg-subtle px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="text-footnote font-medium text-primary" role="status">
                进程工作集合计{' '}
                <span className="ml-1 tabular-nums">
                  {reading
                    ? showReading
                      ? '读取中…'
                      : '—'
                    : workingSetBytes === null
                      ? '读取失败'
                      : formatBytes(workingSetBytes)}
                </span>
              </div>
              <Button
                variant="plain"
                size="xs"
                disabled={reading || cleaning}
                icon={<RefreshCw size={12} strokeWidth={1.75} aria-hidden="true" />}
                onClick={() => void readWorkingSet()}
              >
                刷新
              </Button>
            </div>
            <p className="text-caption text-tertiary">
              各进程的工作集相加，共享内存可能重复计入，读数可能与系统监视器不同。
            </p>
          </div>
        </SatinCollapse>
      </div>
    </>
  )
}

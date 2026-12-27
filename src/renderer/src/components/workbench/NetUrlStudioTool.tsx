// URL 文本与参数表双向更新，CIDR 和状态码查询独立处理。
import { useCallback, useMemo, useRef, useState } from 'react'
import { Check, ClipboardPaste, Copy, GitCompare, Globe2, Network, Plus, Trash2, Undo2 } from 'lucide-react'
import { diffUrlParamSnapshots } from '@shared/waveDBuiltinHelpers'
import { Button, FilterChip, IconButton, SearchField, SegmentedControl, Switch, TextField } from '../../ui'
import {
  buildUrlFromParts,
  calculateIpv4Cidr,
  COMMON_DEV_PORTS,
  HTTP_STATUS_CATALOG,
  parseUrlParts,
  type ParsedUrlParts
} from '../../utils/workbenchExtras2'
import { TextResultActions, useCopyFeedback, useInitialToolText, WorkbenchLayout, type WorkbenchToolProps } from './WorkbenchLayout'

type NetTab = 'url' | 'cidr' | 'http'

const SAMPLE_URL = 'https://api.example.com/v2/orders/sync?synBillNo=HEX202612090001&warehouse=WH_01&page=1&size=50#summary'

function cloneUrlParts(p: ParsedUrlParts): ParsedUrlParts {
  return {
    ...p,
    params: p.params.map((row) => ({ ...row }))
  }
}

export default function NetUrlStudioTool(tool: WorkbenchToolProps) {
  const [tab, setTab] = useState<NetTab>('url')
  const { copiedKey, copyText } = useCopyFeedback(tool.onToast)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const initialParsed = useMemo<ParsedUrlParts>(
    () =>
      parseUrlParts(SAMPLE_URL) ?? {
        protocol: 'https:',
        host: 'api.example.com',
        pathname: '/',
        hash: '',
        params: []
      },
    []
  )

  // URL studio state
  const [rawUrl, setRawUrl] = useState(SAMPLE_URL)
  const [urlError, setUrlError] = useState(false)
  const [parts, setParts] = useState<ParsedUrlParts>(() => cloneUrlParts(initialParsed))
  const [baselineParts, setBaselineParts] = useState<ParsedUrlParts>(() => cloneUrlParts(initialParsed))
  const [undoStack, setUndoStack] = useState<ParsedUrlParts[]>([])
  const [showCompare, setShowCompare] = useState(false)

  // CIDR state
  const [cidrInput, setCidrInput] = useState('192.168.10.25/24')
  const cidrRes = useMemo(() => calculateIpv4Cidr(cidrInput), [cidrInput])

  // HTTP & Ports search
  const [lookupQuery, setLookupQuery] = useState('')
  const [statusGroup, setStatusGroup] = useState<'all' | '2' | '3' | '4' | '5'>('all')

  const rebuiltUrl = useMemo(() => buildUrlFromParts(parts), [parts])
  const paramsJson = useMemo(() => {
    const obj: Record<string, string | string[]> = Object.create(null)
    for (const p of parts.params) {
      const k = p.key.trim()
      if (!p.enabled || !k) continue
      if (Object.hasOwn(obj, k)) {
        const existing = obj[k]
        if (Array.isArray(existing)) existing.push(p.value)
        else obj[k] = [existing, p.value]
      } else {
        obj[k] = p.value
      }
    }
    return JSON.stringify(obj, null, 2)
  }, [parts.params])

  const handleRawUrlChange = useCallback((next: string, resetBaseline = false) => {
    setRawUrl(next)
    if (!next.trim()) {
      const emptyParts: ParsedUrlParts = { protocol: 'https:', host: '', pathname: '/', hash: '', params: [] }
      setParts(emptyParts)
      if (resetBaseline) {
        setBaselineParts(cloneUrlParts(emptyParts))
        setUndoStack([])
      }
      setUrlError(false)
      return
    }
    const parsed = parseUrlParts(next)
    if (parsed) {
      setParts(parsed)
      if (resetBaseline || !baselineParts.host) {
        setBaselineParts(cloneUrlParts(parsed))
        setUndoStack([])
      }
      setUrlError(false)
    } else {
      setUrlError(true)
    }
  }, [baselineParts.host])

  useInitialToolText(tool.initialText, (incoming) => handleRawUrlChange(incoming, true))

  const updateParts = (updater: (cur: ParsedUrlParts) => ParsedUrlParts) => {
    setUndoStack((prev) => [...prev.slice(-19), cloneUrlParts(parts)])
    const next = updater(parts)
    setParts(next)
    setRawUrl(buildUrlFromParts(next))
    setUrlError(false)
  }

  const handleUndo = () => {
    if (undoStack.length === 0) return
    const prev = undoStack[undoStack.length - 1]
    setUndoStack((stack) => stack.slice(0, -1))
    setParts(prev)
    setRawUrl(buildUrlFromParts(prev))
    setUrlError(false)
    tool.onToast('已撤销上一步参数编辑', 'info')
  }

  const compareDiff = useMemo(
    () => diffUrlParamSnapshots(baselineParts, parts),
    [baselineParts, parts]
  )

  const canExportUrl = !urlError && Boolean(rawUrl.trim()) && Boolean(parts.host.trim())

  const copyQuick = (val: string, key: string) => copyText(val, key, '已复制')

  const pasteUrl = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text.trim()) {
        tool.onToast('剪贴板为空', 'info')
        return
      }
      handleRawUrlChange(text.trim(), true)
    } catch {
      tool.onToast('读取剪贴板失败', 'error')
    }
  }

  const filteredStatuses = useMemo(() => {
    const kw = lookupQuery.trim().toLowerCase()
    return HTTP_STATUS_CATALOG.filter((s) => {
      if (statusGroup !== 'all' && String(Math.floor(s.code / 100)) !== statusGroup) return false
      if (!kw) return true
      return (
        String(s.code).includes(kw) ||
        s.name.toLowerCase().includes(kw) ||
        s.zh.toLowerCase().includes(kw) ||
        s.tip.toLowerCase().includes(kw)
      )
    })
  }, [lookupQuery, statusGroup])

  const filteredPorts = useMemo(() => {
    const kw = lookupQuery.trim().toLowerCase()
    if (!kw) return COMMON_DEV_PORTS
    return COMMON_DEV_PORTS.filter(
      (p) =>
        String(p.port).includes(kw) ||
        p.service.toLowerCase().includes(kw) ||
        p.note.toLowerCase().includes(kw)
    )
  }, [lookupQuery])

  return (
    <WorkbenchLayout
      {...tool}
      flush
      title="网络与链接"
      subtitle="URL 参数编辑、CIDR 子网计算与状态码速查"
      icon={<Network className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      onFind={() => {
        if (tab !== 'http') {
          setTab('http')
        }
        requestAnimationFrame(() => searchInputRef.current?.focus())
      }}
      toolbar={
        <SegmentedControl<NetTab>
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'url', label: 'URL 参数编辑' },
            { value: 'cidr', label: 'CIDR 子网计算' },
            { value: 'http', label: 'HTTP 状态 & 端口' }
          ]}
        />
      }
      statusBar={
        tab === 'url' ? (
          <span className="truncate">生效参数 {parts.params.filter((p) => p.enabled && p.key.trim()).length} 个</span>
        ) : tab === 'cidr' ? (
          <span className="truncate">{cidrRes ? `${cidrRes.cidr} · 可用主机 ${cidrRes.usableHosts.toLocaleString()} 台` : '请输入有效 IPv4/CIDR'}</span>
        ) : (
          <span className="truncate">内置 {HTTP_STATUS_CATALOG.length} 个状态码 · {COMMON_DEV_PORTS.length} 个常用端口</span>
        )
      }
      actions={
        tab === 'url' ? (
          <>
            <Button
              size="sm"
              variant="secondary"
              disabled={!canExportUrl}
              onClick={() => void copyQuick(paramsJson, 'json')}
            >
              复制参数 JSON
            </Button>
            <TextResultActions
              compact
              text={canExportUrl ? rebuiltUrl : ''}
              title="构建后的 URL"
              tool={tool}
              language="text"
              copyLabel="复制 URL"
              disabled={!canExportUrl}
            />
          </>
        ) : undefined
      }
    >
      {tab === 'url' && (
        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-4">
          <div className="rounded-xl border border-separator/80 bg-elevated/60 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 truncate text-caption font-semibold text-secondary">完整 URL（粘贴自动拆解，编辑参数实时重组）</span>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button size="xs" variant="plain" onClick={() => handleRawUrlChange(SAMPLE_URL, true)}>
                  示例
                </Button>
                <Button
                  size="xs"
                  variant="secondary"
                  icon={<ClipboardPaste className="w-3 h-3" strokeWidth={1.75} />}
                  onClick={() => void pasteUrl()}
                >
                  粘贴
                </Button>
                <Button size="xs" variant="plain" disabled={!rawUrl && parts.params.length === 0} onClick={() => handleRawUrlChange('', true)}>
                  清空
                </Button>
              </div>
            </div>
            <TextField
              value={rawUrl}
              onChange={(e) => handleRawUrlChange(e.target.value)}
              placeholder="粘贴 URL…"
              error={urlError ? '未识别为完整 URL，请包含协议（如 https://）' : undefined}
              className="font-mono"
            />
            <div className="grid mv-sheet-grid-4 gap-2">
              <TextField
                value={parts.protocol}
                onChange={(e) => updateParts((c) => ({ ...c, protocol: e.target.value }))}
                placeholder="https:"
                className="font-mono"
              />
              <TextField
                value={parts.host}
                onChange={(e) => updateParts((c) => ({ ...c, host: e.target.value }))}
                placeholder="Host:Port"
                className="font-mono"
              />
              <TextField
                value={parts.pathname}
                onChange={(e) => updateParts((c) => ({ ...c, pathname: e.target.value }))}
                placeholder="/path"
                className="font-mono"
              />
              <TextField
                value={parts.hash}
                onChange={(e) => updateParts((c) => ({ ...c, hash: e.target.value }))}
                placeholder="#hash"
                className="font-mono"
              />
            </div>
          </div>

          <div className="rounded-xl border border-separator/80 bg-elevated/60 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 truncate text-footnote font-semibold text-primary">
                Query 参数明细表（已自动 URL 解码 · 保留重复键顺序）
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  size="xs"
                  variant="plain"
                  disabled={undoStack.length === 0}
                  icon={<Undo2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={handleUndo}
                >
                  撤销上一步
                </Button>
                <Button
                  size="xs"
                  variant={showCompare ? 'primary' : 'secondary'}
                  icon={<GitCompare className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => setShowCompare((v) => !v)}
                >
                  比较原始链接{compareDiff.items.length > 0 || compareDiff.hashChanged ? ` (${compareDiff.items.length + (compareDiff.hashChanged ? 1 : 0)})` : ''}
                </Button>
                <Button
                  size="xs"
                  variant="secondary"
                  className="shrink-0"
                  icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() =>
                    updateParts((c) => ({
                      ...c,
                      params: [...c.params, { key: '', value: '', enabled: true }]
                    }))
                  }
                >
                  新增参数
                </Button>
              </div>
            </div>
            {showCompare && (
              <div className="rounded-lg border border-accent/30 bg-accent-soft/20 p-3 space-y-1.5 text-caption">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-primary">与初始加载链接的参数差异</span>
                  <span className="font-mono text-tertiary">
                    锚点：{parts.hash ? parts.hash : '无'}
                    {compareDiff.hashChanged ? `（原为 ${baselineParts.hash || '无'}）` : '（已保留）'}
                  </span>
                </div>
                {compareDiff.items.length === 0 && !compareDiff.hashChanged ? (
                  <div className="text-tertiary">当前参数与原始链接一致，尚无改动。</div>
                ) : (
                  <ul className="space-y-1">
                    {compareDiff.items.map((item) => (
                      <li key={`${item.index}-${item.kind}`} className="font-mono text-secondary">
                        • {item.detail}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <div className="space-y-1.5">
              {parts.params.map((p, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <Switch
                    checked={p.enabled}
                    onChange={(v) =>
                      updateParts((c) => ({
                        ...c,
                        params: c.params.map((item, i) => (i === idx ? { ...item, enabled: v } : item))
                      }))
                    }
                    ariaLabel="启用参数"
                  />
                  <TextField
                    value={p.key}
                    onChange={(e) =>
                      updateParts((c) => ({
                        ...c,
                        params: c.params.map((item, i) => (i === idx ? { ...item, key: e.target.value } : item))
                      }))
                    }
                    placeholder="Key"
                    className="w-36 sm:w-44 shrink-0 font-mono"
                  />
                  <TextField
                    value={p.value}
                    onChange={(e) =>
                      updateParts((c) => ({
                        ...c,
                        params: c.params.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                      }))
                    }
                    placeholder="Value"
                    className="flex-1 min-w-0 font-mono"
                  />
                  <IconButton
                    size="xs"
                    label="删除参数"
                    onClick={() =>
                      updateParts((c) => ({
                        ...c,
                        params: c.params.filter((_, i) => i !== idx)
                      }))
                    }
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'cidr' && (
        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-4">
          <div className="rounded-xl border border-separator/80 bg-elevated/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-full max-w-[260px]">
                <TextField
                  controlSize="sm"
                  value={cidrInput}
                  onChange={(e) => setCidrInput(e.target.value)}
                  placeholder="例如 192.168.10.25/24"
                  className="font-mono"
                />
              </div>
              {['192.168.1.0/24', '10.0.0.1/16', '172.16.0.1/20', '10.10.1.5/28'].map((sample) => (
                <Button key={sample} size="sm" variant="plain" onClick={() => setCidrInput(sample)}>
                  {sample}
                </Button>
              ))}
            </div>

            {cidrRes ? (
              <div className="grid mv-sheet-grid-3 gap-2.5 pt-1">
                {(
                  [
                    ['标准网段 CIDR', cidrRes.cidr],
                    ['网络地址', cidrRes.networkAddress],
                    ['广播地址', cidrRes.broadcastAddress],
                    ['子网掩码', cidrRes.subnetMask],
                    ['通配符掩码', cidrRes.wildcardMask],
                    ['可用主机范围', `${cidrRes.firstHost} ~ ${cidrRes.lastHost}`],
                    ['可用主机数', `${cidrRes.usableHosts.toLocaleString()} / 总计 ${cidrRes.totalAddresses.toLocaleString()}`],
                    ['网络类型', `${cidrRes.ipClass} · ${cidrRes.isPrivate ? '内网/私有段' : '公网段'}`],
                    ['二进制掩码', cidrRes.binaryMask]
                  ] as const
                ).map(([label, val]) => (
                  <div
                    key={label}
                    data-composite-row
                    onClick={() => void copyQuick(val, label)}
                    className="rounded-lg border border-separator/60 bg-window/70 hover:border-accent/60 p-2.5 cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-caption text-tertiary">
                      <span>{label}</span>
                      {copiedKey === label ? (
                        <Check className="w-3 h-3 text-success" strokeWidth={2} />
                      ) : (
                        <Copy className="w-3 h-3 opacity-60" strokeWidth={1.75} />
                      )}
                    </div>
                    <div className="mt-1 font-mono text-footnote font-medium text-primary break-all">{val}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-caption text-danger">请输入合法的 IPv4/CIDR 格式，例如 192.168.10.25/24</div>
            )}
          </div>
        </div>
      )}

      {tab === 'http' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="shrink-0 p-3 border-b border-separator/70 bg-list/40 flex flex-wrap items-center gap-2">
            <div className="flex-1 min-w-[200px]">
              <SearchField
                ref={searchInputRef}
                controlSize="sm"
                value={lookupQuery}
                onValueChange={setLookupQuery}
                placeholder="搜状态码或端口，如 502、3306…"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  ['all', '全部'],
                  ['2', '2xx'],
                  ['3', '3xx'],
                  ['4', '4xx'],
                  ['5', '5xx']
                ] as const
              ).map(([g, label]) => (
                <FilterChip key={g} active={statusGroup === g} onClick={() => setStatusGroup(g)}>
                  {label}
                </FilterChip>
              ))}
            </div>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 grid mv-sheet-grid-2 gap-4">
            <div className="space-y-2">
              <div className="text-caption font-semibold text-secondary flex items-center gap-1.5">
                <Globe2 className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                <span>HTTP 状态码 ({filteredStatuses.length})</span>
              </div>
              {filteredStatuses.map((s) => (
                <div
                  key={s.code}
                  data-composite-row
                  onClick={() => void copyQuick(`${s.code} ${s.name}`, `http-${s.code}`)}
                  className="rounded-lg border border-separator/60 bg-elevated/60 hover:border-accent/50 px-3 py-2 flex items-start justify-between gap-3 cursor-pointer transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <span
                      className={`shrink-0 font-mono text-footnote font-bold px-2 py-0.5 rounded-md ${
                        s.code < 300
                          ? 'bg-success-soft text-success'
                          : s.code < 400
                            ? 'bg-accent-soft text-accent'
                            : s.code < 500
                              ? 'bg-warning-soft text-warning'
                              : 'bg-danger-soft text-danger'
                      }`}
                    >
                      {s.code}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-footnote font-medium text-primary">
                        {s.zh} <span className="font-mono text-caption text-tertiary">{s.name}</span>
                      </div>
                      <div className="text-caption text-secondary">{s.tip}</div>
                    </div>
                  </div>
                  {copiedKey === `http-${s.code}` ? (
                    <Check className="w-3.5 h-3.5 text-success shrink-0 mt-0.5" strokeWidth={2} />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-tertiary shrink-0 mt-0.5" strokeWidth={1.75} />
                  )}
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <div className="text-caption font-semibold text-secondary">常用开发与中间件端口 ({filteredPorts.length})</div>
              {filteredPorts.map((p) => (
                <div
                  key={p.port}
                  data-composite-row
                  onClick={() => void copyQuick(String(p.port), `port-${p.port}`)}
                  className="rounded-lg border border-separator/60 bg-elevated/60 hover:border-accent/60 px-3 py-2 flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="font-mono text-footnote font-bold text-accent w-14 shrink-0">{p.port}</span>
                    <div className="min-w-0">
                      <div className="text-footnote font-medium text-primary truncate">{p.service}</div>
                      <div className="text-caption text-tertiary truncate">{p.note}</div>
                    </div>
                  </div>
                  {copiedKey === `port-${p.port}` ? (
                    <Check className="w-3.5 h-3.5 text-success shrink-0" strokeWidth={2} />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </WorkbenchLayout>
  )
}

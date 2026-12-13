import React, { useState } from 'react'
import { AlertCircle, ArrowUpRight, Check, ChevronDown, ChevronRight, Copy, RefreshCw } from 'lucide-react'
import {
  getCanonicalOfficialExtId,
  type LocalExtExecutionResult,
  type LocalExtOptions
} from '@shared/localExtensionEngine'
import { Button, Checkbox, SegmentedControl, Select } from '../ui'

interface TransformWaveBToolbarProps {
  pluginId: string
  options: LocalExtOptions
  result: LocalExtExecutionResult | null
  onChangeOptions: (patch: Partial<LocalExtOptions>) => void
  onRegenerateUuids: () => void
  onHandoff?: (targetPluginId: string, text?: string) => void
}

export const TransformWaveBToolbar: React.FC<TransformWaveBToolbarProps> = ({
  pluginId,
  options,
  result,
  onChangeOptions,
  onRegenerateUuids,
  onHandoff
}) => {
  const id = getCanonicalOfficialExtId(pluginId)

  return (
    <div className="flex items-center gap-1.5 flex-wrap text-caption">
      {id === 'ext.excel-two-col-case' && (
        <label className="inline-flex items-center gap-1 text-secondary">
          <span>字段名:</span>
          <input
            type="text"
            value={options.caseColumnName ?? 'bill_type'}
            onChange={(e) => onChangeOptions({ caseColumnName: e.target.value })}
            className="w-24 h-6 px-1.5 rounded-md border border-separator bg-window font-mono text-caption text-primary focus:outline-none focus:border-accent"
          />
        </label>
      )}

      {id === 'ext.uuid-batch' && (
        <Button
          size="xs"
          variant="secondary"
          icon={<RefreshCw className="w-3 h-3" strokeWidth={1.75} />}
          onClick={onRegenerateUuids}
        >
          重新生成一批
        </Button>
      )}

      {id === 'ext.line-dedupe-sort' && (
        <SegmentedControl<'sort' | 'preserve'>
          size="sm"
          value={options.dedupePreserveOrder ? 'preserve' : 'sort'}
          onChange={(v) => onChangeOptions({ dedupePreserveOrder: v === 'preserve' })}
          options={[
            { value: 'sort', label: '升序排列' },
            { value: 'preserve', label: '保持首次顺序' }
          ]}
        />
      )}

      {id === 'ext.snake-to-camel' && (
        <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
          <Checkbox
            checked={Boolean(options.snakePreserveLeading)}
            onChange={(e) => onChangeOptions({ snakePreserveLeading: e.target.checked })}
          />
          <span>保留前导下划线</span>
        </label>
      )}

      {id === 'ext.url-decode' && (
        <>
          <SegmentedControl<'component' | 'form'>
            size="sm"
            value={options.urlDecodeFormMode ? 'form' : 'component'}
            onChange={(v) => onChangeOptions({ urlDecodeFormMode: v === 'form' })}
            options={[
              { value: 'component', label: '普通组件（留 +）' },
              { value: 'form', label: '表单值（+→空格）' }
            ]}
          />
          <Button
            size="xs"
            variant="secondary"
            onClick={() => onChangeOptions({ urlDecodeDepth: Math.min(10, (options.urlDecodeDepth ?? 1) + 1) })}
          >
            再解一层 ({options.urlDecodeDepth ?? 1})
          </Button>
          {(options.urlDecodeDepth ?? 1) > 1 && (
            <Button
              size="xs"
              variant="plain"
              onClick={() => onChangeOptions({ urlDecodeDepth: Math.max(1, (options.urlDecodeDepth ?? 1) - 1) })}
            >
              退回一层
            </Button>
          )}
        </>
      )}

      {id === 'ext.lines-to-todo' && (
        <>
          <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
            <Checkbox
              checked={options.todoPreserveExisting !== false}
              onChange={(e) => onChangeOptions({ todoPreserveExisting: e.target.checked })}
            />
            <span>保留已有状态</span>
          </label>
          <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
            <Checkbox
              checked={Boolean(options.todoDedupe)}
              onChange={(e) => onChangeOptions({ todoDedupe: e.target.checked })}
            />
            <span>合并重复行</span>
          </label>
        </>
      )}

      {id === 'ext.jwt-decoder' && (
        <SegmentedControl<'local' | 'utc'>
          size="sm"
          value={options.jwtUseUtc ? 'utc' : 'local'}
          onChange={(v) => onChangeOptions({ jwtUseUtc: v === 'utc' })}
          options={[
            { value: 'local', label: '本地时间' },
            { value: 'utc', label: 'UTC' }
          ]}
        />
      )}

      {id === 'ext.curl-parser' && (
        <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
          <Checkbox
            checked={options.curlStripAuth !== false}
            onChange={(e) => onChangeOptions({ curlStripAuth: e.target.checked })}
          />
          <span>默认移除认证头与 Cookie</span>
        </label>
      )}

      {id === 'ext.xml-formatter' && (
        <>
          <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
            <Checkbox
              checked={options.xmlPreserveMixedText !== false}
              onChange={(e) => onChangeOptions({ xmlPreserveMixedText: e.target.checked })}
            />
            <span>保护混合文本</span>
          </label>
          <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
            <Checkbox
              checked={Boolean(options.xmlShowWhitespace)}
              onChange={(e) => onChangeOptions({ xmlShowWhitespace: e.target.checked })}
            />
            <span>显示空格</span>
          </label>
        </>
      )}

      {id === 'ext.env-json-convert' && (
        <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
          <Checkbox
            checked={Boolean(options.envAllStrings)}
            onChange={(e) => onChangeOptions({ envAllStrings: e.target.checked })}
          />
          <span>全部保留为字符串</span>
        </label>
      )}

      {id === 'ext.props-yaml-bridge' && (
        <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
          <Checkbox
            checked={Boolean(options.propsLiteralOnConflict)}
            onChange={(e) => onChangeOptions({ propsLiteralOnConflict: e.target.checked })}
          />
          <span>冲突时用字面键保留</span>
        </label>
      )}

      {id === 'ext.number-batch-stats' && (result?.availableNumberColumns ?? 0) > 1 && (
        <Select
          controlSize="sm"
          className="w-36"
          ariaLabel="选择统计数值列"
          value={String(options.numberColumnIndex ?? -1)}
          onChange={(e) => onChangeOptions({ numberColumnIndex: Number(e.target.value) })}
        >
          <option value="-1">取每行末位数值</option>
          {Array.from({ length: result?.availableNumberColumns ?? 0 }, (_, i) => (
            <option key={i} value={String(i)}>
              取每行第 {i + 1} 个数
            </option>
          ))}
        </Select>
      )}

      {id === 'ext.log-timestamp-human' && (
        <SegmentedControl<'local' | 'utc'>
          size="sm"
          value={options.logTsUseUtc ? 'utc' : 'local'}
          onChange={(v) => onChangeOptions({ logTsUseUtc: v === 'utc' })}
          options={[
            { value: 'local', label: '本机时区' },
            { value: 'utc', label: 'UTC' }
          ]}
        />
      )}

      {result?.handoffAction && onHandoff && (
        <Button
          size="xs"
          variant="secondary"
          icon={<ArrowUpRight className="w-3 h-3" strokeWidth={1.75} />}
          onClick={() => onHandoff(result.handoffAction!.targetPluginId, result.handoffAction!.text)}
        >
          {result.handoffAction.label}
        </Button>
      )}
    </div>
  )
}

interface TransformWaveBInspectorProps {
  pluginId: string
  result: LocalExtExecutionResult
  activeViewId: string
  options: LocalExtOptions
  onSelectView: (viewId: string) => void
  onChangeOptions: (patch: Partial<LocalExtOptions>) => void
  onCopyText: (text: string, label: string) => void
  onSelectLine?: (line: number) => void
}

export const TransformWaveBInspector: React.FC<TransformWaveBInspectorProps> = ({
  pluginId,
  result,
  activeViewId,
  options,
  onSelectView,
  onChangeOptions,
  onCopyText,
  onSelectLine
}) => {
  const [expandedRowIds, setExpandedRowIds] = useState<Set<string>>(() => new Set())
  const [copiedBtn, setCopiedBtn] = useState<string | null>(null)
  const id = getCanonicalOfficialExtId(pluginId)

  const toggleExpand = (rowId: string) => {
    setExpandedRowIds((prev) => {
      const next = new Set(prev)
      if (next.has(rowId)) next.delete(rowId)
      else next.add(rowId)
      return next
    })
  }

  const badgeClass = (tone?: string) => {
    switch (tone) {
      case 'accent':
        return 'bg-accent-soft text-accent'
      case 'success':
        return 'bg-success-soft text-success'
      case 'warning':
        return 'bg-warning-soft text-warning'
      case 'danger':
        return 'bg-danger-soft text-danger'
      default:
        return 'bg-subtle text-secondary'
    }
  }

  return (
    <div className="shrink-0 border-b border-separator/60 bg-list/30 text-caption">
      {/* Badges & Multi-View Switcher */}
      {((result.badges && result.badges.length > 0) || (result.views && result.views.length > 1)) && (
        <div className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-separator/50">
          <div className="flex flex-wrap items-center gap-1.5">
            {result.badges?.map((b, idx) => (
              <span key={idx} className={`px-2 py-0.5 rounded-full font-medium ${badgeClass(b.tone)}`}>
                {b.label}
              </span>
            ))}
          </div>
          {result.views && result.views.length > 1 && (
            <div className="flex flex-wrap items-center gap-1">
              {result.views.map((v) => (
                <Button
                  key={v.id}
                  size="xs"
                  variant={activeViewId === v.id ? 'primary' : 'secondary'}
                  onClick={() => onSelectView(v.id)}
                >
                  {v.label}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Color Swatch + Single-Format Copy Buttons (ext.color-converter) */}
      {result.swatchColor && result.colorButtons && (
        <div className="px-3.5 py-2 flex flex-wrap items-center gap-2 border-b border-separator/50">
          <span
            className="w-6 h-6 rounded-md border border-separator shrink-0"
            style={{ backgroundColor: result.swatchColor }}
            title={result.swatchColor}
          />
          {result.colorButtons.map((cb) => (
            <Button
              key={cb.label}
              size="xs"
              variant="secondary"
              icon={
                copiedBtn === cb.label ? (
                  <Check className="w-3 h-3 text-success" strokeWidth={2} />
                ) : (
                  <Copy className="w-3 h-3" strokeWidth={1.75} />
                )
              }
              onClick={() => {
                onCopyText(cb.value, cb.label)
                setCopiedBtn(cb.label)
                window.setTimeout(() => setCopiedBtn(null), 1200)
              }}
            >
              {cb.label}: {cb.value}
            </Button>
          ))}
        </div>
      )}

      {/* Timestamp Field Filter Checkboxes (ext.log-timestamp-human) */}
      {id === 'ext.log-timestamp-human' && result.availableFields && result.availableFields.length > 0 && (
        <div className="px-3.5 py-2 flex flex-wrap items-center gap-2 border-b border-separator/50">
          <span className="text-tertiary">仅替换勾选字段：</span>
          {result.availableFields.map((field) => {
            const current = options.logTsSelectedFields ?? result.availableFields!
            const checked = current.includes(field)
            return (
              <label key={field} className="inline-flex items-center gap-1 text-primary cursor-pointer">
                <Checkbox
                  checked={checked}
                  onChange={(e) => {
                    const base = options.logTsSelectedFields ?? result.availableFields!
                    const next = e.target.checked ? Array.from(new Set([...base, field])) : base.filter((f) => f !== field)
                    onChangeOptions({ logTsSelectedFields: next })
                  }}
                />
                <code className="font-mono">{field}</code>
              </label>
            )
          })}
        </div>
      )}

      {/* Summary Note */}
      {result.summaryNote && (
        <div className="px-3.5 py-1.5 text-secondary border-b border-separator/50">{result.summaryNote}</div>
      )}

      {/* Conflicts / Warnings Banner */}
      {result.conflicts && result.conflicts.length > 0 && (
        <div className="px-3.5 py-2 bg-danger-soft/50 border-b border-danger/25 space-y-1">
          {result.conflicts.slice(0, 6).map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-2 text-danger">
              <div className="flex items-center gap-1.5 min-w-0">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                <span className="truncate">{c.message}</span>
              </div>
              {c.line && onSelectLine && (
                <Button size="xs" variant="plain" onClick={() => onSelectLine(c.line!)}>
                  定位 L{c.line}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Inspection / Interactive Table */}
      {result.table && result.table.rows.length > 0 && (
        <div className="max-h-44 overflow-y-auto mv-thin-scroll px-3.5 py-1.5 space-y-1">
          <div className="grid grid-cols-4 gap-2 text-tertiary font-medium px-1.5 pb-0.5 border-b border-separator/50">
            {result.table.headers.map((h, i) => (
              <span key={i} className="truncate">
                {h}
              </span>
            ))}
          </div>
          {result.table.rows.slice(0, 40).map((row) => {
            const expanded = expandedRowIds.has(row.id)
            const statusTone =
              row.status === 'danger'
                ? 'border-danger/40 bg-danger-soft/40'
                : row.status === 'warning'
                  ? 'border-warning/40 bg-warning-soft/40'
                  : 'border-separator/50 bg-window'
            return (
              <div key={row.id} className={`rounded-md border px-2 py-1 ${statusTone}`}>
                <div className="flex items-center gap-2">
                  {row.expandDetail && (
                    <Button
                      size="xs"
                      variant="plain"
                      onClick={() => toggleExpand(row.id)}
                      className="!p-0.5 shrink-0"
                    >
                      {expanded ? (
                        <ChevronDown className="w-3 h-3" strokeWidth={2} />
                      ) : (
                        <ChevronRight className="w-3 h-3" strokeWidth={2} />
                      )}
                    </Button>
                  )}
                  <div className="flex-1 min-w-0 grid grid-cols-4 gap-2 items-center font-mono">
                    {row.cells.map((cell, ci) => {
                      if (result.table?.kind === 'rename-target' && ci === 2 && row.metaKey !== undefined) {
                        const idxNum = Number(row.metaKey)
                        return (
                          <input
                            key={ci}
                            type="text"
                            value={options.snakeRenameOverrides?.[idxNum] ?? row.editableValue ?? cell}
                            onChange={(e) =>
                              onChangeOptions({
                                snakeRenameOverrides: {
                                  ...(options.snakeRenameOverrides ?? {}),
                                  [idxNum]: e.target.value
                                }
                              })
                            }
                            className="h-6 px-1.5 rounded-sm border border-separator bg-window font-mono text-caption text-primary focus:outline-none focus:border-accent"
                          />
                        )
                      }
                      return (
                        <span key={ci} className="truncate text-primary" title={cell}>
                          {cell}
                        </span>
                      )
                    })}
                  </div>
                  {result.table?.kind === 'duplicate-pick' && row.metaKey && row.status === 'warning' && (
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => {
                        const [k, ln] = row.metaKey!.split('::')
                        onChangeOptions({
                          envDuplicateChoice: {
                            ...(options.envDuplicateChoice ?? {}),
                            [k]: Number(ln)
                          }
                        })
                      }}
                    >
                      保留此行
                    </Button>
                  )}
                </div>
                {expanded && row.expandDetail && (
                  <pre className="mt-1 pt-1 border-t border-separator/40 whitespace-pre-wrap break-words font-mono text-caption text-secondary select-text">
                    {row.expandDetail}
                  </pre>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// 编辑、预览和 Markdown 源码共用同一份表格草稿。
import { PAGE_GUIDES } from '../data/pageGuides'
import { useLayoutEffect, useRef, useState } from 'react'
import { Plus, Trash2, Table as TableIcon } from 'lucide-react'
import { TABLE_COLUMN_MAX, TABLE_COLUMN_MIN, tableAlignment, tableColumnWidth } from '@shared/tableLayout'
import { Button, DropdownSelect, IconButton, SegmentedControl, Sheet, TextField } from '../ui'
import { renderMarkdownWithToc } from '../utils/markdown'
import { buildTableMarkdown, parseTableDraft, type TableColumnDraft, type TableDraft } from './editor/tableDraft'

interface TableBuilderModalProps {
  open: boolean
  initialMarkdown?: string
  onClose: () => void
  onInsert: (markdownTable: string) => boolean | void
}

const INITIAL_DRAFT: TableDraft = {
  position: null,
  columns: [
    { label: '项目名称', align: 'center', width: '' },
    { label: '负责人', align: 'center', width: '' },
    { label: '状态', align: 'center', width: '' }
  ],
  rows: [['需求评审', '张三', '已完成'], ['客户端开发', '李四', '进行中']]
}

const ALIGNMENT_OPTIONS = [
  { value: 'auto', label: '默认' },
  { value: 'left', label: '左对齐' },
  { value: 'center', label: '居中' },
  { value: 'right', label: '右对齐' }
]

const MIN_EDIT_COLUMN = 148
const MAX_EDIT_COLUMN = 360
const ROW_LABEL_WIDTH = 64
const ROW_ACTION_WIDTH = 36

export function TableBuilderModal({ open, initialMarkdown, onClose, onInsert }: TableBuilderModalProps) {
  const [draft, setDraft] = useState<TableDraft>(() => {
    if (!initialMarkdown) return INITIAL_DRAFT
    return parseTableDraft(initialMarkdown) ?? INITIAL_DRAFT
  })
  const [view, setView] = useState<'edit' | 'preview' | 'markdown'>('edit')
  const [error, setError] = useState(() =>
    initialMarkdown && !parseTableDraft(initialMarkdown)
      ? '无法读取此表格，请检查 Markdown 源码'
      : ''
  )
  const displayIsEditRef = useRef(Boolean(initialMarkdown))
  if (open) displayIsEditRef.current = Boolean(initialMarkdown)
  const displayIsEdit = open ? Boolean(initialMarkdown) : displayIsEditRef.current
  const { position, columns, rows } = draft
  const widths = columns.map((column) => tableColumnWidth(Number(column.width)))
  const editorWidths = widths.map((width) => Math.min(MAX_EDIT_COLUMN, Math.max(MIN_EDIT_COLUMN, width ?? 0)))
  const contentWidth = editorWidths.reduce((total, width) => total + width, 0)
  const fixedWidth = ROW_LABEL_WIDTH + ROW_ACTION_WIDTH
  const someInvalid = columns.some((column, index) => column.width !== '' && widths[index] === null)
  const hasWidths = columns.some((column) => column.width !== '')
  const sharedAlign = columns.every((column) => column.align === columns[0].align)
    ? columns[0].align ?? 'auto'
    : 'mixed'

  useLayoutEffect(() => {
    if (!open) return
    const source = initialMarkdown ? parseTableDraft(initialMarkdown) : INITIAL_DRAFT
    setDraft(source ?? INITIAL_DRAFT)
    setView('edit')
    setError(source ? '' : '无法读取此表格，请检查 Markdown 源码')
  }, [open, initialMarkdown])

  const changeColumn = (index: number, patch: Partial<TableColumnDraft>) => {
    setDraft((current) => ({
      ...current,
      columns: current.columns.map((column, col) => col === index ? { ...column, ...patch } : column)
    }))
  }

  const addColumn = () => {
    setDraft((current) => ({
      ...current,
      columns: [...current.columns, { label: '', align: 'center', width: '' }],
      rows: current.rows.map((row) => [...row, ''])
    }))
  }

  const addRow = () => {
    setDraft((current) => ({
      ...current,
      rows: [...current.rows, current.columns.map(() => '')]
    }))
  }

  const removeColumn = (index: number) => {
    setDraft((current) => ({
      ...current,
      columns: current.columns.filter((_, col) => col !== index),
      rows: current.rows.map((row) => row.filter((_, col) => col !== index))
    }))
  }

  const markdown = view === 'edit' ? '' : buildTableMarkdown(draft)
  const handleConfirm = () => {
    if (!open || someInvalid || error) return
    if (onInsert(`\n\n${buildTableMarkdown(draft)}\n\n`) === false) {
      setError('原表格已变更，请复制内容后重开')
      return
    }
    onClose()
  }

  const confirmLabel = displayIsEdit ? '保存表格' : '插入表格'
  return (
    <Sheet
      open={open}
      title={displayIsEdit ? '编辑表格' : '插入表格'}
      pageGuide={PAGE_GUIDES.table}
      icon={<TableIcon size={16} strokeWidth={1.75} />}
      size="workbench"
      heightClass="h-[min(640px,84vh)]"
      maximizable
      closeOnBackdrop={false}
      onClose={onClose}
      footer={
        <>
          <div className="min-w-0 flex-1">
            <p className="text-footnote text-secondary tabular-nums">{rows.length} 行 × {columns.length} 列</p>
            {(someInvalid || error) && <p role="alert" className="mt-1 text-footnote text-danger">{error || `列宽限 ${TABLE_COLUMN_MIN}–${TABLE_COLUMN_MAX} px，留空自动`}</p>}
          </div>
          <Button variant="secondary" size="sm" onClick={onClose}>取消</Button>
          <Button variant="primary" size="sm" title={confirmLabel} shortcut="Mod+Enter" disabled={someInvalid || !!error} onClick={handleConfirm}>{confirmLabel}</Button>
        </>
      }
    >
      <div
        className="flex min-h-0 flex-1 flex-col gap-3 px-3 py-3 sm:px-5 sm:py-4"
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing || event.defaultPrevented) return
          event.preventDefault()
          handleConfirm()
        }}
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <SegmentedControl
            size="sm"
            label="表格视图"
            value={view}
            options={[{ value: 'edit', label: '编辑' }, { value: 'preview', label: '预览' }, { value: 'markdown', label: 'Markdown' }]}
            onChange={setView}
          />
          {view === 'edit' && (
            <div role="group" aria-label="表格结构" className="flex items-center gap-2">
              <Button size="sm" variant="secondary" icon={<Plus strokeWidth={1.75} />} onClick={addRow}>增加一行</Button>
              <Button size="sm" variant="secondary" icon={<Plus strokeWidth={1.75} />} onClick={addColumn}>增加一列</Button>
            </div>
          )}
        </div>
        {view === 'edit' && (
          <div role="group" aria-label="布局设置" className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border border-separator bg-sidebar px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="shrink-0 whitespace-nowrap text-footnote text-secondary">表格位置</span>
              <SegmentedControl
                size="sm"
                label="表格位置"
                value={position ?? 'auto'}
                options={[{ value: 'auto', label: '自动' }, { value: 'left', label: '靠左' }, { value: 'center', label: '居中' }, { value: 'right', label: '靠右' }]}
                onChange={(value) => setDraft((current) => ({ ...current, position: tableAlignment(value) }))}
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="shrink-0 whitespace-nowrap text-footnote text-secondary">全部列对齐</span>
              <DropdownSelect
                ariaLabel="全部列对齐"
                placeholder="各列不同"
                className="min-w-24 justify-between"
                size="sm"
                value={sharedAlign}
                options={ALIGNMENT_OPTIONS}
                onChange={(value) => setDraft((current) => ({
                  ...current,
                  columns: current.columns.map((column) => ({ ...column, align: tableAlignment(value) }))
                }))}
              />
            </div>
            <Button size="sm" variant="plain" className="ml-auto" disabled={!hasWidths} onClick={() => setDraft((current) => ({
              ...current,
              columns: current.columns.map((column) => ({ ...column, width: '' }))
            }))}>恢复自动列宽</Button>
          </div>
        )}
        <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll rounded-lg border border-separator-strong">
          {view === 'edit' && (
            <table
              aria-label="表格单元格"
              className="w-full table-fixed border-separate border-spacing-0 text-body"
              style={{ minWidth: contentWidth + fixedWidth }}
            >
              <colgroup>
                <col style={{ width: ROW_LABEL_WIDTH }} />
                {editorWidths.map((width, index) => {
                  const share = width / contentWidth
                  return <col key={index} style={{ width: `calc(${share * 100}% - ${share * fixedWidth}px)` }} />
                })}
                <col style={{ width: ROW_ACTION_WIDTH }} />
              </colgroup>
              <thead className="sticky top-0 z-sticky bg-sidebar">
                <tr>
                  <th scope="row" className="sticky left-0 border-b border-r border-separator bg-sidebar text-footnote font-medium text-secondary">表头</th>
                  {columns.map((column, index) => (
                    <th key={index} scope="col" className="border-b border-r border-separator px-2 py-1.5 text-left">
                      <div className="flex items-center gap-1.5">
                        <TextField
                          aria-label={`表头 ${index + 1}`}
                          data-initial-focus={index === 0 ? '' : undefined}
                          controlSize="sm"
                          value={column.label}
                          placeholder={`列 ${index + 1}`}
                          style={{ textAlign: column.align ?? 'center' }}
                          className="min-w-0 font-semibold"
                          onChange={(event) => changeColumn(index, { label: event.target.value })}
                        />
                        <IconButton size="xs" label={`删除第 ${index + 1} 列`} danger disabled={columns.length === 1} onClick={() => removeColumn(index)}>
                          <Trash2 strokeWidth={1.75} />
                        </IconButton>
                      </div>
                    </th>
                  ))}
                  <th scope="col" aria-label="行操作" rowSpan={3} className="sticky right-0 border-b border-separator bg-sidebar" />
                </tr>
                <tr>
                  <th scope="row" className="sticky left-0 border-b border-r border-separator bg-sidebar text-footnote font-normal text-secondary">对齐</th>
                  {columns.map((column, index) => (
                    <td key={index} className="border-b border-r border-separator px-2 py-1">
                      <DropdownSelect ariaLabel={`第 ${index + 1} 列对齐`} size="sm" variant="field"
                        value={column.align ?? 'auto'} options={ALIGNMENT_OPTIONS}
                        onChange={(value) => changeColumn(index, { align: tableAlignment(value) })} />
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row" className="sticky left-0 border-b border-r border-separator bg-sidebar text-footnote font-normal text-secondary">
                    列宽 <span className="text-caption text-tertiary">px</span>
                  </th>
                  {columns.map((column, index) => (
                    <td key={index} className="border-b border-r border-separator px-2 py-1">
                      <TextField
                        aria-label={`第 ${index + 1} 列宽度（px）`}
                        aria-invalid={column.width !== '' && widths[index] === null || undefined}
                        type="number"
                        min={TABLE_COLUMN_MIN}
                        max={TABLE_COLUMN_MAX}
                        step={1}
                        controlSize="sm"
                        placeholder="自动"
                        value={column.width}
                        className="tabular-nums"
                        onChange={(event) => changeColumn(index, { width: event.target.value })}
                      />
                    </td>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr><td colSpan={columns.length + 2} className="p-3 text-center">
                    <Button variant="plain" icon={<Plus strokeWidth={1.75} />} onClick={addRow}>增加第一行</Button>
                  </td></tr>
                )}
                {rows.map((row, rowIndex) => (
                  <tr key={rowIndex} className="hover:bg-subtle/40 focus-within:bg-subtle/40">
                    <th scope="row" aria-label={`第 ${rowIndex + 1} 行`} className="sticky left-0 border-b border-r border-separator bg-window text-center text-caption font-normal text-tertiary tabular-nums">
                      {rowIndex + 1}
                    </th>
                    {row.map((cell, colIndex) => (
                      <td key={colIndex} className="border-b border-r border-separator px-2 py-1">
                        <input
                          aria-label={`第 ${rowIndex + 1} 行第 ${colIndex + 1} 列`}
                          value={cell}
                          onChange={(event) => {
                            const value = event.target.value
                            setDraft((current) => ({
                              ...current,
                              rows: current.rows.map((cells, index) => index === rowIndex
                                ? cells.map((text, col) => col === colIndex ? value : text) : cells)
                            }))
                          }}
                          placeholder="输入内容…"
                          style={{ textAlign: columns[colIndex].align ?? 'center' }}
                          className="h-7 w-full min-w-0 rounded-sm border border-transparent bg-transparent px-2.5 text-footnote text-primary placeholder:text-tertiary hover:border-separator focus:border-accent focus:bg-window focus:outline-none select-text"
                        />
                      </td>
                    ))}
                    <td className="sticky right-0 border-b border-separator bg-window p-1 text-center">
                      <IconButton size="xs" label={`删除第 ${rowIndex + 1} 行`} danger onClick={() => setDraft((current) => ({
                        ...current,
                        rows: current.rows.filter((_, index) => index !== rowIndex)
                      }))}><Trash2 strokeWidth={1.75} /></IconButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {view === 'preview' && (
            <div className="markdown-preview px-4 select-text"
              dangerouslySetInnerHTML={{ __html: renderMarkdownWithToc(markdown).html }} />
          )}
          {view === 'markdown' && <pre className="p-4 font-mono text-footnote text-primary select-text">{markdown}</pre>}
        </div>
      </div>
    </Sheet>
  )
}

import React, { useEffect, useState } from 'react'
import { Plus, Trash2, AlignLeft, AlignCenter, AlignRight, Table as TableIcon } from 'lucide-react'
import { Button, IconButton, Sheet } from '../ui'

type ColAlign = 'left' | 'center' | 'right'

interface TableBuilderModalProps {
  open: boolean
  initialMarkdown?: string
  onClose: () => void
  onInsert: (markdownTable: string) => void
}

function parseMarkdownTable(md: string): {
  headers: string[]
  aligns: ColAlign[]
  rows: string[][]
} | null {
  const lines = md
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length < 2) return null

  const splitRow = (line: string): string[] => {
    const stripped = line.replace(/^\|/, '').replace(/\|$/, '')
    return stripped.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim())
  }

  const headers = splitRow(lines[0])
  if (headers.length === 0) return null
  const sepCells = splitRow(lines[1])
  const aligns: ColAlign[] = headers.map((_, i) => {
    const s = (sepCells[i] || '').trim()
    if (s.startsWith(':') && s.endsWith(':')) return 'center'
    if (s.endsWith(':')) return 'right'
    return 'left'
  })

  const bodyRows = lines.slice(2).map((l) => {
    const cells = splitRow(l)
    return headers.map((_, i) => cells[i] ?? '')
  })

  return {
    headers,
    aligns,
    rows: bodyRows.length > 0 ? bodyRows : [headers.map(() => '')]
  }
}

export const TableBuilderModal: React.FC<TableBuilderModalProps> = ({
  open,
  initialMarkdown,
  onClose,
  onInsert
}) => {
  const [headers, setHeaders] = useState<string[]>(['项目名称', '负责人', '状态'])
  const [aligns, setAligns] = useState<ColAlign[]>(['left', 'left', 'center'])
  const [rows, setRows] = useState<string[][]>([
    ['需求评审', '张三', '已完成'],
    ['客户端开发', '李四', '进行中']
  ])

  useEffect(() => {
    if (!open) return
    if (initialMarkdown) {
      const parsed = parseMarkdownTable(initialMarkdown)
      if (parsed) {
        setHeaders(parsed.headers)
        setAligns(parsed.aligns)
        setRows(parsed.rows)
        return
      }
    }
    setHeaders(['项目名称', '负责人', '状态'])
    setAligns(['left', 'left', 'center'])
    setRows([
      ['需求评审', '张三', '已完成'],
      ['客户端开发', '李四', '进行中']
    ])
  }, [open, initialMarkdown])

  const addColumn = () => {
    const idx = headers.length + 1
    setHeaders([...headers, `列 ${idx}`])
    setAligns([...aligns, 'left'])
    setRows(rows.map((r) => [...r, '']))
  }

  const removeColumn = (colIdx: number) => {
    if (headers.length <= 1) return
    setHeaders(headers.filter((_, i) => i !== colIdx))
    setAligns(aligns.filter((_, i) => i !== colIdx))
    setRows(rows.map((r) => r.filter((_, i) => i !== colIdx)))
  }

  const addRow = () => {
    setRows([...rows, headers.map(() => '')])
  }

  const removeRow = (rowIdx: number) => {
    if (rows.length <= 1) return
    setRows(rows.filter((_, i) => i !== rowIdx))
  }

  const cycleAlign = (colIdx: number) => {
    const order: ColAlign[] = ['left', 'center', 'right']
    const next = order[(order.indexOf(aligns[colIdx]) + 1) % order.length]
    setAligns(aligns.map((a, i) => (i === colIdx ? next : a)))
  }

  const escapeCell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, '<br>').trim()

  const buildMarkdown = (): string => {
    const headerLine = `| ${headers.map((h) => escapeCell(h) || ' ').join(' | ')} |`
    const sepLine = `| ${aligns
      .map((a) => (a === 'center' ? ':---:' : a === 'right' ? '---:' : ':---'))
      .join(' | ')} |`
    const bodyLines = rows.map(
      (r) => `| ${r.map((c) => escapeCell(c) || ' ').join(' | ')} |`
    )
    return `\n${headerLine}\n${sepLine}\n${bodyLines.join('\n')}\n`
  }

  const handleConfirm = () => {
    onInsert(buildMarkdown())
    onClose()
  }

  return (
    <Sheet
      open={open}
      title={initialMarkdown ? '编辑表格' : '插入表格'}
      subtitle="填写单元格，生成标准 Markdown 表格"
      icon={<TableIcon className="w-4 h-4" strokeWidth={1.75} />}
      widthClass="max-w-2xl"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" size="sm" onClick={handleConfirm}>
            {initialMarkdown ? '保存表格' : '插入表格'}
          </Button>
        </>
      }
    >
      <div className="p-5 overflow-auto flex-1 space-y-4">
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={addRow}
          >
            增加一行
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={addColumn}
          >
            增加一列
          </Button>
          <span className="text-caption text-secondary ml-auto tabular-nums">
            {rows.length} 行 × {headers.length} 列
          </span>
        </div>

        <div className="overflow-x-auto rounded-lg border border-separator-strong">
          <table className="w-full border-collapse text-footnote">
            <thead>
              <tr className="bg-sidebar">
                {headers.map((h, ci) => (
                  <th
                    key={ci}
                    className="p-2 border-b border-r border-separator last:border-r-0 min-w-[120px]"
                  >
                    <div className="flex items-center gap-1">
                      <input
                        value={h}
                        onChange={(e) =>
                          setHeaders(headers.map((v, i) => (i === ci ? e.target.value : v)))
                        }
                        placeholder={`表头 ${ci + 1}`}
                        className="flex-1 min-w-0 h-7 px-2 rounded-sm bg-window border border-separator-strong font-semibold text-primary focus:outline-none focus:border-accent select-text"
                      />
                      <IconButton label="切换对齐方式" onClick={() => cycleAlign(ci)}>
                        {aligns[ci] === 'center' ? (
                          <AlignCenter className="w-3.5 h-3.5" strokeWidth={1.75} />
                        ) : aligns[ci] === 'right' ? (
                          <AlignRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                        ) : (
                          <AlignLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
                        )}
                      </IconButton>
                      {headers.length > 1 && (
                        <IconButton label="删除此列" danger onClick={() => removeColumn(ci)}>
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </IconButton>
                      )}
                    </div>
                  </th>
                ))}
                <th className="w-9 border-b border-separator" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri} className="border-b border-separator last:border-b-0">
                  {row.map((cell, ci) => (
                    <td key={ci} className="p-1.5 border-r border-separator last:border-r-0">
                      <input
                        value={cell}
                        onChange={(e) =>
                          setRows(
                            rows.map((r, rIdx) =>
                              rIdx === ri
                                ? r.map((c, cIdx) => (cIdx === ci ? e.target.value : c))
                                : r
                            )
                          )
                        }
                        placeholder="输入内容…"
                        className="w-full h-7 px-2 rounded-sm bg-transparent hover:bg-subtle focus:bg-window border border-transparent focus:border-accent focus:outline-none text-primary select-text"
                      />
                    </td>
                  ))}
                  <td className="p-1 text-center">
                    {rows.length > 1 && (
                      <IconButton label="删除此行" danger onClick={() => removeRow(ri)}>
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="p-3 rounded-lg bg-sidebar border border-separator">
          <div className="text-caption font-medium text-secondary mb-1">Markdown 预览</div>
          <pre className="text-footnote font-mono text-primary overflow-x-auto whitespace-pre">
            {buildMarkdown().trim()}
          </pre>
        </div>
      </div>
    </Sheet>
  )
}

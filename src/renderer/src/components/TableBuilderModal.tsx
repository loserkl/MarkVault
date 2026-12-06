import React, { useState } from 'react'
import { X, Plus, Trash2, AlignLeft, AlignCenter, AlignRight, Table as TableIcon } from 'lucide-react'

type ColAlign = 'left' | 'center' | 'right'

interface TableBuilderModalProps {
  open: boolean
  onClose: () => void
  onInsert: (markdownTable: string) => void
}

export const TableBuilderModal: React.FC<TableBuilderModalProps> = ({
  open,
  onClose,
  onInsert
}) => {
  const [headers, setHeaders] = useState<string[]>(['项目名称', '负责人', '状态'])
  const [aligns, setAligns] = useState<ColAlign[]>(['left', 'left', 'center'])
  const [rows, setRows] = useState<string[][]>([
    ['需求评审', '张三', '已完成'],
    ['客户端开发', '李四', '进行中']
  ])

  if (!open) return null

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
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] bg-slate-950/50 backdrop-blur-[3px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <TableIcon className="w-4 h-4 text-indigo-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              可视化表格编辑器
            </h3>
            <span className="text-[11px] text-slate-400">直接填写单元格，自动生成标准 Markdown 表格</span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-auto flex-1 space-y-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={addRow}
              className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5 text-indigo-500" />
              增加一行
            </button>
            <button
              type="button"
              onClick={addColumn}
              className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5 text-indigo-500" />
              增加一列
            </button>
            <span className="text-[11px] text-slate-400 ml-auto">
              当前：{rows.length} 行 × {headers.length} 列
            </span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/80">
                  {headers.map((h, ci) => (
                    <th
                      key={ci}
                      className="p-2 border-b border-r border-slate-200 dark:border-slate-700 last:border-r-0 min-w-[120px]"
                    >
                      <div className="flex items-center gap-1">
                        <input
                          value={h}
                          onChange={(e) =>
                            setHeaders(headers.map((v, i) => (i === ci ? e.target.value : v)))
                          }
                          placeholder={`表头 ${ci + 1}`}
                          className="flex-1 min-w-0 px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-indigo-500 select-text"
                        />
                        <button
                          type="button"
                          title={`对齐方式：${aligns[ci]}（点击切换）`}
                          onClick={() => cycleAlign(ci)}
                          className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500"
                        >
                          {aligns[ci] === 'center' ? (
                            <AlignCenter className="w-3.5 h-3.5" />
                          ) : aligns[ci] === 'right' ? (
                            <AlignRight className="w-3.5 h-3.5" />
                          ) : (
                            <AlignLeft className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {headers.length > 1 && (
                          <button
                            type="button"
                            title="删除此列"
                            onClick={() => removeColumn(ci)}
                            className="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-950/60 text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </th>
                  ))}
                  <th className="w-9 border-b border-slate-200 dark:border-slate-700" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row, ri) => (
                  <tr
                    key={ri}
                    className="border-b border-slate-100 dark:border-slate-800 last:border-b-0"
                  >
                    {row.map((cell, ci) => (
                      <td
                        key={ci}
                        className="p-1.5 border-r border-slate-100 dark:border-slate-800 last:border-r-0"
                      >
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
                          placeholder="输入内容..."
                          className="w-full px-2 py-1 rounded bg-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50 focus:bg-white dark:focus:bg-slate-950 border border-transparent focus:border-indigo-500 focus:outline-none text-slate-700 dark:text-slate-200 select-text"
                        />
                      </td>
                    ))}
                    <td className="p-1 text-center">
                      {rows.length > 1 && (
                        <button
                          type="button"
                          title="删除此行"
                          onClick={() => removeRow(ri)}
                          className="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-950/60 text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800">
            <div className="text-[11px] font-medium text-slate-400 mb-1.5">将生成的 Markdown 预览：</div>
            <pre className="text-[11.5px] font-mono text-slate-600 dark:text-slate-300 overflow-x-auto whitespace-pre">
              {buildMarkdown().trim()}
            </pre>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium shadow-sm"
          >
            插入表格到笔记
          </button>
        </div>
      </div>
    </div>
  )
}

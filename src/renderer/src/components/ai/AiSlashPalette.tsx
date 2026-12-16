import React, { useState } from 'react'
import { Plus, Sparkles, Trash2, X } from 'lucide-react'
import {
  DEFAULT_CUSTOM_AI_PROMPT_TEMPLATES,
  type CustomAiPrompt
} from '@shared/aiOutputActions'
import { Button, IconButton } from '../../ui'

export interface SlashCandidateItem {
  id: string
  label: string
  hint: string
  customId?: string
  run: () => void
}

interface AiSlashPaletteProps {
  open: boolean
  candidates: readonly SlashCandidateItem[]
  highlightIdx: number
  customPrompts: readonly CustomAiPrompt[]
  onSelect: (item: SlashCandidateItem) => void
  onClose: () => void
  onCreateCustomPrompt: (label: string, instruction: string) => void
  onDeleteCustomPrompt: (id: string) => void
}

export const AiSlashPalette: React.FC<AiSlashPaletteProps> = React.memo(
  ({
    open,
    candidates,
    highlightIdx,
    onSelect,
    onClose,
    onCreateCustomPrompt,
    onDeleteCustomPrompt
  }) => {
    const [creating, setCreating] = useState(false)
    const [labelDraft, setLabelDraft] = useState('')
    const [instrDraft, setInstrDraft] = useState('')

    if (!open) return null

    const handleCommitCreate = () => {
      const label = labelDraft.trim()
      const instr = instrDraft.trim()
      if (!label || !instr) return
      onCreateCustomPrompt(label, instr)
      setLabelDraft('')
      setInstrDraft('')
      setCreating(false)
    }

    return (
      <div className="rounded-xl border border-separator bg-elevated p-2 space-y-1.5 shadow-popover mv-animate-in">
        <div className="px-1.5 py-0.5 flex items-center justify-between gap-2 text-micro text-tertiary">
          <span className="inline-flex items-center gap-1 font-medium text-secondary">
            <Sparkles className="w-3 h-3 text-accent" strokeWidth={1.75} />
            <span>{creating ? '新建自定义模板' : '指令与模板'}</span>
          </span>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="xs"
              variant="plain"
              icon={<Plus className="w-3 h-3" strokeWidth={1.75} />}
              onClick={() => setCreating((v) => !v)}
            >
              {creating ? '返回列表' : '新建模板'}
            </Button>
            <IconButton size="xs" label="关闭指令菜单" onClick={onClose}>
              <X className="w-3 h-3" strokeWidth={1.75} />
            </IconButton>
          </div>
        </div>

        {creating ? (
          <div className="p-1.5 space-y-2">
            <div className="flex flex-wrap items-center gap-1 text-micro text-tertiary">
              <span>快速填入：</span>
              {DEFAULT_CUSTOM_AI_PROMPT_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  data-composite-row
                  onClick={() => {
                    setLabelDraft(tpl.label)
                    setInstrDraft(tpl.instruction)
                  }}
                  className="px-1.5 py-0.5 rounded-md bg-subtle/80 hover:bg-subtle text-secondary hover:text-primary transition-colors"
                >
                  {tpl.label}
                </button>
              ))}
            </div>
            <input
              type="text"
              autoFocus
              value={labelDraft}
              onChange={(e) => setLabelDraft(e.target.value)}
              placeholder="模板名称（如：学术润色）"
              maxLength={20}
              className="w-full h-7 px-2.5 rounded-lg border border-separator bg-window text-caption text-primary placeholder:text-tertiary focus:outline-none focus:border-accent select-text"
            />
            <textarea
              rows={2}
              value={instrDraft}
              onChange={(e) => setInstrDraft(e.target.value)}
              placeholder="输入提示词，支持 {笔记}、{选区} 变量…"
              className="w-full px-2.5 py-1.5 rounded-lg border border-separator bg-window text-caption text-primary placeholder:text-tertiary focus:outline-none focus:border-accent resize-none select-text"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-micro text-tertiary">支持变量：{'{笔记}'} {'{选区}'}</span>
              <div className="flex items-center gap-1">
                <Button size="xs" variant="plain" onClick={() => setCreating(false)}>
                  取消
                </Button>
                <Button
                  size="xs"
                  variant="primary"
                  disabled={!labelDraft.trim() || !instrDraft.trim()}
                  onClick={handleCommitCreate}
                >
                  保存
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="max-h-56 overflow-y-auto mv-thin-scroll space-y-0.5">
            {candidates.length === 0 ? (
              <div className="py-3 text-center text-caption text-tertiary">暂无匹配指令</div>
            ) : (
              candidates.map((item, idx) => (
                <div
                  key={item.id}
                  className={`group flex items-center gap-1 rounded-lg transition-colors ${
                    idx === highlightIdx ? 'bg-subtle text-primary' : 'hover:bg-subtle/70 text-primary'
                  }`}
                >
                  <button
                    type="button"
                    data-composite-row
                    onClick={() => onSelect(item)}
                    className="flex-1 min-w-0 h-8 px-2.5 flex items-center justify-between gap-2 text-left text-caption"
                  >
                    <span className="truncate font-medium">/{item.label}</span>
                    <span className="truncate text-micro text-tertiary max-w-[50%]">{item.hint}</span>
                  </button>
                  {item.customId && (
                    <button
                      type="button"
                      aria-label={`删除模板「${item.label}」`}
                      onClick={(e) => {
                        e.stopPropagation()
                        onDeleteCustomPrompt(item.customId!)
                      }}
                      className="opacity-0 group-hover:opacity-100 p-1.5 mr-1 text-tertiary hover:text-danger transition-opacity"
                    >
                      <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    )
  }
)
AiSlashPalette.displayName = 'AiSlashPalette'

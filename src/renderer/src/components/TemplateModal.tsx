import React from 'react'
import { X, Sparkles, ArrowRight } from 'lucide-react'
import { getNoteTemplates, type NoteTemplate } from '../data/templates'

interface TemplateModalProps {
  open: boolean
  onClose: () => void
  onSelectTemplate: (tpl: NoteTemplate) => void
}

export const TemplateModal: React.FC<TemplateModalProps> = ({
  open,
  onClose,
  onSelectTemplate
}) => {
  if (!open) return null
  const templates = getNoteTemplates()

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] bg-slate-950/50 backdrop-blur-[3px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[84vh] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col"
      >
        <div className="px-5 py-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#007AFF]" />
            <h3 className="text-sm font-semibold text-[#1d1d1f] dark:text-white">
              从精美模板新建笔记
            </h3>
            <span className="text-xs text-[#86868b]">无需从零排版，选中即刻生成专业结构</span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-[#86868b] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {templates.map((tpl) => (
            <button
              key={tpl.id}
              onClick={() => {
                onSelectTemplate(tpl)
                onClose()
              }}
              className="group text-left p-4 rounded-xl bg-[#fafafa] dark:bg-[#2c2c2e]/70 border border-black/[0.08] dark:border-white/[0.1] hover:border-[#007AFF] dark:hover:border-[#0A84FF] hover:bg-[#007AFF]/[0.04] dark:hover:bg-[#0A84FF]/10 transition-all flex flex-col justify-between gap-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="text-xl leading-none">{tpl.emoji}</span>
                  <div>
                    <div className="text-sm font-semibold text-[#1d1d1f] dark:text-white">
                      {tpl.name}
                    </div>
                    <span className="inline-block mt-0.5 text-[10.5px] px-1.5 py-0.5 rounded bg-black/[0.06] dark:bg-white/[0.1] text-[#6e6e73] dark:text-[#aeaeb2]">
                      {tpl.category}
                    </span>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#c7c7cc] group-hover:text-[#007AFF] group-hover:translate-x-0.5 transition-all shrink-0 mt-1" />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {tpl.description}
              </p>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

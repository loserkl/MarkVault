import React from 'react'
import { Sparkles, ArrowRight } from 'lucide-react'
import { getNoteTemplates, type NoteTemplate } from '../data/templates'
import { Sheet } from '../ui'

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
  const templates = getNoteTemplates()

  return (
    <Sheet
      open={open}
      title="从模板新建"
      subtitle="选择常用文档结构"
      icon={<Sparkles className="w-4 h-4" strokeWidth={1.75} />}
      widthClass="max-w-3xl"
      onClose={onClose}
    >
      <div className="p-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-3">
        {templates.map((tpl) => (
          <button
            key={tpl.id}
            type="button"
            onClick={() => {
              onSelectTemplate(tpl)
              onClose()
            }}
            className="group text-left p-4 rounded-lg bg-list border border-separator hover:border-accent hover:bg-accent-soft transition-colors flex flex-col justify-between gap-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="text-headline leading-none">{tpl.emoji}</span>
                <div>
                  <div className="text-callout font-semibold text-primary">{tpl.name}</div>
                  <span className="inline-block mt-0.5 text-caption px-1.5 py-0.5 rounded-sm bg-subtle text-secondary">
                    {tpl.category}
                  </span>
                </div>
              </div>
              <ArrowRight
                className="w-4 h-4 text-tertiary group-hover:text-accent transition-colors shrink-0 mt-1"
                strokeWidth={1.75}
              />
            </div>
            <p className="text-footnote text-secondary leading-relaxed">{tpl.description}</p>
          </button>
        ))}
      </div>
    </Sheet>
  )
}

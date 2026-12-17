import React, { useState } from 'react'
import { Bell, Check, CheckCircle2, FilePenLine, FilePlus2, FileText, Tag, Undo2, X } from 'lucide-react'
import type { AiActionPlan, AiPendingActionKind } from '../../../../shared/types'
import { Button } from '../../ui'

interface AiActionCardProps {
  plan: AiActionPlan
  onExecute: (plan: AiActionPlan) => Promise<void>
  onUndo: (plan: AiActionPlan) => Promise<void>
  onDismiss: (planId: string) => void
}

const KIND_ICON: Record<AiPendingActionKind, React.ReactNode> = {
  create_note: <FilePlus2 className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />,
  append_to_note: <FileText className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />,
  update_note: <FilePenLine className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />,
  add_tags: <Tag className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />,
  create_reminder: <Bell className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
}

export const AiActionCard: React.FC<AiActionCardProps> = ({
  plan,
  onExecute,
  onUndo,
  onDismiss
}) => {
  const [busy, setBusy] = useState(false)

  const handleExec = async () => {
    setBusy(true)
    try {
      await onExecute(plan)
    } finally {
      setBusy(false)
    }
  }

  const handleUndo = async () => {
    setBusy(true)
    try {
      await onUndo(plan)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      data-ai-action-card={plan.planId}
      className="mt-2.5 rounded-xl border border-separator bg-window shadow-xs overflow-hidden"
    >
      <div className="px-3 py-2 border-b border-hairline bg-sidebar flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <CheckCircle2
            className={`w-3.5 h-3.5 shrink-0 ${
              plan.status === 'executed' ? 'text-success' : 'text-accent'
            }`}
            strokeWidth={1.75}
          />
          <span className="text-caption font-semibold text-primary truncate">{plan.summary}</span>
        </div>
        {plan.status === 'executed' && (
          <span className="px-1.5 py-0.5 rounded-sm bg-success-soft text-success text-caption font-medium shrink-0">
            已执行
          </span>
        )}
        {plan.status === 'undone' && (
          <span className="px-1.5 py-0.5 rounded-sm bg-subtle text-tertiary text-caption shrink-0">
            已撤销
          </span>
        )}
      </div>

      <div className="divide-y divide-hairline">
        {plan.items.map((item) => (
          <div key={item.id} className="px-3 py-2 flex items-start gap-2">
            <div className="mt-0.5">{KIND_ICON[item.kind]}</div>
            <div className="min-w-0 flex-1">
              <div className="text-footnote font-medium text-primary truncate">{item.title}</div>
              {item.detail && (
                <div className="text-caption text-tertiary line-clamp-2 mt-0.5">{item.detail}</div>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="px-3 py-2 border-t border-hairline bg-sidebar/60 flex items-center justify-end gap-1.5">
        {plan.status === 'pending' && (
          <>
            <Button
              size="xs"
              variant="plain"
              disabled={busy}
              icon={<X className="w-3 h-3" strokeWidth={1.75} />}
              onClick={() => onDismiss(plan.planId)}
            >
              取消
            </Button>
            <Button
              size="xs"
              variant="primary"
              loading={busy}
              icon={<Check className="w-3 h-3" strokeWidth={2} />}
              onClick={() => void handleExec()}
            >
              确认执行 ({plan.items.length})
            </Button>
          </>
        )}
        {plan.status === 'executed' && (
          <Button
            size="xs"
            variant="secondary"
            loading={busy}
            icon={<Undo2 className="w-3 h-3" strokeWidth={1.75} />}
            onClick={() => void handleUndo()}
          >
            撤销本次操作
          </Button>
        )}
      </div>
    </div>
  )
}

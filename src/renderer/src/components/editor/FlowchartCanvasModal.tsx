import React, { useEffect, useState } from 'react'
import { Check, Workflow } from 'lucide-react'
import { Button, Sheet } from '../../ui'
import { FlowchartCanvasEditor } from './FlowchartCanvasEditor'

interface FlowchartCanvasModalProps {
  open: boolean
  code: string
  onSave: (nextCode: string) => void
  onClose: () => void
  onSwitchToSource?: () => void
}

export const FlowchartCanvasModal: React.FC<FlowchartCanvasModalProps> = ({
  open,
  code,
  onSave,
  onClose,
  onSwitchToSource
}) => {
  const [draft, setDraft] = useState(code)

  useEffect(() => {
    if (open) setDraft(code)
  }, [code, open])

  const handleConfirm = () => {
    if (draft !== code) {
      onSave(draft)
    }
    onClose()
  }

  return (
    <Sheet
      open={open}
      onClose={handleConfirm}
      title="工作流画布设计"
      subtitle="拖拽节点与拉线编排，自动保存为标准 Mermaid 流程图"
      icon={<Workflow className="w-4 h-4" strokeWidth={1.75} />}
      size="workbench"
      maximizable
      closeOnBackdrop={false}
      preventEscInEditable
      headerExtra={
        <div className="flex items-center gap-1.5">
          <Button size="xs" variant="plain" onClick={onClose}>
            取消
          </Button>
          <Button size="xs" variant="primary" onClick={handleConfirm}>
            <Check className="w-3.5 h-3.5" strokeWidth={2} />
            <span>保存并写回笔记</span>
          </Button>
        </div>
      }
    >
      <div className="h-[min(78vh,740px)] min-h-[460px] flex flex-col overflow-hidden">
        {open && (
          <FlowchartCanvasEditor
            code={draft}
            onChange={setDraft}
            onSwitchToSource={
              onSwitchToSource
                ? () => {
                    if (draft !== code) onSave(draft)
                    onClose()
                    onSwitchToSource()
                  }
                : undefined
            }
          />
        )}
      </div>
    </Sheet>
  )
}

export default FlowchartCanvasModal

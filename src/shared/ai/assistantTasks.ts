export const ASSISTANT_TASKS = [
  { id: 'git', label: 'Git 提交报告', hint: '本地多仓库日报与周报' },
  { id: 'research', label: '深度研究', hint: '跨笔记查证与溯源' },
  { id: 'memory', label: '长期记忆', hint: '管理本库的回答偏好' },
  { id: 'workflow', label: '工作流', hint: '图片或文本转纪要、待办' },
  { id: 'team', label: '多模型协作', hint: '起草、复核与定稿' },
  { id: 'organize', label: '知识整理', hint: '查重、关联与归档建议' }
] as const
export type AssistantTask = typeof ASSISTANT_TASKS[number]['id']
export interface AiMemory {
  id: string
  text: string
  allowRemote: boolean
}
export type MemoryChange =
  | { action: 'save'; id?: string; text: string; allowRemote: boolean }
  | { action: 'delete'; id: string }
export const MEMORY_LIMIT = 12
export const MEMORY_LENGTH = 180

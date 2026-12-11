// 专注完成后按设置生成日记条目，休息结束只发提示。
import type { FocusTimerKind } from './types'

export function focusSessionOutcome(kind: FocusTimerKind, minutes: number, label: string, logToDaily: boolean) {
  const topic = label.trim()
  const memo = `完成 ${minutes} 分钟专注${topic ? `：${topic}` : ''}`
  if (kind === 'break') return { title: 'MarkVault 休息结束', message: '休息结束，准备好开启下一轮专注吧', memo: null }
  return { title: 'MarkVault 专注计时完成', message: `已${memo}！`, memo: logToDaily ? memo : null }
}

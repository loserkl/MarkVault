import type { AiChatMessage } from './types'
import type { PluginToAiHandoffPayload } from './workbenchTypes'
import { getAiContentText } from './ai/hosts'

export interface AiMaterialBlock {
  sourceLabel: string
  scopeLabel: string
  text: string
  truncatedNote?: string
}

export interface PluginHandoffAiMaterial {
  /** Privacy-safe source label included in outbound AI request messages. */
  requestSourceLabel: string
  /** Scope description included in outbound AI request messages. */
  requestScopeLabel: string
  /** Local-only provenance label shown in the confirmation UI and local history drawer. */
  localDisplaySourceLabel: string
  /** Explicit pre-send disclosure of what will be transmitted to the model. */
  preSendDisclosure: string
  /** Joined selected text items sent to the model. */
  text: string
}

/**
 * Separates local UI provenance (such as OCR source image filenames) from the outbound
 * material sent to the AI model so OCR handoffs transmit ONLY the checked text paragraphs.
 */
export function buildPluginHandoffAiMaterial(payload: PluginToAiHandoffPayload): PluginHandoffAiMaterial {
  const count = payload.items.length
  const text = payload.items.map((it) => it.text).join('\n\n')
  const localDetail = payload.localSourceDetail?.trim() || ''

  if (payload.taskPreset === 'ocr-to-tasks') {
    const requestSourceLabel = 'OCR 识别段落'
    return {
      requestSourceLabel,
      requestScopeLabel: `已勾选 ${count} 段（仅发送所选文字）`,
      localDisplaySourceLabel: localDetail ? `${requestSourceLabel}（${localDetail}）` : requestSourceLabel,
      preSendDisclosure: `仅发送下方已勾选的 ${count} 段文字（不含原图、文件名和路径）`,
      text
    }
  }

  if (payload.taskPreset === 'diff-summary') {
    const requestSourceLabel = payload.sourceLabel.trim() || '文档对比差异'
    return {
      requestSourceLabel,
      requestScopeLabel: `已勾选 ${count} 处差异（含来源文档名与所选差异块）`,
      localDisplaySourceLabel: localDetail ? `${requestSourceLabel}（${localDetail}）` : requestSourceLabel,
      preSendDisclosure: `将发送来源标题「${requestSourceLabel}」及下方已勾选的 ${count} 处差异块（不含未选段落与本地路径）`,
      text
    }
  }

  const presetLabelMap: Record<string, string> = {
    'sql-analyze': 'SQL 语句',
    'log-diagnose': '日志异常片段',
    'api-analyze': '接口请求与响应',
    'data-compare-summary': '数据比对差异',
    'json-explain': 'JSON 结构',
    'file-analyze': '文件文本片段'
  }
  const requestSourceLabel = payload.sourceLabel.trim() || presetLabelMap[payload.taskPreset] || '插件材料'
  return {
    requestSourceLabel,
    requestScopeLabel: `已选 ${count} 段内容`,
    localDisplaySourceLabel: localDetail ? `${requestSourceLabel}（${localDetail}）` : requestSourceLabel,
    preSendDisclosure: `仅发送下方确认的 ${count} 段文本内容（不含本地绝对路径与敏感凭证）`,
    text
  }
}

export interface AssembleAiRequestInput {
  systemPrompt?: string
  material?: AiMaterialBlock | null
  history?: readonly AiChatMessage[]
  userTask: string
  maxHistoryMessages?: number
}

/**
 * Assembles AI chat messages with strict separation of concerns:
 * 1. Configured system prompt (if provided) appears ONCE as the leading system message.
 * 2. Prior conversation history (only user/assistant turns, bounded).
 * 3. Current task + quoted material, with the quoted material included EXACTLY ONCE.
 */
export function assembleAiRequestMessages(input: AssembleAiRequestInput): AiChatMessage[] {
  const out: AiChatMessage[] = []
  const sys = input.systemPrompt?.trim()
  if (sys) {
    out.push({ role: 'system', content: sys })
  }

  const maxHistory = input.maxHistoryMessages ?? 10
  const history = (input.history ?? []).filter(
    (m) => (m.role === 'user' || m.role === 'assistant') && getAiContentText(m.content).trim().length > 0
  )
  for (const m of history.slice(-maxHistory)) {
    out.push({ role: m.role, content: m.content })
  }

  const task = input.userTask.trim()
  const mat = input.material
  if (mat && mat.text.trim().length > 0) {
    const headerParts = [`来源：${mat.sourceLabel}`, `范围：${mat.scopeLabel}`]
    if (mat.truncatedNote) headerParts.push(mat.truncatedNote)
    const userContent = `${task}\n\n[引用材料 · ${headerParts.join(' · ')}]\n${mat.text}`
    out.push({ role: 'user', content: userContent })
  } else {
    out.push({ role: 'user', content: task })
  }

  return out
}

/**
 * Ensures the main-process configured systemPrompt is ALWAYS preserved ONCE at index 0
 * even when callers attach auxiliary system or context messages.
 */
export function mergeConfiguredSystemPrompt(
  incomingMessages: readonly AiChatMessage[],
  configuredSystemPrompt: string | undefined
): AiChatMessage[] {
  const sys = configuredSystemPrompt?.trim() ?? ''
  if (!sys) return [...incomingMessages]

  const first = incomingMessages[0]
  if (first?.role === 'system' && getAiContentText(first.content).trim() === sys) {
    return [...incomingMessages]
  }
  return [{ role: 'system', content: sys }, ...incomingMessages]
}

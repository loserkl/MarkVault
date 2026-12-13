import type { AiChatMessage } from './types'

export interface AiMaterialBlock {
  sourceLabel: string
  scopeLabel: string
  text: string
  truncatedNote?: string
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
    (m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim().length > 0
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
  if (first?.role === 'system' && first.content.trim() === sys) {
    return [...incomingMessages]
  }
  return [{ role: 'system', content: sys }, ...incomingMessages]
}

import { getAiCapability } from '@shared/ai/capabilities'
import { formatAiEndpointBadge } from '@shared/ai/hosts'
import { resolveAiRoute } from '@shared/ai/routing'
import type { AiConfig } from '@shared/types'

/** Keep the preview, context budget and IPC arguments on the same route. */
export function resolvePanelRoute(config: AiConfig, input: {
  taskKind: string
  capabilityId?: string
  profileId?: string
  model?: string
  hasImage: boolean
  agentMode: boolean
  useKnowledge: boolean
}) {
  const enableTools = Boolean(input.agentMode && config.features?.agentTools && !input.hasImage)
  const capability = input.capabilityId ??
    (enableTools ? 'agent.workspace' : input.useKnowledge ? 'kb.ask' : `write.${input.taskKind}`)
  const tier = input.hasImage ? 'vision' : getAiCapability(capability)?.tier
  const route = resolveAiRoute(config, { tier, profileId: input.profileId, model: input.model })
  const badge = formatAiEndpointBadge(route.baseUrl)
  if (input.useKnowledge && config.features?.semanticIndex) {
    const embedding = resolveAiRoute(config, { tier: 'embedding' })
    const retrieval = formatAiEndpointBadge(embedding.baseUrl)
    if (retrieval.host !== badge.host && (embedding.isLocal || !config.features.localOnly)) {
      badge.label += ` · 检索可能使用${retrieval.label}`
    }
  }
  return {
    ...route,
    badge,
    request: { capability, tier, enableTools, profileId: route.profile?.id, model: route.model }
  }
}

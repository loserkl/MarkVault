import type { AiConfig, AiModelTier } from '../types'
import { isLocalAiEndpoint } from './hosts'

export interface AiRouteOptions {
  tier?: AiModelTier
  profileId?: string
  model?: string
}

/** Shared by disclosure, cost estimation and dispatch. Credentials stay in the main process. */
export function resolveAiRoute(config: AiConfig, options: AiRouteOptions = {}) {
  const profiles = config.profiles ?? []
  const ref = options.tier ? config.routing?.[options.tier] ?? config.routing?.main : undefined
  const wanted = options.profileId || ref?.profileId || config.activeProfileId
  const profile =
    profiles.find((p) => p.id === wanted) ??
    profiles.find((p) => p.id === config.activeProfileId) ??
    profiles[0]
  const provider = profile?.provider ?? config.provider
  const baseUrl = profile?.baseUrl ?? config.baseUrl
  const model =
    options.model?.trim() ||
    (!options.profileId && ref?.model.trim()) ||
    profile?.model ||
    config.model
  const isLocal = isLocalAiEndpoint(baseUrl)
  const allowKeyless = isLocal || provider === 'custom' || provider === 'ollama' || provider === 'lmstudio'
  const configured = Boolean(baseUrl.trim() && model.trim() && (allowKeyless || (profile?.hasApiKey ?? config.hasApiKey)))
  return { profile, provider, baseUrl, model, isLocal, allowKeyless, configured }
}

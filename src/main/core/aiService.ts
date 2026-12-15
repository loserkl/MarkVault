/**
 * Backward-compatible facade re-exporting core AI provider & gateway functions.
 * Existing imports & unit tests continue working unchanged while new code uses `src/main/ai/`.
 */
export { parseAiPasteInput } from '../../shared/aiPresets'
export { isLocalOrLanHostname } from '../../shared/ai/hosts'
export {
  buildModelsDiscoveryCandidates,
  extractAiErrorDetail,
  normalizeAiBaseUrl,
  parseModelsResponse,
  parseSseBuffer,
  validateAiBaseUrl,
  type AiFetchFn,
  type ModelDiscoveryCandidate,
  type StreamAiParams
} from '../ai/providers/types'
export { buildChatCompletionsUrl } from '../ai/providers/openaiChat'
export { buildResponsesUrl } from '../ai/providers/openaiResponses'
export { buildAnthropicMessagesUrl, isAnthropicEndpoint } from '../ai/providers/anthropic'
export { fetchAiModels, streamAiChatCompletion, testAiConnection } from '../ai/aiGateway'

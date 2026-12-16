import type {
  AiActionPlan,
  AiCitationItem,
  AiTokenUsage,
  AiToolTraceItem
} from '@shared/types'
import type { AiReplacementTarget, AiTaskKind } from '../../utils/aiContext'

export type AiSelectionTarget = AiReplacementTarget

export interface UsedMaterialRecord {
  sourceLabel: string
  scopeLabel: string
  charCount: number
  endpointLabel: string
  excerpt: string
  historyCount: number
  truncatedNote?: string
}

export interface AssistantMessageVariant {
  content: string
  reasoning?: string
  model?: string
  elapsedMs?: number
  thinkingMs?: number
  usage?: AiTokenUsage
  error?: boolean
  createdAt: number
}

export interface UiMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  reasoning?: string
  streaming?: boolean
  error?: boolean
  promptLabel?: string
  rawPrompt?: string
  taskKind?: AiTaskKind
  model?: string
  elapsedMs?: number
  thinkingMs?: number
  usage?: AiTokenUsage
  selectionTarget?: AiSelectionTarget
  selectionText?: string
  usedMaterial?: UsedMaterialRecord
  citedNotes?: Array<{ id: string; title: string; source: 'manual' | 'rag' }>
  citations?: AiCitationItem[]
  toolTraces?: AiToolTraceItem[]
  actionPlan?: AiActionPlan
  applied?: boolean
  replaceConflict?: string | null
  sourceNoteId?: string | null
  createdAt: number
  /** Local variant history for regenerated / model-compared replies (< 1 / N >). */
  variants?: AssistantMessageVariant[]
  activeVariantIdx?: number
}

export interface SelectionRefinementOption {
  id: string
  label: string
  instruction: string
}

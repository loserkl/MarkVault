/**
 * Pure versioned state logic for TransformPluginRunnerModal so stale outputs
 * from an earlier input A can NEVER be copied, inserted, or saved while input B
 * is debouncing, running, failed, or cleared.
 */

export type TransformExecResult =
  | { ok: true; output: string; info?: string; meta?: Record<string, unknown> }
  | { ok: false; error: string; meta?: Record<string, unknown> }

export interface TransformRunnerSnapshot {
  pluginId: string
  input: string
  inputVersion: number
  resultPluginId: string | null
  resultVersion: number
  running: boolean
  execResult: TransformExecResult
}

export interface TransformRunnerDerived {
  isStale: boolean
  isUpdating: boolean
  canSubmit: boolean
}

export function deriveTransformRunnerState(s: TransformRunnerSnapshot): TransformRunnerDerived {
  const isStale = s.resultPluginId !== s.pluginId || s.resultVersion !== s.inputVersion
  const hasInput = s.input.trim().length > 0
  const isUpdating = s.running || (isStale && hasInput)
  const canSubmit = !isStale && !s.running && s.execResult.ok && s.execResult.output.length > 0
  return { isStale, isUpdating, canSubmit }
}

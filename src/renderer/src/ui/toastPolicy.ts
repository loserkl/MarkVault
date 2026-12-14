export type ToastKind = 'info' | 'success' | 'warning' | 'error'
export type ToastVerbosity = 'standard' | 'quiet'

export interface ToastPolicyInput {
  kind?: ToastKind
  action?: { label: string; onClick: () => void }
  durationMs?: number
}

export function resolveToastDurationMs(item: ToastPolicyInput, compact: boolean): number {
  if (typeof item.durationMs === 'number' && Number.isFinite(item.durationMs) && item.durationMs > 0) {
    return item.durationMs
  }
  if (item.action) return 5000
  const kind = item.kind ?? 'info'
  if (kind === 'error') return 4500
  if (kind === 'warning') return 3200
  if (kind === 'success') return compact ? 1400 : 1600
  return compact ? 1800 : 2200
}

export function shouldSuppressToast(
  item: Pick<ToastPolicyInput, 'kind' | 'action'>,
  verbosity: ToastVerbosity
): boolean {
  if (verbosity !== 'quiet') return false
  if (item.action) return false
  const kind = item.kind ?? 'info'
  return kind === 'success' || kind === 'info'
}

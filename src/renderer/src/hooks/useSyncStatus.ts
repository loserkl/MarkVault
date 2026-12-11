// 进入阻塞状态时提示原因，相同状态的后续推送只刷新显示。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SyncStatus } from '@shared/types'

export const INITIAL_SYNC_STATUS: SyncStatus = {
  state: 'unconfigured',
  lastSyncedAt: null,
  lastAttemptAt: null,
  nextSyncAt: null,
  nextRetryAt: null,
  retryAttempt: 0,
  ahead: 0,
  behind: 0,
  pendingChanges: false,
  lastError: null,
  conflictCount: 0,
  currentBranch: 'main'
}

export function useSyncStatus(
  vaultPath: string | null,
  onBlockedOnce?: (message: string) => void
) {
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(INITIAL_SYNC_STATUS)
  const prevStateRef = useRef<SyncStatus['state']>('unconfigured')
  const onBlockedRef = useRef(onBlockedOnce)
  onBlockedRef.current = onBlockedOnce

  const refreshSyncStatus = useCallback(async () => {
    if (!vaultPath) {
      setSyncStatus(INITIAL_SYNC_STATUS)
      return
    }
    const status = await window.api.getSyncStatus()
    setSyncStatus(status)
    prevStateRef.current = status.state
  }, [vaultPath])

  useEffect(() => {
    void refreshSyncStatus()
  }, [refreshSyncStatus])

  useEffect(() => {
    return window.api.onSyncStatusChanged((status) => {
      setSyncStatus(status)
      if (status.state === 'blocked' && prevStateRef.current !== 'blocked' && status.lastError) {
        onBlockedRef.current?.(status.lastError)
      }
      prevStateRef.current = status.state
    })
  }, [])

  return {
    syncStatus,
    refreshSyncStatus
  }
}

/**
 * 快捷工作台内嵌快捷键录制弹层：支持录制、清空停用、冲突提示与 Esc 取消。
 */
import React, { useEffect, useState } from 'react'
import { Keyboard } from 'lucide-react'
import type { OrbMenuData } from '@shared/floatingOrb'
import { Button, CloseButton, Kbd } from '../../ui'
import { keyboardEventToAccelerator, mouseEventToAccelerator } from '../../utils/hotkeyAccelerator'

export interface OrbShortcutModalTarget {
  kind: 'plugin' | 'external' | 'core'
  id: string
  label: string
  currentShortcut?: string
}

export function OrbShortcutModal({
  target,
  isMac,
  onSaved,
  onClose
}: {
  target: OrbShortcutModalTarget
  isMac: boolean
  onSaved: (fresh: OrbMenuData) => void
  onClose: () => void
}) {
  const [recording, setRecording] = useState(true)
  const [candidate, setCandidate] = useState(target.currentShortcut ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!recording) return
    let active = true
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat) return
      if (
        event.code === 'Escape' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        setRecording(false)
        return
      }
      const accel = keyboardEventToAccelerator(event, isMac)
      if (!accel) return
      setCandidate(accel)
      setError('')
      setRecording(false)
    }
    const onMouseCapture = (event: MouseEvent) => {
      const accel = mouseEventToAccelerator(event, isMac)
      if (!accel) return
      event.preventDefault()
      event.stopImmediatePropagation()
      setCandidate(accel)
      setError('')
      setRecording(false)
    }
    const onBlur = () => setRecording(false)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('mousedown', onMouseCapture, true)
    window.addEventListener('auxclick', onMouseCapture, true)
    window.addEventListener('blur', onBlur)
    void window.api.orbSetShortcutsPaused(true).catch(() => {
      if (!active) return
      setError('暂停全局快捷键失败，请重试')
      setRecording(false)
    })
    return () => {
      active = false
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('mousedown', onMouseCapture, true)
      window.removeEventListener('auxclick', onMouseCapture, true)
      window.removeEventListener('blur', onBlur)
      void window.api.orbSetShortcutsPaused(false).catch(() => undefined)
    }
  }, [recording, isMac])

  useEffect(() => {
    if (recording) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.code === 'Escape' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        !busy
      ) {
        event.preventDefault()
        event.stopImmediatePropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [recording, busy, onClose])

  const save = async (accelerator: string) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const fresh = await window.api.orbSetTargetShortcut({
        kind: target.kind,
        id: target.id,
        accelerator
      })
      onSaved(fresh)
      onClose()
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '')
          : '快捷键保存失败，请更换组合键'
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="mv-overlay absolute inset-0 z-40 flex items-center justify-center p-3"
      onClick={() => {
        if (!busy) onClose()
      }}
    >
      <div
        role="dialog"
        aria-label={`设置 ${target.label} 快捷键`}
        className="w-full max-w-[300px] rounded-xl border border-separator-strong bg-elevated shadow-card overflow-hidden flex flex-col"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="px-3 py-2 border-b border-separator flex items-center justify-between gap-2 bg-chrome/70">
          <div className="flex items-center gap-1.5 min-w-0">
            <Keyboard className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
            <span className="text-footnote font-semibold text-primary truncate">
              {target.label}
            </span>
          </div>
          <CloseButton size="xs" label="关闭" disabled={busy} onClick={onClose} />
        </div>

        <div className="p-3 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2 rounded-lg border border-separator bg-window px-2.5 py-2 min-h-[38px]">
            <span className="text-caption text-secondary" aria-live="polite">
              {recording ? (
                '请按下组合键或鼠标中键/侧键…'
              ) : candidate ? (
                <Kbd keys={candidate} isMac={isMac} />
              ) : (
                '未设置快捷键'
              )}
            </span>
            <Button
              size="xs"
              variant={recording ? 'primary' : 'secondary'}
              disabled={busy}
              onClick={() => setRecording((v) => !v)}
            >
              {recording ? '停止' : '录制'}
            </Button>
          </div>
          <p className="text-micro text-tertiary">
            {recording
              ? `按 Esc 退出录制。支持键盘组合键或鼠标中键/侧键（可搭配 ${isMac ? '⌘/⌃/⌥/⇧' : 'Ctrl/Alt/Shift'}）。`
              : '设置后可在任意软件界面全局直接呼出。'}
          </p>
          {error && (
            <p role="alert" className="text-micro text-danger">
              {error}
            </p>
          )}
        </div>

        <div className="px-3 py-2 border-t border-separator bg-chrome/50 flex items-center justify-between gap-2">
          {target.currentShortcut ? (
            <Button
              size="xs"
              variant="plain"
              disabled={busy || recording}
              onClick={() => void save('')}
            >
              停用
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-1.5">
            <Button size="xs" variant="secondary" disabled={busy} onClick={onClose}>
              取消
            </Button>
            <Button
              size="xs"
              variant="primary"
              loading={busy}
              disabled={!candidate || recording}
              onClick={() => void save(candidate)}
            >
              保存
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

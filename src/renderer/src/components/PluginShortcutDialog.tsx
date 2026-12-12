// 工作台与插件中心共用快捷键录制弹窗。
import { useEffect, useState } from 'react'
import { Keyboard } from 'lucide-react'
import { pluginShortcutId } from '@shared/pluginShortcuts'
import type { GlobalShortcutUpdatePatch, PluginManifest } from '@shared/types'
import { Button, Kbd, Sheet, useToast } from '../ui'
import { keyboardEventToAccelerator } from '../utils/hotkeyAccelerator'
import { useGlobalShortcuts } from './GlobalShortcutsPanel'

export default function PluginShortcutDialog({ plugin, onClose }: {
  plugin: PluginManifest
  onClose: () => void
}) {
  const [state, setState] = useGlobalShortcuts(true)
  const [recording, setRecording] = useState(false)
  const [candidate, setCandidate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const toast = useToast()
  const id = pluginShortcutId(plugin.id)
  const shortcut = state?.items.find((item) => item.id === id)
  const isMac = state?.platform === 'darwin'

  useEffect(() => {
    if (!recording) return
    let active = true
    const cancel = () => setRecording(false)
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat) return
      if (event.code === 'Escape' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        cancel()
        return
      }
      const accelerator = keyboardEventToAccelerator(event, isMac)
      if (!accelerator) return
      setCandidate(accelerator)
      setError('')
      cancel()
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', cancel)
    void window.api.setGlobalShortcutsPaused(true).catch(() => {
      if (!active) return
      setError('录制快捷键失败，请重试')
      cancel()
    })
    return () => {
      active = false
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', cancel)
      void window.api.setGlobalShortcutsPaused(false).catch(() => undefined)
    }
  }, [recording, isMac])

  const save = async (patch: GlobalShortcutUpdatePatch) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const next = await window.api.updateGlobalShortcut(id, patch)
      setState(next)
      const updated = next.items.find((item) => item.id === id)
      if (patch.enabled && !updated?.registered) {
        setError(updated?.error ?? '快捷键暂未生效，请换一个组合键')
        return
      }
      toast({ kind: 'success', message: patch.enabled ? '插件快捷键已保存' : '插件快捷键已停用' })
      onClose()
    } catch (err) {
      setError(err instanceof Error
        ? err.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '')
        : '无法保存快捷键，请重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open
      title="设置插件快捷键"
      subtitle={plugin.name}
      icon={<Keyboard size={16} strokeWidth={1.75} />}
      size="sm"
      resizable={false}
      closeOnBackdrop={false}
      onClose={onClose}
      footer={
        <>
          {shortcut?.enabled && (
            <Button variant="plain" className="mr-auto" disabled={busy || recording}
              onClick={() => void save({ enabled: false })}>停用快捷键</Button>
          )}
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button variant="primary" loading={busy} disabled={!candidate || recording}
            onClick={() => void save({ accelerator: candidate, enabled: true })}>保存</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 px-5 py-4" data-hotkey-recording={recording || undefined}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-footnote text-secondary" aria-live="polite">
            {recording ? '按下组合键…' : candidate ? '待保存' : shortcut?.enabled ? '当前全局快捷键' : '未启用全局快捷键'}
            {!recording && (candidate || (shortcut?.enabled && shortcut.accelerator)) && (
              <Kbd keys={candidate || shortcut?.accelerator || ''} isMac={isMac} />
            )}
          </div>
          <Button data-initial-focus size="sm" variant={recording ? 'primary' : 'secondary'}
            disabled={busy || !state} onClick={() => setRecording((value) => !value)}>
            {recording ? '停止录制' : '录制快捷键'}
          </Button>
        </div>
        <p className="text-caption text-secondary">
          {recording ? '按 Esc 退出录制。' : '设置后，在其他应用中也能打开此插件。'}
        </p>
        {(error || state === null || shortcut?.error) && (
          <p role="alert" className="text-caption text-danger">
            {error || (state === null ? '无法读取快捷键，请关闭后重试' : shortcut?.error)}
          </p>
        )}
      </div>
    </Sheet>
  )
}

/**
 * 快捷工作台内嵌在线 Web 插件重命名弹层：支持回车保存、Esc 取消与简称自动联动。
 */
import React, { useEffect, useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import type { OrbMenuData } from '@shared/floatingOrb'
import { Button, CloseButton, TextField } from '../../ui'

export interface OrbRenameModalTarget {
  id: string
  fullName: string
  shortName: string
}

export function OrbRenameModal({
  target,
  onSaved,
  onClose
}: {
  target: OrbRenameModalTarget
  onSaved: (fresh: OrbMenuData) => void
  onClose: () => void
}) {
  const [name, setName] = useState(target.fullName)
  const [shortName, setShortName] = useState(target.shortName)
  const [shortNameTouched, setShortNameTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const nameInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      nameInputRef.current?.focus()
      nameInputRef.current?.select()
    })
    return () => window.cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return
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
  }, [busy, onClose])

  const save = async () => {
    if (busy) return
    const cleanName = name.trim()
    if (!cleanName) {
      setError('请输入插件名称')
      nameInputRef.current?.focus()
      return
    }
    setBusy(true)
    setError('')
    try {
      const fresh = await window.api.orbRenameWebPlugin(
        target.id,
        cleanName,
        shortName.trim() || undefined
      )
      onSaved(fresh)
      onClose()
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '')
          : '重命名失败，请重试'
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
        aria-label={`修改 ${target.fullName} 名称`}
        className="w-full max-w-[300px] rounded-xl border border-separator-strong bg-elevated shadow-card overflow-hidden flex flex-col"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="px-3 py-2 border-b border-separator flex items-center justify-between gap-2 bg-chrome/70">
          <div className="flex items-center gap-1.5 min-w-0">
            <Pencil className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
            <span className="text-footnote font-semibold text-primary truncate">
              修改插件名称
            </span>
          </div>
          <CloseButton size="xs" label="关闭" disabled={busy} onClick={onClose} />
        </div>

        <form
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <div className="p-3 flex flex-col gap-2.5">
            <TextField
              ref={nameInputRef}
              label="显示名称"
              controlSize="sm"
              maxLength={48}
              value={name}
              placeholder="输入新的插件名称"
              error={error || undefined}
              onChange={(event) => {
                setName(event.target.value)
                if (!shortNameTouched) {
                  setShortName('')
                }
                if (error) setError('')
              }}
            />
            <TextField
              label="简称（选填）"
              hint="留空将自动截取前 8 个字符"
              controlSize="sm"
              maxLength={12}
              value={shortName}
              placeholder={name.trim() ? name.trim().slice(0, 8) : '自动生成'}
              onChange={(event) => {
                setShortName(event.target.value)
                setShortNameTouched(true)
              }}
            />
          </div>

          <div className="px-3 py-2 border-t border-separator bg-chrome/50 flex items-center justify-end gap-1.5">
            <Button type="button" size="xs" variant="secondary" disabled={busy} onClick={onClose}>
              取消
            </Button>
            <Button
              type="submit"
              size="xs"
              variant="primary"
              loading={busy}
              disabled={!name.trim()}
            >
              保存
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}

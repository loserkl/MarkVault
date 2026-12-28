// 主界面插件卡片（主页插件看板 / 插件中心 / 导航栏）共用的在线 Web 插件重命名弹窗。
import { useEffect, useId, useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import type { PluginManifest } from '@shared/types'
import { Button, Sheet, TextField, useToast } from '../ui'

export default function PluginRenameDialog({
  plugin,
  onClose
}: {
  plugin: PluginManifest
  onClose: () => void
}) {
  const [name, setName] = useState(plugin.name)
  const [shortName, setShortName] = useState(plugin.shortName ?? '')
  const [shortNameTouched, setShortNameTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const nameInputRef = useRef<HTMLInputElement | null>(null)
  const formId = useId()
  const toast = useToast()

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      nameInputRef.current?.focus()
      nameInputRef.current?.select()
    })
    return () => window.cancelAnimationFrame(raf)
  }, [])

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
      await window.api.renameWebPlugin(plugin.id, cleanName, shortName.trim() || undefined)
      toast({ kind: 'success', message: `已将插件重命名为「${cleanName}」` })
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
    <Sheet
      open
      title="修改插件名称"
      subtitle={plugin.name}
      icon={<Pencil size={16} strokeWidth={1.75} />}
      size="sm"
      resizable={false}
      closeOnBackdrop={false}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={busy}
            disabled={!name.trim()}
          >
            保存
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-3 px-5 py-4"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <TextField
          ref={nameInputRef}
          label="显示名称"
          controlSize="md"
          maxLength={48}
          value={name}
          placeholder="输入新的插件名称"
          error={error || undefined}
          onChange={(event) => {
            const next = event.target.value
            setName(next)
            if (!shortNameTouched) {
              setShortName('')
            }
            if (error) setError('')
          }}
        />
        <TextField
          label="简称（选填）"
          hint="用于悬浮球工作台等紧凑位置，留空将自动截取前 8 个字符。"
          controlSize="md"
          maxLength={12}
          value={shortName}
          placeholder={name.trim() ? name.trim().slice(0, 8) : '自动生成'}
          onChange={(event) => {
            setShortName(event.target.value)
            setShortNameTouched(true)
          }}
        />
      </form>
    </Sheet>
  )
}

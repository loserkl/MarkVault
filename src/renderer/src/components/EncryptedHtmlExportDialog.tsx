import React, { useEffect, useState } from 'react'
import { Eye, EyeOff, Lock } from 'lucide-react'
import { Button, IconButton, Sheet, TextField } from '../ui'

interface EncryptedHtmlExportDialogProps {
  open: boolean
  noteTitle: string
  submitting: boolean
  onClose: () => void
  onConfirm: (params: { password: string; hint?: string }) => Promise<boolean>
}

export const EncryptedHtmlExportDialog: React.FC<EncryptedHtmlExportDialogProps> = ({
  open,
  noteTitle,
  submitting,
  onClose,
  onConfirm
}) => {
  const [password, setPassword] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [hint, setHint] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) {
      setPassword('')
      setConfirmPwd('')
      setHint('')
      setShowPwd(false)
      setError('')
    }
  }, [open])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    if (password.length < 4) {
      setError('加密口令至少需要 4 个字符')
      return
    }
    if (password.length > 256) {
      setError('加密口令不能超过 256 个字符')
      return
    }
    if (password !== confirmPwd) {
      setError('两次输入的口令不一致')
      return
    }
    setError('')
    const ok = await onConfirm({
      password,
      hint: hint.trim() || undefined
    })
    if (ok) {
      setPassword('')
      setConfirmPwd('')
      setHint('')
      onClose()
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="sm"
      title="导出加密单文件 HTML"
      icon={<Lock className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      subtitle={noteTitle ? `当前笔记：${noteTitle}` : undefined}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="p-4 space-y-3">
        <p className="text-caption text-secondary leading-relaxed">
          使用 AES-256-CTR + HMAC-SHA256 在本地离线加密，标题与正文均不以明文出现。收件人双击即可在浏览器中输入口令解锁阅读，无需联网或安装软件。
        </p>

        <div className="space-y-1">
          <label htmlFor="mv-enc-html-pwd" className="block text-caption font-medium text-primary">
            设置解锁口令
          </label>
          <div className="flex items-center gap-1.5">
            <TextField
              id="mv-enc-html-pwd"
              type={showPwd ? 'text' : 'password'}
              value={password}
              autoFocus
              placeholder="至少 4 个字符"
              onChange={(e) => {
                setPassword(e.target.value)
                setError('')
              }}
              className="flex-1 min-w-0"
            />
            <IconButton
              type="button"
              label={showPwd ? '隐藏口令' : '显示口令'}
              onClick={() => setShowPwd((v) => !v)}
            >
              {showPwd ? <EyeOff className="w-4 h-4" strokeWidth={1.75} /> : <Eye className="w-4 h-4" strokeWidth={1.75} />}
            </IconButton>
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="mv-enc-html-confirm" className="block text-caption font-medium text-primary">
            确认口令
          </label>
          <TextField
            id="mv-enc-html-confirm"
            type={showPwd ? 'text' : 'password'}
            value={confirmPwd}
            placeholder="再次输入解锁口令"
            onChange={(e) => {
              setConfirmPwd(e.target.value)
              setError('')
            }}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="mv-enc-html-hint" className="block text-caption font-medium text-primary">
            口令提示（可选，明文显示）
          </label>
          <TextField
            id="mv-enc-html-hint"
            type="text"
            maxLength={80}
            value={hint}
            placeholder="例如：项目代号 + 年份（请勿填写密码本身）"
            onChange={(e) => setHint(e.target.value)}
          />
        </div>

        {error && (
          <p role="alert" className="rounded-md bg-danger-soft px-2.5 py-1.5 text-caption text-danger">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-separator">
          <Button type="button" variant="plain" size="sm" disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button type="submit" variant="primary" size="sm" loading={submitting}>
            加密并导出
          </Button>
        </div>
      </form>
    </Sheet>
  )
}

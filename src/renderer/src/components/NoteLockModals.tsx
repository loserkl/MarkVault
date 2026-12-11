/**
 * 笔记密码锁解锁视图与密码管理弹窗组件。
 * 作者：Xuesong Tang
 */
import { PAGE_GUIDES } from '../data/pageGuides'
import React, { useEffect, useRef, useState } from 'react'
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react'
import { Button, IconButton, Sheet, TextField } from '../ui'

interface LockedNoteViewProps {
  noteId: string
  title: string
  hint?: string
  onUnlock: (password: string) => Promise<boolean>
}

export const LockedNoteView: React.FC<LockedNoteViewProps> = ({ noteId, title, hint, onUnlock }) => {
  const [password, setPassword] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setPassword('')
    setError('')
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40)
    return () => window.clearTimeout(timer)
  }, [noteId])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!password || submitting) return
    setSubmitting(true)
    setError('')
    try {
      const ok = await onUnlock(password)
      if (!ok) {
        setError('密码错误，请重试')
        inputRef.current?.select()
      } else {
        setPassword('')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '解锁失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex-1 min-h-0 flex items-center justify-center p-6 bg-window select-none">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-sm rounded-xl mv-surface-card p-6 space-y-4 mv-view-enter"
      >
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="w-12 h-12 rounded-xl bg-accent-soft text-accent flex items-center justify-center">
            <Lock className="w-5 h-5" strokeWidth={1.75} />
          </div>
          <h2 className="text-headline text-primary max-w-full truncate px-2">
            {title || '无标题笔记'}
          </h2>
          <p className="text-footnote text-secondary">此笔记已加锁，输入密码查看内容</p>
        </div>

        <div className="space-y-2">
          <div className="relative">
            <TextField
              ref={inputRef}
              type={showPwd ? 'text' : 'password'}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value)
                if (error) setError('')
              }}
              placeholder="输入笔记锁密码"
              error={error || undefined}
              className="pr-9"
              autoComplete="current-password"
            />
            <IconButton
              size="xs"
              label={showPwd ? '隐藏密码' : '显示密码'}
              onClick={() => setShowPwd((v) => !v)}
              className="absolute right-1.5 top-1"
            >
              {showPwd ? (
                <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} />
              ) : (
                <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
            </IconButton>
          </div>

          {hint && (
            <p className="text-caption text-tertiary px-0.5">
              提示：{hint}
            </p>
          )}
        </div>

        <Button
          type="submit"
          variant="primary"
          size="md"
          loading={submitting}
          disabled={!password}
          className="w-full"
        >
          解锁笔记
        </Button>
      </form>
    </div>
  )
}

export type NoteLockModalMode = 'setup' | 'change' | 'clear'

interface NoteLockPasswordModalProps {
  open: boolean
  mode: NoteLockModalMode
  currentHint?: string
  lockedNoteCount?: number
  onClose: () => void
  onSetup: (password: string, hint: string) => Promise<void>
  onChange: (oldPassword: string, newPassword: string, hint: string) => Promise<boolean>
  onClear: (password: string) => Promise<boolean>
}

export const NoteLockPasswordModal: React.FC<NoteLockPasswordModalProps> = ({
  open,
  mode,
  currentHint = '',
  lockedNoteCount = 0,
  onClose,
  onSetup,
  onChange,
  onClear
}) => {
  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [hint, setHint] = useState(currentHint)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setOldPwd('')
    setNewPwd('')
    setConfirmPwd('')
    setHint(mode === 'setup' ? '' : currentHint)
    setError('')
    setBusy(false)
  }, [open, mode, currentHint])

  const title =
    mode === 'setup'
      ? '设置笔记锁密码'
      : mode === 'change'
        ? '修改锁密码'
        : '关闭笔记锁'

  const subtitle =
    mode === 'setup'
      ? '为当前仓库设置统一密码，用于保护加锁笔记'
      : mode === 'change'
        ? '验证原密码后设置新密码'
        : lockedNoteCount > 0
          ? `验证后将解除全部 ${lockedNoteCount} 篇笔记的锁定`
          : '验证后移除当前仓库的锁密码'

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setError('')

    if (mode === 'setup' || mode === 'change') {
      if (mode === 'change' && !oldPwd) {
        setError('请输入当前密码')
        return
      }
      if (newPwd.length < 4) {
        setError('密码至少 4 位字符')
        return
      }
      if (newPwd !== confirmPwd) {
        setError('两次输入的密码不一致')
        return
      }
    } else if (!oldPwd) {
      setError('请输入当前锁密码')
      return
    }

    setBusy(true)
    try {
      if (mode === 'setup') {
        await onSetup(newPwd, hint.trim())
        onClose()
      } else if (mode === 'change') {
        const ok = await onChange(oldPwd, newPwd, hint.trim())
        if (!ok) {
          setError('原密码错误')
        } else {
          onClose()
        }
      } else {
        const ok = await onClear(oldPwd)
        if (!ok) {
          setError('密码错误')
        } else {
          onClose()
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      pageGuide={PAGE_GUIDES.noteLock}
      subtitle={subtitle}
      icon={
        mode === 'clear' ? (
          <KeyRound className="w-4 h-4 text-danger" strokeWidth={1.75} />
        ) : (
          <ShieldCheck className="w-4 h-4 text-accent" strokeWidth={1.75} />
        )
      }
      size="sm"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-3.5">
        {(mode === 'change' || mode === 'clear') && (
          <TextField
            label="当前密码"
            type="password"
            value={oldPwd}
            onChange={(e) => {
              setOldPwd(e.target.value)
              if (error) setError('')
            }}
            placeholder="输入当前锁密码"
            autoFocus
            autoComplete="current-password"
          />
        )}

        {(mode === 'setup' || mode === 'change') && (
          <>
            <TextField
              label={mode === 'change' ? '新密码' : '锁密码'}
              type="password"
              value={newPwd}
              onChange={(e) => {
                setNewPwd(e.target.value)
                if (error) setError('')
              }}
              placeholder="至少 4 位字符"
              autoFocus={mode === 'setup'}
              autoComplete="new-password"
            />
            <TextField
              label="确认密码"
              type="password"
              value={confirmPwd}
              onChange={(e) => {
                setConfirmPwd(e.target.value)
                if (error) setError('')
              }}
              placeholder="再次输入密码"
              autoComplete="new-password"
            />
            <TextField
              label="密码提示（选填）"
              value={hint}
              onChange={(e) => setHint(e.target.value)}
              placeholder="用于遗忘时提示自己"
              maxLength={40}
            />
          </>
        )}

        {error && <p className="text-caption text-danger">{error}</p>}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button variant="secondary" size="sm" onClick={onClose}>
            取消
          </Button>
          <Button
            type="submit"
            variant={mode === 'clear' ? 'destructive' : 'primary'}
            size="sm"
            loading={busy}
          >
            {mode === 'setup' ? '确认设置' : mode === 'change' ? '保存新密码' : '确认关闭'}
          </Button>
        </div>
      </form>
    </Sheet>
  )
}

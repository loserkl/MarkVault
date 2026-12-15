import React, { useEffect, useState } from 'react'
import { MEMORY_LENGTH, MEMORY_LIMIT, type AiMemory, type MemoryChange } from '@shared/ai/assistantTasks'
import { Button, Switch, TextArea } from '../../ui'

export function AiMemoryEditor() {
  const [items, setItems] = useState<AiMemory[]>([])
  const [editing, setEditing] = useState<string>()
  const [text, setText] = useState('')
  const [allowRemote, setAllowRemote] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    void window.api.listAiMemories().then(setItems).catch((e) => setError(String(e))).finally(() => setBusy(false))
  }, [])

  function edit(item?: AiMemory) {
    setEditing(item?.id)
    setText(item?.text ?? '')
    setAllowRemote(item?.allowRemote ?? false)
    setError('')
  }

  async function change(input: MemoryChange) {
    setBusy(true)
    try {
      setItems(await window.api.changeAiMemory(input))
      if (input.action === 'save' || input.id === editing) edit()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-footnote text-secondary leading-relaxed">
        只保存你添加的偏好，用于本库的普通文字对话。默认仅本机模型可用，不随 Git 同步。删除后不再附加到新请求。
      </p>
      <TextArea
        aria-label="回答偏好" rows={3} maxLength={MEMORY_LENGTH} value={text}
        placeholder="例如，我用 Java 8，代码示例请兼容 JDK 8。"
        onChange={(event) => setText(event.currentTarget.value)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Switch checked={allowRemote} onChange={setAllowRemote} ariaLabel="允许远端模型使用此条偏好" />
        <span className="text-caption text-secondary">允许远端模型使用此条</span>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-caption text-tertiary">{items.length}/{MEMORY_LIMIT}</span>
          {editing && <Button variant="plain" size="sm" onClick={() => edit()}>取消</Button>}
          <Button size="sm" variant="primary" disabled={busy || !text.trim() || (!editing && items.length >= MEMORY_LIMIT)}
            onClick={() => void change({ action: 'save', id: editing, text, allowRemote })}>
            {editing ? '保存修改' : '记住'}
          </Button>
        </div>
      </div>
      {error && <p role="alert" className="text-danger text-caption">{error}</p>}
      <ul className="divide-y divide-hairline">
        {items.map((item) => (
          <li key={item.id} className="flex items-center gap-2 py-2">
            <div className="flex-1 min-w-0">
              <div className="text-body text-primary whitespace-pre-wrap break-words select-text">{item.text}</div>
              <div className="text-caption text-tertiary">{item.allowRemote ? '本机和远端模型' : '仅本机'}</div>
            </div>
            <Button variant="plain" size="xs" disabled={busy} onClick={() => edit(item)}>编辑</Button>
            <Button variant="danger" size="xs" disabled={busy} onClick={() => void change({ action: 'delete', id: item.id })}>删除</Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

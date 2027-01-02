import { useEffect, useRef, useState } from 'react'
import { LayoutGrid, Undo2, Monitor, Trash2, ArrowLeft, ArrowRight } from 'lucide-react'
import {
  layoutLabels,
  layouts,
  recommendedBindings,
  validRatio,
  type LayoutAction,
  type LayoutKey,
  type LayoutSettings,
  type LayoutState
} from '@shared/windowManagerLayout'
import { Button, IconButton, TextField, DropdownSelect } from '../../ui'
import { keyboardEventToAccelerator, mouseEventToAccelerator } from '../../utils/hotkeyAccelerator'
import { WorkbenchLayout, type WorkbenchToolProps } from './WorkbenchLayout'

function Preview({ ratio: r }: { ratio: number[] }) {
  if (!validRatio(r)) return null
  return (
    <span aria-hidden className="relative block w-12 h-7 rounded-sm border border-separator-strong bg-window">
      <span
        className="absolute bg-accent/20 border border-accent rounded-sm"
        style={{
          left: r[0] * 100 + '%',
          top: r[1] * 100 + '%',
          width: r[2] * 100 + '%',
          height: r[3] * 100 + '%'
        }}
      />
    </span>
  )
}
const keys = Object.keys(layoutLabels) as LayoutKey[]
const tabs = ['快速排布', '自定义', '快捷键']
export default function WindowManagerTool(tool: WorkbenchToolProps) {
  const [s, set] = useState<LayoutState>()
  const [trial, tryOwn] = useState(false)
  const [tab, switchTab] = useState(0)
  const [busy, wait] = useState(false)
  const [name, rename] = useState('')
  const [dims, edit] = useState(['0', '0', '65', '100'])
  const [key, choose] = useState<LayoutKey>('left-half')
  const [binding, record] = useState('')
  const [recordingShortcut, setRecordingShortcut] = useState(false)
  const [centerDraft, setCenterDraft] = useState<number[] | null>(null)
  const [error, warn] = useState('')
  const ratio = dims.map((n) => (n.trim() ? Number(n) / 100 : NaN))
  const external = s?.trusted && s.target
  const own = trial || !external
  const count = Object.keys(s?.bindings ?? {}).length
  const seqRef = useRef(0)
  const activeRunsRef = useRef(0)
  const mountedRef = useRef(true)
  const centerPendingRef = useRef<number[] | null>(null)
  const centerFlushingRef = useRef(false)
  const centerTimerRef = useRef<number | null>(null)
  useEffect(() => {
    mountedRef.current = true
    let disposed = false
    const refresh = () => {
      const seq = ++seqRef.current
      return window.api
        .windowLayout()
        .then((result) => {
          if (!disposed && seq === seqRef.current) set(result)
        })
        .catch(() => {
          if (!disposed && seq === seqRef.current) warn('窗口管理暂不可用')
        })
    }
    void refresh()
    window.addEventListener('focus', refresh)
    return () => {
      disposed = true
      mountedRef.current = false
      seqRef.current += 1
      window.removeEventListener('focus', refresh)
    }
  }, [])
  const shortcutsPausedRef = useRef(false)
  useEffect(() => {
    return () => {
      if (centerTimerRef.current !== null) {
        window.clearTimeout(centerTimerRef.current)
        centerTimerRef.current = null
      }
      if (shortcutsPausedRef.current) {
        shortcutsPausedRef.current = false
        void window.api.setGlobalShortcutsPaused(false).catch(() => undefined)
      }
    }
  }, [])
  useEffect(() => {
    if (tab !== 2) {
      setRecordingShortcut(false)
      if (shortcutsPausedRef.current) {
        shortcutsPausedRef.current = false
        void window.api.setGlobalShortcutsPaused(false).catch(() => undefined)
      }
    }
  }, [tab])
  useEffect(() => record(s?.bindings[key] ?? ''), [key, s])
  async function run(action: LayoutAction) {
    const seq = ++seqRef.current
    activeRunsRef.current += 1
    wait(true)
    warn('')
    try {
      const next = await window.api.windowLayout(action)
      if (mountedRef.current && seq === seqRef.current) set(next)
      return true
    } catch (e) {
      if (mountedRef.current) {
        warn(e instanceof Error ? e.message.split('Error: ').pop()! : '暂时无法操作')
      }
      return false
    } finally {
      activeRunsRef.current = Math.max(0, activeRunsRef.current - 1)
      if (mountedRef.current && activeRunsRef.current === 0) wait(false)
    }
  }
  const prefs = (patch: Partial<LayoutSettings>) => run({ type: 'settings', patch })
  const flushCenter = async () => {
    if (centerTimerRef.current !== null) {
      window.clearTimeout(centerTimerRef.current)
      centerTimerRef.current = null
    }
    if (centerFlushingRef.current) return
    centerFlushingRef.current = true
    try {
      while (centerPendingRef.current) {
        const nextCenter = centerPendingRef.current
        centerPendingRef.current = null
        await prefs({ center: nextCenter })
      }
    } finally {
      centerFlushingRef.current = false
      if (!centerPendingRef.current) setCenterDraft(null)
    }
  }
  const scheduleCenterCommit = (nextCenter: number[]) => {
    centerPendingRef.current = nextCenter
    if (centerTimerRef.current !== null) window.clearTimeout(centerTimerRef.current)
    centerTimerRef.current = window.setTimeout(() => {
      centerTimerRef.current = null
      void flushCenter()
    }, 120)
  }
  const apply = (key: LayoutKey | number) => run({ type: 'apply', key, own })
  const card = (label: string, action: LayoutKey | number, r: number[]) => (
    <button
      type="button"
      data-composite-row
      key={action}
      className="flex flex-col items-center gap-2 p-2.5 rounded-lg border border-separator bg-subtle hover:bg-accent-soft hover:border-accent transition-colors min-w-0"
      disabled={busy}
      onClick={() => apply(action)}
      title={label}
    >
      <Preview ratio={r} />
      <span className="text-footnote truncate max-w-full">{label}</span>
    </button>
  )
  const saveBinding = (remove = false) => {
    const bindings = { ...s?.bindings }
    if (remove) delete bindings[key]
    else bindings[key] = binding.trim()
    void prefs({ bindings })
  }
  return (
    <WorkbenchLayout
      {...tool}
      title="窗口管理"
      icon={<LayoutGrid size={17} />}
      statusBar={count ? '已启用 ' + count + ' 组分屏快捷键' : '分屏快捷键默认关闭'}
      headerActions={
        <div className="flex gap-1">
          {tabs.map((t, i) => (
            <Button
              variant="plain"
              key={t}
              pressed={i === tab}
              onClick={() => {
                switchTab(i)
                warn('')
              }}
            >
              {t}
            </Button>
          ))}
        </div>
      }
    >
      {s && (
        <>
          <section data-guide-target="wm-target" className="space-y-2">
            {!s.trusted && s.platform === 'darwin' && (
              <div className="flex items-center justify-between gap-2 p-3 rounded-lg bg-accent-soft text-footnote">
                <span>排布其他应用需允许辅助功能。可先试排主窗口。</span>
                <Button onClick={() => run({ type: 'permission' })}>打开辅助功能设置</Button>
              </div>
            )}
            {tab !== 2 && (
              <div className="flex items-center gap-2 text-footnote">
                <Monitor size={15} />
                <span className="text-secondary">目标</span>
                {external && (
                  <Button pressed={!own} className="max-w-40 truncate" onClick={() => tryOwn(false)}>
                    {s.target}
                  </Button>
                )}
                <Button pressed={own} onClick={() => tryOwn(true)}>
                  试排主窗口
                </Button>
                <span className="ml-auto text-secondary">间隙</span>
                {[0, 6, 10, 14].map((gapPx) => (
                  <Button key={gapPx} pressed={s.gapPx === gapPx} disabled={busy} onClick={() => prefs({ gapPx })}>
                    {gapPx} px
                  </Button>
                ))}
              </div>
            )}
            {s.trusted && !external && tab !== 2 && (
              <p className="text-caption text-secondary">
                聚焦其他应用后，用窗口管理插件快捷键呼出面板，即可排布该窗口。
              </p>
            )}
            {(error || s.error) && (
              <p role="alert" className="text-footnote text-danger">
                {error || s.error}
              </p>
            )}
          </section>
          {tab === 0 && (
            <section data-guide-target="wm-layout" className="space-y-3">
              <div className="grid grid-cols-5 gap-2">
                {Object.entries(layouts).map(([k, r]) =>
                  card(
                    layoutLabels[k as LayoutKey],
                    k as LayoutKey,
                    k === 'center' ? [(1 - s.center[0]) / 2, (1 - s.center[1]) / 2, ...s.center] : r
                  )
                )}
                {s.custom.map((c, i) => card(c.name, i, c.ratio))}
              </div>
              <div className="flex gap-2">
                <Button icon={<ArrowLeft size={14} />} disabled={busy} onClick={() => apply('prev-display')}>
                  上一屏
                </Button>
                <Button icon={<ArrowRight size={14} />} disabled={busy} onClick={() => apply('next-display')}>
                  下一屏
                </Button>
                <Button
                  icon={<Undo2 size={14} />}
                  className="ml-auto"
                  disabled={busy}
                  onClick={() => apply('restore')}
                >
                  复原
                </Button>
              </div>
            </section>
          )}
          {tab === 1 && (
            <section className="space-y-4 text-footnote">
              <h3 className="font-semibold">居中比例</h3>
              <div className="grid grid-cols-2 gap-3">
                {(centerDraft ?? s.center).map((n, i) => (
                  <label key={i} className="flex items-center gap-2">
                    {i ? '高度' : '宽度'}
                    <input
                      type="range"
                      min={20}
                      max={100}
                      className="flex-1"
                      value={Math.round(n * 100)}
                      onChange={(e) => {
                        const center = (centerDraft ?? s.center).slice()
                        center[i] = Number(e.target.value) / 100
                        setCenterDraft(center)
                        scheduleCenterCommit(center)
                      }}
                      onPointerUp={() => {
                        if (centerPendingRef.current) void flushCenter()
                      }}
                      onBlur={() => {
                        if (centerPendingRef.current) void flushCenter()
                      }}
                    />
                    <span className="tabular-nums w-10">{Math.round(n * 100)}%</span>
                  </label>
                ))}
              </div>
              <h3 className="font-semibold border-t border-separator pt-4">自定义排布</h3>
              <div className="grid grid-cols-6 items-end gap-2">
                <TextField
                  label="名称"
                  className="w-full"
                  maxLength={40}
                  placeholder="阅读"
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                />
                {['左侧 %', '顶部 %', '宽度 %', '高度 %'].map((label, i) => (
                  <TextField
                    key={i}
                    type="number"
                    label={label}
                    min={0}
                    max={100}
                    value={dims[i]}
                    onChange={(e) => edit(dims.map((n, j) => (j === i ? e.target.value : n)))}
                  />
                ))}
                <Button
                  size="md"
                  variant="primary"
                  disabled={!validRatio(ratio) || !name.trim() || busy}
                  onClick={async () => {
                    if (await prefs({ custom: [...s.custom, { name: name.trim(), ratio }] })) rename('')
                  }}
                >
                  添加
                </Button>
              </div>
              {validRatio(ratio) ? (
                <Preview ratio={ratio} />
              ) : (
                <p className="text-danger">请检查宽高与位置，排布需完整落在屏幕内。</p>
              )}
              {s.custom.map((c, i) => (
                <div className="flex items-center gap-3" key={i}>
                  <Preview ratio={c.ratio} />
                  <span className="flex-1 truncate">{c.name}</span>
                  <Button disabled={busy} onClick={() => apply(i)}>应用</Button>
                  <IconButton
                    label="删除排布"
                    disabled={busy}
                    onClick={() => prefs({ custom: s.custom.filter((_, j) => i !== j) })}
                  >
                    <Trash2 size={14} />
                  </IconButton>
                </div>
              ))}
            </section>
          )}
          {tab === 2 && (
            <section className="space-y-4 text-footnote">
              <div className="p-3 rounded-lg bg-subtle space-y-3">
                <p>直接排布当前外部窗口。推荐组合使用 Control + Alt 和方向键、Enter、C、Backspace。</p>
                <div className="flex gap-2">
                  <Button
                    variant="primary"
                    disabled={busy}
                    onClick={() => prefs({ bindings: { ...s.bindings, ...recommendedBindings } })}
                  >
                    启用推荐快捷键
                  </Button>
                  <Button disabled={busy || !count} onClick={() => prefs({ bindings: {} })}>
                    全部关闭
                  </Button>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <DropdownSelect
                  ariaLabel="排布操作"
                  value={key}
                  options={keys.map((value) => ({ value, label: layoutLabels[value] }))}
                  onChange={(v) => choose(v as LayoutKey)}
                />
                <TextField
                  aria-label="快捷键"
                  data-hotkey-recording={recordingShortcut ? 'true' : undefined}
                  className="flex-1"
                  placeholder="按下组合键或输入 Control+Alt+Left"
                  value={binding}
                  onFocus={() => {
                    setRecordingShortcut(true)
                    shortcutsPausedRef.current = true
                    void window.api.setGlobalShortcutsPaused(true).catch(() => undefined)
                  }}
                  onBlur={() => {
                    setRecordingShortcut(false)
                    shortcutsPausedRef.current = false
                    void window.api.setGlobalShortcutsPaused(false).catch(() => undefined)
                  }}
                  onChange={(e) => record(e.target.value)}
                  onMouseDown={(e) => {
                    const accel = mouseEventToAccelerator(e.nativeEvent)
                    if (!accel) return
                    e.preventDefault()
                    record(accel)
                  }}
                  onAuxClick={(e) => {
                    const accel = mouseEventToAccelerator(e.nativeEvent)
                    if (!accel) return
                    e.preventDefault()
                    record(accel)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                      e.preventDefault()
                      e.stopPropagation()
                      e.currentTarget.blur()
                      return
                    }
                    if (!e.ctrlKey && !e.altKey && !e.metaKey && !/^F\d+$/.test(e.key)) return
                    const special = /^(Arrow(Left|Right|Up|Down)|Enter|Backspace)$/.test(e.key)
                    const accel = special
                      ? [
                          e.metaKey ? 'Command' : '',
                          e.ctrlKey ? 'Control' : '',
                          e.altKey ? 'Alt' : '',
                          e.shiftKey ? 'Shift' : '',
                          e.key.replace(/^Arrow/, '')
                        ]
                          .filter(Boolean)
                          .join('+')
                      : keyboardEventToAccelerator(e)
                    if (accel) {
                      e.preventDefault()
                      record(accel)
                    }
                  }}
                />
                <Button disabled={busy || !binding.trim()} onClick={() => saveBinding()}>
                  保存
                </Button>
                <Button disabled={busy || !s.bindings[key]} onClick={() => saveBinding(true)}>
                  移除
                </Button>
              </div>
              {Object.entries(s.bindings).map(([k, v]) => (
                <div className="flex justify-between border-b border-separator pb-2" key={k}>
                  <Button variant="plain" onClick={() => choose(k as LayoutKey)}>
                    {layoutLabels[k as LayoutKey]}
                  </Button>
                  <kbd>{v}</kbd>
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </WorkbenchLayout>
  )
}

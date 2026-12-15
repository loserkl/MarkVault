import { deadline, type AwakeMode, type AwakeRequest, type AwakeState } from '../../shared/keepAwake'

interface PowerHooks {
  start: (mode: AwakeMode) => number
  stop: (id: number) => void
  watch: (stop: () => void) => () => void
  changed: (state: AwakeState) => void
  notify: (reason: string) => void
}

export class KeepAwakeService {
  private id: number | null = null
  private timer?: ReturnType<typeof setTimeout>
  private unsubscribe?: () => void
  private mode: AwakeMode = 'prevent-display-sleep'
  private until: number | null = null

  constructor(
    private hooks: PowerHooks,
    private protection = true
  ) {}

  state(): AwakeState {
    return { active: this.id !== null, mode: this.mode, until: this.until, stopOnBattery: this.protection }
  }
  setPrefs(stopOnBattery: boolean) {
    this.protection = stopOnBattery
    this.hooks.changed(this.state())
    return this.state()
  }
  start({ mode, duration }: AwakeRequest) {
    if (mode !== 'prevent-display-sleep' && mode !== 'prevent-app-suspension') throw new Error('模式无效')
    const until = deadline(duration)
    if (this.id === null || mode !== this.mode) {
      const next = this.hooks.start(mode)
      if (this.id !== null) this.hooks.stop(this.id)
      this.id = next
      this.mode = mode
    }
    this.unsubscribe ??= this.hooks.watch(() => {
      if (!this.protection || this.id === null) return
      this.stop()
      this.hooks.notify('已切换至电池供电，防止休眠已停止')
    })
    clearTimeout(this.timer)
    this.until = until
    if (until !== null) this.timer = setTimeout(() => this.stop(), until - Date.now())
    this.hooks.changed(this.state())
    return this.state()
  }
  stop() {
    if (this.id === null) return this.state()
    clearTimeout(this.timer)
    this.timer = undefined
    this.unsubscribe?.()
    this.unsubscribe = undefined
    this.hooks.stop(this.id)
    this.id = null
    this.until = null
    this.hooks.changed(this.state())
    return this.state()
  }
}

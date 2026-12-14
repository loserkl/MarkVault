// 网站在隔离的浏览区域中作为顶层页面加载，保留站点的安全响应头。
import { session, WebContentsView, type BrowserWindow, type Rectangle } from 'electron'
import type { WebToolPageState } from '../../shared/workbenchTypes'
import { networkGuard } from '../core/networkGuard'

const WEB_TOOL_PARTITION = 'persist:markvault-web-tools'
let webToolSession: Electron.Session | undefined

function isWebsiteUrl(raw: string): boolean {
  const url = URL.parse(raw)
  return Boolean(url && (url.protocol === 'http:' || url.protocol === 'https:') &&
    !url.username && !url.password)
}

function getWebToolSession(): Electron.Session {
  if (!webToolSession) {
    webToolSession = session.fromPartition(WEB_TOOL_PARTITION)
    // Browser tools can copy results, while sensitive permissions and clipboard reads stay off.
    webToolSession.setPermissionCheckHandler((_contents, permission) => permission === 'clipboard-sanitized-write')
    webToolSession.setPermissionRequestHandler((_contents, permission, callback) => callback(permission === 'clipboard-sanitized-write'))
    networkGuard.installSessionGuard(webToolSession, 'web-tool')
  }
  return webToolSession
}

export class WebToolView {
  private readonly view = new WebContentsView({
    webPreferences: {
      session: getWebToolSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  private state: WebToolPageState = { status: 'loading' }
  private showPage = false
  private loadSequence = 0
  private destroyed = false

  constructor(private readonly owner: BrowserWindow, readonly url: string) {
    this.view.setVisible(false)
    owner.contentView.addChildView(this.view)

    const contents = this.webContents!
    contents.on('will-frame-navigate', (event) => {
      if (event.isMainFrame && !isWebsiteUrl(event.url)) event.preventDefault()
    })
    contents.on('will-redirect', (event) => {
      if (!event.isMainFrame || isWebsiteUrl(event.url)) return
      event.preventDefault()
      this.updateState({ status: 'error', message: '网站跳转到了不支持的地址' })
    })
    contents.setWindowOpenHandler(({ url, postBody }) => {
      if (isWebsiteUrl(url) && !postBody) {
        setImmediate(() => {
          if (!contents.isDestroyed()) this.load(url)
        })
      }
      return { action: 'deny' }
    })
    contents.on('did-navigate', (_event, url) => {
      if (isWebsiteUrl(url)) this.updateState({ ...this.state, url, title: contents.getTitle() || this.state.title })
    })
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame && isWebsiteUrl(url)) this.updateState({ ...this.state, url, title: contents.getTitle() || this.state.title })
    })
    contents.on('page-title-updated', (_event, title) => {
      if (title?.trim()) this.updateState({ ...this.state, title: title.trim() })
    })
    contents.on('dom-ready', () => {
      if (this.state.status === 'loading' && isWebsiteUrl(contents.getURL())) {
        this.updateState({ status: 'ready', url: contents.getURL(), title: contents.getTitle() || this.state.title })
      }
    })
    contents.on('did-fail-load', (_event, code, description, url, mainFrame) => {
      if (mainFrame && code !== -3) {
        this.updateState({ status: 'error', message: description, url: isWebsiteUrl(url) ? url : this.url })
      }
    })
    contents.on('render-process-gone', () => {
      this.updateState({ status: 'error', message: '网页进程已停止' })
    })
    this.reload()
  }

  get webContents(): Electron.WebContents | undefined {
    return this.view?.webContents
  }

  private hasLiveWebContents(): boolean {
    const wc = this.webContents
    return !this.destroyed && Boolean(wc) && !wc!.isDestroyed()
  }

  setLayout(bounds: Rectangle | null, visible: boolean): void {
    this.showPage = false
    if (!this.destroyed && bounds && !this.owner.isDestroyed()) {
      const factor = this.owner.webContents.getZoomFactor()
      const { width, height } = this.owner.getContentBounds()
      const x = Math.max(0, Math.min(width, Math.round(bounds.x * factor)))
      const y = Math.max(0, Math.min(height, Math.round(bounds.y * factor)))
      const right = Math.min(width, Math.round((bounds.x + bounds.width) * factor))
      const bottom = Math.min(height, Math.round((bounds.y + bounds.height) * factor))
      if (right > x && bottom > y) {
        this.view.setBounds({ x, y, width: right - x, height: bottom - y })
        this.showPage = visible
      }
    }
    this.applyVisibility()
  }

  reload(): void {
    this.load(this.state.url ?? this.url)
  }

  getPageInfo(): { url: string; title: string } {
    if (!this.hasLiveWebContents()) {
      return { url: this.state.url ?? this.url, title: this.state.title ?? '' }
    }
    const wc = this.webContents!
    const liveUrl = wc.getURL()
    const liveTitle = wc.getTitle()
    return {
      url: isWebsiteUrl(liveUrl) ? liveUrl : (this.state.url ?? this.url),
      title: liveTitle?.trim() || this.state.title || ''
    }
  }

  private load(url: string): void {
    if (!this.hasLiveWebContents()) return
    const sequence = ++this.loadSequence
    if (networkGuard.isStrictOfflineMode()) {
      networkGuard.record({
        source: 'web-tool',
        method: 'GET',
        url,
        outcome: 'blocked-offline',
        detail: '严格离线模式已拦截'
      })
      this.updateState({
        status: 'error',
        message: '当前已开启「严格离线模式」，已拦截访问外部网页（可在 设置 → 关于与隐私 中关闭）',
        url
      })
      return
    }
    this.updateState({ status: 'loading', url })
    const wc = this.webContents
    if (!wc || wc.isDestroyed()) return
    void wc.loadURL(url).catch((error) => {
      if (this.hasLiveWebContents() && sequence === this.loadSequence && this.state.status === 'loading' &&
        error?.code !== 'ERR_ABORTED') {
        this.updateState({ status: 'error', message: '请检查网络连接或网址', url })
      }
    })
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    if (!this.owner.isDestroyed()) {
      try {
        this.owner.contentView.removeChildView(this.view)
      } catch {
        // ignore if already removed
      }
    }
    const wc = this.webContents
    if (wc && !wc.isDestroyed()) {
      wc.close({ waitForBeforeUnload: false })
    }
  }

  private applyVisibility(): void {
    if (this.destroyed) return
    try {
      this.view.setVisible(this.showPage && this.state.status === 'ready')
    } catch {
      // ignore if view was torn down
    }
  }

  private updateState(state: WebToolPageState): void {
    if (this.destroyed) return
    this.state = state
    this.applyVisibility()
    if (!this.owner.isDestroyed()) this.owner.webContents.send('web-tool:state', state)
  }
}

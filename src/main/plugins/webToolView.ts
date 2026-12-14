// 网站与本地 HTML 在隔离的浏览区域中作为顶层页面加载，保留站点的安全响应头与目录隔离边界。
import { session, shell, WebContentsView, type BrowserWindow, type Rectangle } from 'electron'
import fs from 'fs'
import path from 'path'
import { isHttpWebUrl, isLocalHtmlFileUrl } from '../../shared/localHtmlUrl'
import type { WebToolCredentialPrompt, WebToolPageState } from '../../shared/workbenchTypes'
import { networkGuard } from '../core/networkGuard'
import {
  fileUrlToLocalPathAndParts,
  LOCAL_WEB_PARTITION,
  LOCAL_WEB_SCHEME,
  LocalHtmlFileError,
  localHtmlScopeRegistry
} from './localHtmlProtocol'
import {
  buildConsumeSubmittedCredentialScript,
  buildFillCredentialScript,
  buildInstallCredentialWatcherScript,
  buildReadLiveCredentialScript,
  WEB_TOOL_ISOLATED_WORLD_ID
} from './webToolCredentialScripts'

export interface WebToolCredentialBridge {
  findAutoFill(pluginId: string, origin: string): { username: string; password: string } | null
  hasMatching(
    pluginId: string,
    origin: string,
    username: string,
    password: string
  ): { matched: boolean; existingId?: string }
  save(input: {
    pluginId: string
    origin: string
    username: string
    password: string
    autoFill?: boolean
  }): boolean
}

interface PendingCapturedCredential {
  origin: string
  username: string
  password: string
  isUpdate: boolean
  expiresAt: number
}

const WEB_TOOL_PARTITION = 'persist:markvault-web-tools'
let webToolSession: Electron.Session | undefined
let localHtmlSession: Electron.Session | undefined

function isWebsiteUrl(raw: string): boolean {
  return isHttpWebUrl(raw)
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

function getLocalHtmlSession(): Electron.Session {
  if (!localHtmlSession) {
    localHtmlSession = session.fromPartition(LOCAL_WEB_PARTITION)
    localHtmlSession.setPermissionCheckHandler((_contents, permission) => permission === 'clipboard-sanitized-write')
    localHtmlSession.setPermissionRequestHandler((_contents, permission, callback) => callback(permission === 'clipboard-sanitized-write'))
    localHtmlSession.protocol.handle(LOCAL_WEB_SCHEME, (request) =>
      localHtmlScopeRegistry.handleProtocolRequest(request)
    )
    // Outbound CDN / API requests inside local HTML are still audited & blocked in Strict Offline Mode,
    // while local files served via mv-local-web:// remain 100% available offline.
    networkGuard.installSessionGuard(localHtmlSession, 'web-tool')
  }
  return localHtmlSession
}

function isAllowedLocalSubframeUrl(rawUrl: string, scopeId: string | null): boolean {
  if (!rawUrl) return false
  if (scopeId && localHtmlScopeRegistry.isScopeUrl(rawUrl, scopeId)) return true
  const parsed = URL.parse(rawUrl)
  if (!parsed) return false
  return (
    parsed.protocol === 'http:' ||
    parsed.protocol === 'https:' ||
    parsed.protocol === 'about:' ||
    parsed.protocol === 'blob:' ||
    parsed.protocol === 'data:'
  )
}

export class WebToolView {
  readonly isLocalHtml: boolean
  readonly pluginId: string
  private readonly view: WebContentsView
  private readonly credentialBridge?: WebToolCredentialBridge
  private state: WebToolPageState = { status: 'loading' }
  private showPage = false
  private loadSequence = 0
  private destroyed = false
  private localScopeId: string | null = null
  private localStartUrl: string | null = null
  private currentInternalUrl: string | null = null
  private autoFillTimers: ReturnType<typeof setTimeout>[] = []
  private captureCheckTimer: ReturnType<typeof setTimeout> | null = null
  private pendingCredential: PendingCapturedCredential | null = null
  private lastAutoFilledKey = ''

  constructor(
    private readonly owner: BrowserWindow,
    readonly url: string,
    options?: { pluginId?: string; credentialBridge?: WebToolCredentialBridge }
  ) {
    this.isLocalHtml = isLocalHtmlFileUrl(url)
    this.pluginId = options?.pluginId ?? ''
    this.credentialBridge = options?.credentialBridge
    this.view = new WebContentsView({
      webPreferences: {
        session: this.isLocalHtml ? getLocalHtmlSession() : getWebToolSession(),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    this.view.setVisible(false)
    owner.contentView.addChildView(this.view)

    const contents = this.webContents!
    contents.on('will-frame-navigate', (event) => {
      if (event.isMainFrame) {
        if (!this.isAllowedMainFrameUrl(event.url)) {
          event.preventDefault()
          if (this.isLocalHtml && isWebsiteUrl(event.url)) {
            void shell.openExternal(event.url).catch(() => undefined)
          }
        } else if (!this.isLocalHtml) {
          void this.pollSubmittedCredential()
        }
        return
      }
      if (this.isLocalHtml && !isAllowedLocalSubframeUrl(event.url, this.localScopeId)) {
        event.preventDefault()
      }
    })
    contents.on('will-redirect', (event) => {
      if (!event.isMainFrame || this.isAllowedMainFrameUrl(event.url)) return
      event.preventDefault()
      if (this.isLocalHtml && isWebsiteUrl(event.url)) {
        void shell.openExternal(event.url).catch(() => undefined)
        return
      }
      this.updateState({
        status: 'error',
        message: this.isLocalHtml ? '本地页面跳转到了不支持的地址' : '网站跳转到了不支持的地址'
      })
    })
    contents.setWindowOpenHandler(({ url: targetUrl, postBody }) => {
      if (this.isLocalHtml) {
        if (this.localScopeId && localHtmlScopeRegistry.isScopeUrl(targetUrl, this.localScopeId) && !postBody) {
          setImmediate(() => {
            if (this.hasLiveWebContents()) this.loadLocalInternalUrl(targetUrl)
          })
        } else if (isWebsiteUrl(targetUrl)) {
          void shell.openExternal(targetUrl).catch(() => undefined)
        }
        return { action: 'deny' }
      }
      if (isWebsiteUrl(targetUrl) && !postBody) {
        setImmediate(() => {
          if (this.hasLiveWebContents()) this.loadWebsite(targetUrl)
        })
      }
      return { action: 'deny' }
    })
    contents.on('did-navigate', (_event, navUrl) => {
      const publicUrl = this.toPublicUrl(navUrl)
      if (publicUrl) {
        if (this.isLocalHtml) this.currentInternalUrl = navUrl
        else this.lastAutoFilledKey = ''
        this.updateState({
          ...this.state,
          url: publicUrl,
          title: contents.getTitle() || this.state.title,
          canGoBack: this.canGoBack()
        })
      }
    })
    contents.on('did-navigate-in-page', (_event, navUrl, isMainFrame) => {
      if (!isMainFrame) return
      const publicUrl = this.toPublicUrl(navUrl)
      if (publicUrl) {
        if (this.isLocalHtml) this.currentInternalUrl = navUrl
        else this.scheduleCredentialHooks()
        this.updateState({
          ...this.state,
          url: publicUrl,
          title: contents.getTitle() || this.state.title,
          canGoBack: this.canGoBack()
        })
      }
    })
    contents.on('page-title-updated', (_event, title) => {
      if (title?.trim()) {
        this.updateState({ ...this.state, title: title.trim(), canGoBack: this.canGoBack() })
      }
    })
    contents.on('dom-ready', () => {
      const liveUrl = contents.getURL()
      const publicUrl = this.toPublicUrl(liveUrl)
      if (this.state.status === 'loading' && publicUrl) {
        if (this.isLocalHtml) this.currentInternalUrl = liveUrl
        this.updateState({
          status: 'ready',
          url: publicUrl,
          title: contents.getTitle() || this.state.title,
          canGoBack: this.canGoBack()
        })
      }
      if (!this.isLocalHtml) {
        this.scheduleCredentialHooks()
      }
    })
    if (!this.isLocalHtml && this.credentialBridge) {
      contents.on('before-input-event', (_event, input) => {
        if (input.type === 'keyDown' && (input.key === 'Enter' || input.code === 'NumpadEnter')) {
          this.scheduleSubmittedCredentialCheck(140)
        }
      })
      contents.on('input-event', (_event, inputEvent) => {
        if (inputEvent.type === 'mouseUp') {
          this.scheduleSubmittedCredentialCheck(160)
        }
      })
    }
    contents.on('did-fail-load', (_event, code, description, failedUrl, mainFrame) => {
      if (mainFrame && code !== -3) {
        const publicUrl = this.toPublicUrl(failedUrl) ?? this.url
        this.updateState({
          status: 'error',
          message: this.isLocalHtml ? `无法加载本地 HTML 页面（${description}）` : description,
          url: publicUrl,
          canGoBack: this.canGoBack()
        })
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

  private canGoBack(): boolean {
    if (!this.hasLiveWebContents()) return false
    const wc = this.webContents!
    try {
      return wc.navigationHistory?.canGoBack() ?? false
    } catch {
      return false
    }
  }

  goBack(): boolean {
    if (!this.canGoBack()) return false
    const wc = this.webContents!
    try {
      wc.navigationHistory.goBack()
      return true
    } catch {
      return false
    }
  }

  private isAllowedMainFrameUrl(rawUrl: string): boolean {
    if (this.isLocalHtml) {
      return Boolean(this.localScopeId && localHtmlScopeRegistry.isScopeUrl(rawUrl, this.localScopeId))
    }
    return isWebsiteUrl(rawUrl)
  }

  private toPublicUrl(rawUrl: string): string | undefined {
    if (this.isLocalHtml) {
      if (!this.localScopeId) return undefined
      return localHtmlScopeRegistry.toFileUrl(rawUrl, this.localScopeId) ?? undefined
    }
    return isWebsiteUrl(rawUrl) ? rawUrl : undefined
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
    if (this.isLocalHtml) {
      this.reloadLocalHtml()
      return
    }
    this.loadWebsite(this.state.url ?? this.url)
  }

  getPageInfo(): { url: string; title: string } {
    if (!this.hasLiveWebContents()) {
      return { url: this.state.url ?? this.url, title: this.state.title ?? '' }
    }
    const wc = this.webContents!
    const liveUrl = wc.getURL()
    const liveTitle = wc.getTitle()
    const publicUrl = this.toPublicUrl(liveUrl)
    return {
      url: publicUrl ?? this.state.url ?? this.url,
      title: liveTitle?.trim() || this.state.title || ''
    }
  }

  getCurrentLocalFilePath(): string | null {
    if (!this.isLocalHtml) return null
    if (this.hasLiveWebContents() && this.localScopeId) {
      const fromLive = localHtmlScopeRegistry.toLocalFilePath(this.webContents!.getURL(), this.localScopeId)
      if (fromLive) return fromLive
    }
    if (this.currentInternalUrl && this.localScopeId) {
      const fromLast = localHtmlScopeRegistry.toLocalFilePath(this.currentInternalUrl, this.localScopeId)
      if (fromLast) return fromLast
    }
    try {
      return fileUrlToLocalPathAndParts(this.url).filePath
    } catch {
      return null
    }
  }

  async openExternal(): Promise<boolean> {
    if (this.isLocalHtml) {
      const localPath = this.getCurrentLocalFilePath()
      if (!localPath || !fs.existsSync(localPath)) return false
      const err = await shell.openPath(localPath)
      return !err
    }
    const { url } = this.getPageInfo()
    if (!isWebsiteUrl(url)) return false
    await shell.openExternal(url)
    return true
  }

  async revealLocalFile(): Promise<boolean> {
    if (!this.isLocalHtml) return false
    const localPath = this.getCurrentLocalFilePath()
    if (!localPath) return false
    if (fs.existsSync(localPath)) {
      shell.showItemInFolder(localPath)
      return true
    }
    const parentDir = path.dirname(localPath)
    if (parentDir && fs.existsSync(parentDir)) {
      const err = await shell.openPath(parentDir)
      return !err
    }
    return false
  }

  private ensureLocalScopeRegistered(): boolean {
    if (this.localScopeId && this.localStartUrl) {
      return true
    }
    try {
      const registered = localHtmlScopeRegistry.register(this.url)
      this.localScopeId = registered.scope.scopeId
      this.localStartUrl = registered.startUrl
      return true
    } catch (error) {
      const message =
        error instanceof LocalHtmlFileError
          ? error.message
          : '找不到本地 HTML 文件，可能已被移动或删除'
      this.updateState({ status: 'error', message, url: this.url, canGoBack: this.canGoBack() })
      return false
    }
  }

  private releaseLocalScope(): void {
    if (!this.localScopeId) return
    localHtmlScopeRegistry.unregister(this.localScopeId)
    this.localScopeId = null
    this.localStartUrl = null
    this.currentInternalUrl = null
  }

  private reloadLocalHtml(): void {
    if (!this.hasLiveWebContents()) return
    if (!this.ensureLocalScopeRegistered() || !this.localStartUrl) return
    const target = this.currentInternalUrl ?? this.localStartUrl
    const check = localHtmlScopeRegistry.resolveRequestToLocalPath(target)
    if (check.ok) {
      this.loadLocalInternalUrl(target, true)
      return
    }
    // Current sub-page vanished; fall back to entry file if it still exists
    if (target !== this.localStartUrl) {
      const entryCheck = localHtmlScopeRegistry.resolveRequestToLocalPath(this.localStartUrl)
      if (entryCheck.ok) {
        this.loadLocalInternalUrl(this.localStartUrl, false)
        return
      }
    }
    this.releaseLocalScope()
    this.updateState({
      status: 'error',
      message: '找不到本地 HTML 文件，可能已被移动或删除',
      url: this.url,
      canGoBack: this.canGoBack()
    })
  }

  private loadLocalInternalUrl(internalUrl: string, forceReload = false): void {
    if (!this.hasLiveWebContents() || !this.localScopeId) return
    const sequence = ++this.loadSequence
    const wasReady = this.state.status === 'ready'
    const publicUrl = localHtmlScopeRegistry.toFileUrl(internalUrl, this.localScopeId) ?? this.url
    this.currentInternalUrl = internalUrl
    this.updateState({ status: 'loading', url: publicUrl, canGoBack: this.canGoBack() })
    const wc = this.webContents
    if (!wc || wc.isDestroyed()) return
    if (forceReload && wasReady && wc.getURL() === internalUrl) {
      wc.reloadIgnoringCache()
      return
    }
    void wc.loadURL(internalUrl).catch((error) => {
      if (this.hasLiveWebContents() && sequence === this.loadSequence && this.state.status === 'loading' &&
        error?.code !== 'ERR_ABORTED') {
        this.updateState({
          status: 'error',
          message: '无法加载本地 HTML 文件，请检查文件是否存在且可读',
          url: publicUrl,
          canGoBack: this.canGoBack()
        })
      }
    })
  }

  private loadWebsite(url: string): void {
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
        url,
        canGoBack: this.canGoBack()
      })
      return
    }
    this.updateState({ status: 'loading', url, canGoBack: this.canGoBack() })
    const wc = this.webContents
    if (!wc || wc.isDestroyed()) return
    void wc.loadURL(url).catch((error) => {
      if (this.hasLiveWebContents() && sequence === this.loadSequence && this.state.status === 'loading' &&
        error?.code !== 'ERR_ABORTED') {
        this.updateState({
          status: 'error',
          message: '请检查网络连接或网址',
          url,
          canGoBack: this.canGoBack()
        })
      }
    })
  }

  private getLiveHttpOrigin(): string | null {
    if (this.isLocalHtml || !this.hasLiveWebContents()) return null
    const liveUrl = this.webContents!.getURL()
    if (!isWebsiteUrl(liveUrl)) return null
    try {
      return new URL(liveUrl).origin.toLowerCase()
    } catch {
      return null
    }
  }

  private clearCredentialTimers(): void {
    for (const timer of this.autoFillTimers) clearTimeout(timer)
    this.autoFillTimers = []
    if (this.captureCheckTimer) {
      clearTimeout(this.captureCheckTimer)
      this.captureCheckTimer = null
    }
  }

  private emitCredentialPrompt(prompt: WebToolCredentialPrompt | null): void {
    if (this.destroyed || this.owner.isDestroyed()) return
    this.owner.webContents.send('web-tool:credential-prompt', prompt)
  }

  private scheduleCredentialHooks(): void {
    if (this.isLocalHtml || !this.credentialBridge || !this.pluginId || !this.hasLiveWebContents()) return
    const origin = this.getLiveHttpOrigin()
    if (!origin) return
    const watcherScript = buildInstallCredentialWatcherScript()
    void this.webContents!
      .executeJavaScriptInIsolatedWorld(WEB_TOOL_ISOLATED_WORLD_ID, [{ code: watcherScript }])
      .catch(() => undefined)

    for (const timer of this.autoFillTimers) clearTimeout(timer)
    this.autoFillTimers = []
    const attemptFill = () => {
      void this.tryAutoFillCurrentOrigin()
    }
    // Try immediately and retry for SPA login forms hydrated asynchronously
    attemptFill()
    this.autoFillTimers.push(setTimeout(attemptFill, 450))
    this.autoFillTimers.push(setTimeout(attemptFill, 1300))
  }

  private async tryAutoFillCurrentOrigin(): Promise<void> {
    if (this.isLocalHtml || !this.credentialBridge || !this.pluginId || !this.hasLiveWebContents()) return
    const origin = this.getLiveHttpOrigin()
    if (!origin) return
    const liveUrl = this.webContents!.getURL()
    const fillKey = `${origin}|${liveUrl}`
    if (this.lastAutoFilledKey === fillKey) return
    const cred = this.credentialBridge.findAutoFill(this.pluginId, origin)
    if (!cred) return
    const ok = await this.fillCredentials(cred.username, cred.password, origin, true)
    if (ok) {
      this.lastAutoFilledKey = fillKey
    }
  }

  async fillCredentials(
    username: string,
    password: string,
    expectedOrigin: string,
    onlyIfEmpty = false
  ): Promise<boolean> {
    if (this.isLocalHtml || !this.hasLiveWebContents()) return false
    const liveOrigin = this.getLiveHttpOrigin()
    if (!liveOrigin || liveOrigin !== expectedOrigin.toLowerCase()) return false
    const script = buildFillCredentialScript(username, password, onlyIfEmpty)
    try {
      const res = (await this.webContents!.executeJavaScriptInIsolatedWorld(
        WEB_TOOL_ISOLATED_WORLD_ID,
        [{ code: script }]
      )) as { filled?: boolean } | null
      return Boolean(res?.filled)
    } catch {
      return false
    }
  }

  async readLiveFormCredentials(): Promise<{
    origin: string
    username: string
    password: string
  } | null> {
    if (this.isLocalHtml || !this.hasLiveWebContents()) return null
    const origin = this.getLiveHttpOrigin()
    if (!origin) return null
    const script = buildReadLiveCredentialScript()
    try {
      const res = (await this.webContents!.executeJavaScriptInIsolatedWorld(
        WEB_TOOL_ISOLATED_WORLD_ID,
        [{ code: script }]
      )) as { username?: string; password?: string } | null
      return {
        origin,
        username: String(res?.username ?? '').trim(),
        password: String(res?.password ?? '')
      }
    } catch {
      return { origin, username: '', password: '' }
    }
  }

  private scheduleSubmittedCredentialCheck(delayMs: number): void {
    if (this.isLocalHtml || !this.credentialBridge || !this.pluginId) return
    if (this.captureCheckTimer) clearTimeout(this.captureCheckTimer)
    this.captureCheckTimer = setTimeout(() => {
      this.captureCheckTimer = null
      void this.pollSubmittedCredential()
    }, delayMs)
  }

  private async pollSubmittedCredential(): Promise<void> {
    if (this.isLocalHtml || !this.credentialBridge || !this.pluginId || !this.hasLiveWebContents()) return
    const origin = this.getLiveHttpOrigin()
    if (!origin) return
    const script = buildConsumeSubmittedCredentialScript()
    try {
      const captured = (await this.webContents!.executeJavaScriptInIsolatedWorld(
        WEB_TOOL_ISOLATED_WORLD_ID,
        [{ code: script }]
      )) as { username?: string; password?: string } | null
      if (!captured?.username || !captured?.password) return
      const username = captured.username.trim()
      const password = captured.password
      if (!username || !password) return
      const check = this.credentialBridge.hasMatching(this.pluginId, origin, username, password)
      if (check.matched) return
      this.pendingCredential = {
        origin,
        username,
        password,
        isUpdate: Boolean(check.existingId),
        expiresAt: Date.now() + 90_000
      }
      this.emitCredentialPrompt({
        pluginId: this.pluginId,
        origin,
        username,
        isUpdate: Boolean(check.existingId)
      })
    } catch {
      // frame navigated or destroyed
    }
  }

  confirmPendingCredential(): { ok: boolean; origin?: string; username?: string; error?: string } {
    const pending = this.pendingCredential
    this.pendingCredential = null
    this.emitCredentialPrompt(null)
    if (!pending || Date.now() > pending.expiresAt || !this.credentialBridge || !this.pluginId) {
      return { ok: false, error: '待保存的登录信息已过期，请重新登录或手动保存' }
    }
    try {
      this.credentialBridge.save({
        pluginId: this.pluginId,
        origin: pending.origin,
        username: pending.username,
        password: pending.password,
        autoFill: true
      })
      return { ok: true, origin: pending.origin, username: pending.username }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '保存账号密码失败' }
    }
  }

  dismissPendingCredential(): void {
    this.pendingCredential = null
    this.emitCredentialPrompt(null)
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.clearCredentialTimers()
    this.pendingCredential = null
    this.releaseLocalScope()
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

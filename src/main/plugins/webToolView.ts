// 网站与本地 HTML 在隔离的浏览区域中作为顶层页面加载，保留站点的安全响应头与目录隔离边界。
import {
  Menu,
  nativeImage,
  session,
  shell,
  WebContentsView,
  type BrowserWindow,
  type MenuItemConstructorOptions,
  type Rectangle
} from 'electron'
import fs from 'fs'
import path from 'path'
import { isHttpWebUrl, isLocalHtmlFileUrl } from '../../shared/localHtmlUrl'
import {
  clampWebToolZoom,
  formatZoomPercent,
  resolveWebToolAddressInput,
  stepWebToolZoom
} from '../../shared/webToolEnhancements'
import {
  compileWebToolFindPlan,
  normalizeSelectionForFind,
  WEB_TOOL_FIND_MAX_LIST_ITEMS
} from '../../shared/webToolFind'
import type {
  WebToolContextAction,
  WebToolCredentialPrompt,
  WebToolFindCommand,
  WebToolFindOptions,
  WebToolFindResult,
  WebToolPageState
} from '../../shared/workbenchTypes'
import { networkGuard } from '../core/networkGuard'
import { writeSystemClipboardText } from './clipboardWrite'
import {
  fileUrlToLocalPathAndParts,
  LOCAL_WEB_PARTITION,
  LOCAL_WEB_SCHEME,
  LocalHtmlFileError,
  localHtmlScopeRegistry
} from './localHtmlProtocol'
import { buildExtractClipHtmlScript } from './webToolClipperScripts'
import {
  buildConsumeSubmittedCredentialScript,
  buildFillCredentialScript,
  buildInstallCredentialWatcherScript,
  buildReadLiveCredentialScript,
  WEB_TOOL_ISOLATED_WORLD_ID
} from './webToolCredentialScripts'
import {
  buildCheckFindDirtyScript,
  buildClearFindScript,
  buildExecuteFindScript,
  buildJumpFindScript,
  buildReadSelectionForFindScript,
  WEB_TOOL_FIND_HIGHLIGHT_CSS
} from './webToolFindScripts'
import {
  buildClearVirtualEditorFindScript,
  buildConsumeFindKeyOutcomeScript,
  buildExecuteVirtualEditorFindScript,
  buildInstallFindKeyDelegationHookScript,
  buildJumpVirtualEditorFindScript,
  type VirtualEditorFindResult
} from './webToolVirtualEditorFind'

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
  private readonly onZoomChanged?: (factor: number) => void
  private state: WebToolPageState = { status: 'loading' }
  private zoomFactor = 1.0
  private showPage = false
  private loadSequence = 0
  private destroyed = false
  private localScopeId: string | null = null
  private localStartUrl: string | null = null
  private currentInternalUrl: string | null = null
  private autoFillTimers: ReturnType<typeof setTimeout>[] = []
  private captureCheckTimer: ReturnType<typeof setTimeout> | null = null
  private captureFollowUpTimers: ReturnType<typeof setTimeout>[] = []
  private pendingCredential: PendingCapturedCredential | null = null
  private lastTypedCredential: { origin: string; username: string; password: string; updatedAt: number } | null = null
  private lastAutoFilledKey = ''
  private lastInPageUrl = ''
  private findCssKey: string | null = null
  private findActiveEngine: 'none' | 'dom' | 'native' = 'none'
  private findQueryActive = false
  private findGeneration = 0
  private findRescanInFlight = false
  private findDomPollTimer: ReturnType<typeof setInterval> | null = null
  private lastFindOptions: WebToolFindOptions | null = null
  private nativeFindPending: {
    requestId: number
    resolve: (res: { activeMatchOrdinal: number; matches: number }) => void
    timer: ReturnType<typeof setTimeout>
  } | null = null
  private findPageNotifyTimer: ReturnType<typeof setTimeout> | null = null
  private findKeyFallbackTimer: ReturnType<typeof setTimeout> | null = null
  private findDomTotal = 0
  private findVeTotal = 0
  private findDomTermIndices: number[] = []
  private findVeTermIndices: number[] = []
  private findUnifiedActiveIndex = -1

  constructor(
    private readonly owner: BrowserWindow,
    readonly url: string,
    options?: {
      pluginId?: string
      credentialBridge?: WebToolCredentialBridge
      initialZoomFactor?: number
      onZoomChanged?: (factor: number) => void
    }
  ) {
    this.isLocalHtml = isLocalHtmlFileUrl(url)
    this.pluginId = options?.pluginId ?? ''
    this.credentialBridge = options?.credentialBridge
    this.onZoomChanged = options?.onZoomChanged
    this.zoomFactor = clampWebToolZoom(options?.initialZoomFactor ?? 1.0)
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
        url: this.state.url,
        message: this.isLocalHtml ? '本地页面跳转到了不支持的地址' : '网站跳转到了不支持的地址',
        canGoBack: this.canGoBack(),
        canGoForward: this.canGoForward()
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
      this.findCssKey = null
      this.cancelPendingNativeFind()
      this.applyZoomFactor()
      const publicUrl = this.toPublicUrl(navUrl)
      if (publicUrl) {
        if (this.isLocalHtml) {
          this.currentInternalUrl = navUrl
        } else {
          this.lastAutoFilledKey = ''
          this.maybeEmitCredentialPromptAfterNavigation(publicUrl)
        }
        this.updateState({
          ...this.state,
          url: publicUrl,
          title: contents.getTitle() || this.state.title,
          canGoBack: this.canGoBack(),
          canGoForward: this.canGoForward(),
          zoomFactor: this.zoomFactor
        })
      }
    })
    contents.on('did-navigate-in-page', (_event, navUrl, isMainFrame) => {
      if (!isMainFrame) return
      const publicUrl = this.toPublicUrl(navUrl)
      if (publicUrl) {
        if (this.isLocalHtml) {
          this.currentInternalUrl = navUrl
        } else {
          if (navUrl !== this.lastInPageUrl) {
            this.lastInPageUrl = navUrl
            this.lastAutoFilledKey = ''
            this.maybeEmitCredentialPromptAfterNavigation(publicUrl)
          }
          this.scheduleCredentialHooks()
        }
        this.updateState({
          ...this.state,
          url: publicUrl,
          title: contents.getTitle() || this.state.title,
          canGoBack: this.canGoBack(),
          canGoForward: this.canGoForward(),
          zoomFactor: this.zoomFactor
        })
        if (this.findQueryActive) {
          this.scheduleFindPageChangedNotify(220)
        }
        this.installFindKeyDelegationHook()
      }
    })
    contents.on('page-title-updated', (_event, title) => {
      if (title?.trim()) {
        this.updateState({
          ...this.state,
          title: title.trim(),
          canGoBack: this.canGoBack(),
          canGoForward: this.canGoForward(),
          zoomFactor: this.zoomFactor
        })
      }
    })
    contents.on('dom-ready', () => {
      this.applyZoomFactor()
      const liveUrl = contents.getURL()
      const publicUrl = this.toPublicUrl(liveUrl)
      if ((this.state.status === 'loading' || this.state.status === 'error') && publicUrl) {
        if (this.isLocalHtml) this.currentInternalUrl = liveUrl
        this.updateState({
          status: 'ready',
          url: publicUrl,
          title: contents.getTitle() || this.state.title,
          canGoBack: this.canGoBack(),
          canGoForward: this.canGoForward(),
          zoomFactor: this.zoomFactor
        })
      }
      if (!this.isLocalHtml) {
        this.scheduleCredentialHooks()
      }
      if (this.findQueryActive) {
        this.scheduleFindPageChangedNotify(180)
      }
      this.installFindKeyDelegationHook()
    })
    contents.on('did-finish-load', () => {
      this.applyZoomFactor()
      const liveUrl = contents.getURL()
      const publicUrl = this.toPublicUrl(liveUrl)
      if (this.state.status !== 'ready' && publicUrl) {
        if (this.isLocalHtml) this.currentInternalUrl = liveUrl
        this.updateState({
          status: 'ready',
          url: publicUrl,
          title: contents.getTitle() || this.state.title,
          canGoBack: this.canGoBack(),
          canGoForward: this.canGoForward(),
          zoomFactor: this.zoomFactor
        })
      }
      if (!this.isLocalHtml) {
        this.scheduleCredentialHooks()
      }
      if (this.findQueryActive) {
        this.scheduleFindPageChangedNotify(200)
      }
      this.installFindKeyDelegationHook()
    })
    contents.on('did-frame-finish-load', () => {
      this.installFindKeyDelegationHook()
    })
    contents.on('context-menu', (_event, params) => {
      this.showContextMenu(params)
    })
    contents.on('found-in-page', (_event, result) => {
      if (!this.nativeFindPending) return
      if (result.requestId !== this.nativeFindPending.requestId) return
      if (!result.finalUpdate) return
      const pending = this.nativeFindPending
      this.nativeFindPending = null
      clearTimeout(pending.timer)
      pending.resolve({
        activeMatchOrdinal: result.activeMatchOrdinal,
        matches: result.matches
      })
    })
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      const isMac = process.platform === 'darwin'
      const mod = isMac ? input.meta && !input.control : input.control && !input.meta
      if (mod && !input.alt && !input.shift && input.code === 'KeyF') {
        // Browser-native Cmd/Ctrl+F delegation: do NOT preventDefault before the page sees KeyF,
        // so in-page editors (Nacos Monaco, CodeMirror, Ace, Notion, Feishu) keep their native Ctrl+F.
        // If the page does not consume KeyF, fall back cleanly to MarkVault's enhanced Find bar.
        this.scheduleFindKeyFallback()
        return
      }
      if (mod && !input.alt) {
        if (input.code === 'Equal' || input.code === 'NumpadAdd' || input.key === '+') {
          event.preventDefault()
          this.stepZoom('in')
          return
        }
        if (input.code === 'Minus' || input.code === 'NumpadSubtract' || input.key === '-') {
          event.preventDefault()
          this.stepZoom('out')
          return
        }
        if (!input.shift && (input.code === 'Digit0' || input.code === 'Numpad0')) {
          event.preventDefault()
          this.stepZoom('reset')
          return
        }
        if (isMac && !input.shift && input.code === 'BracketLeft') {
          if (this.canGoBack()) {
            event.preventDefault()
            this.goBack()
          }
          return
        }
        if (isMac && !input.shift && input.code === 'BracketRight') {
          if (this.canGoForward()) {
            event.preventDefault()
            this.goForward()
          }
          return
        }
      }
      if (!mod && input.alt && !input.shift) {
        if (input.code === 'ArrowLeft' && this.canGoBack()) {
          event.preventDefault()
          this.goBack()
          return
        }
        if (input.code === 'ArrowRight' && this.canGoForward()) {
          event.preventDefault()
          this.goForward()
          return
        }
      }
      if (this.findQueryActive) {
        if (mod && !input.alt && input.code === 'KeyG') {
          event.preventDefault()
          this.emitFindCommand({ action: input.shift ? 'prev' : 'next' })
          return
        }
        if (!mod && !input.alt && input.code === 'F3') {
          event.preventDefault()
          this.emitFindCommand({ action: input.shift ? 'prev' : 'next' })
          return
        }
      }
      if (!this.isLocalHtml && this.credentialBridge && (input.key === 'Enter' || input.code === 'NumpadEnter')) {
        this.scheduleSubmittedCredentialCheck(30)
      }
    })
    if (!this.isLocalHtml && this.credentialBridge) {
      contents.on('input-event', (_event, inputEvent) => {
        if (inputEvent.type === 'mouseUp') {
          this.scheduleSubmittedCredentialCheck(30)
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

  private canGoForward(): boolean {
    if (!this.hasLiveWebContents()) return false
    const wc = this.webContents!
    try {
      return wc.navigationHistory?.canGoForward() ?? false
    } catch {
      return false
    }
  }

  goBack(): boolean {
    if (!this.canGoBack()) return false
    const wc = this.webContents!
    try {
      this.updateState({
        ...this.state,
        status: 'loading',
        canGoBack: this.canGoBack(),
        canGoForward: this.canGoForward()
      })
      wc.navigationHistory.goBack()
      return true
    } catch {
      return false
    }
  }

  goForward(): boolean {
    if (!this.canGoForward()) return false
    const wc = this.webContents!
    try {
      this.updateState({
        ...this.state,
        status: 'loading',
        canGoBack: this.canGoBack(),
        canGoForward: this.canGoForward()
      })
      wc.navigationHistory.goForward()
      return true
    } catch {
      return false
    }
  }

  navigateTo(rawInput: string): { ok: boolean; url?: string; error?: string } {
    if (this.isLocalHtml) {
      return { ok: false, error: '本地 HTML 工具不支持手动输入外部网址' }
    }
    const resolved = resolveWebToolAddressInput(rawInput, this.state.url ?? this.url)
    if (!resolved.ok) return resolved
    this.loadWebsite(resolved.url)
    return { ok: true, url: resolved.url }
  }

  private applyZoomFactor(): void {
    if (!this.hasLiveWebContents()) return
    try {
      this.webContents!.setZoomFactor(this.zoomFactor)
    } catch {
      // ignore
    }
  }

  getZoomFactor(): number {
    return this.zoomFactor
  }

  setZoomFactor(factor: number): number {
    const next = clampWebToolZoom(factor)
    this.zoomFactor = next
    this.applyZoomFactor()
    try {
      this.onZoomChanged?.(next)
    } catch {
      // ignore
    }
    this.updateState({
      ...this.state,
      canGoBack: this.canGoBack(),
      canGoForward: this.canGoForward(),
      zoomFactor: next
    })
    return next
  }

  stepZoom(direction: 'in' | 'out' | 'reset'): number {
    return this.setZoomFactor(stepWebToolZoom(this.zoomFactor, direction))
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
    for (const timer of this.captureFollowUpTimers) clearTimeout(timer)
    this.captureFollowUpTimers = []
    if (this.captureCheckTimer) {
      clearTimeout(this.captureCheckTimer)
      this.captureCheckTimer = null
    }
  }

  private emitCredentialPrompt(prompt: WebToolCredentialPrompt | null): void {
    if (this.destroyed || this.owner.isDestroyed()) return
    this.owner.webContents.send('web-tool:credential-prompt', prompt)
  }

  private emitPendingCredentialIfUnmatched(origin: string, username: string, password: string): void {
    if (!this.credentialBridge || !this.pluginId || !password) return
    const cleanUser = username.trim()
    const check = this.credentialBridge.hasMatching(this.pluginId, origin, cleanUser, password)
    if (check.matched) return
    this.pendingCredential = {
      origin,
      username: cleanUser,
      password,
      isUpdate: Boolean(check.existingId),
      expiresAt: Date.now() + 90_000
    }
    this.emitCredentialPrompt({
      pluginId: this.pluginId,
      origin,
      username: cleanUser,
      isUpdate: Boolean(check.existingId)
    })
  }

  private maybeEmitCredentialPromptAfterNavigation(newUrl: string): void {
    const recent = this.lastTypedCredential
    if (!recent || !this.credentialBridge || !this.pluginId) return
    if (Date.now() - recent.updatedAt > 10_000) {
      this.lastTypedCredential = null
      return
    }
    if (this.pendingCredential) return
    const nextOrigin = (() => {
      try { return new URL(newUrl).origin.toLowerCase() } catch { return '' }
    })()
    if (nextOrigin && nextOrigin === recent.origin && !/login|signin|sign-in|auth|sso/i.test(newUrl)) {
      this.lastTypedCredential = null
      this.emitPendingCredentialIfUnmatched(recent.origin, recent.username, recent.password)
    }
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
    const attemptFill = (isRetry: boolean) => {
      void this.tryAutoFillCurrentOrigin(isRetry)
    }
    // Try immediately and retry across SPA bundle load + async login route hydration
    attemptFill(false)
    for (const delay of [400, 1100, 2200, 4000]) {
      this.autoFillTimers.push(setTimeout(() => attemptFill(true), delay))
    }
  }

  resetAutoFillState(): void {
    this.lastAutoFilledKey = ''
  }

  private async tryAutoFillCurrentOrigin(isRetry = false): Promise<void> {
    if (this.isLocalHtml || !this.credentialBridge || !this.pluginId || !this.hasLiveWebContents()) return
    const origin = this.getLiveHttpOrigin()
    if (!origin) return
    const liveUrl = this.webContents!.getURL()
    const fillKey = `${origin}|${liveUrl}`
    if (!isRetry && this.lastAutoFilledKey === fillKey) return
    const cred = this.credentialBridge.findAutoFill(this.pluginId, origin)
    if (!cred) return
    const res = await this.fillCredentialsDetailed(cred.username, cred.password, origin, true)
    if (res.ok || res.reason === 'already-filled' || res.reason === 'user-typed') {
      this.lastAutoFilledKey = fillKey
    }
  }

  async fillCredentialsDetailed(
    username: string,
    password: string,
    expectedOrigin: string,
    onlyIfEmpty = false
  ): Promise<{
    ok: boolean
    reason?: 'origin-mismatch' | 'no-password-field' | 'write-failed' | 'already-filled' | 'user-typed'
  }> {
    if (this.isLocalHtml || !this.hasLiveWebContents()) {
      return { ok: false, reason: 'no-password-field' }
    }
    const liveOrigin = this.getLiveHttpOrigin()
    if (!liveOrigin || liveOrigin !== expectedOrigin.toLowerCase()) {
      return { ok: false, reason: 'origin-mismatch' }
    }
    if (!onlyIfEmpty) {
      try {
        this.webContents!.focus()
      } catch {
        // ignore
      }
    }
    const script = buildFillCredentialScript(username, password, onlyIfEmpty)
    try {
      const res = (await this.webContents!.executeJavaScriptInIsolatedWorld(
        WEB_TOOL_ISOLATED_WORLD_ID,
        [{ code: script }]
      )) as { filled?: boolean; reason?: string } | null
      if (res?.filled) return { ok: true }
      if (res?.reason === 'already-filled' || res?.reason === 'user-typed' || res?.reason === 'write-failed') {
        return { ok: false, reason: res.reason }
      }
      return { ok: false, reason: 'no-password-field' }
    } catch {
      return { ok: false, reason: 'write-failed' }
    }
  }

  async fillCredentials(
    username: string,
    password: string,
    expectedOrigin: string,
    onlyIfEmpty = false
  ): Promise<boolean> {
    const res = await this.fillCredentialsDetailed(username, password, expectedOrigin, onlyIfEmpty)
    return res.ok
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
      const username = String(res?.username ?? '').trim()
      const password = String(res?.password ?? '')
      return { origin, username, password }
    } catch {
      return { origin, username: '', password: '' }
    }
  }

  private scheduleSubmittedCredentialCheck(delayMs: number): void {
    if (this.isLocalHtml || !this.credentialBridge || !this.pluginId) return
    if (this.captureCheckTimer) clearTimeout(this.captureCheckTimer)
    for (const timer of this.captureFollowUpTimers) clearTimeout(timer)
    this.captureFollowUpTimers = []
    this.captureCheckTimer = setTimeout(() => {
      this.captureCheckTimer = null
      void this.pollSubmittedCredential()
    }, delayMs)
    // Follow-up checks catch async SPA login requests where submit finishes after 30ms
    for (const extra of [280, 900]) {
      this.captureFollowUpTimers.push(
        setTimeout(() => {
          void this.pollSubmittedCredential()
        }, extra)
      )
    }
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
      if (!captured?.password) return
      const username = String(captured.username ?? '').trim()
      const password = captured.password
      this.lastTypedCredential = { origin, username, password, updatedAt: Date.now() }
      this.emitPendingCredentialIfUnmatched(origin, username, password)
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

  private emitFindCommand(command: WebToolFindCommand): void {
    if (this.destroyed || this.owner.isDestroyed()) return
    this.owner.webContents.send('web-tool:find-command', command)
  }

  private emitContextAction(action: WebToolContextAction, focusOwner = false): void {
    if (this.destroyed || this.owner.isDestroyed()) return
    if (focusOwner) {
      try {
        this.owner.webContents.focus()
      } catch {
        // ignore
      }
    }
    this.owner.webContents.send('web-tool:context-action', action)
  }

  private normalizeImageBufferForOcr(buf: Buffer, contentType: string): string | null {
    if (buf.length === 0 || buf.length > 10 * 1024 * 1024) return null
    if (contentType === 'image/png' || contentType === 'image/jpeg') {
      return `data:${contentType};base64,${buf.toString('base64')}`
    }
    if (contentType === 'image/jpg') {
      return `data:image/jpeg;base64,${buf.toString('base64')}`
    }
    try {
      const img = nativeImage.createFromBuffer(buf)
      if (img.isEmpty()) return null
      const png = img.toPNG()
      if (png.length > 0 && png.length <= 10 * 1024 * 1024) {
        return `data:image/png;base64,${png.toString('base64')}`
      }
      const jpg = img.toJPEG(92)
      if (jpg.length > 0 && jpg.length <= 10 * 1024 * 1024) {
        return `data:image/jpeg;base64,${jpg.toString('base64')}`
      }
    } catch {
      // fall through
    }
    return null
  }

  private async fetchImageAsDataUrl(srcUrl: string): Promise<string | null> {
    if (!srcUrl || !this.hasLiveWebContents()) return null
    if (srcUrl.startsWith('data:image/')) {
      const m = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(srcUrl)
      if (!m) return null
      const mime = m[1].toLowerCase()
      if (mime === 'image/png' || mime === 'image/jpeg') {
        return srcUrl.length <= 14_000_000 ? srcUrl : null
      }
      try {
        return this.normalizeImageBufferForOcr(Buffer.from(m[2], 'base64'), mime)
      } catch {
        return null
      }
    }
    const isLocalProtocol =
      srcUrl.startsWith(`${LOCAL_WEB_SCHEME}://`) || srcUrl.startsWith('blob:')
    if (!isWebsiteUrl(srcUrl) && !isLocalProtocol) return null
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8000)
    try {
      const response = await this.webContents!.session.fetch(srcUrl, {
        signal: controller.signal
      })
      if (!response.ok) return null
      const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
      if (!contentType.startsWith('image/')) return null
      const buf = Buffer.from(await response.arrayBuffer())
      return this.normalizeImageBufferForOcr(buf, contentType)
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  private showContextMenu(params: Electron.ContextMenuParams): void {
    if (this.destroyed || this.owner.isDestroyed() || !this.hasLiveWebContents()) return
    const wc = this.webContents!
    const pageInfo = this.getPageInfo()
    const selectedText = String(params.selectionText ?? '').trim()
    const linkUrl = String(params.linkURL ?? '').trim()
    const hasHttpLink = isWebsiteUrl(linkUrl)
    const isImage = params.mediaType === 'image'
    const imageSrc = String(params.srcURL ?? '').trim()
    const template: MenuItemConstructorOptions[] = []

    if (selectedText) {
      const shortFind = normalizeSelectionForFind(selectedText)
      const findPreview = shortFind.length > 18 ? `${shortFind.slice(0, 18)}…` : shortFind
      template.push(
        {
          label: '摘录到当前笔记',
          click: () =>
            this.emitContextAction({
              action: 'insert-selection',
              text: selectedText,
              url: pageInfo.url,
              title: pageInfo.title
            })
        },
        {
          label: '剪藏选中区域为 Markdown',
          click: () => this.emitContextAction({ action: 'clip-page', mode: 'selection' }, true)
        }
      )
      if (shortFind) {
        template.push({
          label: `页内搜索「${findPreview}」`,
          click: () => {
            try {
              this.owner.webContents.focus()
            } catch {
              // ignore
            }
            this.emitFindCommand({ action: 'open', initialQuery: shortFind })
          }
        })
      }
      template.push(
        { type: 'separator' },
        {
          label: '发给 AI 助手解释 / 总结',
          click: () =>
            this.emitContextAction({
              action: 'send-to-ai',
              text: selectedText,
              url: pageInfo.url,
              title: pageInfo.title
            })
        },
        {
          label: '发送到内置工具',
          submenu: [
            {
              label: 'JSON 工作台（格式化 / 解析）',
              click: () =>
                this.emitContextAction({
                  action: 'send-to-plugin',
                  targetPluginId: 'builtin.json-workbench',
                  text: selectedText,
                  url: pageInfo.url,
                  title: pageInfo.title
                })
            },
            {
              label: 'SQL 工作台（格式化 / 分析）',
              click: () =>
                this.emitContextAction({
                  action: 'send-to-plugin',
                  targetPluginId: 'builtin.sql-workbench',
                  text: selectedText,
                  url: pageInfo.url,
                  title: pageInfo.title
                })
            },
            {
              label: '日志分析器',
              click: () =>
                this.emitContextAction({
                  action: 'send-to-plugin',
                  targetPluginId: 'builtin.log-analyzer',
                  text: selectedText,
                  url: pageInfo.url,
                  title: pageInfo.title
                })
            }
          ]
        },
        { type: 'separator' },
        { label: '复制', role: 'copy' }
      )
      if (params.isEditable) {
        template.push({ label: '剪切', role: 'cut' }, { label: '粘贴', role: 'paste' })
      }
    } else if (params.isEditable) {
      template.push(
        { label: '撤销', role: 'undo' },
        { label: '重做', role: 'redo' },
        { type: 'separator' },
        { label: '剪切', role: 'cut' },
        { label: '复制', role: 'copy' },
        { label: '粘贴', role: 'paste' },
        { label: '全选', role: 'selectAll' }
      )
    }

    if (hasHttpLink) {
      if (template.length > 0) template.push({ type: 'separator' })
      if (!this.isLocalHtml) {
        template.push({
          label: '在当前窗口打开链接',
          click: () => {
            this.loadWebsite(linkUrl)
          }
        })
      }
      template.push(
        {
          label: '在外部浏览器打开链接',
          click: () => {
            void shell.openExternal(linkUrl).catch(() => undefined)
          }
        },
        {
          label: '复制链接地址',
          click: () => {
            void writeSystemClipboardText(linkUrl)
          }
        }
      )
      if (!this.isLocalHtml) {
        template.push({
          label: '收藏链接为子书签',
          click: () =>
            this.emitContextAction(
              {
                action: 'add-bookmark',
                url: linkUrl,
                title: String(params.linkText ?? '').trim() || linkUrl
              },
              true
            )
        })
      }
    }

    if (isImage) {
      if (template.length > 0) template.push({ type: 'separator' })
      template.push({
        label: '复制图片',
        click: () => {
          try {
            wc.copyImageAt(params.x, params.y)
          } catch {
            // ignore
          }
        }
      })
      if (imageSrc) {
        template.push(
          {
            label: '复制图片地址',
            click: () => {
              void writeSystemClipboardText(imageSrc)
            }
          },
          {
            label: '用 OCR 识别图片文字',
            click: () => {
              void this.fetchImageAsDataUrl(imageSrc).then((dataUrl) => {
                if (dataUrl) {
                  this.emitContextAction({ action: 'ocr-image', dataUrl, srcUrl: imageSrc })
                }
              })
            }
          }
        )
      }
    }

    if (template.length > 0) template.push({ type: 'separator' })
    template.push(
      { label: '返回上一页', enabled: this.canGoBack(), click: () => this.goBack() },
      { label: '前进下一页', enabled: this.canGoForward(), click: () => this.goForward() },
      { label: '重新加载', click: () => this.reload() },
      { type: 'separator' },
      {
        label: '页内搜索',
        click: () => void this.triggerFindOpenFromPage()
      },
      {
        label: '剪藏本页正文为 Markdown',
        click: () => this.emitContextAction({ action: 'clip-page', mode: 'article' }, true)
      }
    )
    if (!this.isLocalHtml && isWebsiteUrl(pageInfo.url)) {
      template.push({
        label: '收藏当前页为子书签',
        click: () =>
          this.emitContextAction(
            {
              action: 'add-bookmark',
              url: pageInfo.url,
              title: pageInfo.title || pageInfo.url
            },
            true
          )
      })
    }
    template.push(
      {
        label: `页面缩放（${formatZoomPercent(this.zoomFactor)}）`,
        submenu: [
          { label: '放大', click: () => this.stepZoom('in') },
          { label: '缩小', click: () => this.stepZoom('out') },
          { label: '重置为 100%', enabled: Math.abs(this.zoomFactor - 1) > 0.005, click: () => this.stepZoom('reset') }
        ]
      },
      {
        label: '在外部浏览器打开',
        click: () => void this.openExternal()
      }
    )

    try {
      const menu = Menu.buildFromTemplate(template)
      menu.popup({ window: this.owner })
    } catch {
      // ignore if owner window was closed mid-click
    }
  }

  async extractClipHtml(mode: 'selection' | 'article'): Promise<{
    ok: boolean
    mode: 'selection' | 'article'
    hasSelection: boolean
    truncated: boolean
    title: string
    url: string
    html: string
    error?: string
  }> {
    const info = this.getPageInfo()
    if (!this.hasLiveWebContents()) {
      return {
        ok: false,
        mode,
        hasSelection: false,
        truncated: false,
        title: info.title,
        url: info.url,
        html: '',
        error: '网页视图不可用，请重新加载后再试'
      }
    }
    try {
      const res = (await this.webContents!.executeJavaScriptInIsolatedWorld(
        WEB_TOOL_ISOLATED_WORLD_ID,
        [{ code: buildExtractClipHtmlScript(mode) }]
      )) as {
        ok?: boolean
        mode?: 'selection' | 'article'
        hasSelection?: boolean
        truncated?: boolean
        title?: string
        url?: string
        html?: string
        error?: string
      } | null
      return {
        ok: Boolean(res?.ok),
        mode: res?.mode === 'selection' ? 'selection' : 'article',
        hasSelection: Boolean(res?.hasSelection),
        truncated: Boolean(res?.truncated),
        title: String(res?.title || info.title || ''),
        url: this.toPublicUrl(String(res?.url || '')) ?? info.url,
        html: String(res?.html || ''),
        error: res?.error
      }
    } catch {
      return {
        ok: false,
        mode,
        hasSelection: false,
        truncated: false,
        title: info.title,
        url: info.url,
        html: '',
        error: '提取当前网页正文失败，请等待页面加载完成后重试'
      }
    }
  }

  private scheduleFindPageChangedNotify(delayMs: number): void {
    if (this.findPageNotifyTimer) clearTimeout(this.findPageNotifyTimer)
    this.findPageNotifyTimer = setTimeout(() => {
      this.findPageNotifyTimer = null
      if (!this.destroyed && this.findQueryActive) {
        this.emitFindCommand({ action: 'page-changed' })
      }
    }, delayMs)
  }

  private stopFindDomWatcher(): void {
    if (this.findDomPollTimer) {
      clearInterval(this.findDomPollTimer)
      this.findDomPollTimer = null
    }
  }

  private ensureFindDomWatcher(): void {
    if (this.findDomPollTimer || this.destroyed) return
    this.findDomPollTimer = setInterval(() => {
      if (
        this.destroyed ||
        !this.findQueryActive ||
        !this.lastFindOptions ||
        !this.showPage ||
        this.state.status !== 'ready' ||
        this.findActiveEngine === 'native' ||
        this.findRescanInFlight ||
        !this.hasLiveWebContents()
      ) {
        return
      }
      this.findRescanInFlight = true
      void this.webContents!
        .executeJavaScriptInIsolatedWorld(WEB_TOOL_ISOLATED_WORLD_ID, [
          { code: buildCheckFindDirtyScript() }
        ])
        .then(async (probe) => {
          const info = probe as { hasState?: boolean; dirty?: boolean } | null
          if (
            this.destroyed ||
            !this.findQueryActive ||
            !this.lastFindOptions ||
            (!info?.dirty && info?.hasState !== false)
          ) {
            return
          }
          const fresh = await this.findInPageSmart(this.lastFindOptions, { silent: true })
          if (!this.destroyed && this.findQueryActive && !fresh.error) {
            this.emitFindCommand({ action: 'results-updated', result: fresh })
          }
        })
        .catch(() => undefined)
        .finally(() => {
          this.findRescanInFlight = false
        })
    }, 550)
  }

  private cancelPendingNativeFind(): void {
    if (!this.nativeFindPending) return
    const pending = this.nativeFindPending
    this.nativeFindPending = null
    clearTimeout(pending.timer)
    pending.resolve({ activeMatchOrdinal: 0, matches: 0 })
  }

  private async runNativeFind(
    text: string,
    options: { forward: boolean; findNext: boolean; matchCase: boolean }
  ): Promise<{ activeMatchOrdinal: number; matches: number }> {
    if (!this.hasLiveWebContents() || !text) {
      return { activeMatchOrdinal: 0, matches: 0 }
    }
    this.cancelPendingNativeFind()
    const wc = this.webContents!
    return new Promise((resolve) => {
      try {
        const requestId = wc.findInPage(text, options)
        const timer = setTimeout(() => {
          if (this.nativeFindPending?.requestId === requestId) {
            this.nativeFindPending = null
            resolve({ activeMatchOrdinal: 0, matches: 0 })
          }
        }, 650)
        this.nativeFindPending = { requestId, resolve, timer }
      } catch {
        resolve({ activeMatchOrdinal: 0, matches: 0 })
      }
    })
  }

  private async ensureFindHighlightCss(): Promise<void> {
    if (!this.hasLiveWebContents() || this.findCssKey) return
    try {
      this.findCssKey = await this.webContents!.insertCSS(WEB_TOOL_FIND_HIGHLIGHT_CSS, {
        cssOrigin: 'author'
      })
    } catch {
      this.findCssKey = null
    }
  }

  async readSelectionForFind(): Promise<string> {
    if (!this.hasLiveWebContents()) return ''
    try {
      const raw = await this.webContents!.executeJavaScriptInIsolatedWorld(
        WEB_TOOL_ISOLATED_WORLD_ID,
        [{ code: buildReadSelectionForFindScript() }]
      )
      return normalizeSelectionForFind(typeof raw === 'string' ? raw : '')
    } catch {
      return ''
    }
  }

  private installFindKeyDelegationHook(): void {
    if (!this.hasLiveWebContents()) return
    void this.webContents!
      .executeJavaScriptInIsolatedWorld(WEB_TOOL_ISOLATED_WORLD_ID, [
        { code: buildInstallFindKeyDelegationHookScript() }
      ])
      .catch(() => undefined)
  }

  private scheduleFindKeyFallback(): void {
    if (this.findKeyFallbackTimer) {
      clearTimeout(this.findKeyFallbackTimer)
      this.findKeyFallbackTimer = null
    }
    this.findKeyFallbackTimer = setTimeout(() => {
      this.findKeyFallbackTimer = null
      if (this.destroyed || this.owner.isDestroyed() || !this.hasLiveWebContents()) return
      void this.webContents!
        .executeJavaScriptInIsolatedWorld(WEB_TOOL_ISOLATED_WORLD_ID, [
          { code: buildConsumeFindKeyOutcomeScript(320) }
        ])
        .then((res) => {
          if (this.destroyed || this.owner.isDestroyed()) return
          const outcome = res as {
            seen?: boolean
            prevented?: boolean
            widgetOpened?: boolean
          } | null
          if (outcome?.seen && (outcome.prevented || outcome.widgetOpened)) {
            // The webpage itself handled Cmd/Ctrl+F (e.g. Nacos Monaco Editor Find widget).
            return
          }
          void this.triggerFindOpenFromPage()
        })
        .catch(() => {
          if (!this.destroyed && !this.owner.isDestroyed()) {
            void this.triggerFindOpenFromPage()
          }
        })
    }, 38)
  }

  private async triggerFindOpenFromPage(): Promise<void> {
    if (this.destroyed || this.owner.isDestroyed()) return
    const initialQuery = await this.readSelectionForFind()
    if (this.destroyed || this.owner.isDestroyed()) return
    // Move Chromium keyboard focus from child WebContentsView back to owner BrowserWindow
    // so the React Find input receives focus deterministically on the first Cmd/Ctrl+F press.
    try {
      this.owner.webContents.focus()
    } catch {
      // ignore
    }
    this.emitFindCommand({
      action: 'open',
      initialQuery: initialQuery || undefined
    })
  }

  focusPage(): boolean {
    if (!this.hasLiveWebContents()) return false
    try {
      this.webContents!.focus()
      return true
    } catch {
      return false
    }
  }

  async findInPageSmart(
    options: WebToolFindOptions,
    internal?: { silent?: boolean; stepDelta?: number; termFilter?: number | null }
  ): Promise<WebToolFindResult> {
    const rawQuery = typeof options?.query === 'string' ? options.query : ''
    const plan = compileWebToolFindPlan({ ...options, query: rawQuery })
    if (!plan.ok) {
      await this.clearFindInPage()
      return {
        query: rawQuery,
        total: 0,
        activeIndex: -1,
        engine: 'dom',
        error: plan.error,
        termStats: [],
        items: []
      }
    }
    if (plan.empty) {
      await this.clearFindInPage()
      return {
        query: rawQuery,
        total: 0,
        activeIndex: -1,
        engine: 'dom',
        termStats: [],
        items: []
      }
    }
    if (!this.hasLiveWebContents()) {
      return {
        query: rawQuery,
        total: 0,
        activeIndex: -1,
        engine: 'dom',
        termStats: [],
        items: []
      }
    }

    const wc = this.webContents!
    const gen = ++this.findGeneration
    this.cancelPendingNativeFind()
    try {
      wc.stopFindInPage('clearSelection')
    } catch {
      // ignore
    }
    await this.ensureFindHighlightCss()
    if (this.destroyed || gen !== this.findGeneration) {
      return {
        query: rawQuery,
        total: 0,
        activeIndex: -1,
        engine: 'dom',
        termStats: [],
        items: []
      }
    }

    const isSilent = Boolean(internal?.silent || options?.silent)
    const prevUnifiedActive = this.findUnifiedActiveIndex

    // Phase 1: Scan full in-memory text models of virtualized code editors (Monaco / CodeMirror / Ace)
    // in Main World before the DOM scan so off-screen virtualized lines are indexed without duplicates.
    let veResult: VirtualEditorFindResult | null = null
    try {
      const veScript = buildExecuteVirtualEditorFindScript({
        query: rawQuery,
        patterns: plan.patterns
      })
      const rawVe = (await wc.executeJavaScript(veScript, false)) as VirtualEditorFindResult | null
      if (rawVe && typeof rawVe.total === 'number') {
        veResult = rawVe
      }
    } catch {
      veResult = null
    }
    if (this.destroyed || gen !== this.findGeneration) {
      return {
        query: rawQuery,
        total: 0,
        activeIndex: -1,
        engine: 'dom',
        termStats: [],
        items: []
      }
    }

    // Phase 2: Scan regular visible DOM & form controls in Isolated World (skips ve-indexed editors).
    let domResult: (WebToolFindResult & { hasNativeFallbackSurface?: boolean; termIndices?: number[] }) | null = null
    try {
      const script = buildExecuteFindScript({
        query: rawQuery,
        patterns: plan.patterns,
        silent: isSilent,
        stepDelta: internal?.stepDelta,
        termFilter: internal?.termFilter
      })
      domResult = (await wc.executeJavaScriptInIsolatedWorld(WEB_TOOL_ISOLATED_WORLD_ID, [
        { code: script }
      ])) as (WebToolFindResult & { hasNativeFallbackSurface?: boolean; termIndices?: number[] }) | null
    } catch {
      domResult = null
    }
    if (this.destroyed || gen !== this.findGeneration) {
      return {
        query: rawQuery,
        total: 0,
        activeIndex: -1,
        engine: 'dom',
        termStats: [],
        items: []
      }
    }

    const domTotal = domResult?.total ?? 0
    const veTotal = veResult?.total ?? 0
    const combinedTotal = domTotal + veTotal
    const mergedTermStats = plan.patterns.map((p, idx) => ({
      term: p.term,
      termIndex: p.termIndex,
      count:
        (domResult?.termStats?.[idx]?.count ?? 0) +
        (veResult?.termStats?.[idx]?.count ?? 0)
    }))
    const domItems = domResult?.items ?? []
    const remainingListCap = Math.max(0, WEB_TOOL_FIND_MAX_LIST_ITEMS - domItems.length)
    const veItems = (veResult?.items ?? []).slice(0, remainingListCap).map((item) => ({
      index: domTotal + item.localIndex,
      termIndex: item.termIndex,
      matchedText: item.matchedText,
      beforeText: item.beforeText,
      afterText: item.afterText,
      lineText: item.lineText,
      heading: item.heading,
      yRatio: item.yRatio
    }))
    const mergedItems = [...domItems, ...veItems]

    let unifiedActive = -1
    if (combinedTotal > 0) {
      if (isSilent && prevUnifiedActive >= domTotal && prevUnifiedActive < combinedTotal) {
        unifiedActive = prevUnifiedActive
      } else if (domTotal > 0 && domResult && domResult.activeIndex >= 0) {
        unifiedActive = domResult.activeIndex
      } else if (veTotal > 0) {
        unifiedActive = domTotal
      }
    }

    if (unifiedActive >= domTotal && veTotal > 0) {
      if (domTotal > 0) {
        try {
          await wc.executeJavaScriptInIsolatedWorld(WEB_TOOL_ISOLATED_WORLD_ID, [
            { code: buildJumpFindScript({ mode: 'clear-active' }) }
          ])
        } catch {
          // ignore
        }
      }
      try {
        await wc.executeJavaScript(
          buildJumpVirtualEditorFindScript(unifiedActive - domTotal, !isSilent),
          false
        )
      } catch {
        // ignore
      }
    }

    const cleanDomResult: WebToolFindResult | null =
      domResult || veResult
        ? {
            query: rawQuery,
            total: combinedTotal,
            activeIndex: unifiedActive,
            engine: 'dom',
            truncated: Boolean(domResult?.truncated || veResult?.truncated),
            error: domResult?.error,
            termStats: mergedTermStats,
            items: mergedItems
          }
        : null
    const canTryNative = Boolean(
      plan.canFallbackNative &&
        plan.nativeQuery &&
        !isSilent &&
        veTotal === 0 &&
        (!domResult || domResult.hasNativeFallbackSurface)
    )

    if (cleanDomResult && (cleanDomResult.total > 0 || !canTryNative)) {
      this.findQueryActive = true
      this.findActiveEngine = cleanDomResult.total > 0 ? 'dom' : 'none'
      this.findDomTotal = domTotal
      this.findVeTotal = veTotal
      this.findDomTermIndices = domResult?.termIndices ?? []
      this.findVeTermIndices = veResult?.termIndices ?? []
      this.findUnifiedActiveIndex = unifiedActive
      this.lastFindOptions = { ...options, query: rawQuery, silent: undefined }
      this.ensureFindDomWatcher()
      return cleanDomResult
    }

    // Fallback to Chromium native findInPage ONLY for cross-origin iframes or built-in PDF viewer
    // (never on normal HTML/SPA pages, where native findInPage scrolls overflow:hidden app headers off-screen!).
    if (canTryNative && plan.nativeQuery) {
      const nativeRes = await this.runNativeFind(plan.nativeQuery, {
        forward: true,
        findNext: true,
        matchCase: plan.matchCase
      })
      if (this.destroyed || gen !== this.findGeneration) {
        return {
          query: rawQuery,
          total: 0,
          activeIndex: -1,
          engine: 'native',
          termStats: [],
          items: []
        }
      }
      if (nativeRes.matches > 0) {
        this.findQueryActive = true
        this.findActiveEngine = 'native'
        this.lastFindOptions = { ...options, query: rawQuery, silent: undefined }
        this.stopFindDomWatcher()
        return {
          query: rawQuery,
          total: nativeRes.matches,
          activeIndex: Math.max(0, nativeRes.activeMatchOrdinal - 1),
          engine: 'native',
          termStats: [{ term: plan.nativeQuery, termIndex: 0, count: nativeRes.matches }],
          items: []
        }
      }
    }

    this.findQueryActive = true
    this.findActiveEngine = 'none'
    this.lastFindOptions = { ...options, query: rawQuery, silent: undefined }
    this.ensureFindDomWatcher()
    return (
      cleanDomResult ?? {
        query: rawQuery,
        total: 0,
        activeIndex: -1,
        engine: 'dom',
        termStats: plan.patterns.map((p) => ({ term: p.term, termIndex: p.termIndex, count: 0 })),
        items: []
      }
    )
  }

  async stepFindMatch(params: {
    mode: 'index' | 'step'
    index?: number
    delta?: number
    termFilter?: number | null
  }): Promise<{
    activeIndex: number
    total: number
    engine: 'dom' | 'native'
    rescanned?: WebToolFindResult
  }> {
    if (!this.hasLiveWebContents() || (!this.findQueryActive && this.findActiveEngine === 'none')) {
      return { activeIndex: -1, total: 0, engine: 'dom' }
    }

    if (this.findActiveEngine === 'none' && this.lastFindOptions) {
      const fresh = await this.findInPageSmart(this.lastFindOptions)
      return {
        activeIndex: fresh.activeIndex,
        total: fresh.total,
        engine: fresh.engine,
        rescanned: fresh
      }
    }

    if (this.findActiveEngine === 'native' && this.lastFindOptions) {
      const plan = compileWebToolFindPlan(this.lastFindOptions)
      if (!plan.ok || plan.empty || !plan.nativeQuery) {
        return { activeIndex: -1, total: 0, engine: 'native' }
      }
      const forward = (params.delta ?? 1) >= 0
      const nativeRes = await this.runNativeFind(plan.nativeQuery, {
        forward,
        findNext: false,
        matchCase: plan.matchCase
      })
      return {
        activeIndex: nativeRes.matches > 0 ? Math.max(0, nativeRes.activeMatchOrdinal - 1) : -1,
        total: nativeRes.matches,
        engine: 'native'
      }
    }

    if (this.findVeTotal > 0) {
      const combinedTotal = this.findDomTotal + this.findVeTotal
      if (combinedTotal <= 0) {
        return { activeIndex: -1, total: 0, engine: 'dom' }
      }
      const termFilter = typeof params.termFilter === 'number' ? params.termFilter : null
      let targetIndex = this.findUnifiedActiveIndex
      if (params.mode === 'index' && typeof params.index === 'number') {
        targetIndex = Math.max(0, Math.min(combinedTotal - 1, Math.floor(params.index)))
      } else {
        const step = (params.delta ?? 1) < 0 ? -1 : 1
        if (termFilter !== null) {
          const allTerms = [...this.findDomTermIndices, ...this.findVeTermIndices]
          const allowed: number[] = []
          for (let i = 0; i < combinedTotal; i++) {
            if (allTerms[i] === termFilter) allowed.push(i)
          }
          if (allowed.length === 0) {
            return { activeIndex: this.findUnifiedActiveIndex, total: combinedTotal, engine: 'dom' }
          }
          const pos = allowed.indexOf(this.findUnifiedActiveIndex)
          if (pos === -1) {
            const after = allowed.find((idx) => idx > this.findUnifiedActiveIndex)
            targetIndex = step > 0 ? (after ?? allowed[0]) : allowed[allowed.length - 1]
          } else {
            targetIndex = allowed[(pos + step + allowed.length) % allowed.length]
          }
        } else {
          const base = this.findUnifiedActiveIndex < 0 ? (step > 0 ? -1 : 0) : this.findUnifiedActiveIndex
          targetIndex = (base + step + combinedTotal) % combinedTotal
        }
      }

      const wc = this.webContents!
      if (targetIndex < this.findDomTotal) {
        try {
          await wc.executeJavaScript(buildJumpVirtualEditorFindScript(-1, false), false)
        } catch {
          // ignore
        }
        try {
          const domRes = (await wc.executeJavaScriptInIsolatedWorld(
            WEB_TOOL_ISOLATED_WORLD_ID,
            [{ code: buildJumpFindScript({ mode: 'index', index: targetIndex }) }]
          )) as { ok?: boolean; stale?: boolean; activeIndex?: number } | null
          if (domRes?.stale && this.lastFindOptions) {
            const fresh = await this.findInPageSmart(this.lastFindOptions)
            return { activeIndex: fresh.activeIndex, total: fresh.total, engine: fresh.engine, rescanned: fresh }
          }
        } catch {
          // ignore
        }
      } else {
        if (this.findDomTotal > 0) {
          try {
            await wc.executeJavaScriptInIsolatedWorld(
              WEB_TOOL_ISOLATED_WORLD_ID,
              [{ code: buildJumpFindScript({ mode: 'clear-active' }) }]
            )
          } catch {
            // ignore
          }
        }
        try {
          await wc.executeJavaScript(
            buildJumpVirtualEditorFindScript(targetIndex - this.findDomTotal, true),
            false
          )
        } catch {
          // ignore
        }
      }
      this.findUnifiedActiveIndex = targetIndex
      return { activeIndex: targetIndex, total: combinedTotal, engine: 'dom' }
    }

    try {
      const script = buildJumpFindScript(params)
      const res = (await this.webContents!.executeJavaScriptInIsolatedWorld(
        WEB_TOOL_ISOLATED_WORLD_ID,
        [{ code: script }]
      )) as { ok?: boolean; stale?: boolean; dirty?: boolean; activeIndex?: number; total?: number } | null

      if (res?.ok && !res.stale) {
        return {
          activeIndex: typeof res.activeIndex === 'number' ? res.activeIndex : -1,
          total: typeof res.total === 'number' ? res.total : 0,
          engine: 'dom'
        }
      }
      if (res?.stale && this.lastFindOptions) {
        const fresh = await this.findInPageSmart(this.lastFindOptions, {
          stepDelta: params.mode === 'step' ? (params.delta ?? 1) : 0,
          termFilter: params.termFilter ?? null
        })
        if (params.mode === 'index' && typeof params.index === 'number' && fresh.total > 0) {
          const targetIdx = Math.max(0, Math.min(fresh.total - 1, Math.floor(params.index)))
          const jumpAfter = (await this.webContents!.executeJavaScriptInIsolatedWorld(
            WEB_TOOL_ISOLATED_WORLD_ID,
            [{ code: buildJumpFindScript({ mode: 'index', index: targetIdx }) }]
          )) as { activeIndex?: number } | null
          if (typeof jumpAfter?.activeIndex === 'number') {
            fresh.activeIndex = jumpAfter.activeIndex
          }
        }
        return {
          activeIndex: fresh.activeIndex,
          total: fresh.total,
          engine: fresh.engine,
          rescanned: fresh
        }
      }
    } catch {
      // ignore
    }
    return { activeIndex: -1, total: 0, engine: 'dom' }
  }

  async clearFindInPage(): Promise<boolean> {
    this.findGeneration += 1
    this.findQueryActive = false
    this.findActiveEngine = 'none'
    this.findDomTotal = 0
    this.findVeTotal = 0
    this.findDomTermIndices = []
    this.findVeTermIndices = []
    this.findUnifiedActiveIndex = -1
    this.lastFindOptions = null
    this.stopFindDomWatcher()
    this.cancelPendingNativeFind()
    if (this.findPageNotifyTimer) {
      clearTimeout(this.findPageNotifyTimer)
      this.findPageNotifyTimer = null
    }
    if (!this.hasLiveWebContents()) return false
    const wc = this.webContents!
    try {
      wc.stopFindInPage('clearSelection')
    } catch {
      // ignore
    }
    try {
      await wc.executeJavaScript(buildClearVirtualEditorFindScript(), false)
    } catch {
      // ignore
    }
    try {
      await wc.executeJavaScriptInIsolatedWorld(WEB_TOOL_ISOLATED_WORLD_ID, [
        { code: buildClearFindScript() }
      ])
    } catch {
      // ignore
    }
    if (this.findCssKey) {
      const cssKey = this.findCssKey
      this.findCssKey = null
      try {
        await wc.removeInsertedCSS(cssKey)
      } catch {
        // ignore
      }
    }
    return true
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.clearCredentialTimers()
    this.stopFindDomWatcher()
    this.cancelPendingNativeFind()
    if (this.findPageNotifyTimer) {
      clearTimeout(this.findPageNotifyTimer)
      this.findPageNotifyTimer = null
    }
    if (this.findKeyFallbackTimer) {
      clearTimeout(this.findKeyFallbackTimer)
      this.findKeyFallbackTimer = null
    }
    this.findQueryActive = false
    this.findActiveEngine = 'none'
    this.findDomTotal = 0
    this.findVeTotal = 0
    this.findDomTermIndices = []
    this.findVeTermIndices = []
    this.findUnifiedActiveIndex = -1
    this.lastFindOptions = null
    this.findCssKey = null
    this.pendingCredential = null
    this.lastTypedCredential = null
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
    const enriched: WebToolPageState = {
      ...state,
      canGoBack: state.canGoBack ?? this.canGoBack(),
      canGoForward: state.canGoForward ?? this.canGoForward(),
      zoomFactor: state.zoomFactor ?? this.zoomFactor
    }
    this.state = enriched
    this.applyVisibility()
    if (!this.owner.isDestroyed()) this.owner.webContents.send('web-tool:state', enriched)
  }
}

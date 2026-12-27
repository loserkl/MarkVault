import http from 'node:http'
import https from 'node:https'
import {
  compareSemver,
  normalizeSemver,
  type AppUpdateManifest,
  type AppUpdateStatus
} from '../../shared/updateTypes'
import {
  CURRENT_RUNTIME_ABI,
  UPDATE_MANIFEST_FILENAME,
  UPDATE_PUBLIC_KEY_PEM
} from '../../shared/updateConfig'
import {
  installVerifiedHotBundle,
  readHotUpdateState,
  rollbackToBuiltin,
  verifyBundleSignature
} from './hotUpdateState'
import { networkGuard } from './networkGuard'

const MAX_REDIRECTS = 5
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 60_000
const MAX_MANIFEST_BYTES = 512 * 1024
const MAX_HOT_BUNDLE_BYTES = 48 * 1024 * 1024

export interface UpdateHttpFetcher {
  fetchBuffer(
    url: string,
    options?: {
      timeoutMs?: number
      maxBytes?: number
      onProgress?: (downloadedBytes: number, totalBytes?: number) => void
    }
  ): Promise<Buffer>
}

function defaultFetchBuffer(
  initialUrl: string,
  options?: {
    timeoutMs?: number
    maxBytes?: number
    onProgress?: (downloadedBytes: number, totalBytes?: number) => void
  }
): Promise<Buffer> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  const maxBytes = options?.maxBytes ?? MAX_HOT_BUNDLE_BYTES

  const run = (targetUrl: string, redirectsLeft: number): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      let parsed: URL
      try {
        parsed = new URL(targetUrl)
      } catch {
        reject(new Error(`无效的更新地址: ${targetUrl}`))
        return
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        reject(new Error(`不支持的更新协议: ${parsed.protocol}`))
        return
      }
      try {
        networkGuard.assertAllowed({ source: 'updater', method: 'GET', url: parsed.href })
      } catch (err) {
        reject(err)
        return
      }

      const client = parsed.protocol === 'https:' ? https : http
      const req = client.get(
        parsed,
        {
          headers: {
            'User-Agent': 'MarkVault-Updater/1.0',
            Accept: 'application/json, application/octet-stream, */*',
            'Cache-Control': 'no-cache, no-store',
            Pragma: 'no-cache'
          },
          timeout: timeoutMs
        },
        (res) => {
          const status = res.statusCode ?? 0
          if (status >= 300 && status < 400 && res.headers.location) {
            res.resume()
            if (redirectsLeft <= 0) {
              networkGuard.record({
                source: 'updater',
                method: 'GET',
                url: parsed.href,
                outcome: 'error',
                statusCode: status,
                detail: '重定向次数过多'
              })
              reject(new Error('更新请求重定向次数过多'))
              return
            }
            let nextUrl: string
            try {
              nextUrl = new URL(res.headers.location, parsed).href
            } catch {
              reject(new Error('更新源返回了无效的重定向地址'))
              return
            }
            void run(nextUrl, redirectsLeft - 1).then(resolve, reject)
            return
          }
          if (status < 200 || status >= 300) {
            res.resume()
            networkGuard.record({
              source: 'updater',
              method: 'GET',
              url: parsed.href,
              outcome: 'allowed',
              statusCode: status,
              detail: `HTTP ${status}`
            })
            if (status === 404 && parsed.pathname.endsWith('/releases/latest')) {
              reject(new Error('当前更新源尚未发布任何在线版本 (HTTP 404)'))
              return
            }
            reject(new Error(`更新服务器返回状态码 HTTP ${status}`))
            return
          }

          const rawLen = res.headers['content-length']
          const totalBytes = rawLen ? parseInt(rawLen, 10) : undefined
          if (totalBytes && totalBytes > maxBytes) {
            res.destroy()
            reject(new Error(`更新文件体积超出限制 (${totalBytes} 字节)`))
            return
          }

          const chunks: Buffer[] = []
          let downloaded = 0
          res.on('data', (chunk: Buffer) => {
            downloaded += chunk.length
            if (downloaded > maxBytes) {
              res.destroy()
              reject(new Error('更新文件体积超出安全上限'))
              return
            }
            chunks.push(chunk)
            options?.onProgress?.(downloaded, totalBytes && Number.isFinite(totalBytes) ? totalBytes : undefined)
          })
          res.on('end', () => {
            networkGuard.record({
              source: 'updater',
              method: 'GET',
              url: parsed.href,
              outcome: 'allowed',
              statusCode: status
            })
            resolve(Buffer.concat(chunks))
          })
          res.on('error', (err) => {
            networkGuard.record({
              source: 'updater',
              method: 'GET',
              url: parsed.href,
              outcome: 'error',
              detail: err.message
            })
            reject(err)
          })
        }
      )

      req.on('timeout', () => {
        req.destroy(new Error('请求更新超时，请检查网络连接'))
      })
      req.on('error', (err) => {
        networkGuard.record({
          source: 'updater',
          method: 'GET',
          url: parsed.href,
          outcome: 'error',
          detail: err.message
        })
        reject(err)
      })
    })

  return run(initialUrl, MAX_REDIRECTS)
}

function isDirectManifest(obj: unknown): obj is AppUpdateManifest {
  if (!obj || typeof obj !== 'object') return false
  const rec = obj as Record<string, unknown>
  return rec.schemaVersion === 1 && typeof rec.version === 'string' && typeof rec.runtimeAbi === 'string'
}

interface GiteeReleaseAsset {
  name?: string
  browser_download_url?: string
}

interface GiteeReleasePayload {
  tag_name?: string
  body?: string
  created_at?: string
  assets?: GiteeReleaseAsset[]
}

function pickPlatformInstallerUrl(
  manifest: AppUpdateManifest,
  platform: NodeJS.Platform,
  arch: string
): string | undefined {
  const full = manifest.fullDownloads
  if (!full) return undefined
  if (platform === 'darwin') {
    return arch === 'arm64' ? full.macArm64 ?? full.macX64 : full.macX64 ?? full.macArm64
  }
  if (platform === 'win32') {
    return arch === 'arm64' ? full.winArm64 ?? full.winX64 : full.winX64 ?? full.winArm64
  }
  return full.releasePageUrl
}

export interface HotUpdateServiceDeps {
  updatesDir: string
  currentVersion: string
  builtinVersion: string
  runningHotBundle: boolean
  runtimeAbi?: string
  publicKeyPem?: string
  platform?: NodeJS.Platform
  arch?: string
  getFeedUrl: () => string
  getAutoCheckEnabled: () => boolean
  onStatusChange?: (status: AppUpdateStatus) => void
  fetcher?: UpdateHttpFetcher
}

export class HotUpdateService {
  private readonly deps: HotUpdateServiceDeps
  private readonly runtimeAbi: string
  private readonly fetcher: UpdateHttpFetcher
  private status: AppUpdateStatus
  private latestManifest: AppUpdateManifest | null = null
  private inFlightCheck: Promise<AppUpdateStatus> | null = null
  private inFlightFeedUrl: string | null = null
  private inFlightInstall: Promise<AppUpdateStatus> | null = null

  constructor(deps: HotUpdateServiceDeps) {
    this.deps = deps
    this.runtimeAbi = deps.runtimeAbi ?? CURRENT_RUNTIME_ABI
    this.fetcher = deps.fetcher ?? { fetchBuffer: defaultFetchBuffer }
    const state = readHotUpdateState(deps.updatesDir)
    this.status = {
      phase: 'idle',
      currentVersion: normalizeSemver(deps.currentVersion),
      builtinVersion: normalizeSemver(deps.builtinVersion),
      runningHotBundle: deps.runningHotBundle,
      runtimeAbi: this.runtimeAbi,
      feedUrl: this.resolveFeedUrl(),
      autoCheckEnabled: deps.getAutoCheckEnabled(),
      failedVersions: state.failedVersions
    }
  }

  private resolveFeedUrl(): string {
    return this.deps.getFeedUrl().trim()
  }

  public getStatus(): AppUpdateStatus {
    const feedUrl = this.resolveFeedUrl()
    return {
      ...this.status,
      feedUrl,
      autoCheckEnabled: Boolean(feedUrl && this.deps.getAutoCheckEnabled())
    }
  }

  public refreshStatus(): AppUpdateStatus {
    const feedUrl = this.resolveFeedUrl()
    if (!feedUrl && this.status.phase !== 'ready-to-restart') {
      this.latestManifest = null
      return this.updateStatus({
        phase: 'idle',
        latestVersion: undefined,
        releaseNotes: undefined,
        publishedAt: undefined,
        bundleSizeBytes: undefined,
        downloadedBytes: undefined,
        totalBytes: undefined,
        downloadPercent: undefined,
        fullDownloadUrl: undefined,
        releasePageUrl: undefined,
        fullUpdateReason: undefined,
        canRetryHotUpdate: undefined,
        error: undefined
      })
    }
    return this.updateStatus({})
  }

  private updateStatus(patch: Partial<AppUpdateStatus>): AppUpdateStatus {
    const feedUrl = this.resolveFeedUrl()
    this.status = {
      ...this.status,
      ...patch,
      feedUrl,
      autoCheckEnabled: Boolean(feedUrl && this.deps.getAutoCheckEnabled())
    }
    this.deps.onStatusChange?.(this.getStatus())
    return this.getStatus()
  }

  private async fetchManifest(feedUrl: string): Promise<AppUpdateManifest> {
    const rawBuf = await this.fetcher.fetchBuffer(feedUrl, {
      timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
      maxBytes: MAX_MANIFEST_BYTES
    })
    let parsed: unknown
    try {
      parsed = JSON.parse(rawBuf.toString('utf8'))
    } catch {
      throw new Error('更新链接返回的内容不是有效 JSON')
    }

    // 1. Direct manifest JSON (author-provided HTTP/HTTPS link to markvault-update.json)
    if (isDirectManifest(parsed)) {
      if (parsed.bundle && !/^https?:\/\//i.test(parsed.bundle.url || '')) {
        const relTarget = (parsed.bundle.url || parsed.bundle.fileName || '').trim()
        if (relTarget) {
          try {
            parsed.bundle.url = new URL(relTarget, feedUrl).href
          } catch {
            // Leave empty if URL resolution fails
          }
        }
      }
      return parsed
    }

    // 2. Gitee / GitHub Releases API payload -> locate `markvault-update.json` asset!
    const release = parsed as GiteeReleasePayload
    if (Array.isArray(release.assets)) {
      const manifestAsset = release.assets.find(
        (asset) => asset?.name === UPDATE_MANIFEST_FILENAME && typeof asset.browser_download_url === 'string'
      )
      if (manifestAsset?.browser_download_url) {
        const assetBuf = await this.fetcher.fetchBuffer(manifestAsset.browser_download_url, {
          timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
          maxBytes: MAX_MANIFEST_BYTES
        })
        const assetParsed = JSON.parse(assetBuf.toString('utf8')) as unknown
        if (isDirectManifest(assetParsed)) {
          // If bundle.url is omitted or relative, auto-bind to the matching zip asset in the same Release!
          if (assetParsed.bundle && !/^https?:\/\//i.test(assetParsed.bundle.url || '')) {
            const zipAsset = release.assets.find(
              (a) => a?.name === assetParsed.bundle!.fileName && typeof a.browser_download_url === 'string'
            )
            if (zipAsset?.browser_download_url) {
              assetParsed.bundle.url = zipAsset.browser_download_url
            }
          }
          return assetParsed
        }
      }

      // Fallback: a release tag exists without hot-bundle manifest -> report full release page if present
      if (typeof release.tag_name === 'string' && release.tag_name.trim()) {
        return {
          schemaVersion: 1,
          version: normalizeSemver(release.tag_name),
          runtimeAbi: 'full-only',
          publishedAt: release.created_at || new Date().toISOString(),
          notes: release.body || ''
        }
      }
    }

    throw new Error('未在更新链接中找到有效的版本清单 (markvault-update.json)')
  }

  public async checkForUpdates(): Promise<AppUpdateStatus> {
    if (this.inFlightInstall) return this.getStatus()

    const feedUrl = this.resolveFeedUrl()
    if (this.inFlightCheck && this.inFlightFeedUrl === feedUrl) return this.inFlightCheck
    if (!feedUrl) {
      this.latestManifest = null
      return this.updateStatus({
        phase: 'idle',
        latestVersion: undefined,
        releaseNotes: undefined,
        publishedAt: undefined,
        bundleSizeBytes: undefined,
        fullDownloadUrl: undefined,
        releasePageUrl: undefined,
        fullUpdateReason: undefined,
        canRetryHotUpdate: undefined,
        error: undefined
      })
    }

    const run = async (): Promise<AppUpdateStatus> => {
      this.updateStatus({ phase: 'checking', error: undefined })
      try {
        const manifest = await this.fetchManifest(feedUrl)
        const state = readHotUpdateState(this.deps.updatesDir)
        const latestVer = normalizeSemver(manifest.version)
        const platform = this.deps.platform ?? process.platform
        const arch = this.deps.arch ?? process.arch
        const fullUrl = pickPlatformInstallerUrl(manifest, platform, arch)
        const releasePageUrl = manifest.fullDownloads?.releasePageUrl || undefined
        const now = Date.now()

        if (compareSemver(latestVer, this.status.currentVersion) <= 0) {
          this.latestManifest = null
          return this.updateStatus({
            phase: 'up-to-date',
            latestVersion: latestVer,
            releaseNotes: manifest.notes,
            publishedAt: manifest.publishedAt,
            releasePageUrl,
            fullUpdateReason: undefined,
            canRetryHotUpdate: undefined,
            lastCheckedAt: now,
            failedVersions: state.failedVersions,
            error: undefined
          })
        }

        const hotBundle = manifest.bundle
        const hasHotBundle = Boolean(hotBundle && hotBundle.url)
        const abiMatches = manifest.runtimeAbi === this.runtimeAbi
        const previouslyFailed = state.failedVersions.includes(latestVer)

        if (hasHotBundle && abiMatches && hotBundle) {
          const sigOk = verifyBundleSignature({
            version: latestVer,
            runtimeAbi: manifest.runtimeAbi,
            fileName: hotBundle.fileName,
            sha256: hotBundle.sha256,
            sizeBytes: hotBundle.sizeBytes,
            signatureBase64: hotBundle.signature,
            publicKeyPem: this.deps.publicKeyPem ?? UPDATE_PUBLIC_KEY_PEM
          })
          if (!sigOk) {
            this.latestManifest = null
            return this.updateStatus({
              phase: 'error',
              latestVersion: latestVer,
              fullUpdateReason: undefined,
              canRetryHotUpdate: undefined,
              lastCheckedAt: now,
              error: '更新清单 Ed25519 签名校验未通过，已拒绝此更新'
            })
          }

          this.latestManifest = manifest
          if (previouslyFailed) {
            return this.updateStatus({
              phase: 'available-full',
              latestVersion: latestVer,
              releaseNotes: manifest.notes,
              publishedAt: manifest.publishedAt,
              bundleSizeBytes: hotBundle.sizeBytes,
              fullDownloadUrl: fullUrl || releasePageUrl,
              releasePageUrl,
              fullUpdateReason: 'previous-boot-failed',
              canRetryHotUpdate: true,
              lastCheckedAt: now,
              failedVersions: state.failedVersions,
              error: undefined
            })
          }

          return this.updateStatus({
            phase: 'available-hot',
            latestVersion: latestVer,
            releaseNotes: manifest.notes,
            publishedAt: manifest.publishedAt,
            bundleSizeBytes: hotBundle.sizeBytes,
            fullDownloadUrl: fullUrl,
            releasePageUrl,
            fullUpdateReason: undefined,
            canRetryHotUpdate: undefined,
            lastCheckedAt: now,
            failedVersions: state.failedVersions,
            error: undefined
          })
        }

        this.latestManifest = manifest
        const isRealAbiMismatch = manifest.runtimeAbi !== 'full-only' && !abiMatches
        return this.updateStatus({
          phase: 'available-full',
          latestVersion: latestVer,
          releaseNotes: manifest.notes,
          publishedAt: manifest.publishedAt,
          bundleSizeBytes: undefined,
          fullDownloadUrl: fullUrl || releasePageUrl,
          releasePageUrl,
          fullUpdateReason: isRealAbiMismatch ? 'abi-mismatch' : 'no-hot-bundle',
          canRetryHotUpdate: false,
          lastCheckedAt: now,
          failedVersions: state.failedVersions,
          error: undefined
        })
      } catch (err) {
        return this.updateStatus({
          phase: 'error',
          lastCheckedAt: Date.now(),
          error: err instanceof Error ? err.message : String(err)
        })
      }
    }

    this.inFlightFeedUrl = feedUrl
    const checkPromise = run().finally(() => {
      if (this.inFlightCheck === checkPromise) {
        this.inFlightCheck = null
        this.inFlightFeedUrl = null
      }
    })
    this.inFlightCheck = checkPromise
    return this.inFlightCheck
  }

  public async downloadAndInstallHotUpdate(options?: { forceRetry?: boolean }): Promise<AppUpdateStatus> {
    if (this.inFlightInstall) return this.inFlightInstall
    const forceRetry = Boolean(options?.forceRetry)

    const run = async (): Promise<AppUpdateStatus> => {
      const canUseCachedManifest =
        Boolean(this.latestManifest?.bundle) &&
        (this.status.phase === 'available-hot' ||
          (forceRetry && this.status.phase === 'available-full' && Boolean(this.status.canRetryHotUpdate)))
      if (!canUseCachedManifest) {
        const checked = await this.checkForUpdates()
        const canProceedAfterCheck =
          Boolean(this.latestManifest?.bundle) &&
          (checked.phase === 'available-hot' ||
            (forceRetry && checked.phase === 'available-full' && Boolean(checked.canRetryHotUpdate)))
        if (!canProceedAfterCheck) {
          return checked
        }
      }

      const manifest = this.latestManifest!
      const bundle = manifest.bundle!
      let lastEmitAt = 0

      this.updateStatus({
        phase: 'downloading',
        downloadedBytes: 0,
        totalBytes: bundle.sizeBytes,
        downloadPercent: 0,
        error: undefined
      })

      try {
        const zipBuffer = await this.fetcher.fetchBuffer(bundle.url, {
          timeoutMs: DEFAULT_DOWNLOAD_TIMEOUT_MS,
          maxBytes: MAX_HOT_BUNDLE_BYTES,
          onProgress: (downloaded, total) => {
            const now = Date.now()
            const expectedTotal = total || bundle.sizeBytes
            if (now - lastEmitAt < 80 && downloaded < expectedTotal) return
            lastEmitAt = now
            const pct = expectedTotal > 0 ? Math.min(100, Math.round((downloaded / expectedTotal) * 100)) : 0
            this.updateStatus({
              phase: 'downloading',
              downloadedBytes: downloaded,
              totalBytes: expectedTotal,
              downloadPercent: pct
            })
          }
        })

        this.updateStatus({
          phase: 'verifying',
          downloadedBytes: zipBuffer.length,
          totalBytes: bundle.sizeBytes,
          downloadPercent: 100
        })

        this.updateStatus({ phase: 'installing' })

        installVerifiedHotBundle({
          updatesDir: this.deps.updatesDir,
          zipBuffer,
          version: manifest.version,
          runtimeAbi: manifest.runtimeAbi,
          expectedRuntimeAbi: this.runtimeAbi,
          fileName: bundle.fileName,
          expectedSha256: bundle.sha256,
          expectedSizeBytes: bundle.sizeBytes,
          signatureBase64: bundle.signature,
          currentVersion: this.status.currentVersion,
          publicKeyPem: this.deps.publicKeyPem
        })

        return this.updateStatus({
          phase: 'ready-to-restart',
          latestVersion: normalizeSemver(manifest.version),
          downloadPercent: 100,
          error: undefined
        })
      } catch (err) {
        return this.updateStatus({
          phase: 'error',
          error: err instanceof Error ? err.message : String(err)
        })
      }
    }

    this.inFlightInstall = run().finally(() => {
      this.inFlightInstall = null
    })
    return this.inFlightInstall
  }

  public rollbackToBuiltinVersion(): void {
    rollbackToBuiltin(this.deps.updatesDir)
  }
}

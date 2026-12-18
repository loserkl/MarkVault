import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import QRCode from 'qrcode'
import { MobileAuthService } from './auth'
import { handleApiRequest, sendJson } from './apiRoutes'
import { loadDotEnvFile, MobileConfigStore } from './config'
import { MobilePushService } from './pushService'
import { MobileVaultService } from './vaultService'

const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm'
}

export interface CompanionServerInstance {
  server: http.Server
  configStore: MobileConfigStore
  authService: MobileAuthService
  pushService: MobilePushService
  vaultService: MobileVaultService
  port: number
  host: string
  close: () => Promise<void>
}

function listLanIpv4Addresses(): string[] {
  const nets = os.networkInterfaces()
  const addrs: string[] = []
  for (const entries of Object.values(nets)) {
    if (!entries) continue
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        addrs.push(entry.address)
      }
    }
  }
  return addrs
}

function resolveDefaultWebDistDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.resolve(here, '../web'),
    path.resolve(here, '../dist/web'),
    path.resolve(process.cwd(), 'dist/web')
  ]
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) return dir
  }
  return candidates[0]
}

function serveStaticFile(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  webDir: string,
  pathname: string
): void {
  const safePath = pathname === '/' ? '/index.html' : pathname
  const normalized = path.posix.normalize(safePath)
  if (normalized.includes('..')) {
    res.writeHead(400)
    res.end('Bad Request')
    return
  }

  let filePath = path.join(webDir, normalized)
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // SPA fallback for client routes
    filePath = path.join(webDir, 'index.html')
  }

  if (!fs.existsSync(filePath)) {
    sendJson(res, 503, {
      error: '移动端前端尚未构建，请先运行 npm run build'
    })
    return
  }

  const ext = path.extname(filePath).toLowerCase()
  const contentType = STATIC_MIME[ext] || 'application/octet-stream'
  const baseName = path.basename(filePath)
  const isImmutableAsset =
    normalized.startsWith('/assets/') && ext !== '.html'
  const isServiceWorker = baseName === 'sw.js'

  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    'Cache-Control': isImmutableAsset
      ? 'public, max-age=31536000, immutable'
      : 'no-cache, no-store, must-revalidate'
  }
  if (isServiceWorker) {
    headers['Service-Worker-Allowed'] = '/'
  }

  const stat = fs.statSync(filePath)
  headers['Content-Length'] = String(stat.size)
  res.writeHead(200, headers)
  if ((req.method || 'GET').toUpperCase() === 'HEAD') {
    res.end()
    return
  }
  fs.createReadStream(filePath).pipe(res)
}

export async function createCompanionServer(options?: {
  homeDir?: string
  webDistDir?: string
  host?: string
  port?: number
}): Promise<CompanionServerInstance> {
  const configStore = new MobileConfigStore(options?.homeDir)
  const authService = new MobileAuthService(configStore)
  const pushService = new MobilePushService(configStore)
  const vaultService = new MobileVaultService(configStore, pushService)
  const webDistDir = options?.webDistDir ?? resolveDefaultWebDistDir()

  const host = options?.host ?? process.env.HOST?.trim() ?? '0.0.0.0'
  const requestedPort =
    options?.port ?? Number.parseInt(process.env.PORT || '3789', 10)

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    const handledApi = await handleApiRequest(req, res, reqUrl, {
      vaultService,
      authService
    })
    if (handledApi) return
    serveStaticFile(req, res, webDistDir, reqUrl.pathname)
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(requestedPort, host, () => {
      server.off('error', reject)
      resolve()
    })
  })

  const addr = server.address()
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort

  const close = async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await vaultService.dispose()
  }

  return {
    server,
    configStore,
    authService,
    pushService,
    vaultService,
    port: actualPort,
    host,
    close
  }
}

async function runCli(): Promise<void> {
  loadDotEnvFile(path.resolve(process.cwd(), '.env'))
  const instance = await createCompanionServer()
  const lanIps = listLanIpv4Addresses()
  const primaryLan = lanIps[0] ? `http://${lanIps[0]}:${instance.port}` : null

  console.log('\n====================================================')
  console.log('  MarkVault iPhone 伴侣服务已启动')
  console.log('====================================================')
  console.log(`  本机访问 : http://127.0.0.1:${instance.port}`)
  if (primaryLan) {
    console.log(`  iPhone局域网: ${primaryLan}`)
  }
  console.log(`  数据目录 : ${instance.configStore.homeDir}`)
  if (instance.configStore.initialGeneratedPin) {
    console.log(`  初始口令 : ${instance.configStore.initialGeneratedPin}  (已加密保存，可在设置中修改)`)
  } else if (process.env.MARKVAULT_MOBILE_PIN) {
    console.log('  访问口令 : 已通过 MARKVAULT_MOBILE_PIN 环境变量设置')
  } else {
    console.log('  访问口令 : 使用之前保存的访问口令（可在 config.json 重置）')
  }
  console.log('====================================================\n')

  if (primaryLan) {
    try {
      const qr = await QRCode.toString(primaryLan, { type: 'terminal', small: true })
      console.log('用 iPhone 相机扫码，在 Safari 中打开并「添加到主屏幕」：\n')
      console.log(qr)
    } catch {
      // ignore QR rendering issues
    }
  }

  const shutdown = async () => {
    console.log('\n[markvault-mobile] 正在安全关闭并刷盘 SQLite...')
    await instance.close()
    process.exit(0)
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

const isDirectEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isDirectEntry) {
  runCli().catch((err) => {
    console.error('[markvault-mobile] 启动失败:', err)
    process.exit(1)
  })
}

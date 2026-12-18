const SHELL_CACHE = 'mv-mobile-shell-v3'
const ASSET_CACHE = 'mv-mobile-assets-v3'
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './wasm/sql-wasm.wasm'
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map((u) =>
            cache.add(new Request(u, { cache: 'reload' })).catch(() => {})
          )
        )
      )
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== ASSET_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return

  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  // Never intercept API calls or SSE
  if (url.pathname.includes('/api/')) return

  // 1. Immutable hashed bundles, WASM, fonts, icons: strict Cache-First (0ms instant!)
  if (
    url.pathname.includes('/assets/') ||
    url.pathname.includes('/wasm/') ||
    url.pathname.includes('/icons/')
  ) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const cached = await cache.match(req)
        if (cached) return cached
        const res = await fetch(req)
        if (res.ok) cache.put(req, res.clone())
        return res
      })
    )
    return
  }

  // 2. HTML shell / manifest: Stale-While-Revalidate -> opens INSTANTLY from local cache
  //    without waiting for overseas CDN round-trip, while silently updating in background!
  event.respondWith(
    caches.open(SHELL_CACHE).then(async (cache) => {
      const cacheKey = req.mode === 'navigate' ? new Request('./index.html') : req
      const cached = (await cache.match(cacheKey)) || (await cache.match(req))

      const networkPromise = fetch(req)
        .then((res) => {
          if (res.ok) {
            cache.put(cacheKey, res.clone())
          }
          return res
        })
        .catch(() => null)

      if (cached) {
        event.waitUntil(networkPromise)
        return cached
      }

      const fresh = await networkPromise
      if (fresh) return fresh
      return new Response('当前处于离线状态', { status: 503 })
    })
  )
})

self.addEventListener('push', (event) => {
  let payload = {
    title: 'MarkVault 提醒',
    body: '你有一条到期提醒',
    tag: 'markvault-reminder',
    url: './?tab=reminders'
  }
  try {
    if (event.data) {
      const parsed = event.data.json()
      payload = { ...payload, ...parsed }
    }
  } catch {
    if (event.data) payload.body = event.data.text()
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: './icons/icon-192.png',
      badge: './icons/icon-192.png',
      tag: payload.tag || 'markvault-reminder',
      renotify: true,
      data: {
        url: payload.url || './?tab=reminders',
        reminderId: payload.reminderId || null,
        noteId: payload.noteId || null
      }
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const targetUrl = (event.notification.data && event.notification.data.url) || './?tab=reminders'

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.focus()
          if ('navigate' in client) client.navigate(targetUrl).catch(() => {})
          return
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl)
    })
  )
})

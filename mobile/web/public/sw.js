const SHELL_CACHE = 'mv-mobile-shell-v2'
const ASSET_CACHE = 'mv-mobile-assets-v2'
const PRECACHE_URLS = [
  './',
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
      .then((cache) => cache.addAll(PRECACHE_URLS))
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

  // Never intercept SSE stream or mutable API calls
  if (url.pathname.endsWith('/api/events')) return

  // Cache static hashed chunks, WASM binary, and vault images aggressively for offline reading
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

  if (url.pathname.includes('/api/')) return

  // Navigation & static shell: network-first with offline fallback to cached app shell
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const clone = res.clone()
          caches.open(SHELL_CACHE).then((cache) => cache.put(req, clone))
        }
        return res
      })
      .catch(async () => {
        const cached = await caches.match(req)
        if (cached) return cached
        if (req.mode === 'navigate') {
          const fallback = await caches.match('./')
          if (fallback) return fallback
        }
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

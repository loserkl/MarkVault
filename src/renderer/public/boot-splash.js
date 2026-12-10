(() => {
  const [route, parameters = ''] = window.location.hash.split('?', 2)
  const params = new URLSearchParams(parameters)
  const root = document.documentElement
  const theme = params.get('theme') || 'system'
  root.dataset.theme = theme
  // Electron sets the native color scheme before creating the renderer.
  root.classList.toggle('dark', window.matchMedia('(prefers-color-scheme: dark)').matches)

  if (route === '#widget') {
    root.dataset.widget = 'true'
    root.dataset.widgetCompact = params.get('compact') || 'false'
  } else if (route === '#alert') root.dataset.alert = 'true'
  else if (route === '#capture') root.dataset.capture = 'true'
  else if (route === '#pin') root.dataset.pin = 'true'
  else if (route === '#plugin') root.dataset.plugin = 'true'

  const pluginId = params.get('id')
  const instantPlugins = [
    '__warm-standby__',
    'builtin.screenshot-pin',
    'builtin.screenshot-pin:manager',
    'builtin.ocr-tool',
    'builtin.clipboard-history'
  ]
  const showSplash = route === '#workspace' || route === '' || route === '#/' || (
    route === '#plugin' && params.get('prewarm') !== '1' && !instantPlugins.includes(pluginId)
  )
  root.dataset.bootSplash = showSplash ? 'on' : 'off'

  const splash = document.getElementById('mv-boot-splash')
  if (!splash || !showSplash) {
    splash?.remove()
    return
  }

  const background = params.get('background')
  if (/^#[\da-f]{6}$/i.test(background ?? '')) root.style.setProperty('--mv-boot-bg', background)
  const status = document.getElementById('mv-boot-sub')
  if (route === '#plugin') {
    document.getElementById('mv-boot-title').textContent = params.get('title') || '正在打开插件'
    status.textContent = '正在加载插件…'
  }
  const retry = document.getElementById('mv-boot-retry')
  retry.addEventListener('click', () => window.location.reload())
  const slowLoadTimer = window.setTimeout(() => {
    status.textContent = '加载时间比平时更长'
    retry.hidden = false
  }, 12_000)
  window.__mvSplashShownAt = performance.now()
  window.__mvDismissBootSplash = () => {
    window.clearTimeout(slowLoadTimer)
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      splash.remove()
      return
    }
    splash.classList.add('is-leaving')
    splash.setAttribute('aria-hidden', 'true')
    retry.disabled = true
    splash.addEventListener('transitionend', () => splash.remove(), { once: true })
    window.setTimeout(() => splash.remove(), 300)
  }
})()

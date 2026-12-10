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
  const instantPlugins = ['__warm-standby__', 'builtin.screenshot-pin', 'builtin.screenshot-pin:manager', 'builtin.ocr-tool']
  const showSplash = route === '' || route === '#/' || (
    route === '#plugin' && params.get('prewarm') !== '1' && !instantPlugins.includes(pluginId)
  )
  root.dataset.bootSplash = showSplash ? 'on' : 'off'

  const splash = document.getElementById('mv-boot-splash')
  if (!splash || !showSplash) {
    splash?.remove()
    return
  }

  if (route === '#plugin') {
    document.getElementById('mv-boot-title').textContent = params.get('title') || '正在打开插件'
    document.getElementById('mv-boot-sub').textContent = '正在启动独立工作台…'
  }
  window.__mvSplashShownAt = performance.now()
  window.__mvDismissBootSplash = () => {
    splash.classList.add('is-leaving')
    window.setTimeout(() => splash.remove(), 260)
  }
})()

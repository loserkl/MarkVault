import fs from 'fs'
import path from 'path'
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  net,
  powerMonitor,
  protocol,
  safeStorage,
  shell
} from 'electron'
import { pathToFileURL } from 'url'
import type {
  CloneVaultParams,
  ConflictResolution,
  GitAuthType,
  GitConfigUpdate,
  NoteQueryFilter,
  NoteUpdatePatch,
  ThemeMode
} from '../shared/types'
import { ConfigStore, type SecretCryptoAdapter } from './core/configStore'
import { VaultDatabase } from './core/database'
import { GitSyncService, cloneVaultFromGit, testRemoteGitConnection } from './core/gitSync'
import { WriteGate } from './sync/writeGate'
import {
  exportNoteTablesToCsvFile,
  exportNoteToDocxFile,
  exportNoteToHtmlFile,
  exportNoteToMarkdownFile,
  exportNoteToTxtFile,
  exportToMarkdownZip,
  importAnySupportedPaths,
  importExcelOrCsvFiles,
  importHtmlFiles,
  importMarkdownFiles,
  importMarkdownFolder,
  importPdfFiles,
  importRtfFiles,
  importWordFiles,
  renderNoteToStandaloneHtml
} from './core/converter'
import { resolveInsideVault, sanitizeFileName } from './core/pathUtils'

// Process-level resilience: never crash mid-write on unexpected transient errors
process.on('uncaughtException', (err) => {
  console.error('[MarkVault uncaughtException]', err)
})
process.on('unhandledRejection', (reason) => {
  console.error('[MarkVault unhandledRejection]', reason)
})

// Register custom asset protocol before app is ready so Markdown preview can securely load local Vault images
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'vault-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true
    }
  }
])

let mainWindow: BrowserWindow | null = null
let configStore: ConfigStore
let activeDb: VaultDatabase | null = null
let activeSync: GitSyncService | null = null
let activeWriteGate: WriteGate = new WriteGate()
let startupSyncTimer: ReturnType<typeof setTimeout> | null = null
let onlineWatcherTimer: ReturnType<typeof setInterval> | null = null
let lastOnlineState = true
let isQuitting = false
const pendingFlushResolvers = new Map<string, () => void>()

function runDbWrite<T>(fn: () => Promise<T> | T): Promise<T> {
  return activeWriteGate.runWrite(fn)
}

function requestRendererFlush(): Promise<void> {
  if (!mainWindow || mainWindow.isDestroyed()) return Promise.resolve()
  const requestId = `flush-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      pendingFlushResolvers.delete(requestId)
      resolve()
    }, 1500)
    pendingFlushResolvers.set(requestId, () => {
      clearTimeout(timer)
      pendingFlushResolvers.delete(requestId)
      resolve()
    })
    sendToRenderer('sync:flush-request', requestId)
  })
}

function createOsCryptoAdapter(): SecretCryptoAdapter {
  return {
    isAvailable: () => {
      try {
        return safeStorage.isEncryptionAvailable()
      } catch {
        return false
      }
    },
    encrypt: (plainText: string) => safeStorage.encryptString(plainText).toString('base64'),
    decrypt: (cipherBase64: string) =>
      safeStorage.decryptString(Buffer.from(cipherBase64, 'base64'))
  }
}

function sendToRenderer(channel: string, payload?: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload)
  }
}

function requireDb(): VaultDatabase {
  if (!activeDb) {
    throw new Error('尚未打开笔记仓库，请先创建、打开或从 Git 恢复一个仓库文件夹')
  }
  return activeDb
}

function closeActiveVault(): void {
  if (startupSyncTimer) {
    clearTimeout(startupSyncTimer)
    startupSyncTimer = null
  }
  if (activeSync) {
    activeSync.stopScheduler()
    activeSync = null
  }
  if (activeDb) {
    activeDb.close()
    activeDb = null
  }
}

function openVault(vaultPath: string): { vaultPath: string } {
  const resolved = path.resolve(vaultPath)
  closeActiveVault()

  const appCfg = configStore.getAppConfig()
  activeWriteGate = new WriteGate()
  activeDb = new VaultDatabase(resolved, appCfg.deviceName)
  configStore.setCurrentVaultPath(resolved)

  activeSync = new GitSyncService({
    db: activeDb,
    writeGate: activeWriteGate,
    getConfig: () => configStore.getGitConfig(resolved),
    getToken: () => configStore.getDecryptedGitToken(resolved),
    onStatusChange: (status) => {
      sendToRenderer('sync:status-changed', status)
    },
    onDatabaseReloaded: (payload) => {
      sendToRenderer('vault:reloaded', payload)
    },
    requestRendererFlush,
    isOnline: () => net.isOnline()
  })
  activeSync.startScheduler()
  sendToRenderer('sync:status-changed', activeSync.getStatus())

  // Startup catch-up (B6): if unpushed commits or unsnapshotted changes exist 20s after opening, sync once
  startupSyncTimer = setTimeout(() => {
    startupSyncTimer = null
    if (!activeSync || !activeDb) return
    const cfg = configStore.getGitConfig(resolved)
    if (!cfg.autoSyncEnabled || !cfg.remoteUrl.trim()) return
    void activeSync.refreshAheadBehind().then(({ ahead }) => {
      if (ahead > 0 || activeDb?.hasUnsnapshottedChanges()) {
        void activeSync?.syncNow('startup')
      }
    })
  }, 20_000)

  return { vaultPath: resolved }
}

async function exportHtmlToPdf(html: string, outputPath: string): Promise<void> {
  const pdfWin = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: {
      sandbox: true,
      javascript: false
    }
  })

  try {
    await pdfWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const pdfBuffer = await pdfWin.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 }
    })
    fs.mkdirSync(path.dirname(outputPath), { recursive: true })
    fs.writeFileSync(outputPath, pdfBuffer)
  } finally {
    pdfWin.destroy()
  }
}

function buildAppMenu(): void {
  const isMac = process.platform === 'darwin'
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const, label: '关于 MarkVault' },
              { type: 'separator' as const },
              {
                label: '偏好设置…',
                accelerator: 'CmdOrCtrl+,',
                click: () => sendToRenderer('menu:action', 'open-settings')
              },
              { type: 'separator' as const },
              { role: 'hide' as const, label: '隐藏 MarkVault' },
              { role: 'hideOthers' as const, label: '隐藏其他' },
              { role: 'unhide' as const, label: '全部显示' },
              { type: 'separator' as const },
              { role: 'quit' as const, label: '退出 MarkVault' }
            ]
          }
        ]
      : []),
    {
      label: '文件',
      submenu: [
        {
          label: '新建笔记',
          accelerator: 'CmdOrCtrl+N',
          click: () => sendToRenderer('menu:action', 'new-note')
        },
        {
          label: '从模板新建…',
          click: () => sendToRenderer('menu:action', 'new-from-template')
        },
        {
          label: '全库搜索',
          accelerator: 'CmdOrCtrl+K',
          click: () => sendToRenderer('menu:action', 'quick-search')
        },
        { type: 'separator' },
        {
          label: '导入文件…',
          click: () => sendToRenderer('menu:action', 'import-any')
        },
        {
          label: '导入 Markdown 文件夹…',
          click: () => sendToRenderer('menu:action', 'import-md-folder')
        },
        { type: 'separator' },
        {
          label: '导出',
          submenu: [
            {
              label: '导出 Markdown (.md)…',
              click: () => sendToRenderer('menu:action', 'export-md')
            },
            {
              label: '导出 Word (.docx)…',
              click: () => sendToRenderer('menu:action', 'export-docx')
            },
            {
              label: '导出 PDF (.pdf)…',
              click: () => sendToRenderer('menu:action', 'export-pdf')
            }
          ]
        },
        ...(!isMac
          ? [
              { type: 'separator' as const },
              {
                label: '设置…',
                accelerator: 'CmdOrCtrl+,',
                click: () => sendToRenderer('menu:action', 'open-settings')
              },
              { role: 'quit' as const, label: '退出' }
            ]
          : [])
      ]
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' }
      ]
    },
    {
      label: '显示',
      submenu: [
        {
          label: '写作视图',
          accelerator: 'CmdOrCtrl+1',
          click: () => sendToRenderer('menu:action', 'view-edit')
        },
        {
          label: '双栏视图',
          accelerator: 'CmdOrCtrl+2',
          click: () => sendToRenderer('menu:action', 'view-split')
        },
        {
          label: '阅读视图',
          accelerator: 'CmdOrCtrl+3',
          click: () => sendToRenderer('menu:action', 'view-preview')
        },
        { type: 'separator' },
        {
          label: '专注模式',
          accelerator: 'CmdOrCtrl+\\',
          click: () => sendToRenderer('menu:action', 'toggle-zen')
        },
        {
          label: '切换浅色 / 深色外观',
          click: () => sendToRenderer('menu:action', 'toggle-theme')
        },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '进入全屏幕' },
        { type: 'separator' },
        { role: 'reload', label: '重新加载' },
        { role: 'toggleDevTools', label: '开发者工具' }
      ]
    },
    {
      label: '同步',
      submenu: [
        {
          label: '立即同步',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => sendToRenderer('menu:action', 'sync-now')
        },
        {
          label: '暂停 / 恢复同步',
          click: () => sendToRenderer('menu:action', 'toggle-sync-pause')
        },
        { type: 'separator' },
        {
          label: '查看同步日志…',
          click: () => sendToRenderer('menu:action', 'open-sync-logs')
        }
      ]
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'close', label: '关闭窗口' }
      ]
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '快捷键说明',
          accelerator: 'CmdOrCtrl+/',
          click: () => sendToRenderer('menu:action', 'open-shortcuts')
        },
        {
          label: '使用指南',
          click: () => sendToRenderer('menu:action', 'open-help')
        }
      ]
    }
  ]

  const menu = Menu.buildFromTemplate(template)
  Menu.setApplicationMenu(menu)
}

function createWindow(): void {
  const isMac = process.platform === 'darwin'
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    show: false,
    title: 'MarkVault',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#ffffff',
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset',
          trafficLightPosition: { x: 18, y: 18 }
        }
      : {
          autoHideMenuBar: false
        }),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
    mainWindow?.focus()
  })

  mainWindow.on('focus', () => {
    activeSync?.notifyWindowFocus()
  })

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDesc) => {
    console.error('Renderer failed to load:', errorCode, errorDesc)
    mainWindow?.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    void shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

function registerIpcHandlers(): void {
  // ==================== App & Vault ====================
  ipcMain.handle('app:get-config', () => configStore.getAppConfig())

  ipcMain.handle('app:set-theme', (_e, theme: ThemeMode) => {
    configStore.setTheme(theme)
    nativeTheme.themeSource = theme
    return configStore.getAppConfig()
  })

  ipcMain.handle('app:set-device-name', (_e, name: string) => {
    configStore.setDeviceName(name)
    return configStore.getAppConfig()
  })

  ipcMain.handle('vault:open', (_e, vaultPath: string) => openVault(vaultPath))

  ipcMain.handle('vault:pick-folder', async (_e, title = '选择笔记仓库文件夹') => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title,
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return res.filePaths[0]
  })

  ipcMain.handle('vault:close', () => {
    closeActiveVault()
    configStore.setCurrentVaultPath(null)
    return true
  })

  ipcMain.handle('vault:open-in-os', () => {
    const db = requireDb()
    void shell.openPath(db.paths.root)
    return true
  })

  ipcMain.handle('vault:stats', () => requireDb().getStats())

  ipcMain.handle('vault:cleanup-orphans', () =>
    runDbWrite(() => {
      const db = requireDb()
      const res = db.cleanupOrphanAttachments()
      if (res.removedFiles > 0) activeSync?.notifyLocalChange()
      return res
    })
  )

  ipcMain.handle('vault:health-check', () => requireDb().runHealthCheck())

  ipcMain.handle('vault:list-backups', () => requireDb().listLocalBackups())

  ipcMain.handle('vault:create-backup', () => requireDb().createLocalBackup('manual'))

  ipcMain.handle('vault:export-sqlite-backup', async () => {
    const db = requireDb()
    const res = await dialog.showSaveDialog(mainWindow!, {
      title: '导出 SQLite 完整安全备份',
      defaultPath: `markvault-backup-${new Date().toISOString().slice(0, 10)}.sqlite`,
      filters: [{ name: 'SQLite 数据库备份', extensions: ['sqlite', 'db'] }]
    })
    if (res.canceled || !res.filePath) return null
    return db.exportDatabaseBackup(res.filePath)
  })

  ipcMain.handle('vault:restore-sqlite-backup', async (_e, specificPath?: string) => {
    const db = requireDb()
    let targetPath = specificPath
    if (!targetPath) {
      const res = await dialog.showOpenDialog(mainWindow!, {
        title: '选择要恢复的 SQLite 备份文件',
        properties: ['openFile'],
        filters: [{ name: 'SQLite 备份文件', extensions: ['sqlite', 'db'] }]
      })
      if (res.canceled || res.filePaths.length === 0) return null
      targetPath = res.filePaths[0]
    }
    await runDbWrite(() => {
      db.restoreFromSqliteBackup(targetPath!)
      activeSync?.notifyLocalChange()
    })
    sendToRenderer('vault:reloaded', { changedNoteIds: [] })
    return { restoredFrom: targetPath }
  })

  // ==================== Folders ====================
  ipcMain.handle('folders:list', () => requireDb().listFolders())

  ipcMain.handle('folders:create', (_e, name: string, parentId: string | null) =>
    runDbWrite(() => {
      const folder = requireDb().createFolder(name, parentId)
      activeSync?.notifyLocalChange()
      return folder
    })
  )

  ipcMain.handle('folders:rename', (_e, id: string, name: string) =>
    runDbWrite(() => {
      const folder = requireDb().renameFolder(id, name)
      activeSync?.notifyLocalChange()
      return folder
    })
  )

  ipcMain.handle('folders:delete', (_e, id: string) =>
    runDbWrite(() => {
      requireDb().deleteFolder(id)
      activeSync?.notifyLocalChange()
      return true
    })
  )

  // ==================== Notes ====================
  ipcMain.handle('notes:list', (_e, filter: NoteQueryFilter) => requireDb().listNotes(filter))

  ipcMain.handle('notes:get', (_e, id: string) => requireDb().getNote(id))

  ipcMain.handle(
    'notes:create',
    (_e, input: { folderId?: string | null; title?: string; contentMd?: string }) =>
      runDbWrite(() => {
        const note = requireDb().createNote(input)
        activeSync?.notifyLocalChange()
        return note
      })
  )

  ipcMain.handle('notes:update', (_e, id: string, patch: NoteUpdatePatch) =>
    runDbWrite(() => {
      const note = requireDb().updateNote(id, patch)
      activeSync?.notifyLocalChange()
      return note
    })
  )

  ipcMain.handle(
    'notes:update-checked',
    (_e, id: string, patch: NoteUpdatePatch, baseRevision?: number) =>
      runDbWrite(() => {
        const res = requireDb().updateNoteChecked(id, patch, baseRevision)
        activeSync?.notifyLocalChange()
        return res
      })
  )

  ipcMain.handle('notes:delete', (_e, id: string) =>
    runDbWrite(() => {
      requireDb().softDeleteNote(id)
      activeSync?.notifyLocalChange()
      return true
    })
  )

  ipcMain.handle('notes:restore', (_e, id: string) =>
    runDbWrite(() => {
      const note = requireDb().restoreNote(id)
      activeSync?.notifyLocalChange()
      return note
    })
  )

  ipcMain.handle('notes:empty-trash', () =>
    runDbWrite(() => {
      const count = requireDb().emptyTrash()
      activeSync?.notifyLocalChange()
      return count
    })
  )

  ipcMain.handle(
    'notes:resolve-conflict',
    (_e, conflictNoteId: string, action: 'keep_as_normal' | 'delete') =>
      runDbWrite(() => {
        requireDb().resolveConflictCopy(conflictNoteId, action)
        activeSync?.notifyLocalChange()
        return true
      })
  )

  ipcMain.handle('conflict:get-pair', (_e, copyId: string) =>
    requireDb().getConflictPair(copyId)
  )

  ipcMain.handle('conflict:resolve', (_e, copyId: string, resolution: ConflictResolution) =>
    runDbWrite(() => {
      const note = requireDb().resolveConflictPair(copyId, resolution)
      activeSync?.notifyLocalChange()
      return note
    })
  )

  ipcMain.handle('shell:show-item-in-folder', (_e, filePath: string) => {
    shell.showItemInFolder(filePath)
    return true
  })

  ipcMain.handle('notes:search', (_e, query: string) => requireDb().searchNotes(query))

  ipcMain.handle('notes:duplicate', (_e, id: string) =>
    runDbWrite(() => {
      const copy = requireDb().duplicateNote(id)
      activeSync?.notifyLocalChange()
      return copy
    })
  )

  ipcMain.handle('notes:backlinks', (_e, noteId: string) => requireDb().getBacklinks(noteId))

  ipcMain.handle('notes:open-or-create-by-title', (_e, title: string, folderId: string | null) =>
    runDbWrite(() => {
      const db = requireDb()
      const existing = db.findNoteByTitle(title)
      if (existing) return { note: existing, created: false }
      const created = db.createNote({
        folderId,
        title: title.trim() || '无标题笔记',
        contentMd: `# ${title.trim()}\n\n`
      })
      activeSync?.notifyLocalChange()
      return { note: created, created: true }
    })
  )

  ipcMain.handle('clipboard:write-rich', (_e, html: string, text: string) => {
    clipboard.write({ html, text })
    return true
  })

  ipcMain.handle('notes:list-versions', (_e, noteId: string) => requireDb().listNoteVersions(noteId))

  ipcMain.handle('notes:save-version', (_e, noteId: string, reason?: string) =>
    requireDb().saveManualNoteVersion(noteId, reason)
  )

  ipcMain.handle('notes:restore-version', (_e, noteId: string, versionId: number) =>
    runDbWrite(() => {
      const note = requireDb().restoreNoteVersion(noteId, versionId)
      activeSync?.notifyLocalChange()
      return note
    })
  )

  // ==================== Tags ====================
  ipcMain.handle('tags:list', () => requireDb().listTags())

  ipcMain.handle('tags:create-and-attach', (_e, noteId: string, tagName: string, color?: string) =>
    runDbWrite(() => {
      const db = requireDb()
      const tag = db.createOrGetTag(tagName, color)
      db.addTagToNote(noteId, tag.id)
      activeSync?.notifyLocalChange()
      return tag
    })
  )

  ipcMain.handle('tags:detach', (_e, noteId: string, tagId: string) =>
    runDbWrite(() => {
      requireDb().removeTagFromNote(noteId, tagId)
      activeSync?.notifyLocalChange()
      return true
    })
  )

  ipcMain.handle('tags:rename', (_e, tagId: string, newName: string, color?: string) =>
    runDbWrite(() => {
      const tag = requireDb().renameTag(tagId, newName, color)
      activeSync?.notifyLocalChange()
      return tag
    })
  )

  ipcMain.handle('tags:delete', (_e, tagId: string) =>
    runDbWrite(() => {
      requireDb().deleteTag(tagId)
      activeSync?.notifyLocalChange()
      return true
    })
  )

  // ==================== Attachments (Clipboard Paste / Image Insert) ====================
  ipcMain.handle(
    'attachments:save-buffer',
    (_e, dataBase64: string, originalName: string, mimeType?: string) =>
      runDbWrite(() => {
        const db = requireDb()
        const buf = Buffer.from(dataBase64, 'base64')
        const att = db.saveAttachmentBuffer(buf, originalName, mimeType)
        activeSync?.notifyLocalChange()
        return att
      })
  )

  ipcMain.handle('attachments:pick-and-save', async () => {
    const db = requireDb()
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: '选择要插入的图片',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'] }]
    })
    if (res.canceled || res.filePaths.length === 0) return []
    return runDbWrite(() => {
      const saved = res.filePaths.map((fp) => {
        const buf = fs.readFileSync(fp)
        return db.saveAttachmentBuffer(buf, path.basename(fp))
      })
      activeSync?.notifyLocalChange()
      return saved
    })
  })

  // ==================== Import / Export ====================
  ipcMain.handle('import:any-dialog', async (_e, targetFolderId: string | null) => {
    const db = requireDb()
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: '万能导入：选择 Word / Excel / PDF / HTML / RTF / Markdown / TXT',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '所有支持的文档格式',
          extensions: ['docx', 'doc', 'xlsx', 'xls', 'csv', 'tsv', 'pdf', 'html', 'htm', 'rtf', 'md', 'markdown', 'txt']
        },
        { name: 'Word 文档', extensions: ['docx', 'doc'] },
        { name: 'Excel / CSV 表格', extensions: ['xlsx', 'xls', 'csv', 'tsv'] },
        { name: 'PDF 文档', extensions: ['pdf'] },
        { name: 'HTML / RTF 文档', extensions: ['html', 'htm', 'rtf'] },
        { name: 'Markdown / 纯文本', extensions: ['md', 'markdown', 'txt'] }
      ]
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return runDbWrite(async () => {
      const out = await importAnySupportedPaths(db, res.filePaths, targetFolderId)
      if (out.importedNotes.length > 0) activeSync?.notifyLocalChange()
      return out
    })
  })

  ipcMain.handle('import:word-dialog', async (_e, targetFolderId: string | null) => {
    const db = requireDb()
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: '选择 Word 文档导入为 Markdown',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Word 文档', extensions: ['docx', 'doc'] }]
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return runDbWrite(async () => {
      const out = await importWordFiles(db, res.filePaths, targetFolderId)
      if (out.importedNotes.length > 0) activeSync?.notifyLocalChange()
      return out
    })
  })

  ipcMain.handle('import:excel-dialog', async (_e, targetFolderId: string | null) => {
    const db = requireDb()
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: '选择 Excel / CSV 表格导入为 Markdown 表格',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Excel / CSV', extensions: ['xlsx', 'xls', 'csv', 'tsv'] }]
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return runDbWrite(async () => {
      const out = await importExcelOrCsvFiles(db, res.filePaths, targetFolderId)
      if (out.importedNotes.length > 0) activeSync?.notifyLocalChange()
      return out
    })
  })

  ipcMain.handle('import:pdf-dialog', async (_e, targetFolderId: string | null) => {
    const db = requireDb()
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: '选择 PDF 文档提取文本导入为 Markdown',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'PDF 文档', extensions: ['pdf'] }]
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return runDbWrite(async () => {
      const out = await importPdfFiles(db, res.filePaths, targetFolderId)
      if (out.importedNotes.length > 0) activeSync?.notifyLocalChange()
      return out
    })
  })

  ipcMain.handle('import:html-rtf-dialog', async (_e, targetFolderId: string | null) => {
    const db = requireDb()
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: '选择 HTML 网页或 RTF 富文本导入',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'HTML / RTF', extensions: ['html', 'htm', 'rtf'] }]
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return runDbWrite(async () => {
      const htmlPaths = res.filePaths.filter((p) => /\.html?$/i.test(p))
      const rtfPaths = res.filePaths.filter((p) => /\.rtf$/i.test(p))
      const importedNotes = []
      let extractedImages = 0
      const warnings: string[] = []
      if (htmlPaths.length > 0) {
        const r = await importHtmlFiles(db, htmlPaths, targetFolderId)
        importedNotes.push(...r.importedNotes)
        extractedImages += r.extractedImages
        warnings.push(...r.warnings)
      }
      if (rtfPaths.length > 0) {
        const r = await importRtfFiles(db, rtfPaths, targetFolderId)
        importedNotes.push(...r.importedNotes)
        warnings.push(...r.warnings)
      }
      if (importedNotes.length > 0) activeSync?.notifyLocalChange()
      return { importedNotes, importedFolders: 0, extractedImages, warnings }
    })
  })

  ipcMain.handle(
    'import:md-files-dialog',
    async (_e, targetFolderId: string | null, localizeRemoteImages = false) => {
      const db = requireDb()
      const res = await dialog.showOpenDialog(mainWindow!, {
        title: '选择 Markdown / 纯文本文件导入',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Markdown / 文本', extensions: ['md', 'markdown', 'txt'] }]
      })
      if (res.canceled || res.filePaths.length === 0) return null
      return runDbWrite(async () => {
        const out = await importMarkdownFiles(db, res.filePaths, targetFolderId, {
          localizeRemoteImages
        })
        if (out.importedNotes.length > 0) activeSync?.notifyLocalChange()
        return out
      })
    }
  )

  ipcMain.handle(
    'import:md-folder-dialog',
    async (_e, targetFolderId: string | null, localizeRemoteImages = false) => {
      const db = requireDb()
      const res = await dialog.showOpenDialog(mainWindow!, {
        title: '选择包含 Markdown 笔记的文件夹批量导入',
        properties: ['openDirectory']
      })
      if (res.canceled || res.filePaths.length === 0) return null
      return runDbWrite(async () => {
        const out = await importMarkdownFolder(db, res.filePaths[0], targetFolderId, {
          localizeRemoteImages
        })
        if (out.importedNotes.length > 0) activeSync?.notifyLocalChange()
        return out
      })
    }
  )

  ipcMain.handle(
    'import:dropped-paths',
    async (_e, filePaths: string[], targetFolderId: string | null) =>
      runDbWrite(async () => {
        const db = requireDb()
        const out = await importAnySupportedPaths(db, filePaths, targetFolderId)
        if (out.importedNotes.length > 0) activeSync?.notifyLocalChange()
        return out
      })
  )

  ipcMain.handle(
    'export:note',
    async (_e, noteId: string, format: 'md' | 'md_zip' | 'docx' | 'html' | 'pdf' | 'txt' | 'csv') => {
      const db = requireDb()
      const note = db.getNote(noteId)
      if (!note) throw new Error('笔记不存在')
      const baseName = sanitizeFileName(note.title || 'untitled')

      const extMap = {
        md: { ext: 'md', label: 'Markdown 文件' },
        md_zip: { ext: 'zip', label: 'Markdown 打包 (含图片)' },
        docx: { ext: 'docx', label: 'Word 文档' },
        html: { ext: 'html', label: '单文件 HTML' },
        pdf: { ext: 'pdf', label: 'PDF 文档' },
        txt: { ext: 'txt', label: '纯文本文件' },
        csv: { ext: 'csv', label: 'Excel 表格 (CSV)' }
      }
      const meta = extMap[format]

      const res = await dialog.showSaveDialog(mainWindow!, {
        title: `导出为 ${meta.label}`,
        defaultPath: `${baseName}.${meta.ext}`,
        filters: [{ name: meta.label, extensions: [meta.ext] }]
      })
      if (res.canceled || !res.filePath) return null

      if (format === 'md') {
        exportNoteToMarkdownFile(db, noteId, res.filePath, true)
      } else if (format === 'md_zip') {
        await exportToMarkdownZip(db, res.filePath, { noteId })
      } else if (format === 'docx') {
        await exportNoteToDocxFile(db, noteId, res.filePath)
      } else if (format === 'html') {
        exportNoteToHtmlFile(db, noteId, res.filePath)
      } else if (format === 'pdf') {
        const { html } = renderNoteToStandaloneHtml(db, noteId)
        await exportHtmlToPdf(html, res.filePath)
      } else if (format === 'txt') {
        exportNoteToTxtFile(db, noteId, res.filePath)
      } else if (format === 'csv') {
        exportNoteTablesToCsvFile(db, noteId, res.filePath)
      }
      return { filePath: res.filePath }
    }
  )

  ipcMain.handle('export:vault-zip', async (_e, folderId: string | null) => {
    const db = requireDb()
    const res = await dialog.showSaveDialog(mainWindow!, {
      title: folderId ? '导出文件夹为 Markdown 压缩包' : '导出全部笔记为 Markdown 压缩包',
      defaultPath: `markvault-export-${new Date().toISOString().slice(0, 10)}.zip`,
      filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }]
    })
    if (res.canceled || !res.filePath) return null
    const stats = await exportToMarkdownZip(db, res.filePath, { folderId })
    return { filePath: res.filePath, ...stats }
  })

  // ==================== Git Sync & New-Computer Restore ====================
  ipcMain.handle('git:get-config', () => {
    const db = requireDb()
    return configStore.getGitConfig(db.paths.root)
  })

  ipcMain.handle('git:update-config', (_e, patch: GitConfigUpdate) => {
    const db = requireDb()
    const updated = configStore.updateGitConfig(db.paths.root, patch)
    activeSync?.onConfigUpdated()
    return updated
  })

  ipcMain.handle(
    'git:test-connection',
    async (
      _e,
      params: {
        remoteUrl: string
        authType: GitAuthType
        username?: string
        token?: string
        gitBinaryPath?: string
      }
    ) => {
      let token = params.token
      if (!token && activeDb) {
        token = configStore.getDecryptedGitToken(activeDb.paths.root)
      }
      return testRemoteGitConnection({ ...params, token })
    }
  )

  ipcMain.on('sync:flush-ack', (_e, requestId: string) => {
    const resolver = pendingFlushResolvers.get(requestId)
    if (resolver) resolver()
  })

  ipcMain.handle('git:sync-now', async () => {
    if (!activeSync) throw new Error('尚未打开笔记仓库')
    return activeSync.syncNow('manual')
  })

  ipcMain.handle('git:pause', () => {
    if (!activeSync) throw new Error('尚未打开笔记仓库')
    return activeSync.pause()
  })

  ipcMain.handle('git:resume', () => {
    if (!activeSync) throw new Error('尚未打开笔记仓库')
    return activeSync.resume()
  })

  ipcMain.handle('git:status', () => {
    if (!activeSync) {
      return {
        state: 'unconfigured',
        lastSyncedAt: null,
        lastAttemptAt: null,
        nextSyncAt: null,
        nextRetryAt: null,
        retryAttempt: 0,
        ahead: 0,
        behind: 0,
        pendingChanges: false,
        lastError: null,
        conflictCount: 0,
        currentBranch: 'main'
      }
    }
    return activeSync.getStatus()
  })

  ipcMain.handle('git:logs', () => requireDb().listSyncLogs(50))

  ipcMain.handle('git:compress-history', async () => {
    if (!activeSync) throw new Error('尚未打开笔记仓库')
    return activeSync.compressGitHistory()
  })

  ipcMain.handle('git:clone-vault', async (_e, params: CloneVaultParams) => {
    const { vaultPath } = await cloneVaultFromGit(params)
    // Persist the remote config + token right away so new machine is immediately sync-ready!
    configStore.updateGitConfig(vaultPath, {
      remoteUrl: params.remoteUrl,
      branch: params.branch || 'main',
      authType: params.authType,
      username: params.username || '',
      token: params.token,
      gitBinaryPath: params.gitBinaryPath || '',
      autoSyncEnabled: true
    })
    return openVault(vaultPath)
  })
}

app.whenReady().then(() => {
  configStore = new ConfigStore(app.getPath('userData'), createOsCryptoAdapter())
  nativeTheme.themeSource = configStore.getAppConfig().theme

  // Serve local Vault assets securely via vault-asset://vault/assets/2026/12/xxx.png
  protocol.handle('vault-asset', (request) => {
    if (!activeDb) {
      return new Response('No active vault', { status: 404 })
    }
    try {
      const url = new URL(request.url)
      const relPath = decodeURIComponent(url.pathname).replace(/^\/+/, '')
      const fullPath = resolveInsideVault(activeDb.paths.root, relPath)
      if (!fs.existsSync(fullPath)) {
        return new Response('Asset not found', { status: 404 })
      }
      return net.fetch(pathToFileURL(fullPath).toString())
    } catch {
      return new Response('Forbidden', { status: 403 })
    }
  })

  registerIpcHandlers()
  buildAppMenu()

  // Auto-open last used vault if it still exists on disk
  const lastVault = configStore.getAppConfig().currentVaultPath
  if (lastVault && fs.existsSync(lastVault)) {
    try {
      openVault(lastVault)
    } catch {
      // Let welcome screen handle recovery
    }
  }

  createWindow()

  // System wake & unlock triggers (B2)
  powerMonitor.on('resume', () => {
    activeSync?.notifySystemResume()
  })
  powerMonitor.on('unlock-screen', () => {
    activeSync?.notifySystemResume()
  })

  // Periodic online state monitor (30s): transition offline -> online triggers immediate sync
  lastOnlineState = net.isOnline()
  onlineWatcherTimer = setInterval(() => {
    const nowOnline = net.isOnline()
    if (nowOnline && !lastOnlineState) {
      activeSync?.notifyNetworkOnline()
    } else if (!nowOnline && lastOnlineState) {
      activeSync?.notifyNetworkOffline()
    }
    lastOnlineState = nowOnline
  }, 30_000)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('before-quit', (event) => {
  if (isQuitting) return
  if (activeDb && activeSync) {
    const cfg = configStore.getGitConfig(activeDb.paths.root)
    if (cfg.syncOnQuit && (activeDb.hasUnsnapshottedChanges() || activeSync.getStatus().ahead > 0)) {
      event.preventDefault()
      isQuitting = true
      // Quit-time sync with an 8s safety timeout: local snapshot/commit is safe even if remote push times out
      let timedOut = false
      const timeout = new Promise<void>((resolve) =>
        setTimeout(() => {
          timedOut = true
          resolve()
        }, 8000)
      )
      Promise.race([activeSync.syncNow('quit').then(() => undefined), timeout])
        .catch(() => undefined)
        .finally(() => {
          if (timedOut && activeDb) {
            try {
              activeDb.addSyncLog({
                status: 'noop',
                message: '退出时未能上传，下次启动将自动同步',
                durationMs: 8000
              })
            } catch {
              // ignore
            }
          }
          closeActiveVault()
          app.quit()
        })
      return
    }
  }
  isQuitting = true
  if (onlineWatcherTimer) {
    clearInterval(onlineWatcherTimer)
    onlineWatcherTimer = null
  }
  closeActiveVault()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

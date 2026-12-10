import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { GlobalShortcutManager, normalizeGlobalAccelerator } from '../src/main/core/globalShortcutManager'
import {
  extractAssetRefsFromMarkdown,
  extractSummaryAndWordCount,
  findMarkdownImages,
  normalizeVaultAssetRef,
  resolveInsideVault,
  resolveVaultAssetPath,
  sanitizeFileName,
  toPosixPath
} from '../src/main/core/pathUtils'
import { mergeSqliteDatabases } from '../src/main/core/sqliteMerger'
import { DEFAULT_INSTALLED_BUILTIN_IDS, PluginStore } from '../src/main/plugins/pluginStore'
import { WORKBENCH_PLUGIN_MANIFESTS } from '../src/shared/workbenchPlugins'
import { OFFICIAL_PLUGIN_CATALOG } from '../src/renderer/src/utils/pluginRuntime'
import { normalizeWinDetectedWindows } from '../src/main/plugins/screenshotService'
import { formatOcrRegions, normalizeOcrJsonPayload } from '../src/main/plugins/workbenchService'
import { resolveGitNullHooksPath } from '../src/main/sync/pipeline'
import { previewImageSrc, sanitizeNoteHtml } from '../src/shared/noteHtml'
import { clampPinPositionToArea, computeInitialPinBounds } from '../src/shared/pinGeometry'
import { fitWindowToWorkArea } from '../src/shared/windowLayout'
import {
  markdownToTiptapHtml,
  resolveVaultAssetUrl
} from '../src/renderer/src/components/editor/markdownBridge'
import { formatShortcut } from '../src/shared/shortcutFormat'
import {
  clearMarkdownPreviewCaches,
  renderMarkdownWithToc
} from '../src/renderer/src/utils/markdown'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('Windows (win32) Cross-Platform Compatibility & Whole-System Functional Verification', () => {
  it('guards Windows reserved device names, illegal characters, and trailing dots/spaces in paths', () => {
    const reserved = ['CON', 'con', 'PRN', 'AUX', 'NUL', 'COM1', 'COM9', 'LPT1', 'LPT9', 'con.txt', 'NUL.md']
    for (const name of reserved) {
      expect(sanitizeFileName(name, 'safe-note')).toBe('safe-note')
    }

    expect(sanitizeFileName('Quarterly: Report <2026> "Final" | v1?.md')).toBe(
      'Quarterly_ Report _2026_ _Final_ _ v1_.md'
    )
    expect(sanitizeFileName('trailing-dots-and-spaces. . .   ')).toBe('trailing-dots-and-spaces')
    expect(sanitizeFileName('正常中文标题 2026')).toBe('正常中文标题 2026')

    const vaultDir = makeTempDir('mv-win-paths-')
    expect(() => resolveInsideVault(vaultDir, 'assets/CON/image.png')).toThrow()
    expect(() => resolveInsideVault(vaultDir, 'assets/2026/NUL.png')).toThrow()
    expect(() => resolveInsideVault(vaultDir, 'assets/folder./image.png')).toThrow()
    expect(() => resolveInsideVault(vaultDir, 'assets/folder /image.png')).toThrow()
    expect(() => resolveInsideVault(vaultDir, 'assets/2026/bad:name.png')).toThrow()
    expect(() => resolveVaultAssetPath(vaultDir, 'exports/not-an-asset.png')).toThrow()

    const resolvedWinRel = resolveInsideVault(vaultDir, 'assets\\2026\\12\\diagram.png')
    expect(resolvedWinRel).toBe(path.join(vaultDir, 'assets', '2026', '12', 'diagram.png'))
    expect(toPosixPath('assets\\2026\\12\\diagram.png')).toBe('assets/2026/12/diagram.png')
  })

  it('normalizes Windows backslash asset links across Markdown preview, Tiptap bridge, HTML sanitizer, and orphan scanner', () => {
    expect(normalizeVaultAssetRef('assets\\2026\\12\\a.png')).toBe('assets/2026/12/a.png')
    expect(normalizeVaultAssetRef('.\\assets\\2026\\12\\b.png')).toBe('assets/2026/12/b.png')
    expect(normalizeVaultAssetRef('..\\assets\\2026\\12\\c.png')).toBe('assets/2026/12/c.png')
    expect(resolveVaultAssetUrl('assets\\2026\\12\\a.png')).toBe(
      'vault-asset://vault/assets/2026/12/a.png'
    )
    expect(resolveVaultAssetUrl('.\\assets\\2026\\12\\b.png')).toBe(
      'vault-asset://vault/assets/2026/12/b.png'
    )
    expect(resolveVaultAssetUrl('https://example.com/img.png')).toBe('https://example.com/img.png')
    expect(previewImageSrc('assets\\2026\\12\\raw.png')).toBe(
      'vault-asset://vault/assets/2026/12/raw.png'
    )
    expect(previewImageSrc('.\\assets\\2026\\12\\raw2.png')).toBe(
      'vault-asset://vault/assets/2026/12/raw2.png'
    )

    const winMd = [
      '# Windows 资源兼容测试',
      '',
      '![架构图](assets\\2026\\12\\arch.png)',
      '![相对路径图](.\\assets\\2026\\12\\rel.png)',
      '<img src="assets\\2026\\12\\inline.png" width="60%" alt="内联图" />'
    ].join('\r\n')

    const refs = extractAssetRefsFromMarkdown(winMd)
    expect(refs).toEqual([
      'assets/2026/12/arch.png',
      'assets/2026/12/rel.png',
      'assets/2026/12/inline.png'
    ])

    clearMarkdownPreviewCaches()
    const preview = renderMarkdownWithToc(winMd)
    expect(preview.html).toContain('vault-asset://vault/assets/2026/12/arch.png')
    expect(preview.html).toContain('vault-asset://vault/assets/2026/12/rel.png')
    expect(preview.html).toContain('vault-asset://vault/assets/2026/12/inline.png')

    const tiptapHtml = markdownToTiptapHtml(winMd)
    expect(tiptapHtml).toContain('vault-asset://vault/assets/2026/12/arch.png')
    expect(tiptapHtml).toContain('vault-asset://vault/assets/2026/12/rel.png')
    expect(tiptapHtml).toContain('vault-asset://vault/assets/2026/12/inline.png')

    const sanitized = sanitizeNoteHtml('<img src=".\\assets\\2026\\12\\direct.png" alt="d" />', {
      vaultPreview: true
    })
    expect(sanitized).toContain('src="vault-asset://vault/assets/2026/12/direct.png"')
  })

  it('handles Windows CRLF (\\r\\n) line endings cleanly in frontmatter summary and all 4 Markdown image syntaxes', () => {
    const crlfDoc = [
      '---',
      'title: Windows 笔记',
      'tags: [win32, test]',
      '---',
      '# 跨平台摘要校验',
      '',
      '这是一段包含 Windows CRLF 换行符的 Markdown 正文内容。'
    ].join('\r\n')

    const lfDoc = crlfDoc.replace(/\r\n/g, '\n')
    expect(extractSummaryAndWordCount(crlfDoc)).toEqual(extractSummaryAndWordCount(lfDoc))
    expect(extractSummaryAndWordCount(crlfDoc).summary).not.toContain('title:')

    const crlfImagesMd = [
      '![标准图](./imgs/pic1.png "标题")',
      '![[attachments/pic2.webp|600]]',
      '<img src="imgs/pic3.jpg" alt="HTML图" />',
      '',
      '```markdown',
      '![代码块内忽略](imgs/ignored.png)',
      '[ignored-ref]: imgs/ignored-ref.png',
      '```',
      '',
      '[ref-logo]: ./imgs/logo.svg "Logo"',
      '[ref-plain]: imgs\\win-shot.png'
    ].join('\r\n')

    const matches = findMarkdownImages(crlfImagesMd)
    expect(matches.map((m) => m.src)).toEqual([
      './imgs/pic1.png',
      'attachments/pic2.webp',
      'imgs/pic3.jpg',
      './imgs/logo.svg',
      'imgs\\win-shot.png'
    ])
    expect(matches.filter((m) => m.isRefDef).length).toBe(2)
  })

  it('normalizes Windows PowerShell 5.1 single-object JSON outputs for OCR & window detection and resolves NUL Git hooksPath', () => {
    expect(resolveGitNullHooksPath('win32')).toBe('NUL')
    expect(resolveGitNullHooksPath('darwin')).toBe('/dev/null')
    expect(resolveGitNullHooksPath('linux')).toBe('/dev/null')

    // PowerShell 5.1 ConvertTo-Json unwraps 1-element arrays into a single object and empty into null
    expect(normalizeOcrJsonPayload(null)).toEqual([])
    const singleOcrObj = { text: '单行识别文本', x: 12, y: 24, width: 180, height: 26 }
    const normalizedSingleOcr = normalizeOcrJsonPayload(singleOcrObj)
    expect(normalizedSingleOcr).toEqual([singleOcrObj])
    expect(formatOcrRegions(normalizedSingleOcr).text).toBe('单行识别文本')

    const multiRegions = normalizeOcrJsonPayload([
      { text: '订单号', x: 10, y: 10, width: 60, height: 22 },
      { text: 'MV-2026', x: 140, y: 11, width: 90, height: 22 },
      { text: '状态：已完成', x: 10, y: 48, width: 120, height: 22 }
    ])
    const formatted = formatOcrRegions(multiRegions)
    expect(formatted.text).toBe('订单号 MV-2026\n状态：已完成')
    expect(formatted.table).toBe('订单号\tMV-2026\n状态：已完成')

    expect(normalizeWinDetectedWindows(null)).toEqual([])
    const singleWin = {
      ownerName: 'Visual Studio Code',
      title: 'App.tsx',
      x: -1920,
      y: 0,
      width: 1920,
      height: 1040
    }
    expect(normalizeWinDetectedWindows(singleWin)).toEqual([singleWin])
    expect(normalizeWinDetectedWindows([singleWin])).toEqual([singleWin])
  })

  it('formats shortcuts and enforces Windows global shortcut conflict detection & multi-monitor negative coordinates', () => {
    expect(formatShortcut('Mod+Shift+J', false)).toBe('Ctrl+Shift+J')
    expect(formatShortcut('Mod+Shift+J', true)).toBe('⌘⇧J')
    expect(formatShortcut('CmdOrCtrl+K', false)).toBe('Ctrl+K')
    expect(formatShortcut('Alt+Shift+Space', false)).toBe('Alt+Shift+Space')
    expect(formatShortcut('Alt+Shift+Space', true)).toBe('⌥⇧Space')
    expect(formatShortcut('Super+V', false)).toBe('Win+V')
    expect(formatShortcut('Command+N', false)).toBe('Win+N')
    expect(normalizeGlobalAccelerator('ctrl+alt+shift+j')).toBe('Control+Alt+Shift+J')

    const shortcutDir = makeTempDir('mv-win-shortcuts-')
    const registered = new Set<string>()
    const triggered: string[] = []
    const winMgr = new GlobalShortcutManager({
      userDataDir: shortcutDir,
      platform: 'win32',
      registerAccelerator: (accel) => {
        registered.add(accel)
        return true
      },
      unregisterAccelerator: (accel) => {
        registered.delete(accel)
      },
      onTrigger: (id) => {
        triggered.push(id)
      }
    })

    try {
      const initial = winMgr.registerAll()
      expect(initial.platform).toBe('win32')
      expect(initial.engine).toBe('electron')
      expect(initial.highPrioritySupported).toBe(false)
      expect(initial.highPriorityEnabled).toBe(false)
      expect(initial.items.every((item) => item.registered)).toBe(true)

      // On Windows, CommandOrControl maps to Control, so CommandOrControl+Shift+J conflicts with Control+Shift+J
      winMgr.updateItem('openJsonTool', { accelerator: 'Control+Shift+J', enabled: true })
      expect(() =>
        winMgr.updateItem('openSqlTool', { accelerator: 'CommandOrControl+Shift+J', enabled: true })
      ).toThrow(/已被「打开 JSON 工具」使用/)

      winMgr.setPaused(true)
      expect(registered.size).toBe(0)
      winMgr.setPaused(false)
      expect(registered.size).toBe(initial.items.length)

      expect(winMgr.trigger('openClipboardHistory')).toBe(true)
      expect(triggered).toEqual(['openClipboardHistory'])
    } finally {
      winMgr.destroy()
    }

    // Multi-monitor negative coordinates (secondary monitor positioned left/above primary on Windows)
    const leftMonitorWorkArea = { x: -1920, y: -240, width: 1920, height: 1040 }
    const fitted = fitWindowToWorkArea(
      leftMonitorWorkArea,
      { width: 1120, height: 740 },
      { width: 620, height: 420 },
      48
    )
    expect(fitted.x).toBeGreaterThanOrEqual(-1920)
    expect(fitted.x + fitted.width).toBeLessThanOrEqual(0)
    expect(fitted.y).toBeGreaterThanOrEqual(-240)

    const pinBounds = computeInitialPinBounds(
      400,
      300,
      { x: -1200, y: 120 },
      leftMonitorWorkArea
    )
    expect(pinBounds.x).toBeGreaterThanOrEqual(-1920)
    expect(pinBounds.x + pinBounds.width).toBeLessThanOrEqual(0)
    const clampedPin = clampPinPositionToArea(-2500, -600, 300, 200, leftMonitorWorkArea)
    expect(clampedPin.x).toBeGreaterThanOrEqual(-1920 - 300)
    expect(clampedPin.y).toBeGreaterThanOrEqual(-240)
  })

  it('verifies Windows packaging assets, PowerShell OCR helper safety, and main-process platform guards', () => {
    const rootDir = path.resolve(__dirname, '..')
    const builderYml = fs.readFileSync(path.join(rootDir, 'electron-builder.yml'), 'utf8')
    expect(builderYml).toContain('from: native/windows/markvault-ocr.ps1')
    expect(builderYml).toContain('icon: build/icon.png')

    // Verify Windows icon PNG exists and has >= 256x256 dimensions required by electron-builder NSIS/portable
    const iconBuf = fs.readFileSync(path.join(rootDir, 'build/icon.png'))
    expect(iconBuf[0]).toBe(0x89)
    expect(iconBuf.toString('ascii', 1, 4)).toBe('PNG')
    const iconWidth = iconBuf.readUInt32BE(16)
    const iconHeight = iconBuf.readUInt32BE(20)
    expect(iconWidth).toBeGreaterThanOrEqual(256)
    expect(iconHeight).toBeGreaterThanOrEqual(256)

    // Verify PowerShell OCR helper guarantees JSON array output and Bypass execution policy
    const psScript = fs.readFileSync(path.join(rootDir, 'native/windows/markvault-ocr.ps1'), 'utf8')
    expect(psScript).toContain('if ($regions.Count -eq 0)')
    expect(psScript).toContain('elseif ($regions.Count -eq 1)')

    const workbenchSrc = fs.readFileSync(
      path.join(rootDir, 'src/main/plugins/workbenchService.ts'),
      'utf8'
    )
    expect(workbenchSrc).toContain("'-ExecutionPolicy', 'Bypass'")

    // Verify afterSign hook exits immediately when building Windows artifacts
    const afterSignSrc = fs.readFileSync(path.join(rootDir, 'scripts/after-sign-mac.cjs'), 'utf8')
    expect(afterSignSrc).toContain("if (context.electronPlatformName !== 'darwin') return")

    // Verify main-process Windows compatibility contracts
    const mainSrc = fs.readFileSync(path.join(rootDir, 'src/main/index.ts'), 'utf8')
    expect(mainSrc).toContain("app.setAppUserModelId('com.markvault.app')")
    expect(mainSrc).toContain('shell.showItemInFolder(path.normalize(path.resolve(filePath)))')
    expect(mainSrc).toContain("handle('plugin-window:minimize'")
    // scheduleExternalAppSwitchCheck must run on Windows so Clipboard History auto-paste knows an external app was active
    const switchCheckFn = mainSrc.slice(
      mainSrc.indexOf('function scheduleExternalAppSwitchCheck(): void {'),
      mainSrc.indexOf('function activatePidMac(')
    )
    expect(switchCheckFn).not.toMatch(/^\s*if \(process\.platform !== 'darwin'\) return/m)
    expect(switchCheckFn).toContain("if (process.platform === 'darwin') {\n      void captureFrontmostExternalPidMac()\n    }")

    // Standalone frameless plugin windows expose minimize button end-to-end
    const preloadSrc = fs.readFileSync(path.join(rootDir, 'src/preload/index.ts'), 'utf8')
    expect(preloadSrc).toContain("minimizePluginWindow: (): Promise<boolean> =>")
    const sheetSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/src/ui/Sheet.tsx'), 'utf8')
    expect(sheetSrc).toContain('label="最小化窗口"')
  })

  it('executes whole-system end-to-end functional flow across Vault, Notes, CRLF Tasks, Daily, Reminders, Lock, Swap, 3-Way Merge, and Plugins', () => {
    const vaultA = makeTempDir('mv-e2e-vault-a-')
    const vaultB = makeTempDir('mv-e2e-vault-b-')
    const userDataDir = makeTempDir('mv-e2e-userdata-')
    const dbA = new VaultDatabase(vaultA, 'Win11-Workstation', { deferStartupBackup: true })

    try {
      // 1. Folders, Tags, Notes, WikiLinks & FTS Search
      const folder = dbA.createFolder('跨平台项目', null)
      const subFolder = dbA.createFolder('Windows 适配', folder.id)
      const tag = dbA.createOrGetTag('win32', '#2563eb')

      const specNote = dbA.createNote({
        folderId: subFolder.id,
        title: 'Windows 桌面规范',
        contentMd: '# Windows 桌面规范\r\n\r\n- [ ] 验证托盘菜单\r\n- [x] 验证任务栏通知\r\n'
      })
      dbA.addTagToNote(specNote.id, tag.id)

      const savedAtt = dbA.saveAttachmentBuffer(
        Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
        'demo.png',
        'image/png'
      )
      const winBackslashRel = savedAtt.relPath.replace(/\//g, '\\')

      const overviewNote = dbA.createNote({
        folderId: folder.id,
        title: '发布总览',
        contentMd: `详见 [[Windows 桌面规范]] 与附件 ![示意图](${winBackslashRel})。`
      })
      expect(dbA.cleanupOrphanAttachments().removedFiles).toBe(0)

      expect(dbA.listNotes({ folderId: folder.id }).length).toBe(2)
      expect(dbA.getBacklinks(specNote.id).map((n) => n.id)).toEqual([overviewNote.id])
      expect(dbA.searchNotes('托盘菜单').some((r) => r.note.id === specNote.id)).toBe(true)

      // 2. Cross-note task aggregator & CRLF task toggling
      const openTasks = dbA.listNoteTasks({ includeDone: false })
      expect(openTasks.some((t) => t.noteId === specNote.id && t.text.includes('验证托盘菜单'))).toBe(
        true
      )
      const specTask = openTasks.find((t) => t.noteId === specNote.id)!
      const toggled = dbA.toggleNoteTaskLine(specNote.id, specTask.lineIndex)
      expect(toggled?.contentMd).toContain('- [x] 验证托盘菜单')

      // 3. Daily journal, memos, reminders & writing insights
      const memoRes = dbA.appendDailyMemo('完成 Windows 11 高分屏与 PowerShell OCR 联调', '2026-12-10')
      expect(memoRes.createdNote).toBe(true)
      const dailySummary = dbA.getDailySummary('2026-12-10', true)
      expect(dailySummary?.memos.length).toBe(1)

      const dueReminder = dbA.createReminder({
        title: '打包 Windows NSIS 安装包',
        remindAt: Date.now() - 1000,
        noteId: specNote.id
      })
      expect(dbA.getReminderBadgeCounts().dueCount).toBe(1)
      dbA.toggleReminderDone(dueReminder.id, true)
      expect(dbA.getReminderBadgeCounts().completedTodayCount).toBe(1)
      expect(dbA.getWritingInsights(14).totalNotes).toBeGreaterThanOrEqual(3)

      // 4. Version history & Note Privacy Lock
      const manualVer = dbA.saveManualNoteVersion(specNote.id, '里程碑快照')
      dbA.updateNote(specNote.id, { contentMd: '# Windows 桌面规范\n\n临时改动' })
      const restored = dbA.restoreNoteVersion(specNote.id, manualVer.id)
      expect(restored.contentMd).toContain('验证托盘菜单')

      dbA.setLockPassword('WinVault#2026', '工作台密码')
      dbA.setNoteLocked(specNote.id, true)
      expect(dbA.getNoteLockFlag(specNote.id)).toBe(true)
      expect(dbA.verifyLockPassword('wrong')).toBe(false)
      expect(dbA.verifyLockPassword('WinVault#2026')).toBe(true)

      // 5. Multi-device 3-way SQLite merge & Windows-safe close-before-rename swap
      const baseSnap = path.join(vaultB, 'base.sqlite')
      const remoteSnap = path.join(vaultB, 'remote.sqlite')
      const localSnap = path.join(vaultB, 'local.sqlite')
      const mergedOut = path.join(vaultB, 'merged.sqlite')
      dbA.vacuumWorkingInto(baseSnap)
      fs.copyFileSync(baseSnap, remoteSnap)

      // Simulate edits on Device A (Windows) and Device B (macOS) concurrently
      dbA.createNote({ title: 'Windows 端新增笔记', contentMd: '来自 Windows 设备' })
      dbA.vacuumWorkingInto(localSnap)

      const dbRemote = new VaultDatabase(makeTempDir('mv-remote-sim-'), 'MacBook-Pro', {
        deferStartupBackup: true
      })
      let remoteCreatedId = ''
      try {
        dbRemote.swapWorkingDatabaseFromFile(remoteSnap, 'manual')
        const remoteCreated = dbRemote.createNote({
          title: 'macOS 端新增笔记',
          contentMd: '来自 macOS 设备'
        })
        remoteCreatedId = remoteCreated.id
        dbRemote.vacuumWorkingInto(remoteSnap)
      } finally {
        dbRemote.close()
      }

      const report = mergeSqliteDatabases({
        localDbPath: localSnap,
        remoteDbPath: remoteSnap,
        baseDbPath: baseSnap,
        outputDbPath: mergedOut
      })
      expect(report.insertedNotes).toBe(1)
      expect(report.conflictCopiesCreated).toBe(0)

      const swapRes = dbA.swapWorkingDatabaseFromFile(mergedOut, 'pre-sync')
      expect(swapRes.changedNoteIds).toContain(remoteCreatedId)
      expect(dbA.getNote(remoteCreatedId)?.title).toBe('macOS 端新增笔记')
      expect(dbA.runHealthCheck().ok).toBe(true)

      // 6. Core pre-installed built-ins (5), Workbench plugins, and 58-plugin Official Catalog
      const pluginStore = new PluginStore(userDataDir)
      const initialPlugins = pluginStore.listPlugins()
      expect(initialPlugins).toHaveLength(DEFAULT_INSTALLED_BUILTIN_IDS.length)
      expect(initialPlugins.some((p) => p.manifest.id === 'builtin.clipboard-history')).toBe(true)
      expect(initialPlugins.some((p) => p.manifest.id === 'builtin.screenshot-pin')).toBe(true)
      expect(OFFICIAL_PLUGIN_CATALOG).toHaveLength(58)
      const ocrManifest = WORKBENCH_PLUGIN_MANIFESTS.find((m) => m.id === 'builtin.ocr-tool')!
      expect(ocrManifest).toBeDefined()
      const afterOcrInstall = pluginStore.installManifest(ocrManifest)
      expect(afterOcrInstall.plugins.some((p) => p.manifest.id === 'builtin.ocr-tool')).toBe(true)
    } finally {
      dbA.close()
    }
  })
})

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildUniqueMarkdownFileNames,
  copyFilesToClipboard
} from '../src/main/core/fileClipboard'
import { exportNoteToMarkdownFile } from '../src/main/core/converter'
import { VaultDatabase } from '../src/main/core/database'
import { sanitizeFileName } from '../src/main/core/pathUtils'

const launch = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({
  execFile: Object.assign(vi.fn(), { [Symbol.for('nodejs.util.promisify.custom')]: launch })
}))

const tempDirs: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  launch.mockReset()
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('multi-file Markdown clipboard export', () => {
  it('builds collision-free, cross-platform safe .md filenames', () => {
    const longCjk = '退货包裹单重复生成零售退单问题排查报告'.repeat(6) // 114 CJK chars = 342 UTF-8 bytes
    const names = buildUniqueMarkdownFileNames(
      [
        '排查报告.md',
        '排查报告',
        'REPORT',
        'report.MD',
        '   ',
        longCjk,
        longCjk
      ],
      sanitizeFileName
    )

    expect(names[0]).toBe('排查报告.md')
    expect(names[1]).toBe('排查报告-2.md')
    expect(names[2]).toBe('REPORT.md')
    expect(names[3]).toBe('report-2.md')
    expect(names[4]).toBe('无标题笔记.md')
    expect(names[5]).not.toBe(names[6])
    expect(names[5].endsWith('.md')).toBe(true)
    expect(names[6].endsWith('-2.md')).toBe(true)
    expect(Buffer.byteLength(names[5], 'utf8')).toBeLessThanOrEqual(255)
    expect(Buffer.byteLength(names[6], 'utf8')).toBeLessThanOrEqual(255)
  })

  it.skipIf(!['win32', 'darwin'].includes(process.platform))(
    'exports multiple notes from a folder into self-contained staged .md files and writes all references in order',
    async () => {
      const vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-copy-md-vault-'))
      tempDirs.push(vaultDir)
      const db = new VaultDatabase(vaultDir, 'MacBook')

      try {
        const folder = db.createFolder('小熊', null)
        const n1 = db.createNote({
          folderId: folder.id,
          title: '退货包裹单排查报告-开发版',
          contentMd: '# 开发版\n\n详细排查结论。'
        })
        const n2 = db.createNote({
          folderId: folder.id,
          title: '退货包裹单排查报告-开发版',
          contentMd: '# 补充版\n\n复现步骤。'
        })
        const n3 = db.createNote({
          folderId: folder.id,
          title: '退货包裹单排查报告-业务版.md',
          contentMd: '# 业务版\n\n影响范围。'
        })

        const selected = [n1, n2, n3]
        const fileNames = buildUniqueMarkdownFileNames(
          selected.map((n) => n.title),
          sanitizeFileName
        )
        expect(fileNames).toEqual([
          '退货包裹单排查报告-开发版.md',
          '退货包裹单排查报告-开发版-2.md',
          '退货包裹单排查报告-业务版.md'
        ])

        launch.mockResolvedValueOnce({ stdout: '' })
        const writtenPaths: string[] = []
        await copyFilesToClipboard(
          selected.map((note, idx) => ({
            fileName: fileNames[idx],
            writeFile: (fp) => {
              writtenPaths.push(fp)
              exportNoteToMarkdownFile(db, note.id, fp, {
                includeAssets: false,
                inlineAssets: true
              })
            }
          }))
        )

        expect(writtenPaths).toHaveLength(3)
        tempDirs.push(path.dirname(writtenPaths[0]))
        expect(new Set(writtenPaths.map((p) => path.dirname(p))).size).toBe(1)
        expect(fs.readFileSync(writtenPaths[0], 'utf8')).toContain('详细排查结论。')
        expect(fs.readFileSync(writtenPaths[1], 'utf8')).toContain('复现步骤。')
        expect(fs.readFileSync(writtenPaths[2], 'utf8')).toContain('影响范围。')

        expect(launch).toHaveBeenCalledTimes(1)
        const [, args, opts] = launch.mock.calls[0]
        const copied =
          process.platform === 'darwin'
            ? args.slice(-3)
            : JSON.parse(opts.env.MARKVAULT_CLIPBOARD_FILES)
        expect(copied).toEqual(writtenPaths)
      } finally {
        db.close()
      }
    }
  )

  it.skipIf(!['win32', 'darwin'].includes(process.platform))(
    'rejects invalid filenames and cleans up staged directory on failure',
    async () => {
      await expect(copyFilesToClipboard([])).rejects.toThrow('没有可复制的文件')
      await expect(
        copyFilesToClipboard([{ fileName: '../escape.md', writeFile: vi.fn() }])
      ).rejects.toThrow('文件名无效')

      let stagedDir = ''
      launch.mockRejectedValueOnce(new Error('pasteboard failed'))
      await expect(
        copyFilesToClipboard([
          {
            fileName: 'ok.md',
            writeFile: (fp) => {
              stagedDir = path.dirname(fp)
              fs.writeFileSync(fp, '# ok', 'utf8')
            }
          }
        ])
      ).rejects.toThrow('无法写入系统剪贴板')
      expect(stagedDir).not.toBe('')
      expect(fs.existsSync(stagedDir)).toBe(false)
    }
  )

  it('wires Cmd/Ctrl+C in sidebar (including row/folder buttons) and tabs to self-contained MD copy with embedded image counts', () => {
    const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
    const main = read('src/main/index.ts')
    const listPanel = read('src/renderer/src/components/NoteListPanel.tsx')
    const tabsBar = read('src/renderer/src/components/NoteTabsBar.tsx')
    const app = read('src/renderer/src/App.tsx')
    const noteMenu = read('src/renderer/src/components/NoteMenu.tsx')

    expect(main).toContain('includeAssets: false,')
    expect(main).toContain('inlineAssets: true')
    expect(main).toContain('assetCount += stats.assetCount')
    expect(main).toContain('missingAssets += stats.missingAssets.length')
    expect(main).toContain('return copyNotesAsMarkdownFiles([noteId])')

    expect(listPanel).toContain('allowBtnCopy')
    expect(listPanel).toContain("btn?.closest('[data-note-id], [data-folder-id]')")
    expect(listPanel).toContain("copyFileShortcut: 'Mod+C'")
    expect(tabsBar).toContain("e.key.toLowerCase() === 'c'")
    expect(tabsBar).toContain('onCopyNoteFile(t.id)')
    expect(noteMenu).toContain('shortcut: context.copyFileShortcut')
    expect(app).toContain('已内嵌 ${assetCount} 张图片')
    expect(app).toContain('${missingAssets} 张缺失')
  })
})

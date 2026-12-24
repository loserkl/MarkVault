import { EventEmitter } from 'node:events'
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
const spawnMock = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({
  execFile: Object.assign(vi.fn(), { [Symbol.for('nodejs.util.promisify.custom')]: launch }),
  spawn: spawnMock
}))

function createMockWriterProcess(events: string[], opts?: { ready?: boolean; exitCode?: number; error?: Error }) {
  const proc = new EventEmitter() as EventEmitter & {
    stdin: EventEmitter & { end: () => void }
    stdout: EventEmitter
    stderr: EventEmitter
    kill: () => boolean
  }
  let ended = false
  proc.stdin = Object.assign(new EventEmitter(), {
    end: () => {
      if (ended) return
      ended = true
      events.push('writer:release')
      queueMicrotask(() => {
        proc.emit('close', opts?.exitCode ?? 0, null)
      })
    }
  })
  proc.stdout = new EventEmitter()
  proc.stderr = new EventEmitter()
  proc.kill = vi.fn(() => {
    events.push('writer:kill')
    queueMicrotask(() => proc.emit('close', null, 'SIGKILL'))
    return true
  })
  queueMicrotask(() => {
    if (opts?.error) {
      proc.emit('error', opts.error)
      return
    }
    if (opts?.ready === false) {
      proc.stderr.emit('data', 'pasteboard failed')
      proc.emit('close', opts.exitCode ?? 1, null)
      return
    }
    events.push('writer:ready')
    proc.stdout.emit('data', 'READY\n')
  })
  return proc
}

const tempDirs: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  launch.mockReset()
  spawnMock.mockReset()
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

        const events: string[] = []
        const writtenPaths: string[] = []
        if (process.platform === 'darwin') {
          spawnMock.mockImplementationOnce(() => createMockWriterProcess(events))
          launch.mockImplementationOnce(async () => {
            events.push('pboard:verify')
            return { stdout: JSON.stringify(writtenPaths) }
          })
        } else {
          launch.mockResolvedValueOnce({ stdout: '' })
        }
        const lockSpy = vi.fn()
        const runWrite = async <T,>(fn: () => Promise<T>): Promise<T> => {
          lockSpy()
          events.push('lock:enter')
          try {
            return await fn()
          } finally {
            events.push('lock:exit')
          }
        }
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
          })),
          { runWrite }
        )

        expect(writtenPaths).toHaveLength(3)
        tempDirs.push(path.dirname(writtenPaths[0]))
        expect(new Set(writtenPaths.map((p) => path.dirname(p))).size).toBe(1)
        expect(fs.readFileSync(writtenPaths[0], 'utf8')).toContain('详细排查结论。')
        expect(fs.readFileSync(writtenPaths[1], 'utf8')).toContain('复现步骤。')
        expect(fs.readFileSync(writtenPaths[2], 'utf8')).toContain('影响范围。')
        expect(lockSpy).toHaveBeenCalledTimes(1)

        if (process.platform === 'darwin') {
          expect(spawnMock).toHaveBeenCalledTimes(1)
          expect(launch).toHaveBeenCalledTimes(1)
          expect(spawnMock.mock.calls[0][1].slice(-3)).toEqual(writtenPaths)
          // Writer must stay alive while pboard readback verifies public.file-url
          expect(events).toEqual([
            'lock:enter',
            'writer:ready',
            'pboard:verify',
            'writer:release',
            'lock:exit'
          ])
        } else {
          expect(launch).toHaveBeenCalledTimes(1)
          const [, , opts] = launch.mock.calls[0]
          expect(JSON.parse(opts.env.MARKVAULT_CLIPBOARD_FILES)).toEqual(writtenPaths)
        }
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
      if (process.platform === 'darwin') {
        spawnMock.mockImplementationOnce(() =>
          createMockWriterProcess([], { ready: false, exitCode: 1 })
        )
      } else {
        launch.mockRejectedValueOnce(new Error('pasteboard failed'))
      }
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

  it.skipIf(process.platform !== 'darwin')(
    'retries macOS pasteboard write if first readback misses committed entries, and cleans up if verification still fails',
    async () => {
      const events: string[] = []
      let stagedPath = ''
      spawnMock
        .mockImplementationOnce(() => createMockWriterProcess(events))
        .mockImplementationOnce(() => createMockWriterProcess(events))
      launch
        .mockImplementationOnce(async () => {
          events.push('pboard:verify-miss')
          return { stdout: '[]' }
        })
        .mockImplementationOnce(async () => {
          events.push('pboard:verify-hit')
          return { stdout: JSON.stringify([stagedPath]) }
        })

      await copyFilesToClipboard([
        {
          fileName: 'retry.md',
          writeFile: (fp) => {
            stagedPath = fp
            fs.writeFileSync(fp, '# retry', 'utf8')
          }
        }
      ])
      tempDirs.push(path.dirname(stagedPath))
      expect(spawnMock).toHaveBeenCalledTimes(2)
      expect(events).toEqual([
        'writer:ready',
        'pboard:verify-miss',
        'writer:release',
        'writer:ready',
        'pboard:verify-hit',
        'writer:release'
      ])

      let failedDir = ''
      spawnMock
        .mockImplementationOnce(() => createMockWriterProcess([]))
        .mockImplementationOnce(() => createMockWriterProcess([]))
      launch
        .mockResolvedValueOnce({ stdout: '[]' })
        .mockResolvedValueOnce({ stdout: '[]' })
      await expect(
        copyFilesToClipboard([
          {
            fileName: 'fail.md',
            writeFile: (fp) => {
              failedDir = path.dirname(fp)
              fs.writeFileSync(fp, '# fail', 'utf8')
            }
          }
        ])
      ).rejects.toThrow('无法写入系统剪贴板')
      expect(failedDir).not.toBe('')
      expect(fs.existsSync(failedDir)).toBe(false)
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
    expect(main).toContain('clipboardHistoryService!.runWithClipboardWriteLock(fn)')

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

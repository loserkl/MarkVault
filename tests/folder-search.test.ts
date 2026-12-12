import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildWindowsFolderQuery, requireFolderPath, searchFolders } from '../src/main/plugins/folderSearchService'

vi.mock('node:child_process', () => ({ spawn: vi.fn() }))

describe('本地文件夹搜索', () => {
  let root: string

  beforeEach(async () => {
    vi.mocked(spawn).mockClear()
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'markvault-folder-search-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('根据名称或路径匹配子目录，忽略同名文件和符号链接', async () => {
    const group = path.join(root, '工作资料')
    const folder = path.join(group, '设计稿')
    await fs.mkdir(folder, { recursive: true })
    await fs.writeFile(path.join(root, '设计稿.txt'), '')
    await fs.symlink(group, path.join(root, '设计稿副本'), process.platform === 'win32' ? 'junction' : 'dir')

    for (const query of ['设计稿', '工作资料/设计']) {
      const result = await searchFolders(query, root, new AbortController().signal)
      expect(result).toEqual({ folders: [{ name: '设计稿', path: folder }], limited: false })
    }
    expect(spawn).not.toHaveBeenCalled()
  })

  it('限制结果数量并优先显示名称完全匹配的目录', async () => {
    const exact = path.join(root, '报告')
    await fs.mkdir(exact)
    await Promise.all(Array.from({ length: 70 }, (_, index) => fs.mkdir(path.join(root, `报告 ${index}`))))

    const result = await searchFolders('报告', root, new AbortController().signal)
    expect(result.limited).toBe(true)
    expect(result.folders).toHaveLength(60)
    expect(result.folders[0]?.path).toBe(exact)
  })

  it('空输入和现有完整路径不启动系统查询，打开前校验目标是目录', async () => {
    const signal = new AbortController().signal
    expect(await searchFolders(' ', null, signal)).toEqual({ folders: [], limited: false })
    expect((await searchFolders(root, null, signal)).folders[0]?.path).toBe(root)
    const file = path.join(root, '文件.txt')
    await fs.writeFile(file, '')
    await expect(requireFolderPath(file)).rejects.toThrow('无法访问')
    expect(spawn).not.toHaveBeenCalled()
  })

  it('在搜索取消时停止处理输入', async () => {
    const controller = new AbortController()
    controller.abort(new Error('操作已取消'))
    await expect(searchFolders('报告', root, controller.signal)).rejects.toThrow('操作已取消')
    expect(spawn).not.toHaveBeenCalled()
  })

  it('按目录类型筛选 Windows Search，名称和路径里的通配符按字面查询', () => {
    expect(buildWindowsFolderQuery("O'Brien_[资料]%")).toContain(
      "System.ItemType = 'Directory' AND System.FileName LIKE '%O''Brien[_][[]资料][%]%'"
    )
    expect(buildWindowsFolderQuery('工作资料/设计')).toContain("System.ItemPathDisplay LIKE '%工作资料\\设计%'")
  })

  it.skipIf(process.platform !== 'darwin' && process.platform !== 'win32')('在系统索引返回过多路径时终止进程', async () => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stdin: new PassThrough(),
      kill: vi.fn(() => {
        child.emit('close', null)
        return true
      })
    })
    vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>)
    const signal = new AbortController().signal
    const request = searchFolders('报告', null, signal)
    const paths = Array.from({ length: 300 }, (_, index) => path.join(root, `报告 ${index}`))
    child.stdout.end(paths.join('\0') + '\0')

    expect(await request).toMatchObject({ limited: true })
    expect(child.kill).toHaveBeenCalledOnce()
    expect(spawn).toHaveBeenCalledWith(expect.any(String), expect.any(Array), expect.objectContaining({ signal }))
  })
})

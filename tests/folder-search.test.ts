import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildWindowsPathQuery,
  classifyWindowsSystemDir,
  clearFolderSearchCache,
  getSearchPathKind,
  isDriveRootScope,
  listFolderSearchVolumeScopes,
  prewarmFolderSearchScope,
  searchPaths
} from '../src/main/plugins/folderSearchService'
import { getParentDirLabel, isSameSearchPath } from '../src/shared/folderSearchActions'

vi.mock('node:child_process', () => ({ spawn: vi.fn() }))

describe('本地文件与文件夹搜索', () => {
  let root: string

  beforeEach(async () => {
    vi.mocked(spawn).mockClear()
    clearFolderSearchCache()
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'markvault-folder-search-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('按名称查找文件和文件夹，支持扩展名、路径片段和无扩展名文件', async () => {
    const group = path.join(root, '工作资料')
    const folder = path.join(group, '设计稿')
    const document = path.join(root, '设计稿.PDF')
    const script = path.join(group, '设计稿.sql')
    const extensionless = path.join(group, 'Makefile')
    await fs.mkdir(folder, { recursive: true })
    await fs.writeFile(document, '正文关键词')
    await fs.writeFile(script, 'SELECT 1;')
    await fs.writeFile(extensionless, '')
    await fs.symlink(group, path.join(root, '设计稿副本'), process.platform === 'win32' ? 'junction' : 'dir')

    const signal = new AbortController().signal
    const mixed = await searchPaths('设计稿', root, signal)
    expect(mixed.items).toHaveLength(3)
    expect(mixed.items[0]).toMatchObject({ name: '设计稿', path: folder, kind: 'folder' })
    expect(mixed.items).toContainEqual(expect.objectContaining({ name: '设计稿.PDF', path: document, kind: 'file' }))
    expect(mixed.items).toContainEqual(expect.objectContaining({ name: '设计稿.sql', path: script, kind: 'file' }))
    expect((await searchPaths('工作资料/设计稿.sql', root, signal)).items.map((item) => item.path)).toEqual([script])
    expect((await searchPaths('设计稿.pdf', root, signal)).items.map((item) => item.path)).toEqual([document])
    expect((await searchPaths('makefile', root, signal)).items.map((item) => item.path)).toEqual([extensionless])
    expect(await searchPaths('正文关键词', root, signal)).toMatchObject({ items: [], limited: false })
    expect(spawn).not.toHaveBeenCalled()
  })

  it('对文件和文件夹共用结果上限，并优先显示名称完全匹配的项', async () => {
    const exact = path.join(root, '报告')
    await fs.mkdir(exact)
    await Promise.all(Array.from({ length: 70 }, (_, index) => fs.writeFile(path.join(root, `报告 ${index}.txt`), '')))

    const result = await searchPaths('报告', root, new AbortController().signal)
    expect(result.limited).toBe(true)
    expect(result.items).toHaveLength(60)
    expect(result.items[0]?.path).toBe(exact)
  })

  it('在同级目录很多时仍能找到更深层的文件名', async () => {
    const name = 'sourcemap-codec.mjs.map'
    const project = path.join(root, '项目', 'node_modules', 'sourcemap-codec', 'dist')
    const bundle = path.join(root, '示例.app', 'Contents', 'Resources')
    await Promise.all([
      fs.mkdir(project, { recursive: true }),
      fs.mkdir(bundle, { recursive: true }),
      ...Array.from({ length: 256 }, (_, index) => fs.mkdir(path.join(root, `目录 ${index}`)))
    ])
    const target = path.join(project, name)
    const bundled = path.join(bundle, name)
    await Promise.all([fs.writeFile(target, ''), fs.writeFile(bundled, '')])

    const signal = new AbortController().signal
    for (const query of [name, 'codec.mjs']) {
      const result = await searchPaths(query, root, signal)
      expect(result.limited).toBe(false)
      expect(result.items.map((item) => item.path)).toEqual(expect.arrayContaining([target, bundled]))
    }
  })

  it('空输入与完整路径无需系统查询，区分可定位的文件和可打开的目录', async () => {
    const signal = new AbortController().signal
    const file = path.join(root, '文件.txt')
    await fs.writeFile(file, '')
    expect(await searchPaths(' ', null, signal)).toMatchObject({ items: [], limited: false })
    expect((await searchPaths(root, null, signal)).items[0]).toMatchObject({ path: root, kind: 'folder' })
    expect((await searchPaths(file, null, signal)).items[0]).toMatchObject({ path: file, kind: 'file' })
    expect(await getSearchPathKind('文件.txt')).toBeNull()
    await fs.unlink(file)
    expect(await getSearchPathKind(file)).toBeNull()
    expect(spawn).not.toHaveBeenCalled()
  })

  it('在搜索取消时停止处理输入', async () => {
    const controller = new AbortController()
    controller.abort(new Error('操作已取消'))
    await expect(searchPaths('报告', root, controller.signal)).rejects.toThrow('操作已取消')
    expect(spawn).not.toHaveBeenCalled()
  })

  it('Windows Search 查询文件名和路径，按字面处理通配符且不强制全表 ORDER BY', () => {
    const q1 = buildWindowsPathQuery("O'Brien_[资料]%")
    expect(q1).toContain("FROM SYSTEMINDEX WHERE System.FileName LIKE '%O''Brien[_][[]资料][%]%'")
    expect(q1).not.toContain('ORDER BY')
    expect(buildWindowsPathQuery('工作资料/设计')).toContain("WHERE System.ItemPathDisplay LIKE '%工作资料\\设计%'")
    expect(buildWindowsPathQuery('报告', 'C:\\Users\\Alice\\Documents\\')).toContain(
      "AND SCOPE='file:C:/Users/Alice/Documents'"
    )
  })

  it('Windows 目录分类准确跳过系统噪声与遗留联接点，并将系统目录降级到 Tier 3', () => {
    const home = 'C:\\Users\\Alice'
    expect(classifyWindowsSystemDir('C:\\$Recycle.Bin', '$Recycle.Bin', home, true)).toBe('skip')
    expect(classifyWindowsSystemDir('D:\\System Volume Information', 'System Volume Information', home, true)).toBe('skip')
    expect(classifyWindowsSystemDir('C:\\Windows\\WinSxS', 'WinSxS', home, true)).toBe('skip')
    expect(classifyWindowsSystemDir('C:\\Windows\\System32\\DriverStore', 'DriverStore', home, true)).toBe('skip')
    expect(classifyWindowsSystemDir('C:\\Users\\Alice\\Application Data', 'Application Data', home, true)).toBe('skip')
    expect(classifyWindowsSystemDir('C:\\Users\\Alice\\AppData\\Local\\Temp', 'Temp', home, true)).toBe('skip')

    expect(classifyWindowsSystemDir('C:\\Windows', 'Windows', home, true)).toBe(3)
    expect(classifyWindowsSystemDir('C:\\Program Files', 'Program Files', home, true)).toBe(3)
    expect(classifyWindowsSystemDir('C:\\ProgramData', 'ProgramData', home, true)).toBe(3)
    expect(classifyWindowsSystemDir('C:\\Users\\Alice\\AppData', 'AppData', home, true)).toBe(3)

    // User project folders stay Tier 1 (null)
    expect(classifyWindowsSystemDir('C:\\Users\\Alice\\Documents', 'Documents', home, true)).toBeNull()
    expect(classifyWindowsSystemDir('D:\\Projects\\MarkVault', 'MarkVault', home, true)).toBeNull()
  })

  it('支持后台预热有效目录并忽略不存在的路径', async () => {
    await fs.writeFile(path.join(root, 'warmup-demo.txt'), 'ok')
    expect(await prewarmFolderSearchScope(root)).toBe(true)
    expect(await prewarmFolderSearchScope(path.join(root, 'does-not-exist'))).toBe(false)
    const res = await searchPaths('warmup-demo', root, new AbortController().signal)
    expect(res.items).toHaveLength(1)
  })

  it.skipIf(process.platform !== 'darwin' && process.platform !== 'win32')('区分索引结果类型，跳过失效路径并限制索引输出', async () => {
    const folder = path.join(root, '报告')
    const file = path.join(root, '报告.txt')
    const missing = path.join(root, '报告旧稿.txt')
    await fs.mkdir(folder)
    await fs.writeFile(file, '')
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stdin: new PassThrough(),
      kill: vi.fn(() => {
        child.emit('close', null)
        return true
      })
    })
    child.stdout.once('end', () => child.emit('close', 0))
    vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>)
    const signal = new AbortController().signal
    const request = searchPaths('报告', null, signal)
    const paths = [folder, file, ...Array.from({ length: 300 }, () => missing)]
    child.stdout.end(paths.join('\0') + '\0')

    expect(await request).toMatchObject({
      items: [
        expect.objectContaining({ name: '报告', path: folder, kind: 'folder' }),
        expect.objectContaining({ name: '报告.txt', path: file, kind: 'file' })
      ],
      limited: true
    })
    expect(child.kill).toHaveBeenCalledOnce()
    expect(spawn).toHaveBeenCalledWith(expect.any(String), expect.any(Array), expect.objectContaining({ signal }))
    if (process.platform === 'darwin') {
      expect(vi.mocked(spawn).mock.calls[0]?.[1]).toContain('kMDItemFSName == "*报告*"c')
    }
  })

  it('支持极深嵌套目录与空格多关键词搜索，不会被同级重型目录（node_modules）及其深层子目录阻塞', async () => {
    const deepDir = path.join(root, 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o')
    const deepFile = path.join(deepDir, 'E3plusOpenApiClient.java')
    const heavyDir = path.join(root, 'node_modules', 'giant-pkg', 'src', 'nested', 'sub')
    await Promise.all([
      fs.mkdir(deepDir, { recursive: true }),
      fs.mkdir(heavyDir, { recursive: true })
    ])
    await Promise.all([
      fs.writeFile(deepFile, ''),
      ...Array.from({ length: 120 }, (_, i) => fs.writeFile(path.join(heavyDir, `chunk-${i}.js`), ''))
    ])

    const signal = new AbortController().signal
    const byName = await searchPaths('E3plusOpenApiClient', root, signal)
    expect(byName.items.map((item) => item.path)).toEqual([deepFile])
    expect(byName.limited).toBe(false)

    // Multi-keyword space-separated path search
    const multiToken = await searchPaths('a f E3plusOpenApiClient', root, signal)
    expect(multiToken.items.map((item) => item.path)).toEqual([deepFile])
  })

  it('系统索引返回过多非目标前缀路径时，不会在路径过滤前提前截断命中项', async () => {
    const deepMatch = path.join(root, 'alpha', 'beta', 'config.json')
    await fs.mkdir(path.dirname(deepMatch), { recursive: true })
    await fs.writeFile(deepMatch, '{}')

    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stdin: new PassThrough(),
      kill: vi.fn(() => {
        child.emit('close', null)
        return true
      })
    })
    child.stdout.once('end', () => child.emit('close', 0))
    vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>)
    const signal = new AbortController().signal
    const request = searchPaths('alpha/beta/config.json', null, signal)
    const noise = Array.from({ length: 300 }, (_, i) => path.join(root, `other-${i}`, 'config.json'))
    child.stdout.end([...noise, deepMatch].join('\0') + '\0')

    const res = await request
    expect(res.items).toEqual([expect.objectContaining({ name: 'config.json', path: deepMatch, kind: 'file' })])
    expect(child.kill).not.toHaveBeenCalled()
  })

  it('支持 Windows 盘符（C/D/E 盘）与 macOS 外接卷快捷范围、盘符根目录 SQL 及路径归一', async () => {
    const winScopes = await listFolderSearchVolumeScopes({
      platform: 'win32',
      systemDriveLetter: 'C',
      checkWinDrive: async (driveRoot) => ['C:\\', 'D:\\', 'E:\\'].includes(driveRoot)
    })
    expect(winScopes).toEqual([
      { id: 'drive:C', label: 'C盘', path: 'C:\\', kind: 'drive' },
      { id: 'drive:D', label: 'D盘', path: 'D:\\', kind: 'drive' },
      { id: 'drive:E', label: 'E盘', path: 'E:\\', kind: 'drive' }
    ])

    const macScopes = await listFolderSearchVolumeScopes({
      platform: 'darwin',
      readMacVolumes: async () => [{ name: 'WorkSSD', path: '/Volumes/WorkSSD' }]
    })
    expect(macScopes).toEqual([
      { id: 'volume:WorkSSD', label: 'WorkSSD', path: '/Volumes/WorkSSD', kind: 'drive' }
    ])

    // Drive-root Windows Search SCOPE keeps trailing slash (file:D:/)
    expect(buildWindowsPathQuery('合同', 'D:\\')).toContain("AND SCOPE='file:D:/'")
    expect(buildWindowsPathQuery('合同', 'C:')).toContain("AND SCOPE='file:C:/'")
    expect(isDriveRootScope('D:\\')).toBe(true)
    expect(isDriveRootScope('C:/')).toBe(true)
    expect(isDriveRootScope('/')).toBe(true)
    expect(isDriveRootScope('D:\\Projects')).toBe(false)

    // Path comparison and root parent labels handle Windows drives cleanly
    expect(isSameSearchPath('D:\\', 'd:/')).toBe(true)
    expect(isSameSearchPath('C:\\Users\\Alice\\', 'c:/users/alice')).toBe(true)
    expect(getParentDirLabel('D:\\report.pdf')).toBe('D:\\')
    expect(getParentDirLabel('D:\\')).toBe('D:\\')
  })
})

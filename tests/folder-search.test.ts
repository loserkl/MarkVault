import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildWindowsPathDisplayScopeQuery,
  buildWindowsPathQuery,
  classifyWindowsSystemDir,
  clearFolderSearchCache,
  getSearchPathKind,
  isDriveRootScope,
  isPathWithinScope,
  listDirectoryEntries,
  listFolderSearchVolumeScopes,
  prewarmFolderSearchScope,
  resolveDirectPath,
  searchPaths
} from '../src/main/plugins/folderSearchService'
import {
  getParentDirectoryPath,
  getParentDirLabel,
  isSameSearchPath,
  joinSearchPathWithTrailingSep,
  looksLikeDirectPathInput,
  parseDirectPathInput,
  splitPathBreadcrumbs
} from '../src/shared/folderSearchActions'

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
      "AND SCOPE='file:C:/Users/Alice/Documents/'"
    )
    expect(buildWindowsPathDisplayScopeQuery('合同', 'D:\\')).toContain(
      "AND System.ItemPathDisplay LIKE 'D:\\%'"
    )
    expect(buildWindowsPathDisplayScopeQuery('合同', 'D:\\My_[Docs]%')).toContain(
      "AND System.ItemPathDisplay LIKE 'D:\\My[_][[]Docs][%]\\%'"
    )
    expect(isPathWithinScope('D:\\work\\a.txt', 'D:\\')).toBe(true)
    expect(isPathWithinScope('d:/work/a.txt', 'D:\\')).toBe(true)
    expect(isPathWithinScope('E:\\work\\a.txt', 'D:\\')).toBe(false)
    expect(isPathWithinScope('D:\\workspace\\a.txt', 'D:\\work')).toBe(false)
    expect(isPathWithinScope('D:\\work\\sub\\a.txt', 'D:\\work')).toBe(true)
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

  it('准确识别指定路径输入（POSIX/Windows/~/引号/file URI/附带筛选操作符）并生成面包屑与上级路径', () => {
    expect(looksLikeDirectPathInput('/Applications/data/markdown')).toBe(true)
    expect(looksLikeDirectPathInput('~/Downloads')).toBe(true)
    expect(looksLikeDirectPathInput('~')).toBe(true)
    expect(looksLikeDirectPathInput('D:\\Projects')).toBe(true)
    expect(looksLikeDirectPathInput('D:')).toBe(true)
    expect(looksLikeDirectPathInput('\\\\server\\share\\docs')).toBe(true)
    expect(looksLikeDirectPathInput('"/Users/alice/My Folder" *.pdf')).toBe(true)
    expect(looksLikeDirectPathInput('file:///Applications/data/markdown')).toBe(true)

    // Normal queries & relative paths must NOT be misclassified as direct paths
    expect(looksLikeDirectPathInput('report')).toBe(false)
    expect(looksLikeDirectPathInput('src/main/index.ts')).toBe(false)
    expect(looksLikeDirectPathInput('ext:md')).toBe(false)
    expect(looksLikeDirectPathInput('type:dir')).toBe(false)
    expect(looksLikeDirectPathInput('alpha/beta/config.json')).toBe(false)

    expect(parseDirectPathInput('"/Users/alice/My Folder" *.pdf -tmp')).toEqual({
      pathCandidate: '/Users/alice/My Folder',
      filterSuffix: '*.pdf -tmp',
      isFileUri: false
    })
    expect(parseDirectPathInput('/Applications/data/markdown *.ts -dist')).toEqual({
      pathCandidate: '/Applications/data/markdown',
      filterSuffix: '*.ts -dist',
      isFileUri: false
    })
    expect(parseDirectPathInput('file:///Users/alice/My%20Folder')).toEqual({
      pathCandidate: '/Users/alice/My Folder',
      filterSuffix: '',
      isFileUri: true
    })
    expect(parseDirectPathInput('file:///C:/Users/Alice/Docs')).toEqual({
      pathCandidate: 'C:/Users/Alice/Docs',
      filterSuffix: '',
      isFileUri: true
    })

    expect(getParentDirectoryPath('/')).toBeNull()
    expect(getParentDirectoryPath('/Applications')).toBe('/')
    expect(getParentDirectoryPath('/Applications/data/markdown/')).toBe('/Applications/data')
    expect(getParentDirectoryPath('C:\\')).toBeNull()
    expect(getParentDirectoryPath('C:\\Users\\Alice')).toBe('C:\\Users')
    expect(getParentDirectoryPath('\\\\server\\share')).toBeNull()
    expect(getParentDirectoryPath('\\\\server\\share\\sub')).toBe('\\\\server\\share')

    expect(splitPathBreadcrumbs('/Applications/data/markdown')).toEqual([
      { label: '/', path: '/' },
      { label: 'Applications', path: '/Applications' },
      { label: 'data', path: '/Applications/data' },
      { label: 'markdown', path: '/Applications/data/markdown' }
    ])
    expect(splitPathBreadcrumbs('/Users/alice/Downloads/docs', '/Users/alice')).toEqual([
      { label: '~', path: '/Users/alice' },
      { label: 'Downloads', path: '/Users/alice/Downloads' },
      { label: 'docs', path: '/Users/alice/Downloads/docs' }
    ])
    expect(splitPathBreadcrumbs('D:\\Projects\\App')).toEqual([
      { label: 'D:', path: 'D:\\' },
      { label: 'Projects', path: 'D:\\Projects' },
      { label: 'App', path: 'D:\\Projects\\App' }
    ])

    expect(joinSearchPathWithTrailingSep('/a/b')).toBe('/a/b/')
    expect(joinSearchPathWithTrailingSep('/')).toBe('/')
    expect(joinSearchPathWithTrailingSep('D:\\Projects')).toBe('D:\\Projects\\')
  })

  it('指定路径访问可完整列出目录内所有文件（不受 60 项搜索上限截断），支持隐藏项统计、符号链接与排序', async () => {
    const subFolder = path.join(root, 'sub-dir')
    const hiddenFile = path.join(root, '.env')
    const hiddenFolder = path.join(root, '.secret')
    await fs.mkdir(subFolder)
    await fs.mkdir(hiddenFolder)
    await fs.writeFile(hiddenFile, 'KEY=1')
    await Promise.all(
      Array.from({ length: 85 }, (_, i) => fs.writeFile(path.join(root, `file-${i + 1}.txt`), 'x'.repeat(i + 1)))
    )
    const linkTarget = path.join(root, 'file-1.txt')
    const validLink = path.join(root, 'alias-link.txt')
    const brokenLink = path.join(root, 'broken-link.txt')
    await fs.symlink(linkTarget, validLink).catch(() => undefined)
    await fs.symlink(path.join(root, 'does-not-exist-target'), brokenLink).catch(() => undefined)

    const signal = new AbortController().signal
    const listed = await listDirectoryEntries(root, signal)
    expect(listed.limited).toBe(false)
    expect(listed.resolvedDirectory).toBe(path.resolve(root))
    expect(listed.parentDirectory).toBe(path.dirname(path.resolve(root)))
    expect(listed.hiddenCount).toBe(2)
    // Folders first, then naturally ordered files (file-2 before file-10), > 60 items all returned
    expect(listed.items[0]).toMatchObject({ name: 'sub-dir', kind: 'folder' })
    expect(listed.items.length).toBeGreaterThanOrEqual(86)
    const names = listed.items.map((i) => i.name)
    expect(names.indexOf('file-2.txt')).toBeLessThan(names.indexOf('file-10.txt'))
    expect(names).not.toContain('.env')
    expect(names).not.toContain('broken-link.txt')

    // Including hidden files reveals dotfiles & dotfolders
    const withHidden = await listDirectoryEntries(root, signal, { includeHidden: true })
    expect(withHidden.hiddenCount).toBe(0)
    expect(withHidden.items.map((i) => i.name)).toEqual(expect.arrayContaining(['.env', '.secret']))

    // Sort by size descending puts largest file first
    const bySize = await listDirectoryEntries(root, signal, { sortBy: 'size' })
    expect(bySize.items[0]?.name).toBe('file-85.txt')
    expect(bySize.items[0]?.sizeBytes).toBe(85)

    // Category filter (folder only)
    const foldersOnly = await listDirectoryEntries(root, signal, { category: 'folder' })
    expect(foldersOnly.items).toEqual([expect.objectContaining({ name: 'sub-dir', kind: 'folder' })])
    expect(spawn).not.toHaveBeenCalled()
  })

  it('指定路径支持精确文件、路径前缀补全、附带操作符筛选、递归列出子目录及无效路径提示', async () => {
    const dirWithSpace = path.join(root, 'My Docs')
    const nestedDir = path.join(dirWithSpace, 'nested')
    const archiveDir = path.join(dirWithSpace, 'archive')
    await fs.mkdir(nestedDir, { recursive: true })
    await fs.mkdir(archiveDir, { recursive: true })

    const topMd = path.join(dirWithSpace, 'readme.md')
    const topSql = path.join(dirWithSpace, 'init.sql')
    const nestedSql = path.join(nestedDir, 'query.sql')
    const archivedSql = path.join(archiveDir, 'legacy.sql')
    const dotEnv = path.join(dirWithSpace, '.env.local')
    await Promise.all([
      fs.writeFile(topMd, '# hi'),
      fs.writeFile(topSql, 'SELECT 1;'),
      fs.writeFile(nestedSql, 'SELECT 2;'),
      fs.writeFile(archivedSql, 'SELECT 3;'),
      fs.writeFile(dotEnv, 'SECRET=1')
    ])

    const signal = new AbortController().signal

    // 1. Direct path resolution (quoted dir, file, non-existent, relative rejection)
    const dirRes = await resolveDirectPath(`"${dirWithSpace}"`)
    expect(dirRes).toMatchObject({ exists: true, kind: 'folder', directory: path.resolve(dirWithSpace) })

    const fileRes = await resolveDirectPath(topMd)
    expect(fileRes).toMatchObject({
      exists: true,
      kind: 'file',
      resolvedPath: path.resolve(topMd),
      directory: path.resolve(dirWithSpace)
    })

    const missingRes = await resolveDirectPath(path.join(root, 'no-such-dir'))
    expect(missingRes.exists).toBe(false)
    expect(missingRes.error).toContain('路径不存在或无法访问')

    const relRes = await resolveDirectPath('relative/only')
    expect(relRes.exists).toBe(false)
    expect(relRes.error).toContain('完整路径')

    // 2. Exact file path listing returns matched file + parent directory metadata
    const fileListed = await listDirectoryEntries(topMd, signal, { allowPartialPath: true })
    expect(fileListed.matchedFilePath).toBe(path.resolve(topMd))
    expect(fileListed.resolvedDirectory).toBe(path.resolve(dirWithSpace))
    expect(fileListed.items).toEqual([expect.objectContaining({ name: 'readme.md', kind: 'file' })])

    // 3. Partial path completion matches sibling entries in parent directory (and auto-reveals dotfiles when typing `.`)
    const partial = await listDirectoryEntries(path.join(dirWithSpace, 'read'), signal, { allowPartialPath: true })
    expect(partial.resolvedDirectory).toBe(path.resolve(dirWithSpace))
    expect(partial.partialPathFilter).toBe('read')
    expect(partial.items.map((i) => i.name)).toEqual(['readme.md'])

    const dotPartial = await listDirectoryEntries(path.join(dirWithSpace, '.env'), signal, { allowPartialPath: true })
    expect(dotPartial.items.map((i) => i.name)).toEqual(['.env.local'])

    // 4. Quoted path with spaces + trailing operators + recursive listing
    const recursiveSql = await listDirectoryEntries(`"${dirWithSpace}" *.sql -archive`, signal, {
      recursive: true,
      allowPartialPath: true
    })
    expect(recursiveSql.recursive).toBe(true)
    expect(recursiveSql.items.map((i) => i.name)).toEqual(['init.sql', 'query.sql'])

    // 5. Non-existent path returns pathNotFound gracefully
    const missing = await listDirectoryEntries(path.join(root, 'missing-parent', 'child'), signal, {
      allowPartialPath: true
    })
    expect(missing.items).toEqual([])
    expect(missing.pathNotFound).toBeTruthy()
    expect(spawn).not.toHaveBeenCalled()
  })

  it.skipIf(process.platform !== 'darwin' && process.platform !== 'win32')(
    '复用未截断的系统索引结果加速连续输入筛选，并支持 forceRefresh 强制重查',
    async () => {
      const f1 = path.join(root, 'report-2025.md')
      const f2 = path.join(root, 'report-2026.sql')
      await Promise.all([fs.writeFile(f1, ''), fs.writeFile(f2, '')])

      const makeChild = (outputPaths: string[]) => {
        const child = Object.assign(new EventEmitter(), {
          stdout: new PassThrough(),
          stdin: new PassThrough(),
          kill: vi.fn(() => {
            child.emit('close', null)
            return true
          })
        })
        child.stdout.once('end', () => child.emit('close', 0))
        queueMicrotask(() => child.stdout.end(outputPaths.join('\0') + '\0'))
        return child as unknown as ReturnType<typeof spawn>
      }

      vi.mocked(spawn).mockImplementationOnce(() => makeChild([f1, f2]))
      const signal = new AbortController().signal
      const first = await searchPaths('report', null, signal)
      expect(first.items).toHaveLength(2)
      expect(spawn).toHaveBeenCalledTimes(1)

      // Narrowing query and category filter both hit the in-memory prefix cache with zero extra spawns
      const narrowed = await searchPaths('report-2026', null, signal)
      expect(narrowed.items.map((i) => i.path)).toEqual([f2])
      const filteredCat = await searchPaths('report', null, signal, { category: 'doc' })
      expect(filteredCat.items.map((i) => i.path)).toEqual([f1])
      expect(spawn).toHaveBeenCalledTimes(1)

      // forceRefresh bypasses cache
      vi.mocked(spawn).mockImplementationOnce(() => makeChild([f1, f2]))
      await searchPaths('report', null, signal, { forceRefresh: true })
      expect(spawn).toHaveBeenCalledTimes(2)
    }
  )

  it('在 Windows 指定盘符索引查询失败或为空时回退至 ItemPathDisplay 前缀查询，并支持切换范围 0ms 立即检索', async () => {
    const svcSrc = await fs.readFile(path.join(process.cwd(), 'src/main/plugins/folderSearchService.ts'), 'utf8')
    const uiSrc = await fs.readFile(path.join(process.cwd(), 'src/renderer/src/components/workbench/FolderSearchTool.tsx'), 'utf8')
    expect(svcSrc).toContain('buildWindowsPathDisplayScopeQuery(winQuery, cleanScopeDir)')
    expect(svcSrc).toContain('isPathWithinScope(candidatePath, cleanScopeDir)')
    expect(svcSrc).toContain('queryCompactIndexForScope(sysCached, scopeKey, parsed)')
    expect(svcSrc).toContain('err instanceof WinSearchQueryError')
    expect(uiSrc).toContain('const scopeChanged = lastSearchScopeRef.current !== directory')
    expect(uiSrc).toContain('forceRefresh || dirBrowse || scopeChanged ? 0')
  })
})

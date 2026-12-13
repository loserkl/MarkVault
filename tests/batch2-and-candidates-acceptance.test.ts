import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  getSearchPreviewKind,
  isAttachableSearchEntry,
  isComparableDataPath,
  isOcrImagePath
} from '../src/shared/folderSearchActions'
import {
  buildDiffHunksAiPayload,
  extractDiffHunks,
  formatSelectedDiffHunksMarkdown,
  type PairedDiffRow
} from '../src/shared/documentDiffHunks'
import {
  extractJsonSubtree,
  formatJsonNodeExampleMarkdown,
  formatWebDocLinkMarkdown,
  isSameAsHomepageUrl
} from '../src/shared/pluginCandidateHelpers'
import { compareDataRowsDetailed } from '../src/renderer/src/utils/workbenchAnalysis'
import { PluginWritebackCoordinator } from '../src/main/core/pluginWriteback'
import { PluginStore } from '../src/main/plugins/pluginStore'

describe('Batch 2 — Folder Search classifiers (preview, attachment, OCR, data compare)', () => {
  it('classifies previewable images/text, comparable spreadsheets/CSV/JSON, OCR images, and attachable files', () => {
    expect(getSearchPreviewKind({ path: '/tmp/meeting.png', kind: 'file' })).toBe('image')
    expect(getSearchPreviewKind({ path: '/tmp/photo.JPEG', kind: 'file' })).toBe('image')
    expect(getSearchPreviewKind({ path: '/tmp/notes.md', kind: 'file' })).toBe('text')
    expect(getSearchPreviewKind({ path: '/tmp/log.txt', kind: 'file' })).toBe('text')
    expect(getSearchPreviewKind({ path: '/tmp/contract.docx', kind: 'file' })).toBeNull()
    expect(getSearchPreviewKind({ path: '/tmp/folder', kind: 'folder' })).toBeNull()

    expect(isComparableDataPath('/tmp/a.xlsx')).toBe(true)
    expect(isComparableDataPath('/tmp/b.csv')).toBe(true)
    expect(isComparableDataPath('/tmp/c.tsv')).toBe(true)
    expect(isComparableDataPath('/tmp/d.json')).toBe(true)
    expect(isComparableDataPath('/tmp/e.docx')).toBe(false)

    expect(isOcrImagePath('/tmp/shot.png')).toBe(true)
    expect(isOcrImagePath('/tmp/scan.jpg')).toBe(true)
    expect(isOcrImagePath('/tmp/scan.jpeg')).toBe(true)
    expect(isOcrImagePath('/tmp/doc.pdf')).toBe(false)

    expect(isAttachableSearchEntry({ path: '/tmp/contract.pdf', kind: 'file' }, true)).toBe(true)
    expect(isAttachableSearchEntry({ path: '/tmp/dir', kind: 'folder' }, true)).toBe(false)
    expect(isAttachableSearchEntry({ path: '/Applications/Demo.app', kind: 'file' }, true)).toBe(false)
  })
})

describe('Batch 2 — Transactional attachment insert, rollback, lock guard, and requestId dedupe', () => {
  it('inserts non-image attachment as Markdown file link and deduplicates duplicate requestId', async () => {
    const coord = new PluginWritebackCoordinator()
    coord.setActiveTarget(
      {
        vaultPath: '/vault',
        noteId: 'n1',
        noteTitle: '合同评审',
        isLocked: false,
        sessionUnlocked: true,
        revision: 1
      },
      '/vault'
    )

    const inserted: string[] = []
    let savedCount = 0
    const rolledBack: string[] = []
    const buf = Buffer.from('%PDF-1.4 sample contract content')

    const first = await coord.insertAttachmentWithConfirm({
      requestId: 'req-attach-1',
      buffer: buf,
      fileName: '合同.pdf',
      mimeType: 'application/pdf',
      altText: '合同.pdf',
      asImage: false,
      currentVaultPath: '/vault',
      sessionUnlocked: true,
      findExistingBySha256: () => null,
      saveAttachment: async () => {
        savedCount++
        return { id: 'att-1', relPath: 'assets/att-1.pdf' }
      },
      rollbackUnreferencedAttachment: (id) => {
        rolledBack.push(id)
      },
      sendToRenderer: (req) => {
        inserted.push(req.markdown)
        queueMicrotask(() => coord.ackInsert(req.requestId, { status: 'inserted' }))
        return true
      }
    })
    expect(first.ok).toBe(true)
    expect(first.status).toBe('inserted')
    expect(savedCount).toBe(1)
    expect(rolledBack).toEqual([])
    expect(inserted).toHaveLength(1)
    expect(inserted[0].trim()).toBe('[合同.pdf](assets/att-1.pdf)')

    // Duplicate requestId must NOT re-save or re-insert
    const dup = await coord.insertAttachmentWithConfirm({
      requestId: 'req-attach-1',
      buffer: buf,
      fileName: '合同.pdf',
      mimeType: 'application/pdf',
      altText: '合同.pdf',
      asImage: false,
      currentVaultPath: '/vault',
      sessionUnlocked: true,
      findExistingBySha256: () => null,
      saveAttachment: async () => {
        savedCount++
        return { id: 'att-2', relPath: 'assets/att-2.pdf' }
      },
      rollbackUnreferencedAttachment: (id) => {
        rolledBack.push(id)
      },
      sendToRenderer: () => true
    })
    expect(dup.ok).toBe(true)
    expect(dup.status).toBe('duplicate')
    expect(savedCount).toBe(1)
    expect(inserted).toHaveLength(1)
  })

  it('rolls back newly created unreferenced attachment when renderer insert fails', async () => {
    const coord = new PluginWritebackCoordinator()
    coord.setActiveTarget(
      {
        vaultPath: '/vault',
        noteId: 'n1',
        noteTitle: '周会',
        isLocked: false,
        sessionUnlocked: true,
        revision: 1
      },
      '/vault'
    )

    const rolledBack: string[] = []
    const res = await coord.insertAttachmentWithConfirm({
      requestId: 'req-rollback-1',
      buffer: Buffer.from('xlsx-bytes-unique'),
      fileName: '报价单.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      altText: '报价单.xlsx',
      asImage: false,
      currentVaultPath: '/vault',
      sessionUnlocked: true,
      findExistingBySha256: () => null,
      saveAttachment: async () => ({ id: 'att-rollback', relPath: 'assets/att-rollback.xlsx' }),
      rollbackUnreferencedAttachment: (id) => {
        rolledBack.push(id)
      },
      sendToRenderer: () => false
    })
    expect(res.ok).toBe(false)
    expect(res.status).toBe('unavailable')
    expect(rolledBack).toEqual(['att-rollback'])
  })

  it('refuses attachment copy before touching disk when active note is locked', async () => {
    const coord = new PluginWritebackCoordinator()
    coord.setActiveTarget(
      {
        vaultPath: '/vault',
        noteId: 'n1',
        noteTitle: '保密笔记',
        isLocked: true,
        sessionUnlocked: false,
        revision: 1
      },
      '/vault'
    )

    let saveCalled = false
    const res = await coord.insertAttachmentWithConfirm({
      requestId: 'req-locked-1',
      buffer: Buffer.from('secret-pdf'),
      fileName: '机密.pdf',
      mimeType: 'application/pdf',
      asImage: false,
      currentVaultPath: '/vault',
      sessionUnlocked: false,
      findExistingBySha256: () => null,
      saveAttachment: async () => {
        saveCalled = true
        return { id: 'att-locked', relPath: 'assets/att-locked.pdf' }
      },
      rollbackUnreferencedAttachment: () => undefined,
      sendToRenderer: () => true
    })
    expect(res.ok).toBe(false)
    expect(res.status).toBe('locked')
    expect(saveCalled).toBe(false)
  })
})

describe('Batch 2 — Data Compare duplicate key isolation & direction reversal', () => {
  it('isolates duplicate keys into duplicates with 1-based row numbers and reverses A change on swap', () => {
    const oldRows = [
      { id: 'A', amount: 10 },
      { id: 'C', amount: 5 }
    ]
    const newRows = [
      { id: 'A', amount: 12 },
      { id: 'B', amount: 1 },
      { id: 'B', amount: 2 },
      { id: 'C', amount: 5 }
    ]

    const forward = compareDataRowsDetailed(oldRows, newRows, 'id', false)
    // Only unique-key rows A and C enter deterministic comparison
    expect(forward.rows.map((r) => r.key)).toEqual(['A', 'C'])
    expect(forward.rows.filter((r) => r.kind === 'added')).toHaveLength(0)
    expect(forward.rows.filter((r) => r.kind === 'removed')).toHaveLength(0)
    expect(forward.rows.filter((r) => r.kind === 'changed')).toHaveLength(1)
    expect(forward.rows.filter((r) => r.kind === 'same')).toHaveLength(1)
    expect(forward.rows[0].fields).toEqual([{ field: 'amount', oldValue: 10, newValue: 12 }])

    // Duplicate key B is isolated into 待核对 with exact 1-based original row indices [2, 3]
    expect(forward.duplicates).toHaveLength(1)
    expect(forward.duplicates[0]).toEqual({
      key: 'B',
      oldRowNumbers: [],
      newRowNumbers: [2, 3],
      reason: 'duplicate-key'
    })

    // Swapping old/new reverses A change direction (12 -> 10) and moves B duplicate to old side
    const swapped = compareDataRowsDetailed(newRows, oldRows, 'id', false)
    const rowA = swapped.rows.find((r) => r.key === 'A')
    expect(rowA?.kind).toBe('changed')
    expect(rowA?.fields).toEqual([{ field: 'amount', oldValue: 12, newValue: 10 }])
    expect(swapped.duplicates).toEqual([
      {
        key: 'B',
        oldRowNumbers: [2, 3],
        newRowNumbers: [],
        reason: 'duplicate-key'
      }
    ])
  })
})

describe('Batch 2 — Document Diff per-hunk extraction, single-hunk insert & AI payload', () => {
  const sampleRows: PairedDiffRow[] = [
    { id: 0, kind: 'same', leftNo: 1, rightNo: 1, leftText: '# 合同条款', rightText: '# 合同条款' },
    { id: 1, kind: 'modified', leftNo: 2, rightNo: 2, leftText: '账期 30 天', rightText: '账期 45 天' },
    { id: 2, kind: 'same', leftNo: 3, rightNo: 3, leftText: '币种：人民币', rightText: '币种：人民币' },
    { id: 3, kind: 'same', leftNo: 4, rightNo: 4, leftText: '交付方式：线上', rightText: '交付方式：线上' },
    { id: 4, kind: 'added', rightNo: 5, leftText: '', rightText: '违约金上限：10%' }
  ]

  it('extracts distinct hunks and formats ONLY the selected hunk for note insertion or AI summary', () => {
    const hunks = extractDiffHunks(sampleRows, 1)
    expect(hunks).toHaveLength(2)
    expect(hunks[0].diffSnippet).toContain('-账期 30 天')
    expect(hunks[0].diffSnippet).toContain('+账期 45 天')
    expect(hunks[1].diffSnippet).toContain('+违约金上限：10%')

    // Insert only hunk #2
    const md = formatSelectedDiffHunksMarkdown({
      oldName: '合同_归档.docx',
      newName: '合同_项目.docx',
      hunks: [hunks[1]]
    })
    expect(md).toContain('违约金上限：10%')
    expect(md).not.toContain('账期 30 天')
    expect(md).toContain('合同_归档.docx → 合同_项目.docx')

    // Build AI payload for selected hunk #1 only
    const aiPayload = buildDiffHunksAiPayload({
      id: 'diff-1',
      sourcePluginId: 'builtin.document-diff',
      oldName: '合同_归档.docx',
      newName: '合同_项目.docx',
      hunks: [hunks[0]]
    })
    expect(aiPayload.taskPreset).toBe('diff-summary')
    expect(aiPayload.items).toHaveLength(1)
    expect(aiPayload.items[0].text).toContain('账期 45 天')
    expect(aiPayload.items[0].text).not.toContain('违约金上限')
  })
})

describe('Candidates — API to JSON subtree, JSON node example insert, WebTool save link & Custom web-tool edit', () => {
  it('extracts ONLY the chosen JSON subtree without sibling debug fields, headers, or env vars', () => {
    const responseObj = {
      data: { order: { id: '001', total: 99 } },
      debug: { traceId: 'secret-trace', server: '10.0.0.1' }
    }
    const sub = extractJsonSubtree(responseObj, 'data.order')
    expect(sub.ok).toBe(true)
    if (sub.ok) {
      expect(sub.normalizedPath).toBe('$.data.order')
      expect(sub.valueType).toBe('Object (2 字段)')
      expect(sub.byteSize).toBeGreaterThan(0)
      expect(sub.serialized).toContain('"id": "001"')
      expect(sub.serialized).not.toContain('debug')
      expect(sub.serialized).not.toContain('secret-trace')
    }

    const missing = extractJsonSubtree(responseObj, 'data.nonexistent')
    expect(missing.ok).toBe(false)
  })

  it('formats JSON node example preserving quotes for "001" and excluding sibling fields', () => {
    const orderExample = formatJsonNodeExampleMarkdown({
      tabTitle: 'GET 订单详情',
      jsonPath: '$.data.order',
      value: { id: '001' }
    })
    expect(orderExample.serialized).toContain('"id": "001"')
    expect(orderExample.markdown).toContain('$.data.order')
    expect(orderExample.markdown).toContain('GET 订单详情')
    expect(orderExample.markdown).not.toContain('debug')

    // Standalone string node "001" also preserves JSON quotes
    const scalarExample = formatJsonNodeExampleMarkdown({
      tabTitle: 'GET 订单详情',
      jsonPath: '$.data.order.id',
      value: '001'
    })
    expect(scalarExample.serialized).toBe('"001"')
    expect(scalarExample.markdown).toContain('```json\n"001"\n```')
  })

  it('detects homepage vs deep DevDocs entry links and formats Markdown accurately', () => {
    expect(isSameAsHomepageUrl('https://devdocs.io/', 'https://devdocs.io')).toBe(true)
    expect(
      isSameAsHomepageUrl(
        'https://devdocs.io/javascript/global_objects/array/map#syntax',
        'https://devdocs.io/'
      )
    ).toBe(false)

    const deep = formatWebDocLinkMarkdown({
      title: 'Array.prototype.map()',
      url: 'https://devdocs.io/javascript/global_objects/array/map#syntax',
      version: 'ES2024',
      isHomepageSource: false
    })
    expect(deep.ok).toBe(true)
    if (deep.ok) {
      expect(deep.markdown).toBe(
        '[Array.prototype.map()](https://devdocs.io/javascript/global_objects/array/map#syntax)（版本：ES2024）'
      )
    }

    const noVersion = formatWebDocLinkMarkdown({
      title: 'Array.prototype.map()',
      url: 'https://devdocs.io/javascript/global_objects/array/map',
      version: '',
      isHomepageSource: false
    })
    expect(noVersion.ok).toBe(true)
    if (noVersion.ok) {
      expect(noVersion.markdown).toBe(
        '[Array.prototype.map()](https://devdocs.io/javascript/global_objects/array/map)'
      )
    }

    const homepage = formatWebDocLinkMarkdown({
      title: 'DevDocs',
      url: 'https://devdocs.io/',
      isHomepageSource: true
    })
    expect(homepage.ok).toBe(true)
    if (homepage.ok) {
      expect(homepage.markdown).toContain('参考站点来源')
    }
  })

  it('preserves custom web-tool ID, order, and disabled state across edit & restart', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-custom-web-'))
    try {
      const store1 = new PluginStore(tmpDir)
      const manifest = {
        id: 'custom.scm-il1m',
        name: 'SCM',
        shortName: 'SCM',
        version: '1.0.0',
        author: '我的在线工具',
        description: '内嵌在线工具：https://scm.internal.example/v1',
        icon: 'sparkles' as const,
        category: 'developer' as const,
        kind: 'web-tool' as const,
        compatibility: 'web-app' as const,
        webUrl: 'https://scm.internal.example/v1'
      }
      store1.installManifest(manifest)
      store1.setPluginState('custom.scm-il1m', { enabled: false })

      const beforeOrder = store1.listPlugins().findIndex((p) => p.manifest.id === 'custom.scm-il1m')
      expect(beforeOrder).toBeGreaterThanOrEqual(0)

      // Edit name and URL while disabled
      store1.installManifest({
        ...manifest,
        name: 'SCM 供应链平台',
        webUrl: 'https://scm.internal.example/v2',
        description: '内嵌在线工具：https://scm.internal.example/v2'
      })

      // Simulate restart with fresh PluginStore reading from disk
      const store2 = new PluginStore(tmpDir)
      const reloadedList = store2.listPlugins()
      const afterOrder = reloadedList.findIndex((p) => p.manifest.id === 'custom.scm-il1m')
      const reloaded = reloadedList[afterOrder]

      expect(afterOrder).toBe(beforeOrder)
      expect(reloaded.manifest.id).toBe('custom.scm-il1m')
      expect(reloaded.manifest.name).toBe('SCM 供应链平台')
      expect(reloaded.manifest.webUrl).toBe('https://scm.internal.example/v2')
      expect(reloaded.enabled).toBe(false)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PluginStore } from '../src/main/plugins/pluginStore'
import {
  AI_EXTENSION_STARTERS,
  MARKVAULT_EXTENSION_SDK_DOCS,
  MARKVAULT_OFFLINE_BRIDGE_JS
} from '../src/shared/ai/aiPluginRuntime'

describe('Extension .mvext.json bundles, version snapshots & Friend SDK', () => {
  it('ensures AI_EXTENSION_STARTERS keeps 2 focused office + IT starters with icons and zero legacy 离线 wording', () => {
    expect(AI_EXTENSION_STARTERS).toHaveLength(2)
    for (const s of AI_EXTENSION_STARTERS) {
      expect(s.icon).toBeTruthy()
      expect(s.mode).toBe('offline')
      expect(s.label).not.toContain('离线')
      expect(s.subtitle).not.toContain('离线')
      expect(s.label).not.toContain('高情商')
    }
  })

  it('exposes getCurrentNote, searchNotes, and ai.ask in MarkVault SDK bridge and docs', () => {
    expect(MARKVAULT_OFFLINE_BRIDGE_JS).toContain('getCurrentNote')
    expect(MARKVAULT_OFFLINE_BRIDGE_JS).toContain('searchNotes')
    expect(MARKVAULT_OFFLINE_BRIDGE_JS).toContain('aiAsk')

    const docNames = MARKVAULT_EXTENSION_SDK_DOCS.map((d) => d.name)
    expect(docNames.some((n) => n.includes('getCurrentNote'))).toBe(true)
    expect(docNames.some((n) => n.includes('searchNotes'))).toBe(true)
    expect(docNames.some((n) => n.includes('ai.ask'))).toBe(true)
  })

  it('exports self-contained .mvext.json bundles and installs them cleanly on another machine', () => {
    const srcRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-bundle-src-'))
    const dstRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-bundle-dst-'))
    try {
      const storeA = new PluginStore(srcRoot)
      const html = '<!DOCTYPE html><html><head><title>发票税额计算</title></head><body><main>V1</main></body></html>'
      storeA.installAiHtmlApp(
        {
          id: 'ext.friend-invoice',
          name: '发票税额计算器',
          shortName: '税额计算',
          version: '1.0.0',
          author: '朋友分享',
          description: '计算含税与不含税金额',
          icon: 'wallet',
          category: 'data'
        },
        html
      )

      const bundle = storeA.buildPluginExportBundle('ext.friend-invoice')
      expect(bundle.format).toBe('markvault-extension')
      expect(bundle.schemaVersion).toBe(1)
      expect(bundle.manifest.webUrl).toBeUndefined()
      expect(bundle.manifest.bundledHtmlSource).toBeUndefined()
      expect(bundle.htmlSource).toContain('<main>V1</main>')

      const bundlePath = path.join(dstRoot, 'friend-invoice.mvext.json')
      fs.writeFileSync(bundlePath, JSON.stringify(bundle, null, 2), 'utf8')

      const storeB = new PluginStore(dstRoot)
      const installed = storeB.installFromFile(bundlePath)
      expect(installed.installed.manifest.id).toBe('ext.friend-invoice')
      expect(installed.installed.manifest.aiAppGenerated).toBe(true)
      expect(installed.installed.manifest.webUrl).toMatch(/^file:\/\//)

      const installedHtml = storeB.readAiHtmlAppSource('ext.friend-invoice')
      expect(installedHtml).toContain("connect-src 'none'")
      expect(installedHtml).toContain('<main>V1</main>')
    } finally {
      fs.rmSync(srcRoot, { recursive: true, force: true })
      fs.rmSync(dstRoot, { recursive: true, force: true })
    }
  })

  it('records exactly one clean snapshot per upgrade and supports reversible rollback', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-snap-test-'))
    try {
      const store = new PluginStore(root)
      store.installAiHtmlApp(
        {
          id: 'ext.snap-calc',
          name: '快照测试工具',
          version: '1.0.0',
          author: 'tester',
          description: '第一版',
          icon: 'braces',
          category: 'developer'
        },
        '<!DOCTYPE html><html><body><div>v1 body</div></body></html>'
      )
      expect(store.listAiExtensionSnapshots('ext.snap-calc')).toHaveLength(0)

      // Upgrade to v2 — should record exactly 1 snapshot (v1)
      store.installAiHtmlApp(
        {
          id: 'ext.snap-calc',
          name: '快照测试工具 v2',
          version: '1.1.0',
          author: 'tester',
          description: '第二版',
          icon: 'braces',
          category: 'developer'
        },
        '<!DOCTYPE html><html><body><div>v2 body</div></body></html>'
      )
      const snapsAfterV2 = store.listAiExtensionSnapshots('ext.snap-calc')
      expect(snapsAfterV2).toHaveLength(1)
      expect(snapsAfterV2[0].version).toBe('1.0.0')
      expect(snapsAfterV2[0].htmlSource).toContain('v1 body')

      // Roll back to v1 — current HTML becomes v1, and v2 is preserved cleanly as snapshot[0]
      const rolled = store.restoreAiExtensionSnapshot('ext.snap-calc', snapsAfterV2[0].id)
      expect(rolled.installed.manifest.version).toBe('1.0.0')
      expect(rolled.htmlSource).toContain('v1 body')

      const snapsAfterRollback = store.listAiExtensionSnapshots('ext.snap-calc')
      expect(snapsAfterRollback).toHaveLength(2)
      expect(snapsAfterRollback[0].version).toBe('1.1.0')
      expect(snapsAfterRollback[0].htmlSource).toContain('v2 body')
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})

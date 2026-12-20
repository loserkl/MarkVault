import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PluginWritebackCoordinator } from '../src/main/core/pluginWriteback'
import {
  assembleAiRequestMessages,
  buildPluginHandoffAiMaterial
} from '../src/shared/aiPromptAssembly'
import { computeDistinguishingDirLabels } from '../src/shared/folderSearchActions'
import type { PluginToAiHandoffPayload } from '../src/shared/workbenchTypes'

const readRepoFile = (relPath: string) => fs.readFileSync(path.join(process.cwd(), relPath), 'utf8')

describe('QA 2026-12-13 Regressions', () => {
  describe('P1 · Standby plugin window note availability sync', () => {
    it('subscribes to note availability unconditionally on mount and pushes fresh availability on resume/lock change', () => {
      const hostSrc = readRepoFile('src/renderer/src/components/StandalonePluginHost.tsx')
      expect(hostSrc).not.toMatch(/if\s*\(!pluginMounted\)\s*return\s+window\.api\.onPluginNoteAvailability/)
      expect(hostSrc).toContain('receivedNoteAvailability.current = true')
      expect(hostSrc).toMatch(/useEffect\(\(\)\s*=>\s*\{\s*return window\.api\.onPluginNoteAvailability\(/)

      const mainSrc = readRepoFile('src/main/index.ts')
      expect(mainSrc).toContain('function sendPluginNoteAvailabilityToEntry(')
      const resumeBlock = mainSrc.match(/function resumeStandalonePluginWindow[\s\S]*?^}/m)?.[0] ?? ''
      expect(resumeBlock).toContain('sendPluginNoteAvailabilityToEntry(entry)')

      const lockBlock = mainSrc.match(/function broadcastLockState\(\): void \{[\s\S]*?^}/m)?.[0] ?? ''
      expect(lockBlock).toContain('activeDb.getNote(currentTarget.noteId)')
      expect(lockBlock).toContain('isLocked: dbNote.isLocked')
      expect(lockBlock).toContain('broadcastPluginNoteAvailability()')
    })

    it('tracks open -> switch -> lock -> unlock transitions cleanly in PluginWritebackCoordinator', async () => {
      const coord = new PluginWritebackCoordinator()
      const vault = '/tmp/qa-vault'

      // Vault open, no active note yet (prewarm standby initial state)
      expect(coord.getAvailability(vault)).toMatchObject({
        canCreate: true,
        canInsert: false,
        activeNoteId: null,
        activeNoteTitle: null,
        activeNoteLocked: false
      })

      // User opens unlocked target note once
      coord.setActiveTarget(
        {
          vaultPath: vault,
          noteId: 'n-contract',
          noteTitle: 'QA 合同评审',
          isLocked: false,
          sessionUnlocked: false,
          revision: 1
        },
        vault
      )
      expect(coord.getAvailability(vault)).toMatchObject({
        canCreate: true,
        canInsert: true,
        activeNoteId: 'n-contract',
        activeNoteTitle: 'QA 合同评审',
        activeNoteLocked: false
      })

      // Switch to another note
      coord.setActiveTarget(
        {
          vaultPath: vault,
          noteId: 'n-other',
          noteTitle: '周报',
          isLocked: false,
          sessionUnlocked: false,
          revision: 2
        },
        vault
      )
      expect(coord.getAvailability(vault)).toMatchObject({
        canInsert: true,
        activeNoteId: 'n-other',
        activeNoteTitle: '周报'
      })

      // Lock note -> immediately not writable
      coord.setActiveTarget(
        {
          vaultPath: vault,
          noteId: 'n-contract',
          noteTitle: 'QA 合同评审',
          isLocked: true,
          sessionUnlocked: false,
          revision: 3
        },
        vault
      )
      expect(coord.getAvailability(vault)).toMatchObject({
        canInsert: false,
        activeNoteId: 'n-contract',
        activeNoteLocked: true
      })

      // Unlock session -> immediately writable again
      coord.setActiveTarget(
        {
          vaultPath: vault,
          noteId: 'n-contract',
          noteTitle: 'QA 合同评审',
          isLocked: true,
          sessionUnlocked: true,
          revision: 3
        },
        vault
      )
      expect(coord.getAvailability(vault)).toMatchObject({
        canInsert: true,
        activeNoteId: 'n-contract',
        activeNoteTitle: 'QA 合同评审',
        activeNoteLocked: false
      })
    })
  })

  describe('P1 · Standalone plugin toast placement clears bottom confirmation bars', () => {
    it('mounts standalone plugin windows with compact top-center toast placement clearing toolbars and confirmation bars', () => {
      const mainEntrySrc = readRepoFile('src/renderer/src/main.tsx')
      expect(mainEntrySrc).toContain('<ToastProvider compact placement="top-center">')

      const toastSrc = readRepoFile('src/renderer/src/ui/Toast.tsx')
      expect(toastSrc).toContain("placement === 'top-center'")
      expect(toastSrc).toContain('top-[7px] left-1/2 -translate-x-1/2')
      expect(toastSrc).toContain('titlebar-no-drag')
      expect(toastSrc).toContain('data-placement={placement}')

      const motionSrc = readRepoFile('src/renderer/src/styles/motion.css')
      expect(motionSrc).toContain('@keyframes mv-toast-enter-top')
      expect(motionSrc).toContain('@keyframes mv-toast-out-top')
    })
  })

  describe('P2 · Data Compare distinguishing directory labels and swap synchronization', () => {
    it('computes shortest distinguishing trailing directories across POSIX, Windows, nested, and swapped paths', () => {
      expect(
        computeDistinguishingDirLabels(
          '/private/tmp/markvault-qa-1213/fixtures/Archive-Old',
          '/private/tmp/markvault-qa-1213/fixtures/Project-New'
        )
      ).toEqual(['Archive-Old', 'Project-New'])

      // Reversed after swap
      expect(
        computeDistinguishingDirLabels(
          '/private/tmp/markvault-qa-1213/fixtures/Project-New',
          '/private/tmp/markvault-qa-1213/fixtures/Archive-Old'
        )
      ).toEqual(['Project-New', 'Archive-Old'])

      // Identical leaf folder names -> expands upward to shortest distinguishing prefix
      expect(
        computeDistinguishingDirLabels('/work/2025/Q1/exports', '/work/2026/Q1/exports')
      ).toEqual(['2025/Q1/exports', '2026/Q1/exports'])

      // Ancestor/descendant with identical leaf name
      expect(computeDistinguishingDirLabels('/work/a', '/work/a/a')).toEqual(['work/a', 'a/a'])

      // Windows separators & drive differences
      expect(
        computeDistinguishingDirLabels('C:\\Users\\Alice\\Archive-Old', 'C:\\Users\\Alice\\Project-New')
      ).toEqual(['Archive-Old', 'Project-New'])
      expect(computeDistinguishingDirLabels('C:\\data', 'D:\\data')).toEqual(['C:/data', 'D:/data'])

      // Identical or single-sided directories
      expect(computeDistinguishingDirLabels('/work/same', '/work/same')).toEqual(['same', 'same'])
      expect(computeDistinguishingDirLabels('/work/only-left', '')).toEqual(['only-left', ''])
      expect(computeDistinguishingDirLabels('', '')).toEqual(['', ''])
    })

    it('renders keyboard-focusable and hoverable full-path tooltips and swaps sources alongside data in DataCompareTool', () => {
      const src = readRepoFile('src/renderer/src/components/workbench/DataCompareTool.tsx')
      expect(src).toContain('computeDistinguishingDirLabels')
      expect(src).toContain('data-source-path-trigger={side}')
      expect(src).toContain('data-full-path={fullPath}')
      expect(src).toContain('role="tooltip"')
      expect(src).toContain('aria-describedby={pathExpanded ? pathTooltipId : undefined}')
      expect(src).toContain('onFocus={() => setActivePathSide(side)}')
      expect(src).toContain('交换左右')
    })
  })

  describe('P2 · OCR to AI handoff keeps image filename strictly local', () => {
    it('excludes OCR image filename from outbound AI messages while keeping it visible in local display metadata', () => {
      const payload: PluginToAiHandoffPayload = {
        id: 'ocr-qa-1',
        sourcePluginId: 'builtin.ocr-tool',
        // Even if a legacy caller included a filename in sourceLabel, OCR preset strips it
        sourceLabel: 'OCR 识别段落（QA-ocr-sentinel.png）',
        localSourceDetail: 'QA-ocr-sentinel.png',
        taskPreset: 'ocr-to-tasks',
        instruction: '请整理为待办清单',
        items: [
          { id: 'p1', label: '段落 1', text: '核对账期由 30 天变更为 45 天' },
          { id: 'p2', label: '段落 2', text: '周五前完成法务复核' }
        ],
        createdAt: Date.now()
      }

      const prepared = buildPluginHandoffAiMaterial(payload)
      expect(prepared.localDisplaySourceLabel).toBe('OCR 识别段落（QA-ocr-sentinel.png）')
      expect(prepared.requestSourceLabel).toBe('OCR 识别段落')
      expect(prepared.requestSourceLabel).not.toContain('QA-ocr-sentinel.png')
      expect(prepared.preSendDisclosure).toContain('不含原图、文件名和路径')

      const outbound = assembleAiRequestMessages({
        material: {
          sourceLabel: prepared.requestSourceLabel,
          scopeLabel: prepared.requestScopeLabel,
          text: prepared.text
        },
        history: [],
        userTask: payload.instruction
      })
      const serialized = JSON.stringify(outbound)
      expect(serialized).toContain('核对账期由 30 天变更为 45 天')
      expect(serialized).toContain('周五前完成法务复核')
      expect(serialized).not.toContain('QA-ocr-sentinel.png')
      expect(serialized).not.toContain('/private/')
    })

    it('keeps diff-summary disclosure transparent about included source title and selected hunks', () => {
      const payload: PluginToAiHandoffPayload = {
        id: 'diff-qa-1',
        sourcePluginId: 'builtin.document-diff',
        sourceLabel: '文档对比差异（合同_v1.docx → 合同_v2.docx）',
        taskPreset: 'diff-summary',
        instruction: '总结差异',
        items: [{ id: 'h1', label: '差异 #1', text: '-账期 30 天\n+账期 45 天' }],
        createdAt: Date.now()
      }
      const prepared = buildPluginHandoffAiMaterial(payload)
      expect(prepared.requestSourceLabel).toBe('文档对比差异（合同_v1.docx → 合同_v2.docx）')
      expect(prepared.preSendDisclosure).toContain('来源标题')
      expect(prepared.preSendDisclosure).toContain('1 处差异块')
    })

    it('enforces local-only filename separation across OcrTool, main IPC sanitizer, and AiAssistantPanel', () => {
      const ocrSrc = readRepoFile('src/renderer/src/components/workbench/OcrTool.tsx')
      expect(ocrSrc).toContain("sourceLabel: 'OCR 识别段落'")
      expect(ocrSrc).toContain('localSourceDetail: sourceImageName || undefined')

      const mainSrc = readRepoFile('src/main/index.ts')
      expect(mainSrc).toContain("taskPreset === 'ocr-to-tasks'")
      expect(mainSrc).toContain("? 'OCR 识别段落'")
      expect(mainSrc).toContain('path.basename(rawLocalDetail)')

      const aiPanelSrc = readRepoFile('src/renderer/src/components/AiAssistantPanel.tsx')
      expect(aiPanelSrc).toContain('buildPluginHandoffAiMaterial(stagedPluginHandoff)')
      expect(aiPanelSrc).toContain('stagedMaterial.preSendDisclosure')
      expect(aiPanelSrc).toContain('sourceLabel: prepared.requestSourceLabel')
      expect(aiPanelSrc).toContain('displaySourceLabel: prepared.localDisplaySourceLabel')
    })
  })

  describe('Desktop directory regression script readiness selector', () => {
    it('waits on current stable Home and directory controls instead of removed .mv-home-note-card', () => {
      const scriptSrc = readRepoFile('scripts/test-desktop-directory.cjs')
      expect(scriptSrc).not.toContain('.mv-home-note-card')
      expect(scriptSrc).toContain("await exists('[aria-label=\"笔记目录\"]')")
      expect(scriptSrc).toContain("await exists('.mv-home-list-row')")
    })
  })
})

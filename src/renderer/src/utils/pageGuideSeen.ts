import type { AppConfig } from '@shared/types'
import { getPref } from './prefs'

const seenInSession = new Set<string>()
const AUTO_GUIDE_KEY = 'mv:pageGuideAutoStart'
let autoStartEnabled = false

// 在读取启动配置时判断一次，避免首次创建仓库后被识别成升级用户。
export function initializePageGuideAutoStart(
  config: Pick<AppConfig, 'currentVaultPath' | 'recentVaults'>
): void {
  try {
    const saved = localStorage.getItem(AUTO_GUIDE_KEY)
    if (saved === '0' || saved === '1') {
      autoStartEnabled = saved === '1'
      return
    }
    const priorGuide = ['welcome', 'home', 'editor.edit', 'editor.split', 'editor.preview']
      .some(hasSeenPageGuide)
    const existingWorkspace = Boolean(config.currentVaultPath || config.recentVaults.length)
    const firstUse = !existingWorkspace && !priorGuide && getPref('recentNotes').length === 0
    localStorage.setItem(AUTO_GUIDE_KEY, firstUse ? '1' : '0')
    autoStartEnabled = firstUse
  } catch {
    autoStartEnabled = false
  }
}

export function shouldAutoStartPageGuide(id: string): boolean {
  return autoStartEnabled && !hasSeenPageGuide(id)
}

export function hasSeenPageGuide(id: string): boolean {
  if (seenInSession.has(id)) return true
  try {
    return localStorage.getItem(`mv:pageGuideSeen:${id}`) === '1' ||
      (id === 'welcome' && localStorage.getItem('mv:welcomeGuideSeen') === '1')
  } catch {
    return false
  }
}

export function markPageGuideSeen(id: string): void {
  seenInSession.add(id)
  try {
    localStorage.setItem(`mv:pageGuideSeen:${id}`, '1')
  } catch {
    // Keep the guide dismissed for this session if storage is unavailable.
  }
}

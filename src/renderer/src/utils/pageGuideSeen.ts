const seenInSession = new Set<string>()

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

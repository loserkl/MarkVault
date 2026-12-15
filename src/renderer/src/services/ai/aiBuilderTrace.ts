export type BuilderAgentStepStatus = 'running' | 'done' | 'error'

export interface BuilderAgentStep {
  id: string
  label: string
  detail?: string
  status: BuilderAgentStepStatus
}

export interface BuilderCodeArtifact {
  id: string
  filename: string
  language: string
  code: string
  lines: number
  bytes: number
  complete: boolean
}

export interface BuilderTraceSnapshot {
  steps: BuilderAgentStep[]
  artifacts: BuilderCodeArtifact[]
  activeSummary: string
}

function countLines(code: string): number {
  if (!code) return 0
  return code.split('\n').length
}

function classifyArtifactFilename(
  rawLang: string,
  code: string,
  index: number
): { filename: string; language: string } {
  const lang = rawLang.trim().toLowerCase()
  if (lang === 'json' || (!lang && code.trimStart().startsWith('{'))) {
    return {
      filename: code.includes('"aiConfig"') ? 'ai-config.json' : 'manifest.json',
      language: 'json'
    }
  }
  if (lang === 'html' || lang === 'htm' || /<!doctype\s+html|<html\b/i.test(code)) {
    return { filename: 'index.html', language: 'html' }
  }
  if (lang === 'js' || lang === 'javascript' || lang === 'ts' || lang === 'typescript') {
    return { filename: lang.startsWith('ts') ? 'script.ts' : 'script.js', language: lang }
  }
  return {
    filename: `snippet-${index + 1}.${lang || 'txt'}`,
    language: lang || 'text'
  }
}

/**
 * Extracts fenced code blocks (including active unclosed blocks during streaming)
 * and bare HTML documents into lightweight Codex file-artifact descriptors.
 */
export function extractBuilderCodeArtifacts(raw: string): BuilderCodeArtifact[] {
  if (!raw) return []
  const artifacts: BuilderCodeArtifact[] = []
  const fenceStartRe = /^```([a-zA-Z0-9_-]*)[ \t]*$/gm

  let searchFrom = 0
  let safety = 0
  while (safety < 12) {
    safety++
    fenceStartRe.lastIndex = searchFrom
    const startMatch = fenceStartRe.exec(raw)
    if (!startMatch) break

    const headerEnd = startMatch.index + startMatch[0].length
    const codeStart = raw[headerEnd] === '\r' && raw[headerEnd + 1] === '\n'
      ? headerEnd + 2
      : raw[headerEnd] === '\n'
        ? headerEnd + 1
        : headerEnd
    const closeIdx = raw.indexOf('\n```', codeStart)
    const inlineCloseIdx =
      closeIdx < 0 && raw.endsWith('```') && raw.length - codeStart >= 3
        ? raw.length - 3
        : closeIdx

    const complete = inlineCloseIdx >= 0
    const codeEnd = complete ? inlineCloseIdx : raw.length
    const code = raw.slice(codeStart, codeEnd).replace(/\r\n/g, '\n')
    const trimmed = code.trim()
    if (trimmed.length > 0 || !complete) {
      const meta = classifyArtifactFilename(startMatch[1] ?? '', code, artifacts.length)
      artifacts.push({
        id: `art_${artifacts.length}_${meta.filename}`,
        filename: meta.filename,
        language: meta.language,
        code,
        lines: countLines(code),
        bytes: code.length,
        complete
      })
    }

    if (!complete) break
    const afterClose = raw.indexOf('\n', inlineCloseIdx + 1)
    searchFrom = afterClose >= 0 ? afterClose + 1 : raw.length
  }

  // Fallback for bare HTML outside markdown fences
  if (!artifacts.some((a) => a.language === 'html')) {
    const bareMatch = raw.match(/<!doctype\s+html|<html\b/i)
    if (bareMatch && bareMatch.index !== undefined) {
      const htmlSlice = raw.slice(bareMatch.index)
      const endHtmlIdx = htmlSlice.search(/<\/html>/i)
      const complete = endHtmlIdx >= 0
      const code = complete ? htmlSlice.slice(0, endHtmlIdx + 7) : htmlSlice
      artifacts.push({
        id: `art_${artifacts.length}_index.html`,
        filename: 'index.html',
        language: 'html',
        code,
        lines: countLines(code),
        bytes: code.length,
        complete
      })
    }
  }

  return artifacts
}

function summarizeHtmlMilestones(html: string, complete: boolean): string {
  const parts: string[] = []
  if (/<style\b/i.test(html)) parts.push('样式')
  if (/<body\b/i.test(html)) parts.push('界面')
  if (/<script\b/i.test(html)) parts.push('脚本')
  if (complete && /<\/html>/i.test(html)) parts.push('已闭合')
  const kb = (Math.max(1, html.length) / 1024).toFixed(1)
  const head = parts.length > 0 ? `${parts.join(' / ')} · ` : ''
  return `index.html · ${head}${countLines(html)} 行 · ${kb} KB`
}

function extractManifestName(jsonCode: string): string | undefined {
  const match = jsonCode.match(/"name"\s*:\s*"([^"]{1,32})"/)
  return match?.[1]?.trim() || undefined
}

export function extractBuilderTrace(params: {
  raw: string
  streaming: boolean
  reasoning?: string
  continuationHop?: number
  parsedOk?: boolean
  parsedName?: string
  parseError?: string
  elapsedMs?: number
}): BuilderTraceSnapshot {
  const {
    raw,
    streaming,
    reasoning,
    continuationHop = 0,
    parsedOk,
    parsedName,
    parseError,
    elapsedMs
  } = params

  const artifacts = extractBuilderCodeArtifacts(raw)
  const manifestArt = artifacts.find((a) => a.language === 'json')
  const htmlArt = artifacts.find((a) => a.language === 'html')
  const scriptArt = artifacts.find((a) => a.language === 'js' || a.language === 'javascript' || a.language === 'ts' || a.language === 'typescript')

  const steps: BuilderAgentStep[] = []

  // Step 1: Plan & design
  const startedCoding = artifacts.length > 0 || !streaming
  steps.push({
    id: 'plan',
    label: '分析需求与规划结构',
    detail: reasoning ? `推理 ${reasoning.length} 字` : undefined,
    status: startedCoding ? 'done' : 'running'
  })

  // Step 2: Manifest JSON
  if (manifestArt) {
    const manifestName = extractManifestName(manifestArt.code)
    steps.push({
      id: 'manifest',
      label: '写入扩展清单',
      detail: manifestName
        ? `${manifestArt.filename} · ${manifestName} (${manifestArt.lines} 行)`
        : `${manifestArt.filename} · ${manifestArt.lines} 行`,
      status: manifestArt.complete || !streaming ? 'done' : 'running'
    })
  }

  // Step 3: Code implementation (HTML app or script)
  if (htmlArt) {
    steps.push({
      id: 'code',
      label: '编写扩展界面与逻辑',
      detail: summarizeHtmlMilestones(htmlArt.code, htmlArt.complete),
      status: htmlArt.complete || !streaming ? 'done' : 'running'
    })
  } else if (scriptArt) {
    const kb = (Math.max(1, scriptArt.bytes) / 1024).toFixed(1)
    steps.push({
      id: 'code',
      label: '编写沙箱处理脚本',
      detail: `${scriptArt.filename} · ${scriptArt.lines} 行 · ${kb} KB`,
      status: scriptArt.complete || !streaming ? 'done' : 'running'
    })
  }

  // Step 4: Continuation hop if long HTML auto-continued
  if (continuationHop > 0) {
    steps.push({
      id: 'continue',
      label: '自动续写补全代码',
      detail: `第 ${continuationHop}/2 次续写`,
      status: streaming ? 'running' : 'done'
    })
  }

  // Step 5: Validation & mounting preview
  if (!streaming && (parsedOk || parseError)) {
    steps.push({
      id: 'verify',
      label: parsedOk ? '校验并挂载实时预览' : '解析校验未通过',
      detail: parsedOk ? parsedName : parseError,
      status: parsedOk ? 'done' : 'error'
    })
  }

  let activeSummary = ''
  if (streaming) {
    const runningStep = [...steps].reverse().find((s) => s.status === 'running') ?? steps[steps.length - 1]
    const timeSuffix =
      typeof elapsedMs === 'number' && elapsedMs >= 1000
        ? ` · ${(elapsedMs / 1000).toFixed(1)}s`
        : ''
    activeSummary = runningStep
      ? `${runningStep.label}${runningStep.detail ? ` · ${runningStep.detail}` : ''}${timeSuffix}`
      : `正在处理…${timeSuffix}`
  } else {
    const doneCount = steps.filter((s) => s.status === 'done').length
    const timeSuffix =
      typeof elapsedMs === 'number' && elapsedMs >= 500
        ? ` · 耗时 ${(elapsedMs / 1000).toFixed(1)}s`
        : ''
    activeSummary = parseError
      ? `执行中断（${doneCount}/${steps.length} 步）${timeSuffix}`
      : `已完成 ${doneCount} 步共创任务${timeSuffix}`
  }

  return { steps, artifacts, activeSummary }
}

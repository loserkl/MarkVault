import React, { useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowUpRight, Copy, FileInput, FilePlus2, FileUp, X } from 'lucide-react'
import type { PluginAttachmentUploadItem, PluginHandoffPayload } from '@shared/workbenchTypes'
import { isSameAsHomepageUrl } from '@shared/pluginCandidateHelpers'
import { copyTextToClipboard } from '../utils/clipboardWrite'
import {
  analyzeSvgStatic,
  analyzeWebCronExpression,
  compareSvgOptimization,
  convertMeetingTimezones,
  decomposeUnicodeString,
  extractJsonSchemaOnly,
  formatSqlimeExcerpt,
  formatSquooshComparison,
  formatTableConvertOutput,
  formatWebSourceFooter,
  getWebToolActionMeta,
  inspectCyberChefShareUrl,
  isJsCompatibleRegexFlavor,
  matchItToolsLocalFallback,
  validateMermaidSource,
  type SvgStaticMetrics
} from '@shared/webToolActions'
import { Button, Checkbox, IconButton, Select } from '../ui'

interface PickedLocalFile {
  fileName: string
  displayName: string
  mimeType: string
  bytes: number
  dataBase64: string
  width?: number
  height?: number
  textContent?: string
}

async function readLocalFileMeta(file: File, opts?: { readImageDims?: boolean; readText?: boolean }): Promise<PickedLocalFile> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error(`读取文件「${file.name}」失败`))
    reader.readAsDataURL(file)
  })
  const base64 = dataUrl.replace(/^data:[^;]+;base64,/, '')
  let width: number | undefined
  let height: number | undefined
  if (opts?.readImageDims && file.type.startsWith('image/')) {
    await new Promise<void>((resolve) => {
      const img = new Image()
      img.onload = () => {
        width = img.naturalWidth
        height = img.naturalHeight
        resolve()
      }
      img.onerror = () => resolve()
      img.src = dataUrl
    })
  }
  let textContent: string | undefined
  if (opts?.readText) {
    textContent = await file.text()
  }
  return {
    fileName: file.name,
    displayName: file.name,
    mimeType: file.type || 'application/octet-stream',
    bytes: file.size,
    dataBase64: base64,
    width,
    height,
    textContent
  }
}

export interface WebToolActionDrawerProps {
  pluginId: string
  pluginName: string
  homepageUrl: string
  currentUrl: string
  currentTitle: string
  initialText?: string | null
  hasActiveNote: boolean
  activeNoteTitle: string | null
  canCreateNote: boolean
  onClose: () => void
  onInsertToNote?: (markdown: string) => void | Promise<boolean | void>
  onCreateNoteWithText?: (title: string, contentMd: string) => void | Promise<boolean | void>
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginWithHandoff?: (targetId: string, payload: PluginHandoffPayload) => Promise<boolean>
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}

const DEFAULT_MEETING_ZONES = [
  { timezone: 'Asia/Shanghai', label: '上海' },
  { timezone: 'America/New_York', label: '纽约' },
  { timezone: 'Europe/London', label: '伦敦' },
  { timezone: 'Asia/Tokyo', label: '东京' },
  { timezone: 'UTC', label: 'UTC' }
]

const todayIso = () => new Date().toISOString().slice(0, 10)

export const WebToolActionDrawer: React.FC<WebToolActionDrawerProps> = ({
  pluginId,
  pluginName,
  homepageUrl,
  currentUrl,
  currentTitle,
  initialText,
  hasActiveNote,
  activeNoteTitle,
  canCreateNote,
  onClose,
  onInsertToNote,
  onCreateNoteWithText,
  onSwitchPlugin,
  onOpenPluginWithHandoff,
  onToast
}) => {
  const meta = getWebToolActionMeta(pluginId)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // Shared editable fields reused per plugin cleanly
  const [titleInput, setTitleInput] = useState(currentTitle || pluginName)
  const [urlInput, setUrlInput] = useState(currentUrl || homepageUrl)
  const [textA, setTextA] = useState(() => (pluginId === 'web.youdao-translate' ? initialText || '' : ''))
  const [textB, setTextB] = useState('')
  const [textC, setTextC] = useState('')
  const [selectA, setSelectA] = useState(() => {
    if (pluginId === 'web.crontab-guru' || pluginId === 'web.world-time-buddy') return 'Asia/Shanghai'
    if (pluginId === 'web.youdao-translate') return '中 → 英'
    if (pluginId === 'web.quickref') return 'bash'
    if (pluginId === 'web.transform-tools') return 'typescript'
    if (pluginId === 'web.json-crack') return 'schema'
    if (pluginId === 'web.table-convert') return 'markdown'
    if (pluginId === 'web.regex101') return 'JavaScript'
    return ''
  })
  const [flagA, setFlagA] = useState(true)
  const [flagB, setFlagB] = useState(false)

  // File pickers (primary + secondary)
  const [primaryFile, setPrimaryFile] = useState<PickedLocalFile | null>(null)
  const [secondaryFile, setSecondaryFile] = useState<PickedLocalFile | null>(null)
  const primaryFileRef = useRef<HTMLInputElement | null>(null)
  const secondaryFileRef = useRef<HTMLInputElement | null>(null)

  // World Time Buddy specific state
  const [meetingDate, setMeetingDate] = useState(todayIso)
  const [meetingTime, setMeetingTime] = useState('09:00')
  const [selectedZones, setSelectedZones] = useState<string[]>(['Asia/Shanghai', 'America/New_York'])

  // Can I Use browser verdict rows
  const [caniuseRows, setCaniuseRows] = useState<
    Array<{ browser: string; version: string; verdict: string }>
  >([
    { browser: 'Chrome', version: '', verdict: '支持' },
    { browser: 'Safari', version: '', verdict: '待核实' },
    { browser: 'Firefox', version: '', verdict: '待核实' },
    { browser: 'Edge', version: '', verdict: '待核实' }
  ])

  // Live computed analyses
  const cronAnalysis = useMemo(
    () => (pluginId === 'web.crontab-guru' ? analyzeWebCronExpression(textA) : null),
    [pluginId, textA]
  )
  const meetingResult = useMemo(() => {
    if (pluginId !== 'web.world-time-buddy') return null
    const zones = DEFAULT_MEETING_ZONES.filter((z) => selectedZones.includes(z.timezone))
    return convertMeetingTimezones({
      baseDate: meetingDate,
      baseTime: meetingTime,
      baseTimezone: selectA || 'Asia/Shanghai',
      zones: zones.length > 0 ? zones : [DEFAULT_MEETING_ZONES[0]]
    })
  }, [meetingDate, meetingTime, pluginId, selectA, selectedZones])

  const unicodeEntries = useMemo(
    () => (pluginId === 'web.unicode-lookup' ? decomposeUnicodeString(textA) : []),
    [pluginId, textA]
  )

  const svgComparison = useMemo(() => {
    if (pluginId !== 'web.svgomg' || !primaryFile?.textContent) return null
    const opt: SvgStaticMetrics = analyzeSvgStatic(primaryFile.textContent, primaryFile.displayName)
    const orig: SvgStaticMetrics | null = secondaryFile?.textContent
      ? analyzeSvgStatic(secondaryFile.textContent, secondaryFile.displayName)
      : null
    return { opt, orig, cmp: compareSvgOptimization(opt, orig) }
  }, [pluginId, primaryFile, secondaryFile])

  const squooshStats = useMemo(() => {
    if (pluginId !== 'web.squoosh' || !primaryFile) return null
    const ext = primaryFile.fileName.split('.').pop() || primaryFile.mimeType.split('/')[1] || 'img'
    return formatSquooshComparison({
      originalBytes: secondaryFile?.bytes,
      compressedBytes: primaryFile.bytes,
      originalDims: secondaryFile?.width && secondaryFile?.height ? `${secondaryFile.width}×${secondaryFile.height}` : undefined,
      compressedDims: primaryFile.width && primaryFile.height ? `${primaryFile.width}×${primaryFile.height}` : undefined,
      format: ext
    })
  }, [pluginId, primaryFile, secondaryFile])

  const cyberChefCheck = useMemo(
    () => (pluginId === 'web.cyberchef' && flagB ? inspectCyberChefShareUrl(urlInput) : null),
    [flagB, pluginId, urlInput]
  )

  const itToolsFallback = useMemo(
    () => (pluginId === 'web.it-tools' ? matchItToolsLocalFallback(urlInput, titleInput) : null),
    [pluginId, titleInput, urlInput]
  )

  if (!meta) return null
  const targetNoteLabel = activeNoteTitle ? `插入《${activeNoteTitle}》` : '插入笔记'

  const buildPayload = ():
    | { ok: true; title: string; markdownTemplate: string; attachments: PluginAttachmentUploadItem[] }
    | { ok: false; error: string } => {
    const attachments: PluginAttachmentUploadItem[] = []
    const addAtt = (f: PickedLocalFile): string => {
      const placeholder = `{{MV_ATT_${attachments.length}}}`
      attachments.push({
        placeholder,
        dataBase64: f.dataBase64,
        fileName: f.displayName.trim() || f.fileName,
        mimeType: f.mimeType
      })
      return placeholder
    }

    switch (pluginId) {
      case 'web.crontab-guru': {
        const res = analyzeWebCronExpression(textA)
        if (!res.ok) return { ok: false, error: res.error || 'Cron 表达式无效' }
        const lines = [
          '### Cron 调度说明（5 字段标准 Crontab）',
          '',
          `- 表达式：\`${res.normalized}\``,
          `- 解释时区：\`${selectA || 'Asia/Shanghai'}\``,
          '- 字段口径：分 时 日 月 周（不含秒位）'
        ]
        if (textB.trim()) lines.push(`- 调度说明：${textB.trim()}`)
        if (flagA && urlInput.trim()) lines.push(formatWebSourceFooter(urlInput, homepageUrl, 'Crontab.guru 页面'))
        return { ok: true, title: `Cron 调度：${res.normalized}`, markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.excalidraw': {
        if (!primaryFile && !secondaryFile && !textA.trim()) {
          return { ok: false, error: '请至少选择一张预览图、画板源文件，或粘贴分享链接' }
        }
        const lines = [`### ${titleInput.trim() || 'Excalidraw 画板资料'}`]
        if (primaryFile) {
          const ph = addAtt(primaryFile)
          lines.push('', `![${primaryFile.displayName}](${ph})`)
        }
        if (secondaryFile) {
          const ph = addAtt(secondaryFile)
          lines.push('', `- 可编辑源文件：[${secondaryFile.displayName}](${ph})（${(secondaryFile.bytes / 1024).toFixed(1)} KiB）`)
        }
        if (textA.trim()) {
          lines.push('', `- 画板分享链接：[打开画板](${textA.trim()})`)
        }
        return { ok: true, title: titleInput.trim() || 'Excalidraw 画板资料', markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.it-tools': {
        const cleanUrl = urlInput.trim()
        if (!cleanUrl) return { ok: false, error: '请输入工具网址' }
        const isHome = isSameAsHomepageUrl(cleanUrl, homepageUrl)
        const name = titleInput.trim() || 'IT-Tools 工具'
        const lines = [
          isHome
            ? `- **${name}**（IT-Tools 工具箱首页）：[${cleanUrl}](${cleanUrl})`
            : `- **${name}**：[${cleanUrl}](${cleanUrl})`
        ]
        if (textA.trim()) lines.push(`  - 用途：${textA.trim()}`)
        return { ok: true, title: name, markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.youdao-translate': {
        if (!textB.trim()) return { ok: false, error: '请先粘贴译文内容' }
        if (flagA) {
          const lines = [
            `### 双语摘录（${selectA || '翻译对照'}）`,
            '',
            `**原文：**`,
            '',
            textA.trim() || '（未提供原文）',
            '',
            `**译文：**`,
            '',
            textB.trim()
          ]
          return { ok: true, title: '双语摘录', markdownTemplate: lines.join('\n'), attachments }
        }
        return { ok: true, title: '翻译摘录', markdownTemplate: textB.trim(), attachments }
      }

      case 'web.simplepdf': {
        if (!primaryFile) return { ok: false, error: '请先选择已填写导出的成品 PDF 文件' }
        const filledPh = addAtt(primaryFile)
        const lines = [
          `### PDF 表单归档：${titleInput.trim() || primaryFile.displayName}`,
          '',
          `- **已填成品**：[${primaryFile.displayName}](${filledPh})（${(primaryFile.bytes / 1024).toFixed(1)} KiB）`
        ]
        if (secondaryFile && flagA) {
          const tplPh = addAtt(secondaryFile)
          lines.push(
            `- **原始模板参照**：[${secondaryFile.displayName}](${tplPh})（${(secondaryFile.bytes / 1024).toFixed(1)} KiB）`
          )
        }
        return { ok: true, title: titleInput.trim() || primaryFile.displayName, markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.squoosh': {
        if (!primaryFile) return { ok: false, error: '请先选择已导出的压缩成品图' }
        const ph = addAtt(primaryFile)
        const lines = [
          `![${primaryFile.displayName}](${ph})`,
          '',
          `> 压缩核对：${squooshStats?.summary || primaryFile.displayName}`
        ]
        return { ok: true, title: primaryFile.displayName, markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.photopea': {
        if (!primaryFile && !(secondaryFile && flagA)) {
          return { ok: false, error: '请先选择 PNG/JPEG 预览图或勾选 PSD 工程文件' }
        }
        const lines = [`### 设计素材：${titleInput.trim() || primaryFile?.displayName || secondaryFile?.displayName || '设计稿'}`]
        if (primaryFile) {
          const ph = addAtt(primaryFile)
          lines.push('', `![${primaryFile.displayName}](${ph})`)
        }
        if (secondaryFile && flagA) {
          const ph = addAtt(secondaryFile)
          lines.push(
            '',
            `- 可编辑工程文件：[${secondaryFile.displayName}](${ph})（${(secondaryFile.bytes / 1024).toFixed(1)} KiB）`
          )
        }
        return { ok: true, title: titleInput.trim() || '设计素材', markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.world-time-buddy': {
        if (!meetingResult || !meetingResult.ok) {
          return { ok: false, error: meetingResult?.error || '会议时间参数无效' }
        }
        const lines = [
          `### 跨时区会议时间：${titleInput.trim() || '会议排期'}`,
          '',
          ...meetingResult.rows.map((r) => r.formattedLine)
        ]
        if (textA.trim()) lines.push('', `> 备注：${textA.trim()}`)
        return { ok: true, title: titleInput.trim() || '跨时区会议时间', markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.desmos': {
        if (!textA.trim() && !primaryFile) return { ok: false, error: '请至少填写函数表达式或选择导出图' }
        const lines = [`### 函数图像：${titleInput.trim() || 'Desmos 函数'}`]
        if (textA.trim()) lines.push('', '```text', textA.trim(), '```')
        if (textB.trim()) lines.push('', `- 参数说明：${textB.trim()}`)
        if (primaryFile) {
          const ph = addAtt(primaryFile)
          lines.push('', `![${primaryFile.displayName}](${ph})`)
        }
        if (textC.trim()) lines.push('', `- 分享地址：[在 Desmos 中打开](${textC.trim()})`)
        return { ok: true, title: titleInput.trim() || 'Desmos 函数', markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.quickref': {
        if (!textA.trim()) return { ok: false, error: '请先粘贴速查命令片段' }
        const lang = selectA || 'bash'
        const lines = [
          `#### ${titleInput.trim() || '速查条目'}`,
          '',
          `\`\`\`${lang}`,
          textA.trim(),
          '```'
        ]
        if (urlInput.trim()) lines.push('', formatWebSourceFooter(urlInput, homepageUrl, 'QuickRef 来源'))
        return { ok: true, title: titleInput.trim() || '速查条目', markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.caniuse': {
        const checked = caniuseRows.filter((r) => r.verdict !== '待核实')
        if (checked.length === 0) return { ok: false, error: '请至少填写一个浏览器的兼容性结论' }
        const queryDate = textB.trim() || todayIso()
        const lines = [
          `### 兼容性核验：${titleInput.trim() || 'Web 特性'}`,
          '',
          `- 查阅日期：${queryDate}`,
          formatWebSourceFooter(urlInput, homepageUrl, 'Can I Use 特性页'),
          '',
          '| 浏览器 | 版本 | 结论 |',
          '| --- | --- | --- |',
          ...checked.map((r) => `| ${r.browser} | ${r.version.trim() || '—'} | ${r.verdict} |`)
        ]
        const unverified = caniuseRows.filter((r) => r.verdict === '待核实').map((r) => r.browser)
        if (unverified.length > 0) {
          lines.push('', `> 未核实浏览器（未计入支持清单）：${unverified.join('、')}`)
        }
        if (textA.trim()) lines.push('', `- 限制条件与说明：${textA.trim()}`)
        return { ok: true, title: `兼容性：${titleInput.trim()}`, markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.unicode-lookup': {
        if (!textA) return { ok: false, error: '请先粘贴需要分析的字符' }
        const entries = decomposeUnicodeString(textA)
        const lines = [
          `### Unicode 字符说明${titleInput.trim() ? `：${titleInput.trim()}` : ''}`,
          '',
          flagA
            ? '| 序号 | 原字符 | 码位 | JS 转义 | CSS 转义 | 说明 |'
            : '| 序号 | 原字符 | 码位 | 说明 |',
          flagA ? '| ---: | --- | --- | --- | --- | --- |' : '| ---: | --- | --- | --- |',
          ...entries.map((e) => {
            const safeChar = e.char === '|' ? '\\|' : e.char === '\n' ? '↵' : e.char
            return flagA
              ? `| ${e.index} | \`${safeChar}\` | \`${e.codePointHex}\` | \`${e.jsEscape}\` | \`${e.cssEscape}\` | ${e.note || textB.trim() || '—'} |`
              : `| ${e.index} | \`${safeChar}\` | \`${e.codePointHex}\` | ${e.note || textB.trim() || '—'} |`
          })
        ]
        return { ok: true, title: 'Unicode 字符说明', markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.lucide': {
        const iconName = textA.trim()
        if (!iconName) return { ok: false, error: '请填写 Lucide 图标名称（如 folder-open）' }
        const lines = [
          `### 图标规范：\`${iconName}\``,
          '',
          `- 用途：${textB.trim() || '（待补充）'}`,
          formatWebSourceFooter(urlInput, homepageUrl, `Lucide · ${iconName}`)
        ]
        if (primaryFile) {
          const ph = addAtt(primaryFile)
          lines.push('', `![${iconName}](${ph})`)
        }
        if (textC.trim()) {
          lines.push('', '```svg', textC.trim(), '```')
        }
        return { ok: true, title: `图标：${iconName}`, markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.cyberchef': {
        if (!textA.trim()) return { ok: false, error: '请先填写执行的转换步骤与参数' }
        const lines = [
          `### CyberChef 转换步骤${titleInput.trim() ? `：${titleInput.trim()}` : ''}`,
          '',
          '**操作与参数：**',
          '',
          textA.trim()
        ]
        if (textB.trim()) {
          lines.push('', '**选定输出摘要：**', '', '```text', textB.trim(), '```')
        }
        if (flagB && urlInput.trim()) {
          lines.push('', `- 分享链接（已人工核对）：[CyberChef 配方](${urlInput.trim()})`)
        } else {
          lines.push('', `- 工具来源：[CyberChef](${homepageUrl})`)
        }
        return { ok: true, title: 'CyberChef 转换步骤', markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.transform-tools': {
        if (!textA.trim()) return { ok: false, error: '请先粘贴生成的类型声明代码' }
        const lang = selectA || 'typescript'
        const lines = [
          `### 类型声明（${lang}）`,
          '',
          `\`\`\`${lang}`,
          textA.trim(),
          '```'
        ]
        if (flagA && textB.trim()) {
          lines.push('', '#### 对应示例输入', '', '```json', textB.trim(), '```')
        }
        return { ok: true, title: `类型声明（${lang}）`, markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.mermaid-live': {
        const valid = validateMermaidSource(textA)
        if (!valid.ok) return { ok: false, error: valid.error }
        const lines = ['```mermaid', valid.cleaned, '```']
        if (primaryFile) {
          const ph = addAtt(primaryFile)
          lines.push('', `![${primaryFile.displayName}](${ph})`)
        }
        return { ok: true, title: titleInput.trim() || 'Mermaid 图表', markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.json-crack': {
        if (!primaryFile && !textA.trim()) return { ok: false, error: '请至少选择结构图或粘贴 JSON 片段' }
        const lines = [`### 数据结构说明：${titleInput.trim() || 'JSON 拓扑结构'}`]
        if (primaryFile) {
          const ph = addAtt(primaryFile)
          lines.push('', `![${primaryFile.displayName}](${ph})`)
        }
        if (textA.trim()) {
          if (selectA === 'schema') {
            const schema = extractJsonSchemaOnly(textA)
            if (!schema.ok) return { ok: false, error: schema.error }
            lines.push(
              '',
              '#### 字段与类型（已脱敏，不含原始样例值）',
              '',
              '| 字段路径 | 类型 |',
              '| --- | --- |',
              ...schema.fields.map((f) => `| \`${f.path}\` | \`${f.types.join(' \\| ')}\` |`)
            )
          } else {
            try {
              const pretty = JSON.stringify(JSON.parse(textA), null, 2)
              lines.push('', '```json', pretty, '```')
            } catch (err) {
              return { ok: false, error: `JSON 语法无效：${err instanceof Error ? err.message : String(err)}` }
            }
          }
        }
        return { ok: true, title: titleInput.trim() || '数据结构说明', markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.svgomg': {
        if (!primaryFile || !svgComparison) return { ok: false, error: '请先选择优化后的 SVG 文件' }
        if (!svgComparison.opt.validSvg) return { ok: false, error: '所选优化文件不是有效的 SVG 文档' }
        const lines = [
          `### SVG 优化核对：${primaryFile.displayName}`,
          '',
          ...svgComparison.cmp.summaryLines
        ]
        if (flagA) {
          const ph = addAtt(primaryFile)
          lines.push('', `- 优化后 SVG 附件：[${primaryFile.displayName}](${ph})`)
        }
        return { ok: true, title: `SVG 核对：${primaryFile.displayName}`, markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.sqlime': {
        const res = formatSqlimeExcerpt({
          sql: textA,
          schema: textB,
          resultText: textC,
          includeResult: flagA
        })
        if (!res.ok) return { ok: false, error: res.error }
        return { ok: true, title: 'SQLite 查询示例', markdownTemplate: res.markdown, attachments }
      }

      case 'web.table-convert': {
        const res = formatTableConvertOutput({
          raw: textA,
          format: (selectA as 'markdown' | 'csv' | 'latex') || 'markdown'
        })
        if (!res.ok) return { ok: false, error: res.error }
        return { ok: true, title: '表格转换结果', markdownTemplate: res.markdown, attachments }
      }

      case 'web.regex101': {
        if (!textA.trim()) return { ok: false, error: '请输入正则表达式模式' }
        const flags = textB.trim()
        const flavor = selectA || 'JavaScript'
        const lines = [
          `### 正则匹配样例（${flavor}）`,
          '',
          `- 模式：\`/${textA.trim()}/${flags}\``,
          `- 方言：${flavor}`,
          `- 标志：\`${flags || '无'}\``
        ]
        if (textC.trim()) {
          lines.push('', '**自选样例：**', '', '```text', textC.trim(), '```')
        }
        if (urlInput.trim()) lines.push('', formatWebSourceFooter(urlInput, homepageUrl, 'Regex101 参考链接'))
        return { ok: true, title: `正则：${textA.trim().slice(0, 24)}`, markdownTemplate: lines.join('\n'), attachments }
      }

      case 'web.tailwind-play': {
        if (!primaryFile && !textA.trim() && !textB.trim() && !textC.trim()) {
          return { ok: false, error: '请至少选择预览图、粘贴 HTML/CSS 片段，或填写确认的分享链接' }
        }
        const lines = [`### 界面样例：${titleInput.trim() || 'Tailwind 布局样例'}`]
        if (textC.trim() && !isSameAsHomepageUrl(textC, homepageUrl)) {
          lines.push('', `- 在线作品地址：[在 Tailwind Play 中编辑](${textC.trim()})`)
        }
        if (primaryFile) {
          const ph = addAtt(primaryFile)
          lines.push('', `![${primaryFile.displayName}](${ph})`)
        }
        if (textA.trim()) {
          lines.push('', '#### HTML 片段', '', '```html', textA.trim(), '```')
        }
        if (textB.trim()) {
          lines.push('', '#### CSS 片段', '', '```css', textB.trim(), '```')
        }
        return { ok: true, title: titleInput.trim() || 'Tailwind 界面样例', markdownTemplate: lines.join('\n'), attachments }
      }

      default:
        return { ok: false, error: '当前站点暂不支持该表单动作' }
    }
  }

  const handleCopy = async () => {
    const built = buildPayload()
    if (!built.ok) {
      setError(built.error)
      return
    }
    setError('')
    let md = built.markdownTemplate
    for (const att of built.attachments) {
      md = md.split(att.placeholder).join(att.fileName)
    }
    const ok = await copyTextToClipboard(md)
    onToast?.(ok ? '已复制 Markdown 内容' : '复制失败', ok ? 'success' : 'error')
  }

  const handleInsert = async () => {
    if (!hasActiveNote || saving) return
    const built = buildPayload()
    if (!built.ok) {
      setError(built.error)
      return
    }
    setError('')
    setSaving(true)
    try {
      if (built.attachments.length > 0) {
        const res = await window.api.insertPluginWithAttachments({
          requestId: `web-att-${pluginId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          markdownTemplate: built.markdownTemplate,
          attachments: built.attachments
        })
        if (!res.ok) {
          setError(res.error || '插入附件失败（已回滚，未产生孤立文件）')
          return
        }
        onToast?.(`已保存到${activeNoteTitle ? `《${activeNoteTitle}》` : '当前笔记'}`, 'success')
        onClose()
      } else if (onInsertToNote) {
        const ok = await onInsertToNote(built.markdownTemplate)
        if (ok !== false) onClose()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '插入笔记失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  const handleCreateNote = async () => {
    if (!canCreateNote || !onCreateNoteWithText || saving) return
    const built = buildPayload()
    if (!built.ok) {
      setError(built.error)
      return
    }
    if (built.attachments.length > 0) {
      setError('包含本地附件时请先打开目标笔记后使用「插入笔记」，以确保附件正确归档')
      return
    }
    setError('')
    setSaving(true)
    try {
      const ok = await onCreateNoteWithText(built.title, `# ${built.title}\n\n${built.markdownTemplate}\n`)
      if (ok !== false) onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '新建笔记失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  const pickFile = (
    target: 'primary' | 'secondary',
    e: React.ChangeEvent<HTMLInputElement>,
    opts?: { readImageDims?: boolean; readText?: boolean }
  ) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError('')
    void readLocalFileMeta(file, opts)
      .then((info) => {
        if (target === 'primary') setPrimaryFile(info)
        else setSecondaryFile(info)
      })
      .catch((err) => setError(err instanceof Error ? err.message : '读取文件失败'))
  }

  return (
    <div className="shrink-0 max-h-[58%] overflow-y-auto mv-thin-scroll border-b border-separator bg-list/80 dark:bg-sidebar/70 px-3 py-2.5 space-y-2 text-caption">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-primary">{meta.drawerTitle}</span>
        <div className="flex items-center gap-1.5">
          {meta.localFallbackId &&
            onSwitchPlugin &&
            (pluginId !== 'web.regex101' || isJsCompatibleRegexFlavor(selectA)) && (
              <Button
                size="xs"
                variant="secondary"
                icon={<ArrowUpRight className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => {
                  if (pluginId === 'web.regex101' && onOpenPluginWithHandoff && textA.trim()) {
                    void onOpenPluginWithHandoff('builtin.regex-lab', {
                      id: `regex101-${Date.now()}`,
                      kind: 'regex-lab-transfer',
                      sourcePluginId: pluginId,
                      pattern: textA.trim(),
                      flags: textB.trim() || 'gm',
                      sampleText: textC,
                      createdAt: Date.now()
                    })
                  } else {
                    onSwitchPlugin(meta.localFallbackId!)
                  }
                }}
              >
                {meta.localFallbackLabel}
              </Button>
            )}
          <IconButton size="xs" label="关闭面板" onClick={onClose}>
            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-danger/40 bg-danger-soft/60 px-2.5 py-1.5 text-danger flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
          <span>{error}</span>
        </div>
      )}

      {/* Plugin-specific ergonomic form fields */}
      {pluginId === 'web.crontab-guru' && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-secondary">5 字段 Cron 表达式</span>
              <input
                type="text"
                value={textA}
                onChange={(e) => setTextA(e.target.value)}
                placeholder="例如 0 9 * * 1"
                className="h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-secondary">解释时区</span>
              <Select controlSize="sm" value={selectA} onChange={(e) => setSelectA(e.target.value)}>
                {DEFAULT_MEETING_ZONES.map((z) => (
                  <option key={z.timezone} value={z.timezone}>
                    {z.label} ({z.timezone})
                  </option>
                ))}
              </Select>
            </label>
          </div>
          {cronAnalysis && !cronAnalysis.ok && textA.trim() && (
            <div className="rounded-md border border-warning/40 bg-warning-soft/60 px-2.5 py-1.5 text-warning">
              {cronAnalysis.error}
            </div>
          )}
          <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
            <Checkbox checked={flagA} onChange={(e) => setFlagA(e.target.checked)} />
            <span>附带当前 Crontab.guru 页面链接</span>
          </label>
        </div>
      )}

      {pluginId === 'web.excalidraw' && (
        <div className="space-y-2">
          <input ref={primaryFileRef} type="file" accept="image/png,image/jpeg,image/svg+xml" className="hidden" onChange={(e) => pickFile('primary', e, { readImageDims: true })} />
          <input ref={secondaryFileRef} type="file" accept=".excalidraw,.json" className="hidden" onChange={(e) => pickFile('secondary', e)} />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => primaryFileRef.current?.click()}>
              {primaryFile ? `预览图：${primaryFile.displayName}` : '选择导出预览图 (PNG/SVG)'}
            </Button>
            <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => secondaryFileRef.current?.click()}>
              {secondaryFile ? `源文件：${secondaryFile.displayName}` : '选择可编辑源文件 (.excalidraw，可选)'}
            </Button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input type="text" value={titleInput} onChange={(e) => setTitleInput(e.target.value)} placeholder="画板标题…" className="h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent" />
            <input type="text" value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="画板分享链接（可选）…" className="h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent" />
          </div>
        </div>
      )}

      {pluginId === 'web.it-tools' && (
        <div className="space-y-2">
          {isSameAsHomepageUrl(urlInput, homepageUrl) && (
            <div className="rounded-md border border-warning/40 bg-warning-soft/60 px-2.5 py-1.5 text-warning">
              当前仍是工具箱首页，可手动粘贴具体子工具链接，或填写用途作为首页收藏。
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input type="text" value={titleInput} onChange={(e) => setTitleInput(e.target.value)} placeholder="自定义工具名称…" className="h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent" />
            <input type="text" value={urlInput} onChange={(e) => setUrlInput(e.target.value)} placeholder="子工具链接…" className="h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent" />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input type="text" value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="用途说明（可选）…" className="flex-1 min-w-[160px] h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent" />
            {itToolsFallback && onSwitchPlugin && (
              <Button size="xs" variant="secondary" onClick={() => onSwitchPlugin(itToolsFallback.pluginId)}>
                离线替代：{itToolsFallback.name}
              </Button>
            )}
          </div>
        </div>
      )}

      {pluginId === 'web.youdao-translate' && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <textarea rows={3} value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="输入或粘贴原文…" className="p-2 rounded-md border border-separator bg-window text-primary resize-none focus:outline-none focus:border-accent" />
            <textarea rows={3} value={textB} onChange={(e) => setTextB(e.target.value)} placeholder="粘贴译文…" className="p-2 rounded-md border border-separator bg-window text-primary resize-none focus:outline-none focus:border-accent" />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Select controlSize="sm" className="w-32" value={selectA} onChange={(e) => setSelectA(e.target.value)}>
              <option value="中 → 英">中 → 英</option>
              <option value="英 → 中">英 → 中</option>
              <option value="日 → 中">日 → 中</option>
              <option value="其他语言">其他语言</option>
            </Select>
            <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
              <Checkbox checked={flagA} onChange={(e) => setFlagA(e.target.checked)} />
              <span>保存双语对照（取消则只写译文）</span>
            </label>
          </div>
        </div>
      )}

      {pluginId === 'web.simplepdf' && (
        <div className="space-y-2">
          <input ref={primaryFileRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => pickFile('primary', e)} />
          <input ref={secondaryFileRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => pickFile('secondary', e)} />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => primaryFileRef.current?.click()}>
              {primaryFile ? `已填成品：${primaryFile.fileName} (${(primaryFile.bytes / 1024).toFixed(1)} KiB)` : '选择已填写 PDF（成品）'}
            </Button>
            <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => secondaryFileRef.current?.click()}>
              {secondaryFile ? `原模板：${secondaryFile.fileName} (${(secondaryFile.bytes / 1024).toFixed(1)} KiB)` : '选择原始模板 PDF（可选参照）'}
            </Button>
          </div>
          {primaryFile && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={primaryFile.displayName}
                onChange={(e) => setPrimaryFile((p) => (p ? { ...p, displayName: e.target.value } : null))}
                placeholder="成品展示名称…"
                className="h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent"
              />
              {secondaryFile && (
                <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
                  <Checkbox checked={flagA} onChange={(e) => setFlagA(e.target.checked)} />
                  <span>同时归档原空白模板作为参照</span>
                </label>
              )}
            </div>
          )}
        </div>
      )}

      {pluginId === 'web.squoosh' && (
        <div className="space-y-2">
          <input ref={primaryFileRef} type="file" accept="image/*" className="hidden" onChange={(e) => pickFile('primary', e, { readImageDims: true })} />
          <input ref={secondaryFileRef} type="file" accept="image/*" className="hidden" onChange={(e) => pickFile('secondary', e, { readImageDims: true })} />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => primaryFileRef.current?.click()}>
              {primaryFile ? `压缩成品：${primaryFile.fileName}` : '选择已导出的压缩图（成品）'}
            </Button>
            <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => secondaryFileRef.current?.click()}>
              {secondaryFile ? `原图对照：${secondaryFile.fileName}` : '选择原图作体积对比（可选，不插入）'}
            </Button>
          </div>
          {squooshStats && (
            <div
              className={`rounded-md border px-2.5 py-1.5 ${
                squooshStats.largerThanOriginal
                  ? 'border-warning/40 bg-warning-soft/60 text-warning'
                  : 'border-success/40 bg-success-soft/50 text-success'
              }`}
            >
              {squooshStats.summary}（插入时仅附成品图）
            </div>
          )}
        </div>
      )}

      {pluginId === 'web.photopea' && (
        <div className="space-y-2">
          <input ref={primaryFileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => pickFile('primary', e, { readImageDims: true })} />
          <input ref={secondaryFileRef} type="file" accept=".psd,.psb,.xd,.fig,.sketch" className="hidden" onChange={(e) => pickFile('secondary', e)} />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => primaryFileRef.current?.click()}>
              {primaryFile ? `预览图：${primaryFile.displayName}` : '选择 PNG/JPEG 预览图'}
            </Button>
            <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => secondaryFileRef.current?.click()}>
              {secondaryFile ? `PSD 工程：${secondaryFile.displayName} (${(secondaryFile.bytes / 1024).toFixed(1)} KiB)` : '选择 PSD 工程文件（可选）'}
            </Button>
          </div>
          {secondaryFile && (
            <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
              <Checkbox checked={flagA} onChange={(e) => setFlagA(e.target.checked)} />
              <span>同时附带 PSD 工程下载链接（取消勾选不会复制到笔记库）</span>
            </label>
          )}
        </div>
      )}

      {pluginId === 'web.world-time-buddy' && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input type="text" value={meetingDate} onChange={(e) => setMeetingDate(e.target.value)} placeholder="YYYY-MM-DD" className="w-28 h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent" />
            <input type="text" value={meetingTime} onChange={(e) => setMeetingTime(e.target.value)} placeholder="HH:mm" className="w-20 h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent" />
            <Select controlSize="sm" className="w-44" value={selectA} onChange={(e) => setSelectA(e.target.value)}>
              {DEFAULT_MEETING_ZONES.map((z) => (
                <option key={z.timezone} value={z.timezone}>
                  基准：{z.label} ({z.timezone})
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {DEFAULT_MEETING_ZONES.map((z) => (
              <label key={z.timezone} className="inline-flex items-center gap-1 text-secondary cursor-pointer">
                <Checkbox
                  checked={selectedZones.includes(z.timezone)}
                  onChange={(e) =>
                    setSelectedZones((prev) =>
                      e.target.checked ? [...prev, z.timezone] : prev.filter((id) => id !== z.timezone)
                    )
                  }
                />
                <span>{z.label}</span>
              </label>
            ))}
          </div>
          {meetingResult?.ok && (
            <div className="rounded-md border border-separator bg-window px-2.5 py-1.5 space-y-0.5 font-mono text-primary">
              {meetingResult.rows.map((r) => (
                <div key={r.timezone}>
                  {r.label}：{r.dateStr} {r.timeStr}（{r.utcOffset}）
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {pluginId === 'web.desmos' && (
        <div className="space-y-2">
          <input ref={primaryFileRef} type="file" accept="image/*" className="hidden" onChange={(e) => pickFile('primary', e, { readImageDims: true })} />
          <textarea rows={2} value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="函数表达式，如 y = a * x^2" className="w-full p-2 rounded-md border border-separator bg-window font-mono text-primary resize-none focus:outline-none focus:border-accent" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input type="text" value={textB} onChange={(e) => setTextB(e.target.value)} placeholder="参数说明，如 a = 2" className="h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent" />
            <input type="text" value={textC} onChange={(e) => setTextC(e.target.value)} placeholder="分享链接（可选）…" className="h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent" />
          </div>
          <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => primaryFileRef.current?.click()}>
            {primaryFile ? `已选导出图：${primaryFile.displayName}` : '附带导出图像（可选）'}
          </Button>
        </div>
      )}

      {pluginId === 'web.quickref' && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input type="text" value={titleInput} onChange={(e) => setTitleInput(e.target.value)} placeholder="条目名称…" className="h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent" />
            <Select controlSize="sm" value={selectA} onChange={(e) => setSelectA(e.target.value)}>
              <option value="bash">Shell / Bash</option>
              <option value="sql">SQL</option>
              <option value="javascript">JavaScript</option>
              <option value="python">Python</option>
              <option value="yaml">YAML / Docker</option>
              <option value="text">纯文本</option>
            </Select>
            <input type="text" value={urlInput} onChange={(e) => setUrlInput(e.target.value)} placeholder="小节链接（将写在代码块外）…" className="h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent" />
          </div>
          <textarea rows={2} value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="粘贴命令片段…" className="w-full p-2 rounded-md border border-separator bg-window font-mono text-primary resize-none focus:outline-none focus:border-accent" />
        </div>
      )}

      {pluginId === 'web.caniuse' && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input type="text" value={titleInput} onChange={(e) => setTitleInput(e.target.value)} placeholder="Web 特性名称…" className="h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent" />
            <input type="text" value={textB} onChange={(e) => setTextB(e.target.value)} placeholder={`查阅日期（默认 ${todayIso()}）`} className="h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {caniuseRows.map((row, idx) => (
              <div key={row.browser} className="flex items-center gap-1.5">
                <span className="w-14 shrink-0 font-medium text-primary">{row.browser}</span>
                <input
                  type="text"
                  value={row.version}
                  onChange={(e) =>
                    setCaniuseRows((prev) => prev.map((r, i) => (i === idx ? { ...r, version: e.target.value } : r)))
                  }
                  placeholder="版本"
                  className="w-16 h-6 px-1.5 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent"
                />
                <Select
                  controlSize="sm"
                  className="flex-1"
                  value={row.verdict}
                  onChange={(e) =>
                    setCaniuseRows((prev) => prev.map((r, i) => (i === idx ? { ...r, verdict: e.target.value } : r)))
                  }
                >
                  <option value="待核实">待核实</option>
                  <option value="支持">支持</option>
                  <option value="需前缀">需前缀</option>
                  <option value="部分支持">部分支持</option>
                  <option value="不支持">不支持</option>
                </Select>
              </div>
            ))}
          </div>
          <input type="text" value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="已知限制或备注（可选）…" className="w-full h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent" />
        </div>
      )}

      {pluginId === 'web.unicode-lookup' && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input type="text" value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="粘贴待查字符…" className="h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent" />
            <input type="text" value={textB} onChange={(e) => setTextB(e.target.value)} placeholder="字符名称（选填）" className="h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent" />
          </div>
          <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
            <Checkbox checked={flagA} onChange={(e) => setFlagA(e.target.checked)} />
            <span>包含 JS / CSS 转义表示</span>
          </label>
          {unicodeEntries.length > 0 && (
            <div className="rounded-md border border-separator bg-window px-2.5 py-1.5 font-mono text-primary flex flex-wrap gap-2">
              {unicodeEntries.slice(0, 12).map((e) => (
                <span key={e.index} className="px-1.5 py-0.5 rounded-sm bg-subtle text-primary">
                  {e.codePointHex} {e.note ? `· ${e.note}` : ''}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {pluginId === 'web.lucide' && (
        <div className="space-y-2">
          <input ref={primaryFileRef} type="file" accept="image/svg+xml,image/png" className="hidden" onChange={(e) => pickFile('primary', e)} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input type="text" value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="图标名称，如 folder-open" className="h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent" />
            <input type="text" value={textB} onChange={(e) => setTextB(e.target.value)} placeholder="设计用途，如 打开文件夹" className="h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent" />
          </div>
          <textarea rows={2} value={textC} onChange={(e) => setTextC(e.target.value)} placeholder="粘贴 SVG 源码（选填）…" className="w-full p-2 rounded-md border border-separator bg-window font-mono text-primary resize-none focus:outline-none focus:border-accent" />
          <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => primaryFileRef.current?.click()}>
            {primaryFile ? `预览文件：${primaryFile.displayName}` : '选择本地预览文件（可选）'}
          </Button>
        </div>
      )}

      {pluginId === 'web.cyberchef' && (
        <div className="space-y-2">
          <textarea rows={2} value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="操作步骤与参数，如 To Base64 (Standard)…" className="w-full p-2 rounded-md border border-separator bg-window text-primary resize-none focus:outline-none focus:border-accent" />
          <textarea rows={2} value={textB} onChange={(e) => setTextB(e.target.value)} placeholder="结果摘要（选填）…" className="w-full p-2 rounded-md border border-separator bg-window font-mono text-primary resize-none focus:outline-none focus:border-accent" />
          <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
            <Checkbox checked={flagB} onChange={(e) => setFlagB(e.target.checked)} />
            <span>附带分享链接（默认仅附站点首页，避免携带原始输入）</span>
          </label>
          {flagB && (
            <div className="space-y-1">
              <input type="text" value={urlInput} onChange={(e) => setUrlInput(e.target.value)} className="w-full h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent" />
              {cyberChefCheck?.hasEmbeddedData && (
                <div className="rounded-md border border-warning/40 bg-warning-soft/60 px-2.5 py-1 text-warning">
                  {cyberChefCheck.detail}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {pluginId === 'web.transform-tools' && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Select controlSize="sm" className="w-36" value={selectA} onChange={(e) => setSelectA(e.target.value)}>
              <option value="typescript">TypeScript</option>
              <option value="java">Java</option>
              <option value="go">Go</option>
              <option value="rust">Rust</option>
              <option value="json">JSON Schema</option>
            </Select>
            <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
              <Checkbox checked={flagA} onChange={(e) => setFlagA(e.target.checked)} />
              <span>同时附带示例 JSON</span>
            </label>
          </div>
          <textarea rows={3} value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="粘贴转换后的类型声明…" className="w-full p-2 rounded-md border border-separator bg-window font-mono text-primary resize-none focus:outline-none focus:border-accent" />
          {flagA && (
            <textarea rows={2} value={textB} onChange={(e) => setTextB(e.target.value)} placeholder="可选：粘贴对应示例 JSON…" className="w-full p-2 rounded-md border border-separator bg-window font-mono text-primary resize-none focus:outline-none focus:border-accent" />
          )}
        </div>
      )}

      {pluginId === 'web.mermaid-live' && (
        <div className="space-y-2">
          <input ref={primaryFileRef} type="file" accept="image/png,image/svg+xml" className="hidden" onChange={(e) => pickFile('primary', e)} />
          <textarea rows={3} value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="粘贴 Mermaid 源码，例如：\nflowchart TD\n  A --> B" className="w-full p-2 rounded-md border border-separator bg-window font-mono text-primary resize-none focus:outline-none focus:border-accent" />
          <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => primaryFileRef.current?.click()}>
            {primaryFile ? `同时附带导出图：${primaryFile.displayName}` : '附带已导出静态图（可选）'}
          </Button>
        </div>
      )}

      {pluginId === 'web.json-crack' && (
        <div className="space-y-2">
          <input ref={primaryFileRef} type="file" accept="image/*" className="hidden" onChange={(e) => pickFile('primary', e)} />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => primaryFileRef.current?.click()}>
              {primaryFile ? `已选结构图：${primaryFile.displayName}` : '选择导出的结构图（可选）'}
            </Button>
            <Select controlSize="sm" className="w-48" value={selectA} onChange={(e) => setSelectA(e.target.value)}>
              <option value="schema">仅保存字段名与类型（脱敏）</option>
              <option value="raw">保存格式化 JSON 片段</option>
            </Select>
          </div>
          <textarea rows={3} value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="粘贴自选 JSON 片段（可选）…" className="w-full p-2 rounded-md border border-separator bg-window font-mono text-primary resize-none focus:outline-none focus:border-accent" />
        </div>
      )}

      {pluginId === 'web.svgomg' && (
        <div className="space-y-2">
          <input ref={primaryFileRef} type="file" accept=".svg,image/svg+xml" className="hidden" onChange={(e) => pickFile('primary', e, { readText: true })} />
          <input ref={secondaryFileRef} type="file" accept=".svg,image/svg+xml" className="hidden" onChange={(e) => pickFile('secondary', e, { readText: true })} />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => primaryFileRef.current?.click()}>
              {primaryFile ? `优化稿：${primaryFile.displayName}` : '选择优化后的 SVG'}
            </Button>
            <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => secondaryFileRef.current?.click()}>
              {secondaryFile ? `原稿对照：${secondaryFile.displayName}` : '选择优化前 SVG（可选对照）'}
            </Button>
          </div>
          {svgComparison && (
            <div className="rounded-md border border-separator bg-window px-2.5 py-1.5 space-y-0.5 text-primary">
              {svgComparison.cmp.summaryLines.map((line, i) => (
                <div key={i}>{line.replace(/^\-\s*/, '')}</div>
              ))}
            </div>
          )}
          <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
            <Checkbox checked={flagA} onChange={(e) => setFlagA(e.target.checked)} />
            <span>将优化后的 SVG 作为附件一同写入笔记</span>
          </label>
        </div>
      )}

      {pluginId === 'web.sqlime' && (
        <div className="space-y-2">
          <textarea rows={2} value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="粘贴 SQL 查询语句…" className="w-full p-2 rounded-md border border-separator bg-window font-mono text-primary resize-none focus:outline-none focus:border-accent" />
          <textarea rows={2} value={textB} onChange={(e) => setTextB(e.target.value)} placeholder="可选：表结构 DDL…" className="w-full p-2 rounded-md border border-separator bg-window font-mono text-primary resize-none focus:outline-none focus:border-accent" />
          <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
            <Checkbox checked={flagA} onChange={(e) => setFlagA(e.target.checked)} />
            <span>附带查询结果表</span>
          </label>
          {flagA && (
            <textarea rows={2} value={textC} onChange={(e) => setTextC(e.target.value)} placeholder="粘贴结果行…" className="w-full p-2 rounded-md border border-separator bg-window font-mono text-primary resize-none focus:outline-none focus:border-accent" />
          )}
        </div>
      )}

      {pluginId === 'web.table-convert' && (
        <div className="space-y-2">
          <Select controlSize="sm" className="w-44" value={selectA} onChange={(e) => setSelectA(e.target.value)}>
            <option value="markdown">Markdown 表格（校验列宽）</option>
            <option value="csv">CSV 代码块</option>
            <option value="latex">LaTeX 源码块</option>
          </Select>
          <textarea rows={3} value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="粘贴转换后的表格…" className="w-full p-2 rounded-md border border-separator bg-window font-mono text-primary resize-none focus:outline-none focus:border-accent" />
        </div>
      )}

      {pluginId === 'web.regex101' && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input type="text" value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="正则模式，如 ^foo$" className="h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent" />
            <input type="text" value={textB} onChange={(e) => setTextB(e.target.value)} placeholder="标志，如 gi" className="h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent" />
            <Select controlSize="sm" value={selectA} onChange={(e) => setSelectA(e.target.value)}>
              <option value="JavaScript">JavaScript / ECMAScript（兼容本机）</option>
              <option value="PCRE2">PCRE2 (PHP)</option>
              <option value="Python">Python</option>
              <option value="Golang">Golang (RE2)</option>
              <option value="Java">Java 8</option>
            </Select>
          </div>
          <textarea rows={2} value={textC} onChange={(e) => setTextC(e.target.value)} placeholder="粘贴少量自选测试样例…" className="w-full p-2 rounded-md border border-separator bg-window font-mono text-primary resize-none focus:outline-none focus:border-accent" />
        </div>
      )}

      {pluginId === 'web.tailwind-play' && (
        <div className="space-y-2">
          <input ref={primaryFileRef} type="file" accept="image/*" className="hidden" onChange={(e) => pickFile('primary', e)} />
          <div className="flex flex-wrap items-center gap-2">
            <input type="text" value={textC} onChange={(e) => setTextC(e.target.value)} placeholder="分享链接（选填）…" className="flex-1 min-w-[180px] h-7 px-2 rounded-md border border-separator bg-window font-mono text-primary focus:outline-none focus:border-accent" />
            <Button size="xs" variant="secondary" icon={<FileUp className="w-3 h-3" strokeWidth={1.75} />} onClick={() => primaryFileRef.current?.click()}>
              {primaryFile ? `预览图：${primaryFile.displayName}` : '选择预览图（可选）'}
            </Button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <textarea rows={2} value={textA} onChange={(e) => setTextA(e.target.value)} placeholder="HTML 片段（可选）…" className="p-2 rounded-md border border-separator bg-window font-mono text-primary resize-none focus:outline-none focus:border-accent" />
            <textarea rows={2} value={textB} onChange={(e) => setTextB(e.target.value)} placeholder="CSS 片段（可选）…" className="p-2 rounded-md border border-separator bg-window font-mono text-primary resize-none focus:outline-none focus:border-accent" />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-separator/50">
        <span className="text-tertiary truncate">
          目标：{hasActiveNote ? (activeNoteTitle ? `《${activeNoteTitle}》` : '当前笔记') : '主窗口当前无解锁笔记（可先复制）'}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="xs" variant="secondary" icon={<Copy className="w-3 h-3" strokeWidth={1.75} />} onClick={() => void handleCopy()}>
            复制
          </Button>
          {canCreateNote && onCreateNoteWithText && (
            <Button size="xs" variant="secondary" disabled={saving} icon={<FilePlus2 className="w-3 h-3" strokeWidth={1.75} />} onClick={() => void handleCreateNote()}>
              另存为新笔记
            </Button>
          )}
          <Button
            size="xs"
            variant="primary"
            disabled={!hasActiveNote || saving}
            icon={<FileInput className="w-3 h-3" strokeWidth={1.75} />}
            onClick={() => void handleInsert()}
          >
            {saving ? '保存中…' : targetNoteLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}

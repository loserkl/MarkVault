import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { ASSISTANT_TASKS, type AssistantTask } from '@shared/ai/assistantTasks'
import type { GitDigest, GitDigestPeriod } from '@shared/ai/gitDigest'
import type { OrganizationReport } from '@shared/ai/organize'
import type { AiCitationItem, AiConfig } from '@shared/types'
import { formatAiEndpointBadge } from '@shared/ai/hosts'
import { resolveAiRoute } from '@shared/ai/routing'
import { buildResearchPrompt, researchNotes, verifyResearchAnswer } from '@shared/ai/research'
import { aiClient } from '../../services/ai/aiClient'
import { runTaskStep, runWorkflow, runTeam, taskModels, type RunStep } from '../../services/ai/assistantTasks'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { Button, Checkbox, DropdownSelect, SegmentedControl, Sheet, TextArea } from '../../ui'
import { AiMemoryEditor } from './AiMemoryEditor'
import { AiMarkdownRenderer } from './AiMarkdownRenderer'
import { AiCitationsBar } from './AiCitationsBar'

interface Props {
  open: boolean
  task: AssistantTask
  config: AiConfig | null
  profileId?: string
  model?: string
  source: string
  onClose: () => void
  onOpenSettings: () => void
  onCreate: (title: string, markdown: string) => Promise<void | boolean>
  onSelect?: (id: string, heading?: string) => void
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void
}

const periods: Array<{ value: GitDigestPeriod; label: string }> = [
  { value: 'today', label: '今天' }, { value: 'afternoon', label: '午后至今' },
  { value: 'yesterday', label: '昨天' }, { value: 'week', label: '本周' }
]

const readImage = (file: File) => new Promise<string>((resolve, reject) => {
  if (file.size > 10 * 1024 * 1024 || !/^image\/(png|jpeg)$/i.test(file.type)) {
    reject(new Error('请选择不超过 10 MB 的 PNG 或 JPEG 图片'))
    return
  }
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result))
  reader.onerror = () => reject(new Error('图片读取失败'))
  reader.readAsDataURL(file)
})

function FilingResults({ report, open }: { report: OrganizationReport; open: (id: string) => void }) {
  return (
    <div className="space-y-3 text-footnote">
      <div className="text-secondary">已检查 {report.total} 篇未锁定笔记，发现 {report.duplicates.length} 组正文重复。</div>
      {report.duplicates.slice(0, 20).map((group, i) => (
        <div className="space-y-1" key={group[0].id}>
          <div className="font-medium text-primary">相同正文 {i + 1} · {group.length} 篇</div>
          {group.slice(0, 20).map((n) => <Button key={n.id} size="xs" variant="link" onClick={() => open(n.id)}>{n.title || '无标题笔记'}</Button>)}
        </div>
      ))}
      <div className="text-primary font-medium">关联与归档建议</div>
      <p className="text-caption text-tertiary">按标题、摘要与标签匹配。至少两篇相关笔记在同一文件夹时推荐归档。每类最多展示 20 组。</p>
      {!report.suggestions.length && <p className="text-secondary">暂未发现明显关联。</p>}
      {report.suggestions.map((s) => (
        <div key={s.id} className="border-t border-hairline pt-2">
          <button className="text-primary text-left font-medium hover:text-accent" onClick={() => open(s.id)}>{s.title || '无标题笔记'}</button>
          {s.folder && <span className="ml-2 text-caption text-accent">建议归入「{s.folder}」</span>}
          <div className="flex flex-wrap gap-1 mt-1">
            {s.related.map((n) => <Button size="xs" variant="plain" key={n.id} onClick={() => open(n.id)}>{n.title || '无标题笔记'}</Button>)}
          </div>
        </div>
      ))}
    </div>
  )
}

export default function AiTaskSheet({ open, task, config, profileId, model, source, onClose, onOpenSettings, onCreate, onSelect, onToast }: Props) {
  const spec = ASSISTANT_TASKS.find((entry) => entry.id === task)!
  const models = useMemo(() => config ? taskModels(config, profileId, model) : null, [config, profileId, model])
  const [primaryId, setPrimary] = useState('')
  const [secondId, setSecond] = useState('')
  const primary = models?.all.find((m) => m.key === primaryId) ?? models?.first
  const reviewer = [models?.all.find((m) => m.key === secondId), models?.second, ...(models?.all ?? [])]
    .find((m) => m && m.key !== primary?.key)
  const choices = models?.all.map((m) => ({ value: m.key, label: m.label, hint: m.endpoint })) ?? []
  const [period, setPeriod] = useState<GitDigestPeriod>(() => new Date().getHours() < 6 ? 'afternoon' : 'today')
  const [report, setReport] = useState<GitDigest | null>(null)
  const [filing, setFiling] = useState<OrganizationReport | null>(null)
  const [query, setQuery] = useState('')
  const [citations, setCitations] = useState<AiCitationItem[]>([])
  const [omitted, setOmitted] = useState<Set<number>>(new Set())
  const selected = citations.filter((it) => !omitted.has(it.index)).map((it, idx) => ({ ...it, index: idx + 1 }))
  const [answer, setAnswer] = useState('')
  const [details, setDetails] = useState('')
  const [working, setWorking] = useState('')
  const [error, setError] = useState('')
  const [preview, setPreview] = useState('')
  const active = useRef<AbortController | null>(null)
  const imagePicker = useRef<HTMLInputElement>(null)
  const isTeam = task === 'team'
  const isGit = task === 'git'
  const isResearch = task === 'research'
  const isFlow = task === 'workflow'
  const usesModel = isTeam || isGit || isResearch || isFlow
  const busy = !!working
  const embedding = config?.features?.semanticIndex ? resolveAiRoute(config, { tier: 'embedding' }) : null
  const canEmbed = embedding && (!config?.features?.localOnly || embedding.isLocal)
  const close = useCallback(() => { active.current?.abort(); onClose() }, [onClose])
  useEffect(() => {
    const unsubscribe = window.api.onAiContextInvalidated(close)
    return () => { active.current?.abort(); unsubscribe() }
  }, [close])
  useEffect(() => window.api.onVaultReloaded((change) => {
    if (change && citations.some((item) => change.changedNoteIds.includes(item.noteId))) {
      active.current?.abort()
      setCitations([])
      setAnswer('')
      setError('引用的笔记已变更，请重新检索')
    }
  }), [citations])

  function clearResult() {
    setAnswer('')
    setDetails('')
    setPreview('')
    setError('')
  }

  async function perform(label: string, work: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setWorking(label)
    setError('')
    try {
      await work(controller.signal)
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (controller === active.current) {
        active.current = null
        setPreview('')
        setWorking('')
      }
    }
  }

  function stop() {
    active.current?.abort()
    active.current = null
    setWorking('')
    setPreview('')
  }

  function readGit(choose: boolean, value = period) {
    void perform('正在读取本地提交', async (signal) => {
      const result = await window.api.collectGitDigest(value, choose)
      signal.throwIfAborted()
      if (result) {
        clearResult()
        setPeriod(value)
        setReport(result)
      }
    })
  }

  function findSources() {
    void perform('正在检索相关笔记', async (signal) => {
      clearResult()
      setCitations([])
      setOmitted(new Set())
      const hits = await researchNotes(query, (params) => aiClient.retrieveKnowledge({
        ...params, embeddingBaseUrl: canEmbed ? embedding.baseUrl : ''
      }), signal)
      signal.throwIfAborted()
      if (!hits.length) throw new Error('未找到可用的来源，请缩短问题或换用关键词')
      setCitations(hits)
    })
  }

  function extract(file: File) {
    void perform('正在本机识别图片', async (signal) => {
      const image = await readImage(file)
      signal.throwIfAborted()
      const cancel = () => void window.api.cancelWorkbenchJob().catch(() => {})
      signal.addEventListener('abort', cancel, { once: true })
      const result = await window.api.recognizeAiImage(image).finally(() => signal.removeEventListener('abort', cancel))
      signal.throwIfAborted()
      const text = result.text.trim() || result.table.trim()
      if (!text) throw new Error('图片中未识别出文字')
      clearResult()
      setQuery((prev) => [prev, text].filter(Boolean).join('\n\n'))
    })
  }

  function generate() {
    if (!primary) return
    void perform('准备材料', async (signal) => {
      clearResult()
      const run: RunStep = async (step) => {
        signal.throwIfAborted()
        setWorking(step.label + ' · ' + step.target.model)
        setPreview('')
        const text = await runTaskStep(step, signal, setPreview)
        signal.throwIfAborted()
        return text
      }
      if (isGit && report) {
        const result = await run({
          label: '生成工作总结', capability: 'git.digest', target: primary,
          instruction: '撰写可直接提交的中文工作报告，按项目列出交付、变更规模与建议跟进项。保留关键提交哈希、原始统计口径及截断提示。只有标题与统计，不能声称已看过代码、通过测试或确认缺陷。',
          material: report.markdown
        })
        setAnswer(result)
      } else if (isResearch) {
        const result = await run({
          label: '交叉核对来源', capability: 'kb.research', target: primary, sources: selected,
          instruction: '根据问题和引用材料生成一份可追溯的研究报告。',
          material: buildResearchPrompt(query, selected)
        })
        setAnswer(verifyResearchAnswer(result, selected))
      } else if (isTeam && reviewer) {
        const { answer, draft, critique } = await runTeam(query, primary, reviewer, run)
        setDetails('### 初稿\n' + draft + '\n\n### 复核意见\n' + critique)
        setAnswer(answer)
      } else if (isFlow) {
        const { facts, answer } = await runWorkflow(query, primary, run)
        setDetails(facts)
        setAnswer(answer)
      }
    })
  }

  const title = isResearch ? query.slice(0, 65) : isGit ? (period === 'week' ? 'Git 提交周报' : 'Git 提交日报')
    : isTeam ? query.slice(0, 50) : '工作纪要'
  const available = isGit ? Boolean(report?.commitCount) : isResearch ? Boolean(selected.length) : Boolean(query.trim())
  const result = answer || report?.markdown || ''
  const openNote = (id: string, heading?: string) => {
    if (!busy) onSelect?.(id, heading)
  }

  return (
    <Sheet open={open} size={task === 'memory' ? 'md' : 'lg'} heightClass="h-[min(76vh,720px)]"
      title={spec.label} subtitle={spec.hint} onClose={close} icon={<Sparkles className="w-4 h-4 text-accent" />}
      footer={<>
        {busy && <span role="status" className="mr-auto text-caption text-secondary truncate">{working}</span>}
        {busy ? <Button size="sm" variant="plain" onClick={stop}>停止</Button> : <>
          {result && <>
            <Button size="sm" variant="plain" onClick={() => void perform('复制', async () => {
              if (!await copyTextToClipboard(result)) throw new Error('复制失败')
              onToast('已复制', 'success')
            })}>复制</Button>
            <Button size="sm" variant="secondary" onClick={() => void perform('新建笔记', async () => {
              if ((await onCreate(title, result)) !== false) close()
            })}>存为笔记</Button>
          </>}
          {usesModel && !primary && <Button size="sm" onClick={() => { close(); onOpenSettings() }}>配置模型</Button>}
          {usesModel && primary && (
            <Button size="sm" variant="primary" disabled={!available || (isTeam && (!reviewer || reviewer.key === primary.key))}
              onClick={generate}>
              {isGit ? '交给 AI 分析' : isResearch ? '生成研究报告' : isFlow ? '生成纪要与待办' : '开始协作'}
            </Button>
          )}
          {!usesModel && <Button size="sm" variant="secondary" onClick={close}>完成</Button>}
        </>}
      </>}
    >
      <div className="min-h-0 flex-1 overflow-y-auto mv-thin-scroll px-5 py-4 space-y-4">
        {task === 'memory' && <AiMemoryEditor />}
        {isGit && <>
          <div className="flex flex-wrap gap-2 items-center">
            <SegmentedControl label="统计范围" size="sm" value={period} options={periods} disabled={busy}
              onChange={(value) => { if (report) readGit(false, value); else setPeriod(value) }} />
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => readGit(false)}>{report ? '刷新' : '读取本地提交'}</Button>
            <Button size="sm" variant="plain" disabled={busy} onClick={() => readGit(true)}>选择目录</Button>
          </div>
          <p className="text-caption text-secondary">可多选仓库或上级目录，向下查找三层。按各仓库的 Git 邮箱筛选，午前会从昨天中午开始统计“午后至今”。仅点击分析后将下方报告发给模型，不读取代码正文。</p>
          {report && <div className="text-body text-primary select-text"><AiMarkdownRenderer text={report.markdown} /></div>}
        </>}
        {task === 'organize' && <>
          <div className="flex gap-3 items-center">
            <span className="text-footnote text-secondary flex-1">在本机查找重复正文和相关笔记。跳过锁定与已删除项，不移动或删除笔记。</span>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void perform('正在整理', async (signal) => {
              const data = await window.api.organizeAiNotes()
              signal.throwIfAborted()
              setFiling(data)
            })}>{filing ? '重新检查' : '检查本库'}</Button>
          </div>
          {filing && <FilingResults report={filing} open={openNote} />}
        </>}
        {(isResearch || isTeam || isFlow) && <>
          <TextArea value={query} disabled={busy} rows={isResearch ? 3 : 6} aria-label={isResearch ? '研究问题' : '任务材料'}
            placeholder={isResearch ? '例如，采购退单和销售退单的审批条件有什么不同？' : isFlow ? '粘贴原文或图片，先核对文字，再生成工作纪要。' : '写下要解决的问题和需要复核的材料。'}
            onChange={(e) => { setQuery(e.target.value); clearResult(); setCitations([]) }}
            onPaste={(e) => {
              if (isFlow && e.clipboardData.files[0]) {
                e.preventDefault()
                extract(e.clipboardData.files[0])
              }
            }} />
          <div className="flex flex-wrap items-center gap-2">
            {isResearch && <>
              <Button size="sm" variant="secondary" disabled={busy || !query.trim()} onClick={findSources}>检索笔记</Button>
              <span className="text-caption text-tertiary">
                {canEmbed ? '检索问题及拆分词可能发送至' + formatAiEndpointBadge(embedding.baseUrl).label : '仅检索本地笔记'}
              </span>
            </>}
            {!isResearch && source && <Button size="sm" variant="plain" disabled={busy} onClick={() => {
              clearResult()
              setQuery((prev) => [prev, source].filter(Boolean).join('\n\n'))
            }}>附加选区或当前正文</Button>}
            {isFlow && <>
              <input hidden type="file" ref={imagePicker} accept="image/png,image/jpeg" onChange={(e) => {
                const image = e.target.files?.[0]
                if (image) extract(image)
                e.currentTarget.value = ''
              }} />
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => imagePicker.current?.click()}>本机图片识别</Button>
              <span className="text-caption text-tertiary">仅发送核对后的文字</span>
            </>}
          </div>
        </>}
        {isResearch && citations.length > 0 && <>
          <div className="space-y-2">
            <div className="text-footnote text-secondary">已选 {selected.length} 段，来自 {new Set(selected.map((c) => c.noteId)).size} 篇笔记。仅发送选中片段和问题。</div>
            {citations.map((hit) => (
              <div key={hit.index} className="flex gap-2 items-start py-1.5 border-t border-hairline">
                <Checkbox disabled={busy} checked={!omitted.has(hit.index)} aria-label={hit.noteTitle} onChange={() => {
                  const excluded = new Set(omitted)
                  if (excluded.has(hit.index)) excluded.delete(hit.index)
                  else excluded.add(hit.index)
                  setOmitted(excluded)
                  clearResult()
                }} />
                <details className="flex-1 min-w-0 text-footnote">
                  <summary className="cursor-pointer text-primary break-words">{hit.noteTitle} · {hit.headingPath}</summary>
                  <p className="whitespace-pre-wrap break-words text-caption text-secondary select-text mt-2">{hit.snippet}</p>
                  <Button variant="link" size="xs" disabled={busy} onClick={() => openNote(hit.noteId, hit.headingPath)}>查看原文</Button>
                </details>
              </div>
            ))}
          </div>
        </>}
        {usesModel && primary && <div className="space-y-2 border-t border-hairline pt-3">
          <div className="flex items-center flex-wrap gap-2">
            <span className="text-caption text-secondary">{isTeam ? '起草与定稿' : '使用模型'}</span>
            <DropdownSelect size="sm" value={primary.key} options={choices} onChange={setPrimary} disabled={busy} />
            <span className="text-caption text-tertiary break-all">{primary.endpoint}</span>
          </div>
          {isTeam && <>
            <div className="flex items-center flex-wrap gap-2">
              <span className="text-caption text-secondary">独立复核</span>
              <DropdownSelect size="sm" value={reviewer?.key ?? ''} options={choices.filter((c) => c.value !== primary.key)}
                onChange={setSecond} disabled={busy} placeholder="选择第二个模型" />
              <span className="text-caption text-tertiary break-all">{reviewer?.endpoint}</span>
            </div>
            <p className="text-caption text-tertiary">两方均会收到任务材料。复核模型会读取初稿，起草模型会读取复核意见。</p>
            {choices.length < 2 && <Button size="sm" variant="link" onClick={() => { close(); onOpenSettings() }}>添加另一个模型</Button>}
          </>}
        </div>}
        {error && <div className="text-danger text-footnote break-words" role="alert">{error}</div>}
        {details && <details className="text-footnote text-secondary">
          <summary className="cursor-pointer">{isTeam ? '查看初稿和复核意见' : '查看提取结果'}</summary>
          <div className="mt-2 select-text"><AiMarkdownRenderer text={details} /></div>
        </details>}
        {(answer || preview) && <div className="text-body text-primary select-text border-t border-hairline pt-3">
          <AiMarkdownRenderer text={answer || preview} streaming={busy && !answer} />
          {isResearch && answer && <AiCitationsBar citations={selected} onOpenCitation={(c) => openNote(c.noteId, c.headingPath)} />}
        </div>}
      </div>
    </Sheet>
  )
}

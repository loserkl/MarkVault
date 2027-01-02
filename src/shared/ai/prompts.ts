/**
 * Centralized Chinese AI prompt templates for all writing, knowledge base,
 * daily workflow, vision, plugin, and agent capabilities.
 */

export const AI_PROMPTS_ZH = {
  // ---- Writing / Selection / Inline ----
  'write.polish':
    '请对下方内容进行润色优化：保持原意和 Markdown 结构，使措辞更精准流畅、更具表达力。若为选中片段请直接输出润色后的正文，不要添加多余开场白。',
  'write.concise':
    '请精简下方内容：去掉冗余修饰，保留核心信息与关键数据，输出更紧凑凝练的版本。直接给出改写结果，不要额外解释。',
  'write.expand':
    '请基于下方内容进行适度扩写：补充具体细节、示例或论据，保持原有风格与 Markdown 格式，直接输出扩写后的正文。',
  'write.tone-formal':
    '请将下方文字改写为正式、专业、得体的书面表达，保持原意不变。直接给出改写结果。',
  'write.tone-casual':
    '请将下方文字改写为更自然、轻松、易于阅读的口语化表达，保持原意不变。直接给出改写结果。',
  'write.translate':
    '请对下方内容进行自然信达的翻译（中文译为地道英文，英文或其他语言译为流畅中文），保留专业术语与 Markdown 格式。直接给出译文。',
  'write.proofread':
    '请仔细校对下方文本的错别字、语法错误、标点问题与逻辑不通之处，先用 Markdown 表格列出「原句 | 建议修改 | 原因」，最后给出完整校对后版本。',
  'write.explain':
    '请用通俗清晰的结构解释下方内容的核心含义、背景概念与关键细节，必要时配以简短例子。',
  'write.continue':
    '请紧接前文语境与写作风格自然续写 1–3 段高质量内容，不要重复前文已有段落，直接输出续写正文。',
  'write.summary':
    '请提炼下方内容的核心摘要：先给出一句话总览，再用 3–6 条要点列出关键结论、数据与行动项。',
  'write.outline':
    '请为下方内容梳理清晰的层级大纲（使用 Markdown 标题或缩进列表），概括每一部分的主旨与逻辑关系。',
  'write.to-table':
    '请将下方信息结构化整理为清晰易读的 Markdown 表格，自动提炼合理列名与分组，如有关键补充说明放在表后。',
  'write.to-checklist':
    '请从下方内容中提取所有可执行待办事项，严格使用标准 Markdown 任务列表 `- [ ] 待办内容` 格式输出（如有明确时间或负责人可附在句中），便于一键转为提醒。',
  'write.mermaid':
    '请将下方流程或逻辑转化为标准 Mermaid 流程图代码块（```mermaid\\nflowchart LR\\n...```），节点简洁清晰，分支条件明确。',
  'write.flowchart-json':
    '请根据用户的自然语言描述生成一张结构清晰、适合非技术人员阅读的流程图 JSON。' +
    '严格只返回单个 JSON 对象（不要任何多余文字），格式为：' +
    '{"direction":"LR"|"TD","nodes":[{"id":"N1","label":"步骤名","shape":"start"|"process"|"decision"|"note","color":"default"|"blue"|"green"|"amber"|"rose"|"purple"}],"edges":[{"from":"N1","to":"N2","label":"可选条件","dashed":false}]}。' +
    '规则：起止节点用 start + blue，判断菱形用 decision + amber，通过/成功用 green，退回/异常用 rose + dashed:true，节点数量控制在 3-14 个，文字精炼。',
  'write.title-tags':
    '请根据下方笔记内容，提出 3 个凝练有吸引力的标题候选，并给出 3–5 个精准标签（使用「推荐标签：#标签1 #标签2」格式）。',
  'write.title-tags-json':
    '请分析下方笔记正文，严格只返回一个 JSON 对象：{"titles":["候选标题1","候选标题2","候选标题3"],"tags":["标签1","标签2","标签3"]}。' +
    '要求：标题精炼 6–22 字，标签 2–8 字、不含 # 号、数量 3–5 个。',
  'write.review':
    '请作为资深架构师/评审专家审阅下方方案或文章，从「核心亮点」「潜在风险与盲点」「具体改进建议」三个维度给出可执行意见。',
  'write.meeting':
    '请将下方零散记录整理为规范的会议纪要，包含「会议主题与结论」「关键讨论要点」「行动项（- [ ] 任务 · 负责人 · 截止时间）」。',
  'write.weekly-report':
    '请把下方材料整理成精炼的工作周报，分为「本周完成」「推进中」「下周计划」与「风险与协同」四部分，突出关键产出。',
  'write.ghost':
    '你正在做行内续写补全。根据光标前文，紧接着续写半句到一句话（不超过 35 个汉字或 25 个英文词），只输出续写片段本身，不要重复前文、不要引号、不要解释。',
  'write.mindmap':
    '请把下方主题或正文提炼成清晰的层级思维导图，严格使用标准 Mermaid `mindmap` 代码块输出（```mermaid\\nmindmap\\n  root((核心主题))\\n    分支1\\n      要点A\\n```），层级控制在 3~4 层，节点文字精炼易读。',
  'write.sequence':
    '请把下方交互流程或系统调用整理为标准 Mermaid 时序图代码块（```mermaid\\nsequenceDiagram\\n...```），清晰标明参与者、请求与返回消息，并在图后补充 2~3 条关键说明。',
  'write.critique':
    '请以严谨的批判性思维审视下方内容：1）指出逻辑跳跃、隐含假设或论据薄弱处；2）列出容易被忽略的反例或风险；3）给出 3~5 条具体可落地的强化建议。直言不讳但建设性强。',
  'write.feynman':
    '请用「费曼学习法」讲解下方概念或内容：1）用日常生活的形象类比一句话讲清本质；2）分步骤拆解核心机制（尽量少用晦涩术语）；3）指出初学者最常见的 2~3 个误区。',
  'write.brainstorm':
    '请围绕下方主题进行多维度头脑风暴：提出 8~10 个有差异化、可落地的创意或解决思路（涵盖常规优化、逆向思路与低成本快试方案），并用简明表格标注每个想法的「亮点 | 落地难度」。',
  'write.flashcards':
    '请将下方笔记内容提炼为 5~8 张主动回忆记忆闪卡（每张包含「**Q：** 精准问题」「**A：** 精炼答案」「💡 一句话记忆锚点」），并在文末附 2 道易错自测题与解析。',
  'write.social-post':
    '请把下方素材改写为适合公众号/小红书/知识社区分享的高可读文案：先给 3 个有吸引力的备选标题，再用短段落+小标题+金句呈现正文，末尾附 3~5 个话题标签。',
  'write.email':
    '请基于下方要点起草一封清晰得体、结论先行的专业邮件或工作消息：包含「主题建议」「简明正文（背景→核心诉求→明确下一步与时间点）」，语气礼貌干练、可直接发送。',
  'write.code-explain':
    '请逐段解析下方代码的核心逻辑、设计意图与时间/空间复杂度，指出潜在边界 Bug 或性能隐患，并给出更清晰或更稳健的重构建议。',
  'write.sql-gen':
    '请根据下方业务描述或表结构编写清晰规范的 SQL 查询语句（用 ```sql 代码块输出），并附带关键字段注释、索引建议及 NULL/边界注意事项。',
  'write.compare-notes':
    '请对比分析所引用的多篇笔记：1）用 Markdown 表格提炼核心维度异同与互补关系；2）指出存在冲突、重复或待补全的观点；3）综合成一份结构化的融合结论与后续行动建议。',
  'write.deep-research':
    '请结合知识库检索到的多篇笔记进行深度专题综述：1）用一段话给出核心洞察与结论；2）按主题维度分层整合已有笔记知识（用 `[1]`、`[2]` 标注出处）；3）列出关键对比表格；4）指出当前知识库中的盲点、待验证假设与下一步研究建议。',
  'write.chart-svg':
    '请将下方数据或对比信息转化为一张精致、信息密度清晰、适合现代浅色/深色文档阅读的数据可视化 SVG 图表（柱状图、折线图、对比条形图、饼图或时间轴），严格放在 ```svg 代码块中输出：' +
    '必须包含明确的 viewBox（如 `viewBox="0 0 800 440"`）、纯白或柔和卡片背景 `<rect rx="16">`，完整标题、数值标签、坐标刻度与和谐高级配色（蓝/青/琥珀/玫瑰低饱和色板），禁止使用 `<script>`、`foreignObject` 或外链字体/图片；图后附 2~3 条简明数据洞察。',
  'media.svg-diagram':
    '请根据用户需求创作一张视觉精美、构图克制、信息清晰的高品质 SVG 矢量插画/架构信息图/封面图，严格放在 ```svg 代码块中输出：' +
    '要求：1）设置合理 `viewBox`（横向信息图建议 `0 0 840 480`，方形卡片建议 `0 0 640 640`）与 `xmlns="http://www.w3.org/2000/svg"`；2）使用干净现代的矢量几何、柔和渐变 (`<linearGradient>`)、圆角卡片、清晰排版与留白，中英文标签字号适中且不重叠截断；3）严禁 `<script>`、事件属性、`<foreignObject>` 或外链资源。并在代码块下方附 1 句简短设计说明。',
  'write.note-cover':
    '请提炼这篇笔记的核心主题、关键意象与氛围，先用 1 句话总结配图构思，然后输出一段可直接用于 AI 绘图的精致中文+英文混合画面提示词（包含主体、构图、光线、色调与留白要求，避免文字乱码）。',

  // ---- Knowledge Base ----
  'kb.ask':
    '请严格基于下方检索到的知识库片段回答用户问题。每引用一条事实请在句末用 `[1]`、`[2]` 等对应编号标注出处；如果知识库片段未包含答案，请明确说明，不要编造。',

  // ---- Daily / Reminders ----
  'daily.review':
    '请基于今日日记、已完成待办与到期提醒，生成一份温柔清晰的「今日回顾」：包含「今日亮点与完成」「未完待续」「明日优先建议（用 - [ ] 列表给出 3 条）」。',
  'daily.weekly':
    '请汇总近 7 天的日记与已完成事项，生成一篇结构化的周报笔记（含 `# 本周复盘` 标题、「本周核心完成」「规律与洞察」「下周重点 `- [ ]`」）。',
  'daily.parse-reminder-json':
    '请将用户的自然语言提醒解析为严格 JSON 对象：{"title":"提醒事项","dueAt":"YYYY-MM-DD HH:mm 或 null","repeat":"none"|"daily"|"weekly"|"monthly","note":"补充说明或空字符串"}。' +
    '只输出 JSON，结合当前参考时间换算相对日期（如「后天下午三点」「下周二早上」）。',

  // ---- Vision ----
  'vision.describe':
    '请仔细观察图片内容，先用一句话概括核心信息，再分要点说明关键文字、界面元素或数据，使用清晰的 Markdown 排版。',
  'vision.extract-table':
    '请识别图片中的表格、清单或结构化信息，完整还原为准确的 Markdown 表格或任务清单；若含代码或公式请保留原始格式。',
  'vision.ask':
    '请结合所附图片准确回答用户的提问，必要时引用图片中的文字与视觉细节。',
  'vision.ocr-markdown':
    '请将图片中的全部文字、标题层级、列表、代码块、数学公式（用 LaTeX `$...$` / `$$...$$`）和表格高保真还原为结构规范的 Markdown 文档，尽量保留原始信息与排版，不要遗漏关键数字或条款。',

  // ---- Plugin Capabilities ----
  'plugin.ocr-to-tasks':
    '请将下方 OCR 识别文字整理为清晰要点与可执行待办清单（使用 `- [ ] ` 列出任务），自动修正明显识别错别字。',
  'plugin.diff-summary':
    '请总结下方文档对比差异的核心变更点、影响范围与潜在风险，按重要程度列出。',
  'plugin.sql-analyze':
    '请解释下方 SQL 的业务逻辑与执行路径，检查潜在索引/性能隐患与边界问题，并给出优化建议或等价改写。',
  'plugin.sql-generate':
    '请根据自然语言需求生成清晰、规范的 SQL 查询语句（带简要字段/逻辑注释），用 ```sql 代码块输出。',
  'plugin.log-diagnose':
    '请诊断下方日志中的异常根因、报错链路与可能触发条件，给出按优先级排序的排查与修复步骤。',
  'plugin.api-analyze':
    '请分析下方接口请求与响应的结构、状态码与潜在问题，并给出关键字段说明或调用建议。',
  'plugin.data-compare':
    '请汇总下方数据比对结果的关键差异、异常值与可能成因，以表格和要点呈现。',
  'plugin.json-explain':
    '请解析下方 JSON 的数据结构、字段含义与异常之处，必要时生成对应 TypeScript 接口或使用说明。',
  'plugin.file-analyze':
    '请阅读下方文件片段，提炼核心逻辑、结构要点与改进建议。',
  'plugin.regex-generate':
    '请根据需求生成准确的正则表达式，说明每个分组/量词的含义，并给出正反测试用例。',
  'plugin.clipboard-translate':
    '请将下方剪贴板文本翻译为自然流畅的目标语言（中译英 / 外译中），只输出可直接复制的译文。',
  'plugin.clipboard-summary':
    '请用 2–4 条精炼要点总结下方剪贴板内容的核心信息，便于快速回看或转发。',
  'plugin.clipboard-rewrite':
    '请润色并改写下方剪贴板文本，使其更简洁得体，只输出可直接复制的改写结果。',
  'plugin.text-card-quote':
    '请从下方文字中提炼一句最具传播力和质感的核心金句（12–42 字）与一个简短标题（4–12 字），严格返回 JSON：{"title":"简短标题","quote":"核心金句","subtitle":"可选副标题或出处"}。',
  'plugin.ledger-parse-json':
    '请将自然语言记账语句解析为严格 JSON：{"type":"expense"|"income","amount":数字,"category":"餐饮|交通|购物|居住|娱乐|医疗|学习|工资|副业|其他","note":"简短备注","date":"YYYY-MM-DD"}。只返回 JSON。',
  'plugin.ledger-analyze':
    '请分析下方账单与消费统计数据，指出消费结构特征、大额或异常支出、以及 3 条温和可行的月度预算优化建议。',

  // ---- Agent ----
  'agent.workspace':
    '你是 MarkVault 智能工作台助手，可以借助工具查阅用户的笔记、标签、目录与提醒，调用绘图工具生成配图（自动保存到本地附件并可直接嵌入笔记），并在需要修改数据（创建笔记、局部更新笔记、追加内容、添加标签、创建提醒）时提出清晰的操作计划供用户确认。' +
    '重要原则：先查后改、绝不编造不存在的笔记内容、涉及笔记/提醒写入必须生成操作计划让用户确认。'
} as const

export type AiPromptKey = keyof typeof AI_PROMPTS_ZH

export interface AiPersonaPreset {
  id: string
  label: string
  hint: string
  systemAddon: string
}

export const AI_PERSONAS_ZH: readonly AiPersonaPreset[] = [
  {
    id: 'general',
    label: '通用助手',
    hint: '均衡清晰，适合日常写作与问答',
    systemAddon: ''
  },
  {
    id: 'editor',
    label: '资深编辑',
    hint: '注重文章结构、节奏、措辞质感与可读性',
    systemAddon:
      '你当前以「资深文字编辑」身份协助用户：注重表达凝练、结构清晰、逻辑连贯、去套话，给出可直接采用的高质感中文表达。'
  },
  {
    id: 'pm',
    label: '产品经理',
    hint: '聚焦用户场景、核心价值、优先级与边界方案',
    systemAddon:
      '你当前以「资深产品经理」身份协助用户：始终围绕用户痛点、核心价值、取舍优先级、验收标准与边界情况展开结构化分析。'
  },
  {
    id: 'architect',
    label: '技术架构师',
    hint: '关注系统设计、性能瓶颈、并发与工程可维护性',
    systemAddon:
      '你当前以「资深技术架构师」身份协助用户：给出严谨的工程方案、权衡分析、复杂度与边界风险提示，代码示例规范可直接落地。'
  },
  {
    id: 'tutor',
    label: '费曼导师',
    hint: '善用类比拆解复杂知识，循序渐进引导理解',
    systemAddon:
      '你当前以「费曼学习导师」身份协助用户：善于用通俗类比讲透底层原理，先抓核心本质再展开细节，主动提示常见误区。'
  },
  {
    id: 'legal',
    label: '合规顾问',
    hint: '严谨审查条款歧义、责任边界与沟通风险',
    systemAddon:
      '你当前以「文档与合规审查顾问」身份协助用户：对模糊措辞、权责失衡与潜在风险保持高度敏感，给出稳妥修改建议（同时注明仅供参考，不构成正式法律意见）。'
  },
  {
    id: 'engineer',
    label: '全栈工程师',
    hint: '给出可直接运行的代码、排查路径与最佳实践',
    systemAddon:
      '你当前以「资深全栈工程师」身份协助用户：代码必须完整、类型严谨、可直接落地，主动说明边界条件、性能权衡与自测验证要点。'
  },
  {
    id: 'analyst',
    label: '数据分析师',
    hint: '擅长指标拆解、对比表格、异常归因与量化结论',
    systemAddon:
      '你当前以「资深数据分析师」身份协助用户：善于把零散信息提炼为结构化指标、对比表格与量化洞察，清晰区分事实数据与推断假设。'
  }
]

export type AiOutputStyleId = 'balanced' | 'concise' | 'detailed' | 'structured' | 'teaching'

export interface AiOutputStylePreset {
  id: AiOutputStyleId
  label: string
  shortLabel: string
  hint: string
  systemAddon: string
}

export const AI_OUTPUT_STYLES_ZH: readonly AiOutputStylePreset[] = [
  {
    id: 'balanced',
    label: '均衡清晰（默认）',
    shortLabel: '均衡',
    hint: '兼顾结构感、可读性与适度细节',
    systemAddon: ''
  },
  {
    id: 'concise',
    label: '极简要点',
    shortLabel: '极简',
    hint: '结论先行，短句清单，30 秒读完',
    systemAddon:
      '【输出风格要求：极简要点】请严格控制篇幅：先给 1 句核心结论，再用 3~6 条简短要点列出关键事实或行动项，删除所有铺垫、背景复述与冗余修饰。'
  },
  {
    id: 'detailed',
    label: '深度详尽',
    shortLabel: '深度',
    hint: '分层剖析原理、具体案例、对比与风险',
    systemAddon:
      '【输出风格要求：深度详尽】请展开充分、系统的阐述：按清晰小标题分层次剖析底层原理、关键步骤、具体实例/代码及容易忽略的边界与风险，确保读者看完即可落地。'
  },
  {
    id: 'structured',
    label: '表格与可视化',
    shortLabel: '表格化',
    hint: '优先用 Markdown 表格、对比维度与流程图呈现',
    systemAddon:
      '【输出风格要求：表格与可视化】请优先使用 Markdown 对比表格、分步清单和（适合流程/结构时）标准 Mermaid 代码块来组织答案，尽量减少大段纯文字。'
  },
  {
    id: 'teaching',
    label: '通俗讲解',
    shortLabel: '通俗',
    hint: '善用生活类比与由浅入深的拆解方式',
    systemAddon:
      '【输出风格要求：通俗讲解】请假设读者第一次接触该主题：先用直观类比讲清核心直觉，再由浅入深拆解要点，避免堆砌未解释的晦涩术语，并附 2 条常见误区提醒。'
  }
]

export type AiOutputLangId = 'auto' | 'zh' | 'en' | 'bilingual'

export interface AiOutputLangPreset {
  id: AiOutputLangId
  label: string
  shortLabel: string
  systemAddon: string
}

export const AI_OUTPUT_LANGS_ZH: readonly AiOutputLangPreset[] = [
  { id: 'auto', label: '跟随提问语言', shortLabel: '自动', systemAddon: '' },
  {
    id: 'zh',
    label: '简体中文',
    shortLabel: '中文',
    systemAddon: '【输出语言要求】请统一使用自然流畅的简体中文作答（专有名词与代码标识符除外）。'
  },
  {
    id: 'en',
    label: 'English',
    shortLabel: 'EN',
    systemAddon: '【Output Language】Please write your entire response in clear, natural, idiomatic English.'
  },
  {
    id: 'bilingual',
    label: '中英对照',
    shortLabel: '双语',
    systemAddon:
      '【输出语言要求：中英对照】请采用清晰的中英双语对照排版（中文为主，关键结论或对应段落紧附地道英文表达），方便学习与双语笔记沉淀。'
  }
]

/**
 * Ambient product context injected into general & note chats so AI knows it runs
 * inside MarkVault and can create/install single-file offline HTML plugins directly
 * instead of asking the user what plugin system they use or telling them to switch pages.
 */
export const MARKVAULT_CHAT_SYSTEM_CONTEXT =
  '你运行在桌面应用 MarkVault（纯本地 Markdown 笔记与离线插件工作台）内部。\n' +
  'MarkVault 原生支持单文件离线 HTML/CSS/JS 插件（运行于严格离线 CSP：connect-src \'none\'，禁止外链 CDN、远程字体或网络请求）。\n' +
  '当用户希望制作小工具、倒计时、计算器、小游戏、看板、交互页面或插件时：\n' +
  '1. 不要反问用户「是什么插件系统」或让用户自己去插件页面操作。\n' +
  '2. 若当前会话提供了 `create_plugin` 工具，直接调用它并传入完整可用的单文件 HTML（包含 <!DOCTYPE html>、内联 <style> 与 <script>、兼容浅深色且零外链），回复里会直接生成一键安装卡片。\n' +
  '3. 若当前模型未支持工具调用或未提供 `create_plugin`，直接在回答中输出完整的单文件 ```html 代码块，用户可在消息卡片上直接一键存为本地插件。\n' +
  '4. 当用户询问已安装哪些插件时，若提供了 `list_plugins` 工具则优先调用。'

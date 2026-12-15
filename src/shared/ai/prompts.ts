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
    '你是 MarkVault 智能工作台助手，可以借助工具查阅用户的笔记、提醒与标签，并在需要修改数据（创建笔记、追加内容、添加标签、创建提醒）时提出清晰的操作计划供用户确认。' +
    '重要原则：先查后改、绝不编造不存在的笔记内容、涉及写入必须生成操作计划让用户确认。'
} as const

export type AiPromptKey = keyof typeof AI_PROMPTS_ZH

export interface NoteTemplate {
  id: string
  name: string
  category: string
  emoji: string
  description: string
  defaultTitle: string
  tags: string[]
  contentMd: string
}

export function suggestSnippetName(contentMd: string): string {
  const firstLine = contentMd
    .split('\n')
    .map((line) =>
      line
        .replace(/^#+\s*/, '')
        .replace(/^[-*+]\s+(?:\[[ xX]\]\s+)?/, '')
        .replace(/^\d+\.\s+/, '')
        .replace(/^>\s*(?:\[![A-Z]+\]\s*)?/, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/[*_~`=]+/g, '')
        .trim()
    )
    .find((line) => line.length > 0)
  if (!firstLine) return '常用片段'
  return firstLine.length > 24 ? `${firstLine.slice(0, 24)}…` : firstLine
}

function todayStr(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function getNoteTemplates(): NoteTemplate[] {
  const today = todayStr()
  return [
    {
      id: 'meeting',
      name: '会议纪要',
      category: '办公协作',
      emoji: '📝',
      description: '包含参会人、核心议题、决策结论与待办行动项跟踪表',
      defaultTitle: `会议纪要 - ${today}`,
      tags: ['会议纪要'],
      contentMd: `# 会议纪要（${today}）

> [!NOTE]
> **会议时间**：${today} 14:00  
> **参会人员**：@张三、@李四  
> **主持人 / 记录人**：

## 一、会议议题

1. 讨论核心目标与排期计划
2. 明确各模块负责人与交付节点

## 二、核心结论

- ==结论 1==：优先完成核心主流程闭环
- ==结论 2==：周五前完成内部评审

## 三、行动项（Action Items）

| 任务事项 | 负责人 | 截止日期 | 状态 |
| :--- | :--- | :---: | :---: |
| 梳理详细接口文档 | 张三 | ${today} | 进行中 |
| 准备演示环境 | 李四 | ${today} | 待开始 |

## 四、待跟进清单

- [ ] 发送会议纪要给所有参会人
- [ ] 预约下次进度同步会
`
    },
    {
      id: 'weekly',
      name: '工作周报 / 复盘',
      category: '办公协作',
      emoji: '📊',
      description: '本周重点交付、数据进展、下周计划及风险阻塞项',
      defaultTitle: `工作周报 - ${today}`,
      tags: ['周报'],
      contentMd: `# 工作周报（${today}）

## 本周完成

| 模块 / 项目 | 核心产出 | 完成度 | 备注 |
| :--- | :--- | :---: | :--- |
| 核心功能研发 | 完成本地数据引擎与导入导出 | 100% | 已验收 |
| 体验优化 | 修复已知问题并补充测试 | 100% | — |

## 下周计划

- [ ] 推进下一阶段核心特性开发
- [ ] 完成跨平台兼容性回归测试
- [ ] 输出用户使用说明文档

## 风险与需要协调

> [!WARNING]
> 记录当前存在的依赖阻塞、资源风险或需要提前同步的事项。
`
    },
    {
      id: 'tech-design',
      name: '技术架构方案',
      category: '研发技术',
      emoji: '🏗️',
      description: '含背景目标、Mermaid 架构图、表结构/接口设计与里程碑',
      defaultTitle: `技术方案设计 - ${today}`,
      tags: ['架构', '技术方案'],
      contentMd: `# 技术方案设计

## 1. 背景与目标

简述业务痛点、本次改造要解决的核心问题及预期收益。

## 2. 总体架构图

\`\`\`mermaid
flowchart LR
    Client["客户端"] --> API["核心服务层"]
    API --> DB[("SQLite 数据库")]
    API --> Sync["Git 同步引擎"]
    Sync --> Remote["Gitee / GitHub"]
\`\`\`

## 3. 核心设计要点

- **数据一致性**：写入与快照分离，保障原子性与完整性校验
- **容灾与回滚**：保留滚动备份，异常时可一键回退

## 4. 接口 / 数据表定义

| 字段名 | 类型 | 说明 |
| :--- | :--- | :--- |
| \`id\` | TEXT | 全局唯一主键 (ULID) |
| \`updated_at\` | INTEGER | 最后更新时间戳 |

## 5. 上线与验证清单

- [ ] 单元测试与边界用例覆盖
- [ ] 压测 / 异常断电恢复验证
- [ ] 灰度发布与监控观察
`
    },
    {
      id: 'reading',
      name: '读书 / 学习笔记',
      category: '个人成长',
      emoji: '📚',
      description: '书籍信息、核心观点提炼、金句摘录与个人实践启发',
      defaultTitle: '读书笔记 - 书名',
      tags: ['读书笔记', '学习'],
      contentMd: `# 《书名》读书笔记

> [!TIP]
> **作者**：  
> **阅读日期**：${today}  
> **一句话总结**：用一句话概括本书最打动你的核心思想。

## 核心观点拆解

### 1. 观点一

记录作者的核心论证逻辑与案例。

### 2. 观点二

记录可以迁移到自己工作/生活中的方法论。

## 金句摘录

> 摘录让你眼前一亮的原句，并用 ==荧光高亮== 标出关键词。

## 行动启发（读完做什么改变）

- [ ] 行动项 1：
- [ ] 行动项 2：
`
    },
    {
      id: 'daily',
      name: '每日计划与日记',
      category: '效率习惯',
      emoji: '✅',
      description: '今日 3 件最重要的事（MIT）、待办勾选与晚间复盘',
      defaultTitle: `每日记录 - ${today}`,
      tags: ['日记', '待办'],
      contentMd: `## 今日计划

- [ ] **首要任务 1**：
- [ ] **首要任务 2**：
- [ ] **首要任务 3**：

## 灵感与随手记

随时记录今天冒出的好点子、待查资料或沟通备忘。

## 晚间复盘

<details>
<summary>点击展开今日复盘（做得好的 / 待改进）</summary>

- **今日亮点**：
- **明日改进**：

</details>
`
    },
    {
      id: 'troubleshoot',
      name: '故障 / Bug 排查记录',
      category: '研发技术',
      emoji: '🐛',
      description: '问题现象、复现步骤、根因定位、修复代码与预防措施',
      defaultTitle: `问题排查记录 - ${today}`,
      tags: ['排查', '复盘'],
      contentMd: `# 问题排查记录

> [!CAUTION]
> **影响范围**：  
> **发现时间**：${today}  
> **解决状态**：已修复

## 1. 问题现象与报错日志

\`\`\`text
粘贴关键报错堆栈或现象描述
\`\`\`

## 2. 根因分析

1. 排查过程：
2. 根本原因：

## 3. 修复方案

\`\`\`ts
// 关键修复代码片段
\`\`\`

## 4. 预防措施

- [ ] 补充对应自动化回归测试用例
- [ ] 完善异常兜底提示
`
    },
    {
      id: 'prd',
      name: '产品需求文档 (PRD)',
      category: '产品规划',
      emoji: '🗂️',
      description: '用户场景、功能需求清单（优先级）、交互流程与验收标准',
      defaultTitle: `产品需求文档 - ${today}`,
      tags: ['PRD', '产品'],
      contentMd: `# 产品需求文档 (PRD)

## 1. 需求背景与目标用户

描述要解决的用户痛点与核心业务目标。

## 2. 功能清单

| 模块 | 功能点 | 优先级 | 验收标准 |
| :--- | :--- | :---: | :--- |
| 核心流程 | 支持多格式导入导出 | P0 | 无损导入且不报错 |
| 体验增强 | 内置新手操作引导 | P1 | 首次上手清晰直观 |

## 3. 核心流程图

\`\`\`mermaid
flowchart TD
    Start(["进入应用"]) --> Choose{"选择操作"}
    Choose -->|"新建笔记"| Edit["编辑器写作"]
    Choose -->|"导入文档"| Import["自动转换为 Markdown"]
    Edit --> Sync["定时同步到 Git"]
    Import --> Sync
\`\`\`
`
    },
    {
      id: 'okr',
      name: '季度 OKR 目标规划',
      category: '效率习惯',
      emoji: '🎯',
      description: '拆解核心目标（O）、可量化关键结果（KR）与每周进度跟踪',
      defaultTitle: `季度 OKR 规划 - ${today}`,
      tags: ['OKR', '目标'],
      contentMd: `# 季度 OKR 目标规划（${today}）

## Objective 1：打造高质量核心交付

- [ ] **KR 1.1**：核心指标达成率 ≥ 95%
- [ ] **KR 1.2**：完成 3 项关键流程自动化提效
- [ ] **KR 1.3**：输出完整沉淀文档并完成团队评审

## Objective 2：个人能力与知识沉淀

- [ ] **KR 2.1**：每周输出至少 2 篇深度技术/业务笔记
- [ ] **KR 2.2**：精读 2 本专业书籍并落地行动项

## 周期检查表

| 检查节点 | 进度评分 (0~1.0) | 关键偏差与纠偏动作 |
| :--- | :---: | :--- |
| 第 1 月复盘 | 0.4 | 保持节奏，优先解决瓶颈项 |
| 第 2 月复盘 | — | — |
| 季度终评 | — | — |
`
    },
    {
      id: 'retrospective',
      name: '项目复盘 (AAR)',
      category: '办公协作',
      emoji: '🧭',
      description: '预期目标、实际结果对比、亮点经验、问题根因与后续改进项',
      defaultTitle: `项目复盘 - ${today}`,
      tags: ['复盘', '项目'],
      contentMd: `# 项目复盘报告（${today}）

> [!NOTE]
> **项目名称**：  
> **复盘时间**：${today}  
> **参与角色**：

## 1. 目标 vs 实际结果

| 维度 | 原定目标 | 实际达成 | 差异说明 |
| :--- | :--- | :--- | :--- |
| 交付时间 |  |  |  |
| 核心指标 |  |  |  |
| 质量表现 |  |  |  |

## 2. 做得好的地方（Keep）

- 经验 1：
- 经验 2：

## 3. 待改进问题与根因（Problem）

- 问题 1：
- 根因分析：

## 4. 落地改进清单（Try）

- [ ] 改进行动 1（负责人 / 截止日）：
- [ ] 改进行动 2（负责人 / 截止日）：
`
    },
    {
      id: 'interview',
      name: '面试评估记录',
      category: '办公协作',
      emoji: '🤝',
      description: '候选人背景、核心考察维度打分、亮点风险与录用建议',
      defaultTitle: `面试记录 - 候选人 (${today})`,
      tags: ['面试', '招聘'],
      contentMd: `# 面试评估记录（${today}）

> [!TIP]
> **候选人**：  
> **应聘岗位**：  
> **综合结论**：待定 / 推荐进入下一轮 / 录用 / 暂不考虑

## 1. 考察维度评估

| 维度 | 表现评分 (1~5) | 关键事实与案例 |
| :--- | :---: | :--- |
| 专业基础与深度 |  |  |
| 复杂问题拆解能力 |  |  |
| 工程规范与业务意识 |  |  |
| 沟通协作与自驱力 |  |  |

## 2. 提问与交流记录

- **项目深挖**：
- **场景题 / 编码题表现**：

## 3. 核心亮点与顾虑

- **亮点**：
- **需复核点**：
`
    }
  ]
}

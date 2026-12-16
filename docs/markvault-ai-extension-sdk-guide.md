# MarkVault AI 扩展开发与安全桥接规范（可直接发给 AI 阅读）

> 本文档面向外部 AI 编程/对话助手（GPT、Claude、Codex、DeepSeek、Gemini 等）以及 MarkVault 扩展作者。
> 把本文档发给任意 AI 后，直接描述你想要的工具效果，即可生成**可直接导入 MarkVault 运行**的本地扩展或 AI 助手扩展。

---

## 一、给对方 AI 的开场指令（复制下面这段话 + 你的需求）

```text
请严格按照下面的《MarkVault AI 扩展开发与安全桥接规范》为我设计并编写扩展。
优先使用 `"kind": "html-app"` 本地交互扩展；如需大模型分析可结合 `MarkVault.ai.ask()` 或 `"kind": "ai-tool"`。
必须遵守离线 CSP 与所有安全边界：禁止外链 CDN、禁止页面加载时自动弹窗或静默截图、目录检索只能通过 `MarkVault.folder.pick()` 获取临时 scopeId。
输出结构：先用 1~2 句说明功能，再给出完整 ```json``` 清单块，接着给出完整闭合的 ```html``` 单文件代码（复用 .mv-* 设计系统，按需写足完整交互与边界处理（一般 220~600 行））。

我的需求是：【在这里写你想做的工具，比如：截图识别发票并转 Markdown 对账单 / 本地日志目录检索器】
```

---

## 二、MarkVault 支持的 2 种扩展输出格式

### 1. 本地交互工作台（推荐默认首选）：`kind: "html-app"`
特点：打开即用、0ms 启动、完全受离线沙箱保护、可同步亮/暗主题，也可按权限调用内置截图、OCR、选定目录搜索和 AI 模型。

**输出格式要求**：
1. 一个 ```` ```json ```` 元数据块：
```json
{
  "kind": "html-app",
  "name": "工具全称（2~16字）",
  "shortName": "短名称（2~6字）",
  "description": "一句话说清输入什么、产出什么",
  "icon": "sparkles",
  "category": "developer"
}
```
2. 紧跟一个完整闭合的 ```` ```html ```` 单文件 HTML（以 `<!DOCTYPE html>` 开头、`</html>` 结尾）。
   - 如果朋友之间分享，在 MarkVault 点击扩展右上角 **导出** 即可导出 `.mvext.json` 安装包，别人点 **插件中心 → 本地安装** 即可导入。

- 可选 `icon`：`braces`, `database`, `code`, `wand`, `hash`, `clock`, `table`, `terminal`, `file-text`, `sparkles`, `layout-grid`, `wallet`, `hourglass`, `quote`, `sticky-note`, `ruler`
- 可选 `category`：`developer`（开发）, `data`（数据）, `text`（文本）, `format`（效率）

### 2. 结构化提示词助手：`kind: "ai-tool"`
适用场景：无需复杂交互画布，只需「表单选项 + 输入框 + 多轮对话追问」的 AI 处理工具。

```json
{
  "kind": "ai-tool",
  "name": "周报润色助手",
  "shortName": "周报助手",
  "description": "将碎片工作记录整理为面向团队或管理层的结构化周报",
  "icon": "sparkles",
  "category": "text",
  "sampleInput": "- 完成接口联调\n- 修复 3 个线上问题",
  "aiConfig": {
    "tier": "main",
    "outputFormat": "markdown",
    "systemPrompt": "你是资深技术写作助手，输出简洁准确的结构化中文。",
    "promptTemplate": "汇报对象：{{audience}}\n\n原始内容：\n{{input}}",
    "fields": [
      {
        "id": "audience",
        "label": "汇报对象",
        "type": "select",
        "options": ["技术团队同步", "管理层汇报"],
        "defaultValue": "技术团队同步"
      }
    ],
    "quickFollowUps": ["精简到 150 字以内", "提取 3 条量化成果"]
  }
}
```

---

## 三、宿主机自动注入的 `window.MarkVault` API 参考（v2）

MarkVault 会在沙箱页面加载前自动注入样式系统与 `window.MarkVault` 桥接对象，**不要自己重造 IPC 或 `postMessage` 协议**，直接调用下面方法即可（全部返回 `Promise`）：

### 1. 剪贴板与通知
| 方法 | 参数 / 返回值 | 说明 |
| --- | --- | --- |
| `MarkVault.copy(text)` | `(text: string) => Promise<boolean>` | 复制文本到系统剪贴板并自动弹出提示 |
| `MarkVault.readClipboard()` | `() => Promise<string>` | 读取剪贴板纯文本 |
| `MarkVault.readClipboardImage()` | `() => Promise<{ ok, dataUrl, width?, height?, error? }>` | 读取剪贴板图片（PNG/JPEG Data URL，`<= 6 MB`）。**首次会弹窗请求用户授权** |
| `MarkVault.toast(msg, kind)` | `(msg: string, kind?: 'success' \| 'info' \| 'error') => Promise` | 弹出原生轻提示 |
| `MarkVault.getCapabilities()` | `() => string[]` | 返回当前宿主机开放的能力列表 |

### 2. 屏幕选区截图与离线 OCR（仅用户点击按钮触发）
| 方法 | 参数 / 返回值 | 说明 |
| --- | --- | --- |
| `MarkVault.captureRegion()` | `() => Promise<{ ok, canceled?, dataUrl?, width?, height?, error? }>` | 唤起 MarkVault 交互式选区截图，用户拖选确认后返回图片 Data URL（`<= 6 MB`）；按 Esc 返回 `canceled: true`。超时 120s |
| `MarkVault.ocrImage(dataUrl, language)` | `(dataUrl: string, language?: 'auto' \| 'zh' \| 'en') => Promise<{ ok, text, lines, lineCount, engine?, error? }>` | 调用本机离线原生 OCR（macOS Apple Vision / Windows OCR），零联网，限制 `<= 8 MB` PNG/JPEG。超时 65s |

### 3. 授权目录只读搜索与文件预览（令牌隔离）
| 方法 | 参数 / 返回值 | 说明 |
| --- | --- | --- |
| `MarkVault.folder.pick()` | `() => Promise<{ ok, canceled?, scopeId?, folderName?, error? }>` | 弹出系统目录选择器由用户亲手挑选目录，返回临时只读令牌 `scopeId` 与目录名（不返回完整系统路径）；窗口关闭或 30 分钟空闲自动失效 |
| `MarkVault.folder.search(scopeId, options)` | `(scopeId: string, options?: { query?: string, mode?: 'name' \| 'content', extensions?: string[], maxResults?: number }) => Promise<{ ok, folderName?, items, truncated, scannedFiles, error? }>` | 在已授权目录内按文件名或文本内容搜索。`items[i]` 为 `{ relativePath, name, size, ext, modifiedAt, line?, snippet? }`（全为相对路径，默认最多 40~80 条，搜索上限 4s） |
| `MarkVault.folder.readFile(scopeId, relativePath, maxChars)` | `(scopeId: string, relativePath: string, maxChars?: number) => Promise<{ ok, relativePath?, content?, truncated?, size?, error? }>` | 只读预览指定文本文件（上限 256 KB，默认截断到 32,000 字符），自动跳过二进制文件并对误嵌的密钥/口令脱敏 |

### 4. 笔记库与内置 AI 模型
| 方法 | 参数 / 返回值 | 说明 |
| --- | --- | --- |
| `MarkVault.insertToNote(markdown)` | `(markdown: string) => Promise<boolean>` | 把生成的 Markdown 文本插入当前正在编辑的笔记 |
| `MarkVault.createNote(title, markdown)` | `(title: string, markdown: string) => Promise<boolean>` | 将结果保存为一篇新笔记 |
| `MarkVault.getCurrentNote()` | `() => Promise<{ id, title, contentMd, tags } \| null>` | 读取当前打开的笔记（若为私密加锁笔记自动返回 `null`） |
| `MarkVault.searchNotes(query, limit)` | `(query: string, limit?: number) => Promise<Array<{ id, title, snippet, updatedAt }>>` | 在笔记库检索未加锁笔记 |
| `MarkVault.ai.ask(prompt, options)` | `(prompt: string, options?: { systemPrompt?: string, tier?: 'main' \| 'fast' \| 'reasoning' \| 'vision' }) => Promise<{ ok, text, model, error? }>` | 调用用户已配置的 AI 模型处理内容（首次需用户弹窗同意；若扩展同时读取过本地目录/截图且走远端模型，会触发防外泄二次确认） |

### 5. 状态持久化与笔记选中联动
| 方法 | 说明 |
| --- | --- |
| `MarkVault.storage.get(key)` / `set(key, val)` | 持久化扩展自身草稿/配置（单值最大 128 KB） |
| `MarkVault.getInitialText()` / `onInitialText(fn)` | 接收用户从笔记划词右键带入的初始文本 |

---

## 四、强制安全边界与防风险规范（AI 必须遵守）

1. **零外联沙箱（CSP 强制锁定）**
   - 宿主强制下发 `Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none';`。
   - **禁止**写 `<script src="https://...">`、CDN CSS、外部图片或 `fetch('https://...')`——全部都会被拦截报错；所有算法必须 100% 原生 JS 内联完成。
2. **禁止自动静默调用高感知能力**
   - **严禁**在页面刚打开、定时器（`setInterval`）或 `DOMContentLoaded` 中自动调用 `captureRegion()`、`folder.pick()`、`readClipboardImage()` 或 `ai.ask()`。
   - 这些操作**必须绑定在用户明确点击的按钮 `click` 事件内**，并妥善处理 `canceled: true` 与 `error` 提示。
3. **路径与凭据硬隔离**
   - `MarkVault.folder` **不接受也不返回真实文件系统路径**（无 `/Users/...`、`C:\...`）；只认 `pick()` 签发的 `scopeId` 与相对路径。
   - 主进程硬屏蔽：系统根目录、用户主目录 `~`、`~/.ssh`、`~/.aws`、`~/.gnupg`、`Keychains`、`.git`、`node_modules`、`.env*`、`*.pem`/`*.key`/`id_rsa*`/`credentials.json`/`secrets.*` 等，且拒绝符号链接越狱。
   - **不要提示用户输入本机路径去拼接读写**，一律引导点「选择目录」按钮。
4. **体积、频率与防卡死限流**
   - 主进程对截图、OCR、剪贴板图片、目录选择与搜索/读取均有滑动窗口限流与耗时上限；单文件超过 256 KB 无法 `readFile`，图片单边/总体积超过 6 MB（截图/剪贴板）或 8 MB（OCR）会被拒绝或提示缩小区域。
   - 不要在循环里批量并发调用 `ocrImage`、`readFile` 或 `ai.ask`。
5. **敏感数据防外泄提示**
   - 如果扩展读取了「本地目录文件 / 屏幕截图 / 剪贴板图片」后又调用远端云模型 `MarkVault.ai.ask()`，宿主机将弹出额外二次确认；设计上应优先做**纯本地处理 / 本地 OCR / 先让用户确认摘要再送 AI**。

---

## 五、内置 MarkVault `.mv-*` 原生风格类名（不要写大段重复 CSS）

宿主机已自动注入自适应浅色（纯白 `#ffffff`）/深色 CSS，直接用以下类名即可：
- **布局与分组**：`.mv-app`（全高容器）、`.mv-toolbar` + `.mv-toolbar-group` + `.mv-divider`（顶部工具栏与分组分隔线）、`.mv-split` + `.mv-pane`（左右双栏）+ `.mv-pane-head` + `.mv-pane-body` + `.mv-editor`（文本域）+ `.mv-status`（底栏）
- **分段与导航**：`.mv-segmented` + `.mv-seg-btn`（激活态 `.is-active`）、`.mv-tabs` + `.mv-tab`（激活态 `.is-active`）
- **交互控件**：`.mv-btn`、`.mv-btn-sm`、`.mv-btn-icon`、`.mv-btn-primary`、`.mv-btn-accent`、`.mv-btn-ghost`、`.mv-input`、`.mv-select`、`.mv-textarea`（视觉层级铁律：同一界面最多 1 个主色强调按钮，`.mv-btn-accent` 与 `.mv-btn-primary` 不并排混用）
- **展示元素**：`.mv-card`、`.mv-badge` / `.mv-badge-ok` / `.mv-badge-err` / `.mv-badge-accent` / `.mv-badge-warn`、`.mv-kbd`、`.mv-table`、`.mv-tree` / `.mv-tree-row` / `.mv-tree-toggle` / `.mv-tree-key` / `.mv-tree-val`、`.mv-empty`、`.mv-error`、`.mv-mono`、`.mv-num`

---

## 六、标准参考范例（可直接参考结构）

### 范例 A：截图识字与离线整理台（`captureRegion` + `readClipboardImage` + `ocrImage`）
````html
<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="UTF-8"><title>截图识字提取台</title></head>
<body>
<div class="mv-app">
  <header class="mv-toolbar">
    <div class="mv-toolbar-group">
      <strong>截图识字提取台</strong>
      <select id="lang" class="mv-select">
        <option value="auto">自动识别（中英）</option>
        <option value="zh">中文优先</option>
        <option value="en">英文优先</option>
      </select>
      <button id="btnCap" class="mv-btn mv-btn-accent">框选屏幕截图</button>
      <button id="btnClip" class="mv-btn">读取剪贴板图片</button>
    </div>
    <div class="mv-toolbar-group">
      <button id="btnCopy" class="mv-btn">复制文字</button>
      <button id="btnInsert" class="mv-btn">插入笔记</button>
    </div>
  </header>
  <main class="mv-split">
    <section class="mv-pane">
      <div class="mv-pane-head"><span>图片预览</span><span id="imgMeta" class="mv-badge">未加载图片</span></div>
      <div class="mv-pane-body" style="display:flex;align-items:center;justify-content:center">
        <img id="preview" alt="截图预览" style="max-width:100%;max-height:100%;border-radius:8px;display:none">
        <div id="emptyHint" style="color:var(--mv-text-tertiary);text-align:center">点击上方「框选屏幕截图」或「读取剪贴板图片」开始离线识别</div>
      </div>
    </section>
    <section class="mv-pane">
      <div class="mv-pane-head"><span>识别结果（100% 本地 OCR）</span><span id="ocrStat" class="mv-badge">待识别</span></div>
      <textarea id="out" class="mv-editor" placeholder="点击截图或读取剪贴板图片后自动在此展示识别文本…"></textarea>
    </section>
  </main>
  <footer class="mv-status"><span id="statusText">就绪 · 全程离线零联网</span><span>window.MarkVault v2</span></footer>
</div>
<script>
const preview = document.getElementById('preview');
const emptyHint = document.getElementById('emptyHint');
const imgMeta = document.getElementById('imgMeta');
const ocrStat = document.getElementById('ocrStat');
const out = document.getElementById('out');
const lang = document.getElementById('lang');
const statusText = document.getElementById('statusText');

async function handleImage(dataUrl, width, height) {
  preview.src = dataUrl;
  preview.style.display = 'block';
  emptyHint.style.display = 'none';
  imgMeta.textContent = (width || '?') + ' × ' + (height || '?');
  ocrStat.textContent = '识别中…';
  statusText.textContent = '正在调用本机离线 OCR…';
  const ocr = await MarkVault.ocrImage(dataUrl, lang.value);
  if (!ocr.ok) {
    ocrStat.textContent = '识别失败';
    statusText.textContent = ocr.error || '识别失败';
    MarkVault.toast(ocr.error || 'OCR 识别失败', 'error');
    return;
  }
  out.value = ocr.text || '';
  ocrStat.textContent = ocr.lineCount + ' 行';
  statusText.textContent = '识别完成（' + (ocr.engine || '本地 OCR') + '）';
}

document.getElementById('btnCap').onclick = async () => {
  const res = await MarkVault.captureRegion();
  if (res.canceled) { statusText.textContent = '已取消截图'; return; }
  if (!res.ok || !res.dataUrl) { MarkVault.toast(res.error || '截图失败', 'error'); return; }
  await handleImage(res.dataUrl, res.width, res.height);
};
document.getElementById('btnClip').onclick = async () => {
  const res = await MarkVault.readClipboardImage();
  if (!res.ok) { MarkVault.toast(res.error || '读取失败', 'error'); return; }
  if (!res.dataUrl) { MarkVault.toast('剪贴板暂无图片', 'info'); return; }
  await handleImage(res.dataUrl, res.width, res.height);
};
document.getElementById('btnCopy').onclick = () => out.value && MarkVault.copy(out.value);
document.getElementById('btnInsert').onclick = () => out.value && MarkVault.insertToNote(out.value);
</script>
</body>
</html>
````

### 范例 B：本地目录只读检索器（`folder.pick` + `folder.search` + `folder.readFile`）
````html
<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="UTF-8"><title>授权目录检索台</title></head>
<body>
<div class="mv-app">
  <header class="mv-toolbar">
    <div class="mv-toolbar-group">
      <button id="btnPick" class="mv-btn mv-btn-accent">选择只读目录</button>
      <span id="folderName" class="mv-badge">未选择目录</span>
      <select id="mode" class="mv-select">
        <option value="name">按文件名</option>
        <option value="content">按文本内容</option>
      </select>
      <input id="kw" class="mv-input" placeholder="关键词（如 error 或 .ts）" style="width:190px">
      <button id="btnSearch" class="mv-btn">搜索</button>
    </div>
    <div class="mv-toolbar-group">
      <button id="btnInsert" class="mv-btn">插入笔记</button>
    </div>
  </header>
  <main class="mv-split">
    <section class="mv-pane">
      <div class="mv-pane-head"><span>匹配文件</span><span id="hitCount" class="mv-badge">0 条</span></div>
      <div id="list" class="mv-pane-body">请先点击「选择只读目录」授权扫描范围</div>
    </section>
    <section class="mv-pane">
      <div class="mv-pane-head"><span id="fileTitle">文件只读预览</span></div>
      <textarea id="viewer" class="mv-editor" readonly placeholder="点击左侧命中文件即可只读预览前 32,000 字符（敏感凭据自动脱敏）…"></textarea>
    </section>
  </main>
  <footer class="mv-status"><span id="stat">只读沙箱隔离 · 敏感文件已硬屏蔽</span><span>Token Scope</span></footer>
</div>
<script>
let scopeId = '';
const listEl = document.getElementById('list');
const viewer = document.getElementById('viewer');
const fileTitle = document.getElementById('fileTitle');
const stat = document.getElementById('stat');

document.getElementById('btnPick').onclick = async () => {
  const res = await MarkVault.folder.pick();
  if (res.canceled) return;
  if (!res.ok || !res.scopeId) { MarkVault.toast(res.error || '授权失败', 'error'); return; }
  scopeId = res.scopeId;
  document.getElementById('folderName').textContent = res.folderName || '已授权目录';
  stat.textContent = '已绑定只读目录令牌，输入关键词或直接搜索';
};

document.getElementById('btnSearch').onclick = async () => {
  if (!scopeId) { MarkVault.toast('请先选择授权目录', 'info'); return; }
  const mode = document.getElementById('mode').value;
  const query = document.getElementById('kw').value.trim();
  const res = await MarkVault.folder.search(scopeId, { query, mode, maxResults: 50 });
  if (!res.ok) { MarkVault.toast(res.error || '搜索失败', 'error'); return; }
  document.getElementById('hitCount').textContent = res.items.length + ' 条';
  stat.textContent = '已扫描 ' + res.scannedFiles + ' 个文件' + (res.truncated ? '（已达单次预算上限）' : '');
  listEl.innerHTML = '';
  for (const item of res.items) {
    const btn = document.createElement('button');
    btn.className = 'mv-btn mv-btn-ghost';
    btn.style.cssText = 'width:100%;justify-content:space-between;margin-bottom:4px;height:auto;padding:6px 8px;text-align:left;white-space:normal';
    btn.textContent = item.relativePath + (item.line ? '  #' + item.line : '');
    btn.onclick = async () => {
      const f = await MarkVault.folder.readFile(scopeId, item.relativePath, 32000);
      if (!f.ok) { MarkVault.toast(f.error || '读取失败', 'error'); return; }
      fileTitle.textContent = f.relativePath + (f.truncated ? '（已截断）' : '');
      viewer.value = f.content || '';
    };
    listEl.appendChild(btn);
  }
};

document.getElementById('btnInsert').onclick = () => {
  if (!viewer.value) return;
  MarkVault.insertToNote('```text\n// ' + fileTitle.textContent + '\n' + viewer.value.slice(0, 4000) + '\n```');
};
</script>
</body>
</html>
````

# MyScribe：本地优先的 Chrome 分步操作录制与文档工具 — 方案设计

- 文档版本：v1（方案评审稿）
- 日期：2026-12-18
- 状态：**仅方案文档，未开始编码**
- 对标产品：Scribehow（参考链接：https://scribehow.com/o/k6MNrTDzRXmvOzcUjoZavQ/viewer/Navigating_The_Account_Management_Interface__cbLIxd5nThmAstq9TVyn2w?mode=edit ）
- 参考依据：用户提供的 Scribe 界面截图 2 张（右上角 `…` 菜单、导出 `Export` 面板）+ 公开可访问的 Chrome Web Store 页面
- 核心约束（用户明确）：**Chrome 插件；能录制我的操作；能编辑；Scribe 的 Pro 功能都要有；可本地保存为 HTML / Word / PDF（另含 Markdown）；不做在线分享**

> 事实边界：本方案中「截图实证」的能力来自用户两张截图；Scribe 的 `/pricing`、帮助中心在编写环境无法访问（curl 返回空），订阅价格与套餐完整条款未核对；「公开资料」条目需实现前再核实。本方案不声称 1:1 复刻 Scribe 未公开的内部算法。

---

## 0. v2 决策记录（2026-12-18，用户确认，覆盖后文冲突内容）

用户确认如下，凡与第 1–12 章旧表述冲突之处以本节为准：

| 事项 | 最终决定 | 对前文的影响 |
|---|---|---|
| 代码托管 | 同步到 `git@github.com:pangpang20/myscribe.git` 的 `main` 分支 | 仓库已初始化并跟踪 `origin/main`（远端原有 LICENSE、README.md） |
| PDF 导出 | **一键下载 .pdf**：由扩展页 `export.html` 渲染打印版式，后台/编辑器页通过 `chrome.debugger` 的 `Page.printToPDF` 直出文件并下载；`debugger` 作为必需权限写入 manifest（安装时 Chrome 会提示"调试程序"），不弹系统打印对话框 | 9.5 节「方案 A 打印对话框」作废，改为方案 B 为唯一实现；9.6 节 PDF 选项改为「直接下载」 |
| AI 服务 | **不接入任何 AI 服务**，不提供 LLM 配置入口，无任何 BYO-LLM 代码 | 删除 7.2/7.6/10 章中可选 LLM 相关项；4 章 #16 自动翻译、#18 AI 润色不做 |
| 翻译 | **不做翻译/多语言**，界面与导出均为中文（zh-CN） | 删除 Translate、语言版本、导出语言选项；Step 不设 translations/lang，Guide 不设 translations |
| 界面语言 | 默认且仅中文 | i18n 目录取消 |
| 安装形态 | 产出可「加载已解压的扩展程序」安装到 Chrome 的 `dist/` 目录（含 manifest.json、图标、全部页面与脚本），Chrome/Edge ≥ 116 | M0 退出标准包含真实 Chrome 加载验证 |
| 主机权限 | `host_permissions: ["http://*/*","https://*/*"]` 写入 manifest（安装时授予），录制开始时不再弹权限申请 | 6.2 节权限草案相应调整；内容脚本仍只在录制期间动态注入 |

---

## 1. 背景、目标与非目标

### 1.1 要解决的问题

用户在网页上完成一串操作（例如后台系统里的账号管理流程），希望像 Scribe 一样：

1. 点击「开始录制」后正常操作页面，插件自动把每一次点击、输入、选择、按键、跳转变成带截图的编号步骤，并自动写出可读的步骤描述；
2. 在编辑器里修改标题、描述、步骤文案，对截图做放大聚焦、打码、标注，增删/排序步骤；
3. 把成品**完全在本地**导出为 HTML、Word（.docx）、PDF、Markdown，发给同事或归档；
4. 全流程**无账号、无云端、无在线分享链接、无遥测**，离线可用。

### 1.2 目标（验收总纲）

| 编号 | 目标 | 衡量方式 |
|---|---|---|
| G1 | 录制真实可用 | 在普通 http(s) 页面完成点击/输入/下拉/回车/SPA 跳转，生成步骤且截图正确、密码不落盘 |
| G2 | 编辑完整 | 步骤文案/增删/排序/复制、截图聚焦放大缩小、模糊/马赛克/高亮/箭头/文字标注、封面与主题全部可撤销 |
| G3 | 本地四格式导出 | HTML（单文件自包含）、.docx、.md（zip）、PDF 在断网状态下全部成功，内容与最新编辑一致（静态快照） |
| G4 | 对标 Pro 能力 | 第 4 章矩阵中所有 P0 项实现且有对应自动化测试 |
| G5 | 本地数据可靠 | 自动保存 + 版本历史 + 回收站 + 复制/移动/页面分组 + 全库备份导入导出；刷新/重启浏览器不丢 |
| G6 | 隐私 | 扩展运行期除用户正在浏览的站点与本地导出文件外，不发起任何第三方网络请求；manifest 权限最小化 |

### 1.3 非目标（明确不做）

- 在线分享链接、嵌入 Embed、公开 viewer 页面、账号体系、云同步、多人实时协作、团队评论、访问分析报表（这些依赖 Scribe 云端）。
- 桌面端录制（非浏览器窗口）、视频录制、浏览器之外的操作。
- 复刻 Scribe 的 AI 云服务；本方案用本地规则引擎生成文案，AI 润色/自动翻译仅作为**默认关闭、用户自配**的可选项。
- Firefox / Safari、移动端。

---

## 2. 对标依据：截图里看到的 Scribe 界面

### 2.1 截图一：右上角 `…` 菜单（截图实证）

顶部工具栏可见：头像、趋势图（分析）、书签（收藏）、评论气泡、星芒（AI）、`Edit`、`Share`（黑底）、链接图标、`…`。展开菜单项：

| 菜单项 | Scribe 标记 | 本方案对应 |
|---|---|---|
| Add to Page | **Pro ⚡** | 本地「页面 Pages」：把多篇指南编组成一个有目录的合集页 |
| Duplicate | 所有用户 | 复制指南（标题追加「(副本)」） |
| Move to | 所有用户 | 移动到文件夹 / 未分类 |
| Translate | **Ent 🏢**（企业版） | 多语言文案（手动）+ 可选自动翻译（默认关） |
| Version History | **Pro ⚡** | 本地版本历史：快照、预览、恢复 |
| Comments | **Pro Team ⚡** | 本地步骤批注/备注（单人形态） |
| Delete | 所有用户 | 软删除进回收站，可恢复/彻底删除 |

### 2.2 截图二：导出面板（截图实证）

三个页签 `Share / Embed / Export`，当前在 `Export`，提示 “View in other formats. These options do not automatically update.”（导出物是快照，不随源文档更新）。选项：

| 导出格式 | Scribe 标记 | 右侧按钮 | 备注文案 |
|---|---|---|---|
| Export to PDF | **Pro ⚡** | Preview | — |
| Export to HTML | **Pro ⚡** | Export | Works well with Microsoft Word, Google Docs and other apps. |
| Export to Markdown | **Pro ⚡** | Export | Works well with Notion, GitHub and other apps. |
| Export to Microsoft Word | **Pro ⚡** | Export | — |

用户补充要求：「可以本地保存为 html，word，pdf，不用在线分享」。因此 `Share / Embed` 不做；`Export` 全部做成**本地生成并下载**，不经过服务器。

### 2.3 Chrome Web Store 公开信息（编写时可访问）

商店页可访问（扩展版本 104.42.1，2026-12-16 更新），定位为 AI 文档 / SOP 工具，主打「录制工作流 → 生成文档 → 分享/嵌入/AI 消费」，安装体积约 1.93MiB。其大量卖点（团队知识库、AI agents、流程分析）都是云服务能力，不在本地插件范围内；本条仅作背景，不作为功能清单来源。

---

## 3. 范围与功能全景

```
┌─────────────────────────── 录制（Capture） ───────────────────────────┐
│ 开始/暂停/继续/停止 · 撤销上一步 · 快捷键 · 多标签页 · SPA 路由         │
│ 点击/双击 · 输入 · 下拉选择 · 勾选 · Enter/Tab/Esc/组合键 · 滚动(可关)  │
│ 自动截图(动作发生前) · 自动聚焦框 · 自动步骤文案 · 隐私脱敏             │
└───────────────────────────────────────────────────────────────────────┘
                                   │ 实时写入 IndexedDB
                                   ▼
┌─────────────────────────── 编辑（Editor） ────────────────────────────┐
│ 标题/描述/作者/封面/Logo/主题色 · 步骤文案富文本 · 增删/复制/排序/合并  │
│ 截图：放大镜聚焦(+/-)、还原、裁剪 · 标注：模糊/马赛克/高亮框/聚光/箭头/文字/序号 │
│ 重新截屏/替换图片 · 手动插入步骤 · 撤销/重做(≥100步) · 自动保存 · 预览  │
└───────────────────────────────────────────────────────────────────────┘
        │                        │                          │
        ▼                        ▼                          ▼
┌─ 导出(Export) ─┐   ┌─ 本地库与 Pro 对标 ─┐   ┌─ 设置/数据(Setting) ─┐
│ HTML 单文件    │   │ 文件夹/Move to      │   │ 中英文界面 i18n       │
│ Word .docx     │   │ Duplicate/回收站    │   │ 脱敏规则/排除选择器   │
│ Markdown zip   │   │ Version History     │   │ 录制选项(滚动/截图质量)│
│ PDF(打印管线)  │   │ Add to Page(合集)   │   │ 可选 LLM(翻译/润色)   │
│ 预览           │   │ 收藏/步骤备注/翻译  │   │ 全库备份/恢复/用量    │
└────────────────┘   └─────────────────────┘   └───────────────────────┘
```

裁剪原则：

- **P0 = 必须**：对标截图中的全部 Pro 项 + 用户明确的三格式导出 + 录制/编辑核心。
- **P1 = 应有**：企业版/团队版截图项的本地等价物（翻译、批注）与体验必需项。
- **P2 = 可选增强**：AI 润色、自动翻译接入、PDF 一键直下等。
- **不做**：见 1.3。

---

## 4. Pro 功能对标矩阵（核心交付依据）

| # | Scribe 能力（来源） | 本地实现方式 | 优先级 | 验证方式 |
|---|---|---|---|---|
| 1 | 录制操作→步骤+截图（核心） | 内容脚本采集动作，后台截图，见第 6 章 | P0 | E2E：夹具页录制全部动作类型 |
| 2 | 自动步骤描述（核心） | 本地规则模板引擎（6.4），可手工改写 | P0 | 单测：各动作×中英文模板×兜底 |
| 3 | 截图聚焦放大 +/−（截图一左下方放大镜控件） | 非破坏性 `view.crop`+`zoomLevel`，编辑器 +/− 调节、还原全图 | P0 | 单测几何 + E2E 交互 |
| 4 | 敏感信息模糊/打码（核心） | 密码永不上报；手动 blur/mosaic 标注；可配置自动脱敏 | P0 | 单测 + E2E 检查 DB/导出无明文密码 |
| 5 | **Add to Page**（Pro） | `GuidePage` 集合：标题/描述 + 有序指南列表，本地预览与导出合集 | P0 | 单测存储 + E2E 添加/移除/排序 |
| 6 | **Duplicate** | 复制指南 JSON，Blob 内容寻址复用，标题加「(副本)」 | P0 | 单测 + E2E：改副本不影响原文 |
| 7 | **Move to** | `Folder` 文件夹，库侧栏「移到…」 | P0 | 单测 + E2E |
| 8 | **Version History**（Pro） | 本地快照（自动+手动+恢复前）、预览、恢复、保留策略、GC | P0 | 单测：快照/恢复/清理/GC；E2E 恢复后内容回滚 |
| 9 | **Export to PDF**（Pro） | 确定性打印渲染页 + 系统「另存为 PDF」 | P0 | E2E 用 CDP `Page.printToPDF` 同一管线验证合法 PDF |
| 10 | **Export to HTML**（Pro） | 自包含单文件：内联 CSS + base64 图片，无脚本/外链，样式适配 Word/Google Docs 粘贴 | P0 | 快照测试 + 断言无外链资源 + XSS 转义测试 |
| 11 | **Export to Markdown**（Pro） | zip：`指南名.md` + `images/step-XX.webp` 相对路径，适配 Notion/GitHub/Typora | P0 | 快照测试 + 解压校验图片存在 |
| 12 | **Export to Microsoft Word**（Pro） | `docx` 库生成真正 OOXML `.docx`（含中文字体） | P0 | 单测解压校验 `document.xml`/媒体数；人工用 Word/WPS 打开抽检 |
| 13 | 导出预览 Preview | 编辑器同名渲染器的只读预览弹窗 | P0 | E2E |
| 14 | 收藏（截图一顶部书签图标） | 指南 `favorite` 标记与库筛选 | P0 | 单测 + E2E |
| 15 | 回收站（Delete 的安全落地） | 软删除 `deletedAt`、恢复、彻底删除（连带 GC Blob） | P0 | 单测 + E2E |
| 16 | **Translate**（Ent） | 步骤/标题/描述多语言字段；手动切换/编辑语言版本；自动翻译为 BYO-LLM 可选（默认关，断网不影响） | P1 | 单测多语言存储与导出语言切换；自动翻译 Mock 测试 |
| 17 | **Comments**（Pro Team） | 每步本地「备注/批注」：单人编辑，导出可选是否包含 | P1 | 单测 + E2E |
| 18 | AI 星芒 / 自动标题 | 本地启发式：标题取首个动作或页面标题；LLM 润色默认关 | P2 | Mock 测试 |
| 19 | 分析/趋势图、Share、Embed、链接 | **不做**（在线能力）；以本地导出替代分享 | — | — |

> 结论：截图里带 Pro 徽标的项（Add to Page、Version History、PDF/HTML/Markdown/Word 导出）全部 P0；Ent 的 Translate 与 Team 的 Comments 以本地单人形态提供（P1）；分享/嵌入/分析一律去掉。

---

## 5. 技术选型

### 5.1 编写时环境实测

| 项 | 实测值 | 说明 |
|---|---|---|
| 日期 | 2026-12-18 (+0800) | 会话环境 |
| Node | v26.10.0 | 满足主流构建工具要求（>=20） |
| npm | 11.19.1 | — |
| git | 2.55.0.windows.5 | 全局已配置用户名/邮箱 |
| 工作目录 | `C:\data\code\myscribe` | **空目录，尚不是 git 仓库，无远端**（待确认托管地址后初始化/推送） |
| Chrome 版本 | 本会话未核实 | 实现第一步确认；目标 Chrome/Edge ≥ 120 |

### 5.2 选型结论

| 层 | 选择 | 理由 |
|---|---|---|
| 扩展底座 | **Manifest V3** + **WXT**（`wxt` + `@wxt-dev/module-vue`） | MV3 优先；约定式入口生成 manifest / content script / 多页面；产出可直接加载的 dist 与 zip；黑盒少易排查 |
| 语言 | TypeScript（strict） | 数据模型、导出器、几何计算需要类型保障 |
| UI | Vue 3 + Pinia | 编辑器/库为复杂响应式 UI；与本机既有项目技术栈一致，易维护（React 亦可替换，不影响整体架构） |
| 本地存储 | IndexedDB（Dexie 封装）；`chrome.storage.local` 存设置，`chrome.storage.session` 存会话瞬时态 | 截图二进制与文档进扩展源 IndexedDB，事务可靠、容量大；`unlimitedStorage` 免配额焦虑 |
| 图像处理 | 浏览器原生 `createImageBitmap` + `OffscreenCanvas`（SW 与页面均可用） | 不引第三方图像库；截图编码、聚焦烘焙、标注渲染、导出烘焙共用一套代码 |
| 导出 | HTML：模板 + 内联（HTML 不依赖库）；Markdown：手写 + JSZip；DOCX：`docx`；PDF：Chromium 打印管线（见第 9 章） | 零服务端、零外链 |
| 测试 | Vitest + @vue/test-utils + fake-indexeddb；Playwright 加载未打包扩展 | 单测覆盖纯逻辑/存储/导出；E2E 真扩展跑录制→编辑→导出闭环 |
| 运行期原则 | 依赖全部打包；**零 CDN、零远程脚本、零遥测**；满足 MV3 CSP `script-src 'self'` | 离线可用与隐私承诺 |

### 5.3 目录结构（规划）

```
myscribe/
├─ docs/                             设计文档（本文件等）
├─ agent_doc/sessions/               会话总结（YYYY-MM-DD-主题.md）
├─ wxt.config.ts  package.json  tsconfig.json  vitest.config.ts  playwright.config.ts
├─ entrypoints/
│  ├─ background.ts                  后台 Service Worker：会话编排、截图、导航监听、脚本动态注册
│  ├─ recorder.content.ts            录制内容脚本（仅录制期间动态注册）
│  ├─ sidepanel/                     录制控制台（Chrome 侧边栏，不在截图内）：暂停/继续/撤销上一步/步数/停止
│  ├─ popup/                         弹出面板：开始/停止、最近指南、打开库/设置
│  ├─ library/                       库仪表盘：卡片、搜索、文件夹、收藏、回收站、Pages、设置、数据管理
│  ├─ editor/                        编辑器（标题/步骤流/属性面板/版本历史/预览/导出）
│  └─ export/                        打印/预览渲染页（PDF 与预览复用）
├─ src/
│  ├─ core/                          types.ts · geometry.ts · selectors.ts · describe.ts · redact.ts
│  ├─ storage/                       db.ts(Dexie) · blobs.ts · guides.ts · versions.ts · pages.ts · folders.ts · backup.ts · gc.ts
│  ├─ capture/                       queue.ts(节流合并) · screenshot.ts · step-builder.ts
│  ├─ render/                        bake.ts(原始图→聚焦+标注→成品图) · draw.ts · sanitize.ts
│  ├─ export/                        html.ts · markdown.ts · docx.ts · pdf.ts · filename.ts
│  ├─ i18n/                          zh-CN 默认，en 预留
│  └─ ui/                            共享组件（图标、按钮、模态、编辑器组件）
└─ tests/  unit/  e2e/  fixtures/    夹具站点（普通页、SPA、Shadow DOM、表单页）
```

---

## 6. 总体架构与录制内核

### 6.1 组件职责

```mermaid
flowchart LR
  subgraph Tab["网页标签页（被测站点）"]
    CS["recorder.content.ts<br/>事件采集 + 元素解析<br/>（仅录制期间注入）"]
  end
  subgraph Chrome["Chromium"]
    SP["Side Panel 控制台<br/>暂停/继续/撤销/停止"]
    POP["Popup"]
    NAV["webNavigation / tabs 事件"]
  end
  subgraph Ext["扩展"]
    BG["background.ts (SW)<br/>会话状态机 · 截图管线 · 队列"]
    LIB["library 页"]
    ED["editor 页"]
    EX["export 页"]
  end
  IDB[("IndexedDB<br/>guides / versions / pages<br/>folders / blobs(内容寻址)")]
  DOWN["本地文件<br/>.html .docx .md/.zip .pdf"]

  CS -- "runtime.sendMessage 动作草稿" --> BG
  BG -- "tabs.captureVisibleTab" --> Chrome
  NAV --> BG
  SP <--> BG
  POP <--> BG
  BG -- "写入步骤/截图" --> IDB
  SP & POP & LIB & ED <--> IDB
  ED --> EX
  EX --> DOWN
  ED --> DOWN
  LIB --> DOWN
```

关键点：

- **Service Worker 不依赖长驻内存**：录制会话状态写 `chrome.storage.session` 与 IndexedDB；任何内容脚本消息都会唤醒 SW 并幂等处理，避免 MV3 30 秒空闲回收导致录制中断。
- **录制控制台放在 Chrome Side Panel**（`chrome.sidePanel`，Chrome ≥114）。它属于浏览器外壳、不在标签页视口内，`captureVisibleTab` 截图**不会拍到录制控件**，无需截屏前隐藏/恢复页面内浮层，没有闪烁与竞态。低版本回退为 Popup + 全局快捷键 + 工具栏徽标（红点 REC / 步数）。
- 内容脚本不常驻：点击「开始录制」时用 `chrome.permissions.request` 申请主机权限，成功后 `chrome.scripting.registerContentScripts` 动态注册（`runAt: document_start`, `allFrames: true`, `persistAcrossSessions: false`）；停止时注销。平时不向任何网页注入脚本。
- 图片二进制存 IndexedDB Blob（内容寻址 sha256 去重），指南 JSON 与图片分离；版本快照与复制只增 JSON，不重复存图。

### 6.2 Manifest 权限草案（最小集）

```jsonc
{
  "manifest_version": 3,
  "permissions": ["storage", "unlimitedStorage", "scripting", "tabs", "webNavigation", "sidePanel", "activeTab"],
  "optional_host_permissions": ["http://*/*", "https://*/*"],
  "commands": {
    "toggle-pause":   { "suggested_key": { "default": "Alt+Shift+P" }, "description": "暂停/继续录制" },
    "undo-last-step": { "suggested_key": { "default": "Alt+Shift+Z" }, "description": "撤销上一步" },
    "stop-recording": { "suggested_key": { "default": "Alt+Shift+S" }, "description": "停止并保存" }
  },
  "content_security_policy": { "extension_pages": "script-src 'self'; object-src 'self'" }
}
```

不申请：`debugger`（会显示调试提示条）、`cookies`、`history`、`webRequest`、`downloads`（扩展页 `<a download>` 即可触发下载）、`clipboardRead`。文件读取仅限用户主动选择的导入文件。

### 6.3 录制时序（一次点击）

```mermaid
sequenceDiagram
  participant U as 用户
  participant C as recorder.content
  participant B as background(SW)
  participant T as chrome.tabs
  participant D as IndexedDB
  U->>C: pointerdown（捕获阶段，目标可用）
  C->>C: composedPath() 取真实目标 → 解析元素元数据 → 隐私判定
  C->>B: ACTION_EVENT {draft, clientRect, dpr, viewport, url, title, tabId, windowId, seq}
  Note over C: 不阻止默认行为，事件继续交给页面
  B->>B: 进入截图队列（≤2 次/秒，见 6.6）
  B->>T: captureVisibleTab(windowId, {format:'png'})
  T-->>B: dataURL（动作前的当前帧）
  B->>B: OffscreenCanvas → WebP(q0.8) → sha256 → 计算 focusRect
  B->>D: 事务：put blob（按 hash 去重）+ append step
  B-->>SP: 广播步数/缩略图
  U->>C: click → 页面正常响应（可能开始跳转）
```

- **点击/按键在 `pointerdown`/`keydown` 触发截屏**，早于页面默认行为（链接跳转、表单提交在 `click`/`mouseup`/提交时发生），拿到「动作发生前的页面」；下一个动作的截图自然展示结果页。
- `input`（文本）在值稳定后（`change`/失焦/回车，防抖 300ms）生成一步；`select`/checkbox/radio 在 `change` 生成；滚动停止 500ms 后合并为一步（可关）。
- 同一元素 1.5s 内连续输入合并更新为上一步；同一元素 600ms 内重复点击合并为「连续点击/双击」。

### 6.4 元素解析与步骤文案生成（离线规则引擎）

选择器只记录元数据、用于排除规则与聚焦提示，不做自动回放。定位优先级：

1. 显式稳定属性：`data-testid` / `data-test` / `data-cy` / `data-qa`；
2. `id`（排除含随机长数字/哈希、长度 > 40 的动态 id）；
3. 表单控件：`name` + 所属 `form`；关联 `<label for>` / `aria-labelledby`；
4. 语义角色 + 可访问名：`role`、`aria-label`、`alt`、`title`、可见文本（截断 40 字）；
5. 兜底：CSS 路径（`nth-of-type`，最多 6 级）。

文案模板（可编辑，zh-CN 默认；英文模板同步提供）：

| 动作 | 触发信号 | 文案模板示例 |
|---|---|---|
| 点击链接 | `a[href]` / `role=link` | 点击「能力」链接 |
| 点击按钮 | `button` / `role=button` / `input[type=submit|button]` | 点击「保存」按钮 |
| 点击选项卡/菜单项 | `role=tab|menuitem|option` | 点击「概览」选项卡 |
| 勾选 | checkbox/radio/switch，含前后状态 | 勾选「启用通知」 / 取消勾选「启用通知」 |
| 文本输入 | text/email/search/textarea/contenteditable | 在「用户名」中输入「张三」；空→清空「用户名」 |
| 密码输入 | `input[type=password]` | 在「密码」中输入密码（**永不记录值、长度**） |
| 下拉选择 | `<select>` / `role=combobox` 可选时 | 在「城市」下拉框中选择「杭州」 |
| 按键 | Enter/Tab/Esc | 按下 Enter 键 |
| 组合键 | 含 Ctrl/Alt/Meta | 按下 Ctrl+S（不捕获普通字符以免噪声） |
| 滚动 | 滚动停止后 | 向下滚动页面 / 滚动到页面底部 |
| 路由跳转 | `onHistoryStateUpdated` 且 1.5s 内无动作步骤 | 跳转到「数据资源管理」页面 |
| 手动步骤 | 编辑器插入 | （手动步骤，请输入说明） |
| 兜底 | 无任何语义名（图标按钮、canvas 应用） | 点击页面区域（约 x, y），并截聚焦框供人工改写 |

`describe` 为纯函数（ElementInfo + 动作 → `{caption, confidence}`），表驱动单测；低置信度时步骤带 `needs-review` 标记，编辑器显示「请确认文案」提示。

### 6.5 截图管线与图像模型

- `captureVisibleTab` 返回 PNG dataURL；SW 内 `createImageBitmap` → `OffscreenCanvas` → `convertToBlob({type:'image/webp', quality:0.8})`；原始 PNG 不落盘。
- 仅截**可见视口**（浏览器 UI、跨屏部分、视口外内容不含）。每步保存：原图 Blob（内容寻址去重）+ 像素尺寸 + 目标元素外接框 + `dpr`。
- 默认 `view.crop` = 目标框向四周外扩（默认 160 CSS px，按视口比例自适应）并夹取在图像内；过小取最小 480×300，过大最多 90% 视口。用户 +/− 只改 `view.crop`/`zoomLevel`，不破坏原图（见 7.3）。
- **脱敏**：密码值从不进队列；`autocomplete` 为 `current-password|new-password|cc-number|cc-csc` 同密码处理；可配置文本模式（18 位身份证、银行卡 16–19 位、手机号）命中即把输入值替换为 `••••••` 并自动加 `blur` 标注（该自动规则默认只对「输入值」开启，对页面既有文字默认关闭，避免误伤）；元素带 `data-myscribe-ignore` 或命中排除选择器则整步忽略。

### 6.6 节流、合并与可靠性

Chrome 对 `captureVisibleTab` 的限制是**每秒最多 2 次**（`MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND = 2`）。截图队列策略：

1. 每个动作请求携带 `seq` 与客户端时间戳；队列串行出队，滑动窗口保证任意 1s 内 ≤2 次调用；
2. 超频时：「输入/滚动」类可合并步骤并入队列尾部更新；「点击/按键」类不丢弃，延迟补拍，并在步骤标记 `captureLagMs`（>400ms 记 warn 日志，编辑器提示「重新截屏」）；
3. 截图失败（受限页面、窗口失焦、权限撤回）：步骤仍以文本+元素框存在，`image` 为空，UI 显示占位并可「重新截屏/上传替换」；
4. 不可录制页面（`chrome://`、`edge://`、Chrome Web Store、扩展页、内置 PDF 查看器、未授权隐身窗口）：Side Panel 显示「当前页面不可录制，已自动暂停采集」，切回普通页面自动恢复，会话不中断；
5. 多标签页/多窗口：会话绑定起始 `windowId`；其他标签产生的事件自带 `tabId/windowId`，截图使用事件来源窗口的活跃标签；切换标签本身不产生步骤，仅更新下一步的 `page.url/title`；
6. Shadow DOM：`event.composedPath()[0]` 取真实内部元素；open shadow root 继续解析标签文本，closed 退回宿主；
7. SPA：`webNavigation.onHistoryStateUpdated` + `onCommitted`；hash 变化 300ms 防抖；URL/标题变更后若 1.5s 内已有动作步骤则不另建「跳转」步骤；
8. 跨域 iframe：内容脚本 `allFrames:true` 注入；子框架把坐标与 `frameId` 上报，顶层脚本通过 `postMessage` 与各 iframe 关联（`event.source === iframe.contentWindow` 支持跨域比较），逐层累加 `iframe.getBoundingClientRect()` + `clientLeft/clientTop` 得视口坐标。**排在 M5（P1）**，v1 先保证顶层文档与同源 iframe。

### 6.7 已知限制（写入用户文档）

- 超快动作或脚本触发的程序化点击（无 `isTrusted` 的事件不录）可能拍不到动作前帧或根本无事件；人工操作一般不受影响。可选实验项：`chrome.debugger` + CDP 截图更快但会显示调试提示条，默认不做。
- 输入法组合输入（IME）按 `compositionend` 后最终值记录；富文本编辑器（contenteditable、在线文档）无法稳定取「本次输入片段」时只记「在编辑区输入」+ 聚焦截图，文案可改。
- 纯 Canvas/WebGL 应用无 DOM 语义，退化为坐标步骤。
- `captureVisibleTab` 在窗口最小化/被其他窗口完全遮挡时可能失败或拍到旧帧，此时建议保持窗口可见。

---

## 7. 编辑器功能规格

### 7.1 布局

```
┌ 顶栏：← 返回库 | 标题(可编辑) | 保存状态(已保存 10:32) | ↶ ↷ | 预览 | 版本历史 | 导出 | ⋯(收藏/复制/移动/添加到页面/翻译/删除) ┐
├──────────────┬─────────────────────────────────────────────┬──────────────────────────────┤
│ 左侧：文档信息│ 中间：步骤流（纵向卡片，Scribe 风格）           │ 右侧：属性/工具面板（按选择切换）│
│ 封面/描述/作者│ ┌ ① [截图，聚焦框+标注，右下角 + / − 放大镜]   │ 步骤文案(富文本：粗体/斜体/链接)│
│ Logo/主题色   │ │  点击「保存」按钮     ⋮(上移/下移/复制/删除/  │ 动作类型(可改)                  │
│ 显示序号开关  │ │                       前后插入/重新截屏/备注)  │ 截图工具：聚焦 +/−、模糊、马赛克│
│ 步骤导航      │ └                                            │ 高亮框、聚光、箭头、文字、序号   │
│              │ ┌ ② …                                         │ 标注列表(删除/清空)              │
│              │ └                                             │ 备注/批注(本地)                  │
│              │ ＋ 在末尾添加步骤（手动）                      │ 多语言：默认语言 + 添加语言      │
└──────────────┴─────────────────────────────────────────────┴──────────────────────────────┘
```

图片区交互：悬停显示右下角放大镜 `+` / `−`（与截图一一致）；点选工具后在图上拖拽绘制标注；选中标注可拖动/缩放/删除（Delete 键）；所有图像操作都在「原图 + 非破坏参数」上修改，显示与导出时实时烘焙。

### 7.2 指南级操作（对应截图一）

| 操作 | 行为细节 |
|---|---|
| 编辑标题/描述/作者 | 顶栏标题直接编辑；描述多行纯文本；作者默认系统用户名，可留空 |
| 封面 | 默认取第 1 步全图；可上传或选择任一步截图；封面单独存储 |
| 品牌 | 主题色（预设色 + 取色器）、Logo 上传（≤512KB）、是否显示「由 MyScribe 本地导出」页脚（可关） |
| 复制 Duplicate | 深拷贝指南与新 ID，步骤 ID 重生成，Blob 复用；标题追加「(副本)」；toast 提供「打开副本」 |
| 移动到 Move to | 下拉选文件夹（含「未分类」与「新建文件夹…」） |
| 添加到页面 Add to Page | 选择已有 Page 或新建；可调整在页面中的顺序；Page 可预览并导出合集 HTML/PDF |
| 翻译 Translate | 「语言版本」：默认语言 + 任意新增语言；标题/描述/每步有对应语言文案，缺失回退默认语言；「自动翻译」仅在设置里配置了 LLM 后可用（默认禁用，BYO-LLM） |
| 版本历史 Version History | 见 7.5 |
| 删除 | 软删除 → 回收站；回收站可恢复或彻底删除（连带清理无引用 Blob） |
| 收藏 | 顶栏星标，库中可筛选 |

### 7.3 步骤级操作

| 类别 | 操作 | 规格 |
|---|---|---|
| 结构 | 上移/下移/拖拽排序 | 序号自动重排；拖拽用指针事件，键盘可达（Alt+↑/↓） |
| 结构 | 删除 / 复制步骤 | 复制步骤新 ID、复用 Blob 与标注 |
| 结构 | 在下方插入手动步骤 | 文案为空时提示输入；可上传图片作为该步截图 |
| 结构 | 合并下一步 | 保留当前图片、文案可编辑；用于去掉多余跳转步 |
| 文案 | 编辑（富文本） | 粗体/斜体/下划线/链接（仅 http/https）/行内代码；存储为受限 AST，导出时按 AST 渲染，防 XSS |
| 文案 | 重新生成 | 按规则引擎重算（覆盖前确认） |
| 截图 | 重新截屏 | 打开该步记录的原始 URL 并在 Side Panel 提供「替换第 N 步截图」：用户复现到该界面后点击即可覆盖原图，并重算默认聚焦框 |
| 截图 | 上传替换 | 接受 png/jpg/webp ≤10MB，写入 Blob，保留原聚焦框若仍在图内否则重置为全图 |
| 截图 | 聚焦放大 `+` / `−` | `view.zoomLevel` 连续 1.0–3.0：以目标框中心为锚放大/缩小可见裁剪窗口（裁剪尺寸 = 基准窗口 ÷ zoomLevel，并夹取在图像内）；缩到 1.0 即基准聚焦框，提供「显示全图」与「还原聚焦」；界面控件悬浮在图片右下（与截图一一致） |
| 截图 | 平移/裁剪 | 拖拽调整 `view.crop`；非破坏，随时还原 |
| 标注 | 模糊 / 马赛克 | 拖拽矩形；强度 3 档 / 粒度 3 档；用于账号、手机号、密钥 |
| 标注 | 高亮框 | 矩形描边 + 半透明填充，颜色/线宽可选 |
| 标注 | 聚光 | 压暗框外区域，突出目标 |
| 标注 | 箭头 | 起点→终点，颜色可选 |
| 标注 | 文字标注 | 图内文本标签（≤120 字），背景色/字号 |
| 标注 | 序号标记 | 可选在目标中心绘制当前步骤序号徽标，导出时随步骤号重排（`number` 类型在烘焙时注入，不存死数字） |
| 元数据 | 修改动作类型/图标 | click/input/select/toggle/key/scroll/navigate/manual 仅影响展示 |
| 备注 | 本地批注 | 每步自由文本（≤2000 字）；导出对话框可选「包含备注」 |

标注坐标统一为**原图像素坐标系**（CSS 坐标 × dpr 后取整），渲染时按 `view.crop` 平移缩放，保证放大聚焦后标注仍贴合。烘焙在导出时把标注绘制进像素（模糊/马赛克不可逆落在导出图上）；编辑器内保存时仍只存参数，可随时删除标注、撤销打码。

### 7.4 撤销/重做与自动保存

- 命令历史栈（≥100 步），覆盖结构/文案/标注/设置修改；Ctrl+Z / Ctrl+Shift+Z（Mac 用 ⌘）。拖拽连续过程合并为一条命令。
- 每次有效变更 800ms 防抖自动保存到 IndexedDB；顶栏显示「保存中… / 已保存 HH:mm / 保存失败(重试)」。`beforeunload`、`visibilitychange` 时同步 flush。
- 多标签保护：同一指南在两个标签页同时打开时，通过 `BroadcastChannel('guide:'+id)` 通知另一方「此指南已在其他地方更新，点击刷新」/只读提示，降低后写覆盖风险。

### 7.5 版本历史（Version History）规格

- **自动快照触发**：文档首次保存；连续变更 ≥10 次后空闲 2 分钟；导出前（先落快照）；恢复前必先对当前状态打 `pre-restore` 快照；录制停止入库时。
- **手动快照**：「保存当前版本」可填说明。
- **数据结构**：`Version { id, guideId, seq, createdAt, reason: 'auto'|'manual'|'pre-restore'|'restore', label?, snapshot }`，`snapshot` 是指南及步骤完整 JSON（不含图片二进制，仅 Blob 引用）。
- **保留策略（默认，可设置）**：手动版本永久；自动版本每条指南保留最近 30 个且不超过 30 天；`pre-restore` 永久。清理版本后运行 Blob GC（删除不被任何指南/版本/Page 封面引用的 Blob）。
- **恢复**：先建 `pre-restore` 快照 → 用目标快照覆盖当前指南并生成 `restore` 版本；后续版本不被销毁，可再次找回。
- **UI**：右侧抽屉时间线（时间、原因徽标、步骤数、说明）；点击只读预览整篇（复用只读渲染组件）；「恢复到此版本」二次确认；可删除手动版本。

### 7.6 本地库（Library）

- 卡片墙：封面、标题、步骤数、更新时间、收藏星标；搜索（标题/描述，大小写不敏感子串）；排序（最近修改/名称）；筛选（全部/收藏）；侧栏文件夹树（全部、未分类、各文件夹）+ 页面 Pages + 回收站 + 设置。
- 回收站：软删除列表、恢复、彻底删除（确认框）。
- 页面 Pages：新建/重命名/描述/添加指南/移除/排序/预览；导出合集 HTML（封面 + 目录 + 每篇指南完整内容）与 PDF；合集导出失败时定位到缺失指南提示（已删/已彻底删除）。
- 设置：录制选项（记录滚动、截图质量、记录快捷键、自动脱敏规则开关、排除选择器）、界面语言（zh-CN 默认；en 预留）、数据用量（`navigator.storage.estimate()` 与各表计数）、全库备份 `.myscribe.zip`（JSON + Blob）导出与导入（校验 schemaVersion；合并为新副本 / 替换两种模式需二次确认）、清空数据、可选 LLM 配置（Base URL / 模型 / API Key 仅存本地；默认关闭）。

---

## 8. 数据模型

```ts
type ID = string;                                   // nanoid(12)
interface Rect { x: number; y: number; w: number; h: number }   // 原图像素坐标

type ActionType = 'click' | 'input' | 'select' | 'toggle' | 'key' | 'scroll' | 'navigate' | 'manual';

type Span =
  | { t: 'text'; v: string }
  | { t: 'b' | 'i' | 'u' | 'code'; children: Span[] }
  | { t: 'a'; href: string; children: Span[] };     // href 仅允许 http/https
type Block = { kind: 'p' | 'h3'; spans: Span[] } | { kind: 'ul' | 'ol'; items: Span[][] };
interface TextNode { type: 'doc'; blocks: Block[] }

type Annotation =
  | { id: ID; type: 'blur';      rect: Rect; strength: 1 | 2 | 3 }
  | { id: ID; type: 'mosaic';    rect: Rect; cell: 8 | 16 | 24 }
  | { id: ID; type: 'rect';      rect: Rect; color: string; width: number }
  | { id: ID; type: 'spotlight'; rect: Rect; opacity: number }
  | { id: ID; type: 'arrow';     from: Pt; to: Pt; color: string }
  | { id: ID; type: 'text';      at: Pt; text: string; color: string; fontSize: number; bg?: string }
  | { id: ID; type: 'number';    at: Pt };          // 烘焙时取当前步骤号
interface Pt { x: number; y: number }

interface Step {
  id: ID;
  action: ActionType;
  createdAt: number;
  caption: TextNode;                                // 默认语言文案
  lang: string;                                     // caption 语言，默认 'zh-CN'
  translations?: Record<string, TextNode>;
  note?: string;
  page: { url: string; title: string };
  target?: {
    selector: string; selectorKind: 'testid'|'id'|'name'|'role-text'|'css-path';
    tag: string; role?: string; name?: string; rect: Rect;
  };
  meta: {
    inputType?: string; redacted?: boolean; keyCombo?: string;
    scrollDir?: 'up'|'down'|'top'|'bottom'; toggled?: 'on'|'off'|'unknown';
    framePath?: string[]; captureLagMs?: number;
  };
  image: { blobId: string; width: number; height: number } | null;   // null = 无截图占位
  view: { crop: Rect; zoomLevel: number };          // 基准聚焦裁剪 + 放大倍率
  annotations: Annotation[];
  status?: 'needs-review';
}

interface Guide {
  id: ID; schemaVersion: 1;
  title: string; description: string; author: string; lang: string;
  translations?: Record<string, { title?: string; description?: string }>;
  createdAt: number; updatedAt: number;
  folderId: ID | null; favorite: boolean; deletedAt: number | null;
  theme: { accentColor: string; logoBlobId?: string; coverBlobId?: string; showNumbers: boolean; showFooter: boolean };
  steps: Step[];                                    // 内嵌，单文档整存
  versionSeq: number;
}

interface Folder  { id: ID; name: string; order: number; createdAt: number }
interface GuidePage { id: ID; title: string; description: string; guideIds: ID[]; createdAt: number; updatedAt: number }
type VersionReason = 'auto' | 'manual' | 'pre-restore' | 'restore';
interface Version { id: ID; guideId: ID; seq: number; createdAt: number; reason: VersionReason; label?: string;
                    snapshot: Omit<Guide, 'versionSeq'> }
interface BlobRecord { id: string;                      // sha256 hex，内容寻址天然去重
                       mime: 'image/webp' | 'image/png' | 'image/jpeg'; size: number; width?: number; height?: number;
                       blob: Blob; createdAt: number }
interface RecordingSession { sessionId: ID; guideId: ID; active: boolean; paused: boolean;
                             windowId: number; tabId: number; startedAt: number; lastSeq: number; stepCount: number }

```

Dexie 表（`myscribe` 库，version 1）：

| 表 | 主键 | 索引 | 说明 |
|---|---|---|---|
| `guides` | id | updatedAt, folderId, favorite, deletedAt | 指南（含步骤 JSON） |
| `versions` | id | `[guideId+createdAt]`, guideId, reason | 版本快照 |
| `pages` | id | updatedAt | GuidePage |
| `folders` | id | order | 文件夹 |
| `blobs` | id(sha256) | createdAt | 图片二进制 |
| `settings` | key | — | 也可用 `chrome.storage.local`，二选一并统一在 `storage/settings.ts` |

备份格式 `.myscribe.zip`：`manifest.json {schemaVersion, exportedAt, appVersion}` + `data/{guides,versions,pages,folders,blobs}.json` + `blobs/<sha256>.<ext>`。

---

## 9. 本地导出设计（用户重点）

### 9.1 共同管线

```
当前指南(自动保存 flush) → 可选先落版本快照 → 导出选项（语言/图片质量/含备注/含序号）
   → 对每一步：bakeStepImage() 取成品位图（裁剪 = view.crop/zoomLevel → 画标注：spotlight → rect/mosaic/blur → arrow/text/number）
   → 渲染器（HTML / Markdown / DOCX / PDF 共用同一份「归一化 ExportModel」）
   → 生成文件 Blob → <a download> 保存到默认下载目录（文件名：安全化标题-YYYYMMDD-HHmm.ext）
   → 记录一条导出历史（仅参数与时间，不存历史文件）
```

- **导出是快照**：与 Scribe 面板提示一致，后续编辑不会改变已下载文件；预览每次都从当前保存内容重新生成。
- 导出器是纯函数：`buildExportModel(guide, options, imageResolver)` → 各格式 `render(model)`，便于单测与快照对比。
- 导出语言：默认跟随指南 `lang`；目标语言缺标题/文案时回退默认语言并标记。
- 大图处理：导出默认每张成品图长边 ≤1600px、WebP（DOCX/PDF 用 PNG 或 JPEG 高质量）；100 步指南的内存与耗时在 E2E 中压测（目标 <15s，峰值 <400MB）。
- 文件名清洗：去除 `\/:*?"<>|` 与控制字符，长度 ≤80，避免 Windows 保留名（CON/PRN 等）。

### 9.2 HTML（Export to HTML）

- 单文件 `.html`：`<style>` 内联，图片 `data:image/webp;base64,...`；**无 `<script>`、无外链字体/样式/图片**，离线双击可看。
- 结构：封面区（标题、描述、作者、日期、步数）→ 目录（可关）→ 逐步 `<section>`（序号徽标 + 文案 + 图片 + 可选备注）→ 页脚。
- 响应式（宽屏两栏、窄屏单栏），`@media print` 内置避免图片被分页截断。
- 为「粘贴进 Word / Google Docs」友好：使用语义标签、不依赖 CSS 背景图承载内容；**P1 另增「复制到剪贴板（Word 兼容 HTML）」**。
- 所有用户文本 HTML 转义；链接仅 `http(s)`；主题色来自用户配置但不拼接未校验 CSS。

### 9.3 Markdown（Export to Markdown）

- 产出 `.zip`：`<标题>.md` + `images/step-01.webp`…（相对路径 `images/step-01.webp`），避免 base64 污染 Notion/GitHub 渲染。
- 结构：`# 标题`、`> 描述`、元信息行、`## 步骤`、每步 `### 1. 文案` + `![步骤 1](images/step-01.webp)` + 可选 `> 备注：…`。
- 文案 AST → Markdown：`**粗**`、`*斜*`、`<u>下划</u>`、行内代码用反引号包裹、`[text](url)`；特殊字符转义；多段以空行分隔。

### 9.4 Word（Export to Microsoft Word）

- 使用 `docx` 库生成真正 OOXML `.docx`（非 HTML 改名）。页面 A4、页边距 2cm；默认字体 `Microsoft YaHei`（中文）+ `Segoe UI`（西文），设置 `eastAsia` 字体，避免中文回退成宋体或乱码。
- 内容：标题（带主题色）、描述段、元信息（作者 · 日期 · 共 N 步）、每步：`Heading2`「1. 文案」+ 图片段（按可用宽度等比缩放，最大宽 16cm）+ 可选斜体备注。封面图放首段。
- 验证：单测用 JSZip 解包检查 `[Content_Types].xml`、`word/document.xml` 文本与 `word/media/*` 数量；集成环节人工用 Microsoft Word 与 WPS 各打开一次抽检（记录在会话总结）。

### 9.5 PDF（Export to PDF）

**背景事实**：MV3 扩展不能直接调用 `chrome.tabs.printToPDF`（`chrome.tabs` API 无此方法；Chromium 仅在 `chrome.debugger` 的 `Page.printToPDF` 或打印入口开放）。

**选定方案 A（零新增权限、单管线）**：扩展内 `export/index.html#print?guide=<id>` 打印渲染页（与预览/HTML 共用的打印样式）→ `window.print()` → Chromium 打印对话框选择「另存为 PDF」。

1. 编辑器点 PDF → 打开扩展标签页的打印渲染页（`?mode=pdf`），等待全部图片烘焙完成并显示进度；
2. 渲染完成后调用 `window.print()`；页面顶部提示条「目标选择『另存为 PDF』；如对话框未弹出请点此按钮」（自动打印可能被用户手势策略拦截，保留兜底按钮）；
3. 打印样式：A4 纵向、`break-inside: avoid`（步骤卡片不跨页断图）、隐藏工具栏、`<title>` 设为安全化指南标题（Chromium 默认 PDF 文件名取标题）。

**备选方案 B（P2，一键直下 .pdf）**：用户点「直接下载 PDF」时 `chrome.debugger.attach({tabId},'1.3')` → `Page.printToPDF({printBackground:true, paperWidth:8.27, paperHeight:11.69, marginTop:0.4, ...})` → base64 转 Blob 下载 → `detach`。代价：调试期间 Chrome 顶部显示「正在调试此浏览器」提示条，且新增 `debugger` 权限触发更严格商店审核。因此默认不启用，权限用 `optional_permissions` 由用户开启。

**为什么不选**：手写 PDF 库（中文字体嵌入体积大、分页排版质量差、维护第二套渲染）；服务端 Puppeteer（违背本地无服务端原则）。

**验证**：Playwright/CDP 对同一 `export/#print` 页调用 `Page.printToPDF`（同一 Chromium 打印引擎与 CSS），断言 `%PDF-` 头、页数 >0；真机人工导出一次核对分页。

### 9.6 导出抽屉

呼应截图二，但无 Share/Embed 页签：

```
导出（本地快照，不随文档自动更新）
格式： ( ) HTML 单文件（推荐，可直接打开，也便于粘贴到 Word/Google Docs）
       ( ) Word (.docx)   ( ) Markdown (.zip)   ( ) PDF（打印对话框另存为）
选项： 语言 [默认 zh-CN ▾]   图片质量 [标准 ▾]   [ ] 包含步骤序号   [x] 包含备注   [x] 包含封面/标题
[预览]  [导出到本地]
导出记录：最近 5 次（格式 · 时间 · 文件名）— 仅记录，不存历史文件
```

「预览」= 只读模态，用 HTML 导出结果放进 `<iframe sandbox>`（或单独 blob URL 标签页）；PDF 的预览即打开打印页但不弹打印对话框。

---

## 10. 安全与隐私设计

| 面 | 设计 |
|---|---|
| 数据落地 | 仅扩展源 IndexedDB 与用户指定下载目录；不读写网页自身存储、cookie、localStorage |
| 权限 | 永久权限最小集；主机权限按需 `optional_host_permissions`；停止录制注销内容脚本 |
| 密码/卡号 | 值、长度、掩码字符均不采集；`autocomplete` 敏感字段同规则；E2E 断言导出文件与 IndexedDB 整库搜索不到测试密码明文 |
| 自动脱敏 | 默认对输入值启用（身份证/银行卡/手机号/`type=password`）；可增删正则，正则运行限时/限长防 ReDoS |
| XSS | 编辑器文案只存白名单 AST；HTML 导出逐文本节点转义；链接 scheme 白名单；预览 iframe sandbox 且禁脚本；图片仅接受 image/* 且用 `createImageBitmap` 解码（不接受 SVG） |
| 导入安全 | 备份 zip 校验 manifest 版本；条目路径禁止 `..`/绝对路径（Zip Slip）；只解析白名单字段；Blob 校验大小与 mime |
| CSP | 扩展页 `script-src 'self'`；无 `eval`、无远程脚本、无内联事件处理器 |
| 内容脚本隔离 | 页面 DOM 解析只读；不向页面注入全局变量；不与页面共享 JS 上下文（MV3 isolated world） |
| 日志 | 控制台日志不含输入值/截图 base64；带 `[myscribe]` 前缀与 `sessionId/seq` 便于现场排障 |
| 可选 LLM | 默认关闭；仅在用户点「自动翻译/润色」时把步骤文案（不含截图、不含备注）发往用户填写的 Base URL；设置页显著提示 |

---

## 11. 里程碑与测试计划

### 11.1 里程碑（每项完成即独立提交并带测试）

| 里程碑 | 内容 | 主要产出 | 退出标准 |
|---|---|---|---|
| M0 | 脚手架与规范 | WXT+Vue+TS 工程、lint/format、Vitest/Playwright 配置、仓库初始化与首提交 | `npm run build` 产出可加载扩展；空测试通过 |
| M1 | 本地库与数据层 | Dexie schema、guides/folders/blobs/versions/pages CRUD、GC、备份导入导出纯逻辑 | 单测（fake-indexeddb）覆盖 CRUD/复制/移动/软删/恢复/GC/备份往返 |
| M2 | 录制内核 | 内容脚本采集、元素解析、文案引擎、SW 截图管线、队列节流、Side Panel 控制台、入口权限流程 | E2E：夹具页录点/填/选/勾/键/滚动/SPA → 步骤与截图正确、密码不落盘 |
| M3 | 编辑器 | 步骤流、富文本 AST、结构操作、撤销重做、自动保存、聚焦缩放视图与烘焙引擎、标注工具、封面主题 | 组件/单测 + E2E 编辑闭环；烘焙几何单测（缩放/裁剪/标注坐标） |
| M4 | Pro 对标与导出 | Add to Page、Duplicate、Move to、Version History、收藏/回收站、四格式导出与预览、翻译语言版本、备注 | 导出器单测 + E2E 离线导出四格式（含 CDP printToPDF）；Word/WPS 人工抽检 |
| M5 | 打磨（P1/P2） | 跨域 iframe 坐标、关闭/重开页面恢复录制、导出历史、剪贴板复制、可选 LLM Mock、英文界面 | 对应测试；性能压测（100 步） |

依赖关系：M1 ← M2 ← M3 ← M4；M0 先行。M5 各项彼此独立可按需取用。

### 11.2 测试策略

- **单元测试（Vitest）**：`geometry`（focusRect、zoom 锚点裁剪、iframe 偏移累加）、`describe`（表驱动全动作 × 中英文 × 兜底 × 敏感字段）、`redact`（身份证/银行卡/手机号/密码，误伤用例）、`queue`（假时钟验证 ≤2 次/秒与合并）、`versions`（触发/保留/恢复/清理）、`gc`（可达性引用计数）、导出器（HTML 转义与无外链断言、MD 转义与 zip 清单、DOCX 解包结构）、`backup`（往返一致、zip slip/版本不符拒绝）。
- **组件测试（@vue/test-utils + happy-dom）**：步骤卡片、标注列表、导出对话框选项、版本时间线。
- **E2E（Playwright + 持久化 context 加载扩展）**：
  1. 夹具站点（本地静态服务 + 一个 hash/history 路由的 SPA 页）录制流程：点按钮、输入账号、输入密码、选下拉、勾选、回车、跳转 → 断言步骤数/文案/截图存在/DB 与步骤 JSON 无密码；
  2. 编辑器：改文案、上移/下移、删步、加手动步、放大 `+`、模糊标注、撤销/重做、自动保存后刷新仍在；
  3. 版本历史：两次编辑后恢复到第一版，内容回滚且 `pre-restore` 存在；
  4. Pro 项：Duplicate 后改标题原文不变；Move to 文件夹；Add to Page 后合集导出包含两篇；
  5. 导出：拦截 `download` 事件校验文件头/内容；PDF 用 CDP `Page.printToPDF`；离线（`context.setOffline`）下重复导出全部成功。
- **回归**：每次提交前 `npm run test`（vitest run）与 `npm run compile`（tsc --noEmit）；里程碑完成跑 E2E。
- **人工验收清单**：真实站点（如账号管理页）录制 10 步并导出；Word/WPS 打开 docx；Chrome 打印另存 PDF；断网使用。

### 11.3 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| `captureVisibleTab` 2 次/秒限制 | 快速操作截图滞后 | 队列节流 + 合并 + `captureLagMs` 提示 + 手动重新截屏 |
| SW 30 秒空闲回收 | 录制中断 | 状态外置 session/IDB；消息唤醒幂等 |
| MV3 拒绝 `eval`/远程脚本 | 依赖受限 | 全打包；不引 CDN/远程字体 |
| `window.print()` 被拦截 | PDF 对话框不弹 | 显式按钮兜底；备选 debugger 方案 |
| 中文字体在 DOCX/PDF | 乱码/回退字体 | docx 显式设置 eastAsia 字体；PDF 走 Chromium + 系统字体 |
| 不同站点 DOM 结构差异大 | 文案质量参差 | 多策略选择器 + 置信度标记 + 人工改写；兜底步骤可改 |
| IndexedDB 配额 / 浏览器清理 | 数据丢失 | `unlimitedStorage`；设置页显示用量；提醒定期备份；`navigator.storage.persist()` 申请持久化 |
| WXT/Playwright 版本漂移 | 构建/测试不稳 | `package.json` 锁定版本；CI 固定 Node 版本 |

---

## 12. 待确认事项（实现前需用户拍板，括号内为本方案默认选择）

1. **代码托管**：工作目录为空且非 git 仓库。是否在本机 `git init` 并按规范提交本地 commit？远端仓库地址（默认：先本地 `git init`，不推送，待提供远端）。
2. **PDF 产出方式**：默认方案 A（本地打印管线：零额外权限，用户点一次「另存为 PDF」），是否同时提供方案 B（实验性 `debugger` 一键直下，带提示条）？
3. **AI 能力范围**：默认不接任何在线 AI，仅可选 BYO-LLM（用户自填 Base URL/模型/Key）用于翻译与润色；是否接受？（若要求纯离线，则不提供该入口）
4. **界面语言**：默认中文（zh-CN），英文界面留到 M5。
5. **翻译范围**：手动多语言版本（P1）是否足够，还是必须第一版就带自动翻译调用？

---

## 附：文档与代码位置

- 本方案：`docs/2026-12-18-myscribe-design.md`
- 会话总结：`agent_doc/sessions/2026-12-18-myscribe-design.md`

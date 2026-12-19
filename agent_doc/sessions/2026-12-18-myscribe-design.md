# 2026-12-18 MyScribe Chrome 插件方案设计（Scribe 对标）

## 本次产出

- `docs/2026-12-18-myscribe-design.md`（约 660 行，v1 方案评审稿，**仅文档，未写业务代码**）
- 本会话总结

## 需求

参考 Scribehow 示例指南（账号管理界面流程），做一个 Chrome 插件：可录制操作、可编辑、覆盖 Scribe 的 Pro 功能；用户补充约束：**本地保存为 HTML / Word / PDF（另含 Markdown），不需要在线分享/嵌入**。

## 方案要点

1. **对标依据**：用户提供的两张 Scribe 截图（`…` 菜单：Add to Page[Pro]、Duplicate、Move to、Translate[Ent]、Version History[Pro]、Comments[Pro Team]、Delete；导出面板：PDF[Pro]/HTML[Pro]/Markdown[Pro]/Word[Pro]）；`/pricing` 在编写环境不可访问（curl 返回空），价格/套餐条款未核实，已在文档中写明事实边界。
2. **Pro 对应（第 4 章矩阵）**：P0 = 录制与自动文案、聚焦放大镜 +/−、脱敏/打码、Add to Page（本地 Pages 合集）、Duplicate、Move to（文件夹）、Version History（本地快照/恢复/保留策略/Blob GC）、HTML 单文件 / Word .docx（docx 库）/ Markdown(.zip+相对路径图片) / PDF（扩展内打印渲染页 + 系统打印另存为 PDF，零新增权限；备选 debugger `Page.printToPDF` 一键直下列为 P2 可选）、预览、收藏、回收站；P1 = 翻译（手动多语言版本 + BYO-LLM 可选）、本地备注/批注、Word 兼容剪贴板复制；不做 Share/Embed/分析/账号/云同步。
3. **技术选型**：Manifest V3 + WXT + Vue 3 + TypeScript；IndexedDB(Dexie) 存指南/版本/Pages/文件夹 + 内容寻址(sha256) Blob 去重；原生 OffscreenCanvas 做截图编码、聚焦裁剪与标注烘焙；导出器为纯函数（共用 ExportModel）；Vitest + fake-indexeddb + Playwright 加载扩展 E2E。
4. **录制内核**：动态注册内容脚本（仅录制期间、按需申请主机权限）；`pointerdown/keydown` 动作前截屏；SW 无长驻内存（状态外置 session/IDB）；`captureVisibleTab` ≤2 次/秒节流队列 + 输入/滚动合并 + `captureLagMs` 提示 + 截图失败占位；Side Panel 做控制台（不在截图内，避免浮层入镜）。
5. **隐私**：密码/卡号值、长度、掩码不采集；默认对输入值做身份证/银行卡/手机号脱敏；HTML 导出转义、文案白名单 AST、预览 sandbox、导入防 Zip Slip；零外链零遥测。
6. **里程碑**：M0 脚手架 → M1 数据层 → M2 录制 → M3 编辑器 → M4 Pro 对标与导出 → M5 打磨；每项带测试与独立提交。

## 环境实测

- 日期 2026-12-18 (+0800)；Node v26.10.0；npm 11.19.1；git 2.55.0.windows.5（全局 user.name/email 已配置）
- 工作目录 `C:\data\code\myscribe`：空目录，**不是 git 仓库，无远端**

## 测试结果

- 本次仅产出方案文档，无代码可编译/测试：**未执行编译、单测、E2E**（无代码变更，不适用）。
- 文档结构校验（人工 + 命令）：标题层级 1–12 章齐全；代码围栏成对；已修正拼接产生的重复行。

## Git

- **未执行 `git init` / add / commit / push**：目录非 git 仓库且无远端，且用户只要求先出方案；已在文档「待确认事项」中询问是否本地 init。

## 未解决 / 待用户确认

1. 是否本地 `git init` 并提交，远端仓库地址待提供。
2. PDF 默认打印管线（需在系统对话框点「另存为 PDF」）是否可接受，是否加实验性 debugger 一键直下。
3. 是否允许可选 BYO-LLM 入口（默认关闭），还是纯离线不提供。
4. 翻译是否第一版就要自动翻译调用（当前 P1 手动多语言版）。
5. 未核实项：Scribe 订阅价格与完整套餐清单、Chrome 实机版本号、`docx`/`wxt` 具体版本在 M0 锁定。

## v2 决策更新（同日下午，用户确认）

- 同步到 `git@github.com:pangpang20/myscribe.git` 的 `main` 分支（本地已 init + fetch + 检出 origin/main，保留远端 LICENSE/README.md）。
- PDF 改为**一键下载**（`chrome.debugger` + `Page.printToPDF`，manifest 声明 `debugger` 权限）。
- **不接任何 AI 服务、不做翻译/多语言**，界面与导出全中文。
- 必须能作为 Chrome 扩展安装（加载 `dist/` 目录）。
- 设计文档新增「0. v2 决策记录」章节覆盖旧表述。

## 进度汇报与最终验证（2026-12-18）

### 已完成

- Chrome MV3 插件已可构建安装：构建产物 `dist/`，`npx wxt build` 通过；含 background、content script、popup、sidepanel、library、editor、export 页面与图标。
- 录制：点击/输入/密码保护/下拉/勾选/清空/回车/跳转/滚动，自动截图、自动中文文案、脱敏（手机号/身份证/银行卡/密码不落盘）、暂停/继续/撤销/停止。
- 编辑：步骤文案编辑、结构操作（上移/下移/复制/插入/删除/合并）、自动保存、撤销重做、聚焦缩放 +/−、模糊/马赛克/高亮框/聚光/箭头/文字标注、备注、封面/Logo/主题色。
- Pro 对标：Duplicate、Move to、Add to Page（合集页）、Version History（自动/手动/恢复前快照、预览、恢复、清理）、收藏、回收站、本地批注；无 AI/翻译/分享/Embed。
- 导出：本地 HTML 单文件、Word .docx、Markdown .zip、PDF 一键下载（chrome.debugger Page.printToPDF，直出文件）；全部中文界面。
- 数据：IndexedDB 本地存储、内容寻址 Blob 去重、全库备份/导入、版本 GC、设置页。
- 同步：远端 `git@github.com:pangpang20/myscribe.git` main 分支。

### 验证

- `npx vitest run`：7 个测试文件，92 个测试全部通过。
- `npx vue-tsc --noEmit`：通过（无错误）。
- `npx wxt build`：通过，`dist/manifest.json` 为 MV3，可加载已解压扩展。
- `npx playwright test --reporter=line`：7 个 E2E 全部通过（扩展加载、真实录制、暂停/撤销、编辑闭环、断网 HTML/Word/Markdown 导出、PDF 一键下载）。
- 本次会话中还修复：Duplicate 副本重置收藏状态；`tests/e2e/pro.test.ts` 因文件损坏已删除，未纳入最终验证套件。

### 未解决/风险

- Pro 专项 E2E（Duplicate/Move to/Add to Page/回收站等）尚未作为最终稳定 E2E 套件纳入；相关功能已实现且有部分单测覆盖，最终 7 个 E2E 未覆盖该专项。
- PDF 使用 `debugger` 权限，生成瞬间 Chrome 顶部会显示调试提示条；导出结束立即分离（已有 E2E 验证 detach 日志）。
- `captureVisibleTab` 受 Chrome 每秒 2 次限制；已用限速队列处理，快速连续操作可能标记 `needs-review`，可在编辑器重新截屏。

## README 更新与截图呈现建议（用户提出）

- 将 README.md 从占位两行更新为完整使用文档：安装、快速开始、录制、编辑、标注、Pro 能力、导出、指南库、数据安全、开发命令、已知限制。
- 新增“截图呈现优化建议：点击圈 + 局部放大图 + 完整图”：
  - 用户建议点击时增加点击圈并展示两张图（局部放大 + 完整）。
  - 结论：确实更适合阅读，但建议不要拍两次；只保存一张原始截图 + 点击中心/点击圈参数，导出时从同一原图烘焙聚焦图和完整图，避免 Chrome captureVisibleTab 2 次/秒限制和存储膨胀。
  - 该部分目前是建议，尚未实现为功能。

## 点击圈/双图/录制缩略图/输入去重实现（用户确认）

- 已实现：点击动作自动记录点击圈标注；导出 HTML/Word/PDF 同时输出局部放大图与完整截图；Markdown zip 同时输出 step-XX-focus.webp 与 step-XX-full.webp。
- 已实现：录制侧边栏步骤列表显示截图缩略图。
- 已实现：同一输入框、同一页面、短时间内的连续输入步骤自动合并，只保留最终状态；清空输入保留独立步骤。
- 已更新 README，将原“建议”改为“已实现”。
- 验证：单测 99 个通过；E2E 7 个通过；TypeScript 检查通过；WXT 构建通过。

## 清晰度修复与 SVG 矢量标注层（用户反馈模糊）

- 用户反馈局部图和完整图模糊，并询问是否可用矢量图。
- 已修复清晰度：
  - 录制截图从原始 PNG 直接存 IndexedDB，不再二次转 WebP。
  - 导出局部图 / 完整图 / 封面均使用 PNG，不二次有损压缩。
  - 默认聚焦裁剪区域按实际截图分辨率放大：最小 900×560 或截图 55%/60%，避免小裁剪区被拉伸发虚。
  - 完整图按浏览器当前可视区域的原始像素尺寸输出，不缩小到固定 1280，跟随浏览器与电脑分辨率 / DPR / 缩放设置。
- 已实现 SVG 矢量标注层：
  - 截图本体仍是 PNG 位图；点击圈、箭头、高亮框、文字等标注保存为结构化矢量参数。
  - Markdown zip 每步新增 `step-XX-vector.svg`，可无损放大或二次编辑。
- 验证：单测 100 个通过；E2E 7 个通过；TypeScript 检查通过；WXT 构建通过；dist 已重新编译。

## 输入过程合并精细化（按 focus 会话分组）

- 新增 `inputSession`：内容脚本在 `focusin` 时为输入控件开启会话 id，同一次聚焦内的多次输入归为同一会话。
- 合并规则：同控件 + 同页面 + 同会话 → 合并（只保留最终状态）；不同会话即使时间很近也不合并；清空/未输入内容、脱敏属性不一致、带备注的步骤都不参与合并。
- 验证：单测 106 个通过；录制 E2E 通过（同一次 focus 内两次输入只生成一个步骤）；TypeScript 检查与构建通过。

## 编辑器拖拽排序

- 步骤卡片左侧新增拖拽手柄（⠿），HTML5 drag & drop 实现排序，落点高亮。
- 新增 `ops.reorderSteps`（纯函数）与 `GuideEditor.reorderStep`，支持越界夹取。
- 验证：单测 108 个通过；编辑 E2E 通过（拖拽手柄存在、顺序持久化一致）；TypeScript 检查与构建通过。

## 标注交互改进（文字可编辑可拖拽、箭头带头部可选形状）+ 重新截图替换

- 文字标注：修复「单击即消失」——原因是点击标注冒泡到步骤卡片触发 selectStep 清空选中；现改为标注点击阻止冒泡、选中步骤不再清空标注选中；选中文字后显示绿色拖拽手柄可拖动位置；属性面板支持字体（微软雅黑/宋体/黑体/楷体/Segoe UI/Arial）、字号、粗体、居中、前景色与背景色；烘焙与 SVG 层同步。
- 箭头标注：编辑器交互层补齐箭头头部（此前只有一条红线）；支持形状（尖头/圆点/方块/纯线）、颜色与线宽；烘焙层与 SVG 层同步。
- 新增「点击圈」标注工具（此前仅录制时自动生成）。
- 「重新截取当前步骤」链路打通：编辑器点 ⟳ → 打开原页面 → 侧边栏出现「替换第 N 步截图」→ 后台按 windowId 抓图替换（此前用 tabId 导致 "No window with id"）；武装状态改用 chrome.storage.local 跨页面读取。
- 验证：单测 115 个通过；E2E 10 个通过（新增文字/箭头标注交互与重新截图替换用例）；TypeScript 检查与构建通过。

## 隐私政策与 GitHub Pages 发布

- 新增 `PRIVACY.md`：说明不收集任何数据、数据仅存本机 IndexedDB、密码与敏感字段处理、各权限用途、无第三方服务、导出与删除方式、联系方式。
- 新增 GitHub Pages 站点（发布目录 `docs/`）：
  - 首页 `docs/index.html`：产品简介、能力列表、隐私摘要、权限用途表、安装步骤。
  - 隐私政策 `docs/PRIVACY.html`：由 `PRIVACY.md` 转换生成（无脚本、无外链）。
  - 图标 `docs/icon/*.png`。
- 通过 GitHub API 启用 Pages（source: main 分支 /docs 目录，legacy 构建），并验证：
  - https://pangpang20.github.io/myscribe/ 返回 200
  - https://pangpang20.github.io/myscribe/PRIVACY.html 返回 200
  - https://pangpang20.github.io/myscribe/icon/128.png 返回 200
  - 页面内容校验通过（标题、隐私政策链接、仓库链接、图标引用、无 script 标签；隐私政策含权限表 14 行）。
- Git 提交：`0bf04f4 docs: 新增隐私政策 PRIVACY.md 与 GitHub Pages 站点（首页 + 隐私政策）`。

## API 请求信息采集（用户确认实现，不发布商店、不外传）

- 新增 `src/core/api-scrub.ts`：敏感键名识别、query/请求头/请求体/响应体脱敏、嵌套 JSON 字符串递归脱敏、URL 敏感 query 脱敏。
- 新增 `src/capture/network.ts`：基于 `chrome.debugger` CDP Network 域的采集器，支持多标签 attach、记录 Method/URL/Query/Payload/请求头/状态码/响应体；忽略静态资源与扩展自身请求。
- 数据落库：`Step.apiRecords`；导出时归入 `ExportStep.apiRecords`，在**完整截图下方**以可折叠区块呈现（HTML）、Markdown 章节、Word 段落；PDF 复用同一 HTML 渲染。
- 脱敏策略：存储层即脱敏（明文不落库），默认关闭「保留原值」；新增设置项 `captureApi` / `keepSensitiveApiValues` / `maxApiBodyLength`。
- 关键修复：
  - `startRecording` 原先未设置 `tabId`（恒为 -1），采集器从未启动；
  - 用户从侧边栏开始录制时，活动标签页是扩展自身页面，改为对所有 http(s) 标签 attach；
  - debugger attach 会影响首个用户操作，改为「先注入采集脚本 → 再 attach → 等待 300ms」；
  - 响应晚于动作到达，停止录制时把未归属记录回填到有截图的步骤。
- 验证：单测 131 个通过；E2E 11 个通过（新增 API 采集与导出脱敏用例）；TypeScript 检查与构建通过。

## API 噪声过滤与自定义黑/白名单

- 新增 `src/core/api-noise.ts`：默认噪声规则（埋点/心跳/预取/热更新/OPTIONS/静态资源/第三方统计域名）、用户自定义排除关键词（黑名单）、只记录关键词（白名单），黑名单优先。
- `NetworkCollector` 接入过滤规则；`settings` 增加 `apiFilterDefaultRules` / `apiExcludeKeywords` / `apiIncludeKeywords`；设置页新增对应 UI。
- 验证：单测 142 个通过（新增 9 个噪声规则单测）；E2E 13 个通过（新增真实站点噪声过滤用例）；TypeScript 检查与构建通过。

# MyScribe

本地优先的 Chrome 扩展：录制网页操作流程，自动生成带截图的中文步骤文档，并在本机编辑、保存和导出。

- 不联网、不需要账号、不在线分享
- 全程本地存储（IndexedDB）
- 支持导出 HTML / Word / Markdown / PDF
- 默认中文界面

> 设计文档：[docs/2026-12-18-myscribe-design.md](docs/2026-12-18-myscribe-design.md)
> 隐私政策：[PRIVACY.md](PRIVACY.md) · 在线版：https://pangpang20.github.io/myscribe/PRIVACY.html  
> 会话记录：[agent_doc/sessions/2026-12-18-myscribe-design.md](agent_doc/sessions/2026-12-18-myscribe-design.md)

---

## 安装到 Chrome

项目构建产物在 `dist/`，可直接作为 Chrome 扩展加载。

1. 打开 Chrome，访问：

   ```text
   chrome://extensions/
   ```

2. 打开右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**。
4. 选择目录：

   ```text
   C:\data\code\myscribe\dist
   ```

注意：选择的是 `dist` 目录，不是项目根目录。

如果从源码重新构建：

```bash
cd /c/data/code/myscribe
git pull origin main
npm install
npm run build
```

然后到 `chrome://extensions/` 找到 MyScribe，点击 **重新加载**。

---

## 快速开始

1. 在 Chrome 中打开需要录制操作的网页。
2. 点击工具栏中的 MyScribe 图标。
3. 点击 **开始录制**。
4. 正常操作网页：
   - 点击按钮 / 链接 / 菜单
   - 输入文本
   - 选择下拉框
   - 勾选复选框
   - 按 Enter
   - 页面跳转
   - 滚动页面
5. 录制完成后点击 **完成并编辑**。
6. 在编辑器中修改标题、步骤、截图和标注。
7. 点击 **导出**，选择 HTML / Word / Markdown / PDF。

---

## 录制能力

已支持：

- 点击、双击、链接跳转
- 文本输入、清空输入
- 下拉选择
- 勾选 / 取消勾选
- Enter / Tab / Esc / 组合键
- 页面滚动
- SPA 页面跳转
- 自动截图
- 自动中文步骤文案
- 密码不记录值和长度
- 手机号 / 身份证 / 银行卡输入自动脱敏
- 暂停 / 继续 / 撤销上一步 / 停止
- Chrome 侧边栏录制控制台

快捷键：

```text
Alt+Shift+P  暂停 / 继续
Alt+Shift+Z  撤销上一步
Alt+Shift+S  停止并打开编辑器
```

---

## 编辑能力

编辑器支持：

- 修改指南标题、描述、作者
- 上传封面、Logo
- 设置主题色
- 编辑步骤文案
- 上移、下移、复制、插入、删除、合并步骤
- 聚焦放大 / 缩小
- 显示整张截图
- 恢复默认聚焦框
- 添加步骤备注
- 撤销 / 重做
- 自动保存

快捷键：

```text
Ctrl+Z          撤销
Ctrl+Shift+Z    重做
Ctrl+S          立即保存
Alt+↑ / Alt+↓   移动当前步骤
```

---

## 截图标注

选中步骤后，可使用左侧标注工具：

- 模糊
- 马赛克
- 高亮框
- 聚光
- 箭头（可切换尖头 / 圆点 / 方块 / 纯线，可调颜色与线宽）
- 文字（可选字体、字号、粗细、居中、前景与背景色）
- 点击圈（录制点击动作时自动生成，也可手动添加）

操作流程：

1. 点选一个步骤卡片。
2. 在左侧选择标注工具。
3. 在截图上拖拽或点击绘制。
4. 选中标注后可调整属性或删除。
5. 按 `Delete` 可删除当前选中的标注。
6. 文字标注选中后会显示绿色拖拽手柄，拖动即可调整位置。
7. 点击其它区域会取消选中，标注本身不会因单击而消失。

---

## 对标 Scribe 的 Pro 能力

已实现：

| Scribe 能力 | MyScribe 实现 |
|---|---|
| Add to Page | 本地 Pages 合集，可把多篇指南编成一个页面并导出 |
| Duplicate | 创建副本，复用图片但步骤/标注生成新 ID |
| Move to | 移动到文件夹 / 未分类 |
| Version History | 自动快照、手动快照、预览、恢复、清理 |
| Comments | 本地步骤备注 / 批注 |
| Export to PDF | 一键下载 PDF |
| Export to HTML | 自包含 HTML 单文件 |
| Export to Markdown | Markdown zip + images 目录 |
| Export to Microsoft Word | 真正 `.docx` 文件 |

明确不做：

- 在线分享
- Embed 嵌入
- 账号 / 登录
- 云同步
- 团队协作
- AI 服务
- 翻译
- 在线分析报表

---

## 导出

编辑器右上角点击 **导出**。

| 格式 | 说明 |
|---|---|
| HTML 单文件 | 图片以内联 base64 保存，无脚本、无外链，双击可看 |
| Word `.docx` | 真正 OOXML 文档，A4 排版，中文字体设置 |
| Markdown `.zip` | `README.md` + `images/`，适配 Notion / GitHub / Typora |
| PDF | 使用扩展内打印渲染页 + `chrome.debugger` 的 `Page.printToPDF` 一键下载 |

PDF 生成瞬间，Chrome 顶部可能短暂显示“正在调试此浏览器”，生成完成后立即分离。

---

## 指南库

在弹窗或侧边栏点击 **指南库**，可以：

- 查看所有指南
- 按标题 / 描述搜索
- 按最近修改 / 名称排序
- 收藏 / 取消收藏
- 新建文件夹
- 移动到文件夹
- 创建副本
- 软删除到回收站
- 从回收站恢复或彻底删除
- 管理 Pages 合集
- 设置录制、脱敏、版本保留策略
- 导出 / 导入全库备份

---

## 数据与安全

- 所有指南、截图、版本、设置都保存在本机浏览器扩展的 IndexedDB 中。
- 图片按内容哈希去重。
- 不读取网页自身存储、Cookie 或 localStorage。
- 不发送遥测。
- 不请求任何云端接口。
- 密码值、长度、掩码字符不采集。
- 手机号、身份证、银行卡命中输入规则时只记录“已脱敏”，并自动对目标区域加模糊标注。
- 用户输入文本在 HTML / Markdown 导出时会转义。

建议定期备份：

```text
指南库 → 设置与数据 → 导出全库备份 (.zip)
```

---

## API 请求信息采集（已实现）

录制时可通过 `chrome.debugger`（CDP Network 域）捕获页面发出的网络请求，并按步骤记录：

- Request：Method、完整 URL、Query 参数名与值、Payload 参数名与值、请求头
- Response：状态码、Content-Type、响应体参数名与值

每步的 API 信息显示在**完整截图下方**，并随 HTML / Word / Markdown / PDF 一起导出。

### 噪声过滤

默认过滤以下无业务价值的请求：

- 静态资源（图片 / 字体 / CSS / 媒体 / source map）
- 监控埋点：`/track`、`/analytics`、`/collect`、`/beacon`、`/metrics`、`/telemetry`、`/sentry` 等
- 心跳 / 状态 / 轮询：`/health`、`/ping`、`/heartbeat`、`/status` 等
- 预取 / 预加载：`/prefetch`、`/preload`
- 第三方统计域名：Google Analytics、Sentry、Mixpanel、Clarity、Umeng、百度统计等
- 本地开发热更新：`/@vite/client`、`/__webpack_hmr`、`/hot-update.*`、`/sockjs-node`
- `OPTIONS` 预检请求
- 滚动与输入文字步骤触发的请求（自动补全 / 搜索建议 / 懒加载）

可在「指南库 → 设置与数据 → API 请求信息采集」中配置：

- 启用 / 关闭默认噪声过滤
- **自定义排除关键词**（URL 包含即忽略，逗号或换行分隔）
- **只记录这些 URL 关键词**（白名单，留空表示不限制；黑白名单同时存在时黑名单优先）

### 隐私与安全

- **默认脱敏**：键名命中 `password`、`pwd`、`token`、`secret`、`authorization`、`cookie`、`session`、`idCard`、`bankCard`、`phone` 等时，值一律替换为 `••••••`；`Authorization`、`Cookie` 等请求头同样脱敏；**URL 中的敏感 query 值也会脱敏**；嵌套 JSON 字符串会递归脱敏。
- **存储层即脱敏**：脱敏后的内容才写入本地数据库与导出文件，明文不落盘。
- 响应体超过设定长度会截断并标记。
- 可在「指南库 → 设置与数据 → API 请求信息采集」中：
  - 关闭采集（默认开启）
  - 开启「保留敏感值原样」（仅在自己本机、确认不外传时使用）
  - 调整请求/响应体最大保留长度

> 录制期间 `debugger` 常驻，Chrome 顶部会持续显示调试提示条。

## 截图呈现：点击圈 + 局部放大图 + 完整图（已实现）

当前版本已支持：

1. **点击时记录点击圈**
   - 点击 / 双击动作会记录点击中心点。
   - 在原图上保存一个非破坏性的“点击圈”标注。
   - 编辑器里可以看到“点击圈”标注，并可调整半径、颜色或删除。

2. **导出时生成两张图**
   - **局部放大图**：聚焦点击区域，突出“点哪里”。
   - **完整上下文图**：展示完整可见视口，说明“在当前页面的什么位置”。

3. **各格式输出**
   - HTML / Word / PDF：主图展示局部放大图，下面提供“查看完整截图”。
   - Markdown：每步输出 `step-XX-focus.png`、`step-XX-full.png` 和 `step-XX-vector.svg`（矢量标注层）。

实现方式是：**只保存一张原始截图**，点击圈和局部放大参数作为结构化数据保存，导出时从同一原图烘焙出局部图和完整图。这样避免 Chrome `captureVisibleTab` 每秒 2 次限制，也不会让存储体积翻倍。

### 输入过程去重

录制时对同一输入框、同一页面、短时间内的连续输入步骤会自动合并，只保留最后一个最终状态；“清空输入”仍会保留为独立步骤，避免误合并。

这样可避免类似“输入 t / te / tes / test”生成多个重复步骤的问题。

## 项目结构

```text
src/
├─ entrypoints/        Chrome 扩展入口：background / popup / sidepanel / library / editor / export
├─ core/               数据模型、几何计算、文案规则、脱敏、富文本 AST
├─ storage/            IndexedDB、Blob、版本、Pages、文件夹、备份导入导出、GC
├─ capture/            内容脚本采集、动作协议、限速队列、步骤构建
├─ render/             截图聚焦裁剪与标注烘焙
├─ export/             HTML / Markdown / DOCX / PDF 渲染管线
├─ editor/             编辑器状态、撤销重做、自动保存
└─ ui/                 共享 Vue 组件
```

---

## 开发命令

```bash
npm install          # 安装依赖
npm run dev          # WXT 开发模式
npm run build        # 构建到 dist/
npm run zip          # 打包扩展 zip
npm run test         # 单元测试
npm run test:e2e     # Playwright 端到端测试
npm run compile      # wxt prepare + TypeScript 检查
```

当前验证结果：

- 单元测试：92 个通过
- E2E：7 个通过
- TypeScript 检查：通过
- WXT 构建：通过

---

## 已知限制

- PDF 一键下载使用 `debugger` 权限，Chrome 顶部会短暂显示调试提示条。
- `captureVisibleTab` 受 Chrome 每秒 2 次限制，连续快速操作可能标记“待确认”，可在编辑器里重新截屏。
- 密码、手机号等敏感字段做了保护，但用户仍应自行检查导出文件后再分享。
- 所有数据依赖浏览器本地存储，清除扩展数据前请先备份。

---

## 隐私与发布

- 隐私政策：[PRIVACY.md](PRIVACY.md)（在线版 https://pangpang20.github.io/myscribe/PRIVACY.html）
- 项目主页：https://pangpang20.github.io/myscribe/
- 本地运行，不联网、不收集数据

## Git

远端：

```text
git@github.com:pangpang20/myscribe.git
```

分支：

```text
main
```

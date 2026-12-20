# 2026-12-20 逆向分析功能实现

## 本次实现

- 按 `docs/2026-12-20-reverse-engineering-design.md` 实现逆向分析功能，目标是把 MyScribe 导出的 HTML / Markdown zip 转为可追溯的逆向工程需求设计草稿。
- 新增 `src/reverse/` 模块：
  - `types.ts`：证据、步骤、结论、项目模型。
  - `evidence.ts`：证据编号与去重。
  - `parseHtml.ts`：解析 MyScribe HTML 导出，提取标题、步骤、备注、URL、图片、API 块；只做静态文本读取，不执行脚本。
  - `parseMarkdownZip.ts`：解析 Markdown zip / README / manifest，并支持优先读取 `reverse-input.json`；同时支持从当前指南直接构造逆向输入。
  - `infer.ts`：规则推断引擎，生成用例、页面、控件、字段、规则、接口、状态、待确认问题；吸收 GitHub 参考项目的语义动作合并、API 路径规范化、去重与敏感字段观察证据思路。
  - `render.ts`：生成 Markdown、HTML 阅读版与证据索引 JSON。
- 新增扩展页面 `reverse.html`：
  - 可选择 HTML 或 Markdown zip。
  - 展示来源、步骤数、证据数、结论数、待确认数。
  - 可预览 Markdown 草稿。
  - 可导出 Markdown、HTML、证据索引 JSON。
  - 支持从编辑器传入 `id` 直接分析当前指南。
- 修改指南库与编辑器：
  - 指南库侧栏和顶部新增「逆向分析」入口。
  - 编辑器顶栏新增「逆向分析」按钮，打开 `reverse.html?id=<guideId>`。

## 外部参考与吸收点

- `thedeshpande/Process-Recorder`：语义化动作合并、避免逐字符事件污染文档、导出前审核编辑、本地处理。
- `jonluca/har-to-openapi`：多次抓包合并、敏感字段脱敏、推理证据、requiredness 只基于观察。
- `Rajat-Dandoti/specothesis`：HAR 过滤、去重、规范化，再生成 OpenAPI/curl/coverage/anomalies/drift，HTML 报告自包含。
- 本次吸收到实现中的具体能力：
  - 输入类步骤的语义合并观察说明。
  - API 路径规范化（数字 ID / ObjectId / UUID → `{id}`）。
  - Query 参数值归一化为 `{value}`。
  - API 观察次数统计与敏感字段关键词提示。
  - 未观察到 API 时明确提示，不虚构接口。

## 测试与验证

- 新增 `tests/unit/reverse/reverse.test.ts`：8 个单元测试，覆盖 HTML 解析、API 块解析、API 路径归一化与观察证据、恶意标题转义、Markdown zip 解析、规则推断、文档渲染、当前指南输入。
- 新增 `tests/e2e/reverse.test.ts`：验证逆向分析页加载、导入 HTML、生成证据与结论、下载 Markdown。
- 执行结果：
  - `npm test`：14 个测试文件、150 个测试全部通过。
  - `npm run compile`：通过，`wxt prepare && vue-tsc --noEmit` 无错误。
  - `npm run build`：通过，已重新生成 `dist/`，包含 `dist/reverse.html` 与 `dist/chunks/reverse-*.js`。
  - `npm run test:e2e`：14 个测试全部通过。

## Git 提交

- 本会话总结与本次实现代码一并提交，并推送到 `origin/main`。

## 未解决事项

- 当前 HTML/Markdown 解析器针对 MyScribe 导出的固定结构；如果导出模板未来大改，需要同步更新选择器规则。
- 截图 OCR 未实现，截图仍只作为人工证据。
- 当前 API 解析来自 HTML 中的 apiblock 文本，不直接导入原始 HAR；若需要完整 OpenAPI 风格参数表，后续应新增 `reverse-input.json` 中完整 `apiRecords` 导出。
- UI 目前支持预览和导出，结论的人工编辑尚未实现。

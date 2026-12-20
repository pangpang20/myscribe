# 2026-12-20 逆向工程用途需求设计

## 本次实现

- 用户明确 MyScribe 的目标是“做逆向工程用的”，不是普通 SOP 导出。
- 基于仓库已有导出样例和源码证据，新增需求设计文档 `docs/2026-12-20-reverse-engineering-design.md`。
- 文档定义 MyScribe 后续新增“逆向分析”能力的输入、解析、归一化证据模型、规则推断、输出结构、架构、验收标准、分期计划与风险。
- 明确保持本地优先：不联网、不调用在线 AI、不执行导入 HTML 脚本、不虚构未观察到的事实。

## 参考依据

- `test-results/exports-1797682779337/账号创建与授权流程.html`：核实为 4 步、1 条备注、4 条 URL、9 张内联图片、0 个 API 块、0 个外部资源、0 个脚本标签。
- `test-results/exports-1797682779337/账号创建与授权流程.zip`：核实包含 README.md、manifest.json、每步 focus/full PNG 与 vector SVG。
- `src/export/model.ts`、`src/export/html.ts`、`src/export/markdownZip.ts`、`src/export/api-block.ts`：确认现有导出模型与 HTML/Markdown 输出能力。
- `src/core/types.ts`、`src/storage/db.ts`、`src/capture/step.ts`、`src/core/describe.ts`：确认步骤、目标、API、版本、存储等可用于逆向证据的字段。

## 测试与验证

- 本次仅新增 Markdown 设计文档，未修改运行时代码、构建配置或测试用例。
- 已执行文档章节完整性检查：`grep -n '^## ' docs/2026-12-20-reverse-engineering-design.md`，共 13 个顶层章节（0–12）。
- 未执行 `npm test`、`npm run compile`、`npm run test:e2e`：本次没有代码、构建配置或运行时行为变更。
- Git 提交：本会话总结与需求设计文档作为同一文档交付一并提交，并推送到 `origin/main`。

## 未解决事项

- 设计文档尚未实现；当前仓库没有逆向分析 UI、解析器、推断引擎或导出器。
- 当前 Markdown zip 的 manifest 缺少 url、action、target、apiRecords，后续若要提高推断准确性需新增 `reverse-input.json`。
- 截图 OCR、在线 AI 辅助、批量导入多篇导出物合并分析均未纳入本期实现。

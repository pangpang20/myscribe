# 2026-12-18 Repository Guidelines 贡献指南

## 本次实现

- 根据仓库结构和既有约定新增 `AGENTS.md`，标题为 “Repository Guidelines”。
- 内容覆盖项目结构、构建/测试/开发命令、代码风格与命名、测试规范、提交与 PR 规范、安全与配置提示。
- 文档共 398 词、33 行，保持简洁并通过具体路径和命令提供可操作说明。
- 编写前确认工作区干净，并从 `origin/main` 拉取最新代码；结果为 “Already up to date”。

## 参考依据

- `package.json`：WXT、Vue 3、Vitest、Playwright、TypeScript 的依赖与脚本。
- `src/`、`tests/`、`public/`、`docs/`、`agent_doc/sessions/`：目录职责与文件命名。
- `tsconfig.json`、`vitest.config.ts`、`playwright.config.ts`、`wxt.config.ts`：类型、测试与扩展构建配置。
- `git log`：现有提交主要使用 Conventional Commits，描述为中文并带 scope。

## 测试结果

- `npm test`：通过；10 个测试文件、103 个测试全部通过，用时 647ms。
- `npm run compile`：通过；`wxt prepare` 生成类型，`vue-tsc --noEmit` 无错误。
- `npm run test:e2e`：未执行；本次仅新增 Markdown 文档，没有代码、构建配置或运行时行为变更。

## Git 提交

- `3ef60e1 docs: add repository contributor guide`：新增 `AGENTS.md`。
- 本会话总结单独提交并随上述提交推送到 `origin/main`。

## 未解决事项

无。E2E 未执行的风险仅限于文档改动本身；后续若修改捕获、UI、存储或导出逻辑，应按新增指南运行 `npm run test:e2e`。

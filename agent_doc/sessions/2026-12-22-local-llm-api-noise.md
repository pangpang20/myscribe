# 2026-12-22 本机大模型 API 被误录为步骤 API 信息

## 现场问题

用户在导出/编辑中看到某步骤的「API 请求信息（5）」包含：
`GET http://127.0.0.1:3800/api/usage?from=...&limit=50&offset=0`，
响应体里还有账号名、API Key 名、提问内容等：`accountName`、`apiKeyName`、`question`、`model`、`promptTokens` 等。
用户问「怎么把大模型的 api 放进来了」。

这不是 MyScribe 调用了大模型 API，而是录制网页时，chrome.debugger 监听到了本机 127.0.0.1:3800 的用量统计请求；
旧的默认噪声规则没有覆盖本机工具 API，且敏感字段表没有覆盖账号名/API Key 名/提问内容。

## 改动与提交（均已推送 origin/main）

| 提交 | 功能 |
| --- | --- |
| `32c9a12` | `fix(capture)`: 默认过滤本机大模型用量接口并脱敏账号与提问字段 |
| `0e7593c` | `fix(storage)`: 清理历史指南中误录的本机工具 API 记录 |

关键实现：
- `src/core/api-noise.ts`
  - 默认排除 `127.0.0.1:3800/api/*`、`localhost:3800/api/*`，包括 `/api/usage`。
  - 设置页默认噪声过滤说明同步更新。
- `src/core/api-scrub.ts`
  - 敏感键名新增：`accountId`、`accountName`、`apiKeyId`、`apiKeyName`、`question`、`answer`、`prompt`、`completion`、`messages`、`content`、`text`、`title`。
  - 即使某些本机工具 API 未被过滤，账号名/API Key 名/提问内容也不会明文进入步骤与导出。
- `src/storage/apiCleanup.ts`
  - 一次性本地迁移：清理历史指南与版本快照中已录的本机工具噪声 API 记录，并写入迁移标记 `apiNoiseCleanupV2`。
  - 指南库加载时自动执行；如果清理了记录，会提示「已清理 N 条本机工具噪声 API 记录」。
  - 重复执行无副作用。

## 验证（真实命令输出）

- `npm test`：**196 passed / 22 文件**。
  - 新增 `tests/unit/apiCleanup.test.ts`：历史指南/版本快照清理、迁移标记、重复执行无副作用。
  - 更新 `tests/unit/api-noise.test.ts`：本机 3800 `/api/usage` 与 `/api/other` 默认被过滤。
  - 更新 `tests/unit/api-scrub.test.ts`：字段脱敏覆盖用量响应样例。
- `npm run compile` / `npm run build`：通过。
- `npm run test:e2e`：主流程 15 passed，900 步导出 e2e 单独复跑 13.4s 通过；
  全量并行时该条曾偶发等待进度阶段超时（环境调度），单独复跑无回归。

## 用户侧操作

重新加载扩展后打开指南库，迁移会自动清理历史指南中的这类 API 记录；
新录制也不会再记录 `127.0.0.1:3800/api/usage`。如果想在设置页里永久排除其他本机工具 API，可添加自定义排除关键词，例如 `127.0.0.1:3800/`、`localhost:3800/`。

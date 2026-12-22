# 2026-12-22 导出详细进度面板

## 需求

用户在导出时希望看到详细步骤，而不是单一的「烘焙第 966/966 步…」。
本次实现第一种方案：导出抽屉增加详细进度面板，显示阶段、进度、Worker 状态、耗时、ETA、最近完成明细与回退次数。

## 实现与提交（均已推送 origin/main）

| 提交 | 功能 |
| --- | --- |
| `cfcb87c` | `feat(export)`: 新增结构化导出进度状态与耗时估算 |
| `1b72266` | `feat(export)`: 导出抽屉显示详细进度与 Worker 状态 |

关键实现：
- `src/export/progress.ts`：`createExportProgress()` 维护阶段（prepare/bake/encode/write）、
  完成数、百分比、已用时间、ETA、4 个 Worker 状态、最近 8 条明细、Worker 回退次数；
  `formatDuration()` 统一格式化耗时。
- `src/export/workerPool.ts`：新增 `onWorkerStart/onWorkerDone` 回调，Worker 开始/结束绑定具体步骤序号。
- `src/export/pipeline.ts`：`browserResolver` 接收 progress，Worker 回退时记录 `onFallback`；
  `exportGuideFile` 按阶段更新进度（烘焙 → 生成文件 → 下载）。
- `src/entrypoints/editor/Editor.vue`：导出抽屉详情面板：
  - 阶段标签、done/total、百分比、进度条
  - 已用时间 / 预计剩余
  - W1~W4 当前状态（空闲 / 烘焙中 / 回退 / 错误，当前步骤）
  - 最近 5 条步骤明细
  - Worker 回退次数告警
- `src/entrypoints/export/main.ts`：PDF/HTML 预览页也显示同样的实时进度。

UI 刷新固定 250ms 节流，不在每步回调里重建 DOM；否则 900 步会因 900 次重渲染从约 14s 拖慢到 34s。
节流后 900 步导出 e2e 回到约 15s。

## 验证（真实命令输出）

- `npm test`：**189 passed / 21 文件**。新增 `tests/unit/exportProgress.test.ts`：
  阶段切换、Worker 状态、ETA、回退计数、最近明细上限、完成进度。
- `npm run compile` / `npm run build`：通过。
- `npm run test:e2e`：**16 passed (1.7m)**。
  - `tests/e2e/export-long.test.ts` 新增断言：导出中显示 `.progress-panel`、
    「多线程烘焙」、4 个 `.pg-worker`、预计剩余。
  - 900 步导出耗时约 **15.5s**（显示详细面板后未拖慢）。

## 风险

- UI 刷新 250ms 是刻意节流；极端快的小文档可能只看到最终状态，属预期。
- `concurrency=4` 是默认值；进度面板固定显示 4 个 Worker，如未来调整并发数需同步面板或改为动态读取。

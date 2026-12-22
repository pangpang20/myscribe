# 2026-12-22 导出多线程优化

## 现场问题

用户导出 966 步长指南时截图显示进度卡在「烘焙第 966/966 步…」很久。
根因是导出模型构建严格串行：

- 每步先 `resolveStep()` 烘焙局部图，再 `resolveStepFull()` 烘焙完整图；
- 每步等于 2 次 `getBlob` + 2 次 `createImageBitmap` + 2 次 canvas 编解码；
- 966 步接近 2000 次串行重活，单线程下 UI 更新和总耗时都很差。

## 实现与提交（均已推送 origin/main）

| 提交 | 功能 |
| --- | --- |
| `c12bead` | `perf(export)`: `buildExportModel` 默认 4 路有界并发，支持 `resolveStepBatch` 一次任务产出局部图 + 完整图，完成即上报进度 |
| `5d22964` | `perf(export)`: Web Worker 池真正多线程烘焙，主线程失败自动回退，导出结束释放 Worker |

关键实现：
- `src/export/model.ts`：默认并发 `DEFAULT_EXPORT_CONCURRENCY = 4`，工作游标 + `Promise.all` 有界并发，输出按原步骤顺序。
- `src/export/workerPool.ts`：有界 Worker 池；发送前 `JSON.parse(JSON.stringify(payload))` 剥离 Vue reactive Proxy，避免 `DataCloneError`。
- `src/export/export.worker.ts`：Worker 内从 IndexedDB 读 blob 并烘焙局部图/完整图。
- `src/export/pipeline.ts`：`browserResolver` 使用 Worker 池；Worker 不可用或失败回退主线程；`prepareExport` 结束统一 `dispose()`。

## 验证（真实命令输出）

- `npm test`：**184 passed / 20 文件**。
  新增 `tests/unit/exportConcurrency.test.ts`：验证并发上限、步骤顺序、批量解析、进度上报。
- `npm run compile` / `npm run build`：通过。
- `npm run test:e2e`：**16 passed (1.7m)**。
  - 900 步导出 e2e 从 **23.6s 降到 14.1s**。
  - e2e 新增断言：`worker pool ready concurrency=4` 出现，且没有 `worker bake failed` 回退日志。
  - 人工检查 200 步导出耗时约 **867ms**，日志 `worker pool ready concurrency=4`、无 fallback。

## 监控日志

编辑器 Console 过滤 `[myscribe][export]`：
- `worker pool ready concurrency=4`
- `worker bake failed, fallback to main thread ...`（不应出现；出现说明 Worker 异常）
- `html images: ...` / `html document: ...`

## 风险

- 并发上限固定 4（代码内常量，可在 `concurrency` 参数/Worker 池配置中调整），避免开太多 Worker 挤占内存。
- Vue reactive Proxy 已做 JSON 化剥离；后续如果给 Step 增加不可 JSON 化字段，需要同步扩展协议。
- 现场真实 966 步指南未在线复现；用 900 步合法夹具在真实扩展页验证了多线程与导出成功。

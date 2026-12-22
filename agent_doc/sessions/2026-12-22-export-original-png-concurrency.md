# 2026-12-22 导出保留原图 PNG 与 20 并发内联

## 现场需求

用户先要求「压缩这里 20 个并发」，随后明确「我要原图啊」「其他类型导出也一样」。
即导出默认不要二次 WebP 压缩，所有导出格式保留烘焙后的原图 PNG；
HTML 单文件内联图片阶段使用 20 并发，缩短 900+ 步长指南导出时间。

## 改动（提交 `271fcc2`，已推送 origin/main）

- `src/core/types.ts`
  - `ExportOptions` 新增 `preserveOriginalImages?: boolean`，默认 `true`。
- `src/export/imageParts.ts`
  - `planHtmlImages` 新增 `preserveOriginal`（默认 true）：跳过 `createBrowserImageEncoder` 二次编码，
    直接使用烘焙后的 PNG Blob 生成 dataURL；单图/总预算仅在显式关闭原图时生效。
  - 默认内联并发 `concurrency=20`（上限 64），任务按完成顺序上报进度，Map 写入按原始 key 稳定。
  - 日志增加 `image inline concurrency=20, preserveOriginal=true`。
- `src/export/index.ts` / `src/export/pipeline.ts`
  - HTML 导出把 `preserveOriginalImages` 传入图片计划；进度文案改为「内联原图 PNG（20 并发）」。
  - Word/Markdown 的烘焙输出本来就是 PNG，继续保留原图 Blob；PDF/HTML 预览页同步遵循选项。
- `src/entrypoints/editor/Editor.vue`
  - 导出选项新增「保留原图 PNG（不压缩，文件更大）」勾选框，默认勾选；
    取消勾选时才用原 WebP 压缩路径。
- 进度面板标题随原图/压缩模式切换：`内联原图 PNG` / `压缩并内联图片`。

## 验证（真实命令输出）

- `npm test`：**193 passed / 21 文件**。
  新增/更新图片预算测试：默认原图不调用 encoder、忽略压缩预算、20 并发日志、
  进度上报按完成顺序；显式关闭原图时仍保留预算/省略完整图策略。
- `npm run compile` / `npm run build`：通过。
- `npm run test:e2e`：**16 passed (1.7m)**。
  - HTML 单文件导出断言 `data:image/png;base64,`（不再接受 WebP）。
  - 900 步导出日志断言 `concurrency=20, preserveOriginal=true`。
  - 900 步导出耗时约 **14.1s**。

## 风险

- 原图 PNG 会让 HTML 文件显著变大；这是用户明确选择，UI 文案已提示「文件更大」。
- 20 并发会提升内存峰值；默认上限 64 可通过 `concurrency` 配置调整。
- PDF/Word/Markdown 不走 `planHtmlImages` 的二次压缩；它们继续嵌入烘焙后的 PNG 原图。

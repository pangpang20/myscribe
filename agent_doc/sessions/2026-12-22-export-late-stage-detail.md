# 2026-12-22 导出后半段步骤细化

## 现场反馈

用户截图显示导出最后阶段仍是笼统的「生成文件 / 压缩图片并生成自包含 HTML…」，
且最近明细里连续出现重复的 `#966 第 966/966 步烘焙完成`。
要求「后面的步骤还需要细化」。

## 改动（提交 `ba8162e`，已推送 origin/main）

- `src/export/progress.ts`
  - 新增 `ExportSubStage`：`images` / `document` / `blob` / `file` / `none`。
  - `ExportProgressSnapshot` 增加 `subStage` 与 `currentItem`。
  - 后半段使用阶段内分母显示真实进度与 ETA，不再沿用烘焙步骤的 966 分母。
  - 新增 `setSubStage()` / `setPhaseProgress()`。
- `src/export/imageParts.ts`
  - 新增 `onImageStart` / `onImageDone`，逐张上报：封面 → 每步局部图 → 每步完整图，
    包含当前图片标签、序号/总数、编码后字节数。
- `src/export/index.ts`
  - `exportHtml`：按「压缩并内联图片 → 生成自包含 HTML 分段 → 创建 HTML Blob 文件」分步上报。
  - `exportMarkdown` / `exportWord`：按各自阶段上报。
  - 图片进度 UI 更新 250ms 节流，避免 1932 张图片逐张触发 DOM 重渲染。
- `src/export/pipeline.ts`
  - 去掉 `browserResolver` 与 `buildExportModel` 双重 `onStep` 上报，修复最近明细重复 `#966`。
- `src/entrypoints/editor/Editor.vue` / `src/entrypoints/export/main.ts`
  - 标题显示子阶段名，并新增「当前：…」行显示当前图片/分段/文件名。
  - 后半段进度条按图片/分段数量推进，ETA 按当前阶段计算。

## 验证（真实命令输出）

- `npm test`：**191 passed / 21 文件**（新增后半段子阶段进度单测）。
- `npm run compile` / `npm run build`：通过。
- `npm run test:e2e`：**16 passed (1.7m)**；
  900 步长指南导出 e2e 约 **15.7s**，断言出现「压缩并内联图片 / 生成文档分段 / 创建文件对象」中的细化阶段。

## 风险

- 图片进度 250ms 节流，小文档可能只看到最终状态。
- 最近明细上限仍为 8 条，后半段每次阶段切换/节流点会刷新明细。

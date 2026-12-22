# 2026-12-22 导出报错 `RangeError: Invalid string length`

## 现场问题

用户在编辑器导出抽屉选择「HTML 单文件」并点「导出到本地」后报错：
`导出失败：RangeError: Invalid string length`。
截图显示选项：包含备注、包含封面与标题，未勾选「在图片上叠加步骤序号」。
结合上一条现场问题，这很可能发生在 900+ 步长指南导出。

## 根因

1. `src/export/model.ts` 的 `blobToDataUrl()` 在无 FileReader 环境逐字节
   `bin += String.fromCharCode(bytes[i])` + `btoa(bin)`；大图会产生超大字符串。
2. `src/export/index.ts` 旧版 `exportHtml()` 把所有步骤的「局部图 + 完整图 + 封面」
   全部转成 base64，并把整篇 HTML 拼成**单个 JS 字符串**再包 Blob。
   900 步时图片 base64 轻松达到数百 MB，触发 V8 字符串上限 / 内存压力。
3. `src/entrypoints/export/main.ts`（预览/PDF 渲染页）也用同一套全量 `blobToDataUrl`
   + `document.write(整篇 html)`，长文档预览与 PDF 同样会崩。

## 实现与提交（均已推送 origin/main）

| 提交 | 功能 |
| --- | --- |
| `70b7929` | `fix(export)`: dataURL fallback 分块编码，避免超大字符串 |
| `047826d` | `perf(export)`: 图片预算 + 压缩 + HTML 分块 Blob 导出 |
| `36536e7` | `fix(export)`: 导出预览页分块渲染 + 900 步导出回归 |

关键实现：
- `src/export/imageParts.ts`
  - `planHtmlImages()`：图片按「封面 > 每步局部图 > 每步完整图」优先级处理；
    单图 4MB 上限、总预算 60MB（base64 后约 80MB HTML）；超预算时自动省略
    「查看完整截图」详情图，保留每步局部图与全部文字/备注/API 信息。
  - `createBrowserImageEncoder()`：浏览器内用 `createImageBitmap` + canvas 缩放编码为
    WebP（长边 1400，质量 0.82）；Node/无 canvas 环境原样返回。
  - `htmlToBlobParts()`：前缀、每步段落、后缀直接作为 `new Blob(parts)` 的多个分片，
    不再拼接成一个巨型 JS 字符串。
- `src/export/html.ts`：`renderHtmlDocumentParts()` 与旧 `renderHtmlDocument()` 内容等价，
  另支持 `omitFullShots` 跳过完整图。
- `src/entrypoints/export/main.ts`：PDF/HTML 预览页对 guide 分支改为分块 `document.write`，
  并复用同样的图片预算；`afterDocumentReady()` 抽出公共工具栏/PDF 下载逻辑。

## 验证（真实命令输出）

- `npm test`：**181 passed / 19 文件**。
  新增 `tests/unit/htmlImageBudget.test.ts` 覆盖：正常内联、预算不足优先省略完整图、
  单图超限跳过、编码失败跳过、按编码后大小计算预算、`htmlToBlobParts` 分片输出。
- `npm run compile`：通过。
- `npm run build`：通过。
- `npm run test:e2e`：**16 passed (1.8m)**，含：
  - `tests/e2e/export-long.test.ts`：900 步长指南 HTML 单文件导出成功，
    页面无 `exp-err`，控制台出现 `html images:` 与 `html document:` 预算/分块日志；
  - `tests/e2e/export.test.ts`：原有 HTML/Word/Markdown/PDF 导出回归通过
    （断言更新为兼容 WebP 压缩输出）。

## 如何监控日志

导出页 Console 过滤 `[myscribe][export]`：
- `html images: N embedded, M full shots omitted, ~XMB base64`
- `html document: P parts, ~XMB`
- `skip step-N-focus: single image ...` / `encode step-N-full failed: ...`

出现 `full shots omitted` 表示总预算生效：导出仍含每步主图与全部文字，
只是折叠的「查看完整截图」被省略；需要完整截图时可改用 Markdown(zip) 或 Word 导出。

## 兼容与风险

- HTML 单文件里的图片现在以 WebP 压缩输出（更合理的内联体积），不是原始 PNG；
  HTML 仍然自包含、无外链、无脚本，安全规则不变。
- 60MB 预算是保守上限：对特别长的指南，完整截图详情可能部分/全部省略。
  如需保留全部原图的独立文件，建议使用 Markdown(zip) / Word 导出。
- 仍未拿到用户现场指南的真实体积与崩溃栈；本次以 900 步夹具复现同类容量压力并验证修复。

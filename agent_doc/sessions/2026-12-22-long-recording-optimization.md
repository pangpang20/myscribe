# 2026-12-22 长录制会话（900+ 步）崩溃优化

## 现场问题

用户反馈「录制了 900 多步就出现这个问题」，截图为 Chrome 系统通知：
`"MyScribe 本地操作指南" 崩溃了。点击此信息框，以重新加载该扩展程序。`

该提示是 Chrome 的扩展进程/扩展页崩溃通知。静态分析未获取到现场 crash dump，
因此优化目标是**消除随步数线性增长的常驻内存与 CPU 峰值**，并补可重复的长会话回归测试。

## 根因分析（按风险排序）

1. **侧边栏 `SidePanel.vue`**：`refresh()` 每 900ms 轮询 + 每次 `MYS:STATE` 广播都调用
   `getGuide()` 反序列化含 900+ 步骤的整篇指南；`refreshThumbs()` 对**全部步骤**调用
   `getBlob()` + `URL.createObjectURL()`，并 `v-for` 渲染全部 `<img>`。900 步意味着
   900 个全尺寸 PNG 的 object URL、位图与 DOM 节点常驻，且每次刷新全部重建。
2. **编辑器 `StepCard.vue`**：`watch(..., { immediate: true })` 每张卡片挂载后立即
   `bakeStepImage()` + `createImageBitmap()` 并写入 canvas backing store，900 步同时持有
   900 张全尺寸位图（1280×900 约 4.6MB/张），极易触发扩展页 OOM。
3. **后台 `background.ts`**：每步为探测尺寸先 `fetch + createImageBitmap` 一次，
   `storeScreenshot()` 再 `fetch + createImageBitmap` 一次；长会话重复解码放大内存峰值，
   且每步 `getSettings()` 读库但结果未使用。
4. **网络采集 `NetworkCollector`**：`bodyFetched` 集合对录制期间**每个**响应无限增长；
   `pending` 在 CDP `loadingFailed`/`responseReceived` 事件缺失时也会残留。
5. 缩略图解码失败时每轮刷新重试 30 次，长会话下放大日志与 CPU。

## 实现与提交（每个独立功能一次提交，均已推送 origin/main）

| 提交 | 功能 |
| --- | --- |
| `4f655c7` | `perf(sidepanel)`: 最近 30 步窗口渲染 + `ThumbCache` 小图缓存 + 按 `stepCount` 增量加载 + 串行刷新 |
| `d4230bc` | `perf(background)`: `storeScreenshotOnce` 单次 fetch/解码落库 + 后台跟踪日志 |
| `90aead5` | `perf(editor)`: `VisibleBaker` 视口可见性驱动烘焙，离屏清空 canvas 释放位图 |
| `9f66b99` | `fix(capture)`: `NetworkCollector` TTL/容量有界化，去重集合同步清理 |
| `8edad31` | `fix(sidepanel)`: 缩略图解码失败负缓存，避免长会话重复重试 |
| `9b95a24` | `test(e2e)`: 900 步长会话窗口化渲染回归 |

关键实现：
- `src/ui/thumbCache.ts`：`recentWindow()` + `ThumbCache`（按步骤 id/顺序增量复用、串行 sync、
  释放离开窗口的 URL、失败负缓存）。
- `src/render/visibleBaker.ts`：`VisibleBaker`（enter/leave/request/fire，seq 丢弃过期异步渲染）。
- `src/capture/screenshot.ts`：`storeScreenshotOnce()` 一次解码 + 内容寻址去重 + finally 关闭位图。
- `src/capture/network.ts`：`MAX_PENDING_REQUESTS=256`、`PENDING_REQUEST_TTL_MS=30000`、
  `sweepPending()`（插入后清理）、`bufferSizes` 诊断接口。

## 测试结果（真实命令输出）

- `npm test`：18 个测试文件 / **175 passed**（新增 `thumbCache`、`visibleBaker`、
  `screenshot`、`networkCollector` 单测）。
- `npm run compile`：`wxt prepare && vue-tsc --noEmit` 通过。
- `npm run build`：`wxt build` 通过（dist 约 842 kB）。
- `npm run test:e2e`：**15 passed (1.4m)**，含新增
  `tests/e2e/long-session.test.ts`：写入 900 步合法数据，断言侧边栏只渲染 30 步、
  真实序号 871~900、缩略图 ≤30、2500ms 多轮轮询无 pageerror；编辑器 900 张卡片挂载但
  仅视口附近烘焙（`8x8` 有效位图 < 30 张），无 pageerror。
- 分阶段 e2e：`record`+`smoke` 3 passed；`edit` 5 passed；`api-*` 3 passed。

## 测试时如何监控日志

1. **后台 Service Worker**：`chrome://extensions` → MyScribe「检查视图：Service Worker」→ Console，
   过滤 `[myscribe]`：
   - `screenshot stored step=N WxH bytes=... decodeMs=...`
   - `step committed index=N merged=... action=... apiRecords=... elapsedMs=...`
   - `network buffer swept <n> pending=... bodyFetched=...`（出现即说明挂起请求被有界清理）
2. **侧边栏**：右键侧边栏「检查」→ Console，过滤 `[myscribe][sidepanel]`：
   - `steps reloaded expected=900 actual=900`（应只在步数变化时出现）
   - `thumb released <dataURL前缀>` / `thumb create failed ...`（失败只应出现一次）
3. **编辑器**：F12 Console 过滤 `[myscribe][stepcard]`：
   - `bake visible` / `bake hidden`（滚动时成对出现，说明位图随离屏释放）
   - `bake failed ...`（渲染异常被记录，不阻断后续渲染）
4. 长会话复测命令：`npm run build && npx playwright test tests/e2e/long-session.test.ts`。

## 兼容与行为变化

- 侧边栏只显示**最近 30 步**并给出「前 N 步已折叠」提示，完整步骤仍在编辑器/导出中可用。
- 缩略图改为 160px 宽 WebP dataURL（不再是全尺寸 object URL），显示尺寸仍为 56×36。
- 编辑器离屏截图不再预烘焙，滚动进入视口时按需烘焙（400px rootMargin 预加载）。
- 网络采集对超过 30 秒未终结或超过 256 个挂起请求做清理，正常完成的请求行为不变。

## 未解决事项 / 剩余风险

- 未拿到现场 crash dump，无法把通知精确归因到 Service Worker 或某个扩展页；
  本次是**静态根因分析 + 消除已确认的线性增长点 + 900 步真实扩展页回归**，
  不等价于在用户现场连续点击 900 次的端到端复现（截图限速 2 次/秒，且现场页面/网络环境未知）。
- 指南正文仍是**单条 Guide 记录内嵌 `steps` 数组**，每步落库都要读写整篇 JSON；
  900 步后单次事务成本仍随步数增长。彻底方案是按步骤分表 + 增量写入（涉及库表结构变更），
  本次未做，需另行确认。
- `unlimitedStorage` 下 900+ 张原图磁盘占用未做压缩/清理策略变更。

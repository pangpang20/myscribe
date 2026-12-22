import { test, expect } from '@playwright/test';
import { launchWithExtension, cleanup, openExtPage, seedLongGuide } from './helpers';

const STEPS = 900;

/**
 * 900 步长指南 HTML 单文件导出回归：用户现场报「导出失败：RangeError: Invalid string length」。
 * 这里直接写入 900 步 + 共用合法小图，验证分块 Blob 导出成功且图片预算生效。
 */
test('900 步长指南 HTML 单文件导出不报 Invalid string length', async () => {
  const ext = await launchWithExtension();
  try {
    const editorSeedPage = await openExtPage(ext, 'sidepanel.html');
    const seed = await seedLongGuide(editorSeedPage, STEPS);
    const editor = await openExtPage(ext, `editor.html?id=${seed.guideId}`);
    await expect(editor.locator('.step-card')).toHaveCount(STEPS);

    // 打开导出抽屉，选择 HTML 单文件，开始下载
    if (!(await editor.locator('.fmt-list').isVisible().catch(() => false))) {
      await editor.locator('.topbar button', { hasText: '导出' }).click();
    }
    await expect(editor.locator('.fmt-list')).toBeVisible();
    await editor.locator('.fmt').filter({ has: editor.locator('b', { hasText: 'HTML 单文件' }) }).click();
    const logs: string[] = [];
    editor.on('console', (m) => { const t = m.text(); if (t.includes('[myscribe][export]')) logs.push(t); });
    const dlP = editor.waitForEvent('download', { timeout: 120000 });
    await editor.locator('.exp-btns button.primary').click();
    // 详细进度面板：阶段 / 进度条 / Worker 状态 / 耗时 / ETA 必须出现
    await expect(editor.locator('.progress-panel')).toBeVisible();
    await expect(editor.locator('.progress-panel .pg-head')).toContainText(/多线程烘焙|压缩并内联图片/);
    await expect(editor.locator('.progress-panel .pg-workers .pg-worker')).toHaveCount(4);
    await expect(editor.locator('.progress-panel .pg-meta')).toContainText('预计剩余');
    // 后半段细分：等待出现「压缩并内联图片」或「创建文件对象」阶段
    await expect(editor.locator('.progress-panel .pg-head b')).toContainText(/内联原图 PNG|生成文档分段|创建文件对象/, { timeout: 60000 });
    const dl = await dlP;
    const name = dl.suggestedFilename();
    expect(name).toContain('.html');
    expect(await editor.locator('.exp-err').count()).toBe(0);
    expect(logs.some((l) => l.includes('html images:')), '应有图片预算日志').toBe(true);
    expect(logs.some((l) => l.includes('concurrency=20, preserveOriginal=true')), '应保留原图且 20 并发').toBe(true);
    expect(logs.some((l) => l.includes('html document:')), '应有分块文档日志').toBe(true);
    expect(logs.some((l) => l.includes('worker pool ready concurrency=4')), 'Worker 池应真正启动').toBe(true);
    expect(logs.some((l) => l.includes('worker bake failed')), '不应回退主线程').toBe(false);
  } finally { await cleanup(ext); }
});

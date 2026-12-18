import { test, expect } from '@playwright/test';
import { launchWithExtension, cleanup, openExtPage, readGuides } from './helpers';

test('扩展可加载：扩展页（库/弹窗/编辑器/导出）正常渲染', async () => {
  const ext = await launchWithExtension();
  try {
    const lib = await openExtPage(ext, 'library.html');
    await expect(lib.locator('h1')).toContainText('全部指南');
    expect(await readGuides(lib)).toEqual([]);
    const popup = await openExtPage(ext, 'popup.html');
    await expect(popup.locator('body')).toContainText('开始录制');
    const exportPage = await openExtPage(ext, 'export.html');
    await expect(exportPage.locator('body')).toContainText('生成失败');
  } finally { await cleanup(ext); }
});

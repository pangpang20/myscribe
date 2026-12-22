import { test, expect } from '@playwright/test';
import { launchWithExtension, cleanup, openExtPage, readGuides, seedLongGuide, setRecordingSession, clearRecordingSession } from './helpers';

/**
 * 900+ 步长会话回归：用户现场在第 900 多步出现「扩展崩溃，点击重新加载」。
 * 通过直接写入 900 步有效数据，在真实扩展页验证侧边栏窗口化、缩略图缓存与编辑器可见性烘焙。
 */
const STEPS = 900;

test('900 步长会话：侧边栏只渲染窗口且缩略图有界，编辑器不崩溃', async () => {
  const ext = await launchWithExtension();
  try {
    const control = await openExtPage(ext, 'sidepanel.html');
    const seed = await seedLongGuide(control, STEPS);
    const guides = await readGuides(control);
    expect(guides.find((g) => g.id === seed.guideId)!.steps).toHaveLength(STEPS);

    // 录制中的侧边栏：只显示最近 30 步 + 折叠提示，缩略图数量不超过窗口
    await setRecordingSession(ext, seed.guideId, STEPS);
    await control.reload();
    await expect(control.locator('body')).toContainText('录制中');
    await expect(control.locator('.ms-badge.red')).toHaveText(STEPS + ' 步');
    await expect(control.locator('.steps li.older')).toContainText('前 ' + (STEPS - 30) + ' 步已折叠');
    await expect(control.locator('.steps li:not(.older)')).toHaveCount(30);
    await expect(control.locator('.steps li:not(.older)').first().locator('.i')).toHaveText(String(STEPS - 29));
    await expect(control.locator('.steps li:not(.older)').last().locator('.i')).toHaveText(String(STEPS));
    await expect.poll(() => control.locator('.steps img.thumb').count(), { timeout: 15000 }).toBeGreaterThan(0);
    expect(await control.locator('.steps img.thumb').count()).toBeLessThanOrEqual(30);
    const sideErrors: string[] = [];
    control.on('pageerror', (e) => sideErrors.push(String(e)));
    await control.waitForTimeout(2500); // 覆盖多轮 900ms 轮询与状态广播
    expect(sideErrors).toEqual([]);

    await clearRecordingSession(ext);

    // 编辑器：900 张卡片全部挂载，但 canvas 只为视口可见卡片烘焙
    const editor = await openExtPage(ext, `editor.html?id=${seed.guideId}`);
    const editorErrors: string[] = [];
    editor.on('pageerror', (e) => editorErrors.push(String(e)));
    await expect(editor.locator('.step-card')).toHaveCount(STEPS);
    // 只有视口附近的卡片完成烘焙（8x8 有效位图）；离屏卡片 canvas 保持默认 300x150 且未持有用户位图
    await expect.poll(() => editor.evaluate(() =>
      [...document.querySelectorAll<HTMLCanvasElement>('canvas.shot')].filter((c) => c.width === 8 && c.height === 8).length,
    )).toBeGreaterThan(0);
    const canvases = await editor.evaluate(() => {
      const all = [...document.querySelectorAll<HTMLCanvasElement>('canvas.shot')];
      return { total: all.length, baked: all.filter((c) => c.width === 8 && c.height === 8).length };
    });
    expect(canvases.total).toBe(STEPS);
    expect(canvases.baked, '仅视口附近应烘焙位图，不应 900 张全烘焙').toBeLessThan(30);
    expect(editorErrors).toEqual([]);
  } finally { await cleanup(ext); }
});

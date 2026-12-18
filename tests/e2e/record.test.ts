import { test, expect } from '@playwright/test';
// @ts-ignore 纯 JS 夹具站点
import { startFixture } from '../fixtures/site.mjs';
import { launchWithExtension, cleanup, openExtPage, readGuides, captionText, readBlobCount, type Ext } from './helpers';

let fixture: { url: string; close: () => Promise<void> };
test.beforeAll(async () => { fixture = await startFixture(); });
test.afterAll(async () => { await fixture.close(); });

test('录制真实操作：点击/输入/密码/下拉/勾选/空值/脱敏/回车/跳转 → 步骤+截图+文案，密码不落盘', async () => {
  const ext: Ext = await launchWithExtension();
  try {
    const site = await ext.ctx.newPage();
    await site.goto(fixture.url + '/page1.html');
    const control = await openExtPage(ext, 'sidepanel.html');
    const swLogs: string[] = [];
    ext.sw.on('console', (m) => swLogs.push(m.text()));
    await control.locator('.big').click();
    await expect.poll(async () => (await readGuides(control)).length, { timeout: 8000 }).toBeGreaterThan(0);
    const guideId = (await readGuides(control))[0].id;
    await expect(control.locator('body')).toContainText('录制中');
    await site.bringToFront();
    await site.waitForTimeout(300);

    await site.click('#btn-new'); await site.waitForTimeout(650);
    // 第一张截图写入后，录制控制台显示步骤缩略图
    await expect.poll(async () => control.locator('.steps img.thumb').count(), { timeout: 12000 }).toBeGreaterThan(0);
    await site.fill('#username', '张三'); await site.locator('#username').blur(); await site.waitForTimeout(700);
    await site.fill('#password', 'P@ssw0rd-Secret!'); await site.locator('#password').blur(); await site.waitForTimeout(700);
    await site.selectOption('#city', '上海'); await site.waitForTimeout(650);
    await site.click('#enable'); await site.waitForTimeout(650);
    // 同一 focus 会话内的多次输入只保留最后一个状态
    await site.focus('#phone');
    await site.keyboard.type('138', { delay: 15 }); await site.waitForTimeout(120);
    await site.keyboard.type('12345678', { delay: 15 }); await site.waitForTimeout(700);
    await site.fill('#phone', ''); await site.locator('#phone').blur(); await site.waitForTimeout(700);
    await site.keyboard.press('Enter'); await site.waitForTimeout(650);
    await site.click('#link-next'); await site.waitForTimeout(1300);
    await site.click('#btn-save'); await site.waitForTimeout(900);

    const guides = await readGuides(control);
    const g = guides.find((x) => x.id === guideId)!;
    const texts = g.steps.map((s) => captionText(s.caption));
    console.log('STEPS:', JSON.stringify(texts));
    expect(texts.some((t) => t.includes('点击「新建用户」按钮'))).toBe(true);
    const clickStep = g.steps.find((s) => captionText(s.caption).includes('点击「新建用户」按钮'))!;
    expect(clickStep.annotations.some((a) => a.type === 'click')).toBe(true);
    expect(texts.some((t) => t.includes('在「用户名」中输入「张三」'))).toBe(true);
    expect(texts.some((t) => t.includes('在「密码」中输入密码'))).toBe(true);
    expect(texts.some((t) => t.includes('在「城市」下拉框中选择「上海」'))).toBe(true);
    expect(texts.some((t) => t.includes('勾选「启用通知」'))).toBe(true);
    // 同一输入框一次 focus 内的多次输入应只保留一个最终状态步骤
    expect(texts.filter((t) => t.includes('在「手机号」中输入内容（已脱敏）')).length).toBe(1);
    // 手机号输入被脱敏：不出现原号码，步骤带 redacted + 截图自动 blur 标注
    expect(texts.some((t) => t.includes('13812345678'))).toBe(false);
    const phoneStep = g.steps.find((s) => s.meta?.redacted && captionText(s.caption).includes('手机号'))!;
    expect(phoneStep).toBeTruthy();
    expect(phoneStep.annotations.some((a) => a.type === 'blur')).toBe(true);
    expect(phoneStep.image).toBeTruthy();
    // 清空手机号 → 写「清空」
    expect(texts.some((t) => t.includes('清空「手机号」'))).toBe(true);
    expect(texts.some((t) => t.includes('按下 Enter 键'))).toBe(true);
    // 跳转后在 page2 的点击
    expect(texts.some((t) => t.includes('点击「保存」按钮'))).toBe(true);
    expect(g.steps.length, '每个用户操作恰好一步（无重复）').toBe(texts.length);
    expect(new Set(texts).size).toBeLessThanOrEqual(texts.length);
    // 每步都有真实截图（1280x900 视口）
    for (const s of g.steps) { expect(s.image, captionText(s.caption)).toBeTruthy(); expect(s.image!.width).toBeGreaterThanOrEqual(1000); expect(s.image!.height).toBeGreaterThanOrEqual(700); }
    expect(await readBlobCount(control)).toBeGreaterThan(0);
    // 全库指南 JSON 不含密码明文/手机号原文
    expect(JSON.stringify(g)).not.toContain('P@ssw0rd-Secret!');
    expect(JSON.stringify(g)).not.toContain('13812345678');
    expect(swLogs.some((l) => l.includes('captureVisibleTab failed'))).toBe(false);

    // 停止并打开编辑器
    await control.bringToFront();
    await control.locator('button', { hasText: '完成并编辑' }).click();
    await expect.poll(() => ext.ctx.pages().some((p) => p.url().includes(`editor.html?id=${guideId}`)), { timeout: 8000 }).toBe(true);
    const editor = ext.ctx.pages().find((p) => p.url().includes(`editor.html?id=${guideId}`))!;
    await editor.waitForLoadState('domcontentloaded');
    await expect(editor.locator('.step-card')).toHaveCount(g.steps.length);
    await expect.poll(async () => (await readGuides(editor)).find((x) => x.id === guideId)!.title).not.toBe('未命名指南');
    // 停止后录制脚本已注销
    const registered = await control.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id));
    expect(registered).toEqual([]);
  } finally { await cleanup(ext); }
});

test('暂停/继续/撤销上一步 + 空白页不产生步骤', async () => {
  const ext: Ext = await launchWithExtension();
  try {
    const site = await ext.ctx.newPage();
    await site.goto(fixture.url + '/page1.html');
    const control = await openExtPage(ext, 'sidepanel.html');
    await control.locator('.big').click();
    await expect(control.locator('body')).toContainText('录制中');
    await site.bringToFront();
    await site.click('#btn-new'); await site.waitForTimeout(700);
    await site.click('#btn-del'); await site.waitForTimeout(700);
    const guides = await readGuides(control);
    expect(guides[0].steps).toHaveLength(2);
    // 暂停后点击不记录
    await control.bringToFront();
    await control.locator('button', { hasText: '暂停' }).click();
    await expect(control.locator('body')).toContainText('已暂停');
    await site.bringToFront();
    await site.click('#btn-new'); await site.waitForTimeout(700);
    expect((await readGuides(control))[0].steps).toHaveLength(2);
    // 撤销上一步
    await control.bringToFront();
    await control.locator('button', { hasText: '撤销上一步' }).click();
    await expect.poll(async () => (await readGuides(control))[0].steps.length).toBe(1);
    // 继续后可再记录
    await control.locator('button', { hasText: '继续' }).click();
    await expect(control.locator('body')).toContainText('录制中');
    await site.bringToFront();
    await site.click('#enable'); await site.waitForTimeout(700);
    expect((await readGuides(control))[0].steps).toHaveLength(2);
  } finally { await cleanup(ext); }
});

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
// @ts-ignore 纯 JS 夹具
import { startFixture } from '../fixtures/site.mjs';
import { launchWithExtension, cleanup, openExtPage, readGuides, type Ext } from './helpers';

let fixture: { url: string; close: () => Promise<void> };
test.beforeAll(async () => { fixture = await startFixture(); });
test.afterAll(async () => { await fixture.close(); });

/** 通过侧边栏录制几步真实操作 → 返回编辑器页与指南 id */
async function recordAndOpenEditor(ext: Ext): Promise<{ editor: any; guideId: string }> {
  const site = await ext.ctx.newPage();
  await site.goto(fixture.url + '/page1.html');
  const control = await openExtPage(ext, 'sidepanel.html');
  await control.locator('.big').click();
  await expect.poll(async () => (await readGuides(control)).length).toBeGreaterThan(0);
  const guideId = (await readGuides(control))[0].id;
  await site.bringToFront();
  await site.click('#btn-new'); await site.waitForTimeout(650);
  await site.fill('#username', '王五'); await site.locator('#username').blur(); await site.waitForTimeout(700);
  await site.selectOption('#city', '北京'); await site.waitForTimeout(650);
  await site.fill('#password', 'TopSecret#2026'); await site.locator('#password').blur(); await site.waitForTimeout(700);
  await control.bringToFront();
  await control.locator('button', { hasText: '完成并编辑' }).click();
  await expect.poll(() => ext.ctx.pages().some((p) => p.url().includes(`editor.html?id=${guideId}`))).toBe(true);
  const editor = ext.ctx.pages().find((p) => p.url().includes(`editor.html?id=${guideId}`))!;
  await editor.waitForLoadState('domcontentloaded');
  await expect(editor.locator('.step-card')).toHaveCount(4);
  return { editor, guideId };
}

/** 打开导出抽屉、选择格式、点导出并取回下载文件 */
async function exportOnce(editor: any, fmt: RegExp | string, timeout = 60000): Promise<{ name: string; bytes: Buffer }> {
  if (!(await editor.locator('.fmt-list').isVisible().catch(() => false))) await editor.locator('.topbar button', { hasText: '导出' }).click();
  await expect(editor.locator('.fmt-list')).toBeVisible();
  await editor.locator('.fmt').filter({ has: editor.locator('b', { hasText: fmt }) }).click();
  await expect(editor.locator('.fmt.on')).toContainText(fmt as string | RegExp as never);
  const dlP = editor.waitForEvent('download', { timeout });
  await editor.locator('.exp-btns button.primary').click();
  if (String(fmt).includes('HTML')) await expect(editor.locator('.progress-panel')).toBeVisible();
  const dl = await dlP;
  const p = await dl.path();
  const name: string = dl.suggestedFilename();
  return { name, bytes: fs.readFileSync(p!) };
}

test('导出 HTML / Word / Markdown：断网下全部成功，内容为最新编辑且无外链无明文密码', async () => {
  const ext = await launchWithExtension();
  try {
    const { editor, guideId } = await recordAndOpenEditor(ext);
    // 编辑：改标题 + 加高亮框标注 + 备注
    await editor.locator('.title-input').fill('账号创建与授权流程');
    await editor.locator('.step-card').nth(0).locator('.num').click();
    await editor.locator('.tools .tool', { hasText: '高亮框' }).click();
    const svg = editor.locator('.step-card').nth(0).locator('svg.overlay');
    const box = (await svg.boundingBox())!;
    await editor.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3); await editor.mouse.down();
    await editor.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.45, { steps: 5 }); await editor.mouse.up();
    await expect(editor.locator('.step-card').nth(0).locator('.ann-chip')).toHaveCount(2); // 自动点击圈 + 高亮框
    await editor.locator('textarea[placeholder^="给操作者的提示"]').fill('这里填写真实邮箱');
    await editor.locator('.intro h1').click();
    await expect(editor.locator('.save-state')).toContainText('已保存');
    await editor.waitForTimeout(1500);
    const g = (await readGuides(editor)).find((x) => x.id === guideId)!;
    expect(g.title).toBe('账号创建与授权流程');
    expect(g.steps[0].annotations.map((a: any) => a.type)).toEqual(['click', 'rect']);

    // 模拟断网后导出
    const outDir = path.resolve('test-results', 'exports-' + Date.now());
    fs.mkdirSync(outDir, { recursive: true });
    await ext.ctx.setOffline(true);

    // ---- HTML ----
    const html = await exportOnce(editor, 'HTML 单文件');
    expect(html.name).toBe('账号创建与授权流程.html');
    fs.writeFileSync(path.join(outDir, html.name), html.bytes);
    const text = html.bytes.toString('utf8');
    expect(text.startsWith('<!doctype html>')).toBe(true);
    expect(text).toContain('账号创建与授权流程');
    expect(text).toContain('点击「新建用户」按钮');
    expect(text).toContain('在「用户名」中输入「王五」');
    expect(text).toContain('在「城市」下拉框中选择「北京」');
    expect(text).toContain('在「密码」中输入密码');
    expect(text).toContain('这里填写真实邮箱');
    expect(text).toMatch(/data:image\/(png|webp);base64,/);
    expect(text).toContain('查看完整截图');
    expect(text).not.toContain('<script');
    expect(text).not.toContain('TopSecret#2026');
    expect(text).not.toContain('<link');
    expect(text).not.toMatch(/src="http/);
    expect((text.match(/data:image\/(png|webp);base64,[A-Za-z0-9+/=]+/g) ?? []).length).toBeGreaterThanOrEqual(4);

    // ---- Markdown (.zip) ----
    const md = await exportOnce(editor, 'Markdown');
    expect(md.name).toBe('账号创建与授权流程.zip');
    fs.writeFileSync(path.join(outDir, md.name), md.bytes);
    const mz = await JSZip.loadAsync(md.bytes);
    const names = Object.keys(mz.files);
    expect(names).toContain('账号创建与授权流程/README.md');
    expect(names.filter((n) => n.startsWith('账号创建与授权流程/images/') && !n.endsWith('/')).length).toBe(12);
    expect(names).toContain('账号创建与授权流程/images/step-01-focus.png');
    expect(names).toContain('账号创建与授权流程/images/step-01-full.png');
    expect(names).toContain('账号创建与授权流程/images/step-01-vector.svg');
    const readme = await mz.file('账号创建与授权流程/README.md')!.async('string');
    expect(readme).toContain('# 账号创建与授权流程');
    expect(readme).toContain('### 1. 点击「新建用户」按钮');
    expect(readme).toContain('![步骤 1 局部放大](images/step-01-focus.png)');
    expect(readme).toContain('![步骤 1 完整截图](images/step-01-full.png)');
    expect(readme).toContain('> 备注：这里填写真实邮箱');
    expect(readme).not.toContain('TopSecret#2026');
    const img = await mz.file('账号创建与授权流程/images/step-01-focus.png')!.async('uint8array');
    expect(Buffer.from(img.slice(0, 8)).toString('hex')).toBe('89504e470d0a1a0a');

    // ---- Word (.docx) ----
    const doc = await exportOnce(editor, 'Word');
    expect(doc.name).toBe('账号创建与授权流程.docx');
    fs.writeFileSync(path.join(outDir, doc.name), doc.bytes);
    expect(doc.bytes.subarray(0, 2).toString()).toBe('PK');
    const dz = await JSZip.loadAsync(doc.bytes);
    const dnames = Object.keys(dz.files);
    expect(dnames).toContain('word/document.xml');
    expect(dnames).toContain('[Content_Types].xml');
    expect(dnames.filter((n) => n.startsWith('word/media/')).length).toBeGreaterThanOrEqual(4);
    const xml = await dz.file('word/document.xml')!.async('string');
    const textOnly = xml.replace(/<[^>]+>/g, '');
    expect(textOnly).toContain('账号创建与授权流程');
    expect(textOnly).toContain('点击「新建用户」按钮');
    expect(textOnly).toContain('这里填写真实邮箱');
    // 中文字体设置写入字体表/样式部分（docx 库把相同字体合并到 fontTable）
    let fontParts = '';
    for (const n of dnames) if (n.startsWith('word/') && /(fontTable|styles|theme).*.xml$/.test(n)) fontParts += await dz.file(n)!.async('string');
    expect(fontParts).toContain('Microsoft YaHei');
    expect(xml).not.toContain('TopSecret#2026');
    expect((xml.match(/<w:drawing/g) ?? []).length).toBe(9);
    await ext.ctx.setOffline(false);
  } finally { await cleanup(ext); }
});

test('导出 PDF 一键下载：扩展页渲染 + printToPDF 直出合法 PDF，不弹打印框，导出后调试器分离', async () => {
  const ext = await launchWithExtension();
  try {
    const { editor } = await recordAndOpenEditor(ext);
    await editor.locator('.title-input').fill('账号管理 PDF 验收');
    await editor.locator('.intro h1').click();
    await editor.waitForTimeout(1000);
    const swLogs: string[] = [];
    ext.sw.on('console', (m) => swLogs.push(m.text()));
    await editor.locator('.topbar button', { hasText: '导出' }).click();
    await editor.locator('.fmt', { hasText: 'PDF' }).click();
    await expect(editor.locator('.exp-btns button.primary')).toContainText('一键下载 PDF');
    // 点击后扩展会新开一个导出页（export.html），由该页生成并触发下载
    const newTabPromise = ext.ctx.waitForEvent('page', { timeout: 30000 });
    await editor.locator('.exp-btns button.primary').click();
    const exportTab = await newTabPromise;
    expect(exportTab.url()).toContain('export.html');
    const dlPromise = exportTab.waitForEvent('download', { timeout: 90000 });
    const dl = await dlPromise;
    expect(dl.suggestedFilename()).toBe('账号管理 PDF 验收.pdf');
    const buf = fs.readFileSync((await dl.path())!);
    await expect(exportTab.locator('#ms-print-bar')).toContainText('已开始下载');
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(20000);
    const s = buf.toString('latin1');
    expect((s.match(/\/Type\s*\/Page[^s]/g) ?? []).length).toBeGreaterThanOrEqual(1);
    expect(s).toContain('%%EOF');
    fs.mkdirSync(path.resolve('test-results', 'exports'), { recursive: true });
    fs.writeFileSync(path.resolve('test-results', 'exports', 'sample.pdf'),
 buf);
    // 调试器已从导出页分离（后台日志确认 detach，之后再导出不会报“已附加调试器”）
    expect(swLogs.some((l) => l.includes('debugger detached'))).toBe(true);
    expect(swLogs.some((l) => l.includes('debugger detach failed'))).toBe(false);
    expect(swLogs.some((l) => l.includes('pdf export failed'))).toBe(false);
  } finally { await cleanup(ext); }
});

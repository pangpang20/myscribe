import { test, expect } from '@playwright/test';
import http from 'node:http';
import { launchWithExtension, cleanup, openExtPage, readGuides, captionText } from './helpers';

test('滚动与输入文字触发的请求不记录到步骤', async () => {
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith('/api/')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, from: req.url }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>API 过滤</title></head><body style="height:2000px">
<input id="q" placeholder="搜索">
<script>
let t;
document.getElementById('q').addEventListener('input', (e) => {
  clearTimeout(t);
  t = setTimeout(() => fetch('/api/suggest?q=' + encodeURIComponent(e.target.value)).then(r => r.json()), 100);
});
</script></body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  const ext = await launchWithExtension();
  try {
    const page = await ext.ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    const control = await openExtPage(ext, 'sidepanel.html');
    await control.locator('.big').click();
    await expect(control.locator('body')).toContainText('录制中');
    await page.bringToFront();
    await page.waitForTimeout(300);
    // 输入文字触发 /api/suggest
    await page.fill('#q', 'abc');
    await page.waitForTimeout(1200);
    // 滚动（夹具页很高）不应产生 API 记录
    await page.evaluate(() => window.scrollTo(0, 1200));
    await page.waitForTimeout(1200);
    await control.bringToFront();
    await control.locator('button', { hasText: '完成并编辑' }).click();
    const guideId = (await readGuides(control))[0].id;
    const g = (await readGuides(control)).find((x) => x.id === guideId)!;
    const inputStep = g.steps.find((s) => captionText(s.caption).includes('输入'));
    expect(inputStep).toBeTruthy();
    expect((inputStep as any).apiRecords ?? []).toHaveLength(0);
    const scrollStep = g.steps.find((s) => s.action === 'scroll');
    if (scrollStep) expect((scrollStep as any).apiRecords ?? []).toHaveLength(0);
    // 没有任何步骤携带 /api/suggest
    for (const s of g.steps) {
      expect(JSON.stringify((s as any).apiRecords ?? [])).not.toContain('/api/suggest');
    }
  } finally {
    await cleanup(ext);
    await new Promise<void>((r) => server.close(() => r()));
  }
});

import { test, expect } from '@playwright/test';
import http from 'node:http';
import { launchWithExtension, cleanup, openExtPage, readGuides, captionText, type Ext } from './helpers';

async function startApiSite() {
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith('/api/')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, url: req.url }));
      return;
    }
    if (req.url === '/ping') {
      res.writeHead(200, { 'content-type': 'text/plain' }); res.end('pong'); return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>噪声过滤</title></head><body>
<button id="go">加载</button>
<script>
document.getElementById('go').onclick = () => {
  fetch('/api/orders').then(r=>r.json());
  fetch('/api/internal/debug').then(r=>r.json());
  fetch('/ping').then(r=>r.text());
};
</script></body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

/** 在扩展设置页写入过滤配置 */
async function setNoiseSettings(ext: Ext, patch: { exclude?: string; include?: string; defaultRules?: boolean }) {
  const settings = await openExtPage(ext, 'library.html');
  await settings.locator('.nav button', { hasText: '设置与数据' }).click();
  // 直接写 IndexedDB 更稳定（UI 输入已由单测覆盖）
  await settings.evaluate(async (p) => {
    const db: IDBDatabase = await new Promise((res, rej) => { const r = indexedDB.open('myscribe'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const row: any = await new Promise((res) => { const rq = db.transaction('settings').objectStore('settings').get('settings'); rq.onsuccess = () => res(rq.result); });
    const cur = row?.value ?? {};
    const next = {
      ...cur,
      captureApi: true,
      apiFilterDefaultRules: p.defaultRules !== false,
      apiExcludeKeywords: p.exclude ?? '',
      apiIncludeKeywords: p.include ?? '',
    };
    await new Promise<void>((res, rej) => { const rq = db.transaction('settings', 'readwrite').objectStore('settings').put({ key: 'settings', value: next }); rq.onsuccess = () => res(); rq.onerror = () => rej(rq.error); });
    db.close();
  }, patch);
  return settings;
}

test('API 噪声过滤：默认规则与自定义排除生效', async () => {
  const site = await startApiSite();
  const ext = await launchWithExtension();
  try {
    await setNoiseSettings(ext, { exclude: '/api/internal' });
    const page = await ext.ctx.newPage();
    await page.goto(site.url + '/');
    const control = await openExtPage(ext, 'sidepanel.html');
    await control.locator('.big').click();
    await expect(control.locator('body')).toContainText('录制中');
    await page.bringToFront();
    await page.click('#go');
    await page.waitForTimeout(1800);
    await control.bringToFront();
    await control.locator('button', { hasText: '完成并编辑' }).click();
    const guideId = (await readGuides(control))[0].id;
    const g = (await readGuides(control)).find((x) => x.id === guideId)!;
    const urls = g.steps.flatMap((s) => ((s as any).apiRecords ?? []).map((r: any) => r.url));
    expect(urls.some((u: string) => u.includes('/api/orders'))).toBe(true);
    expect(urls.some((u: string) => u.includes('/api/internal'))).toBe(false);
    expect(urls.some((u: string) => u.includes('/ping'))).toBe(false);
  } finally {
    await cleanup(ext);
    await site.close();
  }
});

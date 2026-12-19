import { test, expect } from '@playwright/test';
import http from 'node:http';
import { launchWithExtension, cleanup, openExtPage, readGuides, captionText } from './helpers';

/** 起一个带 API 的站点：页面点击后发起 POST /api/hello */
async function startApiSite() {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.url?.startsWith('/api/')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, token: 'tk_resp_secret', echo: body }));
      } else {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>API 夹具</title></head><body>
<h1>API 夹具</h1>
<button id="go">发起请求</button>
<script>
document.getElementById('go').addEventListener('click', () => {
  fetch('/api/hello?user=zhangsan&password=secret123', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user: 'zhangsan', pwd: 'secret123', token: 'tk_req_secret' }),
  }).then((r) => r.text()).then(() => { document.title = 'done'; });
});
</script></body></html>`);
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test('录制期间捕获 API 请求信息并写入步骤，导出文件包含脱敏后的 API 区块', async () => {
  const site = await startApiSite();
  const ext = await launchWithExtension();
  try {
    const page = await ext.ctx.newPage();
    await page.goto(site.url + '/');
    const control = await openExtPage(ext, 'sidepanel.html');
    await control.locator('.big').click();
    await expect(control.locator('body')).toContainText('录制中');
    await page.bringToFront();
    await page.click('#go');
    await page.waitForTimeout(2500);
    // 停止并打开编辑器
    await control.locator('button', { hasText: '完成并编辑' }).click();
    await expect.poll(() => ext.ctx.pages().some((p) => p.url().includes('editor.html'))).toBe(true);
    const editor = ext.ctx.pages().find((p) => p.url().includes('editor.html'))!;
    await editor.waitForLoadState('domcontentloaded');
    const guideId = new URL(editor.url()).searchParams.get('id')!;
    const g = (await readGuides(editor)).find((x) => x.id === guideId)!;
    const withApi = g.steps.find((s) => (s as any).apiRecords?.length);
    expect(withApi, '至少一步应捕获到 API 记录').toBeTruthy();
    const rec = (withApi as any).apiRecords[0];
    expect(rec.method).toBe('POST');
    expect(rec.url).toContain('/api/hello');
    expect(rec.query.map((q: any) => q.name)).toContain('user');
    expect(rec.requestBody.params.map((p: any) => p.name)).toContain('pwd');
    expect(rec.status).toBe(200);
    expect(rec.responseBody).toBeTruthy();
    // 敏感值必须已脱敏（密码 / token / 手机号）
    const dump = JSON.stringify(withApi);
    expect(dump).not.toContain('secret123');
    expect(dump).not.toContain('tk_req_secret');
    expect(dump).not.toContain('tk_resp_secret');
    expect(rec.query.find((q: any) => q.name === 'password').value).toBe('••••••');
    // 导出 HTML：完整图下方应出现 API 区块
    await editor.locator('.topbar button', { hasText: '导出' }).click();
    await editor.locator('.fmt', { hasText: 'HTML 单文件' }).click();
    const dlP = editor.waitForEvent('download', { timeout: 60000 });
    await editor.locator('.exp-btns button.primary').click();
    const dl = await dlP;
    const html = await (await import('node:fs/promises')).readFile(await dl.path()!, 'utf8');
    expect(html).toContain('API 请求信息');
    expect(html).toContain('POST');
    expect(html).toContain('/api/hello');
    expect(html).not.toContain('secret123');
  } finally {
    await cleanup(ext);
    await site.close();
  }
});

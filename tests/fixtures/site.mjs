// E2E 夹具站点：纯 Node http，无依赖
import http from 'node:http';
const page1 = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>账号管理 - 夹具</title>
<style>body{font-family:sans-serif;margin:0;padding:24px;background:#fff}h1{font-size:22px}label{display:block;margin:10px 0 4px}.row{display:flex;gap:12px;align-items:center;margin:8px 0}button,a.btn{padding:8px 14px;border-radius:8px;border:1px solid #ccc;background:#f6f7fb;text-decoration:none;color:#111}input,select{padding:6px 10px;border:1px solid #bbb;border-radius:6px;width:240px}#tall{height:1400px}</style></head>
<body><h1>账号管理</h1>
<div class="row"><button id="btn-new" data-testid="new-user">新建用户</button><button id="btn-del" class="danger">删除用户</button><span role="tab" aria-selected="true">概览</span><span role="tab" aria-selected="false">权限</span></div>
<label for="username">用户名</label><input id="username" name="username" placeholder="用户名">
<label for="password">密码</label><input id="password" name="password" type="password" placeholder="密码">
<label for="phone">手机号</label><input id="phone" name="phone" placeholder="手机号">
<label for="city">城市</label><select id="city" name="city"><option>杭州</option><option>上海</option><option>北京</option></select>
<div class="row"><input type="checkbox" id="enable"><label for="enable" style="margin:0">启用通知</label></div>
<div class="row"><a class="btn" id="link-next" href="/page2.html">下一步</a></div>
<div id="tall"></div>
<script>
document.getElementById('btn-new').addEventListener('click', () => document.getElementById('message')?.remove());
document.body.insertAdjacentHTML('beforeend', '<div id="message"></div>');
</script></body></html>`;
const page2 = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>确认信息 - 夹具</title><style>body{font-family:sans-serif;padding:24px}button{padding:8px 14px;margin-top:12px}</style></head>
<body><h1>确认信息</h1><p>请确认以上账号设置。</p><button id="btn-save">保存</button></body></html>`;
export function startFixture() {
  const server = http.createServer((req, res) => {
    const url = (req.url || '/').split('?')[0];
    if (url === '/page2.html') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(page2); return; }
    if (url === '/iframe.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body><h1>iframe 宿主</h1><iframe src="/page2.html" width="400" height="200"></iframe></body></html>`);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page1);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ url: `http://127.0.0.1:${addr.port}`, close: () => new Promise((r) => server.close(r)) });
    });
  });
}
if (process.argv[1] && process.argv[1].endsWith('site.mjs')) {
  const s = await startFixture();
  console.log('fixture:', s.url);
}

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchWithExtension, cleanup, openExtPage } from './helpers';

const SAMPLE_HTML = `<!doctype html><html><head><title>账号创建与授权流程</title></head><body>
<section class="step"><span class="num">1</span><div class="cap"><p>点击「新建用户」按钮</p></div><div class="note">备注：这里填写真实邮箱</div><div class="url">http://127.0.0.1:50791/page1.html</div></section>
<section class="step"><span class="num">2</span><div class="cap"><p>在「用户名」中输入「王五」</p></div><div class="url">http://127.0.0.1:50791/page1.html</div></section>
<section class="step"><span class="num">3</span><div class="cap"><p>在「城市」下拉框中选择「北京」</p></div><div class="url">http://127.0.0.1:50791/page1.html</div></section>
<section class="step"><span class="num">4</span><div class="cap"><p>在「密码」中输入密码</p></div><div class="url">http://127.0.0.1:50791/page1.html</div></section>
</body></html>`;

test('逆向分析页可加载，导入 HTML 后生成文档并可下载 Markdown', async () => {
  const ext = await launchWithExtension();
  try {
    const page = await openExtPage(ext, 'reverse.html');
    await expect(page.locator('h1')).toContainText('逆向分析');
    await expect(page.locator('body')).toContainText('选择 HTML 导出');

    const tmp = path.resolve('test-results', 'reverse-input-' + Date.now() + '.html');
    fs.mkdirSync(path.dirname(tmp), { recursive: true });
    fs.writeFileSync(tmp, SAMPLE_HTML, 'utf8');
    await page.locator('input[type=file]').count().catch(() => undefined);
    // UI 使用动态创建 input，这里直接触发按钮并注入文件 chooser
    const chooserP = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: '选择 HTML 导出' }).click();
    const chooser = await chooserP;
    await chooser.setFiles(tmp);

    await expect(page.locator('.summary')).toContainText('账号创建与授权流程');
    await expect(page.locator('.summary')).toContainText('4 步');
    await expect(page.locator('.summary')).toContainText('条待确认');
    await expect(page.locator('.preview pre')).toContainText('## 14. 附录：证据索引');
    await expect(page.locator('.preview pre')).toContainText('S4-CAPTION');

    const dlP = page.waitForEvent('download');
    await page.getByRole('button', { name: '导出 Markdown' }).click();
    const dl = await dlP;
    expect(dl.suggestedFilename()).toContain('逆向工程需求设计.md');
    const bytes = fs.readFileSync((await dl.path())!);
    expect(bytes.toString('utf8')).toContain('未观察到 API 请求信息');
  } finally { await cleanup(ext); }
});

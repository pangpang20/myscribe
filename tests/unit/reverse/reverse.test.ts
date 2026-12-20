import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { parseReverseHtml } from '@/reverse/parseHtml';
import { parseReverseMarkdownZip, projectFromGuide } from '@/reverse/parseMarkdownZip';
import { inferReverse } from '@/reverse/infer';
import { renderReverseMarkdown, renderReverseHtml, renderEvidenceJson } from '@/reverse/render';

const HTML = `<!doctype html><html><head><title>账号创建与授权流程</title></head><body>
<main><header><div class="meta">创建于 2026-12-19 20:19 · 共 4 步</div></header><nav class="toc"><ol></ol></nav><div class="steps">
<section class="step" id="step-1"><span class="num">1</span><div class="body"><div class="cap"><p>点击「新建用户」按钮</p></div><div class="shot"><img src="data:image/png;base64,AAAA" alt="步骤 1 局部放大"></div><details class="fullshot"><summary>查看完整截图</summary><img src="data:image/png;base64,BBBB" alt="步骤 1 完整截图"></details><div class="note">备注：这里填写真实邮箱</div><div class="url">http://127.0.0.1:50791/page1.html</div></div></section>
<section class="step" id="step-2"><span class="num">2</span><div class="body"><div class="cap"><p>在「用户名」中输入「王五」</p></div><img src="data:image/png;base64,CCCC" alt="步骤 2 局部放大"><div class="url">http://127.0.0.1:50791/page1.html</div></div></section>
<section class="step" id="step-3"><span class="num">3</span><div class="body"><div class="cap"><p>在「城市」下拉框中选择「北京」</p></div><img src="data:image/png;base64,DDDD" alt="步骤 3 局部放大"><div class="url">http://127.0.0.1:50791/page1.html</div></div></section>
<section class="step" id="step-4"><span class="num">4</span><div class="body"><div class="cap"><p>在「密码」中输入密码</p></div><img src="data:image/png;base64,EEEE" alt="步骤 4 局部放大"><div class="url">http://127.0.0.1:50791/page1.html</div></div></section>
</div></main></body></html>`;

describe('reverse html parser', () => {
  it('parses real MyScribe HTML evidence without executing scripts', () => {
    const p = parseReverseHtml(HTML, 'sample.html');
    expect(p.title).toBe('账号创建与授权流程');
    expect(p.steps).toHaveLength(4);
    expect(p.steps[0].caption).toBe('点击「新建用户」按钮');
    expect(p.steps[0].note).toBe('这里填写真实邮箱');
    expect(p.steps[0].pageUrl).toBe('http://127.0.0.1:50791/page1.html');
    expect(p.steps[0].images.focus).toContain('data:image/png;base64');
    expect(p.steps[0].images.full).toContain('data:image/png;base64');
    expect(p.evidences.some((e) => e.id === 'S1-NOTE')).toBe(true);
  });

  it('parses API block method and url', () => {
    const html = `<html><title>API</title><body><section class="step"><span class="num">1</span><div class="cap"><p>提交</p></div><div class="apiblock"><div class="apirec"><div class="apim"><span class="apimethod">POST</span><span class="apiurl">/api/users</span></div></div></div></section></body></html>`;
    const p = parseReverseHtml(html);
    expect(p.steps[0].apiRecords).toEqual([{ method: 'POST', url: '/api/users', rawHtml: true }]);
    expect(p.evidences.some((e) => e.kind === 'api')).toBe(true);
  });

  it('normalizes API paths and keeps observation evidence (inspired by HAR/OpenAPI tooling)', () => {
    const html = `<html><title>API</title><body><section class="step"><span class="num">1</span><div class="cap"><p>保存</p></div><div class="apiblock"><div class="apirec"><div class="apim"><span class="apimethod">POST</span><span class="apiurl">/api/users/123?token=abc</span></div></div><div class="apirec"><div class="apim"><span class="apimethod">POST</span><span class="apiurl">/api/users/456?token=xyz</span></div></div></div></section></body></html>`;
    const p = inferReverse(parseReverseHtml(html));
    const obs = p.findings.find((f) => f.id.startsWith('API-OBS-'));
    expect(obs).toBeTruthy();
    expect(obs!.statement).toContain('/api/users/{id}');
    expect(obs!.statement).toContain('共 2 次');
    expect(obs!.statement).toContain('敏感字段关键词');
  });

  it('escapes hostile title text in rendered markdown/html', () => {
    const hostile = parseReverseHtml('<title>&lt;script&gt;alert(1)&lt;/script&gt;</title>');
    const inferred = inferReverse(hostile);
    const md = renderReverseMarkdown(inferred);
    const out = renderReverseHtml(inferred);
    expect(md).not.toContain('<script>');
    expect(out).not.toContain('<script>alert');
    expect(out).toContain('<h1>');
  });
});

describe('reverse markdown zip parser', () => {
  it('parses README + manifest and prefers reverse-input.json', async () => {
    const zip = new JSZip();
    zip.file('demo/README.md', '# Demo\n\n## 步骤\n\n### 1. 点击「新建」按钮\n\n![局部](images/step-01-focus.png)\n');
    zip.file('demo/manifest.json', JSON.stringify({ title: 'Demo', steps: [{ index: 1, focus: 'images/step-01-focus.png', full: null }] }));
    const base = await zip.generateAsync({ type: 'uint8array' });
    const p1 = await parseReverseMarkdownZip(base, 'demo.zip');
    expect(p1.title).toBe('Demo');
    expect(p1.steps[0].caption).toBe('点击「新建」按钮');

    zip.file('demo/reverse-input.json', JSON.stringify({ schemaVersion: 1, title: 'Reverse Demo', steps: [{ index: 1, action: 'click', caption: '点击「创建」按钮', pageUrl: 'http://x.test/' }] }));
    const enhanced = await zip.generateAsync({ type: 'uint8array' });
    const p2 = await parseReverseMarkdownZip(enhanced, 'demo.zip');
    expect(p2.title).toBe('Reverse Demo');
    expect(p2.sourceType).toBe('reverse-json');
    expect(p2.steps[0].pageUrl).toBe('http://x.test/');
  });
});

describe('reverse inference and rendering', () => {
  it('infers fields, password, missing submit, no api, and title/step mismatch', () => {
    const p = inferReverse(parseReverseHtml(HTML));
    const sections = new Set(p.findings.map((f) => f.section));
    expect(sections.has('field')).toBe(true);
    expect(p.findings.some((f) => f.statement.includes('密码输入'))).toBe(true);
    expect(p.findings.some((f) => f.id === 'Q-SUBMIT')).toBe(true);
    expect(p.findings.some((f) => f.id === 'API-NONE')).toBe(true);
    expect(p.findings.some((f) => f.id === 'UC-02' && f.status === 'needs-confirmation')).toBe(true);
    expect(p.findings.some((f) => f.statement.includes('备注') && f.status === 'needs-confirmation')).toBe(true);
  });

  it('renders all required sections and evidence references', () => {
    const p = inferReverse(parseReverseHtml(HTML));
    const md = renderReverseMarkdown(p);
    expect(md).toContain('## 1. 文档信息');
    expect(md).toContain('## 14. 附录：证据索引');
    expect(md).toContain('S4-CAPTION');
    expect(md).toContain(' UC-01 ');
    const json = JSON.parse(renderEvidenceJson(p));
    expect(json.schemaVersion).toBe(1);
    expect(json.findings.length).toBe(p.findings.length);
  });

  it('builds project directly from current guide', () => {
    const p = projectFromGuide({ title: '新建用户', description: '', createdAt: 1, steps: [{ action: 'input', caption: { type: 'doc', blocks: [{ kind: 'p', spans: [{ t: 'text', v: '在「用户名」中输入「张三」' }] }] }, page: { url: 'http://x.test/' } }] });
    expect(p.sourceType).toBe('guide');
    expect(p.steps[0].caption).toBe('在「用户名」中输入「张三」');
    expect(inferReverse(p).findings.some((f) => f.section === 'field')).toBe(true);
  });
});

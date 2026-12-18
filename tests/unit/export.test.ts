import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { renderHtmlDocument, spansToHtml, safeAccent } from '@/export/html';
import { renderMarkdown, spansToMd, textNodeToMd, mdEscape } from '@/export/markdown';
import { docxColor, fitSize, imageTypeOf, exportDocx } from '@/export/docx';
import { sanitizeFileName, timestampSlug, formatDate, buildExportModel, type ImageResolver, type ExportModel } from '@/export/model';
import { exportHtml, exportMarkdown, exportWord } from '@/export/index';
import { DEFAULT_EXPORT_OPTIONS, type ExportOptions, type Guide, type Step, type TextNode } from '@/core/types';
import { textNodeFromString } from '@/core/text';

const doc = (s: string): TextNode => textNodeFromString(s);

function makeStep(i: number, over: Partial<Step> = {}): Step {
  return {
    id: 's' + i, action: 'click', createdAt: 1700000000000 + i,
    caption: doc(`第${i}步点击「保存」`), page: { url: 'https://example.test/' + i, title: '页面 ' + i },
    meta: {}, image: { blobId: 'a'.repeat(64), width: 4, height: 3 },
    view: { crop: { x: 0, y: 0, w: 800, h: 500 }, zoomLevel: 1 }, annotations: [], ...over,
  };
}
function makeGuide(): Guide {
  return {
    id: 'g1', schemaVersion: 1, title: '账号管理指南', description: '描述第一行\n描述<第二行>', author: '陈云亮',
    createdAt: 1700000000000, updatedAt: 1700000005000, folderId: null, favorite: false, deletedAt: null,
    theme: { accentColor: '#ff5500', showNumbers: true, showFooter: true }, versionSeq: 0,
    steps: [
      makeStep(1, { caption: doc('点击「新建用户」按钮 <script>alert(1)</script>'), note: '这是备注 & 说明' }),
      makeStep(2, { caption: doc('在「用户名」中输入「张三」'), note: undefined, image: null, action: 'input' }),
      makeStep(3, { caption: doc('在「城市」下拉框中选择「杭州」'), note: '含星号与链接' }),
    ],
  };
}

const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0, 5, 0, 1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);

async function modelFor(guide: Guide, opts: Partial<ExportOptions> = {}): Promise<ExportModel> {
  const o: ExportOptions = { ...DEFAULT_EXPORT_OPTIONS, now: 1700000100000, ...opts };
  const resolver: ImageResolver = {
    resolveStep: async (s) => (s.image ? { blob: new Blob([pngBytes], { type: 'image/png' }), ext: 'png' as const } : null),
    resolveStepFull: async (s) => (s.image ? { blob: new Blob([pngBytes], { type: 'image/png' }), ext: 'png' as const } : null),
    resolveCover: async (g) => (g.steps[0]?.image ? { blob: new Blob([pngBytes], { type: 'image/png' }), ext: 'png' } : null),
  };
  const m = await buildExportModel(guide, o, resolver);
  m.steps.forEach((s) => { if (s.image) { s.image.width = 800; s.image.height = 500; } });
  return m;
}

describe('buildExportModel', () => {
  it('按选项含/不含备注与封面，序号从 1 开始', async () => {
    const g = makeGuide();
    const m = await modelFor(g, { includeNotes: false, includeCover: false });
    expect(m.steps.map((s) => s.index)).toEqual([1, 2, 3]);
    expect(m.steps.every((s) => s.note === undefined)).toBe(true);
    expect(m.coverBlob).toBeNull();
    expect(m.steps[1].image).toBeNull();
    const m2 = await modelFor(g);
    expect(m2.steps[0].note).toContain('备注');
    expect(m2.coverBlob).not.toBeNull();
    expect(m2.steps[0].fullImage).not.toBeNull();
    expect(m2.steps[1].fullImage).toBeNull();
    expect(m2.exportedAt).toBe(1700000100000);
  });
  it('空指南也可生成模型', async () => {
    const m = await modelFor({ ...makeGuide(), steps: [], title: '' }, { includeCover: false });
    expect(m.title).toBe('未命名指南');
    expect(m.steps).toEqual([]);
  });
});

describe('HTML 导出', () => {
  it('转义用户文本，链接仅 http(s)', () => {
    const html = spansToHtml([{ t: 'text', v: '<img src=x onerror=alert(1)>' }, { t: 'a', href: 'javascript:alert(1)', c: [{ t: 'text', v: 'x' }] }, { t: 'a', href: 'https://ok.test', c: [{ t: 'text', v: 'ok' }] }]);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('href="https://ok.test"');
    expect(html).toContain('rel="noopener noreferrer"');
  });
  it('文档自包含：内联 CSS + dataUrl 图片；无脚本、无外链资源；用户文本被转义', async () => {
    const model = await modelFor(makeGuide());
    const images = new Map<number, string>([[0, 'data:image/png;base64,AAA'], [1, 'data:image/png;base64,AAA'], [3, 'data:image/png;base64,BBB']]);
    const html = renderHtmlDocument(model, images);
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('账号管理指南');
    expect(html).toContain('data:image/png;base64,AAA');
    expect(html).toContain('#ff5500');
    expect(html).not.toContain('<script');
    expect(html).not.toMatch(/<link[^>]+href=/i);
    expect(html).not.toContain('@import');
    expect(html).not.toContain('url(http');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('</script>');
    expect(html).toContain('备注：这是备注 &amp; 说明');
    expect(html).toContain('由 MyScribe 本地导出');
    expect(html).toContain('1. 点击「新建用户」按钮');
    expect(html).toContain('2. 在「用户名」中');
    expect((html.match(/class="step"/g) ?? []).length).toBe(3);
  });
  it('安全主题色回退；forPrint 加 class；无页脚开关生效', async () => {
    const model = await modelFor({ ...makeGuide(), theme: { accentColor: 'red;}', showNumbers: true, showFooter: false }, description: '' });
    expect(safeAccent(model.accentColor)).toBe('#2b5cff');
    const html = renderHtmlDocument({ ...model, accentColor: 'bad' }, new Map(), { forPrint: true });
    expect(html).toContain('<body class="print">');
    expect(html).not.toContain('<footer>');
    expect(html).toContain('#2b5cff');
  });
  it('exportHtml 输出 text/html Blob 与清洗后的文件名', async () => {
    const model = await modelFor({ ...makeGuide(), title: 'a/b:c*?"<>|d' });
    const f = await exportHtml(model);
    expect(f.fileName).toBe('a_b_c______d.html');
    expect(f.mime).toBe('text/html');
    const text = await f.blob.text();
    expect(text.startsWith('<!doctype html>')).toBe(true);
    expect(text).toContain('data:image/png;base64,');
  });
});

describe('Markdown 导出', () => {
  it('行内转义与样式', () => {
    expect(mdEscape('a*b_c[d]')).toBe('a\*b\_c\[d\]');
    const rich = spansToMd([{ t: 'b', c: [{ t: 'text', v: '粗' }] }, { t: 'text', v: ' ' }, { t: 'i', c: [{ t: 'text', v: '斜' }] }, { t: 'u', c: [{ t: 'text', v: '下' }] }, { t: 'code', c: [{ t: 'text', v: 'code' }] }]);
    expect(rich).toBe('**粗** *斜*<u>下</u>`code`');
    expect(spansToMd([{ t: 'a', href: 'https://a.test/x y', c: [{ t: 'text', v: '链接' }] }])).toBe('[链接](https://a.test/x%20y)');
  });
  it('文档结构：标题、描述引用、步骤标题、图片相对路径、备注', () => {
    const r = renderMarkdown({
      title: '标题', description: '说明', author: '我', createdAtText: '2026-12-18',
      steps: [
        { index: 1, caption: doc('点击「保存」'), imagePath: 'images/step-01.png', hasImage: true, note: '备注' },
        { index: 2, caption: doc('无图步骤'), imagePath: null, hasImage: false },
      ],
    });
    expect(r.markdown).toContain('# 标题');
    expect(r.markdown).toContain('> 说明');
    expect(r.markdown).toContain('作者：我 · 日期：2026-12-18 · 共 2 步');
    expect(r.markdown).toContain('### 1. 点击「保存」');
    expect(r.markdown).toContain('![步骤 1 局部放大](images/step-01.png)');
    expect(r.markdown).toContain('> 备注：备注');
    expect(r.markdown).not.toContain('![步骤 2]');
    expect(r.imageFiles).toEqual([{ path: 'images/step-01.png', index: 1 }]);
  });
  it('exportMarkdown 产出 zip：README.md + 图片 + manifest', async () => {
    const model = await modelFor(makeGuide());
    const f = await exportMarkdown(model);
    expect(f.fileName).toBe('账号管理指南.zip');
    const zip = await JSZip.loadAsync(await f.blob.arrayBuffer());
    const names = Object.keys(zip.files);
    expect(names).toContain('账号管理指南/README.md');
    expect(names).toContain('账号管理指南/images/step-01-focus.png');
    expect(names).toContain('账号管理指南/images/step-03-focus.png');
    expect(names).not.toContain('账号管理指南/images/step-02-focus.png');
    const md = await zip.file('账号管理指南/README.md')!.async('string');
    expect(md).toContain('![步骤 1 局部放大](images/step-01-focus.png)');
    expect(md).toContain('### 3. 在「城市」下拉框中选择「杭州」');
    const manifest = JSON.parse(await zip.file('账号管理指南/manifest.json')!.async('string'));
    expect(manifest.steps).toEqual([{ index: 1, focus: 'images/step-01-focus.png', full: 'images/step-01-full.png' }, { index: 2, focus: null, full: null }, { index: 3, focus: 'images/step-03-focus.png', full: 'images/step-03-full.png' }]);
    const img = await zip.file('账号管理指南/images/step-01-focus.png')!.async('uint8array');
    expect(Array.from(img)).toEqual(Array.from(pngBytes));
  });
  it('标题含路径分隔符不产生目录穿越', async () => {
    const model = await modelFor({ ...makeGuide(), title: '../../etc/passwd' });
    const f = await exportMarkdown(model);
    const zip = await JSZip.loadAsync(await f.blob.arrayBuffer());
    for (const n of Object.keys(zip.files)) {
      expect(n.startsWith('etc/')).toBe(false);
      expect(n.split('/').slice(0, -1).includes('..')).toBe(false);
      expect(n).toContain('etc_passwd/');
    }
  });
});

describe('Word 导出', () => {
  it('辅助函数', () => {
    expect(docxColor('#abc123')).toBe('ABC123');
    expect(docxColor('bad')).toBe('2B5CFF');
    expect(imageTypeOf('png')).toBe('png');
    expect(imageTypeOf('jpeg')).toBe('jpg');
    expect(imageTypeOf('webp')).toBe('png');
    expect(fitSize(1600, 800, 800)).toEqual({ width: 800, height: 400 });
    expect(fitSize(100, 100, 800)).toEqual({ width: 100, height: 100 });
    expect(fitSize(0, 0, 800)).toEqual({ width: 800, height: 480 });
  });
  it('exportWord 产出合法 OOXML：document.xml、中文、图片、备注、页脚', async () => {
    const model = await modelFor(makeGuide());
    const f = await exportWord(model);
    expect(f.fileName).toBe('账号管理指南.docx');
    const zip = await JSZip.loadAsync(await f.blob.arrayBuffer());
    const names = Object.keys(zip.files);
    expect(names).toContain('[Content_Types].xml');
    expect(names).toContain('word/document.xml');
    expect(names).toContain('word/styles.xml');
    const media = names.filter((n) => n.startsWith('word/media/'));
    expect(media.length).toBeGreaterThanOrEqual(1); // 相同内容图片被 docx 去重为同一媒体文件
    const xml = await zip.file('word/document.xml')!.async('string');
    expect((xml.match(/<w:drawing/g) ?? []).length).toBe(5); // 封面 + 2 步聚焦图 + 2 步完整图
    const textOnly = xml.replace(/<[^>]+>/g, '');
    expect(textOnly).toContain('账号管理指南');
    expect(textOnly).toContain('点击「新建用户」按钮');
    expect(textOnly).toContain('备注：这是备注 &amp; 说明');
    expect(textOnly).toContain('描述&lt;第二行&gt;');
    expect(textOnly).toContain('由 MyScribe 本地导出');
    expect(textOnly).toContain('3. ');
    expect(textOnly).toContain('在「城市」下拉框中选择「杭州」');
  });
  it('空步骤/无图/无封面也能生成 docx', async () => {
    const model = await modelFor({ ...makeGuide(), steps: [], description: '', title: '空' }, { includeCover: false });
    const f = await exportWord(model);
    const zip = await JSZip.loadAsync(await f.blob.arrayBuffer());
    expect(Object.keys(zip.files)).toContain('word/document.xml');
    expect(Object.keys(zip.files).some((n) => n.startsWith('word/media/'))).toBe(false);
  });
  it('exportDocx 直接调用（无图）', async () => {
    const model = await modelFor(makeGuide(), { includeNotes: true });
    const blob = await exportDocx(model, [], null);
    expect(blob.type).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  });
});

describe('文件名与时间工具', () => {
  it('sanitizeFileName：非法字符（含反斜杠）、结尾点/空格、保留名、超长、控制字符', () => {
    const bs = String.fromCharCode(92);
    expect(sanitizeFileName('a/b' + bs + 'c:d*e?f"g<h>i|j')).toBe('a_b_c_d_e_f_g_h_i_j');
    expect(sanitizeFileName('  name. . ')).toBe('name');
    expect(sanitizeFileName('CON')).toBe('_CON');
    expect(sanitizeFileName('lpt1')).toBe('_lpt1');
    expect(sanitizeFileName('')).toBe('myscribe');
    expect(sanitizeFileName('', 'fallback')).toBe('fallback');
    expect(sanitizeFileName('x'.repeat(200)).length).toBe(80);
    expect(sanitizeFileName('a' + String.fromCharCode(1) + 'b' + String.fromCharCode(31) + 'c')).toBe('a_b_c');
  });
  it('timestampSlug 与 formatDate', () => {
    const ts = new Date(2026, 11, 18, 9, 5).getTime();
    expect(timestampSlug(ts)).toBe('20261218-0905');
    expect(formatDate(ts)).toBe('2026-12-18 09:05');
  });
});

describe('AST 到文本', () => {
  it('textNodeToMd 保留多段落', () => {
    expect(textNodeToMd(textNodeFromString('a\nb'))).toBe('a\n\nb');
  });
});

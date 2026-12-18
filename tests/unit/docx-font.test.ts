import { it, expect } from 'vitest';
import JSZip from 'jszip';
import { exportDocx, DOCX_FONT } from '@/export/docx';
import { textNodeFromString } from '@/core/text';

it('Word 文档同时设置西文 Segoe UI 与中文 eastAsia Microsoft YaHei', async () => {
  expect(DOCX_FONT).toEqual({ ascii: 'Segoe UI', hAnsi: 'Segoe UI', eastAsia: 'Microsoft YaHei', cs: 'Microsoft YaHei' });
  const model: any = {
    title: '中文标题', description: '说明', author: '作者', createdAt: 1, exportedAt: 2, accentColor: '#2b5cff', steps: [
      { index: 1, caption: textNodeFromString('点击「保存」'), pageTitle: '', pageUrl: '', at: '', image: null, note: '备注' },
    ], coverBlob: null, coverExt: '', includeNotes: true, showNumbers: false, footerText: '由 MyScribe 本地导出', showFooter: true,
  };
  const blob = await exportDocx(model, [], null);
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const xml = await zip.file('word/document.xml')!.async('string');
  expect(xml).toContain('w:ascii="Segoe UI"');
  expect(xml).toContain('w:eastAsia="Microsoft YaHei"');
  expect(xml).toContain('w:hAnsi="Segoe UI"');
  expect(xml.replace(/<[^>]+>/g, '')).toContain('点击「保存」');
});

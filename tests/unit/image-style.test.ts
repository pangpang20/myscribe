import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { renderHtmlDocument } from '@/export/html';

const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

describe('图片样式：不使用圆角框', () => {
  it('导出 HTML 封面、局部图、完整图均无 border-radius / border / box-shadow', () => {
    const model = {
      title: '样式检查', description: '', author: '', createdAt: 1, exportedAt: 2,
      accentColor: '#2b5cff', steps: [], coverBlob: null, coverExt: '', includeNotes: false,
      showNumbers: false, footerText: '', showFooter: false,
    } as never;
    const html = renderHtmlDocument(model, new Map());
    expect(html).toMatch(/\.shot img\{max-width:100%;height:auto;display:block\}/);
    expect(html).not.toMatch(/\.shot img\{[^}]*border-radius/);
    expect(html).not.toMatch(/\.shot img\{[^}]*border:/);
    // 打印样式中的 .shot img{box-shadow:none} 是清空阴影，不算装饰性阴影
    expect(html).not.toMatch(/\.cover\{[^}]*border-radius/);
    expect(html).not.toMatch(/\.cover\{[^}]*box-shadow/);
    expect(html).not.toMatch(/\.fullshot img\{[^}]*border-radius/);
    expect(html).not.toMatch(/\.fullshot img\{[^}]*border:/);
  });

  it('编辑器截图容器无圆角和边框', () => {
    const css = read('src/ui/StepCard.vue');
    expect(css).toMatch(/\.canvas-wrap \{[^}]*background: #f3f4f6; overflow: hidden; \}/);
    expect(css).not.toMatch(/\.canvas-wrap \{[^}]*border-radius/);
    expect(css).not.toMatch(/\.canvas-wrap \{[^}]*border:/);
  });

  it('录制侧栏缩略图无圆角和边框', () => {
    const css = read('src/entrypoints/sidepanel/SidePanel.vue');
    expect(css).toMatch(/\.steps \.thumb \{ width: 56px; height: 36px; object-fit: cover; background: #f3f4f6; \}/);
    expect(css).not.toMatch(/\.steps \.thumb \{[^}]*border-radius/);
    expect(css).not.toMatch(/\.steps \.thumb \{[^}]*border:/);
  });
});

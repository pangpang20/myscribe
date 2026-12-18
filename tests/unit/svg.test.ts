import { it, expect } from 'vitest';
import { buildAnnotationSvg } from '@/render/svg';
import { textNodeFromString } from '@/core/text';
import type { Step } from '@/core/types';

function stepWith(annotations: Step['annotations']): Step {
  return {
    id: 's', action: 'click', createdAt: 1, caption: textNodeFromString('测试'),
    page: { url: '', title: '' }, meta: {}, image: { blobId: 'a'.repeat(64), width: 1000, height: 800 },
    view: { crop: { x: 0, y: 0, w: 1000, h: 800 }, zoomLevel: 1 }, annotations,
  };
}

it('生成矢量 SVG 标注层：点击圈/箭头/高亮框/文字均输出且转义文本', () => {
  const svg = buildAnnotationSvg(stepWith([
    { id: '1', type: 'click', at: { x: 100, y: 80 }, radius: 20, color: '#ff3b30' },
    { id: '2', type: 'arrow', from: { x: 0, y: 0 }, to: { x: 50, y: 50 }, color: '#00f' },
    { id: '3', type: 'rect', rect: { x: 10, y: 10, w: 30, h: 20 }, color: '#f00', width: 3 },
    { id: '4', type: 'text', at: { x: 5, y: 5 }, text: '<script>x</script>', color: '#fff', fontSize: 14 },
  ]), 1000, 800);
  expect(svg).toContain('<svg');
  expect(svg).toContain('<circle');
  expect(svg).toContain('<line');
  expect(svg).toContain('<rect');
  expect(svg).toContain('<text');
  expect(svg).not.toContain('<script>');
  expect(svg).toContain('&lt;script&gt;');
});

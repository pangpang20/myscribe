import { describe, it, expect, vi } from 'vitest';
import { drawArrow, drawTextLabel } from '@/render/draw';
import { buildAnnotationSvg } from '@/render/svg';
import { textNodeFromString } from '@/core/text';
import type { Annotation, Step } from '@/core/types';

function mockCtx() {
  const calls: { name: string; args: unknown[] }[] = [];
  const rec = (name: string) => vi.fn((...args: unknown[]) => { calls.push({ name, args }); });
  return {
    calls,
    save: rec('save'), restore: rec('restore'), beginPath: rec('beginPath'), closePath: rec('closePath'),
    rect: rec('rect'), arc: rec('arc'), arcTo: rec('arcTo'), moveTo: rec('moveTo'), lineTo: rec('lineTo'),
    fill: rec('fill'), stroke: rec('stroke'), clip: rec('clip'), drawImage: rec('drawImage'), fillRect: rec('fillRect'),
    fillText: rec('fillText'), translate: rec('translate'), rotate: rec('rotate'),
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '', lineCap: '', filter: '',
    measureText: vi.fn((t: string) => ({ width: t.length * 10 })),
  };
}

describe('箭头形状', () => {
  it('默认尖头：绘制线 + 三角头', () => {
    const c = mockCtx();
    drawArrow(c as never, { x: 0, y: 0 }, { x: 100, y: 0 }, '#f00', 3, 'arrow');
    expect(c.stroke).toHaveBeenCalledTimes(1);
    expect(c.fill).toHaveBeenCalledTimes(1);
  });
  it('圆点形状：绘制圆点端', () => {
    const c = mockCtx();
    drawArrow(c as never, { x: 0, y: 0 }, { x: 100, y: 0 }, '#f00', 3, 'dot');
    expect(c.arc).toHaveBeenCalledTimes(1);
    expect(c.fill).toHaveBeenCalledTimes(1);
  });
  it('方块形状：绘制旋转方块', () => {
    const c = mockCtx();
    drawArrow(c as never, { x: 0, y: 0 }, { x: 100, y: 0 }, '#f00', 3, 'square');
    expect(c.fillRect).toHaveBeenCalledTimes(1);
    expect(c.rotate).toHaveBeenCalledTimes(1);
  });
  it('纯线形状：只有线没有端头', () => {
    const c = mockCtx();
    drawArrow(c as never, { x: 0, y: 0 }, { x: 100, y: 0 }, '#f00', 3, 'none');
    expect(c.stroke).toHaveBeenCalledTimes(1);
    expect(c.fill).not.toHaveBeenCalled();
    expect(c.arc).not.toHaveBeenCalled();
    expect(c.fillRect).not.toHaveBeenCalled();
  });
});

describe('文字标注绘制', () => {
  it('支持字体、粗细与居中', () => {
    const c = mockCtx();
    drawTextLabel(c as never, '说明', { x: 50, y: 20 }, '#fff', '#000', 18, 'SimHei', 700, 'center');
    expect(c.font).toContain('700 18px');
    expect(c.font).toContain('SimHei');
    expect(c.textAlign).toBe('center');
    // 居中时背景框向左偏移：圆角矩形起始 x 应小于原始起点 50
    expect(c.arcTo).toHaveBeenCalled();
    const moveTo = c.moveTo.mock.calls[0] as unknown[];
    expect(moveTo[0]).toBeLessThan(50);
  });
});

describe('SVG 矢量标注层', () => {
  const step = (annotations: Annotation[]): Step => ({
    id: 's', action: 'click', createdAt: 1, caption: textNodeFromString('x'),
    page: { url: '', title: '' }, meta: {}, image: { blobId: 'a'.repeat(64), width: 1000, height: 800 },
    view: { crop: { x: 0, y: 0, w: 1000, h: 800 }, zoomLevel: 1 }, annotations,
  });
  it('箭头尖头输出 path，纯线不输出端头', () => {
    const withHead = buildAnnotationSvg(step([{ id: '1', type: 'arrow', from: { x: 0, y: 0 }, to: { x: 50, y: 50 }, color: '#f00' }]), 1000, 800);
    expect(withHead).toContain('<path');
    expect(withHead).toContain('Z"');
    const plain = buildAnnotationSvg(step([{ id: '1', type: 'arrow', from: { x: 0, y: 0 }, to: { x: 50, y: 50 }, color: '#f00', shape: 'none' }]), 1000, 800);
    expect(plain).not.toContain('<path');
    expect(plain).toContain('<line');
    const dot = buildAnnotationSvg(step([{ id: '1', type: 'arrow', from: { x: 0, y: 0 }, to: { x: 50, y: 50 }, color: '#f00', shape: 'dot' }]), 1000, 800);
    expect(dot).toContain('<circle');
  });
  it('文字输出字体/粗细/对齐', () => {
    const svg = buildAnnotationSvg(step([{ id: '1', type: 'text', at: { x: 10, y: 10 }, text: '注意', color: '#fff', fontSize: 16, fontFamily: 'SimSun', fontWeight: 'bold', align: 'center' }]), 1000, 800);
    expect(svg).toContain('font-family="SimSun, sans-serif"');
    expect(svg).toContain('font-weight="700"');
    expect(svg).toContain('text-anchor="middle"');
  });
});

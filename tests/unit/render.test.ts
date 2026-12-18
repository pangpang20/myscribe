import { describe, it, expect, vi } from 'vitest';
import { bakeGeometry, pixelateRegion, applyAnnotations, bakeStepImage } from '@/render/bake';
import { drawArrow, drawNumberBadge, drawTextLabel, hexToRgba, roundRectPath } from '@/render/draw';

describe('bakeGeometry', () => {
  it('zoom=1 输出裁剪窗口原尺寸', () => {
    const g = bakeGeometry(1000, 800, { crop: { x: 100, y: 100, w: 400, h: 200 }, zoomLevel: 1 });
    expect(g).toMatchObject({ outW: 400, outH: 200, scale: 1 });
    expect(g.view).toEqual({ x: 100, y: 100, w: 400, h: 200 });
  });
  it('zoom=2 输出减半并保持中心', () => {
    const g = bakeGeometry(1000, 800, { crop: { x: 100, y: 100, w: 400, h: 200 }, zoomLevel: 2 });
    expect(g.outW).toBe(200); expect(g.outH).toBe(100);
    expect(g.view.x + g.view.w / 2).toBe(300);
    expect(g.scale).toBe(1);
  });
  it('maxEdge 限制长边并给出统一缩放', () => {
    const g = bakeGeometry(2000, 1000, { crop: { x: 0, y: 0, w: 1600, h: 1000 }, zoomLevel: 1 }, 800);
    expect(g.outW).toBe(800); expect(Math.round(g.outH)).toBe(500);
    expect(g.scale).toBeCloseTo(0.5, 5);
  });
});

describe('pixelateRegion', () => {
  it('按块取平均，块内像素一致，块外不变', () => {
    const w = 4, h = 2;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      data[o] = x < 2 ? (y === 0 ? 10 : 30) : (y === 0 ? 50 : 70);
      data[o + 1] = 0; data[o + 2] = 0; data[o + 3] = 255;
    }
    pixelateRegion(data, w, h, 0, 0, 2, 2, 2);
    const px = (x: number, y: number) => data[(y * w + x) * 4];
    expect(px(0, 0)).toBe(20); expect(px(1, 1)).toBe(20);
    expect(px(2, 0)).toBe(50); expect(px(3, 1)).toBe(70);
  });
  it('越界区域夹取不抛错；cell=1 不改值', () => {
    const data = new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255]);
    const copy = new Uint8ClampedArray(data);
    pixelateRegion(copy, 2, 2, -5, -5, 3, 3, 1);
    expect(Array.from(copy)).toEqual(Array.from(data));
    pixelateRegion(data, 2, 2, 1, 1, 10, 10, 2);
    expect(data[12]).toBe(10); // 右下角块只有 1 个像素：保持原值
  });
});

function mockCtx() {
  const calls: { name: string; args: unknown[] }[] = [];
  const rec = (name: string) => vi.fn((...args: unknown[]) => { calls.push({ name, args }); });
  const ctx = {
    calls,
    save: rec('save'), restore: rec('restore'), beginPath: rec('beginPath'), closePath: rec('closePath'),
    rect: rec('rect'), arc: rec('arc'), arcTo: rec('arcTo'), moveTo: rec('moveTo'), lineTo: rec('lineTo'),
    fill: rec('fill'), stroke: rec('stroke'), clip: rec('clip'), drawImage: rec('drawImage'), fillRect: rec('fillRect'),
    fillText: rec('fillText'), fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '', lineCap: '', filter: '',
    measureText: vi.fn((t: string) => ({ width: t.length * 10 })),
  };
  return ctx;
}

describe('draw helpers', () => {
  it('hexToRgba 解析与兜底', () => {
    expect(hexToRgba('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)');
    expect(hexToRgba('00ff00', 1)).toBe('rgba(0, 255, 0, 1)');
    expect(hexToRgba('bad', 0.2)).toBe('rgba(43, 92, 255, 0.2)');
  });
  it('drawArrow 画线与三角箭头', () => {
    const c = mockCtx();
    drawArrow(c as never, { x: 0, y: 0 }, { x: 100, y: 0 }, '#f00', 3);
    expect(c.moveTo).toHaveBeenCalledWith(0, 0);
    expect(c.lineTo).toHaveBeenCalled();
    expect(c.stroke).toHaveBeenCalledTimes(1);
    expect(c.fill).toHaveBeenCalledTimes(1);
  });
  it('drawTextLabel 处理多行并限制 6 行', () => {
    const c = mockCtx();
    drawTextLabel(c as never, 'a\nb\nc\nd\ne\nf\ng\nh', { x: 5, y: 6 }, '#fff', '#000', 16);
    expect(c.fillText).toHaveBeenCalledTimes(6);
  });
  it('drawNumberBadge 画圆形与数字', () => {
    const c = mockCtx();
    drawNumberBadge(c as never, '3', 20, 20, '#2b5cff', 16);
    expect(c.arc).toHaveBeenCalled();
    expect(c.fillText).toHaveBeenCalledWith('3', 20, 21);
  });
  it('roundRectPath 生成路径', () => {
    const c = mockCtx();
    roundRectPath(c as never, 0, 0, 100, 50, 10);
    expect(c.arcTo).toHaveBeenCalledTimes(4);
    expect(c.closePath).toHaveBeenCalled();
  });
});

describe('applyAnnotations（无像素读取能力时的降级绘制）', () => {
  const geo = { view: { x: 0, y: 0, w: 400, h: 300 }, scale: 1, outW: 400, outH: 300 };
  it('聚光、高亮框、箭头、文字、序号、遮罩均触发绘制且坐标合理', () => {
    const c = mockCtx();
    applyAnnotations(c as never, geo, [
      { id: '1', type: 'spotlight', rect: { x: 50, y: 40, w: 100, h: 60 }, opacity: 0.6 },
      { id: '2', type: 'rect', rect: { x: 60, y: 50, w: 80, h: 30 }, color: '#00aa00', width: 4 },
      { id: '3', type: 'arrow', from: { x: 10, y: 10 }, to: { x: 110, y: 10 }, color: '#ff0000' },
      { id: '4', type: 'text', at: { x: 200, y: 100 }, text: '注意', color: '#ffffff', fontSize: 18, bg: '#000000' },
      { id: '5', type: 'mosaic', rect: { x: 300, y: 200, w: 40, h: 40 }, cell: 16 },
      { id: '6', type: 'blur', rect: { x: 20, y: 200, w: 60, h: 40 }, strength: 2 },
    ], { stepNumber: 7, accentColor: '#123456', hasReadPixels: false });
    const names = c.calls.map((x) => x.name);
    expect(names).toContain('fillRect');
    expect(c.fillText).toHaveBeenCalledWith('注意', 200 + 18 * 0.45, 100 + 18 * 0.22);
    expect(c.fillText).toHaveBeenCalledWith('7', expect.any(Number), expect.any(Number));
    expect(c.save.mock.calls.length).toBe(c.restore.mock.calls.length);
  });
  it('空标注 + 无序号不绘制', () => {
    const c = mockCtx();
    applyAnnotations(c as never, geo, []);
    expect(c.calls.length).toBe(0);
  });
  it('绘制调用使用绝对画布坐标（原点在 0,0）', () => {
    const c = mockCtx();
    applyAnnotations(c as never, geo, [{ id: '1', type: 'mosaic', rect: { x: 300, y: 200, w: 40, h: 40 }, cell: 16 }], { hasReadPixels: false });
    const fills = (c.fillRect as unknown as { mock: { calls: number[][] } }).mock.calls;
    expect(fills[0][0]).toBe(300); expect(fills[0][1]).toBe(200);
  });
});

describe('bakeStepImage 与假加载器/画布工厂', () => {
  it('按视图裁剪绘制并输出 Blob，关闭位图', async () => {
    const ops: { name: string; args: unknown[] }[] = [];
    const close = vi.fn();
    const source = { fake: true };
    const drawImage = vi.fn((...args: unknown[]) => { ops.push({ name: 'drawImage', args }); });
    const toBlob = vi.fn(async () => new Blob(['baked'], { type: 'image/webp' }));
    const ctx = { drawImage, fillRect: vi.fn(), fillStyle: '', imageSmoothingEnabled: false, imageSmoothingQuality: '', save: vi.fn(), restore: vi.fn() };
    const res = await bakeStepImage(new Blob(['raw']), 1000, 800, { crop: { x: 100, y: 100, w: 400, h: 200 }, zoomLevel: 2 }, [], { mime: 'image/webp', quality: 0.9, maxEdge: 0 }, {
      load: async () => ({ source: source as never, width: 1000, height: 800, close }),
      createCanvas: () => ({ canvas: {} as never, ctx: ctx as never, toBlob }),
    });
    expect(res.width).toBe(200); expect(res.height).toBe(100);
    expect(drawImage).toHaveBeenCalledWith(source, 200, 150, 200, 100, 0, 0, 200, 100);
    expect(toBlob).toHaveBeenCalledWith('image/webp', 0.9);
    expect(close).toHaveBeenCalled();
    expect(ops.length).toBe(1);
  });
  it('JPEG 输出先铺白底', async () => {
    const fillRect = vi.fn();
    const res = await bakeStepImage(new Blob(['raw']), 100, 100, { crop: { x: 0, y: 0, w: 100, h: 100 }, zoomLevel: 1 }, [], { mime: 'image/jpeg', quality: 0.8 }, {
      load: async () => ({ source: {} as never, width: 100, height: 100 }),
      createCanvas: () => ({ canvas: {} as never, ctx: { fillRect, drawImage: vi.fn(), fillStyle: '', imageSmoothingEnabled: false, imageSmoothingQuality: '', save: vi.fn(), restore: vi.fn() } as never, toBlob: async () => new Blob(['x'], { type: 'image/jpeg' }) }),
    });
    expect(fillRect).toHaveBeenCalledWith(0, 0, 100, 100);
    expect(res.mime).toBe('image/jpeg');
  });
});

describe('drawClickCircle', () => {
  it('绘制圆形点击圈与中心点', async () => {
    const { drawClickCircle } = await import('@/render/draw');
    const c = mockCtx() as any;
    drawClickCircle(c, { x: 100, y: 80 }, 20, '#ff3b30');
    expect(c.arc).toHaveBeenCalledTimes(2);
    expect(c.stroke).toHaveBeenCalledTimes(1);
    expect(c.fill).toHaveBeenCalledTimes(1);
  });
});

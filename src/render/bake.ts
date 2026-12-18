import type { Annotation, Rect, Step } from '@/core/types';
import { effectiveViewRect, rectToCanvas } from '@/core/geometry';
import { drawArrow, drawClickCircle, drawNumberBadge, drawTextLabel, hexToRgba, type Ctx2D } from './draw';

/** 预览/导出共用的图像烘焙：原始截图（blob）→ 聚焦裁剪 → 像素滤镜（马赛克/高斯模糊）→ 矢量标注（聚光/框/箭头/文字/序号）→ 输出 Blob */

export interface BakeGeometry {
  /** 输出图像像素宽高 */
  outW: number;
  outH: number;
  /** 输出窗口（原图像素坐标） */
  view: Rect;
  /** 原图像素 → 输出像素缩放系数 */
  scale: number;
}

export function bakeGeometry(imageW: number, imageH: number, view: Pick<Step['view'], 'crop' | 'zoomLevel'>, maxEdge = 0): BakeGeometry {
  const v = effectiveViewRect(imageW, imageH, view.crop, view.zoomLevel);
  let outW = Math.max(1, Math.round(v.w));
  let outH = Math.max(1, Math.round(v.h));
  let scale = 1;
  if (maxEdge && Math.max(outW, outH) > maxEdge) {
    scale = maxEdge / Math.max(outW, outH);
    outW = Math.max(1, Math.round(outW * scale));
    outH = Math.max(1, Math.round(outH * scale));
  }
  return { outW, outH, view: v, scale };
}

export interface BakeOptions {
  /** 输出 MIME：image/webp | image/png | image/jpeg */
  mime?: string;
  quality?: number;
  /** 输出最大长边（导出用，0=原始裁剪尺寸） */
  maxEdge?: number;
  /** 在右下角烘焙当前步骤序号 */
  stepNumber?: number;
  accentColor?: string;
}

/** 纯函数：对 RGBA 像素做块状马赛克（单元测试可验证）。cell 为输出像素块边长 */
export function pixelateRegion(data: Uint8ClampedArray, width: number, height: number, x0: number, y0: number, w: number, h: number, cell: number): void {
  const cellPx = Math.max(1, Math.round(cell));
  const sx = Math.max(0, Math.floor(x0)), sy = Math.max(0, Math.floor(y0));
  const ex = Math.min(width, Math.ceil(x0 + w)), ey = Math.min(height, Math.ceil(y0 + h));
  for (let by = sy; by < ey; by += cellPx) {
    for (let bx = sx; bx < ex; bx += cellPx) {
      const xEnd = Math.min(ex, bx + cellPx), yEnd = Math.min(ey, by + cellPx);
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let y = by; y < yEnd; y++) for (let x = bx; x < xEnd; x++) {
        const o = (y * width + x) * 4;
        r += data[o]; g += data[o + 1]; b += data[o + 2]; a += data[o + 3]; n++;
      }
      const R = Math.round(r / n), G = Math.round(g / n), B = Math.round(b / n), A = Math.round(a / n);
      for (let y = by; y < yEnd; y++) for (let x = bx; x < xEnd; x++) {
        const o = (y * width + x) * 4;
        data[o] = R; data[o + 1] = G; data[o + 2] = B; data[o + 3] = A;
      }
    }
  }
}

export interface LoadedImage { source: CanvasImageSource; width: number; height: number; close?: () => void }
export type ImageLoader = (blob: Blob) => Promise<LoadedImage>;
export type CanvasFactory = (w: number, h: number) => { canvas: HTMLCanvasElement | OffscreenCanvas; ctx: Ctx2D; toBlob: (mime: string, quality: number) => Promise<Blob> };

/** 浏览器默认加载器：createImageBitmap（失败则回退 <img>） */
export const browserImageLoader: ImageLoader = async (blob) => {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch { /* 回退 */ }
  }
  const url = URL.createObjectURL(blob);
  const img = new Image();
  await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('图片解码失败')); img.src = url; });
  URL.revokeObjectURL(url);
  return { source: img, width: img.naturalWidth, height: img.naturalHeight };
};

export const browserCanvasFactory: CanvasFactory = (w, h) => {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    return { canvas, ctx, toBlob: (mime, quality) => new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('图片编码失败'))), mime, quality)) };
  }
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true }) as unknown as Ctx2D;
  return { canvas: c, ctx, toBlob: (mime, quality) => c.convertToBlob({ type: mime, quality }) };
};

/** 在已绘制好底图的画布上叠加所有标注（就地修改 ctx 对应像素） */
export function applyAnnotations(
  ctx: Ctx2D,
  geo: BakeGeometry,
  annotations: Annotation[],
  opts: { stepNumber?: number; accentColor?: string; hasReadPixels?: boolean } = {},
): void {
  const { view, scale, outW, outH } = geo;
  // 1) 马赛克（读像素 → 分块均值）
  for (const a of annotations) {
    if (a.type !== 'mosaic') continue;
    const R = rectToCanvas(a.rect, view, scale);
    const x0 = Math.max(0, Math.round(R.x)), y0 = Math.max(0, Math.round(R.y));
    const w = Math.min(outW - x0, Math.round(R.w)), h = Math.min(outH - y0, Math.round(R.h));
    if (w <= 0 || h <= 0) continue;
    const cell = Math.max(2, Math.round(a.cell * Math.max(0.35, scale)));
    if (opts.hasReadPixels) {
      const img = ctx.getImageData(x0, y0, w, h);
      pixelateRegion(img.data, w, h, 0, 0, w, h, cell);
      ctx.putImageData(img, x0, y0);
    } else {
      // 无读取能力时降级：半透明灰块遮蔽（仍能隐藏敏感内容）
      ctx.save(); ctx.fillStyle = 'rgba(100,100,100,0.92)';
      for (let y = y0; y < y0 + h; y += cell) for (let x = x0; x < x0 + w; x += cell) ctx.fillRect(x, y, cell, cell);
      ctx.restore();
    }
  }
  // 2) 模糊（对底图整幅重绘并 clip 到标注框）
  for (const a of annotations) {
    if (a.type !== 'blur') continue;
    const R = rectToCanvas(a.rect, view, scale);
    const sd = { 1: 6, 2: 12, 3: 20 }[a.strength] ?? 12;
    ctx.save();
    ctx.beginPath(); ctx.rect(R.x, R.y, R.w, R.h); ctx.clip();
    const anyCtx = ctx as unknown as { filter?: string; drawImage: Ctx2D['drawImage'] };
    const base = (ctx as unknown as { __base?: CanvasImageSource }).__base;
    if (base) {
      anyCtx.filter = `blur(${Math.round(sd * Math.max(0.5, scale))}px)`;
      anyCtx.drawImage(base, view.x, view.y, view.w, view.h, 0, 0, outW, outH);
      anyCtx.filter = 'none';
    } else {
      // 无底图引用（离线离屏测试）：用半透明遮罩降级
      ctx.fillStyle = 'rgba(120,120,120,0.55)';
      ctx.fillRect(R.x, R.y, R.w, R.h);
    }
    ctx.restore();
    void hexToRgba;
  }
  // 3) 聚光
  for (const a of annotations) {
    if (a.type !== 'spotlight') continue;
    const R = rectToCanvas(a.rect, view, scale);
    ctx.save();
    ctx.fillStyle = `rgba(15, 23, 42, ${a.opacity ?? 0.55})`;
    ctx.beginPath(); ctx.rect(0, 0, outW, outH); ctx.rect(R.x, R.y, R.w, R.h);
    ctx.fill('evenodd');
    ctx.restore();
  }
  // 4) 矢量标注
  for (const a of annotations) {
    if (a.type === 'rect') {
      const R = rectToCanvas(a.rect, view, scale);
      ctx.save();
      ctx.lineWidth = Math.max(2, (a.width || 3) * Math.max(0.5, scale));
      ctx.strokeStyle = a.color || '#ff3b30';
      ctx.fillStyle = hexToRgba(a.color || '#ff3b30', 0.12);
      ctx.beginPath(); ctx.rect(R.x, R.y, R.w, R.h); ctx.fill(); ctx.stroke();
      ctx.restore();
    } else if (a.type === 'arrow') {
      const p1 = { x: (a.from.x - view.x) * scale, y: (a.from.y - view.y) * scale };
      const p2 = { x: (a.to.x - view.x) * scale, y: (a.to.y - view.y) * scale };
      drawArrow(ctx, p1, p2, a.color || '#ff3b30', Math.max(2, (a.strokeWidth || 3) * Math.max(0.5, scale)), a.shape || 'arrow');
    } else if (a.type === 'text') {
      const at = { x: (a.at.x - view.x) * scale, y: (a.at.y - view.y) * scale };
      drawTextLabel(ctx, a.text, at, a.color || '#ffffff', a.bg || '#111827', Math.max(12, a.fontSize * Math.max(0.5, scale)), a.fontFamily, a.fontWeight === 'bold' ? 700 : 500, a.align);
    } else if (a.type === 'click') {
      const at = { x: (a.at.x - view.x) * scale, y: (a.at.y - view.y) * scale };
      drawClickCircle(ctx, at, a.radius * Math.max(0.5, scale), a.color || '#ff3b30');
    }
  }
  if (opts.stepNumber) {
    const fs = Math.max(14, Math.min(28, 22 * Math.min(1.3, Math.max(0.7, scale))));
    drawNumberBadge(ctx, String(opts.stepNumber), outW - fs * 2.2, fs * 2.2, opts.accentColor || '#2b5cff', fs);
  }
}

/** 主入口：把原始截图 Blob 按步骤的 view/annotations 烘焙为成品图 Blob */
export async function bakeStepImage(
  raw: Blob,
  imageW: number,
  imageH: number,
  view: Pick<Step['view'], 'crop' | 'zoomLevel'>,
  annotations: Annotation[],
  opts: BakeOptions = {},
  deps: { load?: ImageLoader; createCanvas?: CanvasFactory } = {},
): Promise<{ blob: Blob; width: number; height: number; mime: string }> {
  const load = deps.load ?? browserImageLoader;
  const makeCanvas = deps.createCanvas ?? browserCanvasFactory;
  const mime = opts.mime ?? 'image/webp';

const quality = opts.quality ?? 0.85;
  const geo = bakeGeometry(imageW, imageH, view, opts.maxEdge ?? 0);
  const loaded = await load(raw);
  const { ctx, toBlob } = makeCanvas(geo.outW, geo.outH);
  try {
    if (mime === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, geo.outW, geo.outH); }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(loaded.source, geo.view.x, geo.view.y, geo.view.w, geo.view.h, 0, 0, geo.outW, geo.outH);
    (ctx as unknown as { __base?: CanvasImageSource }).__base = loaded.source;
    applyAnnotations(ctx, geo, annotations, { stepNumber: opts.stepNumber, accentColor: opts.accentColor, hasReadPixels: typeof ctx.getImageData === 'function' });
    const blob = await toBlob(mime, quality);
    return { blob, width: geo.outW, height: geo.outH, mime };
  } finally {
    loaded.close?.();
  }
}

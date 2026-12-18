import type { Pt, Rect } from './types';

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 当前预览窗口：以 view.crop 的中心为锚、按 view.zoomLevel 收缩，并夹取在图像范围内 */
export function effectiveViewRect(imgW: number, imgH: number, crop: Rect, zoom: number): Rect {
  const z = clamp(zoom, 1, 3);
  const w0 = clamp(crop.w, 4, imgW);
  const h0 = clamp(crop.h, 4, imgH);
  const w = clamp(w0 / z, 4, imgW);
  const h = clamp(h0 / z, 4, imgH);
  const cx = crop.x + crop.w / 2;
  const cy = crop.y + crop.h / 2;
  const x = clamp(cx - w / 2, 0, imgW - w);
  const y = clamp(cy - h / 2, 0, imgH - h);
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** 由目标框（CSS 框 × dpr）计算默认聚焦裁剪窗口：四周外扩 padding，夹在图像内并保证最小/最大尺寸 */
export function computeFocusRect(imgW: number, imgH: number, target: Rect, paddingPx = 160): Rect {
  const pad = Math.max(0, paddingPx);
  let x = target.x - pad, y = target.y - pad + target.h / 2 - (target.h + pad * 2) / 2;
  let w = target.w + pad * 2, h = target.h + pad * 2;
  // 最小聚焦区域按实际截图分辨率放大，避免小按钮裁剪后被拉伸发虚；最大 92% 视口
  const minW = Math.min(Math.max(900, Math.round(imgW * 0.55)), imgW);
  const minH = Math.min(Math.max(560, Math.round(imgH * 0.6)), imgH);
  if (w < minW) { x -= (minW - w) / 2; w = minW; }
  if (h < minH) { y -= (minH - h) / 2; h = minH; }
  const maxW = imgW * 0.92, maxH = imgH * 0.92;
  if (w > maxW) { x -= (w - maxW) / 2; w = maxW; }
  if (h > maxH) { y -= (h - maxH) / 2; h = maxH; }
  w = Math.min(imgW, w); h = Math.min(imgH, h);
  x = clamp(x, 0, imgW - w); y = clamp(y, 0, imgH - h);
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** 屏幕 CSS 坐标 → 原图像素坐标（dpr + iframe 累加偏移 + 截图尺寸与视口尺寸比例校正） */
export function toImageRect(
  cssRect: Rect,
  dpr: number,
  imgW: number,
  imgH: number,
  viewportW: number,
  viewportH: number,
  offsetCss: Pt = { x: 0, y: 0 },
): Rect {
  const sx = imgW / Math.max(1, viewportW), sy = imgH / Math.max(1, viewportH);
  const r: Rect = {
    x: Math.round((cssRect.x + offsetCss.x) * sx),
    y: Math.round((cssRect.y + offsetCss.y) * sy),
    w: Math.round(cssRect.w * sx),
    h: Math.round(cssRect.h * sy),
  };
  if (r.w < 2) r.w = Math.min(2, imgW);
  if (r.h < 2) r.h = Math.min(2, imgH);
  r.x = clamp(r.x, 0, imgW - r.w);
  r.y = clamp(r.y, 0, imgH - r.h);
  void dpr;
  return r;
}

/** 图像像素坐标 → 输出画布坐标：out = (p - view) * scale */
export function imgToCanvas(p: Pt, view: Rect, scale: number): Pt {
  return { x: (p.x - view.x) * scale, y: (p.y - view.y) * scale };
}
export function rectToCanvas(r: Rect, view: Rect, scale: number): Rect {
  return { x: (r.x - view.x) * scale, y: (r.y - view.y) * scale, w: r.w * scale, h: r.h * scale };
}

export function normalizeRect(a: Pt, b: Pt): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export function unionRects(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

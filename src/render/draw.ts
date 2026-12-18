import type { Annotation, Pt, Rect } from '@/core/types';
import { rectToCanvas } from '@/core/geometry';

/** 渲染器上下文：OffscreenCanvasRenderingContext2D 与普通 CanvasRenderingContext2D 均满足 */
export type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

export interface BakeParams {
  /** 输出最大长边（0/不传=不限制） */
  maxEdge?: number;
  /** 是否烘焙当前步骤序号徽标 */
  stepNumber?: number;
  /** 序号徽标文案（默认 '1'） */
  accentColor?: string;
}

/** 绘制高亮框/箭头/文字/序号（像素滤镜类标注在 bake 中先做） */
export function drawVectorAnnotations(ctx: Ctx2D, annotations: Annotation[], view: Rect, scale: number, stepNumber?: number, accentColor = '#2b5cff'): void {
  for (const a of annotations) {
    if (a.type === 'rect') {
      const r = rectToCanvas(a.rect, view, scale);
      ctx.save();
      ctx.lineWidth = Math.max(2, (a.width || 3) * scale);
      ctx.strokeStyle = a.color || '#ff3b30';
      ctx.fillStyle = hexToRgba(a.color || '#ff3b30', 0.12);
      ctx.beginPath();
      ctx.rect(r.x, r.y, r.w, r.h);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (a.type === 'arrow') {
      const p1 = toCanvas(a.from, view, scale), p2 = toCanvas(a.to, view, scale);
      drawArrow(ctx, p1, p2, a.color || '#ff3b30', Math.max(2, 3 * scale));
    } else if (a.type === 'text') {
      drawTextLabel(ctx, a.text, toCanvas(a.at, view, scale), a.color || '#ffffff', a.bg || '#111827', Math.max(12, a.fontSize * scale));
    }
  }
  if (stepNumber) {
    drawNumberBadge(ctx, String(stepNumber), view.w * scale - 44 * Math.max(1, scale * 0.6), 44 * Math.max(1, scale * 0.6), accentColor, Math.max(14, 22 * Math.min(1.2, Math.max(0.7, scale))));
  }
}

function toCanvas(p: Pt, view: Rect, scale: number): Pt { return { x: (p.x - view.x) * scale, y: (p.y - view.y) * scale }; }

export function hexToRgba(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return `rgba(43, 92, 255, ${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export function drawArrow(ctx: Ctx2D, p1: Pt, p2: Pt, color: string, width: number, shape: 'arrow' | 'dot' | 'square' | 'none' = 'arrow'): void {
  const head = Math.max(width * 4, 12);
  const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(p1.x, p1.y);
  ctx.lineTo(p2.x - Math.cos(ang) * head * 0.8, p2.y - Math.sin(ang) * head * 0.8);
  ctx.stroke();
  if (shape === 'dot') {
    ctx.beginPath(); ctx.arc(p2.x, p2.y, Math.max(3, width * 1.8), 0, Math.PI * 2); ctx.fill();
  } else if (shape === 'square') {
    const sq = Math.max(6, head * 0.7);
    ctx.save();
    ctx.translate(p2.x, p2.y); ctx.rotate(ang);
    ctx.fillRect(-sq / 2, -sq / 2, sq, sq);
    ctx.restore();
  } else if (shape === 'arrow') {
    ctx.beginPath();
    ctx.moveTo(p2.x, p2.y);
    ctx.lineTo(p2.x - Math.cos(ang - 0.42) * head, p2.y - Math.sin(ang - 0.42) * head);
    ctx.lineTo(p2.x - Math.cos(ang + 0.42) * head, p2.y - Math.sin(ang + 0.42) * head);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

export function drawTextLabel(
  ctx: Ctx2D, text: string, at: Pt, color: string, bg: string, fontSize: number,
  fontFamily?: string, fontWeight: number = 600, align: 'left' | 'center' = 'left',
): void {
  ctx.save();
  const family = fontFamily ? `"${fontFamily}", "PingFang SC", system-ui, sans-serif` : '"Microsoft YaHei", "PingFang SC", system-ui, sans-serif';
  const font = `${fontWeight} ${fontSize}px ${family}`;
  ctx.font = font;
  const lines = String(text).split(String.fromCharCode(10)).slice(0, 6);
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + fontSize * 0.9;
  const lh = fontSize * 1.35;
  const h = lines.length * lh + fontSize * 0.35;
  const offsetX = align === 'center' ? -w / 2 : 0;
  ctx.fillStyle = bg;
  roundRectPath(ctx, at.x + offsetX, at.y, w, h, fontSize * 0.3);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';
  ctx.textAlign = align === 'center' ? 'center' : 'left';
  lines.forEach((l, i) => ctx.fillText(l, align === 'center' ? at.x : at.x + fontSize * 0.45, at.y + fontSize * 0.22 + i * lh));
  ctx.restore();
}

export function drawNumberBadge(ctx: Ctx2D, text: string, x: number, y: number, color: string, fontSize: number): void {
  ctx.save();
  const r = fontSize * 0.95;
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = `700 ${fontSize}px system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 1);
  ctx.restore();
}

export function drawClickCircle(ctx: Ctx2D, at: Pt, radius: number, color: string): void {
  const r = Math.max(8, radius);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(3, r * 0.16);
  ctx.beginPath();
  ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.fillStyle = color;
  ctx.arc(at.x, at.y, Math.max(2, r * 0.16), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function roundRectPath(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** 像素滤镜类标注：聚光压暗、模糊、马赛克、高亮框、箭头、文字、序号。核心绘制到一个已缩放到输出尺寸的 ctx 上。 */
export function renderOverlay(ctx: Ctx2D, annotations: Annotation[], view: Rect, scale: number, stepNumber: number | undefined, accentColor: string): void {
  // 1) 聚光：压暗框外
  for (const a of annotations) {
    if (a.type !== 'spotlight') continue;
    const r = rectToCanvas(a.rect, view, scale);
    ctx.save();
    ctx.fillStyle = `rgba(15, 23, 42, ${a.opacity ?? 0.55})`;
    ctx.beginPath();
    ctx.rect(0, 0, view.w * scale, view.h * scale);
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.fill('evenodd');
    ctx.restore();
  }
  // 2) 高亮框/箭头/文字/序号
  drawVectorAnnotations(ctx, annotations, view, scale, stepNumber, accentColor);
}

/** 取像素滤镜类标注（mosaic / blur），由 bake 读取源图区域像素后绘制 */
export function pixelFilterAnnotations(annotations: Annotation[]): Extract<Annotation, { type: 'mosaic' | 'blur' }>[] {
  return annotations.filter((a): a is Extract<Annotation, { type: 'mosaic' | 'blur' }> => a.type === 'mosaic' || a.type === 'blur');
}

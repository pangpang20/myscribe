import type { Annotation, Step } from '@/core/types';
import { escapeHtml } from '@/core/text';

/** 生成与截图坐标一致的 SVG 标注层（矢量）。截图仍为 PNG 位图；标注可无损缩放/二次编辑。 */
export function buildAnnotationSvg(step: Step, imageW: number, imageH: number, focus?: { x: number; y: number; w: number; h: number }): string {
  const view = focus ?? { x: 0, y: 0, w: imageW, h: imageH };
  const parts: string[] = [];
  for (const a of step.annotations as Annotation[]) {
    if (a.type === 'click') {
      parts.push(`<circle cx="${a.at.x}" cy="${a.at.y}" r="${a.radius}" fill="none" stroke="${escapeHtml(a.color)}" stroke-width="${Math.max(2, a.radius * 0.16)}"/>`);
      parts.push(`<circle cx="${a.at.x}" cy="${a.at.y}" r="${Math.max(2, a.radius * 0.16)}" fill="${escapeHtml(a.color)}"/>`);
    } else if (a.type === 'arrow') {
      parts.push(`<line x1="${a.from.x}" y1="${a.from.y}" x2="${a.to.x}" y2="${a.to.y}" stroke="${escapeHtml(a.color)}" stroke-width="3" stroke-linecap="round"/>`);
    } else if (a.type === 'rect') {
      parts.push(`<rect x="${a.rect.x}" y="${a.rect.y}" width="${a.rect.w}" height="${a.rect.h}" fill="none" stroke="${escapeHtml(a.color)}" stroke-width="${a.width}"/>`);
    } else if (a.type === 'text') {
      parts.push(`<text x="${a.at.x}" y="${a.at.y}" font-size="${a.fontSize}" fill="${escapeHtml(a.color)}" font-family="Microsoft YaHei, sans-serif">${escapeHtml(a.text)}</text>`);
    } else if (a.type === 'mosaic' || a.type === 'blur') {
      parts.push(`<rect x="${a.rect.x}" y="${a.rect.y}" width="${a.rect.w}" height="${a.rect.h}" fill="none" stroke="#2b5cff" stroke-dasharray="4 3"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${imageW}" height="${imageH}" viewBox="0 0 ${imageW} ${imageH}">${parts.join('')}</svg>`;
}

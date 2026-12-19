import { Document, Packer, Paragraph, TextRun, ImageRun, HeadingLevel, AlignmentType, ExternalHyperlink, BorderStyle, ShadingType } from 'docx';
import type { Block, Span, TextNode } from '@/core/types';
import { formatDate, type ExportModel, type ExportStep } from './model';
import { renderApiText } from './api-block';

const FONT_CN = 'Microsoft YaHei';
const FONT_EN = 'Segoe UI';
/** docx 库中 { name, eastAsia } 会被覆盖成单一字体；必须显式给出 ascii/hAnsi/eastAsia/cs */
export const DOCX_FONT = { ascii: FONT_EN, hAnsi: FONT_EN, eastAsia: FONT_CN, cs: FONT_CN } as const;

/** 去除 hex 的 # 并返回 6 位大写 */
export function docxColor(hex: string): string {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex || '');
  return (m ? m[1] : '2B5CFF').toUpperCase();
}
export function imageTypeOf(ext: string): 'png' | 'jpg' | 'gif' | 'bmp' {
  if (ext === 'png') return 'png';
  if (ext === 'jpeg' || ext === 'jpg') return 'jpg';
  return 'png';
}
/** 等比缩放到 maxW×maxH 内（不放大） */
export function fitSize(w: number, h: number, maxW: number, maxH = 100000): { width: number; height: number } {
  if (!w || !h) return { width: maxW, height: Math.round(maxW * 0.6) };
  const r = Math.min(maxW / w, maxH / h, 1);
  return { width: Math.max(1, Math.round(w * r)), height: Math.max(1, Math.round(h * r)) };
}

type Inherited = { bold?: boolean; italics?: boolean; underline?: boolean; code?: boolean; link?: boolean };
type Inline = TextRun | ExternalHyperlink;

/** 受限 AST → docx runs（粗/斜/下划线/行内代码/外链） */
export function spansToRuns(spans: Span[], base: { size?: number; color?: string; bold?: boolean } = {}, inh: Inherited = {}): Inline[] {
  const out: Inline[] = [];
  for (const s of spans) {
    if (s.t === 'text') {
      out.push(new TextRun({
        text: s.v,
        bold: inh.bold ?? base.bold,
        italics: inh.italics,
        underline: inh.underline ? {} : undefined,
        font: inh.code ? { ascii: 'Consolas', hAnsi: 'Consolas', eastAsia: FONT_CN, cs: FONT_CN } : DOCX_FONT,
        size: base.size ?? 22,
        color: inh.link ? '2B5CFF' : base.color ?? '1F2937',
        shading: inh.code ? { type: ShadingType.CLEAR, fill: 'F3F4F6', color: 'auto' } : undefined,
      }));
    } else if (s.t === 'b') out.push(...spansToRuns(s.c, base, { ...inh, bold: true }));
    else if (s.t === 'i') out.push(...spansToRuns(s.c, base, { ...inh, italics: true }));
    else if (s.t === 'u') out.push(...spansToRuns(s.c, base, { ...inh, underline: true }));
    else if (s.t === 'code') out.push(...spansToRuns(s.c, base, { ...inh, code: true }));
    else if (s.t === 'a') {
      if (!/^https?:\/\//i.test(s.href)) { out.push(...spansToRuns(s.c, base, inh)); continue; }
      out.push(new ExternalHyperlink({ link: s.href, children: spansToRuns(s.c, base, { ...inh, link: true }) }));
    }
  }
  return out;
}

/** 文本节点行内 runs（首行保留在步骤标题中） */
export function inlineSpansOf(n: TextNode): Span[] {
  const first = n.blocks.find((b) => ('spans' in b ? b.spans.length > 0 : b.items.length > 0)) as Block | undefined;
  if (!first || !('spans' in first) && !first.items[0]) return [];
  return 'spans' in first ? first.spans : (first.items[0] ?? []);
}

export interface DocxImageInput { step: ExportStep; data: Uint8Array; ext: string; width: number; height: number; kind?: 'focus' | 'full' }

function tryImage(data: Uint8Array, width: number, height: number, ext: string): ImageRun | null {
  try {
    return new ImageRun({ data, transformation: { width, height }, type: imageTypeOf(ext) as 'png' });
  } catch {
    return null; // 单张图片无法编码时不阻断整篇文档
  }
}

/** 生成真正的 OOXML .docx（中文字体 Microsoft YaHei；A4；每步图片等比适配版心宽度） */
export async function exportDocx(model: ExportModel, images: DocxImageInput[], cover?: { data: Uint8Array; ext: string } | null): Promise<Blob> {
  const accent = docxColor(model.accentColor);
  const children: Paragraph[] = [];
  const metaBits: string[] = [];
  if (model.author) metaBits.push(`作者：${model.author}`);
  metaBits.push(`创建日期：${formatDate(model.createdAt)}`);
  metaBits.push(`共 ${model.steps.length} 步`);

  if (cover) {
    const c = tryImage(cover.data, 560, 300, cover.ext);
    if (c) children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 160 }, children: [c] }));
  }
  children.push(new Paragraph({ heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER, spacing: { after: 120 }, children: [new TextRun({ text: model.title, bold: true, size: 56, color: accent, font: DOCX_FONT })] }));
  if (model.description) {
    for (const line of model.description.split(/\r?\n/)) {
      children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [new TextRun({ text: line, size: 24, color: '4B5563', font: DOCX_FONT })] }));
    }
  }
  children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 240 }, border: { bottom: { color: accent, style: BorderStyle.SINGLE, size: 12, space: 8 } }, children: [new TextRun({ text: metaBits.join('  ·  '), size: 20, color: '6B7280', font: DOCX_FONT })] }));

  const byIndex = new Map(images.map((im) => [im.step.index, im]));
  for (const s of model.steps) {
    children.push(new Paragraph({
      spacing: { before: 240, after: 80 }, keepNext: true,
      children: [
        new TextRun({ text: `${s.index}. `, bold: true, size: 28, color: accent, font: DOCX_FONT }),
        ...spansToRuns(inlineSpansOf(s.caption), { size: 28, color: '111827', bold: true }),
      ],
    }));
    const imgsForStep = images.filter((im) => im.step.index === s.index);
    for (const im of imgsForStep) {
      const t = fitSize(im.width, im.height, im.kind === 'full' ? 540 : 600, im.kind === 'full' ? 320 : 700);
      const run = tryImage(im.data, t.width, t.height, im.ext);
      if (run) {
        const label = im.kind === 'full' ? '完整截图' : '局部放大';
        children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 40, after: 20 }, children: [new TextRun({ text: label, size: 18, color: '9CA3AF', font: DOCX_FONT })] }));
        children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 20, after: 60 }, keepNext: !!s.note, children: [run] }));
      }
    }
    if (s.note) {
      children.push(new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: `备注：${s.note}`, italics: true, size: 22, color: '78350F', font: DOCX_FONT })] }));
    }
    // API 请求信息（放在完整图之后）
    if (s.apiRecords && s.apiRecords.length) {
      const api = renderApiText(s.apiRecords);
      children.push(new Paragraph({ spacing: { before: 160, after: 60 }, children: [new TextRun({ text: api.title, bold: true, size: 22, color: '374151', font: DOCX_FONT })] }));
      for (const line of api.entries) {
        children.push(new Paragraph({
          spacing: { after: 20 }, indent: { left: 240 },
          children: [new TextRun({ text: line, size: 18, color: '4B5563', font: { ascii: 'Consolas', hAnsi: 'Consolas', eastAsia: DOCX_FONT.eastAsia, cs: DOCX_FONT.cs } })],
        }));
      }
    }
  }
  if (model.showFooter) {
    children.push(new Paragraph({ spacing: { before: 360 }, alignment: AlignmentType.CENTER, children: [new TextRun({ text: `${model.footerText} · ${formatDate(model.exportedAt)}`, size: 18, color: '9CA3AF', font: DOCX_FONT })] }));
  }
  const doc = new Document({
    creator: model.author || 'MyScribe',
    title: model.title,
    description: '由 MyScribe 本地导出',
    styles: { default: { document: { run: { font: DOCX_FONT, size: 22, color: '1F2937' } } } },
    sections: [{ properties: { page: { margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } }, children }],
  });
  return Packer.toBlob(doc);
}

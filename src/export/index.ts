import type { ExportOptions, Guide } from '@/core/types';
import { buildExportModel, blobToDataUrl, sanitizeFileName, timestampSlug, type ExportModel, type ImageResolver } from './model';
import { renderHtmlDocument } from './html';
import { exportMarkdownZip } from './markdownZip';
import { exportDocx } from './docx';

export interface ExportedFile { blob: Blob; fileName: string; mime: string }

export interface ExportDeps extends ImageResolver {
  /** 图片尺寸查询（DOCX 需要像素尺寸） */
  imageSize?(stepIndex: number): { width: number; height: number } | null;
}

export async function exportHtml(model: ExportModel, deps: Partial<ExportDeps> = {}): Promise<ExportedFile> {
  const images = new Map<number, string>();
  if (model.coverBlob) images.set(0, await blobToDataUrl(model.coverBlob));
  for (const s of model.steps) {
    if (s.image) images.set(s.index, await blobToDataUrl(s.image.blob));
    if (s.fullImage) images.set(10000 + s.index, await blobToDataUrl(s.fullImage.blob));
  }
  const html = renderHtmlDocument(model, images);
  return { blob: new Blob([html], { type: 'text/html;charset=utf-8' }), fileName: `${sanitizeFileName(model.title)}.html`, mime: 'text/html' };
}

export async function exportMarkdown(model: ExportModel): Promise<ExportedFile> {
  const r = await exportMarkdownZip(model);
  return { blob: r.blob, fileName: r.fileName, mime: 'application/zip' };
}

export async function exportWord(model: ExportModel, deps: Partial<ExportDeps> = {}): Promise<ExportedFile> {
  const imgs = [] as import('./docx').DocxImageInput[];
  for (const s of model.steps) {
    if (!s.image) continue;
    const size = deps.imageSize?.(s.index);
    imgs.push({
      step: s, data: new Uint8Array(await s.image.blob.arrayBuffer()), ext: s.image.ext, kind: 'focus',
      width: size?.width ?? s.image.width ?? 1200, height: size?.height ?? s.image.height ?? 720,
    });
    s.image.width = size?.width ?? s.image.width ?? 1200;
    s.image.height = size?.height ?? s.image.height ?? 720;
    if (s.fullImage) imgs.push({ step: s, data: new Uint8Array(await s.fullImage.blob.arrayBuffer()), ext: s.fullImage.ext, kind: 'full', width: 1280, height: 720 });
  }
  let cover: { data: Uint8Array; ext: string } | null = null;
  if (model.coverBlob) cover = { data: new Uint8Array(await model.coverBlob.arrayBuffer()), ext: model.coverExt || 'webp' };
  const blob = await exportDocx(model, imgs, cover);
  return { blob, fileName: `${sanitizeFileName(model.title)}.docx`, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
}

export type ExportFormat = 'html' | 'docx' | 'markdown' | 'pdf';

export async function buildExport(guide: Guide, opts: ExportOptions, deps: ExportDeps): Promise<{ model: ExportModel; files: Partial<Record<'html' | 'docx' | 'markdown', ExportedFile>> }> {
  const model = await buildExportModel(guide, opts, deps);
  const files: Partial<Record<'html' | 'docx' | 'markdown', ExportedFile>> = {};
  files.html = await exportHtml(model, deps);
  files.markdown = await exportMarkdown(model);
  files.docx = await exportWord(model, deps);
  return { model, files };
}

export { buildExportModel, renderHtmlDocument, sanitizeFileName, timestampSlug };
export type { ExportModel, ImageResolver };

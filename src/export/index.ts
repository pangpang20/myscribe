import type { ExportOptions, Guide } from '@/core/types';
import { buildExportModel, blobToDataUrl, sanitizeFileName, timestampSlug, type ExportModel, type ImageResolver } from './model';
import type { ExportProgressController } from './progress';
import { renderHtmlDocument, renderHtmlDocumentParts } from './html';
import { planHtmlImages, createBrowserImageEncoder, htmlToBlobParts } from './imageParts';
import { exportMarkdownZip } from './markdownZip';
import { exportDocx } from './docx';

export interface ExportedFile { blob: Blob; fileName: string; mime: string }

export interface ExportDeps extends ImageResolver {
  /** 图片尺寸查询（DOCX 需要像素尺寸） */
  imageSize?(stepIndex: number): { width: number; height: number } | null;
  /** HTML 导出是否保留原图 PNG（默认 true） */
  preserveOriginalImages?: boolean;
}

export async function exportHtml(model: ExportModel, deps: Partial<ExportDeps> = {}, progress?: ExportProgressController): Promise<ExportedFile> {
  const log = (...a: unknown[]) => console.log('[myscribe][export]', ...a);
  const imageCount = (model.coverBlob ? 1 : 0) + model.steps.filter((s) => s.image).length + model.steps.filter((s) => s.fullImage).length;
  progress?.setSubStage('images', `内联原图 PNG（共 ${imageCount} 张，20 并发）…`, '封面 → 每步局部图 → 完整图');
  let lastUiUpdate = 0;
  const plan = await planHtmlImages(
    { coverBlob: model.coverBlob, coverExt: model.coverExt, steps: model.steps },
    { encode: createBrowserImageEncoder(), toDataUrl: blobToDataUrl },
    {
      log,
      preserveOriginal: deps.preserveOriginalImages ?? true,
      onImageStart: (label, index, total) => {
        const t = Date.now();
        if (t - lastUiUpdate < 250 && index < total) return;
        lastUiUpdate = t;
        progress?.setPhaseProgress(index - 1, total, `内联原图 ${index}/${total}：${label}`, `开始内联 ${label}`);
      },
      onImageDone: (label, index, total, bytes) => {
        const t = Date.now();
        if (t - lastUiUpdate < 250 && index < total) return;
        lastUiUpdate = t;
        progress?.setPhaseProgress(index, total, `内联原图 ${index}/${total}：${label}`, `已内联 ${label}（${Math.round(bytes / 1024)} KB）`);
      },
    },
  );
  progress?.setSubStage('document', '生成自包含 HTML 分段…', `步骤 ${model.steps.length} 个`);
  const omitFullShots = plan.omittedFullCount > 0;
  const { prefix, parts, suffix } = renderHtmlDocumentParts(model, plan.images, omitFullShots);
  progress?.setPhaseProgress(parts.length, parts.length, `HTML 分段完成：${parts.length} 段`, `已生成 ${parts.length} 个步骤分段`);
  progress?.setSubStage('blob', '创建 HTML Blob 文件…', `${Math.round((plan.estimatedHtmlBytes + 20000) / 1024 / 1024)} MB`);
  const blobParts = htmlToBlobParts(prefix, parts, suffix);
  const blob = new Blob(blobParts, { type: 'text/html;charset=utf-8' });
  log(`html document: ${blobParts.length} parts, ~${Math.round((plan.estimatedHtmlBytes + 20000) / 1024 / 1024)}MB`);
  progress?.setPhaseProgress(1, 1, `HTML Blob 已创建（${Math.round(blob.size / 1024)} KB）`, '文件对象已就绪');
  return { blob, fileName: `${sanitizeFileName(model.title)}.html`, mime: 'text/html' };
}

export async function exportMarkdown(model: ExportModel, progress?: ExportProgressController): Promise<ExportedFile> {
  progress?.setSubStage('document', '打包 Markdown 与图片…', 'README.md + images/');
  const r = await exportMarkdownZip(model);
  return { blob: r.blob, fileName: r.fileName, mime: 'application/zip' };
}

export async function exportWord(model: ExportModel, deps: Partial<ExportDeps> = {}, progress?: ExportProgressController): Promise<ExportedFile> {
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
  progress?.setSubStage('blob', '生成 Word 文档…', `${imgs.length} 张图片`);
  const blob = await exportDocx(model, imgs, cover);
  progress?.setPhaseProgress(1, 1, 'Word 文档已生成', '文件对象已就绪');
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

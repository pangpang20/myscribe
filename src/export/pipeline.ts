import type { ExportOptions, Guide, Step } from '@/core/types';
import { getBlob } from '@/storage/blobs';
import { bakeStepImage } from '@/render/bake';
import { buildAnnotationSvg } from '@/render/svg';
import { buildExportModel, type ExportModel, type ImageResolver } from './model';
import { exportHtml, exportMarkdown, exportWord, type ExportedFile } from './index';

/** 浏览器端图片解析：从 IndexedDB 读原始截图 → 按步骤 view/annotations 烘焙为成品图（导出即固化打码与高亮） */
export function browserResolver(opts: { onStep?: (index: number, total: number) => void } = {}): ImageResolver & { imageSize(guide: Guide): Map<number, { width: number; height: number }> } {
  const sizes = new Map<number, { width: number; height: number }>();
  return {
    async resolveStep(step: Step, index: number, exp: ExportOptions, guide: Guide) {
      if (!step.image) return null;
      const rec = await getBlob(step.image.blobId);
      if (!rec) return null;
      const out = await bakeStepImage(rec.blob, step.image.width, step.image.height, step.view, step.annotations, {
        mime: 'image/png', quality: 1, maxEdge: 0,
        stepNumber: exp.showNumbers ? index : undefined, accentColor: guide.theme.accentColor,
      });
      sizes.set(index, { width: out.width, height: out.height });
      opts.onStep?.(index, guide.steps.length);
      return { blob: out.blob, ext: 'png' as const };
    },
    async resolveStepFull(step, index, _opts, guide) {
      if (!step.image) return null;
      const rec = await getBlob(step.image.blobId);
      if (!rec) return null;
      const out = await bakeStepImage(rec.blob, step.image.width, step.image.height,
        { crop: { x: 0, y: 0, w: step.image.width, h: step.image.height }, zoomLevel: 1 },
        step.annotations,
        { mime: 'image/png', quality: 1, maxEdge: 0, stepNumber: undefined, accentColor: guide.theme.accentColor });
      return { blob: out.blob, ext: 'png' as const };
    },
    resolveVector(step, _index, guide) {
      if (!step.image) return null;
      const view = step.view && step.view.crop.w > 0 ? step.view.crop : { x: 0, y: 0, w: step.image.width, h: step.image.height };
      return buildAnnotationSvg(step, step.image.width, step.image.height, view);
    },
    async resolveCover(guide: Guide) {
      const coverId = guide.theme.coverBlobId ?? guide.steps.find((s) => s.image)?.image?.blobId;
      if (!coverId) return null;
      const rec = await getBlob(coverId);
      if (!rec) return null;
      const first = guide.steps.find((s) => s.image?.blobId === coverId);
      const crop = first && first.view.crop.w > 0 ? first.view.crop : { x: 0, y: 0, w: rec.width ?? 1200, h: rec.height ?? 720 };
      const out = await bakeStepImage(rec.blob, rec.width ?? crop.w, rec.height ?? crop.h, { crop, zoomLevel: 1 }, first?.annotations ?? [], { mime: 'image/png', quality: 1, maxEdge: 0 });
      return { blob: out.blob, ext: 'png' };
    },
    imageSize() { return sizes; },
  };
}

export interface BuiltModels { model: ExportModel; sizes: Map<number, { width: number; height: number }> }

export async function prepareExport(guide: Guide, opts: ExportOptions, onStep?: (i: number, total: number) => void): Promise<BuiltModels> {
  const resolver = browserResolver({ onStep });
  const model = await buildExportModel(guide, opts, resolver);
  return { model, sizes: resolver.imageSize(guide) };
}

export async function exportGuideFile(guide: Guide, format: 'html' | 'markdown' | 'docx', opts: ExportOptions, onStep?: (i: number, total: number) => void): Promise<ExportedFile> {
  const { model, sizes } = await prepareExport(guide, opts, onStep);
  if (format === 'html') return exportHtml(model);
  if (format === 'markdown') return exportMarkdown(model);
  return exportWord(model, { imageSize: (i) => sizes.get(i) ?? null });
}

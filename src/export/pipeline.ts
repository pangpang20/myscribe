import type { ExportOptions, Guide, Step } from '@/core/types';
import { getBlob } from '@/storage/blobs';
import { bakeStepImage } from '@/render/bake';
import { buildAnnotationSvg } from '@/render/svg';
import { buildExportModel, DEFAULT_EXPORT_CONCURRENCY, type ExportModel, type ImageResolver } from './model';
import { exportHtml, exportMarkdown, exportWord, type ExportedFile } from './index';
import { ExportWorkerPool } from './workerPool';
import type { ExportBakePayload, ExportBakeResult } from './exportWorkerTypes';
import type { ExportProgressController } from './progress';

/** 浏览器端图片解析：从 IndexedDB 读原始截图 → 按步骤 view/annotations 烘焙为成品图（导出即固化打码与高亮） */
export function browserResolver(opts: {
  onStep?: (index: number, total: number) => void;
  concurrency?: number;
  log?: (...a: unknown[]) => void;
  progress?: ExportProgressController;
} = {}): ImageResolver & { imageSize(guide: Guide): Map<number, { width: number; height: number }>; dispose: () => void } {
  const sizes = new Map<number, { width: number; height: number }>();
  const log = opts.log ?? ((...a: unknown[]) => console.log('[myscribe][export]', ...a));
  const size = Math.max(1, Math.min(opts.concurrency ?? DEFAULT_EXPORT_CONCURRENCY, 8));
  const pool = typeof Worker !== 'undefined' ? new ExportWorkerPool({
    size, log,
    onWorkerStart: (id, step) => opts.progress?.onWorkerStart(id, step),
    onWorkerDone: (id, step) => opts.progress?.onWorkerDone(id, step),
  }) : null;
  if (pool) log('worker pool ready', 'concurrency=' + size);
  const bakeOnMainThread = async (payload: ExportBakePayload): Promise<ExportBakeResult> => {
    const { step, index, showNumbers, accentColor } = payload;
    const rec = step.image ? await getBlob(step.image.blobId) : null;
    let image: ExportBakeResult['image'] = null;
    let fullImage: ExportBakeResult['fullImage'] = null;
    if (rec && step.image) {
      const focus = await bakeStepImage(rec.blob, step.image.width, step.image.height, step.view, step.annotations, {
        mime: 'image/png', quality: 1, maxEdge: 0,
        stepNumber: showNumbers ? index : undefined, accentColor,
      });
      image = { blob: focus.blob, ext: 'png', width: focus.width, height: focus.height };
      const full = await bakeStepImage(rec.blob, step.image.width, step.image.height,
        { crop: { x: 0, y: 0, w: step.image.width, h: step.image.height }, zoomLevel: 1 },
        step.annotations,
        { mime: 'image/png', quality: 1, maxEdge: 0, stepNumber: undefined, accentColor });
      fullImage = { blob: full.blob, ext: 'png', width: full.width, height: full.height };
    }
    return { index, image, fullImage };
  };
  return {
    async resolveStepBatch(step: Step, index: number, exp: ExportOptions, guide: Guide) {
      const payload: ExportBakePayload = { index, step, showNumbers: exp.showNumbers, accentColor: guide.theme.accentColor };
      let result: ExportBakeResult;
      try {
        result = pool ? await pool.run(payload) : await bakeOnMainThread(payload);
      } catch (e) {
        log('worker bake failed, fallback to main thread', index, String(e));
        opts.progress?.onFallback(index, String(e));
        result = await bakeOnMainThread(payload);
      }
      if (result.image) sizes.set(index, { width: result.image.width, height: result.image.height });
      // 进度由 buildExportModel 统一上报，避免同一步重复进入最近明细
      return { image: result.image, fullImage: result.fullImage };
    },
    async resolveStep(step: Step, index: number, exp: ExportOptions, guide: Guide) {
      if (!step.image) return null;
      const rec = await getBlob(step.image.blobId);
      if (!rec) return null;
      const out = await bakeStepImage(rec.blob, step.image.width, step.image.height, step.view, step.annotations, {
        mime: 'image/png', quality: 1, maxEdge: 0,
        stepNumber: exp.showNumbers ? index : undefined, accentColor: guide.theme.accentColor,
      });
      sizes.set(index, { width: out.width, height: out.height });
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
    dispose() { pool?.dispose(); },
  };
}

export interface BuiltModels { model: ExportModel; sizes: Map<number, { width: number; height: number }> }

export async function prepareExport(
  guide: Guide,
  opts: ExportOptions,
  onStep?: (i: number, total: number) => void,
  progress?: ExportProgressController,
): Promise<BuiltModels> {
  const resolver = browserResolver({ onStep, progress });
  try {
    const model = await buildExportModel(guide, opts, resolver, onStep);
    return { model, sizes: resolver.imageSize(guide) };
  } finally { resolver.dispose(); }
}

export async function exportGuideFile(
  guide: Guide,
  format: 'html' | 'markdown' | 'docx',
  opts: ExportOptions,
  onStep?: (i: number, total: number) => void,
  progress?: ExportProgressController,
): Promise<ExportedFile> {
  progress?.setStage('bake', '多线程烘焙步骤截图…', guide.steps.length);
  const { model, sizes } = await prepareExport(guide, opts, onStep, progress);
  progress?.setStage('encode', format === 'html' ? '压缩图片并生成自包含 HTML…' : format === 'markdown' ? '打包 Markdown 与图片…' : '生成 Word 文档…');
  const out = format === 'html' ? await exportHtml(model, { preserveOriginalImages: opts.preserveOriginalImages }, progress)
    : format === 'markdown' ? await exportMarkdown(model, progress)
      : await exportWord(model, { imageSize: (i) => sizes.get(i) ?? null }, progress);
  progress?.setStage('write', '准备下载文件…');
  return out;
}

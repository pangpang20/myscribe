import { describe, it, expect, vi } from 'vitest';
import { buildExportModel, DEFAULT_EXPORT_CONCURRENCY } from '@/export/model';
import { DEFAULT_EXPORT_OPTIONS, type ExportOptions, type Guide, type Step } from '@/core/types';
import { textNodeFromString } from '@/core/text';

const opts: ExportOptions = { ...DEFAULT_EXPORT_OPTIONS };
const guide: Guide = {
  id: 'g', schemaVersion: 1, title: 't', description: '', author: '', createdAt: 1, updatedAt: 1,
  folderId: null, favorite: false, deletedAt: null, theme: { accentColor: '#2b5cff', showNumbers: true, showFooter: true },
  versionSeq: 0,
  steps: Array.from({ length: 20 }, (_, i) => ({
    id: 's' + i, action: 'click', createdAt: i, caption: textNodeFromString('步骤' + i),
    page: { url: '', title: '' }, meta: {}, image: null,
    view: { crop: { x: 0, y: 0, w: 0, h: 0 }, zoomLevel: 1 }, annotations: [],
  })) as Step[],
};

describe('buildExportModel 并发烘焙', () => {
  it('默认并发上限为 4，且实际活跃任务数不超过上限', async () => {
    expect(DEFAULT_EXPORT_CONCURRENCY).toBe(4);
    let active = 0, maxActive = 0;
    const resolver = {
      resolveStep: async (_s: Step, index: number) => {
        active++; maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return { blob: new Blob(['x']), ext: 'png' as const };
      },
      resolveCover: async () => null,
    };
    const m = await buildExportModel(guide, opts, resolver as never);
    expect(maxActive).toBeGreaterThan(1);
    expect(maxActive).toBeLessThanOrEqual(DEFAULT_EXPORT_CONCURRENCY);
    expect(m.steps.map((s) => s.index)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('支持 resolveStepBatch 一次返回聚焦图与完整图', async () => {
    const batch = vi.fn(async (_s: Step, index: number) => ({
      image: { blob: new Blob(['f' + index]), ext: 'png' as const },
      fullImage: { blob: new Blob(['full' + index]), ext: 'png' as const },
    }));
    const resolver = { resolveStepBatch: batch, resolveCover: async () => null };
    const m = await buildExportModel(guide, opts, resolver as never, undefined, 3);
    expect(batch).toHaveBeenCalledTimes(20);
    expect(m.steps[0].image).toBeTruthy();
    expect(m.steps[0].fullImage).toBeTruthy();
    expect(await m.steps[19].image!.blob.text()).toBe('f20');
  });

  it('每步完成后上报进度，总数正确', async () => {
    const progress: number[] = [];
    const resolver = {
      resolveStep: async () => ({ blob: new Blob(['x']), ext: 'png' as const }),
      resolveCover: async () => null,
    };
    await buildExportModel(guide, opts, resolver as never, (i, total) => { progress.push(i); expect(total).toBe(20); }, 2);
    expect(progress.sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
});

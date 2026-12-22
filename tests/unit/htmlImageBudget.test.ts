import { describe, it, expect, vi } from 'vitest';
import { planHtmlImages, htmlToBlobParts, DEFAULT_HTML_IMAGE_BUDGET } from '@/export/imageParts';

const deps = () => ({
  encode: vi.fn(async (blob: Blob) => blob),
  toDataUrl: vi.fn(async (blob: Blob) => `data:image/webp;base64,${'A'.repeat(blob.size)}`),
});
const fakeBlob = (n: number) => new Blob([new Uint8Array(n)]);

describe('planHtmlImages', () => {
  it('默认保留原图 PNG：不调用编码、忽略压缩预算、20 并发', async () => {
    const d = deps();
    const plan = await planHtmlImages({
      coverBlob: fakeBlob(DEFAULT_HTML_IMAGE_BUDGET.maxSingleBytes + 1), coverExt: 'png',
      steps: Array.from({ length: 50 }, (_, i) => ({
        index: i + 1,
        image: { blob: fakeBlob(DEFAULT_HTML_IMAGE_BUDGET.maxSingleBytes + 1) },
        fullImage: { blob: fakeBlob(DEFAULT_HTML_IMAGE_BUDGET.maxSingleBytes + 1) },
      })),
    }, d, { log: vi.fn(), preserveOriginal: true });
    expect(d.encode).not.toHaveBeenCalled();
    expect(plan.images.size).toBe(101);
    expect(plan.omittedFullCount).toBe(0);
    expect(plan.logs.some((l) => l.includes('concurrency=20, preserveOriginal=true'))).toBe(true);
  });

  it('onImageStart/onImageDone 按完成顺序上报进度', async () => {
    const started: number[] = [], done: number[] = [];
    const d = deps();
    await planHtmlImages({
      coverBlob: null, coverExt: '',
      steps: Array.from({ length: 5 }, (_, i) => ({ index: i + 1, image: { blob: fakeBlob(10) }, fullImage: null })),
    }, d, { onImageStart: (_l, i) => started.push(i), onImageDone: (_l, i) => done.push(i) });
    expect(started.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
    expect(done.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
  });

  it('正常情况内联封面、局部图与完整图', async () => {
    const d = deps();
    const plan = await planHtmlImages({
      coverBlob: fakeBlob(10), coverExt: 'png',
      steps: [{ index: 1, image: { blob: fakeBlob(20) }, fullImage: { blob: fakeBlob(30) } }],
    }, d, { preserveOriginal: false });
    expect([...plan.images.keys()]).toEqual([0, 1, 10001]);
    expect(plan.omittedFullCount).toBe(0);
    expect(plan.estimatedHtmlBytes).toBe(80);
    expect(d.encode).toHaveBeenCalledTimes(3);
  });

  it('总预算不足时优先省略完整图，保留全部局部图与封面', async () => {
    const d = deps();
    const plan = await planHtmlImages({
      coverBlob: fakeBlob(10), coverExt: 'png',
      steps: Array.from({ length: 5 }, (_, i) => ({
        index: i + 1, image: { blob: fakeBlob(20) }, fullImage: { blob: fakeBlob(100) },
      })),
    }, d, { maxTotalBytes: 200, preserveOriginal: false, concurrency: 1 });
    expect(plan.images.has(0)).toBe(true);
    for (let i = 1; i <= 5; i++) expect(plan.images.has(i)).toBe(true);
    expect(plan.omittedFullCount).toBeGreaterThan(0);
    expect([...plan.images.keys()].filter((k) => k >= 10000)).toHaveLength(0);
    expect(plan.estimatedHtmlBytes).toBeLessThanOrEqual(200);
  });

  it('单张图超限时跳过并写日志，不影响其余图片', async () => {
    const log = vi.fn();
    const d = deps();
    const plan = await planHtmlImages({
      coverBlob: fakeBlob(5), coverExt: 'png',
      steps: [
        { index: 1, image: { blob: fakeBlob(DEFAULT_HTML_IMAGE_BUDGET.maxSingleBytes + 1) }, fullImage: null },
        { index: 2, image: { blob: fakeBlob(15) }, fullImage: null },
      ],
    }, d, { log, preserveOriginal: false });
    expect([...plan.images.keys()]).toEqual([0, 2]);
    expect(log).toHaveBeenCalledWith('[myscribe][export]', expect.stringContaining('skip step-1-focus'));
  });

  it('编码失败时跳过该图，不中断整篇导出', async () => {
    const log = vi.fn();
    const d = deps();
    d.encode.mockImplementation(async (blob: Blob) => {
      if (blob.size === 99) throw new Error('decode failed');
      return blob;
    });
    const plan = await planHtmlImages({
      coverBlob: null, coverExt: '',
      steps: [
        { index: 1, image: { blob: fakeBlob(99) }, fullImage: null },
        { index: 2, image: { blob: fakeBlob(10) }, fullImage: null },
      ],
    }, d, { log, preserveOriginal: false });
    expect([...plan.images.keys()]).toEqual([2]);
    expect(log).toHaveBeenCalledWith('[myscribe][export]', expect.stringContaining('encode step-1-focus failed'));
  });

  it('单图预算按编码后大小计算，不因超预算内联完整图', async () => {
    const d = deps();
    d.encode.mockImplementation(async (blob: Blob) => new Blob([new Uint8Array(blob.size * 2)]));
    const plan = await planHtmlImages({
      coverBlob: null, coverExt: '',
      steps: [{ index: 1, image: { blob: fakeBlob(20) }, fullImage: { blob: fakeBlob(20) } }],
    }, d, { maxTotalBytes: 50, preserveOriginal: false, concurrency: 1 });
    expect(plan.images.has(1)).toBe(true);
    expect(plan.images.has(10001)).toBe(false);
    expect(plan.omittedFullCount).toBe(1);
  });
});

describe('htmlToBlobParts', () => {
  it('分段原样输出，忽略空片段', async () => {
    const parts = htmlToBlobParts('<!doctype html>', ['', '<p>一</p>', '<p>二</p>'], '</html>');
    expect(parts).toEqual(['<!doctype html>', '<p>一</p>', '<p>二</p>', '</html>']);
    const text = await new Blob(parts, { type: 'text/html' }).text();
    expect(text).toBe('<!doctype html><p>一</p><p>二</p></html>');
  });
});

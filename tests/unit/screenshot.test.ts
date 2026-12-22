import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import { freshDB } from './setup-idb';
import { storeScreenshotOnce } from '@/capture/screenshot';
import { getDB } from '@/storage/db';
import { getBlob } from '@/storage/blobs';

beforeEach(async () => { await freshDB(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('storeScreenshotOnce', () => {
  it('只 fetch 一次、只解码一次位图，写入 PNG 并返回真实尺寸', async () => {
    const png = new Blob(['png-bytes'], { type: 'image/png' });
    const fetchMock = vi.fn(async () => ({ blob: async () => png }));
    vi.stubGlobal('fetch', fetchMock);
    const close = vi.fn();
    const bmpMock = vi.fn(async () => ({ width: 1280, height: 900, close }));
    vi.stubGlobal('createImageBitmap', bmpMock);

    const r = await storeScreenshotOnce('data:image/png;base64,AAAA');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('data:image/png;base64,AAAA');
    expect(bmpMock).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(r.width).toBe(1280);
    expect(r.height).toBe(900);
    expect(r.image).toEqual({ blobId: r.image.blobId, width: 1280, height: 900 });

    const db = getDB();
    expect(await db.blobs.count()).toBe(1);
    const rec = await getBlob(r.image.blobId);
    expect(rec?.mime).toBe('image/png');
    expect(rec?.width).toBe(1280);
    expect(rec?.height).toBe(900);
    expect(rec?.size).toBe(9);
  });

  it('内容相同只存一份 blob（内容寻址去重），但仍返回尺寸', async () => {
    const png = new Blob(['same'], { type: 'image/png' });
    vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => png })));
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 10, height: 20, close: vi.fn() })));
    const a = await storeScreenshotOnce('data:a');
    const b = await storeScreenshotOnce('data:b');
    expect(a.image.blobId).toBe(b.image.blobId);
    expect(await getDB().blobs.count()).toBe(1);
  });

  it('存库失败时位图仍被释放，且异常向外抛出', async () => {
    const png = new Blob(['bad'], { type: 'image/png' });
    vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => png })));
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1, height: 1, close })));
    const spy = vi.spyOn(await import('@/storage/blobs'), 'putBlob').mockRejectedValue(new Error('quota'));
    await expect(storeScreenshotOnce('data:x')).rejects.toThrow('quota');
    expect(close).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});

import { describe, it, expect, vi } from 'vitest';
import { recentWindow, ThumbCache } from '@/ui/thumbCache';

function harness() {
  const created: string[] = [];
  const released: string[] = [];
  const log = vi.fn();
  let n = 0;
  const cache = new ThumbCache({
    create: async (blobId) => { created.push(blobId); return `url:${blobId}:${++n}`; },
    release: (url) => { released.push(url); },
    log,
  });
  return { cache, created, released, log };
}

describe('recentWindow', () => {
  it('不足 max 时返回全部且起始下标为 0', () => {
    expect(recentWindow([1, 2], 30)).toEqual({ start: 0, items: [1, 2] });
    expect(recentWindow([], 30)).toEqual({ start: 0, items: [] });
  });
  it('等于 max 时起始下标为 0', () => {
    expect(recentWindow([1, 2, 3], 3)).toEqual({ start: 0, items: [1, 2, 3] });
  });
  it('超过 max 时只返回末尾 max 项并给出真实起始下标', () => {
    expect(recentWindow([1, 2, 3, 4, 5], 2)).toEqual({ start: 3, items: [4, 5] });
  });
  it('max<=0 时返回空窗口，不修改原数组', () => {
    const src = [1, 2, 3];
    expect(recentWindow(src, 0)).toEqual({ start: 3, items: [] });
    expect(src).toEqual([1, 2, 3]);
  });
});

describe('ThumbCache', () => {
  it('只为窗口内步骤创建小图，重复 sync 不重复创建', async () => {
    const { cache, created } = harness();
    const src = [{ id: 's1', blobId: 'b1' }, { id: 's2', blobId: 'b2' }];
    await cache.sync(src);
    await cache.sync(src);
    expect(created).toEqual(['b1', 'b2']);
    expect(cache.size).toBe(2);
    expect(Object.keys(cache.snapshot())).toEqual(['s1', 's2']);
  });
  it('窗口滑动时释放离开窗口的 URL，保留并复用未变化的步骤', async () => {
    const { cache, created, released } = harness();
    await cache.sync([{ id: 's1', blobId: 'b1' }, { id: 's2', blobId: 'b2' }]);
    const before = cache.snapshot();
    await cache.sync([{ id: 's2', blobId: 'b2' }, { id: 's3', blobId: 'b3' }]);
    expect(released).toEqual([before.s1]);
    expect(created).toEqual(['b1', 'b2', 'b3']);
    expect(cache.snapshot().s2).toBe(before.s2);
    expect(cache.size).toBe(2);
  });
  it('步骤截图变化时释放旧 URL 并重建', async () => {
    const { cache, created, released } = harness();
    await cache.sync([{ id: 's1', blobId: 'b1' }]);
    const old = cache.snapshot().s1;
    await cache.sync([{ id: 's1', blobId: 'b2' }]);
    expect(released).toEqual([old]);
    expect(created).toEqual(['b1', 'b2']);
    expect(cache.snapshot().s1).not.toBe(old);
  });
  it('连续 sync 串行执行，最终状态与最后一次一致且无 URL 泄漏', async () => {
    const created: string[] = [];
    const released: string[] = [];
    let n = 0;
    const cache = new ThumbCache({
      create: async (blobId) => { created.push(blobId); await new Promise((r) => setTimeout(r, 5)); return `url:${++n}`; },
      release: (u) => { released.push(u); },
    });
    const p1 = cache.sync([{ id: 'a', blobId: 'a' }, { id: 'b', blobId: 'b' }]);
    const p2 = cache.sync([{ id: 'b', blobId: 'b' }, { id: 'c', blobId: 'c' }]);
    await Promise.all([p1, p2]);
    expect(cache.size).toBe(2);
    expect(Object.keys(cache.snapshot())).toEqual(['b', 'c']);
    expect(released).toEqual(['url:1']);
  });
  it('create 返回 null 时不缓存也不释放，create 抛错不影响后续步骤', async () => {
    const log = vi.fn();
    const released: string[] = [];
    const cache = new ThumbCache({
      create: async (blobId) => {
        if (blobId === 'bad') throw new Error('decode failed');
        if (blobId === 'none') return null;
        return `url:${blobId}`;
      },
      release: (u) => released.push(u),
      log,
    });
    await cache.sync([{ id: 's1', blobId: 'bad' }, { id: 's2', blobId: 'none' }, { id: 's3', blobId: 'ok' }]);
    expect(cache.snapshot()).toEqual({ s3: 'url:ok' });
    expect(released).toEqual([]);
    expect(log).toHaveBeenCalledWith('thumb create failed', 's1', expect.stringContaining('decode failed'));
    expect(log).toHaveBeenCalledWith('thumb create skipped', 's2');
  });
  it('失败步骤加入负缓存：后续 sync 不重复解码，截图变化后仍可重试', async () => {
    const create = vi.fn(async (blobId: string) => { if (blobId === 'bad') throw new Error('decode'); return 'url:' + blobId; });
    const log = vi.fn();
    const cache = new ThumbCache({ create, release: vi.fn(), log });
    await cache.sync([{ id: 's1', blobId: 'bad' }]);
    await cache.sync([{ id: 's1', blobId: 'bad' }]);
    await cache.sync([{ id: 's1', blobId: 'bad' }]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(cache.size).toBe(0);
    await cache.sync([{ id: 's1', blobId: 'good' }]);
    expect(create).toHaveBeenCalledTimes(2);
    expect(cache.snapshot()).toEqual({ s1: 'url:good' });
  });
  it('clear 释放全部 URL，后续 sync 可重新创建', async () => {
    const { cache, created, released } = harness();
    await cache.sync([{ id: 's1', blobId: 'b1' }]);
    await cache.clear();
    expect(cache.size).toBe(0);
    expect(released).toHaveLength(1);
    await cache.sync([{ id: 's1', blobId: 'b1' }]);
    expect(created).toEqual(['b1', 'b1']);
    expect(cache.size).toBe(1);
  });
});

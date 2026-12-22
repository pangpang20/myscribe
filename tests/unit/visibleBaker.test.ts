import { describe, it, expect, vi } from 'vitest';
import { VisibleBaker } from '@/render/visibleBaker';

function harness() {
  const render = vi.fn(async (_seq: number) => undefined);
  const release = vi.fn();
  const cancel = vi.fn();
  const log = vi.fn();
  let fire: (() => Promise<void>) | null = null;
  const schedule = vi.fn(() => { fire = () => baker.fire(); });
  const baker = new VisibleBaker({ render, release, cancel, schedule, log });
  return { baker, render, release, cancel, schedule, log, run: async () => { const f = fire!; fire = null; await f(); } };
}

describe('VisibleBaker', () => {
  it('不可见时不渲染，进入视口才调度一次', async () => {
    const h = harness();
    h.baker.request();
    expect(h.schedule).not.toHaveBeenCalled();
    expect(h.render).not.toHaveBeenCalled();
    h.baker.enter();
    expect(h.schedule).toHaveBeenCalledTimes(1);
    await h.run();
    expect(h.render).toHaveBeenCalledTimes(1);
    expect(h.render).toHaveBeenCalledWith(1);
    expect(h.baker.isVisible).toBe(true);
  });
  it('重复 enter 不重复调度', () => {
    const h = harness();
    h.baker.enter();
    h.baker.enter();
    expect(h.schedule).toHaveBeenCalledTimes(1);
  });
  it('离屏取消调度、释放位图、丢弃进行中的渲染结果', async () => {
    const h = harness();
    h.baker.enter();
    await h.run(); // seq=1
    const seqBefore = h.baker.currentSeq;
    h.baker.leave();
    expect(h.cancel).toHaveBeenCalled();
    expect(h.release).toHaveBeenCalledTimes(1);
    expect(h.baker.currentSeq).toBe(seqBefore + 1);
    expect(h.baker.isVisible).toBe(false);
    h.baker.request();
    expect(h.schedule).toHaveBeenCalledTimes(1); // 离屏后的请求不调度
  });
  it('多次 request 合并为最后一次调度', async () => {
    const h = harness();
    h.baker.enter();
    h.baker.request();
    h.baker.request();
    expect(h.schedule).toHaveBeenCalledTimes(3);
    expect(h.cancel).toHaveBeenCalledTimes(3);
    await h.run();
    expect(h.render).toHaveBeenCalledTimes(1);
    expect(h.render).toHaveBeenCalledWith(1);
  });
  it('离屏后 fire 不再执行，重新进入可再次渲染', async () => {
    const h = harness();
    h.baker.enter();
    const firePending = () => h.baker.fire();
    h.baker.leave();
    await firePending();
    expect(h.render).not.toHaveBeenCalled();
    h.baker.enter();
    await h.run();
    expect(h.render).toHaveBeenCalledTimes(1);
    expect(h.render).toHaveBeenCalledWith(2);
  });
  it('render 抛错被记录且不阻断后续渲染', async () => {
    const log = vi.fn();
    const render = vi.fn(async (_seq: number) => { throw new Error('decode'); });
    let fire: (() => Promise<void>) | null = null;
    const baker = new VisibleBaker({ render, release: vi.fn(), cancel: vi.fn(), schedule: () => { fire = () => baker.fire(); }, log });
    baker.enter();
    await fire!();
    expect(log).toHaveBeenCalledWith('bake failed', expect.stringContaining('decode'));
    expect(baker.isVisible).toBe(true);
  });
});

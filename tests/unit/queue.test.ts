import { describe, it, expect, vi } from 'vitest';
import { createRateLimiter } from '@/capture/queue';

describe('createRateLimiter', () => {
  it('任意 1 秒窗口内不超过 2 次调用，且任务串行执行', async () => {
    vi.useFakeTimers();
    try {
      const calls: number[] = [];
      const limiter = createRateLimiter(2, 1000);
      const task = (i: number) => async () => { calls.push(Date.now()); return i; };
      const ps = [limiter(task(1)), limiter(task(2)), limiter(task(3)), limiter(task(4)), limiter(task(5))];
      await vi.advanceTimersByTimeAsync(10);
      expect(calls.length).toBe(2);
      await vi.advanceTimersByTimeAsync(400);
      await vi.advanceTimersByTimeAsync(400);
      await vi.advanceTimersByTimeAsync(400);
      expect(calls.length).toBe(4);
      await vi.advanceTimersByTimeAsync(1500);
      expect(calls.length).toBe(5);
      expect(await Promise.all(ps)).toEqual([1, 2, 3, 4, 5]);
      // 滑动窗口校验
      for (let i = 0; i < calls.length; i++) {
        const inWindow = calls.filter((c) => c >= calls[i] && c < calls[i] + 1000).length;
        expect(inWindow).toBeLessThanOrEqual(2);
      }
    } finally { vi.useRealTimers(); }
  });
  it('任务失败不阻断后续任务', async () => {
    const limiter = createRateLimiter(2, 50);
    const p1 = limiter(async () => { throw new Error('boom'); });
    const p2 = limiter(async () => 'ok');
    await expect(p1).rejects.toThrow('boom');
    await expect(p2).resolves.toBe('ok');
  });
  it('执行顺序严格 FIFO 且串行', async () => {
    const limiter = createRateLimiter(5, 1000);
    const log: string[] = [];
    const a = limiter(async () => { await Promise.resolve(); log.push('a'); return 1; });
    const b = limiter(async () => { log.push('b'); return 2; });
    await Promise.all([a, b]);
    expect(log).toEqual(['a', 'b']);
  });
});

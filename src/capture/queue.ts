/** 截图节流器：保证任意 windowMs 窗口内最多 limit 次任务执行（Chrome captureVisibleTab 上限 2 次/秒） */

export interface RateLimiter<T> {
  (task: () => Promise<T>): Promise<T>;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createRateLimiter(limit = 2, windowMs = 1000, now: () => number = () => Date.now()): RateLimiter<unknown> {
  const times: number[] = [];
  let tail: Promise<unknown> = Promise.resolve();
  const run = async <T>(task: () => Promise<T>): Promise<T> => {
    for (;;) {
      const t = now();
      while (times.length && t - times[0] >= windowMs) times.shift();
      if (times.length < limit) { times.push(t); return task(); }
      const wait = windowMs - (t - times[0]) + 1;
      await sleep(wait);
    }
  };
  const limited = <T>(task: () => Promise<T>): Promise<T> => {
    const p = tail.then(() => run(task));
    tail = p.then(() => undefined, () => undefined);
    return p;
  };
  return limited as RateLimiter<unknown>;
}

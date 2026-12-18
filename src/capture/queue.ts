/** 截图节流队列：保证任意 1 秒窗口内最多 limit 次调用（Chrome captureVisibleTab 上限为 2） */

export interface QueueOptions<T> {
  limit: number;
  windowMs: number;
  /** 合并策略：返回 true 表示新请求可合并进尾部未执行的同类任务（由调用方处理） */
  now?: () => number;
  run: (item: T) => Promise<void>;
  onError?: (item: T, err: unknown) => void;
  onLag?: (item: T, lagMs: number) => void;
}

export class RateLimitedQueue<T> {
  private items: T[] = [];
  private times: number[] = [];
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly now: () => number;

  constructor(private opts: QueueOptions<T>) {
    this.now = opts.now ?? (() => Date.now());
  }

  get size(): number { return this.items.length; }

  /** 入队；返回该任务完成后的 Promise */
  push(item: T): Promise<void> {
    return new Promise((resolve) => {
      const waitedAt = this.now();
      this.items.push(item);
      (item as unknown as { __resolve?: () => void }).__resolve = resolve;
      void waitedAt;
      this.pump();
    });
  }

  private pump(): void {
    if (this.running) return;
    const t = this.now();
    this.times = this.times.filter((x) => t - x < this.opts.windowMs);
    if (!this.items.length) return;
    if (this.times.length >= this.opts.limit) {
      const wait = this.opts.windowMs - (t - this.times[0]) + 1;
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => { this.timer = null; this.pump(); }, Math.max(1, wait));
      return;
    }
    const item = this.items.shift()!;
    this.running = true;
    this.times.push(t);
    const resolve = (item as unknown as { __resolve?: () => void }).__resolve;
    Promise.resolve()
      .then(() => this.opts.run(item))
      .catch((err) => this.opts.onError?.(item, err))
      .finally(() => {
        this.running = false;
        resolve?.();
        if (this.items.length) this.pump();
      });
  }

  /** 测试用：清空待处理任务 */
  clear(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.items = [];
  }
}

/**
 * 侧边栏缩略图缓存（长录制会话优化）。
 *
 * 旧实现每次刷新都对「全部步骤」调用 getBlob + URL.createObjectURL，并渲染全部 <img>：
 * 900 步时会同时持有 900 个全尺寸 PNG 的 blob URL 与解码后的位图，极易导致扩展页崩溃。
 * 这里改为只维护最近窗口内的小图 URL，按步骤 id 增量复用，串行同步避免并发 refresh 竞态。
 */

export interface ThumbSource { id: string; blobId: string }
export interface ThumbEntry { blobId: string; url: string }

export interface ThumbCacheDeps {
  /** 由 blobId 生成一个小尺寸缩略图 URL；失败返回 null（不缓存全尺寸大图） */
  create: (blobId: string) => Promise<string | null>;
  /** 释放 URL（URL.revokeObjectURL） */
  release: (url: string) => void;
  log?: (...a: unknown[]) => void;
}

/** 取列表末尾 max 项，并返回其在原数组中的起始下标（用于显示真实步骤序号） */
export function recentWindow<T>(items: readonly T[], max: number): { start: number; items: T[] } {
  if (max <= 0) return { start: items.length, items: [] };
  if (items.length <= max) return { start: 0, items: [...items] };
  const start = items.length - max;
  return { start, items: items.slice(start) };
}

export class ThumbCache {
  private entries = new Map<string, ThumbEntry>();
  /** 解码失败的步骤：记录其 blobId，避免每轮刷新重复解码损坏图片（长会话日志/CPU 放大） */
  private failed = new Map<string, string>();
  private chain: Promise<void> = Promise.resolve();

  constructor(private deps: ThumbCacheDeps) {}

  get size(): number { return this.entries.size; }

  /** 当前可渲染的 id → url 快照 */
  snapshot(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [id, e] of this.entries) out[id] = e.url;
    return out;
  }

  /** 与期望步骤对齐：复用未变化的、释放离开窗口的、为新步骤创建小图；多次调用严格串行 */
  sync(sources: readonly ThumbSource[]): Promise<void> {
    const wanted = [...sources];
    this.chain = this.chain.then(() => this.doSync(wanted), () => this.doSync(wanted));
    return this.chain;
  }

  /** 组件卸载时释放全部 URL */
  clear(): Promise<void> {
    this.chain = this.chain.then(() => this.releaseAll(), () => this.releaseAll());
    return this.chain;
  }

  private releaseAll(): void {
    for (const e of this.entries.values()) {
      try { this.deps.release(e.url); } catch (err) { this.deps.log?.('thumb release failed', String(err)); }
    }
    this.entries.clear();
    this.failed.clear();
  }

  private async doSync(sources: readonly ThumbSource[]): Promise<void> {
    const wanted = new Map(sources.map((s) => [s.id, s.blobId]));
    for (const [id, e] of [...this.entries]) {
      if (wanted.get(id) === e.blobId) continue;
      this.entries.delete(id);
      try { this.deps.release(e.url); } catch (err) { this.deps.log?.('thumb release failed', id, String(err)); }
      this.deps.log?.('thumb released', id);
    }
    for (const [id, blobId] of [...this.failed]) {
      if (wanted.get(id) === blobId) continue;
      this.failed.delete(id);
    }
    for (const s of sources) {
      if (this.entries.has(s.id) || this.failed.has(s.id)) continue;
      try {
        const url = await this.deps.create(s.blobId);
        if (!url) {
          this.failed.set(s.id, s.blobId);
          this.deps.log?.('thumb create skipped', s.id);
          continue;
        }
        this.entries.set(s.id, { blobId: s.blobId, url });
      } catch (e) {
        this.failed.set(s.id, s.blobId);
        this.deps.log?.('thumb create failed', s.id, String(e));
      }
    }
  }
}

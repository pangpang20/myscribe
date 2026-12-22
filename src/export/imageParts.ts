/**
 * 导出 HTML 的图片分块与体积控制（长指南导出优化）。
 *
 * 旧实现把每步「局部图 + 完整图 + 封面」全部转成 base64 dataURL 并拼进单个 HTML 字符串，
 * 900 步会产生数百 MB 单字符串，容易在 V8 字符串上限 / 内存压力下抛
 * RangeError: Invalid string length。这里改为：
 * 1. 图片直接以 Blob 分片传入 new Blob(parts)，避免把所有 base64 拼成一个巨型 JS 字符串；
 * 2. 按需压缩并限制 HTML 单文件总图片预算，超预算时关闭「查看完整截图」详情图，
 *    保留每步局部图与全部文字、备注、API 信息，保证文档可读且不崩溃。
 */

export interface HtmlImageEntry { blob: Blob; ext: 'webp' | 'png' | 'jpeg'; width?: number; height?: number }

export interface HtmlImagePlan {
  /** key 0 = 封面，key N = 第 N 步局部图，key 10000+N = 第 N 步完整图；value 为 dataURL */
  images: Map<number, string>;
  /** 超过预算被省略的完整图步数 */
  omittedFullCount: number;
  /** 所有内联图片大致总字节（base64 后约 ×4/3） */
  estimatedHtmlBytes: number;
  /** 导出日志 */
  logs: string[];
}

export interface HtmlImageBudgetOptions {
  /** 单张图片最大边长（默认 1400，足够文档展示） */
  maxEdge?: number;
  /** 输出编码格式与质量 */
  mime?: string;
  quality?: number;
  /** 全部内联图片原始字节上限，默认 60MB（base64 后约 80MB HTML） */
  maxTotalBytes?: number;
  /** 单张图片原始字节上限，默认 4MB */
  maxSingleBytes?: number;
  /** 图片内联并发数，默认 20 */
  concurrency?: number;
  log?: (...a: unknown[]) => void;
  /** 是否保留原图 PNG（默认 true；false 时按 maxEdge/quality 压缩为 WebP） */
  preserveOriginal?: boolean;
  onImageStart?: (label: string, index: number, total: number) => void;
  onImageDone?: (label: string, index: number, total: number, encodedBytes: number) => void;
}

export const DEFAULT_HTML_IMAGE_BUDGET = {
  maxEdge: 1400,
  mime: 'image/webp',
  quality: 0.82,
  /** 默认保留原始 PNG，不做二次有损编码；预算上限仅在显式开启压缩时生效 */
  maxTotalBytes: 60 * 1024 * 1024,
  maxSingleBytes: 4 * 1024 * 1024,
  /** 图片内联并发数（长指南 1929 张图时明显加速） */
  concurrency: 20,
};

export interface HtmlImageEncodeDeps {
  /** 将图片 Blob 缩放/编码为适合内联的小图；返回 null 表示跳过 */
  encode: (blob: Blob, opts: { maxEdge: number; mime: string; quality: number }) => Promise<Blob | null>;
  /** Blob → dataURL（浏览器用 FileReader，Node 用手工 base64） */
  toDataUrl: (blob: Blob) => Promise<string>;
}

export function createBrowserImageEncoder(): HtmlImageEncodeDeps['encode'] {
  return async (blob, opts) => {
    // Node/单测环境没有 canvas：不缩放，原样返回 Blob，保持可内联
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return blob;
    const bmp = await createImageBitmap(blob);
    try {
      const scale = Math.min(1, opts.maxEdge / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(bmp, 0, 0, w, h);
      const out = await new Promise<Blob | null>((res) => cv.toBlob((b) => res(b), opts.mime, opts.quality));
      return out ?? null;
    } finally { bmp.close?.(); }
  };
}

/**
 * 为自包含 HTML 生成图片 dataURL 计划。
 * 优先级：封面 > 每步局部图 > 每步完整图；完整图在预算不足时逐个省略，不影响主流程。
 */
export async function planHtmlImages(
  model: {
    coverBlob: Blob | null;
    coverExt: string;
    steps: { index: number; image: { blob: Blob } | null; fullImage: { blob: Blob } | null }[];
  },
  deps: HtmlImageEncodeDeps,
  opts: HtmlImageBudgetOptions = {},
): Promise<HtmlImagePlan> {
  const budget = { ...DEFAULT_HTML_IMAGE_BUDGET, ...opts };
  const images = new Map<number, string>();
  const logs: string[] = [];
  let total = 0;
  let omittedFullCount = 0;
  const tasks: { key: number; blob: Blob; label: string; priority: 'must' | 'optional' }[] = [];
  if (model.coverBlob) tasks.push({ key: 0, blob: model.coverBlob, label: 'cover', priority: 'must' });
  for (const s of model.steps) if (s.image) tasks.push({ key: s.index, blob: s.image.blob, label: `step-${s.index}-focus`, priority: 'must' });
  for (const s of model.steps) if (s.fullImage) tasks.push({ key: 10000 + s.index, blob: s.fullImage.blob, label: `step-${s.index}-full`, priority: 'optional' });
  const progressTotal = tasks.length;
  const preserveOriginal = opts.preserveOriginal !== false;
  const concurrency = Math.max(1, Math.min(budget.concurrency, 64));
  let nextIndex = 0;
  let doneCount = 0;

  const add = async (task: { key: number; blob: Blob; label: string; priority: 'must' | 'optional' }, index: number): Promise<void> => {
    const key = task.key, blob = task.blob, label = task.label, priority = task.priority;
    opts.onImageStart?.(label, index, progressTotal);
    if (!preserveOriginal && blob.size > budget.maxSingleBytes) {
      const msg = `skip ${label}: single image ${blob.size} bytes > ${budget.maxSingleBytes}`;
      logs.push(msg); opts.log?.('[myscribe][export]', msg);
      return;
    }
    if (!preserveOriginal && priority === 'optional' && total + blob.size > budget.maxTotalBytes) {
      omittedFullCount++;
      return;
    }
    try {
      const encoded = preserveOriginal ? blob : await deps.encode(blob, { maxEdge: budget.maxEdge, mime: budget.mime, quality: budget.quality });
      if (!encoded) return;
      const size = encoded.size;
      if (!preserveOriginal && priority === 'optional' && total + size > budget.maxTotalBytes) {
        omittedFullCount++;
        return;
      }
      if (!preserveOriginal && priority === 'must' && total + size > budget.maxTotalBytes * 1.5) {
        const msg = `skip ${label}: total budget exceeded (${total + size})`;
        logs.push(msg); opts.log?.('[myscribe][export]', msg);
        return;
      }
      images.set(key, await deps.toDataUrl(encoded));
      total += size;
      doneCount++;
      opts.onImageDone?.(label, doneCount, progressTotal, size);
    } catch (e) {
      const msg = `encode ${label} failed: ${String(e)}`;
      logs.push(msg); opts.log?.('[myscribe][export]', msg);
    }
  };

  const worker = async (): Promise<void> => {
    for (;;) {
      const i = nextIndex++;
      if (i >= tasks.length) return;
      await add(tasks[i], i + 1);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length || 1) }, () => worker()));
  const info = `html images: ${images.size} embedded, ${omittedFullCount} full shots omitted, ~${Math.round(total * 4 / 3 / 1024 / 1024)}MB base64`;
  logs.push(info);
  opts.log?.('[myscribe][export]', info);
  const concurrencyLog = `image inline concurrency=${concurrency}, preserveOriginal=${preserveOriginal}`;
  logs.push(concurrencyLog);
  opts.log?.('[myscribe][export]', concurrencyLog);
  return { images, omittedFullCount, estimatedHtmlBytes: Math.round(total * 4 / 3), logs };
}

/** 把 HTML 分段转为 Blob parts，避免一次性拼接巨型 JS 字符串 */
export function htmlToBlobParts(prefix: string, parts: readonly string[], suffix: string): BlobPart[] {
  const out: BlobPart[] = [];
  if (prefix) out.push(prefix);
  for (const p of parts) if (p) out.push(p);
  if (suffix) out.push(suffix);
  return out;
}

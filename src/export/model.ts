import type { ExportOptions, Guide, GuidePage, Step, TextNode } from '@/core/types';
import type { ApiRecord } from '@/core/api-scrub';

/** 有界并发：并行烘焙的 Worker 数量上限（可由调用方覆盖；Node/测试环境走 1 路主线程） */
export const DEFAULT_EXPORT_CONCURRENCY = 4;

/** 归一化导出模型：所有格式导出器共用 */
export interface ExportStep {
  index: number;
  caption: TextNode;
  note?: string;
  /** 局部放大图（已烘焙聚焦/标注/点击圈）；无截图为 null */
  image: { blob: Blob; ext: 'webp' | 'png' | 'jpeg'; width: number; height: number } | null;
  /** 完整视口图（已烘焙标注/点击圈，不裁剪聚焦）；无截图为 null */
  fullImage: { blob: Blob; ext: 'webp' | 'png' | 'jpeg'; width: number; height: number } | null;
  /** 矢量标注层（SVG 字符串）；无截图为 null */
  vectorSvg: string | null;
  /** 该步骤的 API 请求信息（已脱敏） */
  apiRecords: ApiRecord[];
  pageTitle: string;
  pageUrl: string;
  at: string;
}

export interface ExportModel {
  title: string;
  description: string;
  author: string;
  createdAt: number;
  exportedAt: number;
  accentColor: string;
  steps: ExportStep[];
  coverBlob: Blob | null;
  coverExt: string;
  includeNotes: boolean;
  showNumbers: boolean;
  footerText: string;
  showFooter: boolean;
}

/** 图片解析：由调用方注入（浏览器用 IndexedDB + bakeStepImage；测试用假数据） */
export interface ImageResolver {
  resolveStep(step: Step, index: number, opts: ExportOptions, guide: Guide): Promise<{ blob: Blob; ext: 'webp' | 'png' | 'jpeg' } | null>;
  resolveStepFull?(step: Step, index: number, opts: ExportOptions, guide: Guide): Promise<{ blob: Blob; ext: 'webp' | 'png' | 'jpeg' } | null>;
  resolveVector?(step: Step, index: number, guide: Guide): string | null;
  resolveCover(guide: Guide): Promise<{ blob: Blob; ext: string } | null>;
  /** 一次任务烘焙聚焦图与完整图（Worker 批量调用，避免两次串行等待） */
  resolveStepBatch?(step: Step, index: number, opts: ExportOptions, guide: Guide): Promise<{
    image: { blob: Blob; ext: 'webp' | 'png' | 'jpeg' } | null;
    fullImage: { blob: Blob; ext: 'webp' | 'png' | 'jpeg' } | null;
  }>;
}

export function formatDate(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export async function buildExportModel(
  guide: Guide,
  opts: ExportOptions,
  resolver: ImageResolver,
  onStep?: (index: number, total: number) => void,
  concurrency = DEFAULT_EXPORT_CONCURRENCY,
): Promise<ExportModel> {
  const results: ExportStep[] = new Array(guide.steps.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, guide.steps.length || 1));
  const runOne = async (): Promise<void> => {
    for (;;) {
      const i = cursor++;
      if (i >= guide.steps.length) return;
      const s = guide.steps[i];
      const index = i + 1;
      let img: Awaited<ReturnType<ImageResolver['resolveStep']>> = null;
      let full: Awaited<ReturnType<NonNullable<ImageResolver['resolveStepFull']>>> = null;
      if (resolver.resolveStepBatch) {
        const batch = await resolver.resolveStepBatch(s, index, opts, guide);
        img = batch.image; full = batch.fullImage;
      } else {
        img = await resolver.resolveStep(s, index, opts, guide);
        full = resolver.resolveStepFull ? await resolver.resolveStepFull(s, index, opts, guide) : null;
      }
      const vector = resolver.resolveVector ? resolver.resolveVector(s, index, guide) : null;
      results[i] = {
        index,
        caption: s.caption,
        note: opts.includeNotes ? s.note : undefined,
        image: img ? { blob: img.blob, ext: img.ext, width: 0, height: 0 } : null,
        fullImage: full ? { blob: full.blob, ext: full.ext, width: 0, height: 0 } : null,
        vectorSvg: vector,
        apiRecords: Array.isArray(s.apiRecords) ? s.apiRecords : [],
        pageTitle: s.page?.title || '',
        pageUrl: s.page?.url || '',
        at: formatDate(s.createdAt),
      };
      onStep?.(index, guide.steps.length);
    }
  };
  await Promise.all(Array.from({ length: workerCount }, () => runOne()));
  const steps = results;
  const cover = opts.includeCover ? await resolver.resolveCover(guide) : null;
  return {
    title: guide.title || '未命名指南',
    description: guide.description || '',
    author: guide.author || '',
    createdAt: guide.createdAt,
    exportedAt: opts.now ?? Date.now(),
    accentColor: guide.theme?.accentColor || '#2b5cff',
    steps,
    coverBlob: cover?.blob ?? null,
    coverExt: cover?.ext ?? '',
    includeNotes: opts.includeNotes,
    showNumbers: opts.showNumbers,
    footerText: '由 MyScribe 本地导出',
    showFooter: guide.theme?.showFooter !== false,
  };
}

/** 合集模型（Add to Page → 导出合集） */
export interface CollectionModel { page: GuidePage; items: { guide: Guide; model: ExportModel }[] }

/** 清洗文件名：去掉 Windows 非法字符（\ / : * ? " < > |）、控制字符、结尾点/空格，避开保留名，限长 80 */
export function sanitizeFileName(name: string, fallback = 'myscribe'): string {
  const BS = String.fromCharCode(92);
  let s = (name || '').split(BS).join('_').replace(/[\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim();
  s = s.replace(/[. ]+$/g, '');
  if (!s) s = fallback;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)) s = '_' + s;
  if (s.length > 80) s = s.slice(0, 80).trim();
  return s || fallback;
}

/** zip 内文件夹名：清洗后去掉首尾点，默认 scribe */
export function safeZipName(name: string): string {
  const s = sanitizeFileName(name, 'scribe').replace(/^[.]+|[.]+$/g, '');
  return s || 'scribe';
}

export function timestampSlug(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined' && typeof FileReader.prototype?.readAsDataURL === 'function') {
    return await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error ?? new Error('读取图片失败'));
      r.readAsDataURL(blob);
    });
  }
  // 无 FileReader 环境（Node 单测）：分块拼 base64，避免逐字节拼出超大字符串触发 RangeError
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const chunks: string[] = [];
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + CHUNK))));
  }
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(chunks.join(''))}`;
}

export async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

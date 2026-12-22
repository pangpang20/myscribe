/**
 * 本地 API 记录迁移与清理：
 * 新版默认噪声规则上线后，清理历史指南/版本快照中已经录进来的本机大模型工具用量接口
 * （例如 http://127.0.0.1:3800/api/usage）以及其残留的敏感字段。
 */
import { getDB } from './db';
import { isNoiseRequest } from '@/core/api-noise';
import type { ApiRecord } from '@/core/api-scrub';
import type { Guide } from '@/core/types';

/** 清理单篇指南中不应保留的 API 记录；返回删除条数 */
export function scrubGuideApiRecords(guide: Guide): { guide: Guide; removed: number } {
  let removed = 0;
  const steps = (guide.steps ?? []).map((s) => {
    if (!Array.isArray(s.apiRecords) || !s.apiRecords.length) return s;
    const keep = s.apiRecords.filter((r) => {
      const noise = isNoiseRequest({ url: r.url, method: r.method });
      if (noise) removed++;
      return !noise;
    });
    return keep.length === s.apiRecords.length ? s : { ...s, apiRecords: keep };
  });
  return { guide: { ...guide, steps }, removed };
}

/** 是否已执行过该迁移 */
export async function hasApiCleanupFlag(): Promise<boolean> {
  const row = await getDB().settings.get('apiNoiseCleanupV2');
  return !!row?.value;
}

/** 扫描并清理全部指南与版本快照中的噪声 API 记录；只写变化的对象，重复调用无副作用 */
export async function cleanupNoiseApiRecords(): Promise<{ guides: number; versions: number; removed: number }> {
  const db = getDB();
  let guides = 0, versions = 0, removed = 0;
  await db.transaction('rw', db.guides, db.versions, db.settings, async () => {
    for (const g of await db.guides.toArray()) {
      const r = scrubGuideApiRecords(g);
      if (r.removed) { await db.guides.put(r.guide); guides++; removed += r.removed; }
    }
    for (const v of await db.versions.toArray()) {
      const r = scrubGuideApiRecords(v.snapshot);
      if (r.removed) { await db.versions.put({ ...v, snapshot: r.guide }); versions++; removed += r.removed; }
    }
    await db.settings.put({ key: 'apiNoiseCleanupV2', value: { at: Date.now(), removed } });
  });
  return { guides, versions, removed };
}

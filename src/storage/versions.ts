import { getDB } from './db';
import { newId } from '@/core/ids';
import type { Guide, Version, VersionReason } from '@/core/types';

export interface VersionPolicy {
  autoMaxCount: number;
  autoMaxDays: number;
  /** 手动/恢复前快照保留天数；0 表示永久 */
  manualMaxDays: number;
}

export const DEFAULT_VERSION_POLICY: VersionPolicy = { autoMaxCount: 30, autoMaxDays: 30, manualMaxDays: 0 };

function cloneGuide(g: Guide): Guide {
  return structuredClone({ ...g, versionSeq: 0 });
}

/** 创建版本快照（不复制图片二进制，仅引用 blobId） */
export async function createVersion(
  guide: Guide,
  reason: VersionReason,
  opts: { label?: string; now?: number } = {},
): Promise<Version> {
  const db = getDB();
  const now = opts.now ?? Date.now();
  await db.transaction('rw', db.guides, db.versions, async () => {
    const cur = (await db.guides.get(guide.id)) ?? guide;
    const seq = Math.max(guide.versionSeq, cur.versionSeq, await maxSeq(guide.id)) + 1;
    cur.versionSeq = seq;
    await db.guides.put(cur);
    const v: Version = {
      id: newId(),
      guideId: guide.id,
      seq,
      createdAt: now,
      reason,
      label: opts.label,
      snapshot: cloneGuide(cur),
    };
    await db.versions.put(v);
    guide.versionSeq = seq;
  });
  const list = await listVersions(guide.id);
  return list.find((v) => v.seq === guide.versionSeq) ?? list[0];
}

async function maxSeq(guideId: string): Promise<number> {
  const list = await getDB().versions.where('guideId').equals(guideId).toArray();
  return list.reduce((m, v) => Math.max(m, v.seq), 0);
}

export async function listVersions(guideId: string): Promise<Version[]> {
  const list = await getDB().versions.where('guideId').equals(guideId).toArray();
  return list.sort((a, b) => b.createdAt - a.createdAt || b.seq - a.seq);
}

export async function getVersion(id: string): Promise<Version | undefined> {
  return getDB().versions.get(id);
}

export async function deleteVersion(id: string): Promise<void> {
  await getDB().versions.delete(id);
}

export interface PruneResult { removed: Version[]; orphanBlobIds: string[] }

/** 按策略清理版本，并返回可回收的 Blob 列表（只计算不改动 Blob，由调用方执行 GC） */
export async function pruneVersions(guideId: string, policy: VersionPolicy = DEFAULT_VERSION_POLICY, now = Date.now()): Promise<PruneResult> {
  const db = getDB();
  const list = await listVersions(guideId);
  const cutAuto = now - policy.autoMaxDays * 86400000;
  const cutManual = policy.manualMaxDays > 0 ? now - policy.manualMaxDays * 86400000 : -Infinity;
  const keep: Version[] = [];
  const remove: Version[] = [];
  let autoKept = 0;
  for (const v of list) {
    if (v.reason === 'auto') {
      if (v.createdAt < cutAuto || autoKept >= policy.autoMaxCount) { remove.push(v); continue; }
      autoKept++;
      keep.push(v);
    } else if (v.reason === 'manual') {
      if (v.createdAt < cutManual) { remove.push(v); continue; }
      keep.push(v);
    } else {
      keep.push(v); // restore / pre-restore 永久保留
    }
  }
  if (remove.length) await db.versions.bulkDelete(remove.map((v) => v.id));
  // 被清理版本独有的 blob 由调用方执行 collectGarbage() 统一回收
  return { removed: remove, orphanBlobIds: [] };
}

/** 恢复版本：先给当前状态打 pre-restore，再用快照覆盖指南正文（保留 id / 文件夹 / 收藏 / 删除态 / 当前 versionSeq） */
export async function restoreVersion(guideId: string, versionId: string, now = Date.now()): Promise<Guide> {
  const db = getDB();
  const v = await db.versions.get(versionId);
  if (!v || v.guideId !== guideId) throw new Error('版本不存在或不属于该指南');
  const cur = await db.guides.get(guideId);
  if (!cur) throw new Error('指南不存在');
  await createVersion(cur, 'pre-restore', { now, label: `恢复前自动备份（来自 v${v.seq} 前）` });
  const latest = (await db.guides.get(guideId))!;
  const snap = cloneGuide(v.snapshot);
  const restored: Guide = {
    ...snap,
    id: cur.id,
    folderId: cur.folderId,
    favorite: cur.favorite,
    deletedAt: cur.deletedAt,
    createdAt: cur.createdAt,
    updatedAt: now,
    versionSeq: latest.versionSeq,
  };
  await db.transaction('rw', db.guides, db.versions, async () => {
    await db.guides.put(restored);
    const seq = latest.versionSeq + 1;
    restored.versionSeq = seq;
    await db.guides.put(restored);
    const rv: Version = { id: newId(), guideId, seq, createdAt: now, reason: 'restore', label: `恢复自 v${v.seq}`, snapshot: cloneGuide(restored) };
    await db.versions.put(rv);
  });
  return restored;
}

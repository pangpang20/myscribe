import { getDB } from './db';

/** 收集当前仍被任何指南、版本快照、Page 封面引用的 Blob id */
export async function collectReferencedBlobIds(): Promise<Set<string>> {
  const db = getDB();
  const ids = new Set<string>();
  const addGuide = (g: { theme?: { coverBlobId?: string; logoBlobId?: string }; steps?: { image?: { blobId: string } | null }[] }) => {
    if (!g) return;
    if (g.theme?.coverBlobId) ids.add(g.theme.coverBlobId);
    if (g.theme?.logoBlobId) ids.add(g.theme.logoBlobId);
    for (const s of g.steps ?? []) if (s.image?.blobId) ids.add(s.image.blobId);
  };
  for (const g of await db.guides.toArray()) addGuide(g);
  for (const v of await db.versions.toArray()) addGuide(v.snapshot);
  for (const p of await db.pages.toArray()) {
    const cover = (p as unknown as { coverBlobId?: string }).coverBlobId;
    if (cover) ids.add(cover);
  }
  return ids;
}

/** 删除没有任何引用的 Blob，返回删除的 id 列表 */
export async function collectGarbage(): Promise<string[]> {
  const db = getDB();
  const referenced = await collectReferencedBlobIds();
  const removed: string[] = [];
  await db.transaction('rw', db.blobs, async () => {
    for (const rec of await db.blobs.toArray()) {
      if (!referenced.has(rec.id)) { await db.blobs.delete(rec.id); removed.push(rec.id); }
    }
  });
  return removed;
}

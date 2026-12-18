import { getDB } from './db';
import { newId } from '@/core/ids';
import { textNodeFromString } from '@/core/text';
import type { Folder, Guide, Step } from '@/core/types';

export type NewGuide = Partial<Pick<Guide, 'title' | 'description' | 'author' | 'folderId' | 'steps' | 'theme'>>;

export function makeGuide(input: NewGuide = {}): Guide {
  const now = Date.now();
  return {
    id: newId(),
    schemaVersion: 1,
    title: input.title ?? '未命名指南',
    description: input.description ?? '',
    author: input.author ?? '',
    createdAt: now,
    updatedAt: now,
    folderId: input.folderId ?? null,
    favorite: false,
    deletedAt: null,
    theme: { accentColor: '#2b5cff', showNumbers: true, showFooter: true, ...(input.theme ?? {}) },
    steps: input.steps ?? [],
    versionSeq: 0,
  };
}

export async function listGuides(opts: { includeDeleted?: boolean; favoriteOnly?: boolean } = {}): Promise<Guide[]> {
  let list = await getDB().guides.toArray();
  if (!opts.includeDeleted) list = list.filter((g) => !g.deletedAt);
  if (opts.favoriteOnly) list = list.filter((g) => g.favorite);
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getGuide(id: string): Promise<Guide | undefined> {
  return getDB().guides.get(id);
}

export async function putGuide(g: Guide): Promise<Guide> {
  const next = { ...g, updatedAt: g.updatedAt || Date.now() };
  await getDB().guides.put(next);
  return next;
}

export async function createGuide(input: NewGuide = {}): Promise<Guide> {
  const g = makeGuide(input);
  await getDB().guides.put(g);
  return g;
}

/** 仅存元数据（收藏/文件夹等），不动步骤正文 */
export async function patchGuide(id: string, patch: Partial<Pick<Guide, 'title' | 'description' | 'author' | 'folderId' | 'favorite' | 'deletedAt' | 'theme'>>): Promise<Guide | undefined> {
  const db = getDB();
  const cur = await db.guides.get(id);
  if (!cur) return undefined;
  const next: Guide = { ...cur, ...patch, theme: { ...cur.theme, ...(patch.theme ?? {}) }, updatedAt: Date.now() };
  await db.guides.put(next);
  return next;
}

/** Duplicate：深拷贝指南，步骤/标注生成新 ID，图片复用 blobId（不重复存图） */
export async function duplicateGuide(id: string, now = Date.now()): Promise<Guide | undefined> {
  const db = getDB();
  const src = await db.guides.get(id);
  if (!src) return undefined;
  const copy: Guide = structuredClone(src);
  copy.id = newId();
  copy.title = `${src.title}（副本）`;
  copy.createdAt = now;
  copy.updatedAt = now;
  copy.deletedAt = null;
  copy.favorite = false;
  copy.versionSeq = 0;
  copy.steps = copy.steps.map((s: Step) => ({
    ...s,
    id: newId(),
    annotations: (s.annotations ?? []).map((a) => ({ ...a, id: newId() })) as Step['annotations'],
  }));
  await db.guides.put(copy);
  return copy;
}

/** 回收站：软删除 */
export async function softDeleteGuide(id: string, now = Date.now()): Promise<boolean> {
  const cur = await getDB().guides.get(id);
  if (!cur) return false;
  await getDB().guides.put({ ...cur, deletedAt: now, updatedAt: now });
  return true;
}
export async function restoreGuide(id: string): Promise<boolean> {
  const cur = await getDB().guides.get(id);
  if (!cur) return false;
  await getDB().guides.put({ ...cur, deletedAt: null, updatedAt: Date.now() });
  return true;
}
/** 彻底删除：移除指南、其全部版本，并从所有 Page 移除引用；Blob 交给全库 GC */
export async function purgeGuide(id: string): Promise<boolean> {
  const db = getDB();
  const cur = await db.guides.get(id);
  if (!cur) return false;
  await db.transaction('rw', db.guides, db.versions, db.pages, async () => {
    await db.guides.delete(id);
    const vs = await db.versions.where('guideId').equals(id).toArray();
    if (vs.length) await db.versions.bulkDelete(vs.map((v) => v.id));
    for (const p of await db.pages.toArray()) {
      if (p.guideIds.includes(id)) await db.pages.put({ ...p, guideIds: p.guideIds.filter((x) => x !== id), updatedAt: Date.now() });
    }
  });
  return true;
}

// ---------- 文件夹 ----------
export async function listFolders(): Promise<Folder[]> {
  const list = await getDB().folders.toArray();
  return list.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
}
export async function createFolder(name: string): Promise<Folder> {
  const list = await listFolders();
  const f: Folder = { id: newId(), name: name.trim() || '新文件夹', order: list.length ? list[list.length - 1].order + 1 : 1, createdAt: Date.now() };
  await getDB().folders.put(f);
  return f;
}
export async function renameFolder(id: string, name: string): Promise<void> {
  const cur = await getDB().folders.get(id);
  if (cur) await getDB().folders.put({ ...cur, name: name.trim() || cur.name });
}
export async function deleteFolder(id: string): Promise<void> {
  const db = getDB();
  await db.transaction('rw', db.folders, db.guides, async () => {
    await db.folders.delete(id);
    for (const g of await db.guides.where('folderId').equals(id).toArray()) await db.guides.put({ ...g, folderId: null });
  });
}

/** 手动步骤（插入用） */
export function makeManualStep(caption = ''): Step {
  return {
    id: newId(), action: 'manual', createdAt: Date.now(),
    caption: textNodeFromString(caption || '（手动步骤，请输入说明）'),
    page: { url: '', title: '' }, meta: {}, image: null,
    view: { crop: { x: 0, y: 0, w: 0, h: 0 }, zoomLevel: 1 }, annotations: [],
    status: caption ? undefined : 'needs-review',
  };
}

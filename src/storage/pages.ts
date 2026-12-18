import { getDB } from './db';
import { newId } from '@/core/ids';
import type { GuidePage } from '@/core/types';

export async function listPages(): Promise<GuidePage[]> {
  const list = await getDB().pages.toArray();
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function getPage(id: string): Promise<GuidePage | undefined> {
  return getDB().pages.get(id);
}
export async function createPage(title: string, description = '', guideIds: string[] = []): Promise<GuidePage> {
  const now = Date.now();
  const p: GuidePage = { id: newId(), title: title.trim() || '未命名页面', description, guideIds: [...guideIds], createdAt: now, updatedAt: now };
  await getDB().pages.put(p);
  return p;
}
export async function updatePage(id: string, patch: Partial<Pick<GuidePage, 'title' | 'description' | 'guideIds'>>): Promise<GuidePage | undefined> {
  const cur = await getDB().pages.get(id);
  if (!cur) return undefined;
  const next: GuidePage = { ...cur, ...patch, updatedAt: Date.now() };
  await getDB().pages.put(next);
  return next;
}
/** 追加指南到页面（或新建页面），返回页面与是否已存在 */
export async function addGuideToPage(guideId: string, pageId?: string, newTitle?: string): Promise<{ page: GuidePage; created: boolean; duplicated: boolean }> {
  if (!pageId) {
    const p = await createPage(newTitle || '新页面', '', [guideId]);
    return { page: p, created: true, duplicated: false };
  }
  const cur = await getDB().pages.get(pageId);
  if (!cur) throw new Error('页面不存在');
  if (cur.guideIds.includes(guideId)) return { page: cur, created: false, duplicated: true };
  const next = (await updatePage(pageId, { guideIds: [...cur.guideIds, guideId] })) ?? cur;
  return { page: next, created: false, duplicated: false };
}
export async function removeGuideFromPage(pageId: string, guideId: string): Promise<GuidePage | undefined> {
  const cur = await getDB().pages.get(pageId);
  if (!cur) return undefined;
  return updatePage(pageId, { guideIds: cur.guideIds.filter((x) => x !== guideId) });
}
export async function reorderPageGuides(pageId: string, ids: string[]): Promise<GuidePage | undefined> {
  return updatePage(pageId, { guideIds: ids });
}
export async function deletePage(id: string): Promise<void> {
  await getDB().pages.delete(id);
}

import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { freshDB } from './setup-idb';
import { createGuide, duplicateGuide, getGuide, listGuides, patchGuide, purgeGuide, restoreGuide, softDeleteGuide, createFolder, listFolders, deleteFolder, makeManualStep, listGuides as lg } from '@/storage/guides';
import { createVersion, listVersions, pruneVersions, deleteVersion, restoreVersion } from '@/storage/versions';
import { addGuideToPage, createPage, getPage, listPages, removeGuideFromPage, reorderPageGuides, deletePage } from '@/storage/pages';
import { putBlob, getBlob, sha256Hex } from '@/storage/blobs';
import { collectGarbage, collectReferencedBlobIds } from '@/storage/gc';
import { exportBackup, parseBackup, importBackup } from '@/storage/backup';
import { getSettings, saveSettings, DEFAULT_SETTINGS } from '@/storage/settings';
import type { Step } from '@/core/types';
import { textNodeFromString } from '@/core/text';
import { newId } from '@/core/ids';

function step(blobId: string | null, caption = '步骤'): Step {
  return {
    id: newId(), action: 'click', createdAt: 1, caption: textNodeFromString(caption), page: { url: 'https://x.test', title: 'x' },
    meta: {}, image: blobId ? { blobId, width: 100, height: 100 } : null, view: { crop: { x: 0, y: 0, w: 100, h: 100 }, zoomLevel: 1 }, annotations: [],
  };
}

beforeEach(async () => { await freshDB(); });

describe('guides / folders', () => {
  it('创建、查询、修改、收藏', async () => {
    const g = await createGuide({ title: '账号管理' });
    expect(g.title).toBe('账号管理');
    expect(g.deletedAt).toBeNull();
    const g2 = await patchGuide(g.id, { favorite: true, description: '说明' });
    expect(g2?.favorite).toBe(true);
    expect((await listGuides({ favoriteOnly: true })).map((x) => x.id)).toEqual([g.id]);
    expect(await patchGuide('nope', { favorite: true })).toBeUndefined();
  });
  it('Duplicate 深拷贝：新 id、步骤新 id、共享图片引用，原文不受影响', async () => {
    const g = await createGuide({ title: '原文' });
    g.steps = [step('a'.repeat(64))];
    await patchGuide(g.id, {});
    await (await import('@/storage/db')).getDB().guides.put(g);
    await new Promise((r) => setTimeout(r, 5));
    const copy = await duplicateGuide(g.id);
    expect(copy).toBeTruthy();
    expect(copy!.id).not.toBe(g.id);
    expect(copy!.title).toBe('原文（副本）');
    expect(copy!.steps[0].id).not.toBe(g.steps[0].id);
    expect(copy!.steps[0].image?.blobId).toBe('a'.repeat(64));
    expect(copy!.favorite).toBe(false);
    expect(copy!.versionSeq).toBe(0);
    expect(await duplicateGuide('missing')).toBeUndefined();
  });
  it('软删除 → 列表隐藏 → 恢复；purge 级联删除版本并清 Page 引用', async () => {
    const g = await createGuide({ title: 't' });
    await softDeleteGuide(g.id);
    expect((await listGuides()).length).toBe(0);
    expect((await listGuides({ includeDeleted: true })).length).toBe(1);
    await restoreGuide(g.id);
    expect((await listGuides()).length).toBe(1);
    await createVersion((await getGuide(g.id))!, 'manual');
    await createPage('P', '', [g.id]);
    expect(await purgeGuide(g.id)).toBe(true);
    expect(await getGuide(g.id)).toBeUndefined();
    expect((await listPages())[0].guideIds).toEqual([]);
    expect(await (await import('@/storage/db')).getDB().versions.toArray()).toHaveLength(0);
  });
  it('文件夹 CRUD，删除文件夹把指南归到未分类', async () => {
    const f = await createFolder('产品');
    const f2 = await createFolder('研发');
    expect((await listFolders()).map((x) => x.name)).toEqual(['产品', '研发']);
    const g = await createGuide({ title: 't', folderId: f.id });
    await deleteFolder(f.id);
    expect((await getGuide(g.id))?.folderId).toBeNull();
    expect((await listFolders()).map((x) => x.id)).toEqual([f2.id]);
  });
  it('手动步骤结构', () => {
    const s = makeManualStep();
    expect(s.action).toBe('manual');
    expect(s.status).toBe('needs-review');
    expect(s.image).toBeNull();
    expect(makeManualStep('说明：检查列表').status).toBeUndefined();
  });
});

describe('versions', () => {
  it('创建快照递增 seq，不改动原标题内容', async () => {
    const g = await createGuide({ title: 'v0' });
    const v1 = await createVersion(g, 'auto', { now: 1000 });
    expect(v1.seq).toBe(1);
    expect(v1.snapshot.title).toBe('v0');
    g.title = 'v1';
    const v2 = await createVersion(g, 'manual', { now: 2000, label: '改标题' });
    expect(v2.seq).toBe(2);
    expect(v2.label).toBe('改标题');
    expect((await getGuide(g.id))!.versionSeq).toBe(2);
    expect((await listVersions(g.id)).map((v) => v.seq)).toEqual([2, 1]);
    expect((await listVersions(g.id))[1].snapshot.title).toBe('v0');
  });
  it('恢复版本：覆盖正文，先打 pre-restore 快照，再记录 restore 版本', async () => {
    const g = await createGuide({ title: '第一版' });
    await (await import('@/storage/db')).getDB().guides.put(g);
    const v1 = await createVersion(g, 'manual', { now: 1000 });
    g.title = '第二版';
    g.steps = [step(null)];
    await (await import('@/storage/db')).getDB().guides.put(g);
    await createVersion(g, 'auto', { now: 1500 });
    const restored = await restoreVersion(g.id, v1.id, 3000);
    expect(restored.title).toBe('第一版');
    expect(restored.steps).toHaveLength(0);
    expect(restored.id).toBe(g.id);
    const list = await listVersions(g.id);
    const reasons = list.map((v) => v.reason);
    expect(reasons).toContain('pre-restore');
    expect(reasons).toContain('restore');
    const pre = list.find((v) => v.reason === 'pre-restore')!;
    expect(pre.snapshot.title).toBe('第二版');
    // 后续版本仍保留，可再次找回第二版
    const autoV = list.find((v) => v.reason === 'auto')!;
    expect(autoV.snapshot.title).toBe('第二版');
  });
  it('错误版本 id 报错', async () => {
    const g = await createGuide({});
    await expect(restoreVersion(g.id, 'nope')).rejects.toThrow();
  });
  it('prune 保留策略：自动版本按数量与天数清理，手动/恢复前永久保留', async () => {
    const g = await createGuide({});
    const now = Date.now();
    for (let i = 0; i < 5; i++) await createVersion(g, 'auto', { now: now - (5 - i) * 60000 });
    await createVersion(g, 'manual', { now: 1 });
    await createVersion(g, 'pre-restore', { now: 2 });
    await createVersion(g, 'restore', { now: 3 });
    // 再加一个很老的 auto（超过 30 天）
    const old = await createVersion(g, 'auto', { now: now - 40 * 86400000 });
    const res = await pruneVersions(g.id, { autoMaxCount: 2, autoMaxDays: 30, manualMaxDays: 0 }, now);
    const left = await listVersions(g.id);
    const autos = left.filter((v) => v.reason === 'auto');
    expect(autos.length).toBeLessThanOrEqual(2);
    expect(left.some((v) => v.reason === 'manual')).toBe(true);
    expect(left.some((v) => v.reason === 'pre-restore')).toBe(true);
    expect(left.some((v) => v.reason === 'restore')).toBe(true);
    expect(res.removed.some((v) => v.id === old.id)).toBe(true); // 超龄自动版本被清理
    expect(autos.length).toBeGreaterThan(0);
  });
  it('deleteVersion', async () => {
    const g = await createGuide({});
    const v = await createVersion(g, 'manual');
    await deleteVersion(v.id);
    expect(await listVersions(g.id)).toHaveLength(0);
  });
});

describe('pages (Add to Page)', () => {
  it('创建页面、添加指南（去重）、排序、移除、删除', async () => {
    const a = await createGuide({ title: 'A' });
    const b = await createGuide({ title: 'B' });
    const r1 = await addGuideToPage(a.id, undefined, '合集');
    expect(r1.created).toBe(true);
    const pid = r1.page.id;
    const r2 = await addGuideToPage(a.id, pid);
    expect(r2.duplicated).toBe(true);
    const r3 = await addGuideToPage(b.id, pid);
    expect(r3.page.guideIds).toEqual([a.id, b.id]);
    const r4 = await reorderPageGuides(pid, [b.id, a.id]);
    expect(r4?.guideIds).toEqual([b.id, a.id]);
    const r5 = await removeGuideFromPage(pid, b.id);
    expect(r5?.guideIds).toEqual([a.id]);
    await deletePage(pid);
    await deletePage(pid);
    expect(await getPage(pid)).toBeUndefined();
    await expect(addGuideToPage(a.id, 'missing')).rejects.toThrow();
  });
});

describe('blobs & gc', () => {
  it('内容寻址去重：相同内容只存一份', async () => {
    const b1 = await putBlob(new Blob(['abc'], { type: 'image/webp' }));
    const b2 = await putBlob(new Blob(['abc'], { type: 'image/webp' }));
    expect(b1).toBe(b2);
    const db = (await import('@/storage/db')).getDB();
    expect(await db.blobs.count()).toBe(1);
    expect(b1).toBe(await sha256Hex(new TextEncoder().encode('abc')));
    expect((await getBlob(b1))?.size).toBe(3);
  });
  it('GC 只删除无引用 Blob（指南步骤 / 版本快照）', async () => {
    const db = (await import('@/storage/db')).getDB();
    const used = await putBlob(new Blob(['used']));
    const orphan = await putBlob(new Blob(['orphan']));
    const versionOnly = await putBlob(new Blob(['vonly']));
    const g = await createGuide({ title: 'has' });
    g.steps = [step(used)];
    await db.guides.put(g);
    const v = await createVersion(g, 'manual');
    v.snapshot.steps = [step(versionOnly)];
    await db.versions.put(v);
    expect([...(await collectReferencedBlobIds())].sort()).toEqual([used, versionOnly].sort());
    const removed = await collectGarbage();
    expect(removed).toEqual([orphan]);
    expect(await db.blobs.get(used)).toBeTruthy();
    expect(await db.blobs.get(versionOnly)).toBeTruthy();
    expect(await db.blobs.get(orphan)).toBeUndefined();
  });
});

describe('backup', () => {
  it('导出→解析→replace 导入往返一致', async () => {
    const g = await createGuide({ title: '备份指南' });
    const blobId = await putBlob(new Blob(['img-bytes'], { type: 'image/webp' }), { width: 10, height: 10 });
    g.steps = [step(blobId)];
    const db = (await import('@/storage/db')).getDB();
    await db.guides.put(g);
    await createVersion(g, 'manual');
    const f = await createFolder('F');
    await patchGuide(g.id, { folderId: f.id });
    await createPage('P', 'd', [g.id]);
    const zipBlob = await exportBackup();
    const parsed = await parseBackup(zipBlob);
    expect(parsed.manifest.app).toBe('myscribe');
    expect(parsed.guides).toHaveLength(1);
    expect(parsed.blobs).toHaveLength(1);
    await db.guides.clear();
    const res = await importBackup(zipBlob, 'replace', newId);
    expect(res).toEqual({ guides: 1, blobs: 1 });
    expect((await getGuide(g.id))?.title).toBe('备份指南');
    expect((await getBlob(blobId))?.size).toBe(9);
    expect((await listFolders())[0].name).toBe('F');
  });
  it('merge 导入：同一备份二次导入产生副本，不覆盖原数据', async () => {
    const g = await createGuide({ title: '原' });
    const db = (await import('@/storage/db')).getDB();
    await createVersion(g, 'manual');
    await createPage('P1', '', [g.id]);
    const zip = await exportBackup();
    const r = await importBackup(zip, 'merge', newId);
    expect(r.guides).toBe(1);
    expect(await db.guides.count()).toBe(2);
    const all = await db.guides.toArray();
    expect(all.map((x) => x.title)).toEqual(['原', '原']);
    expect(new Set(all.map((x) => x.id)).size).toBe(2);
    const pages = await db.pages.toArray();
    expect(pages).toHaveLength(2);
    const newGuide = all.find((x) => x.id !== g.id)!;
    const newPage = pages.find((p) => p.guideIds.includes(newGuide.id));
    expect(newPage).toBeTruthy();
    expect(await db.versions.where('guideId').equals(newGuide.id).count()).toBeGreaterThan(0);
  });
  it('拒绝非 MyScribe / 旧 schema / 缺 manifest 的文件', async () => {
    const JSZip = (await import('jszip')).default;
    const z1 = new JSZip(); z1.file('manifest.json', JSON.stringify({ app: 'other', schemaVersion: 1 }));
    await expect(parseBackup(await z1.generateAsync({ type: 'blob' }))).rejects.toThrow('不是 MyScribe');
    const z2 = new JSZip(); z2.file('manifest.json', JSON.stringify({ app: 'myscribe', schemaVersion: 99 }));
    await expect(parseBackup(await z2.generateAsync({ type: 'blob' }))).rejects.toThrow('不支持的备份版本');
    const z3 = new JSZip(); z3.file('data/guides.json', '[]');
    await expect(parseBackup(await z3.generateAsync({ type: 'blob' }))).rejects.toThrow('缺少 manifest');
  });
  it('拒绝路径穿越条目（Zip Slip）', async () => {
    const JSZip = (await import('jszip')).default;
    const z = new JSZip();
    z.file('manifest.json', JSON.stringify({ app: 'myscribe', schemaVersion: 1, exportedAt: 1, counts: {} }));
    z.file('../evil.txt', 'x');
    const blob = await z.generateAsync({ type: 'blob' });
    await expect(parseBackup(blob)).rejects.toThrow('非法条目路径');
  });
});

describe('settings', () => {
  it('默认值、合并保存', async () => {
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
    await saveSettings({ recordScroll: false, redact: { phone: false } as never });
    const s = await getSettings();
    expect(s.recordScroll).toBe(false);
    expect(s.redact.phone).toBe(false);
    expect(s.redact.idCard).toBe(true);
  });
});

describe('duplicateGuide 细节', () => {
  it('副本重置收藏/删除态/版本序号，标注也生成新 id，图片引用共享', async () => {
    const { duplicateGuide } = await import('@/storage/guides');
    const g = await createGuide({ title: '原文' });
    const st = step('a'.repeat(64));
    st.annotations = [{ id: 'ann1', type: 'blur', rect: { x: 0, y: 0, w: 10, h: 10 }, strength: 2 }];
    g.steps = [st]; g.favorite = true; g.deletedAt = null; g.versionSeq = 3;
    (await import('@/storage/db')).getDB().guides.put(g);
    const c = await duplicateGuide(g.id);
    expect(c!.favorite).toBe(false);
    expect(c!.deletedAt).toBeNull();
    expect(c!.versionSeq).toBe(0);
    expect(c!.steps[0].annotations[0].id).not.toBe('ann1');
    expect(c!.steps[0].image!.blobId).toBe('a'.repeat(64));
  });
});

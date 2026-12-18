import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { freshDB } from './setup-idb';
import { GuideEditor, type EditorDeps } from '@/editor/useEditor';
import * as ops from '@/editor/ops';
import { GuideHistory } from '@/editor/history';
import { createGuide, getGuide, putGuide } from '@/storage/guides';
import { listVersions, createVersion } from '@/storage/versions';
import { putBlob } from '@/storage/blobs';
import { textNodeFromString, textNodeToPlain } from '@/core/text';
import { getDB } from '@/storage/db';
import type { Guide, Step } from '@/core/types';

function step(i: number, over: Partial<Step> = {}): Step {
  return { id: 's' + i, action: 'click', createdAt: 1000 + i, caption: textNodeFromString('步骤 ' + i), page: { url: 'u', title: 't' }, meta: {}, image: { blobId: 'a'.repeat(64), width: 1000, height: 600 }, view: { crop: { x: 100, y: 100, w: 400, h: 300 }, zoomLevel: 1 }, annotations: [], ...over };
}
function guideWith(n: number): Guide {
  const g = createGuideSync();
  g.steps = Array.from({ length: n }, (_, i) => step(i + 1));
  return g;
}
function createGuideSync(): Guide {
  return { id: 'g1', schemaVersion: 1, title: '测试指南', description: '', author: '', createdAt: 1, updatedAt: 1, folderId: null, favorite: false, deletedAt: null, theme: { accentColor: '#2b5cff', showNumbers: true, showFooter: true }, steps: [], versionSeq: 0 };
}

let clock = 5000;
const deps = (): EditorDeps => ({ getGuide, putGuide, createVersion, putBlob, now: () => clock++, saveDelay: 15, versionEvery: 3 });

beforeEach(async () => { await freshDB(); clock = 5000; });

describe('ops 纯函数', () => {
  it('addManualStep 末尾/指定位置插入，不修改原对象', () => {
    const g = guideWith(2);
    const r = ops.addManualStep(g, undefined, '手动说明');
    expect(r.index).toBe(2);
    expect(r.guide.steps).toHaveLength(3);
    expect(g.steps).toHaveLength(2);
    const r2 = ops.addManualStep(g, 0, '');
    expect(r2.index).toBe(1);
    expect(textNodeToPlain(r2.guide.steps[1].caption)).toBe('（手动步骤，请输入说明）');
    expect(r2.guide.steps[1].status).toBe('needs-review');
    const r3 = ops.addManualStep(g, 99, 'x');
    expect(r3.index).toBe(2);
  });
  it('delete/duplicate/move', () => {
    let g = guideWith(3);
    g = ops.deleteStep(g, 1);
    expect(g.steps.map((s) => s.id)).toEqual(['s1', 's3']);
    g = ops.duplicateStep(g, 0);
    expect(g.steps.map((s) => s.id)[0]).toBe('s1');
    expect(g.steps[1].id).not.toBe('s1');
    expect(g.steps[1].annotations).not.toBe(g.steps[0].annotations);
    g = ops.moveStep(g, 0, 1);
    expect(g.steps[1].id).toBe('s1');
    g = ops.moveStep(g, 3, 1); // 越界不变
    expect(g.steps).toHaveLength(3);
    expect(ops.duplicateStep(g, 99).steps).toHaveLength(3);
    expect(ops.moveStep(g, 0, -1).steps[0].id).toBe(g.steps[0].id);
  });
  it('mergeNextStep 合并文案、保留本步图片、删除下一步', () => {
    const g = guideWith(3);
    const m = ops.mergeNextStep(g, 0);
    expect(m.steps).toHaveLength(2);
    expect(m.steps[0].image).toEqual(g.steps[0].image);
    expect(textNodeToPlain(m.steps[0].caption)).toBe('步骤 1\n步骤 2');
    expect(m.steps[1].id).toBe('s3');
    expect(ops.mergeNextStep(g, 2).steps).toHaveLength(3);
  });
  it('replaceStepImage：新图尺寸不足时重置视图；含 target 时按整图或重算', () => {
    const g = guideWith(1);
    const r = ops.replaceStepImage(g, 0, { blobId: 'b'.repeat(64), width: 300, height: 200 });
    expect(r.steps[0].image?.width).toBe(300);
    expect(r.steps[0].view.crop).toEqual({ x: 0, y: 0, w: 300, h: 200 });
    const g2 = guideWith(1); g2.steps[0].target = { selector: '#a', selectorKind: 'id', tag: 'button', rect: { x: 10, y: 10, w: 40, h: 20 } };
    const r2 = ops.replaceStepImage(g2, 0, { blobId: 'c'.repeat(64), width: 800, height: 600 });
    expect(r2.steps[0].view.crop.w).toBeGreaterThanOrEqual(300);
    expect(r2.steps[0].view.crop.x + r2.steps[0].view.crop.w).toBeLessThanOrEqual(800);
  });
});

describe('GuideHistory', () => {
  it('undo/redo 栈与上限', () => {
    const h = new GuideHistory(2);
    const a = { v: 1 } as never, b = { v: 2 } as never, c = { v: 3 } as never;
    expect(h.undo(a)).toBeNull();
    h.push(a); h.push(b); h.push(c);
    expect(h.undoDepth).toBe(2);
    expect((h.undo({ v: 4 } as never) as unknown as { v: number }).v).toBe(3);
    expect((h.undo({ v: 3 } as never) as unknown as { v: number }).v).toBe(2);
    expect(h.undo({ v: 2 } as never)).toBeNull();
    expect(h.canRedo).toBe(true);
    expect((h.redo({ v: 2 } as never) as unknown as { v: number }).v).toBe(3);
    h.push({ v: 9 } as never); // 新分支清空 redo
    expect(h.canRedo).toBe(false);
  });
});

describe('GuideEditor', () => {
  it('变更后自动保存到 IndexedDB（防抖）', async () => {
    const g = guideWith(2);
    await putGuide(g);
    const ed = (await GuideEditor.open('g1', deps()))!;
    expect(ed).toBeTruthy();
    ed.setTitle('新标题');
    expect(ed.dirty).toBe(true);
    await new Promise((r) => setTimeout(r, 60));
    expect(ed.dirty).toBe(false);
    expect(ed.savedAt).not.toBeNull();
    expect((await getGuide('g1'))!.title).toBe('新标题');
    expect(await GuideEditor.open('missing', deps())).toBeNull();
  });
  it('undo/redo 恢复内容（含步骤级改动）', async () => {
    const g = guideWith(2);
    await putGuide(g);
    const ed = (await GuideEditor.open('g1', deps()))!;
    ed.setCaption(0, '改过的文案');
    ed.deleteStep(1);
    expect(ed.guide.steps).toHaveLength(1);
    expect(ed.undo()).toBe(true);
    expect(ed.guide.steps).toHaveLength(2);
    expect((ed.undo())).toBe(true);
    expect(textNodeToPlain(ed.guide.steps[0].caption)).toBe('步骤 1');
    expect(ed.undo()).toBe(false);
    expect(ed.redo()).toBe(true);
    expect(textNodeToPlain(ed.guide.steps[0].caption)).toBe('改过的文案');
    await ed.flush();
    ed.dispose();
  });
  it('添加步骤/设置标注/视图/备注/主题', async () => {
    await putGuide(guideWith(1));
    const ed = (await GuideEditor.open('g1', deps()))!;
    const idx = ed.addStep(undefined, '手动一');
    expect(idx).toBe(1);
    ed.setView(0, { crop: { x: 0, y: 0, w: 100, h: 100 }, zoomLevel: 9 });
    expect(ed.guide.steps[0].view.zoomLevel).toBe(3);
    ed.setAnnotations(0, [{ id: 'x', type: 'blur', rect: { x: 0, y: 0, w: 10, h: 10 }, strength: 2 }]);
    ed.addAnnotation(0, { id: 'y', type: 'rect', rect: { x: 1, y: 1, w: 5, h: 5 }, color: '#f00', width: 2 });
    expect(ed.guide.steps[0].annotations).toHaveLength(2);
    ed.removeAnnotation(0, 'x');
    expect(ed.guide.steps[0].annotations.map((a) => a.id)).toEqual(['y']);
    ed.setNote(0, '我的备注');
    ed.setAction(0, 'manual');
    ed.setTheme({ accentColor: '#009999' });
    ed.toggleFavorite();
    ed.setDescription('desc'); ed.setAuthor('me');
    await ed.flush();
    const saved = (await getGuide('g1'))!;
    expect(saved.steps[0].note).toBe('我的备注');
    expect(saved.steps[0].action).toBe('manual');
    expect(saved.theme.accentColor).toBe('#009999');
    expect(saved.favorite).toBe(true);
    expect(saved.description).toBe('desc');
    ed.dispose();
  });
  it('变更累计达到 versionEvery 且保存时自动创建版本；手动保存版本', async () => {
    await putGuide(guideWith(1));
    const ed = (await GuideEditor.open('g1', deps()))!;
    ed.setTitle('a'); ed.setTitle('ab'); ed.setTitle('abc');
    await ed.flush();
    expect((await listVersions('g1')).length).toBe(1);
    expect((await listVersions('g1'))[0].reason).toBe('auto');
    await ed.saveVersion('里程碑');
    const vs = await listVersions('g1');
    expect(vs.some((v) => v.reason === 'manual' && v.label === '里程碑')).toBe(true);
    ed.dispose();
  });
  it('上传替换图片写入 Blob 并更新步骤（带尺寸）', async () => {
    await putGuide(guideWith(1));
    const ed = (await GuideEditor.open('g1', deps()))!;
    await ed.replaceStepImage(0, new Blob(['img-bytes'], { type: 'image/webp' }), { width: 640, height: 480 });
    const img = ed.guide.steps[0].image!;
    expect(img.width).toBe(640);
    expect(await getDB().blobs.get(img.blobId)).toBeTruthy();
    ed.dispose();
  });
  it('版本历史：恢复后编辑器内容可回滚（配合 storage/restoreVersion）', async () => {
    await putGuide(guideWith(2));
    const ed = (await GuideEditor.open('g1', deps()))!;
    await ed.saveVersion('v1');
    ed.setTitle('第二版');
    const { restoreVersion } = await import('@/storage/versions');
    await createVersion(ed.guide, 'manual', { label: 'v2' });
    const v1 = (await listVersions('g1')).find((v) => v.label === 'v1')!;
    const restored = await restoreVersion('g1', v1.id);
    expect(restored.title).toBe('测试指南');
    ed.dispose();
  });
});

describe('拖拽排序 reorderStep', () => {
  it('把指定步骤移动到目标位置，其余步骤顺序保持', async () => {
    await putGuide(guideWith(4));
    const ed = (await GuideEditor.open('g1', deps()))!;
    const ids = ed.guide.steps.map((s) => s.id);
    // 第 1 步拖到第 3 位
    ed.reorderStep(0, 2);
    expect(ed.guide.steps.map((s) => s.id)).toEqual([ids[1], ids[2], ids[0], ids[3]]);
    // 越界目标被夹取到末尾
    ed.reorderStep(0, 99);
    expect(ed.guide.steps.map((s) => s.id)).toEqual([ids[2], ids[0], ids[3], ids[1]]);
    // 负数目标被夹取到开头
    ed.reorderStep(3, -5);
    expect(ed.guide.steps.map((s) => s.id)).toEqual([ids[1], ids[2], ids[0], ids[3]]);
    expect(ed.guide.steps).toHaveLength(4);
    ed.dispose();
  });
  it('reorderSteps 为纯函数，不修改入参', async () => {
    const { reorderSteps } = await import('@/editor/ops');
    const steps = [{ id: 'a' }, { id: 'b' }, { id: 'c' }] as never[];
    const out = reorderSteps(steps, 2, 0);
    expect((out as { id: string }[]).map((s) => s.id)).toEqual(['c', 'a', 'b']);
    expect((steps as { id: string }[]).map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(reorderSteps(steps, 0, 0).map((s) => (s as { id: string }).id)).toEqual(['a', 'b', 'c']);
  });
});

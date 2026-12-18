import { describe, it, expect } from 'vitest';
import { appendOrMergeStep, shouldMergeConsecutiveInput } from '@/core/steps';
import type { Guide, Step } from '@/core/types';
import { textNodeFromString, textNodeToPlain } from '@/core/text';

function step(over: Partial<Step> = {}): Step {
  return {
    id: 'id-' + Math.random().toString(36).slice(2),
    action: 'input',
    createdAt: 1000,
    caption: textNodeFromString('在「用户名」中输入「t」'),
    page: { url: 'https://x.test/page', title: 'x' },
    target: { selector: '#username', selectorKind: 'id', tag: 'input', rect: { x: 0, y: 0, w: 10, h: 10 } },
    meta: {},
    image: { blobId: 'a'.repeat(64), width: 100, height: 100 },
    view: { crop: { x: 0, y: 0, w: 100, h: 100 }, zoomLevel: 1 },
    annotations: [],
    ...over,
  };
}
function guide(): Guide {
  return {
    id: 'g', schemaVersion: 1, title: 't', description: '', author: '', createdAt: 1, updatedAt: 1,
    folderId: null, favorite: false, deletedAt: null,
    theme: { accentColor: '#2b5cff', showNumbers: true, showFooter: true },
    steps: [], versionSeq: 0,
  };
}

describe('shouldMergeConsecutiveInput', () => {
  it('同一输入框、同一页面、短时间内的连续输入合并', () => {
    const a = step();
    const b = step({ createdAt: 2500, caption: textNodeFromString('在「用户名」中输入「test」') });
    expect(shouldMergeConsecutiveInput(a, b, 2600, 5000)).toBe(true);
  });
  it('不同选择器 / 不同页面 / 非输入动作 / 有备注不合并', () => {
    const a = step();
    expect(shouldMergeConsecutiveInput(a, step({ createdAt: 2000, target: { ...a.target!, selector: '#phone' } }), 2000)).toBe(false);
    expect(shouldMergeConsecutiveInput(a, step({ createdAt: 2000, page: { url: 'https://x.test/other', title: 'y' } }), 2000)).toBe(false);
    expect(shouldMergeConsecutiveInput(a, step({ createdAt: 2000, action: 'click' }), 2000)).toBe(false);
    expect(shouldMergeConsecutiveInput(a, step({ createdAt: 2000, note: '保留' }), 2000)).toBe(false);
  });
  it('超时不合并；无 target 不合并', () => {
    const a = step();
    expect(shouldMergeConsecutiveInput(a, step({ createdAt: 9000 }), 9000, 5000)).toBe(false);
    expect(shouldMergeConsecutiveInput(a, step({ createdAt: 2000, target: undefined }), 2000)).toBe(false);
  });
});

describe('appendOrMergeStep', () => {
  it('合并时保留上一步 id/createdAt，采用最新文案与图片，步数不变', () => {
    const g = guide();
    const first = step({ id: 'first', createdAt: 1000 });
    const r1 = appendOrMergeStep(g, first, { now: 1000 });
    expect(r1.merged).toBe(false);
    expect(r1.index).toBe(1);
    const last = step({
      id: 'last', createdAt: 2000, caption: textNodeFromString('在「用户名」中输入「test」'),
      image: { blobId: 'b'.repeat(64), width: 200, height: 100 },
    });
    const r2 = appendOrMergeStep(r1.guide, last, { now: 2000 });
    expect(r2.merged).toBe(true);
    expect(r2.index).toBe(1);
    expect(r2.guide.steps).toHaveLength(1);
    expect(r2.guide.steps[0].id).toBe('first');
    expect(r2.guide.steps[0].createdAt).toBe(1000);
    expect(textNodeToPlain(r2.guide.steps[0].caption)).toContain('test');
    expect(r2.guide.steps[0].image?.blobId).toBe('b'.repeat(64));
  });
  it('非连续输入直接追加', () => {
    const g = guide();
    const click = step({ id: 'c', action: 'click', createdAt: 1000 });
    const r = appendOrMergeStep(g, click, { now: 1000 });
    expect(r.merged).toBe(false);
    expect(r.guide.steps).toHaveLength(1);
  });
});

describe('输入过程合并边界', () => {
  it('输入后清空不应合并', () => {
    const fillStep = step({ createdAt: 1000, caption: textNodeFromString('在「手机号」中输入内容（已脱敏）'), meta: { redacted: true } });
    const clearStep = step({ createdAt: 2000, caption: textNodeFromString('清空「手机号」'), meta: { redacted: true } });
    expect(shouldMergeConsecutiveInput(fillStep, clearStep, 2000)).toBe(false);
  });
});

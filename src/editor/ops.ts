import type { Guide, Step } from '@/core/types';
import { newId } from '@/core/ids';
import { textNodeFromString } from '@/core/text';
import { computeFocusRect } from '@/core/geometry';

/** 指南结构操作（纯函数，返回新对象；不修改入参） */
function clone(g: Guide): Guide { return structuredClone(g); }

export function addManualStep(g: Guide, afterIndex?: number, caption = ''): { guide: Guide; step: Step; index: number } {
  const step: Step = {
    id: newId(), action: 'manual', createdAt: Date.now(), caption: textNodeFromString(caption || '（手动步骤，请输入说明）'),
    page: { url: '', title: '' }, meta: {}, image: null, view: { crop: { x: 0, y: 0, w: 0, h: 0 }, zoomLevel: 1 }, annotations: [],
    status: caption ? undefined : 'needs-review',
  };
  const next = clone(g);
  const at = afterIndex === undefined ? next.steps.length : Math.min(next.steps.length, Math.max(0, afterIndex + 1));
  next.steps.splice(at, 0, step);
  return { guide: next, step, index: at };
}
export function deleteStep(g: Guide, index: number): Guide {
  const next = clone(g);
  if (index >= 0 && index < next.steps.length) next.steps.splice(index, 1);
  return next;
}
export function duplicateStep(g: Guide, index: number): Guide {
  const next = clone(g);
  const s = next.steps[index]; if (!s) return next;
  const copy: Step = structuredClone(s);
  copy.id = newId(); copy.annotations = copy.annotations.map((a) => ({ ...a, id: newId() })) as Step['annotations'];
  next.steps.splice(index + 1, 0, copy);
  return next;
}
export function moveStep(g: Guide, index: number, dir: -1 | 1): Guide {
  const next = clone(g);
  const j = index + dir;
  if (index < 0 || index >= next.steps.length || j < 0 || j >= next.steps.length) return next;
  const [s] = next.steps.splice(index, 1);
  next.steps.splice(j, 0, s);
  return next;
}
/** 把某一步移动到目标下标（拖拽排序）：返回新的步骤数组 */
export function reorderSteps(steps: Step[], from: number, to: number): Step[] {
  const next = [...steps];
  if (from < 0 || from >= next.length) return next;
  const target = Math.max(0, Math.min(next.length - 1, to));
  if (target === from) return next;
  const [moved] = next.splice(from, 1);
  next.splice(target, 0, moved);
  return next;
}
/** 合并下一步：保留当前步骤图片，把下一步的文案作为附加段落并入（可编辑），删除下一步 */
export function mergeNextStep(g: Guide, index: number): Guide {
  const next = clone(g);
  if (index < 0 || index + 1 >= next.steps.length) return next;
  const a = next.steps[index], b = next.steps[index + 1];
  const merged = { ...a, caption: { type: 'doc' as const, blocks: [...a.caption.blocks, ...b.caption.blocks] } };
  next.steps.splice(index, 2, merged);
  return next;
}
/** 更新某步的 view / annotations / caption / action / note */
export function updateStepAt(g: Guide, index: number, fn: (s: Step) => Step): Guide {
  const next = clone(g);
  if (index < 0 || index >= next.steps.length) return next;
  next.steps[index] = fn(next.steps[index]);
  return next;
}
/** 上传替换图片：更新 image 元数据；原聚焦框失效（超出新图或尺寸不同）则重置为全图 */
export function replaceStepImage(g: Guide, index: number, image: NonNullable<Step['image']>): Guide {
  const next = clone(g);
  const s = next.steps[index]; if (!s) return next;
  const v = s.view; const old = s.image;
  s.image = image;
  const cropValid = old && v.crop.x >= 0 && v.crop.y >= 0 && v.crop.x + v.crop.w <= image.width && v.crop.y + v.crop.h <= image.height && v.crop.w > 8 && v.crop.h > 8;
  if (!cropValid) {
    const t = s.target?.rect;
    s.view = t && t.x + t.w <= image.width && t.y + t.h <= image.height
      ? { crop: computeFocusRect(image.width, image.height, t, Math.round(image.width * 0.11)), zoomLevel: 1 }
      : { crop: { x: 0, y: 0, w: image.width, h: image.height }, zoomLevel: 1 };
  }
  // 裁剪旧聚焦框到新图内
  s.view = { crop: clampCrop(s.view.crop, image.width, image.height), zoomLevel: s.view.zoomLevel };
  return next;
}
function clampCrop(c: { x: number; y: number; w: number; h: number }, W: number, H: number) {
  const w = Math.max(4, Math.min(c.w, W)), h = Math.max(4, Math.min(c.h, H));
  return { x: Math.round(Math.max(0, Math.min(c.x, W - w))), y: Math.round(Math.max(0, Math.min(c.y, H - h))), w: Math.round(w), h: Math.round(h) };
}

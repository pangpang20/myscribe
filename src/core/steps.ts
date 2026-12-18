import type { Guide, Step } from './types';

/**
 * 判断两个连续输入步骤是否应合并。
 * 目标：同一个输入框在短时间内的多次输入过程，只保留最后一个最终状态。
 */
export function shouldMergeConsecutiveInput(
  prev: Step,
  next: Step,
  now = Date.now(),
  windowMs = 5000,
): boolean {
  if (prev.action !== 'input' || next.action !== 'input') return false;
  if (!prev.target?.selector || !next.target?.selector) return false;
  if (prev.target.selector !== next.target.selector) return false;
  if ((prev.page?.url || '') !== (next.page?.url || '')) return false;
  if (prev.note || next.note) return false;
  // 输入过程合并只适用于“输入了内容”的连续步骤；清空 / 未输入内容必须保留独立步骤
  if (prev.meta?.redacted !== next.meta?.redacted) return false;
  const prevPlain = flattenText(prev.caption);
  const nextPlain = flattenText(next.caption);
  if (!prevPlain || !nextPlain) return false;
  if (prevPlain.includes('清空') || prevPlain.includes('未输入内容') || nextPlain.includes('清空') || nextPlain.includes('未输入内容')) return false;
  const t = next.createdAt || now;
  return t >= prev.createdAt && t - prev.createdAt <= windowMs;
}

function flattenText(node: { blocks: unknown[] }): string {
  let out = '';
  const walk = (spans: unknown[]): void => {
    for (const s of spans as { t?: string; v?: string; c?: unknown[] }[]) {
      if (!s) continue;
      if (s.t === 'text' && typeof s.v === 'string') out += s.v;
      else if (Array.isArray(s.c)) walk(s.c);
    }
  };
  for (const b of node.blocks as { spans?: unknown[]; items?: unknown[][] }[]) {
    if (Array.isArray(b.spans)) walk(b.spans);
    else if (Array.isArray(b.items)) for (const it of b.items) walk(it);
  }
  return out.trim();
}

/** 追加步骤：连续输入同一控件时替换最后一步（保留 id/createdAt，采用最新截图、文案和标注）。 */
export function appendOrMergeStep(
  guide: Guide,
  step: Step,
  opts: { now?: number; windowMs?: number } = {},
): { guide: Guide; index: number; merged: boolean } {
  const now = opts.now ?? Date.now();
  const windowMs = opts.windowMs ?? 5000;
  const steps = [...guide.steps];
  const prev = steps[steps.length - 1];
  if (prev && shouldMergeConsecutiveInput(prev, step, now, windowMs)) {
    steps[steps.length - 1] = { ...step, id: prev.id, createdAt: prev.createdAt };
    return { guide: { ...guide, steps, updatedAt: now }, index: steps.length, merged: true };
  }
  steps.push(step);
  return { guide: { ...guide, steps, updatedAt: now }, index: steps.length, merged: false };
}

import type { Guide, Step } from './types';

/** 步骤文案纯文本 */
export function flattenText(node: { blocks: unknown[] }): string {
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

/** 文案是否表示“清空 / 未输入内容” */
export function isClearOrEmptyCaption(step: Step): boolean {
  const t = flattenText(step.caption);
  return t.includes('清空') || t.includes('未输入内容');
}

/**
 * 判断两个连续输入步骤是否应合并。
 *
 * 合并规则（按输入会话分组）：
 * 1. 两者都是输入动作，且指向同一个控件、同一页面；
 * 2. 若有输入会话 id，则必须属于同一次 focus 会话；
 *    没有会话 id 时退化为时间窗口判断；
 * 3. 文案表示“清空 / 未输入内容”的步骤不参与合并，保证语义完整；
 * 4. 脱敏属性必须一致，避免把密码与普通文本混在一起；
 * 5. 手动加过备注的步骤不合并。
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
  if (prev.meta?.redacted !== next.meta?.redacted) return false;
  if (isClearOrEmptyCaption(prev) || isClearOrEmptyCaption(next)) return false;
  const prevSession = prev.meta?.inputSession;
  const nextSession = next.meta?.inputSession;
  if (prevSession !== undefined && nextSession !== undefined) {
    if (prevSession !== nextSession) return false;
    return true; // 同一 focus 会话：只保留最终状态
  }
  const t = next.createdAt || now;
  return t >= prev.createdAt && t - prev.createdAt <= windowMs;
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

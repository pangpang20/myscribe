import type { ActionMessage } from './protocol';
import type { Step } from '@/core/types';
import { describeAction } from '@/core/describe';
import { computeFocusRect, toImageRect } from '@/core/geometry';
import { newId } from '@/core/ids';

/** 动作草稿 + 已存截图 → Step（纯函数，不依赖浏览器 API，便于单测） */
export function buildStepFromMeta(args: {
  draft: ActionMessage['draft']; meta: ActionMessage; image: NonNullable<Step['image']> | null;
  bmpWidth: number; bmpHeight: number; now: number; lagMs: number;
}): Step {
  const { draft, meta, image, bmpWidth, bmpHeight, now, lagMs } = args;
  const described = describeAction(draft);
  const info = draft.info;
  let targetRect;
  if (meta.rect && image && bmpWidth > 0 && bmpHeight > 0) {
    const vp = meta.viewport ?? { w: bmpWidth, h: bmpHeight };
    targetRect = toImageRect(meta.rect, meta.dpr ?? 1, bmpWidth, bmpHeight, vp.w, vp.h);
  } else if (image && bmpWidth > 0 && bmpHeight > 0 && meta.draft.kind !== 'scroll' && meta.draft.kind !== 'navigate') {
    // 没有拿到元素框（例如按键时焦点在 body、或焦点切换中）：退回以视口中心为区域，供脱敏打码使用
    targetRect = { x: Math.round(bmpWidth * 0.25), y: Math.round(bmpHeight * 0.3), w: Math.round(bmpWidth * 0.5), h: Math.round(bmpHeight * 0.25) };
  }
  const isToggle = !!info && (info.kind === 'checkbox' || info.kind === 'radio' || info.kind === 'switch');
  // 脱敏字段（密码/匹配到身份证、手机号等规则的输入）：在截图上自动对目标区域加模糊标注，防止值显示在画面里
  const redacted = described.redacted || info?.redacted || false;
  const annotations: Step['annotations'] = [];
  if (targetRect && image && redacted) annotations.push({ id: newId(), type: 'blur', rect: targetRect, strength: 2 });
  // 点击动作记录点击圈：保存到原图像素坐标，导出时自动出现在局部图上
  if ((draft.kind === 'click' || draft.kind === 'dblclick') && meta.point && image && bmpWidth > 0 && bmpHeight > 0) {
    const vp = meta.viewport ?? { w: bmpWidth, h: bmpHeight };
    const sx = bmpWidth / Math.max(1, vp.w), sy = bmpHeight / Math.max(1, vp.h);
    annotations.push({
      id: newId(), type: 'click',
      at: { x: Math.round(meta.point.x * sx), y: Math.round(meta.point.y * sy) },
      radius: Math.max(14, Math.round(18 * Math.max(sx, sy))),
      color: '#ff3b30',
    });
  }
  return {
    id: newId(), action: described.action, createdAt: now, caption: described.caption,
    page: { url: meta.url, title: meta.title },
    target: meta.targetMeta && targetRect ? {
      selector: meta.targetMeta.selector, selectorKind: (meta.targetMeta.selectorKind || 'css-path') as NonNullable<Step['target']>['selectorKind'],
      tag: meta.targetMeta.tag, role: meta.targetMeta.role, name: meta.targetMeta.name, rect: targetRect,
    } : undefined,
    meta: {
      inputType: info?.inputType, inputSession: draft.inputSession, redacted: redacted || undefined, keyCombo: draft.combo,
      scrollDir: draft.scrollDir, toggled: isToggle ? (info!.checked === false ? 'off' : 'on') : undefined,
      captureLagMs: lagMs > 0 ? lagMs : undefined,
    },
    image,
    view: targetRect && image
      ? { crop: computeFocusRect(bmpWidth, bmpHeight, targetRect, Math.round(bmpWidth * 0.11)), zoomLevel: 1 }
      : { crop: image ? { x: 0, y: 0, w: image.width, h: image.height } : { x: 0, y: 0, w: 0, h: 0 }, zoomLevel: 1 },
    annotations,
    status: !image || described.confidence === 'low' ? 'needs-review' : undefined,
  };
}

<script setup lang="ts">
/** 步骤卡片：截图（canvas 实时烘焙聚焦/标注）+ SVG 交互层（绘制/选中/拖动标注）+ 文案与操作按钮 */
import { computed, ref, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import type { Annotation, AnnotationType, Pt, Step } from '@/core/types';
import { bakeGeometry, bakeStepImage } from '@/render/bake';
import { clamp, effectiveViewRect, normalizeRect, rectsIntersect } from '@/core/geometry';
import { getBlob } from '@/storage/blobs';
import { VisibleBaker } from '@/render/visibleBaker';
import { newId } from '@/core/ids';
import { textNodeToPlain, textNodeFromString } from '@/core/text';

const props = defineProps<{ step: Step; index: number; accentColor: string; selected?: boolean; editing?: boolean; readOnly?: boolean; hasNext?: boolean }>();
const emit = defineEmits<{
  (e: 'update-caption', text: string): void;
  (e: 'update-view', view: Step['view']): void;
  (e: 'update-annotations', list: Annotation[]): void;
  (e: 'update-action', action: Step['action']): void;
  (e: 'select'): void;
  (e: 'delete'): void;
  (e: 'move', dir: -1 | 1): void;
  (e: 'duplicate'): void;
  (e: 'insert-after'): void;
  (e: 'remove-next'): void;
  (e: 'replace-image', file: File): void;
  (e: 'recapture'): void;
  (e: 'select-annotation', ann: Annotation | null): void;
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);
const wrapRef = ref<HTMLDivElement | null>(null);
const wrapW = ref(400);
let ro: ResizeObserver | null = null;
let io: IntersectionObserver | null = null;
const cardLog = (...a: unknown[]) => console.log('[myscribe][stepcard]', props.index, ...a);
/** 离屏时清空 canvas backing store，立即释放全尺寸位图 */
function releaseCanvas() {
  const cv = canvasRef.value;
  if (!cv) return;
  const ctx = cv.getContext('2d');
  if (ctx) ctx.clearRect(0, 0, cv.width, cv.height);
  cv.width = 0; cv.height = 0;
}
/** 仅可见卡片烘焙：长文档（900+ 步）不会同时持有上千张全尺寸位图 */
let bakerTimer: ReturnType<typeof setTimeout> | null = null;
const baker = new VisibleBaker({
  render: () => renderCanvas(),
  release: releaseCanvas,
  schedule: (ms) => { bakerTimer = setTimeout(() => { bakerTimer = null; void baker.fire(); }, ms); },
  cancel: () => { if (bakerTimer) { clearTimeout(bakerTimer); bakerTimer = null; } },
  log: cardLog,
});

onMounted(() => {
  if (wrapRef.value && typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver((es) => { const w = es[0]?.contentRect.width ?? wrapRef.value?.clientWidth ?? 0; if (w > 0) wrapW.value = w; });
    ro.observe(wrapRef.value);
  }
  if (wrapRef.value && typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver((es) => {
      if (es[0]?.isIntersecting) baker.enter(); else baker.leave();
    }, { rootMargin: '400px' });
    io.observe(wrapRef.value);
  } else {
    baker.enter(); // 无 IntersectionObserver（测试/老环境）退化为原行为
  }
});
const baking = ref(false);
const bakeError = ref('');
const captionDraft = ref(textNodeToPlain(props.step.caption));
watch(() => props.step.caption, (c) => { captionDraft.value = textNodeToPlain(c); });
watch(() => props.step.id, () => { captionDraft.value = textNodeToPlain(props.step.caption); });

const tool = defineModel<AnnotationType | 'select' | null>('tool', { default: 'select' });
const selectedAnnId = defineModel<string | null>('selectedAnnotation', { default: null });
const zoomBusy = ref(false);

const geo = computed(() => props.step.image ? bakeGeometry(props.step.image.width, props.step.image.height, props.step.view, 0) : null);
const view = computed(() => geo.value?.view ?? { x: 0, y: 0, w: 1, h: 1 });
const selectedAnn = computed(() => props.step.annotations.find((a) => a.id === selectedAnnId.value) ?? null);
const hasImage = computed(() => !!props.step.image);

async function renderCanvas(): Promise<void> {
  const step = props.step;
  if (!step.image) return;
  const seq = baker.currentSeq;
  baking.value = true; bakeError.value = '';
  try {
    const rec = await getBlob(step.image.blobId);
    if (!rec) { bakeError.value = '原图丢失'; return; }
    const out = await bakeStepImage(rec.blob, step.image.width, step.image.height, step.view, step.annotations, {
      mime: 'image/webp', quality: 0.9, stepNumber: undefined, accentColor: props.accentColor,
    });
    if (seq !== baker.currentSeq || !baker.isVisible) return;
    const bmp = await createImageBitmap(out.blob);
    try {
      if (seq !== baker.currentSeq || !baker.isVisible) return;
      const cv = canvasRef.value;
      if (cv) {
        if (cv.width !== bmp.width || cv.height !== bmp.height) { cv.width = bmp.width; cv.height = bmp.height; }
        const ctx = cv.getContext('2d');
        if (ctx) { ctx.clearRect(0, 0, cv.width, cv.height); ctx.drawImage(bmp, 0, 0); }
      }
    } finally { bmp.close?.(); }
  } catch (e) { bakeError.value = String(e); }
  finally { if (seq === baker.currentSeq) baking.value = false; }
}
watch(
  () => [props.step.id, props.step.image?.blobId, JSON.stringify(props.step.view), JSON.stringify(props.step.annotations)],
  async () => { await nextTick(); baker.request(); },
  { immediate: true },
);
watch(() => props.step.id, () => { selectedAnnId.value = null; });

function updateAnn(id: string, patch: Partial<Annotation>) {
  const list = props.step.annotations.map((a) => (a.id === id ? ({ ...a, ...patch } as Annotation) : a));
  emit('update-annotations', list);
}
function removeAnn(id: string) {
  emit('update-annotations', props.step.annotations.filter((a) => a.id !== id));
  if (selectedAnnId.value === id) selectedAnnId.value = null;
}

// zoom + / -
function zoomBy(delta: number) {
  const v = { ...props.step.view, zoomLevel: clamp(+(props.step.view.zoomLevel + delta).toFixed(2), 1, 3) };
  if (delta > 0) {
    // 若目标框太小，先保证基准 crop 合理
    v.zoomLevel = clamp(v.zoomLevel, 1, 3);
  }
  emit('update-view', v);
}
function resetZoom() {
  const img = props.step.image; const t = props.step.target;
  if (!img) return;
  if (t) {
    // 还原默认聚焦框（由目标框重新计算）
    import('@/core/geometry').then(({ computeFocusRect }) => {
      emit('update-view', { crop: computeFocusRect(img.width, img.height, t.rect, Math.round(img.width * 0.11)), zoomLevel: 1 });
    });
  } else emit('update-view', { crop: { x: 0, y: 0, w: img.width, h: img.height }, zoomLevel: 1 });
}
function showFull() {
  const img = props.step.image; if (!img) return;
  emit('update-view', { crop: { x: 0, y: 0, w: img.width, h: img.height }, zoomLevel: 1 });
}

// ---------- SVG 交互 ----------
const svgRef = ref<SVGSVGElement | null>(null);
const dragging = ref<{ kind: 'draw' | 'move'; start: Pt; cur: Pt; annId?: string; orig?: Annotation } | null>(null);
const currentTool = computed(() => tool.value ?? 'select');

function toImgPt(ev: PointerEvent): Pt {
  const svg = svgRef.value!;
  const r = svg.getBoundingClientRect();
  const v = view.value;
  return { x: v.x + ((ev.clientX - r.left) / r.width) * v.w, y: v.y + ((ev.clientY - r.top) / r.height) * v.h };
}
function onSvgPointerDown(ev: PointerEvent) {
  if (props.readOnly) return;
  emit('select');
  const pt = toImgPt(ev);
  const t = currentTool.value;
  if (t === 'select') {
    if (!selectedAnnId.value) { emit('select-annotation', null); }
    return;
  }
  if (t === 'text' || t === 'click') {
    const ann: Annotation = t === 'click'
      ? { id: newId(), type: 'click', at: { x: Math.round(pt.x), y: Math.round(pt.y) }, radius: 18, color: '#ff3b30' }
      : { id: newId(), type: 'text', at: { x: Math.round(pt.x), y: Math.round(pt.y) }, text: '说明文字', color: '#ffffff', fontSize: 16, bg: '#111827' };
    emit('update-annotations', [...props.step.annotations, ann]);
    selectedAnnId.value = ann.id; emit('select-annotation', ann); tool.value = 'select';
    return;
  }
  dragging.value = { kind: 'draw', start: pt, cur: pt };
  svgRef.value?.setPointerCapture(ev.pointerId);
}
function onSvgPointerMove(ev: PointerEvent) {
  if (!dragging.value) return;
  const pt = toImgPt(ev);
  dragging.value.cur = pt;
  if (dragging.value.kind === 'move' && dragging.value.orig) {
    const d = { x: pt.x - dragging.value.start.x, y: pt.y - dragging.value.start.y };
    const a = dragging.value.orig;
    if (a.type === 'arrow') updateAnn(a.id, { from: { x: a.from.x + d.x, y: a.from.y + d.y }, to: { x: a.to.x + d.x, y: a.to.y + d.y } } as Partial<Annotation>);
    else if (a.type === 'text' || a.type === 'click') updateAnn(a.id, { at: { x: a.at.x + d.x, y: a.at.y + d.y } } as Partial<Annotation>);
    else updateAnn(a.id, { rect: { x: a.rect.x + d.x, y: a.rect.y + d.y, w: a.rect.w, h: a.rect.h } } as Partial<Annotation>);
  }
}
function clampRectToView(r: { x: number; y: number; w: number; h: number }): { x: number; y: number; w: number; h: number } {
  const v = view.value;
  const x0 = clamp(r.x, v.x, v.x + v.w), y0 = clamp(r.y, v.y, v.y + v.h);
  const x1 = clamp(r.x + r.w, v.x, v.x + v.w), y1 = clamp(r.y + r.h, v.y, v.y + v.h);
  return { x: Math.round(Math.min(x0, x1)), y: Math.round(Math.min(y0, y1)), w: Math.round(Math.abs(x1 - x0)), h: Math.round(Math.abs(y1 - y0)) };
}
function finishDraw() {
  const d = dragging.value; dragging.value = null;
  if (!d || d.kind !== 'draw') return;
  if (!d || d.kind !== 'draw') return;
  const t = currentTool.value;
  const dist = Math.hypot(d.cur.x - d.start.x, d.cur.y - d.start.y);
  if (t === 'arrow') {
    if (dist < 6) return;
    const ann: Annotation = { id: newId(), type: 'arrow', from: { x: Math.round(d.start.x), y: Math.round(d.start.y) }, to: { x: Math.round(d.cur.x), y: Math.round(d.cur.y) }, color: '#ff3b30' };
    emit('update-annotations', [...props.step.annotations, ann]); selectedAnnId.value = ann.id; emit('select-annotation', ann); tool.value = 'select';
    return;
  }
  if (!['blur', 'mosaic', 'rect', 'spotlight'].includes(t)) return;
  let r = normalizeRect(d.start, d.cur);
  if (r.w < 8 && r.h < 8) r = { x: d.start.x - 70, y: d.start.y - 18, w: 140, h: 36 };
  r = clampRectToView(r);
  if (r.w < 4 || r.h < 4) return;
  let ann: Annotation;
  if (t === 'blur') ann = { id: newId(), type: 'blur', rect: r, strength: 2 };
  else if (t === 'mosaic') ann = { id: newId(), type: 'mosaic', rect: r, cell: 16 };
  else if (t === 'spotlight') ann = { id: newId(), type: 'spotlight', rect: r, opacity: 0.55 };
  else ann = { id: newId(), type: 'rect', rect: r, color: '#ff3b30', width: 3 };
  emit('update-annotations', [...props.step.annotations, ann]);
  selectedAnnId.value = ann.id; emit('select-annotation', ann);
  tool.value = 'select';
}

function onAnnPointerDown(ev: PointerEvent, a: Annotation) {
  if (props.readOnly) return;
  ev.stopPropagation();
  ev.stopImmediatePropagation?.();
  selectedAnnId.value = a.id; emit('select-annotation', a);
  // 文字标注：单击仅选中，需再拖左侧手柄才能移动，避免“点一下就没了”
  if (currentTool.value === 'select' && a.type !== 'text') {
    dragging.value = { kind: 'move', start: toImgPt(ev), cur: toImgPt(ev), annId: a.id, orig: structuredClone(a) };
    svgRef.value?.setPointerCapture(ev.pointerId);
  }
}
/** 文字标注拖拽手柄 */
function startTextDrag(ev: PointerEvent, a: Annotation) {
  if (props.readOnly) return;
  ev.stopPropagation();
  selectedAnnId.value = a.id; emit('select-annotation', a);
  dragging.value = { kind: 'move', start: toImgPt(ev), cur: toImgPt(ev), annId: a.id, orig: structuredClone(a) };
  svgRef.value?.setPointerCapture(ev.pointerId);
}
function onSvgPointerUp(ev: PointerEvent) {
  if (dragging.value) {
    const d = dragging.value;
    if (d.kind === 'draw') { dragging.value = d; finishDraw(); } else dragging.value = null;
  }
  try { svgRef.value?.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
}
function onKeydown(ev: KeyboardEvent) {
  if (!selectedAnnId.value || props.readOnly) return;
  if (ev.key === 'Delete' || ev.key === 'Backspace') removeAnn(selectedAnnId.value);
}
function onFile(ev: Event) {
  const f = (ev.target as HTMLInputElement).files?.[0];
  if (f) emit('replace-image', f);
  (ev.target as HTMLInputElement).value = '';
}
const dragRect = computed(() => (dragging.value?.kind === 'draw' ? normalizeRect(dragging.value.start, dragging.value.cur) : null));
const dragArrow = computed(() => (dragging.value?.kind === 'draw' && currentTool.value === 'arrow' ? { from: dragging.value.start, to: dragging.value.cur } : null));
const annColor = (a: Annotation) => (a.type === 'rect' || a.type === 'arrow' || a.type === 'click') ? a.color : (a.type === 'text' ? '#22c55e' : '#2b5cff');
/** 箭头角度（度） */
function arrowAngle(a: Annotation): number {
  if (a.type !== 'arrow') return 0;
  return (Math.atan2(a.to.y - a.from.y, a.to.x - a.from.x) * 180) / Math.PI;
}
/** 箭头头部路径（三角形） */
function arrowHeadPath(a: Annotation): string {
  if (a.type !== 'arrow') return '';
  const head = Math.max(14, (a.strokeWidth || 3) * 6);
  const ang = Math.atan2(a.to.y - a.from.y, a.to.x - a.from.x);
  const p1 = { x: a.to.x - Math.cos(ang - 0.42) * head, y: a.to.y - Math.sin(ang - 0.42) * head };
  const p2 = { x: a.to.x - Math.cos(ang + 0.42) * head, y: a.to.y - Math.sin(ang + 0.42) * head };
  return `M ${a.to.x} ${a.to.y} L ${p1.x} ${p1.y} L ${p2.x} ${p2.y} Z`;
}
/** 文字标注宽度估算 */
function textBoxW(a: Annotation): number {
  if (a.type !== 'text') return 0;
  const chars = [...(a.text || '')];
  const longest = chars.reduce((m, c) => Math.max(m, c.charCodeAt(0) > 255 ? 1 : 0.6), 1);
  return Math.max(40, longest * a.fontSize + 16);
}
function textBoxX(a: Annotation): number {
  if (a.type !== 'text') return 0;
  return a.align === 'center' ? a.at.x - textBoxW(a) / 2 : a.at.x;
}
function textAnchorX(a: Annotation): number {
  if (a.type !== 'text') return 0;
  return a.align === 'center' ? a.at.x : a.at.x + 8;
}
const annLabel = (a: Annotation) => ({ blur: '模糊', mosaic: '马赛克', rect: '高亮框', spotlight: '聚光', arrow: '箭头', text: '文字', click: '点击圈' })[a.type];
const actions: { v: Step['action']; t: string }[] = [
  { v: 'click', t: '点击' }, { v: 'input', t: '输入' }, { v: 'select', t: '下拉选择' }, { v: 'toggle', t: '勾选' }, { v: 'key', t: '按键' }, { v: 'scroll', t: '滚动' }, { v: 'navigate', t: '跳转' }, { v: 'manual', t: '手动' },
];
onBeforeUnmount(() => { baker.leave(); io?.disconnect(); ro?.disconnect(); });
</script>

<template>
  <section class="step-card ms-card" :class="{ selected, editing }" tabindex="0" @click="emit('select')" @keydown="onKeydown">
    <div class="num" :style="{ background: accentColor }">{{ index }}</div>
    <div class="main">
      <div class="head">
        <span class="ms-badge gray">{{ actions.find((a) => a.v === step.action)?.t ?? '步骤' }}</span>
        <span v-if="step.status === 'needs-review'" class="ms-badge warn" title="文案或截图置信度较低，建议人工确认">待确认</span>
        <span class="sp"></span>
        <span v-if="!readOnly" class="ops">
          <button class="ms-btn ghost icon sm" title="上移 (Alt+↑)" @click.stop="emit('move', -1)">↑</button>
          <button class="ms-btn ghost icon sm" title="下移 (Alt+↓)" @click.stop="emit('move', 1)">↓</button>
          <button class="ms-btn ghost icon sm" title="复制步骤" @click.stop="emit('duplicate')">⧉</button>
          <button class="ms-btn ghost icon sm" title="在下方插入手动步骤" @click.stop="emit('insert-after')">＋</button>
          <button v-if="hasNext" class="ms-btn ghost icon sm" title="与下一步合并（保留本步图片）" @click.stop="emit('remove-next')">⇊</button>
          <button class="ms-btn ghost icon sm" title="重新截取该步骤截图（打开原页面复现后替换）" @click.stop="emit('recapture')">⟳</button>
          <button class="ms-btn ghost icon sm" title="删除步骤" @click.stop="emit('delete')">🗑</button>
        </span>
      </div>
      <textarea v-if="(editing || selected) && !readOnly" v-model="captionDraft" class="ms-textarea cap-edit" rows="2" placeholder="步骤说明"
        @input="emit('update-caption', captionDraft)" @click.stop></textarea>
      <div v-else class="caption">{{ captionDraft || '（无说明）' }}</div>

      <div v-if="hasImage" class="figure" ref="wrapRef">
        <div class="canvas-wrap" :style="{ aspectRatio: `${view.w} / ${view.h}` }">
          <canvas ref="canvasRef" class="shot" :data-step-index="index"></canvas>
          <svg ref="svgRef" class="overlay" :viewBox="`${view.x} ${view.y} ${view.w} ${view.h}`" preserveAspectRatio="none"
            @pointerdown="onSvgPointerDown" @pointermove="onSvgPointerMove" @pointerup="onSvgPointerUp" @pointercancel="onSvgPointerUp"
            :style="{ cursor: readOnly ? 'default' : (currentTool === 'select' ? 'default' : 'crosshair') }">
            <g v-for="a in step.annotations" :key="a.id" :data-ann="a.type" @pointerdown.stop="onAnnPointerDown($event, a)">
              <template v-if="a.type === 'rect'">
                <rect :x="a.rect.x" :y="a.rect.y" :width="a.rect.w" :height="a.rect.h" :stroke="a.color" :stroke-width="Math.max(2, a.width) * (view.w / wrapW)" fill="none" />
              </template>
              <template v-else-if="a.type === 'spotlight'">
                <rect :x="a.rect.x" :y="a.rect.y" :width="a.rect.w" :height="a.rect.h" fill="none" :stroke="selectedAnnId === a.id ? '#22c55e' : 'transparent'" stroke-dasharray="4 3" :stroke-width="view.w / wrapW" />
              </template>
              <template v-else-if="a.type === 'blur' || a.type === 'mosaic'">
                <rect :x="a.rect.x" :y="a.rect.y" :width="a.rect.w" :height="a.rect.h" fill="none" :stroke="selectedAnnId === a.id ? '#22c55e' : 'rgba(43,92,255,0.0)'" stroke-dasharray="4 3" :stroke-width="view.w / wrapW" />
              </template>
              <template v-else-if="a.type === 'arrow'">
                <g :data-arrow-shape="a.shape || 'arrow'">
                  <line :x1="a.from.x" :y1="a.from.y" :x2="a.to.x" :y2="a.to.y" :stroke="a.color" :stroke-width="Math.max(2, (a.strokeWidth || 3) * view.w / wrapW)" stroke-linecap="round" />
                  <circle v-if="(a.shape || 'arrow') === 'dot'" :cx="a.to.x" :cy="a.to.y" :r="Math.max(3, (a.strokeWidth || 3) * 1.6 * view.w / wrapW)" :fill="a.color" />
                  <rect v-else-if="(a.shape || 'arrow') === 'square'" :x="a.to.x - Math.max(6, 10 * view.w / wrapW) / 2" :y="a.to.y - Math.max(6, 10 * view.w / wrapW) / 2" :width="Math.max(6, 10 * view.w / wrapW)" :height="Math.max(6, 10 * view.w / wrapW)" :fill="a.color" :transform="`rotate(${arrowAngle(a)} ${a.to.x} ${a.to.y})`" />
                  <path v-else-if="(a.shape || 'arrow') === 'arrow'" :d="arrowHeadPath(a)" :fill="a.color" />
                  <circle v-if="selectedAnnId === a.id" :cx="a.from.x" :cy="a.from.y" :r="Math.max(3, 5 * view.w / wrapW)" fill="#22c55e" />
                </g>
              </template>
              <template v-else-if="a.type === 'click'">
                <circle :cx="a.at.x" :cy="a.at.y" :r="a.radius" fill="none" :stroke="a.color" :stroke-width="Math.max(2, a.radius * 0.2 * (view.w / wrapW))" />
                <circle :cx="a.at.x" :cy="a.at.y" :r="Math.max(1, a.radius * 0.1)" :fill="a.color" />
              </template>
              <template v-else-if="a.type === 'text'">
                <g class="ann-text" :font-family="a.fontFamily || 'Microsoft YaHei, sans-serif'" :font-weight="a.fontWeight === 'bold' ? 700 : 500" :text-anchor="a.align === 'center' ? 'middle' : 'start'">
                  <rect :x="textBoxX(a)" :y="a.at.y" :width="textBoxW(a)" :height="a.fontSize * 1.6" rx="4" :fill="a.bg || '#111827'" opacity="0.85" />
                  <text :x="textAnchorX(a)" :y="a.at.y + a.fontSize * 1.15" :fill="a.color" :font-size="a.fontSize" style="paint-order:stroke" stroke="#000" stroke-opacity="0.35" stroke-width="2">{{ a.text }}</text>
                  <circle v-if="selectedAnnId === a.id" class="text-handle" :cx="textBoxX(a) - 10" :cy="a.at.y + a.fontSize * 0.8" :r="Math.max(5, 7 * view.w / wrapW)" fill="#22c55e" stroke="#fff" :stroke-width="Math.max(1, 1.5 * view.w / wrapW)" @pointerdown.stop="startTextDrag($event, a)" />
                </g>
              </template>
            </g>
            <rect v-if="dragRect && !dragArrow" :x="dragRect.x" :y="dragRect.y" :width="dragRect.w" :height="dragRect.h" fill="rgba(43,92,255,.12)" stroke="#2b5cff" stroke-dasharray="4 3" :stroke-width="view.w / wrapW" />
            <line v-if="dragArrow" :x1="dragArrow.from.x" :y1="dragArrow.from.y" :x2="dragArrow.to.x" :y2="dragArrow.to.y" stroke="#ff3b30" stroke-width="3" />
          </svg>
          <div v-if="baking" class="baking">处理中…</div>
          <div v-if="bakeError" class="bake-err">图片加载失败：{{ bakeError }}</div>
          <div class="zoom" v-if="!readOnly" @pointerdown.stop>
            <button title="放大聚焦" @click.stop="zoomBy(0.25)">＋</button>
            <span class="zl">{{ step.view.zoomLevel.toFixed(2) }}×</span>
            <button title="缩小聚焦" :disabled="step.view.zoomLevel <= 1" @click.stop="zoomBy(-0.25)">－</button>
            <button title="还原默认聚焦" @click.stop="resetZoom">⟲</button>
            <button title="显示整张截图" @click.stop="showFull">⛶</button>
          </div>
        </div>
      </div>
      <div v-else class="no-img">
        <span>此步骤没有截图</span>
        <label class="ms-btn sm">上传图片<input type="file" accept="image/png,image/jpeg,image/webp" hidden @change="onFile"></label>
      </div>

      <!-- 标注列表与属性 -->
      <div v-if="!readOnly && (step.annotations.length || selectedAnn)" class="ann-bar" @click.stop>
        <div class="ann-list">
          <span v-for="a in step.annotations" :key="a.id" class="ann-chip" :class="{ on: selectedAnnId === a.id }" @click="selectedAnnId = a.id; emit('select-annotation', a)">
            <span class="swatch" :style="{ background: annColor(a) }"></span>{{ annLabel(a) }}
            <button class="x" title="删除标注" @click.stop="removeAnn(a.id)">✕</button>
          </span>
        </div>
        <div v-if="selectedAnn" class="ann-props">
          <template v-if="selectedAnn.type === 'blur'">
            <label>强度</label><select class="ms-select sm" :value="selectedAnn.strength" @change="updateAnn(selectedAnn.id, { strength: +($event.target as HTMLSelectElement).value as 1|2|3 })"><option :value="1">低</option><option :value="2">中</option><option :value="3">高</option></select>
          </template>
          <template v-else-if="selectedAnn.type === 'mosaic'">
            <label>粒度</label><select class="ms-select sm" :value="selectedAnn.cell" @change="updateAnn(selectedAnn.id, { cell: +($event.target as HTMLSelectElement).value as 8|16|24 })"><option :value="8">细</option><option :value="16">中</option><option :value="24">粗</option></select>
          </template>
          <template v-else-if="selectedAnn.type === 'rect'">
            <label>颜色</label><input type="color" class="ms-color" :value="selectedAnn.color" @input="updateAnn(selectedAnn.id, { color: ($event.target as HTMLInputElement).value })">
            <label>线宽</label><input type="range" min="2" max="8" :value="selectedAnn.width" @input="updateAnn(selectedAnn.id, { width: +($event.target as HTMLInputElement).value })">
          </template>
          <template v-else-if="selectedAnn.type === 'spotlight'">
            <label>暗度</label><input type="range" min="0.2" max="0.85" step="0.05" :value="selectedAnn.opacity" @input="updateAnn(selectedAnn.id, { opacity: +($event.target as HTMLInputElement).value })">
          </template>
          <template v-else-if="selectedAnn.type === 'arrow'">
            <label>颜色</label><input type="color" class="ms-color" :value="selectedAnn.color" @input="updateAnn(selectedAnn.id, { color: ($event.target as HTMLInputElement).value })">
            <label>线宽</label><input type="range" min="1" max="10" :value="selectedAnn.strokeWidth || 3" @input="updateAnn(selectedAnn.id, { strokeWidth: +($event.target as HTMLInputElement).value })">
            <label>箭头</label>
            <select class="ms-select sm" :value="selectedAnn.shape || 'arrow'" @change="updateAnn(selectedAnn.id, { shape: ($event.target as HTMLSelectElement).value as never })">
              <option value="arrow">尖头</option>
              <option value="dot">圆点</option>
              <option value="square">方块</option>
              <option value="none">纯线（无头）</option>
            </select>
          </template>
          <template v-else-if="selectedAnn.type === 'click'">
            <label>半径</label><input type="range" min="8" max="80" :value="selectedAnn.radius" @input="updateAnn(selectedAnn.id, { radius: +($event.target as HTMLInputElement).value })">
            <label>颜色</label><input type="color" class="ms-color" :value="selectedAnn.color" @input="updateAnn(selectedAnn.id, { color: ($event.target as HTMLInputElement).value })">
          </template>
          <template v-else-if="selectedAnn.type === 'text'">
            <label>文字</label><input class="ms-input sm grow" :value="selectedAnn.text" maxlength="120" @input="updateAnn(selectedAnn.id, { text: ($event.target as HTMLInputElement).value.slice(0, 120) })">
            <label>字号</label><input type="range" min="10" max="48" :value="selectedAnn.fontSize" @input="updateAnn(selectedAnn.id, { fontSize: +($event.target as HTMLInputElement).value })">
            <label>字体</label>
            <select class="ms-select sm" :value="selectedAnn.fontFamily || 'Microsoft YaHei'" @change="updateAnn(selectedAnn.id, { fontFamily: ($event.target as HTMLSelectElement).value })">
              <option value="Microsoft YaHei">微软雅黑</option>
              <option value="SimSun">宋体</option>
              <option value="SimHei">黑体</option>
              <option value="KaiTi">楷体</option>
              <option value="Segoe UI">Segoe UI</option>
              <option value="Arial">Arial</option>
            </select>
            <label>粗体</label><input type="checkbox" :checked="selectedAnn.fontWeight === 'bold'" @change="updateAnn(selectedAnn.id, { fontWeight: ($event.target as HTMLInputElement).checked ? 'bold' : 'normal' })">
            <label>居中</label><input type="checkbox" :checked="selectedAnn.align === 'center'" @change="updateAnn(selectedAnn.id, { align: ($event.target as HTMLInputElement).checked ? 'center' : 'left' })">
            <input type="color" class="ms-color" title="文字颜色" :value="selectedAnn.color" @input="updateAnn(selectedAnn.id, { color: ($event.target as HTMLInputElement).value })">
            <input type="color" class="ms-color" title="背景颜色" :value="selectedAnn.bg || '#111827'" @input="updateAnn(selectedAnn.id, { bg: ($event.target as HTMLInputElement).value })">
          </template>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.step-card { display: flex; gap: 14px; padding: 16px 16px 14px; margin-bottom: 14px; outline: none; border: 2px solid transparent; transition: border-color .12s, box-shadow .12s; }
.step-card.selected { border-color: var(--ms-accent); box-shadow: 0 0 0 4px rgba(43, 92, 255, .12); }
.num { flex: none; width: 32px; height: 32px; border-radius: 50%; color: #fff; font-weight: 700; display: flex; align-items: center; justify-content: center; font-size: 15px; }
.main { flex: 1; min-width: 0; }
.head { display: flex; align-items: center; gap: 6px; min-height: 26px; }
.sp { flex: 1; }
.ops { display: inline-flex; gap: 1px; opacity: .55; transition: opacity .12s; }
.step-card:hover .ops, .step-card.selected .ops { opacity: 1; }
.caption { font-size: 16px; font-weight: 600; color: #111827; margin: 4px 0 10px; white-space: pre-wrap; word-break: break-word; }
.cap-edit { font-size: 15px; font-weight: 600; margin: 4px 0 8px; }
.figure { margin-top: 4px; }
.canvas-wrap { position: relative; width: 100%; max-height: 560px; background: #f3f4f6; overflow: hidden; }
.canvas-wrap .shot { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.overlay { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; }
.baking { position: absolute; left: 10px; top: 10px; background: rgba(17, 24, 39, .75); color: #fff; font-size: 12px; padding: 2px 8px; border-radius: 6px; }
.bake-err { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(255, 255, 255, .9); color: var(--ms-danger); font-size: 13px; padding: 12px; }
.zoom { position: absolute; right: 10px; bottom: 10px; display: flex; align-items: center; gap: 2px; background: rgba(17, 24, 39, .82); color: #fff; border-radius: 999px; padding: 3px 6px; box-shadow: 0 4px 14px rgba(0, 0, 0, .25); user-select: none; }
.zoom button { width: 26px; height: 26px; border-radius: 50%; border: 0; background: transparent; color: #fff; font-size: 15px; line-height: 1; display: inline-flex; align-items: center; justify-content: center; }
.zoom button:hover:not(:disabled) { background: rgba(255, 255, 255, .18); }
.zoom button:disabled { opacity: .35; cursor: not-allowed; }
.zoom .zl { font-size: 11px; min-width: 34px; text-align: center; opacity: .9; }
.no-img { display: flex; align-items: center; gap: 10px; padding: 12px; background: #f9fafb; border: 1px dashed #d1d5db; border-radius: 10px; color: #6b7280; }
.ann-bar { margin-top: 8px; display: flex; flex-direction: column; gap: 6px; }
.ann-list { display: flex; flex-wrap: wrap; gap: 5px; }
.ann-chip { display: inline-flex; align-items: center; gap: 5px; padding: 2px 4px 2px 8px; border-radius: 999px; background: #f3f4f6; font-size: 12px; cursor: pointer; user-select: none; }
.ann-chip.on { background: #e0e7ff; color: #1e3a8a; }
.ann-chip .swatch { width: 8px; height: 8px; border-radius: 50%; }
.ann-chip .x { width: 18px; height: 18px; border-radius: 50%; border: 0; background: transparent; font-size: 10px; color: #6b7280; }
.ann-chip .x:hover { background: #fee2e2; color: #b91c1c; }
.ann-props { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 8px 10px; background: #f9fafb; border-radius: 8px; font-size: 12px; color: #4b5563; }
.ann-props label { font-weight: 600; }
.ann-props .grow { width: 130px; }
.ann-props .ms-select.sm, .ann-props .ms-input.sm { width: auto; }
.ann-props .ms-select.sm, .ann-props .ms-input.sm { width: auto; height: 26px; font-size: 12px; padding: 0 6px; }
.ms-color { width: 28px; height: 26px; padding: 0; border: 1px solid var(--ms-border); border-radius: 6px; background: #fff; }
</style>

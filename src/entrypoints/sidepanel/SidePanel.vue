<script setup lang="ts">
/** 录制控制台（Chrome 侧边栏，浏览器外壳，不会进入截图） */
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { post, extUrl, openTab } from '@/ui/api';
import { getGuide, listGuides } from '@/storage/guides';
import { getBlob } from '@/storage/blobs';
import { recentWindow, ThumbCache, type ThumbSource } from '@/ui/thumbCache';
import type { Guide, RecordingSession, Step } from '@/core/types';
import { textNodeToSingleLine } from '@/core/text';

/** 侧边栏只展示最近若干步：900+ 步长会话时避免一次性渲染几千个 DOM 节点与全尺寸位图 */
const VISIBLE_STEPS = 30;
const log = (...a: unknown[]) => console.log('[myscribe][sidepanel]', ...a);

const session = ref<RecordingSession | null>(null);
const steps = ref<Step[]>([]);
const thumbs = ref<Record<string, string>>({});
const recent = ref<Guide[]>([]);
const note = ref('');
const noteErr = ref(false);
const armed = ref<{ guideId: string; index: number } | null>(null);
let timer: ReturnType<typeof setInterval> | null = null;
let msgTimer: ReturnType<typeof setTimeout> | null = null;
let refreshChain: Promise<void> = Promise.resolve();

/** 把原图解码成小尺寸 WebP dataURL，避免 object URL 长期引用全尺寸 PNG 位图 */
async function makeThumbUrl(blobId: string): Promise<string | null> {
  const rec = await getBlob(blobId);
  if (!rec) return null;
  const bmp = await createImageBitmap(rec.blob);
  try {
    const maxW = 160;
    const scale = Math.min(1, maxW / bmp.width);
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0, w, h);
    return cv.toDataURL('image/webp', 0.6);
  } finally { bmp.close?.(); }
}

const thumbCache = new ThumbCache({
  create: makeThumbUrl,
  release: (url) => { /* dataURL 无内存引用，无需 revoke；仅记录日志 */ log('thumb released', url.slice(0, 24)); },
  log,
});

/** 只保留最近窗口内的步骤（显示真实序号），并从窗口提取缩略图数据源 */
function visibleSteps(): { start: number; list: Step[]; sources: ThumbSource[] } {
  const win = recentWindow(steps.value, VISIBLE_STEPS);
  const sources: ThumbSource[] = [];
  for (const st of win.items) if (st.image?.blobId) sources.push({ id: st.id, blobId: st.image.blobId });
  return { start: win.start, list: win.items, sources };
}

/** 模板只渲染最近窗口，避免长会话一次性生成上千个 DOM 节点 */
const windowSteps = computed<Step[]>(() => recentWindow(steps.value, VISIBLE_STEPS).items);
const windowStart = computed(() => recentWindow(steps.value, VISIBLE_STEPS).start);

async function doRefresh() {
  const r = await post({ type: 'MYS:STATE?' });
  session.value = (r.session as RecordingSession | null) ?? null;
  try {
    const a = await chrome.storage.local.get('myscribe.armReplace');
    armed.value = (a['myscribe.armReplace'] as { guideId: string; index: number } | undefined) ?? null;
  } catch { armed.value = null; }
  if (session.value?.active) {
    // 增量读取：仅当后台广播的步数变化时才重新加载整篇指南，
    // 避免 900ms 轮询 + 状态广播反复反序列化含 900+ 截图引用的大对象
    const count = session.value.stepCount ?? 0;
    if (steps.value.length !== count) {
      const g = await getGuide(session.value.guideId);
      steps.value = g?.steps ?? [];
      log('steps reloaded', 'expected=' + count, 'actual=' + steps.value.length);
    }
    const win = visibleSteps();
    await thumbCache.sync(win.sources);
    thumbs.value = thumbCache.snapshot();
  } else {
    recent.value = (await listGuides()).slice(0, 8);
    steps.value = [];
    await thumbCache.clear();
    thumbs.value = {};
  }
}

/** 串行刷新：轮询与广播同时触发时不会并发重建缩略图 */
function refresh(): Promise<void> {
  refreshChain = refreshChain.then(doRefresh, doRefresh);
  return refreshChain;
}
async function start() { await post({ type: 'MYS:START' }); note.value = ''; await refresh(); }
async function pause(p: boolean) { await post({ type: p ? 'MYS:PAUSE' : 'MYS:RESUME' }); await refresh(); }
async function undo() { const r = await post({ type: 'MYS:UNDO' }); if (!r.ok) { noteErr.value = true; note.value = '没有可撤销的步骤'; setTimeout(() => { noteErr.value = false; }, 1500); } await refresh(); }
async function stop(openEditor: boolean) { await post({ type: 'MYS:STOP', openEditor }); await refresh(); }
async function replaceNow() {
  if (!armed.value) return;
  const r = await post({ type: 'MYS:REPLACE_STEP_SCREENSHOT', guideId: armed.value.guideId, index: armed.value.index });
  if (r.ok) { noteErr.value = false; note.value = '已替换该步骤截图'; armed.value = null; await refresh(); }
  else { noteErr.value = true; note.value = '替换失败：' + (r.error ?? '未知错误'); }
}
function onMsg(m: { type?: string; lastStep?: { index: number; caption: string }; error?: string }) {
  if (!m || typeof m !== 'object') return;
  if (m.type === 'MYS:STATE') { void refresh().catch((e) => log('refresh failed', String(e))); if (m.lastStep) { noteErr.value = false; note.value = `已记录第 ${m.lastStep.index} 步：${m.lastStep.caption}`; } if (m.error) { noteErr.value = true; note.value = m.error; } if (msgTimer) clearTimeout(msgTimer); msgTimer = setTimeout(() => { note.value = ''; }, 4000); }
  else if (m.type === 'MYS:TOAST') { noteErr.value = true; note.value = (m as { text?: string }).text ?? ''; }
}
onMounted(async () => { await refresh(); timer = setInterval(refresh, 900); try { chrome.runtime.onMessage.addListener(onMsg); } catch { /* ignore */ } });
onUnmounted(() => { if (timer) clearInterval(timer); if (msgTimer) clearTimeout(msgTimer); void thumbCache.clear(); try { chrome.runtime.onMessage.removeListener(onMsg); } catch { /* ignore */ } });
</script>

<template>
  <div class="sp">
    <header class="head">
      <img src="/icon/48.png" alt="" width="24" height="24"><b>录制控制台</b><span class="sp"></span>
      <button class="ms-btn ghost sm" title="打开指南库" @click="openTab(extUrl('library.html'))">指南库</button>
    </header>

    <section v-if="session?.active" class="ctl">
      <div class="state">
        <span class="dot" :class="{ paused: session.paused }"></span>
        <b>{{ session.paused ? '已暂停' : '录制中' }}</b>
        <span class="ms-badge red">{{ session.stepCount }} 步</span>
        <span class="sp"></span>
        <span class="tip">录制只在本机</span>
      </div>
      <p class="msg" :class="{ err: noteErr }">{{ note || (session.paused ? '已暂停：操作不会被记录。点「继续」恢复。' : '请在左侧网页正常操作，动作会自动生成步骤与截图。') }}</p>
      <div class="btns">
        <button class="ms-btn" @click="session.paused ? pause(false) : pause(true)">{{ session.paused ? '▶ 继续' : '‖ 暂停' }}</button>
        <button class="ms-btn" @click="undo">↶ 撤销上一步</button>
        <button class="ms-btn primary" @click="stop(true)">■ 完成并编辑</button>
        <button class="ms-btn ghost" @click="stop(false)">仅停止保存</button>
      </div>
      <div class="shortcuts">快捷键：Alt+Shift+P 暂停/继续 · Alt+Shift+Z 撤销 · Alt+Shift+S 停止</div>
      <ol class="steps" v-if="steps.length">
        <li v-if="steps.length > VISIBLE_STEPS" class="older">… 前 {{ steps.length - VISIBLE_STEPS }} 步已折叠，完整内容请在编辑器中查看</li>
        <li v-for="(s, i) in windowSteps" :key="s.id">
          <span class="i">{{ windowStart + i + 1 }}</span>
          <img v-if="thumbs[s.id]" class="thumb" :src="thumbs[s.id]" :alt="'步骤 ' + (windowStart + i + 1) + ' 截图'">
          <span v-else class="thumb ph">无图</span>
          <span class="t">{{ textNodeToSingleLine(s.caption) }}</span>
        </li>
      </ol>
    </section>

    <div v-if="armed" class="armed">
      <div class="armed-t">待替换：第 {{ armed.index + 1 }} 步</div>
      <p class="armed-h">请在网页上复现到当时的样子，然后点击下面按钮抓取当前画面。</p>
      <button class="ms-btn primary" @click="replaceNow">⟳ 替换第 {{ armed.index + 1 }} 步截图</button>
    </div>

    <section v-if="!session?.active" class="idle">
      <p class="hint">点击开始后在当前网页上正常操作。录制期间本控制台位于侧边栏，不会出现在截图里。</p>
      <button class="ms-btn rec big" @click="start">● 开始录制</button>
      <div class="recent" v-if="recent.length">
        <div class="title">最近指南</div>
        <button v-for="g in recent" :key="g.id" class="item" @click="openTab(extUrl('editor.html?id=' + encodeURIComponent(g.id)))">
          <span class="t">{{ g.title }}</span><span class="m">{{ g.steps.length }} 步</span>
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.sp { padding: 12px 12px 16px; min-height: 100vh; }
.head { display: flex; align-items: center; gap: 6px; margin-bottom: 10px; }
.sp .sp { padding: 0; min-height: 0; flex: 1; }
.state { display: flex; align-items: center; gap: 6px; }
.tip { color: var(--ms-text-3); font-size: 12px; }
.dot { width: 9px; height: 9px; border-radius: 50%; background: var(--ms-danger); box-shadow: 0 0 0 3px rgba(225, 29, 72, .2); animation: pulse 1.2s infinite; }
.dot.paused { background: #6b7280; animation: none; box-shadow: none; }
@keyframes pulse { 50% { opacity: .4; } }
.msg { margin: 8px 0; font-size: 12px; color: var(--ms-text-2); background: #f9fafb; border: 1px solid var(--ms-border); border-radius: 8px; padding: 8px 10px; white-space: pre-wrap; word-break: break-all; }
.msg.err { color: #b91c1c; background: #fef2f2; border-color: #fecaca; }
.btns { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.shortcuts { margin-top: 8px; color: var(--ms-text-3); font-size: 11px; }
.armed { margin-top: 10px; padding: 10px 12px; border: 1px solid #bfdbfe; background: #eff6ff; border-radius: 10px; }
.armed-t { font-weight: 700; color: #1d4ed8; }
.armed-h { font-size: 12px; color: #475569; margin: 4px 0 8px; }
.armed .ms-btn { width: 100%; }
.steps { list-style: none; margin: 12px 0 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.steps li { display: grid; grid-template-columns: 18px 56px 1fr; align-items: center; gap: 6px; padding: 6px 8px; background: #fff; border: 1px solid var(--ms-border); border-radius: 8px; font-size: 12px; }
.steps .thumb { width: 56px; height: 36px; object-fit: cover; background: #f3f4f6; }
.steps .thumb.ph { display: flex; align-items: center; justify-content: center; color: var(--ms-text-3); font-size: 10px; }
.steps .i { flex: none; width: 18px; height: 18px; border-radius: 50%; background: var(--ms-accent); color: #fff; font-weight: 700; font-size: 11px; display: inline-flex; align-items: center; justify-content: center; }
.steps .t { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.steps li.older { display: block; color: var(--ms-text-3); font-size: 11px; text-align: center; }
.idle { display: flex; flex-direction: column; gap: 10px; }
.hint { color: var(--ms-text-2); font-size: 12px; margin: 0; }
.big { height: 42px; font-size: 15px; }
.recent { margin-top: 10px; }
.recent .title { font-size: 12px; color: var(--ms-text-3); font-weight: 700; margin-bottom: 4px; }
.item { display: flex; width: 100%; justify-content: space-between; border: 0; background: transparent; padding: 6px 8px; border-radius: 8px; text-align: left; }
.item:hover { background: #eef2ff; }
.item .t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.item .m { color: var(--ms-text-3); font-size: 12px; flex: none; }
</style>

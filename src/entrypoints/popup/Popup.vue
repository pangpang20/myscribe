<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import { post, extUrl, openTab, nowLabel } from '@/ui/api';
import { listGuides } from '@/storage/guides';
import type { Guide, RecordingSession } from '@/core/types';

const session = ref<RecordingSession | null>(null);
const recent = ref<Guide[]>([]);
const busy = ref(false);
const toast = ref('');
let timer: ReturnType<typeof setInterval> | null = null;

function flash(t: string) { toast.value = t; setTimeout(() => { if (toast.value === t) toast.value = ''; }, 1800); }
async function refresh() {
  const r = await post({ type: 'MYS:STATE?' });
  session.value = (r.session as RecordingSession | null) ?? null;
  recent.value = (await listGuides()).slice(0, 4);
}
async function start() {
  busy.value = true;
  const r = await post({ type: 'MYS:START' });
  busy.value = false;
  if (r.ok) { flash('已开始录制，请在网页上正常操作'); await refresh(); } else flash('开始失败：' + (r.error ?? '未知错误'));
}
async function pause(p: boolean) { await post({ type: p ? 'MYS:PAUSE' : 'MYS:RESUME' }); await refresh(); }
async function undo() { const r = await post({ type: 'MYS:UNDO' }); if (!r.ok) flash('没有可撤销的步骤'); await refresh(); }
async function openGuide(g: Guide) { await openTab(extUrl('editor.html?id=' + encodeURIComponent(g.id))); window.close(); }
async function finish() { await post({ type: 'MYS:STOP', openEditor: true }); window.close(); }
onMounted(async () => { await refresh(); timer = setInterval(refresh, 1200); });
onUnmounted(() => { if (timer) clearInterval(timer); });
</script>

<template>
  <div class="pop">
    <header class="head">
      <img src="/icon/48.png" alt="" width="26" height="26"><b>MyScribe</b><span class="sp"></span>
      <button class="ms-btn ghost sm" title="打开指南库" @click="openTab(extUrl('library.html'))">指南库</button>
    </header>
    <section v-if="session?.active" class="rec-card">
      <div class="row1">
        <span class="dot" :class="{ paused: session.paused }"></span>
        <b>{{ session.paused ? '已暂停' : '正在录制' }}</b>
        <span class="sp"></span><span class="count">{{ session.stepCount }} 步</span>
      </div>
      <p class="hint">请在网页上正常操作，每个动作会自动截图并生成步骤。</p>
      <div class="row2">
        <button class="ms-btn sm" @click="session.paused ? pause(false) : pause(true)">{{ session.paused ? '继续' : '暂停' }}</button>
        <button class="ms-btn sm" @click="undo">撤销上一步</button>
        <button class="ms-btn sm primary" @click="finish">完成并编辑</button>
      </div>
    </section>
    <section v-else class="idle">
      <button class="ms-btn rec big" :disabled="busy" @click="start">● 开始录制</button>
      <p class="hint">点击后切换到你要操作的网页即可。录制只保存在本机，不联网、不需要账号。</p>
    </section>
    <section class="recent" v-if="recent.length">
      <div class="sec-title">最近指南</div>
      <button v-for="g in recent" :key="g.id" class="item" @click="openGuide(g)">
        <span class="t">{{ g.title }}</span><span class="m">{{ g.steps.length }} 步 · {{ nowLabel(g.updatedAt) }}</span>
      </button>
    </section>
    <footer class="foot"><span>本地存储 · 无网络请求</span></footer>
    <div v-if="toast" class="ms-toast">{{ toast }}</div>
  </div>
</template>

<style scoped>
.pop { width: 320px; padding: 12px 14px 10px; background: #fff; }
.head { display: flex; align-items: center; gap: 6px; margin-bottom: 10px; }
.head b { font-size: 15px; }
.sp { flex: 1; }
.rec-card { background: #fff1f2; border: 1px solid #fecdd3; border-radius: 12px; padding: 12px; }
.row1 { display: flex; align-items: center; gap: 6px; }
.row1 .count { font-weight: 700; color: var(--ms-danger); }
.dot { width: 9px; height: 9px; border-radius: 50%; background: var(--ms-danger); box-shadow: 0 0 0 3px rgba(225, 29, 72, .2); animation: pulse 1.2s infinite; }
.dot.paused { background: #6b7280; animation: none; box-shadow: none; }
@keyframes pulse { 50% { opacity: .4; } }
.hint { color: #6b7280; font-size: 12px; margin: 6px 0 10px; }
.row2 { display: flex; gap: 6px; flex-wrap: wrap; }
.idle { text-align: center; padding: 8px 0 4px; }
.big { width: 100%; height: 44px; font-size: 16px; border-radius: 12px; }
.recent { margin-top: 12px; }
.sec-title { font-size: 12px; color: #9ca3af; margin-bottom: 4px; font-weight: 700; }
.item { display: flex; width: 100%; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 8px; border: 0; background: transparent; border-radius: 8px; text-align: left; }
.item:hover { background: #f3f4f6; }
.item .t { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item .m { color: #9ca3af; font-size: 12px; flex: none; }
.foot { margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--ms-border); color: #9ca3af; font-size: 11px; text-align: center; }
</style>

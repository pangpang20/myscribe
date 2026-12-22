<script setup lang="ts">
/** 编辑器：加载指南 → GuideEditor 状态 → 推奨步骤卡片/侧栏/版本/导出 */
import { ref, reactive, onMounted, onUnmounted, computed } from 'vue';
import { GuideEditor, editorDepsDefault } from '@/editor/useEditor';
import { getGuide } from '@/storage/guides';
import { listVersions, restoreVersion, type VersionPolicy } from '@/storage/versions';
import { collectGarbage } from '@/storage/gc';
import StepCard from '@/ui/StepCard.vue';
import Modal from '@/ui/Modal.vue';
import { textNodeToPlain } from '@/core/text';
import type { TextNode } from '@/core/types';
import { sanitizeFileName } from '@/export/model';
import { post } from '@/ui/api';
import { createExportProgress, formatDuration, type ExportProgressSnapshot, type ExportStage } from '@/export/progress';
import { DEFAULT_EXPORT_OPTIONS, type AnnotationType, type Guide, type Version } from '@/core/types';

const params = new URLSearchParams(location.search);
const id = params.get('id') || '';
const ed = ref<GuideEditor | null>(null);
const guide = computed(() => ed.value?.guide ?? null);
const state = ref<{ dirty: boolean; saving: boolean; savedAt: number | null; error?: string }>({ dirty: false, saving: false, savedAt: null });
const selectedIndex = ref(-1);
const editingIndex = ref(-1);
const activeTool = ref<AnnotationType | 'select' | null>('select');
const selectedAnnId = ref<string | null>(null);
const toast = ref('');
const menuOpen = ref(false);
const tools = [
  { v: 'select', n: '选择/移动', i: '➤' }, { v: 'blur', n: '模糊', i: '◌' }, { v: 'mosaic', n: '马赛克', i: '▦' }, { v: 'rect', n: '高亮框', i: '▭' },
  { v: 'spotlight', n: '聚光', i: '◎' }, { v: 'arrow', n: '箭头', i: '↗' }, { v: 'text', n: '文字', i: 'T' }, { v: 'click', n: '点击圈', i: '◎' },
] as const;
const actions = [
  { v: 'click', t: '点击' }, { v: 'input', t: '输入' }, { v: 'select', t: '下拉选择' }, { v: 'toggle', t: '勾选' },
  { v: 'key', t: '按键' }, { v: 'scroll', t: '滚动' }, { v: 'navigate', t: '跳转' }, { v: 'manual', t: '手动步骤' },
];
function reasonLabel(r: string) { return ({ auto: '自动', manual: '手动', 'pre-restore': '恢复前备份', restore: '已恢复' } as Record<string, string>)[r] ?? r; }
function plain(n: TextNode) { return textNodeToPlain(n); }
const loadError = ref('');
const versions = ref<Version[]>([]);
const showVersions = ref(false);
const versionPreview = ref<Version | null>(null);
let flushTick: ReturnType<typeof setInterval> | null = null;

function flash(t: string) { toast.value = t; setTimeout(() => { if (toast.value === t) toast.value = ''; }, 2200); }
onMounted(async () => {
  if (!id) { loadError.value = '缺少指南 id'; return; }
  const instance = await GuideEditor.open(id, { ...editorDepsDefault(), onState: (s) => { state.value = s; } }, (o) => reactive(o) as typeof o);
  if (!instance) { loadError.value = '指南不存在或已被删除'; return; }
  ed.value = instance;
  document.title = instance.guide.title + ' · MyScribe';
  flushTick = setInterval(() => { ed.value?.flush(); }, 3000);
});
onUnmounted(() => { if (flushTick) clearInterval(flushTick); ed.value?.dispose(); });

// ---------- 文档级操作 ----------
async function backToLibrary() { await ed.value?.flush(); location.href = 'library.html'; }
async function undo() { if (ed.value?.undo()) flash('已撤销'); }
async function redo() { if (ed.value?.redo()) flash('已重做'); }
function onKey(ev: KeyboardEvent) {
  const tag = (ev.target as HTMLElement)?.tagName;
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || (ev.target as HTMLElement)?.isContentEditable;
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !typing) { ev.preventDefault(); ev.shiftKey ? redo() : undo(); }
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y' && !typing) { ev.preventDefault(); redo(); }
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); void ed.value?.flush({ snapshot: 'manual' }).then(() => flash('已保存')); }
  if (ev.altKey && ev.key === 'ArrowUp' && selectedIndex.value > 0 && !typing) { ev.preventDefault(); ed.value?.moveStep(selectedIndex.value, -1); selectedIndex.value--; }
  if (ev.altKey && ev.key === 'ArrowDown' && guide.value && selectedIndex.value < guide.value.steps.length - 1 && !typing) { ev.preventDefault(); ed.value?.moveStep(selectedIndex.value, 1); selectedIndex.value++; }
}
onMounted(() => window.addEventListener('keydown', onKey));
onUnmounted(() => window.removeEventListener('keydown', onKey));

// ---------- Pro：Duplicate / Move to / Add to Page / Delete ----------
const folderId = ref<string>('');
const pages = ref<{ id: string; title: string }[]>([]);
const folders = ref<{ id: string; name: string }[]>([]);
const dialog = ref<'move' | 'page' | 'delete' | null>(null);
const dialogValue = ref('');
async function openMove() {
  const { listFolders } = await import('@/storage/guides');
  folders.value = await listFolders(); folderId.value = guide.value?.folderId ?? ''; dialog.value = 'move';
}
async function applyMove() {
  ed.value?.mutate((d) => { d.folderId = folderId.value || null; });
  await ed.value?.flush();
  dialog.value = null; flash('已移动');
}
async function openPageDialog() {
  const { listPages } = await import('@/storage/pages');
  pages.value = (await listPages()) as never; dialogValue.value = ''; dialog.value = 'page';
}
async function applyAddToPage() {
  const { addGuideToPage } = await import('@/storage/pages');
  if (!guide.value) return;
  try {
    const r = await addGuideToPage(guide.value.id, dialogValue.value || undefined, prompt('新页面名称') || '新页面');
    dialog.value = null; flash(r.duplicated ? '该页面已包含此指南' : '已添加到页面');
  } catch (e) { flash('失败：' + String(e)); }
}
async function duplicate() {
  const { duplicateGuide } = await import('@/storage/guides');
  await ed.value?.flush();
  if (!guide.value) return;
  const copy = await duplicateGuide(guide.value.id);
  if (copy) { flash('已创建副本'); setTimeout(() => { location.href = 'editor.html?id=' + encodeURIComponent(copy.id); }, 300); }
}
async function doDelete() {
  const { softDeleteGuide } = await import('@/storage/guides');
  if (!guide.value) return;
  await ed.value?.flush();
  await softDeleteGuide(guide.value.id);
  location.href = 'library.html';
}

// ---------- Version History ----------
async function openVersions() {
  await ed.value?.flush();
  const { getSettings } = await import('@/storage/settings');
  const settings = await getSettings();
  versions.value = (await listVersions(id)) as never;
  showVersions.value = true;
  void settings;
}
async function saveManualVersion() {
  const label = prompt('版本说明（可选）') ?? '';
  await ed.value?.saveVersion(label || '手动版本');
  versions.value = (await listVersions(id)) as never;
  flash('已保存版本快照');
}
async function doRestore(v: Version) {
  if (!confirm(`确定恢复到版本 v${v.seq}（${new Date(v.createdAt).toLocaleString()}）？\n当前内容会先自动备份为「恢复前」快照。`)) return;
  try {
    await ed.value?.flush();
    const restored = await restoreVersion(id, v.id);
    if (ed.value) { ed.value.guide = reactive(restored); ed.value.dirty = false; }
    versions.value = (await listVersions(id)) as never;
    showVersions.value = false; versionPreview.value = null;
    flash('已恢复到选定版本');
  } catch (e) { flash('恢复失败：' + String(e)); }
}
async function pruneNow() {
  const { getSettings } = await import('@/storage/settings');
  const { pruneVersions } = await import('@/storage/versions');
  const s = await getSettings();
  const r = await pruneVersions(id, { autoMaxCount: s.autoVersionMaxCount, autoMaxDays: s.autoVersionMaxDays, manualMaxDays: 0 } as VersionPolicy);
  await collectGarbage();
  versions.value = (await listVersions(id)) as never;
  flash(`已按策略清理 ${r.removed.length} 个自动版本`);
}
async function deleteVer(v: Version) {
  const { deleteVersion } = await import('@/storage/versions');
  await deleteVersion(v.id); await collectGarbage();
  versions.value = (await listVersions(id)) as never;
}

// ---------- 导出（本地，四种格式） ----------
const exportOpen = ref(false);
const exporting = ref(false);
const exportProgress = ref<ExportProgressSnapshot | null>(null);
const stageLabel = (s: ExportStage, sub?: string): string => ({
  prepare: '准备图片',
  bake: '多线程烘焙',
  encode: ({ images: '内联原图 PNG', document: '生成文档分段', blob: '创建文件对象', none: '生成文件', file: '准备下载' } as Record<string, string>)[sub ?? 'none'],
  write: '下载',
})[s];
const workerStatusLabel = (s: string): string => ({ idle: '空闲', baking: '烘焙中', fallback: '回退', error: '错误' })[s] ?? s;
const fmtDuration = formatDuration;
let progressTimer: ReturnType<typeof setInterval> | null = null;
const exp = ref({ ...DEFAULT_EXPORT_OPTIONS });
const exportFormatOptions = [
  { v: 'html', label: 'HTML 单文件', hint: '自包含，双击可看，也可粘贴进 Word / Google Docs' },
  { v: 'docx', label: 'Word (.docx)', hint: '真正的 Office 文档，A4 排版，中文字体' },
  { v: 'markdown', label: 'Markdown (.zip)', hint: 'README.md + images/，适配 Notion / GitHub / Typora' },
  { v: 'pdf', label: 'PDF（一键下载）', hint: '扩展内直接生成并下载 .pdf，不弹系统打印框' },
] as const;
const exportFormat = ref<'html' | 'docx' | 'markdown' | 'pdf'>('html');
const exportError = ref('');
async function doExport() {
  if (!guide.value || exporting.value) return;
  exportError.value = '';
  await ed.value?.flush({ snapshot: 'auto' });
  if (!guide.value) return;
  if (exportFormat.value === 'pdf') {
    exporting.value = true;
    try {
      // 打开扩展内渲染页：页面渲染完成后自行调用后台 printToPDF 并下载
      const u = new URL(chrome.runtime.getURL('export.html'));
      u.searchParams.set('type', 'guide'); u.searchParams.set('id', guide.value.id); u.searchParams.set('mode', 'pdf'); u.searchParams.set('opts', JSON.stringify(exp.value));
      await chrome.tabs.create({ url: u.toString(), active: false });
      // 不等待页面完成，避免长图渲染阻塞 UI
      exportOpen.value = false;
      flash('正在生成 PDF 并下载…');
    } catch (e) { exportError.value = String(e); }
    finally { exporting.value = false; }
    return;
  }
  exporting.value = true;
  const progress = createExportProgress({ concurrency: 4 });
  exportProgress.value = progress.snapshot();
  progressTimer = setInterval(() => { exportProgress.value = progress.snapshot(); }, 250);
  try {
    const { exportGuideFile } = await import('@/export/pipeline');
    const { downloadBlob } = await import('@/ui/api');
    progress.setStage('prepare', '准备图片…', guide.value.steps.length);
    const onStep = (i: number, total: number) => {
      // 高频步骤回调只更新内部状态；UI 由 250ms 定时器统一刷新，避免 900 次重渲染
      progress.onStepDone(i, total);
    };
    const f = await exportGuideFile(guide.value, exportFormat.value, exp.value, onStep, progress);
    progress.setStage('write', `已生成 ${f.fileName}（${Math.round(f.blob.size / 1024)} KB）`);
    progress.setSubStage('file', '准备下载', f.fileName);
    exportProgress.value = progress.snapshot();
    downloadBlob(f.blob, f.fileName);
    exportOpen.value = false;
    flash(`已导出 ${f.fileName}`);
  } catch (e) { exportError.value = String(e); }
  finally {
    if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
    exporting.value = false;
    exportProgress.value = null;
  }
}
async function openReverse() {
  if (!guide.value) return;
  await ed.value?.flush();
  const u = new URL(chrome.runtime.getURL('reverse.html'));
  u.searchParams.set('id', guide.value.id);
  await chrome.tabs.create({ url: u.toString(), active: true });
}
function previewInTab() {
  if (!guide.value) return;
  const u = new URL(chrome.runtime.getURL('export.html'));
  u.searchParams.set('type', 'guide'); u.searchParams.set('id', guide.value.id); u.searchParams.set('mode', 'html'); u.searchParams.set('opts', JSON.stringify(exp.value));
  void chrome.tabs.create({ url: u.toString(), active: true });
}

// ---------- 步骤事件 ----------
const accent = computed(() => guide.value?.theme.accentColor || '#2b5cff');
async function onCaption(i: number, text: string) { ed.value?.setCaption(i, text); }
function onView(i: number, view: Guide['steps'][number]['view']) { ed.value?.setView(i, view); }
function onAnns(i: number, list: Guide['steps'][number]['annotations']) { ed.value?.setAnnotations(i, list); }
function onAnnSelect(a: unknown) { if (!a) activeTool.value = 'select'; }
function onDelete(i: number) {
  if (!confirm('删除此步骤？可用 Ctrl+Z 撤销。')) return;
  ed.value?.deleteStep(i); if (selectedIndex.value >= (guide.value?.steps.length ?? 0)) selectedIndex.value = -1;
}
async function onRecapture(i: number) {
  if (!guide.value) return;
  const r = await post({ type: 'MYS:ARM_REPLACE', guideId: guide.value.id, index: i });
  if (r.ok) flash('已打开原页面：在侧边栏点「替换第 ' + (i + 1) + ' 步截图」完成替换');
  else flash('无法重新截图：' + (r.error ?? '未知错误'));
}
async function onReplaceImage(i: number, file: File) {
  try { await ed.value?.replaceStepImage(i, file); flash('图片已替换'); } catch (e) { flash('替换失败：' + String(e)); }
}
function onMove(i: number, d: -1 | 1) { ed.value?.moveStep(i, d); selectedIndex.value = i + d; }
function selectStep(i: number) { selectedIndex.value = i; }

/* ---------- 拖拽排序 ---------- */
const dragFrom = ref<number | null>(null);
const dragOverIndex = ref<number | null>(null);
const dragActive = ref(false);

function onDragStart(i: number, ev: DragEvent) {
  dragFrom.value = i;
  dragActive.value = true;
  ev.dataTransfer?.setData('text/plain', String(i));
  if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move';
}
function onDragOver(i: number, ev: DragEvent) {
  if (dragFrom.value === null) return;
  ev.preventDefault();
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
  dragOverIndex.value = i;
}
function onDrop(i: number, ev: DragEvent) {
  ev.preventDefault();
  const from = dragFrom.value;
  dragFrom.value = null;
  dragOverIndex.value = null;
  dragActive.value = false;
  if (from === null || from === i) return;
  ed.value?.reorderStep(from, i);
  selectedIndex.value = i;
}
function onDragEnd() {
  dragFrom.value = null;
  dragOverIndex.value = null;
  dragActive.value = false;
}
function openAssetUpload(kind: 'logo' | 'cover', ev: Event) {
  const f = (ev.target as HTMLInputElement).files?.[0];
  if (!f || !ed.value) return;
  import('@/storage/blobs').then(async ({ putBlob }) => {
    const bid = await putBlob(f);
    ed.value?.setTheme(kind === 'logo' ? { logoBlobId: bid } : { coverBlobId: bid });
    flash('已更新');
  });
  (ev.target as HTMLInputElement).value = '';
}
const lastSavedLabel = computed(() => state.value.saving ? '保存中…' : state.value.dirty ? '未保存…' : state.value.savedAt ? '已保存 ' + new Date(state.value.savedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '已保存');
void applyAddToPage; void doDelete; void editingIndex; void ensureUnused;
function ensureUnused() { void editingIndex; }

</script>
<template>
  <div class="editor-page" @click.self="selectedAnnId = null">
    <div v-if="loadError" class="err-box ms-card"><h2>无法打开指南</h2><p>{{ loadError }}</p><button class="ms-btn" @click="backToLibrary">返回指南库</button></div>
    <template v-else-if="ed && guide">
      <header class="topbar">
        <button class="ms-btn ghost sm" title="返回指南库" @click="backToLibrary">← 指南库</button>
        <input class="title-input" :value="guide.title" placeholder="指南标题" @input="ed.setTitle(($event.target as HTMLInputElement).value)" aria-label="指南标题">
        <span class="save-state" :class="{ err: !!state.error }">{{ state.error ? '保存失败：' + state.error : lastSavedLabel }}</span>
        <span class="sp"></span>
        <button class="ms-btn ghost icon sm" :title="guide.favorite ? '取消收藏' : '收藏'" @click="ed.toggleFavorite()">{{ guide.favorite ? '★' : '☆' }}</button>
        <button class="ms-btn ghost icon sm" title="撤销 (Ctrl+Z)" :disabled="!ed.canUndo" @click="undo">↶</button>
        <button class="ms-btn ghost icon sm" title="重做 (Ctrl+Shift+Z)" :disabled="!ed.canRedo" @click="redo">↷</button>
        <button class="ms-btn sm" @click="openVersions">版本历史</button>
        <button class="ms-btn sm" @click="previewInTab">预览</button>
        <button class="ms-btn sm" @click="openReverse">逆向分析</button>
        <button class="ms-btn primary sm" @click="exportOpen = true">导出</button>
        <span class="menu-wrap">
          <button class="ms-btn ghost icon sm" title="更多" @click="menuOpen = !menuOpen">⋯</button>
          <div v-if="menuOpen" class="menu">
            <button @click="menuOpen = false; openMove()">📁 移动到…</button>
            <button @click="menuOpen = false; duplicate()">⧉ 创建副本</button>
            <button @click="menuOpen = false; openPageDialog()">➕ 添加到页面</button>
            <button @click="menuOpen = false; selectedIndex = ed.addStep()">✎ 新建手动步骤</button>
            <div class="sep"></div>
            <button class="danger" @click="menuOpen = false; dialog = 'delete'">🗑 删除（进入回收站）</button>
          </div>
        </span>
      </header>

      <div class="layout">
        <aside class="left">
          <div class="ms-card block">
            <h3>文档信息</h3>
            <label>描述</label>
            <textarea class="ms-textarea" rows="3" placeholder="这段操作是做什么的？" :value="guide.description" @input="ed.setDescription(($event.target as HTMLTextAreaElement).value)"></textarea>
            <label>作者</label>
            <input class="ms-input" :value="guide.author" placeholder="可选" @input="ed.setAuthor(($event.target as HTMLInputElement).value)">
            <div class="meta-row"><span>共 {{ guide.steps.length }} 步</span><span>{{ new Date(guide.createdAt).toLocaleDateString('zh-CN') }}</span></div>
          </div>
          <div class="ms-card block">
            <h3>品牌外观</h3>
            <label>主题色</label>
            <div class="colors">
              <button v-for="c in ['#2b5cff', '#7c3aed', '#db2777', '#dc2626', '#ea580c', '#059669', '#0891b2', '#111827']" :key="c" class="sw" :class="{ on: guide.theme.accentColor === c }" :style="{ background: c }" @click="ed.setTheme({ accentColor: c })"></button>
              <input type="color" :value="guide.theme.accentColor" title="自定义颜色" @input="ed.setTheme({ accentColor: ($event.target as HTMLInputElement).value })">
            </div>
            <label class="file-btn">上传封面<input type="file" accept="image/png,image/jpeg,image/webp" hidden @change="openAssetUpload('cover', $event)"></label>
            <label class="file-btn">上传 Logo<input type="file" accept="image/png,image/jpeg,image/webp" hidden @change="openAssetUpload('logo', $event)"></label>
            <label class="chk"><input type="checkbox" :checked="guide.theme.showFooter" @change="ed.setTheme({ showFooter: ($event.target as HTMLInputElement).checked })"> 导出文件显示「由 MyScribe 本地导出」</label>
          </div>
          <div class="ms-card block">
            <h3>标注工具（选中步骤后）</h3>
            <p class="ms-hint" v-if="selectedIndex < 0">先在中间点选一个步骤，再选择工具，然后在截图上拖拽。</p>
            <div class="tools" v-else>
              <button v-for="t in tools" :key="t.v" class="tool" :class="{ on: activeTool === t.v }" @click="activeTool = t.v"><span class="ic">{{ t.i }}</span>{{ t.n }}</button>
            </div>
          </div>
          <div class="ms-card block" v-if="selectedIndex >= 0 && guide.steps[selectedIndex] && (guide.steps[selectedIndex].apiRecords?.length ?? 0) > 0">
            <h3>第 {{ selectedIndex + 1 }} 步 · API 请求信息（{{ guide.steps[selectedIndex].apiRecords?.length ?? 0 }}）</h3>
            <div class="api-list">
              <div v-for="r in guide.steps[selectedIndex].apiRecords" :key="r.id" class="api-item">
                <div class="api-head"><span class="api-method">{{ r.method }}</span><span class="api-url" :title="r.url">{{ r.url }}</span></div>
                <div v-if="r.status !== undefined" class="api-status">状态 {{ r.status }} {{ r.statusText || '' }}</div>
                <div v-if="r.query?.length" class="api-sec">Query</div>
                <div v-for="q in r.query || []" :key="'q' + q.name" class="api-p"><i>{{ q.name }}</i> = <b>{{ q.value }}</b></div>
                <div v-if="r.requestBody?.params?.length" class="api-sec">请求参数</div>
                <div v-for="pb in r.requestBody?.params || []" :key="'b' + pb.name" class="api-p"><i>{{ pb.name }}</i> = <b>{{ pb.value }}</b></div>
                <div v-if="r.responseBody?.params?.length" class="api-sec">响应</div>
                <div v-for="rb in r.responseBody?.params || []" :key="'r' + rb.name" class="api-p"><i>{{ rb.name }}</i> = <b>{{ rb.value }}</b></div>
              </div>
            </div>
          </div>

          <div class="ms-card block" v-if="selectedIndex >= 0 && guide.steps[selectedIndex]">
            <h3>第 {{ selectedIndex + 1 }} 步</h3>
            <label>动作类型</label>
            <select class="ms-select" :value="guide.steps[selectedIndex].action" @change="ed.setAction(selectedIndex, ($event.target as HTMLSelectElement).value as never)">
              <option v-for="a in actions" :key="a.v" :value="a.v">{{ a.t }}</option>
            </select>
            <label>备注（本地批注，导出时可选是否包含）</label>
            <textarea class="ms-textarea" rows="3" placeholder="给操作者的提示…" :value="guide.steps[selectedIndex].note || ''" @input="ed.setNote(selectedIndex, ($event.target as HTMLTextAreaElement).value)"></textarea>
            <label>原页面</label>
            <div class="hint-break">{{ guide.steps[selectedIndex].page.url || '（无）' }}</div>
          </div>
        </aside>

        <main class="steps-col">
          <div class="intro">
            <h1>{{ guide.title || '未命名指南' }}</h1>
            <p v-if="guide.description" class="desc">{{ guide.description }}</p>
            <p v-else class="desc placeholder">在左侧填写描述…</p>
          </div>
          <div v-for="(s, i) in guide.steps" :key="s.id" class="step-wrap" :class="{ 'drag-over': dragOverIndex === i && dragFrom !== null && dragFrom !== i, dragging: dragFrom === i }"
            @dragover="onDragOver(i, $event)" @drop="onDrop(i, $event)">
            <button class="drag-handle" title="拖拽调整顺序" draggable="true" @dragstart="onDragStart(i, $event)" @dragend="onDragEnd">⠿</button>
            <StepCard :step="s" :index="i + 1" :has-next="i < guide.steps.length - 1" :accent-color="accent" :selected="selectedIndex === i"
            :tool="activeTool" :selected-annotation="selectedAnnId" @update:tool="activeTool = $event" @update:selected-annotation="selectedAnnId = $event"
            @select="selectStep(i)" @update-caption="onCaption(i, $event)" @update-view="onView(i, $event)" @update-annotations="onAnns(i, $event)"
            @select-annotation="onAnnSelect" @delete="onDelete(i)" @move="(d: -1 | 1) => onMove(i, d)" @duplicate="ed.duplicateStep(i)" @insert-after="selectedIndex = ed.addStep(i)"
            @remove-next="ed.mergeNext(i)" @replace-image="onReplaceImage(i, $event)" @recapture="onRecapture(i)" />
          </div>
          <div v-if="!guide.steps.length" class="empty-steps ms-card">
            <p>还没有步骤。可以回到网页用「开始录制」录一遍操作，或手动添加步骤：</p>
            <button class="ms-btn primary" @click="selectedIndex = ed.addStep()">＋ 添加手动步骤</button>
          </div>
          <button v-if="guide.steps.length" class="add-btn" @click="selectedIndex = ed.addStep()">＋ 在末尾添加步骤</button>
        </main>
      </div>

      <div v-if="showVersions" class="drawer-mask" @mousedown.self="showVersions = false">
        <aside class="drawer">
          <header><b>版本历史</b><span class="sp"></span><button class="ms-btn ghost icon sm" @click="showVersions = false">✕</button></header>
          <p class="ms-hint">编辑保存会自动留自动快照；手动版本与恢复前备份永久保留。</p>
          <div class="ms-row"><button class="ms-btn sm primary" @click="saveManualVersion">＋ 保存当前版本</button><button class="ms-btn sm" @click="pruneNow">按策略清理自动版本</button></div>
          <ul class="vlist">
            <li v-for="v in versions" :key="v.id" class="vitem">
              <div class="vrow"><b>v{{ v.seq }}</b><span class="ms-badge" :class="v.reason === 'auto' ? 'gray' : v.reason === 'manual' ? '' : 'warn'">{{ reasonLabel(v.reason) }}</span><span class="sp"></span><span class="vt">{{ new Date(v.createdAt).toLocaleString('zh-CN', { hour12: false }) }}</span></div>
              <div class="vl">{{ v.label || '（无说明）' }} · {{ v.snapshot.steps.length }} 步 · 标题：{{ v.snapshot.title }}</div>
              <div class="va"><button class="ms-btn sm" @click="versionPreview = v">预览</button><button class="ms-btn sm primary" @click="doRestore(v)">恢复到此版本</button><button v-if="v.reason === 'manual'" class="ms-btn sm danger" @click="deleteVer(v)">删除</button></div>
            </li>
            <li v-if="!versions.length" class="ms-hint">暂无版本</li>
          </ul>
        </aside>
      </div>

      <Modal v-if="versionPreview && ed" :title="`版本 v${versionPreview.seq} 预览（只读）`" width="760px" @close="versionPreview = null">
        <h2 class="pv-title">{{ versionPreview.snapshot.title }}</h2>
        <p class="ms-muted">{{ versionPreview.snapshot.description }}</p>
        <ol class="pv-steps"><li v-for="(s, i) in versionPreview.snapshot.steps" :key="s.id"><b>{{ i + 1 }}.</b> {{ plain(s.caption) }}<div v-if="s.note" class="pv-note">备注：{{ s.note }}</div></li></ol>
        <template #foot><button class="ms-btn" @click="versionPreview = null">关闭</button><button class="ms-btn primary" @click="doRestore(versionPreview!)">恢复到此版本</button></template>
      </Modal>

      <div v-if="exportOpen" class="drawer-mask" @mousedown.self="exportOpen = false">
        <aside class="drawer wide">
          <header><b>导出（本地快照，不随文档自动更新）</b><span class="sp"></span><button class="ms-btn ghost icon sm" @click="exportOpen = false">✕</button></header>
          <p class="ms-hint">导出的文件只保存在你的电脑上，不经过任何服务器。</p>
          <div class="fmt-list">
            <button v-for="f in exportFormatOptions" :key="f.v" class="fmt" :class="{ on: exportFormat === f.v }" @click="exportFormat = f.v; exportError = ''">
              <span class="fmtic">{{ { html: '5', docx: 'W', markdown: 'M↓', pdf: 'PDF' }[f.v] }}</span>
              <span class="fmtx"><b>{{ f.label }}</b><small>{{ f.hint }}</small></span>
            </button>
          </div>
          <div class="exp-opts">
            <label class="chk"><input v-model="exp.includeNotes" type="checkbox"> 包含备注</label>
            <label class="chk" v-if="exportFormat !== 'pdf'"><input v-model="exp.includeCover" type="checkbox"> 包含封面与标题</label>
            <label class="chk" v-if="exportFormat !== 'pdf'"><input v-model="exp.showNumbers" type="checkbox"> 在图片上叠加步骤序号</label>
            <label class="chk" v-if="exportFormat !== 'pdf'"><input v-model="exp.preserveOriginalImages" type="checkbox"> 保留原图 PNG（不压缩，文件更大）</label>
          </div>
          <div v-if="exportProgress" class="progress-panel">
            <div class="pg-head">
              <b>{{ stageLabel(exportProgress.stage, exportProgress.subStage) }}</b>
              <span>{{ exportProgress.done }}/{{ exportProgress.total }} 步</span>
              <span>{{ exportProgress.percent }}%</span>
            </div>
            <div class="pg-bar"><div class="pg-fill" :style="{ width: exportProgress.percent + '%' }"></div></div>
            <div class="pg-meta">
              <span>已用 {{ fmtDuration(exportProgress.elapsedMs) }}</span>
              <span>预计剩余 {{ exportProgress.etaMs === null ? '—' : fmtDuration(exportProgress.etaMs) }}</span>
              <span v-if="exportProgress.fallbackCount" class="pg-warn">Worker 回退 {{ exportProgress.fallbackCount }} 次</span>
            </div>
            <div class="pg-workers">
              <span v-for="w in exportProgress.workers" :key="w.id" class="pg-worker" :class="w.status">
                W{{ w.id }} {{ workerStatusLabel(w.status) }}<template v-if="w.stepIndex"> · 第{{ w.stepIndex }}步</template>
              </span>
            </div>
            <div class="pg-detail">{{ exportProgress.message }}</div>
            <div v-if="exportProgress.currentItem" class="pg-current">当前：{{ exportProgress.currentItem }}</div>
            <ul v-if="exportProgress.recent.length" class="pg-recent">
              <li v-for="(r, ri) in exportProgress.recent.slice(0, 5)" :key="r.at + '-' + ri">
                <span class="pg-idx">#{{ r.index }}</span><span>{{ r.detail }}</span>
              </li>
            </ul>
          </div>
          <div v-if="exportError" class="exp-err">导出失败：{{ exportError }}</div>
          <div class="exp-btns">
            <button class="ms-btn" :disabled="exporting || exportFormat === 'pdf'" @click="previewInTab">预览</button>
            <button class="ms-btn primary" :disabled="exporting" @click="doExport">{{ exporting ? '生成中…' : exportFormat === 'pdf' ? '一键下载 PDF' : '导出到本地' }}</button>
          </div>
          <p class="ms-hint">PDF 由扩展页面直接生成并下载，不弹系统打印框；生成瞬间 Chrome 顶部可能短暂显示"已开始调试此浏览器"，完成后立即消失。</p>
        </aside>
      </div>

      <Modal v-if="dialog === 'move'" title="移动到文件夹" @close="dialog = null">
        <select class="ms-select" v-model="folderId"><option value="">未分类</option><option v-for="f in folders" :key="f.id" :value="f.id">{{ f.name }}</option></select>
        <template #foot><button class="ms-btn" @click="dialog = null">取消</button><button class="ms-btn primary" @click="applyMove">移动</button></template>
      </Modal>
      <Modal v-if="dialog === 'page'" title="添加到页面（Add to Page）" @close="dialog = null">
        <p class="ms-hint" style="margin-bottom:8px">选择已有页面，或留空新建一个页面（会弹出输入名称）。</p>
        <select class="ms-select" v-model="dialogValue"><option value="">＋ 新建页面…</option><option v-for="p in pages" :key="p.id" :value="p.id">{{ p.title }}</option></select>
        <template #foot><button class="ms-btn" @click="dialog = null">取消</button><button class="ms-btn primary" @click="applyAddToPage">添加</button></template>
      </Modal>
      <Modal v-if="dialog === 'delete'" title="删除指南" @close="dialog = null">
        <p>「{{ guide.title }}」将移入回收站，可在指南库的回收站中恢复。</p>
        <template #foot><button class="ms-btn" @click="dialog = null">取消</button><button class="ms-btn danger" @click="doDelete">移入回收站</button></template>
      </Modal>

      <div v-if="toast" class="ms-toast">{{ toast }}</div>
    </template>
    <div v-else class="loading">正在加载…</div>
  </div>
</template>

<style scoped>
.editor-page { min-height: 100vh; background: var(--ms-bg); padding-bottom: 80px; }
.topbar { position: sticky; top: 0; z-index: 50; display: flex; align-items: center; gap: 8px; height: 56px; padding: 0 16px; background: rgba(255, 255, 255, .95); backdrop-filter: blur(8px); border-bottom: 1px solid var(--ms-border); }
.title-input { width: min(360px, 34vw); height: 34px; padding: 0 10px; border: 1px solid transparent; border-radius: 8px; font-weight: 700; font-size: 15px; background: transparent; outline: none; }
.title-input:hover { border-color: var(--ms-border); }
.title-input:focus { border-color: var(--ms-accent); background: #fff; box-shadow: 0 0 0 3px rgba(43, 92, 255, .15); }
.save-state { font-size: 12px; color: var(--ms-text-3); white-space: nowrap; }
.save-state.err { color: var(--ms-danger); }
.sp { flex: 1; }
.menu-wrap { position: relative; }
.menu { position: absolute; right: 0; top: 38px; width: 210px; background: #fff; border-radius: 12px; box-shadow: 0 12px 40px rgba(15, 23, 42, .2); border: 1px solid var(--ms-border); padding: 6px; z-index: 80; }
.menu button { display: block; width: 100%; text-align: left; padding: 8px 10px; border: 0; background: transparent; border-radius: 8px; font-weight: 500; }
.menu button:hover { background: #f3f4f6; }
.menu button.danger { color: #be123c; }
.menu .sep { height: 1px; background: var(--ms-border); margin: 4px 0; }
.layout { display: flex; gap: 20px; max-width: 1280px; margin: 0 auto; padding: 20px 20px 0; align-items: flex-start; }
.left { width: 270px; flex: none; position: sticky; top: 76px; display: flex; flex-direction: column; gap: 12px; max-height: calc(100vh - 96px); overflow: auto; padding-bottom: 8px; }
.block { padding: 14px; display: flex; flex-direction: column; gap: 8px; }
.block h3 { font-size: 14px; margin-bottom: 2px; }
.block label { font-size: 12px; color: var(--ms-text-2); font-weight: 600; margin-top: 2px; }
.block .chk { display: flex; align-items: center; gap: 6px; font-weight: 500; }
.meta-row { display: flex; justify-content: space-between; color: var(--ms-text-3); font-size: 12px; margin-top: 2px; }
.colors { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.sw { width: 22px; height: 22px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px var(--ms-border); }
.sw.on { box-shadow: 0 0 0 2px var(--ms-accent); }
.file-btn { display: inline-flex; align-items: center; justify-content: center; height: 32px; border-radius: 8px; border: 1px solid var(--ms-border); background: #fff; font-weight: 600; font-size: 13px; cursor: pointer; color: var(--ms-text); }
.file-btn:hover { background: #f3f4f6; }
.tools { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.tool { display: flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px; border-radius: 8px; border: 1px solid var(--ms-border); background: #fff; font-weight: 600; font-size: 13px; }
.tool .ic { width: 20px; text-align: center; color: var(--ms-accent); }
.tool:hover { background: #f3f4f6; }
.tool.on { background: var(--ms-accent); border-color: var(--ms-accent); color: #fff; }
.tool.on .ic { color: #fff; }
.api-list { display: flex; flex-direction: column; gap: 8px; }
.api-item { border: 1px solid var(--ms-border); border-radius: 8px; padding: 8px; background: #f9fafb; font-size: 12px; }
.api-head { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.api-method { background: #111827; color: #fff; font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 4px; }
.api-url { font-family: Consolas, Menlo, monospace; color: #1f2937; word-break: break-all; }
.api-status { color: #6b7280; margin-top: 2px; }
.api-sec { color: #6b7280; font-weight: 700; margin: 6px 0 2px; }
.api-p { font-family: Consolas, Menlo, monospace; color: #374151; word-break: break-all; }
.api-p i { color: #6b7280; font-style: normal; }
.api-p b { color: #111827; font-weight: 600; }
.hint-break { font-size: 12px; color: var(--ms-text-2); word-break: break-all; background: #f9fafb; padding: 6px 8px; border-radius: 6px; }
.steps-col { flex: 1; min-width: 0; max-width: 860px; }
.step-wrap { position: relative; }
.step-wrap.dragging { opacity: .45; }
.step-wrap.drag-over .step-card { border-color: var(--ms-accent); box-shadow: 0 0 0 3px rgba(43, 92, 255, .18); }
.drag-handle { position: absolute; left: -30px; top: 16px; width: 24px; height: 30px; border: 0; background: transparent; color: #cbd5e1; font-size: 15px; cursor: grab; line-height: 1; border-radius: 6px; }
.drag-handle:hover { color: var(--ms-accent); background: #eef2ff; }
.drag-handle:active { cursor: grabbing; }
.intro { text-align: center; margin: 6px 0 22px; }
.intro h1 { font-size: 30px; color: #111827; margin-bottom: 6px; }
.intro .desc { color: var(--ms-text-2); margin: 0; white-space: pre-wrap; }
.intro .desc.placeholder { color: var(--ms-text-3); font-style: italic; }
.add-btn { width: 100%; height: 44px; border-radius: 12px; border: 2px dashed #c7d2fe; background: rgba(43, 92, 255, .04); color: var(--ms-accent); font-weight: 700; }
.add-btn:hover { background: rgba(43, 92, 255, .09); }
.empty-steps { padding: 30px 20px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 12px; color: var(--ms-text-2); }
.drawer-mask { position: fixed; inset: 0; background: rgba(15, 23, 42, .35); z-index: 150; display: flex; justify-content: flex-end; }
.drawer { width: 400px; max-width: 96vw; height: 100%; background: #fff; box-shadow: -12px 0 40px rgba(15, 23, 42, .2); padding: 16px 18px; overflow: auto; display: flex; flex-direction: column; gap: 10px; }
.drawer.wide { width: 460px; }
.drawer header { display: flex; align-items: center; gap: 8px; font-size: 15px; }
.vlist { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 10px; }
.vitem { border: 1px solid var(--ms-border); border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.vrow { display: flex; align-items: center; gap: 6px; }
.vt { color: var(--ms-text-3); font-size: 12px; }
.vl { color: var(--ms-text-2); font-size: 12px; }
.va { display: flex; gap: 6px; flex-wrap: wrap; }
.pv-title { font-size: 20px; margin-bottom: 6px; }
.pv-steps { padding-left: 20px; display: flex; flex-direction: column; gap: 6px; margin: 12px 0 0; }
.pv-note { color: #92400e; font-size: 12px; }
.fmt-list { display: flex; flex-direction: column; gap: 8px; }
.fmt { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 1.5px solid var(--ms-border); border-radius: 10px; background: #fff; text-align: left; }
.fmt:hover { background: #f9fafb; }
.fmt.on { border-color: var(--ms-accent); background: #eef2ff; }
.fmtic { width: 38px; height: 38px; border-radius: 8px; background: #e5e7eb; display: inline-flex; align-items: center; justify-content: center; font-weight: 800; font-size: 13px; color: #374151; flex: none; }
.fmt.on .fmtic { background: var(--ms-accent); color: #fff; }
.fmtx { display: flex; flex-direction: column; }
.fmtx b { font-size: 14px; }
.fmtx small { color: var(--ms-text-2); font-size: 12px; }
.exp-opts { display: flex; flex-direction: column; gap: 6px; padding: 4px 2px; }
.chk { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.exp-btns { display: flex; gap: 8px; }
.exp-btns .ms-btn { flex: 1; height: 40px; }
.progress { color: var(--ms-accent); font-size: 12px; }
.progress-panel { border: 1px solid var(--ms-border); border-radius: 10px; padding: 10px 12px; background: #f8fafc; font-size: 12px; display: flex; flex-direction: column; gap: 6px; }
.pg-head { display: flex; align-items: center; gap: 8px; color: var(--ms-accent); }
.pg-head span { margin-left: auto; color: var(--ms-text-2); }
.pg-head span + span { margin-left: 0; }
.pg-bar { height: 6px; border-radius: 3px; background: #e2e8f0; overflow: hidden; }
.pg-fill { height: 100%; background: var(--ms-accent); transition: width .2s; }
.pg-meta { display: flex; gap: 12px; color: var(--ms-text-3); font-size: 11px; }
.pg-warn { color: var(--ms-danger); font-weight: 700; }
.pg-workers { display: flex; flex-wrap: wrap; gap: 4px; }
.pg-worker { padding: 2px 6px; border-radius: 5px; background: #eef2ff; color: #475569; font-size: 11px; }
.pg-worker.baking { background: #dbeafe; color: #1d4ed8; font-weight: 600; }
.pg-worker.fallback, .pg-worker.error { background: #fee2e2; color: #b91c1c; }
.pg-detail { color: var(--ms-text-2); font-size: 11px; }
.pg-current { color: var(--ms-text-3); font-size: 11px; }
.pg-recent { list-style: none; margin: 2px 0 0; padding: 0; display: flex; flex-direction: column; gap: 2px; max-height: 96px; overflow: auto; }
.pg-recent li { display: flex; gap: 6px; color: var(--ms-text-3); font-size: 11px; }
.pg-idx { color: var(--ms-accent); font-weight: 700; flex: none; }
.exp-err { color: var(--ms-danger); font-size: 12px; white-space: pre-wrap; word-break: break-all; }
.err-box { max-width: 480px; margin: 80px auto; padding: 24px; text-align: center; display: flex; flex-direction: column; gap: 10px; align-items: center; }
.loading { text-align: center; padding: 80px; color: var(--ms-text-3); }
@media (max-width: 980px) { .left { display: none; } }
</style>

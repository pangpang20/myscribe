<script setup lang="ts">
/** 指南库：指南卡片/搜索/排序/收藏/文件夹/回收站/页面 Pages/设置 */
import { ref, computed, onMounted } from 'vue';
import { listGuides, patchGuide, duplicateGuide, softDeleteGuide, restoreGuide, purgeGuide, listFolders, createFolder, deleteFolder } from '@/storage/guides';
import { listPages, createPage, updatePage, deletePage, addGuideToPage, removeGuideFromPage, reorderPageGuides } from '@/storage/pages';
import { collectGarbage } from '@/storage/gc';
import { exportBackup, importBackup } from '@/storage/backup';
import { getSettings, saveSettings, DEFAULT_SETTINGS, type AppSettings } from '@/storage/settings';
import { getDB } from '@/storage/db';
import { cleanupNoiseApiRecords, hasApiCleanupFlag } from '@/storage/apiCleanup';
import { downloadBlob, extUrl, nowLabel, openTab } from '@/ui/api';
import Modal from '@/ui/Modal.vue';
import type { Folder, Guide, GuidePage } from '@/core/types';

const guides = ref<Guide[]>([]);
const allGuides = ref<Guide[]>([]);
const folders = ref<Folder[]>([]);
const pages = ref<GuidePage[]>([]);
const view = ref<'all' | 'favorite' | 'trash' | 'pages' | 'settings'>('all');
const folderFilter = ref<string | null>(null);
const query = ref('');
const sortBy = ref<'updated' | 'title'>('updated');
const toast = ref('');
const newFolderName = ref('');
const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS });
const importMode = ref<'merge' | 'replace'>('merge');
const importMsg = ref('');

function flash(t: string) { toast.value = t; setTimeout(() => { if (toast.value === t) toast.value = ''; }, 2400); }
const activeGuides = computed(() => allGuides.value.filter((g) => !g.deletedAt));
const trashed = computed(() => allGuides.value.filter((g) => g.deletedAt));
const filtered = computed(() => {
  let list = view.value === 'favorite' ? activeGuides.value.filter((g) => g.favorite) : activeGuides.value;
  if (folderFilter.value === '__none__') list = list.filter((g) => !g.folderId);
  else if (folderFilter.value) list = list.filter((g) => g.folderId === folderFilter.value);
  const q = query.value.trim().toLowerCase();
  if (q) list = list.filter((g) => g.title.toLowerCase().includes(q) || g.description.toLowerCase().includes(q));
  return [...list].sort((a, b) => (sortBy.value === 'title' ? a.title.localeCompare(b.title, 'zh-CN') : b.updatedAt - a.updatedAt));
});

async function loadAll() {
  // 一次性迁移：清理历史指南中误录的本机大模型工具用量 API（默认规则上线前的数据）
  try {
    if (!(await hasApiCleanupFlag())) {
      const r = await cleanupNoiseApiRecords();
      if (r.removed) flash(`已清理 ${r.removed} 条本机工具噪声 API 记录`);
    }
  } catch (e) { console.warn('[myscribe] api cleanup failed', String(e)); }
  allGuides.value = await listGuides({ includeDeleted: true });
  guides.value = allGuides.value.filter((g) => !g.deletedAt);
  folders.value = await listFolders();
  pages.value = await listPages();
  settings.value = await getSettings();
}
onMounted(loadAll);

async function openGuide(g: Guide) { await openTab(extUrl('editor.html?id=' + encodeURIComponent(g.id))); }
async function openReverse() { await openTab(extUrl('reverse.html')); }
async function toggleFav(g: Guide) { await patchGuide(g.id, { favorite: !g.favorite }); await loadAll(); }
async function dup(g: Guide) { const c = await duplicateGuide(g.id); await loadAll(); if (c) flash('已创建副本：' + c.title); }
async function move(g: Guide, ev: Event) {
  const v = (ev.target as HTMLSelectElement).value;
  await patchGuide(g.id, { folderId: v || null }); await loadAll(); flash('已移动');
}
async function trash(g: Guide) { await softDeleteGuide(g.id); await loadAll(); flash('已移入回收站'); }
async function restore(g: Guide) { await restoreGuide(g.id); await loadAll(); flash('已恢复'); }
async function purge(g: Guide) {
  if (!confirm(`彻底删除「${g.title}」及其所有版本？此操作不可恢复。`)) return;
  await purgeGuide(g.id); await collectGarbage(); await loadAll(); flash('已彻底删除');
}
async function addFolder() {
  const n = newFolderName.value.trim(); if (!n) return;
  await createFolder(n); newFolderName.value = ''; await loadAll();
}
async function delFolder(f: Folder) { if (!confirm(`删除文件夹「${f.name}」？其中的指南会回到「未分类」。`)) return; await deleteFolder(f.id); if (folderFilter.value === f.id) folderFilter.value = null; await loadAll(); }

// ---------- Pages ----------
const pageModal = ref<GuidePage | 'new' | null>(null);
const pageTitle = ref('');
const pageDesc = ref('');
const pagePickGuide = ref('');
async function savePage() {
  if (pageModal.value === 'new') { await createPage(pageTitle.value || '未命名页面', pageDesc.value); }
  else if (pageModal.value) { await updatePage(pageModal.value.id, { title: pageTitle.value, description: pageDesc.value }); }
  pageModal.value = null; await loadAll();
}
function openNewPage() { pageTitle.value = ''; pageDesc.value = ''; pageModal.value = 'new'; }
function openEditPage(p: GuidePage) { pageTitle.value = p.title; pageDesc.value = p.description; pageModal.value = p; }
async function pageAdd(p: GuidePage) { if (!pagePickGuide.value) return; await addGuideToPage(pagePickGuide.value, p.id); pagePickGuide.value = ''; await loadAll(); }
async function pageRemove(p: GuidePage, gid: string) { await removeGuideFromPage(p.id, gid); await loadAll(); }
async function pageMove(p: GuidePage, idx: number, d: -1 | 1) {
  const ids = [...p.guideIds]; const j = idx + d; if (j < 0 || j >= ids.length) return;
  [ids[idx], ids[j]] = [ids[j], ids[idx]]; await reorderPageGuides(p.id, ids); await loadAll();
}
async function pageDelete(p: GuidePage) { if (!confirm(`删除页面「${p.title}」？不会删除其中的指南。`)) return; await deletePage(p.id); await loadAll(); }
async function exportPage(p: GuidePage, kind: 'html' | 'pdf') {
  const u = new URL(extUrl('export.html'));
  u.searchParams.set('type', 'page'); u.searchParams.set('id', p.id); u.searchParams.set('mode', kind === 'pdf' ? 'pdf' : 'html');
  await chrome.tabs.create({ url: u.toString(), active: true });
}
function guideTitle(gid: string) { return allGuides.value.find((g) => g.id === gid)?.title ?? '（指南已删除）'; }

// ---------- 设置与数据 ----------
const usageInfo = ref({ usage: 0, quota: 0, guides: 0, blobs: 0, versions: 0 });
async function loadSettingsView() {
  settings.value = await getSettings();
  const db = getDB();
  const info = { usage: 0, quota: 0, guides: activeGuides.value.length, blobs: await db.blobs.count(), versions: await db.versions.count() };
  try { const est = await navigator.storage?.estimate?.(); if (est) { info.usage = est.usage ?? 0; info.quota = est.quota ?? 0; } } catch { /* ignore */ }
  usageInfo.value = info;
}
function setView(v: typeof view.value) { view.value = v; if (v !== "trash") folderFilter.value = null; if (v === "settings") void loadSettingsView(); }
async function persistSettings() { settings.value = await saveSettings(settings.value); flash("设置已保存"); }
async function doBackup() {
  const blob = await exportBackup();
  const d = new Date(); const p = (n: number) => String(n).padStart(2, "0");
  downloadBlob(blob, "myscribe-backup-" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + ".zip");
}
async function onImportFile(ev: Event) {
  const f = (ev.target as HTMLInputElement).files?.[0]; (ev.target as HTMLInputElement).value = "";
  if (!f) return;
  if (importMode.value === "replace" && !confirm("替换导入会清空当前所有指南、版本与图片，且不可恢复。继续？")) return;
  try {
    const r = await importBackup(f, importMode.value, () => Math.random().toString(36).slice(2, 14));
    importMsg.value = "导入完成：" + r.guides + " 篇指南、" + r.blobs + " 张图片";
    await loadAll();
  } catch (e) { importMsg.value = "导入失败：" + String(e); }
}
function fmtBytes(n: number) { return n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`; }
const newTitle = ref('');
async function createBlank() {
  const { createGuide } = await import('@/storage/guides');
  const g = await createGuide({ title: newTitle.value.trim() || '未命名指南' });
  newTitle.value = ''; await openGuide(g);
}

</script>
<template>
  <div class="lib">
    <aside class="side">
      <div class="brand"><img src="/icon/48.png" alt="" width="28" height="28"><b>MyScribe</b></div>
      <nav class="nav">
        <button :class="{ on: view === 'all' }" @click="setView('all'); folderFilter = null">📚 全部指南 <span class="cnt">{{ activeGuides.length }}</span></button>
        <button :class="{ on: view === 'favorite' }" @click="setView('favorite')">★ 收藏 <span class="cnt">{{ activeGuides.filter((g) => g.favorite).length }}</span></button>
        <button :class="{ on: view === 'pages' }" @click="setView('pages')">🗂 页面 Pages <span class="cnt">{{ pages.length }}</span></button>
        <button :class="{ on: view === 'trash' }" @click="setView('trash')">🗑 回收站 <span class="cnt">{{ trashed.length }}</span></button>
        <button :class="{ on: view === 'settings' }" @click="setView('settings')">⚙ 设置与数据</button>
        <button @click="openReverse">🔎 逆向分析</button>
      </nav>
      <div class="sec">
        <div class="sec-h">文件夹</div>
        <button class="fitem" :class="{ on: view === 'all' && folderFilter === '__none__' }" @click="setView('all'); folderFilter = '__none__'">未分类</button>
        <div v-for="f in folders" :key="f.id" class="frow">
          <button class="fitem" :class="{ on: view === 'all' && folderFilter === f.id }" @click="setView('all'); folderFilter = f.id">📁 {{ f.name }}</button>
          <button class="x" title="删除文件夹" @click="delFolder(f)">✕</button>
        </div>
        <div class="addf"><input class="ms-input sm" v-model="newFolderName" placeholder="新文件夹名称" @keydown.enter="addFolder"><button class="ms-btn sm" @click="addFolder">＋</button></div>
      </div>
      <div class="foot-note">本地存储 · 不联网 · 不需要账号</div>
    </aside>

    <main class="main">
      <template v-if="view !== 'pages' && view !== 'settings'">
        <header class="top">
          <h1>{{ view === 'favorite' ? '收藏' : view === 'trash' ? '回收站' : (folderFilter === '__none__' ? '未分类' : folderFilter ? (folders.find((f) => f.id === folderFilter)?.name ?? '文件夹') : '全部指南') }}</h1>
          <span class="sp"></span>
          <template v-if="view !== 'trash'">
            <input class="ms-input search" v-model="query" placeholder="搜索标题或描述…">
            <select class="ms-select sort" v-model="sortBy"><option value="updated">最近修改</option><option value="title">名称</option></select>
            <button class="ms-btn sm" @click="createBlank">＋ 新建空白指南</button>
            <button class="ms-btn sm" @click="openReverse">🔎 逆向分析</button>
          </template>
        </header>

        <div v-if="view === 'trash'" class="trash-list">
          <div v-for="g in trashed" :key="g.id" class="trash-item ms-card">
            <div><b>{{ g.title }}</b><div class="ms-hint">{{ g.steps.length }} 步 · 删除于 {{ g.deletedAt ? nowLabel(g.deletedAt) : '' }}</div></div>
            <span class="sp"></span>
            <button class="ms-btn sm" @click="restore(g)">恢复</button>
            <button class="ms-btn sm danger" @click="purge(g)">彻底删除</button>
          </div>
          <div v-if="!trashed.length" class="empty">回收站是空的。<br>删除的指南会先来到这里，可以随时恢复。</div>
        </div>

        <div v-else class="grid">
          <article v-for="g in filtered" :key="g.id" class="card ms-card">
            <div class="cover" @click="openGuide(g)">
              <span class="steps-badge">{{ g.steps.length }} 步</span>
              <span v-if="g.favorite" class="star">★</span>
              <div class="ph">{{ (g.title || '未').slice(0, 1) }}</div>
            </div>
            <div class="info">
              <div class="title-row"><b class="t" :title="g.title" @click="openGuide(g)">{{ g.title }}</b><button class="ms-btn ghost icon sm" :title="g.favorite ? '取消收藏' : '收藏'" @click="toggleFav(g)">{{ g.favorite ? '★' : '☆' }}</button></div>
              <div class="hint">{{ g.steps.length }} 步 · 更新于 {{ nowLabel(g.updatedAt) }}</div>
              <div class="row">
                <button class="ms-btn sm primary" @click="openGuide(g)">编辑</button>
                <button class="ms-btn sm" @click="dup(g)">复制</button>
                <button class="ms-btn sm" @click="trash(g)">删除</button>
                <span class="sp"></span>
                <select class="ms-select mini" title="移动到文件夹" :value="g.folderId ?? ''" @change="move(g, $event)">
                  <option value="">未分类</option><option v-for="f in folders" :key="f.id" :value="f.id">{{ f.name }}</option>
                </select>
              </div>
            </div>
          </article>
          <div v-if="!filtered.length" class="empty">
            <p>还没有指南。点击浏览器工具栏里的 MyScribe 图标 →「开始录制」，在网页上操作一遍即可生成；也可以新建空白指南手动编写。</p>
          </div>
        </div>
      </template>

      <!-- 页面 Pages -->
      <template v-else-if="view === 'pages'">
        <header class="top"><h1>页面 Pages</h1><span class="ms-hint">把多篇指南编成一个合集页（对标 Add to Page），可本地导出合集 HTML / PDF</span><span class="sp"></span><button class="ms-btn primary sm" @click="openNewPage">＋ 新建页面</button></header>
        <div class="pages">
          <div v-for="p in pages" :key="p.id" class="page-card ms-card">
            <div class="p-head"><div><b class="pt" @click="openEditPage(p)">{{ p.title }}</b><span class="ms-hint" style="margin-left:8px">{{ p.guideIds.length }} 篇指南</span><div v-if="p.description" class="ms-muted small">{{ p.description }}</div></div><span class="sp"></span><button class="ms-btn sm" @click="exportPage(p, 'html')">导出合集 HTML</button><button class="ms-btn sm primary" @click="exportPage(p, 'pdf')">导出合集 PDF</button><button class="ms-btn sm danger" @click="pageDelete(p)">删除</button></div>
            <ol class="p-list">
              <li v-for="(gid, i) in p.guideIds" :key="gid">
                <span class="ord">{{ i + 1 }}</span><span class="gt" @click="openGuide({ id: gid } as Guide)">{{ guideTitle(gid) }}</span>
                <button class="ms-btn ghost icon sm" title="上移" @click="pageMove(p, i, -1)">↑</button>
                <button class="ms-btn ghost icon sm" title="下移" @click="pageMove(p, i, 1)">↓</button>
                <button class="ms-btn ghost icon sm" title="移除" @click="pageRemove(p, gid)">✕</button>
              </li>
              <li v-if="!p.guideIds.length" class="ms-hint">还没有指南，请在下方添加。</li>
            </ol>
            <div class="addg"><select class="ms-select" v-model="pagePickGuide"><option value="">选择要添加的指南…</option><option v-for="g in activeGuides" :key="g.id" :value="g.id">{{ g.title }}（{{ g.steps.length }} 步）</option></select><button class="ms-btn sm" :disabled="!pagePickGuide" @click="pageAdd(p)">添加</button></div>
          </div>
          <div v-if="!pages.length" class="empty">还没有页面。新建页面后，把多篇指南加进去组成一份完整手册。</div>
        </div>
      </template>

      <!-- 设置 -->
      <template v-else>
        <header class="top"><h1>设置与数据</h1></header>
        <div class="settings">
          <section class="ms-card s-block">
            <h3>录制</h3>
            <label class="chk"><input type="checkbox" v-model="settings.recordScroll"> 记录页面滚动步骤</label>
            <div class="field"><label>截图质量（{{ Math.round(settings.screenshotQuality * 100) }}%）</label><input type="range" min="0.5" max="0.95" step="0.05" v-model.number="settings.screenshotQuality"></div>
            <div class="field"><label>额外忽略的元素选择器（CSS，逗号分隔；元素加 data-myscribe-ignore 也会被忽略）</label><input class="ms-input" v-model="settings.ignoreSelectors" placeholder="例如 .ad-banner, #cookie-tip"></div>
          </section>
          <section class="ms-card s-block">
            <h3>API 请求信息采集</h3>
            <label class="chk"><input type="checkbox" v-model="settings.captureApi"> 录制时采集 API 请求信息</label>
            <p class="ms-hint">使用 <code>debugger</code> 权限常驻监听网络请求，可记录 Method、URL、Query/Payload 参数名与值、请求头与响应体，并显示在每步完整截图下方。Chrome 顶部会持续显示调试提示。</p>
            <label class="chk"><input type="checkbox" v-model="settings.keepSensitiveApiValues" :disabled="!settings.captureApi"> 保留敏感值原样（密码 / token 等不再脱敏）</label>
            <p class="ms-hint" style="color:#b45309">仅在自己本机使用、且确认导出文件不会外传时才建议开启。</p>
            <div class="field"><label>请求/响应体最大保留长度（字节）</label><input type="number" min="512" max="200000" step="512" class="ms-input" v-model.number="settings.maxApiBodyLength"></div>
            <label class="chk"><input type="checkbox" v-model="settings.apiFilterDefaultRules" :disabled="!settings.captureApi"> 启用默认噪声过滤（埋点 / 心跳 / 预取 / 静态资源 / OPTIONS / 本机大模型工具用量）</label>
            <div class="field"><label>自定义排除关键词（逗号或换行分隔，URL 包含即忽略）</label><textarea class="ms-textarea" rows="2" placeholder="/internal/, test.local" v-model="settings.apiExcludeKeywords"></textarea></div>
            <div class="field"><label>只记录包含这些关键词的 URL（逗号或换行分隔，留空=不限制）</label><textarea class="ms-textarea" rows="2" placeholder="/api/, /graphql" v-model="settings.apiIncludeKeywords"></textarea></div>
            <p class="ms-hint">白名单与黑名单同时存在时，黑名单优先。保存设置后重新开始录制生效。</p>
          </section>

          <section class="ms-card s-block">
            <h3>输入脱敏（密码永远不记录值和截图原文）</h3>
            <label class="chk"><input type="checkbox" v-model="settings.redact.phone"> 手机号</label>
            <label class="chk"><input type="checkbox" v-model="settings.redact.idCard"> 身份证号</label>
            <label class="chk"><input type="checkbox" v-model="settings.redact.bankCard"> 银行卡号</label>
            <p class="ms-hint">命中规则的输入：步骤文案只写「已脱敏」，截图对应输入框自动加模糊。</p>
          </section>
          <div><button class="ms-btn primary" @click="persistSettings">保存设置</button></div>
          <section class="ms-card s-block">
            <h3>本地数据</h3>
            <p class="ms-muted">指南 {{ usageInfo.guides }} 篇 · 版本快照 {{ usageInfo.versions }} 个 · 图片 {{ usageInfo.blobs }} 张 · 已用约 {{ fmtBytes(usageInfo.usage) }}<span v-if="usageInfo.quota"> / 配额约 {{ fmtBytes(usageInfo.quota) }}</span></p>
            <div class="row">
              <button class="ms-btn" @click="doBackup">导出全库备份 (.zip)</button>
              <span class="ms-hint">导入模式：</span>
              <select class="ms-select" style="width:auto" v-model="importMode"><option value="merge">合并为副本（不覆盖现有）</option><option value="replace">替换全部（清空后导入）</option></select>
              <label class="ms-btn">选择备份文件导入<input type="file" accept=".zip" hidden @change="onImportFile"></label>
            </div>
            <div v-if="importMsg" class="ms-muted">{{ importMsg }}</div>
            <p class="ms-hint">备份包含全部指南、版本、页面、文件夹与图片；所有数据只存在本机浏览器中，卸载扩展或清除扩展数据前请先备份。</p>
          </section>
        </div>
      </template>
    </main>

    <Modal v-if="pageModal" :title="pageModal === 'new' ? '新建页面' : '编辑页面'" @close="pageModal = null">
      <div class="ms-col">
        <input class="ms-input" v-model="pageTitle" placeholder="页面标题" maxlength="80">
        <textarea class="ms-textarea" v-model="pageDesc" rows="2" placeholder="描述（可选）"></textarea>
      </div>
      <template #foot><button class="ms-btn" @click="pageModal = null">取消</button><button class="ms-btn primary" @click="savePage">保存</button></template>
    </Modal>

    <div v-if="toast" class="ms-toast">{{ toast }}</div>
  </div>
</template>

<style scoped>
.lib { display: flex; min-height: 100vh; background: var(--ms-bg); }
.side { width: 232px; flex: none; background: #fff; border-right: 1px solid var(--ms-border); padding: 16px 12px; display: flex; flex-direction: column; gap: 14px; position: sticky; top: 0; height: 100vh; overflow: auto; }
.brand { display: flex; align-items: center; gap: 8px; font-size: 17px; padding: 2px 6px 8px; }
.nav { display: flex; flex-direction: column; gap: 2px; }
.nav button { display: flex; align-items: center; gap: 6px; width: 100%; height: 36px; padding: 0 10px; border: 0; background: transparent; border-radius: 9px; font-weight: 600; text-align: left; color: #374151; }
.nav button:hover { background: #f3f4f6; }
.nav button.on { background: var(--ms-accent-weak); color: var(--ms-accent); }
.nav .cnt { margin-left: auto; font-size: 12px; color: var(--ms-text-3); font-weight: 500; }
.sec { border-top: 1px solid var(--ms-border); padding-top: 12px; display: flex; flex-direction: column; gap: 4px; }
.sec-h { font-size: 12px; color: var(--ms-text-3); font-weight: 700; padding: 0 8px 4px; }
.frow { display: flex; align-items: center; }
.fitem { flex: 1; text-align: left; border: 0; background: transparent; height: 32px; padding: 0 10px; border-radius: 8px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fitem:hover { background: #f3f4f6; }
.fitem.on { background: var(--ms-accent-weak); color: var(--ms-accent); }
.frow .x { border: 0; background: transparent; color: var(--ms-text-3); width: 22px; height: 22px; border-radius: 6px; }
.frow .x:hover { background: #fee2e2; color: #b91c1c; }
.addf { display: flex; gap: 4px; margin-top: 4px; }
.addf .ms-input.sm { height: 30px; font-size: 12px; }
.foot-note { margin-top: auto; color: var(--ms-text-3); font-size: 11px; text-align: center; padding-top: 12px; }
.main { flex: 1; min-width: 0; padding: 20px 26px 60px; }
.top { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 18px; }
.top h1 { font-size: 22px; }
.sp { flex: 1; }
.search { width: 240px; }
.sort { width: auto; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 16px; }
.card { overflow: hidden; display: flex; flex-direction: column; }
.cover { position: relative; height: 136px; background: linear-gradient(135deg, #e0e7ff, #ede9fe 55%, #fce7f3); cursor: pointer; display: flex; align-items: center; justify-content: center; }
.ph { width: 56px; height: 56px; border-radius: 14px; background: rgba(255, 255, 255, .8); color: var(--ms-accent); font-size: 26px; font-weight: 800; display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 14px rgba(43, 92, 255, .18); }
.steps-badge { position: absolute; left: 10px; top: 10px; background: rgba(17, 24, 39, .72); color: #fff; font-size: 11px; padding: 2px 8px; border-radius: 999px; }
.star { position: absolute; right: 10px; top: 8px; color: #f59e0b; font-size: 18px; }
.info { padding: 12px 12px 12px; display: flex; flex-direction: column; gap: 4px; }
.title-row { display: flex; align-items: center; gap: 4px; }
.title-row .t { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; font-size: 15px; }
.title-row .t:hover { color: var(--ms-accent); }
.hint { color: var(--ms-text-3); font-size: 12px; }
.row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
.mini { width: auto; height: 28px; font-size: 12px; padding: 0 6px; max-width: 92px; }
.trash-list { display: flex; flex-direction: column; gap: 10px; }
.trash-item { display: flex; align-items: center; gap: 10px; padding: 12px 14px; }
.empty { grid-column: 1 / -1; text-align: center; color: var(--ms-text-2); padding: 50px 20px; background: #fff; border-radius: 14px; border: 1px dashed #d1d5db; line-height: 1.9; }
.pages { display: flex; flex-direction: column; gap: 14px; }
.page-card { padding: 16px 18px; display: flex; flex-direction: column; gap: 10px; }
.p-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pt { font-size: 17px; cursor: pointer; }
.pt:hover { color: var(--ms-accent); }
.p-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
.p-list li { display: flex; align-items: center; gap: 8px; padding: 6px 8px; background: #f9fafb; border-radius: 8px; }
.ord { width: 22px; height: 22px; border-radius: 50%; background: var(--ms-accent); color: #fff; font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; flex: none; }
.gt { flex: 1; font-weight: 600; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gt:hover { color: var(--ms-accent); }
.addg { display: flex; gap: 8px; }
.addg .ms-select { flex: 1; }
.settings { display: flex; flex-direction: column; gap: 14px; max-width: 760px; }
.s-block { padding: 16px 18px; display: flex; flex-direction: column; gap: 8px; }
.s-block h3 { font-size: 15px; }
.field { display: flex; flex-direction: column; gap: 4px; }
.field label { font-size: 12px; color: var(--ms-text-2); font-weight: 600; }
.chk { display: flex; align-items: center; gap: 6px; }
.small { font-size: 12px; }
</style>

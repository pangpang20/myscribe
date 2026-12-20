<script setup lang="ts">
/** 逆向分析：导入 MyScribe 导出物 → 证据索引 → 规则推断 → 本地导出需求设计文档 */
import { computed, onMounted, ref } from 'vue';
import { sanitizeFileName } from '@/export/model';
import { downloadBlob } from '@/ui/api';
import { parseReverseHtml } from '@/reverse/parseHtml';
import { parseReverseMarkdownZip, projectFromGuide } from '@/reverse/parseMarkdownZip';
import { getGuide } from '@/storage/guides';
import { inferReverse } from '@/reverse/infer';
import { renderReverseMarkdown, renderReverseHtml, renderEvidenceJson } from '@/reverse/render';
import type { ReverseProject } from '@/reverse/types';

const source = ref<'' | 'html' | 'zip'>('');
const fileName = ref('');
const error = ref('');
const busy = ref(false);
const project = ref<ReverseProject | null>(null);
const includeEvidenceIndex = ref(true);
const markdown = computed(() => project.value ? renderReverseMarkdown(project.value, { includeEvidenceIndex: includeEvidenceIndex.value }) : '');
const findingCount = computed(() => project.value?.findings.length ?? 0);
const questionCount = computed(() => project.value?.findings.filter((f) => f.section === 'question').length ?? 0);

onMounted(async () => {
  const id = new URLSearchParams(location.search).get('id');
  if (!id) return;
  try {
    const g = await getGuide(id);
    if (!g) { error.value = '当前指南不存在或已被删除'; return; }
    fileName.value = '当前指南：' + g.title;
    project.value = inferReverse(projectFromGuide(g));
  } catch (e) { error.value = '读取当前指南失败：' + String(e); }
});

async function pick(kind: 'html' | 'zip') {
  source.value = kind; error.value = ''; fileName.value = ''; project.value = null;
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = kind === 'html' ? '.html,text/html' : '.zip,application/zip';
  input.onchange = async () => {
    const f = input.files?.[0]; if (!f) return;
    busy.value = true;
    try {
      fileName.value = f.name;
      if (kind === 'html') project.value = inferReverse(parseReverseHtml(await f.text(), f.name));
      else project.value = inferReverse(await parseReverseMarkdownZip(await f.arrayBuffer(), f.name));
    } catch (e) { error.value = '解析失败：' + String(e); }
    finally { busy.value = false; }
  };
  input.click();
}
function goLibrary() { window.location.href = 'library.html'; }
function download(kind: 'md' | 'html' | 'json') {
  if (!project.value) return;
  const base = sanitizeFileName(project.value.title + '-逆向工程需求设计');
  if (kind === 'md') downloadBlob(new Blob([markdown.value], { type: 'text/markdown;charset=utf-8' }), base + '.md');
  else if (kind === 'html') downloadBlob(new Blob([renderReverseHtml(project.value, { includeEvidenceIndex: includeEvidenceIndex.value })], { type: 'text/html;charset=utf-8' }), base + '.html');
  else downloadBlob(new Blob([renderEvidenceJson(project.value)], { type: 'application/json;charset=utf-8' }), base + '-证据索引.json');
}
</script>
<template>
  <div class="page">
    <header class="top">
      <div><h1>逆向分析</h1><p>从 MyScribe 导出的 HTML / Markdown 生成可追溯的需求设计草稿。全程本地，不联网。</p></div>
      <button class="ms-btn" @click="goLibrary">← 返回指南库</button>
    </header>
    <section class="ms-card panel">
      <div class="row">
        <button class="ms-btn primary" :disabled="busy" @click="pick('html')">选择 HTML 导出</button>
        <button class="ms-btn" :disabled="busy" @click="pick('zip')">选择 Markdown zip</button>
        <span v-if="fileName" class="ms-muted">已选择：{{ fileName }}</span>
        <span class="sp"></span>
        <label class="chk"><input type="checkbox" v-model="includeEvidenceIndex"> 文档包含证据索引</label>
      </div>
      <div v-if="error" class="err">{{ error }}</div>
      <div v-if="busy" class="ms-hint">正在解析…</div>
    </section>
    <template v-if="project">
      <section class="ms-card panel">
        <div class="summary">
          <b>{{ project.title }}</b>
          <span>来源：{{ project.sourceType }}</span>
          <span>{{ project.steps.length }} 步</span>
          <span>{{ project.evidences.length }} 条证据</span>
          <span>{{ findingCount }} 条结论</span>
          <span class="warn">{{ questionCount }} 条待确认</span>
          <span class="sp"></span>
          <button class="ms-btn sm" @click="download('md')">导出 Markdown</button>
          <button class="ms-btn sm" @click="download('html')">导出 HTML</button>
          <button class="ms-btn sm" @click="download('json')">证据索引 JSON</button>
        </div>
      </section>
      <section class="ms-card panel preview"><pre>{{ markdown }}</pre></section>
    </template>
    <section v-else class="ms-card panel empty">请选择一份 MyScribe 导出的 HTML 或 Markdown zip 文件。</section>
  </div>
</template>
<style scoped>
.page { max-width: 1100px; margin: 0 auto; padding: 22px 20px 60px; }
.top { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 16px; }
.top h1 { font-size: 24px; margin: 0 0 4px; }
.top p { margin: 0; color: var(--ms-text-3); font-size: 13px; }
.panel { padding: 16px; margin-bottom: 14px; }
.row, .summary { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.sp { flex: 1; }
.err { margin-top: 10px; color: #b91c1c; }
.warn { color: #b45309; }
.preview pre { margin: 0; white-space: pre-wrap; word-break: break-word; font-family: Consolas, Menlo, monospace; font-size: 12px; line-height: 1.6; }
.empty { color: var(--ms-text-3); }
</style>

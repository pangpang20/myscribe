/**
 * PDF 渲染页（扩展页面，仅本地）：export.html?type=guide&id=<id>&mode=pdf|html
 *  - 读取指南 → 烘焙图片 → 生成与 HTML 导出完全一致的自包含文档 → 替换本页 DOM
 *  - mode=pdf：通知后台通过 chrome.debugger Page.printToPDF 直出 PDF 字节并下载（一键下载，不弹系统打印框）
 *  - 失败时保留页面顶部「打印 / 另存为 PDF」按钮作为兜底
 */
import { getGuide } from '@/storage/guides';
import { getPage } from '@/storage/pages';
import { DEFAULT_EXPORT_OPTIONS, type ExportOptions, type Guide } from '@/core/types';
import { prepareExport, exportGuideFile } from '@/export/pipeline';
import { renderHtmlDocumentParts } from '@/export/html';
import { planHtmlImages, createBrowserImageEncoder } from '@/export/imageParts';
import { blobToDataUrl } from '@/export/model';
import { sanitizeFileName, timestampSlug } from '@/export/model';
import { createExportProgress, formatDuration, type ExportStage } from '@/export/progress';

const log = (...a: unknown[]) => console.log('[myscribe][export]', ...a);
const params = new URLSearchParams(location.search);
const type = params.get('type') === 'page' ? 'page' : 'guide';
const id = params.get('id') || '';
const mode = params.get('mode') || 'pdf';
const optsParam = params.get('opts');
let opts: ExportOptions = { ...DEFAULT_EXPORT_OPTIONS };
if (optsParam) { try { opts = { ...opts, ...(JSON.parse(optsParam) as Partial<ExportOptions>) }; } catch { /* ignore */ } }

function qa<T extends HTMLElement = HTMLElement>(sel: string): T | null { return document.querySelector<T>(sel); }

async function main() {
  const root = qa('#root')!;
  root.textContent = '正在生成文档并处理截图…';
  let html = '';
  let fileName = '指南';
  let progressTimer: ReturnType<typeof setInterval> | null = null;
  const renderProgress = (p: ReturnType<ReturnType<typeof createExportProgress>['snapshot']>) => {
    const label = p.stage === 'encode'
      ? ({ images: '内联原图 PNG', document: '生成文档分段', blob: '创建文件对象', none: '生成文件', file: '准备下载' } as Record<string, string>)[p.subStage]
      : ({ prepare: '准备图片', bake: '多线程烘焙', write: '下载' } as Record<ExportStage, string>)[p.stage];
    const workers = p.workers.map((w) => `W${w.id} ${w.stepIndex ? '第' + w.stepIndex + '步' : '空闲'}`).join(' · ');
    root.innerHTML = `<div style="max-width:520px;margin:60px auto;font:14px system-ui,sans-serif;color:#1f2937">
      <h2 style="margin:0 0 12px">${label}（${p.done}/${p.total}，${p.percent}%）</h2>
      <div style="height:8px;background:#e2e8f0;border-radius:4px;overflow:hidden"><div style="height:100%;width:${p.percent}%;background:#2b5cff"></div></div>
      <p style="color:#4b5563">已用 ${formatDuration(p.elapsedMs)} · 预计剩余 ${p.etaMs === null ? '—' : formatDuration(p.etaMs)}${p.fallbackCount ? ' · Worker 回退 ' + p.fallbackCount + ' 次' : ''}</p>
      <p style="color:#6b7280;font-size:12px">${workers}</p>
      <p style="color:#374151">${escapeHtml(p.message)}</p>
      ${p.currentItem ? `<p style="color:#6b7280;font-size:12px">当前：${escapeHtml(p.currentItem)}</p>` : ''}
    </div>`;
  };
  const progress = createExportProgress({ concurrency: 4 });
  try {
    if (type === 'guide') {
      const g = await getGuide(id);
      if (!g) throw new Error('指南不存在或已被删除');
      fileName = sanitizeFileName(g.title);
      progress.setStage('bake', '多线程烘焙步骤截图…', g.steps.length);
      progressTimer = setInterval(() => renderProgress(progress.snapshot()), 250);
      renderProgress(progress.snapshot());
      const { model } = await prepareExport(g, opts, (i, total) => {
        // 高频步骤回调只更新内部状态；DOM 由 250ms 定时器统一刷新
        progress.onStepDone(i, total);
      }, progress);
      if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
      progress.setStage('encode', opts.preserveOriginalImages !== false ? '内联原图 PNG 并生成自包含文档…' : '压缩图片并生成自包含文档…');
      renderProgress(progress.snapshot());
      const plan = await planHtmlImages(
        { coverBlob: model.coverBlob, coverExt: model.coverExt, steps: model.steps },
        { encode: createBrowserImageEncoder(), toDataUrl: blobToDataUrl },
        { log, preserveOriginal: opts.preserveOriginalImages !== false },
      );
      const omitFull = plan.omittedFullCount > 0;
      const { prefix, parts, suffix } = renderHtmlDocumentParts(model, plan.images, omitFull);
      // 分块写入 document，避免一次性 document.write 数百 MB 字符串导致 RangeError / 崩溃
      document.open();
      document.write(prefix);
      for (const part of parts) document.write(part);
      document.write(suffix);
      document.close();
      document.title = fileName;
      log('document ready', fileName, 'mode=', mode, 'images=', plan.images.size, 'omittedFull=', plan.omittedFullCount);
      await afterDocumentReady(fileName, mode);
      return;
    } else {
      const p = await getPage(id);
      if (!p) throw new Error('页面不存在');
      fileName = sanitizeFileName(p.title);
      const cards: string[] = [];
      for (const gid of p.guideIds) {
        const g = await getGuide(gid);
        if (!g) continue;
        const { model } = await prepareExport(g, opts);
        const plan = await planHtmlImages(
          { coverBlob: model.coverBlob, coverExt: model.coverExt, steps: model.steps },
          { encode: createBrowserImageEncoder(), toDataUrl: blobToDataUrl },
          { log, preserveOriginal: opts.preserveOriginalImages !== false },
        );
        const { prefix, parts, suffix } = renderHtmlDocumentParts(model, plan.images, plan.omittedFullCount > 0);
        const m = /<body[^>]*>([\s\S]*)<\/body>/.exec(prefix + parts.join('') + suffix);
        const css = /<style>([\s\S]*?)<\/style>/.exec(prefix)?.[1] ?? '';
        cards.push(`<style>${css.replace(/body\{[^}]*\}/, '')}</style>${m ? m[1] : ''}`);
      }
      const title = escapeHtml(p.title);
      html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title><style>body{background:#fff;color:#111827}${''}</style></head><body><h1 style="font-size:28px;margin:0 0 6px">${title}</h1><p style="color:#4b5563;margin:0 0 18px">${escapeHtml(p.description || '')}</p>${cards.map((c) => `<div class="page-part" style="break-after:page;page-break-after:always">${c}</div>`).join('')}</body></html>`;
    }
  } catch (e) {
    if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
    root.innerHTML = `<h2 style="color:#be123c">生成失败</h2><pre style="white-space:pre-wrap">${escapeHtml(String(e))}</pre>`;
    log('render failed', e);
    return;
  }
  // 用生成的完整文档替换当前页面
  document.open();
  document.write(html);
  document.close();
  document.title = fileName;
  log('document ready', fileName, 'mode=', mode);
  await afterDocumentReady(fileName, mode);
}

async function afterDocumentReady(fileName: string, mode: string): Promise<void> {
  // 顶部工具栏（打印时隐藏）
  const bar = document.createElement('div');
  bar.id = 'ms-print-bar';
  bar.innerHTML = `<span class="t">${escapeHtml(fileName)}</span><span class="s">正在生成 PDF…（如失败可手动点击右侧按钮）</span><button id="ms-btn-print" type="button">打印 / 另存为 PDF</button>`;
  const style = document.createElement('style');
  style.textContent = `#ms-print-bar{position:fixed;left:0;right:0;top:0;z-index:9999;display:flex;gap:10px;align-items:center;padding:8px 14px;background:#111827;color:#fff;font:13px system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.3)}#ms-print-bar .t{font-weight:700}#ms-print-bar .s{opacity:.75;flex:1}#ms-print-bar button{background:#2b5cff;color:#fff;border:0;border-radius:7px;padding:6px 12px;font-weight:600;cursor:pointer}#ms-print-bar.done{background:#065f46}@media print{#ms-print-bar{display:none!important}body{padding-top:0!important}}`;
  document.head.appendChild(style);
  document.body.appendChild(bar);
  document.body.style.paddingTop = '48px';
  qa('#ms-btn-print')!.addEventListener('click', () => window.print());

  const setStatus = (text: string, done = false) => { const s = qa('#ms-print-bar .s'); if (s) s.textContent = text; if (done) bar.classList.add('done'); };
  if (mode === 'pdf') {
    try {
      const tab = await chrome.tabs.getCurrent();
      if (!tab?.id) throw new Error('无法获取当前标签页');
      const res = await chrome.runtime.sendMessage({ type: 'MYS:PDF_EXPORT', tabId: tab.id, fileName }) as { ok?: boolean; error?: string; base64?: string };
      if (!res?.ok || !res.base64) throw new Error(res?.error || 'PDF 生成失败');
      const bytes = base64ToBytes(res.base64);
      const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `${fileName}.pdf`; a.style.display = 'none';
      document.body.appendChild(a); a.click(); a.remove();
      setStatus(`已开始下载：${fileName}.pdf（${Math.round(blob.size / 1024)} KB）`, true);
      try { await chrome.runtime.sendMessage({ type: 'MYS:EXPORT_DONE', format: 'pdf', fileName: `${fileName}.pdf` }); } catch { /* ignore */ }
      log('pdf downloaded', blob.size);
      // 给下载一点时间后自动关闭本标签页
      setTimeout(() => { window.close(); }, 900);
    } catch (e) {
      setStatus('一键生成失败，请点击右侧按钮在打印对话框中选择「另存为 PDF」：' + String(e));
      log('pdf export failed', e);
      try { await chrome.runtime.sendMessage({ type: 'MYS:EXPORT_FAILED', error: String(e) }); } catch { /* ignore */ }
    }
  } else {
    setStatus('打印预览已就绪：可点击右侧按钮打印，或使用导出按钮保存 HTML。', true);
  }
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function escapeHtml(s: string): string { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

void exportGuideFile; void timestampSlug;
main().catch((e) => { log('fatal', e); const r = qa('#root'); if (r) r.textContent = '导出页异常：' + String(e); });

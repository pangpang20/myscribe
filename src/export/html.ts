import type { Block, Span, TextNode } from '@/core/types';
import { escapeHtml } from '@/core/text';
import { formatDate, type ExportModel } from './model';
import { renderApiHtml } from './api-block';

/** Span → 安全 HTML 行内片段（所有文本转义，链接仅允许 http/https） */
export function spansToHtml(spans: Span[]): string {
  let out = '';
  for (const s of spans) {
    if (s.t === 'text') out += escapeHtml(s.v);
    else if (s.t === 'b') out += `<strong>${spansToHtml(s.c)}</strong>`;
    else if (s.t === 'i') out += `<em>${spansToHtml(s.c)}</em>`;
    else if (s.t === 'u') out += `<u>${spansToHtml(s.c)}</u>`;
    else if (s.t === 'code') out += `<code>${spansToHtml(s.c)}</code>`;
    else if (s.t === 'a') {
      const href = /^https?:\/\//i.test(s.href) ? escapeHtml(s.href) : '#';
      out += `<a href="${href}" target="_blank" rel="noopener noreferrer">${spansToHtml(s.c)}</a>`;
    }
  }
  return out;
}
export function blockToHtml(b: Block): string {
  if ('spans' in b) return b.kind === 'h3' ? `<h3>${spansToHtml(b.spans)}</h3>` : `<p>${spansToHtml(b.spans)}</p>`;
  return `<${b.kind}>` + b.items.map((it) => `<li>${spansToHtml(it)}</li>`).join('') + `</${b.kind}>`;
}
export function textNodeToHtml(n: TextNode): string { return n.blocks.map(blockToHtml).join(''); }

export function safeAccent(color: string): string {
  return /^#[0-9a-fA-F]{3,8}$/.test(color || '') ? color : '#2b5cff';
}

function plainOf(n: TextNode): string {
  const walk = (sp: Span[]): string => sp.map((s) => (s.t === 'text' ? s.v : walk(s.c))).join('');
  return n.blocks.map((b) => ('spans' in b ? walk(b.spans) : b.items.map(walk).join(' '))).join(' ');
}
function safeHref(u: string): string { return /^https?:\/\//i.test(u) ? u : '#'; }

/** 自包含 HTML 导出。images：key 0 = 封面，key N = 第 N 步；value 为 data URL。产出无 <script>、无外链的完整文档。 */
export function renderHtmlDocument(model: ExportModel, images: Map<number, string>, opts: { forPrint?: boolean } = {}, omitFullShots = false): string {
  const accent = safeAccent(model.accentColor);
  const title = escapeHtml(model.title);
  const desc = escapeHtml(model.description);
  const metaBits: string[] = [];
  if (model.author) metaBits.push(`作者：${escapeHtml(model.author)}`);
  metaBits.push(`创建于 ${formatDate(model.createdAt)}`);
  metaBits.push(`共 ${model.steps.length} 步`);
  const cover = images.get(0) ? `<img class="cover" src="${images.get(0)}" alt="封面">` : '';
  const toc = model.steps.map((s) => `<li><a href="#step-${s.index}">${s.index}. ${escapeHtml(plainOf(s.caption))}</a></li>`).join('');
  const stepsHtml = model.steps.map((s) => {
    const imgData = images.get(s.index);
    const fullData = images.get(10000 + s.index);
    const img = imgData ? `<div class="shot"><img src="${imgData}" alt="步骤 ${s.index} 局部放大"></div>` : '';
    const full = !omitFullShots && fullData ? `<details class="fullshot"><summary>查看完整截图</summary><img src="${fullData}" alt="步骤 ${s.index} 完整截图"></details>` : '';
    const api = renderApiHtml(s.apiRecords ?? []);
    const note = s.note ? `<div class="note">备注：${escapeHtml(s.note)}</div>` : '';
    const num = `<span class="num">${s.index}</span>`;
    const url = s.pageUrl ? `<div class="url">${escapeHtml(safeHref(s.pageUrl))}</div>` : '';
    return `<section class="step" id="step-${s.index}">${num}<div class="body"><div class="cap">${textNodeToHtml(s.caption)}</div>${img}${full}${api}${note}${url}</div></section>`;
  }).join('\n');
  const footer = model.showFooter ? `<footer>${escapeHtml(model.footerText)} · ${formatDate(model.exportedAt)}</footer>` : '';
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${CSS.replaceAll('__ACCENT__', accent)}</style>
</head><body class="${opts.forPrint ? 'print' : ''}">
<main class="page">
<header class="hero">${cover}<h1>${title}</h1>${desc ? `<p class="desc">${desc}</p>` : ''}<div class="meta">${metaBits.join(' · ')}</div></header>
<nav class="toc"><h2>目录</h2><ol>${toc}</ol></nav>
<div class="steps">${stepsHtml}</div>
${footer}
</main></body></html>`;
}
const CSS = `
*{box-sizing:border-box}
body{margin:0;font-family:"Microsoft YaHei","PingFang SC","Segoe UI",system-ui,sans-serif;color:#1f2937;background:#f6f7fb;line-height:1.6}
.page{max-width:920px;margin:0 auto;padding:32px 20px 60px}
.hero{text-align:center;margin-bottom:28px;padding-bottom:20px;border-bottom:3px solid __ACCENT__}
.cover{max-width:100%;max-height:420px;margin-bottom:18px}
h1{font-size:32px;margin:8px 0;color:#111827}
.desc{color:#4b5563;font-size:16px;white-space:pre-wrap}
.meta{color:#6b7280;font-size:13px;margin-top:8px}
.toc{background:#fff;border-radius:14px;padding:18px 22px;margin-bottom:24px;box-shadow:0 2px 10px rgba(15,23,42,.06)}
.toc h2{font-size:16px;margin:0 0 8px;color:__ACCENT__}
.toc ol{margin:0;padding-left:22px}
.toc a{color:#374151;text-decoration:none}
.toc a:hover{color:__ACCENT__;text-decoration:underline}
.step{display:flex;gap:14px;background:#fff;border-radius:14px;padding:18px 20px;margin-bottom:16px;box-shadow:0 2px 10px rgba(15,23,42,.06);page-break-inside:avoid;break-inside:avoid}
.num{flex:none;width:34px;height:34px;border-radius:50%;background:__ACCENT__;color:#fff;font-weight:700;display:flex;align-items:center;justify-content:center;font-size:16px}
.body{min-width:0;flex:1}
.cap{font-size:17px;font-weight:600;color:#111827;margin-bottom:10px}
.cap p{margin:0 0 6px}
.cap ul,.cap ol{margin:4px 0;padding-left:22px}
.cap code,.note code{background:#f3f4f6;border-radius:4px;padding:1px 5px;font-size:.92em}
.cap a,.note a{color:__ACCENT__}
.shot img{max-width:100%;height:auto;display:block}
.apiblock{margin-top:12px;border:1px solid #e5e7eb;border-radius:10px;background:#f9fafb;padding:12px 14px}
.apiblock-t{font-weight:700;font-size:14px;color:#374151;margin-bottom:8px}
.apirec{border-top:1px solid #e5e7eb;padding:8px 0}
.apirec:first-of-type{border-top:0;padding-top:0}
.apim{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px}
.apimethod{background:#111827;color:#fff;font-size:11px;font-weight:700;padding:2px 8px;border-radius:5px}
.apiurl{font-family:Consolas,Menlo,monospace;font-size:12px;color:#1f2937;word-break:break-all}
.apiquery,.apibody{margin:4px 0}
.apibody-t{font-size:12px;color:#6b7280;margin:4px 0 2px}
.apip{font-family:Consolas,Menlo,monospace;font-size:12px;word-break:break-all;color:#374151}
.apip i{color:#6b7280;font-style:normal}
.apip b{font-weight:600;color:#111827}
.apih summary{cursor:pointer;font-size:12px;color:#4b5563}
.apih table{width:100%;border-collapse:collapse;margin-top:6px;font-size:12px}
.apih th{text-align:left;width:30%;color:#6b7280;font-weight:600;padding:2px 6px;vertical-align:top;word-break:break-all}
.apih td{padding:2px 6px;vertical-align:top;word-break:break-all}
.fullshot{margin-top:8px}.fullshot summary{cursor:pointer;color:__ACCENT__;font-size:13px}.fullshot img{max-width:100%;height:auto;display:block;margin-top:8px}
.note{margin-top:10px;padding:10px 12px;background:#fffbeb;border-left:4px solid #f59e0b;border-radius:6px;color:#78350f;font-size:14px;white-space:pre-wrap}
.url{margin-top:6px;color:#9ca3af;font-size:12px;word-break:break-all}
footer{text-align:center;color:#9ca3af;font-size:12px;margin-top:34px}
@media (max-width:640px){.step{flex-direction:column}.num{margin-bottom:6px}h1{font-size:24px}}
@media print{
  body{background:#fff}
  .page{padding:0;max-width:none;width:100%}
  .toc{page-break-inside:avoid;break-inside:avoid}
  .step{box-shadow:none;border:1px solid #e5e7eb;break-inside:avoid;page-break-inside:avoid}
  .shot img{box-shadow:none}
  @page{size:A4;margin:14mm}
}
`;


/**
 * 与 renderHtmlDocument 内容等价的分段版本：每一步单独成段，调用方把段落直接传给 new Blob(parts)。
 * 避免把几百 MB 图片 base64 拼成一个 V8 字符串导致 RangeError: Invalid string length。
 */
export function renderHtmlDocumentParts(
  model: ExportModel,
  images: Map<number, string>,
  omitFullShots = false,
): { prefix: string; parts: string[]; suffix: string } {
  const accent = safeAccent(model.accentColor);
  const title = escapeHtml(model.title);
  const desc = escapeHtml(model.description);
  const metaBits: string[] = [];
  if (model.author) metaBits.push(`作者：${escapeHtml(model.author)}`);
  metaBits.push(`创建于 ${formatDate(model.createdAt)}`);
  metaBits.push(`共 ${model.steps.length} 步`);
  const cover = images.get(0) ? `<img class="cover" src="${images.get(0)}" alt="封面">` : '';
  const toc = model.steps.map((s) => `<li><a href="#step-${s.index}">${s.index}. ${escapeHtml(plainOf(s.caption))}</a></li>`).join('');
  const prefix = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${CSS.replaceAll('__ACCENT__', accent)}</style>
</head><body>
<main class="page">
<header class="hero">${cover}<h1>${title}</h1>${desc ? `<p class="desc">${desc}</p>` : ''}<div class="meta">${metaBits.join(' · ')}</div></header>
<nav class="toc"><h2>目录</h2><ol>${toc}</ol></nav>
<div class="steps">`;
  const parts = model.steps.map((s) => {
    const imgData = images.get(s.index);
    const fullData = images.get(10000 + s.index);
    const img = imgData ? `<div class="shot"><img src="${imgData}" alt="步骤 ${s.index} 局部放大"></div>` : '';
    const full = !omitFullShots && fullData ? `<details class="fullshot"><summary>查看完整截图</summary><img src="${fullData}" alt="步骤 ${s.index} 完整截图"></details>` : '';
    const api = renderApiHtml(s.apiRecords ?? []);
    const note = s.note ? `<div class="note">备注：${escapeHtml(s.note)}</div>` : '';
    const num = `<span class="num">${s.index}</span>`;
    const url = s.pageUrl ? `<div class="url">${escapeHtml(safeHref(s.pageUrl))}</div>` : '';
    return `<section class="step" id="step-${s.index}">${num}<div class="body"><div class="cap">${textNodeToHtml(s.caption)}</div>${img}${full}${api}${note}${url}</div></section>`;
  });
  const footer = model.showFooter ? `<footer>${escapeHtml(model.footerText)} · ${formatDate(model.exportedAt)}</footer>` : '';
  const suffix = `</div>
${footer}
</main></body></html>`;
  return { prefix, parts, suffix };
}

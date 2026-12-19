import { scrubUrl, type ApiRecord, type ApiPayloadInfo } from '@/core/api-scrub';

/** 导出用的 API 信息渲染：HTML 片段 / Markdown / 纯文本 */

export interface ApiBlockOptions {
  /** 是否展示响应体 */
  includeResponse?: boolean;
  /** 是否展示请求头 */
  includeHeaders?: boolean;
}

function esc(s: string): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function apiRecordCount(records: ApiRecord[]): number { return records?.length ?? 0; }

/** 统一成可渲染结构 */
export interface ApiEntry {
  method: string;
  /** 已脱敏的完整 URL（敏感 query 值被替换） */
  url: string;
  /** 原始 URL（仅本机内存，不进导出文件） */
  rawUrl?: string;
  query: { name: string; value: string }[];
  requestHeaders: { name: string; value: string }[];
  requestBody: ApiPayloadInfo | null;
  status?: number;
  statusText?: string;
  responseMime?: string;
  responseBody: ApiPayloadInfo | null;
}

export function toEntries(records: ApiRecord[], keepSensitive = false): ApiEntry[] {
  return (records ?? []).map((r) => ({
    method: r.method,
    url: scrubUrl(r.url, keepSensitive),
    rawUrl: r.url,
    query: r.query ?? [],
    requestHeaders: r.requestHeaders ?? [],
    requestBody: r.requestBody ?? null,
    status: r.status,
    statusText: r.statusText,
    responseMime: r.responseMime,
    responseBody: r.responseBody ?? null,
  }));
}

/** HTML 片段（放在完整图下方） */
export function renderApiHtml(records: ApiRecord[], opts: ApiBlockOptions = {}): string {
  const entries = toEntries(records);
  if (!entries.length) return '';
  const blocks = entries.map((e) => {
    const query = e.query.length
      ? `<div class="apiquery">${e.query.map((q) => `<span class="apip"><i>${esc(q.name)}</i>=<b>${esc(q.value)}</b></span>`).join('')}</div>`
      : '';
    const headers = opts.includeHeaders !== false && e.requestHeaders.length
      ? `<details class="apih"><summary>请求头（${e.requestHeaders.length}）</summary><table>${e.requestHeaders.map((h) => `<tr><th>${esc(h.name)}</th><td>${esc(h.value)}</td></tr>`).join('')}</table></details>`
      : '';
    const req = e.requestBody
      ? `<div class="apibody"><div class="apibody-t">请求参数${e.requestBody.format === 'json' ? '（JSON）' : e.requestBody.format === 'form' ? '（表单）' : ''}${e.requestBody.truncated ? ' · 已截断' : ''}</div>${e.requestBody.params.map((p) => `<div class="apip"><i>${esc(p.name)}</i>=<b>${esc(p.value)}</b></div>`).join('')}</div>`
      : '';
    const resp = opts.includeResponse !== false && e.responseBody
      ? `<div class="apibody"><div class="apibody-t">响应${e.status !== undefined ? `（${e.status}${e.statusText ? ' ' + e.statusText : ''}）` : ''}${e.responseBody.truncated ? ' · 已截断' : ''}</div>${e.responseBody.params.map((p) => `<div class="apip"><i>${esc(p.name)}</i>=<b>${esc(p.value)}</b></div>`).join('')}</div>`
      : '';
    return `<div class="apirec">
  <div class="apim"><span class="apimethod">${esc(e.method)}</span><span class="apiurl">${esc(e.url)}</span></div>
  ${query}${req}${resp}${headers}
</div>`;
  }).join('\n');
  return `<div class="apiblock">
  <div class="apiblock-t">API 请求信息（${entries.length}）</div>
  ${blocks}
</div>`;
}

/** Markdown 片段 */
export function renderApiMarkdown(records: ApiRecord[], opts: ApiBlockOptions = {}): string {
  const entries = toEntries(records);
  if (!entries.length) return '';
  const lines: string[] = ['', `#### API 请求信息（${entries.length}）`, ''];
  entries.forEach((e, i) => {
    lines.push(`##### ${i + 1}. ${e.method} ${e.url}`);
    if (e.query.length) {
      lines.push('', '**Query 参数**', '');
      for (const q of e.query) lines.push(`- \`${q.name}\` = \`${q.value}\``);
    }
    if (e.requestBody) {
      lines.push('', `**请求参数**${e.requestBody.format === 'json' ? '（JSON）' : e.requestBody.format === 'form' ? '（表单）' : ''}${e.requestBody.truncated ? '（已截断）' : ''}`, '');
      for (const p of e.requestBody.params) lines.push(`- \`${p.name}\` = \`${p.value}\``);
    }
    if (opts.includeResponse !== false && e.responseBody) {
      lines.push('', `**响应**${e.status !== undefined ? `（${e.status}${e.statusText ? ' ' + e.statusText : ''}）` : ''}${e.responseBody.truncated ? '（已截断）' : ''}`, '');
      for (const p of e.responseBody.params) lines.push(`- \`${p.name}\` = \`${p.value}\``);
    }
    if (opts.includeHeaders !== false && e.requestHeaders.length) {
      lines.push('', `<details><summary>请求头（${e.requestHeaders.length}）</summary>`, '');
      for (const h of e.requestHeaders) lines.push(`- \`${h.name}\`: ${h.value}`);
      lines.push('', '</details>');
    }
    lines.push('');
  });
  return lines.join('\n');
}

/** 纯文本片段（DOCX / PDF 用） */
export function renderApiText(records: ApiRecord[], opts: ApiBlockOptions = {}): { title: string; entries: string[] } {
  const entries = toEntries(records);
  const out: string[] = [];
  entries.forEach((e, i) => {
    out.push(`${i + 1}. ${e.method} ${e.url}`);
    if (e.status !== undefined) out.push(`   状态：${e.status}${e.statusText ? ' ' + e.statusText : ''}`);
    if (e.query.length) {
      out.push('   Query 参数：');
      for (const q of e.query) out.push(`     ${q.name} = ${q.value}`);
    }
    if (e.requestBody) {
      out.push(`   请求参数${e.requestBody.truncated ? '（已截断）' : ''}：`);
      for (const p of e.requestBody.params) out.push(`     ${p.name} = ${p.value}`);
    }
    if (opts.includeResponse !== false && e.responseBody) {
      out.push(`   响应${e.responseBody.truncated ? '（已截断）' : ''}：`);
      for (const p of e.responseBody.params) out.push(`     ${p.name} = ${p.value}`);
    }
    if (opts.includeHeaders !== false && e.requestHeaders.length) {
      out.push(`   请求头：${e.requestHeaders.map((h) => `${h.name}=${h.value}`).join('；')}`);
    }
  });
  return { title: `API 请求信息（${entries.length}）`, entries: out };
}

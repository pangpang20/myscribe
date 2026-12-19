import type { Block, Span, TextNode } from '@/core/types';
import { escapeHtml } from '@/core/text';

/** Span → Markdown 行内文本 */
export function spansToMd(spans: Span[]): string {
  let out = '';
  for (const s of spans) {
    if (s.t === 'text') out += mdEscape(s.v);
    else if (s.t === 'b') out += `**${spansToMd(s.c)}**`;
    else if (s.t === 'i') out += `*${spansToMd(s.c)}*`;
    else if (s.t === 'u') out += `<u>${spansToMd(s.c)}</u>`;
    else if (s.t === 'code') out += '`' + spansToMd(s.c).replace(/`/g, '\`') + '`';
    else if (s.t === 'a') out += `[${spansToMd(s.c)}](${encodeURI(s.href)})`;
  }
  return out;
}
export function mdEscape(s: string): string {
  return s.replace(/([\`*_{}\[\]()#+\-.!|>~])/g, '\$1');
}
export function blockToMd(b: Block): string {
  if ('spans' in b) return b.kind === 'h3' ? '### ' + spansToMd(b.spans) : spansToMd(b.spans);
  return b.items.map((it, i) => `${b.kind === 'ol' ? `${i + 1}.` : '-'} ${spansToMd(it)}`).join(String.fromCharCode(10));
}
export function textNodeToMd(n: TextNode): string { return n.blocks.map(blockToMd).join('\n\n'); }

export interface MdStep { index: number; caption: TextNode; note?: string; imagePath: string | null; fullImagePath?: string | null; hasImage: boolean; apiMarkdown?: string }
export interface MdModel { title: string; description: string; author: string; createdAtText: string; steps: MdStep[] }

export function renderMarkdown(m: MdModel): { markdown: string; imageFiles: { path: string; index: number }[] } {
  const lines: string[] = [];
  lines.push(`# ${inlineMd(m.title)}`, '');
  if (m.description) {
    for (const l of m.description.split(/\r?\n/)) lines.push(`> ${inlineMd(l)}`);
    lines.push('');
  }
  const meta: string[] = [];
  if (m.author) meta.push(`作者：${inlineMd(m.author)}`);
  meta.push(`日期：${m.createdAtText}`);
  meta.push(`共 ${m.steps.length} 步`);
  lines.push(meta.join(' · '), '', '## 步骤', '');
  const imageFiles: { path: string; index: number }[] = [];
  for (const s of m.steps) {
    lines.push(`### ${s.index}. ${textNodeToMd(s.caption)}`, '');
    if (s.hasImage && s.imagePath) {
      lines.push(`![步骤 ${s.index} 局部放大](${s.imagePath})`, '');
      imageFiles.push({ path: s.imagePath, index: s.index });
      if (s.fullImagePath) { lines.push(`![步骤 ${s.index} 完整截图](${s.fullImagePath})`, ''); imageFiles.push({ path: s.fullImagePath, index: s.index }); }
    }
    if (s.note) lines.push(`> 备注：${inlineMd(s.note)}`, '');
    if (s.apiMarkdown) lines.push(s.apiMarkdown, '');
  }
  return { markdown: lines.join('\n').replace(/\n+$/, '\n'), imageFiles };
}

/** 标题级行内转义（不含换行） */
export function inlineMd(s: string): string { return s.replace(/([\`*_{}\[\]<>#|])/g, '\$1').replace(/\r?\n/g, ' '); }

export function mdHtmlEscape(s: string): string { return escapeHtml(s); }

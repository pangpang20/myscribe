import type { Block, Span, TextNode } from './types';

/** 纯文本 → 受限 AST（单段落；空字符串返回 1 个空段落，便于编辑占位） */
export function textNodeFromString(s: string): TextNode {
  if (!s) return { type: 'doc', blocks: [{ kind: 'p', spans: [] }] };
  const lines = s.replace(/\r\n?/g, '\n').split('\n');
  return { type: 'doc', blocks: lines.map((l) => ({ kind: 'p', spans: l ? [{ t: 'text', v: l }] : [] })) };
}

export function spansToPlain(spans: Span[]): string {
  let out = '';
  for (const s of spans) {
    if (s.t === 'text') out += s.v;
    else out += spansToPlain(s.c);
  }
  return out;
}

export function textNodeToPlain(n: TextNode): string {
  const lines: string[] = [];
  for (const b of n.blocks) {
    if ('spans' in b) lines.push(spansToPlain(b.spans));
    else for (const item of b.items) lines.push(spansToPlain(item));
  }
  return lines.join('\n');
}

/** 编辑时的第一行纯文本（用于步骤卡片内联编辑） */
export function textNodeToSingleLine(n: TextNode): string {
  return textNodeToPlain(n).replace(/\n+/g, ' ').trim();
}

const SAFE_HREF = /^https?:\/\//i;

/** 清洗任意 JSON 为合法 TextNode（白名单字段，丢弃未知结构），用于导入/外部输入防注入 */
export function coerceTextNode(input: unknown): TextNode {
  const doc = input as { type?: string; blocks?: unknown };
  const blocks: Block[] = [];
  if (doc && doc.type === 'doc' && Array.isArray(doc.blocks)) {
    for (const raw of doc.blocks as unknown[]) {
      const b = raw as { kind?: string; spans?: unknown; items?: unknown };
      if ((b.kind === 'p' || b.kind === 'h3') && Array.isArray(b.spans)) {
        blocks.push({ kind: b.kind, spans: coerceSpans(b.spans) });
      } else if ((b.kind === 'ul' || b.kind === 'ol') && Array.isArray(b.items)) {
        blocks.push({ kind: b.kind, items: (b.items as unknown[]).map((it) => coerceSpans(Array.isArray(it) ? it : [])) });
      }
    }
  }
  if (!blocks.length) blocks.push({ kind: 'p', spans: [] });
  return { type: 'doc', blocks };
}

export function coerceSpans(input: unknown[], depth = 0): Span[] {
  const out: Span[] = [];
  if (depth > 6) return out;
  for (const raw of input) {
    const s = raw as Record<string, unknown>;
    if (!s || typeof s !== 'object') continue;
    if (s.t === 'text' && typeof s.v === 'string') out.push({ t: 'text', v: s.v });
    else if ((s.t === 'b' || s.t === 'i' || s.t === 'u' || s.t === 'code') && Array.isArray(s.c)) out.push({ t: s.t, c: coerceSpans(s.c, depth + 1) });
    else if (s.t === 'a' && typeof s.href === 'string' && SAFE_HREF.test(s.href) && Array.isArray(s.c)) out.push({ t: 'a', href: s.href, c: coerceSpans(s.c, depth + 1) });
  }
  return out;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

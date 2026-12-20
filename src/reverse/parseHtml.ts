import type { ReverseEvidence, ReverseProject, ReverseStep } from './types';
import { addEvidence, makeEvidence } from './evidence';

const STEP_RE = /<section\b[^>]*class="[^"]*\bstep\b[^"]*"[^>]*>([\s\S]*?)<\/section>/gi;
const CAP_RE = /<div\b[^>]*class="[^"]*\bcap\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i;
const NOTE_RE = /<div\b[^>]*class="[^"]*\bnote\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i;
const URL_RE = /<div\b[^>]*class="[^"]*\burl\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i;
const IMG_RE = /<img\b[^>]*>/gi;
const SRC_RE = /\bsrc="([^"]*)"/i;
const ALT_RE = /\balt="([^"]*)"/i;
const TITLE_RE = /<title>([\s\S]*?)<\/title>/i;
const META_RE = /创建于\s*([^<\u00b7]+)/i;
const API_BLOCK_RE = /<div\b[^>]*class="[^"]*\bapiblock\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i;

function decodeEntities(s: string): string {
  return String(s)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function pick(block: string, re: RegExp): string {
  const m = block.match(re);
  return m ? decodeEntities(m[1] ?? '') : '';
}

function parseApiRecords(block: string): Record<string, unknown>[] {
  const parts = block.split(/<div\b[^>]*class="[^"]*\bapirec\b[^"]*"[^>]*>/i).slice(1);
  const out: Record<string, unknown>[] = [];
  for (const part of parts) {
    const chunk = part.split(/<div\b[^>]*class="[^"]*\bapirec\b[^"]*"[^>]*>/i)[0] ?? part;
    const method = pick(chunk, /<span\b[^>]*class="[^"]*\bapimethod\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    const url = pick(chunk, /<span\b[^>]*class="[^"]*\bapiurl\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    if (!method && !url) continue;
    out.push({ method, url, rawHtml: true });
  }
  return out;
}

/** 解析 MyScribe HTML 导出。只做静态文本读取，绝不执行脚本。 */
export function parseReverseHtml(html: string, sourceName = 'input.html', now = Date.now()): ReverseProject {
  const evidences: ReverseEvidence[] = [];
  const title = decodeEntities(pick(html, TITLE_RE)) || '未命名逆向分析';
  addEvidence(evidences, makeEvidence('html', 'title', title));
  const createdMatch = html.match(META_RE);
  const createdText = createdMatch ? decodeEntities(createdMatch[1] ?? '') : '';
  if (createdText) addEvidence(evidences, makeEvidence('html', 'meta', `创建于 ${createdText}`));

  const steps: ReverseStep[] = [];
  let idx = 0;
  for (const m of html.matchAll(STEP_RE)) {
    idx += 1;
    const block = m[1] ?? '';
    const caption = pick(block, CAP_RE);
    const noteRaw = pick(block, NOTE_RE) || undefined;
    const note = noteRaw?.replace(/^备注[:：]\s*/, '') || undefined;
    const pageUrl = pick(block, URL_RE) || undefined;
    const num = Number(decodeEntities((block.match(/<span\b[^>]*class="[^"]*\bnum\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? '')) || idx);
    const index = Number.isFinite(num) && num > 0 ? num : idx;
    const apiRecords = parseApiRecords(block);
    const step: ReverseStep = {
      index,
      caption,
      note,
      pageUrl,
      pageTitle: undefined,
      images: {},
      apiRecords,
      evidences: [],
    };
    step.evidences.push(addEvidence(evidences, makeEvidence('html', 'caption', caption, index)));
    if (note) step.evidences.push(addEvidence(evidences, makeEvidence('html', 'note', note, index)));
    if (pageUrl) step.evidences.push(addEvidence(evidences, makeEvidence('html', 'url', pageUrl, index)));

    for (const im of block.matchAll(IMG_RE)) {
      const tag = im[0] ?? '';
      const src = pick(tag, SRC_RE);
      const alt = pick(tag, ALT_RE);
      if (!src) continue;
      const key = /完整/.test(alt) ? 'full' : 'focus';
      step.images[key] = src;
      step.evidences.push(addEvidence(evidences, makeEvidence('html', 'image', `${key}:${alt || src.slice(0, 32)}`, index)));
    }
    if (apiRecords.length) {
      step.evidences.push(addEvidence(evidences, makeEvidence('html', 'api', `API 请求 ${apiRecords.length} 条`, index)));
    }
    steps.push(step);
  }
  return {
    id: 'reverse-' + now,
    title,
    sourceType: 'html',
    sourceName,
    createdAt: now,
    description: '',
    steps,
    findings: [],
    evidences,
  };
}

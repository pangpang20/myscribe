import JSZip from 'jszip';
import type { ReverseEvidence, ReverseProject, ReverseStep } from './types';
import { addEvidence, makeEvidence } from './evidence';

interface ReverseInputJson {
  schemaVersion?: number;
  title?: string;
  exportedAt?: number;
  description?: string;
  steps?: Array<{
    index?: number;
    action?: string;
    caption?: string;
    note?: string;
    pageUrl?: string;
    pageTitle?: string;
    target?: { tag?: string; role?: string; name?: string; selector?: string };
    images?: { focus?: string; full?: string; vector?: string };
    apiRecords?: unknown[];
  }>;
}

function findFile(zip: JSZip, suffix: string): JSZip.JSZipObject | null {
  const names = Object.keys(zip.files).filter((n) => !zip.files[n]?.dir && n.toLowerCase().endsWith(suffix.toLowerCase()));
  const name = names.sort((a, b) => a.length - b.length)[0];
  return name ? zip.files[name] ?? null : null;
}

function parseReadme(readme: string, evidences: ReverseEvidence[]): { title: string; steps: ReverseStep[] } {
  const lines = readme.replace(/\r\n?/g, '\n').split('\n');
  const title = (lines.find((l) => /^# /.test(l)) ?? '').replace(/^#\s*/, '').trim() || '未命名逆向分析';
  addEvidence(evidences, makeEvidence('markdown', 'title', title));
  const steps: ReverseStep[] = [];
  let current: ReverseStep | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    const h = line.match(/^###\s+(\d+)\.\s*(.+)$/);
    if (h) {
      if (current) steps.push(current);
      const index = Number(h[1] ?? steps.length + 1);
      const caption = (h[2] ?? '').trim();
      current = { index, caption, images: {}, apiRecords: [], evidences: [] };
      current.evidences.push(addEvidence(evidences, makeEvidence('markdown', 'caption', caption, index)));
      continue;
    }
    if (!current) continue;
    const img = line.match(/^!\[[^\]]*\]\(([^)]+)\)$/);
    if (img) {
      const path = img[1] ?? '';
      const key = /full/i.test(path) ? 'full' : /vector/i.test(path) ? 'vector' : 'focus';
      current.images[key] = path;
      current.evidences.push(addEvidence(evidences, makeEvidence('markdown', 'image', `${key}:${path}`, current.index)));
      continue;
    }
    const note = line.match(/^>\s*(?:备注：)?(.+)$/);
    if (note) {
      current.note = (note[1] ?? '').trim().replace(/^备注[:：]\s*/, '');
      current.evidences.push(addEvidence(evidences, makeEvidence('markdown', 'note', current.note, current.index)));
    }
  }
  if (current) steps.push(current);
  return { title, steps };
}

function mergeReverseJson(
  data: ReverseInputJson,
  fallback: { title: string; steps: ReverseStep[] },
  evidences: ReverseEvidence[],
  now: number,
  sourceName: string,
): ReverseProject {
  const steps = (data.steps ?? []).map((s, i) => {
    const index = Number(s.index ?? i + 1);
    const caption = s.caption ?? fallback.steps[i]?.caption ?? '';
    const step: ReverseStep = {
      index,
      action: s.action,
      caption,
      note: s.note ?? fallback.steps[i]?.note,
      pageUrl: s.pageUrl,
      pageTitle: s.pageTitle,
      target: s.target,
      images: s.images ?? fallback.steps[i]?.images ?? {},
      apiRecords: s.apiRecords ?? [],
      evidences: [],
    };
    step.evidences.push(addEvidence(evidences, makeEvidence('reverse-json', 'caption', caption, index)));
    if (step.note) step.evidences.push(addEvidence(evidences, makeEvidence('reverse-json', 'note', step.note, index)));
    if (step.pageUrl) step.evidences.push(addEvidence(evidences, makeEvidence('reverse-json', 'url', step.pageUrl, index)));
    if (step.target) step.evidences.push(addEvidence(evidences, makeEvidence('reverse-json', 'target', JSON.stringify(step.target), index)));
    step.apiRecords.forEach((r, j) => step.evidences.push(addEvidence(evidences, makeEvidence('reverse-json', 'api', JSON.stringify(r), index, j + 1))));
    return step;
  });
  const title = data.title ?? fallback.title;
  addEvidence(evidences, makeEvidence('reverse-json', 'title', title));
  return { id: 'reverse-' + now, title, sourceType: 'reverse-json', sourceName, createdAt: data.exportedAt ?? now, description: data.description ?? '', steps, findings: [], evidences };
}

/** 解析 MyScribe Markdown zip；优先 reverse-input.json，其次 manifest + README。 */
export async function parseReverseMarkdownZip(bytes: ArrayBuffer | Uint8Array | Buffer, sourceName = 'input.zip', now = Date.now()): Promise<ReverseProject> {
  const zip = await JSZip.loadAsync(bytes as never);
  const evidences: ReverseEvidence[] = [];
  const reverseFile = findFile(zip, 'reverse-input.json');
  const readme = await findFile(zip, 'readme.md')?.async('string') ?? '';
  const fallback = parseReadme(readme, evidences);
  if (reverseFile) {
    try {
      const data = JSON.parse(await reverseFile.async('string')) as ReverseInputJson;
      return mergeReverseJson(data, fallback, evidences, now, sourceName);
    } catch { /* 结构错误时降级 */ }
  }
  const manifestFile = findFile(zip, 'manifest.json');
  if (manifestFile) {
    try {
      const data = JSON.parse(await manifestFile.async('string')) as { title?: string; steps?: Array<{ index?: number; focus?: string; full?: string }> };
      const fallbackMap = new Map(fallback.steps.map((s) => [s.index, s]));
      const steps = (data.steps ?? []).map((m, i) => {
        const index = Number(m.index ?? i + 1);
        const base = fallbackMap.get(index);
        const step: ReverseStep = {
          index,
          caption: base?.caption ?? '',
          note: base?.note,
          images: { focus: m.focus, full: m.full, vector: base?.images.vector },
          apiRecords: [],
          evidences: [...(base?.evidences ?? [])],
        };
        addEvidence(evidences, makeEvidence('manifest', 'image', `${m.focus ?? ''}|${m.full ?? ''}`, index));
        return step;
      });
      const title = data.title ?? fallback.title;
      const project: ReverseProject = { id: 'reverse-' + now, title, sourceType: 'markdown-zip', sourceName, createdAt: now, description: '', steps, findings: [], evidences };
      const cap = project.steps.find((s) => !s.caption);
      if (cap) addEvidence(evidences, makeEvidence('manifest', 'meta', 'manifest 缺少 caption，已尽力从 README 降级解析'));
      return project;
    } catch { /* 降级到 README */ }
  }
  return { id: 'reverse-' + now, title: fallback.title, sourceType: 'markdown-zip', sourceName, createdAt: now, description: '', steps: fallback.steps, findings: [], evidences };
}

/** 从当前指南直接构造逆向输入，避免必须先导出 HTML/Markdown。 */
export function projectFromGuide(guide: { title: string; description?: string; createdAt: number; steps: Array<{ action?: string; caption: unknown; note?: string; page?: { url?: string; title?: string }; target?: { selector?: string; tag?: string; role?: string; name?: string }; apiRecords?: unknown[] }> }, now = Date.now()): ReverseProject {
  const evidences: ReverseEvidence[] = [];
  addEvidence(evidences, makeEvidence('guide', 'title', guide.title));
  const steps = guide.steps.map((s, i) => {
    const index = i + 1;
    let caption = '';
    try {
      const blocks = (s.caption as { blocks?: Array<{ spans?: Array<{ v?: string; c?: unknown }>; items?: unknown[] }> })?.blocks ?? [];
      const walk = (spans: Array<{ v?: string; c?: unknown }>): string => spans.map((x) => x.v ?? (Array.isArray(x.c) ? walk(x.c) : '')).join('');
      caption = blocks.map((b) => (b.spans ? walk(b.spans) : '')).join('\n').trim();
    } catch { caption = ''; }
    const step: ReverseStep = {
      index,
      action: s.action,
      caption,
      note: s.note,
      pageUrl: s.page?.url,
      pageTitle: s.page?.title,
      target: s.target,
      apiRecords: s.apiRecords ?? [],
      images: {},
      evidences: [],
    };
    step.evidences.push(addEvidence(evidences, makeEvidence('guide', 'caption', caption, index)));
    if (step.note) step.evidences.push(addEvidence(evidences, makeEvidence('guide', 'note', step.note, index)));
    if (step.pageUrl) step.evidences.push(addEvidence(evidences, makeEvidence('guide', 'url', step.pageUrl, index)));
    if (step.target) step.evidences.push(addEvidence(evidences, makeEvidence('guide', 'target', JSON.stringify(step.target), index)));
    step.apiRecords.forEach((r, j) => step.evidences.push(addEvidence(evidences, makeEvidence('guide', 'api', JSON.stringify(r), index, j + 1))));
    return step;
  });
  return { id: 'reverse-' + now, title: guide.title, sourceType: 'guide', sourceName: '当前指南', createdAt: guide.createdAt || now, description: guide.description ?? '', steps, findings: [], evidences };
}

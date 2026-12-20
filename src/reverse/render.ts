import { escapeHtml } from '@/core/text';
import type { ReverseEvidence, ReverseFinding, ReverseProject } from './types';

export interface ReverseRenderOptions { includeEvidenceIndex?: boolean }

function mdEscape(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([\`*_{}\[\]()#+\-.!|~])/g, '\$1')
    .replace(/\r?\n/g, ' ');
}
function sectionTitle(section: ReverseFinding['section']): string {
  return ({ usecase: '用例', page: '页面', control: '控件', field: '字段', rule: '规则', api: '接口', state: '状态', question: '待确认', flow: '流程' } as Record<string, string>)[section] ?? section;
}
function formatDate(ts: number): string {
  const d = new Date(ts); const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function evidenceById(project: ReverseProject, id: string): ReverseEvidence | undefined { return project.evidences.find((e) => e.id === id); }
function evidencesText(project: ReverseProject, ids: string[]): string { return ids.length ? ids.map((id) => `\`${id}\``).join('、') : '—'; }
function findingTable(project: ReverseProject, findings: ReverseFinding[]): string {
  if (!findings.length) return '（未观察到）';
  const rows = findings.map((f) => `| ${f.id} | ${mdEscape(f.statement)} | ${f.status} | ${f.confidence} | ${evidencesText(project, f.evidences)} |`);
  return ['| 编号 | 结论 | 状态 | 置信度 | 证据 |', '|---|---|---|---|---|', ...rows].join('\n');
}
function sectionFindings(project: ReverseProject, section: ReverseFinding['section']): string { return findingTable(project, project.findings.filter((f) => f.section === section)); }

/** 生成逆向工程需求设计 Markdown 文档。 */
export function renderReverseMarkdown(project: ReverseProject, opts: ReverseRenderOptions = {}): string {
  const lines: string[] = [];
  lines.push(`# ${mdEscape(project.title)} — 逆向工程需求设计（草稿）`, '');
  lines.push('## 1. 文档信息', '');
  lines.push(`- 来源文件：${mdEscape(project.sourceName)}`);
  lines.push(`- 输入类型：${project.sourceType}`);
  lines.push(`- 生成时间：${formatDate(project.createdAt)}`);
  lines.push(`- 步骤数：${project.steps.length}`);
  lines.push(`- 证据数：${project.evidences.length}`);
  lines.push('');
  lines.push('## 2. 证据边界', '');
  lines.push('- **observed**：导出物中直接观察到。');
  lines.push('- **inferred**：基于证据规则推断，需结合现场复核。');
  lines.push('- **needs-confirmation**：证据不足或存在冲突，必须人工确认。');
  lines.push('- 截图只作为人工证据；本期未做 OCR，不自动提取截图文字。');
  lines.push('');
  lines.push('## 3. 业务背景与目标', '');
  lines.push(project.description ? mdEscape(project.description) : `标题“${mdEscape(project.title)}”表明录制目标为一个业务流程。`);
  lines.push('');
  lines.push('## 4. 角色与权限线索', '');
  const roleFindings = project.findings.filter((f) => /角色|权限|授权/.test(f.statement));
  lines.push(roleFindings.length ? findingTable(project, roleFindings) : '（未观察到明确角色与权限证据。）');
  lines.push('');
  lines.push('## 5. 用例清单', '');
  lines.push(sectionFindings(project, 'usecase'));
  lines.push('');
  lines.push('## 6. 页面与控件清单', '');
  lines.push('### 6.1 页面', '');
  lines.push(sectionFindings(project, 'page'));
  lines.push('', '### 6.2 控件', '');
  lines.push(sectionFindings(project, 'control'));
  lines.push('');
  lines.push('## 7. 字段与数据模型', '');
  lines.push(sectionFindings(project, 'field'));
  lines.push('');
  lines.push('## 8. 业务流程', '');
  if (project.steps.length) {
    lines.push('| 步骤 | 动作 | 文案 | 备注 | 页面 URL | 证据 |', '|---|---|---|---|---|---|');
    for (const s of project.steps) lines.push(`| ${s.index} | ${mdEscape(s.action ?? '—')} | ${mdEscape(s.caption)} | ${mdEscape(s.note ?? '')} | ${mdEscape(s.pageUrl ?? '')} | ${evidencesText(project, s.evidences.slice(0, 5))} |`);
  } else lines.push('（未观察到步骤。）');
  lines.push('', '## 9. 业务规则与校验', '');
  lines.push(sectionFindings(project, 'rule'));
  lines.push('');
  lines.push('## 10. 接口清单', '');
  lines.push(sectionFindings(project, 'api'));
  lines.push('');
  lines.push('## 11. 状态流转', '');
  lines.push(sectionFindings(project, 'state'));
  lines.push('');
  lines.push('## 12. 异常与边界', '');
  lines.push('- 未观察到异常输入、重复提交、权限不足等边界场景；如需完整设计，应补充录制或手工确认。');
  lines.push('');
  lines.push('## 13. 待确认问题', '');
  lines.push(sectionFindings(project, 'question'));
  lines.push('');
  lines.push('## 14. 附录：证据索引', '');
  if (opts.includeEvidenceIndex === false) lines.push('（本次未包含证据索引。）');
  else {
    lines.push('| 证据编号 | 来源 | 步骤 | 类型 | 内容 |', '|---|---|---|---|---|');
    for (const e of project.evidences) lines.push(`| \`${e.id}\` | ${e.source} | ${e.stepIndex ?? '—'} | ${e.kind} | ${mdEscape(e.text.slice(0, 160))} |`);
  }
  lines.push('');
  return lines.join('\n');
}

/** 生成简单 HTML 阅读版，无外链，无脚本。 */
export function renderReverseHtml(project: ReverseProject, opts: ReverseRenderOptions = {}): string {
  const md = renderReverseMarkdown(project, opts);
  const esc = escapeHtml;
  const body = md.split('\n').map((line) => {
    if (/^# /.test(line)) return `<h1>${esc(line.slice(2))}</h1>`;
    if (/^## /.test(line)) return `<h2>${esc(line.slice(3))}</h2>`;
    if (/^### /.test(line)) return `<h3>${esc(line.slice(4))}</h3>`;
    if (/^\|/.test(line)) return `<p class="table-line">${esc(line)}</p>`;
    if (/^-\s/.test(line)) return `<li>${esc(line.replace(/^-\s*/, ''))}</li>`;
    if (/^\d+\.\s/.test(line)) return `<li>${esc(line.replace(/^\d+\.\s*/, ''))}</li>`;
    if (!line.trim()) return '<div class="gap"></div>';
    return `<p>${esc(line)}</p>`;
  }).join('\n');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(project.title)} · 逆向工程需求设计</title><style>
body{margin:0;font-family:"Microsoft YaHei","PingFang SC",system-ui,sans-serif;color:#1f2937;background:#f6f7fb;line-height:1.7}
main{max-width:960px;margin:0 auto;padding:28px 20px 60px;background:#fff;border-radius:14px;box-shadow:0 2px 10px rgba(15,23,42,.06)}
h1{font-size:26px}h2{font-size:20px;margin-top:28px;border-bottom:1px solid #e5e7eb;padding-bottom:6px}h3{font-size:16px}
p{margin:6px 0}.table-line{font-family:Consolas,Menlo,monospace;font-size:12px;white-space:pre-wrap;background:#f9fafb;padding:4px 8px;border-radius:6px;overflow-x:auto}.gap{height:8px}
code{background:#f3f4f6;padding:1px 5px;border-radius:4px}li{margin:2px 0}
</style></head><body><main>${body}</main></body></html>`;
}

/** 导出证据索引 JSON 文本。 */
export function renderEvidenceJson(project: ReverseProject): string {
  return JSON.stringify({ schemaVersion: 1, title: project.title, sourceName: project.sourceName, sourceType: project.sourceType, generatedAt: Date.now(), steps: project.steps, findings: project.findings, evidences: project.evidences }, null, 2);
}

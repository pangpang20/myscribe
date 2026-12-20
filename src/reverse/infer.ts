import type { ReverseFinding, ReverseProject, ReverseStep } from './types';

function evs(...ids: Array<string | undefined>): string[] { return ids.filter((x): x is string => !!x); }
function uniq<T>(xs: T[]): T[] { return [...new Set(xs)]; }
function plainCaption(s: ReverseStep): string { return s.caption.replace(/\s+/g, ' ').trim(); }

function addFinding(project: ReverseProject, f: ReverseFinding): void {
  if (!project.findings.some((x) => x.id === f.id && x.section === f.section && x.statement === f.statement)) project.findings.push(f);
}

/** 参考 Process Recorder：把连续输入会话合并为语义动作，避免逐字符事件误导需求推断。 */
function semanticNotes(project: ReverseProject): string[] {
  const notes: string[] = [];
  const inputSteps = project.steps.filter((s) => /输入|填写/.test(s.caption));
  if (inputSteps.length > 1) {
    notes.push(`观察到 ${inputSteps.length} 个输入类步骤；录制侧已按 focus→blur 会话合并最终值，分析时不再拆成逐字符事件。`);
  }
  const repeated = project.steps.filter((s, i, arr) => i > 0 && s.caption === arr[i - 1]?.caption);
  if (repeated.length) notes.push(`观察到 ${repeated.length} 个重复文案步骤，可能存在重复操作或未合并动作，需要人工复核。`);
  return notes;
}

interface ApiObservation { method: string; url: string; normalized: string; count: number; evidenceIds: string[]; sensitive: boolean }
function normalizeApiPath(url: string): string {
  try {
    let pathname = url;
    let query = '';
    if (/^https?:\/\//i.test(url)) {
      const u = new URL(url);
      pathname = u.pathname;
      query = u.search;
    } else {
      const q = url.indexOf('?');
      if (q >= 0) { pathname = url.slice(0, q); query = url.slice(q); }
    }
    const normalizedPath = pathname.replace(/\/(?:\d+|[0-9a-f]{24}|[0-9a-f-]{36})(?=\/|$)/gi, '/{id}');
    const normalizedQuery = query.replace(/([?&][^=]+=)[^&]*/g, '$1{value}');
    return normalizedPath + normalizedQuery;
  } catch { return url; }
}
function apiObservations(project: ReverseProject): ApiObservation[] {
  const map = new Map<string, ApiObservation>();
  for (const step of project.steps) {
    for (const rec of step.apiRecords) {
      const r = rec as { method?: unknown; url?: unknown };
      const method = String(r.method ?? 'UNKNOWN').toUpperCase();
      const url = String(r.url ?? '');
      if (!url) continue;
      const normalized = normalizeApiPath(url);
      const key = method + ' ' + normalized;
      const sensitive = /password|token|secret|key|authorization|身份证|银行卡|手机号/i.test(url + JSON.stringify(rec));
      const existing = map.get(key);
      const evidence = step.evidences.filter((e) => e.includes('-API'))[0];
      if (existing) { existing.count += 1; if (evidence) existing.evidenceIds.push(evidence); }
      else map.set(key, { method, url, normalized, count: 1, evidenceIds: evs(evidence), sensitive });
    }
  }
  return [...map.values()];
}

/** 从归一化证据生成需求/设计推断草稿。所有结论带证据与状态，不虚构未观察事实。 */
export function inferReverse(project: ReverseProject): ReverseProject {
  const findings: ReverseFinding[] = [];
  const title = project.title || '未命名逆向分析';
  const titleEvidence = project.evidences.find((e) => e.kind === 'title')?.id;
  const allStepEvidence = evs(...project.steps.flatMap((s) => s.evidences));

  const hasCreate = /创建|新建|添加|录入|新增/.test(title);
  if (hasCreate) {
    findings.push({ id: 'UC-01', section: 'usecase', title: '新建业务对象', statement: `标题表明目标流程包含新建/创建类能力：${title}。`, evidences: evs(titleEvidence), confidence: 'high', status: 'inferred' });
  }
  if (/授权/.test(title) && !project.steps.some((s) => /授权|角色|权限/.test(plainCaption(s)))) {
    findings.push({ id: 'UC-02', section: 'question', title: '授权能力待确认', statement: '标题包含“授权”，但当前步骤未观察到授权动作，需现场确认具体含义。', evidences: evs(titleEvidence), confidence: 'low', status: 'needs-confirmation' });
  }

  const pages = uniq(project.steps.map((s) => s.pageUrl).filter((u): u is string => !!u));
  const pageFindings = pages.map((url, i) => ({
    id: `PAGE-${String(i + 1).padStart(2, '0')}`, section: 'page' as const, title: '观察到的页面',
    statement: `观察到页面地址：${url}`,
    evidences: uniq(project.steps.filter((s) => s.pageUrl === url).flatMap((s) => s.evidences.filter((e) => e.startsWith('S') && e.includes('-URL')))),
    confidence: 'high' as const, status: 'observed' as const,
  }));
  findings.push(...pageFindings);

  for (const step of project.steps) {
    const text = plainCaption(step);
    const capEv = step.evidences.find((e) => e.includes('-CAPTION'));
    const click = text.match(/点击「([^」]+)」按钮/);
    if (click) findings.push({ id: `CTRL-${step.index}`, section: 'control', title: '按钮控件', statement: `页面包含按钮「${click[1]}」。`, evidences: evs(capEv), confidence: 'high', status: 'observed' });
    const input = text.match(/在「([^」]+)」中输入「([^」]+)」/);
    if (input) findings.push({ id: `FLD-${step.index}`, section: 'field', title: '输入字段', statement: `字段「${input[1]}」为文本输入；已观察示例值「${input[2]}」。`, evidences: evs(capEv), confidence: 'high', status: 'observed' });
    const password = text.match(/在「([^」]+)」中输入密码/);
    if (password) findings.push({ id: `FLD-${step.index}`, section: 'field', title: '敏感字段', statement: `字段「${password[1]}」为密码输入；导出未记录明文。`, evidences: evs(capEv), confidence: 'high', status: 'observed' });
    const select = text.match(/在「([^」]+)」下拉框中选择「([^」]+)」/);
    if (select) findings.push({ id: `FLD-${step.index}`, section: 'field', title: '枚举字段', statement: `字段「${select[1]}」为下拉框；已观察选项「${select[2]}」。`, evidences: evs(capEv), confidence: 'high', status: 'observed' });
    const toggle = text.match(/(?:勾选|取消勾选)「([^」]+)」/);
    if (toggle) findings.push({ id: `FLD-${step.index}`, section: 'field', title: '布尔字段', statement: `字段「${toggle[1]}」为勾选类控件。`, evidences: evs(capEv), confidence: 'high', status: 'observed' });
    if (/按下 Enter 键/.test(text)) findings.push({ id: `RULE-${step.index}`, section: 'rule', title: '提交动作线索', statement: '观察到按下 Enter，可能为提交或确认动作，需结合页面行为确认。', evidences: evs(capEv), confidence: 'medium', status: 'inferred' });
    if (/跳转到「([^」]+)」页面/.test(text)) findings.push({ id: `FLOW-${step.index}`, section: 'flow', title: '页面流转', statement: text, evidences: evs(capEv), confidence: 'medium', status: 'observed' });
    if (step.note && /邮箱|手机号|身份证|银行卡/.test(step.note) && !project.steps.some((s) => /邮箱/.test(plainCaption(s)))) {
      findings.push({ id: `Q-${step.index}`, section: 'question', title: '备注与步骤不一致', statement: `备注“${step.note}”提到敏感字段，但步骤中未观察到对应输入框。`, evidences: evs(step.evidences.find((e) => e.includes('-NOTE'))), confidence: 'medium', status: 'needs-confirmation' });
    }
    if (step.apiRecords.length) findings.push({ id: `API-${step.index}`, section: 'api', title: '观察到 API 请求', statement: `步骤 ${step.index} 观察到 ${step.apiRecords.length} 条 API 请求。`, evidences: evs(step.evidences.find((e) => e.includes('-API'))), confidence: 'high', status: 'observed' });
  }

  const hasSubmit = project.steps.some((s) => /保存|提交|确定|确认|创建|完成/.test(plainCaption(s)));
  if (!hasSubmit && project.steps.length) findings.push({ id: 'Q-SUBMIT', section: 'question', title: '缺少提交动作', statement: '未观察到最终保存/提交/确定动作，需确认流程是否完整。', evidences: allStepEvidence.slice(0, 8), confidence: 'medium', status: 'needs-confirmation' });

  for (const note of semanticNotes(project)) {
    findings.push({ id: `SEM-${findings.length + 1}`, section: 'flow', title: '语义动作合并观察', statement: note, evidences: allStepEvidence.slice(0, 6), confidence: 'medium', status: 'inferred' });
  }
  const obs = apiObservations(project);
  for (const o of obs) {
    findings.push({ id: `API-OBS-${findings.length + 1}`, section: 'api', title: '接口观察证据', statement: `观察到 ${o.method} ${o.normalized} 共 ${o.count} 次；原始示例 ${o.url}；${o.sensitive ? '命中敏感字段关键词，仍需按脱敏规则复核。' : '未命中敏感字段关键词。'}`, evidences: uniq(o.evidenceIds), confidence: 'high', status: 'observed' });
  }
  const apiCount = project.steps.reduce((n, s) => n + s.apiRecords.length, 0);
  if (!apiCount) findings.push({ id: 'API-NONE', section: 'api', title: '未观察到 API 证据', statement: '未观察到 API 请求信息；不能据此判断目标系统没有接口调用，建议重新录制开启 API 捕获或结合开发者工具补充。', evidences: evs(titleEvidence), confidence: 'low', status: 'needs-confirmation' });

  const stateCount = project.steps.filter((s) => /状态|待审核|已通过|已拒绝|启用|停用/.test(plainCaption(s))).length;
  if (!stateCount) findings.push({ id: 'STATE-NONE', section: 'state', title: '未观察到状态流转', statement: '当前证据中未观察到明确的状态变化。', evidences: allStepEvidence.slice(0, 4), confidence: 'low', status: 'needs-confirmation' });

  return { ...project, findings };
}

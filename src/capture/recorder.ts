import { describeAction, type ActionDraft, type ElementInfo, type ElementKind } from '@/core/describe';
import { redactInput, isSensitiveField, DEFAULT_REDACT, type RedactSettings } from '@/core/redact';
import type { ActionMessage, SessionPush } from './protocol';

interface CaptureState { active: boolean; paused: boolean; }
let state: CaptureState = { active: false, paused: false };
let lastInput: { el: Element; at: number; prevHad: boolean } | null = null;
let lastToggleClick: { el: Element; at: number } | null = null;
let pendingInput: Element | null = null;
let inputSessionCounter = 0;
let currentSession: { el: Element; id: number } | null = null;
let scrollTimer: ReturnType<typeof setTimeout> | null = null;
let lastScrollTarget: EventTarget | null = null;

const norm = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();

function isVisible(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
}

function textOf(el: Element, max = 80): string {
  // 仅取可见直接文本/aria，不深入大容器
  const t = norm(el.getAttribute('aria-label')) || norm((el as HTMLElement).innerText || el.textContent);
  return t.length > max ? t.slice(0, max) : t;
}

/** 找到与控件关联的标签文本：label for / 包裹 label / aria-labelledby / placeholder / title / name 属性 */
function labelFor(el: Element): string {
  const e = el as HTMLInputElement;
  if (e.labels && e.labels.length) { const t = norm(e.labels[0].textContent); if (t) return t; }
  const id = el.getAttribute('id');
  if (id) {
    try { const l = document.querySelector(`label[for="${CSS.escape(id)}"]`); if (l) { const t = norm(l.textContent); if (t) return t; } } catch { /* ignore */ }
  }
  const lb = el.getAttribute('aria-labelledby');
  if (lb) {
    for (const rid of lb.split(/\s+/)) { const n = document.getElementById(rid); if (n) { const t = norm(n.textContent); if (t) return t; } }
  }
  return norm(el.getAttribute('aria-label')) || norm(el.getAttribute('placeholder')) || norm(el.getAttribute('title')) || norm(el.getAttribute('name')) || '';
}

/** 向上查找可点击的语义容器（事件发生在内部 span/svg 时） */
function closestSemantic(el: Element, selector: string): Element | null {
  try { return el.closest(selector); } catch { return null; }
}

const CLICKABLE = 'a[href],button,[role="button"],summary,input[type="button"],input[type="submit"],input[type="reset"],input[type="checkbox"],input[type="radio"],label,[role="link"],[role="tab"],[role="menuitem"],[role="option"],[role="checkbox"],[role="radio"],[role="switch"],[onclick],select,[role="combobox"]';

export function parseElement(el: Element): ElementInfo {
  const tag = el.tagName.toLowerCase();
  const role = (el.getAttribute('role') || '').toLowerCase();
  const type = tag === 'input' ? ((el.getAttribute('type') || 'text').toLowerCase()) : '';
  let kind: ElementKind = 'unknown';
  let name = '';
  const info: ElementInfo = { kind: 'unknown', tag, role: role || undefined, inputType: type || undefined };
  if (tag === 'a' && (el.hasAttribute('href') || role === 'link')) { kind = 'link'; name = textOf(el) || norm(el.getAttribute('title')); }
  else if (tag === 'button' || type === 'button' || type === 'submit' || type === 'reset' || role === 'button') {
    kind = 'button';
    name = tag === 'input' ? norm((el as HTMLInputElement).value) || norm(el.getAttribute('aria-label')) : (textOf(el) || norm(el.getAttribute('aria-label')) || norm(el.getAttribute('title')));
  }
  else if (role === 'tab' || el.getAttribute('data-role') === 'tab' || el.getAttribute('aria-selected') !== null) { kind = 'tab'; name = textOf(el); }
  else if (role === 'menuitem' || role === 'menuitemcheckbox' || role === 'menuitemradio') { kind = 'menuitem'; name = textOf(el); }
  else if (role === 'option') { kind = 'option'; name = textOf(el); }
  else if (type === 'checkbox' || role === 'checkbox') { kind = 'checkbox'; name = labelFor(el) || textOf(el); }
  else if (type === 'radio' || role === 'radio') { kind = 'radio'; name = labelFor(el) || textOf(el); }
  else if (role === 'switch') { kind = 'switch'; name = labelFor(el) || textOf(el); }
  else if (tag === 'select' || role === 'combobox' || el.getAttribute('aria-haspopup') === 'listbox') { kind = 'combobox'; name = labelFor(el); }
  else if (tag === 'textarea' || (tag === 'input' && type !== 'hidden' && type !== 'button' && type !== 'submit' && type !== 'reset' && type !== 'checkbox' && type !== 'radio' && type !== 'file') || (el as HTMLElement).isContentEditable) { kind = 'textbox'; name = labelFor(el); }
  else if (el === document.body || el === document.documentElement) { kind = 'unknown'; }
  else { kind = 'text'; name = textOf(el); }

  info.kind = kind;
  info.name = name ? name.slice(0, 80) : undefined;
  if (kind === 'checkbox' || kind === 'radio' || kind === 'switch') {
    const checked = (el as HTMLInputElement).checked;
    info.checked = typeof checked === 'boolean' ? checked : el.getAttribute('aria-checked') === 'true';
  }
  if (kind === 'combobox' && tag === 'select') info.selectedText = (el as HTMLSelectElement).selectedOptions?.[0]?.textContent?.trim() || '';
  if (kind === 'combobox' && tag !== 'select') {
    const opt = norm(el.getAttribute('aria-valuetext')) || norm((el as HTMLElement).innerText);
    info.selectedText = opt.slice(0, 60);
  }
  if (kind === 'textbox' && tag === 'input') info.value = '';
  return info;
}

/** 生成稳定的选择器元数据（仅记录，不做回放；用于排除规则与定位提示） */
export function selectorInfo(el: Element): { selector: string; selectorKind: 'testid' | 'id' | 'name' | 'role-text' | 'css-path' } {
  for (const a of ['data-testid', 'data-test', 'data-cy', 'data-qa']) {
    const v = el.getAttribute(a);
    if (v) return { selector: `[${a}="${v.replace(/"/g, '\\"')}"]`, selectorKind: 'testid' };
  }
  const id = el.getAttribute('id');
  if (id && id.length <= 40 && !/\d{6,}|[a-f0-9]{16,}/i.test(id)) {
    try { if (document.querySelectorAll(`#${CSS.escape(id)}`).length === 1) return { selector: `#${CSS.escape(id)}`, selectorKind: 'id' }; } catch { /* ignore */ }
  }
  const name = el.getAttribute('name');
  if (name) return { selector: `${el.tagName.toLowerCase()}[name="${name.replace(/"/g, '\\"')}"]`, selectorKind: 'name' };
  const txt = textOf(el, 40);
  if (txt) return { selector: `${el.tagName.toLowerCase()}:has-text("${txt.replace(/"/g, '\\"')}")`, selectorKind: 'role-text' };
  const parts: string[] = [];
  let cur: Element | null = el;
  for (let d = 0; cur && cur.nodeType === 1 && d < 6 && cur !== document.documentElement; d++) {
    const tag = cur.tagName.toLowerCase();
    let idx = 1, sib: Element | null = cur;
    while ((sib = sib.previousElementSibling)) if (sib.tagName === cur.tagName) idx++;
    parts.unshift(`${tag}:nth-of-type(${idx})`);
    cur = cur.parentElement;
  }
  return { selector: parts.join('>'), selectorKind: 'css-path' };
}

function isIgnoredTarget(el: Element, ignoreSelectors: string): boolean {
  if (el.closest('[data-myscribe-ignore]')) return true;
  if (ignoreSelectors.trim()) {
    for (const sel of ignoreSelectors.split(',').map((s) => s.trim()).filter(Boolean)) {
      try { if (el.closest(sel)) return true; } catch { /* 非法选择器忽略 */ }
    }
  }
  return false;
}

export interface RecorderDeps {
  send: (msg: ActionMessage) => void;
  getRedact?: () => RedactSettings;
  getIgnoreSelectors?: () => string;
  getRecordScroll?: () => boolean;
}

function viewportInfo() {
  return { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 };
}

/** 在内容脚本里安装事件监听；返回卸载函数 */
export function installRecorder(deps: RecorderDeps): () => void {
  const cleanups: (() => void)[] = [];
  const on = (target: EventTarget, type: string, fn: EventListenerOrEventListenerObject, opts?: boolean | AddEventListenerOptions) => {
    target.addEventListener(type, fn as EventListener, opts);
    cleanups.push(() => target.removeEventListener(type, fn as EventListener, opts));
  };
  const emit = (el: Element | null, draft: ActionDraft, extra: Partial<ActionMessage> = {}) => {
    if (!state.active || state.paused) return;
    if (el && isIgnoredTarget(el, deps.getIgnoreSelectors?.() ?? '')) return;
    let rect: ActionMessage['rect'];
    let targetMeta: ActionMessage['targetMeta'];
    if (el && el !== document.body && el !== document.documentElement) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) rect = { x: r.left, y: r.top, w: r.width, h: r.height };
      const si = selectorInfo(el);
      targetMeta = { ...si, tag: el.tagName.toLowerCase(), role: (el.getAttribute('role') || undefined), name: draft.info?.name };
    }
    const vp = viewportInfo();
    deps.send({
      type: 'MYS:ACTION', draft, rect, point: draft.info?.point, targetMeta, dpr: vp.dpr, viewport: { w: vp.w, h: vp.h },
      url: location.href, title: document.title, ...extra,
    });
  };

  // ---------- 点击 / 勾选 ----------
  const onClick = (rawEv: Event) => {
    const ev = rawEv as MouseEvent;
    if (!ev.isTrusted) return;
    const target = ev.target as Element | null;
    if (!target || target.nodeType !== 1) return;
    if (isIgnoredTarget(target, deps.getIgnoreSelectors?.() ?? '')) return;
    // 富文本编辑器内部点击不单独成步（其输入由 input 事件处理）
    const semantic = closestSemantic(target, CLICKABLE) || target;
    // 点击 label 实际切换的是关联控件：以控件为语义目标
    let el: Element = semantic;
    if (semantic.tagName === 'LABEL') {
      const forId = semantic.getAttribute('for');
      const ctl = forId ? document.getElementById(forId) : semantic.querySelector('input,select,textarea');
      if (ctl) el = ctl; else return; // 纯 label 无控件：交给页面处理，不录
    }
    const tag = el.tagName.toLowerCase();
    const type = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '';
    // 勾选类：用点击后的状态（click 在默认行为之后触发，checked 已切换）
    if (type === 'checkbox' || type === 'radio' || (el.getAttribute('role') === 'checkbox' || el.getAttribute('role') === 'radio' || el.getAttribute('role') === 'switch')) {
      const info = parseElement(el);
      lastToggleClick = { el, at: Date.now() };
      emit(el, { kind: 'toggle', info });
      return;
    }
    // select 的点击只展开下拉，选择结果由 change 生成一步
    if (tag === 'select') return;
    const info = parseElement(el);
    info.point = { x: ev.clientX, y: ev.clientY };
    if (info.kind === 'unknown' || (info.kind === 'text' && !info.name)) {
      emit(target === document.body ? null : (rectOf(el) ? el : null), { kind: 'click', info: { kind: 'unknown', tag: el.tagName.toLowerCase(), point: info.point } });
      return;
    }
    emit(el, { kind: ev.detail >= 2 ? 'dblclick' : 'click', info });
  };
  function rectOf(el: Element): boolean { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }
  // 双击：click 事件 detail=2 已处理；阻止 dblclick 重复生成
  on(document, 'click', onClick, true);

  // ---------- 文本输入（防抖到稳定后提交） ----------
  const commitInput = (el: Element, force = false) => {
    const inp = el as HTMLInputElement;
    const info = parseElement(el);
    const sensitive = isSensitiveField(info.inputType, el.getAttribute('autocomplete'));
    const rawValue = (el as HTMLElement).isContentEditable ? (el as HTMLElement).innerText : inp.value;
    const redact = deps.getRedact?.() ?? DEFAULT_REDACT;
    const had = !!(lastInput && lastInput.el === el && lastInput.prevHad);
    let value: string | undefined; let hasValue = false; let redacted = false;
    if (sensitive) {
      hasValue = !!rawValue;
      info.redacted = true;
      value = undefined; // 值永不传递
    } else {
      const rr = redactInput(rawValue, redact);
      value = rr.value; hasValue = !!rawValue; redacted = rr.redacted;
      if (redacted) info.redacted = true;
    }
    const sessionId = currentSession && currentSession.el === el ? currentSession.id : undefined;
    const draft: ActionDraft = { kind: 'input', info, value, hasValue, hadPreviousValue: had, inputSession: sessionId };
    // 脱敏字段在截图上自动加模糊标注由后台按 draft.info.redacted 处理（见 background buildStepFromMeta）
    emit(el, draft);
    if (lastInput && lastInput.el === el) lastInput.at = Date.now();
    void force;
  };
  const onInput = (rawEv: Event) => {
    const ev = rawEv as InputEvent;
    const el = ev.target as Element | null;
    if (!el || !(el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || (el as HTMLElement).isContentEditable)) return;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (tag === 'input' && ['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color', 'hidden'].includes(type)) return;
    if (isIgnoredTarget(el, deps.getIgnoreSelectors?.() ?? '')) return;
    if (!lastInput || lastInput.el !== el) {
      lastInput = { el, at: Date.now(), prevHad: false };
      pendingInput = el;
      scheduleCommit(el);
    } else {
      lastInput.at = Date.now();
    }
  };
  let inputTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleCommit = (el: Element) => {
    if (inputTimer) clearTimeout(inputTimer);
    inputTimer = setTimeout(() => { inputTimer = null; if (lastInput && lastInput.el === el) { commitInput(el); lastInput = { el, at: Date.now(), prevHad: true }; if (pendingInput === el) pendingInput = null; } }, 450);
  };
  // IME：组合输入结束才提交
  on(document, 'compositionstart', () => { if (inputTimer) { clearTimeout(inputTimer); inputTimer = null; } }, true);
  on(document, 'compositionend', (ev) => { const el = (ev as CompositionEvent).target as Element | null; if (el) { scheduleCommit(el); } }, true);
  on(document, 'input', onInput, true);
  // 每次聚焦输入控件开启新会话：同一会话内的多次输入合并为一个最终状态步骤
  const onFocusIn = (ev: Event) => {
    const el = ev.target as Element | null;
    if (!el) return;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    const isTextField = tag === 'textarea' || (tag === 'input' && !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color', 'hidden'].includes(type)) || (el as HTMLElement).isContentEditable;
    if (!isTextField) return;
    if (!currentSession || currentSession.el !== el) currentSession = { el, id: ++inputSessionCounter };
  };
  on(document, 'focusin', onFocusIn, true);
  const onBlur = (rawEv: Event) => {
    const ev = rawEv as FocusEvent;
    const el = ev.target as Element | null;
    if (el && lastInput && lastInput.el === el) { if (inputTimer) { clearTimeout(inputTimer); inputTimer = null; } commitInput(el, true); lastInput = { el, at: Date.now(), prevHad: true }; if (pendingInput === el) pendingInput = null; }
  };
  on(document, 'focusout', onBlur, true);

  // ---------- 下拉选择 / 日期等 change ----------
  const onChange = (ev: Event) => {
    const el = ev.target as Element | null;
    if (!el) return;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (tag === 'select') {
      const info = parseElement(el);
      emit(el, { kind: 'select', info });
    } else if (tag === 'input' && (type === 'checkbox' || type === 'radio')) {
      // 鼠标点击已由 click 处理器记录，change 紧随其后：时间窗内去重；键盘/脚本只触发 change 时保留
      if (lastToggleClick && lastToggleClick.el === el && Date.now() - lastToggleClick.at < 600) return;
      const info = parseElement(el);
      emit(el, { kind: 'toggle', info });
    } else if (tag === 'input' && ['date', 'month', 'week', 'time', 'datetime-local', 'color', 'file'].includes(type)) {
      const info = parseElement(el);
      if (type === 'file') {
        const files = (el as HTMLInputElement).files;
        info.redacted = true;
        emit(el, { kind: 'input', info, value: '', hasValue: !!files?.length });
      } else {
        const v = (el as HTMLInputElement).value;
        emit(el, { kind: 'input', info, value: v, hasValue: !!v });
      }
    }
  };
  on(document, 'change', onChange, true);

  // ---------- 按键（Enter/Tab/Esc 单独，组合键记录；普通字符由 input 事件覆盖） ----------
  const onKey = (rawEv: Event) => {
    const ev = rawEv as KeyboardEvent;
    if (!ev.isTrusted) return;
    const el = ev.target as Element | null;
    if (el && isIgnoredTarget(el, deps.getIgnoreSelectors?.() ?? '')) return;
    const mod = ev.ctrlKey || ev.metaKey || ev.altKey;
    const k = ev.key;
    if (!['Enter', 'Tab', 'Escape'].includes(k) && !mod) return;
    if (k === 'Tab' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName ?? '') && !(el as HTMLElement | null)?.isContentEditable) {
      // 页面内 Tab 切换焦点也算操作
    }
    const combo = mod ? [ev.ctrlKey || ev.metaKey ? 'Ctrl' : '', ev.altKey ? 'Alt' : '', ev.shiftKey ? 'Shift' : '', k.length === 1 ? k.toUpperCase() : k].filter(Boolean).join('+') : undefined;
    // 文本输入防抖期内按 Enter：先提交输入本身（更新同一步），再单独记录按键步骤
    if (inputTimer) { clearTimeout(inputTimer); inputTimer = null; }
    // 回车前刚输入的内容并入输入步骤（在此提交），再单独记录按键步骤
    if (pendingInput && k === 'Enter') { const pe = pendingInput; pendingInput = null; commitInput(pe); }
    emit(el && el !== document.body ? el : null, combo ? { kind: 'key', combo, info: el ? parseElement(el) : undefined } : { kind: 'key', key: k, info: el ? parseElement(el) : undefined });
  };
  on(document, 'keydown', onKey, true);

  // ---------- 滚动（停止 500ms 后合并为一步，可按设置关闭） ----------
  const onScroll = (ev: Event) => {
    if (!ev.isTrusted) return;
    if (deps.getRecordScroll && !deps.getRecordScroll()) return;
    const doc = document.scrollingElement || document.documentElement;
    lastScrollTarget = doc;
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      scrollTimer = null;
      const y = window.scrollY, max = doc.scrollHeight - window.innerHeight;
      if (doc.scrollHeight <= window.innerHeight + 2) return; // 页面不可滚动
      const dir: 'up' | 'down' | 'top' | 'bottom' = y <= 2 ? 'top' : (max > 0 && y >= max - 2 ? 'bottom' : (lastY > y ? 'up' : 'down'));
      lastY = y;
      emit(null, { kind: 'scroll', scrollDir: dir });
    }, 500);
  };
  let lastY = window.scrollY;
  on(document, 'scroll', (ev) => onScroll(ev), { capture: true, passive: true });

  // ---------- 会话状态控制 ----------
  const onMsg = (msg: SessionPush | { type: string }, _sender: unknown, sendResponse?: (r: unknown) => void) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'MYS:SESSION') {
      const m = msg as SessionPush;
      state = { active: m.active, paused: m.paused };
    } else if (msg.type === 'MYS:GET_STATE') {
      sendResponse?.(state);
    }
  };
  try { chrome.runtime.onMessage.addListener(onMsg as never); } catch { /* 单测环境无 chrome */ }
  cleanups.push(() => { try { chrome.runtime.onMessage.removeListener(onMsg as never); } catch { /* ignore */ } });
  // 初始状态查询
  try { chrome.runtime.sendMessage({ type: 'MYS:STATE?' }).then((r: unknown) => { const s = (r as { session?: { active: boolean; paused: boolean } | null })?.session; if (s) state = { active: s.active, paused: s.paused }; }).catch(() => undefined); } catch { /* ignore */ }
  return () => { for (const c of cleanups) c(); if (inputTimer) clearTimeout(inputTimer); if (scrollTimer) clearTimeout(scrollTimer); };
}

/** 内容脚本入口调用：安装并连接到后台 */
export function captureAction(): void {
  if ((globalThis as { __myscribeInstalled?: boolean }).__myscribeInstalled) return;
  (globalThis as { __myscribeInstalled?: boolean }).__myscribeInstalled = true;
  installRecorder({
    send: (msg) => { try { chrome.runtime.sendMessage(msg).catch(() => undefined); } catch { /* 扩展已卸载 */ } },
  });
}

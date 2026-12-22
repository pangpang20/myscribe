/**
 * MyScribe 后台 Service Worker：录制会话状态机（外置 chrome.storage.session）、
 * 动态注册/注销录制内容脚本、限速截图（≤2 次/秒）、写入 IndexedDB、广播状态、快捷键。
 */
import { getDB } from '@/storage/db';
import { storeScreenshotOnce } from '@/capture/screenshot';
import { createGuide, getGuide, putGuide } from '@/storage/guides';
import { createVersion, pruneVersions } from '@/storage/versions';
import { getSettings } from '@/storage/settings';
import { buildStepFromMeta } from '@/capture/step';
import { appendOrMergeStep } from '@/core/steps';
import { computeFocusRect } from '@/core/geometry';
import { newId } from '@/core/ids';
import { textNodeToPlain } from '@/core/text';
import type { Guide, RecordingSession, Step } from '@/core/types';
import { shouldAttachApiToStep, type ApiRecord } from '@/core/api-scrub';
import { createRateLimiter } from '@/capture/queue';
import { NetworkCollector } from '@/capture/network';
import { CONTENT_SCRIPT_ID, isExtensionPage, type ActionMessage, type BgRequest, type BgResponse, type SessionPush, type StatePush, type ToastPush } from '@/capture/protocol';

const SESSION_KEY = 'myscribe.session';
const ARM_KEY = 'myscribe.armReplace';
const log = (...a: unknown[]) => console.log('[myscribe]', ...a);

async function getSession(): Promise<RecordingSession | null> {
  const r = await chrome.storage.session.get(SESSION_KEY);
  return (r[SESSION_KEY] as RecordingSession | undefined) ?? null;
}
async function setSession(s: RecordingSession | null): Promise<void> {
  if (s) await chrome.storage.session.set({ [SESSION_KEY]: s });
  else await chrome.storage.session.remove(SESSION_KEY);
  try {
    await chrome.action.setBadgeText({ text: !s ? '' : s.paused ? '‖' : String(s.stepCount) });
    await chrome.action.setBadgeBackgroundColor({ color: s && !s.paused ? '#e11d48' : '#6b7280' });
  } catch (e) { log('badge failed', String(e)); }
}
async function broadcastState(lastStep?: StatePush['lastStep'], error?: string): Promise<void> {
  const msg: StatePush = { type: 'MYS:STATE', session: await getSession(), lastStep, error };
  try { await chrome.runtime.sendMessage(msg); } catch { /* 无接收端 */ }
}
async function toast(text: string, level: 'info' | 'error' = 'info'): Promise<void> {
  const msg: ToastPush = { type: 'MYS:TOAST', text, level };
  try { await chrome.runtime.sendMessage(msg); } catch { /* ignore */ }
}

async function pushToTabs(session: RecordingSession | null): Promise<void> {
  const msg: SessionPush = session
    ? { type: 'MYS:SESSION', active: session.active, paused: session.paused, guideId: session.guideId }
    : { type: 'MYS:SESSION', active: false, paused: true };
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map(async (t) => {
    if (!t.id || !t.url || isExtensionPage(t.url)) return;
    try { await chrome.tabs.sendMessage(t.id, msg); } catch { /* 页面已关闭或未注入 */ }
  }));
}

async function ensureContentScripts(): Promise<void> {
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [CONTENT_SCRIPT_ID] });
    if (!existing.length) {
      await chrome.scripting.registerContentScripts([{
        id: CONTENT_SCRIPT_ID, matches: ['http://*/*', 'https://*/*'], js: ['content-scripts/recorder.js'],
        runAt: 'document_start', allFrames: true, persistAcrossSessions: false,
      }]);
      log('content script registered');
    }
  } catch (e) { log('register failed', String(e)); }
}
async function unregisterContentScripts(): Promise<void> {
  try { await chrome.scripting.unregisterContentScripts({ ids: [CONTENT_SCRIPT_ID] }); log('content script unregistered'); }
  catch (e) { log('unregister failed', String(e)); }
}
/** 给已打开的普通标签页注入录制脚本（registerContentScripts 仅对之后加载的页面生效） */
async function injectIntoTab(tabId: number): Promise<void> {
  try { await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content-scripts/recorder.js'] }); }
  catch (e) { log('inject failed', tabId, String(e)); }
}

/** 「重新截图」等单次抓图：复用同一套一次解码落库逻辑 */
async function storeScreenshot(dataUrl: string): Promise<NonNullable<Step['image']>> {
  return (await storeScreenshotOnce(dataUrl)).image;
}

// ---------------- 动作处理（串行 + 限速） ----------------
let actionChain: Promise<void> = Promise.resolve();
/** 录制期间的网络采集器（debugger 常驻 attach） */
let netCollector: NetworkCollector | null = null;
/** 当前正在写入的步骤序号（用于给 API 记录绑定步骤） */
let currentStepIndex = 0;
/** 尚未归入步骤的 API 记录（响应晚于动作到达时暂存） */
let pendingApiRecords: ApiRecord[] = [];
const limitCapture = createRateLimiter(2, 1000);

function onAction(msg: ActionMessage, sender: chrome.runtime.MessageSender): void {
  actionChain = actionChain.then(async () => {
    try {
      const session = await getSession();
      if (!session || !session.active || session.paused) return;
      if (msg.url && isExtensionPage(msg.url)) return;
      const windowId = sender.tab?.windowId ?? session.windowId;
      const startedAt = Date.now();
      let dataUrl: string | null = null;
      try {
        dataUrl = await (limitCapture(async () => chrome.tabs.captureVisibleTab(windowId, { format: 'png' })) as Promise<string>);
      } catch (e) { log('captureVisibleTab failed', String(e)); }
      const capturedAt = Date.now();
      let image: NonNullable<Step['image']> | null = null;
      let bmpWidth = msg.viewport?.w ?? 0, bmpHeight = msg.viewport?.h ?? 0;
      if (dataUrl) {
        try {
          const shot = await storeScreenshotOnce(dataUrl);
          image = shot.image;
          bmpWidth = shot.width;
          bmpHeight = shot.height;
          log('screenshot stored', 'step=' + (session.stepCount + 1), shot.width + 'x' + shot.height, 'bytes=' + (dataUrl.length * 3 / 4 | 0), 'decodeMs=' + (Date.now() - capturedAt));
        } catch (e) { log('screenshot process failed', String(e)); }
      }
      const step = buildStepFromMeta({ draft: msg.draft, meta: msg, image, bmpWidth, bmpHeight, now: startedAt, lagMs: capturedAt - startedAt });
      // 关联该步骤期间捕获的 API 记录
      // 注意：网络响应是异步到达的，这里同时回收「上一阶段遗留 + 本阶段新增」的记录，
      // 保证点击触发的请求（响应晚于动作）也能归到正确的步骤。
      if (netCollector) {
        const recs = netCollector.takeRecords();
        if (!shouldAttachApiToStep(step.action)) {
          // 滚动 / 输入文字期间的请求属于噪声：直接丢弃，且不留给后续步骤
          pendingApiRecords = [];
        } else if (recs.length) {
          const prev = pendingApiRecords;
          pendingApiRecords = [];
          step.apiRecords = [...prev, ...recs];
        } else if (pendingApiRecords.length) {
          step.apiRecords = pendingApiRecords;
          pendingApiRecords = [];
        }
      }
      const db = getDB();
      let index = 0;
      let merged = false;
      await db.transaction('rw', db.guides, async () => {
        const g = await db.guides.get(session.guideId);
        if (!g) throw new Error('录制目标指南不存在');
        const r = appendOrMergeStep(g, step, { now: Date.now(), windowMs: 5000 });
        index = r.index; merged = r.merged;
        await db.guides.put({ ...r.guide, updatedAt: Date.now() });
      });
      if (merged) log('merged consecutive input step', index);
      const cur = await getSession();
      if (cur && cur.active && cur.sessionId === session.sessionId) { cur.stepCount = index; await setSession(cur); }
      currentStepIndex = index;
      log('step committed', 'index=' + index, 'merged=' + merged, 'action=' + step.action, 'apiRecords=' + (step.apiRecords?.length ?? 0), 'elapsedMs=' + (Date.now() - startedAt));
      await broadcastState({ index, caption: textNodeToPlain(step.caption), at: Date.now() });
    } catch (e) {
      log('onAction failed', String(e));
      await toast('记录步骤失败：' + String(e), 'error');
    }
  });
}

/** 把 API 记录回填到指南最后若干个有截图的步骤（按时间就近匹配） */
async function backfillApiRecords(guideId: string, records: ApiRecord[]): Promise<void> {
  if (!records.length) return;
  const db = getDB();
  await db.transaction('rw', db.guides, async () => {
    const g = await db.guides.get(guideId);
    if (!g) return;
    const withImage = g.steps.map((s, i) => ({ s, i })).filter((x) => !!x.s.image && shouldAttachApiToStep(x.s.action));
    if (!withImage.length) return;
    // 从最后一个有截图的步骤往前分配，每个步骤最多 8 条
    let cursor = withImage.length - 1;
    const perStep = 8;
    for (const rec of records) {
      // 找到时间上最接近且尚未分配满的步骤（rec.at 之后创建的有截图步骤）
      let target = -1;
      for (let k = cursor; k >= 0; k--) {
        const item = withImage[k];
        if (item.s.createdAt <= rec.at && (item.s.apiRecords?.length ?? 0) < perStep) { target = k; break; }
      }
      if (target < 0) {
        // 没有更早的可用步骤 → 归给最后一个有截图的步骤
        for (let k = withImage.length - 1; k >= 0; k--) {
          if ((withImage[k].s.apiRecords?.length ?? 0) < perStep) { target = k; break; }
        }
      }
      if (target < 0) continue;
      const item = withImage[target];
      const steps = [...g.steps];
      steps[item.i] = { ...item.s, apiRecords: [...(item.s.apiRecords ?? []), rec] };
      g.steps = steps;
    }
    g.updatedAt = Date.now();
    await db.guides.put(g);
  });
}

// ---------------- 控制操作 ----------------
async function startRecording(opts: { windowId?: number; tabId?: number }): Promise<RecordingSession> {
  const existing = await getSession();
  if (existing && existing.active) return existing;
  let winId = opts.windowId;
  if (winId === undefined) winId = (await chrome.windows.getLastFocused()).id;
  // 记录开始录制时的活动标签页：网络采集与「重新截图」都依赖它
  let tabId = opts.tabId;
  if (tabId === undefined) {
    try {
      const active = (await chrome.tabs.query({ active: true, windowId: winId }))[0]
        ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
      tabId = active?.id ?? -1;
    } catch { tabId = -1; }
  }
  const g = await createGuide({ title: '未命名指南' });
  const session: RecordingSession = {
    sessionId: newId(8), guideId: g.id, active: true, paused: false, windowId: winId!, tabId: tabId ?? -1,
    startedAt: Date.now(), lastSeq: 0, stepCount: 0,
  };
  await setSession(session);
  await ensureContentScripts();
  const settings = await getSettings();
  const tabs = await chrome.tabs.query({});
  // 先注入采集脚本（保证首个用户操作不会因为 debugger 附加而丢失）
  for (const t of tabs) if (t.id && t.url && !isExtensionPage(t.url)) await injectIntoTab(t.id);
  // 再启动网络采集（debugger 常驻）：对所有普通网页标签页生效
  if (settings.captureApi) {
    currentStepIndex = 0;
    netCollector = new NetworkCollector({
      keepSensitive: settings.keepSensitiveApiValues,
      maxBodyLength: settings.maxApiBodyLength,
      defaultRules: settings.apiFilterDefaultRules,
      excludeKeywords: settings.apiExcludeKeywords,
      includeKeywords: settings.apiIncludeKeywords,
      getStepIndex: () => currentStepIndex,
      log,
    });
    for (const t of tabs) {
      if (t.id && t.url && !isExtensionPage(t.url) && /^https?:/i.test(t.url)) {
        await netCollector.attach(t.id);
      }
    }
    // 附加 debugger 会短暂影响页面交互，等待其稳定后再开始记录
    await new Promise((r) => setTimeout(r, 300));
  }
  await pushToTabs(session);
  await broadcastState();
  log('recording started', session.sessionId, session.guideId);
  return session;
}

async function pauseRecording(paused: boolean): Promise<RecordingSession | null> {
  const s = await getSession();
  if (!s || !s.active) return s;
  s.paused = paused;
  if (paused && netCollector) { await netCollector.detach(); }
  else if (!paused && !netCollector && s.tabId && s.tabId >= 0) {
    const settings = await getSettings();
    if (settings.captureApi) {
      netCollector = new NetworkCollector({
        keepSensitive: settings.keepSensitiveApiValues,
        maxBodyLength: settings.maxApiBodyLength,
        defaultRules: settings.apiFilterDefaultRules,
        excludeKeywords: settings.apiExcludeKeywords,
        includeKeywords: settings.apiIncludeKeywords,
        getStepIndex: () => currentStepIndex,
        log,
      });
      await netCollector.attach(s.tabId);
    }
  }
  await setSession(s);
  await pushToTabs(s);
  await broadcastState();
  return s;
}

async function undoLastStep(): Promise<boolean> {
  const s = await getSession();
  if (!s || !s.active) return false;
  let removed = false;
  await actionChain;
  const db = getDB();
  await db.transaction('rw', db.guides, async () => {
    const g = await db.guides.get(s.guideId);
    if (!g || !g.steps.length) return;
    g.steps.pop(); g.updatedAt = Date.now(); removed = true;
    s.stepCount = g.steps.length;
    await db.guides.put(g);
  });
  if (removed) await setSession(s);
  await broadcastState(undefined, removed ? undefined : '没有可撤销的步骤');
  return removed;
}

async function stopRecording(openEditor: boolean): Promise<RecordingSession | null> {
  const s = await getSession();
  if (!s) return null;
  await actionChain; // 等已入队动作全部落库
  try {
    const g = await getGuide(s.guideId);
    if (g) {
      const first = g.steps.find((x) => x.page.title)?.page.title;
      const upd = { ...g, title: first ? first.slice(0, 60) : g.title, updatedAt: Date.now() };
      await putGuide(upd);
      if (upd.steps.length) {
        await createVersion(upd, 'auto', { label: '录制完成自动快照' });
        const settings = await getSettings();
        await pruneVersions(upd.id, { autoMaxCount: settings.autoVersionMaxCount, autoMaxDays: settings.autoVersionMaxDays, manualMaxDays: 0 });
      }
    }
  } catch (e) { log('finalize failed', String(e)); }
  // 停止时：把还没归属到步骤的 API 记录（响应晚于最后一个动作到达）回填到最后一个有截图的步骤
  if (netCollector) {
    const rest = netCollector.takeRecords();
    if (rest.length) {
      pendingApiRecords = [...pendingApiRecords, ...rest];
      await backfillApiRecords(s.guideId, pendingApiRecords);
    }
    await netCollector.detach();
    netCollector = null;
  }
  currentStepIndex = 0;
  pendingApiRecords = [];
  await setSession(null);
  await pushToTabs(null);
  await unregisterContentScripts();
  await broadcastState();
  if (openEditor) {
    try { await chrome.tabs.create({ url: chrome.runtime.getURL(`editor.html?id=${encodeURIComponent(s.guideId)}`) }); }
    catch (e) { log('open editor failed', String(e)); }
  }
  return s;
}


/** 用 chrome.debugger 的 Page.printToPDF 直出 PDF 字节（base64），随后立即 detach */
export async function printTabToPdf(tabId: number): Promise<string> {
  const target = { tabId };
  await chrome.debugger.attach(target, '1.3');
  try {
    const res = await chrome.debugger.sendCommand(target, 'Page.printToPDF', {
      printBackground: true, paperWidth: 8.27, paperHeight: 11.69, marginTop: 0.39, marginBottom: 0.39, marginLeft: 0.39, marginRight: 0.39, preferCSSPageSize: false,
    }) as { data?: string };
    if (!res?.data) throw new Error('printToPDF 未返回数据');
    return res.data;
  } finally {
    try { await chrome.debugger.detach(target); log('debugger detached', tabId); } catch (e) { log('debugger detach failed', String(e)); }
  }
}

async function handlePdfExport(msg: { tabId: number; fileName?: string }): Promise<BgResponse> {
  try {
    const data = await printTabToPdf(msg.tabId);
    return { ok: true, base64: data } as BgResponse;
  } catch (e) { log('pdf export failed', String(e)); return { ok: false, error: String(e) }; }
}

/** 编辑器一键导出 PDF：打开打印页（mode=pdf）等待其渲染，再由 debugger 出 PDF —— 页面自身会调用 MYS:PDF_EXPORT */
async function handlePrintToPdf(msg: { guideId?: string }): Promise<BgResponse> {
  void msg;
  return { ok: false, error: '请通过 export.html 页面导出' };
}

async function handleMessage(msg: BgRequest | ActionMessage, sender: chrome.runtime.MessageSender): Promise<BgResponse | undefined> {
  switch (msg.type) {
    case 'MYS:ACTION': onAction(msg as ActionMessage, sender); return undefined;
    case 'MYS:START': { const s = await startRecording(msg as Extract<BgRequest, { type: 'MYS:START' }>); return { ok: true, session: s, guideId: s.guideId }; }
    case 'MYS:PAUSE': return { ok: true, session: await pauseRecording(true) };
    case 'MYS:RESUME': return { ok: true, session: await pauseRecording(false) };
    case 'MYS:STOP': { const s = await stopRecording(!!(msg as { openEditor?: boolean }).openEditor); return { ok: true, session: null, guideId: s?.guideId }; }
    case 'MYS:UNDO': return { ok: await undoLastStep() };
    case 'MYS:STATE?': return { ok: true, session: await getSession() };
    case 'MYS:OPEN_EDITOR': {
      const id = (msg as { guideId?: string }).guideId ?? (await getSession())?.guideId;
      if (id) await chrome.tabs.create({ url: chrome.runtime.getURL(`editor.html?id=${encodeURIComponent(id)}`) });
      return { ok: true };
    }
    case 'MYS:OPEN_LIBRARY': await chrome.tabs.create({ url: chrome.runtime.getURL('library.html') }); return { ok: true };
    case 'MYS:ARM_REPLACE': {
      const m = msg as { guideId: string; index: number };
      const g = await getGuide(m.guideId);
      const step = g?.steps[m.index];
      const url = step?.page?.url;
      if (!g || !step || !url) return { ok: false, error: '该步骤没有记录原页面地址' };
      const tab = await chrome.tabs.create({ url, active: true });
      // 武装：侧边栏出现「替换第 N 步截图」按钮
      // 注意：抓图要用 windowId（captureVisibleTab 只能截当前窗口），tabId 仅用于定位页面
      let windowId: number | undefined;
      try { if (tab?.id !== undefined) windowId = (await chrome.tabs.get(tab.id)).windowId; } catch { windowId = undefined; }
      const armed = { guideId: m.guideId, index: m.index, tabId: tab?.id, windowId, at: Date.now() };
      await chrome.storage.local.set({ [ARM_KEY]: armed });
      await broadcastState();
      return { ok: true };
    }
    case 'MYS:REPLACE_STEP_SCREENSHOT': {
      const m = msg as { guideId: string; index: number; tabId?: number };
      const r = await chrome.storage.session.get(ARM_KEY);
      const armed = r[ARM_KEY] as { guideId: string; index: number; tabId?: number; windowId?: number } | undefined;
      const guideId = m.guideId || armed?.guideId;
      const index = typeof m.index === 'number' ? m.index : armed?.index;
      if (!guideId || typeof index !== 'number') return { ok: false, error: '没有待替换的步骤' };
      try {
        // 定位目标标签页（优先用 ARM 记录的 tabId，其次当前活动标签）
        let tabId = m.tabId ?? armed?.tabId;
        let windowId = armed?.windowId;
        if (tabId !== undefined) {
          try { const t = await chrome.tabs.get(tabId); windowId = t.windowId; } catch { tabId = undefined; }
        }
        if (tabId === undefined) {
          const active = (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
          tabId = active?.id; windowId = active?.windowId;
        }
        if (tabId === undefined || windowId === undefined) return { ok: false, error: '找不到目标标签页' };
        // captureVisibleTab 按窗口抓取：先激活目标窗口与标签页，确保截到的是用户复现后的画面
        try {
          await chrome.windows.update(windowId, { focused: true });
          await chrome.tabs.update(tabId, { active: true });
          await new Promise((r) => setTimeout(r, 300));
        } catch { /* 激活失败则继续尝试截图 */ }
        const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
        const img = await storeScreenshot(dataUrl);
        const g = await getGuide(guideId);
        if (!g) return { ok: false, error: '指南不存在' };
        const target = g.steps[index];
        if (!target) return { ok: false, error: '步骤不存在' };
        const next: Guide = { ...g, steps: [...g.steps] };
        next.steps[index] = { ...target, image: img };
        // 重新计算聚焦框（保留 target 时按原目标框计算）
        if (target.target && img) {
          const focus = computeFocusRect(img.width, img.height, target.target.rect, Math.round(img.width * 0.11));
          next.steps[index] = { ...next.steps[index], view: { crop: focus, zoomLevel: 1 } };
        }
        await putGuide(next);
        await chrome.storage.local.remove(ARM_KEY);
        await broadcastState();
        log('replaced step screenshot', guideId, index);
        return { ok: true };
      } catch (e) { log('replace screenshot failed', String(e)); return { ok: false, error: String(e) }; }
    }
    case 'MYS:PDF_EXPORT': return await handlePdfExport(msg as unknown as { tabId: number; fileName?: string });
    case 'MYS:PRINT_TO_PDF': return await handlePrintToPdf(msg as unknown as { tabId?: number; guideId?: string; fileName?: string });
    default: return undefined;
  }
}

export default defineBackground(() => {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    const p = handleMessage(msg as BgRequest | ActionMessage, sender);
    if (!p) return undefined;
    p.then((res) => sendResponse(res)).catch((e) => { log('message handler error', String(e)); sendResponse({ ok: false, error: String(e) }); });
    return true; // 异步响应
  });
  chrome.commands?.onCommand?.addListener(async (cmd) => {
    if (cmd === 'toggle-pause') { const s = await getSession(); if (s?.active) await pauseRecording(!s.paused); }
    else if (cmd === 'stop-recording') await stopRecording(true);
    else if (cmd === 'undo-last-step') await undoLastStep();
  });
  chrome.runtime.onStartup?.addListener(async () => { await unregisterContentScripts(); await setSession(null); });
  chrome.runtime.onInstalled?.addListener(async () => { await unregisterContentScripts(); log('installed'); });
  void chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => undefined);
  log('background ready');
});

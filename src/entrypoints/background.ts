/**
 * MyScribe 后台 Service Worker：录制会话状态机（外置 chrome.storage.session）、
 * 动态注册/注销录制内容脚本、限速截图（≤2 次/秒）、写入 IndexedDB、广播状态、快捷键。
 */
import { getDB } from '@/storage/db';
import { putBlob } from '@/storage/blobs';
import { createGuide, getGuide, putGuide } from '@/storage/guides';
import { createVersion, pruneVersions } from '@/storage/versions';
import { getSettings } from '@/storage/settings';
import { buildStepFromMeta } from '@/capture/step';
import { appendOrMergeStep } from '@/core/steps';
import { newId } from '@/core/ids';
import { textNodeToPlain } from '@/core/text';
import type { RecordingSession, Step } from '@/core/types';
import { createRateLimiter } from '@/capture/queue';
import { CONTENT_SCRIPT_ID, isExtensionPage, type ActionMessage, type BgRequest, type BgResponse, type SessionPush, type StatePush, type ToastPush } from '@/capture/protocol';

const SESSION_KEY = 'myscribe.session';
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

/** 截屏 dataURL → WebP Blob 存库（内容寻址去重） */
async function storeScreenshot(dataUrl: string, quality: number): Promise<NonNullable<Step['image']>> {
  const srcBlob = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(srcBlob);
  try {
    const iw = bmp.width, ih = bmp.height;
    const canvas = new OffscreenCanvas(iw, ih);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0);
    const webp = await canvas.convertToBlob({ type: 'image/webp', quality });
    const blobId = await putBlob(webp, { width: iw, height: ih });
    return { blobId, width: iw, height: ih };
  } finally { bmp.close?.(); }
}

// ---------------- 动作处理（串行 + 限速） ----------------
let actionChain: Promise<void> = Promise.resolve();
const limitCapture = createRateLimiter(2, 1000);

function onAction(msg: ActionMessage, sender: chrome.runtime.MessageSender): void {
  actionChain = actionChain.then(async () => {
    try {
      const session = await getSession();
      if (!session || !session.active || session.paused) return;
      if (msg.url && isExtensionPage(msg.url)) return;
      const settings = await getSettings();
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
          const probe = await createImageBitmap(await (await fetch(dataUrl)).blob());
          bmpWidth = probe.width; bmpHeight = probe.height; probe.close?.();
          image = await storeScreenshot(dataUrl, Math.min(0.95, Math.max(0.5, settings.screenshotQuality ?? 0.8)));
        } catch (e) { log('screenshot process failed', String(e)); }
      }
      const step = buildStepFromMeta({ draft: msg.draft, meta: msg, image, bmpWidth, bmpHeight, now: startedAt, lagMs: capturedAt - startedAt });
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
      await broadcastState({ index, caption: textNodeToPlain(step.caption), at: Date.now() });
    } catch (e) {
      log('onAction failed', String(e));
      await toast('记录步骤失败：' + String(e), 'error');
    }
  });
}

// ---------------- 控制操作 ----------------
async function startRecording(opts: { windowId?: number; tabId?: number }): Promise<RecordingSession> {
  const existing = await getSession();
  if (existing && existing.active) return existing;
  let winId = opts.windowId;
  if (winId === undefined) winId = (await chrome.windows.getLastFocused()).id;
  const g = await createGuide({ title: '未命名指南' });
  const session: RecordingSession = {
    sessionId: newId(8), guideId: g.id, active: true, paused: false, windowId: winId!, tabId: opts.tabId ?? -1,
    startedAt: Date.now(), lastSeq: 0, stepCount: 0,
  };
  await setSession(session);
  await ensureContentScripts();
  const tabs = await chrome.tabs.query({});
  for (const t of tabs) if (t.id && t.url && !isExtensionPage(t.url)) await injectIntoTab(t.id);
  await pushToTabs(session);
  await broadcastState();
  log('recording started', session.sessionId, session.guideId);
  return session;
}

async function pauseRecording(paused: boolean): Promise<RecordingSession | null> {
  const s = await getSession();
  if (!s || !s.active) return s;
  s.paused = paused;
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

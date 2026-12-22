import { chromium, type BrowserContext, type Page, type Worker } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

export const DIST = path.resolve('dist');

export interface Ext { ctx: BrowserContext; sw: Worker; extId: string; userDataDir: string }

export async function launchWithExtension(): Promise<Ext> {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myscribe-e2e-'));
  const ctx = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium', headless: false, viewport: { width: 1280, height: 900 }, acceptDownloads: true,
    args: ['--headless=new', `--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, '--no-sandbox', '--no-first-run', '--disable-gpu'],
  });
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 20000 });
  const extId = new URL(sw.url()).host;
  return { ctx, sw, extId, userDataDir };
}

export async function openExtPage(ext: Ext, pagePath: string): Promise<Page> {
  const p = await ext.ctx.newPage();
  await p.goto(`chrome-extension://${ext.extId}/${pagePath}`);
  return p;
}

/** 在扩展页上下文读取 IndexedDB 中的指南（不依赖应用模块） */
export async function readGuides(page: Page): Promise<{ id: string; title: string; steps: { id: string; caption: any; action: string; note?: string; annotations: any[]; view: any; image: { blobId: string; width: number; height: number } | null; meta: any; status?: string }[]; deletedAt: number | null; favorite: boolean; theme: { accentColor: string; coverBlobId?: string }; folderId: string | null }[]> {
  return page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((res, rej) => { const r = indexedDB.open('myscribe'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all: any[] = await new Promise((res, rej) => { const tx = db.transaction('guides', 'readonly'); const rq = tx.objectStore('guides').getAll(); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
    db.close();
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  });
}

export async function readVersions(page: Page): Promise<{ id: string; guideId: string; seq: number; reason: string; label?: string; snapshot: { title: string; steps: any[] } }[]> {
  return page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((res, rej) => { const r = indexedDB.open('myscribe'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all: any[] = await new Promise((res, rej) => { const tx = db.transaction('versions', 'readonly'); const rq = tx.objectStore('versions').getAll(); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
    db.close();
    return all;
  });
}

export async function readBlobCount(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((res, rej) => { const r = indexedDB.open('myscribe'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const n: number = await new Promise((res, rej) => { const tx = db.transaction('blobs', 'readonly'); const rq = tx.objectStore('blobs').count(); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
    db.close();
    return n;
  });
}

export async function readBlobBytes(page: Page, blobId: string): Promise<number[]> {
  return page.evaluate(async (id) => {
    const db: IDBDatabase = await new Promise((res, rej) => { const r = indexedDB.open('myscribe'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const rec: any = await new Promise((res, rej) => { const tx = db.transaction('blobs', 'readonly'); const rq = tx.objectStore('blobs').get(id); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
    db.close();
    const buf: ArrayBuffer = await rec.blob.arrayBuffer();
    return Array.from(new Uint8Array(buf)).slice(0, 16);
  }, blobId);
}

export interface LongGuideSeed { guideId: string; steps: number; blobId: string }

/**
 * 长会话回归夹具：直接往 IndexedDB 写入一篇含 N 个步骤、共用一张有效小 PNG 的指南，
 * 以及对应的录制会话（chrome.storage.session 由 sidepanel 通过 MYS:STATE? 获取，故用 SW 侧注入）。
 * 用于在真实扩展上下文复现 900+ 步的渲染压力，而不是靠点击 900 次（受截图限速 2 次/秒约束）。
 */
export async function seedLongGuide(page: Page, steps: number): Promise<LongGuideSeed> {
  return page.evaluate(async (n) => {
    // 用 canvas 生成一张合法的小 PNG（不依赖内嵌 base64，保证 createImageBitmap 可解码）
    const cv = document.createElement('canvas');
    cv.width = 8; cv.height = 8;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#2b5cff'; ctx.fillRect(0, 0, 8, 8);
    const blob: Blob = await new Promise((res, rej) => cv.toBlob((b) => b ? res(b) : rej(new Error('png encode failed')), 'image/png'));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const blobId = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    const guideId = 'long-guide';
    const now = Date.now();
    // Dexie 在扩展页挂载时异步建库：轮询等待 guides/blobs 两个 object store 就绪
    let db: IDBDatabase | null = null;
    for (let i = 0; i < 100; i++) {
      const d: IDBDatabase = await new Promise((res, rej) => { const r = indexedDB.open('myscribe'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      if (d.objectStoreNames.contains('guides') && d.objectStoreNames.contains('blobs')) { db = d; break; }
      d.close();
      await new Promise((r) => setTimeout(r, 50));
    }
    if (!db) throw new Error('myscribe IndexedDB 未初始化');
    const store = db;
    await new Promise<void>((res, rej) => {
      const tx = store.transaction(['guides', 'blobs'], 'readwrite');
      tx.objectStore('blobs').put({ id: blobId, mime: 'image/png', size: blob.size, width: 8, height: 8, blob, createdAt: now });
      tx.objectStore('guides').put({
        id: guideId, schemaVersion: 1, title: '长会话指南', description: '', author: '', createdAt: now, updatedAt: now,
        folderId: null, favorite: false, deletedAt: null, theme: { accentColor: '#2b5cff', showNumbers: true, showFooter: true },
        versionSeq: 0,
        steps: Array.from({ length: n }, (_, i) => ({
          id: 's' + i, action: 'click', createdAt: now + i,
          caption: { type: 'doc', blocks: [{ kind: 'p', spans: [{ t: 'text', v: '步骤 ' + (i + 1) }] }] },
          page: { url: 'https://long.test/', title: '长会话' }, meta: {},
          image: { blobId, width: 8, height: 8 }, view: { crop: { x: 0, y: 0, w: 8, h: 8 }, zoomLevel: 1 }, annotations: [],
        })),
      });
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
    store.close();
    return { guideId, steps: n, blobId };
  }, steps);
}

export async function setRecordingSession(ext: Ext, guideId: string, stepCount: number): Promise<void> {
  await ext.sw.evaluate(async ({ guideId, stepCount }) => {
    // @ts-ignore background 运行时环境
    await chrome.storage.session.set({ 'myscribe.session': {
      sessionId: 'long-session', guideId, active: true, paused: false,
      windowId: -1, tabId: -1, startedAt: Date.now(), lastSeq: 0, stepCount,
    } });
  }, { guideId, stepCount });
}

export async function clearRecordingSession(ext: Ext): Promise<void> {
  await ext.sw.evaluate(async () => {
    // @ts-ignore background 运行时环境
    await chrome.storage.session.remove('myscribe.session');
  });
}

export function captionText(caption: any): string {
  const walk = (spans: any[]): string => (spans || []).map((s) => (s.t === 'text' ? s.v : walk(s.c))).join('');
  return (caption?.blocks || []).map((b: any) => ('spans' in b ? walk(b.spans) : b.items.map(walk).join(' '))).join(' ');
}

export async function cleanup(ext: Ext): Promise<void> {
  await ext.ctx.close().catch(() => undefined);
  try { fs.rmSync(ext.userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
}

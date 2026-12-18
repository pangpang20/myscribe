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

export function captionText(caption: any): string {
  const walk = (spans: any[]): string => (spans || []).map((s) => (s.t === 'text' ? s.v : walk(s.c))).join('');
  return (caption?.blocks || []).map((b: any) => ('spans' in b ? walk(b.spans) : b.items.map(walk).join(' '))).join(' ');
}

export async function cleanup(ext: Ext): Promise<void> {
  await ext.ctx.close().catch(() => undefined);
  try { fs.rmSync(ext.userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
}

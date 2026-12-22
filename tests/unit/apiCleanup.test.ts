import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { freshDB } from './setup-idb';
import { cleanupNoiseApiRecords, hasApiCleanupFlag, scrubGuideApiRecords } from '@/storage/apiCleanup';
import { createGuide, getGuide } from '@/storage/guides';
import { createVersion, listVersions } from '@/storage/versions';
import { textNodeFromString } from '@/core/text';
import type { ApiRecord } from '@/core/api-scrub';
import type { Guide, Step } from '@/core/types';

const api = (url: string): ApiRecord => ({
  id: 'r-' + url, stepIndex: 1, method: 'GET', url, baseUrl: url.split('?')[0],
  query: [], requestHeaders: [], requestBody: null, status: 200, statusText: 'OK',
  responseMime: 'application/json', responseBody: null, at: 1, truncated: false,
});
const step = (records: ApiRecord[]): Step => ({
  id: 's1', action: 'click', createdAt: 1, caption: textNodeFromString('点击'),
  page: { url: 'https://a.test', title: 'a' }, meta: {}, image: null,
  view: { crop: { x: 0, y: 0, w: 0, h: 0 }, zoomLevel: 1 }, annotations: [], apiRecords: records,
});

describe('scrubGuideApiRecords', () => {
  it('剔除本机 3800 用量统计，保留普通业务 API', () => {
    const g = { steps: [step([api('http://127.0.0.1:3800/api/usage?from=1'), api('https://a.test/api/users')])] } as Guide;
    const r = scrubGuideApiRecords(g);
    expect(r.removed).toBe(1);
    expect(r.guide.steps[0].apiRecords?.map((x) => x.url)).toEqual(['https://a.test/api/users']);
  });
});

describe('cleanupNoiseApiRecords', () => {
  beforeEach(async () => { await freshDB(); });

  it('清理指南与版本快照，并写入迁移标记；重复执行无副作用', async () => {
    const g = await createGuide({ title: 't' });
    g.steps = [step([api('http://127.0.0.1:3800/api/usage'), api('https://a.test/api/orders')])];
    await (await import('@/storage/db')).getDB().guides.put(g);
    await createVersion(g, 'manual');
    expect(await hasApiCleanupFlag()).toBe(false);

    const r = await cleanupNoiseApiRecords();
    expect(r).toEqual({ guides: 1, versions: 1, removed: 2 });
    expect((await getGuide(g.id))!.steps[0].apiRecords?.map((x) => x.url)).toEqual(['https://a.test/api/orders']);
    expect((await listVersions(g.id))[0].snapshot.steps[0].apiRecords?.map((x) => x.url)).toEqual(['https://a.test/api/orders']);
    expect(await hasApiCleanupFlag()).toBe(true);

    const again = await cleanupNoiseApiRecords();
    expect(again).toEqual({ guides: 0, versions: 0, removed: 0 });
  });
});

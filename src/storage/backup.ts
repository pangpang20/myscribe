import JSZip from 'jszip';
import { getDB } from './db';
import type { BlobRecord, Folder, Guide, GuidePage, Version } from '@/core/types';

export const BACKUP_SCHEMA = 1;

export interface BackupManifest { schemaVersion: number; exportedAt: number; app: string; counts: Record<string, number> }

export interface BackupBundle {
  manifest: BackupManifest;
  guides: Guide[];
  versions: Version[];
  pages: GuidePage[];
  folders: Folder[];
  blobs: Omit<BlobRecord, 'blob'>[];
  files: Map<string, Blob>;
}

/** 导出全库备份 zip：manifest.json + data/*.json + blobs/<sha256>.<ext> */
export async function exportBackup(): Promise<Blob> {
  const db = getDB();
  const [guides, versions, pages, folders, blobs] = await Promise.all([
    db.guides.toArray(), db.versions.toArray(), db.pages.toArray(), db.folders.toArray(), db.blobs.toArray(),
  ]);
  const zip = new JSZip();
  const manifest: BackupManifest = {
    schemaVersion: BACKUP_SCHEMA, exportedAt: Date.now(), app: 'myscribe',
    counts: { guides: guides.length, versions: versions.length, pages: pages.length, folders: folders.length, blobs: blobs.length },
  };
  const blobMeta = blobs.map(({ blob: _b, ...meta }) => meta);
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('data/guides.json', JSON.stringify(guides));
  zip.file('data/versions.json', JSON.stringify(versions));
  zip.file('data/pages.json', JSON.stringify(pages));
  zip.file('data/folders.json', JSON.stringify(folders));
  zip.file('data/blobs.json', JSON.stringify(blobMeta));
  for (const b of blobs) {
    const ext = b.mime === 'image/webp' ? 'webp' : b.mime === 'image/png' ? 'png' : b.mime === 'image/jpeg' ? 'jpg' : 'bin';
    zip.file(`blobs/${b.id}.${ext}`, b.blob);
  }
  return zip.generateAsync({ type: 'blob', compression: 'STORE' });
}

/** 校验 zip 条目路径安全（禁止绝对路径、.. 段、反斜杠），防止 Zip Slip */
export function assertSafeEntryPath(name: string): void {
  if (!name || name.startsWith('/') || name.includes(String.fromCharCode(92)) || /^[a-zA-Z]:/.test(name)) throw new Error(`非法条目路径：${name}`);
  for (const seg of name.split('/')) if (seg === '..' || seg === '.') throw new Error(`非法条目路径：${name}`);
}

export interface ParsedBackup { manifest: BackupManifest; guides: Guide[]; versions: Version[]; pages: GuidePage[]; folders: Folder[]; blobs: BlobRecord[] }

/** 解析并校验备份 zip（仅返回校验通过的数据，不写库） */
export async function parseBackup(zipBlob: Blob | ArrayBuffer): Promise<ParsedBackup> {
  const zip = await JSZip.loadAsync(zipBlob);
  zip.forEach((path) => assertSafeEntryPath(path));
  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) throw new Error('备份文件缺少 manifest.json');
  const manifest = JSON.parse(await manifestFile.async('string')) as BackupManifest;
  if (!manifest || manifest.app !== 'myscribe') throw new Error('不是 MyScribe 备份文件');
  if (manifest.schemaVersion !== BACKUP_SCHEMA) throw new Error(`不支持的备份版本：${manifest.schemaVersion}`);
  const readJson = async <T>(p: string, fallback: T): Promise<T> => {
    const f = zip.file(p);
    return f ? (JSON.parse(await f.async('string')) as T) : fallback;
  };
  const guides = (await readJson<Guide[]>('data/guides.json', [])).filter((g) => g && typeof g.id === 'string' && Array.isArray(g.steps));
  const versions = (await readJson<Version[]>('data/versions.json', [])).filter((v) => v && typeof v.id === 'string' && typeof v.guideId === 'string');
  const pages = (await readJson<GuidePage[]>('data/pages.json', [])).filter((p) => p && typeof p.id === 'string' && Array.isArray(p.guideIds));
  const folders = (await readJson<Folder[]>('data/folders.json', [])).filter((f) => f && typeof f.id === 'string');
  const blobMeta = (await readJson<Omit<BlobRecord, 'blob'>[]>('data/blobs.json', []));
  const blobs: BlobRecord[] = [];
  for (const meta of blobMeta) {
    if (!meta || typeof meta.id !== 'string' || !/^[0-9a-f]{64}$/.test(meta.id)) continue;
    if (!meta.mime || !/^image\/(webp|png|jpeg)$/.test(meta.mime)) continue;
    const ext = meta.mime === 'image/webp' ? 'webp' : meta.mime === 'image/png' ? 'png' : 'jpg';
    const f = zip.file(`blobs/${meta.id}.${ext}`);
    if (!f) continue;
    const buf = await f.async('uint8array');
    if (meta.size && buf.byteLength > 25 * 1024 * 1024) continue; // 单图 ≤25MB
    blobs.push({ ...meta, blob: new Blob([buf as unknown as BlobPart], { type: meta.mime }) });
  }
  return { manifest, guides, versions, pages, folders, blobs };
}

/** 导入：mode='merge' 时同 id 的指南/页面/文件夹/版本生成新 id（作为副本导入）；mode='replace' 先清空全部表再写入 */
export async function importBackup(zipBlob: Blob | ArrayBuffer, mode: 'merge' | 'replace' = 'merge', freshId: () => string): Promise<{ guides: number; blobs: number }> {
  const parsed = await parseBackup(zipBlob);
  const db = getDB();
  const mapId = (id: string) => freshId();
  const remap = <T extends { id: string }>(rows: T[], idKey: keyof T | null = null): Map<string, string> => {
    const m = new Map<string, string>();
    if (mode === 'replace') return m;
    for (const r of rows) m.set(r.id, mapId(r.id));
    void idKey;
    return m;
  };
  const gMap = remap(parsed.guides), vMap = remap(parsed.versions), pMap = remap(parsed.pages), fMap = remap(parsed.folders);
  const fixGuide = (g: Guide): Guide => ({
    ...g,
    id: gMap.get(g.id) ?? g.id,
    folderId: g.folderId ? (fMap.get(g.folderId) ?? (mode === 'merge' ? null : g.folderId)) : null,
    steps: (Array.isArray(g.steps) ? g.steps : []).map((s) => ({ ...s, annotations: Array.isArray(s.annotations) ? s.annotations : [] })),
  });
  const guides = parsed.guides.map(fixGuide);
  const versions: Version[] = parsed.versions
    .filter((v) => mode === 'replace' || gMap.has(v.guideId))
    .map((v) => ({ ...v, id: vMap.get(v.id) ?? v.id, guideId: gMap.get(v.guideId) ?? v.guideId, snapshot: fixGuide(v.snapshot) }));
  const pages = parsed.pages.map((p) => ({
    ...p,
    id: pMap.get(p.id) ?? p.id,
    guideIds: p.guideIds.map((gid) => gMap.get(gid) ?? gid).filter((gid) => guides.some((g) => g.id === gid)),
  }));
  const folders = parsed.folders.map((f) => ({ ...f, id: fMap.get(f.id) ?? f.id }));

  await db.transaction('rw', db.guides, db.versions, db.pages, db.folders, db.blobs, async () => {
    if (mode === 'replace') {
      await Promise.all([db.guides.clear(), db.versions.clear(), db.pages.clear(), db.folders.clear(), db.blobs.clear()]);
    }
    await db.folders.bulkPut(folders);
    await db.guides.bulkPut(guides);
    await db.versions.bulkPut(versions);
    await db.pages.bulkPut(pages);
    for (const b of parsed.blobs) {
      const exists = await db.blobs.get(b.id);
      if (!exists) await db.blobs.put(b);
    }
  });
  return { guides: guides.length, blobs: parsed.blobs.length };
}

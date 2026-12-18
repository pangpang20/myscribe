import { getDB } from './db';
import type { BlobRecord } from '@/core/types';

/** 计算内容 sha256（hex）作为 Blob 主键，实现内容寻址去重 */
export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const buf = data instanceof Uint8Array ? data : new Uint8Array(data);
  const digest = await crypto.subtle.digest('SHA-256', buf as unknown as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function putBlob(blob: Blob, meta: { width?: number; height?: number } = {}): Promise<string> {
  const db = getDB();
  const id = await sha256Hex(await blob.arrayBuffer());
  const existing = await db.blobs.get(id);
  if (!existing) {
    const rec: BlobRecord = { id, mime: blob.type || 'application/octet-stream', size: blob.size, blob, createdAt: Date.now(), ...meta };
    await db.blobs.put(rec);
  }
  return id;
}

export async function getBlob(id: string): Promise<BlobRecord | undefined> {
  return getDB().blobs.get(id);
}

export async function getBlobUrl(id: string): Promise<string | null> {
  const rec = await getDB().blobs.get(id);
  return rec ? URL.createObjectURL(rec.blob) : null;
}

/** 存储恢复/导入时的已有 BlobRecord（保留原 id 校验） */
export async function putBlobRecord(rec: BlobRecord): Promise<void> {
  await getDB().blobs.put(rec);
}

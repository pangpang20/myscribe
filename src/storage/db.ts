import Dexie, { type Table } from 'dexie';
import type { BlobRecord, Folder, Guide, GuidePage, Version } from '@/core/types';

export interface SettingRow { key: string; value: unknown }

/** 扩展本地库（IndexedDB）。所有业务数据与图片均只存在用户本机浏览器中 */
export class MyScribeDB extends Dexie {
  guides!: Table<Guide, string>;
  versions!: Table<Version, string>;
  pages!: Table<GuidePage, string>;
  folders!: Table<Folder, string>;
  blobs!: Table<BlobRecord, string>;
  settings!: Table<SettingRow, string>;

  constructor(name = 'myscribe') {
    super(name);
    this.version(1).stores({
      guides: 'id, updatedAt, folderId, favorite, deletedAt',
      versions: 'id, guideId, createdAt, reason, [guideId+createdAt]',
      pages: 'id, updatedAt',
      folders: 'id, order',
      blobs: 'id, createdAt',
      settings: 'key',
    });
  }
}

let _db: MyScribeDB | null = null;
export function getDB(): MyScribeDB {
  if (!_db) _db = new MyScribeDB();
  return _db;
}
/** 测试用：替换/重置数据库实例 */
export function setDB(db: MyScribeDB | null): void { _db = db; }
